import { inferDomainFromWork } from '../config/domainConfig.js';

export const WEEKLY_RHYTHM_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Converte timestamp ISO/ms ou data YYYY-MM-DD em chave local YYYY-MM-DD.
 */
export function getLocalDateKeyFromTimestamp(input) {
  if (!input) return null;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) return null;
    const d = new Date(parsed);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  if (typeof input === 'number' && Number.isFinite(input)) {
    const d = new Date(input);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return null;
}

/**
 * Gera conjunto ordenado das últimas N datas locais (incluindo hoje).
 */
export function buildLastNDaysKeys(days = WEEKLY_RHYTHM_DAYS, nowMs = Date.now()) {
  const safeDays = Math.max(1, Math.min(31, Number(days) || WEEKLY_RHYTHM_DAYS));
  const baseDate = new Date(Number.isFinite(nowMs) ? nowMs : Date.now());
  baseDate.setHours(12, 0, 0, 0);
  const keys = [];
  for (let i = safeDays - 1; i >= 0; i -= 1) {
    const d = new Date(baseDate.getTime() - i * DAY_MS);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    keys.push(`${y}-${m}-${day}`);
  }
  return keys;
}

/**
 * Formata minutos acumulados em rótulo editorial compacto (ex.: "2h 15m", "45 min").
 */
export function formatCompactDurationMinutes(totalMinutes) {
  const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
  if (mins <= 0) return '0 min';
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  if (rem === 0) return `${hours}h`;
  return `${hours}h ${rem}m`;
}

/**
 * Agrega a atividade real dos últimos 7 dias em todos os mundos do OmniPrism
 * (Leitura, Cinema/Séries/Anime, Jogos e Música) para o card discreto "Seu Ritmo".
 */
