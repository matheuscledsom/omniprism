/**
 * Resolução de dados dos Tops como Pins do Perfil (v2.8.0 — Fase 4).
 *
 * - Reaproveita EXATAMENTE `computeDomainTopRatedWorks` e `resolveTop4Favorites` de `profileMetrics.js`.
 * - Carrossel sempre percorre do ÚLTIMO ao 1º lugar (5→1 no Top 5; 4→1 em Favoritos da Vida).
 */

import { inferDomainFromWork, normalizeDomainId } from '../config/domainConfig.js';
import {
  computeDomainTopRatedWorks,
  formatPtBrDecimal,
  resolveGameRating11,
  resolveTop4Favorites,
} from './profileMetrics.js';
import {
  MAX_PROFILE_PINS,
  PROFILE_PINS_STORAGE_KEY,
  PROFILE_PIN_CATALOG,
  getProfilePinDefinition,
  loadStoredProfilePins,
  normalizeProfilePins,
  reorderProfilePins,
  saveStoredProfilePins,
  toggleProfilePin,
} from './profilePinsMeta.js';
import { resolveWorkRatingState } from './ratingModel.js';

export {
  MAX_PROFILE_PINS,
  PROFILE_PINS_STORAGE_KEY,
  PROFILE_PIN_CATALOG,
  getProfilePinDefinition,
  loadStoredProfilePins,
  normalizeProfilePins,
  reorderProfilePins,
  saveStoredProfilePins,
  toggleProfilePin,
};

function buildSlideScoreMetadata(work) {
  const domain = inferDomainFromWork(work);
  const ratingState = resolveWorkRatingState(work);
  const stars = ratingState.hasConfirmedRating ? ratingState.stars : null;
  const g11 = domain === 'games' ? resolveGameRating11(work) : null;

  let numericScoreLabel = '';
  if (stars !== null) {
    numericScoreLabel = formatPtBrDecimal(stars, 1);
  } else if (g11 !== null && g11 > 0) {
    numericScoreLabel = `${formatPtBrDecimal(g11, 1)}/11`;
  }

  return {
    domain,
    aspectRatio: domain === 'music' ? '1:1' : '2:3',
    stars,
    score100: ratingState.score100,
    lifeWork: ratingState.lifeWork,
    numericScoreLabel,
  };
}

function resolveDeterministicFavoritesTop4(items = [], activeDomain = null) {
  const preferredDomain = activeDomain ? normalizeDomainId(activeDomain) : null;
  const sortedCandidates = (Array.isArray(items) ? items : [])
    .filter((w) => w && w.inBacklog !== false)
    .sort((a, b) => {
      if (preferredDomain) {
        const aMatch = inferDomainFromWork(a) === preferredDomain ? 1 : 0;
        const bMatch = inferDomainFromWork(b) === preferredDomain ? 1 : 0;
        if (bMatch !== aMatch) return bMatch - aMatch;
      }
      const rDiff = (Number(b?.rating) || 0) - (Number(a?.rating) || 0);
      if (rDiff !== 0) return rDiff;
      const tDiff =
        (Date.parse(b?.updatedAt || b?.createdAt || '') || 0) -
        (Date.parse(a?.updatedAt || a?.createdAt || '') || 0);
      if (tDiff !== 0) return tDiff;
      return String(a?.id || '').localeCompare(String(b?.id || ''));
    });

  return resolveTop4Favorites(sortedCandidates, null)
    .filter((slot) => Boolean(slot.work))
    .map((slot) => ({
      rank: slot.slot,
      work: slot.work,
    }));
}

/**
 * Resolve o conteúdo completo de um pin (capa do #1 + slides do carrossel em ordem regressiva N→1).
 */
export function resolveProfilePinData(pinId, items = [], { activeDomain = null } = {}) {
  const def = getProfilePinDefinition(pinId);
  if (!def) return null;

  let rankedItems = [];
  if (def.kind === 'top5' && def.domain) {
    const topWorks = computeDomainTopRatedWorks(items, def.domain, 5);
    rankedItems = topWorks.map((work, idx) => ({
      rank: idx + 1,
      work,
    }));
  } else if (def.kind === 'favorites') {
    rankedItems = resolveDeterministicFavoritesTop4(items, activeDomain);
  }

  const total = rankedItems.length;
  const coverWork = rankedItems[0]?.work || null;

  // Carrossel SEMPRE percorre do ÚLTIMO ao 1º lugar (5→1 no Top 5; 4→1 em Favoritos da Vida)
  const carouselSlides = [...rankedItems]
    .sort((a, b) => b.rank - a.rank)
    .map((entry) => ({
      rank: entry.rank,
      total,
      isFirstPlace: entry.rank === 1,
      work: entry.work,
      ...buildSlideScoreMetadata(entry.work),
    }));

  return {
    ...def,
    count: total,
    coverWork,
    rankedItems,
    carouselSlides,
  };
}

export function resolveActiveProfilePins(pinIds = [], items = [], options = {}) {
  return normalizeProfilePins(pinIds)
    .map((pinId) => resolveProfilePinData(pinId, items, options))
    .filter(Boolean);
}
