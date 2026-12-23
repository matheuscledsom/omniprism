import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import {
  buildUnifiedCollectionCards,
  computeCollectionCardMetrics,
  detectUnlinkedSeriesCandidates,
  mergeVisualFolders,
  migrateLegacyCollectionToVisualFolder,
  sanitizeFolderWorkIds,
  upsertVisualFolder,
} from '../src/lib/visualCollectionsModel.js';
import {
  buildFolderSurfaceTokens,
  clearPaletteCacheForTests,
  extractAdaptiveTintFromCover,
} from '../src/services/collectionPaletteService.js';
import {
  exportSignedBackupPayload,
  inspectBackupPayload,
  loadEmergencyMirror,
  saveEmergencyMirror,
  smartMergeBackup,
} from '../src/services/backupEngine.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import { prepareCatalogRowForCloudUpload } from '../src/services/omniSyncService.js';

describe('OMNIPRISM v2.15.0 — Etapa P1: Modelo Unificado de Pastas, Paleta & Persistência', () => {
  it('1. merge idempotente, teto de 3 fixadas, poda de órfãos e merge sem duplicar universeId', () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    let state = [];
    for (let i = 1; i <= 4; i += 1) {
      const res = upsertVisualFolder(state, {
        id: `vf-${i}`,
        name: `Pasta ${i}`,
        pinned: true,
        updatedAt: `2026-12-0${i}T10:00:00.000Z`,
      });
      state = res.folders;
      if (i === 4) {
        assert.deepEqual(res.unpinnedIds, ['vf-1']);
      }
    }
    const pinnedCount = state.filter((f) => f.pinned).length;
    assert.equal(pinnedCount, 3);
    assert.equal(state.find((f) => f.id === 'vf-1')?.pinned, false);

    // Merge idempotente preserva mais recente e deduplica orderedWorkIds
    const merged = mergeVisualFolders(
      [
        {
          id: 'vf-a',
          name: 'Duna',
          orderedWorkIds: ['w1', 'w2'],
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      [
        {
          id: 'vf-a',
          name: 'Duna Saga',
          orderedWorkIds: ['w2', 'w3'],
          updatedAt: '2026-12-05T10:00:00.000Z',
        },
      ]
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].name, 'Duna Saga');
    assert.deepEqual(merged[0].orderedWorkIds, ['w2', 'w3', 'w1']);

    // Poda de IDs órfãos sem mutar entrada
    const pruned = sanitizeFolderWorkIds(
      { id: 'vf-p', orderedWorkIds: ['w1', 'deleted-work', 'w2', 'w1'] },
      new Set(['w1', 'w2'])
    );
    assert.deepEqual(pruned.orderedWorkIds, ['w1', 'w2']);

    // Merge automático com universeId sem duplicar cartão
    const items = [
      { id: 'u1', title: 'Senhor dos Anéis 1', domain: 'reading', universeId: 'univ:lotr', universeName: 'Terra-média', status: 'completed', inBacklog: true },
      { id: 'u2', title: 'Senhor dos Anéis 2', domain: 'reading', universeId: 'univ:lotr', universeName: 'Terra-média', status: 'playing', inBacklog: true },
      { id: 's1', title: 'Matrix 1', domain: 'cinema', universeId: 'univ:matrix', universeName: 'Matrix', status: 'completed', inBacklog: true },
      { id: 's2', title: 'Matrix 2', domain: 'cinema', universeId: 'univ:matrix', universeName: 'Matrix', status: 'queued', inBacklog: true },
    ];
    const cards = buildUnifiedCollectionCards(
      [
        {
          id: 'manual-lotr',
          name: 'Minha Coleção Terra-média',
          linkedUniverseId: 'univ:lotr',
          orderedWorkIds: ['u1'],
        },
      ],
      items
    );
    assert.equal(cards.length, 2);
    const lotrCard = cards.find((c) => c.folder.id === 'manual-lotr');
    assert.ok(lotrCard);
    assert.deepEqual(lotrCard.folder.orderedWorkIds, ['u1', 'u2']);
    assert.equal(cards.some((c) => c.folder.id === 'auto-universe:univ:matrix'), true);

    const candidates = detectUnlinkedSeriesCandidates(items, [{ linkedUniverseId: 'univ:lotr' }]);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].universeId, 'univ:matrix');
  });

  it('2. computeCollectionCardMetrics: aspectVariant 1:1 vs 2:3, nextUpWorkId, averageRating e ritmo estritamente condicional', () => {
    const nowMs = Date.parse('2026-12-01T12:00:00.000Z');
    const musicItems = new Map([
      ['m1', { id: 'm1', domain: 'music', workType: 'album', status: 'completed', rating: 90 }],
      ['m2', { id: 'm2', domain: 'music', workType: 'album', status: 'playing', rating: 80 }],
    ]);
    const musicMetrics = computeCollectionCardMetrics(
      { id: 'vf-m', worldScope: 'music', orderedWorkIds: ['m1', 'm2'] },
      musicItems,
      { nowMs }
    );
    assert.equal(musicMetrics.aspectVariant, 'square');
    assert.equal(musicMetrics.nextUpWorkId, 'm2');
    assert.equal(musicMetrics.averageRating, 4.3);
    assert.equal(musicMetrics.paceHint, null);

    // Mista com música + livro deve ser portrait (2:3)
    const mixedItems = new Map([
      ['m1', { id: 'm1', domain: 'music', workType: 'album', status: 'completed' }],
      ['b1', { id: 'b1', domain: 'reading', workType: 'book', status: 'queued', totalPages: 300, pagesRead: 0 }],
    ]);
    const mixedMetrics = computeCollectionCardMetrics(
      { id: 'vf-mix', worldScope: 'all', orderedWorkIds: ['m1', 'b1'] },
      mixedItems,
      { nowMs }
    );
    assert.equal(mixedMetrics.aspectVariant, 'portrait');
    assert.equal(mixedMetrics.nextUpWorkId, 'b1');
    assert.equal(mixedMetrics.averageRating, null);
    assert.equal(mixedMetrics.paceHint, null);

    // Livros com targetDate -> pág/dia
    const bookItems = new Map([
      ['b1', { id: 'b1', domain: 'reading', workType: 'book', status: 'playing', totalPages: 400, pagesRead: 100 }],
    ]);
    const bookMetrics = computeCollectionCardMetrics(
      { id: 'vf-b', worldScope: 'books', orderedWorkIds: ['b1'], targetDate: '2026-12-10' },
      bookItems,
      { nowMs }
    );
    assert.equal(bookMetrics.paceHint, '30 pág/dia');

    // 100% concluída -> paceHint deve ser null mesmo com targetDate
    const doneItems = new Map([
      ['b1', { id: 'b1', domain: 'reading', workType: 'book', status: 'completed', totalPages: 400, pagesRead: 400 }],
    ]);
    const doneMetrics = computeCollectionCardMetrics(
      { id: 'vf-done', worldScope: 'books', orderedWorkIds: ['b1'], targetDate: '2026-12-10' },
      doneItems,
      { nowMs }
    );
    assert.equal(doneMetrics.isCompleted, true);
    assert.equal(doneMetrics.paceHint, null);

    // Séries com targetDate -> ep/dia
    const seriesItems = new Map([
      ['s1', { id: 's1', domain: 'cinema', workType: 'series', status: 'playing', totalEpisodes: 20, currentEpisode: 10 }],
    ]);
    const seriesMetrics = computeCollectionCardMetrics(
      { id: 'vf-s', worldScope: 'cinema', orderedWorkIds: ['s1'], targetDate: '2026-12-10' },
      seriesItems,
      { nowMs }
    );
    assert.equal(seriesMetrics.paceHint, '1 ep/dia');
  });

  it('3. collectionPaletteService: contraste WCAG AA (>= 4.5:1) em Claro e OLED e fallback gracioso sem DOM', async () => {
    clearPaletteCacheForTests();
    const tint = await extractAdaptiveTintFromCover('https://example.com/blocked-cors.jpg', 'games');
    assert.equal(tint.source, 'fallback');
    assert.match(tint.hex, /^#[0-9a-f]{6}$/i);

    for (const preset of ['amber', 'cobalt', 'emerald', 'crimson', 'plum', 'slate']) {
      const lightTokens = buildFolderSurfaceTokens(preset, 'white');
      const darkTokens = buildFolderSurfaceTokens(preset, 'dark');
      assert.ok(lightTokens.contrastRatio >= 4.5, `Claro texto ${preset}: ${lightTokens.contrastRatio}`);
      assert.ok(lightTokens.accentContrastRatio >= 4.5, `Claro accent ${preset}: ${lightTokens.accentContrastRatio}`);
      assert.ok(darkTokens.contrastRatio >= 4.5, `OLED texto ${preset}: ${darkTokens.contrastRatio}`);
      assert.ok(darkTokens.accentContrastRatio >= 4.5, `OLED accent ${preset}: ${darkTokens.accentContrastRatio}`);
    }
  });

  it('4. round-trip backup v2, espelho de emergência, migração suave e sync JSONB sem SQL novo', async () => {
    const legacy = { id: 'col-leg-1', name: 'Clássicos', workOrder: ['w1'], createdAt: '2026-01-01T00:00:00.000Z' };
    const migrated = migrateLegacyCollectionToVisualFolder(legacy, [
      { id: 'w1', title: 'Obra 1', collectionIds: ['col-leg-1'] },
    ]);
    assert.equal(migrated.id, 'col-leg-1');
    assert.deepEqual(migrated.orderedWorkIds, ['w1']);

    const folder = {
      id: 'vf-rt-1',
      name: 'Cosmere',
      kind: 'manual',
      role: 'saga',
      worldScope: 'books',
      linkedUniverseId: 'univ:cosmere',
      orderedWorkIds: ['w1'],
      orderMode: 'chronological',
      pinned: true,
      targetDate: '2026-12-31',
      accentOverride: 'amber',
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    };
    const work = {
      id: 'w1',
      domain: 'reading',
      workType: 'book',
      title: 'O Caminho dos Reis',
      collectionIds: ['vf-rt-1'],
      inBacklog: true,
    };

    const db = buildCodiceDatabase({
      items: [work],
      collections: [legacy],
      visualFolders: [folder],
    });
    const signed = await exportSignedBackupPayload(db);
    const inspected = await inspectBackupPayload(signed);
    assert.equal(inspected.ok, true);
    const hydrated = hydrateAppSnapshotFromDatabase(inspected.db);
    assert.equal(hydrated.visualFolders.length, 1);
    assert.equal(hydrated.visualFolders[0].name, 'Cosmere');
    assert.equal(hydrated.visualFolders[0].pinned, true);
    assert.equal(hydrated.visualFolders[0].targetDate, '2026-12-31');

    const merged = smartMergeBackup({
      currentWorkspace: { items: [], collections: [], visualFolders: [] },
      incomingSnapshot: hydrated,
    });
    assert.equal(merged.workspace.visualFolders.length, 1);

    // Espelho de emergência
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
    assert.equal(
      saveEmergencyMirror({ items: [work], collections: [legacy], visualFolders: [folder] }),
      true
    );
    const mirror = loadEmergencyMirror();
    assert.equal(mirror.ok, true);
    assert.equal(mirror.visualFolders.length, 1);
    assert.equal(mirror.visualFolders[0].id, 'vf-rt-1');

    // Payload de sync envia collectionIds dentro de progress_data sem colunas SQL novas
    const cloud = prepareCatalogRowForCloudUpload(work, '11111111-1111-4111-8111-111111111111');
    assert.equal(cloud.ok, true);
    assert.deepEqual(cloud.row.progress_data.collectionIds, ['vf-rt-1']);
  });
});
