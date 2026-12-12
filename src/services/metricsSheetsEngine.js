/**
 * Motor Analítico Unificado, Heatmap & Seletores Estilo Sheets
 * (OmniPrism v2.10.0 — Etapa 10B).
 *
 * 100% puro, determinístico, local-first e carregado sob demanda (lazy) pela aba Métricas —
 * zero impacto no bundle inicial `index-*.js`.
 */

import {
  OMNIPRISM_DOMAIN_IDS,
  getDomainMeta,
  getStatusLabelForDomain,
  inferDomainFromWork,
} from '../config/domainConfig.js';
import { computeAnnualGoalsProgress } from '../lib/annualGoals.js';
import { resolveWorkRatingState } from '../lib/ratingModel.js';
import { calculateWorkProgress } from '../utils/backlogHelpers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const SHEET_STATUS_OPTIONS = Object.freeze([
  { value: 'all', label: 'Todos' },
  { value: 'in_progress', label: 'Em andamento' },
  { value: 'completed', label: 'Concluídos' },
  { value: 'planned', label: 'Planejados' },
  { value: 'paused', label: 'Pausados' },
  { value: 'dropped', label: 'Abandonados' },
]);

export const SHEET_PERIOD_OPTIONS = Object.freeze([
  { value: 'all', label: 'Tudo' },
  { value: 'year', label: 'Este ano' },
  { value: 'month', label: 'Este mês' },
]);

export const SHEET_SORT_KEYS = Object.freeze([
  'title',
  'world',
  'status',
  'rating',
  'progressPercent',
  'timeOrVolume',
  'completedAt',
  'universeName',
]);

const PT_WEEKDAY_SHORT = Object.freeze(['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']);
const PT_MONTH_SHORT = Object.freeze([
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
]);

const STATUS_SORT_RANK = Object.freeze({
  in_progress: 1,
  completed: 2,
  planned: 3,
  paused: 4,
  dropped: 5,
});

