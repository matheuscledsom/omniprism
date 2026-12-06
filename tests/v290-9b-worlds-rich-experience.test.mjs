import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import { buildAddReexperiencePatch } from '../src/lib/akashicFields.js';
import {
  advanceSmartEpisodeWithSeasonRollover,
  appendGamePlaySession,
  buildWorldContextualFilters,
  formatMovieDurationHm,
  formatSeriesSeasonEpisodePill,
  getAnimeWatchModeLabel,
  getMovieWatchVenueLabel,
  matchesWorldContextualFilter,
} from '../src/lib/worldExperienceHelpers.js';
import {
  exportSignedBackupPayload,
  loadEmergencyMirror,
  saveEmergencyMirror,
} from '../src/services/backupEngine.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import {
  mapCatalogRowToLocalWork,
  mapLocalWorkToCatalogRow,
} from '../src/services/omniSyncService.js';

function makeMemoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
  };
}

describe('v2.9.0 Etapa 9B — Experiência Rica para Filmes, Séries, Anime & Jogos', () => {
  it('1. Séries & Anime: virada automática de temporada, conclusão na última temporada e pílula T2 · Ep 14/24', () => {
    const anime = {
      id: 'w-anime-1',
      domain: 'cinema',
      workType: 'anime',
      title: 'Jujutsu Kaisen',
      status: 'playing',
      currentSeason: 1,
      totalSeasons: 2,
      currentEpisode: 24,
      totalEpisodes: 47,
      episodesPerSeason: [24, 23],
      currentArc: 'Incidente de Shibuya',
      animeWatchMode: 'weekly',
      skippedFillersCount: 3,
      watchedEpisodes: { 1: [24] },
    };

    assert.equal(formatSeriesSeasonEpisodePill(anime), 'T1 · Ep 24/24');
    assert.equal(getAnimeWatchModeLabel('weekly'), 'Em exibição semanal');

    // Último episódio da T1 -> vira automaticamente para T2 Ep 1
    const rollover = advanceSmartEpisodeWithSeasonRollover(anime, { todayIso: '2026-12-06' });
    assert.equal(rollover.rolledOverSeason, true);
    assert.equal(rollover.completedWork, false);
    assert.equal(rollover.patch.currentSeason, 2);
    assert.equal(rollover.patch.currentEpisode, 1);
    assert.equal(rollover.pillLabel, 'T2 · Ep 1/23');

    // Penúltimo episódio da última temporada -> conclui a obra ao avançar para o último
    const finalStage = {
      ...anime,
      currentSeason: 2,
      currentEpisode: 22,
    };
    const finish = advanceSmartEpisodeWithSeasonRollover(finalStage, { todayIso: '2026-12-06' });
    assert.equal(finish.completedWork, true);
    assert.equal(finish.patch.status, 'completed');
    assert.equal(finish.patch.progress, 100);
    assert.equal(finish.patch.firstCompletedAt, '2026-12-06');
  });

  it('2. Jogos: sessão de jogatina soma hoursPlayed, alimenta timeline playSessions e suporta Desfazer', () => {
    const game = {
      id: 'w-game-1',
      domain: 'games',
      workType: 'game',
      title: 'Elden Ring',
      status: 'playing',
      hoursPlayed: 42.5,
      platform: 'PC',
      gamePlatform: 'PC',
      gameStore: 'Steam',
      gameGoal: 'platinum_100',
      playSessions: [],
    };

    const res = appendGamePlaySession(game, {
      minutes: 90,
      note: 'Derrotei o chefe da área norte',
      date: '2026-12-06',
      platform: 'PC',
    });

    assert.equal(res.patch.hoursPlayed, 44);
    assert.equal(res.patch.playSessions.length, 1);
    assert.equal(res.patch.playSessions[0].minutes, 90);
    assert.equal(res.patch.playSessions[0].note, 'Derrotei o chefe da área norte');
    assert.equal(res.undoSnapshot.hoursPlayed, 42.5);
    assert.equal(res.undoSnapshot.playSessions.length, 0);
  });

  it('3. Filmes: duração Xh Ym, local de exibição e reassistida com data e nota comparativa', () => {
    const movie = {
      id: 'w-movie-1',
      domain: 'cinema',
      workType: 'movie',
      title: 'Blade Runner 2049',
      director: 'Denis Villeneuve',
      releaseYear: 2017,
      runtimeMinutes: 164,
      watchVenue: 'cinema',
      rating: 90,
      reexperiences: [],
    };

    assert.equal(formatMovieDurationHm(movie), '2h 44m');
    assert.equal(getMovieWatchVenueLabel(movie.watchVenue), 'Cinema');

    const rewatch = buildAddReexperiencePatch(movie, {
      date: '2026-12-06',
      rating: 100,
      note: 'Ainda melhor em IMAX',
    });
    assert.ok(rewatch);
    assert.equal(rewatch.patch.reexperiences.length, 1);
    assert.equal(rewatch.patch.reexperiences[0].date, '2026-12-06');
    assert.equal(rewatch.patch.reexperiences[0].rating, 100);
  });

  it('4. Filtros contextuais por mundo na Estante: vazios em "Todos" e precisos em Jogos/Cinema/Livros', () => {
    assert.deepEqual(buildWorldContextualFilters('all', []), []);

    const games = [
      { id: 'g1', domain: 'games', status: 'playing', gamePlatform: 'PC', gameGoal: 'platinum_100' },
      { id: 'g2', domain: 'games', status: 'completed', gamePlatform: 'PS5', gameGoal: 'main_story' },
    ];
    const gamePills = buildWorldContextualFilters('games', games);
    assert.ok(gamePills.some((p) => p.id === 'platinum_100'));
    assert.ok(gamePills.some((p) => p.id === 'platform:PC'));
    assert.equal(matchesWorldContextualFilter(games[0], 'platinum_100'), true);
    assert.equal(matchesWorldContextualFilter(games[1], 'platinum_100'), false);
    assert.equal(matchesWorldContextualFilter(games[1], 'platform:PS5'), true);

    const book = { id: 'b1', domain: 'reading', status: 'playing', bookFormat: 'Físico' };
    assert.equal(
      matchesWorldContextualFilter(book, 'with_epub', { linkedEpubWorkIds: new Set(['b1']) }),
      true
    );
    assert.equal(
      matchesWorldContextualFilter(book, 'with_epub', { linkedEpubWorkIds: new Set() }),
      false
    );
  });

  it('5. Zero <input>/<textarea>/<select> em modo leitura na Ficha e ida e volta completa Backup v2 + Mirror + Sync JSONB (DB v6)', async () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    const sectionsDir = path.resolve('src/components/work/sections');
    for (const file of fs.readdirSync(sectionsDir)) {
      if (!file.endsWith('.jsx')) continue;
      const src = fs.readFileSync(path.join(sectionsDir, file), 'utf8');
      assert.equal(
        /<input\b|<textarea\b|<select\b/i.test(src),
        false,
        `Seção de leitura ${file} não pode conter <input>, <textarea> ou <select>`
      );
    }

    const richWork = {
      id: 'w-rich-9b',
      domain: 'games',
      workType: 'game',
      title: 'Hollow Knight',
      status: 'playing',
      inBacklog: true,
      hoursPlayed: 36.5,
      currentSeason: 2,
      totalSeasons: 3,
      currentArc: 'Godhome',
      animeWatchMode: 'binge',
      skippedFillersCount: 2,
      platform: 'Switch',
      gamePlatform: 'Switch',
      gameStore: 'Mídia Física',
      gameGoal: 'platinum_100',
      watchVenue: 'streaming',
      playSessions: [
        {
          id: 'gs-1',
          minutes: 60,
          hours: 1,
          date: '2026-12-06',
          note: 'Panteão do Sábio concluído',
          platform: 'Switch',
        },
      ],
    };

    // Backup v2 round-trip
    const db = buildCodiceDatabase({ items: [richWork] });
    const signed = await exportSignedBackupPayload(db);
    const hydrated = hydrateAppSnapshotFromDatabase(signed);
    const h = hydrated.items[0];
    assert.equal(h.currentArc, 'Godhome');
    assert.equal(h.animeWatchMode, 'binge');
    assert.equal(h.skippedFillersCount, 2);
    assert.equal(h.gamePlatform, 'Switch');
    assert.equal(h.gameStore, 'Mídia Física');
    assert.equal(h.gameGoal, 'platinum_100');
    assert.equal(h.watchVenue, 'streaming');
    assert.equal(h.playSessions.length, 1);
    assert.equal(h.playSessions[0].note, 'Panteão do Sábio concluído');

    // Emergency Mirror round-trip
    const storage = makeMemoryStorage();
    const prevLs = globalThis.localStorage;
    globalThis.localStorage = storage;
    try {
      saveEmergencyMirror({ items: [richWork] });
      const mirror = loadEmergencyMirror();
      assert.equal(mirror.items[0].gameStore, 'Mídia Física');
      assert.equal(mirror.items[0].playSessions.length, 1);
      assert.equal(mirror.items[0].currentArc, 'Godhome');
    } finally {
      if (prevLs === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prevLs;
    }

    // Supabase sync payload strictly inside progress_data JSONB (zero SQL columns added)
    const row = mapLocalWorkToCatalogRow(richWork, 'user-9b');
    assert.equal(row.game_store, undefined);
    assert.equal(row.play_sessions, undefined);
    assert.equal(row.current_arc, undefined);
    assert.equal(row.progress_data.gameStore, 'Mídia Física');
    assert.equal(row.progress_data.gameGoal, 'platinum_100');
    assert.equal(row.progress_data.playSessions.length, 1);
    const back = mapCatalogRowToLocalWork(row);
    assert.equal(back.gameStore, 'Mídia Física');
    assert.equal(back.currentArc, 'Godhome');
    assert.equal(back.playSessions[0].minutes, 60);
  });
});
