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

// =============================================================================
// Fase 6A — Métricas detalhadas estilo leitor, filtros, coleções e anti-duplicata
// =============================================================================

export const LIBRARY_VIEW_MODES = Object.freeze(['list', 'grid']);
export const LIBRARY_STATUS_FILTERS = Object.freeze([
  'all',
  'reading',
  'completed',
  'unread',
]);

export function normalizeLibraryViewMode(raw) {
  return String(raw || '').trim().toLowerCase() === 'grid' ? 'grid' : 'list';
}

export function normalizeLibraryStatusFilter(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  return LIBRARY_STATUS_FILTERS.includes(clean) ? clean : 'all';
}

export function computeSessionDurationSeconds(session) {
  if (!session || typeof session !== 'object') return 0;
  if (
    session.activeMs !== undefined &&
    session.activeMs !== null &&
    session.activeMs !== '' &&
    Number.isFinite(Number(session.activeMs))
  ) {
    return Math.min(24 * 3600, Math.max(0, Math.round(Number(session.activeMs) / 1000)));
  }
  const explicitSeconds = Number(session.durationSeconds);
  if (Number.isFinite(explicitSeconds) && explicitSeconds > 0) {
    return Math.min(24 * 3600, Math.round(explicitSeconds));
  }
  const explicitMinutes = Number(session.durationMinutes);
  if (Number.isFinite(explicitMinutes) && explicitMinutes > 0) {
    return Math.min(24 * 3600, Math.round(explicitMinutes * 60));
  }
  const startMs = session.startedAt ? Date.parse(String(session.startedAt)) : NaN;
  const endMs = session.endedAt ? Date.parse(String(session.endedAt)) : NaN;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }
  return Math.min(24 * 3600, Math.round((endMs - startMs) / 1000));
}

export function computeBookReadingTimeSeconds(bookId, sessions = []) {
  const targetId = String(bookId || '').trim();
  if (!targetId) return 0;
  let total = 0;
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || String(session.bookId || '').trim() !== targetId) continue;
    total += computeSessionDurationSeconds(session);
  }
  return total;
}

export function computeReadingTimeByBookMap(sessions = []) {
  const map = new Map();
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const id = String(session?.bookId || '').trim();
    if (!id) continue;
    const dur = computeSessionDurationSeconds(session);
    if (dur <= 0) continue;
    map.set(id, (map.get(id) || 0) + dur);
  }
  return map;
}

export function formatReadingDurationLabel(totalSeconds, { emptyLabel = '' } = {}) {
  const safe = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (safe <= 0) return emptyLabel;
  if (safe < 60) return '< 1min lido';
  const totalMinutes = Math.round(safe / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) {
    return minutes === 1 ? '1min lido' : `${minutes}min lidos`;
  }
  if (minutes === 0) {
    return `${hours}h lidos`;
  }
  return `${hours}h ${minutes}min lidos`;
}

export function formatFileSizePtBr(bytes) {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe === 0) return 'Tamanho não informado';
  if (safe < 100 * 1024) {
    return `${Math.max(1, Math.round(safe / 1024))} KB`;
  }
  const mb = safe / (1024 * 1024);
  return `${mb.toFixed(2).replace('.', ',')} MB`;
}

export function computeBookRemainingMetrics(book = {}) {
  const currentPage = Math.max(0, Math.round(Number(book?.currentPage) || 0));
  const rawTotal = Number(book?.totalPages);
  const totalPages = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.round(rawTotal) : null;
  const pctRead = Math.round(resolveBookProgressPct(book));
  const pctRemaining = Math.max(0, Math.min(100, 100 - pctRead));

  if (totalPages !== null) {
    const pagesRemaining = Math.max(0, totalPages - currentPage);
    const unit = pagesRemaining === 1 ? 'pág' : 'págs';
    return {
      currentPage,
      totalPages,
      pagesRemaining,
      pctRead,
      pctRemaining,
      summaryLine: `Pág. ${currentPage} de ${totalPages} · Faltam ${pagesRemaining} ${unit} (${pctRemaining}% restante)`,
    };
  }

  return {
    currentPage,
    totalPages: null,
    pagesRemaining: null,
    pctRead,
    pctRemaining,
    summaryLine:
      currentPage > 0
        ? `Pág. ${currentPage} · ${pctRemaining}% restante`
        : 'Não iniciado · Total de páginas não informado',
  };
}