function stripAccentsLower(raw = '') {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function toLocalDateKey(input) {
  if (!input) return null;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  if (typeof input === 'number' && Number.isFinite(input)) {
    const d = new Date(input);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return null;
}

function parseDateKeyLocalNoon(dateKey) {
  const m = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
}

function formatDateKeyPtBr(dateKey) {
  const m = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '—';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function normalizeSheetStatusFilter(raw = 'all') {
  const clean = String(raw || 'all').trim().toLowerCase();
  if (clean === 'playing' || clean === 'rewatching' || clean === 'in_progress') return 'in_progress';
  if (clean === 'queued' || clean === 'planned' || clean === 'wishlist') return 'planned';
  if (clean === 'completed') return 'completed';
  if (clean === 'paused' || clean === 'on_hold') return 'paused';
  if (clean === 'dropped') return 'dropped';
  return 'all';
}

export function resolveCanonicalWorkStatus(work = {}) {
  const raw = String(work?.status || 'queued').trim().toLowerCase();
  if (raw === 'playing' || raw === 'rewatching') return 'in_progress';
  if (raw === 'completed') return 'completed';
  if (raw === 'paused' || raw === 'on_hold') return 'paused';
  if (raw === 'dropped') return 'dropped';
  return 'planned';
}

/**
 * Converte status canônico do Modo Sheets para o status interno persistido no catálogo.
 */
export function canonicalStatusToInternalStatus(canonicalStatus) {
  if (canonicalStatus === 'in_progress') return 'playing';
  if (canonicalStatus === 'completed') return 'completed';
  if (canonicalStatus === 'paused') return 'paused';
  if (canonicalStatus === 'dropped') return 'dropped';
  return 'queued';
}

function resolveWorkReferenceDateKey(work = {}) {
  return (
    toLocalDateKey(work.completedDate) ||
    toLocalDateKey(work.firstCompletedAt) ||
    toLocalDateKey(work.completedAt) ||
    toLocalDateKey(work.updatedAt) ||
    toLocalDateKey(work.createdAt)
  );
}

function resolveWorkCompletedDateKey(work = {}) {
  if (resolveCanonicalWorkStatus(work) !== 'completed') {
    return toLocalDateKey(work.completedDate) || toLocalDateKey(work.firstCompletedAt) || null;
  }
  return (
    toLocalDateKey(work.completedDate) ||
    toLocalDateKey(work.firstCompletedAt) ||
    toLocalDateKey(work.completedAt) ||
    toLocalDateKey(work.updatedAt) ||
    null
  );
}

function buildReadingHoursByWorkMap(bookReadingSessions = [], libraryBooks = []) {
  const bookToWork = new Map();
  for (const b of Array.isArray(libraryBooks) ? libraryBooks : []) {
    if (b?.id && b?.workId) bookToWork.set(String(b.id), String(b.workId));
  }
  const msByWork = new Map();
  for (const s of Array.isArray(bookReadingSessions) ? bookReadingSessions : []) {
    if (!s) continue;
    const ms = Math.max(
      0,
      Number(s.activeMs) ||
        (Number(s.durationSeconds) > 0 ? Number(s.durationSeconds) * 1000 : 0)
    );
    if (ms <= 0) continue;
    const targetWorkId = s.workId
      ? String(s.workId)
      : s.bookId && bookToWork.has(String(s.bookId))
        ? bookToWork.get(String(s.bookId))
        : null;
    if (!targetWorkId) continue;
    msByWork.set(targetWorkId, (msByWork.get(targetWorkId) || 0) + ms);
  }
  return msByWork;
}

function formatHoursCompact(hours) {
  const safe = Math.max(0, Number(hours) || 0);
  if (safe <= 0) return '0h';
  if (safe < 1) return `${Math.max(1, Math.round(safe * 60))}m`;
  const rounded = Math.round(safe * 10) / 10;
  return `${String(rounded).replace('.', ',')}h`;
}

/**
 * Normaliza uma obra para uma linha estruturada do Modo Sheets / agregações.
 */
export function deriveWorkSheetRow(work = {}, { readingMsByWorkId = null } = {}) {
  const domain = inferDomainFromWork(work);
  const domainMeta = getDomainMeta(domain);
  const canonicalStatus = resolveCanonicalWorkStatus(work);
  const ratingState = resolveWorkRatingState(work);
  const rating100 =
    ratingState.hasConfirmedRating && ratingState.score100 !== null
      ? ratingState.score100
      : null;
  const ratingStars =
    rating100 !== null ? Math.round((rating100 / 20) * 10) / 10 : null;

  const rawProgress = Number(calculateWorkProgress(work));
  const progressPercent =
    canonicalStatus === 'completed'
      ? 100
      : Number.isFinite(rawProgress)
        ? Math.max(0, Math.min(100, Math.round(rawProgress)))
        : 0;

  // Tempo / Volume específico por mundo
  let readingHours = 0;
  let gamingHours = 0;
  let cinemaHours = 0;
  let pagesOrEpisodes = 0;
  let timeOrVolume = 0;
  let timeOrVolumeLabel = '—';

  if (domain === 'reading') {
    const activeMs = readingMsByWorkId?.get(String(work.id)) || 0;
    readingHours = activeMs > 0 ? activeMs / 3_600_000 : 0;
    const pages = Math.max(
      0,
      Math.round(
        Number(work.pagesRead) ||
          (canonicalStatus === 'completed' ? Number(work.totalPages) || 0 : 0)
      )
    );
    pagesOrEpisodes = pages;
    if (readingHours > 0) {
      timeOrVolume = readingHours;
      timeOrVolumeLabel =
        pages > 0
          ? `${formatHoursCompact(readingHours)} · ${pages}p`
          : formatHoursCompact(readingHours);
    } else if (pages > 0) {
      timeOrVolume = pages / 60;
      timeOrVolumeLabel = `${pages} págs`;
    } else if (Number(work.totalPages) > 0) {
      timeOrVolume = Number(work.totalPages) / 60;
      timeOrVolumeLabel = `${Math.round(Number(work.totalPages))} págs`;
    }
  } else if (domain === 'games') {
    const fromSessions = Array.isArray(work.playSessions)
      ? work.playSessions.reduce(
          (acc, s) => acc + Math.max(0, Number(s?.minutes ?? s?.durationMinutes) || 0) / 60,
          0
        )
      : 0;
    gamingHours = Math.max(Number(work.hoursPlayed) || 0, fromSessions);
    timeOrVolume = gamingHours;
    timeOrVolumeLabel = gamingHours > 0 ? formatHoursCompact(gamingHours) : '—';
  } else if (domain === 'cinema') {
    const isEpisodic =
      work.workType === 'series' ||
      work.workType === 'anime' ||
      Number(work.totalEpisodes) > 0 ||
      Number(work.currentEpisode) > 0;
    if (isEpisodic) {
      const eps = Math.max(
        0,
        Math.round(
          Number(work.currentEpisode) ||
            (canonicalStatus === 'completed' ? Number(work.totalEpisodes) || 0 : 0)
        )
      );
      pagesOrEpisodes = eps;
      const epDur = Number(work.episodeDurationMinutes) || (work.workType === 'anime' ? 24 : 45);
      cinemaHours = (eps * epDur) / 60;
      timeOrVolume = eps > 0 ? cinemaHours : 0;
      timeOrVolumeLabel = eps > 0 ? `${eps} ep${eps === 1 ? '' : 's'}` : '—';
    } else {
      const mins = Math.max(
        0,
        Math.round(
          Number(work.durationMinutes ?? work.runtimeMinutes ?? work.runtime) ||
            (Number(work.totalSeconds) > 0 ? Number(work.totalSeconds) / 60 : 0)
        )
      );
      cinemaHours = mins / 60;
      timeOrVolume = cinemaHours;
      if (mins > 0) {
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        timeOrVolumeLabel = h > 0 ? `${h}h ${m}m` : `${m}m`;
      }
    }
  } else if (domain === 'music') {
    const listens = Math.max(0, Math.round(Number(work.listenCount) || 0));
    const tracks = Math.max(0, Math.round(Number(work.trackCount) || 0));
    pagesOrEpisodes = listens || tracks;
    timeOrVolume = listens > 0 ? listens : tracks * 0.1;
    if (listens > 0) timeOrVolumeLabel = `${listens}x`;
    else if (tracks > 0) timeOrVolumeLabel = `${tracks} faixas`;
  }

  const completedDateKey = resolveWorkCompletedDateKey(work);
  const completedDateObj = completedDateKey ? parseDateKeyLocalNoon(completedDateKey) : null;

  return {
    id: String(work.id || ''),
    work,
    title: String(work.title || 'Sem título').trim(),
    creator: String(work.creator || work.director || work.author || work.studio || '').trim(),
    world: domain,
    worldLabel: domainMeta?.tabLabel || domainMeta?.shortLabel || domain,
    status: work.status || 'queued',
    canonicalStatus,
    statusLabel: getStatusLabelForDomain(work.status || 'queued', domain),
    rating100,
    ratingStars,
    ratingLabel: ratingStars !== null ? ratingStars.toFixed(1).replace('.', ',') : '—',
    progressPercent,
    readingHours,
    gamingHours,
    cinemaHours,
    readingOrGamingHours: readingHours + gamingHours,
    pagesOrEpisodes,
    timeOrVolume,
    timeOrVolumeLabel,
    completedAt: completedDateKey,
    completedAtMs: completedDateObj ? completedDateObj.getTime() : 0,
    completedAtLabel: completedDateKey ? formatDateKeyPtBr(completedDateKey) : '—',
    universeName: String(work.universeName || work.franchiseName || '').trim(),
  };
}

/**
 * 1. Filtro Unificado compartilhado entre o Bento Dashboard e o Modo Sheets.
 */
export function filterWorksForMetricsView(
  items = [],
  {
    world = 'all',
    status = 'all',
    period = 'all',
    minRating = 0,
    query = '',
  } = {},
  { nowMs = Date.now() } = {}
) {
  const safeWorld = String(world || 'all').trim().toLowerCase();
  const safeStatus = normalizeSheetStatusFilter(status);
  const safePeriod = String(period || 'all').trim().toLowerCase();
  const rawMinRating = Number(minRating) || 0;
  const minRating100 =
    rawMinRating <= 0 ? 0 : rawMinRating <= 5 ? rawMinRating * 20 : rawMinRating;
  const cleanQuery = stripAccentsLower(query);

  const now = new Date(Number.isFinite(nowMs) ? nowMs : Date.now());
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const cutoff30d = now.getTime() - 30 * DAY_MS;

  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!item || item.inBacklog === false) return false;

    if (safeWorld !== 'all' && inferDomainFromWork(item) !== safeWorld) {
      return false;
    }

    if (safeStatus !== 'all' && resolveCanonicalWorkStatus(item) !== safeStatus) {
      return false;
    }

    if (safePeriod !== 'all') {
      const refKey = resolveWorkReferenceDateKey(item);
      const refDate = refKey ? parseDateKeyLocalNoon(refKey) : null;
      if (!refDate) return false;
      if (safePeriod === 'month') {
        if (refDate.getFullYear() !== currentYear || refDate.getMonth() !== currentMonth) {
          return false;
        }
      } else if (safePeriod === 'year') {
        if (refDate.getFullYear() !== currentYear) return false;
      } else if (safePeriod === '30d') {
        if (refDate.getTime() < cutoff30d) return false;
      }
    }

    if (minRating100 > 0) {
      const st = resolveWorkRatingState(item);
      if (!st.hasConfirmedRating || st.score100 === null || st.score100 < minRating100) {
        return false;
      }
    }

    if (cleanQuery) {
      const hay = stripAccentsLower(
        [
          item.title,
          item.originalTitle,
          item.creator,
          item.director,
          item.studio,
          item.author,
          item.universeName,
          item.franchiseName,
          item.seriesName,
        ]
          .filter(Boolean)
          .join(' ')
      );
      if (!hay.includes(cleanQuery)) return false;
    }

    return true;
  });
}

