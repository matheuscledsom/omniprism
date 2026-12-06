import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

import { RELATIONAL_DB_NAME, RELATIONAL_DB_VERSION, RELATIONAL_STORES } from '../src/api/limits.js';
import {
  XTEINK_DEVICE_PROFILE,
  XTEINK_UI_LABEL,
} from '../src/config/xteinkProfile.js';
import {
  COVER_EXPORT_HEIGHT,
  COVER_EXPORT_WIDTH,
  EDITORIAL_COVER_PALETTES,
  computeCenteredCoverCropRect,
  computeEditorialCoverTypography,
  injectCoverIntoEpubBytes,
  wrapCoverTextLines,
} from '../src/lib/bookCoverLayout.js';
import {
  computeLibraryMetrics,
  formatBookCardPageSummary,
} from '../src/lib/libraryMetrics.js';
import {
  EPUB_ENGINE_FOLIATE,
  EPUB_ENGINE_OMNIPRISM,
  EPUB_ENGINE_OPTIONS,
  formatHighlightEngineLabel,
  getAlternateEpubEngineId,
  resolveEffectiveEpubEngine,
} from '../src/lib/readerEngineRegistry.js';
import {
  buildEpubEngineLocator,
  computeIdealFontSizeForWidth,
  computeReadingSpeedWpm,
  computeRemainingReadingTime,
  convertEpubLocatorBetweenEngines,
  estimateCharsPerVirtualPage,
  recalculateEpubPositionFromLocator,
  resolveDisplayedPageNumbers,
} from '../src/lib/readerPosition.js';
import {
  createReadingSessionTracker,
  MIN_SESSION_DURATION_SECONDS,
} from '../src/lib/readerSessionTracker.js';
import {
  buildReaderThemeTokens,
  loadReaderPreferences,
  saveReaderPreferences,
} from '../src/lib/readerThemeTokens.js';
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
  formatHighlightsForExport,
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
  updateBookFileMetadata,
} from '../src/services/bookStorage.js';
import { buildCodiceDatabase } from '../src/services/codiceDatabase.js';
import {
  addWordToVocabularyList,
  buildWiktionaryFallbackUrl,
  clearDictionaryCacheMemoryForTests,
  lookupDictionaryWord,
  parseEnglishDictionaryApiPayload,
  parsePtWiktionaryRestPayload,
  resolveDictionaryLanguage,
} from '../src/services/dictionaryService.js';
import {
  buildSandboxedChapterSrcDoc,
  openEpubDocument,
  sanitizeEpubXhtml,
} from '../src/services/epubEngine.js';
import {
  checkXmlWellFormed,
  inspectZipMimetypeHeader,
  parseOpfStructure,
  validateEpubArchive,
} from '../src/services/epubValidator.js';
import {
  matchKindleBooksToLibrary,
  normalizeClippingsBookTitle,
  parseKindleClippings,
} from '../src/services/kindleClippings.js';
import { mapLocalWorkToCatalogRow } from '../src/services/omniSyncService.js';
import {
  convertPdfToEpub,
  escapeXmlText,
  joinDeHyphenatedLines,
  removeRepeatingHeadersAndFooters,
} from '../src/services/pdfToEpubConverter.js';
import {
  applyEinkGrayscaleContrastToRgba,
  buildXteinkOutputFileName,
  cleanEpubCssForEink,
  detectEpubDrm,
  optimizeEpubForXteink,
} from '../src/services/xteinkOptimizer.js';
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
    assert.equal(RELATIONAL_DB_VERSION, 6);

    const db = await openRelationalDb(mockIdb);
    assert.ok(db);
    db.close();

    // Todas as 5 stores antigas preservadas + 5 stores aditivas (book_files, reading_sessions, dictionary_cache, library_collections, profile_posts)
    assert.equal(mockIdb.getVersion(), 6);
    for (const storeName of [
      RELATIONAL_STORES.works,
      RELATIONAL_STORES.seasonProgress,
      RELATIONAL_STORES.episodeReviews,
      RELATIONAL_STORES.sessionsLog,
      RELATIONAL_STORES.apiCache,
      RELATIONAL_STORES.bookFiles,
      RELATIONAL_STORES.readingSessions,
      RELATIONAL_STORES.dictionaryCache,
      RELATIONAL_STORES.libraryCollections,
      RELATIONAL_STORES.profilePosts,
    ]) {
      assert.ok(
        mockIdb.getStoreNames().includes(storeName),
        `Store esperada ausente após migração v6: ${storeName}`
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

    // Perfil exibe UMA única linha da Biblioteca (aba dedicada em 1º nível em App.jsx)
    const libRowIdx = profileSrc.indexOf('data-testid="profile-library-summary-row"');
    const top4Idx = profileSrc.indexOf('data-testid="collector-top4-showcase"');
    const milestonesIdx = profileSrc.indexOf('data-testid="collector-milestones-shelf"');
    assert.ok(libRowIdx > 0 && top4Idx > libRowIdx && milestonesIdx > top4Idx);
    const appSrc = readText('src/App.jsx');
    assert.match(appSrc, /activeTab === 'library'/);

    // Topo enxuto com botão + Adicionar + Gaveta Ferramentas com os 4 fluxos funcionais
    assert.match(libSrc, /data-testid="library-import-button"/);
    assert.match(libSrc, /data-testid="library-tools-sheet"/);
    assert.match(libSrc, /Converter PDF → EPUB/);
    assert.match(libSrc, /Otimizar EPUB para Xteink/);
    assert.match(libSrc, /Criar \/ Trocar Capa/);
    assert.match(libSrc, /Importar My Clippings\.txt/);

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

describe('OmniPrism v2.7.4 — Fase 5B: Leitor estilo Kindle e OLED', () => {
  beforeEach(() => {
    clearBookStorageMemoryForTests();
    clearRelationalMemoryForTests();
    clearDictionaryCacheMemoryForTests();
  });

  it('8. Tokens de tema: 4 temas sem overlay e OLED permanece EXATAMENTE #000000 com luz quente 60% e brilho 65%', () => {
    const oledBase = buildReaderThemeTokens({ theme: 'oled', warmth: 0, dimmer: 0 });
    const oledWarm = buildReaderThemeTokens({ theme: 'oled', warmth: 60, dimmer: 0 });
    const oledWarmDim = buildReaderThemeTokens({ theme: 'oled', warmth: 60, dimmer: 65 });

    assert.equal(oledBase.background, '#000000');
    assert.equal(oledWarm.background, '#000000');
    assert.equal(oledWarmDim.background, '#000000');
    assert.equal(oledWarmDim.usesOverlay, false);

    // Texto realmente esquenta e escurece no OLED enquanto o fundo continua #000000
    assert.notEqual(oledWarm.text, oledBase.text);
    assert.notEqual(oledWarmDim.text, oledWarm.text);
    const parseHex = (h) => [
      parseInt(h.slice(1, 3), 16),
      parseInt(h.slice(3, 5), 16),
      parseInt(h.slice(5, 7), 16),
    ];
    const [rWarm, , bWarm] = parseHex(oledWarm.text);
    assert.ok(rWarm > bWarm, 'Luz quente 60% deve puxar texto OLED para o âmbar (R > B)');
    const [rDim] = parseHex(oledWarmDim.text);
    assert.ok(rDim < rWarm, 'Brilho interno 65% deve escurecer o texto OLED');

    // Outros 3 temas também funcionam com luz quente e brilho sem overlay
    for (const theme of ['white', 'sepia', 'dark']) {
      const base = buildReaderThemeTokens({ theme, warmth: 0, dimmer: 0 });
      const adjusted = buildReaderThemeTokens({ theme, warmth: 60, dimmer: 50 });
      assert.equal(adjusted.usesOverlay, false);
      assert.notEqual(adjusted.background, base.background);
      assert.notEqual(adjusted.text, base.text);
    }

    // PDF aplica inversão e escala de cinza nos temas escuros
    assert.match(oledBase.pdfCanvasFilter, /grayscale\(1\).*invert\(1\)/);
    assert.match(buildReaderThemeTokens({ theme: 'dark' }).pdfCanvasFilter, /grayscale\(1\).*invert\(1\)/);
    assert.equal(buildReaderThemeTokens({ theme: 'white' }).pdfCanvasFilter.includes('invert(1)'), false);

    // Persistência das preferências do leitor entre livros
    const memMap = new Map();
    const fakeStorage = {
      getItem: (k) => (memMap.has(k) ? memMap.get(k) : null),
      setItem: (k, v) => memMap.set(k, String(v)),
    };
    saveReaderPreferences(
      {
        theme: 'oled',
        warmth: 45,
        dimmer: 30,
        fontSize: 22,
        lineHeight: 1.6,
        marginPreset: 'wide',
        fontFamily: 'opendyslexic',
        readingMode: 'swipe',
        mangaDirection: 'rtl',
      },
      fakeStorage
    );
    const reloaded = loadReaderPreferences(fakeStorage);
    assert.equal(reloaded.theme, 'oled');
    assert.equal(reloaded.warmth, 45);
    assert.equal(reloaded.dimmer, 30);
    assert.equal(reloaded.fontSize, 22);
    assert.equal(reloaded.lineHeight, 1.6);
    assert.equal(reloaded.marginPreset, 'wide');
    assert.equal(reloaded.fontFamily, 'opendyslexic');
  });

  it('9. Posição fiel (locator): mantém posição textual ao mudar fonte/margem, recalcula páginas virtuais, aplica preset 8–12 palavras e mapeia totalPages do catálogo', () => {
    const chapterCharLengths = [8000, 12000, 10000]; // 30.000 chars totais
    const savedLocator = { kind: 'epub', chapterIndex: 1, charOffset: 6000 }; // exatamente 50% do cap. 2 (14k/30k = 46.7%)

    const charsSmallFont = estimateCharsPerVirtualPage({
      viewportWidthPx: 390,
      viewportHeightPx: 700,
      fontSize: 16,
      lineHeight: 1.4,
      marginPreset: 'narrow',
      fontFamily: 'serif',
    });
    const charsLargeFontWideMargin = estimateCharsPerVirtualPage({
      viewportWidthPx: 390,
      viewportHeightPx: 700,
      fontSize: 24,
      lineHeight: 1.7,
      marginPreset: 'wide',
      fontFamily: 'serif',
    });

    const posBefore = recalculateEpubPositionFromLocator({
      chapterCharLengths,
      locator: savedLocator,
      charsPerVirtualPage: charsSmallFont,
    });
    const posAfter = recalculateEpubPositionFromLocator({
      chapterCharLengths,
      locator: savedLocator,
      charsPerVirtualPage: charsLargeFontWideMargin,
    });

    // Mudar fonte e margem aumenta o total de páginas virtuais, mas mantém o locator fiel e o % estável
    assert.ok(posAfter.totalVirtualPages > posBefore.totalVirtualPages);
    assert.deepEqual(posAfter.locator, savedLocator);
    assert.equal(posAfter.progressPct, posBefore.progressPct);
    assert.ok(posAfter.currentVirtualPage > posBefore.currentVirtualPage);

    // Quando vinculado a obra com totalPages no catálogo: página = round(progresso × totalPages)
    const mapped = resolveDisplayedPageNumbers({
      progressPct: posAfter.progressPct,
      currentPage: posAfter.currentVirtualPage,
      totalPages: posAfter.totalVirtualPages,
      catalogTotalPages: 400,
    });
    assert.equal(mapped.usingCatalogPages, true);
    assert.equal(mapped.totalPages, 400);
    assert.equal(mapped.currentPage, Math.round((posAfter.progressPct / 100) * 400));
    assert.equal(mapped.remainingPages, 400 - mapped.currentPage);

    // Preset de 8 a 12 palavras por linha em tela mobile e desktop
    const mobilePreset = computeIdealFontSizeForWidth({
      viewportWidthPx: 390,
      marginPreset: 'medium',
      fontFamily: 'serif',
    });
    assert.ok(mobilePreset.estimatedWordsPerLine >= 7.5 && mobilePreset.estimatedWordsPerLine <= 12.5);
    const desktopPreset = computeIdealFontSizeForWidth({
      viewportWidthPx: 1024,
      marginPreset: 'medium',
      fontFamily: 'serif',
    });
    assert.ok(desktopPreset.estimatedWordsPerLine >= 8 && desktopPreset.estimatedWordsPerLine <= 12);
  });

  it('10. Estimativa de tempo restante: usa 230 WPM até 3 sessões válidas e calcula velocidade real depois', () => {
    const twoSessions = [
      {
        startedAt: '2026-11-28T10:00:00.000Z',
        endedAt: '2026-11-28T10:10:00.000Z',
        pagesRead: 10,
        wordsRead: 3000,
      },
      {
        startedAt: '2026-11-28T11:00:00.000Z',
        endedAt: '2026-11-28T11:10:00.000Z',
        pagesRead: 10,
        wordsRead: 3000,
      },
      // Sessão curta < 20s ignorada
      {
        startedAt: '2026-11-28T12:00:00.000Z',
        endedAt: '2026-11-28T12:00:12.000Z',
        pagesRead: 5,
        wordsRead: 1500,
      },
    ];
    const defaultSpeed = computeReadingSpeedWpm(twoSessions);
    assert.equal(defaultSpeed.wpm, 230);
    assert.equal(defaultSpeed.isDefault, true);
    assert.equal(defaultSpeed.validSessionsCount, 2);

    const threeSessions = [
      ...twoSessions,
      {
        startedAt: '2026-11-29T10:00:00.000Z',
        endedAt: '2026-11-29T10:10:00.000Z',
        pagesRead: 10,
        wordsRead: 3000,
      },
    ];
    const personalSpeed = computeReadingSpeedWpm(threeSessions);
    assert.equal(personalSpeed.isDefault, false);
    assert.equal(personalSpeed.wpm, 300); // 9000 palavras / 30 min

    const timeEst = computeRemainingReadingTime({
      remainingChapterWords: 1500,
      remainingBookWords: 27000,
      wpm: personalSpeed.wpm,
    });
    assert.equal(timeEst.chapterMinutes, 5);
    assert.equal(timeEst.bookMinutes, 90);
    assert.equal(timeEst.chapterLabel, '5 min');
    assert.equal(timeEst.bookLabel, '1h 30 min');
  });

  it('11. Gravador de sessões: ignora sessões < 20 s, pausa ao ocultar e persiste >= 20 s sem duplicar', async () => {
    const persisted = [];
    let clockMs = Date.parse('2026-11-29T20:00:00.000Z');

    // Sessão curta de 6 segundos -> ignorada (< 10 s, contrato Fase 2)!
    const shortTracker = createReadingSessionTracker({
      bookId: 'book-sess-1',
      nowFn: () => clockMs,
      persistSession: async (rec) => {
        persisted.push(rec);
        return { ok: true };
      },
    });
    assert.equal(MIN_SESSION_DURATION_SECONDS, 10);
    shortTracker.recordProgress({ deltaPages: 2, deltaWords: 520 });
    clockMs += 6_000;
    const shortRes = await shortTracker.flush({ forceClose: true });
    assert.equal(shortRes.saved, false);
    assert.equal(shortRes.ignoredTooShort, true);
    assert.equal(persisted.length, 0);

    // Sessão válida: 8 s ativo -> pausa 60 s em background -> +5 s ativo = 13 s ativo (>= 10 s)
    const validTracker = createReadingSessionTracker({
      bookId: 'book-sess-1',
      nowFn: () => clockMs,
      persistSession: async (rec) => {
        persisted.push(rec);
        return { ok: true };
      },
    });
    validTracker.recordProgress({ deltaPages: 3, deltaWords: 780 });
    clockMs += 8_000;
    const midRes = await validTracker.flush();
    assert.equal(midRes.saved, false, 'Aos 8 s ainda está abaixo de 10 s');

    validTracker.pause();
    clockMs += 60_000; // tempo em background não deve contar como leitura ativa
    validTracker.resume();
    clockMs += 5_000; // total ativo = 13 s
    validTracker.recordProgress({ deltaPages: 4, deltaWords: 1040 });

    const savedRes = await validTracker.flush({ forceClose: true });
    assert.equal(savedRes.saved, true);
    assert.equal(savedRes.ignoredTooShort, false);
    assert.equal(Math.round(savedRes.durationSeconds), 13);
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].id, validTracker.id);
    assert.equal(persisted[0].pagesRead, 7);
    assert.equal(persisted[0].wordsRead, 1820);
  });

  it('12. Dicionário offline-first (dictionary_cache): consulta EN e PT, acerta cache offline, trata 404/timeout e salva no vocabulário sem duplicata', async () => {
    const mockIdb = createStatefulMockIdbFactory({ initialVersion: 0 });
    assert.equal(resolveDictionaryLanguage('en-US'), 'en');
    assert.equal(resolveDictionaryLanguage('pt-BR'), 'pt');
    assert.equal(resolveDictionaryLanguage(''), 'pt');

    let fetchCalls = 0;
    const fakeFetch = async (url, { signal } = {}) => {
      fetchCalls += 1;
      if (url.includes('dictionaryapi.dev') && url.endsWith('/solitude')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return [
              {
                word: 'solitude',
                phonetic: '/ˈsɒl.ɪ.tjuːd/',
                meanings: [
                  {
                    partOfSpeech: 'noun',
                    definitions: [{ definition: 'The state or situation of being alone.' }],
                  },
                ],
              },
            ];
          },
        };
      }
      if (url.includes('pt.wiktionary.org') && url.endsWith('/ef%C3%AAmero')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              title: 'efêmero',
              source:
                '={{-pt-}}=\n==Adjetivo==\n# que dura pouco tempo; [[passageiro]], [[transitório]]\n#* Exemplo ignorado.',
            };
          },
        };
      }
      if (url.endsWith('/inexistente')) {
        return { ok: false, status: 404, async json() { return {}; } };
      }
      if (url.endsWith('/lenta')) {
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      return { ok: false, status: 500, async json() { return {}; } };
    };

    // 1. Consulta EN -> salva em dictionary_cache
    const enFirst = await lookupDictionaryWord('Solitude', {
      language: 'en-US',
      fetchImpl: fakeFetch,
      idbFactory: mockIdb,
    });
    assert.equal(enFirst.ok, true);
    assert.equal(enFirst.fromCache, false);
    assert.equal(enFirst.definitions[0].definition, 'The state or situation of being alone.');
    assert.equal(fetchCalls, 1);

    // 2. Segunda consulta offline -> lê de dictionary_cache sem chamar rede!
    const enCached = await lookupDictionaryWord('solitude', {
      language: 'en',
      fetchImpl: null,
      idbFactory: mockIdb,
    });
    assert.equal(enCached.ok, true);
    assert.equal(enCached.fromCache, true);
    assert.equal(enCached.definitions[0].definition, 'The state or situation of being alone.');
    assert.equal(fetchCalls, 1);

    // 3. Consulta PT (Wiktionary REST v1) -> extrai definição limpa sem marcação wiki
    const ptFirst = await lookupDictionaryWord('Efêmero', {
      language: 'pt-BR',
      fetchImpl: fakeFetch,
      idbFactory: mockIdb,
    });
    assert.equal(ptFirst.ok, true);
    assert.equal(ptFirst.definitions[0].partOfSpeech, 'Adjetivo');
    assert.equal(ptFirst.definitions[0].definition, 'que dura pouco tempo; passageiro, transitório');

    // 4. Palavra não encontrada (404) -> mensagem própria em português
    const notFound = await lookupDictionaryWord('inexistente', {
      language: 'pt',
      fetchImpl: fakeFetch,
      idbFactory: mockIdb,
    });
    assert.equal(notFound.ok, false);
    assert.equal(notFound.notFound, true);
    assert.match(notFound.error, /não encontrada/i);

    // 5. Timeout de rede -> aborta e informa sem travar
    const timedOut = await lookupDictionaryWord('lenta', {
      language: 'pt',
      fetchImpl: fakeFetch,
      idbFactory: mockIdb,
      timeoutMs: 600,
    });
    assert.equal(timedOut.ok, false);
    assert.equal(timedOut.timedOut, true);
    assert.match(timedOut.error, /demorou/i);

    // 6. Salvar no vocabulário sem duplicata
    const v1 = addWordToVocabularyList([], {
      word: 'Efêmero',
      definition: ptFirst.definitions[0].definition,
      context: 'O momento foi efêmero.',
    });
    assert.equal(v1.added, true);
    assert.equal(v1.vocabulary.length, 1);

    const vDup = addWordToVocabularyList(v1.vocabulary, {
      word: 'efêmero',
      definition: 'Outra definição',
      context: 'Outro contexto.',
    });
    assert.equal(vDup.added, false);
    assert.equal(vDup.duplicate, true);
    assert.equal(vDup.vocabulary.length, 1);
  });

  it('13. Busca em EPUB de fixture, TOC navegável, sanitização XSS/bloqueio de rede e exportação de destaques', async () => {
    // Testa sanitizador contra XSS, on*, javascript:, iframe, object e URLs remotas
    const dirtyXhtml = `
      <html><body>
        <h1>Capítulo 1</h1>
        <script>window.pwned = true;</script>
        <iframe src="https://evil.example/frame"></iframe>
        <object data="https://evil.example/obj.swf"></object>
        <p onclick="alert(1)" style="background:url(https://evil.example/bg.png); text-align:left;">
          Texto limpo sobre <a href="javascript:alert(2)">alquimia</a> e
          <a href="https://tracker.example/ping">estrela</a>.
        </p>
        <img src="https://evil.example/pixel.gif" onerror="alert(3)" />
        <img src="images/mapa.jpg" alt="Mapa local" />
      </body></html>
    `;
    const clean = sanitizeEpubXhtml(dirtyXhtml);
    assert.equal(/<script/i.test(clean), false);
    assert.equal(/<iframe/i.test(clean), false);
    assert.equal(/<object/i.test(clean), false);
    assert.equal(/\bonclick\s*=|\bonerror\s*=/i.test(clean), false);
    assert.equal(/javascript:/i.test(clean), false);
    assert.equal(/https:\/\/evil\.example|https:\/\/tracker\.example/i.test(clean), false);
    assert.match(clean, /Texto limpo sobre/);
    assert.match(clean, /images\/mapa\.jpg/);

    // Monta EPUB fixture multi-capítulo com nav.xhtml e imagem local
    const JSZip = (await import('jszip')).default;
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="Book/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
    );
    zip.file(
      'Book/content.opf',
      `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>O Labirinto de Papel</dc:title><dc:creator>Autora Teste</dc:creator><dc:language>pt-BR</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/><item id="img1" href="images/mapa.jpg" media-type="image/jpeg"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`
    );
    zip.file(
      'Book/nav.xhtml',
      `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Prólogo das Sombras</a></li><li><a href="ch2.xhtml">A Torre de Obsidiana</a></li></ol></nav></body></html>`
    );
    zip.file(
      'Book/ch1.xhtml',
      `<html><body><h1>Prólogo</h1><script>alert('xss')</script><p>Na biblioteca antiga havia um astrolábio dourado guardado sob sete chaves.</p><img src="images/mapa.jpg" /></body></html>`
    );
    zip.file(
      'Book/ch2.xhtml',
      `<html><body><h1>A Torre</h1><p>Quando o astrolábio girou, o mapa revelou a passagem secreta no norte.</p></body></html>`
    );
    zip.file('Book/images/mapa.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));

    const epubBytes = await zip.generateAsync({ type: 'uint8array' });
    const doc = await openEpubDocument(epubBytes);

    assert.equal(doc.chapterCount, 2);
    assert.equal(doc.toc.length, 2);
    assert.equal(doc.toc[0].label, 'Prólogo das Sombras');
    assert.equal(doc.toc[1].label, 'A Torre de Obsidiana');

    const ch1 = await doc.loadChapter(0);
    assert.equal(/<script/i.test(ch1.sanitizedHtml), false);
    assert.match(ch1.sanitizedHtml, /data:image\/jpeg;base64,/);

    // Busca em todos os capítulos (case/acento-insensível) com trecho e salto
    const results = await doc.searchBook('astrolabio');
    assert.equal(results.length, 2);
    assert.equal(results[0].chapterIndex, 0);
    assert.equal(results[0].chapterTitle, 'Prólogo das Sombras');
    assert.ok(results[0].charOffset > 0);
    assert.match(results[0].snippet, /astrolábio dourado/i);
    assert.equal(results[1].chapterIndex, 1);
    assert.equal(results[1].chapterTitle, 'A Torre de Obsidiana');

    // srcDoc inclui CSP bloqueando rede e usa cor direta sem overlay
    const oledTokens = buildReaderThemeTokens({ theme: 'oled', warmth: 40, dimmer: 20 });
    const srcDoc = buildSandboxedChapterSrcDoc({
      sanitizedHtml: ch1.sanitizedHtml,
      themeTokens: oledTokens,
      readingMode: 'swipe',
    });
    assert.match(srcDoc, /Content-Security-Policy" content="default-src 'none'/);
    assert.match(srcDoc, /background: #000000/);

    // Exportação de destaques (leitor + Kindle + notas)
    const exported = formatHighlightsForExport({
      title: 'O Labirinto de Papel',
      author: 'Autora Teste',
      highlights: [
        {
          type: 'highlight',
          text: 'Havia um astrolábio dourado.',
          note: 'Objeto central da trama.',
          page: 14,
          style: 'amber',
          source: 'reader',
        },
        {
          type: 'highlight',
          text: 'O mapa revelou a passagem.',
          location: '812-820',
          source: 'kindle',
        },
      ],
    });
    assert.match(exported, /# O Labirinto de Papel/);
    assert.match(exported, /Pág\. 14/);
    assert.match(exported, /Objeto central da trama\./);
    assert.match(exported, /Pos\. 812-820 · Kindle/);
  });

  it('14. Integridade da arquitetura 5B: iframe sandbox sem allow-scripts, carregamento dinâmico de EinkReaderModal/OpenDyslexic e CSP atualizada', () => {
    const libSrc = readText('src/components/MyLibrarySection.jsx');
    const readerSrc = readText('src/components/EinkReaderModal.jsx');
    const headersSrc = readText('public/_headers');

    // EinkReaderModal e OpenDyslexic entram somente via import() dinâmico
    assert.match(libSrc, /lazy\(\(\) =>\s*import\(['"]\.\/EinkReaderModal\.jsx['"]\)/);
    assert.equal(/^import\s+.*opendyslexic/im.test(readerSrc), false);
    assert.match(readerSrc, /import\(['"]\.\.\/lib\/loadOpenDyslexicFont\.js['"]\)/);

    // Iframe sandbox estritamente SEM allow-scripts
    assert.match(readerSrc, /sandbox="allow-same-origin"/);
    assert.equal(readerSrc.includes('allow-scripts'), false);

    // Busca oculta no CBZ, vibração opcional protegida e zero violações Fase 3/4
    assert.match(readerSrc, /book\?\.format !== 'cbz'/);
    assert.match(readerSrc, /typeof navigator\.vibrate === 'function'/);
    assert.match(readerSrc, /prefers-reduced-motion/);
    assert.equal(/type\s*=\s*["']number["']/.test(readerSrc), false);
    assert.equal(/<table\b/i.test(readerSrc), false);
    assert.equal(/dangerouslySetInnerHTML/.test(readerSrc), false);
    assert.equal(/bg-gradient-|linear-gradient|radial-gradient/.test(readerSrc), false);

    // CSP inclui as duas APIs de dicionário verificadas com CORS
    assert.match(headersSrc, /https:\/\/api\.dictionaryapi\.dev/);
    assert.match(headersSrc, /https:\/\/pt\.wiktionary\.org/);
  });
});

describe('OmniPrism v2.7.4 — Fase 5B.1: Seleção de motor de leitura EPUB (Padrão OmniPrism vs Compatível foliate-js)', () => {
  beforeEach(() => {
    clearBookStorageMemoryForTests();
    clearRelationalMemoryForTests();
  });

  it('15. Escolha de motor global e por livro persiste e respeita prioridade (por livro > padrão global)', async () => {
    const memMap = new Map();
    const fakeStorage = {
      getItem: (k) => (memMap.has(k) ? memMap.get(k) : null),
      setItem: (k, v) => memMap.set(k, String(v)),
    };

    // Padrão inicial é Padrão OmniPrism
    const initialPrefs = loadReaderPreferences(fakeStorage);
    assert.equal(initialPrefs.epubEngine, EPUB_ENGINE_OMNIPRISM);
    assert.equal(EPUB_ENGINE_OPTIONS.length, 2);

    // Salva motor padrão global = foliate-js
    saveReaderPreferences({ ...initialPrefs, epubEngine: EPUB_ENGINE_FOLIATE }, fakeStorage);
    const reloadedPrefs = loadReaderPreferences(fakeStorage);
    assert.equal(reloadedPrefs.epubEngine, EPUB_ENGINE_FOLIATE);

    // Persiste livro sem escolha própria -> segue padrão global (`foliate`)
    const mockIdb = createStatefulMockIdbFactory({ initialVersion: 0 });
    const bytes = new TextEncoder().encode('epub-engine-persist-test');
    const saved = await saveImportedBookFile(
      {
        title: 'Ulisses',
        author: 'James Joyce',
        format: 'epub',
        size: bytes.byteLength,
        blob: bytes,
      },
      { idbFactory: mockIdb }
    );
    assert.equal(saved.ok, true);
    assert.equal(saved.book.preferredEngine, null);

    const effGlobal = resolveEffectiveEpubEngine(saved.book, reloadedPrefs);
    assert.equal(effGlobal.engineId, EPUB_ENGINE_FOLIATE);
    assert.equal(effGlobal.source, 'global');

    // Escolhe motor exclusivo por livro (`omniprism`) -> persiste no IndexedDB e vence o global
    const updated = await updateBookFileMetadata(
      saved.book.id,
      { preferredEngine: EPUB_ENGINE_OMNIPRISM },
      { idbFactory: mockIdb }
    );
    assert.equal(updated.ok, true);
    const fetched = await getBookFileById(saved.book.id, { idbFactory: mockIdb });
    assert.equal(fetched.preferredEngine, EPUB_ENGINE_OMNIPRISM);

    const effBook = resolveEffectiveEpubEngine(fetched, reloadedPrefs);
    assert.equal(effBook.engineId, EPUB_ENGINE_OMNIPRISM);
    assert.equal(effBook.source, 'book');

    // Backup preserva `preferredEngine` sem blob
    const stripped = stripBookFileForBackup(fetched);
    assert.equal(stripped.preferredEngine, EPUB_ENGINE_OMNIPRISM);
    assert.equal('blob' in stripped, false);
  });

  it('16. Conversão de posição entre motores (offset <-> CFI) usa capítulo + porcentagem com aviso "posição aproximada"', async () => {
    const foliateMod = await import('../src/services/epubFoliateEngine.js');
    const chapterCharLengths = [4000, 8000, 8000]; // total 20.000 chars

    // Posição no motor Padrão OmniPrism: capítulo 1, 50% do capítulo (charOffset 4000 -> 40% do livro)
    const omniLocator = buildEpubEngineLocator({
      engine: EPUB_ENGINE_OMNIPRISM,
      chapterIndex: 1,
      charOffset: 4000,
      chapterCharLengths,
    });
    assert.equal(omniLocator.engine, EPUB_ENGINE_OMNIPRISM);
    assert.equal(omniLocator.locatorType, 'offset');
    assert.equal(omniLocator.progressPct, 40);

    // Converte Padrão -> foliate-js (CFI real)
    const toFoliate = convertEpubLocatorBetweenEngines({
      locator: omniLocator,
      targetEngine: EPUB_ENGINE_FOLIATE,
      chapterCharLengths,
      bookProgressPct: omniLocator.progressPct,
    });
    assert.equal(toFoliate.approximate, true);
    assert.match(toFoliate.notice, /posição aproximada/i);
    assert.equal(toFoliate.locator.engine, EPUB_ENGINE_FOLIATE);
    assert.equal(toFoliate.locator.locatorType, 'cfi');
    assert.equal(toFoliate.locator.chapterIndex, 1);
    assert.equal(toFoliate.locator.charOffset, 4000);
    assert.equal(toFoliate.locator.progressPct, 40);
    assert.match(toFoliate.locator.cfi, /^epubcfi\(/);

    // Valida geração e parse real do CFI pelo pacote foliate-js/epubcfi.js
    const builtCfi = await foliateMod.buildFoliateCfi(1, 4000);
    assert.match(builtCfi, /^epubcfi\(\/6\/4!\/4\/2:4000\)$/);
    const parsedCfi = await foliateMod.parseFoliateCfi(builtCfi);
    assert.equal(parsedCfi.validCfi, true);
    assert.equal(parsedCfi.chapterIndex, 1);
    assert.equal(parsedCfi.charOffset, 4000);

    // Converte foliate-js -> Padrão OmniPrism (mesmo quando contagem de capítulos difere -> usa progressPct)
    const toOmni = convertEpubLocatorBetweenEngines({
      locator: {
        ...toFoliate.locator,
        chapterIndex: 99, // fora da faixa no novo motor -> cai no progressPct comum (40%)
      },
      targetEngine: EPUB_ENGINE_OMNIPRISM,
      chapterCharLengths,
      bookProgressPct: 40,
    });
    assert.equal(toOmni.approximate, true);
    assert.match(toOmni.notice, /posição aproximada/i);
    assert.equal(toOmni.locator.engine, EPUB_ENGINE_OMNIPRISM);
    assert.equal(toOmni.locator.locatorType, 'offset');
    assert.equal(toOmni.locator.chapterIndex, 1); // 40% de 20000 = 8000 -> cap 1 offset 4000
    assert.equal(toOmni.locator.charOffset, 4000);

    // Reabrir no MESMO motor não marca como aproximado
    const sameEngine = convertEpubLocatorBetweenEngines({
      locator: omniLocator,
      targetEngine: EPUB_ENGINE_OMNIPRISM,
      chapterCharLengths,
    });
    assert.equal(sameEngine.approximate, false);
    assert.equal(sameEngine.notice, '');
  });

  it('17. Destaques e marcadores guardam o motor de origem, nunca somem ao trocar e todos saem na exportação .md', async () => {
    const mockIdb = createStatefulMockIdbFactory({ initialVersion: 0 });
    const bytes = new TextEncoder().encode('epub-highlights-cross-engine');

    const saved = await saveImportedBookFile(
      {
        title: 'A Montanha Mágica',
        author: 'Thomas Mann',
        format: 'epub',
        size: bytes.byteLength,
        blob: bytes,
        preferredEngine: EPUB_ENGINE_OMNIPRISM,
        highlights: [
          {
            id: 'hl-omni',
            type: 'highlight',
            text: 'O tempo não tem realidade fora da percepção.',
            page: 30,
            style: 'amber',
            source: 'reader',
            engine: EPUB_ENGINE_OMNIPRISM,
          },
          {
            id: 'hl-kindle',
            type: 'highlight',
            text: 'Trecho importado do Kindle.',
            location: '420-430',
            source: 'kindle',
          },
        ],
        bookmarks: [
          {
            id: 'bm-omni',
            page: 30,
            engine: EPUB_ENGINE_OMNIPRISM,
            label: 'Cap. 2 · Pág. 30',
          },
        ],
      },
      { idbFactory: mockIdb }
    );
    assert.equal(saved.ok, true);

    // Troca o livro para foliate-js e adiciona um destaque e um marcador criados no novo motor
    const switched = await updateBookFileMetadata(
      saved.book.id,
      {
        preferredEngine: EPUB_ENGINE_FOLIATE,
        highlights: [
          ...saved.book.highlights,
          {
            id: 'hl-foliate',
            type: 'highlight',
            text: 'Settembrini discursava sobre o progresso.',
            page: 48,
            style: 'sage',
            source: 'reader',
            engine: EPUB_ENGINE_FOLIATE,
          },
        ],
        bookmarks: [
          ...saved.book.bookmarks,
          {
            id: 'bm-foliate',
            page: 48,
            engine: EPUB_ENGINE_FOLIATE,
            label: 'Cap. 3 · Pág. 48',
          },
        ],
      },
      { idbFactory: mockIdb }
    );
    assert.equal(switched.ok, true);

    // Volta para o Padrão OmniPrism -> todos os 3 destaques e 2 marcadores continuam intactos
    await updateBookFileMetadata(
      saved.book.id,
      { preferredEngine: EPUB_ENGINE_OMNIPRISM },
      { idbFactory: mockIdb }
    );
    const reloaded = await getBookFileById(saved.book.id, { idbFactory: mockIdb });
    assert.equal(reloaded.highlights.length, 3);
    assert.equal(reloaded.bookmarks.length, 2);

    const hlOmni = reloaded.highlights.find((h) => h.id === 'hl-omni');
    const hlFoliate = reloaded.highlights.find((h) => h.id === 'hl-foliate');
    const hlKindle = reloaded.highlights.find((h) => h.id === 'hl-kindle');
    assert.equal(formatHighlightEngineLabel(hlOmni), 'Padrão OmniPrism');
    assert.equal(formatHighlightEngineLabel(hlFoliate), 'foliate-js');
    assert.equal(formatHighlightEngineLabel(hlKindle), 'Kindle');

    // Exportação .md inclui TODOS os destaques com a marca do motor/origem
    const md = formatHighlightsForExport(reloaded);
    assert.match(md, /O tempo não tem realidade fora da percepção\./);
    assert.match(md, /Settembrini discursava sobre o progresso\./);
    assert.match(md, /Trecho importado do Kindle\./);
    assert.match(md, /Padrão OmniPrism/);
    assert.match(md, /foliate-js/);
    assert.match(md, /Kindle/);
  });

  it('18. Sanitização, bloqueio de rede, CSP e fallback funcionam nos DOIS motores (Padrão OmniPrism e Compatível foliate-js)', async () => {
    const JSZip = (await import('jszip')).default;
    const foliateMod = await import('../src/services/epubFoliateEngine.js');

    // EPUB malicioso com XSS, on*, javascript:, iframe, object e URLs remotas
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0"?><package xmlns="http://www.idpf.org/opf/2007" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Teste Segurança Dual</dc:title><dc:creator>Autor</dc:creator><dc:language>pt-BR</dc:language></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`
    );
    zip.file(
      'OEBPS/ch1.xhtml',
      `<html><body><script>alert('xss')</script><iframe src="https://evil.test/f"></iframe><object data="https://evil.test/o"></object><p onclick="steal()">Parágrafo seguro com <a href="javascript:evil()">link</a></p><img src="https://evil.test/p.png" onerror="bad()"/></body></html>`
    );
    const epubBytes = await zip.generateAsync({ type: 'uint8array' });

    const oledTokens = buildReaderThemeTokens({ theme: 'oled', warmth: 30, dimmer: 20 });

    // Valida OS DOIS motores sobre o mesmo EPUB malicioso
    const omniDoc = await openEpubDocument(epubBytes);
    const foliateDoc = await foliateMod.openFoliateEpubDocument(epubBytes);
    assert.equal(omniDoc.engineId, EPUB_ENGINE_OMNIPRISM);
    assert.equal(foliateDoc.engineId, EPUB_ENGINE_FOLIATE);
    assert.equal(omniDoc.hasNativeToc, false, 'EPUB sem nav/ncx sinaliza sumário ausente para fallback');
    assert.equal(foliateDoc.hasNativeToc, false);

    for (const doc of [omniDoc, foliateDoc]) {
      const ch = await doc.loadChapter(0);
      assert.equal(/<script/i.test(ch.sanitizedHtml), false);
      assert.equal(/<iframe/i.test(ch.sanitizedHtml), false);
      assert.equal(/<object/i.test(ch.sanitizedHtml), false);
      assert.equal(/\bonclick\s*=|\bonerror\s*=/i.test(ch.sanitizedHtml), false);
      assert.equal(/javascript:/i.test(ch.sanitizedHtml), false);
      assert.equal(/https:\/\/evil\.test/i.test(ch.sanitizedHtml), false);
      assert.match(ch.sanitizedHtml, /Parágrafo seguro/);

      const srcDoc = buildSandboxedChapterSrcDoc({
        sanitizedHtml: ch.sanitizedHtml,
        themeTokens: oledTokens,
        readingMode: 'swipe',
      });
      assert.match(srcDoc, /Content-Security-Policy" content="default-src 'none'/);
      assert.match(srcDoc, /background: #000000/);

      const hits = await doc.searchBook('seguro');
      assert.equal(hits.length, 1);
      doc.destroy?.();
    }

    // Fallback alterna corretamente entre motores quando o primeiro falha
    assert.equal(getAlternateEpubEngineId(EPUB_ENGINE_OMNIPRISM), EPUB_ENGINE_FOLIATE);
    assert.equal(getAlternateEpubEngineId(EPUB_ENGINE_FOLIATE), EPUB_ENGINE_OMNIPRISM);

    let failedWithPrimary = false;
    const simulatedCorrupted = new TextEncoder().encode('nao-e-epub');
    try {
      await openEpubDocument(simulatedCorrupted);
    } catch {
      failedWithPrimary = true;
    }
    assert.equal(failedWithPrimary, true);

    // Contrato de UI e carregamento dinâmico fora do bundle inicial e fora do precache Workbox
    const readerSrc = readText('src/components/EinkReaderModal.jsx');
    const libSrc = readText('src/components/MyLibrarySection.jsx');
    const viteSrc = readText('vite.config.js');

    // foliate-js somente via import() dinâmico, nunca import estático no leitor ou biblioteca
    assert.equal(/^import\s+.*foliate/im.test(readerSrc), false);
    assert.equal(/^import\s+.*foliate/im.test(libSrc), false);
    assert.match(readerSrc, /import\(['"]\.\.\/services\/epubFoliateEngine\.js['"]\)/);

    // Fora do precache do Workbox
    assert.match(viteSrc, /vendor-foliate/);
    assert.match(viteSrc, /epubFoliateEngine/);

    // Motor global na gaveta compartilhada (LibraryReadingSettingsContent), por livro nos detalhes e linha informativa + fallback de erro no leitor
    const sharedSettingsSrc = readText('src/components/LibraryReadingSettingsContent.jsx');
    assert.match(readerSrc, /data-testid="reader-current-engine-line"/);
    assert.match(readerSrc, /Motor atual/);
    assert.equal(readerSrc.includes('reader-engine-card-'), false);
    assert.match(readerSrc, /Este livro não abriu bem\./);
    assert.match(readerSrc, /Tentar com o outro motor/);
    assert.match(readerSrc, /sandbox="allow-same-origin"/);
    assert.equal(readerSrc.includes('allow-scripts'), false);
    assert.match(sharedSettingsSrc, /library-global-engine-selector/);
    assert.match(sharedSettingsSrc, /library-engine-card-/);
    assert.match(libSrc, /<LibrarySettingsSheetContent/);
  });

  it('19. Verificação 1 — Parser do Wikcionário PT e DictionaryAPI.dev com fixtures reais (sem wikitext/HTML e fallback Abrir no Wiktionary)', () => {
    // Fixtures capturadas diretamente de https://pt.wiktionary.org/w/rest.php/v1/page/{palavra}
    const realLivro = {
      title: 'livro',
      source: [
        '={{-pt-}}=',
        '==Substantivo==',
        '{{flex.pt|ms=livro|mp=livros}}',
        '{{paroxítona|li|vro}}, {{gramática|m}}',
        '# objeto feito de várias [[folha]]s de [[papel]], organizadas em ordem e contendo um [[texto]]',
        "#* ''Com verba pública, '''livro''' técnico ainda é restrito.'' {{OESP|2008|abril|08}}",
        '# {{escopo|pt|Veterinária}} a terceira divisão do [[estômago]] dos [[ruminante]]s<ref>Nota interna</ref>',
      ].join('\n'),
    };
    const parsedLivro = parsePtWiktionaryRestPayload(realLivro, 'livro');
    assert.ok(parsedLivro && parsedLivro.definitions.length === 2);
    assert.equal(
      parsedLivro.definitions[0].definition,
      'objeto feito de várias folhas de papel, organizadas em ordem e contendo um texto'
    );
    assert.equal(
      parsedLivro.definitions[1].definition,
      '(Veterinária) a terceira divisão do estômago dos ruminantes'
    );
    for (const d of parsedLivro.definitions) {
      assert.equal(/\{\{|\}\}|\[\[|\]\]|'''|<[^>]+>|^#/.test(d.definition), false);
    }

    // Fixture real com `==Substantivo<sup>1</sup>==` (como em "computador" e "brasil")
    const realComputador = {
      title: 'computador',
      source: [
        '={{-pt-}}=',
        '==Substantivo<sup>1</sup>==',
        '# {{escopo|pt|Informática}} aparelho eletrônico capaz de calcular e realizar manipulações ordenadas de dados',
      ].join('\n'),
    };
    const parsedComp = parsePtWiktionaryRestPayload(realComputador, 'computador');
    assert.equal(parsedComp.definitions[0].partOfSpeech, 'Substantivo');
    assert.equal(parsedComp.definitions[0].partOfSpeech.includes('<sup'), false);

    // Fixture real de página existente em outro idioma sem `={{-pt-}}=` (como "the" no pt.wiktionary)
    const onlyEnglishOnPtWiki = {
      title: 'the',
      source: [
        '={{-en-}}=',
        '==Artigo==',
        '# o (artigo definido masculino singular)',
      ].join('\n'),
    };
    assert.equal(parsePtWiktionaryRestPayload(onlyEnglishOnPtWiki, 'the'), null);

    // Fixture real da DictionaryAPI.dev ("ubiquitous")
    const realEn = parseEnglishDictionaryApiPayload(
      [
        {
          word: 'ubiquitous',
          phonetics: [{ text: '/juːˈbɪk.wə.təs/' }],
          meanings: [
            {
              partOfSpeech: 'adjective',
              definitions: [
                {
                  definition: 'Being everywhere at once: omnipresent.',
                  example: 'To Hindus, Jews, Christians, and Muslims, God is ubiquitous.',
                },
              ],
            },
          ],
        },
      ],
      'ubiquitous'
    );
    assert.equal(realEn.phonetic, '/juːˈbɪk.wə.təs/');
    assert.equal(realEn.definitions[0].definition, 'Being everywhere at once: omnipresent.');

    // Fallback seguro: URL do Wiktionary + botão "Abrir no Wiktionary" no leitor
    assert.equal(buildWiktionaryFallbackUrl('Ubíquo', 'pt'), 'https://pt.wiktionary.org/wiki/ub%C3%ADquo');
    assert.equal(buildWiktionaryFallbackUrl('Ephemeral', 'en'), 'https://en.wiktionary.org/wiki/ephemeral');
    const readerSrc = readText('src/components/EinkReaderModal.jsx');
    assert.match(readerSrc, /Abrir no Wiktionary/);
  });
});

// =============================================================================
// Helper para gerar PDF 1.4 válido em memória (para fixtures reais da Fase 5C)
// =============================================================================

function escapePdfLiteralString(str = '') {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildMinimalRealPdfBytes(pagesCommands = []) {
  const pageCount = pagesCommands.length;
  const objects = [];
  // Obj 1: Catalog
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  // Obj 2: Pages
  const kidsRefs = [];
  for (let i = 0; i < pageCount; i += 1) {
    kidsRefs.push(`${4 + i * 2} 0 R`);
  }
  objects.push(
    `2 0 obj\n<< /Type /Pages /Count ${pageCount} /Kids [ ${kidsRefs.join(' ')} ] >>\nendobj\n`
  );
  // Obj 3: Standard Helvetica Font
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  );

  for (let i = 0; i < pageCount; i += 1) {
    const pageObjId = 4 + i * 2;
    const contentObjId = 5 + i * 2;
    const streamBody = pagesCommands[i] || '';
    const streamLen = Buffer.byteLength(streamBody, 'latin1');
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 612 792 ] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamBody}\nendstream\nendobj\n`
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefStart = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

function pdfTextOp(x, y, fontSize, text) {
  return `BT /F1 ${fontSize} Tf 1 0 0 1 ${x} ${y} Tm (${escapePdfLiteralString(text)}) Tj ET`;
}

describe('OmniPrism v2.7.4 — Fase 5C: Conversor PDF->EPUB, Otimizador Xteink e Criador de Capas', () => {
  it('20. Conversor PDF -> EPUB 3 com PDF fixture real: estrutura válida, escape XML, deshifenização, remoção de cabeçalho/rodapé e detecção de PDF escaneado', async () => {
    // 1. PDF textual real de 3 páginas com cabeçalho/rodapé repetidos, heading > 1.2x, hifenização e caracteres &, <, >
    const page1 = [
      pdfTextOp(72, 760, 10, 'CABECALHO REPETIDO DO LIVRO'),
      pdfTextOp(72, 680, 22, 'Capitulo 1: A Chegada'),
      pdfTextOp(72, 620, 12, 'Era uma noite de vento & chuva com simbolos <seguros> na estra-'),
      pdfTextOp(72, 604, 12, 'da principal da pequena cidade do interior.'),
      pdfTextOp(72, 560, 12, 'O segundo paragrafo inicia depois de um espaco vertical maior.'),
      pdfTextOp(290, 36, 10, '1'),
    ].join('\n');
    const page2 = [
      pdfTextOp(72, 760, 10, 'CABECALHO REPETIDO DO LIVRO'),
      pdfTextOp(72, 680, 12, 'Na manha seguinte o viajante anotou todos os detalhes no caderno.'),
      pdfTextOp(72, 664, 12, 'Nenhum detalhe importante foi deixado de fora do relato oficial.'),
      pdfTextOp(290, 36, 10, '2'),
    ].join('\n');
    const page3 = [
      pdfTextOp(72, 760, 10, 'CABECALHO REPETIDO DO LIVRO'),
      pdfTextOp(72, 680, 22, 'Capitulo 2: A Partida'),
      pdfTextOp(72, 620, 12, 'Antes do amanhecer o trem partiu rumo ao norte com todos a bordo.'),
      pdfTextOp(290, 36, 10, '3'),
    ].join('\n');

    const textPdfBytes = buildMinimalRealPdfBytes([page1, page2, page3]);
    const progressEvents = [];

    const conv = await convertPdfToEpub(textPdfBytes, {
      fileName: 'viagem_teste.pdf',
      title: 'Viagem & Teste <2026>',
      author: 'Autor Teste',
      language: 'pt-BR',
      onProgress: (ev) => progressEvents.push(ev),
    });

    assert.equal(conv.ok, true);
    assert.equal(conv.scannedPdf, false);
    assert.equal(conv.pageCount, 3);
    assert.equal(conv.chapterCount, 2, 'Deve detectar 2 capítulos pela heurística de fonte > 1.2x');
    assert.ok(conv.removedHeadersFootersCount >= 3, 'Deve remover cabeçalhos e números de página repetidos');
    assert.ok(progressEvents.some((e) => e.processedPages === 3 && e.totalPages === 3));
    assert.equal(conv.validation.ok, true);
    assert.equal(conv.validation.summary.mimetypeStoreFirst, true);
    assert.equal(conv.validation.summary.hasNav, true);

    // Abre o EPUB gerado com o leitor do OmniPrism para provar interoperabilidade + escape + deshifenização
    const opened = await openEpubDocument(conv.bytes);
    assert.equal(opened.chapterCount, 2);
    const ch1 = await opened.loadChapter(0);
    assert.match(ch1.plainText, /estrada principal/);
    assert.match(ch1.plainText, /vento & chuva/);
    assert.match(ch1.plainText, /<seguros>/);
    assert.equal(ch1.plainText.includes('CABECALHO REPETIDO DO LIVRO'), false);

    // Verifica funções puras de escape, deshifenização e cabeçalhos
    assert.equal(escapeXmlText('A & B < C > "D"\u0007'), 'A &amp; B &lt; C &gt; &quot;D&quot;');
    assert.equal(joinDeHyphenatedLines('extraor-', 'dinario'), 'extraordinario');
    const hf = removeRepeatingHeadersAndFooters([
      [{ text: 'Topo Fixo', y: 760, yNorm: 0.05, fontSize: 10 }, { text: 'Corpo A', y: 500, yNorm: 0.4, fontSize: 12 }],
      [{ text: 'Topo Fixo', y: 760, yNorm: 0.05, fontSize: 10 }, { text: 'Corpo B', y: 500, yNorm: 0.4, fontSize: 12 }],
    ]);
    assert.equal(hf.removedCount, 2);
    assert.equal(hf.cleanedPages[0].length, 1);

    // 2. PDF escaneado (sem camada de texto): aviso claro e ZERO EPUB gerado
    const scannedPdfBytes = buildMinimalRealPdfBytes(['q 1 0 0 1 0 0 cm Q', 'q 1 0 0 1 0 0 cm Q']);
    const scannedRes = await convertPdfToEpub(scannedPdfBytes, {
      fileName: 'livro_escaneado.pdf',
    });
    assert.equal(scannedRes.ok, false);
    assert.equal(scannedRes.scannedPdf, true);
    assert.equal(scannedRes.bytes, undefined, 'Nenhum EPUB vazio deve ser gerado');
    assert.match(scannedRes.error, /escaneado/i);
  });

  it('21. Validador de EPUB: aprova EPUB 3 válido e rejeita mimetype DEFLATE, spine órfã, XML mal formado e scripts', async () => {
    const JSZip = (await import('jszip')).default;

    // 1. Rejeita mimetype comprimido em DEFLATE
    const badMimeZip = new JSZip();
    badMimeZip.file('mimetype', 'application/epub+zip', { compression: 'DEFLATE' });
    badMimeZip.file(
      'META-INF/container.xml',
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    );
    badMimeZip.file(
      'OEBPS/content.opf',
      '<?xml version="1.0"?><package xmlns="http://www.idpf.org/opf/2007" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier>id-1</dc:identifier><dc:title>T</dc:title><dc:language>pt</dc:language><meta property="dcterms:modified">2026-11-29T00:00:00Z</meta></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="inexistente"/></spine></package>'
    );
    badMimeZip.file(
      'OEBPS/c1.xhtml',
      '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><script>evil()</script><p>Oi</p></body></html>'
    );
    const badBytes = await badMimeZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const mimeCheck = inspectZipMimetypeHeader(badBytes);
    assert.equal(mimeCheck.ok, false);

    const validation = await validateEpubArchive(badBytes, { requireEpub3: true });
    assert.equal(validation.ok, false);
    assert.ok(validation.errors.some((e) => /STORE/i.test(e)));
    assert.ok(validation.errors.some((e) => /inexistente/i.test(e)));
    assert.ok(validation.errors.some((e) => /<script>/i.test(e)));

    // 2. XML mal formado é rejeitado
    assert.equal(checkXmlWellFormed('<html><body><p>Aberto</body></html>').ok, false);
    assert.equal(checkXmlWellFormed('<html><body><p>A & B</p></body></html>').ok, false);
    assert.equal(checkXmlWellFormed('<html><body><p>A &amp; B</p></body></html>').ok, true);
  });

  it('22. Otimizador Xteink: limpa CSS, remove fontes/manifest, preserva SVG, atualiza refs, normaliza metadados, recusa DRM e mantém original intocado', async () => {
    const JSZip = (await import('jszip')).default;

    // Cria EPUB rico com fonte embutida, CSS poluído, imagem PNG, imagem SVG, título/autor não-NFC e script malicioso
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file(
      'META-INF/container.xml',
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    );
    // Ofuscação apenas de fonte (NÃO é DRM!) deve ser permitida e removida ao retirar fontes
    zip.file(
      'META-INF/encryption.xml',
      '<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/><enc:CipherData><enc:CipherReference URI="OPS/fonts/custom.ttf"/></enc:CipherData></enc:EncryptedData></encryption>'
    );
    zip.file(
      'OPS/book.opf',
      `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier>urn:uuid:xteink-test-1</dc:identifier>
    <dc:title>  Cafe\u0301 na Estrada  </dc:title>
    <dc:creator>   </dc:creator>
    <dc:language>pt-BR</dc:language>
    <meta property="dcterms:modified">2026-11-29T00:00:00Z</meta>
    <meta name="cover" content="cov1" />
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
    <item id="css1" href="styles/main.css" media-type="text/css" />
    <item id="f1" href="fonts/custom.ttf" media-type="font/ttf" />
    <item id="cov1" href="img/cover.png" media-type="image/png" />
    <item id="fig1" href="img/diagram.svg" media-type="image/svg+xml" />
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml" />
  </manifest>
  <spine><itemref idref="c1" /></spine>
</package>`
    );
    zip.file(
      'OPS/nav.xhtml',
      '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">Cap 1</a></li></ol></nav></body></html>'
    );
    zip.file(
      'OPS/styles/main.css',
      `
      @import url("https://evil.test/a.css");
      @font-face { font-family: "Custom"; src: url("../fonts/custom.ttf"); }
      body { color: #ff00ff; background-color: yellow; font-family: "Custom"; text-align: justify; }
      em { font-style: italic; color: red; }
      strong { font-weight: 700; position: fixed; }
      h1 { font-size: 1.8em; margin-top: 1em; background: url("../img/cover.png"); }
      img { max-width: 90%; height: auto; box-shadow: 0 0 20px red; }
      `
    );
    zip.file('OPS/fonts/custom.ttf', new Uint8Array(2048).fill(0x41));
    zip.file('OPS/img/cover.png', new Uint8Array(4096).fill(0x89));
    zip.file(
      'OPS/img/diagram.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40"/></svg>'
    );
    zip.file(
      'OPS/text/ch1.xhtml',
      '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><script>bad()</script><p>Foto:</p><img src="../img/cover.png" alt="Capa"/><img src="../img/diagram.svg" alt="SVG"/></body></html>'
    );

    const originalBytes = await zip.generateAsync({ type: 'uint8array' });
    const originalSnapshot = originalBytes.slice();

    // Injeta processador determinístico de imagem (Canvas não existe em Node puro)
    const fakeJpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    const res = await optimizeEpubForXteink(originalBytes, {
      fileName: 'O Guia de Teste.epub',
      imageProcessor: async () => ({
        processed: true,
        bytes: fakeJpegBytes,
        mimeType: 'image/jpeg',
        width: 480,
        height: 720,
      }),
    });

    assert.equal(res.ok, true);
    assert.equal(res.fileName, 'O Guia de Teste.xteink.epub');
    assert.equal(buildXteinkOutputFileName('livro.xteink.epub'), 'livro.xteink.epub');
    assert.equal(res.validation.ok, true);
    assert.equal(res.report.removedFontsCount, 1);
    assert.equal(res.report.removedFontFaceBlocksCount, 1);
    assert.equal(res.report.cleanedCssFilesCount, 1);
    assert.equal(res.report.processedImagesCount, 1);
    assert.equal(res.report.keptSvgCount, 1);
    assert.ok(res.report.optimizedBytes < res.report.originalBytes);

    // Original 100% intocado byte a byte
    assert.deepEqual(originalBytes, originalSnapshot);

    // Inspeciona o ZIP otimizado gerado
    const outZip = await JSZip.loadAsync(res.bytes);
    assert.equal(outZip.file('OPS/fonts/custom.ttf'), null, 'Fonte deve ser removida');
    assert.equal(outZip.file('META-INF/encryption.xml'), null, 'encryption.xml só de fonte é removido');
    assert.equal(outZip.file('OPS/img/cover.png'), null, 'PNG antigo substituído por JPG');
    assert.ok(outZip.file('OPS/img/cover.jpg'), 'Nova imagem JPEG deve existir');
    assert.ok(outZip.file('OPS/img/diagram.svg'), 'SVG deve permanecer intacto');

    const outCss = await outZip.file('OPS/styles/main.css').async('string');
    assert.equal(/@font-face|@import|background-color|box-shadow|position\s*:/i.test(outCss), false);
    assert.match(outCss, /font-style:\s*italic/i);
    assert.match(outCss, /font-weight:\s*700/i);
    assert.match(outCss, /text-align:\s*justify/i);
    assert.match(outCss, /max-width:\s*90%/i);

    const outCh = await outZip.file('OPS/text/ch1.xhtml').async('string');
    assert.match(outCh, /src="\.\.\/img\/cover\.jpg"/);
    assert.match(outCh, /src="\.\.\/img\/diagram\.svg"/);
    assert.equal(/<script/i.test(outCh), false);

    const outOpf = await outZip.file('OPS/book.opf').async('string');
    assert.equal(outOpf.includes('fonts/custom.ttf'), false);
    assert.match(outOpf, /<dc:title>Café na Estrada<\/dc:title>/, 'dc:title normalizado em NFC e trim');
    assert.match(outOpf, /<dc:creator>Autor desconhecido<\/dc:creator>/);
    assert.match(outOpf, /href="img\/cover\.jpg"/);
    assert.match(outOpf, /media-type="image\/jpeg"/);
    assert.match(outOpf, /properties="[^"]*cover-image[^"]*"/);
    assert.match(outOpf, /<meta name="cover" content="cov1"/);

    // Testa filtro puro de escala de cinza com contraste nítido
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 20, 20, 20, 255]);
    applyEinkGrayscaleContrastToRgba(rgba);
    assert.equal(rgba[0], rgba[1]);
    assert.equal(rgba[1], rgba[2]);
    assert.equal(rgba[3], 255);
    assert.ok(rgba[4] < 20, 'Escuro fica ainda mais nítido sob alto contraste');

    // Testa limpeza pura de CSS
    const pureCss = cleanEpubCssForEink('p { color: blue; font-weight: bold; }');
    assert.equal(pureCss.css.includes('color'), false);
    assert.match(pureCss.css, /font-weight:\s*bold/);

    // Recusa EPUB com DRM (criptografia de conteúdo)
    const drmZip = new JSZip();
    drmZip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    drmZip.file(
      'META-INF/encryption.xml',
      '<?xml version="1.0"?><encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/ch1.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>'
    );
    const drmBytes = await drmZip.generateAsync({ type: 'uint8array' });
    assert.equal(detectEpubDrm(await drmZip.file('META-INF/encryption.xml').async('string')).hasDrm, true);

    const drmRes = await optimizeEpubForXteink(drmBytes, { fileName: 'protegido.epub' });
    assert.equal(drmRes.ok, false);
    assert.equal(drmRes.drmProtected, true);
    assert.match(drmRes.error, /DRM/i);
  });

  it('23. Criador de capas: quebra/autoajuste tipográfico puro, recorte centralizado e injeção de capa em EPUB resolvendo pasta OPF sem duplicar manifest', async () => {
    // 1. Quebra de texto e autoajuste de tamanho (função pura)
    const shortLayout = computeEditorialCoverTypography({
      title: 'Duna',
      author: 'Frank Herbert',
      imprint: 'Série Clássicos',
      fontId: 'serif',
      canvasWidth: COVER_EXPORT_WIDTH,
      canvasHeight: COVER_EXPORT_HEIGHT,
    });
    const longLayout = computeEditorialCoverTypography({
      title:
        'A Extraordinária e Muito Longa História do Arquivista que Catalogou Todos os Livros Perdidos do Século Passado',
      author: 'Autor de Exemplo Completo',
      imprint: 'Edição Especial',
      fontId: 'serif',
      canvasWidth: COVER_EXPORT_WIDTH,
      canvasHeight: COVER_EXPORT_HEIGHT,
    });

    assert.ok(EDITORIAL_COVER_PALETTES.length >= 6 && EDITORIAL_COVER_PALETTES.length <= 8);
    assert.equal(shortLayout.titleLines.length, 1);
    assert.ok(longLayout.titleFontSize < shortLayout.titleFontSize, 'Título longo reduz fonte automaticamente');
    assert.ok(longLayout.titleLines.length >= 3 && longLayout.titleLines.length <= 6);

    const wrappedOverflow = wrapCoverTextLines('palavra '.repeat(40), {
      maxWidthPx: 300,
      fontSizePx: 40,
      maxLines: 2,
    });
    assert.equal(wrappedOverflow.length, 2);
    assert.match(wrappedOverflow[1], /…$/);

    // Recorte centralizado 2:3 com arrasto
    const cropCenter = computeCenteredCoverCropRect({
      imgWidth: 2000,
      imgHeight: 1500,
      targetWidth: 1200,
      targetHeight: 1800,
      offsetX: 0,
      offsetY: 0,
    });
    const cropShifted = computeCenteredCoverCropRect({
      imgWidth: 2000,
      imgHeight: 1500,
      targetWidth: 1200,
      targetHeight: 1800,
      offsetX: -1,
      offsetY: 0,
    });
    assert.equal(cropCenter.sw, 1000);
    assert.equal(cropCenter.sh, 1500);
    assert.equal(cropCenter.sx, 500);
    assert.equal(cropShifted.sx, 1000);

    // 2. Injeção de capa em EPUB cuja pasta OPF NÃO é OEBPS (usa `content/package.opf`)
    const JSZip = (await import('jszip')).default;
    const epubWithCover = new JSZip();
    epubWithCover.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    epubWithCover.file(
      'META-INF/container.xml',
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    );
    epubWithCover.file(
      'content/package.opf',
      `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier>urn:uuid:cov-test</dc:identifier>
    <dc:title>Livro com Capa</dc:title>
    <dc:language>pt-BR</dc:language>
    <meta property="dcterms:modified">2026-11-29T00:00:00Z</meta>
    <meta name="cover" content="old-cov" />
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
    <item id="old-cov" href="old-cover.png" media-type="image/png" properties="cover-image" />
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml" />
  </manifest>
  <spine><itemref idref="c1" /></spine>
</package>`
    );
    epubWithCover.file(
      'content/nav.xhtml',
      '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Cap 1</a></li></ol></nav></body></html>'
    );
    epubWithCover.file('content/old-cover.png', new Uint8Array([1, 2, 3, 4]));
    epubWithCover.file(
      'content/ch1.xhtml',
      '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><p>Texto</p></body></html>'
    );

    const baseBytes = await epubWithCover.generateAsync({ type: 'uint8array' });
    const newJpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

    // Injeta duas vezes seguidas para provar que NUNCA duplica o item de capa no manifest
    const firstInject = await injectCoverIntoEpubBytes(baseBytes, newJpegBytes);
    const secondInject = await injectCoverIntoEpubBytes(firstInject.bytes, newJpegBytes);

    assert.equal(firstInject.coverPath, 'content/images/cover.jpg', 'Resolve pasta OPF sem assumir OEBPS');
    assert.equal(firstInject.replacedExistingCover, true);
    assert.equal(secondInject.validation.ok, true);

    const finalZip = await JSZip.loadAsync(secondInject.bytes);
    assert.ok(finalZip.file('content/images/cover.jpg'));
    assert.equal(finalZip.file('content/old-cover.png'), null, 'Arquivo antigo substituído foi removido');

    const finalOpf = await finalZip.file('content/package.opf').async('string');
    const opfStruct = parseOpfStructure(finalOpf);
    assert.equal(opfStruct.duplicateIds.length, 0);
    const coverItems = opfStruct.manifestItems.filter((it) =>
      /\bcover-image\b/i.test(it.properties || '')
    );
    assert.equal(coverItems.length, 1, 'Exatamente 1 item cover-image no manifest (sem duplicar)');
    assert.equal(coverItems[0].href, 'images/cover.jpg');
    assert.equal(coverItems[0].mediaType, 'image/jpeg');
    const metaCoverMatches = finalOpf.match(/<meta\b[^>]*name="cover"/gi) || [];
    assert.equal(metaCoverMatches.length, 1, 'Exatamente 1 meta name="cover" (EPUB 2)');
  });

  it('24. Integridade arquitetural 5C: import() dinâmico, Workbox precache limpo, zero modelo na UI, zero IA e orientação Send to Kindle', () => {
    const libSrc = readText('src/components/MyLibrarySection.jsx');
    const toolsSrc = readText('src/components/LibraryToolsSheets.jsx');
    const coverSrc = readText('src/components/BookCoverStudioModal.jsx');
    const viteSrc = readText('vite.config.js');

    // Carregamento 100% dinâmico via lazy() / import()
    assert.match(libSrc, /import\(['"]\.\/LibraryToolsSheets\.jsx['"]\)/);
    assert.match(libSrc, /import\(['"]\.\/BookCoverStudioModal\.jsx['"]\)/);
    assert.match(toolsSrc, /import\(['"]\.\.\/services\/pdfToEpubConverter\.js['"]\)/);
    assert.match(toolsSrc, /import\(['"]\.\.\/services\/xteinkOptimizer\.js['"]\)/);

    // Perfil Xteink na constante, mas nome exato do modelo NUNCA aparece hardcoded na UI
    assert.equal(XTEINK_UI_LABEL, 'Xteink');
    assert.equal(XTEINK_DEVICE_PROFILE.width, 480);
    assert.equal(XTEINK_DEVICE_PROFILE.height, 800);
    assert.equal(toolsSrc.includes(XTEINK_DEVICE_PROFILE.modelName), false);
    assert.equal(libSrc.includes(XTEINK_DEVICE_PROFILE.modelName), false);
    assert.equal(coverSrc.includes(XTEINK_DEVICE_PROFILE.modelName), false);

    // Orientação Send to Kindle e escolha Substituir vs Salvar como cópia
    assert.match(toolsSrc, /Send to Kindle/);
    assert.match(coverSrc, /Substituir na Biblioteca/);
    assert.match(coverSrc, /Salvar como cópia/);
    assert.equal(/generativelanguage|openai|anthropic/i.test(coverSrc), false);

    // Regras visuais Fase 3/4 nos novos componentes
    for (const src of [toolsSrc, coverSrc]) {
      assert.equal(/<table\b/i.test(src), false);
      assert.equal(/type\s*=\s*["']number["']/.test(src), false);
      assert.equal(/bg-gradient-|linear-gradient|radial-gradient|border-dashed/.test(src), false);
      assert.match(src, /tabular-nums/);
      assert.match(src, /min-h-\[44px\]/);
    }

    // Todos os chunks pesados e 5C fora do precache do Workbox
    for (const pattern of [
      'pdf.worker.min-*.mjs',
      'pdf-*.js',
      'jszip.min-*.js',
      'opendyslexic-*',
      'vendor-foliate-*.js',
      'epubFoliateEngine-*.js',
      'pdfToEpubConverter-*.js',
      'xteinkOptimizer-*.js',
      'BookCoverStudioModal-*.js',
      'LibraryToolsSheets-*.js',
    ]) {
      assert.ok(viteSrc.includes(pattern), `vite.config.js deve ignorar ${pattern} no precache`);
    }
  });
});
