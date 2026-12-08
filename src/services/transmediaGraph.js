/**
 * Grafo de Universos Transmídia (OmniPrism v2.8.0 — Fase 7 / Akashic II).
 *
 * - Conecta obras entre mundos diferentes (Livro/Mangá, Cinema/Série/Anime, Game, Música)
 *   usando os campos opcionais `universeId`, `universeName`, `universeOrder` e `universeCanonType`.
 * - Calcula progresso consolidado em `tabular-nums` (`X / Y obras concluídas · Z%`).
 * - Alterna entre Ordem de Lançamento e Ordem Cronológica (preservando etiqueta Canônico/Filler/Especial).
 * - Sugere vínculos locais cruzando franquias do catálogo e consulta relações públicas da Wikidata
 *   (sem chave paga e respeitando o switch `isProviderEnabled('wikidata')`).
 */

import { getDomainMeta, inferDomainFromWork } from '../config/domainConfig.js';
import {
  getUniverseCanonLabel,
  normalizeUniverseCanonType,
  normalizeUniverseOrder,
  slugifyUniverseId,
} from '../lib/akashicFields.js';
import { isProviderEnabled } from './providerRegistry.js';

function normalizeKey(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveWorkUniverseIdentity(work = {}) {
  if (!work || typeof work !== 'object') {
    return { universeId: '', universeName: '' };
  }
  const name = String(work.universeName || work.progress_data?.universeName || '').trim();
  const rawId = String(work.universeId || work.progress_data?.universeId || '').trim();
  const id = rawId || (name ? slugifyUniverseId(name) : '');
  return {
    universeId: id,
    universeName: name || (id ? id.replace(/^univ:/i, '').replace(/-/g, ' ') : ''),
  };
}

/**
 * Lista todos os universos distintos já cadastrados no catálogo local.
 */
export function listExistingUniverses(allItems = []) {
  const byId = new Map();
  for (const item of Array.isArray(allItems) ? allItems : []) {
    if (!item || item.inBacklog === false) continue;
    const { universeId, universeName } = resolveWorkUniverseIdentity(item);
    if (!universeId) continue;
    if (!byId.has(universeId)) {
      byId.set(universeId, {
        universeId,
        universeName: universeName || universeId,
        count: 0,
        domains: new Set(),
      });
    }
    const entry = byId.get(universeId);
    entry.count += 1;
    entry.domains.add(inferDomainFromWork(item));
    if (universeName && entry.universeName === universeId) {
      entry.universeName = universeName;
    }
  }

  return Array.from(byId.values())
    .map((u) => ({
      universeId: u.universeId,
      universeName: u.universeName,
      count: u.count,
      domains: Array.from(u.domains),
    }))
    .sort((a, b) => b.count - a.count || a.universeName.localeCompare(b.universeName, 'pt-BR'));
}

/**
 * Ordena obras de um universo por Ordem de Lançamento (`release`) ou Ordem Cronológica (`chronological`).
 */
export function sortUniverseWorks(works = [], sortMode = 'release') {
  const list = (Array.isArray(works) ? works : []).filter(Boolean);
  const mode = sortMode === 'chronological' ? 'chronological' : 'release';

  return [...list].sort((a, b) => {
    if (mode === 'chronological') {
      const ordA = normalizeUniverseOrder(a.universeOrder ?? a.progress_data?.universeOrder);
      const ordB = normalizeUniverseOrder(b.universeOrder ?? b.progress_data?.universeOrder);
      if (ordA !== null && ordB !== null && ordA !== ordB) return ordA - ordB;
      if (ordA !== null && ordB === null) return -1;
      if (ordA === null && ordB !== null) return 1;
    }

    const yearA = Number(a.releaseYear) || 9999;
    const yearB = Number(b.releaseYear) || 9999;
    if (yearA !== yearB) return yearA - yearB;
    return String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR');
  });
}

/**
 * Calcula progresso consolidado de um universo transmídia em `tabular-nums`.
 */
export function computeUniverseProgress(works = []) {
  const list = (Array.isArray(works) ? works : []).filter(Boolean);
  const total = list.length;
  const completed = list.filter((w) => w.status === 'completed').length;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  const domainsPresent = Array.from(new Set(list.map((w) => inferDomainFromWork(w))));

  return {
    total,
    completed,
    pct,
    domainsPresent,
    displayLabel: `${completed} / ${total} ${total === 1 ? 'obra concluída' : 'obras concluídas'} · ${pct}%`,
  };
}

/**
 * Resolve todas as obras ligadas ao mesmo universo da obra atual, separando
 * obras de outros mundos (cross-domain) das do mesmo mundo.
 */
export function resolveWorkUniverseGroup(work = null, allItems = [], { sortMode = 'release' } = {}) {
  if (!work || typeof work !== 'object') {
    return {
      hasUniverse: false,
      universeId: '',
      universeName: '',
      allWorks: [],
      otherWorks: [],
      otherWorldWorks: [],
      progress: computeUniverseProgress([]),
    };
  }

  const { universeId, universeName } = resolveWorkUniverseIdentity(work);
  if (!universeId) {
    return {
      hasUniverse: false,
      universeId: '',
      universeName: '',
      allWorks: [],
      otherWorks: [],
      otherWorldWorks: [],
      progress: computeUniverseProgress([]),
    };
  }

  const workDomain = inferDomainFromWork(work);
  const normTargetName = normalizeKey(universeName);

  const rawMatched = [];
  const seenIds = new Set();

  for (const cand of Array.isArray(allItems) ? allItems : []) {
    if (!cand || cand.inBacklog === false) continue;
    const candId = String(cand.id || '');
    if (candId && seenIds.has(candId)) continue;

    const ident = resolveWorkUniverseIdentity(cand);
    const sameId = Boolean(ident.universeId && ident.universeId === universeId);
    const sameName = Boolean(normTargetName && ident.universeName && normalizeKey(ident.universeName) === normTargetName);

    if (sameId || sameName || (candId && candId === String(work.id || ''))) {
      if (candId) seenIds.add(candId);
      rawMatched.push(cand);
    }
  }

  if (work.id && !seenIds.has(String(work.id))) {
    rawMatched.push(work);
  }

  const sorted = sortUniverseWorks(rawMatched, sortMode).map((item) => {
    const dom = inferDomainFromWork(item);
    const domMeta = getDomainMeta(dom);
    const canonType = normalizeUniverseCanonType(
      item.universeCanonType ?? item.progress_data?.universeCanonType
    );
    return {
      ...item,
      _universeDomain: dom,
      _universeDomainLabel: domMeta?.shortLabel || domMeta?.label || dom,
      _universeOrder: normalizeUniverseOrder(item.universeOrder ?? item.progress_data?.universeOrder),
      _universeCanonType: canonType,
      _universeCanonLabel: getUniverseCanonLabel(canonType),
      _isCrossDomain: dom !== workDomain,
    };
  });

  const otherWorks = sorted.filter((w) => String(w.id) !== String(work.id));
  const otherWorldWorks = otherWorks.filter((w) => w._isCrossDomain);

  return {
    hasUniverse: true,
    universeId,
    universeName,
    allWorks: sorted,
    otherWorks,
    otherWorldWorks,
    progress: computeUniverseProgress(sorted),
  };
}

/**
 * Sugere conexões transmídia locais cruzando franquias e raízes de título já no catálogo
 * em outros domínios (ex.: Livro "Duna", Filme "Duna" e Game "Dune").
 */
export function suggestLocalTransmediaLinks(work = null, allItems = []) {
  if (!work || typeof work !== 'object') return [];
  const workId = String(work.id || '');
  const workDomain = inferDomainFromWork(work);
  const currentIdent = resolveWorkUniverseIdentity(work);

  const franchiseNorm = normalizeKey(work.franchiseName || '');
  const titleStem = normalizeKey(
    String(work.title || '')
      .split(/[:\-–—(]/)[0]
      .trim()
  );

  if (!franchiseNorm && titleStem.length < 4) return [];

  const suggestions = [];
  for (const cand of Array.isArray(allItems) ? allItems : []) {
    if (!cand || cand.inBacklog === false) continue;
    if (String(cand.id || '') === workId) continue;

    const candIdent = resolveWorkUniverseIdentity(cand);
    if (currentIdent.universeId && candIdent.universeId === currentIdent.universeId) {
      continue; // já conectado ao mesmo universo
    }

    const candDomain = inferDomainFromWork(cand);
    const candFranchise = normalizeKey(cand.franchiseName || '');
    const candTitleStem = normalizeKey(
      String(cand.title || '')
        .split(/[:\-–—(]/)[0]
        .trim()
    );

    let reason = '';
    if (franchiseNorm && candFranchise && (candFranchise === franchiseNorm || candFranchise.includes(franchiseNorm) || franchiseNorm.includes(candFranchise))) {
      reason = `Mesma franquia (${work.franchiseName || cand.franchiseName})`;
    } else if (
      candDomain !== workDomain &&
      titleStem.length >= 4 &&
      candTitleStem.length >= 4 &&
      (candTitleStem === titleStem ||
        (titleStem.length >= 5 && candTitleStem.startsWith(titleStem)) ||
        (candTitleStem.length >= 5 && titleStem.startsWith(candTitleStem)))
    ) {
      reason = 'Eco em outro mundo pelo título';
    }

    if (reason) {
      const domMeta = getDomainMeta(candDomain);
      suggestions.push({
        work: cand,
        domain: candDomain,
        domainLabel: domMeta?.shortLabel || domMeta?.label || candDomain,
        isCrossDomain: candDomain !== workDomain,
        reason,
        suggestedUniverseName:
          currentIdent.universeName ||
          String(work.franchiseName || cand.franchiseName || work.title || '').trim(),
      });
    }
  }

  // Prioriza obras de outros mundos (cross-domain)
  return suggestions
    .sort((a, b) => Number(b.isCrossDomain) - Number(a.isCrossDomain))
    .slice(0, 12);
}

/**
 * Monta patch aditivo limpo para vincular uma obra a um universo transmídia.
 */
export function buildUniverseLinkPatch({
  universeName = '',
  universeId = '',
  universeOrder = undefined,
  universeCanonType = undefined,
} = {}) {
  const cleanName = String(universeName || '').trim().slice(0, 120);
  const cleanId = String(universeId || '').trim() || (cleanName ? slugifyUniverseId(cleanName) : '');
  const patch = {
    universeId: cleanId,
    universeName: cleanName,
  };
  if (universeOrder !== undefined) {
    patch.universeOrder = normalizeUniverseOrder(universeOrder);
  }
  if (universeCanonType !== undefined) {
    patch.universeCanonType = normalizeUniverseCanonType(universeCanonType);
  }
  return patch;
}

const WIKIDATA_API_BASE = 'https://www.wikidata.org/w/api.php';

function inferDomainFromWikidataDescription(desc = '') {
  const low = String(desc || '').toLowerCase();
  if (/video\s*game|jogo\s*eletr|rpg|game\b/.test(low)) return { domain: 'games', workType: 'game' };
  if (/soundtrack|album|álbum|trilha\s*sonora|music/.test(low)) return { domain: 'music', workType: 'album' };
  if (/novel|book|manga|mangá|comic|hq|livro|romance|light\s*novel/.test(low)) {
    return { domain: 'reading', workType: /manga|mangá/.test(low) ? 'manga' : 'book' };
  }
  if (/anime/.test(low)) return { domain: 'cinema', workType: 'anime' };
  if (/television|tv\s*series|série/.test(low)) return { domain: 'cinema', workType: 'series' };
  return { domain: 'cinema', workType: 'movie' };
}

/**
 * Consulta relações públicas da Wikidata (sem chave paga) respeitando `isProviderEnabled('wikidata')`.
 * Busca entidades relacionadas por franquia/série/adaptação (P179, P8345, P144, P4969).
 */
export async function fetchWikidataTransmediaSuggestions(
  work = null,
  { allItems = [], signal = undefined, fetchImpl = fetch, storage = null, isOnline = undefined } = {}
) {
  if (!isProviderEnabled('wikidata', { storage })) {
    return { ok: false, disabled: true, offline: false, suggestions: [] };
  }

  const resolvedOnline =
    typeof isOnline === 'boolean'
      ? isOnline
      : typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!resolvedOnline) {
    return { ok: false, disabled: false, offline: true, suggestions: [] };
  }

  const query = String(work?.franchiseName || work?.universeName || work?.title || '').trim();
  if (query.length < 2) {
    return { ok: false, disabled: false, offline: false, suggestions: [] };
  }

  try {
    const searchUrl = `${WIKIDATA_API_BASE}?action=wbsearchentities&search=${encodeURIComponent(
      query
    )}&language=pt&uselang=pt&limit=8&format=json&origin=*`;
    const res = await fetchImpl(searchUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res?.ok) {
      return { ok: false, disabled: false, suggestions: [] };
    }
    const json = await res.json();
    const rawList = Array.isArray(json?.search) ? json.search : [];

    const existingTitles = new Set(
      (Array.isArray(allItems) ? allItems : [])
        .map((w) => normalizeKey(w?.title || ''))
        .filter(Boolean)
    );
    const currentDomain = inferDomainFromWork(work || {});

    const suggestions = [];
    for (const hit of rawList) {
      const label = String(hit?.label || '').trim();
      const desc = String(hit?.description || '').trim();
      if (!label || !desc) continue;
      if (
        !/film|filme|movie|series|série|anime|novel|book|livro|manga|mangá|game|jogo|soundtrack|album|álbum|franchise|franquia/i.test(
          desc
        )
      ) {
        continue;
      }

      const normLabel = normalizeKey(label);
      if (existingTitles.has(normLabel)) continue;

      const inferred = inferDomainFromWikidataDescription(desc);
      const domMeta = getDomainMeta(inferred.domain);
      suggestions.push({
        id: `wd:${hit.id}`,
        wikidataId: hit.id,
        title: label,
        description: desc,
        domain: inferred.domain,
        workType: inferred.workType,
        domainLabel: domMeta?.shortLabel || domMeta?.label || inferred.domain,
        isCrossDomain: inferred.domain !== currentDomain,
        sourceBadge: 'Wikidata',
      });
    }

    return {
      ok: true,
      disabled: false,
      suggestions: suggestions.slice(0, 6),
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return { ok: false, disabled: false, suggestions: [] };
  }
}
