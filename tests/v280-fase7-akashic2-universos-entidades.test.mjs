import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import {
  extractAkashicWorkFields,
  getUniverseCanonLabel,
  slugifyUniverseId,
} from '../src/lib/akashicFields.js';
import { findCatalogWorksForEntity } from '../src/lib/entityHelpers.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import {
  computeEntityPersonalMetrics,
  fetchAnimeStudioCatalogFromAniList,
  fetchDirectorFilmographyFromTmdb,
} from '../src/services/entityDiscoveryService.js';
import {
  mapCatalogRowToLocalWork,
  mapLocalWorkToCatalogRow,
} from '../src/services/omniSyncService.js';
import {
  resetProviderRegistryForTests,
  setProviderEnabled,
} from '../src/services/providerRegistry.js';
import {
  buildUniverseLinkPatch,
  computeUniverseProgress,
  fetchWikidataTransmediaSuggestions,
  listExistingUniverses,
  resolveWorkUniverseGroup,
  sortUniverseWorks,
  suggestLocalTransmediaLinks,
} from '../src/services/transmediaGraph.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function makeMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

describe('v2.8.0 Fase 7 — Akashic II: Grafo de Universos Transmídia', () => {
  const dunaWorks = [
    {
      id: 'w-book',
      domain: 'reading',
      workType: 'book',
      title: 'Duna',
      author: 'Frank Herbert',
      releaseYear: 1965,
      status: 'completed',
      universeId: 'univ:duna',
      universeName: 'Duna',
      universeOrder: 2,
      universeCanonType: 'canon',
      inBacklog: true,
    },
    {
      id: 'w-prequel',
      domain: 'games',
      workType: 'game',
      title: 'Dune: Spice Wars',
      studio: 'Shiro Games',
      releaseYear: 2023,
      status: 'playing',
      universeId: 'univ:duna',
      universeName: 'Duna',
      universeOrder: 1,
      universeCanonType: 'special',
      inBacklog: true,
    },
    {
      id: 'w-film',
      domain: 'cinema',
      workType: 'movie',
      title: 'Duna: Parte Dois',
      director: 'Denis Villeneuve',
      releaseYear: 2024,
      status: 'completed',
      universeId: 'univ:duna',
      universeName: 'Duna',
      universeOrder: 3,
      universeCanonType: 'canon',
      inBacklog: true,
    },
    {
      id: 'w-ost',
      domain: 'music',
      workType: 'album',
      title: 'Dune (Original Motion Picture Soundtrack)',
      creator: 'Hans Zimmer',
      releaseYear: 2021,
      status: 'queued',
      universeId: 'univ:duna',
      universeName: 'Duna',
      universeOrder: 4,
      universeCanonType: 'filler',
      inBacklog: true,
    },
    {
      id: 'w-unlinked-franchise',
      domain: 'cinema',
      workType: 'series',
      title: 'Duna: A Profecia',
      franchiseName: 'Duna',
      releaseYear: 2024,
      status: 'queued',
      inBacklog: true,
    },
  ];

  it('conecta obras cross-domain por universeId, calcula progresso consolidado e alterna Lançamento vs Cronológica', () => {
    const byRelease = resolveWorkUniverseGroup(dunaWorks[0], dunaWorks, { sortMode: 'release' });
    assert.equal(byRelease.hasUniverse, true);
    assert.equal(byRelease.universeId, 'univ:duna');
    assert.equal(byRelease.universeName, 'Duna');
    assert.equal(byRelease.allWorks.length, 4);
    assert.equal(byRelease.otherWorldWorks.length, 3);
    assert.deepEqual(
      byRelease.allWorks.map((w) => w.id),
      ['w-book', 'w-ost', 'w-prequel', 'w-film']
    );

    // Progresso consolidado em tabular-nums
    assert.equal(byRelease.progress.completed, 2);
    assert.equal(byRelease.progress.total, 4);
    assert.equal(byRelease.progress.pct, 50);
    assert.equal(byRelease.progress.displayLabel, '2 / 4 obras concluídas · 50%');
    assert.equal(byRelease.progress.domainsPresent.length, 4);

    // Ordem cronológica respeita universeOrder (1 -> 2 -> 3 -> 4) e rótulos de cânone
    const byChrono = sortUniverseWorks(dunaWorks.slice(0, 4), 'chronological');
    assert.deepEqual(
      byChrono.map((w) => w.id),
      ['w-prequel', 'w-book', 'w-film', 'w-ost']
    );
    assert.equal(getUniverseCanonLabel('canon'), 'Canônico');
    assert.equal(getUniverseCanonLabel('filler'), 'Filler');
    assert.equal(getUniverseCanonLabel('special'), 'Especial');

    const universes = listExistingUniverses(dunaWorks);
    assert.equal(universes.length, 1);
    assert.equal(universes[0].universeId, 'univ:duna');
    assert.equal(universes[0].count, 4);
    assert.equal(computeUniverseProgress([]).pct, 0);
  });

  it('sugere vínculos locais cross-domain e respeita o switch da Wikidata em Status das APIs', async () => {
    const suggestions = suggestLocalTransmediaLinks(dunaWorks[4], dunaWorks);
    assert.ok(suggestions.some((s) => s.work.id === 'w-book' && s.isCrossDomain));

    const patch = buildUniverseLinkPatch({
      universeName: 'Terra-Média',
      universeOrder: 2,
      universeCanonType: 'canon',
    });
    assert.equal(patch.universeId, slugifyUniverseId('Terra-Média'));
    assert.equal(patch.universeId, 'univ:terra-media');
    assert.equal(patch.universeOrder, 2);
    assert.equal(patch.universeCanonType, 'canon');

    const storage = makeMemoryStorage();
    resetProviderRegistryForTests({ storage });
    setProviderEnabled('wikidata', false, { storage });

    let fetchCalled = false;
    const disabledRes = await fetchWikidataTransmediaSuggestions(dunaWorks[0], {
      allItems: dunaWorks,
      storage,
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error('Não deve chamar rede quando Wikidata está desativada');
      },
    });
    assert.equal(disabledRes.disabled, true);
    assert.equal(fetchCalled, false);

    setProviderEnabled('wikidata', true, { storage });
    const enabledRes = await fetchWikidataTransmediaSuggestions(dunaWorks[0], {
      allItems: dunaWorks,
      storage,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          search: [
            { id: 'Q999', label: 'Dune: Awakening', description: 'upcoming survival video game' },
            { id: 'Q100', label: 'Duna', description: 'science fiction novel' }, // já no catálogo
          ],
        }),
      }),
    });
    assert.equal(enabledRes.ok, true);
    assert.equal(enabledRes.suggestions.length, 1);
    assert.equal(enabledRes.suggestions[0].domain, 'games');
    assert.equal(enabledRes.suggestions[0].title, 'Dune: Awakening');
  });

  it('persiste universeId, universeName, universeOrder e universeCanonType no backup v2 e no progress_data JSONB do sync sem SQL novo', () => {
    const sample = dunaWorks[0];
    const extracted = extractAkashicWorkFields(sample);
    assert.equal(extracted.universeId, 'univ:duna');
    assert.equal(extracted.universeName, 'Duna');
    assert.equal(extracted.universeOrder, 2);
    assert.equal(extracted.universeCanonType, 'canon');

    // Backup v2 round-trip
    const dbBackup = buildCodiceDatabase({ items: [sample] });
    const hydrated = hydrateAppSnapshotFromDatabase(dbBackup);
    assert.equal(hydrated.items[0].universeId, 'univ:duna');
    assert.equal(hydrated.items[0].universeName, 'Duna');
    assert.equal(hydrated.items[0].universeOrder, 2);
    assert.equal(hydrated.items[0].universeCanonType, 'canon');

    // Sync Supabase (campos dentro de progress_data JSONB, sem colunas SQL novas)
    const row = mapLocalWorkToCatalogRow(sample, 'user-1');
    assert.equal(row.universe_id, undefined, 'Não pode criar coluna SQL nova universe_id');
    assert.equal(row.progress_data.universeId, 'univ:duna');
    assert.equal(row.progress_data.universeName, 'Duna');
    assert.equal(row.progress_data.universeOrder, 2);
    assert.equal(row.progress_data.universeCanonType, 'canon');

    const restored = mapCatalogRowToLocalWork(row);
    assert.equal(restored.universeId, 'univ:duna');
    assert.equal(restored.universeName, 'Duna');
    assert.equal(restored.universeOrder, 2);
    assert.equal(restored.universeCanonType, 'canon');
  });
});

