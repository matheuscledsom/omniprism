import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import {
  RELATIONAL_DB_VERSION,
  RELATIONAL_STORES,
} from '../src/api/limits.js';
import {
  applyDefaultEbookFormatToWorkPatch,
  buildCatalogWorkPayloadFromBook,
  computeBookReadingTimeSeconds,
  computeBookRemainingMetrics,
  computeReadingTimeByBookMap,
  filterLibraryBooks,
  findExistingCatalogWorkForBook,
  formatFileSizePtBr,
  formatReadingDurationLabel,
  normalizeLibraryStatusFilter,
  normalizeLibraryViewMode,
} from '../src/lib/libraryMetrics.js';
import {
  SHARE_CARD_MAX_REVIEW_CHARS,
  SHARE_CARD_PALETTES,
  SHARE_CARD_RATIOS,
  buildShareCardFilename,
  buildShareCardSpec,
  clampShareReviewText,
  countShareReviewChars,
  formatShareCardRating,
  getDefaultShareReview,
  renderWorkShareCardToCanvas,
  resolveShareCardColors,
  resolveShareCardCoverAspect,
} from '../src/lib/workShareCard.js';
import { exportSignedBackupPayload } from '../src/services/backupEngine.js';
import {
  addBookToLibraryCollection,
  clearBookStorageMemoryForTests,
  createLibraryCollection,
  deleteLibraryCollection,
  getBookFileById,
  linkBookToCatalogWork,
  listLibraryCollections,
  putBookFileRaw,
  removeBookFromLibraryCollection,
  renameLibraryCollection,
  restoreLibraryCollectionsFromBackup,
  toggleBookInLibraryCollection,
} from '../src/services/bookStorage.js';
import {
  buildCodiceDatabase,
  parseAndValidateBackupText,
} from '../src/services/codiceDatabase.js';
import {
  clearRelationalMemoryForTests,
  openRelationalDb,
} from '../src/services/relationalDb.js';

const ROOT_DIR = path.resolve(process.cwd());

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createMockIdbFactory({ initialVersion = 4, initialStores = {} } = {}) {
  let version = initialVersion;
  const stores = new Map();
  for (const [name, records] of Object.entries(initialStores)) {
    stores.set(name, new Map(Object.entries(records)));
  }

  function makeDbHandle() {
    return {
      objectStoreNames: {
        contains: (name) => stores.has(name),
      },
      createObjectStore: (name) => {
        if (!stores.has(name)) stores.set(name, new Map());
        return {
          createIndex: () => {},
        };
      },
      transaction: (storeName) => {
        const map = stores.get(storeName);
        if (!map) throw new Error(`Store ausente: ${storeName}`);
        const tx = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore: () => ({
            put: (record) => {
              const key = record.id ?? record.cacheKey;
              map.set(String(key), structuredClone(record));
            },
            get: (key) => {
              const req = { result: null, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                req.result = map.has(String(key)) ? structuredClone(map.get(String(key))) : undefined;
                req.onsuccess?.();
              });
              return req;
            },
            getAll: () => {
              const req = { result: [], onsuccess: null, onerror: null };
              queueMicrotask(() => {
                req.result = Array.from(map.values()).map((v) => structuredClone(v));
                req.onsuccess?.();
              });
              return req;
            },
            delete: (key) => {
              map.delete(String(key));
            },
          }),
        };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
      close: () => {},
    };
  }

  return {
    getVersion: () => version,
    getStoreNames: () => Array.from(stores.keys()),
    open: (_name, targetVersion) => {
      const req = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        const db = makeDbHandle();
        req.result = db;
        if (targetVersion > version) {
          const oldVersion = version;
          version = targetVersion;
          req.onupgradeneeded?.({ oldVersion, newVersion: targetVersion });
        }
        req.onsuccess?.();
      });
      return req;
    },
  };
}

