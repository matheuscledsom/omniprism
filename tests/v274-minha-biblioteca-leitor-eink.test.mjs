import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

import { RELATIONAL_DB_NAME, RELATIONAL_DB_VERSION, RELATIONAL_STORES } from '../src/api/limits.js';
import {
  computeLibraryMetrics,
  formatBookCardPageSummary,
} from '../src/lib/libraryMetrics.js';
import {
  exportSignedBackupPayload,
  inspectBackupPayload,
} from '../src/services/backupEngine.js';
import {
  filterAndSortCbzImageEntries,
  importSingleBookFile,
  inspectCbzBuffer,
  inspectEpubBuffer,
  inspectPdfBuffer,
  parseOpfMetadata,
} from '../src/services/bookImporter.js';
import {
  LARGE_BOOK_FILE_WARNING_BYTES,
  checkLargeBookFileWarning,
  clearBookStorageMemoryForTests,
  computeBinarySha256Hex,
  getBookFileById,
  linkBookToCatalogWork,
  listBookFiles,
  listBookFilesForBackup,
  listBookReadingSessions,
  normalizeBookFileRecord,
  relinkBookFile,
  resolveLinkedBookCatalogSync,
  restoreBookFilesFromBackup,
  saveBookReadingSession,
  saveImportedBookFile,
  stripBookFileForBackup,
} from '../src/services/bookStorage.js';
import { buildCodiceDatabase } from '../src/services/codiceDatabase.js';
import {
  matchKindleBooksToLibrary,
  normalizeClippingsBookTitle,
  parseKindleClippings,
} from '../src/services/kindleClippings.js';
import { mapLocalWorkToCatalogRow } from '../src/services/omniSyncService.js';
import {
  clearRelationalMemoryForTests,
  getAllRelationalWorks,
  openRelationalDb,
} from '../src/services/relationalDb.js';

