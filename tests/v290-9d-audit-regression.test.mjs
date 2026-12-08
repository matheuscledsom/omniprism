import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildCommandPaletteEntries } from '../src/components/commandPaletteSearch.js';
import { createReaderBookmarkRecord } from '../src/lib/readerProHelpers.js';
import { computeWeeklyRhythmSummary } from '../src/lib/weeklyRhythm.js';
import {
  loadEmergencyMirror,
  saveEmergencyMirror,
} from '../src/services/backupEngine.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import {
  discoverEntityCatalogWorks,
  fetchAnimeStudioCatalogFromAniList,
  fetchDirectorFilmographyFromTmdb,
} from '../src/services/entityDiscoveryService.js';
import {
  mapCatalogRowToLocalWork,
  mapLocalWorkToCatalogRow,
  validateCatalogRowForCloud,
} from '../src/services/omniSyncService.js';
import { fetchWikidataTransmediaSuggestions } from '../src/services/transmediaGraph.js';

const ROOT_DIR = process.cwd();

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

const ALLOWED_CATALOG_WORKS_SQL_COLUMNS = new Set([
  'id',
  'user_id',
  'domain',
  'media_type',
  'title',
  'creator',
  'release_year',
  'status',
  'rating',
  'external_rating',
  'external_ids',
  'cover_url',
  'backdrop_url',
  'synopsis',
  'genres',
  'tags',
  'progress_data',
  'franchise_key',
  'favorite_rank',
  'favorite_quote_or_scene',
  'personal_notes',
  'created_at',
  'updated_at',
  'deleted_at',
]);

