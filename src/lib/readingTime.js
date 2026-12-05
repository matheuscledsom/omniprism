/**
 * Motor puro de tempo de leitura ativa, datas de leitura e métricas de leitura
 * (OmniPrism v2.8.0 — Fase 2).
 *
 * Sem dependência de DOM, React ou armazenamento externo — 100% testável em `node --test`.
 *
 * Regras centralizadas:
 * - Sessão mínima: 10 s (`MIN_SESSION_DURATION_SECONDS`)
 * - Pausa automática por ociosidade: 180 s / 3 min (`SESSION_IDLE_TIMEOUT_MS`)
 * - Unificação de sessões do mesmo livro separadas por < 2 min (`SESSION_COALESCE_GAP_MS`)
 * - Divisão automática na meia-noite LOCAL (`YYYY-MM-DD`, nunca `toISOString().slice(0, 10)`)
 * - Sessões antigas sem `activeMs`: nunca apagadas; limitadas a 30 min (`LEGACY_SESSION_MAX_MS`),
 *   marcadas como `estimado` e controláveis pelo interruptor `includeLegacyReadingHistory`.
 */

export const MIN_SESSION_DURATION_SECONDS = 10;
export const MIN_SESSION_DURATION_MS = MIN_SESSION_DURATION_SECONDS * 1000;
export const SESSION_IDLE_TIMEOUT_MS = 180_000;
export const SESSION_COALESCE_GAP_MS = 2 * 60 * 1000;
export const SESSION_AUTOSAVE_INTERVAL_MS = 15_000;
export const LEGACY_SESSION_MAX_MINUTES = 30;
export const LEGACY_SESSION_MAX_MS = LEGACY_SESSION_MAX_MINUTES * 60 * 1000;
export const MAX_SINGLE_SESSION_MS = 12 * 60 * 60 * 1000;

export const DEFAULT_READING_TIME_DISPLAY_PREFS = Object.freeze({
  trackReadingTime: true,
  showReadingTotal: true,
  showReadingToday: true,
  showReadingDates: true,
  showReadingSessionDetail: true,
  includeLegacyReadingHistory: true,
});

/**
 * Converte timestamp/Date para data local `YYYY-MM-DD` (fuso do aparelho, nunca UTC).
 */
export function formatLocalDateISO(dateOrMs = Date.now()) {
  if (typeof dateOrMs === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateOrMs.trim())) {
    return dateOrMs.trim();
  }
  const d = dateOrMs instanceof Date ? dateOrMs : new Date(dateOrMs);
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date();
    return `${fallback.getFullYear()}-${String(fallback.getMonth() + 1).padStart(2, '0')}-${String(fallback.getDate()).padStart(2, '0')}`;
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Formata mês local `YYYY-MM` a partir de timestamp/Date.
 */
export function formatLocalMonthISO(dateOrMs = Date.now()) {
  return formatLocalDateISO(dateOrMs).slice(0, 7);
}

/**
 * Formata uma data `YYYY-MM-DD` (ou ISO) em formato curto pt-BR (`DD/MM`, ou `DD/MM/YYYY` se `includeYear`).
 */
export function formatShortLocalDatePtBr(rawDate, { includeYear = false } = {}) {
  if (!rawDate) return '';
  const clean = String(rawDate).trim();
  let localIso = '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    localIso = clean;
  } else {
    const ms = Date.parse(clean);
    if (!Number.isFinite(ms)) return '';
    localIso = formatLocalDateISO(ms);
  }
  const [y, m, d] = localIso.split('-');
  if (!y || !m || !d) return '';
  return includeYear ? `${d}/${m}/${y}` : `${d}/${m}`;
}

/**
 * Formata hora local `HH:MM` a partir de ISO ou ms.
 */
