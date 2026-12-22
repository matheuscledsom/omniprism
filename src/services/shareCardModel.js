/**
 * Modelo Puro de Conteúdo do Cartão Glass por Mundo (OmniPrism — Parte 2).
 *
 * 100% puro (sem Canvas/DOM), testável em Node:
 * - Subtítulo "Ano • Criador" adaptado por mundo (Cinema, Série, Anime, Leitura, Games, Música)
 * - Nota pessoal na escala do app (ex.: "4,5/5"); sem nota -> oculta (nunca 0; 0,5 é válida)
 * - Selo de nota pública validado por faixa e prioridade por mundo (somente fontes já salvas)
 * - Observação livre preservando emojis do usuário (vazia/só espaços -> omitida)
 * - Pílulas "Onde & Quando" por mundo sem nunca inventar valores padrão
 * - Formatação de data segura contra fuso horário (AAAA-MM-DD por split, sem `new Date()`)
 */

import { inferDomainFromWork, normalizeDomainId } from '../config/domainConfig.js';
import { extractAkashicWorkFields, normalizeReexperiencesList } from '../lib/akashicFields.js';
import { formatStarsNumber, resolveWorkRatingState } from '../lib/ratingModel.js';
import { getWhereConsumedLabel, resolvePlatformBadge } from './platformBadges.js';
import { resolveReactionTagObjects } from './worldReactionTags.js';

export const SHARE_CARD_BRAND_TEXT = 'Compartilhado via OmniPrism';

const WATCH_VENUE_LABELS = Object.freeze({
  cinema: 'Cinema',
  streaming: 'Streaming',
  physical: 'Mídia física',
});

const WORLD_PILL_LABELS = Object.freeze({
  cinema: Object.freeze({ when: 'Terminei:', where: 'Assistido no:', whereIcon: 'clapperboard' }),
  reading: Object.freeze({ when: 'Terminei:', where: 'Lido no:', whereIcon: 'book' }),
  games: Object.freeze({ when: 'Terminei:', where: 'Jogado no:', whereIcon: 'gamepad' }),
  music: Object.freeze({ when: 'Terminei:', where: 'Ouvido no:', whereIcon: 'headphones' }),
});

/**
 * Formata data para DD/MM/AAAA sem armadilha de fuso horário:
 * - Somente data (`AAAA-MM-DD`): faz split direto da string SEM criar `new Date()`.
 * - ISO com horário ou instância Date: converte usando componentes no fuso local.
 * - Valor inválido ou ausente: retorna `""`.
 */
