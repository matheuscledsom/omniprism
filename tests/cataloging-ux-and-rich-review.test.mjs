import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import { findForbiddenEmojisOrSymbols } from '../src/lib/emojiCheck.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import {
  exportSignedBackupPayload,
  inspectBackupPayload,
  smartMergeBackup,
} from '../src/services/backupEngine.js';
import {
  mapCatalogRowToLocalWork,
  prepareCatalogRowForCloudUpload,
} from '../src/services/omniSyncService.js';
import {
  computeSmartCollectionCounts,
  filterBySmartCollection,
  matchesSmartCollection,
  SMART_COLLECTIONS,
  sortWithPriorityQueueFirst,
} from '../src/services/smartCollectionsEngine.js';
import * as worldCatalogSchemaMod from '../src/services/worldCatalogSchema.js';
const {
  extractFilledWorldCatalogSummary,
  getWorldCatalogSchema,
  sanitizeWorldCatalogPatch,
} = worldCatalogSchemaMod;

const ROOT_DIR = process.cwd();
let tmpDir = '';
const bundledMods = {};

async function bundleComponent(relPath, outName) {
  const outfile = path.join(tmpDir, outName);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, relPath)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    packages: 'external',
    logLevel: 'silent',
  });
  return import(pathToFileURL(outfile).href);
}

