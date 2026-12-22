import { inferDomainFromWork, normalizeGameEditionType } from '../config/domainConfig.js';
import { formatStarsNumber, resolveWorkRatingState, score100ToStars } from './ratingModel.js';

// 1.1 — Opções de Formato & Versão por Domínio (Akashic I)
export const CINEMA_VERSION_TYPES = Object.freeze([
  'Teatral',
  "Director's Cut",
  'Estendida',
  'Remaster',
]);

export const CINEMA_MEDIUMS = Object.freeze(['Cinema', 'Streaming', 'Blu-ray/DVD']);

export const CINEMA_AUDIO_MODES = Object.freeze(['Legendado', 'Dublado', 'Dual Áudio']);

export const MUSIC_EDITION_TYPES = Object.freeze([
  'Original',
  'Remaster',
  'Deluxe',
  'Ao Vivo',
]);

export const MUSIC_PHYSICAL_FORMATS = Object.freeze([
  'Digital',
  'Vinil',
  'CD',
  'Cassete',
]);

export const GAMES_AKASHIC_EDITION_OPTIONS = Object.freeze([
  'Original',
  'Remake',
  'Remaster',
  'Port',
  'GOTY',
  'DLC',
]);

export const GAMES_REGIONS = Object.freeze(['NTSC', 'PAL', 'NTSC-J']);

export const GAMES_PLAY_METHODS = Object.freeze([
  'Hardware Original',
  'Emulador',
  'Nuvem/Portátil',
]);

export const READING_BINDINGS = Object.freeze([
  'Capa Dura',
  'Brochura',
  'Colecionador',
  'Omnibus',
  'Tankobon',
]);

export const READING_AKASHIC_BOOK_FORMATS = Object.freeze([
  'Físico',
  'E-book',
  'Audiobook',
]);

// 1.3 — Opções de Mídia Física & Posse
export const OWNERSHIP_STATUS_OPTIONS = Object.freeze([
  { id: 'none', label: 'Não informado' },
  { id: 'owned', label: 'Na coleção (Possuo)' },
  { id: 'wishlist', label: 'Lista de desejos' },
  { id: 'lent', label: 'Emprestado' },
  { id: 'digital', label: 'Digital' },
  { id: 'sold', label: 'Vendido / Doado' },
]);

export const OWNERSHIP_CONDITION_OPTIONS = Object.freeze([
  { id: '', label: 'Não informada' },
  { id: 'sealed', label: 'Lacrado' },
  { id: 'like_new', label: 'Como novo' },
  { id: 'good', label: 'Bom' },
  { id: 'fair', label: 'Regular' },
]);

// 2.1 — Opções de Universo Transmídia (Akashic II — Fase 7)
export const UNIVERSE_CANON_TYPE_OPTIONS = Object.freeze([
  { id: '', label: 'Não definido' },
  { id: 'canon', label: 'Canônico' },
  { id: 'filler', label: 'Filler' },
  { id: 'special', label: 'Especial' },
]);

const VALID_UNIVERSE_CANON_TYPES = new Set(['canon', 'filler', 'special']);
const UNIVERSE_CANON_LABEL_MAP = new Map(
  UNIVERSE_CANON_TYPE_OPTIONS.map((opt) => [opt.id, opt.label])
);

export function normalizeUniverseCanonType(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  return VALID_UNIVERSE_CANON_TYPES.has(clean) ? clean : '';
}

export function getUniverseCanonLabel(type) {
  const clean = normalizeUniverseCanonType(type);
  if (!clean) return '';
  return UNIVERSE_CANON_LABEL_MAP.get(clean) || '';
}

export function normalizeUniverseOrder(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(9999, Math.round(num * 10) / 10);
}