/**
 * 2. Ordenação multi-coluna determinística para o Modo Sheets.
 */
export function sortWorksForSheet(
  worksOrRows = [],
  { sortKey = 'completedAt', sortDir = 'desc', bookReadingSessions = [], libraryBooks = [] } = {}
) {
  const dir = sortDir === 'asc' ? 1 : -1;
  const readingMsByWorkId = buildReadingHoursByWorkMap(bookReadingSessions, libraryBooks);
  const rows = (Array.isArray(worksOrRows) ? worksOrRows : [])
    .filter(Boolean)
    .map((entry) =>
      entry && typeof entry.canonicalStatus === 'string' && entry.work
        ? entry
        : deriveWorkSheetRow(entry, { readingMsByWorkId })
    );

  const safeKey = SHEET_SORT_KEYS.includes(sortKey) ? sortKey : 'completedAt';

  return [...rows].sort((a, b) => {
    let cmp = 0;

    if (safeKey === 'title') {
      cmp = a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }) * dir;
    } else if (safeKey === 'world') {
      cmp = a.worldLabel.localeCompare(b.worldLabel, 'pt-BR', { sensitivity: 'base' }) * dir;
    } else if (safeKey === 'status') {
      cmp = ((STATUS_SORT_RANK[a.canonicalStatus] || 9) - (STATUS_SORT_RANK[b.canonicalStatus] || 9)) * dir;
    } else if (safeKey === 'rating') {
      const hasA = a.rating100 !== null;
      const hasB = b.rating100 !== null;
      if (hasA !== hasB) return hasA ? -1 : 1;
      cmp = ((a.rating100 ?? -1) - (b.rating100 ?? -1)) * dir;
    } else if (safeKey === 'progressPercent') {
      cmp = (a.progressPercent - b.progressPercent) * dir;
    } else if (safeKey === 'timeOrVolume') {
      cmp = (a.timeOrVolume - b.timeOrVolume) * dir;
    } else if (safeKey === 'completedAt') {
      const hasA = a.completedAtMs > 0;
      const hasB = b.completedAtMs > 0;
      if (hasA !== hasB) return hasA ? -1 : 1;
      cmp = (a.completedAtMs - b.completedAtMs) * dir;
    } else if (safeKey === 'universeName') {
      const hasA = Boolean(a.universeName);
      const hasB = Boolean(b.universeName);
      if (hasA !== hasB) return hasA ? -1 : 1;
      cmp = a.universeName.localeCompare(b.universeName, 'pt-BR', { sensitivity: 'base' }) * dir;
    }

    if (cmp !== 0) return cmp;
    const titleTie = a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
    if (titleTie !== 0) return titleTie;
    return a.id.localeCompare(b.id);
  });
}

