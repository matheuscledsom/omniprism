import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  exportBookClippingsFormat,
  exportBookHighlightsToMarkdown,
  mergeExternalReadingProgress,
  normalizeEinkDevicesList,
  pickContinueReadingBook,
  removeEinkDevice,
  upsertEinkDevice,
} from '../src/lib/einkSyncSeeds.js';
import {
  findInlineDuplicateInCatalog,
  parsePastedWorkLinkOrIsbn,
} from '../src/lib/quickImportLinkParser.js';
import {
  computeOneTapCardProgressPatch,
  getOneTapCardQuickAction,
} from '../src/lib/quickProgress.js';
import {
  applyFlashcardDecision,
  buildFlashcardsQueue,
  summarizeVocabularyMastery,
} from '../src/lib/vocabularyFlashcards.js';
import {
  OMNIPRISM_LAST_BACKUP_AT_KEY,
  exportSignedBackupPayload,
  getLocalBackup14DayStatus,
  recordBackupExportTimestamp,
} from '../src/services/backupEngine.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';

function makeMemoryStorage() {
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
    clear() {
      map.clear();
    },
  };
}

describe('Fase 8B — QoL + Sementes Arquiteturais Kindle & Xteink', () => {
  it('1. Ação rápida de 1 toque: +1 ep, +15 págs concluindo em 100%, +5% sem total e +30 min em games', () => {
    // Série episódica: +1 ep e conclui no último episódio
    const series = {
      id: 'w-series',
      domain: 'cinema',
      workType: 'series',
      title: 'Andor',
      status: 'playing',
      currentSeason: 1,
      currentEpisode: 11,
      totalSeasons: 1,
      totalEpisodes: 12,
      watchedEpisodes: {},
    };
    const seriesAct = getOneTapCardQuickAction(series);
    assert.equal(seriesAct.label, '+1 ep');
    const seriesPlan = computeOneTapCardProgressPatch(series, { todayIso: '2026-12-06' });
    assert.equal(seriesPlan.patch.currentEpisode, 12);
    assert.equal(seriesPlan.patch.status, 'completed');
    assert.equal(seriesPlan.patch.progress, 100);
    assert.equal(seriesPlan.completed, true);

    // Livro com totalPages: +15 págs concluindo automaticamente ao atingir 100%
    const bookWithTotal = {
      id: 'w-book-total',
      domain: 'reading',
      workType: 'book',
      title: 'Duna',
      status: 'playing',
      pagesRead: 490,
      totalPages: 500,
    };
    assert.equal(getOneTapCardQuickAction(bookWithTotal).label, '+15 págs');
    const bookPlan = computeOneTapCardProgressPatch(bookWithTotal, { todayIso: '2026-12-06' });
    assert.equal(bookPlan.patch.pagesRead, 500);
    assert.equal(bookPlan.patch.progress, 100);
    assert.equal(bookPlan.patch.status, 'completed');
    assert.equal(bookPlan.patch.firstCompletedAt, '2026-12-06');

    // Livro sem totalPages: +5%
    const bookNoTotal = {
      id: 'w-book-pct',
      domain: 'reading',
      workType: 'book',
      title: 'O Hobbit',
      status: 'playing',
      progress: 40,
      totalPages: null,
    };
    assert.equal(getOneTapCardQuickAction(bookNoTotal).label, '+5%');
    const pctPlan = computeOneTapCardProgressPatch(bookNoTotal, { todayIso: '2026-12-06' });
    assert.equal(pctPlan.patch.progress, 45);
    assert.equal(pctPlan.patch.status, 'playing');

    // Game: +30 min (+0.5h)
    const game = {
      id: 'w-game',
      domain: 'games',
      workType: 'game',
      title: 'Hollow Knight',
      status: 'playing',
      hoursPlayed: 12.5,
    };
    assert.equal(getOneTapCardQuickAction(game).label, '+30 min');
    const gamePlan = computeOneTapCardProgressPatch(game, { todayIso: '2026-12-06' });
    assert.equal(gamePlan.patch.hoursPlayed, 13);
    assert.equal(gamePlan.patch.status, 'playing');

    // Obra concluída não mostra ação rápida de 1 toque
    assert.equal(getOneTapCardQuickAction({ ...game, status: 'completed' }), null);
  });

  it('2. Chip único "Continuar Leitura" seleciona o livro em andamento mais recente com arquivo local', () => {
    const books = [
      {
        id: 'b-done',
        title: 'Concluído',
        status: 'completed',
        progress: 100,
        hasLocalFile: true,
        lastReadAt: '2026-12-06T12:00:00Z',
      },
      {
        id: 'b-nodoc',
        title: 'Sem arquivo',
        status: 'reading',
        progress: 60,
        hasLocalFile: false,
        lastReadAt: '2026-12-06T11:00:00Z',
      },
      {
        id: 'b-older',
        title: 'Memórias Póstumas',
        status: 'reading',
        progress: 22,
        hasLocalFile: true,
        lastReadAt: '2026-12-04T10:00:00Z',
      },
      {
        id: 'b-recent',
        title: 'Grande Sertão: Veredas',
        status: 'reading',
        progress: 64,
        hasLocalFile: true,
        lastReadAt: '2026-12-06T09:30:00Z',
      },
    ];

    const picked = pickContinueReadingBook(books);
    assert.ok(picked);
    assert.equal(picked.book.id, 'b-recent');
    assert.equal(picked.progressPct, 64);
    assert.equal(picked.label, 'Continuar: Grande Sertão: Veredas · 64%');

    const myLibSrc = fs.readFileSync(
      path.resolve('src/components/MyLibrarySection.jsx'),
      'utf8'
    );
    assert.match(myLibSrc, /library-continue-reading-chip/);
  });

  it('3. Detecção inline de duplicata (título normalizado + mundo) e extração de URL/ISBN colada', () => {
    const catalog = [
      { id: '1', domain: 'reading', title: 'Grande Sertão: Veredas', status: 'playing', inBacklog: true },
      { id: '2', domain: 'cinema', title: 'Duna: Parte Dois', status: 'completed', inBacklog: true },
    ];

    const dupReading = findInlineDuplicateInCatalog(
      { domain: 'reading', title: 'grande sertao veredas' },
      catalog
    );
    assert.ok(dupReading);
    assert.equal(dupReading.item.id, '1');
    assert.match(dupReading.message, /Já está na sua Estante \(/);

    // Mesmo título em mundo diferente NÃO dispara falso positivo
    const differentWorld = findInlineDuplicateInCatalog(
      { domain: 'games', title: 'Grande Sertão: Veredas' },
      catalog
    );
    assert.equal(differentWorld, null);

    // Extração de URLs suportadas e ISBN
    const steam = parsePastedWorkLinkOrIsbn(
      'https://store.steampowered.com/app/1245620/ELDEN_RING/'
    );
    assert.equal(steam.matched, true);
    assert.equal(steam.provider, 'steam');
    assert.equal(steam.suggestedDomain, 'games');
    assert.equal(steam.externalId, '1245620');
    assert.equal(steam.cleanQuery, 'ELDEN RING');

    const imdb = parsePastedWorkLinkOrIsbn('https://www.imdb.com/title/tt0133093/?ref_=nv');
    assert.equal(imdb.matched, true);
    assert.equal(imdb.provider, 'imdb');
    assert.equal(imdb.suggestedDomain, 'cinema');
    assert.equal(imdb.externalId, 'tt0133093');

    const letterboxd = parsePastedWorkLinkOrIsbn('https://letterboxd.com/film/dune-part-two/');
    assert.equal(letterboxd.matched, true);
    assert.equal(letterboxd.provider, 'letterboxd');
    assert.equal(letterboxd.cleanQuery, 'dune part two');

    const goodreads = parsePastedWorkLinkOrIsbn(
      'https://www.goodreads.com/book/show/44767458-dune'
    );
    assert.equal(goodreads.matched, true);
    assert.equal(goodreads.provider, 'goodreads');
    assert.equal(goodreads.suggestedDomain, 'reading');
    assert.equal(goodreads.cleanQuery, 'dune');

    const spotify = parsePastedWorkLinkOrIsbn(
      'https://open.spotify.com/intl-pt/album/4LH4d3cOWNNsVw41Gqt2kv'
    );
    assert.equal(spotify.matched, true);
    assert.equal(spotify.provider, 'spotify');
    assert.equal(spotify.suggestedDomain, 'music');
    assert.equal(spotify.externalId, '4LH4d3cOWNNsVw41Gqt2kv');

    const isbn = parsePastedWorkLinkOrIsbn('ISBN 978-85-359-0277-8');
    assert.equal(isbn.matched, true);
    assert.equal(isbn.provider, 'isbn');
    assert.equal(isbn.suggestedDomain, 'reading');
    assert.equal(isbn.isbn, '9788535902778');
  });

  it('4. Flashcards silenciosos de vocabulário priorizam pendentes, atualizam Dominei/Revisar depois e são lazy-load', () => {
    const vocab = [
      { id: 'v1', word: 'efêmero', definition: 'passageiro', context: 'Tudo é efêmero.', mastered: true },
      { id: 'v2', word: 'insólito', definition: 'incomum', context: 'Um gesto insólito.', mastered: false },
      { id: 'v3', word: 'vereda', definition: 'caminho estreito', context: 'Nas veredas do sertão.', mastered: false },
    ];

    const queue = buildFlashcardsQueue(vocab);
    assert.equal(queue[0].mastered, false);
    assert.equal(queue[queue.length - 1].id, 'v1');

    const afterMastered = applyFlashcardDecision(vocab, 'v2', 'mastered', '2026-12-06T16:00:00Z');
    const v2 = afterMastered.find((e) => e.id === 'v2');
    assert.equal(v2.mastered, true);
    assert.equal(v2.reviewCount, 1);

    const afterLater = applyFlashcardDecision(afterMastered, 'v2', 'review_later', '2026-12-06T16:05:00Z');
    const v2Later = afterLater.find((e) => e.id === 'v2');
    assert.equal(v2Later.mastered, false);
    assert.equal(v2Later.reviewCount, 2);

    const summary = summarizeVocabularyMastery(afterMastered);
    assert.deepEqual(summary, { total: 3, mastered: 2, pending: 1 });

    // Verifica lazy-load no Leitor, Biblioteca e globIgnores no vite.config.js
    const viteSrc = fs.readFileSync(path.resolve('vite.config.js'), 'utf8');
    assert.match(viteSrc, /VocabularyFlashcardsSheet-\*\.js/);
    const readerSrc = fs.readFileSync(path.resolve('src/components/EinkReaderModal.jsx'), 'utf8');
    assert.match(readerSrc, /import\('\.\/VocabularyFlashcardsSheet\.jsx'\)/);
  });

  it('5. Lembrete discreto de backup local (14 dias + > 10 obras) usando omniprism_last_backup_at', () => {
    const storage = makeMemoryStorage();
    const prevLs = globalThis.localStorage;
    globalThis.localStorage = storage;
    try {
      const t0 = Date.parse('2026-11-01T12:00:00Z');
      recordBackupExportTimestamp(t0);
      assert.equal(storage.getItem(OMNIPRISM_LAST_BACKUP_AT_KEY), '2026-11-01T12:00:00.000Z');

      // Com <= 10 obras, não dispara alerta mesmo após 20 dias
      const fewItems = getLocalBackup14DayStatus({
        itemCount: 10,
        nowMs: t0 + 20 * 86400000,
        storage,
      });
      assert.equal(fewItems.shouldRemind, false);

      // Com > 10 obras e apenas 10 dias, não dispara
      const recent = getLocalBackup14DayStatus({
        itemCount: 15,
        nowMs: t0 + 10 * 86400000,
        storage,
      });
      assert.equal(recent.shouldRemind, false);

      // Com > 10 obras e >= 14 dias, dispara
      const stale = getLocalBackup14DayStatus({
        itemCount: 15,
        nowMs: t0 + 15 * 86400000,
        storage,
      });
      assert.equal(stale.shouldRemind, true);
      assert.equal(stale.daysWithoutBackup, 15);
    } finally {
      if (prevLs === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prevLs;
    }

    const drawerSrc = fs.readFileSync(
      path.resolve('src/components/ProfileSettingsDrawer.jsx'),
      'utf8'
    );
    assert.match(drawerSrc, /settings-backup-14d-reminder/);
    assert.match(drawerSrc, /Exportar backup agora/);
  });

  it('6. Sementes E-ink: Markdown/Clippings, mergeExternalReadingProgress sem regressão e einkDevices no backup v2', async () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    // 6A. Exportação Markdown & Clippings
    const book = {
      title: 'Duna',
      author: 'Frank Herbert',
      progress: 72,
      highlights: [
        {
          id: 'h1',
          chapter: 'Livro I',
          location: '1234-1240',
          text: 'O medo é o assassino da mente.',
          note: 'Litania contra o medo.',
          addedAt: '2026-12-05T20:00:00Z',
        },
      ],
      vocabulary: [
        {
          id: 'v1',
          word: 'gom jabbar',
          definition: 'agulha envenenada usada no teste humano',
          context: 'Isto é o gom jabbar.',
          mastered: true,
        },
      ],
    };
    const md = exportBookHighlightsToMarkdown(book, { exportedAt: '2026-12-06T12:00:00Z' });
    assert.match(md, /# Duna/);
    assert.match(md, /> O medo é o assassino da mente\./);
    assert.match(md, /\*\*Nota:\*\* Litania contra o medo\./);
    assert.match(md, /\*\*gom jabbar\*\* _\(dominada\)_/);

    const clippings = exportBookClippingsFormat(book, { exportedAt: '2026-12-06T12:00:00Z' });
    assert.match(clippings, /Duna \(Frank Herbert\)/);
    assert.match(clippings, /Location 1234-1240/);
    assert.match(clippings, /==========/);

    // 6B. mergeExternalReadingProgress: avança quando mais recente, protege contra regressão acidental
    const local = {
      pct: 64,
      location: 'loc:4200',
      updatedAt: '2026-12-05T18:00:00Z',
      source: 'internal',
    };
    const newerAdvance = mergeExternalReadingProgress(local, {
      pct: 78,
      location: 'loc:5100',
      updatedAt: '2026-12-06T10:00:00Z',
      source: 'kindle',
    });
    assert.equal(newerAdvance.adoptedExternal, true);
    assert.equal(newerAdvance.pct, 78);
    assert.equal(newerAdvance.source, 'kindle');
    assert.equal(newerAdvance.reason, 'external-newer-advance');

    const accidentalRegression = mergeExternalReadingProgress(local, {
      pct: 2,
      location: 'loc:120',
      updatedAt: '2026-12-06T12:00:00Z',
      source: 'xteink',
    });
    assert.equal(accidentalRegression.adoptedExternal, false);
    assert.equal(accidentalRegression.pct, 64);
    assert.equal(accidentalRegression.reason, 'regression-protected');

    const completedCrossDevice = mergeExternalReadingProgress(local, {
      pct: 99,
      location: 'loc:6500',
      updatedAt: '2026-12-06T14:00:00Z',
      source: 'kindle',
    });
    assert.equal(completedCrossDevice.status, 'completed');

    // 6C. Schema einkDevices no backup v2 (sem subir RELATIONAL_DB_VERSION)
    let devices = normalizeEinkDevicesList([]);
    devices = upsertEinkDevice(devices, {
      id: 'dev-x4',
      type: 'xteink-x4-pro',
      label: 'Meu Leitor Compacto',
      lastSyncedAt: '2026-12-06T15:00:00Z',
      preferredFormat: 'epub',
    });
    devices = upsertEinkDevice(devices, {
      id: 'dev-kobo',
      type: 'kobo',
      label: 'Kobo Libra',
      preferredFormat: 'kepub',
    });
    assert.equal(devices.length, 2);
    assert.equal(removeEinkDevice(devices, 'dev-kobo').length, 1);

    const db = buildCodiceDatabase({
      items: [],
      profile: { displayName: 'Leitor E-ink', einkDevices: devices },
    });
    const signed = await exportSignedBackupPayload(db);
    assert.equal(signed.format, 'omniprism-backup-v2');
    const hydrated = hydrateAppSnapshotFromDatabase(signed);
    assert.equal(hydrated.profile.einkDevices.length, 2);
    assert.equal(hydrated.profile.einkDevices[0].type, 'xteink-x4-pro');
    assert.equal(hydrated.profile.einkDevices[1].preferredFormat, 'kepub');
  });
});
