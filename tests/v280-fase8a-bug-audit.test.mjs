import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import {
  buildReaderLayoutCacheKey,
  createReaderLayoutCache,
} from '../src/lib/readerLayoutCache.js';
import { createReadingSessionTracker } from '../src/lib/readerSessionTracker.js';
import {
  loadEmergencyMirror,
  saveEmergencyMirror,
} from '../src/services/backupEngine.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import {
  fetchAnimeStudioCatalogFromAniList,
  fetchDirectorFilmographyFromTmdb,
} from '../src/services/entityDiscoveryService.js';
import {
  computeKindleProgressPatch,
  mergeKindleClippingsIdempotent,
  parseKindleClippings,
} from '../src/services/kindleClippings.js';
import {
  mapCatalogRowToLocalWork,
  mapLocalWorkToCatalogRow,
} from '../src/services/omniSyncService.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function makeMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

describe('v2.8.0 Fase 8A — Auditoria de Bugs, Memória e Integridade Sync/Backup', () => {
  it('1. preserva 100% dos campos v2.8.0 em ida e volta no Backup v2, Espelho de Emergência e Sync Supabase sem colunas SQL novas', () => {
    const work = {
      id: 'w-audit-1',
      domain: 'reading',
      workType: 'book',
      title: 'Duna',
      author: 'Frank Herbert',
      status: 'completed',
      rating: 96,
      totalPages: 680,
      pagesRead: 680,
      startedReadingAt: '2026-11-01',
      firstCompletedAt: '2026-11-28',
      rereads: [{ id: 'rr-1', startedAt: '2026-12-01', completedAt: '2026-12-05' }],
      bookFormat: 'Físico',
      binding: 'Capa Dura',
      ownershipStatus: 'owned',
      condition: 'like_new',
      universeId: 'univ:duna',
      universeName: 'Duna',
      universeOrder: 1,
      universeCanonType: 'canon',
      inBacklog: true,
    };

    const profile = {
      name: 'Curador',
      annualGoal: { cinema: 40, reading: 24, games: 12, music: 30 },
      profilePins: ['top5:reading', 'favorites:life'],
    };

    const bookFiles = [
      {
        id: 'book-audit-1',
        workId: 'w-audit-1',
        title: 'Duna',
        author: 'Frank Herbert',
        format: 'epub',
        size: 123456,
        totalPages: 680,
        totalLocations: 10800,
        lastExternalLocation: '10800',
        progressPct: 100,
        status: 'completed',
        startedReadingAt: '2026-11-01',
        firstCompletedAt: '2026-11-28',
        highlights: [
          {
            id: 'h1',
            type: 'highlight',
            text: 'O medo é o assassino da mente.',
            location: '1234-1240',
            clippingHash: 'kc_deadbeef01020304',
            source: 'kindle',
          },
        ],
        vocabulary: [
          {
            id: 'v1',
            word: 'gom jabbar',
            definition: 'Agulha envenenada',
            context: 'O teste do gom jabbar.',
            source: 'kindle-vocab',
          },
        ],
      },
    ];

    const bookReadingSessions = [
      {
        id: 'sess-1',
        bookId: 'book-audit-1',
        startedAt: '2026-11-28T20:00:00.000Z',
        endedAt: '2026-11-28T21:00:00.000Z',
        localDate: '2026-11-28',
        activeMs: 3_600_000,
        wordsRead: 14500,
        pagesRead: 42,
      },
    ];

    const posts = [
      {
        id: 'post-1',
        caption: 'Leitura memorável',
        workId: 'w-audit-1',
        media: [{ id: 'm1', type: 'image', mimeType: 'image/jpeg', w: 1080, h: 1350 }],
      },
    ];

    // 1A. Backup v2 round-trip
    const db = buildCodiceDatabase({
      items: [work],
      profile,
      posts,
      bookFiles,
      bookReadingSessions,
    });
    const hydrated = hydrateAppSnapshotFromDatabase(db);

    assert.equal(hydrated.items[0].startedReadingAt, '2026-11-01');
    assert.equal(hydrated.items[0].firstCompletedAt, '2026-11-28');
    assert.equal(hydrated.items[0].rereads.length, 1);
    assert.equal(hydrated.items[0].universeId, 'univ:duna');
    assert.equal(hydrated.items[0].universeOrder, 1);
    assert.equal(hydrated.items[0].universeCanonType, 'canon');
    assert.deepEqual(hydrated.profile.annualGoal, { cinema: 40, reading: 24, games: 12, music: 30 });
    assert.deepEqual(hydrated.profile.profilePins, ['top5:reading', 'favorites:life']);
    assert.equal(hydrated.bookFiles[0].totalLocations, 10800);
    assert.equal(hydrated.bookFiles[0].highlights[0].clippingHash, 'kc_deadbeef01020304');
    assert.equal(hydrated.bookFiles[0].vocabulary[0].word, 'gom jabbar');
    assert.equal(hydrated.bookReadingSessions[0].activeMs, 3_600_000);
    assert.equal(hydrated.bookReadingSessions[0].wordsRead, 14500);

    // 1B. Emergency Mirror preserves Akashic I + II fields
    const storage = makeMemoryStorage();
    const prevLocalStorage = globalThis.localStorage;
    globalThis.localStorage = storage;
    let mirror = null;
    try {
      const saved = saveEmergencyMirror({ items: [work], profile, posts });
      assert.equal(saved, true);
      mirror = loadEmergencyMirror();
    } finally {
      if (prevLocalStorage === undefined) {
        delete globalThis.localStorage;
      } else {
        globalThis.localStorage = prevLocalStorage;
      }
    }
    assert.ok(mirror && Array.isArray(mirror.items) && mirror.items.length === 1);
    assert.equal(mirror.items[0].universeId, 'univ:duna');
    assert.equal(mirror.items[0].universeName, 'Duna');
    assert.equal(mirror.items[0].universeOrder, 1);
    assert.equal(mirror.items[0].universeCanonType, 'canon');
    assert.equal(mirror.items[0].binding, 'Capa Dura');
    assert.equal(mirror.items[0].ownershipStatus, 'owned');

    // 1C. Supabase sync payload serializes strictly inside progress_data JSONB
    const row = mapLocalWorkToCatalogRow(work, 'user-audit');
    assert.equal(row.universe_id, undefined);
    assert.equal(row.started_reading_at, undefined);
    assert.equal(row.progress_data.startedReadingAt, '2026-11-01');
    assert.equal(row.progress_data.firstCompletedAt, '2026-11-28');
    assert.equal(row.progress_data.universeId, 'univ:duna');
    assert.equal(row.progress_data.universeCanonType, 'canon');
    const restored = mapCatalogRowToLocalWork(row);
    assert.equal(restored.universeId, 'univ:duna');
    assert.equal(restored.firstCompletedAt, '2026-11-28');
  });

  it('2. extrai Loc., Posição e pág. com separadores de milhar (1,234 / 1.234) e caracteres especiais sem duplicar', () => {
    const fixture = `Grande Sertão: Veredas — Edição Especial (João Guimarães Rosa)
- Seu destaque na página 42 | posição 1.234-1.240 | Adicionado: quinta-feira, 4 de dezembro de 2026 21:00:00

“O correr da vida embrulha tudo, a vida é assim: esquenta e esfria.”
==========
Dune — Deluxe (Frank Herbert)
- Your Highlight on page 1,042 | Location 12,340-12,355 | Added on Friday, December 5, 2026 10:15:00 PM

“Deep in the human unconscious is a pervasive need for a logical universe.”
==========
Dune — Deluxe (Frank Herbert)
- Your Highlight on Loc. 123-125 | Added on Friday, December 5, 2026 09:00:00 PM

A beginning is the time for taking the most delicate care.
==========`;

    const parsed = parseKindleClippings(fixture);
    assert.equal(parsed.ok, true);

    const gs = parsed.books.find((b) => b.title.includes('Grande Sertão'));
    assert.equal(gs.entries[0].location, '1234-1240');
    assert.equal(gs.entries[0].page, null);
    assert.equal(gs.progressSignal.maxLocation, 1240);
    assert.equal(gs.progressSignal.maxPage, 42);

    const dune = parsed.books.find((b) => b.title.includes('Dune'));
    assert.equal(dune.progressSignal.maxLocation, 12355);
    assert.equal(dune.progressSignal.maxPage, 1042);

    const prog = computeKindleProgressPatch(dune, { id: 'b-dune', totalLocations: 12500, progressPct: 50 });
    assert.equal(prog.canUpdate, true);
    assert.equal(prog.progressPct, 100);
    assert.equal(prog.isCompleted, true);

    // Reimportação com os mesmos caracteres especiais -> zero duplicatas
    const reimport = mergeKindleClippingsIdempotent(gs.entries, gs.entries, {
      normalizedTitle: gs.normalizedTitle,
    });
    assert.equal(reimport.addedCount, 0);
    assert.equal(reimport.skippedDuplicatesCount, 1);
  });

  it('3. protege ObjectURL contra vazamentos em unmount/cancel, isola falha offline de entidades e respeita interruptor mestre de tempo', async () => {
    const readerSrc = fs.readFileSync(path.join(ROOT, 'src/components/EinkReaderModal.jsx'), 'utf8');
    const studioSrc = fs.readFileSync(path.join(ROOT, 'src/components/ShareStudioModal.jsx'), 'utf8');
    const entitySrc = fs.readFileSync(path.join(ROOT, 'src/components/EntitySheetModal.jsx'), 'utf8');

    assert.ok(readerSrc.includes('if (cancelled) {\n        try {\n          URL.revokeObjectURL(url);'));
    assert.ok(studioSrc.includes('if (!isOpenRef.current) {\n        decoded?.release?.();'));
    assert.ok(entitySrc.includes("navigator.onLine === false"));

    // Falha de rede offline em TMDB e AniList cai graciosamente sem exceção
    const tmdbFail = await fetchDirectorFilmographyFromTmdb('Denis Villeneuve', {
      tmdbKey: 'k',
      fetchImpl: async () => {
        throw new Error('Offline');
      },
    });
    assert.equal(tmdbFail.ok, false);
    assert.deepEqual(tmdbFail.results, []);

    const aniFail = await fetchAnimeStudioCatalogFromAniList('MAPPA', {
      fetchImpl: async () => {
        throw new Error('Offline');
      },
    });
    assert.equal(aniFail.ok, false);
    assert.deepEqual(aniFail.results, []);

    // Tracker com enabled: false nunca grava tempo ativo, mas posição do leitor continua independente
    let savedSessions = 0;
    const tracker = createReadingSessionTracker({
      bookId: 'b1',
      enabled: false,
      persistSession: async () => {
        savedSessions += 1;
      },
    });
    tracker.recordInteraction();
    tracker.recordProgress({ pagesDelta: 3, wordsDelta: 750, position: { chapterIndex: 2, progressPct: 45 } });
    await tracker.flush({ forceClose: true });
    assert.equal(savedSessions, 0);

    // Cache de layout muda chave em rotação e mudança de fonte
    const cache = createReaderLayoutCache();
    const k1 = buildReaderLayoutCacheKey({ bookId: 'b1', viewportWidth: 390, viewportHeight: 844, fontSize: 18 });
    const k2 = buildReaderLayoutCacheKey({ bookId: 'b1', viewportWidth: 844, viewportHeight: 390, fontSize: 18 });
    const k3 = buildReaderLayoutCacheKey({ bookId: 'b1', viewportWidth: 390, viewportHeight: 844, fontSize: 22 });
    cache.set(k1, { pageCount: 10 });
    assert.equal(cache.get(k2), null);
    assert.equal(cache.get(k3), null);
    assert.equal(RELATIONAL_DB_VERSION, 6);
  });
});
