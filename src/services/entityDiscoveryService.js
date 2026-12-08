/**
 * Descoberta e métricas pessoais para Páginas de Diretores e Estúdios
 * (OmniPrism v2.8.0 — Fase 7 / Akashic II).
 *
 * - Métricas pessoais em `tabular-nums`: total catalogado, concluídos, % de completude e nota média.
 * - Diretores (Cinema/Séries): consulta o proxy TMDB existente (`search/multi` + créditos quando há chave direta),
 *   respeitando o switch `isProviderEnabled('tmdb')`.
 * - Estúdios de Anime: consulta GraphQL público da AniList (`Studio(search: $search)`),
 *   respeitando o switch `isProviderEnabled('anilist')`.
 */

import { resolveWorkRatingState } from '../lib/ratingModel.js';
import { fetchTmdbViaProxyOrDirect } from './apiProxyClient.js';
import { isProviderEnabled } from './providerRegistry.js';

const TMDB_IMG_BASE = 'https://image.tmdb.org/t/p/w342';
const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

function normalizeName(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Calcula métricas pessoais consolidadas para um Diretor ou Estúdio a partir das obras no catálogo.
 */
export function computeEntityPersonalMetrics(works = [], { totalKnown = null } = {}) {
  const list = (Array.isArray(works) ? works : []).filter(Boolean);
  const totalCataloged = list.length;
  const completedCount = list.filter((w) => w.status === 'completed').length;

  const ratedScores = list
    .map((w) => resolveWorkRatingState(w))
    .filter((st) => st.hasConfirmedRating && st.score100 !== null)
    .map((st) => st.score100);

  const avgScore100 =
    ratedScores.length > 0
      ? ratedScores.reduce((acc, s) => acc + s, 0) / ratedScores.length
      : null;
  const averageStars =
    avgScore100 !== null ? Math.round((avgScore100 / 20) * 10) / 10 : null;
  const averageStarsPtBr =
    averageStars !== null ? averageStars.toFixed(1).replace('.', ',') : null;

  const parsedKnown = Number(totalKnown);
  const hasKnownTotal = Number.isFinite(parsedKnown) && parsedKnown > 0;
  const denominator = hasKnownTotal ? Math.max(totalCataloged, Math.round(parsedKnown)) : totalCataloged;
  const completenessPct = denominator > 0 ? Math.min(100, Math.round((completedCount / denominator) * 100)) : 0;

  return {
    totalCataloged,
    completedCount,
    totalKnown: hasKnownTotal ? denominator : null,
    completenessPct,
    averageStars,
    averageStarsPtBr,
    ratedCount: ratedScores.length,
  };
}

function mapTmdbMediaItemToCandidate(raw, directorName) {
  if (!raw || typeof raw !== 'object') return null;
  const mediaType = raw.media_type === 'tv' || raw.first_air_date ? 'series' : 'movie';
  const title = String(raw.title || raw.name || '').trim();
  if (!title) return null;
  const dateStr = String(raw.release_date || raw.first_air_date || '').trim();
  const year = dateStr.length >= 4 ? Number(dateStr.slice(0, 4)) : null;

  return {
    id: `tmdb:${mediaType}:${raw.id}`,
    domain: 'cinema',
    workType: mediaType,
    title,
    originalTitle: String(raw.original_title || raw.original_name || '').trim(),
    director: directorName,
    creator: directorName,
    releaseYear: Number.isFinite(year) && year > 1800 ? year : null,
    coverUrl: raw.poster_path ? `${TMDB_IMG_BASE}${raw.poster_path}` : '',
    synopsis: String(raw.overview || '').trim(),
    ids: {
      tmdb: raw.id ? String(raw.id) : undefined,
    },
    sourceBadge: 'TMDB',
  };
}

/**
 * Busca obras de um Diretor via proxy TMDB existente (`search/multi` + `person/{id}/combined_credits`
 * quando chave direta estiver configurada), respeitando `isProviderEnabled('tmdb')`.
 */
export async function fetchDirectorFilmographyFromTmdb(
  directorName = '',
  { tmdbKey = '', signal = undefined, fetchImpl = fetch, storage = null, isOnline = undefined } = {}
) {
  const cleanName = String(directorName || '').trim();
  if (!cleanName || cleanName.length < 2) {
    return { ok: false, disabled: false, offline: false, sourceLabel: 'TMDB', results: [] };
  }
  if (!isProviderEnabled('tmdb', { storage })) {
    return { ok: false, disabled: true, offline: false, sourceLabel: 'TMDB', results: [] };
  }
  const resolvedOnline =
    typeof isOnline === 'boolean'
      ? isOnline
      : typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!resolvedOnline) {
    return { ok: false, disabled: false, offline: true, sourceLabel: 'TMDB', results: [] };
  }

  try {
    const searchRes = await fetchTmdbViaProxyOrDirect(
      'search/multi',
      { query: cleanName, language: 'pt-BR', include_adult: 'false' },
      { directApiKey: tmdbKey, signal, fetchImpl, storage }
    );
    if (!searchRes?.ok || !searchRes.res) {
      return { ok: false, disabled: false, sourceLabel: 'TMDB', results: [] };
    }
    const payload = await searchRes.res.json();
    const rawResults = Array.isArray(payload?.results) ? payload.results : [];
    const normTarget = normalizeName(cleanName);

    const persons = rawResults.filter((r) => r?.media_type === 'person');
    const matchedPerson =
      persons.find((p) => normalizeName(p.name) === normTarget) ||
      persons.find((p) => String(p.known_for_department || '').toLowerCase() === 'directing') ||
      persons[0] ||
      null;

    const candidates = [];
    const seen = new Set();
    const pushCand = (cand) => {
      if (!cand?.title) return;
      const k = `${cand.workType}:${normalizeName(cand.title)}:${cand.releaseYear || ''}`;
      if (seen.has(k)) return;
      seen.add(k);
      candidates.push(cand);
    };

    // Se houver chave direta configurada e ID da pessoa, consulta filmografia completa de Direção
    if (matchedPerson?.id && String(tmdbKey || '').trim()) {
      try {
        const creditsRes = await fetchTmdbViaProxyOrDirect(
          `person/${matchedPerson.id}/combined_credits`,
          { language: 'pt-BR' },
          { directApiKey: tmdbKey, signal, fetchImpl, storage, forceProxy: false }
        );
        if (creditsRes?.ok && creditsRes.res) {
          const creditsJson = await creditsRes.res.json();
          const crew = Array.isArray(creditsJson?.crew) ? creditsJson.crew : [];
          crew
            .filter((entry) =>
              /director|creator|showrunner/i.test(String(entry?.job || entry?.department || ''))
            )
            .sort((a, b) => (Number(b.popularity) || 0) - (Number(a.popularity) || 0))
            .slice(0, 30)
            .forEach((entry) => pushCand(mapTmdbMediaItemToCandidate(entry, cleanName)));
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    // Obras `known_for` retornadas diretamente pelo proxy `search/multi`
    if (Array.isArray(matchedPerson?.known_for)) {
      matchedPerson.known_for.forEach((kf) => pushCand(mapTmdbMediaItemToCandidate(kf, cleanName)));
    }

    // Filmes/séries diretos caso `known_for` seja curto
    rawResults
      .filter((r) => r?.media_type === 'movie' || r?.media_type === 'tv')
      .slice(0, 12)
      .forEach((entry) => pushCand(mapTmdbMediaItemToCandidate(entry, cleanName)));

    return {
      ok: candidates.length > 0,
      disabled: false,
      sourceLabel: 'TMDB',
      isComplete: Boolean(matchedPerson?.id && String(tmdbKey || '').trim() && candidates.length >= 3),
      results: candidates.slice(0, 28),
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return { ok: false, disabled: false, sourceLabel: 'TMDB', results: [] };
  }
}

const ANILIST_STUDIO_QUERY = `
query ($search: String) {
  Studio(search: $search) {
    id
    name
    isAnimationStudio
    media(sort: POPULARITY_DESC, perPage: 25) {
      nodes {
        id
        format
        episodes
        startDate { year }
        title { romaji english native }
        coverImage { large medium }
      }
    }
  }
}
`;

/**
 * Busca catálogo de um Estúdio de Anime via AniList GraphQL público,
 * respeitando o switch `isProviderEnabled('anilist')`.
 */
export async function fetchAnimeStudioCatalogFromAniList(
  studioName = '',
  { signal = undefined, fetchImpl = fetch, storage = null, isOnline = undefined } = {}
) {
  const cleanName = String(studioName || '').trim();
  if (!cleanName || cleanName.length < 2) {
    return { ok: false, disabled: false, offline: false, sourceLabel: 'AniList', results: [] };
  }
  if (!isProviderEnabled('anilist', { storage })) {
    return { ok: false, disabled: true, offline: false, sourceLabel: 'AniList', results: [] };
  }
  const resolvedOnline =
    typeof isOnline === 'boolean'
      ? isOnline
      : typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!resolvedOnline) {
    return { ok: false, disabled: false, offline: true, sourceLabel: 'AniList', results: [] };
  }

  try {
    const res = await fetchImpl(ANILIST_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: ANILIST_STUDIO_QUERY,
        variables: { search: cleanName },
      }),
      signal,
    });
    if (!res?.ok) {
      return { ok: false, disabled: false, sourceLabel: 'AniList', results: [] };
    }
    const json = await res.json();
    const studio = json?.data?.Studio;
    const nodes = Array.isArray(studio?.media?.nodes) ? studio.media.nodes : [];

    const results = nodes
      .map((node) => {
        const title = String(
          node?.title?.english || node?.title?.romaji || node?.title?.native || ''
        ).trim();
        if (!title) return null;
        return {
          id: `anilist:${node.id}`,
          domain: 'cinema',
          workType: 'anime',
          title,
          originalTitle: String(node?.title?.romaji || node?.title?.native || '').trim(),
          studio: studio?.name || cleanName,
          creator: studio?.name || cleanName,
          releaseYear: Number(node?.startDate?.year) || null,
          totalEpisodes: Number(node?.episodes) > 0 ? Number(node.episodes) : null,
          coverUrl: node?.coverImage?.large || node?.coverImage?.medium || '',
          ids: {
            anilist: node?.id ? String(node.id) : undefined,
          },
          sourceBadge: 'AniList',
        };
      })
      .filter(Boolean);

    return {
      ok: results.length > 0,
      disabled: false,
      sourceLabel: 'AniList',
      studioOfficialName: studio?.name || cleanName,
      isComplete: results.length > 0,
      results,
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return { ok: false, disabled: false, sourceLabel: 'AniList', results: [] };
  }
}

/**
 * Roteador unificado de descoberta para Diretores (TMDB) e Estúdios (AniList / TMDB).
 */
export async function discoverEntityCatalogWorks({
  name = '',
  role = 'director',
  domain = 'cinema',
  tmdbKey = '',
  signal = undefined,
  fetchImpl = fetch,
  storage = null,
  isOnline = undefined,
} = {}) {
  if (role === 'director' && domain === 'cinema') {
    return fetchDirectorFilmographyFromTmdb(name, { tmdbKey, signal, fetchImpl, storage, isOnline });
  }

  if (role === 'studio' && domain === 'cinema') {
    const anilistRes = await fetchAnimeStudioCatalogFromAniList(name, {
      signal,
      fetchImpl,
      storage,
      isOnline,
    });
    if (anilistRes.offline) {
      return anilistRes;
    }
    if (anilistRes.ok && anilistRes.results.length > 0) {
      return anilistRes;
    }
    return fetchDirectorFilmographyFromTmdb(name, { tmdbKey, signal, fetchImpl, storage, isOnline });
  }

  return { ok: false, disabled: false, offline: false, sourceLabel: null, results: [] };
}
