/**
 * Schema Nativo de Catalogação Específica por Mundo (OmniPrism — Etapa C1).
 *
 * Módulo 100% puro (zero dependências de React/DOM) carregado sob demanda (`import()`),
 * definindo seções e opções exclusivas para cada um dos 4 mundos:
 * - Cinema / Séries / Anime (`cinema`)
 * - Livros (`reading`)
 * - Games (`games`)
 * - Música (`music`)
 *
 * Todos os campos são 100% opcionais e persistidos de forma aditiva em `progress_data` JSONB /
 * objeto da obra / `omniprism-backup-v2` (zero SQL novo, `RELATIONAL_DB_VERSION = 6`).
 */

import { inferDomainFromWork, normalizeDomainId } from '../config/domainConfig.js';
import { isEpisodicWork } from '../utils/backlogHelpers.js';

export const CINEMA_WATCH_VENUE_OPTIONS = Object.freeze([
  'Cinema',
  'IMAX',
  'Netflix',
  'Prime Video',
  'Crunchyroll',
  'YouTube',
  'Mídia Física',
]);

export const CINEMA_AUDIO_MODE_OPTIONS = Object.freeze([
  'Legendado',
  'Dublado',
  'Original',
]);

export const CINEMA_COMPANY_OPTIONS = Object.freeze([
  'Sozinho',
  'Com amigos',
  'Família',
]);

export const READING_MEDIUM_OPTIONS = Object.freeze([
  'Kindle',
  'Xteink X4 Pro',
  'Físico',
  'Audiobook',
]);

export const READING_OWNERSHIP_OPTIONS = Object.freeze([
  Object.freeze({ id: 'owned', label: 'Meu' }),
  Object.freeze({ id: 'lent', label: 'Emprestado' }),
  Object.freeze({ id: 'digital', label: 'Digital' }),
]);

export const GAMES_PLATFORM_OPTIONS = Object.freeze([
  'PC',
  'Steam',
  'Epic',
  'PS1',
  'PS2',
  'PCSX2',
  'PS4',
  'PS5',
  'Switch',
  'Xbox',
  'Emulador',
]);

export const GAMES_GOAL_OPTIONS = Object.freeze([
  Object.freeze({ id: 'main_story', label: 'História Principal' }),
  Object.freeze({ id: 'platinum_100', label: '100% / Platina' }),
  Object.freeze({ id: 'post_game', label: 'Pós-jogo' }),
  Object.freeze({ id: 'multiplayer', label: 'Multiplayer' }),
]);

export const GAMES_PLAY_MODE_OPTIONS = Object.freeze([
  'Singleplayer',
  'Co-op',
  'Online',
]);

export const MUSIC_AUDIO_VENUE_OPTIONS = Object.freeze([
  'Spotify',
  'YouTube Music',
  'Apple Music',
  'Deezer',
  'Vinil',
  'Ao vivo',
]);

export const MUSIC_LISTEN_CONTEXT_OPTIONS = Object.freeze([
  'Foco',
  'Treino',
  'Viagem',
  'Relaxar',
]);