/**
 * 3. Barra de fórmulas ao vivo (`CONT`, `MÉDIA`, `SOMA`, `CONCLUÍDO %`) sobre o recorte filtrado.
 */
export function computeSheetSummaryRow(
  worksOrRows = [],
  { bookReadingSessions = [], libraryBooks = [] } = {}
) {
  const readingMsByWorkId = buildReadingHoursByWorkMap(bookReadingSessions, libraryBooks);
  const rows = (Array.isArray(worksOrRows) ? worksOrRows : [])
    .filter(Boolean)
    .map((entry) =>
      entry && typeof entry.canonicalStatus === 'string' && entry.work
        ? entry
        : deriveWorkSheetRow(entry, { readingMsByWorkId })
    );

  const totalRows = rows.length;
  let completedCount = 0;
  let ratingSum = 0;
  let ratedCount = 0;
  let totalHoursRaw = 0;
  let totalPagesOrEpisodes = 0;

  for (const row of rows) {
    if (row.canonicalStatus === 'completed') completedCount += 1;
    if (row.ratingStars !== null) {
      ratingSum += row.ratingStars;
      ratedCount += 1;
    }
    totalHoursRaw += row.readingOrGamingHours;
    totalPagesOrEpisodes += row.pagesOrEpisodes;
  }

  // Inclui tempo de leitura de sessões locais mesmo que o livro não esteja vinculado a workId
  const attributedReadingWorkIds = new Set(rows.map((r) => r.id));
  for (const s of Array.isArray(bookReadingSessions) ? bookReadingSessions : []) {
    if (!s) continue;
    const ms = Math.max(
      0,
      Number(s.activeMs) ||
        (Number(s.durationSeconds) > 0 ? Number(s.durationSeconds) * 1000 : 0)
    );
    if (ms <= 0) continue;
    if (!s.workId || !attributedReadingWorkIds.has(String(s.workId))) {
      // Apenas soma sessões avulsas quando o recorte contém livros ou está vazio de filtro de mundo
      const hasReadingInSlice = rows.some((r) => r.world === 'reading');
      if (hasReadingInSlice) {
        totalHoursRaw += ms / 3_600_000;
      }
    }
  }

  const completionRate =
    totalRows > 0 ? Math.round((completedCount / totalRows) * 100) : 0;
  const averageRating =
    ratedCount > 0 ? Math.round((ratingSum / ratedCount) * 10) / 10 : null;
  const totalHours = Math.round(totalHoursRaw * 10) / 10;

  return {
    totalRows,
    completedCount,
    completionRate,
    ratedCount,
    averageRating,
    averageRatingPtBr:
      averageRating !== null ? averageRating.toFixed(1).replace('.', ',') : '—',
    totalHours,
    totalHoursPtBr: formatHoursCompact(totalHours),
    totalPagesOrEpisodes: Math.round(totalPagesOrEpisodes),
  };
}

function collectDailyActivityMap({
  items = [],
  bookReadingSessions = [],
  readingSessions = [],
  dailyLogs = {},
  streakHistory = [],
} = {}) {
  const countsByDate = new Map();
  const bump = (dateKey, amount = 1) => {
    if (!dateKey || amount <= 0) return;
    countsByDate.set(dateKey, (countsByDate.get(dateKey) || 0) + amount);
  };

  for (const s of Array.isArray(bookReadingSessions) ? bookReadingSessions : []) {
    if (!s) continue;
    const key =
      toLocalDateKey(s.dateKey) ||
      toLocalDateKey(s.endedAt) ||
      toLocalDateKey(s.startedAt);
    const activeMs = Math.max(
      0,
      Number(s.activeMs) ||
        (Number(s.durationSeconds) > 0 ? Number(s.durationSeconds) * 1000 : 0)
    );
    if (key && activeMs > 0) {
      bump(key, Math.max(1, Math.min(4, Math.ceil(activeMs / (20 * 60_000)))));
    }
  }

  for (const s of Array.isArray(readingSessions) ? readingSessions : []) {
    if (!s) continue;
    const key =
      toLocalDateKey(s.date) ||
      toLocalDateKey(s.createdAt) ||
      toLocalDateKey(s.timestamp);
    if (key) bump(key, 1);
  }

  if (dailyLogs && typeof dailyLogs === 'object') {
    for (const [k, v] of Object.entries(dailyLogs)) {
      const key = toLocalDateKey(k);
      if (!key) continue;
      const n =
        typeof v === 'number'
          ? v
          : Number(v?.count || v?.sessions || (Number(v?.pages) > 0 ? 1 : 0) || 0);
      if (n > 0) bump(key, Math.min(4, Math.max(1, Math.round(n))));
    }
  }

  for (const h of Array.isArray(streakHistory) ? streakHistory : []) {
    const key = toLocalDateKey(h);
    if (key && !countsByDate.has(key)) bump(key, 1);
  }

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.inBacklog === false) continue;

    if (Array.isArray(item.playSessions)) {
      for (const ps of item.playSessions) {
        const key = toLocalDateKey(ps?.date) || toLocalDateKey(ps?.createdAt);
        if (key) {
          const mins = Number(ps?.minutes ?? ps?.durationMinutes) || 30;
          bump(key, Math.max(1, Math.min(3, Math.ceil(mins / 45))));
        }
      }
    }

    const reexps = [
      ...(Array.isArray(item.reexperiences) ? item.reexperiences : []),
      ...(Array.isArray(item.rereads) ? item.rereads : []),
    ];
    for (const r of reexps) {
      const key =
        typeof r === 'string'
          ? toLocalDateKey(r)
          : toLocalDateKey(r?.completedAt || r?.date || r?.startedAt);
      if (key) bump(key, 2);
    }

    const compKey = resolveWorkCompletedDateKey(item);
    if (compKey && resolveCanonicalWorkStatus(item) === 'completed') {
      bump(compKey, 2);
    } else if (resolveCanonicalWorkStatus(item) === 'in_progress') {
      const updKey = toLocalDateKey(item.updatedAt);
      if (updKey) bump(updKey, 1);
    }
  }

  return countsByDate;
}

