/**
 * Helpers puros de experiencia rica por mundo (OmniPrism v2.9.0 — Etapa 9B):
 * - Series & Anime: virada automatica de temporada, arco atual, modo de acompanhamento e fillers
 * - Jogos: sessoes de jogatina (horas + diario), plataforma ativa, loja/origem e objetivo atual
 * - Filmes: duracao Xh Ym e local/meio de exibicao
 * - Estante: filtros contextuais inteligentes por mundo (ocultos quando "Todos" esta ativo)
 */

import {
  inferDomainFromWork,
  normalizeWorkTypeForDomain,
} from '../config/domainConfig.js';
import { getTodayLocalISO, isEpisodicWork } from '../utils/backlogHelpers.js';
import { extractAkashicWorkFields, hasPhysicalOwnership } from './akashicFields.js';

export const ANIME_WATCH_MODE_OPTIONS = Object.freeze([
  { id: '', label: 'Não definido' },
  { id: 'weekly', label: 'Em exibição semanal' },
  { id: 'binge', label: 'Maratonando' },
  { id: 'waiting_season', label: 'Aguardando nova temporada' },
]);

export const GAME_ACTIVE_PLATFORMS = Object.freeze([
  'PC',
  'PS5',
  'PS4',
  'Switch',
  'Mobile',
  'Retro/Emulador',
]);

export const GAME_STORE_ORIGINS = Object.freeze([
  'Steam',
  'Epic',
  'PSN',
  'GOG',
  'Mídia Física',
  'Emulador',
]);

export const GAME_GOAL_OPTIONS = Object.freeze([
  { id: 'main_story', label: 'História Principal' },
  { id: 'platinum_100', label: '100% / Platina' },
  { id: 'post_game', label: 'Pós-jogo' },
  { id: 'multiplayer', label: 'Multiplayer' },
]);

export const MOVIE_WATCH_VENUE_OPTIONS = Object.freeze([
  { id: 'cinema', label: 'Cinema' },
  { id: 'streaming', label: 'Streaming' },
  { id: 'physical', label: 'Mídia Física' },
]);

const ANIME_MODE_LABELS = new Map(ANIME_WATCH_MODE_OPTIONS.map((o) => [o.id, o.label]));
const GAME_GOAL_LABELS = new Map(GAME_GOAL_OPTIONS.map((o) => [o.id, o.label]));
const MOVIE_VENUE_LABELS = new Map(MOVIE_WATCH_VENUE_OPTIONS.map((o) => [o.id, o.label]));

export function getAnimeWatchModeLabel(mode) {
  return ANIME_MODE_LABELS.get(String(mode || '').trim()) || '';
}

export function getGameGoalLabel(goal) {
  return GAME_GOAL_LABELS.get(String(goal || '').trim()) || '';
}

export function getMovieWatchVenueLabel(venue) {
  const clean = String(venue || '').trim().toLowerCase();
  if (MOVIE_VENUE_LABELS.has(clean)) return MOVIE_VENUE_LABELS.get(clean);
  if (clean.includes('cinema')) return 'Cinema';
  if (clean.includes('stream')) return 'Streaming';
  if (clean.includes('blu') || clean.includes('dvd') || clean.includes('físic') || clean.includes('fisic')) {
    return 'Mídia Física';
  }
  return String(venue || '').trim();
}

/**
 * Resolve quantos episodios existem na temporada `seasonNum` (1-based).
 */
export function resolveSeasonEpisodeLimit(work = {}, seasonNum = 1) {
  const sIdx = Math.max(0, Math.floor(Number(seasonNum) || 1) - 1);
  if (Array.isArray(work.episodesPerSeason) && work.episodesPerSeason.length > 0) {
    const entry = work.episodesPerSeason[sIdx];
    const count =
      typeof entry === 'number'
        ? entry
        : Number(entry?.episodeCount ?? entry?.episodes ?? entry?.count ?? 0);
    if (Number.isFinite(count) && count > 0) return Math.round(count);
  }
  const totalSeasons = Math.max(1, Math.round(Number(work.totalSeasons) || 1));
  const totalEpisodes = Math.max(0, Math.round(Number(work.totalEpisodes) || 0));
  if (totalEpisodes > 0) {
    return Math.max(1, Math.ceil(totalEpisodes / totalSeasons));
  }
  return 0;
}