describe('OMNIPRISM v2.9.0 — Etapa 9D: Auditoria de Bugs, Vazamentos, Round-Trip Completo e Resiliência Offline', () => {
  it('1. Leitor EPUB protege contra corrida em trocas rápidas de capítulo e limpa abort/timers ao desmontar', () => {
    const readerSrc = readSrc('src/components/EinkReaderModal.jsx');
    const epubEngineSrc = readSrc('src/services/epubEngine.js');
    const foliateEngineSrc = readSrc('src/services/epubFoliateEngine.js');

    // Token monotônico em loadEpubChapter + guarda na promise de buildCfi
    assert.match(readerSrc, /chapterLoadTokenRef = useRef\(0\)/);
    assert.match(readerSrc, /const loadToken = \+\+chapterLoadTokenRef\.current/);
    assert.match(readerSrc, /chapterLoadTokenRef\.current !== loadToken/);
    assert.match(readerSrc, /isMountedRef\.current && chapterLoadTokenRef\.current === loadToken/);

    // Limpeza completa ao desmontar: abort de busca + clearTimeout do progressThrottleRef
    assert.match(readerSrc, /searchAbortRef\.current\?\.abort\(\)/);
    assert.match(readerSrc, /clearTimeout\(progressThrottleRef\.current\)/);
    assert.match(readerSrc, /URL\.revokeObjectURL\(url\)/);

    // Engines revogam blob URLs e destroem recursos
    assert.match(epubEngineSrc, /destroy\(\)\s*\{[\s\S]*URL\.revokeObjectURL\(url\)/);
    assert.match(foliateEngineSrc, /destroy\(\)\s*\{[\s\S]*foliateBook\.destroy\?\.\(\)/);
  });

  it('2. Round-trip integral (Supabase progress_data JSONB, Backup v2 e Emergency Mirror) de todos os campos 9A/9B sem colunas SQL extras', () => {
    const animeWork = {
      id: '11111111-1111-4111-8111-111111111111',
      domain: 'cinema',
      workType: 'anime',
      title: 'Frieren',
      studio: 'Madhouse',
      status: 'playing',
      currentSeason: 1,
      totalSeasons: 2,
      currentEpisode: 18,
      totalEpisodes: 28,
      currentArc: 'Exame de Mago de Primeira Classe',
      animeWatchMode: 'weekly',
      skippedFillersCount: 3,
      inBacklog: true,
      updatedAt: '2026-12-06T12:00:00.000Z',
    };

    const gameWork = {
      id: '22222222-2222-4222-8222-222222222222',
      domain: 'games',
      workType: 'game',
      title: 'Hollow Knight',
      studio: 'Team Cherry',
      status: 'playing',
      hoursPlayed: 32.5,
      gamePlatform: 'Steam Deck',
      gameStore: 'Steam',
      gameGoal: 'platinum_100',
      playSessions: [
        {
          id: 'ps-1',
          date: '2026-12-05',
          minutes: 90,
          hours: 1.5,
          platform: 'Steam Deck',
          note: 'Venci o Panteão do Mestre',
          createdAt: '2026-12-05T21:00:00.000Z',
        },
      ],
      inBacklog: true,
      updatedAt: '2026-12-06T12:00:00.000Z',
    };

    const movieWork = {
      id: '33333333-3333-4333-8333-333333333333',
      domain: 'cinema',
      workType: 'movie',
      title: 'Blade Runner 2049',
      director: 'Denis Villeneuve',
      status: 'completed',
      durationMinutes: 164,
      watchVenue: 'cinema',
      rereads: [{ id: 'rw-1', completedAt: '2026-12-06' }],
      notes: 'Obra-prima visual sobre memória e identidade',
      favoriteScene: 'Cena final na neve nas escadarias',
      inBacklog: true,
      updatedAt: '2026-12-06T12:00:00.000Z',
    };

    const richBookmark = createReaderBookmarkRecord({
      id: 'bm-9d-1',
      locator: { kind: 'epub', chapterIndex: 2, charOffset: 420, cfi: 'epubcfi(/6/6!/4/2/1:420)' },
      cfi: 'epubcfi(/6/6!/4/2/1:420)',
      chapterIndex: 2,
      chapterTitle: 'Capítulo 3 — O Despertar',
      page: 42,
      plainText: 'O universo inteiro cabia na palma de uma única página silenciosa, e ninguém notou.',
      charOffset: 0,
      engine: 'foliate',
    });

    const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    // A) Supabase sync: ZERO colunas SQL extras, validação OK e round-trip exato
    for (const work of [animeWork, gameWork, movieWork]) {
      const row = mapLocalWorkToCatalogRow(work, userId, { numericExternalRating: true });
      for (const col of Object.keys(row)) {
        assert.ok(
          ALLOWED_CATALOG_WORKS_SQL_COLUMNS.has(col),
          `Coluna inesperada no payload SQL de catalog_works: ${col}`
        );
      }
      const check = validateCatalogRowForCloud(row);
      assert.equal(check.ok, true, `Row inválida para nuvem: ${check.reason}`);

      const restored = mapCatalogRowToLocalWork(row);
      if (work.workType === 'anime') {
        assert.equal(restored.currentSeason, 1);
        assert.equal(restored.totalSeasons, 2);
        assert.equal(restored.currentArc, 'Exame de Mago de Primeira Classe');
        assert.equal(restored.animeWatchMode, 'weekly');
        assert.equal(restored.skippedFillersCount, 3);
      } else if (work.workType === 'game') {
        assert.equal(restored.gamePlatform, 'Steam Deck');
        assert.equal(restored.gameStore, 'Steam');
        assert.equal(restored.gameGoal, 'platinum_100');
        assert.equal(restored.playSessions.length, 1);
        assert.equal(restored.playSessions[0].note, 'Venci o Panteão do Mestre');
      } else if (work.workType === 'movie') {
        assert.equal(restored.watchVenue, 'cinema');
      }
    }

    // B) Backup v2 (buildCodiceDatabase -> hydrateAppSnapshotFromDatabase)
    const db = buildCodiceDatabase({
      items: [animeWork, gameWork, movieWork],
      bookFiles: [
        {
          id: 'book-9d-1',
          title: 'Duna',
          format: 'epub',
          bookmarks: [richBookmark],
        },
      ],
    });
    const hydrated = hydrateAppSnapshotFromDatabase(db);
    const hydratedGame = hydrated.items.find((w) => w.id === gameWork.id);
    const hydratedAnime = hydrated.items.find((w) => w.id === animeWork.id);
    const hydratedMovie = hydrated.items.find((w) => w.id === movieWork.id);
    assert.equal(hydratedGame.gameStore, 'Steam');
    assert.equal(hydratedGame.gameGoal, 'platinum_100');
    assert.equal(hydratedGame.playSessions.length, 1);
    assert.equal(hydratedAnime.currentArc, 'Exame de Mago de Primeira Classe');
    assert.equal(hydratedAnime.animeWatchMode, 'weekly');
    assert.equal(hydratedMovie.watchVenue, 'cinema');
    assert.equal(hydrated.bookFiles[0].bookmarks[0].cfi, 'epubcfi(/6/6!/4/2/1:420)');
    assert.match(hydrated.bookFiles[0].bookmarks[0].excerpt, /universo inteiro cabia/);

    // C) Emergency Mirror round-trip (preserva todos os campos 9B)
    const mirrorStore = createMemoryStorage();
    const prevLocalStorage = globalThis.localStorage;
    globalThis.localStorage = mirrorStore;
    try {
      const savedMirror = saveEmergencyMirror({
        items: [animeWork, gameWork, movieWork],
        collections: [],
      });
      assert.equal(savedMirror, true);
      const loadedMirror = loadEmergencyMirror();
      assert.ok(loadedMirror?.items?.length === 3);
      const mGame = loadedMirror.items.find((w) => w.id === gameWork.id);
      const mAnime = loadedMirror.items.find((w) => w.id === animeWork.id);
      const mMovie = loadedMirror.items.find((w) => w.id === movieWork.id);
      assert.equal(mGame.gameStore, 'Steam');
      assert.equal(mGame.playSessions.length, 1);
      assert.equal(mAnime.currentArc, 'Exame de Mago de Primeira Classe');
      assert.equal(mMovie.watchVenue, 'cinema');
    } finally {
      if (prevLocalStorage === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prevLocalStorage;
    }

    // D) Merge de marcadores no bookStorage usa cfi como chave e preserva campos ricos sem sobrescrever com vazio
    const bookStorageSrc = readSrc('src/services/bookStorage.js');
    assert.match(bookStorageSrc, /x\?\.id \|\|\s*x\?\.cfi/);
  });

  it('3. Busca Global lê campos reais notes/favoriteScene/checkpoint e Seu Ritmo contabiliza rereads reais', () => {
    const work = {
      id: 'w-notes-real',
      domain: 'cinema',
      workType: 'movie',
      title: 'Stalker',
      director: 'Andrei Tarkovsky',
      status: 'completed',
      notes: 'Reflexão filosófica sobre fé e desejo dentro da Zona.',
      favoriteScene: 'Travessia de trem até a Zona',
      checkpoint: 'Parado no quarto dos desejos',
      rereads: [{ id: 'r1', completedAt: '2026-12-05' }],
      updatedAt: '2025-01-01T00:00:00Z',
      inBacklog: true,
    };

    const byNotes = buildCommandPaletteEntries({ query: 'desejo dentro da zona', items: [work] });
    assert.ok(byNotes.some((e) => e.id === 'work-w-notes-real'));

    const byScene = buildCommandPaletteEntries({ query: 'travessia de trem', items: [work] });
    assert.ok(byScene.some((e) => e.id === 'work-w-notes-real'));

    const rhythm = computeWeeklyRhythmSummary({
      items: [
        work,
        {
          id: 'g-rhythm-real',
          domain: 'games',
          workType: 'game',
          title: 'Hollow Knight',
          status: 'playing',
          playSessions: [{ id: 'ps-r', date: '2026-12-06', minutes: 90, hours: 1.5 }],
          inBacklog: true,
        },
      ],
      nowMs: Date.parse('2026-12-06T12:00:00Z'),
    });
    assert.equal(rhythm.hasActivity, true);
    assert.equal(rhythm.cinemaRewatchesCount, 1);
    assert.equal(rhythm.cinemaLabel, '1 título');
    assert.equal(rhythm.gamesMinutes, 90);
    assert.equal(rhythm.gamesLabel, '1h 30m');
    assert.equal(rhythm.activeDaysCount, 2);
  });

  it('4. Modo offline degrada graciosamente (sem chamar rede nem lançar erro) em Wikidata, Diretores/Estúdios e Busca Global', async () => {
    let fetchCalls = 0;
    const forbiddenFetch = async () => {
      fetchCalls += 1;
      throw new Error('Rede não deveria ser chamada offline');
    };

    const wikidataOffline = await fetchWikidataTransmediaSuggestions(
      { id: 'w1', title: 'Duna', franchiseName: 'Duna' },
      { allItems: [], fetchImpl: forbiddenFetch, isOnline: false }
    );
    assert.equal(wikidataOffline.ok, false);
    assert.equal(wikidataOffline.offline, true);
    assert.deepEqual(wikidataOffline.suggestions, []);

    const directorOffline = await fetchDirectorFilmographyFromTmdb('Denis Villeneuve', {
      fetchImpl: forbiddenFetch,
      isOnline: false,
    });
    assert.equal(directorOffline.ok, false);
    assert.equal(directorOffline.offline, true);
    assert.deepEqual(directorOffline.results, []);

    const studioOffline = await fetchAnimeStudioCatalogFromAniList('Madhouse', {
      fetchImpl: forbiddenFetch,
      isOnline: false,
    });
    assert.equal(studioOffline.ok, false);
    assert.equal(studioOffline.offline, true);
    assert.deepEqual(studioOffline.results, []);

    const entityOffline = await discoverEntityCatalogWorks({
      name: 'Studio Ghibli',
      role: 'studio',
      domain: 'cinema',
      fetchImpl: forbiddenFetch,
      isOnline: false,
    });
    assert.equal(entityOffline.ok, false);
    assert.equal(entityOffline.offline, true);
    assert.equal(fetchCalls, 0, 'Nenhuma chamada HTTP deve disparar quando isOnline === false');
  });
});