function computeStreaksFromActivityMap(countsByDate, nowMs = Date.now()) {
  const activeDates = Array.from(countsByDate.entries())
    .filter(([, count]) => count > 0)
    .map(([dateKey]) => dateKey)
    .sort();

  if (activeDates.length === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  const activeSet = new Set(activeDates);

  // Longest streak
  let longestStreak = 0;
  let running = 0;
  let prevDayIndex = null;
  for (const key of activeDates) {
    const dt = parseDateKeyLocalNoon(key);
    if (!dt) continue;
    const dayIndex = Math.round(dt.getTime() / DAY_MS);
    if (prevDayIndex !== null && dayIndex === prevDayIndex + 1) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longestStreak) longestStreak = running;
    prevDayIndex = dayIndex;
  }

  // Current streak (aceita hoje ou ontem como âncora ativa)
  const todayKey = toLocalDateKey(nowMs);
  const todayNoon = parseDateKeyLocalNoon(todayKey);
  const yesterdayKey = todayNoon ? toLocalDateKey(todayNoon.getTime() - DAY_MS) : null;

  let anchorMs = null;
  if (todayKey && activeSet.has(todayKey)) {
    anchorMs = todayNoon.getTime();
  } else if (yesterdayKey && activeSet.has(yesterdayKey)) {
    anchorMs = todayNoon.getTime() - DAY_MS;
  }

  let currentStreak = 0;
  if (anchorMs !== null) {
    let cursor = anchorMs;
    while (currentStreak < 3650) {
      const k = toLocalDateKey(cursor);
      if (!k || !activeSet.has(k)) break;
      currentStreak += 1;
      cursor -= DAY_MS;
    }
  }

  return { currentStreak, longestStreak };
}

function mapCountToHeatLevel(count) {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

/**
 * 4. Heatmap de Consistência (matriz de semanas x 7 dias, níveis 0..4).
 */
export function buildActivityHeatmapGrid({
  items = [],
  bookReadingSessions = [],
  readingSessions = [],
  dailyLogs = {},
  streakHistory = [],
  weeks = 16,
  nowMs = Date.now(),
} = {}) {
  const safeWeeks = Math.max(4, Math.min(52, Math.round(Number(weeks) || 16)));
  const countsByDate = collectDailyActivityMap({
    items,
    bookReadingSessions,
    readingSessions,
    dailyLogs,
    streakHistory,
  });

  const { currentStreak, longestStreak } = computeStreaksFromActivityMap(countsByDate, nowMs);
  const todayKey = toLocalDateKey(nowMs);
  const todayNoon = parseDateKeyLocalNoon(todayKey) || new Date(nowMs);
  todayNoon.setHours(12, 0, 0, 0);

  // Alinha o fim da última coluna no sábado da semana atual
  const todayDow = todayNoon.getDay(); // 0 = Dom ... 6 = Sáb
  const endSaturdayMs = todayNoon.getTime() + (6 - todayDow) * DAY_MS;
  const totalDays = safeWeeks * 7;
  const startSundayMs = endSaturdayMs - (totalDays - 1) * DAY_MS;

  const columns = [];
  let totalActiveDays = 0;
  let maxCount = 0;

  for (let w = 0; w < safeWeeks; w += 1) {
    const days = [];
    for (let d = 0; d < 7; d += 1) {
      const cellMs = startSundayMs + (w * 7 + d) * DAY_MS;
      const dateKey = toLocalDateKey(cellMs);
      const isFuture = cellMs > todayNoon.getTime() + 1000;
      const count = isFuture ? 0 : countsByDate.get(dateKey) || 0;
      const level = isFuture ? 0 : mapCountToHeatLevel(count);
      if (count > 0) totalActiveDays += 1;
      if (count > maxCount) maxCount = count;
      days.push({
        dateKey,
        labelPtBr: formatDateKeyPtBr(dateKey),
        weekdayShort: PT_WEEKDAY_SHORT[d],
        count,
        level,
        isFuture,
        isToday: dateKey === todayKey,
      });
    }
    columns.push(days);
  }

  return {
    weeks: safeWeeks,
    totalDays,
    totalActiveDays,
    maxCount,
    currentStreak,
    longestStreak,
    columns,
  };
}

/**
 * 5. Série de Barras Semanais (7 dias) ou Mensais (12 meses) para gráfico sólido + hachurado.
 */
export function buildBentoBarSeries({
  items = [],
  bookReadingSessions = [],
  readingSessions = [],
  dailyLogs = {},
  mode = 'weekly',
  nowMs = Date.now(),
  dailyTarget = 2,
  monthlyTarget = 4,
} = {}) {
  const safeMode = mode === 'monthly' ? 'monthly' : 'weekly';
  const todayKey = toLocalDateKey(nowMs);
  const todayNoon = parseDateKeyLocalNoon(todayKey) || new Date(nowMs);
  todayNoon.setHours(12, 0, 0, 0);

  if (safeMode === 'weekly') {
    const countsByDate = collectDailyActivityMap({
      items,
      bookReadingSessions,
      readingSessions,
      dailyLogs,
    });
    const safeTarget = Math.max(1, Math.round(Number(dailyTarget) || 2));
    const bars = [];
    let maxVal = safeTarget;

    for (let offset = 6; offset >= 0; offset -= 1) {
      const ms = todayNoon.getTime() - offset * DAY_MS;
      const dt = new Date(ms);
      const key = toLocalDateKey(ms);
      const completed = countsByDate.get(key) || 0;
      const pending = Math.max(0, safeTarget - completed);
      const total = Math.max(completed, safeTarget);
      if (total > maxVal) maxVal = total;
      bars.push({
        key,
        label: PT_WEEKDAY_SHORT[dt.getDay()],
        completed,
        target: safeTarget,
        pending,
        total,
        isToday: offset === 0,
      });
    }

    return {
      mode: 'weekly',
      maxValue: maxVal,
      bars: bars.map((b) => ({
        ...b,
        fillPct: maxVal > 0 ? Math.round((b.completed / maxVal) * 100) : 0,
        targetPct: maxVal > 0 ? Math.round((b.target / maxVal) * 100) : 0,
      })),
    };
  }

  // Série anual de 12 meses (conclusões por mês no ano atual)
  const year = todayNoon.getFullYear();
  const safeMonthTarget = Math.max(1, Math.round(Number(monthlyTarget) || 4));
  const countsByMonth = new Array(12).fill(0);

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.inBacklog === false) continue;
    if (resolveCanonicalWorkStatus(item) !== 'completed') continue;
    const compKey = resolveWorkCompletedDateKey(item);
    const dt = compKey ? parseDateKeyLocalNoon(compKey) : null;
    if (dt && dt.getFullYear() === year) {
      countsByMonth[dt.getMonth()] += 1;
    }
  }

  let maxVal = safeMonthTarget;
  const bars = countsByMonth.map((completed, idx) => {
    const pending = Math.max(0, safeMonthTarget - completed);
    const total = Math.max(completed, safeMonthTarget);
    if (total > maxVal) maxVal = total;
    return {
      key: `${year}-${String(idx + 1).padStart(2, '0')}`,
      label: PT_MONTH_SHORT[idx],
      completed,
      target: safeMonthTarget,
      pending,
      total,
      isCurrentMonth: idx === todayNoon.getMonth(),
    };
  });

  return {
    mode: 'monthly',
    year,
    maxValue: maxVal,
    bars: bars.map((b) => ({
      ...b,
      fillPct: maxVal > 0 ? Math.round((b.completed / maxVal) * 100) : 0,
      targetPct: maxVal > 0 ? Math.round((b.target / maxVal) * 100) : 0,
    })),
  };
}