/**
 * Formata a pilula visual limpa de Temporada e Episodio (ex.: `T2 · Ep 14/24`).
 */
export function formatSeriesSeasonEpisodePill(work = {}) {
  const curSeason = Math.max(1, Math.round(Number(work.currentSeason) || 1));
  const curEp = Math.max(0, Math.round(Number(work.currentEpisode) || 0));
  const seasonCap = resolveSeasonEpisodeLimit(work, curSeason);
  const totalEps = Math.max(0, Math.round(Number(work.totalEpisodes) || 0));
  const denominator =
    Number(work.totalSeasons || 1) > 1 && seasonCap > 0
      ? seasonCap
      : totalEps > 0
        ? totalEps
        : seasonCap;

  return denominator > 0 ? `T${curSeason} · Ep ${curEp}/${denominator}` : `T${curSeason} · Ep ${curEp}`;
}

/**
 * Avanca +1 episodio com virada automatica para a proxima temporada quando o ultimo
 * episodio da temporada atual termina (ou conclui a obra na ultima temporada).
 */
export function advanceSmartEpisodeWithSeasonRollover(
  work = {},
  { todayIso = null, nowIso = null } = {}
) {
  if (!work || typeof work !== 'object') return null;
  const today = todayIso || getTodayLocalISO();
  const stamp = nowIso || new Date().toISOString();

  const prevSeason = Math.max(1, Math.round(Number(work.currentSeason) || 1));
  const totalSeasons = Math.max(prevSeason, Math.round(Number(work.totalSeasons) || 1));
  const prevEp = Math.max(0, Math.round(Number(work.currentEpisode) || 0));
  const seasonCap = resolveSeasonEpisodeLimit(work, prevSeason);
  const totalEpisodes = Math.max(0, Math.round(Number(work.totalEpisodes) || 0));

  const prevWatched =
    work.watchedEpisodes && typeof work.watchedEpisodes === 'object'
      ? { ...work.watchedEpisodes }
      : {};

  const undoSnapshot = {
    currentSeason: prevSeason,
    totalSeasons: Number(work.totalSeasons) || 1,
    currentEpisode: prevEp,
    watchedEpisodes: prevWatched,
    progress: work.progress ?? 0,
    status: work.status,
    completedDate: work.completedDate || null,
    firstCompletedAt: work.firstCompletedAt || null,
    startDate: work.startDate || null,
    updatedAt: work.updatedAt || null,
  };

  let nextSeason = prevSeason;
  let nextEp = prevEp + 1;
  let rolledOverSeason = false;
  let completedWork = false;

  if (seasonCap > 0 && prevEp >= seasonCap) {
    if (prevSeason < totalSeasons) {
      nextSeason = prevSeason + 1;
      nextEp = 1;
      rolledOverSeason = true;
    } else {
      nextEp = seasonCap;
      completedWork = true;
    }
  } else if (seasonCap > 0 && nextEp >= seasonCap && prevSeason >= totalSeasons) {
    completedWork = true;
  }

  const nextWatched = { ...prevWatched };
  const seasonList = Array.isArray(nextWatched[nextSeason]) ? [...nextWatched[nextSeason]] : [];
  if (nextEp > 0 && !seasonList.includes(nextEp)) {
    seasonList.push(nextEp);
    seasonList.sort((a, b) => a - b);
  }
  nextWatched[nextSeason] = seasonList;

  // Calcula progresso geral estimado entre todas as temporadas
  let computedProgress = Number(work.progress) || 0;
  if (completedWork) {
    computedProgress = 100;
  } else if (totalEpisodes > 0) {
    let watchedBefore = 0;
    for (let s = 1; s < nextSeason; s += 1) {
      watchedBefore += resolveSeasonEpisodeLimit(work, s) || 0;
    }
    const totalDone = Math.min(totalEpisodes, watchedBefore + nextEp);
    computedProgress = Math.max(1, Math.min(99, Math.round((totalDone / totalEpisodes) * 100)));
  } else if (seasonCap > 0) {
    computedProgress = Math.max(1, Math.min(99, Math.round((nextEp / seasonCap) * 100)));
  }

  const patch = {
    currentSeason: nextSeason,
    currentEpisode: nextEp,
    watchedEpisodes: nextWatched,
    progress: computedProgress,
    status: completedWork ? 'completed' : work.status === 'queued' ? 'playing' : work.status,
    startDate: work.startDate || today,
    ...(completedWork
      ? {
          completedDate: work.completedDate || today,
          firstCompletedAt: work.firstCompletedAt || today,
        }
      : {}),
    updatedAt: stamp,
  };

  const pillLabel = formatSeriesSeasonEpisodePill({ ...work, ...patch });
  const toastMessage = completedWork
    ? `${work.title}: obra concluída (${pillLabel})`
    : rolledOverSeason
      ? `${work.title}: iniciou Temporada ${nextSeason} (${pillLabel})`
      : `${work.title}: avançou para ${pillLabel}`;

  return {
    patch,
    undoSnapshot,
    rolledOverSeason,
    completedWork,
    pillLabel,
    toastMessage,
  };
}

