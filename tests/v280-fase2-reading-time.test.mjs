import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import {
  createReadingSessionTracker,
  MIN_SESSION_DURATION_SECONDS,
  SESSION_COALESCE_GAP_MS,
  SESSION_IDLE_TIMEOUT_MS,
} from '../src/lib/readerSessionTracker.js';
import {
  DEFAULT_READER_PREFS,
  loadReaderPreferences,
  saveReaderPreferences,
} from '../src/lib/readerThemeTokens.js';
import {
  coalesceReadingSessions,
  computeBookReadingSummary,
  computeReadingDatesPatch,
  computeReadingMetricsDashboard,
  formatBookReadingSummaryLine,
  formatCompactReadingDuration,
  formatLocalDateISO,
  LEGACY_SESSION_MAX_MS,
  resolveSessionActiveMs,
  splitSessionAtLocalMidnight,
} from '../src/lib/readingTime.js';
import {
  clearBookStorageMemoryForTests,
  getBookFileById,
  listBookReadingSessions,
  putBookFileRaw,
  resolveLinkedBookCatalogSync,
  saveBookReadingSession,
  updateBookFileMetadata,
} from '../src/services/bookStorage.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
  migrateDatabase,
} from '../src/services/codiceDatabase.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

describe('OMNIPRISM v2.8.0 — Fase 2: Tempo de Leitura Ativo, Datas, Histórico Legado e Métricas', () => {
  it('1. Tracker acumula tempo ativo com pausa (blur/visibility), ociosidade (180 s / 3 min), descarte < 10 s e interruptor mestre', async () => {
    assert.equal(MIN_SESSION_DURATION_SECONDS, 10);
    assert.equal(SESSION_IDLE_TIMEOUT_MS, 180_000);
    assert.equal(SESSION_COALESCE_GAP_MS, 120_000);

    const saved = [];
    let clockMs = new Date(2026, 11, 2, 20, 0, 0, 0).getTime();

    // a) Sessão de 9 s -> descartada (< 10 s)
    const tooShort = createReadingSessionTracker({
      bookId: 'book-1',
      nowFn: () => clockMs,
      persistSession: async (rec) => {
        saved.push(rec);
        return { ok: true, session: rec };
      },
    });
    clockMs += 9_000;
    const shortRes = await tooShort.flush({ forceClose: true });
    assert.equal(shortRes.saved, false);
    assert.equal(shortRes.ignoredTooShort, true);
    assert.equal(saved.length, 0);

    // b) Interruptor mestre desligado (`enabled: false`) -> nunca persiste tempo
    const disabled = createReadingSessionTracker({
      bookId: 'book-1',
      enabled: false,
      nowFn: () => clockMs,
      persistSession: async (rec) => {
        saved.push(rec);
        return { ok: true, session: rec };
      },
    });
    clockMs += 45_000;
    const disRes = await disabled.flush({ forceClose: true });
    assert.equal(disRes.saved, false);
    assert.equal(disRes.disabled, true);
    assert.equal(saved.length, 0);

    // c) Sessão ativa: 30 s lendo -> 5 min ocioso (conta só 180 s / 3 min até pausa) ->
    // interação retoma -> 20 s lendo -> pausa manual (blur) 4 min -> retoma + 10 s = 240 s ativos
    const tracker = createReadingSessionTracker({
      bookId: 'book-1',
      nowFn: () => clockMs,
      initialPosition: { chapterIndex: 1, charOffset: 100, page: 12, progressPct: 10 },
      persistSession: async (rec) => {
        saved.push(rec);
        return { ok: true, session: rec };
      },
    });

    clockMs += 30_000;
    tracker.recordProgress({
      deltaPages: 1,
      deltaWords: 260,
      position: { chapterIndex: 1, charOffset: 600, page: 13, progressPct: 11 },
    });

    // Fica 5 minutos sem tocar -> só os primeiros 180 s (3 min) contam como leitura ativa
    clockMs += 5 * 60_000;
    assert.equal(tracker.checkIdle(), true);
    assert.equal(tracker.isIdlePaused(), true);
    assert.equal(Math.round(tracker.getActiveDurationMs()), 210_000);

    // Interação retoma e lê mais 20 s
    tracker.recordInteraction({
      position: { chapterIndex: 1, charOffset: 1100, page: 14, progressPct: 12 },
    });
    assert.equal(tracker.isIdlePaused(), false);
    clockMs += 20_000;

    // Pausa por blur / aba oculta por 4 min (zero tempo contado)
    tracker.pause();
    clockMs += 4 * 60_000;
    tracker.resume();
    clockMs += 10_000;
    tracker.recordProgress({
      deltaPages: 2,
      deltaWords: 520,
      position: { chapterIndex: 1, charOffset: 1800, page: 16, progressPct: 14 },
    });

    const res = await tracker.flush({ forceClose: true });
    assert.equal(res.saved, true);
    assert.equal(res.activeMs, 240_000);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].activeMs, 240_000);
    assert.equal(saved[0].localDate, '2026-12-02');
    assert.equal(saved[0].startPosition.page, 12);
    assert.equal(saved[0].endPosition.page, 16);
    assert.equal(saved[0].pagesRead, 3);
    assert.equal(saved[0].wordsRead, 780);
  });

  it('2. Divide sessão na meia-noite LOCAL (30/11 às 23h50 -> 01/12 às 00h25 gera duas datas locais)', async () => {
    const startLocal = new Date(2026, 10, 30, 23, 50, 0, 0); // 30/11 23:50 local
    const endLocal = new Date(2026, 11, 1, 0, 25, 0, 0); // 01/12 00:25 local (35 min)
    assert.equal(formatLocalDateISO(startLocal), '2026-11-30');
    assert.equal(formatLocalDateISO(endLocal), '2026-12-01');

    // Teste da função pura splitSessionAtLocalMidnight
    const split = splitSessionAtLocalMidnight({
      id: 'sess-midnight',
      bookId: 'book-night',
      startedAt: startLocal.toISOString(),
      endedAt: endLocal.toISOString(),
      activeMs: 35 * 60_000,
      pagesRead: 35,
      wordsRead: 7000,
      startPosition: { page: 10 },
      endPosition: { page: 45 },
    });

    assert.equal(split.length, 2);
    assert.equal(split[0].localDate, '2026-11-30');
    assert.equal(split[1].localDate, '2026-12-01');
    assert.equal(split[0].activeMs, 10 * 60_000);
    assert.equal(split[1].activeMs, 25 * 60_000);
    assert.equal(split[0].activeMs + split[1].activeMs, 35 * 60_000);
    assert.equal(split[0].wordsRead + split[1].wordsRead, 7000);
    assert.equal(split[0].startPosition.page, 10);
    assert.equal(split[1].endPosition.page, 45);

    // Teste integrado no tracker atravessando a meia-noite com interações regulares
    let clockMs = startLocal.getTime();
    const persisted = [];
    const tracker = createReadingSessionTracker({
      bookId: 'book-night',
      nowFn: () => clockMs,
      persistSession: async (rec) => {
        persisted.push(rec);
        return { ok: true, session: rec };
      },
    });
    // Avança 35 minutos de 30 em 30 s para manter sessão ativa sem ociosidade
    for (let i = 0; i < 70; i += 1) {
      clockMs += 30_000;
      tracker.recordInteraction();
    }
    const flushRes = await tracker.flush({ forceClose: true });
    assert.equal(flushRes.saved, true);
    assert.equal(persisted.length, 2);
    assert.equal(persisted[0].localDate, '2026-11-30');
    assert.equal(persisted[1].localDate, '2026-12-01');
    assert.equal(persisted[0].activeMs + persisted[1].activeMs, 35 * 60_000);
  });

  it('3. Unifica sessões do mesmo livro separadas por < 2 min (puro e em saveBookReadingSession)', async () => {
    clearBookStorageMemoryForTests();
    const baseMs = new Date(2026, 11, 3, 19, 0, 0, 0).getTime();

    const s1 = {
      id: 'coal-1',
      bookId: 'book-coal',
      startedAt: new Date(baseMs).toISOString(),
      endedAt: new Date(baseMs + 5 * 60_000).toISOString(),
      localDate: '2026-12-03',
      activeMs: 5 * 60_000,
      pagesRead: 6,
      wordsRead: 1500,
      startPosition: { page: 10 },
      endPosition: { page: 16 },
    };
    const s2 = {
      id: 'coal-2',
      bookId: 'book-coal',
      startedAt: new Date(baseMs + 6 * 60_000 + 30_000).toISOString(), // gap de 90 s (< 2 min)
      endedAt: new Date(baseMs + 16 * 60_000 + 30_000).toISOString(),
      localDate: '2026-12-03',
      activeMs: 10 * 60_000,
      pagesRead: 12,
      wordsRead: 3000,
      startPosition: { page: 16 },
      endPosition: { page: 28 },
    };
    const s3 = {
      id: 'coal-3',
      bookId: 'book-coal',
      startedAt: new Date(baseMs + 25 * 60_000).toISOString(), // gap > 8 min -> separada
      endedAt: new Date(baseMs + 35 * 60_000).toISOString(),
      localDate: '2026-12-03',
      activeMs: 10 * 60_000,
      pagesRead: 10,
      wordsRead: 2500,
    };

    const coalesced = coalesceReadingSessions([s1, s2, s3]);
    assert.equal(coalesced.length, 2);
    assert.equal(coalesced[0].activeMs, 15 * 60_000);
    assert.equal(coalesced[0].pagesRead, 18);
    assert.equal(coalesced[0].wordsRead, 4500);
    assert.equal(coalesced[0].startPosition.page, 10);
    assert.equal(coalesced[0].endPosition.page, 28);
    assert.equal(coalesced[1].id, 'coal-3');

    // Coalescência no armazenamento (`saveBookReadingSession`)
    const r1 = await saveBookReadingSession(s1);
    assert.equal(r1.ok, true);
    assert.equal(r1.coalesced, false);
    const r2 = await saveBookReadingSession(s2);
    assert.equal(r2.ok, true);
    assert.equal(r2.coalesced, true);
    assert.equal(r2.session.id, 'coal-1');
    assert.equal(r2.session.activeMs, 15 * 60_000);
    const r3 = await saveBookReadingSession(s3);
    assert.equal(r3.coalesced, false);

    const stored = await listBookReadingSessions({ bookId: 'book-coal' });
    assert.equal(stored.length, 2);
    clearBookStorageMemoryForTests();
  });

  it('4. Sessões antigas sem activeMs nunca são apagadas, respeitam teto de 30 min + selo estimado e interruptor Incluir histórico antigo', () => {
    const legacyInflated = {
      id: 'leg-1',
      bookId: 'book-leg',
      startedAt: new Date(2026, 10, 20, 14, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 10, 20, 17, 30, 0, 0).toISOString(), // 3h30 parado sem activeMs
      pagesRead: 12,
    };
    const modernExact = {
      id: 'mod-1',
      bookId: 'book-leg',
      startedAt: new Date(2026, 11, 4, 20, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 4, 20, 42, 0, 0).toISOString(),
      localDate: '2026-12-04',
      activeMs: 42 * 60_000,
      pagesRead: 28,
    };

    const resolvedOn = resolveSessionActiveMs(legacyInflated, { includeLegacy: true });
    assert.equal(resolvedOn.isLegacy, true);
    assert.equal(resolvedOn.isEstimated, true);
    assert.equal(resolvedOn.activeMs, LEGACY_SESSION_MAX_MS); // teto de 30 min = 1.800.000 ms

    const resolvedOff = resolveSessionActiveMs(legacyInflated, { includeLegacy: false });
    assert.equal(resolvedOff.excluded, true);
    assert.equal(resolvedOff.activeMs, 0);

    const nowMs = new Date(2026, 11, 4, 21, 0, 0, 0).getTime();

    const summaryWithLegacy = computeBookReadingSummary({
      bookId: 'book-leg',
      sessions: [legacyInflated, modernExact],
      prefs: { ...DEFAULT_READER_PREFS, includeLegacyReadingHistory: true },
      nowMs,
    });
    assert.equal(summaryWithLegacy.totalActiveMs, 72 * 60_000); // 30 min + 42 min = 1 h 12 min
    assert.equal(summaryWithLegacy.totalLabel, '1 h 12 min');
    assert.equal(summaryWithLegacy.hasEstimatedLegacy, true);
    assert.equal(summaryWithLegacy.legacySessionsCount, 1);

    const summaryWithoutLegacy = computeBookReadingSummary({
      bookId: 'book-leg',
      sessions: [legacyInflated, modernExact],
      prefs: { ...DEFAULT_READER_PREFS, includeLegacyReadingHistory: false },
      nowMs,
    });
    assert.equal(summaryWithoutLegacy.totalActiveMs, 42 * 60_000);
    assert.equal(summaryWithoutLegacy.totalLabel, '42 min');
    assert.equal(summaryWithoutLegacy.hasEstimatedLegacy, false);
    assert.equal(summaryWithoutLegacy.legacySessionsCount, 1); // continua preservada, só excluída da soma
  });

  it('5. Datas de leitura (startedReadingAt, firstCompletedAt, rereads) preservam primeira conclusão em releitura e propagam ao catálogo', () => {
    // 1) Início em 02/12
    const p1 = computeReadingDatesPatch(
      { status: 'unread' },
      { nextStatus: 'reading', hasReadingSession: true, nowMs: new Date(2026, 11, 2, 10, 0).getTime() }
    );
    assert.equal(p1.startedReadingAt, '2026-12-02');
    assert.equal(p1.firstCompletedAt, undefined);

    // 2) Primeira conclusão em 04/12
    const p2 = computeReadingDatesPatch(
      { status: 'reading', startedReadingAt: '2026-12-02' },
      { nextStatus: 'completed', progressPct: 100, nowMs: new Date(2026, 11, 4, 21, 0).getTime() }
    );
    assert.equal(p2.startedReadingAt, '2026-12-02');
    assert.equal(p2.firstCompletedAt, '2026-12-04');
    assert.equal(p2.rereads, undefined);

    // 3) Inicia releitura em 15/12 -> preserva firstCompletedAt
    const p3 = computeReadingDatesPatch(
      { status: 'completed', startedReadingAt: '2026-12-02', firstCompletedAt: '2026-12-04' },
      { nextStatus: 'reading', nowMs: new Date(2026, 11, 15, 10, 0).getTime() }
    );
    assert.equal(p3.firstCompletedAt, '2026-12-04');
    assert.equal(p3.currentRereadStartedAt, '2026-12-15');

    // 4) Conclui releitura em 20/12 -> firstCompletedAt NUNCA é sobrescrita e rereads recebe a entrada
    const p4 = computeReadingDatesPatch(
      {
        status: 'reading',
        startedReadingAt: '2026-12-02',
        firstCompletedAt: '2026-12-04',
        currentRereadStartedAt: '2026-12-15',
      },
      { nextStatus: 'completed', progressPct: 100, nowMs: new Date(2026, 11, 20, 22, 0).getTime() }
    );
    assert.equal(p4.firstCompletedAt, '2026-12-04');
    assert.equal(p4.rereads.length, 1);
    assert.equal(p4.rereads[0].startedAt, '2026-12-15');
    assert.equal(p4.rereads[0].completedAt, '2026-12-20');

    // 5) Propagação para obra vinculada no catálogo
    const syncOut = resolveLinkedBookCatalogSync(
      {
        id: 'bk-1',
        currentPage: 300,
        totalPages: 300,
        progressPct: 100,
        status: 'completed',
        startedReadingAt: '2026-12-02',
        firstCompletedAt: '2026-12-04',
        rereads: p4.rereads,
        updatedAt: '2026-12-20T22:00:00.000Z',
      },
      {
        id: 'work-1',
        pagesRead: 120,
        totalPages: 300,
        status: 'playing',
        updatedAt: '2026-12-03T10:00:00.000Z',
      }
    );
    assert.equal(syncOut.winner, 'book');
    assert.equal(syncOut.workPatch.startedReadingAt, '2026-12-02');
    assert.equal(syncOut.workPatch.firstCompletedAt, '2026-12-04');
    assert.equal(syncOut.workPatch.rereads.length, 1);
  });

  it('6. Formatação de duração (1 h 05 min, 42 min), linha minimalista e interruptores persistidos', () => {
    assert.equal(formatCompactReadingDuration(65 * 60_000), '1 h 05 min');
    assert.equal(formatCompactReadingDuration(42 * 60_000), '42 min');
    assert.equal(formatCompactReadingDuration(120 * 60_000), '2 h');
    assert.equal(formatCompactReadingDuration((6 * 60 + 12) * 60_000), '6 h 12 min');
    assert.equal(formatCompactReadingDuration(30_000), '< 1 min');
    assert.equal(formatCompactReadingDuration(0), '');

    const fullLine = formatBookReadingSummaryLine({
      totalActiveMs: (6 * 60 + 12) * 60_000,
      todayActiveMs: 2 * 60 * 60_000,
      startedReadingAt: '2026-12-02',
      firstCompletedAt: '2026-12-04',
      prefs: DEFAULT_READER_PREFS,
    });
    assert.equal(
      fullLine.line,
      '6 h 12 min · hoje 2 h · iniciado 02/12 · concluído 04/12'
    );

    // Interruptores granulares ocultam cada bloco individualmente
    const noToday = formatBookReadingSummaryLine({
      totalActiveMs: 65 * 60_000,
      todayActiveMs: 42 * 60_000,
      startedReadingAt: '2026-12-02',
      firstCompletedAt: null,
      prefs: { ...DEFAULT_READER_PREFS, showReadingToday: false },
    });
    assert.equal(noToday.line, '1 h 05 min · iniciado 02/12');

    const onlyTotal = formatBookReadingSummaryLine({
      totalActiveMs: 42 * 60_000,
      todayActiveMs: 42 * 60_000,
      startedReadingAt: '2026-12-02',
      firstCompletedAt: '2026-12-04',
      prefs: { ...DEFAULT_READER_PREFS, showReadingToday: false, showReadingDates: false },
    });
    assert.equal(onlyTotal.line, '42 min');

    // Persistência dos 6 interruptores nas preferências do leitor
    const storage = createMemoryStorage();
    saveReaderPreferences(
      {
        ...DEFAULT_READER_PREFS,
        trackReadingTime: false,
        showReadingTotal: false,
        showReadingToday: false,
        showReadingDates: false,
        showReadingSessionDetail: false,
        includeLegacyReadingHistory: false,
      },
      storage
    );
    const loaded = loadReaderPreferences(storage);
    assert.equal(loaded.trackReadingTime, false);
    assert.equal(loaded.showReadingTotal, false);
    assert.equal(loaded.showReadingToday, false);
    assert.equal(loaded.showReadingDates, false);
    assert.equal(loaded.showReadingSessionDetail, false);
    assert.equal(loaded.includeLegacyReadingHistory, false);
  });

  it('7. Backup v2 preserva activeMs, wordsRead, posições e datas (IndexedDB aditivo v6 após Fase 4)', () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    const db = buildCodiceDatabase({
      items: [
        {
          id: 'w-book-1',
          domain: 'reading',
          workType: 'book',
          title: 'Duna',
          status: 'completed',
          startedReadingAt: '2026-12-01',
          firstCompletedAt: '2026-12-04',
          rereads: [{ id: 'rr-1', startedAt: '2026-12-10', completedAt: '2026-12-12' }],
        },
      ],
      bookFiles: [
        {
          id: 'bf-1',
          workId: 'w-book-1',
          title: 'Duna',
          format: 'epub',
          startedReadingAt: '2026-12-01',
          firstCompletedAt: '2026-12-04',
          rereads: [{ id: 'rr-1', startedAt: '2026-12-10', completedAt: '2026-12-12' }],
        },
      ],
      bookReadingSessions: [
        {
          id: 'rs-modern',
          bookId: 'bf-1',
          startedAt: '2026-12-04T20:00:00.000Z',
          endedAt: '2026-12-04T20:45:00.000Z',
          localDate: '2026-12-04',
          activeMs: 42 * 60_000,
          pagesRead: 30,
          wordsRead: 7800,
          startPosition: { chapterIndex: 2, charOffset: 0, page: 40 },
          endPosition: { chapterIndex: 3, charOffset: 500, page: 70 },
        },
        {
          id: 'rs-legacy',
          bookId: 'bf-1',
          startedAt: '2026-11-10T10:00:00.000Z',
          endedAt: '2026-11-10T12:00:00.000Z',
          pagesRead: 15,
        },
      ],
    });

    const parsed = migrateDatabase(JSON.parse(JSON.stringify(db)));
    const hydrated = hydrateAppSnapshotFromDatabase(parsed);
    const modern = parsed.tables.book_reading_sessions.find((s) => s.id === 'rs-modern');
    const legacy = parsed.tables.book_reading_sessions.find((s) => s.id === 'rs-legacy');
    assert.equal(modern.activeMs, 42 * 60_000);
    assert.equal(modern.wordsRead, 7800);
    assert.equal(modern.localDate, '2026-12-04');
    assert.equal(modern.startPosition.page, 40);
    assert.equal(modern.endPosition.page, 70);
    // Sessão legada continua sem activeMs inventado!
    assert.equal(legacy.activeMs, undefined);

    assert.equal(parsed.tables.book_files[0].startedReadingAt, '2026-12-01');
    assert.equal(parsed.tables.book_files[0].firstCompletedAt, '2026-12-04');
    assert.equal(parsed.tables.book_files[0].rereads.length, 1);
    assert.equal(parsed.tables.works[0].firstCompletedAt, '2026-12-04');
    assert.equal(parsed.tables.works[0].rereads.length, 1);
    assert.equal(hydrated.bookReadingSessions.find((s) => s.id === 'rs-modern').activeMs, 42 * 60_000);
    assert.equal(hydrated.items[0].firstCompletedAt, '2026-12-04');
  });

  it('8. Métricas → Leitura agrega horas totais/mês/ritmo/ranking isolado de Cinema e UI usa NativeGroupedList/NativeSheet sem tabelas', () => {
    const nowMs = new Date(2026, 11, 5, 15, 0, 0, 0).getTime();
    const dashboard = computeReadingMetricsDashboard({
      books: [
        { id: 'b1', title: 'Grande Sertão: Veredas', author: 'Guimarães Rosa', progressPct: 60 },
        { id: 'b2', title: 'O Nome da Rosa', author: 'Umberto Eco', progressPct: 100 },
      ],
      sessions: [
        {
          id: 's1',
          bookId: 'b1',
          startedAt: new Date(2026, 11, 4, 20, 0).toISOString(),
          endedAt: new Date(2026, 11, 4, 22, 0).toISOString(),
          localDate: '2026-12-04',
          activeMs: 120 * 60_000,
        },
        {
          id: 's2',
          bookId: 'b1',
          startedAt: new Date(2026, 11, 5, 9, 0).toISOString(),
          endedAt: new Date(2026, 11, 5, 10, 0).toISOString(),
          localDate: '2026-12-05',
          activeMs: 60 * 60_000,
        },
        {
          id: 's3',
          bookId: 'b2',
          startedAt: new Date(2026, 10, 15, 21, 0).toISOString(),
          endedAt: new Date(2026, 10, 15, 22, 0).toISOString(),
          localDate: '2026-11-15',
          activeMs: 60 * 60_000,
        },
      ],
      nowMs,
    });

    assert.equal(dashboard.totalActiveMs, 240 * 60_000);
    assert.equal(dashboard.totalLabel, '4 h');
    assert.equal(dashboard.monthActiveMs, 180 * 60_000);
    assert.equal(dashboard.monthLabel, '3 h');
    assert.equal(dashboard.activeDaysInMonth, 2);
    assert.equal(dashboard.dailyPaceLabel, '1 h 30 min/dia');
    assert.equal(dashboard.booksInMonthCount, 1);
    assert.equal(dashboard.topBooksByHours[0].title, 'Grande Sertão: Veredas');
    assert.equal(dashboard.topBooksByHours[0].durationLabel, '3 h');
    assert.equal(dashboard.topBooksByHours[1].title, 'O Nome da Rosa');

    // Verificação estrutural de UI: NativeGroupedList + NativeSheet, zero <table>
    const detailsSrc = fs.readFileSync(path.resolve('src/components/ReadingDetailsSheet.jsx'), 'utf8');
    const settingsSrc = fs.readFileSync(path.resolve('src/components/ReadingTimeSettingsList.jsx'), 'utf8');
    const statsSrc = fs.readFileSync(path.resolve('src/screens/StatsScreen.jsx'), 'utf8');
    const workProgSrc = fs.readFileSync(
      path.resolve('src/components/work/sections/WorkReadingProgressSection.jsx'),
      'utf8'
    );

    assert.match(detailsSrc, /NativeSheet/);
    assert.match(detailsSrc, /NativeGroupedList/);
    assert.equal(detailsSrc.includes('<table'), false);
    assert.match(settingsSrc, /toggle-track-reading-time/);
    assert.match(settingsSrc, /toggle-include-legacy-history/);
    assert.match(statsSrc, /metrics-reading-time-section/);
    assert.match(statsSrc, /listBookReadingSessions/);
    assert.equal(statsSrc.includes('<table'), false);
    assert.match(workProgSrc, /work-reading-time-summary/);
    assert.equal(/<(input|textarea|select)\b/i.test(workProgSrc), false);
  });

  it('9. Interruptor mestre desligado preserva posição/marcadores/retomada, defaults ligados e sessão antiga + nova não duplicam', async () => {
    // a) Todos os interruptores de exibição e histórico antigo vêm LIGADOS por padrão
    assert.equal(DEFAULT_READER_PREFS.trackReadingTime, true);
    assert.equal(DEFAULT_READER_PREFS.includeLegacyReadingHistory, true);
    assert.equal(DEFAULT_READER_PREFS.showReadingTotal, true);
    assert.equal(DEFAULT_READER_PREFS.showReadingToday, true);
    assert.equal(DEFAULT_READER_PREFS.showReadingDates, true);
    assert.equal(DEFAULT_READER_PREFS.showReadingSessionDetail, true);

    // b) Com interruptor mestre desligado, zero sessões de tempo são gravadas,
    // mas locator, progresso, marcadores e retomada de leitura continuam persistidos normalmente
    clearBookStorageMemoryForTests();
    await putBookFileRaw({
      id: 'bk-no-timer',
      title: 'Livro Sem Cronômetro',
      format: 'epub',
      currentPage: 10,
      totalPages: 200,
      progressPct: 5,
      status: 'reading',
      locator: { kind: 'epub', chapterIndex: 0, charOffset: 300 },
      bookmarks: [],
    });

    let clockMs = new Date(2026, 11, 5, 10, 0, 0, 0).getTime();
    const disabledTracker = createReadingSessionTracker({
      bookId: 'bk-no-timer',
      enabled: false,
      nowFn: () => clockMs,
      persistSession: (rec) => saveBookReadingSession(rec),
    });
    clockMs += 120_000;
    const trackerRes = await disabledTracker.flush({ forceClose: true });
    assert.equal(trackerRes.saved, false);
    assert.equal(trackerRes.disabled, true);

    // Persistência de posição/marcador acontece em book_files independentemente do tracker
    const nextLocator = { kind: 'epub', chapterIndex: 3, charOffset: 1450 };
    const nextBookmark = { id: 'bm-1', locator: nextLocator, page: 54, label: 'Cap. 4 · Pág. 54' };
    const upd = await updateBookFileMetadata('bk-no-timer', {
      locator: nextLocator,
      currentPage: 54,
      progressPct: 27,
      bookmarks: [nextBookmark],
    });
    assert.equal(upd.ok, true);

    const reopened = await getBookFileById('bk-no-timer');
    assert.deepEqual(reopened.locator, nextLocator);
    assert.equal(reopened.currentPage, 54);
    assert.equal(reopened.progressPct, 27);
    assert.equal(reopened.bookmarks.length, 1);
    assert.equal(reopened.bookmarks[0].id, 'bm-1');

    const sessionsAfterDisabled = await listBookReadingSessions({ bookId: 'bk-no-timer' });
    assert.equal(sessionsAfterDisabled.length, 0);

    // Verifica no código do leitor que flushProgressNow e handleToggleBookmark não dependem de trackReadingTime
    const readerSrc = fs.readFileSync(path.resolve('src/components/EinkReaderModal.jsx'), 'utf8');
    const flushBlock = readerSrc.slice(
      readerSrc.indexOf('const flushProgressNow ='),
      readerSrc.indexOf('const updateCharOffsetForPage =')
    );
    assert.equal(flushBlock.includes('trackReadingTime'), false);

    // c) Sessão antiga (sem activeMs) + sessão nova (com activeMs) do mesmo livro nunca contam em dobro,
    // mesmo quando separadas por < 2 min (não coalescem indevidamente)
    const legacyBase = new Date(2026, 11, 5, 14, 0, 0, 0).getTime();
    const legacySession = {
      id: 'dup-legacy',
      bookId: 'bk-mixed',
      startedAt: new Date(legacyBase).toISOString(),
      endedAt: new Date(legacyBase + 2 * 60 * 60_000).toISOString(), // 2h -> teto 30 min
      pagesRead: 10,
    };
    const modernSession = {
      id: 'dup-modern',
      bookId: 'bk-mixed',
      startedAt: new Date(legacyBase + 2 * 60 * 60_000 + 30_000).toISOString(), // 30 s depois da antiga
      endedAt: new Date(legacyBase + 2 * 60 * 60_000 + 42 * 60_000 + 30_000).toISOString(),
      localDate: '2026-12-05',
      activeMs: 42 * 60_000,
      pagesRead: 25,
    };

    await saveBookReadingSession(legacySession);
    const saveMod = await saveBookReadingSession(modernSession);
    assert.equal(saveMod.coalesced, false);

    const mixedStored = await listBookReadingSessions({ bookId: 'bk-mixed' });
    assert.equal(mixedStored.length, 2);

    const mixedSummary = computeBookReadingSummary({
      bookId: 'bk-mixed',
      sessions: mixedStored,
      prefs: DEFAULT_READER_PREFS,
      nowMs: legacyBase + 3 * 60 * 60_000,
    });
    assert.equal(mixedSummary.totalActiveMs, 72 * 60_000); // 30 min + 42 min exatos, sem duplicar
    assert.equal(mixedSummary.hasEstimatedLegacy, true);

    const mixedDash = computeReadingMetricsDashboard({
      books: [{ id: 'bk-mixed', title: 'Livro Misto' }],
      sessions: mixedStored,
      prefs: DEFAULT_READER_PREFS,
      nowMs: legacyBase + 3 * 60 * 60_000,
    });
    assert.equal(mixedDash.totalActiveMs, 72 * 60_000);
    assert.equal(mixedDash.topBooksByHours[0].activeMs, 72 * 60_000);
    clearBookStorageMemoryForTests();
  });
});