describe('v2.8.0 Fase 7 — Akashic II: Páginas de Diretores e Estúdios + Zero <input> em modo leitura', () => {
  it('agrega total catalogado, concluídos, % completude e nota média pt-BR para Diretor e Estúdio', () => {
    const catalog = [
      {
        id: 'c1',
        domain: 'cinema',
        workType: 'movie',
        title: 'A Chegada',
        director: 'Denis Villeneuve',
        status: 'completed',
        rating: 100, // 5.0
        inBacklog: true,
      },
      {
        id: 'c2',
        domain: 'cinema',
        workType: 'movie',
        title: 'Blade Runner 2049',
        director: 'Denis Villeneuve',
        status: 'completed',
        rating: 80, // 4.0
        inBacklog: true,
      },
      {
        id: 'c3',
        domain: 'cinema',
        workType: 'movie',
        title: 'Sicario',
        director: 'Denis Villeneuve',
        status: 'queued',
        rating: null,
        inBacklog: true,
      },
      {
        id: 'a1',
        domain: 'cinema',
        workType: 'anime',
        title: 'A Viagem de Chihiro',
        studio: 'Studio Ghibli',
        status: 'completed',
        rating: 96, // 4.8
        inBacklog: true,
      },
      {
        id: 'a2',
        domain: 'cinema',
        workType: 'anime',
        title: 'Princesa Mononoke',
        studio: 'Studio Ghibli',
        status: 'completed',
        rating: 92, // 4.6
        inBacklog: true,
      },
    ];

    const dirLocal = findCatalogWorksForEntity(catalog, {
      name: 'Denis Villeneuve',
      role: 'director',
      domain: 'cinema',
    });
    const dirMetrics = computeEntityPersonalMetrics(dirLocal.works);
    assert.equal(dirMetrics.totalCataloged, 3);
    assert.equal(dirMetrics.completedCount, 2);
    assert.equal(dirMetrics.completenessPct, 67);
    assert.equal(dirMetrics.averageStarsPtBr, '4,5');

    const studioLocal = findCatalogWorksForEntity(catalog, {
      name: 'Studio Ghibli',
      role: 'studio',
      domain: 'cinema',
    });
    const studioMetrics = computeEntityPersonalMetrics(studioLocal.works, { totalKnown: 4 });
    assert.equal(studioMetrics.totalCataloged, 2);
    assert.equal(studioMetrics.completedCount, 2);
    assert.equal(studioMetrics.completenessPct, 50);
    assert.equal(studioMetrics.averageStarsPtBr, '4,7');
  });

  it('consulta Diretor (TMDB) e Estúdio de Anime (AniList) respeitando Status das APIs', async () => {
    const storage = makeMemoryStorage();
    resetProviderRegistryForTests({ storage });

    // TMDB desativada não dispara fetch
    setProviderEnabled('tmdb', false, { storage });
    let tmdbCalled = false;
    const tmdbOff = await fetchDirectorFilmographyFromTmdb('Denis Villeneuve', {
      tmdbKey: 'fake-key',
      storage,
      fetchImpl: async () => {
        tmdbCalled = true;
        throw new Error('Não deve chamar TMDB desativada');
      },
    });
    assert.equal(tmdbOff.disabled, true);
    assert.equal(tmdbCalled, false);

    // TMDB ativada retorna filmes conhecidos da pessoa
    setProviderEnabled('tmdb', true, { storage });
    const tmdbOn = await fetchDirectorFilmographyFromTmdb('Denis Villeneuve', {
      tmdbKey: 'fake-key',
      storage,
      fetchImpl: async (url) => {
        if (String(url).includes('combined_credits')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({
              crew: [
                {
                  id: 335984,
                  media_type: 'movie',
                  job: 'Director',
                  title: 'Blade Runner 2049',
                  release_date: '2017-10-04',
                  popularity: 85,
                },
              ],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            results: [
              {
                id: 137427,
                media_type: 'person',
                name: 'Denis Villeneuve',
                known_for_department: 'Directing',
                known_for: [
                  { id: 329865, media_type: 'movie', title: 'Arrival', release_date: '2016-11-10' },
                ],
              },
            ],
          }),
        };
      },
    });
    assert.equal(tmdbOn.ok, true);
    assert.ok(tmdbOn.results.some((r) => r.title === 'Blade Runner 2049'));
    assert.ok(tmdbOn.results.some((r) => r.title === 'Arrival'));

    // AniList desativada não dispara fetch
    setProviderEnabled('anilist', false, { storage });
    let anilistCalled = false;
    const aniOff = await fetchAnimeStudioCatalogFromAniList('MAPPA', {
      storage,
      fetchImpl: async () => {
        anilistCalled = true;
        throw new Error('Não deve chamar AniList desativada');
      },
    });
    assert.equal(aniOff.disabled, true);
    assert.equal(anilistCalled, false);

    // AniList ativada retorna animes do estúdio
    setProviderEnabled('anilist', true, { storage });
    const aniOn = await fetchAnimeStudioCatalogFromAniList('MAPPA', {
      storage,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          data: {
            Studio: {
              id: 569,
              name: 'MAPPA',
              isAnimationStudio: true,
              media: {
                nodes: [
                  {
                    id: 113415,
                    format: 'TV',
                    episodes: 24,
                    startDate: { year: 2020 },
                    title: { english: 'JUJUTSU KAISEN', romaji: 'Jujutsu Kaisen' },
                    coverImage: { large: 'https://img.anili.st/jk.jpg' },
                  },
                ],
              },
            },
          },
        }),
      }),
    });
    assert.equal(aniOn.ok, true);
    assert.equal(aniOn.results.length, 1);
    assert.equal(aniOn.results[0].workType, 'anime');
    assert.equal(aniOn.results[0].studio, 'MAPPA');
  });

  it('garante ZERO <input>/<textarea>/<select> nas seções de leitura da Ficha, Diretor/Estúdio clicáveis, NativeGroupedList e v2.7.4 / DB v6', () => {
    const transmediaSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/work/sections/WorkTransmediaSection.jsx'),
      'utf8'
    );
    const detailsSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/work/sections/WorkDetailsAndAttributionSection.jsx'),
      'utf8'
    );
    const entityModalSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/EntitySheetModal.jsx'),
      'utf8'
    );
    const editSheetSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/work/WorkEditSheet.jsx'),
      'utf8'
    );

    // Zero campos editáveis em modo leitura na Ficha da Obra
    for (const [label, code] of [
      ['WorkTransmediaSection.jsx', transmediaSrc],
      ['WorkDetailsAndAttributionSection.jsx', detailsSrc],
    ]) {
      assert.equal(/<input\b/i.test(code), false, `${label} não pode renderizar <input> em modo leitura`);
      assert.equal(/<textarea\b/i.test(code), false, `${label} não pode renderizar <textarea> em modo leitura`);
      assert.equal(/<select\b/i.test(code), false, `${label} não pode renderizar <select> em modo leitura`);
    }

    assert.ok(transmediaSrc.includes('Ecos em Outros Mundos'));
    assert.ok(transmediaSrc.includes('NativeSegmentedControl'));
    assert.ok(detailsSrc.includes('data-testid="entity-link-director"'));
    assert.ok(detailsSrc.includes('data-testid="entity-link-studio"'));
    assert.ok(entityModalSrc.includes('NativeGroupedList'));
    assert.ok(entityModalSrc.includes('data-testid="entity-personal-metrics"'));
    assert.ok(entityModalSrc.includes('+ Catalogar'));
    assert.ok(editSheetSrc.includes('data-testid="edit-transmedia-universe-block"'));

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.11.0');
    assert.equal(RELATIONAL_DB_VERSION, 6);
  });
});