export function formatLocalTimeHHMM(rawTs) {
  if (!rawTs) return '';
  const d = rawTs instanceof Date ? rawTs : new Date(rawTs);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Formata duração em estilo editorial compacto (`6 h 12 min`, `1 h 05 min`, `2 h`, `42 min`, `< 1 min`).
 */
export function formatCompactReadingDuration(durationMs, { emptyLabel = '' } = {}) {
  const safeMs = Math.max(0, Math.round(Number(durationMs) || 0));
  if (safeMs <= 0) return emptyLabel;
  if (safeMs < 60_000) return '< 1 min';
  const totalMinutes = Math.round(safeMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) {
    return `${minutes} min`;
  }
  if (minutes === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${String(minutes).padStart(2, '0')} min`;
}

/**
 * Normaliza snapshot de posição dentro do livro (`startPosition` / `endPosition`).
 */
export function normalizeSessionPosition(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  if (raw.chapterIndex !== undefined && raw.chapterIndex !== null && Number.isFinite(Number(raw.chapterIndex))) {
    out.chapterIndex = Math.max(0, Math.floor(Number(raw.chapterIndex)));
  }
  if (raw.charOffset !== undefined && raw.charOffset !== null && Number.isFinite(Number(raw.charOffset))) {
    out.charOffset = Math.max(0, Math.floor(Number(raw.charOffset)));
  }
  if (raw.pageIndex !== undefined && raw.pageIndex !== null && Number.isFinite(Number(raw.pageIndex))) {
    out.pageIndex = Math.max(0, Math.floor(Number(raw.pageIndex)));
  }
  if (raw.page !== undefined && raw.page !== null && Number.isFinite(Number(raw.page))) {
    out.page = Math.max(0, Math.round(Number(raw.page)));
  }
  if (raw.progressPct !== undefined && raw.progressPct !== null && Number.isFinite(Number(raw.progressPct))) {
    out.progressPct = Math.max(0, Math.min(100, Math.round(Number(raw.progressPct) * 10) / 10));
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Avalia se uma sessão é legada (sem `activeMs` gravado) e calcula o `activeMs` efetivo
 * aplicando o teto de 30 min para sessões legadas sem nunca descartá-las do banco.
 */
export function resolveSessionActiveMs(
  session,
  { includeLegacy = true, legacyCapMs = LEGACY_SESSION_MAX_MS } = {}
) {
  if (!session || typeof session !== 'object') {
    return { activeMs: 0, isLegacy: false, isEstimated: false, excluded: false };
  }

  const rawActive = session.activeMs;
  if (rawActive !== undefined && rawActive !== null && rawActive !== '' && Number.isFinite(Number(rawActive))) {
    const clamped = Math.max(0, Math.min(MAX_SINGLE_SESSION_MS, Math.round(Number(rawActive))));
    return {
      activeMs: clamped,
      isLegacy: false,
      isEstimated: false,
      excluded: false,
    };
  }

  // Sessão antiga sem `activeMs`: estima a partir de durationSeconds / durationMinutes / wall-clock
  let estimatedMs = 0;
  if (Number.isFinite(Number(session.durationSeconds)) && Number(session.durationSeconds) > 0) {
    estimatedMs = Math.round(Number(session.durationSeconds) * 1000);
  } else if (Number.isFinite(Number(session.durationMinutes)) && Number(session.durationMinutes) > 0) {
    estimatedMs = Math.round(Number(session.durationMinutes) * 60_000);
  } else {
    const startMs = session.startedAt ? Date.parse(String(session.startedAt)) : NaN;
    const endMs = session.endedAt ? Date.parse(String(session.endedAt)) : NaN;
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      estimatedMs = Math.round(endMs - startMs);
    }
  }

  if (!includeLegacy) {
    return {
      activeMs: 0,
      isLegacy: true,
      isEstimated: true,
      excluded: true,
    };
  }

  const cap = Math.max(60_000, Math.round(Number(legacyCapMs) || LEGACY_SESSION_MAX_MS));
  return {
    activeMs: Math.max(0, Math.min(cap, estimatedMs)),
    isLegacy: true,
    isEstimated: true,
    excluded: false,
  };
}

/**
 * Retorna a `localDate` (`YYYY-MM-DD` no fuso local) de uma sessão de leitura.
 */
export function resolveSessionLocalDate(session) {
  if (!session || typeof session !== 'object') return '';
  if (typeof session.localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(session.localDate.trim())) {
    return session.localDate.trim();
  }
  const refTs = session.startedAt || session.endedAt;
  if (!refTs) return '';
  const ms = Date.parse(String(refTs));
  if (!Number.isFinite(ms)) return '';
  return formatLocalDateISO(ms);
}

/**
 * Divide uma sessão de leitura na(s) meia-noite(s) LOCAL(is), preservando exatamente
 * a soma de `activeMs`, `pagesRead` e `wordsRead` e atribuindo `localDate` (`YYYY-MM-DD` local)
 * a cada fatia.
 *
 * Ex.: 30/11 às 23h50 até 01/12 às 00h25 -> duas entradas (`2026-11-30` e `2026-12-01`).
 */
export function splitSessionAtLocalMidnight(session) {
  if (!session || typeof session !== 'object') return [];
  const startMs = session.startedAt ? Date.parse(String(session.startedAt)) : NaN;
  const rawEndMs = session.endedAt ? Date.parse(String(session.endedAt)) : NaN;
  if (!Number.isFinite(startMs)) return [];
  const endMs = Number.isFinite(rawEndMs) && rawEndMs >= startMs ? rawEndMs : startMs;

  const startLocalDate = formatLocalDateISO(startMs);
  const endLocalDate = formatLocalDateISO(endMs);

  const hasExplicitActive =
    session.activeMs !== undefined &&
    session.activeMs !== null &&
    Number.isFinite(Number(session.activeMs));
  const totalActiveMs = hasExplicitActive
    ? Math.max(0, Math.round(Number(session.activeMs)))
    : Math.max(0, Math.round(endMs - startMs));
  const totalPages = Math.max(0, Number(session.pagesRead) || 0);
  const totalWords = Math.max(0, Math.round(Number(session.wordsRead) || 0));

  if (startLocalDate === endLocalDate || endMs <= startMs) {
    return [
      {
        ...session,
        localDate: startLocalDate,
        ...(hasExplicitActive ? { activeMs: totalActiveMs } : {}),
      },
    ];
  }

  // Constrói fatias de parede por dia local
  const slices = [];
  let cursorMs = startMs;
  let guard = 0;
  while (cursorMs < endMs && guard < 14) {
    guard += 1;
    const d = new Date(cursorMs);
    const nextMidnightMs = new Date(
      d.getFullYear(),
      d.getMonth(),
      d.getDate() + 1,
      0,
      0,
      0,
      0
    ).getTime();
    const sliceEndMs = Math.min(endMs, nextMidnightMs);
    const localDate = formatLocalDateISO(cursorMs);
    const spanMs = Math.max(0, sliceEndMs - cursorMs);
    if (spanMs > 0) {
      slices.push({
        startMs: cursorMs,
        endMs: sliceEndMs,
        spanMs,
        localDate,
      });
    }
    if (sliceEndMs <= cursorMs) break;
    cursorMs = sliceEndMs;
  }

  if (slices.length <= 1) {
    return [
      {
        ...session,
        localDate: startLocalDate,
        ...(hasExplicitActive ? { activeMs: totalActiveMs } : {}),
      },
    ];
  }

  const totalWallMs = slices.reduce((acc, s) => acc + s.spanMs, 0) || 1;
  let remainingActive = totalActiveMs;
  let remainingWords = totalWords;
  let remainingPages = totalPages;

  return slices.map((slice, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === slices.length - 1;
    const ratio = slice.spanMs / totalWallMs;

    const sliceActiveMs = isLast
      ? Math.max(0, remainingActive)
      : Math.max(0, Math.round(totalActiveMs * ratio));
    remainingActive = Math.max(0, remainingActive - sliceActiveMs);

    const sliceWords = isLast
      ? Math.max(0, remainingWords)
      : Math.max(0, Math.round(totalWords * ratio));
    remainingWords = Math.max(0, remainingWords - sliceWords);

    const slicePages = isLast
      ? Math.max(0, Math.round(remainingPages * 10) / 10)
      : Math.max(0, Math.round(totalPages * ratio * 10) / 10);
    remainingPages = Math.max(0, remainingPages - slicePages);

    const baseId = String(session.id || 'sess');
    const segId = isFirst ? baseId : `${baseId}::${slice.localDate}`;
    // Evita endedAt exatamente em 00:00:00.000 do dia seguinte para manter o segmento dentro do dia local
    const adjustedEndMs =
      !isLast && slice.endMs > slice.startMs ? slice.endMs - 1 : slice.endMs;

    return {
      ...session,
      id: segId,
      startedAt: new Date(slice.startMs).toISOString(),
      endedAt: new Date(adjustedEndMs).toISOString(),
      localDate: slice.localDate,
      ...(hasExplicitActive ? { activeMs: sliceActiveMs } : {}),
      pagesRead: slicePages,
      wordsRead: sliceWords,
      startPosition: isFirst ? normalizeSessionPosition(session.startPosition) : null,
      endPosition: isLast ? normalizeSessionPosition(session.endPosition) : null,
    };
  });
}

/**
 * Verifica se duas sessões do mesmo livro podem ser unificadas (< 2 min entre fim e início,
 * mesma data local e ambos registros exatos com `activeMs`).
 */
export function canCoalesceReadingSessions(
  prevSession,
  nextSession,
  { gapMs = SESSION_COALESCE_GAP_MS } = {}
) {
  if (!prevSession || !nextSession) return false;
  if (String(prevSession.bookId || '').trim() !== String(nextSession.bookId || '').trim()) {
    return false;
  }
  if (!prevSession.bookId) return false;

  const prevHasActive =
    prevSession.activeMs !== undefined &&
    prevSession.activeMs !== null &&
    Number.isFinite(Number(prevSession.activeMs));
  const nextHasActive =
    nextSession.activeMs !== undefined &&
    nextSession.activeMs !== null &&
    Number.isFinite(Number(nextSession.activeMs));
  if (!prevHasActive || !nextHasActive) return false;

  const prevDate = resolveSessionLocalDate(prevSession);
  const nextDate = resolveSessionLocalDate(nextSession);
  if (!prevDate || prevDate !== nextDate) return false;

  const prevEndMs = Date.parse(String(prevSession.endedAt || prevSession.startedAt || ''));
  const nextStartMs = Date.parse(String(nextSession.startedAt || nextSession.endedAt || ''));
  if (!Number.isFinite(prevEndMs) || !Number.isFinite(nextStartMs)) return false;

  const gap = nextStartMs - prevEndMs;
  return gap >= -5_000 && gap < gapMs;
}

/**
 * Mescla duas sessões adjacentes do mesmo livro em um único registro preservando posição inicial/final.
 */
export function mergeCoalescedSessions(prevSession, nextSession) {
  const prevStartMs = Date.parse(String(prevSession.startedAt || '')) || 0;
  const nextStartMs = Date.parse(String(nextSession.startedAt || '')) || 0;
  const prevEndMs = Date.parse(String(prevSession.endedAt || prevSession.startedAt || '')) || 0;
  const nextEndMs = Date.parse(String(nextSession.endedAt || nextSession.startedAt || '')) || 0;

  const startedAt =
    prevStartMs > 0 && (nextStartMs <= 0 || prevStartMs <= nextStartMs)
      ? prevSession.startedAt
      : nextSession.startedAt;
  const endedAt = nextEndMs >= prevEndMs ? nextSession.endedAt : prevSession.endedAt;

  return {
    ...prevSession,
    startedAt,
    endedAt,
    localDate: resolveSessionLocalDate(prevSession) || resolveSessionLocalDate(nextSession),
    activeMs:
      Math.max(0, Math.round(Number(prevSession.activeMs) || 0)) +
      Math.max(0, Math.round(Number(nextSession.activeMs) || 0)),
    pagesRead:
      Math.round(
        ((Math.max(0, Number(prevSession.pagesRead) || 0) +
          Math.max(0, Number(nextSession.pagesRead) || 0)) *
          10)
      ) / 10,
    wordsRead:
      Math.max(0, Math.round(Number(prevSession.wordsRead) || 0)) +
      Math.max(0, Math.round(Number(nextSession.wordsRead) || 0)),
    startPosition:
      normalizeSessionPosition(prevSession.startPosition) ||
      normalizeSessionPosition(nextSession.startPosition),
    endPosition:
      normalizeSessionPosition(nextSession.endPosition) ||
      normalizeSessionPosition(prevSession.endPosition),
  };
}

/**
 * Unifica sessões do mesmo livro separadas por menos de 2 min (para exibição e relatórios limpos).
 */
export function coalesceReadingSessions(
  sessions = [],
  { gapMs = SESSION_COALESCE_GAP_MS } = {}
) {
  const list = (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && typeof s === 'object' && s.bookId)
    .slice()
    .sort((a, b) => {
      const bookCmp = String(a.bookId).localeCompare(String(b.bookId));
      if (bookCmp !== 0) return bookCmp;
      return (
        (Date.parse(String(a.startedAt || '')) || 0) -
        (Date.parse(String(b.startedAt || '')) || 0)
      );
    });

  const merged = [];
  for (const current of list) {
    const prev = merged[merged.length - 1];
    if (prev && canCoalesceReadingSessions(prev, current, { gapMs })) {
      merged[merged.length - 1] = mergeCoalescedSessions(prev, current);
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

/**
 * Normaliza lista de releituras (`rereads`) de um livro/obra.
 */
export function normalizeRereadsList(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const startedAt = entry.startedAt ? formatLocalDateISO(entry.startedAt) : null;
    const completedAt = entry.completedAt ? formatLocalDateISO(entry.completedAt) : null;
    if (!startedAt && !completedAt) return;
    const id = String(entry.id || `reread-${completedAt || startedAt}-${idx}`);
    const dedupKey = `${startedAt || ''}|${completedAt || ''}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    out.push({ id, startedAt, completedAt });
  });
  return out;
}