const ROOT_DIR = process.cwd();

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function pdfHexUtf16Be(str = '') {
  // PDF UTF-16BE string with BOM FEFF so accented characters (José) decode faithfully
  let hex = 'FEFF';
  for (let i = 0; i < str.length; i += 1) {
    hex += str.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return `<${hex}>`;
}

function buildMinimalPdfBytes(pageCount = 1, title = '', author = '') {
  const objects = [];
  // 1: Catalog, 2: Pages, 3: Info, 4..: Page objects
  const pageIds = Array.from({ length: pageCount }, (_, i) => 4 + i);
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>\nendobj\n`
  );
  objects.push(
    `3 0 obj\n<< /Title ${pdfHexUtf16Be(title)} /Author ${pdfHexUtf16Be(author)} >>\nendobj\n`
  );
  for (const id of pageIds) {
    objects.push(`${id} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 450] >>\nendobj\n`);
  }

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

/**
 * Simulador funcional de IndexedDB que suporta upgrade incremental (ex.: v2 -> v3),
 * transações readwrite/readonly, get/put/getAll/delete e erro simulado de cota cheia.
 */
function createStatefulMockIdbFactory({
  initialVersion = 0,
  initialStores = {},
  failPutWithQuota = false,
} = {}) {
  let currentVersion = initialVersion;
  const stores = new Map();
  const indexesByStore = new Map();

  for (const [storeName, records] of Object.entries(initialStores)) {
    const map = new Map();
    for (const [k, v] of Object.entries(records || {})) {
      map.set(k, v);
    }
    stores.set(storeName, map);
    indexesByStore.set(storeName, []);
  }

  let quotaFailureEnabled = failPutWithQuota;

  const factory = {
    setQuotaFailure(flag) {
      quotaFailureEnabled = Boolean(flag);
    },
    getStoreSnapshot(storeName) {
      return Array.from((stores.get(storeName) || new Map()).values());
    },
    getStoreNames() {
      return Array.from(stores.keys());
    },
    getVersion() {
      return currentVersion;
    },
    open(name, requestedVersion) {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        const db = {
          name,
          version: requestedVersion,
          objectStoreNames: {
            contains: (storeName) => stores.has(storeName),
          },
          createObjectStore(storeName, opts = {}) {
            if (!stores.has(storeName)) {
              stores.set(storeName, new Map());
              indexesByStore.set(storeName, []);
            }
            const storeIndexes = indexesByStore.get(storeName);
            return {
              keyPath: opts.keyPath,
              createIndex(idxName, idxKeyPath, idxOpts) {
                storeIndexes.push({ idxName, idxKeyPath, idxOpts });
              },
            };
          },
          close() {},
          transaction(storeName, mode = 'readonly') {
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
              objectStore(targetName) {
                const map = stores.get(targetName);
                if (!map) {
                  throw new Error(`Object store ${targetName} não existe.`);
                }
                return {
                  put(record) {
                    if (mode !== 'readwrite') throw new Error('Readonly transaction');
                    if (quotaFailureEnabled) {
                      const quotaErr = new Error('The quota has been exceeded.');
                      quotaErr.name = 'QuotaExceededError';
                      tx.error = quotaErr;
                      queueMicrotask(() => tx.onerror?.({ target: tx }));
                      return {};
                    }
                    const key =
                      record?.id ??
                      record?.cacheKey ??
                      (Array.isArray(record) ? JSON.stringify(record) : String(Math.random()));
                    map.set(key, record);
                    queueMicrotask(() => tx.oncomplete?.());
                    return {};
                  },
                  get(key) {
                    const getReq = { result: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      getReq.result = map.has(key) ? map.get(key) : undefined;
                      getReq.onsuccess?.();
                    });
                    return getReq;
                  },
                  getAll() {
                    const allReq = { result: [], onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      allReq.result = Array.from(map.values());
                      allReq.onsuccess?.();
                    });
                    return allReq;
                  },
                  delete(key) {
                    map.delete(key);
                    queueMicrotask(() => tx.oncomplete?.());
                    return {};
                  },
                  clear() {
                    map.clear();
                    return {};
                  },
                };
              },
            };
            return tx;
          },
        };

        req.result = db;
        if (requestedVersion > currentVersion) {
          const oldVersion = currentVersion;
          currentVersion = requestedVersion;
          req.onupgradeneeded?.({ oldVersion, newVersion: requestedVersion });
        }
        req.onsuccess?.();
      });
      return req;
    },
  };

  return factory;
}

describe('OmniPrism v2.7.4 — Fase 5A: Minha Biblioteca no Perfil e Importação', () => {
  beforeEach(() => {
    clearBookStorageMemoryForTests();
    clearRelationalMemoryForTests();
  });

  it('1. Migração IndexedDB v2 -> v3 preserva 100% das 5 stores antigas e persiste em book_files e reading_sessions', async () => {
    const legacyWork = {
      id: 'work-legacy-1',
      domain: 'reading',
      workType: 'book',
      title: 'Grande Sertão: Veredas',
      status: 'playing',
      pagesRead: 112,
      totalPages: 608,
      updatedAt: '2026-11-20T10:00:00.000Z',
    };

    const mockIdb = createStatefulMockIdbFactory({
      initialVersion: 2,
      initialStores: {
        [RELATIONAL_STORES.works]: { [legacyWork.id]: legacyWork },
        [RELATIONAL_STORES.seasonProgress]: { 's-1': { workId: 'tv-1', seasonNumber: 1 } },
        [RELATIONAL_STORES.episodeReviews]: { 'e-1': { workId: 'tv-1', seasonNumber: 1, episodeNumber: 1 } },
        [RELATIONAL_STORES.sessionsLog]: { 'log-1': { id: 'log-1', workId: 'work-legacy-1' } },
        [RELATIONAL_STORES.apiCache]: { 'cache-1': { cacheKey: 'cache-1', expiresAt: 9999999999999 } },
      },
    });

    assert.equal(RELATIONAL_DB_NAME, 'cine_codice_relational_v2');
    assert.equal(RELATIONAL_DB_VERSION, 3);

    const db = await openRelationalDb(mockIdb);
    assert.ok(db);
    db.close();

    // Todas as 5 stores antigas preservadas + 2 novas stores criadas
    assert.equal(mockIdb.getVersion(), 3);
    for (const storeName of [
      RELATIONAL_STORES.works,
      RELATIONAL_STORES.seasonProgress,
      RELATIONAL_STORES.episodeReviews,
      RELATIONAL_STORES.sessionsLog,
      RELATIONAL_STORES.apiCache,
      RELATIONAL_STORES.bookFiles,
      RELATIONAL_STORES.readingSessions,
    ]) {
      assert.ok(
        mockIdb.getStoreNames().includes(storeName),
        `Store esperada ausente após migração v3: ${storeName}`
      );
    }

    // Obra legada permanece intacta na store works
    const restoredWorks = await getAllRelationalWorks({ idbFactory: mockIdb });
    assert.equal(restoredWorks.length, 1);
    assert.equal(restoredWorks[0].id, 'work-legacy-1');
    assert.equal(restoredWorks[0].title, 'Grande Sertão: Veredas');
    assert.equal(mockIdb.getStoreSnapshot(RELATIONAL_STORES.seasonProgress).length, 1);
    assert.equal(mockIdb.getStoreSnapshot(RELATIONAL_STORES.episodeReviews).length, 1);
    assert.equal(mockIdb.getStoreSnapshot(RELATIONAL_STORES.sessionsLog).length, 1);
    assert.equal(mockIdb.getStoreSnapshot(RELATIONAL_STORES.apiCache).length, 1);

    // Persiste em book_files chamando navigator.storage.persist() no primeiro import
    let persistCalls = 0;
    const fakeNavigator = {
      storage: {
        async persist() {
          persistCalls += 1;
          return true;
        },
      },
    };

    const sampleBytes = new TextEncoder().encode('conteudo-livro-real-v274');
    const saved = await saveImportedBookFile(
      {
        title: 'Memórias Póstumas de Brás Cubas',
        author: 'Machado de Assis',
        format: 'epub',
        mimeType: 'application/epub+zip',
        size: sampleBytes.byteLength,
        blob: sampleBytes,
        currentPage: 45,
        totalPages: 240,
        status: 'reading',
      },
      { idbFactory: mockIdb, navigatorObj: fakeNavigator }
    );

    assert.equal(saved.ok, true);
    assert.equal(saved.status, 'imported');
    assert.equal(persistCalls, 1);
    assert.ok(saved.book.contentHash.length === 64);

    // Leitura real de volta da store book_files no mock IndexedDB
    const persistedList = await listBookFiles({ idbFactory: mockIdb, includeBlob: false });
    assert.equal(persistedList.length, 1);
    assert.equal(persistedList[0].title, 'Memórias Póstumas de Brás Cubas');
    assert.equal(persistedList[0].hasLocalFile, true);
    assert.equal('blob' in persistedList[0], false);

    const persistedWithBlob = await getBookFileById(saved.book.id, {
      idbFactory: mockIdb,
      includeBlob: true,
    });
    assert.ok(persistedWithBlob.blob);

    // Persiste sessão em reading_sessions
    const sessionRes = await saveBookReadingSession(
      {
        bookId: saved.book.id,
        startedAt: '2026-11-28T20:00:00.000Z',
        endedAt: '2026-11-28T20:30:00.000Z',
        pagesRead: 18,
      },
      { idbFactory: mockIdb }
    );
    assert.equal(sessionRes.ok, true);
    const sessions = await listBookReadingSessions({
      idbFactory: mockIdb,
      bookId: saved.book.id,
    });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].pagesRead, 18);

    // Trata cota cheia com mensagem clara em português sem travar
    mockIdb.setQuotaFailure(true);
    const quotaRes = await saveImportedBookFile(
      {
        title: 'Livro Sem Espaço',
        format: 'pdf',
        size: 1024,
        blob: new Uint8Array([1, 2, 3, 4]),
      },
      { idbFactory: mockIdb, navigatorObj: fakeNavigator }
    );
    assert.equal(quotaRes.ok, false);
    assert.equal(quotaRes.quotaExceeded, true);
    assert.match(quotaRes.error, /armazenamento.*cheio/i);
    assert.equal(persistCalls, 1, 'navigator.storage.persist() deve ser chamado só no primeiro import');

    // Aviso acima de 200 MB
    assert.equal(checkLargeBookFileWarning(LARGE_BOOK_FILE_WARNING_BYTES), null);
    const bigWarning = checkLargeBookFileWarning(LARGE_BOOK_FILE_WARNING_BYTES + 10 * 1024 * 1024);
    assert.ok(bigWarning);
    assert.match(bigWarning, /200 MB/);
  });

  it('2. Backup omniprism-backup-v2 com um blob de 5 MB NÃO aumenta o .json e permite religar sem perder progresso/destaques/vocabulário', async () => {
    const fiveMbBlob = new Uint8Array(5 * 1024 * 1024);
    fiveMbBlob.fill(0x41);
    const fakeLargeCover = `data:image/jpeg;base64,${'A'.repeat(200_000)}`;

    const baseBookMeta = normalizeBookFileRecord({
      id: 'book-5mb-1',
      workId: 'catalog-work-1',
      title: 'Duna',
      author: 'Frank Herbert',
      format: 'epub',
      mimeType: 'application/epub+zip',
      size: fiveMbBlob.byteLength,
      contentHash: await computeBinarySha256Hex(fiveMbBlob),
      hasLocalFile: true,
      locator: { chapterIndex: 4, offsetRatio: 0.42 },
      currentPage: 210,
      totalPages: 680,
      progressPct: 30.9,
      status: 'reading',
      bookmarks: [{ id: 'bm-1', page: 210, label: 'Capítulo 5' }],
      highlights: [
        {
          id: 'hl-1',
          type: 'highlight',
          text: 'O medo é o assassino da mente.',
          location: '612-625',
          source: 'kindle',
          createdAt: '2026-11-25T10:00:00.000Z',
        },
      ],
      vocabulary: [
        {
          id: 'voc-1',
          word: 'Gom Jabbar',
          definition: 'Agulha envenenada usada no teste Bene Gesserit.',
          context: 'O teste do Gom Jabbar.',
          createdAt: '2026-11-25T10:05:00.000Z',
        },
      ],
      importedAt: '2026-11-20T12:00:00.000Z',
      lastReadAt: '2026-11-28T22:00:00.000Z',
      updatedAt: '2026-11-28T22:00:00.000Z',
    });

    const exportedAt = '2026-11-29T12:00:00.000Z';
    const fixedProfile = {
      id: 'profile-fixed-1',
      displayName: 'Leitor Teste',
      createdAt: exportedAt,
      updatedAt: exportedAt,
    };
    const dbWithoutBlob = buildCodiceDatabase({
      items: [],
      profile: fixedProfile,
      bookFiles: [stripBookFileForBackup(baseBookMeta)],
    });
    const dbWith5MbBlob = {
      ...dbWithoutBlob,
      tables: {
        ...dbWithoutBlob.tables,
        book_files: [
          {
            ...baseBookMeta,
            blob: fiveMbBlob,
            coverDataUrl: fakeLargeCover,
          },
        ],
      },
    };

    const signedWithoutBlob = await exportSignedBackupPayload(dbWithoutBlob, {
      deviceId: 'dev-test-a',
      exportedAt,
    });
    const signedWith5MbBlob = await exportSignedBackupPayload(dbWith5MbBlob, {
      deviceId: 'dev-test-a',
      exportedAt,
    });

    const jsonWithoutBlob = JSON.stringify(signedWithoutBlob);
    const jsonWith5MbBlob = JSON.stringify(signedWith5MbBlob);

    // Comparar tamanhos: o blob de 5 MB (e capa grande) NÃO aumentam o .json em 1 único byte
    assert.equal(jsonWith5MbBlob.length, jsonWithoutBlob.length);
    assert.ok(jsonWith5MbBlob.length < 20_000, `JSON de backup ficou grande demais: ${jsonWith5MbBlob.length} bytes`);
    assert.equal(signedWith5MbBlob.format, 'omniprism-backup-v2');
    assert.equal(signedWith5MbBlob.tables.book_files.length, 1);
    assert.equal(signedWith5MbBlob.tables.book_files[0].hasLocalFile, true);
    assert.equal('blob' in signedWith5MbBlob.tables.book_files[0], false);
    assert.equal('coverDataUrl' in signedWith5MbBlob.tables.book_files[0], false);

    // Simula importação do backup em um 2º aparelho sem o arquivo local
    const inspected = await inspectBackupPayload(jsonWith5MbBlob);
    assert.equal(inspected.ok, true);
    assert.equal(inspected.checksumStatus, 'valid');
    assert.equal(inspected.snapshot.bookFiles.length, 1);

    const deviceBIdb = createStatefulMockIdbFactory({ initialVersion: 0 });
    const restoreRes = await restoreBookFilesFromBackup(inspected.snapshot.bookFiles, {
      idbFactory: deviceBIdb,
      mode: 'merge',
    });
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.restored, 1);
    assert.equal(restoreRes.missingFilesCount, 1);

    const deviceBBook = await getBookFileById('book-5mb-1', {
      idbFactory: deviceBIdb,
      includeBlob: true,
    });
    assert.equal(deviceBBook.hasLocalFile, false);
    assert.equal(deviceBBook.blob, null);
    assert.equal(deviceBBook.currentPage, 210);
    assert.equal(deviceBBook.highlights.length, 1);
    assert.equal(deviceBBook.vocabulary.length, 1);

    // Religa por hash SHA-256 sem perder progresso, destaques nem vocabulário
    const relinkRes = await relinkBookFile(
      null,
      {
        title: 'Duna',
        format: 'epub',
        size: fiveMbBlob.byteLength,
        blob: fiveMbBlob,
        contentHash: baseBookMeta.contentHash,
      },
      { idbFactory: deviceBIdb }
    );
    assert.equal(relinkRes.ok, true);
    assert.equal(relinkRes.matchMethod, 'hash');
    assert.equal(relinkRes.book.id, 'book-5mb-1');
    assert.equal(relinkRes.book.hasLocalFile, true);
    assert.equal(relinkRes.book.currentPage, 210);
    assert.deepEqual(relinkRes.book.locator, { chapterIndex: 4, offsetRatio: 0.42 });
    assert.equal(relinkRes.book.highlights.length, 1);
    assert.equal(relinkRes.book.vocabulary.length, 1);
    assert.equal(relinkRes.book.workId, 'catalog-work-1');

    // Confirma também listBookFilesForBackup nunca expõe blob
    const backupList = await listBookFilesForBackup({ idbFactory: deviceBIdb });
    assert.equal(backupList.length, 1);
    assert.equal(backupList[0].hasLocalFile, true);
    assert.equal('blob' in backupList[0], false);
  });

  it('3. Métricas puras da Biblioteca (7 cenários: vazia, sem sessões, livro sem totalPages, tudo concluído, ritmo 14 dias, sessões antigas fora da janela e mista)', () => {
    const nowMs = Date.parse('2026-11-29T12:00:00.000Z');

    // Caso 1: Biblioteca vazia e sem sessões
    const empty = computeLibraryMetrics([], [], { nowMs });
    assert.equal(empty.totalFiles, 0);
    assert.deepEqual(empty.byFormat, { epub: 0, pdf: 0, cbz: 0 });
    assert.equal(empty.readingCount, 0);
    assert.equal(empty.pagesRead, 0);
    assert.equal(empty.pagesRemaining, 0);
    assert.equal(empty.averageProgressPct, 0);
    assert.equal(empty.pacePagesPerDay, 0);
    assert.equal(empty.estimatedDaysRemaining, null);
    assert.equal(empty.estimatedTimeLabel, 'Sem ritmo ainda');

    // Caso 2: Livros ativos mas SEM sessões recentes -> "Sem ritmo ainda"
    const noSessions = computeLibraryMetrics(
      [
        { format: 'epub', status: 'reading', currentPage: 100, totalPages: 400, progressPct: 25 },
        { format: 'pdf', status: 'unread', currentPage: 0, totalPages: 200, progressPct: 0 },
      ],
      [],
      { nowMs }
    );
    assert.equal(noSessions.totalFiles, 2);
    assert.deepEqual(noSessions.byFormat, { epub: 1, pdf: 1, cbz: 0 });
    assert.equal(noSessions.readingCount, 1);
    assert.equal(noSessions.pagesRead, 100);
    assert.equal(noSessions.pagesRemaining, 300);
    assert.equal(noSessions.averageProgressPct, 25); // ignora livro com 0 págs lidas
    assert.equal(noSessions.qualifyingBooksCount, 1);
    assert.equal(noSessions.estimatedTimeLabel, 'Sem ritmo ainda');

    // Caso 3: Livro em leitura SEM totalPages (null) -> nunca gera NaN nem páginas negativas
    const unknownTotal = computeLibraryMetrics(
      [
        { format: 'epub', status: 'reading', currentPage: 55, totalPages: null, progressPct: 40 },
        { format: 'cbz', status: 'reading', currentPage: 30, totalPages: 130, progressPct: 23.1 },
      ],
      [
        { bookId: 'b1', startedAt: '2026-11-27T10:00:00.000Z', endedAt: '2026-11-27T11:00:00.000Z', pagesRead: 28 },
      ],
      { nowMs }
    );
    assert.equal(unknownTotal.pagesRead, 85);
    assert.equal(unknownTotal.pagesRemaining, 100); // só o CBZ tem totalPages
    assert.equal(unknownTotal.activeWithUnknownPagesCount, 1);
    assert.equal(unknownTotal.pacePagesPerDay, 2); // 28 / 14 = 2 pág/dia
    assert.equal(unknownTotal.estimatedDaysRemaining, 50); // 100 / 2 = 50 dias
    assert.equal(unknownTotal.estimatedTimeLabel, '50 dias');
    assert.equal(formatBookCardPageSummary({ currentPage: 55, totalPages: null }), 'Pág. 55 × Total não informado');
    assert.equal(formatBookCardPageSummary({ currentPage: 30, totalPages: 130 }), 'Pág. 30 × Faltam 100');

    // Caso 4: Tudo concluído (pagesRemaining = 0, averageProgressPct = 100)
    const allDone = computeLibraryMetrics(
      [
        { format: 'epub', status: 'completed', currentPage: 320, totalPages: 320, progressPct: 100 },
        { format: 'pdf', status: 'completed', currentPage: 180, totalPages: 180, progressPct: 100 },
      ],
      [
        { bookId: 'b1', startedAt: '2026-11-28T10:00:00.000Z', endedAt: '2026-11-28T10:40:00.000Z', pagesRead: 70 },
      ],
      { nowMs }
    );
    assert.equal(allDone.readingCount, 0);
    assert.equal(allDone.completedCount, 2);
    assert.equal(allDone.pagesRead, 500);
    assert.equal(allDone.pagesRemaining, 0);
    assert.equal(allDone.averageProgressPct, 100);
    assert.equal(allDone.pacePagesPerDay, 5); // 70 / 14
    assert.equal(allDone.estimatedDaysRemaining, 0);
    assert.equal(allDone.estimatedTimeLabel, 'Em dia');

    // Caso 5: Sessões antigas (> 14 dias) são excluídas do ritmo
    const oldSessionsOnly = computeLibraryMetrics(
      [{ format: 'pdf', status: 'reading', currentPage: 20, totalPages: 120, progressPct: 16.7 }],
      [
        { bookId: 'b1', startedAt: '2026-11-01T10:00:00.000Z', endedAt: '2026-11-01T11:00:00.000Z', pagesRead: 140 },
      ],
      { nowMs }
    );
    assert.equal(oldSessionsOnly.pagesLast14Days, 0);
    assert.equal(oldSessionsOnly.pacePagesPerDay, 0);
    assert.equal(oldSessionsOnly.estimatedTimeLabel, 'Sem ritmo ainda');

    // Caso 6: Média simples só dos livros com >= 1 página lida e múltiplos formatos
    const mixed = computeLibraryMetrics(
      [
        { format: 'epub', status: 'reading', currentPage: 50, totalPages: 100, progressPct: 50 },
        { format: 'pdf', status: 'completed', currentPage: 200, totalPages: 200, progressPct: 100 },
        { format: 'cbz', status: 'playing', currentPage: 10, totalPages: 100, progressPct: 10 },
        { format: 'epub', status: 'unread', currentPage: 0, totalPages: 500, progressPct: 0 },
      ],
      [
        { bookId: 'b1', startedAt: '2026-11-20T10:00:00.000Z', endedAt: '2026-11-20T11:00:00.000Z', pagesRead: 56 },
        { bookId: 'b2', startedAt: '2026-11-25T10:00:00.000Z', endedAt: '2026-11-25T11:00:00.000Z', pagesRead: 84 },
      ],
      { nowMs }
    );
    assert.deepEqual(mixed.byFormat, { epub: 2, pdf: 1, cbz: 1 });
    assert.equal(mixed.readingCount, 2); // 'reading' + 'playing'
    assert.equal(mixed.pagesRead, 260);
    assert.equal(mixed.pagesRemaining, 140); // (100-50) + (100-10)
    assert.equal(mixed.qualifyingBooksCount, 3);
    assert.equal(mixed.averageProgressPct, 53.3); // (50 + 100 + 10) / 3
    assert.equal(mixed.pacePagesPerDay, 10); // (56 + 84) / 14
    assert.equal(mixed.estimatedDaysRemaining, 14); // 140 / 10
    assert.equal(mixed.estimatedTimeLabel, '14 dias');

    // Caso 7: Livro com currentPage > totalPages (ex.: edição alterada) nunca gera restante negativo
    const clamped = computeLibraryMetrics(
      [{ format: 'epub', status: 'reading', currentPage: 410, totalPages: 400, progressPct: 100 }],
      [{ bookId: 'b1', endedAt: '2026-11-28T10:00:00.000Z', pagesRead: 14 }],
      { nowMs }
    );
    assert.equal(clamped.pagesRemaining, 0);
    assert.equal(clamped.estimatedTimeLabel, 'Em dia');
  });

  it('4. Parser de Kindle My Clippings.txt com fixtures reais em PT-BR e EN (BOM, duplicata, sobreposição, nota, marcador, location sem virar página e vínculo)', () => {
    const ptAndEnFixture = [
      '\uFEFFDom Casmurro (Machado de Assis)',
      '- Seu destaque na página 12 | posição 180-185 | Adicionado: sexta-feira, 14 de março de 2025 21:30:15',
      '',
      'Capitu era Capitu, isto é, uma criatura mui particular.',
      '==========',
      '\uFEFFDom Casmurro (Machado de Assis)',
      '- Seu destaque na página 12 | posição 180-192 | Adicionado: sexta-feira, 14 de março de 2025 21:30:40',
      '',
      'Capitu era Capitu, isto é, uma criatura mui particular, mais mulher do que eu era homem.',
      '==========',
      'Dom Casmurro (Machado de Assis)',
      '- Seu destaque na página 12 | posição 180-192 | Adicionado: sexta-feira, 14 de março de 2025 21:30:40',
      '',
      'Capitu era Capitu, isto é, uma criatura mui particular, mais mulher do que eu era homem.',
      '==========',
      'Dom Casmurro (Machado de Assis)',
      '- Sua nota na posição 192 | Adicionado: sexta-feira, 14 de março de 2025 21:31:00',
      '',
      'Rever este trecho no capítulo 31.',
      '==========',
      'Dom Casmurro (Machado de Assis)',
      '- Seu marcador na posição 210 | Adicionado: sábado, 15 de março de 2025 09:05:10',
      '',
      '==========',
      '\uFEFFDune (Frank Herbert)',
      '- Your Highlight on page 42 | Location 612-618 | Added on Friday, March 14, 2025 9:30:15 PM',
      '',
      'I must not fear. Fear is the mind-killer.',
      '==========',
      'Dune (Frank Herbert)',
      '- Your Highlight on Location 612-625 | Added on Friday, March 14, 2025 9:30:55 PM',
      '',
      'I must not fear. Fear is the mind-killer. Fear is the little-death that brings total obliteration.',
      '==========',
      'Dune (Frank Herbert)',
      '- Your Note on Location 625 | Added on Friday, March 14, 2025 9:31:20 PM',
      '',
      'Litany against fear.',
      '==========',
      'Dune (Frank Herbert)',
      '- Your Bookmark on Location 700 | Added on Saturday, March 15, 2025 10:12:00 AM',
      '',
      '==========',
      'Memórias de um Livro Sem Correspondência (Autor Desconhecido)',
      '- Seu destaque ou posição 55-60 | Adicionado: quinta-feira, 2 de outubro de 2024 08:15:00',
      '',
      'Trecho solto para vínculo manual.',
      '==========',
    ].join('\r\n');

    const parsed = parseKindleClippings(ptAndEnFixture);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.books.length, 3);
    assert.equal(parsed.stats.duplicatesDiscarded, 1);
    assert.equal(parsed.stats.overlapsMerged, 2); // 1 em PT-BR + 1 em EN

    // Verifica Dom Casmurro (PT-BR): 1 destaque (o mais longo), 1 nota, 1 marcador
    const domBook = parsed.books.find((b) => b.normalizedTitle === 'dom casmurro');
    assert.ok(domBook);
    assert.equal(domBook.author, 'Machado de Assis');
    assert.equal(domBook.entries.length, 3);

    const domHighlight = domBook.entries.find((e) => e.type === 'highlight');
    assert.equal(
      domHighlight.text,
      'Capitu era Capitu, isto é, uma criatura mui particular, mais mulher do que eu era homem.'
    );
    assert.equal(domHighlight.location, '180-192');
    assert.equal(domHighlight.page, null, 'Posição do Kindle nunca deve ser convertida para página');
    assert.equal(domHighlight.source, 'kindle');
    assert.equal(domHighlight.createdAt, '2025-03-14T21:30:40.000Z');

    const domNote = domBook.entries.find((e) => e.type === 'note');
    assert.equal(domNote.note, 'Rever este trecho no capítulo 31.');
    assert.equal(domNote.location, '192');
    assert.equal(domNote.source, 'kindle');

    const domBookmark = domBook.entries.find((e) => e.type === 'bookmark');
    assert.equal(domBookmark.location, '210');
    assert.equal(domBookmark.source, 'kindle');

    // Verifica Dune (EN): 1 destaque (o mais longo), 1 nota, 1 marcador
    const duneBook = parsed.books.find((b) => b.normalizedTitle === 'dune');
    assert.ok(duneBook);
    assert.equal(duneBook.entries.length, 3);
    const duneHighlight = duneBook.entries.find((e) => e.type === 'highlight');
    assert.match(duneHighlight.text, /little-death that brings total obliteration/);
    assert.equal(duneHighlight.location, '612-625');
    assert.equal(duneHighlight.page, null);
    assert.equal(duneHighlight.source, 'kindle');
    assert.equal(duneHighlight.createdAt, '2025-03-14T21:30:55.000Z');

    // Normalização de título (sem acentos, sem diferença de caixa, sem "(Autor)")
    assert.equal(normalizeClippingsBookTitle('  DOM CÀSMURRO (Machado de Assis) '), 'dom casmurro');

    // Vínculo: 1 correspondência única (Dom Casmurro), 1 ambígua (Dune x2), 1 sem correspondência
    const matchRes = matchKindleBooksToLibrary(parsed.books, [
      { id: 'lib-dom', title: 'dom casmurro', format: 'epub' },
      { id: 'lib-dune-1', title: 'Dune', format: 'epub' },
      { id: 'lib-dune-2', title: 'Dune (Frank Herbert)', format: 'pdf' },
    ]);
    assert.equal(matchRes.matched.length, 1);
    assert.equal(matchRes.matched[0].book.id, 'lib-dom');
    assert.equal(matchRes.needsResolution.length, 2);
    assert.equal(
      matchRes.needsResolution.find((r) => r.group.normalizedTitle === 'dune')?.status,
      'ambiguous'
    );
    assert.equal(
      matchRes.needsResolution.find((r) => r.group.normalizedTitle.includes('memorias'))?.status,
      'unmatched'
    );
  });

  it('5. Deduplicação por hash SHA-256 e vínculo com obra do Catálogo atualizando updated_at (critério maior updated_at vence)', async () => {
    const mockIdb = createStatefulMockIdbFactory({ initialVersion: 0 });
    const payload = new TextEncoder().encode('arquivo-epub-unico-para-dedupe');

    const first = await saveImportedBookFile(
      {
        title: 'O Hobbit',
        author: 'J. R. R. Tolkien',
        format: 'epub',
        size: payload.byteLength,
        blob: payload,
        currentPage: 90,
        totalPages: 310,
        status: 'reading',
        updatedAt: '2026-11-29T14:00:00.000Z',
      },
      { idbFactory: mockIdb }
    );
    assert.equal(first.ok, true);

    // Reimportar exatamente o mesmo arquivo avisa e NÃO duplica
    const second = await saveImportedBookFile(
      {
        title: 'O Hobbit (Cópia)',
        format: 'epub',
        size: payload.byteLength,
        blob: payload,
      },
      { idbFactory: mockIdb }
    );
    assert.equal(second.ok, false);
    assert.equal(second.duplicate, true);
    assert.equal(second.existingBook.id, first.book.id);
    assert.equal((await listBookFiles({ idbFactory: mockIdb })).length, 1);

    // Vínculo com obra catalogada mais antiga -> livro local vence e gera workPatch com updated_at atualizado
    const olderCatalogWork = {
      id: 'cat-hobbit',
      domain: 'reading',
      workType: 'book',
      title: 'O Hobbit',
      status: 'queued',
      pagesRead: 10,
      totalPages: 310,
      updatedAt: '2026-11-25T10:00:00.000Z',
      updated_at: '2026-11-25T10:00:00.000Z',
    };

    const linkNow = '2026-11-29T18:30:00.000Z';
    const linkRes = await linkBookToCatalogWork(first.book.id, olderCatalogWork, {
      idbFactory: mockIdb,
      nowIso: linkNow,
    });
    assert.equal(linkRes.ok, true);
    assert.equal(linkRes.winner, 'book');
    assert.equal(linkRes.book.workId, 'cat-hobbit');
    assert.equal(linkRes.book.updatedAt, linkNow);
    assert.equal(linkRes.workPatch.pagesRead, 90);
    assert.equal(linkRes.workPatch.currentPage, 90);
    assert.equal(linkRes.workPatch.totalPages, 310);
    assert.equal(linkRes.workPatch.status, 'playing');
    assert.equal(linkRes.workPatch.updated_at, linkNow);
    assert.equal('blob' in linkRes.workPatch, false);
    assert.equal('coverDataUrl' in linkRes.workPatch, false);

    // Confirma que omniSyncService serializa o workPatch para public.catalog_works sem binários
    const cloudRow = mapLocalWorkToCatalogRow(
      { ...olderCatalogWork, ...linkRes.workPatch },
      'user-test-1'
    );
    assert.equal(cloudRow.status, 'playing');
    assert.equal(cloudRow.progress_data.pages_read, 90);
    assert.equal(cloudRow.progress_data.total_pages, 310);
    assert.equal(cloudRow.updated_at, linkNow);

    // Cenário inverso: obra catalogada é mais recente (ex.: sincronizada do celular) -> catálogo vence
    const newerCatalogWork = {
      ...olderCatalogWork,
      pagesRead: 165,
      status: 'playing',
      updatedAt: '2026-11-29T21:00:00.000Z',
      updated_at: '2026-11-29T21:00:00.000Z',
    };
    const syncResolution = resolveLinkedBookCatalogSync(linkRes.book, newerCatalogWork);
    assert.equal(syncResolution.winner, 'catalog');
    assert.equal(syncResolution.bookPatch.currentPage, 165);
    assert.equal(syncResolution.bookPatch.updatedAt, '2026-11-29T21:00:00.000Z');
    assert.equal(syncResolution.workPatch, null);
  });

  it('6. Importador lê .epub pelo OPF (container.xml), ordena .cbz em ordem natural ignorando __MACOSX, avisa sobre .cbr e rejeita corrompidos sem gravar', async () => {
    const JSZip = (await import('jszip')).default;

    // Fixture EPUB com pasta OPF não-padrão ("Content/package.opf", sem assumir OEBPS)
    const epubZip = new JSZip();
    epubZip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    epubZip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="Content/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
    );
    epubZip.file(
      'Content/package.opf',
      `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>A Hora da Estrela</dc:title><dc:creator>Clarice Lispector</dc:creator><dc:language>pt-BR</dc:language></metadata><manifest><item id="cov" href="img/capa.jpg" media-type="image/jpeg" properties="cover-image"/><item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch1"/></spine></package>`
    );
    epubZip.file('Content/img/capa.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    const epubBytes = await epubZip.generateAsync({ type: 'uint8array' });

    const epubMeta = await inspectEpubBuffer(epubBytes, 'a-hora-da-estrela.epub');
    assert.equal(epubMeta.format, 'epub');
    assert.equal(epubMeta.title, 'A Hora da Estrela');
    assert.equal(epubMeta.author, 'Clarice Lispector');
    assert.equal(epubMeta.language, 'pt-BR');

    const opfParsed = parseOpfMetadata(
      `<package><metadata><dc:title>Teste &amp; Companhia</dc:title><dc:creator>Autor</dc:creator><meta content="img-cov" name="cover"/></metadata><manifest><item id="img-cov" href="covers/front.png" media-type="image/png"/></manifest></package>`,
      'OPS/content.opf'
    );
    assert.equal(opfParsed.title, 'Teste & Companhia');
    assert.equal(opfParsed.coverZipPath, 'OPS/covers/front.png');

    // Fixture CBZ com __MACOSX, arquivos não-imagem e numeração natural (2 antes de 10)
    assert.deepEqual(
      filterAndSortCbzImageEntries([
        '__MACOSX/._page1.jpg',
        'comic/notes.txt',
        'comic/.DS_Store',
        'comic/page10.jpg',
        'comic/page2.jpg',
        'comic/page1.png',
      ]),
      ['comic/page1.png', 'comic/page2.jpg', 'comic/page10.jpg']
    );

    const cbzZip = new JSZip();
    cbzZip.file('__MACOSX/._page1.jpg', new Uint8Array([1, 2, 3]));
    cbzZip.file('ComicInfo.xml', '<ComicInfo/>');
    cbzZip.file('cap1/page10.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    cbzZip.file('cap1/page2.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    cbzZip.file('cap1/page1.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    const cbzBytes = await cbzZip.generateAsync({ type: 'uint8array' });

    const cbzMeta = await inspectCbzBuffer(cbzBytes, 'Akira_Vol_01.cbz');
    assert.equal(cbzMeta.format, 'cbz');
    assert.equal(cbzMeta.totalPages, 3);
    assert.equal(cbzMeta.title, 'Akira Vol 01');

    // Fixture PDF mínimo válido (2 páginas) via pdfjs-dist carregado sob demanda
    const minimalTwoPagePdf = buildMinimalPdfBytes(2, 'Ensaio sobre a Cegueira', 'José Saramago');
    const pdfMeta = await inspectPdfBuffer(minimalTwoPagePdf, 'ensaio.pdf');
    assert.equal(pdfMeta.format, 'pdf');
    assert.equal(pdfMeta.totalPages, 2);
    assert.equal(pdfMeta.title, 'Ensaio sobre a Cegueira');
    assert.equal(pdfMeta.author, 'José Saramago');

    // .cbr retorna aviso claro orientando a renomear/reempacotar como .cbz e nada gravado
    const mockIdb = createStatefulMockIdbFactory({ initialVersion: 0 });
    await assert.rejects(
      () =>
        importSingleBookFile(
          {
            name: 'Sandman.cbr',
            size: 16,
            arrayBuffer: async () => new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]).buffer,
          },
          { idbFactory: mockIdb }
        ),
      /\.cbz/i
    );

    // Arquivo corrompido gera erro claro em português e grava ZERO registros
    await assert.rejects(
      () =>
        importSingleBookFile(
          {
            name: 'corrompido.epub',
            size: 12,
            arrayBuffer: async () => new TextEncoder().encode('nao-e-um-zip').buffer,
          },
          { idbFactory: mockIdb }
        ),
      /inválido ou corrompido/i
    );
    assert.equal((await listBookFiles({ idbFactory: mockIdb })).length, 0);
  });

  it('7. Integridade da interface 5A (Perfil + Minha Biblioteca): sem botões mortos, sem input number/tabela/gradiente e import() dinâmico das libs pesadas', () => {
    const profileSrc = readText('src/screens/ProfileScreen.jsx');
    const libSrc = readText('src/components/MyLibrarySection.jsx');
    const importerSrc = readText('src/services/bookImporter.js');

    // Montada no Perfil abaixo da Estante de Marcos e antes da gaveta de sistema
    const milestonesIdx = profileSrc.indexOf('data-testid="collector-milestones-shelf"');
    const libraryIdx = profileSrc.indexOf('<MyLibrarySection');
    const drawerIdx = profileSrc.indexOf('data-testid="profile-system-drawer"');
    assert.ok(milestonesIdx > 0 && libraryIdx > milestonesIdx && drawerIdx > libraryIdx);

    // Somente "+ Importar Arquivo" na barra de ferramentas da 5A (sem botões mortos da 5B/5C)
    assert.match(libSrc, /\+ Importar Arquivo/);
    assert.equal(libSrc.includes('Converter PDF'), false);
    assert.equal(libSrc.includes('Otimizar EPUB'), false);
    assert.equal(libSrc.includes('Criar / Trocar Capa'), false);

    // Deixa claro que arquivos não sincronizam entre aparelhos
    assert.match(libSrc, /não sincronizam/i);
    assert.match(libSrc, /Arquivo não está neste aparelho/);
    assert.match(libSrc, /Reimportar arquivo/);

    // Regras visuais da Fase 3/4
    assert.equal(/<table\b/i.test(libSrc), false);
    assert.equal(/type\s*=\s*["']number["']/.test(libSrc), false);
    assert.equal(/bg-gradient-|linear-gradient|radial-gradient|border-dashed/.test(libSrc), false);
    assert.match(libSrc, /tabular-nums/);
    assert.match(libSrc, /min-h-\[44px\]/);

    // Bibliotecas pesadas entram apenas via import() dinâmico
    assert.equal(/^import\s+.*['"](?:jszip|pdfjs-dist)/m.test(importerSrc), false);
    assert.match(importerSrc, /import\(['"]jszip['"]\)/);
    assert.match(importerSrc, /import\(['"]pdfjs-dist\/legacy\/build\/pdf\.mjs['"]\)/);
  });
});
