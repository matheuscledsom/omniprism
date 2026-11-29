/**
 * Funções puras de métricas da Biblioteca Digital local (OmniPrism v2.7.4 — Fase 5A).
 * Sem dependência de DOM, React ou armazenamento externo.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_STATUS_SET = new Set(['reading', 'playing', 'rewatching']);

export function isActiveReadingBook(book) {
  if (!book || typeof book !== 'object') return false;
  return ACTIVE_STATUS_SET.has(String(book.status || '').trim().toLowerCase());
}

export function resolveBookProgressPct(book) {
  if (!book || typeof book !== 'object') return 0;
  const rawPct = book.progressPct;
  if (rawPct !== null && rawPct !== undefined && rawPct !== '' && Number.isFinite(Number(rawPct))) {
    return Math.max(0, Math.min(100, Number(rawPct)));
  }
  const current = Math.max(0, Number(book.currentPage) || 0);
  const total = Number(book.totalPages);
  if (Number.isFinite(total) && total > 0) {
    return Math.max(0, Math.min(100, (Math.min(current, total) / total) * 100));
  }
  return 0;
}

export function computeLibraryFormatSummary(books = []) {
  const list = Array.isArray(books) ? books.filter(Boolean) : [];
  const byFormat = { epub: 0, pdf: 0, cbz: 0 };
  let readingCount = 0;
  let completedCount = 0;
  let unreadCount = 0;
  let missingLocalFileCount = 0;

  for (const book of list) {
    const fmt = String(book.format || '').trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(byFormat, fmt)) {
      byFormat[fmt] += 1;
    }

    const status = String(book.status || '').trim().toLowerCase();
    if (ACTIVE_STATUS_SET.has(status)) {
      readingCount += 1;
    } else if (status === 'completed') {
      completedCount += 1;
    } else {
      unreadCount += 1;
    }

    if (book.hasLocalFile === false) {
      missingLocalFileCount += 1;
    }
  }

  return {
    totalFiles: list.length,
    byFormat,
    readingCount,
    completedCount,
    unreadCount,
    missingLocalFileCount,
  };
}

export function computeLibraryPagesMetrics(books = []) {
  const list = Array.isArray(books) ? books.filter(Boolean) : [];
  let pagesRead = 0;
  let pagesRemaining = 0;
  let activeWithUnknownPagesCount = 0;

  for (const book of list) {
    const current = Math.max(0, Math.round(Number(book.currentPage) || 0));
    pagesRead += current;

    if (isActiveReadingBook(book)) {
      const total = Number(book.totalPages);
      if (Number.isFinite(total) && total > 0) {
        pagesRemaining += Math.max(0, Math.round(total) - current);
      } else {
        activeWithUnknownPagesCount += 1;
      }
    }
  }

  return {
    pagesRead,
    pagesRemaining,
    activeWithUnknownPagesCount,
  };
}

export function computeAverageProgressPct(books = []) {
  const list = Array.isArray(books) ? books.filter(Boolean) : [];
  const qualifying = list.filter((b) => Math.max(0, Number(b.currentPage) || 0) >= 1);
  if (qualifying.length === 0) {
    return {
      averageProgressPct: 0,
      qualifyingBooksCount: 0,
    };
  }

  const sum = qualifying.reduce((acc, b) => acc + resolveBookProgressPct(b), 0);
  const average = Math.round((sum / qualifying.length) * 10) / 10;

  return {
    averageProgressPct: Math.max(0, Math.min(100, average)),
    qualifyingBooksCount: qualifying.length,
  };
}

export function computeReadingPace(
  sessions = [],
  { nowMs = Date.now(), windowDays = 14 } = {}
) {
  const list = Array.isArray(sessions) ? sessions.filter(Boolean) : [];
  const safeDays = Math.max(1, Math.round(Number(windowDays) || 14));
  const windowStartMs = nowMs - safeDays * DAY_MS;
  const maxAllowedMs = nowMs + 60_000;

  let pagesInWindow = 0;
  let sessionsInWindow = 0;

  for (const session of list) {
    const tsRaw = session.endedAt || session.startedAt;
    const tsMs = tsRaw ? Date.parse(String(tsRaw)) : NaN;
    if (!Number.isFinite(tsMs)) continue;
    if (tsMs < windowStartMs || tsMs > maxAllowedMs) continue;

    const pages = Math.max(0, Number(session.pagesRead) || 0);
    pagesInWindow += pages;
    sessionsInWindow += 1;
  }

  const pacePagesPerDayExact = pagesInWindow / safeDays;
  const pacePagesPerDay = Math.round(pacePagesPerDayExact * 10) / 10;

  return {
    windowDays: safeDays,
    sessionsInWindow,
    pagesInWindow,
    pacePagesPerDayExact,
    pacePagesPerDay,
  };
}

export function computeEstimatedTimeRemaining(pagesRemaining, pacePagesPerDayExact) {
  const remaining = Math.max(0, Number(pagesRemaining) || 0);
  const pace = Number(pacePagesPerDayExact) || 0;

  if (!(pace > 0)) {
    return {
      hasPace: false,
      days: null,
      exactDays: null,
      label: 'Sem ritmo ainda',
    };
  }

  if (remaining <= 0) {
    return {
      hasPace: true,
      days: 0,
      exactDays: 0,
      label: 'Em dia',
    };
  }

  const exactDays = remaining / pace;
  const days = Math.max(1, Math.ceil(exactDays));
  return {
    hasPace: true,
    days,
    exactDays: Math.round(exactDays * 10) / 10,
    label: days === 1 ? '1 dia' : `${days} dias`,
  };
}

export function computeLibraryMetrics(
  books = [],
  sessions = [],
  { nowMs = Date.now(), windowDays = 14 } = {}
) {
  const formatSummary = computeLibraryFormatSummary(books);
  const pageMetrics = computeLibraryPagesMetrics(books);
  const avgMetrics = computeAverageProgressPct(books);
  const pace = computeReadingPace(sessions, { nowMs, windowDays });
  const estimate = computeEstimatedTimeRemaining(
    pageMetrics.pagesRemaining,
    pace.pacePagesPerDayExact
  );

  return {
    totalFiles: formatSummary.totalFiles,
    byFormat: formatSummary.byFormat,
    readingCount: formatSummary.readingCount,
    completedCount: formatSummary.completedCount,
    unreadCount: formatSummary.unreadCount,
    missingLocalFileCount: formatSummary.missingLocalFileCount,
    pagesRead: pageMetrics.pagesRead,
    pagesRemaining: pageMetrics.pagesRemaining,
    activeWithUnknownPagesCount: pageMetrics.activeWithUnknownPagesCount,
    averageProgressPct: avgMetrics.averageProgressPct,
    qualifyingBooksCount: avgMetrics.qualifyingBooksCount,
    pacePagesPerDay: pace.pacePagesPerDay,
    pacePagesPerDayExact: pace.pacePagesPerDayExact,
    pagesLast14Days: pace.pagesInWindow,
    sessionsLast14Days: pace.sessionsInWindow,
    estimatedDaysRemaining: estimate.days,
    estimatedExactDays: estimate.exactDays,
    estimatedTimeLabel: estimate.label,
    hasReadingPace: estimate.hasPace,
  };
}

export function formatBookCardPageSummary(book) {
  const current = Math.max(0, Math.round(Number(book?.currentPage) || 0));
  const total = Number(book?.totalPages);
  if (Number.isFinite(total) && total > 0) {
    const remaining = Math.max(0, Math.round(total) - current);
    return `Pág. ${current} × Faltam ${remaining}`;
  }
  return `Pág. ${current} × Total não informado`;
}