/**
 * 6. Snapshot completo do Bento Dashboard (KPIs 2x2, Heatmap, Barras, Arco Geral e Mundos).
 */
export function computeBentoMetricsSnapshot({
  items = [],
  filteredItems = null,
  profile = null,
  bookReadingSessions = [],
  readingSessions = [],
  dailyLogs = {},
  streakHistory = [],
  libraryBooks = [],
  period = 'all',
  world = 'all',
  weeks = 16,
  nowMs = Date.now(),
} = {}) {
  const allBacklog = (Array.isArray(items) ? items : []).filter(
    (w) => w && w.inBacklog !== false
  );
  const scoped = Array.isArray(filteredItems)
    ? filteredItems
    : filterWorksForMetricsView(allBacklog, { world, period }, { nowMs });

  const now = new Date(Number.isFinite(nowMs) ? nowMs : Date.now());
  const curYear = now.getFullYear();
  const curMonth = now.getMonth();

  // Delta no mês atual (ou comparado ao mês anterior)
  const worldScoped =
    world && world !== 'all'
      ? allBacklog.filter((w) => inferDomainFromWork(w) === world)
      : allBacklog;

  let addedOrDoneThisMonth = 0;
  let addedOrDonePrevMonth = 0;
  const prevMonthDate = new Date(curYear, curMonth - 1, 15, 12, 0, 0);
  const prevYear = prevMonthDate.getFullYear();
  const prevMonth = prevMonthDate.getMonth();

  for (const w of worldScoped) {
    const key = resolveWorkReferenceDateKey(w);
    const dt = key ? parseDateKeyLocalNoon(key) : null;
    if (!dt) continue;
    if (dt.getFullYear() === curYear && dt.getMonth() === curMonth) {
      addedOrDoneThisMonth += 1;
    } else if (dt.getFullYear() === prevYear && dt.getMonth() === prevMonth) {
      addedOrDonePrevMonth += 1;
    }
  }

  const deltaVsPrevMonth = addedOrDoneThisMonth - addedOrDonePrevMonth;
  const deltaLabel =
    period === 'month'
      ? `${deltaVsPrevMonth >= 0 ? '+' : ''}${deltaVsPrevMonth} vs mês anterior`
      : `+${addedOrDoneThisMonth} este mês`;

  const summary = computeSheetSummaryRow(scoped, {
    bookReadingSessions,
    libraryBooks,
  });

  const heatmap = buildActivityHeatmapGrid({
    items: worldScoped,
    bookReadingSessions,
    readingSessions,
    dailyLogs,
    streakHistory,
    weeks,
    nowMs,
  });

  const annualGoals = computeAnnualGoalsProgress(allBacklog, profile?.annualGoal, curYear);
  const activeGoal =
    world && world !== 'all'
      ? annualGoals.domains.find((d) => d.domainId === world) || null
      : null;

  const goalCompleted = activeGoal ? activeGoal.completed : annualGoals.totalCompleted;
  const goalTarget = activeGoal ? activeGoal.target : annualGoals.totalTarget;
  const goalPct =
    goalTarget > 0 ? Math.min(100, Math.round((goalCompleted / goalTarget) * 100)) : 0;

  const monthlyTargetPerBar = Math.max(1, Math.round(goalTarget / 12));
  const weeklyBars = buildBentoBarSeries({
    items: worldScoped,
    bookReadingSessions,
    readingSessions,
    dailyLogs,
    mode: 'weekly',
    nowMs,
    dailyTarget: 2,
  });
  const monthlyBars = buildBentoBarSeries({
    items: worldScoped,
    bookReadingSessions,
    readingSessions,
    dailyLogs,
    mode: 'monthly',
    nowMs,
    monthlyTarget: monthlyTargetPerBar,
  });

  // Ritmo médio semanal (últimas 4 semanas)
  const cutoff28d = now.getTime() - 28 * DAY_MS;
  const completed28d = worldScoped.filter((w) => {
    if (resolveCanonicalWorkStatus(w) !== 'completed') return false;
    const key = resolveWorkCompletedDateKey(w);
    const dt = key ? parseDateKeyLocalNoon(key) : null;
    return Boolean(dt && dt.getTime() >= cutoff28d);
  }).length;
  const avgWeeklyWorks = Math.round((completed28d / 4) * 10) / 10;

  // Distribuição por mundo sobre o recorte
  const worldDistribution = OMNIPRISM_DOMAIN_IDS.map((domainId) => {
    const meta = getDomainMeta(domainId);
    const domItems = scoped.filter((w) => inferDomainFromWork(w) === domainId);
    const domCompleted = domItems.filter(
      (w) => resolveCanonicalWorkStatus(w) === 'completed'
    ).length;
    return {
      domainId,
      label: meta?.tabLabel || meta?.shortLabel || domainId,
      total: domItems.length,
      completed: domCompleted,
      pct: domItems.length > 0 ? Math.round((domCompleted / domItems.length) * 100) : 0,
      sharePct: scoped.length > 0 ? Math.round((domItems.length / scoped.length) * 100) : 0,
    };
  });

  const inProgressCount = scoped.filter(
    (w) => resolveCanonicalWorkStatus(w) === 'in_progress'
  ).length;
  const plannedCount = scoped.filter(
    (w) => resolveCanonicalWorkStatus(w) === 'planned'
  ).length;

  return {
    kpis: {
      total: scoped.length,
      completed: summary.completedCount,
      deltaThisMonth: addedOrDoneThisMonth,
      deltaVsPrevMonth,
      deltaLabel,
      currentStreak: heatmap.currentStreak,
      longestStreak: heatmap.longestStreak,
      totalHours: summary.totalHours,
      totalHoursLabel: summary.totalHoursPtBr,
      avgWeeklyWorks,
      paceLabel:
        summary.totalHours > 0
          ? summary.totalHoursPtBr
          : `${String(avgWeeklyWorks).replace('.', ',')}/sem`,
      paceSubLabel:
        summary.totalHours > 0
          ? `${String(avgWeeklyWorks).replace('.', ',')} obras/sem`
          : 'Média últimos 28 dias',
      goalCompleted,
      goalTarget,
      goalPct,
      goalYear: curYear,
    },
    summary,
    heatmap,
    barSeries: {
      weekly: weeklyBars,
      monthly: monthlyBars,
    },
    overallProgress: {
      completedCount: summary.completedCount,
      totalCount: scoped.length,
      completionPct: summary.completionRate,
      inProgressCount,
      plannedCount,
    },
    worldDistribution,
  };
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * 7. Exporta o recorte filtrado em CSV UTF-8 com BOM (`\uFEFF`) pronto para o Google Sheets.
 */
export function exportFilteredWorksToCsv(
  worksOrRows = [],
  { bookReadingSessions = [], libraryBooks = [] } = {}
) {
  const readingMsByWorkId = buildReadingHoursByWorkMap(bookReadingSessions, libraryBooks);
  const rows = (Array.isArray(worksOrRows) ? worksOrRows : [])
    .filter(Boolean)
    .map((entry) =>
      entry && typeof entry.canonicalStatus === 'string' && entry.work
        ? entry
        : deriveWorkSheetRow(entry, { readingMsByWorkId })
    );

  const headers = [
    '#',
    'Obra',
    'Criador',
    'Mundo',
    'Status',
    'Nota',
    'Progresso (%)',
    'Tempo / Volume',
    'Concluído',
    'Universo',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  rows.forEach((row, idx) => {
    const cells = [
      idx + 1,
      row.title,
      row.creator,
      row.worldLabel,
      row.statusLabel,
      row.ratingStars !== null ? row.ratingLabel : '',
      row.progressPercent,
      row.timeOrVolumeLabel === '—' ? '' : row.timeOrVolumeLabel,
      row.completedAt || '',
      row.universeName,
    ];
    lines.push(cells.map(escapeCsvCell).join(','));
  });

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const INLINE_STATUS_CYCLE = Object.freeze([
  'in_progress',
  'completed',
  'planned',
  'paused',
]);

/**
 * Alterna o status inline no Modo Sheets (`Em andamento -> Concluído -> Planejado -> Pausado`),
 * devolvendo o patch pronto para `onUpdateItem(work.id, patch)`.
 */
export function buildNextSheetStatusPatch(work = {}, nowIso = new Date().toISOString()) {
  const current = resolveCanonicalWorkStatus(work);
  const idx = INLINE_STATUS_CYCLE.indexOf(current);
  const nextCanonical = INLINE_STATUS_CYCLE[(idx + 1) % INLINE_STATUS_CYCLE.length];
  const nextInternal = canonicalStatusToInternalStatus(nextCanonical);
  const todayIso = String(nowIso).slice(0, 10);

  if (nextCanonical === 'completed') {
    return {
      status: 'completed',
      progress: 100,
      completedDate: work.completedDate || todayIso,
      firstCompletedAt: work.firstCompletedAt || nowIso,
      updatedAt: nowIso,
    };
  }

  return {
    status: nextInternal,
    ...(nextCanonical === 'planned' ? { progress: 0 } : {}),
    updatedAt: nowIso,
  };
}

/**
 * Gera patch de nota (escala 0..5 estrelas -> 0..100 interno) para edição inline no Modo Sheets.
 */
export function buildSheetRatingPatch(starsValue = null, nowIso = new Date().toISOString()) {
  if (starsValue === null || starsValue === undefined || starsValue === '') {
    return {
      rating: null,
      ratingSource: null,
      updatedAt: nowIso,
    };
  }
  const safeStars = Math.max(0.5, Math.min(5, Math.round(Number(starsValue) * 2) / 2));
  return {
    rating: Math.round(safeStars * 20),
    ratingSource: 'manual',
    updatedAt: nowIso,
  };
}

/**
 * Gera patch de progresso (ajuste exato em % ou avanço rápido `+1` conforme o mundo)
 * para edição inline no Modo Sheets, concluindo automaticamente ao atingir 100%.
 */
export function buildSheetProgressPatch(
  work = {},
  { nextPct = null, quickStep = false } = {},
  nowIso = new Date().toISOString()
) {
  const domain = inferDomainFromWork(work);
  const todayIso = String(nowIso).slice(0, 10);

  if (quickStep) {
    if (
      domain === 'cinema' &&
      (work.workType === 'series' || work.workType === 'anime' || Number(work.totalEpisodes) > 0)
    ) {
      const nextEp = Math.max(0, Math.round(Number(work.currentEpisode) || 0)) + 1;
      const totalEp = Number(work.totalEpisodes) || 0;
      const pct = totalEp > 0 ? Math.min(100, Math.round((nextEp / totalEp) * 100)) : Math.min(100, (Number(work.progress) || 0) + 10);
      const done = totalEp > 0 && nextEp >= totalEp;
      return {
        currentEpisode: totalEp > 0 ? Math.min(totalEp, nextEp) : nextEp,
        progress: done ? 100 : pct,
        status: done ? 'completed' : 'playing',
        ...(done
          ? { completedDate: work.completedDate || todayIso, firstCompletedAt: work.firstCompletedAt || nowIso }
          : {}),
        updatedAt: nowIso,
      };
    }

    if (domain === 'reading' && Number(work.totalPages) > 0) {
      const total = Math.round(Number(work.totalPages));
      const nextPages = Math.min(total, Math.max(0, Math.round(Number(work.pagesRead) || 0)) + 15);
      const pct = Math.min(100, Math.round((nextPages / total) * 100));
      const done = nextPages >= total;
      return {
        pagesRead: nextPages,
        progress: done ? 100 : pct,
        status: done ? 'completed' : 'playing',
        ...(done
          ? { completedDate: work.completedDate || todayIso, firstCompletedAt: work.firstCompletedAt || nowIso }
          : {}),
        updatedAt: nowIso,
      };
    }

    if (domain === 'games') {
      const nextHours = Number(((Number(work.hoursPlayed) || 0) + 0.5).toFixed(1));
      const pct = Math.min(100, Math.round(Number(work.progress) || 0) + 5);
      const done = pct >= 100;
      return {
        hoursPlayed: nextHours,
        progress: pct,
        status: done ? 'completed' : 'playing',
        ...(done
          ? { completedDate: work.completedDate || todayIso, firstCompletedAt: work.firstCompletedAt || nowIso }
          : {}),
        updatedAt: nowIso,
      };
    }

    const curPct = Math.round(Number(calculateWorkProgress(work)) || 0);
    const bumped = Math.min(100, curPct + 10);
    const done = bumped >= 100;
    return {
      progress: bumped,
      status: done ? 'completed' : 'playing',
      ...(done
        ? { completedDate: work.completedDate || todayIso, firstCompletedAt: work.firstCompletedAt || nowIso }
        : {}),
      updatedAt: nowIso,
    };
  }

  const clamped = Math.max(0, Math.min(100, Math.round(Number(nextPct) || 0)));
  const done = clamped >= 100;
  const patch = {
    progress: clamped,
    status: done ? 'completed' : clamped > 0 ? 'playing' : 'queued',
    updatedAt: nowIso,
  };
  if (domain === 'reading' && Number(work.totalPages) > 0) {
    patch.pagesRead = Math.round((clamped / 100) * Number(work.totalPages));
  }
  if (domain === 'cinema' && Number(work.totalEpisodes) > 0) {
    patch.currentEpisode = Math.round((clamped / 100) * Number(work.totalEpisodes));
  }
  if (done) {
    patch.completedDate = work.completedDate || todayIso;
    patch.firstCompletedAt = work.firstCompletedAt || nowIso;
  }
  return patch;
}