export function computeWeeklyRhythmSummary({
  items = [],
  bookReadingSessions = [],
  readingSessions = [],
  dailyLogs = {},
  nowMs = Date.now(),
  domainFilter = 'all',
} = {}) {
  const windowKeys = buildLastNDaysKeys(WEEKLY_RHYTHM_DAYS, nowMs);
  const windowSet = new Set(windowKeys);
  const activeDayKeys = new Set();

  const safeItems = (Array.isArray(items) ? items : []).filter(
    (item) => item && item.inBacklog !== false
  );

  // 1) Leitura: tempo ativo em bookReadingSessions + readingSessions + páginas em dailyLogs
  let readingMs = 0;
  let readingPages = 0;
  let readingWorksCount = 0;

  if (domainFilter === 'all' || domainFilter === 'reading') {
    for (const session of Array.isArray(bookReadingSessions) ? bookReadingSessions : []) {
      if (!session) continue;
      const dayKey =
        getLocalDateKeyFromTimestamp(session.dateKey) ||
        getLocalDateKeyFromTimestamp(session.endedAt) ||
        getLocalDateKeyFromTimestamp(session.startedAt);
      if (!dayKey || !windowSet.has(dayKey)) continue;
      const activeMs = Math.max(
        0,
        Number(session.activeMs) ||
          (Number(session.durationSeconds) > 0 ? Number(session.durationSeconds) * 1000 : 0)
      );
      if (activeMs > 0) {
        readingMs += activeMs;
        activeDayKeys.add(dayKey);
      }
    }

    for (const session of Array.isArray(readingSessions) ? readingSessions : []) {
      if (!session) continue;
      const dayKey =
        getLocalDateKeyFromTimestamp(session.date) ||
        getLocalDateKeyFromTimestamp(session.createdAt) ||
        getLocalDateKeyFromTimestamp(session.timestamp);
      if (!dayKey || !windowSet.has(dayKey)) continue;
      const mins = Math.max(0, Number(session.durationMinutes || session.minutes || 0));
      const pages = Math.max(0, Number(session.pagesRead || session.pages || 0));
      if (mins > 0) readingMs += mins * 60_000;
      if (pages > 0) readingPages += pages;
      if (mins > 0 || pages > 0) activeDayKeys.add(dayKey);
    }

    if (dailyLogs && typeof dailyLogs === 'object') {
      for (const [dateKey, entry] of Object.entries(dailyLogs)) {
        if (!windowSet.has(dateKey)) continue;
        const count =
          typeof entry === 'number'
            ? entry
            : Number(entry?.pages || entry?.count || entry?.sessions || 0);
        if (count > 0) {
          activeDayKeys.add(dateKey);
          if (typeof entry === 'object' && Number(entry?.pages) > 0 && readingPages === 0) {
            readingPages += Number(entry.pages);
          }
        }
      }
    }
  }

  // 2) Obras tocadas/concluídas nos últimos 7 dias por mundo + sessões de jogatina
  let cinemaWorksCount = 0;
  let cinemaRewatchesCount = 0;
  let gamesMinutes = 0;
  let gamesSessionsCount = 0;
  let gamesWorksCount = 0;
  let musicWorksCount = 0;

  for (const item of safeItems) {
    const dom = inferDomainFromWork(item);
    if (domainFilter !== 'all' && dom !== domainFilter) continue;

    // Sessões de jogatina (v2.9.0 9B: `minutes` oficial + `durationMinutes` compatível)
    if (dom === 'games' && Array.isArray(item.playSessions)) {
      for (const ps of item.playSessions) {
        if (!ps) continue;
        const psDay =
          getLocalDateKeyFromTimestamp(ps.date) ||
          getLocalDateKeyFromTimestamp(ps.createdAt);
        if (!psDay || !windowSet.has(psDay)) continue;
        const mins = Math.max(
          0,
          Number(ps.minutes ?? ps.durationMinutes) ||
            (Number(ps.hours) > 0 ? Math.round(Number(ps.hours) * 60) : 0)
        );
        if (mins > 0) {
          gamesMinutes += mins;
          gamesSessionsCount += 1;
          activeDayKeys.add(psDay);
        }
      }
    }

    // Reassistidas / releituras (`reexperiences` Akashic + `rereads` + `rewatchLogs`) nos últimos 7 dias
    const reexperienceEntries = [
      ...(Array.isArray(item.reexperiences) ? item.reexperiences : []),
      ...(Array.isArray(item.rereads) ? item.rereads : []),
      ...(Array.isArray(item.rewatchLogs) ? item.rewatchLogs : []),
    ];
    for (const rw of reexperienceEntries) {
      const rwDay =
        typeof rw === 'string'
          ? getLocalDateKeyFromTimestamp(rw)
          : getLocalDateKeyFromTimestamp(
              rw?.completedAt || rw?.date || rw?.watchedAt || rw?.startedAt
            );
      if (rwDay && windowSet.has(rwDay)) {
        activeDayKeys.add(rwDay);
        if (dom === 'cinema') cinemaRewatchesCount += 1;
        else if (dom === 'reading') readingWorksCount += 1;
        else if (dom === 'games') gamesWorksCount += 1;
        else if (dom === 'music') musicWorksCount += 1;
      }
    }

    // Atividade recente na obra (conclusão ou atualização de progresso)
    const activityDay =
      getLocalDateKeyFromTimestamp(item.completedDate) ||
      getLocalDateKeyFromTimestamp(item.completedAt) ||
      getLocalDateKeyFromTimestamp(item.updatedAt);

    if (
      activityDay &&
      windowSet.has(activityDay) &&
      (item.status === 'completed' || item.status === 'playing' || item.status === 'rewatching')
    ) {
      activeDayKeys.add(activityDay);
      if (dom === 'reading') readingWorksCount += 1;
      else if (dom === 'cinema') cinemaWorksCount += 1;
      else if (dom === 'games') gamesWorksCount += 1;
      else if (dom === 'music') musicWorksCount += 1;
    }
  }

  const readingMinutes = Math.round(readingMs / 60_000);

  // Rótulos enxutos e naturais (tabular-nums na UI)
  let readingLabel = 'Sem registro';
  if (readingMinutes > 0) {
    readingLabel = `${formatCompactDurationMinutes(readingMinutes)}`;
  } else if (readingPages > 0) {
    readingLabel = `${readingPages} págs`;
  } else if (readingWorksCount > 0) {
    readingLabel = readingWorksCount === 1 ? '1 leitura' : `${readingWorksCount} leituras`;
  }

  const totalCinemaTouches = cinemaWorksCount + cinemaRewatchesCount;
  let cinemaLabel = 'Sem registro';
  if (totalCinemaTouches > 0) {
    cinemaLabel = totalCinemaTouches === 1 ? '1 título' : `${totalCinemaTouches} títulos`;
  }

  let gamesLabel = 'Sem registro';
  if (gamesMinutes > 0) {
    gamesLabel = formatCompactDurationMinutes(gamesMinutes);
  } else if (gamesWorksCount > 0) {
    gamesLabel = gamesWorksCount === 1 ? '1 jogo' : `${gamesWorksCount} jogos`;
  }

  const musicLabel =
    musicWorksCount > 0
      ? musicWorksCount === 1
        ? '1 álbum'
        : `${musicWorksCount} álbuns`
      : 'Sem registro';

  const activeDaysCount = activeDayKeys.size;
  const activeDaysPct = Math.round((activeDaysCount / WEEKLY_RHYTHM_DAYS) * 100);
  const hasActivity =
    activeDaysCount > 0 ||
    readingMinutes > 0 ||
    readingPages > 0 ||
    readingWorksCount > 0 ||
    totalCinemaTouches > 0 ||
    gamesMinutes > 0 ||
    gamesWorksCount > 0 ||
    musicWorksCount > 0;

  const pillars = [
    {
      id: 'reading',
      label: 'Leitura',
      value: readingLabel,
      active: readingMinutes > 0 || readingPages > 0 || readingWorksCount > 0,
    },
    {
      id: 'cinema',
      label: 'Tela',
      value: cinemaLabel,
      active: totalCinemaTouches > 0,
    },
    {
      id: 'games',
      label: 'Jogos',
      value: gamesLabel,
      active: gamesMinutes > 0 || gamesWorksCount > 0,
    },
  ];

  if (musicWorksCount > 0 || domainFilter === 'music') {
    pillars.push({
      id: 'music',
      label: 'Música',
      value: musicLabel,
      active: musicWorksCount > 0,
    });
  }

  return {
    periodLabel: 'Últimos 7 dias',
    activeDaysCount,
    activeDaysPct,
    hasActivity,
    readingMinutes,
    readingPages,
    readingWorksCount,
    readingLabel,
    cinemaWorksCount,
    cinemaRewatchesCount,
    cinemaLabel,
    gamesMinutes,
    gamesSessionsCount,
    gamesWorksCount,
    gamesLabel,
    musicWorksCount,
    musicLabel,
    pillars,
  };
}