export const WORLD_CATALOG_SCHEMAS = Object.freeze({
  cinema: Object.freeze({
    domain: 'cinema',
    title: 'Sessão & Experiência Audiovisual',
    sections: Object.freeze([
      Object.freeze({
        id: 'cinema-session',
        header: 'Sessão & Áudio',
        fields: Object.freeze([
          Object.freeze({
            key: 'watchVenue',
            label: 'Onde assistiu',
            control: 'chips',
            options: CINEMA_WATCH_VENUE_OPTIONS,
          }),
          Object.freeze({
            key: 'audioMode',
            label: 'Áudio',
            control: 'segmented',
            options: CINEMA_AUDIO_MODE_OPTIONS,
          }),
          Object.freeze({
            key: 'company',
            label: 'Companhia',
            control: 'segmented',
            options: CINEMA_COMPANY_OPTIONS,
          }),
        ]),
      }),
      Object.freeze({
        id: 'cinema-seasons',
        header: 'Temporadas & Arco',
        episodicOnly: true,
        fields: Object.freeze([
          Object.freeze({
            key: 'currentSeason',
            label: 'Temporada atual',
            control: 'stepper',
            min: 1,
            max: 150,
            step: 1,
            episodicOnly: true,
          }),
          Object.freeze({
            key: 'totalSeasons',
            label: 'Total de temporadas',
            control: 'stepper',
            min: 1,
            max: 150,
            step: 1,
            episodicOnly: true,
          }),
          Object.freeze({
            key: 'currentArc',
            label: 'Arco atual',
            control: 'text',
            maxLength: 80,
            placeholder: 'Ex.: Arco de Shibuya, 2ª Parte...',
            episodicOnly: true,
          }),
        ]),
      }),
    ]),
  }),

  reading: Object.freeze({
    domain: 'reading',
    title: 'Exemplar & Jornada de Leitura',
    sections: Object.freeze([
      Object.freeze({
        id: 'reading-medium-ownership',
        header: 'Meio & Posse',
        fields: Object.freeze([
          Object.freeze({
            key: 'readingMedium',
            label: 'Onde está lendo',
            control: 'chips',
            options: READING_MEDIUM_OPTIONS,
          }),
          Object.freeze({
            key: 'ownershipStatus',
            label: 'Posse',
            control: 'segmented',
            options: READING_OWNERSHIP_OPTIONS,
          }),
          Object.freeze({
            key: 'translatorOrEdition',
            label: 'Tradutor ou edição',
            control: 'text',
            maxLength: 120,
            placeholder: 'Ex.: Trad. Paulo Henriques Britto · Companhia das Letras',
          }),
        ]),
      }),
      Object.freeze({
        id: 'reading-dates',
        header: 'Datas de Leitura',
        fields: Object.freeze([
          Object.freeze({
            key: 'startedReadingAt',
            label: 'Início da leitura',
            control: 'date',
          }),
          Object.freeze({
            key: 'firstCompletedAt',
            label: 'Primeira conclusão',
            control: 'date',
          }),
        ]),
      }),
    ]),
  }),

  games: Object.freeze({
    domain: 'games',
    title: 'Plataforma & Estilo de Jogo',
    sections: Object.freeze([
      Object.freeze({
        id: 'games-platform-goal',
        header: 'Plataforma & Objetivo',
        fields: Object.freeze([
          Object.freeze({
            key: 'gamePlatform',
            label: 'Plataforma',
            control: 'chips',
            options: GAMES_PLATFORM_OPTIONS,
          }),
          Object.freeze({
            key: 'gameGoal',
            label: 'Objetivo',
            control: 'chips',
            options: GAMES_GOAL_OPTIONS,
          }),
          Object.freeze({
            key: 'playMode',
            label: 'Modo de jogo',
            control: 'segmented',
            options: GAMES_PLAY_MODE_OPTIONS,
          }),
        ]),
      }),
    ]),
  }),

  music: Object.freeze({
    domain: 'music',
    title: 'Escuta & Faixa de Destaque',
    sections: Object.freeze([
      Object.freeze({
        id: 'music-listening',
        header: 'Onde & Em Que Momento',
        fields: Object.freeze([
          Object.freeze({
            key: 'audioVenue',
            label: 'Onde ouviu',
            control: 'chips',
            options: MUSIC_AUDIO_VENUE_OPTIONS,
          }),
          Object.freeze({
            key: 'listenContext',
            label: 'Contexto de escuta',
            control: 'chips',
            options: MUSIC_LISTEN_CONTEXT_OPTIONS,
          }),
          Object.freeze({
            key: 'favoriteTrack',
            label: 'Faixa favorita',
            control: 'track',
            maxLength: 120,
            placeholder: 'Toque em uma faixa ou digite sua favorita',
          }),
        ]),
      }),
    ]),
  }),
});

const OWNERSHIP_ALIASES = new Map([
  ['owned', 'owned'],
  ['meu', 'owned'],
  ['lent', 'lent'],
  ['emprestado', 'lent'],
  ['digital', 'digital'],
  ['wishlist', 'wishlist'],
  ['sold', 'sold'],
  ['none', 'none'],
]);

const OWNERSHIP_DISPLAY_LABELS = new Map([
  ['owned', 'Meu'],
  ['lent', 'Emprestado'],
  ['digital', 'Digital'],
  ['wishlist', 'Lista de desejos'],
  ['sold', 'Vendido / Doado'],
]);

const GAME_GOAL_ALIASES = new Map([
  ['main_story', 'main_story'],
  ['historia principal', 'main_story'],
  ['história principal', 'main_story'],
  ['platinum_100', 'platinum_100'],
  ['100% / platina', 'platinum_100'],
  ['platina / 100%', 'platinum_100'],
  ['100%', 'platinum_100'],
  ['platina', 'platinum_100'],
  ['post_game', 'post_game'],
  ['pos-jogo', 'post_game'],
  ['pós-jogo', 'post_game'],
  ['multiplayer', 'multiplayer'],
]);