/**
 * Calcula patch aditivo de datas de leitura (`startedReadingAt`, `firstCompletedAt`, `rereads`)
 * sem NUNCA sobrescrever `firstCompletedAt` em releituras.
 */
export function computeReadingDatesPatch(
  existing = {},
  {
    nextStatus = null,
    progressPct = null,
    hasReadingSession = false,
    nowMs = Date.now(),
  } = {}
) {
  const todayLocal = formatLocalDateISO(nowMs);
  const prevStarted = existing.startedReadingAt
    ? formatLocalDateISO(existing.startedReadingAt)
    : existing.startDate
      ? formatLocalDateISO(existing.startDate)
      : null;
  const prevFirstCompleted = existing.firstCompletedAt
    ? formatLocalDateISO(existing.firstCompletedAt)
    : existing.completedDate && String(existing.status || '').toLowerCase() === 'completed'
      ? formatLocalDateISO(existing.completedDate)
      : null;
  const prevRereads = normalizeRereadsList(existing.rereads);
  const prevStatus = String(existing.status || '').trim().toLowerCase();
  const normNext = nextStatus ? String(nextStatus).trim().toLowerCase() : prevStatus;

  const isCompletedNow =
    normNext === 'completed' || (Number.isFinite(Number(progressPct)) && Number(progressPct) >= 99.5);
  const isReadingNow =
    hasReadingSession ||
    normNext === 'reading' ||
    normNext === 'playing' ||
    normNext === 'rewatching' ||
    isCompletedNow;

  let startedReadingAt = prevStarted;
  if (!startedReadingAt && isReadingNow) {
    startedReadingAt = todayLocal;
  }

  let firstCompletedAt = prevFirstCompleted;
  let rereads = prevRereads;

  if (isCompletedNow) {
    if (!firstCompletedAt) {
      firstCompletedAt = todayLocal;
    } else if (prevStatus !== 'completed') {
      // Releitura concluída: preserva `firstCompletedAt` intacta e adiciona entrada em `rereads`
      const alreadyRecordedToday = rereads.some((r) => r.completedAt === todayLocal);
      if (!alreadyRecordedToday) {
        rereads = [
          ...rereads,
          {
            id: `reread-${todayLocal}-${rereads.length + 1}`,
            startedAt: existing.currentRereadStartedAt
              ? formatLocalDateISO(existing.currentRereadStartedAt)
              : todayLocal,
            completedAt: todayLocal,
          },
        ];
      }
    }
  }

  const patch = {};
  if (startedReadingAt) patch.startedReadingAt = startedReadingAt;
  if (firstCompletedAt) patch.firstCompletedAt = firstCompletedAt;
  if (rereads.length > 0) patch.rereads = rereads;
  if (
    firstCompletedAt &&
    (normNext === 'reading' || normNext === 'playing' || normNext === 'rewatching') &&
    prevStatus === 'completed'
  ) {
    patch.currentRereadStartedAt = todayLocal;
  }
  return patch;
}