function normalizeMatchText(raw = '') {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeIsbnForLibraryMatch(raw = '') {
  const digits = String(raw || '').replace(/[^0-9xX]/g, '').toUpperCase();
  if (digits.length === 10 || digits.length === 13) return digits;
  return '';
}

function authorsOverlap(authorA = '', authorB = '') {
  const normA = normalizeMatchText(authorA);
  const normB = normalizeMatchText(authorB);
  if (!normA || !normB) return true;
  if (normA === normB || normA.includes(normB) || normB.includes(normA)) return true;
  const tokensA = new Set(normA.split(' ').filter((t) => t.length >= 3));
  const tokensB = normB.split(' ').filter((t) => t.length >= 3);
  return tokensB.some((t) => tokensA.has(t));
}

function isReadingCatalogWork(work) {
  if (!work || typeof work !== 'object' || work.inBacklog === false) return false;
  const dom = String(work.domain || '').trim().toLowerCase();
  if (dom) return dom === 'reading';
  const wt = String(work.workType || work.mediaType || '').trim().toLowerCase();
  return wt === 'book' || wt === 'manga' || wt === 'academic' || wt === 'article' || wt === 'paper';
}

export function findExistingCatalogWorkForBook(book, catalogItems = []) {
  if (!book || typeof book !== 'object') {
    return { matched: false, work: null, matchReason: null };
  }
  const readingWorks = (Array.isArray(catalogItems) ? catalogItems : []).filter(isReadingCatalogWork);
  if (readingWorks.length === 0) {
    return { matched: false, work: null, matchReason: null };
  }

  // 1. Vínculo explícito existente (`workId`)
  if (book.workId) {
    const byWorkId = readingWorks.find((w) => String(w.id) === String(book.workId));
    if (byWorkId) {
      return { matched: true, work: byWorkId, matchReason: 'workId' };
    }
  }

  // 2. ISBN normalizado
  const bookIsbn = normalizeIsbnForLibraryMatch(book.isbn || book.isbnOrDoi || '');
  if (bookIsbn) {
    const byIsbn = readingWorks.find(
      (w) => normalizeIsbnForLibraryMatch(w.isbnOrDoi || w.isbn || '') === bookIsbn
    );
    if (byIsbn) {
      return { matched: true, work: byIsbn, matchReason: 'isbn' };
    }
  }

  // 3. Título normalizado + autor compatível
  const bookTitleNorm = normalizeMatchText(book.title);
  if (!bookTitleNorm) {
    return { matched: false, work: null, matchReason: null };
  }

  const titleCandidates = readingWorks.filter((w) => {
    const wTitleNorm = normalizeMatchText(w.title);
    const wOrigNorm = normalizeMatchText(w.originalTitle);
    return wTitleNorm === bookTitleNorm || (wOrigNorm && wOrigNorm === bookTitleNorm);
  });

  if (titleCandidates.length === 0) {
    return { matched: false, work: null, matchReason: null };
  }

  const bookAuthor = String(book.author || '').trim();
  const withAuthorMatch = titleCandidates.find((w) =>
    authorsOverlap(bookAuthor, w.creator || w.author || w.director || '')
  );
  if (withAuthorMatch) {
    return {
      matched: true,
      work: withAuthorMatch,
      matchReason: bookAuthor ? 'title_author' : 'title',
    };
  }

  return { matched: false, work: null, matchReason: null };
}

export function mapLocalBookStatusToCatalogStatus(bookStatus) {
  const clean = String(bookStatus || '').trim().toLowerCase();
  if (clean === 'reading' || clean === 'playing') return 'playing';
  if (clean === 'rewatching') return 'rewatching';
  if (clean === 'completed') return 'completed';
  if (clean === 'paused') return 'paused';
  if (clean === 'dropped') return 'dropped';
  return 'queued';
}

export function buildCatalogWorkPayloadFromBook(
  book = {},
  { nowIso = new Date().toISOString() } = {}
) {
  const currentPage = Math.max(0, Math.round(Number(book.currentPage) || 0));
  const totalPages = Number(book.totalPages) > 0 ? Math.round(Number(book.totalPages)) : null;
  const status = mapLocalBookStatusToCatalogStatus(book.status);
  const author = String(book.author || '').trim();
  const coverData =
    typeof book.coverDataUrl === 'string' && book.coverDataUrl.startsWith('data:image/')
      ? book.coverDataUrl
      : '';

  return {
    domain: 'reading',
    workType: 'book',
    title: String(book.title || 'Sem título').trim() || 'Sem título',
    author,
    creator: author,
    director: author,
    pagesRead: currentPage,
    currentPage,
    totalPages,
    status,
    inBacklog: true,
    bookFormat: 'E-book',
    coverUrl: coverData || null,
    manualCoverDataUrl: coverData,
    isManual: true,
    sourceBadge: 'Biblioteca Local',
    updatedAt: nowIso,
    updated_at: nowIso,
  };
}

export function applyDefaultEbookFormatToWorkPatch(workPatch = {}, existingWork = {}) {
  const patch = workPatch && typeof workPatch === 'object' ? { ...workPatch } : {};
  const hasExistingFormat = Boolean(String(existingWork?.bookFormat || '').trim());
  if (!hasExistingFormat && !patch.bookFormat) {
    patch.bookFormat = 'E-book';
  }
  return patch;
}

export function filterLibraryBooks(
  books = [],
  { query = '', statusFilter = 'all', collectionId = 'all', collections = [] } = {}
) {
  const list = Array.isArray(books) ? books.filter(Boolean) : [];
  const normStatus = normalizeLibraryStatusFilter(statusFilter);
  const normQuery = normalizeMatchText(query);

  let collectionBookIdSet = null;
  if (collectionId && collectionId !== 'all') {
    const col = (Array.isArray(collections) ? collections : []).find(
      (c) => c && String(c.id) === String(collectionId)
    );
    collectionBookIdSet = new Set(Array.isArray(col?.bookIds) ? col.bookIds.map(String) : []);
  }

  return list.filter((book) => {
    if (collectionBookIdSet && !collectionBookIdSet.has(String(book.id))) {
      return false;
    }

    if (normStatus === 'reading') {
      if (!isActiveReadingBook(book)) return false;
    } else if (normStatus === 'completed') {
      if (String(book.status || '').trim().toLowerCase() !== 'completed') return false;
    } else if (normStatus === 'unread') {
      const s = String(book.status || '').trim().toLowerCase();
      if (ACTIVE_STATUS_SET.has(s) || s === 'completed') return false;
    }

    if (normQuery) {
      const hayTitle = normalizeMatchText(book.title);
      const hayAuthor = normalizeMatchText(book.author);
      if (!hayTitle.includes(normQuery) && !hayAuthor.includes(normQuery)) {
        return false;
      }
    }

    return true;
  });
}