describe('OMNIPRISM — Redesign da Catalogação (C1), Review Rica (C2) & Organização Inteligente (C3)', () => {
  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-c123-'));
    bundledMods.worldFields = await bundleComponent(
      'src/components/catalog/WorldCatalogFieldsSection.jsx',
      'world-fields.mjs'
    );
    bundledMods.richReview = await bundleComponent(
      'src/components/work/RichReviewComposerSheet.jsx',
      'rich-review.mjs'
    );
    bundledMods.workRating = await bundleComponent(
      'src/components/work/sections/WorkRatingSection.jsx',
      'work-rating.mjs'
    );
    bundledMods.quotesVault = await bundleComponent(
      'src/components/QuotesVaultTab.jsx',
      'quotes-vault.mjs'
    );
    bundledMods.postDetail = await bundleComponent(
      'src/components/PostDetailModal.jsx',
      'post-detail.mjs'
    );
    bundledMods.postsGrid = await bundleComponent(
      'src/components/ProfilePostsGrid.jsx',
      'posts-grid.mjs'
    );
    bundledMods.organizeSheet = await bundleComponent(
      'src/components/list/SmartOrganizeSheet.jsx',
      'organize-sheet.mjs'
    );
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('C1: valida schemas específicos dos 4 mundos, sanitização opcional e renderização sem campos genéricos', () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    const domains = ['cinema', 'reading', 'games', 'music'];
    for (const dom of domains) {
      const schema = getWorldCatalogSchema(dom);
      assert.ok(Array.isArray(schema.sections) && schema.sections.length > 0);
      const html = renderToStaticMarkup(
        React.createElement(bundledMods.worldFields.WorldCatalogFieldsSection, {
          domain: dom,
          item: { id: `w-${dom}`, domain: dom },
          schemaModOverride: worldCatalogSchemaMod,
          onPatch: () => {},
        })
      );
      assert.match(html, new RegExp(`data-testid="world-catalog-fields-${dom}"`));
      assert.equal(findForbiddenEmojisOrSymbols(html).length, 0);
    }

    const cinemaPatch = sanitizeWorldCatalogPatch('cinema', {
      watchVenue: 'IMAX',
      audioMode: 'Legendado',
      currentSeason: 2,
      totalSeasons: 4,
      currentArc: 'Arco de Shibuya',
      company: 'Com amigos',
    });
    assert.equal(cinemaPatch.watchVenue, 'IMAX');
    assert.equal(cinemaPatch.audioMode, 'Legendado');
    assert.equal(cinemaPatch.currentSeason, 2);
    assert.equal(cinemaPatch.totalSeasons, 4);
    assert.equal(cinemaPatch.currentArc, 'Arco de Shibuya');
    assert.equal(cinemaPatch.company, 'Com amigos');

    const readingPatch = sanitizeWorldCatalogPatch('reading', {
      readingMedium: 'Xteink X4 Pro',
      ownershipStatus: 'Digital',
      translatorOrEdition: 'Ed. Aleph · Trad. Maria',
      startedReadingAt: '2026-01-05',
      firstCompletedAt: '2026-01-20',
    });
    assert.equal(readingPatch.readingMedium, 'Xteink X4 Pro');
    assert.equal(readingPatch.ownershipStatus, 'digital');
    assert.equal(readingPatch.translatorOrEdition, 'Ed. Aleph · Trad. Maria');
    assert.equal(readingPatch.startedReadingAt, '2026-01-05');
    assert.equal(readingPatch.firstCompletedAt, '2026-01-20');

    const emptySummary = extractFilledWorldCatalogSummary({ domain: 'games', workType: 'game' });
    assert.equal(emptySummary.length, 0);

    const gamesSummary = extractFilledWorldCatalogSummary({
      domain: 'games',
      workType: 'game',
      gamePlatform: 'PCSX2',
      gameGoal: 'platinum_100',
      playMode: 'Singleplayer',
    });
    assert.equal(gamesSummary.length, 3);
  });

  it('C2: calcula média sugerida opcional dos sub-critérios nos 4 mundos sem sobrescrever nota própria', () => {
    const {
      WORLD_REVIEW_SUBCRITERIA,
      computeSuggestedReviewAverage,
      applySuggestedAverageToRating,
      buildRichReviewSavePatch,
      RichReviewComposerSheet,
    } = bundledMods.richReview;

    assert.deepEqual(
      WORLD_REVIEW_SUBCRITERIA.cinema.map((c) => c.label),
      ['História', 'Direção / Arte', 'Trilha Sonora', 'Ritmo']
    );
    assert.deepEqual(
      WORLD_REVIEW_SUBCRITERIA.reading.map((c) => c.label),
      ['Escrita', 'Ideias / Profundidade', 'Imersão', 'Final']
    );
    assert.deepEqual(
      WORLD_REVIEW_SUBCRITERIA.games.map((c) => c.label),
      ['Gameplay', 'História', 'Arte / Trilha', 'Replay']
    );
    assert.deepEqual(
      WORLD_REVIEW_SUBCRITERIA.music.map((c) => c.label),
      ['Produção', 'Letras', 'Coesão do Álbum', 'Replay']
    );

    // Sub-critérios vazios NÃO entram como zero
    const partialAvg = computeSuggestedReviewAverage(
      { historia: 4, direcao_arte: 5 },
      'cinema'
    );
    assert.equal(partialAvg.filledCount, 2);
    assert.equal(partialAvg.rawAverageStars, 4.5);
    assert.equal(partialAvg.suggestedStars, 4.5);
    assert.equal(partialAvg.suggestedScore100, 90);

    // Não sobrescreve quando usuário já definiu nota própria (forceApply: false)
    const preserved = applySuggestedAverageToRating(
      70,
      { gameplay: 5, historia: 5 },
      'games',
      { forceApply: false }
    );
    assert.equal(preserved.rating, 70);
    assert.equal(preserved.stars, 3.5);
    assert.equal(preserved.ratingManualOverride, true);
    assert.equal(preserved.suggestedStars, 5);

    // Aplica em 1 toque quando forceApply: true
    const applied = applySuggestedAverageToRating(
      70,
      { gameplay: 4, historia: 5, arte_trilha: 4, replay: 3 },
      'games',
      { forceApply: true }
    );
    assert.equal(applied.suggestedStars, 4);
    assert.equal(applied.rating, 80);

    const patch = buildRichReviewSavePatch(
      { id: 'w-music-1', domain: 'music', title: 'Random Access Memories' },
      {
        domain: 'music',
        mainStars: 4.5,
        subcriteria: { producao: 5, letras: 4, coesao_album: 5, replay: 4 },
        reactionTags: ['obra_prima', 'trilha_viciante'],
        favoriteQuote: 'Give life back to music.',
        notes: 'Produção analógica impecável.',
        hasSpoiler: true,
      }
    );
    assert.equal(patch.rating, 90);
    assert.equal(patch.hasSpoiler, true);
    assert.equal(patch.favoriteQuote, 'Give life back to music.');
    assert.deepEqual(patch.reactionTags, ['obra_prima', 'trilha_viciante']);
    assert.deepEqual(patch.reviewCriteria, {
      producao: 5,
      letras: 4,
      coesao_album: 5,
      replay: 4,
    });

    const sheetHtml = renderToStaticMarkup(
      React.createElement(RichReviewComposerSheet, {
        isOpen: true,
        onClose: () => {},
        item: {
          id: 'w-film-1',
          domain: 'cinema',
          title: 'Duna: Parte Dois',
          rating: 90,
          reviewCriteria: { historia: 4.5, trilha_sonora: 5 },
        },
        workDomain: 'cinema',
        onUpdateItem: () => {},
      })
    );
    assert.match(sheetHtml, /data-testid="rich-review-composer-sheet"/);
    assert.match(sheetHtml, /data-testid="rich-review-spoiler-toggle"/);
    assert.match(sheetHtml, /data-testid="rich-review-save-btn"/);
    assert.match(sheetHtml, /data-testid="rich-review-publish-btn"/);
    assert.match(sheetHtml, /data-testid="rich-review-glass-btn"/);
  });

  it('C2: oculta review, citação e post no Perfil por padrão quando hasSpoiler=true até tocar para revelar', () => {
    const spoilerWork = {
      id: 'w-spoiler',
      domain: 'cinema',
      workType: 'movie',
      title: 'O Sexto Sentido',
      rating: 90,
      hasSpoiler: true,
      favoriteQuote: 'Eu vejo pessoas mortas.',
      notes: 'O protagonista já estava morto desde o início.',
      reviewCriteria: { historia: 5, direcao_arte: 4.5 },
    };

    const ratingHtml = renderToStaticMarkup(
      React.createElement(bundledMods.workRating.WorkRatingSection, {
        item: spoilerWork,
        workDomain: 'cinema',
        domainMeta: { id: 'cinema', label: 'Cinema' },
        workVocab: { statuses: { completed: 'Visto' } },
        uiDetail: { favoriteLabel: 'Favorito' },
        onUpdateItem: () => {},
        onOpenRichReview: () => {},
      })
    );
    assert.match(ratingHtml, /data-testid="work-spoiler-reveal-btn"/);
    assert.equal(ratingHtml.includes('O protagonista já estava morto'), false);

    const quotesHtml = renderToStaticMarkup(
      React.createElement(bundledMods.quotesVault.QuotesVaultTab, {
        item: spoilerWork,
        onUpdate: () => {},
      })
    );
    assert.match(quotesHtml, /data-testid="diary-quote-spoiler-reveal-btn"/);
    assert.match(quotesHtml, /data-testid="diary-spoiler-reveal-btn"/);
    assert.equal(quotesHtml.includes('Eu vejo pessoas mortas.'), false);
    assert.equal(quotesHtml.includes('O protagonista já estava morto'), false);

    const spoilerPost = {
      id: 'post-spoiler-1',
      workId: 'w-spoiler',
      caption: 'Revelação final chocante sobre o doutor.',
      hasSpoiler: true,
      media: [],
      createdAt: '2026-03-01T12:00:00.000Z',
    };

    const gridHtml = renderToStaticMarkup(
      React.createElement(bundledMods.postsGrid.ProfilePostsGrid, {
        posts: [spoilerPost],
        items: [spoilerWork],
      })
    );
    assert.match(gridHtml, /data-testid="post-tile-spoiler-mask"/);
    assert.equal(gridHtml.includes('Revelação final chocante'), false);

    const detailHtml = renderToStaticMarkup(
      React.createElement(bundledMods.postDetail.PostDetailModal, {
        post: spoilerPost,
        linkedItem: spoilerWork,
        onClose: () => {},
      })
    );
    assert.match(detailHtml, /data-testid="post-spoiler-reveal-btn"/);
    assert.equal(detailHtml.includes('Revelação final chocante'), false);
  });

  it('C3: coleções inteligentes automáticas e destaque de Próximos da Fila no topo da fila', () => {
    const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
    const items = [
      {
        id: '1',
        title: 'Fila Normal',
        status: 'queued',
        isPriority: false,
      },
      {
        id: '2',
        title: 'Fila Prioritária',
        status: 'queued',
        isPriority: true,
      },
      {
        id: '3',
        title: 'Parado Antigo',
        status: 'playing',
        updatedAt: '2026-04-01T12:00:00.000Z',
      },
      {
        id: '4',
        title: 'Em dia',
        status: 'playing',
        updatedAt: '2026-06-10T12:00:00.000Z',
      },
      {
        id: '5',
        title: 'Favorito Máximo',
        status: 'completed',
        rating: 100,
        notes: 'Obra incrível.',
      },
      {
        id: '6',
        title: 'Abandonado',
        status: 'dropped',
        favoriteQuote: 'Nem tudo funciona.',
      },
    ];

    assert.equal(SMART_COLLECTIONS.length, 5);
    assert.deepEqual(
      filterBySmartCollection(items, 'priority_queue', { nowMs }).map((w) => w.id),
      ['2']
    );
    assert.deepEqual(
      filterBySmartCollection(items, 'stalled_30d', { nowMs }).map((w) => w.id),
      ['3']
    );
    assert.deepEqual(
      filterBySmartCollection(items, 'favorites_5_stars', { nowMs }).map((w) => w.id),
      ['5']
    );
    assert.deepEqual(
      filterBySmartCollection(items, 'with_review_or_quote', { nowMs }).map((w) => w.id),
      ['5', '6']
    );
    assert.deepEqual(
      filterBySmartCollection(items, 'dropped', { nowMs }).map((w) => w.id),
      ['6']
    );

    const counts = computeSmartCollectionCounts(items, { nowMs });
    assert.equal(counts.priority_queue, 1);
    assert.equal(counts.stalled_30d, 1);
    assert.equal(counts.favorites_5_stars, 1);
    assert.equal(counts.with_review_or_quote, 2);
    assert.equal(counts.dropped, 1);
    assert.equal(matchesSmartCollection(items[0], 'priority_queue'), false);

    const queuedOnly = items.filter((it) => it.status === 'queued');
    const sortedQueue = sortWithPriorityQueueFirst(queuedOnly, { statusFilter: 'queued' });
    assert.equal(sortedQueue[0].id, '2');

    const organizeHtml = renderToStaticMarkup(
      React.createElement(bundledMods.organizeSheet.SmartOrganizeSheet, {
        isOpen: true,
        onClose: () => {},
        items,
      })
    );
    assert.match(organizeHtml, /data-testid="smart-organize-sheet"/);
    assert.equal(findForbiddenEmojisOrSymbols(organizeHtml).length, 0);
  });

  it('C1+C2+C3: persiste todos os campos novos no backup v2 e no sync JSONB mantendo DB v6', async () => {
    const richWork = {
      id: 'work-roundtrip-1',
      domain: 'reading',
      workType: 'book',
      title: 'Duna',
      status: 'queued',
      inBacklog: true,
      rating: 95,
      ratingSource: 'manual',
      watchVenue: 'IMAX',
      audioMode: 'Legendado',
      currentArc: 'Livro I',
      company: 'Sozinho',
      readingMedium: 'Xteink X4 Pro',
      ownershipStatus: 'digital',
      translatorOrEdition: 'Ed. Aleph 2021',
      startedReadingAt: '2026-02-01',
      firstCompletedAt: '2026-02-18',
      gamePlatform: 'PCSX2',
      gameGoal: 'platinum_100',
      playMode: 'Singleplayer',
      audioVenue: 'Vinil',
      listenContext: 'Foco',
      favoriteTrack: 'Track 01',
      reviewCriteria: {
        escrita: 5,
        ideias_profundidade: 5,
        imersao: 4.5,
        final: 4.5,
      },
      reactionTags: ['imersivo', 'obra_prima'],
      favoriteQuote: 'O medo é o assassino da mente.',
      hasSpoiler: true,
      isPriority: true,
      createdAt: '2026-02-01T10:00:00.000Z',
      updatedAt: '2026-02-18T20:00:00.000Z',
    };

    // 1. Backup v2 round-trip
    const db = buildCodiceDatabase({
      items: [richWork],
      collections: [],
      profile: { name: 'Tester' },
      posts: [
        {
          id: 'post-rt-1',
          workId: richWork.id,
          caption: 'Spoiler do final de Duna',
          hasSpoiler: true,
          createdAt: '2026-02-18T21:00:00.000Z',
        },
      ],
    });
    const signedRaw = await exportSignedBackupPayload(db);
    const inspected = await inspectBackupPayload(signedRaw);
    assert.equal(inspected.ok, true);
    assert.equal(inspected.schemaVersion, '1.1-cine-codice');

    const hydrated = hydrateAppSnapshotFromDatabase(inspected.db);
    const restored = hydrated.items.find((w) => w.id === richWork.id);
    assert.ok(restored);
    assert.equal(restored.readingMedium, 'Xteink X4 Pro');
    assert.equal(restored.ownershipStatus, 'digital');
    assert.equal(restored.translatorOrEdition, 'Ed. Aleph 2021');
    assert.equal(restored.startedReadingAt, '2026-02-01');
    assert.equal(restored.firstCompletedAt, '2026-02-18');
    assert.equal(restored.favoriteQuote, 'O medo é o assassino da mente.');
    assert.equal(restored.hasSpoiler, true);
    assert.equal(restored.isPriority, true);
    assert.deepEqual(restored.reviewCriteria, richWork.reviewCriteria);
    assert.deepEqual(restored.reactionTags, ['imersivo', 'obra_prima']);
    assert.equal(hydrated.posts[0].hasSpoiler, true);

    const merged = smartMergeBackup({
      currentWorkspace: { items: [], collections: [], profile: {} },
      incomingSnapshot: hydrated,
    });
    assert.equal(merged.workspace.items[0].isPriority, true);
    assert.equal(merged.workspace.items[0].hasSpoiler, true);

    // 2. Sync JSONB round-trip (progress_data sem alterar SQL)
    const cloudPrepared = prepareCatalogRowForCloudUpload(
      richWork,
      '11111111-1111-4111-8111-111111111111'
    );
    assert.equal(cloudPrepared.ok, true);
    const cloudRow = cloudPrepared.row;
    assert.equal(cloudRow.progress_data.readingMedium, 'Xteink X4 Pro');
    assert.equal(cloudRow.progress_data.hasSpoiler, true);
    assert.equal(cloudRow.progress_data.isPriority, true);
    assert.equal(cloudRow.progress_data.favoriteQuote, 'O medo é o assassino da mente.');
    assert.deepEqual(cloudRow.progress_data.reviewCriteria, richWork.reviewCriteria);

    const fromCloud = mapCatalogRowToLocalWork(cloudRow);
    assert.equal(fromCloud.readingMedium, 'Xteink X4 Pro');
    assert.equal(fromCloud.ownershipStatus, 'digital');
    assert.equal(fromCloud.translatorOrEdition, 'Ed. Aleph 2021');
    assert.equal(fromCloud.startedReadingAt, '2026-02-01');
    assert.equal(fromCloud.firstCompletedAt, '2026-02-18');
    assert.equal(fromCloud.favoriteQuote, 'O medo é o assassino da mente.');
    assert.equal(fromCloud.hasSpoiler, true);
    assert.equal(fromCloud.isPriority, true);
    assert.deepEqual(fromCloud.reviewCriteria, richWork.reviewCriteria);
    assert.deepEqual(fromCloud.reactionTags, ['imersivo', 'obra_prima']);
  });
});