/**
 * Resolve datas consolidadas de um livro combinando `book_files`, obra vinculada e sessões.
 */
export function resolveBookReadingDates({ book = null, work = null, sessions = [] } = {}) {
  const candidatesStart = [];
  if (book?.startedReadingAt) candidatesStart.push(formatLocalDateISO(book.startedReadingAt));
  if (work?.startedReadingAt) candidatesStart.push(formatLocalDateISO(work.startedReadingAt));
  if (work?.startDate) candidatesStart.push(formatLocalDateISO(work.startDate));
  for (const s of Array.isArray(sessions) ? sessions : []) {
    const ld = resolveSessionLocalDate(s);
    if (ld) candidatesStart.push(ld);
  }
  candidatesStart.sort();
  const startedReadingAt = candidatesStart[0] || null;

  const firstCompletedAt = book?.firstCompletedAt
    ? formatLocalDateISO(book.firstCompletedAt)
    : work?.firstCompletedAt
      ? formatLocalDateISO(work.firstCompletedAt)
      : work?.completedDate && String(work?.status || '').toLowerCase() === 'completed'
        ? formatLocalDateISO(work.completedDate)
        : null;

  const rereads = normalizeRereadsList([
    ...(Array.isArray(book?.rereads) ? book.rereads : []),
    ...(Array.isArray(work?.rereads) ? work.rereads : []),
  ]);

  return {
    startedReadingAt,
    firstCompletedAt,
    rereads,
  };
}