const GAME_GOAL_DISPLAY_LABELS = new Map(
  GAMES_GOAL_OPTIONS.map((opt) => [opt.id, opt.label])
);

const LEGACY_VENUE_LABELS = new Map([
  ['cinema', 'Cinema'],
  ['streaming', 'Streaming'],
  ['physical', 'Mídia Física'],
]);

function sanitizeIsoDate(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const isoMatch = clean.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = Date.parse(clean);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

export function getWorldCatalogSchema(domain = 'cinema', { episodic = true } = {}) {
  const cleanDomain = normalizeDomainId(domain);
  const base = WORLD_CATALOG_SCHEMAS[cleanDomain] || WORLD_CATALOG_SCHEMAS.cinema;
  if (cleanDomain !== 'cinema' || episodic) {
    return base;
  }
  return {
    ...base,
    sections: base.sections.filter((sec) => !sec.episodicOnly),
  };
}

export function getWorldFieldKeys(domain = 'cinema', { episodic = true } = {}) {
  const schema = getWorldCatalogSchema(domain, { episodic });
  return schema.sections.flatMap((sec) => sec.fields.map((f) => f.key));
}

export function normalizeBookOwnershipChoice(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return 'none';
  return OWNERSHIP_ALIASES.get(clean) || 'none';
}

export function normalizeWorldGameGoal(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  return GAME_GOAL_ALIASES.get(clean) || '';
}

/**
 * Valida e normaliza um patch opcional de campos específicos do mundo ativo.
 * Campos vazios permanecem vazios (`''` ou `null`) sem forçar preenchimento.
 */
export function sanitizeWorldCatalogPatch(domain = 'cinema', rawPatch = {}) {
  const cleanDomain = normalizeDomainId(domain);
  if (!rawPatch || typeof rawPatch !== 'object') return {};
  const out = {};

  if (cleanDomain === 'cinema') {
    if ('watchVenue' in rawPatch) {
      const venue = String(rawPatch.watchVenue || '').trim().slice(0, 48);
      out.watchVenue = venue;
    }
    if ('audioMode' in rawPatch) {
      out.audioMode = String(rawPatch.audioMode || '').trim().slice(0, 36);
    }
    if ('currentSeason' in rawPatch && rawPatch.currentSeason !== null && rawPatch.currentSeason !== '') {
      const s = Math.max(1, Math.min(150, Math.round(Number(rawPatch.currentSeason) || 1)));
      out.currentSeason = s;
    }
    if ('totalSeasons' in rawPatch && rawPatch.totalSeasons !== null && rawPatch.totalSeasons !== '') {
      const ts = Math.max(1, Math.min(150, Math.round(Number(rawPatch.totalSeasons) || 1)));
      out.totalSeasons = ts;
    }
    if ('currentArc' in rawPatch) {
      out.currentArc = String(rawPatch.currentArc || '').trim().slice(0, 80);
    }
    if ('company' in rawPatch) {
      out.company = String(rawPatch.company || '').trim().slice(0, 48);
    }
  } else if (cleanDomain === 'reading') {
    if ('readingMedium' in rawPatch) {
      const med = String(rawPatch.readingMedium || '').trim().slice(0, 48);
      out.readingMedium = med;
      if (med === 'Físico' || med === 'Audiobook') {
        out.bookFormat = med;
      } else if (med === 'Kindle' || med === 'Xteink X4 Pro') {
        out.bookFormat = 'E-book';
      }
    }
    if ('ownershipStatus' in rawPatch) {
      out.ownershipStatus = normalizeBookOwnershipChoice(rawPatch.ownershipStatus);
    }
    if ('translatorOrEdition' in rawPatch) {
      out.translatorOrEdition = String(rawPatch.translatorOrEdition || '').trim().slice(0, 120);
    }
    if ('startedReadingAt' in rawPatch) {
      out.startedReadingAt = sanitizeIsoDate(rawPatch.startedReadingAt);
    }
    if ('firstCompletedAt' in rawPatch) {
      out.firstCompletedAt = sanitizeIsoDate(rawPatch.firstCompletedAt);
    }
  } else if (cleanDomain === 'games') {
    if ('gamePlatform' in rawPatch) {
      const plat = String(rawPatch.gamePlatform || '').trim().slice(0, 48);
      out.gamePlatform = plat;
      out.platform = plat;
    }
    if ('gameGoal' in rawPatch) {
      out.gameGoal = normalizeWorldGameGoal(rawPatch.gameGoal);
    }
    if ('playMode' in rawPatch) {
      out.playMode = String(rawPatch.playMode || '').trim().slice(0, 36);
    }
  } else if (cleanDomain === 'music') {
    if ('audioVenue' in rawPatch) {
      out.audioVenue = String(rawPatch.audioVenue || '').trim().slice(0, 48);
    }
    if ('listenContext' in rawPatch) {
      out.listenContext = String(rawPatch.listenContext || '').trim().slice(0, 36);
    }
    if ('favoriteTrack' in rawPatch) {
      out.favoriteTrack = String(rawPatch.favoriteTrack || '').trim().slice(0, 120);
    }
  }

  return out;
}

/**
 * Extrai apenas os campos específicos preenchidos para exibição limpa em modo leitura
 * (campos vazios ficam 100% ocultos).
 */
export function extractFilledWorldCatalogSummary(work = {}) {
  if (!work || typeof work !== 'object') return [];
  const domain = inferDomainFromWork(work);
  const pd = work.progress_data && typeof work.progress_data === 'object' ? work.progress_data : {};
  const pick = (k) => (work[k] !== undefined && work[k] !== null && work[k] !== '' ? work[k] : pd[k]);
  const entries = [];

  if (domain === 'cinema') {
    const rawVenue = String(pick('watchVenue') || '').trim();
    if (rawVenue) {
      entries.push({
        key: 'watchVenue',
        label: 'Onde assistiu',
        value: LEGACY_VENUE_LABELS.get(rawVenue.toLowerCase()) || rawVenue,
      });
    }
    const audio = String(pick('audioMode') || '').trim();
    if (audio) entries.push({ key: 'audioMode', label: 'Áudio', value: audio });
    if (isEpisodicWork(work)) {
      const arc = String(pick('currentArc') || '').trim();
      if (arc) entries.push({ key: 'currentArc', label: 'Arco atual', value: arc });
    }
    const comp = String(pick('company') || '').trim();
    if (comp) entries.push({ key: 'company', label: 'Companhia', value: comp });
  } else if (domain === 'reading') {
    const med = String(pick('readingMedium') || '').trim();
    if (med) entries.push({ key: 'readingMedium', label: 'Meio de leitura', value: med });
    const own = normalizeBookOwnershipChoice(pick('ownershipStatus'));
    if (own !== 'none' && OWNERSHIP_DISPLAY_LABELS.has(own)) {
      entries.push({
        key: 'ownershipStatus',
        label: 'Posse',
        value: OWNERSHIP_DISPLAY_LABELS.get(own),
      });
    }
    const tr = String(pick('translatorOrEdition') || '').trim();
    if (tr) entries.push({ key: 'translatorOrEdition', label: 'Edição / Tradução', value: tr });
    const started = sanitizeIsoDate(pick('startedReadingAt'));
    if (started) entries.push({ key: 'startedReadingAt', label: 'Início', value: started });
    const finished = sanitizeIsoDate(pick('firstCompletedAt'));
    if (finished) entries.push({ key: 'firstCompletedAt', label: '1ª conclusão', value: finished });
  } else if (domain === 'games') {
    const plat = String(pick('gamePlatform') || pick('platform') || '').trim();
    if (plat) entries.push({ key: 'gamePlatform', label: 'Plataforma', value: plat });
    const goal = normalizeWorldGameGoal(pick('gameGoal'));
    if (goal && GAME_GOAL_DISPLAY_LABELS.has(goal)) {
      entries.push({
        key: 'gameGoal',
        label: 'Objetivo',
        value: GAME_GOAL_DISPLAY_LABELS.get(goal),
      });
    }
    const mode = String(pick('playMode') || '').trim();
    if (mode) entries.push({ key: 'playMode', label: 'Modo', value: mode });
  } else if (domain === 'music') {
    const venue = String(pick('audioVenue') || '').trim();
    if (venue) entries.push({ key: 'audioVenue', label: 'Onde ouviu', value: venue });
    const ctx = String(pick('listenContext') || '').trim();
    if (ctx) entries.push({ key: 'listenContext', label: 'Contexto', value: ctx });
    const fav = String(pick('favoriteTrack') || '').trim();
    if (fav) entries.push({ key: 'favoriteTrack', label: 'Faixa favorita', value: fav });
  }

  return entries;
}