/**
 * Registra uma sessao de jogatina somando automaticamente as horas jogadas (`hoursPlayed`)
 * e alimentando a linha do tempo `playSessions`.
 */
export function appendGamePlaySession(
  work = {},
  {
    minutes = 30,
    note = '',
    date = null,
    platform = '',
    id = null,
    nowIso = null,
  } = {}
) {
  if (!work || typeof work !== 'object') return null;
  const safeMinutes = Math.max(1, Math.min(1440, Math.round(Number(minutes) || 0)));
  const addedHours = Math.round((safeMinutes / 60) * 100) / 100;
  const prevHours = Math.max(0, Number(work.hoursPlayed) || 0);
  const nextHours = Number((prevHours + addedHours).toFixed(1));
  const today = date || getTodayLocalISO();
  const stamp = nowIso || new Date().toISOString();

  const prevSessions = Array.isArray(work.playSessions) ? [...work.playSessions] : [];
  const session = {
    id: String(id || `gs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    minutes: safeMinutes,
    hours: addedHours,
    date: String(today).slice(0, 10),
    note: String(note || '').trim().slice(0, 200),
    platform: String(platform || work.gamePlatform || work.platform || '').trim().slice(0, 48),
    createdAt: stamp,
  };

  const nextSessions = [session, ...prevSessions].slice(0, 120);

  const undoSnapshot = {
    hoursPlayed: prevHours,
    playSessions: prevSessions,
    status: work.status,
    startDate: work.startDate || null,
    updatedAt: work.updatedAt || null,
  };

  const patch = {
    hoursPlayed: nextHours,
    playSessions: nextSessions,
    status: work.status === 'queued' ? 'playing' : work.status,
    startDate: work.startDate || today,
    updatedAt: stamp,
  };

  const durationText =
    safeMinutes >= 60
      ? `${Math.floor(safeMinutes / 60)}h${safeMinutes % 60 > 0 ? ` ${safeMinutes % 60}m` : ''}`
      : `${safeMinutes} min`;

  return {
    session,
    patch,
    undoSnapshot,
    toastMessage: `${work.title}: +${durationText} registrados (${nextHours}h totais)`,
  };
}

/**
 * Formata duracao de filme em `Xh Ym` (ex.: `2h 28m`, `52m`).
 */
export function formatMovieDurationHm(work = {}) {
  const directMinutes = Number(
    work.runtimeMinutes ?? work.durationMinutes ?? work.runtime ?? work.duration
  );
  let totalMinutes = Number.isFinite(directMinutes) && directMinutes > 0 ? Math.round(directMinutes) : 0;
  if (!totalMinutes && Number(work.totalSeconds) > 0) {
    totalMinutes = Math.round(Number(work.totalSeconds) / 60);
  }
  if (totalMinutes <= 0) return '';
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

/**
 * Constroi pilulas contextuais de filtro rapido para um mundo especifico na Estante.
 * Retorna lista vazia quando `selectedDomain === 'all'` para nunca poluir a visao global.
 */
export function buildWorldContextualFilters(selectedDomain = 'all', items = []) {
  if (!selectedDomain || selectedDomain === 'all') return [];
  const list = Array.isArray(items) ? items : [];

  if (selectedDomain === 'games') {
    const pills = [
      { id: 'in_progress', label: 'Em andamento' },
      { id: 'platinum_100', label: 'Platina / 100%' },
    ];
    const platformCounts = new Map();
    for (const item of list) {
      const p = String(item?.gamePlatform || item?.platform || '').trim();
      if (!p) continue;
      platformCounts.set(p, (platformCounts.get(p) || 0) + 1);
    }
    const topPlatforms = Array.from(platformCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name]) => ({ id: `platform:${name}`, label: name }));
    return [...pills, ...topPlatforms];
  }

  if (selectedDomain === 'cinema') {
    return [
      { id: 'airing_weekly', label: 'Em exibição' },
      { id: 'series_anime', label: 'Séries & Anime' },
      { id: 'movies', label: 'Filmes' },
      { id: 'completed', label: 'Concluídos' },
    ];
  }

  if (selectedDomain === 'reading') {
    return [
      { id: 'with_epub', label: 'Com EPUB' },
      { id: 'in_progress', label: 'Em leitura' },
      { id: 'completed', label: 'Concluídos' },
    ];
  }

  if (selectedDomain === 'music') {
    return [
      { id: 'in_progress', label: 'Ouvindo' },
      { id: 'completed', label: 'Concluídos' },
      { id: 'physical', label: 'Mídia Física' },
    ];
  }

  return [];
}

/**
 * Avalia se uma obra satisfaz a pilula contextual ativa do mundo na Estante.
 */
export function matchesWorldContextualFilter(
  item,
  filterId,
  { linkedEpubWorkIds = null } = {}
) {
  if (!filterId || !item) return true;
  const domain = inferDomainFromWork(item);
  const episodic = isEpisodicWork(item);

  if (filterId === 'in_progress') {
    return item.status === 'playing' || item.status === 'in-progress' || item.status === 'rewatching';
  }
  if (filterId === 'completed') {
    return item.status === 'completed';
  }
  if (filterId === 'platinum_100') {
    return (
      item.gameGoal === 'platinum_100' ||
      /100%|platina/i.test(String(item.completionType || '')) ||
      Boolean(item.achievements?.total > 0 && item.achievements?.unlocked >= item.achievements?.total)
    );
  }
  if (filterId.startsWith('platform:')) {
    const wanted = filterId.slice('platform:'.length).toLowerCase();
    const cur = String(item.gamePlatform || item.platform || '').trim().toLowerCase();
    return cur === wanted;
  }
  if (filterId === 'airing_weekly') {
    return (
      item.animeWatchMode === 'weekly' ||
      (domain === 'cinema' && episodic && (item.status === 'playing' || item.status === 'rewatching'))
    );
  }
  if (filterId === 'series_anime') {
    return domain === 'cinema' && episodic;
  }
  if (filterId === 'movies') {
    return domain === 'cinema' && !episodic;
  }
  if (filterId === 'with_epub') {
    if (linkedEpubWorkIds instanceof Set && linkedEpubWorkIds.has(String(item.id))) {
      return true;
    }
    return Boolean(item.localBookId || /e-?book|epub/i.test(String(item.bookFormat || '')));
  }
  if (filterId === 'physical') {
    return /vinil|cd|cassete|físic|fisic|blu-?ray|dvd/i.test(
      String(item.physicalFormat || item.releaseFormat || item.medium || '')
    );
  }

  return true;
}

export const GAME_FILTER_PLATFORM_PRESETS = Object.freeze([
  'PS2',
  'PS4',
  'PS5',
  'PC',
  'Switch',
  'Emulador',
]);

const EMULATOR_HINT_RE =
  /emulador|retroarch|pcsx2|mgba|dolphin|ppsspp|duckstation|citra|yuzu|ryujinx|\bretro\b/i;

function normalizeGamePlatformLabel(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (/^(?:retro\s*\/\s*)?emulador$/i.test(clean)) return 'Emulador';
  const presetMatch = GAME_FILTER_PLATFORM_PRESETS.find(
    (p) => p.toLowerCase() === clean.toLowerCase()
  );
  return presetMatch || clean;
}

/**
 * Avalia uma opção específica de filtro avançado da gaveta "Filtrar" por mundo.
 */
export function matchesWorldAdvancedFilterOption(
  item,
  optionId,
  { linkedEpubWorkIds = null } = {}
) {
  if (!optionId || !item) return true;
  const ak = extractAkashicWorkFields(item);
  const id = String(optionId);

  if (id === 'platform:Emulador') {
    const hay = [
      item.gamePlatform,
      item.platform,
      item.storeOrLauncher,
      item.gameStore,
      item.playMethod,
      ak.playMethod,
    ]
      .filter(Boolean)
      .join(' ');
    return EMULATOR_HINT_RE.test(hay);
  }

  if (id.startsWith('platform:')) {
    const wanted = id.slice('platform:'.length).trim().toLowerCase();
    const candidates = [item.gamePlatform, item.platform]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    return candidates.some((c) => c === wanted);
  }

  if (id === 'platinum_100') {
    return (
      item.gameGoal === 'platinum_100' ||
      /100%|platina/i.test(String(item.completionType || '')) ||
      Boolean(
        item.achievements?.total > 0 &&
          item.achievements?.unlocked >= item.achievements?.total
      )
    );
  }

  if (id === 'main_story') {
    return (
      item.gameGoal === 'main_story' ||
      /hist[oó]ria principal|campanha|zerado/i.test(String(item.completionType || ''))
    );
  }

  if (id === 'multiplayer') {
    return (
      item.gameGoal === 'multiplayer' ||
      /multiplayer|ranked|co-?op|online/i.test(String(item.completionType || ''))
    );
  }

  if (id === 'with_epub') {
    if (linkedEpubWorkIds instanceof Set && linkedEpubWorkIds.has(String(item.id))) {
      return true;
    }
    return Boolean(
      item.localBookId ||
        /\bepub\b|e-?book/i.test(String(item.bookFormat || item.format || ''))
    );
  }

  if (id === 'physical_book') {
    return (
      hasPhysicalOwnership(item) ||
      /f[ií]sic|capa dura|brochura|impresso/i.test(
        String(item.bookFormat || item.format || '')
      )
    );
  }

  if (id === 'kindle') {
    const hay = [
      item.bookFormat,
      item.format,
      item.platform,
      item.storeOrLauncher,
      item.edition,
      ...(Array.isArray(item.tags) ? item.tags : []),
    ]
      .filter(Boolean)
      .join(' ');
    return /kindle|kobo|e-?reader|azw|mobi/i.test(hay);
  }

  if (id === 'rereads' || id === 'rewatched') {
    return (
      item.status === 'rewatching' ||
      Number(item.rewatchCount) > 0 ||
      Boolean(item.wantToRevisit) ||
      (Array.isArray(item.reexperiences) && item.reexperiences.length > 0)
    );
  }

  if (id === 'venue_cinema') {
    const hay = [item.watchVenue, ak.watchVenue, item.medium, ak.medium, item.format]
      .filter(Boolean)
      .join(' ');
    return /cinema|imax|\bsala\b/i.test(hay);
  }

  if (id === 'venue_streaming') {
    const hay = [item.watchVenue, ak.watchVenue, item.medium, ak.medium, item.format]
      .filter(Boolean)
      .join(' ');
    return /stream|netflix|prime|disney|max|hbo|apple tv|mubi|crunchyroll/i.test(hay);
  }

  if (id === 'ongoing_seasons') {
    return (
      isEpisodicWork(item) &&
      (item.status === 'playing' ||
        item.status === 'rewatching' ||
        (Number(item.currentSeason) > 1 && item.status !== 'completed') ||
        (Number(item.currentEpisode) > 0 && item.status !== 'completed'))
    );
  }

  if (id === 'anime_weekly') {
    return (
      item.animeWatchMode === 'weekly' ||
      (normalizeWorkTypeForDomain(item.workType, 'cinema') === 'anime' &&
        /exibi[cç][aã]o|semanal|airing/i.test(String(item.pubStatus || '')))
    );
  }

  if (id === 'anime_binge') {
    return item.animeWatchMode === 'binge';
  }

  if (id === 'anime_completed') {
    const isAnime =
      normalizeWorkTypeForDomain(item.workType, 'cinema') === 'anime' ||
      Boolean(item.animeWatchMode);
    return isAnime && item.status === 'completed';
  }

  if (id === 'music_album') {
    const rawType = String(item.workType || item.mediaType || '').trim().toLowerCase();
    const relFmt = String(item.releaseFormat || item.format || '').trim();
    if (/[áa]lbum/i.test(relFmt)) return true;
    if (/\bep\b|\bsingle\b|faixa|ao vivo|\blive\b|\bshow\b/i.test(relFmt)) return false;
    return rawType === 'album' || (Boolean(rawType) && normalizeWorkTypeForDomain(rawType, 'music') === 'album');
  }

  if (id === 'music_ep') {
    const rawType = String(item.workType || item.mediaType || '').trim().toLowerCase();
    const relFmt = String(item.releaseFormat || item.format || '').trim();
    if (/\bep\b/i.test(relFmt) || rawType === 'ep') return true;
    if (/\bsingle\b|faixa/i.test(relFmt)) return false;
    return rawType === 'ep_single';
  }

  if (id === 'music_single') {
    const rawType = String(item.workType || item.mediaType || '').trim().toLowerCase();
    const relFmt = String(item.releaseFormat || item.format || '').trim();
    if (
      /\bsingle\b|faixa individual/i.test(relFmt) ||
      rawType === 'single' ||
      rawType === 'track'
    ) {
      return true;
    }
    if (/\bep\b/i.test(relFmt)) return false;
    return rawType === 'ep_single';
  }

  if (id === 'music_live') {
    const relFmt = String(item.releaseFormat || item.format || '').trim();
    return (
      normalizeWorkTypeForDomain(item.workType, 'music') === 'live_show' ||
      /ao vivo|\blive\b|\bshow\b/i.test(relFmt)
    );
  }

  return matchesWorldContextualFilter(item, id, { linkedEpubWorkIds });
}

/**
 * Avalia um mapa `{ [groupId]: optionId }` de filtros avançados ativos (combinação AND entre grupos).
 */
export function matchesWorldAdvancedFilters(
  item,
  selectedWorldFilters = {},
  ctx = {}
) {
  if (!item || !selectedWorldFilters || typeof selectedWorldFilters !== 'object') {
    return true;
  }
  const activeOptionIds = Object.values(selectedWorldFilters).filter(
    (v) => typeof v === 'string' && v.trim().length > 0
  );
  if (activeOptionIds.length === 0) return true;
  return activeOptionIds.every((optId) =>
    matchesWorldAdvancedFilterOption(item, optId, ctx)
  );
}

/**
 * Constrói os grupos estruturados de filtros específicos de cada mundo para a gaveta `Filtrar` (`NativeSheet`).
 * Preserva 100% das opções de Games, Livros, Cinema & Séries, Anime e Música sem poluir a barra principal.
 */
export function buildWorldAdvancedFilterGroups(
  selectedDomain = 'all',
  items = [],
  { selectedWorkType = 'all', linkedEpubWorkIds = null } = {}
) {
  if (!selectedDomain || selectedDomain === 'all') return [];
  const list = Array.isArray(items) ? items : [];
  const ctx = { linkedEpubWorkIds };

  const withCounts = (options) =>
    options.map((opt) => ({
      ...opt,
      count: list.reduce(
        (acc, it) =>
          acc + (matchesWorldAdvancedFilterOption(it, opt.id, ctx) ? 1 : 0),
        0
      ),
    }));

  if (selectedDomain === 'games') {
    const seenByLower = new Map();
    const dynamicCounts = new Map();

    for (const item of list) {
      const raw = normalizeGamePlatformLabel(item?.gamePlatform || item?.platform);
      if (raw) {
        const key = raw.toLowerCase();
        if (!seenByLower.has(key)) seenByLower.set(key, raw);
        dynamicCounts.set(key, (dynamicCounts.get(key) || 0) + 1);
      }
      if (matchesWorldAdvancedFilterOption(item, 'platform:Emulador', ctx)) {
        seenByLower.set('emulador', 'Emulador');
      }
    }

    for (const preset of GAME_FILTER_PLATFORM_PRESETS) {
      const key = preset.toLowerCase();
      if (!seenByLower.has(key)) {
        seenByLower.set(key, preset);
      }
    }

    const platformOptions = Array.from(seenByLower.entries())
      .map(([key, label]) => {
        const id = `platform:${label}`;
        const count = list.reduce(
          (acc, it) =>
            acc + (matchesWorldAdvancedFilterOption(it, id, ctx) ? 1 : 0),
          0
        );
        const presetIndex = GAME_FILTER_PLATFORM_PRESETS.findIndex(
          (p) => p.toLowerCase() === key
        );
        return {
          id,
          label,
          count,
          _presetIndex: presetIndex === -1 ? 999 : presetIndex,
          _dynCount: dynamicCounts.get(key) || count,
        };
      })
      .sort((a, b) => {
        if ((b.count > 0) !== (a.count > 0)) return b.count > 0 ? 1 : -1;
        if (b.count !== a.count) return b.count - a.count;
        if (a._presetIndex !== b._presetIndex) return a._presetIndex - b._presetIndex;
        return a.label.localeCompare(b.label, 'pt-BR');
      })
      .map(({ id, label, count }) => ({ id, label, count }));

    return [
      {
        id: 'platform',
        label: 'Plataforma',
        options: platformOptions,
      },
      {
        id: 'gameGoal',
        label: 'Conquista / Objetivo',
        options: withCounts([
          { id: 'platinum_100', label: 'Platina / 100%' },
          { id: 'main_story', label: 'História Principal' },
          { id: 'multiplayer', label: 'Multiplayer' },
        ]),
      },
    ];
  }

  if (selectedDomain === 'reading') {
    return [
      {
        id: 'bookFormat',
        label: 'Formato / Arquivo',
        options: withCounts([
          { id: 'with_epub', label: 'Com EPUB' },
          { id: 'physical_book', label: 'Físico' },
          { id: 'kindle', label: 'Kindle' },
        ]),
      },
      {
        id: 'rereads',
        label: 'Releituras',
        options: withCounts([{ id: 'rereads', label: 'Releituras' }]),
      },
    ];
  }

  if (selectedDomain === 'cinema') {
    const groups = [
      {
        id: 'cinemaContext',
        label: 'Formato / Contexto',
        options: withCounts([
          { id: 'venue_cinema', label: 'Cinema' },
          { id: 'venue_streaming', label: 'Streaming' },
          { id: 'ongoing_seasons', label: 'Temporadas em andamento' },
          { id: 'rewatched', label: 'Reassistidas' },
        ]),
      },
    ];

    if (selectedWorkType !== 'movie') {
      groups.push({
        id: 'animeTracking',
        label: 'Anime · Acompanhamento',
        options: withCounts([
          { id: 'anime_weekly', label: 'Em exibição semanal' },
          { id: 'anime_binge', label: 'Maratonando' },
          { id: 'anime_completed', label: 'Concluídos' },
        ]),
      });
    }

    return groups;
  }

  if (selectedDomain === 'music') {
    return [
      {
        id: 'musicFormat',
        label: 'Formato',
        options: withCounts([
          { id: 'music_album', label: 'Álbum' },
          { id: 'music_ep', label: 'EP' },
          { id: 'music_single', label: 'Single' },
          { id: 'music_live', label: 'Ao vivo' },
        ]),
      },
    ];
  }

  return [];
}

/**
 * Converte o mapa `selectedWorldFilters` em lista legível de chips ativos para exibição discreta na Estante.
 */
export function listActiveWorldAdvancedFilterChips(
  selectedWorldFilters = {},
  groups = []
) {
  if (!selectedWorldFilters || typeof selectedWorldFilters !== 'object') return [];
  const optionLookup = new Map();
  for (const group of Array.isArray(groups) ? groups : []) {
    for (const opt of Array.isArray(group?.options) ? group.options : []) {
      optionLookup.set(`${group.id}::${opt.id}`, {
        groupId: group.id,
        groupLabel: group.label,
        optionId: opt.id,
        label: opt.label,
      });
    }
  }

  const chips = [];
  for (const [groupId, optionId] of Object.entries(selectedWorldFilters)) {
    const cleanOpt = String(optionId || '').trim();
    if (!cleanOpt) continue;
    const found = optionLookup.get(`${groupId}::${cleanOpt}`);
    if (found) {
      chips.push(found);
    } else {
      const fallbackLabel = cleanOpt.startsWith('platform:')
        ? cleanOpt.slice('platform:'.length)
        : cleanOpt;
      chips.push({
        groupId,
        groupLabel: groupId,
        optionId: cleanOpt,
        label: fallbackLabel,
      });
    }
  }
  return chips;
}