describe('OmniPrism v2.8.0 — Fase 6A: Minha Biblioteca estilo leitor + Cartão Editorial de Compartilhamento', () => {
  beforeEach(() => {
    clearBookStorageMemoryForTests();
    clearRelationalMemoryForTests();
  });

  it('1. Calcula tempo total lido por livro a partir de reading_sessions, páginas restantes e % restante', () => {
    const sessions = [
      {
        id: 's1',
        bookId: 'book-cosmere',
        startedAt: '2026-12-01T20:00:00.000Z',
        endedAt: '2026-12-01T21:30:00.000Z', // 90 min = 5400s
        pagesRead: 42,
      },
      {
        id: 's2',
        bookId: 'book-cosmere',
        startedAt: '2026-12-02T22:00:00.000Z',
        endedAt: '2026-12-02T22:45:00.000Z', // 45 min = 2700s -> total 135 min = 2h 15min
        pagesRead: 25,
      },
      {
        id: 's3',
        bookId: 'book-outro',
        startedAt: '2026-12-02T10:00:00.000Z',
        endedAt: '2026-12-02T10:35:00.000Z', // 35 min
        pagesRead: 18,
      },
      {
        id: 's4-invalid',
        bookId: 'book-cosmere',
        startedAt: '2026-12-03T12:00:00.000Z',
        endedAt: '2026-12-03T11:00:00.000Z', // invertida -> 0s
        pagesRead: 0,
      },
    ];

    const cosmereSec = computeBookReadingTimeSeconds('book-cosmere', sessions);
    assert.equal(cosmereSec, 8100);
    assert.equal(formatReadingDurationLabel(cosmereSec), '2h 15min lidos');
    assert.equal(formatReadingDurationLabel(45 * 60), '45min lidos');
    assert.equal(formatReadingDurationLabel(30), '< 1min lido');
    assert.equal(formatReadingDurationLabel(0), '');

    const byBook = computeReadingTimeByBookMap(sessions);
    assert.equal(byBook.get('book-cosmere'), 8100);
    assert.equal(byBook.get('book-outro'), 2100);

    const remaining = computeBookRemainingMetrics({
      currentPage: 120,
      totalPages: 400,
      progressPct: 30,
    });
    assert.equal(remaining.currentPage, 120);
    assert.equal(remaining.totalPages, 400);
    assert.equal(remaining.pagesRemaining, 280);
    assert.equal(remaining.pctRead, 30);
    assert.equal(remaining.pctRemaining, 70);
    assert.equal(
      remaining.summaryLine,
      'Pág. 120 de 400 · Faltam 280 págs (70% restante)'
    );

    // Formatação de tamanho em pt-BR (ex.: 0,91 MB)
    assert.equal(formatFileSizePtBr(Math.round(0.91 * 1024 * 1024)), '0,91 MB');
    assert.equal(formatFileSizePtBr(48 * 1024), '48 KB');
  });

  it('2. Filtros de status, alternância Lista/Grade, IndexedDB v5 aditivo e CRUD de library_collections com backup v2 sem binários', async () => {
    // 2A. Migração aditiva v4 -> v5 cria `library_collections` preservando stores anteriores
    const mockIdb = createMockIdbFactory({
      initialVersion: 4,
      initialStores: {
        [RELATIONAL_STORES.works]: { 'w-1': { id: 'w-1', title: 'Duna', domain: 'reading' } },
        [RELATIONAL_STORES.seasonProgress]: {},
        [RELATIONAL_STORES.episodeReviews]: {},
        [RELATIONAL_STORES.sessionsLog]: {},
        [RELATIONAL_STORES.apiCache]: {},
        [RELATIONAL_STORES.bookFiles]: {},
        [RELATIONAL_STORES.readingSessions]: {},
        [RELATIONAL_STORES.dictionaryCache]: {},
      },
    });
    assert.equal(RELATIONAL_DB_VERSION, 6);
    const db = await openRelationalDb(mockIdb);
    assert.ok(db);
    db.close();
    assert.equal(mockIdb.getVersion(), 6);
    assert.ok(mockIdb.getStoreNames().includes(RELATIONAL_STORES.libraryCollections));
    assert.ok(mockIdb.getStoreNames().includes(RELATIONAL_STORES.profilePosts));
    assert.ok(mockIdb.getStoreNames().includes(RELATIONAL_STORES.works));

    // 2B. Salva livro com blob local e garante que CRUD de coleções nunca altera o arquivo original
    const rawBlob = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
    const savedBook = await putBookFileRaw(
      {
        id: 'book-1',
        title: 'O Caminho dos Reis',
        author: 'Brandon Sanderson',
        format: 'epub',
        size: 954204,
        contentHash: 'abc123',
        blob: rawBlob,
        currentPage: 300,
        totalPages: 1200,
        status: 'reading',
      },
      { idbFactory: mockIdb }
    );
    assert.equal(savedBook.ok, true);

    const created = await createLibraryCollection('Cosmere', {
      bookIds: ['book-1'],
      idbFactory: mockIdb,
    });
    assert.equal(created.ok, true);
    assert.equal(created.collection.name, 'Cosmere');
    assert.deepEqual(created.collection.bookIds, ['book-1']);

    const created2 = await createLibraryCollection('Para ler no Xteink', {
      idbFactory: mockIdb,
    });
    assert.equal(created2.ok, true);

    // Alternar inclusão/remoção
    const toggledOn = await toggleBookInLibraryCollection(created2.collection.id, 'book-1', {
      idbFactory: mockIdb,
    });
    assert.equal(toggledOn.included, true);
    assert.deepEqual(toggledOn.collection.bookIds, ['book-1']);

    const added = await addBookToLibraryCollection(created.collection.id, 'book-2', {
      idbFactory: mockIdb,
    });
    assert.deepEqual(added.collection.bookIds, ['book-1', 'book-2']);

    const removed = await removeBookFromLibraryCollection(created.collection.id, 'book-2', {
      idbFactory: mockIdb,
    });
    assert.deepEqual(removed.collection.bookIds, ['book-1']);

    // Renomear
    const renamed = await renameLibraryCollection(created.collection.id, 'Cosmere Completo', {
      idbFactory: mockIdb,
    });
    assert.equal(renamed.ok, true);
    assert.equal(renamed.collection.name, 'Cosmere Completo');

    // Excluir a segunda coleção não altera nem apaga book-1
    await deleteLibraryCollection(created2.collection.id, { idbFactory: mockIdb });
    const remainingCols = await listLibraryCollections({ idbFactory: mockIdb });
    assert.equal(remainingCols.length, 1);
    assert.equal(remainingCols[0].name, 'Cosmere Completo');

    const bookAfterCols = await getBookFileById('book-1', {
      idbFactory: mockIdb,
      includeBlob: true,
    });
    assert.equal(bookAfterCols.title, 'O Caminho dos Reis');
    assert.equal(bookAfterCols.contentHash, 'abc123');
    assert.ok(bookAfterCols.blob != null);

    // 2C. Filtros por status, busca e coleção + alternância Lista/Grade
    const shelf = [
      { id: 'book-1', title: 'O Caminho dos Reis', author: 'Brandon Sanderson', status: 'reading' },
      { id: 'book-2', title: 'O Hobbit', author: 'J. R. R. Tolkien', status: 'completed' },
      { id: 'book-3', title: 'Meditações', author: 'Marco Aurélio', status: 'unread' },
    ];
    assert.equal(normalizeLibraryViewMode('grid'), 'grid');
    assert.equal(normalizeLibraryViewMode('list'), 'list');
    assert.equal(normalizeLibraryStatusFilter('completed'), 'completed');
    assert.equal(normalizeLibraryStatusFilter('invalido'), 'all');

    assert.deepEqual(
      filterLibraryBooks(shelf, { statusFilter: 'reading' }).map((b) => b.id),
      ['book-1']
    );
    assert.deepEqual(
      filterLibraryBooks(shelf, { statusFilter: 'completed' }).map((b) => b.id),
      ['book-2']
    );
    assert.deepEqual(
      filterLibraryBooks(shelf, { statusFilter: 'unread' }).map((b) => b.id),
      ['book-3']
    );
    assert.deepEqual(
      filterLibraryBooks(shelf, { query: 'aurelio' }).map((b) => b.id),
      ['book-3']
    );
    assert.deepEqual(
      filterLibraryBooks(shelf, {
        collectionId: remainingCols[0].id,
        collections: remainingCols,
      }).map((b) => b.id),
      ['book-1']
    );

    // 2D. Backup v2 round-trip preserva library_collections como metadados, sem binários
    const backupDb = buildCodiceDatabase({
      items: [],
      bookFiles: [bookAfterCols],
      libraryCollections: remainingCols,
    });
    const signed = await exportSignedBackupPayload(backupDb);
    const jsonText = JSON.stringify(signed);
    assert.equal(jsonText.includes('"blob"'), false, 'Backup JSON nunca pode conter blobs');

    const parsed = parseAndValidateBackupText(jsonText);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.libraryCollections.length, 1);
    assert.equal(parsed.libraryCollections[0].name, 'Cosmere Completo');
    assert.deepEqual(parsed.libraryCollections[0].bookIds, ['book-1']);

    // Restaura em um banco limpo
    const freshIdb = createMockIdbFactory({ initialVersion: 5, initialStores: {
      [RELATIONAL_STORES.libraryCollections]: {},
    } });
    const restoreRes = await restoreLibraryCollectionsFromBackup(parsed.libraryCollections, {
      idbFactory: freshIdb,
    });
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.restored, 1);
    const restoredList = await listLibraryCollections({ idbFactory: freshIdb });
    assert.equal(restoredList.length, 1);
    assert.equal(restoredList[0].name, 'Cosmere Completo');
  });

  it('3. Anti-duplicata ao catalogar livro local que já existe no catálogo reading e preenchimento condicional de bookFormat = E-book', async () => {
    const catalog = [
      {
        id: 'work-film-1',
        domain: 'cinema',
        workType: 'movie',
        title: 'Duna',
        director: 'Denis Villeneuve',
        status: 'completed',
      },
      {
        id: 'work-book-1',
        domain: 'reading',
        workType: 'book',
        title: 'Duna',
        author: 'Frank Herbert',
        isbnOrDoi: '978-85-7657-313-5',
        pagesRead: 40,
        totalPages: 680,
        status: 'playing',
        updatedAt: '2026-11-01T10:00:00.000Z',
      },
      {
        id: 'work-book-physical',
        domain: 'reading',
        workType: 'book',
        title: 'O Senhor dos Anéis',
        creator: 'J. R. R. Tolkien',
        bookFormat: 'Físico',
        pagesRead: 100,
        totalPages: 1200,
        status: 'playing',
        updatedAt: '2026-11-01T10:00:00.000Z',
      },
    ];

    // Match por título normalizado + autor ignora filme de cinema e encontra o livro de Leitura
    const matchTitle = findExistingCatalogWorkForBook(
      { id: 'loc-1', title: 'Duna (Edição Especial)', author: 'Herbert' },
      catalog
    );
    assert.equal(matchTitle.matched, true);
    assert.equal(matchTitle.work.id, 'work-book-1');

    // Match por ISBN normalizado mesmo com título diferente
    const matchIsbn = findExistingCatalogWorkForBook(
      { id: 'loc-2', title: 'Dune', isbn: '9788576573135' },
      catalog
    );
    assert.equal(matchIsbn.matched, true);
    assert.equal(matchIsbn.work.id, 'work-book-1');
    assert.equal(matchIsbn.matchReason, 'isbn');

    // Salva livro local mais recente e vincula sem duplicar
    await putBookFileRaw({
      id: 'loc-1',
      title: 'Duna',
      author: 'Frank Herbert',
      format: 'epub',
      currentPage: 250,
      totalPages: 680,
      status: 'reading',
      updatedAt: '2026-12-04T15:00:00.000Z',
    });

    const linked = await linkBookToCatalogWork('loc-1', matchTitle.work, {
      nowIso: '2026-12-04T16:00:00.000Z',
    });
    assert.equal(linked.ok, true);
    assert.equal(linked.book.workId, 'work-book-1');
    assert.equal(linked.workPatch.currentPage, 250);
    assert.equal(linked.workPatch.totalPages, 680);
    assert.equal(linked.workPatch.status, 'playing');

    // Preenche bookFormat = 'E-book' SOMENTE se estiver vazio na obra existente
    const patchForEmptyFormat = applyDefaultEbookFormatToWorkPatch(
      linked.workPatch,
      catalog[1]
    );
    assert.equal(patchForEmptyFormat.bookFormat, 'E-book');

    const patchForPhysicalBook = applyDefaultEbookFormatToWorkPatch(
      linked.workPatch,
      catalog[2]
    );
    assert.equal(patchForPhysicalBook.bookFormat, undefined);

    // Quando não existe no catálogo, cria payload novo em reading já com bookFormat = E-book
    const noMatch = findExistingCatalogWorkForBook(
      { id: 'loc-new', title: 'Neuromancer', author: 'William Gibson' },
      catalog
    );
    assert.equal(noMatch.matched, false);

    const newPayload = buildCatalogWorkPayloadFromBook({
      title: 'Neuromancer',
      author: 'William Gibson',
      currentPage: 88,
      totalPages: 320,
      status: 'reading',
      coverDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
    });
    assert.equal(newPayload.domain, 'reading');
    assert.equal(newPayload.bookFormat, 'E-book');
    assert.equal(newPayload.pagesRead, 88);
    assert.equal(newPayload.totalPages, 320);
    assert.equal(newPayload.status, 'playing');
  });

  it('4. Lógica pura do Cartão Editorial: limite estrito de 140 caracteres, estrelas + número ao lado, 1:1 para Música vs 2:3 para Cinema/Livros/Games, 3 paletas, 2 proporções e lazy-load', () => {
    // 4A. Limite estrito de 140 caracteres
    assert.equal(SHARE_CARD_MAX_REVIEW_CHARS, 140);
    const overlong = 'A'.repeat(210);
    const clamped = clampShareReviewText(overlong);
    assert.equal(countShareReviewChars(clamped), 140);

    const prefilled = getDefaultShareReview({
      notes: 'B'.repeat(180),
    });
    assert.equal(countShareReviewChars(prefilled), 140);

    // 4B. Formatação de estrelas vetoriais + número ao lado (zero emoji)
    const r48 = formatShareCardRating({ rating: 96, ratingSource: 'manual' });
    assert.equal(r48.hasRating, true);
    assert.equal(r48.formattedNumber, '4,8');
    assert.deepEqual(r48.starStates, ['full', 'full', 'full', 'full', 'full']);

    const r45 = formatShareCardRating({ rating: 90, ratingSource: 'manual' });
    assert.equal(r45.formattedNumber, '4,5');
    assert.deepEqual(r45.starStates, ['full', 'full', 'full', 'full', 'half']);

    const r25 = formatShareCardRating({ rating: 50, ratingSource: 'manual' });
    assert.equal(r25.formattedNumber, '2,5');
    assert.deepEqual(r25.starStates, ['full', 'full', 'half', 'empty', 'empty']);

    const unrated = formatShareCardRating({ rating: null });
    assert.equal(unrated.hasRating, false);

    // 4C. Capa 1:1 para Música vs 2:3 para Cinema, Livros e Games
    assert.equal(resolveShareCardCoverAspect('music').aspect, '1:1');
    assert.equal(resolveShareCardCoverAspect('cinema').aspect, '2:3');
    assert.equal(resolveShareCardCoverAspect('reading').aspect, '2:3');
    assert.equal(resolveShareCardCoverAspect('games').aspect, '2:3');

    // 4D. Proporções Story (1080x1920) e Post (1080x1350) + 3 paletas + assinaturas dos 4 domínios
    assert.equal(SHARE_CARD_RATIOS.story.width, 1080);
    assert.equal(SHARE_CARD_RATIOS.story.height, 1920);
    assert.equal(SHARE_CARD_RATIOS.post.width, 1080);
    assert.equal(SHARE_CARD_RATIOS.post.height, 1350);
    assert.equal(SHARE_CARD_PALETTES.length, 3);

    assert.equal(resolveShareCardColors('paper', 'cinema').bg, '#F4F3EE');
    assert.equal(resolveShareCardColors('night', 'games').bg, '#121214');

    const domains = [
      { domain: 'cinema', expectedFooter: 'OMNIPRISM · CINEMA', expectSquare: false },
      { domain: 'reading', expectedFooter: 'OMNIPRISM · LIVROS', expectSquare: false },
      { domain: 'games', expectedFooter: 'OMNIPRISM · GAMES', expectSquare: false },
      { domain: 'music', expectedFooter: 'OMNIPRISM · MÚSICA', expectSquare: true },
    ];

    for (const d of domains) {
      for (const ratio of ['story', 'post']) {
        for (const palette of ['paper', 'night', 'world']) {
          const spec = buildShareCardSpec(
            {
              domain: d.domain,
              title: 'Obra Exemplo',
              creator: 'Criador',
              releaseYear: 2024,
              rating: 90,
              ratingSource: 'manual',
            },
            { ratio, palette, reviewText: 'Review curta de teste editorial.' }
          );
          assert.equal(spec.footerSignature, d.expectedFooter);
          if (d.expectSquare) {
            assert.equal(spec.coverBox.width, spec.coverBox.height);
          } else {
            assert.ok(spec.coverBox.height > spec.coverBox.width);
            assert.equal(Math.round(spec.coverBox.width * 1.5), spec.coverBox.height);
          }
        }
      }
    }

    // 4E. Renderização local Canvas 2D com fallback CORS seguro e estrelas desenhadas em path (sem emoji)
    const drawnTexts = [];
    let pathCloseCount = 0;
    const mockCtx = {
      save: () => {},
      restore: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      quadraticCurveTo: () => {},
      closePath: () => {
        pathCloseCount += 1;
      },
      rect: () => {},
      clip: () => {},
      fill: () => {},
      stroke: () => {},
      drawImage: () => {},
      measureText: (txt) => ({ width: String(txt).length * 16 }),
      fillText: (txt) => {
        drawnTexts.push(String(txt));
      },
    };
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: () => mockCtx,
    };

    renderWorkShareCardToCanvas(
      mockCanvas,
      {
        domain: 'music',
        title: 'Random Access Memories',
        creator: 'Daft Punk',
        releaseYear: 2013,
        rating: 96,
        ratingSource: 'manual',
      },
      { ratio: 'post', palette: 'night', reviewText: 'Produção impecável do começo ao fim.', coverImage: null }
    );

    assert.equal(mockCanvas.width, 1080);
    assert.equal(mockCanvas.height, 1350);
    assert.ok(pathCloseCount >= 10, 'Deve desenhar paths vetoriais das 5 estrelas + moldura');
    assert.ok(drawnTexts.includes('4,8'), 'Deve desenhar a nota numérica ao lado das estrelas');
    assert.ok(drawnTexts.includes('OMNIPRISM · MÚSICA'));
    assert.equal(
      drawnTexts.some((t) => /[\u2605\u2606\u2B50\u{1F300}-\u{1FAFF}]/u.test(t)),
      false,
      'Nunca deve desenhar emoji no canvas'
    );
    assert.equal(
      buildShareCardFilename({ title: 'Coração das Trevas' }, 'story'),
      'omniprism-coracao-das-trevas-story.png'
    );

    // 4F. Integridade arquitetural: lazy-load, precache limpo, zero inputs em modo leitura e regras Fase 3/4
    const appSrc = readText('src/App.jsx');
    const detailSrc = readText('src/components/WorkDetailPage.jsx');
    const shareModalSrc = readText('src/components/work/WorkShareCardModal.jsx');
    const shareLibSrc = readText('src/lib/workShareCard.js');
    const libSectionSrc = readText('src/components/MyLibrarySection.jsx');
    const libScreenSrc = readText('src/screens/MyLibraryScreen.jsx');
    const viteSrc = readText('vite.config.js');

    // Chunks lazy fora do bundle inicial
    assert.match(appSrc, /lazy\(\(\) =>\s*import\(['"]\.\/screens\/MyLibraryScreen['"]\)/);
    assert.match(detailSrc, /lazy\(\(\) =>\s*import\(['"]\.\/work\/WorkShareCardModal['"]\)/);
    assert.equal(/^import\s+.*WorkShareCardModal/m.test(appSrc), false);
    assert.equal(/^import\s+.*workShareCard/m.test(appSrc), false);
    assert.equal(/^import\s+.*MyLibraryScreen/m.test(appSrc), false);

    // Workbox precache ignora os novos chunks pesados
    assert.match(viteSrc, /WorkShareCardModal-\*\.js/);
    assert.match(viteSrc, /workShareCard-\*\.js/);
    assert.match(viteSrc, /MyLibraryScreen-\*\.js/);

    // Invariante de zero <input>/<textarea>/<select> em modo leitura na Ficha da Obra
    assert.equal(/<(input|textarea|select)\b/i.test(detailSrc), false);
    assert.match(detailSrc, /Compartilhar nota/);

    // Anti-duplicata toast exato presente
    assert.match(libSectionSrc, /Já está no seu catálogo — progresso vinculado sem duplicar/);

    // Regras visuais Fase 3/4 e zero API de IA externa
    for (const [label, src] of [
      ['WorkShareCardModal.jsx', shareModalSrc],
      ['workShareCard.js', shareLibSrc],
      ['MyLibraryScreen.jsx', libScreenSrc],
      ['MyLibrarySection.jsx', libSectionSrc],
    ]) {
      assert.equal(/<table\b/i.test(src), false, `Sem <table> em ${label}`);
      assert.equal(/type\s*=\s*["']number["']/.test(src), false, `Sem input number em ${label}`);
      assert.equal(
        /bg-gradient-|linear-gradient|radial-gradient/.test(src),
        false,
        `Sem gradiente decorativo em ${label}`
      );
      assert.equal(/innerHTML|dangerouslySetInnerHTML/.test(src), false, `Sem innerHTML em ${label}`);
      assert.equal(
        /generativelanguage|openai|anthropic/i.test(src),
        false,
        `Zero IA externa em ${label}`
      );
    }
  });
});