/**
 * Formata a linha minimalista única de tempo e datas de leitura para cartão da Biblioteca e Ficha da Obra.
 * Ex.: "6 h 12 min · hoje 2 h · iniciado 02/12 · concluído 04/12"
 */
export function formatBookReadingSummaryLine({
  totalActiveMs = 0,
  todayActiveMs = 0,
  startedReadingAt = null,
  firstCompletedAt = null,
  hasEstimatedLegacy = false,
  prefs = DEFAULT_READING_TIME_DISPLAY_PREFS,
} = {}) {
  const p = { ...DEFAULT_READING_TIME_DISPLAY_PREFS, ...(prefs || {}) };
  const parts = [];

  if (p.showReadingTotal && totalActiveMs > 0) {
    parts.push(formatCompactReadingDuration(totalActiveMs));
  }
  if (p.showReadingToday && todayActiveMs > 0) {
    parts.push(`hoje ${formatCompactReadingDuration(todayActiveMs)}`);
  }
  if (p.showReadingDates) {
    if (startedReadingAt) {
      const startStr = formatShortLocalDatePtBr(startedReadingAt);
      if (startStr) parts.push(`iniciado ${startStr}`);
    }
    if (firstCompletedAt) {
      const endStr = formatShortLocalDatePtBr(firstCompletedAt);
      if (endStr) parts.push(`concluído ${endStr}`);
    }
  }

  return {
    line: parts.join(' · '),
    parts,
    hasEstimatedLegacy: Boolean(hasEstimatedLegacy && p.includeLegacyReadingHistory),
  };
}