export function slugifyUniverseId(rawName = '') {
  const slug = String(rawName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug ? `univ:${slug}` : '';
}

const VALID_OWNERSHIP_STATUSES = new Set(['none', 'owned', 'wishlist', 'lent', 'digital', 'sold']);
const VALID_OWNERSHIP_CONDITIONS = new Set(['sealed', 'like_new', 'good', 'fair']);

const OWNERSHIP_STATUS_ALIASES = new Map([
  ['meu', 'owned'],
  ['emprestado', 'lent'],
  ['digital', 'digital'],
]);

const OWNERSHIP_STATUS_LABEL_MAP = new Map(
  OWNERSHIP_STATUS_OPTIONS.map((opt) => [opt.id, opt.label])
);
const OWNERSHIP_CONDITION_LABEL_MAP = new Map(
  OWNERSHIP_CONDITION_OPTIONS.map((opt) => [opt.id, opt.label])
);

export function normalizeOwnershipStatus(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return 'none';
  if (OWNERSHIP_STATUS_ALIASES.has(clean)) return OWNERSHIP_STATUS_ALIASES.get(clean);
  return VALID_OWNERSHIP_STATUSES.has(clean) ? clean : 'none';
}

export function normalizeOwnershipCondition(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  return VALID_OWNERSHIP_CONDITIONS.has(clean) ? clean : '';
}

function sanitizeShortIsoDate(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const isoMatch = clean.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = Date.parse(clean);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function sanitizeRating100OrNull(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function normalizeReexperienceEntry(raw, index = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const date = sanitizeShortIsoDate(raw.date);
  const rating = sanitizeRating100OrNull(raw.rating);
  const note = String(raw.note || '').trim().slice(0, 400);
  const formatSnapshot = String(raw.formatSnapshot || '').trim().slice(0, 140);
  const id = String(raw.id || `reexp-${date || 'nodate'}-${index}`).trim();
  if (!date && rating === null && !note && !formatSnapshot) return null;
  return {
    id,
    date,
    rating,
    note,
    formatSnapshot,
  };
}

export function normalizeReexperiencesList(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  raw.forEach((entry, idx) => {
    const clean = normalizeReexperienceEntry(entry, idx);
    if (!clean) return;
    const key = clean.id;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  });
  return out;
}

/**
 * Extrai e normaliza todos os campos opcionais aditivos do Akashic I (Fase 6 Bloco 1).
 * Registros legados sem esses campos recebem defaults vazios/neutros sem mutacao destrutiva.
 */
export function extractAkashicWorkFields(raw = {}, fallbackPd = null) {
  const pd =
    fallbackPd && typeof fallbackPd === 'object'
      ? fallbackPd
      : raw?.progress_data && typeof raw.progress_data === 'object'
        ? raw.progress_data
        : {};

  const pick = (camel, snake = null) => {
    if (raw?.[camel] !== undefined) return raw[camel];
    if (snake && raw?.[snake] !== undefined) return raw[snake];
    if (pd?.[camel] !== undefined) return pd[camel];
    if (snake && pd?.[snake] !== undefined) return pd[snake];
    return undefined;
  };

  const versionType = String(pick('versionType', 'version_type') || '').trim();
  const medium = String(pick('medium') || '').trim();
  const audioMode = String(pick('audioMode', 'audio_mode') || '').trim();
  const physicalFormat = String(pick('physicalFormat', 'physical_format') || '').trim();
  const region = String(pick('region') || '').trim();
  const playMethod = String(pick('playMethod', 'play_method') || '').trim();
  const binding = String(pick('binding') || '').trim();

  const reexperiences = normalizeReexperiencesList(pick('reexperiences'));

  const ownershipStatus = normalizeOwnershipStatus(
    pick('ownershipStatus', 'ownership_status')
  );
  const condition = normalizeOwnershipCondition(pick('condition'));
  const locationOrBorrower = String(
    pick('locationOrBorrower', 'location_or_borrower') || ''
  )
    .trim()
    .slice(0, 140);
  const lentDate = sanitizeShortIsoDate(pick('lentDate', 'lent_date'));

  // Akashic II — Universo Transmídia (Fase 7, aditivos e opcionais no progress_data JSONB)
  const universeName = String(pick('universeName', 'universe_name') || '')
    .trim()
    .slice(0, 120);
  const rawUniverseId = String(pick('universeId', 'universe_id') || '')
    .trim()
    .slice(0, 80);
  const universeId = rawUniverseId || (universeName ? slugifyUniverseId(universeName) : '');
  const universeOrder = normalizeUniverseOrder(pick('universeOrder', 'universe_order'));
  const universeCanonType = normalizeUniverseCanonType(
    pick('universeCanonType', 'universe_canon_type')
  );

  // Mundos Ricos (v2.9.0 Etapa 9B — aditivos e opcionais no progress_data JSONB)
  const currentArc = String(pick('currentArc', 'current_arc') || '').trim().slice(0, 80);
  const rawAnimeMode = String(pick('animeWatchMode', 'anime_watch_mode') || '').trim();
  const animeWatchMode = ['weekly', 'binge', 'waiting_season'].includes(rawAnimeMode)
    ? rawAnimeMode
    : '';
  const rawFillers = Number(pick('skippedFillersCount', 'skipped_fillers_count'));
  const skippedFillersCount = Number.isFinite(rawFillers) && rawFillers > 0 ? Math.round(rawFillers) : 0;

  const gamePlatform = String(pick('gamePlatform', 'game_platform') || '').trim().slice(0, 48);
  const gameStore = String(pick('gameStore', 'game_store') || '').trim().slice(0, 48);
  const rawGameGoal = String(pick('gameGoal', 'game_goal') || '').trim();
  const lowGameGoal = rawGameGoal.toLowerCase();
  const gameGoal = ['main_story', 'platinum_100', 'post_game', 'multiplayer'].includes(rawGameGoal)
    ? rawGameGoal
    : lowGameGoal === 'história principal' || lowGameGoal === 'historia principal'
      ? 'main_story'
      : lowGameGoal === '100% / platina' || lowGameGoal === 'platina / 100%'
        ? 'platinum_100'
        : lowGameGoal === 'pós-jogo' || lowGameGoal === 'pos-jogo'
          ? 'post_game'
          : lowGameGoal === 'multiplayer'
            ? 'multiplayer'
            : '';
  const playMode = String(pick('playMode', 'play_mode') || '').trim().slice(0, 36);
  const rawPlaySessions = pick('playSessions', 'play_sessions');
  const playSessions = Array.isArray(rawPlaySessions)
    ? rawPlaySessions
        .filter((s) => s && typeof s === 'object' && Number(s.minutes ?? s.durationMinutes) > 0)
        .slice(0, 120)
        .map((s, idx) => {
          const safeMins = Math.max(
            1,
            Math.min(1440, Math.round(Number(s.minutes ?? s.durationMinutes)))
          );
          return {
            id: String(s.id || `gs-${idx}`),
            minutes: safeMins,
            hours: Math.round((safeMins / 60) * 100) / 100,
            date: sanitizeShortIsoDate(s.date),
            note: String(s.note || '').trim().slice(0, 200),
            platform: String(s.platform || '').trim().slice(0, 48),
            createdAt: typeof s.createdAt === 'string' ? s.createdAt : '',
          };
        })
    : [];

  const rawVenueTrimmed = String(pick('watchVenue', 'watch_venue') || '').trim().slice(0, 48);
  const lowVenue = rawVenueTrimmed.toLowerCase();
  const watchVenue = ['cinema', 'streaming', 'physical'].includes(lowVenue) &&
    rawVenueTrimmed === lowVenue
    ? lowVenue
    : rawVenueTrimmed;
  const company = String(pick('company') || '').trim().slice(0, 48);
  const readingMedium = String(pick('readingMedium', 'reading_medium') || '')
    .trim()
    .slice(0, 48);
  const translatorOrEdition = String(
    pick('translatorOrEdition', 'translator_or_edition') || ''
  )
    .trim()
    .slice(0, 120);
  const audioVenue = String(pick('audioVenue', 'audio_venue') || '').trim().slice(0, 48);
  const listenContext = String(pick('listenContext', 'listen_context') || '')
    .trim()
    .slice(0, 36);
  const favoriteQuote = String(pick('favoriteQuote', 'favorite_quote') || '')
    .trim()
    .slice(0, 400);
  const hasSpoiler = Boolean(pick('hasSpoiler', 'has_spoiler'));
  const isPriority = Boolean(pick('isPriority', 'is_priority'));

  const rawReactionTags = pick('reactionTags', 'reaction_tags');
  const reactionTags = Array.isArray(rawReactionTags)
    ? Array.from(
        new Set(
          rawReactionTags
            .map((t) => String(typeof t === 'object' && t !== null ? t.id || t.label || '' : t || '').trim().slice(0, 60))
            .filter(Boolean)
        )
      ).slice(0, 3)
    : [];

  return {
    versionType,
    medium,
    audioMode,
    physicalFormat,
    region,
    playMethod,
    binding,
    reexperiences,
    ownershipStatus,
    condition,
    locationOrBorrower,
    lentDate,
    universeId,
    universeName,
    universeOrder,
    universeCanonType,
    currentArc,
    animeWatchMode,
    skippedFillersCount,
    gamePlatform,
    gameStore,
    gameGoal,
    playMode,
    playSessions,
    watchVenue,
    company,
    readingMedium,
    translatorOrEdition,
    audioVenue,
    listenContext,
    favoriteQuote,
    hasSpoiler,
    isPriority,
    reactionTags,
  };
}

export function hasPhysicalOwnership(work = {}) {
  const status = normalizeOwnershipStatus(
    work?.ownershipStatus ?? work?.progress_data?.ownershipStatus
  );
  return status !== 'none' && status !== 'digital';
}

export function getOwnershipStatusLabel(status) {
  const clean = normalizeOwnershipStatus(status);
  return OWNERSHIP_STATUS_LABEL_MAP.get(clean) || 'Não informado';
}

export function getOwnershipConditionLabel(condition) {
  const clean = normalizeOwnershipCondition(condition);
  return OWNERSHIP_CONDITION_LABEL_MAP.get(clean) || '';
}

export function buildOwnershipSummary(work = {}) {
  const status = normalizeOwnershipStatus(
    work?.ownershipStatus ?? work?.progress_data?.ownershipStatus
  );
  const condition = normalizeOwnershipCondition(
    work?.condition ?? work?.progress_data?.condition
  );
  const locationOrBorrower = String(
    work?.locationOrBorrower ?? work?.progress_data?.locationOrBorrower ?? ''
  ).trim();
  const lentDate = sanitizeShortIsoDate(
    work?.lentDate ?? work?.progress_data?.lentDate
  );

  return {
    hasOwnership: status !== 'none',
    status,
    statusLabel: getOwnershipStatusLabel(status),
    condition,
    conditionLabel: getOwnershipConditionLabel(condition),
    locationOrBorrower,
    lentDate,
  };
}

export function formatGameEditionDisplayLabel(rawEditionType) {
  const clean = String(rawEditionType || '').trim();
  if (!clean) return '';
  const low = clean.toLowerCase();
  if (low === 'jogo' || low === 'original') return 'Original';
  return normalizeGameEditionType(clean);
}

/**
 * Monta lista discreta de badges/linhas de Formato & Versao somente com campos preenchidos.
 */
export function buildFormatVersionBadges(work = {}, allItems = []) {
  if (!work || typeof work !== 'object') return [];
  const domain = inferDomainFromWork(work);
  const ak = extractAkashicWorkFields(work);
  const badges = [];
  const legacyVenueLabels = {
    cinema: 'Cinema',
    streaming: 'Streaming',
    physical: 'Mídia Física',
  };
  const gameGoalLabels = {
    main_story: 'História Principal',
    platinum_100: '100% / Platina',
    post_game: 'Pós-jogo',
    multiplayer: 'Multiplayer',
  };

  if (domain === 'cinema') {
    if (ak.versionType) badges.push({ id: 'versionType', label: 'Versão', value: ak.versionType });
    if (ak.medium) {
      badges.push({ id: 'medium', label: 'Meio', value: ak.medium });
    } else if (ak.watchVenue) {
      badges.push({
        id: 'watchVenue',
        label: 'Onde assistiu',
        value: legacyVenueLabels[ak.watchVenue] || ak.watchVenue,
      });
    }
    if (ak.audioMode) badges.push({ id: 'audioMode', label: 'Áudio', value: ak.audioMode });
    if (ak.currentArc) badges.push({ id: 'currentArc', label: 'Arco atual', value: ak.currentArc });
    if (ak.company) badges.push({ id: 'company', label: 'Companhia', value: ak.company });
  } else if (domain === 'music') {
    const ed = String(work.editionType || '').trim();
    if (ed) badges.push({ id: 'editionType', label: 'Edição', value: ed });
    if (ak.physicalFormat) {
      badges.push({ id: 'physicalFormat', label: 'Formato físico', value: ak.physicalFormat });
    }
    if (ak.audioVenue && ak.audioVenue !== ak.physicalFormat) {
      badges.push({ id: 'audioVenue', label: 'Onde ouviu', value: ak.audioVenue });
    }
    if (ak.listenContext) {
      badges.push({ id: 'listenContext', label: 'Contexto', value: ak.listenContext });
    }
  } else if (domain === 'games') {
    const rawEd = String(work.editionType || '').trim();
    const normEd = rawEd ? normalizeGameEditionType(rawEd) : '';
    const hasNonDefaultEdition = Boolean(normEd && normEd !== 'Jogo');
    const hasOtherGameMeta = Boolean(ak.region || ak.playMethod || work.editionOf);
    if (hasNonDefaultEdition || (rawEd && hasOtherGameMeta)) {
      badges.push({
        id: 'editionType',
        label: 'Edição',
        value: formatGameEditionDisplayLabel(rawEd),
      });
    }
    if (ak.gamePlatform) {
      badges.push({ id: 'gamePlatform', label: 'Plataforma', value: ak.gamePlatform });
    }
    if (ak.gameGoal && gameGoalLabels[ak.gameGoal]) {
      badges.push({ id: 'gameGoal', label: 'Objetivo', value: gameGoalLabels[ak.gameGoal] });
    }
    if (ak.playMode) badges.push({ id: 'playMode', label: 'Modo', value: ak.playMode });
    if (ak.region) badges.push({ id: 'region', label: 'Região', value: ak.region });
    if (ak.playMethod) badges.push({ id: 'playMethod', label: 'Jogado em', value: ak.playMethod });
    if (work.editionOf && Array.isArray(allItems)) {
      const linked = allItems.find((w) => w && String(w.id) === String(work.editionOf));
      if (linked) {
        badges.push({
          id: 'editionOf',
          label: 'Relacionado a',
          value: linked.title,
          linkedWork: linked,
        });
      }
    }
  } else if (domain === 'reading') {
    const fmt = String(work.bookFormat || '').trim();
    if (fmt) badges.push({ id: 'bookFormat', label: 'Formato', value: fmt });
    if (ak.readingMedium && ak.readingMedium !== fmt) {
      badges.push({ id: 'readingMedium', label: 'Meio de leitura', value: ak.readingMedium });
    }
    if (ak.binding) badges.push({ id: 'binding', label: 'Encadernação', value: ak.binding });
    if (ak.translatorOrEdition) {
      badges.push({
        id: 'translatorOrEdition',
        label: 'Edição / Tradução',
        value: ak.translatorOrEdition,
      });
    }
  }

  return badges;
}

export function buildCurrentFormatSnapshot(work = {}) {
  const badges = buildFormatVersionBadges(work);
  return badges
    .filter((b) => b.id !== 'editionOf')
    .map((b) => b.value)
    .filter(Boolean)
    .join(' · ')
    .slice(0, 140);
}

export function getReexperienceVocab(domain = 'cinema') {
  if (domain === 'reading') {
    return {
      sectionTitle: 'Histórico de Releituras',
      singular: 'releitura',
      plural: 'releituras',
      verbPast: 'Relida',
      ctaLabel: 'Registrar nova experiência',
      emptyHint: 'Registre futuras releituras para acompanhar como sua percepção evolui.',
    };
  }
  if (domain === 'games') {
    return {
      sectionTitle: 'Histórico de Rejogadas',
      singular: 'rejogada',
      plural: 'rejogadas',
      verbPast: 'Rejogada',
      ctaLabel: 'Registrar nova experiência',
      emptyHint: 'Registre novas campanhas ou rejogadas e compare a evolução da sua nota.',
    };
  }
  if (domain === 'music') {
    return {
      sectionTitle: 'Histórico de Revisitas',
      singular: 'revisita',
      plural: 'revisitas',
      verbPast: 'Reouvida',
      ctaLabel: 'Registrar nova experiência',
      emptyHint: 'Registre audições marcantes ao longo do tempo e veja sua nota evoluir.',
    };
  }
  return {
    sectionTitle: 'Histórico de Rewatches',
    singular: 'rewatch',
    plural: 'rewatches',
    verbPast: 'Reassistida',
    ctaLabel: 'Registrar nova experiência',
    emptyHint: 'Registre cada rewatch com data, nota e impressão para ver sua evolução.',
  };
}

export function formatStarsPtBr(stars) {
  if (stars === null || stars === undefined || !Number.isFinite(Number(stars))) return '';
  return formatStarsNumber(Number(stars)).replace('.', ',');
}

export function buildRatingEvolutionEntries(work = {}) {
  if (!work || typeof work !== 'object') {
    return { entries: [], summaryText: '' };
  }

  const state = resolveWorkRatingState(work);
  const reexps = normalizeReexperiencesList(work.reexperiences);
  const entries = [];

  if (state.hasConfirmedRating && state.stars !== null) {
    entries.push({
      visitNumber: 1,
      label: '1ª vez',
      stars: state.stars,
      formattedStars: formatStarsPtBr(state.stars),
      date: sanitizeShortIsoDate(work.completedDate || work.completedAt || work.startDate),
      isOriginal: true,
    });
  }

  reexps.forEach((entry, idx) => {
    const visitNumber = idx + 2;
    const stars = entry.rating !== null ? score100ToStars(entry.rating) : null;
    if (stars !== null) {
      entries.push({
        visitNumber,
        label: `${visitNumber}ª vez`,
        stars,
        formattedStars: formatStarsPtBr(stars),
        date: entry.date,
        isOriginal: false,
      });
    }
  });

  const summaryText =
    entries.length >= 2
      ? entries.map((e) => `${e.label}: ${e.formattedStars}`).join(' · ')
      : entries.length === 1 && reexps.length > 0
        ? `${entries[0].label}: ${entries[0].formattedStars}`
        : '';

  return { entries, summaryText };
}

export function buildAddReexperiencePatch(work = {}, input = {}) {
  const prevList = normalizeReexperiencesList(work.reexperiences);
  const prevCount = Math.max(0, Math.round(Number(work.rewatchCount) || 0));

  const today = new Date().toISOString().slice(0, 10);
  const entry = normalizeReexperienceEntry(
    {
      id: input.id || `reexp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date: input.date || today,
      rating: input.rating ?? null,
      note: input.note || '',
      formatSnapshot:
        input.formatSnapshot !== undefined
          ? input.formatSnapshot
          : buildCurrentFormatSnapshot(work),
    },
    prevList.length
  );

  if (!entry) {
    return null;
  }

  const nextList = [...prevList, entry];
  const nextCount = Math.max(prevCount + 1, nextList.length);

  return {
    entry,
    patch: {
      reexperiences: nextList,
      rewatchCount: nextCount,
    },
    undoSnapshot: {
      reexperiences: prevList,
      rewatchCount: prevCount,
    },
  };
}

export function buildRemoveReexperiencePatch(work = {}, entryId) {
  const prevList = normalizeReexperiencesList(work.reexperiences);
  const prevCount = Math.max(0, Math.round(Number(work.rewatchCount) || 0));
  const targetId = String(entryId || '').trim();
  const removedEntry = prevList.find((e) => e.id === targetId) || null;
  if (!removedEntry) return null;

  const nextList = prevList.filter((e) => e.id !== targetId);
  const nextCount = Math.max(nextList.length, Math.max(0, prevCount - 1));

  return {
    removedEntry,
    patch: {
      reexperiences: nextList,
      rewatchCount: nextCount,
    },
    undoSnapshot: {
      reexperiences: prevList,
      rewatchCount: prevCount,
    },
  };
}