export function formatShareCardDatePtBr(rawDate) {
  if (rawDate === null || rawDate === undefined || rawDate === '') return '';

  if (rawDate instanceof Date) {
    if (Number.isNaN(rawDate.getTime())) return '';
    const dd = String(rawDate.getDate()).padStart(2, '0');
    const mm = String(rawDate.getMonth() + 1).padStart(2, '0');
    const yyyy = String(rawDate.getFullYear()).padStart(4, '0');
    return `${dd}/${mm}/${yyyy}`;
  }

  const str = String(rawDate).trim();
  if (!str) return '';

  // Já formatado DD/MM/AAAA
  const brMatch = str.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) {
    const day = Number(brMatch[1]);
    const month = Number(brMatch[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${brMatch[1]}/${brMatch[2]}/${brMatch[3]}`;
    }
    return '';
  }

  // Somente data AAAA-MM-DD -> split puro (zero conversão UTC!)
  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const [, yyyy, mm, dd] = dateOnlyMatch;
    const monthNum = Number(mm);
    const dayNum = Number(dd);
    if (monthNum < 1 || monthNum > 12 || dayNum < 1 || dayNum > 31) return '';
    return `${dd}/${mm}/${yyyy}`;
  }

  // ISO com horário (ex.: 2026-12-10T23:30:00.000Z) -> Date no fuso local
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return '';
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const yyyy = String(parsed.getFullYear()).padStart(4, '0');
  return `${dd}/${mm}/${yyyy}`;
}

function normalizeCompareKey(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function extractReleaseYear(work = {}) {
  const candidates = [work.releaseYear, work.year, work.publishedYear];
  for (const cand of candidates) {
    if (cand === null || cand === undefined || cand === '') continue;
    const str = String(cand).trim();
    const m = str.match(/\b(18\d{2}|19\d{2}|20\d{2}|21\d{2})\b/);
    if (m) return m[1];
  }
  return '';
}

function extractCreatorByWorld(work = {}, domain = 'cinema') {
  const workType = String(work?.workType || work?.type || '').trim().toLowerCase();

  if (domain === 'cinema') {
    if (workType === 'anime') {
      return String(
        work.studio || work.animationStudio || work.creator || work.director || ''
      ).trim();
    }
    if (workType === 'series' || workType === 'tv') {
      return String(
        work.creator || work.showrunner || work.director || work.studio || ''
      ).trim();
    }
    return String(work.director || work.creator || work.studio || '').trim();
  }

  if (domain === 'reading') {
    return String(work.author || work.creator || '').trim();
  }

  if (domain === 'games') {
    return String(work.developer || work.studio || work.creator || '').trim();
  }

  if (domain === 'music') {
    return String(work.artist || work.creator || work.author || '').trim();
  }

  return String(
    work.director || work.author || work.artist || work.developer || work.studio || work.creator || ''
  ).trim();
}

/**
 * Monta subtítulo `"Ano • Criador"` respeitando ausência de campos
 * e evitando repetição em Música quando o item é o próprio artista.
 */
export function buildShareSubtitle(work = {}, domain = 'cinema') {
  const cleanDomain = normalizeDomainId(domain || inferDomainFromWork(work));
  const title = String(work?.title || '').trim();
  const year = extractReleaseYear(work);
  let creator = extractCreatorByWorld(work, cleanDomain);

  if (cleanDomain === 'music' && creator && title) {
    if (normalizeCompareKey(creator) === normalizeCompareKey(title)) {
      creator = '';
    }
  }

  if (year && creator) return `${year} • ${creator}`;
  if (year) return year;
  if (creator) return creator;
  return '';
}

/**
 * Nota pessoal na escala do app (5 estrelas, separador decimal vírgula pt-BR).
 * Sem nota ou nota 0 / legacy-default -> retorna `null` (oculta o bloco).
 * 0,5 estrela é nota válida e é exibida como "0,5/5".
 */
export function resolveSharePersonalRating(work = {}) {
  const state = resolveWorkRatingState(work);
  if (!state.hasConfirmedRating || state.stars === null || state.stars <= 0) {
    return null;
  }
  const formattedNumber = formatStarsNumber(state.stars).replace('.', ',');
  return {
    hasRating: true,
    stars: state.stars,
    score100: state.score100,
    formattedNumber,
    formattedValue: `${formattedNumber}/5`,
    decimalSeparator: ',',
    lifeWork: Boolean(state.lifeWork),
  };
}

function parseStrictFiniteNumber(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (!t || /^n\/?a$/i.test(t)) return null;
    const normalized = t.replace(',', '.');
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  return null;
}

function formatDecimalPtBr(num, decimals = 1) {
  const rounded = Number(num.toFixed(decimals));
  if (decimals === 0) return String(Math.round(rounded));
  return rounded.toFixed(decimals).replace('.', ',');
}

const PUBLIC_SOURCE_SPECS = Object.freeze({
  imdb: Object.freeze({ label: 'IMDb', min: 0, max: 10, scaleText: '/10', decimals: 1 }),
  tmdb: Object.freeze({ label: 'TMDB', min: 0, max: 10, scaleText: '/10', decimals: 1 }),
  anilist: Object.freeze({ label: 'AniList', min: 0, max: 100, scaleText: '/100', decimals: 0 }),
  mal: Object.freeze({ label: 'MAL', min: 0, max: 10, scaleText: '/10', decimals: 2 }),
  metacritic: Object.freeze({ label: 'Metacritic', min: 0, max: 100, scaleText: '/100', decimals: 0 }),
  igdb: Object.freeze({ label: 'IGDB', min: 0, max: 100, scaleText: '/100', decimals: 0 }),
  rawg: Object.freeze({ label: 'RAWG', min: 0, max: 5, scaleText: '/5', decimals: 1, altMax: 100 }),
  goodreads: Object.freeze({ label: 'Goodreads', min: 0, max: 5, scaleText: '/5', decimals: 2 }),
  openLibrary: Object.freeze({ label: 'Open Library', min: 0, max: 5, scaleText: '/5', decimals: 1 }),
  googleBooks: Object.freeze({ label: 'Google Books', min: 0, max: 5, scaleText: '/5', decimals: 1 }),
  skoob: Object.freeze({ label: 'Skoob', min: 0, max: 5, scaleText: '/5', decimals: 1 }),
  rottenTomatoes: Object.freeze({ label: 'Rotten Tomatoes', min: 0, max: 100, scaleText: '/100', decimals: 0 }),
  rateYourMusic: Object.freeze({ label: 'RYM', min: 0, max: 5, scaleText: '/5', decimals: 2 }),
  albumOfTheYear: Object.freeze({ label: 'AOTY', min: 0, max: 100, scaleText: '/100', decimals: 0 }),
});

function validatePublicEntry(sourceKey, rawEntry) {
  if (rawEntry === null || rawEntry === undefined) return null;
  const spec = PUBLIC_SOURCE_SPECS[sourceKey];

  const isObj = typeof rawEntry === 'object' && !Array.isArray(rawEntry);
  const rawVal = isObj ? rawEntry.value ?? rawEntry.score ?? rawEntry.rating : rawEntry;
  const num = parseStrictFiniteNumber(rawVal);
  if (num === null) return null;

  if (spec) {
    let maxAllowed = spec.max;
    let scaleText = spec.scaleText;
    let decimals = spec.decimals;

    // RAWG pode vir salvo em escala 0-5 (padrão) ou 0-100 se explicitamente scale: 100
    if (sourceKey === 'rawg' && isObj && Number(rawEntry.scale) === 100) {
      maxAllowed = 100;
      scaleText = '/100';
      decimals = 0;
    }

    if (num < spec.min || num > maxAllowed) return null;
    if (num === 0) return null;

    const displayNum =
      sourceKey === 'mal' || sourceKey === 'goodreads' || sourceKey === 'rateYourMusic'
        ? formatDecimalPtBr(num, Number.isInteger(num * 10) ? 1 : decimals)
        : formatDecimalPtBr(num, decimals);

    return {
      sourceId: sourceKey,
      sourceLabel: spec.label,
      value: num,
      formattedValue: displayNum,
      scaleText,
      displayText: `${spec.label} ${displayNum}${scaleText}`,
    };
  }

  // Fonte genérica salva (ex.: Leitura / Música com objeto { value, scale, label })
  if (isObj) {
    const scale = parseStrictFiniteNumber(rawEntry.scale);
    if (scale === null || ![5, 10, 100].includes(scale)) return null;
    if (num <= 0 || num > scale) return null;
    const label = String(rawEntry.label || sourceKey).trim().slice(0, 24);
    if (!label) return null;
    const decimals = scale === 100 ? 0 : 1;
    const formattedValue = formatDecimalPtBr(num, decimals);
    return {
      sourceId: sourceKey,
      sourceLabel: label,
      value: num,
      formattedValue,
      scaleText: `/${scale}`,
      displayText: `${label} ${formattedValue}/${scale}`,
    };
  }

  return null;
}

/**
 * Seleciona o primeiro selo público válido já salvo na obra, respeitando prioridade por mundo:
 * - Cinema / Séries: IMDb > TMDB
 * - Anime: AniList > MAL
 * - Leitura: fonte salva (Goodreads / Open Library / Google Books / Skoob / outra válida)
 * - Games: Metacritic > IGDB > RAWG
 * - Música: nenhuma (a menos que haja nota salva explícita em externalRatings)
 */
export function resolveSharePublicBadge(work = {}, domain = 'cinema') {
  const cleanDomain = normalizeDomainId(domain || inferDomainFromWork(work));
  const workType = String(work?.workType || work?.type || '').trim().toLowerCase();
  const ext =
    work?.externalRatings && typeof work.externalRatings === 'object'
      ? work.externalRatings
      : {};

  // Combina fontes salvas em work.externalRatings e campos diretos já existentes na obra
  const pool = { ...ext };
  if (pool.metacritic == null && work?.metacritic != null) {
    pool.metacritic = { value: work.metacritic, scale: 100 };
  }
  if (pool.igdb == null && work?.igdbRating != null) {
    pool.igdb = { value: work.igdbRating, scale: 100 };
  }
  if (pool.rawg == null && work?.rawgRating != null) {
    pool.rawg = { value: work.rawgRating, scale: 5 };
  }

  let priority = [];
  if (cleanDomain === 'cinema') {
    priority = workType === 'anime' ? ['anilist', 'mal'] : ['imdb', 'tmdb'];
  } else if (cleanDomain === 'games') {
    priority = ['metacritic', 'igdb', 'rawg'];
  } else if (cleanDomain === 'reading') {
    const knownReading = ['goodreads', 'openLibrary', 'googleBooks', 'skoob'];
    const otherSaved = Object.keys(pool).filter((k) => !knownReading.includes(k));
    priority = [...knownReading, ...otherSaved];
  } else if (cleanDomain === 'music') {
    const knownMusic = ['rateYourMusic', 'albumOfTheYear', 'metacritic'];
    const otherSaved = Object.keys(pool).filter((k) => !knownMusic.includes(k));
    priority = [...knownMusic, ...otherSaved];
  }

  for (const key of priority) {
    if (pool[key] === undefined || pool[key] === null) continue;
    const valid = validatePublicEntry(key, pool[key]);
    if (valid) return valid;
  }

  return null;
}

function getLatestReexperience(work = {}) {
  const raw = work?.reexperiences ?? work?.progress_data?.reexperiences;
  const list = normalizeReexperiencesList(raw);
  if (list.length === 0) return null;

  // Ordena por data ISO descendente (mais recente primeiro); empates mantêm a última entrada registrada
  const indexed = list.map((entry, idx) => ({ entry, idx }));
  indexed.sort((a, b) => {
    const da = a.entry.date || '';
    const db = b.entry.date || '';
    if (da !== db) return db.localeCompare(da);
    return b.idx - a.idx;
  });
  return indexed[0]?.entry || null;
}

function resolveDefaultWhenText(work = {}) {
  const latest = getLatestReexperience(work);
  const candidates = [
    latest?.date,
    work.completedDate,
    work.firstCompletedAt,
    work.completedAt,
    work.watchedDate,
    work.readDate,
    work.playedDate,
    work.listenedDate,
  ];
  for (const cand of candidates) {
    const formatted = formatShareCardDatePtBr(cand);
    if (formatted) return formatted;
  }
  return '';
}

function resolveDefaultWhereText(work = {}, domain = 'cinema') {
  const cleanDomain = normalizeDomainId(domain || inferDomainFromWork(work));
  const latest = getLatestReexperience(work);
  if (latest?.formatSnapshot) {
    return latest.formatSnapshot.trim();
  }

  const ak = extractAkashicWorkFields(work);

  if (cleanDomain === 'cinema') {
    const venueLabel = ak.medium || WATCH_VENUE_LABELS[ak.watchVenue] || ak.watchVenue || '';
    const detail = ak.versionType || ak.audioMode || '';
    if (venueLabel && detail && venueLabel.toLowerCase() !== detail.toLowerCase()) {
      return `${venueLabel} (${detail})`;
    }
    return venueLabel || detail || '';
  }

  if (cleanDomain === 'reading') {
    const bookFormat = String(
      ak.readingMedium || work.bookFormat || work.progress_data?.bookFormat || ''
    ).trim();
    const parts = [bookFormat, ak.binding].filter(Boolean);
    if (parts.length > 0) return parts.join(' · ');
    return ak.physicalFormat || '';
  }

  if (cleanDomain === 'games') {
    const platform = String(ak.gamePlatform || work.platform || '').trim();
    const method = ak.playMethod || '';
    const store = String(ak.gameStore || work.storeOrLauncher || '').trim();
    const parts = [platform, method || store].filter(Boolean);
    return parts.join(' · ');
  }

  if (cleanDomain === 'music') {
    const edition = String(work.editionType || '').trim();
    const releaseFmt = String(work.releaseFormat || '').trim();
    const parts = [ak.audioVenue || ak.physicalFormat, edition || releaseFmt].filter(Boolean);
    return parts.join(' · ');
  }

  return '';
}

export function resolveDefaultShareObservation(work = {}) {
  if (!work || typeof work !== 'object') return '';
  const candidates = [
    work.favoriteQuote,
    work.favoriteScene,
    work.notes,
    Array.isArray(work.quotes) && work.quotes[0]
      ? typeof work.quotes[0] === 'string'
        ? work.quotes[0]
        : work.quotes[0].text
      : '',
  ];
  for (const cand of candidates) {
    const clean = String(cand || '').trim();
    if (clean) return clean;
  }
  return '';
}

function resolveDefaultStartedText(work = {}) {
  const candidates = [
    work.startedReadingAt,
    work.startedAt,
    work.startDate,
    work.progress_data?.startedReadingAt,
    work.progress_data?.startedAt,
  ];
  for (const cand of candidates) {
    const formatted = formatShareCardDatePtBr(cand);
    if (formatted) return formatted;
  }
  return '';
}

function isWorkDropped(work = {}) {
  const st = String(work?.status || '').trim().toLowerCase();
  return st === 'dropped' || Boolean(work?.dropped);
}

/**
 * Constrói o modelo completo e puro do Cartão Glass para qualquer um dos 4 mundos.
 *
 * @param {object} obra
 * @param {string} [mundo]
 * @param {object} [options]
 * @param {boolean} [options.showPublicBadge=true]
 * @param {boolean} [options.showNote=true]
 * @param {boolean} [options.showPills=true]
 * @param {boolean} [options.showDates=true]
 * @param {boolean} [options.showWhere=true]
 * @param {boolean} [options.showTags=true]
 * @param {boolean} [options.showMotif=true]
 * @param {string|null} [options.noteOverride=null]
 * @param {string|null} [options.whenOverride=null]
 * @param {string|null} [options.startedOverride=null]
 * @param {string|null} [options.finishedOverride=null]
 * @param {boolean|null} [options.droppedOverride=null]
 * @param {string|null} [options.whereOverride=null]
 * @param {Array<string>|null} [options.reactionTagsOverride=null]
 */
export function buildShareModel(obra = {}, mundo = null, options = {}) {
  const safeWork = obra && typeof obra === 'object' ? obra : {};
  const domain = normalizeDomainId(mundo || inferDomainFromWork(safeWork));
  const title = String(safeWork.title || 'Sem título').trim() || 'Sem título';
  const subtitle = buildShareSubtitle(safeWork, domain);
  const personalRating = resolveSharePersonalRating(safeWork);

  const showPublicBadge = options.showPublicBadge !== false;
  const showNote = options.showNote !== false;
  const showPills = options.showPills !== false;
  const showDates = showPills && options.showDates !== false;
  const showWhere = showPills && options.showWhere !== false;
  const showTags = options.showTags !== false;
  const showMotif = options.showMotif !== false;

  const publicBadge = showPublicBadge ? resolveSharePublicBadge(safeWork, domain) : null;

  const rawNote =
    options.noteOverride !== undefined && options.noteOverride !== null
      ? String(options.noteOverride)
      : resolveDefaultShareObservation(safeWork);
  const note = showNote ? rawNote.trim() : '';

  const pillLabels = WORLD_PILL_LABELS[domain] || WORLD_PILL_LABELS.cinema;
  const whereLabel = getWhereConsumedLabel(domain);
  const defaultStarted = resolveDefaultStartedText(safeWork);
  const defaultFinished = resolveDefaultWhenText(safeWork);
  const defaultWhere = resolveDefaultWhereText(safeWork, domain);
  const dropped =
    options.droppedOverride !== undefined && options.droppedOverride !== null
      ? Boolean(options.droppedOverride)
      : isWorkDropped(safeWork);

  const resolvedStarted =
    options.startedOverride !== undefined && options.startedOverride !== null
      ? String(options.startedOverride).trim()
      : defaultStarted;

  const explicitFinished =
    options.finishedOverride !== undefined && options.finishedOverride !== null
      ? String(options.finishedOverride).trim()
      : options.whenOverride !== undefined && options.whenOverride !== null
        ? String(options.whenOverride).trim()
        : defaultFinished;
  const resolvedFinished = dropped ? '' : explicitFinished;

  const resolvedWhere =
    options.whereOverride !== undefined && options.whereOverride !== null
      ? String(options.whereOverride).trim()
      : defaultWhere;

  const pills = [];
  if (showDates) {
    if (resolvedStarted) {
      pills.push({
        id: 'started',
        icon: 'calendar',
        label: 'Comecei:',
        value: resolvedStarted,
      });
    }
    if (dropped) {
      pills.push({
        id: 'dropped',
        icon: 'dropped',
        label: '',
        value: 'Desisti',
        tone: 'dropped',
      });
    } else if (resolvedFinished) {
      pills.push({
        id: 'finished',
        icon: 'calendar',
        label: 'Terminei:',
        value: resolvedFinished,
      });
    }
  }

  if (showWhere && resolvedWhere) {
    pills.push({
      id: 'where',
      icon: pillLabels.whereIcon,
      label: whereLabel,
      value: resolvedWhere,
      platformBadge: resolvePlatformBadge(resolvedWhere, domain),
    });
  }

  const rawReactionTags =
    options.reactionTagsOverride !== undefined && options.reactionTagsOverride !== null
      ? options.reactionTagsOverride
      : safeWork.reactionTags ?? safeWork.progress_data?.reactionTags ?? [];
  const reactionTags = showTags ? resolveReactionTagObjects(rawReactionTags, domain) : [];

  const motifSeed = `${safeWork.id || ''}|${title}`;
  const motif = showMotif ? { domain, seedKey: motifSeed } : null;

  return {
    domain,
    title,
    subtitle,
    personalRating,
    publicBadge,
    note,
    reactionTags,
    dropped,
    pills,
    pillDefaults: {
      startedLabel: 'Comecei:',
      finishedLabel: 'Terminei:',
      whenLabel: 'Terminei:',
      whereLabel,
      startedValue: defaultStarted,
      finishedValue: dropped ? '' : defaultFinished,
      whenValue: dropped ? '' : defaultFinished,
      whereValue: defaultWhere,
      dropped,
    },
    motif,
    footer: {
      brandText: SHARE_CARD_BRAND_TEXT,
      motif,
    },
  };
}

// Preferências globais do Cartão Glass (formato, fundo, desfoque, véu — globais, nunca por obra)
export const GLASS_PREFS_STORAGE_KEY = 'omniprism_glass_share_prefs_v1';

const VALID_GLASS_FORMATS = new Set(['story', 'post', 'square']);
const VALID_GLASS_BG_MODES = new Set(['backdrop', 'cover', 'custom', 'gradient']);
const VALID_GLASS_VEIL_MODES = new Set(['auto', 'light', 'dark']);
const VALID_GLASS_BLUR_LEVELS = new Set(['none', 'soft', 'medium', 'strong']);

export function loadGlassSharePrefs(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const defaults = {
    format: 'story',
    backgroundMode: 'cover',
    veilMode: 'auto',
    blurLevel: 'medium',
  };
  if (!storage || typeof storage.getItem !== 'function') return defaults;
  try {
    const raw = storage.getItem(GLASS_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      format: VALID_GLASS_FORMATS.has(parsed?.format) ? parsed.format : defaults.format,
      backgroundMode: VALID_GLASS_BG_MODES.has(parsed?.backgroundMode)
        ? parsed.backgroundMode
        : defaults.backgroundMode,
      veilMode: VALID_GLASS_VEIL_MODES.has(parsed?.veilMode) ? parsed.veilMode : defaults.veilMode,
      blurLevel: VALID_GLASS_BLUR_LEVELS.has(parsed?.blurLevel)
        ? parsed.blurLevel
        : defaults.blurLevel,
    };
  } catch {
    return defaults;
  }
}

export function saveGlassSharePrefs(
  prefs = {},
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    const clean = {
      format: VALID_GLASS_FORMATS.has(prefs.format) ? prefs.format : 'story',
      backgroundMode: VALID_GLASS_BG_MODES.has(prefs.backgroundMode)
        ? prefs.backgroundMode
        : 'cover',
      veilMode: VALID_GLASS_VEIL_MODES.has(prefs.veilMode) ? prefs.veilMode : 'auto',
      blurLevel: VALID_GLASS_BLUR_LEVELS.has(prefs.blurLevel) ? prefs.blurLevel : 'medium',
    };
    storage.setItem(GLASS_PREFS_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}