/**
 * Consolida todas as informações de leitura de um único livro (para linha minimalista e sheet "Detalhes de leitura").
 */
export function computeBookReadingSummary({
  bookId = null,
  book = null,
  work = null,
  sessions = [],
  prefs = DEFAULT_READING_TIME_DISPLAY_PREFS,
  nowMs = Date.now(),
} = {}) {
  const p = { ...DEFAULT_READING_TIME_DISPLAY_PREFS, ...(prefs || {}) };
  const targetBookId = String(bookId || book?.id || '').trim();
  const todayLocal = formatLocalDateISO(nowMs);

  const bookSessionsRaw = (Array.isArray(sessions) ? sessions : []).filter(
    (s) => s && targetBookId && String(s.bookId || '').trim() === targetBookId
  );

  // Expande sessões que eventualmente atravessam meia-noite e unifica sessões < 2 min
  const expanded = bookSessionsRaw.flatMap((s) => splitSessionAtLocalMidnight(s));
  const coalesced = coalesceReadingSessions(expanded);

  let totalActiveMs = 0;
  let todayActiveMs = 0;
  let hasEstimatedLegacy = false;
  let legacySessionsCount = 0;
  let exactSessionsCount = 0;
  const daysMap = new Map();

  for (const s of coalesced) {
    const resolved = resolveSessionActiveMs(s, {
      includeLegacy: p.includeLegacyReadingHistory,
    });
    if (resolved.isLegacy) {
      legacySessionsCount += 1;
    } else {
      exactSessionsCount += 1;
    }
    if (resolved.excluded || resolved.activeMs <= 0) continue;

    if (resolved.isEstimated) {
      hasEstimatedLegacy = true;
    }
    totalActiveMs += resolved.activeMs;
    const localDate = resolveSessionLocalDate(s) || todayLocal;
    if (localDate === todayLocal) {
      todayActiveMs += resolved.activeMs;
    }

    if (!daysMap.has(localDate)) {
      daysMap.set(localDate, {
        localDate,
        activeMs: 0,
        pagesRead: 0,
        sessionsCount: 0,
        hasEstimated: false,
        sessions: [],
      });
    }
    const dayEntry = daysMap.get(localDate);
    dayEntry.activeMs += resolved.activeMs;
    dayEntry.pagesRead =
      Math.round((dayEntry.pagesRead + Math.max(0, Number(s.pagesRead) || 0)) * 10) / 10;
    dayEntry.sessionsCount += 1;
    if (resolved.isEstimated) dayEntry.hasEstimated = true;
    dayEntry.sessions.push({
      id: s.id,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      activeMs: resolved.activeMs,
      pagesRead: Math.max(0, Number(s.pagesRead) || 0),
      isEstimated: resolved.isEstimated,
      startTimeLabel: formatLocalTimeHHMM(s.startedAt),
      endTimeLabel: formatLocalTimeHHMM(s.endedAt),
    });
  }

  const days = Array.from(daysMap.values())
    .sort((a, b) => b.localDate.localeCompare(a.localDate))
    .map((d) => ({
      ...d,
      sessions: d.sessions.sort(
        (a, b) => (Date.parse(String(b.startedAt || '')) || 0) - (Date.parse(String(a.startedAt || '')) || 0)
      ),
    }));

  const dates = resolveBookReadingDates({ book, work, sessions: bookSessionsRaw });
  const summaryLineInfo = formatBookReadingSummaryLine({
    totalActiveMs,
    todayActiveMs,
    startedReadingAt: dates.startedReadingAt,
    firstCompletedAt: dates.firstCompletedAt,
    hasEstimatedLegacy,
    prefs: p,
  });

  return {
    bookId: targetBookId,
    totalActiveMs,
    todayActiveMs,
    totalLabel: formatCompactReadingDuration(totalActiveMs),
    todayLabel: formatCompactReadingDuration(todayActiveMs),
    todayLocalDate: todayLocal,
    hasEstimatedLegacy,
    legacySessionsCount,
    exactSessionsCount,
    startedReadingAt: dates.startedReadingAt,
    firstCompletedAt: dates.firstCompletedAt,
    rereads: dates.rereads,
    days,
    summaryLine: summaryLineInfo.line,
    summaryParts: summaryLineInfo.parts,
  };
}

/**
 * Agrega métricas globais de leitura para `Métricas → Leitura` (e pronto para o ShareStudio da Fase 5).
 * Usa exclusivamente `reading_sessions` da Biblioteca (nunca mistura com check-ins de Cinema).
 */
export function computeReadingMetricsDashboard({
  books = [],
  works = [],
  sessions = [],
  prefs = DEFAULT_READING_TIME_DISPLAY_PREFS,
  nowMs = Date.now(),
} = {}) {
  const p = { ...DEFAULT_READING_TIME_DISPLAY_PREFS, ...(prefs || {}) };
  const todayLocal = formatLocalDateISO(nowMs);
  const currentMonth = todayLocal.slice(0, 7);

  const booksById = new Map(
    (Array.isArray(books) ? books : [])
      .filter((b) => b && b.id)
      .map((b) => [String(b.id), b])
  );
  const worksById = new Map(
    (Array.isArray(works) ? works : [])
      .filter((w) => w && w.id)
      .map((w) => [String(w.id), w])
  );

  const expanded = (Array.isArray(sessions) ? sessions : []).flatMap((s) =>
    splitSessionAtLocalMidnight(s)
  );
  const coalesced = coalesceReadingSessions(expanded);

  let totalActiveMs = 0;
  let monthActiveMs = 0;
  let todayActiveMs = 0;
  let hasEstimatedLegacy = false;

  const monthActiveDates = new Set();
  const bookTotalsMap = new Map();
  const monthBooksMap = new Map();
  const dailyTotalsMap = new Map();

  for (const s of coalesced) {
    const bookId = String(s.bookId || '').trim();
    if (!bookId) continue;

    const resolved = resolveSessionActiveMs(s, {
      includeLegacy: p.includeLegacyReadingHistory,
    });
    if (resolved.excluded || resolved.activeMs <= 0) continue;
    if (resolved.isEstimated) hasEstimatedLegacy = true;

    const localDate = resolveSessionLocalDate(s) || todayLocal;
    totalActiveMs += resolved.activeMs;
    dailyTotalsMap.set(localDate, (dailyTotalsMap.get(localDate) || 0) + resolved.activeMs);

    if (localDate === todayLocal) {
      todayActiveMs += resolved.activeMs;
    }

    const totalEntry = bookTotalsMap.get(bookId) || {
      bookId,
      activeMs: 0,
      hasEstimated: false,
      sessionsCount: 0,
      lastLocalDate: localDate,
    };
    totalEntry.activeMs += resolved.activeMs;
    totalEntry.sessionsCount += 1;
    if (resolved.isEstimated) totalEntry.hasEstimated = true;
    if (localDate > totalEntry.lastLocalDate) totalEntry.lastLocalDate = localDate;
    bookTotalsMap.set(bookId, totalEntry);

    if (localDate.slice(0, 7) === currentMonth) {
      monthActiveMs += resolved.activeMs;
      monthActiveDates.add(localDate);
      const monthEntry = monthBooksMap.get(bookId) || {
        bookId,
        monthActiveMs: 0,
        hasEstimated: false,
      };
      monthEntry.monthActiveMs += resolved.activeMs;
      if (resolved.isEstimated) monthEntry.hasEstimated = true;
      monthBooksMap.set(bookId, monthEntry);
    }
  }

  const resolveBookMeta = (bookId) => {
    const book = booksById.get(bookId) || null;
    const work = book?.workId ? worksById.get(String(book.workId)) || null : null;
    return {
      bookId,
      workId: book?.workId || null,
      title: book?.title || work?.title || 'Livro da Biblioteca',
      author: book?.author || work?.author || work?.creator || '',
      progressPct: Math.round(Number(book?.progressPct) || 0),
    };
  };

  const topBooksByHours = Array.from(bookTotalsMap.values())
    .sort((a, b) => b.activeMs - a.activeMs)
    .slice(0, 8)
    .map((entry) => ({
      ...resolveBookMeta(entry.bookId),
      activeMs: entry.activeMs,
      durationLabel: formatCompactReadingDuration(entry.activeMs),
      hasEstimated: entry.hasEstimated,
      sessionsCount: entry.sessionsCount,
    }));

  const booksInMonth = Array.from(monthBooksMap.values())
    .sort((a, b) => b.monthActiveMs - a.monthActiveMs)
    .map((entry) => ({
      ...resolveBookMeta(entry.bookId),
      monthActiveMs: entry.monthActiveMs,
      durationLabel: formatCompactReadingDuration(entry.monthActiveMs),
      hasEstimated: entry.hasEstimated,
    }));

  const activeDaysInMonth = monthActiveDates.size;
  const dailyPaceMs =
    activeDaysInMonth > 0 ? Math.round(monthActiveMs / activeDaysInMonth) : 0;

  const recentDays = Array.from(dailyTotalsMap.entries())
    .map(([localDate, activeMs]) => ({
      localDate,
      activeMs,
      durationLabel: formatCompactReadingDuration(activeMs),
    }))
    .sort((a, b) => b.localDate.localeCompare(a.localDate))
    .slice(0, 30);

  return {
    currentMonth,
    todayLocalDate: todayLocal,
    totalActiveMs,
    totalLabel: formatCompactReadingDuration(totalActiveMs, { emptyLabel: '0 min' }),
    monthActiveMs,
    monthLabel: formatCompactReadingDuration(monthActiveMs, { emptyLabel: '0 min' }),
    todayActiveMs,
    todayLabel: formatCompactReadingDuration(todayActiveMs, { emptyLabel: '0 min' }),
    activeDaysInMonth,
    dailyPaceMs,
    dailyPaceLabel:
      dailyPaceMs > 0
        ? `${formatCompactReadingDuration(dailyPaceMs)}/dia`
        : 'Sem ritmo ainda',
    booksInMonth,
    booksInMonthCount: booksInMonth.length,
    topBooksByHours,
    hasEstimatedLegacy,
    recentDays,
  };
}
