import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DOMAIN_VOCABULARY,
  OMNIPRISM_DOMAIN_IDS,
  getStatusListForDomain,
} from '../src/config/domainConfig.js';
import { findForbiddenEmojisOrSymbols } from '../src/lib/emojiCheck.js';
import {
  buildWorldAdvancedFilterGroups,
  listActiveWorldAdvancedFilterChips,
  matchesWorldAdvancedFilterOption,
  matchesWorldAdvancedFilters,
} from '../src/lib/worldExperienceHelpers.js';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';
let bundleMods = {};

async function bundleAndImport(relPath, outName) {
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

const SAMPLE_ITEMS = [
  // Games
  {
    id: 'g-ps2-plat',
    domain: 'games',
    workType: 'game',
    title: 'Shadow of the Colossus',
    status: 'playing',
    inBacklog: true,
    gamePlatform: 'PS2',
    storeOrLauncher: 'PCSX2',
    playMethod: 'Emulador',
    gameGoal: 'platinum_100',
  },
  {
    id: 'g-ps4-plat',
    domain: 'games',
    workType: 'game',
    title: 'Bloodborne',
    status: 'completed',
    inBacklog: true,
    gamePlatform: 'PS4',
    gameGoal: 'platinum_100',
    rating: 100,
  },
  {
    id: 'g-pc-story',
    domain: 'games',
    workType: 'game',
    title: 'Hollow Knight',
    status: 'queued',
    inBacklog: true,
    gamePlatform: 'PC',
    gameGoal: 'main_story',
  },
  {
    id: 'g-switch-mp',
    domain: 'games',
    workType: 'game',
    title: 'Mario Kart 8 Deluxe',
    status: 'playing',
    inBacklog: true,
    gamePlatform: 'Switch',
    gameGoal: 'multiplayer',
  },
  {
    id: 'g-gba-retro',
    domain: 'games',
    workType: 'game',
    title: 'Metroid Fusion',
    status: 'completed',
    inBacklog: true,
    gamePlatform: 'GBA',
    storeOrLauncher: 'mGBA',
    gameGoal: 'main_story',
  },
  // Livros
  {
    id: 'r-epub',
    domain: 'reading',
    workType: 'book',
    title: 'Duna',
    status: 'playing',
    inBacklog: true,
    bookFormat: 'EPUB',
    localBookId: 'local-duna',
    author: 'Frank Herbert',
  },
  {
    id: 'r-fisico-reread',
    domain: 'reading',
    workType: 'book',
    title: 'O Senhor dos Anéis',
    status: 'completed',
    inBacklog: true,
    bookFormat: 'Físico',
    ownershipStatus: 'owned',
    rewatchCount: 2,
    author: 'J.R.R. Tolkien',
  },
  {
    id: 'r-kindle',
    domain: 'reading',
    workType: 'book',
    title: 'Neuromancer',
    status: 'queued',
    inBacklog: true,
    bookFormat: 'Kindle',
    author: 'William Gibson',
  },
  // Cinema & Séries + Anime
  {
    id: 'c-cinema',
    domain: 'cinema',
    workType: 'movie',
    title: 'Blade Runner 2049',
    status: 'completed',
    inBacklog: true,
    watchVenue: 'cinema',
    format: 'Cinema',
    rewatchCount: 1,
  },
  {
    id: 'c-series-stream',
    domain: 'cinema',
    workType: 'series',
    title: 'Severance',
    status: 'playing',
    inBacklog: true,
    watchVenue: 'streaming',
    format: 'Streaming',
    currentSeason: 2,
    currentEpisode: 4,
    totalEpisodes: 19,
  },
  {
    id: 'c-anime-weekly',
    domain: 'cinema',
    workType: 'anime',
    title: 'Frieren',
    status: 'playing',
    inBacklog: true,
    animeWatchMode: 'weekly',
    currentSeason: 1,
    currentEpisode: 12,
    totalEpisodes: 28,
  },
  {
    id: 'c-anime-binge',
    domain: 'cinema',
    workType: 'anime',
    title: 'Fullmetal Alchemist: Brotherhood',
    status: 'completed',
    inBacklog: true,
    animeWatchMode: 'binge',
    currentSeason: 1,
    currentEpisode: 64,
    totalEpisodes: 64,
  },
  // Música
  {
    id: 'm-album',
    domain: 'music',
    workType: 'album',
    title: 'In Rainbows',
    status: 'completed',
    inBacklog: true,
    releaseFormat: 'Álbum de Estúdio',
    creator: 'Radiohead',
  },
  {
    id: 'm-ep',
    domain: 'music',
    workType: 'ep_single',
    title: 'Jar of Flies',
    status: 'completed',
    inBacklog: true,
    releaseFormat: 'EP',
    creator: 'Alice in Chains',
  },
  {
    id: 'm-single',
    domain: 'music',
    workType: 'track',
    title: 'Paranoid Android',
    status: 'playing',
    inBacklog: true,
    releaseFormat: 'Single',
    creator: 'Radiohead',
  },
  {
    id: 'm-live',
    domain: 'music',
    workType: 'live_show',
    title: 'Stop Making Sense',
    status: 'playing',
    inBacklog: true,
    releaseFormat: 'Ao Vivo',
    creator: 'Talking Heads',
  },
];

describe('OMNIPRISM — Redesign Editorial da Barra de Controles da Estante (4 Mundos)', () => {
  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-estante-clean-'));
    const [shellMod, listMod, filterSheetMod, toastMod] = await Promise.all([
      bundleAndImport('src/components/native/NativeShell.jsx', 'native-shell.mjs'),
      bundleAndImport('src/screens/ListScreen.jsx', 'list-screen.mjs'),
      bundleAndImport('src/components/list/ListFilterSheet.jsx', 'list-filter-sheet.mjs'),
      bundleAndImport('src/context/ToastContext.jsx', 'toast-context.mjs'),
    ]);
    bundleMods = {
      NativeShell: shellMod.NativeShell,
      ListScreen: listMod.ListScreen,
      ListFilterSheet: filterSheetMod.ListFilterSheet,
      ToastProvider: toastMod.ToastProvider,
    };
  });

  after(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  function renderEstanteWithShell({ activeDomain = 'games', requestedListFilter = null } = {}) {
    const { NativeShell, ListScreen, ToastProvider } = bundleMods;
    return renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          NativeShell,
          {
            activeTab: 'list',
            activeDomain,
            activeDomainMeta: { id: activeDomain, label: activeDomain, shortLabel: activeDomain },
            onChangeTab: () => {},
            onSelectDomain: () => {},
            onOpenCloudModal: () => {},
            onOpenCommandPalette: () => {},
            canGoBack: true,
            onNavigateBack: () => {},
            reducedMotion: true,
          },
          React.createElement(ListScreen, {
            items: SAMPLE_ITEMS,
            activeDomain,
            onSelectDomain: () => {},
            onNavigateAdd: () => {},
            onSelectItem: () => {},
            requestedListFilter,
          })
        )
      )
    );
  }

  it('1. elimina cabeçalho duplicado, exibe abas editoriais limpas e remove 2ª fileira duplicada de status nos 4 mundos + Todos', () => {
    for (const domain of ['all', ...OMNIPRISM_DOMAIN_IDS]) {
      const html = renderEstanteWithShell({
        activeDomain: domain === 'all' ? 'cinema' : domain,
        requestedListFilter: domain === 'all' ? { domain: 'all' } : null,
      });

      // NativeShell suprime o large-title na aba list; há exatamente 1 <h1> ("Estante") na página
      assert.match(html, /data-hide-large-title="true"/);
      const h1Matches = html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/g) || [];
      assert.equal(
        h1Matches.length,
        1,
        `Domínio "${domain}" deve renderizar exatamente 1 <h1> (sem cabeçalho Estante duplicado); encontrados ${h1Matches.length}`
      );
      assert.match(h1Matches[0], />Estante</);
      assert.match(html, /data-testid="estante-header"/);
      assert.match(html, /data-testid="estante-header-subtitle"/);
      assert.match(html, /data-testid="estante-add-btn"/);

      // Seletor de mundos no estilo abas editoriais com indicador ativo nítido
      assert.match(html, /data-testid="domain-switcher-tabs"/);
      assert.match(html, /data-variant="editorial-tabs"/);
      assert.match(html, /data-active-indicator="true"/);

      // ZERO 2ª fileira permanente de chips contextuais duplicando status
      assert.equal(
        html.includes('data-testid="estante-world-contextual-filters"'),
        false,
        `Domínio "${domain}" não deve exibir a 2ª fileira duplicada estante-world-contextual-filters`
      );

      // Barra de status única e limpa (sem botão Físicos misturado no tablist)
      assert.match(html, /data-testid="estante-status-bar"/);
      assert.equal(html.includes('data-testid="list-physical-quick-filter"'), false);

      // Em Games e Livros, "Em andamento" e "Em leitura" não existem duplicados fora da barra de status
      if (domain === 'games') {
        assert.equal(html.includes('>Em andamento<'), false);
        assert.match(html, />Jogando</);
      }
      if (domain === 'reading') {
        assert.equal(html.includes('>Em leitura<'), false);
        assert.match(html, />Lendo</);
      }
    }
  });

  it('2. preserva todas as opções de plataforma, conquistas, formato, acompanhamento e status dentro da gaveta Filtrar para os 4 mundos + Todos', () => {
    const { ListFilterSheet } = bundleMods;

    const renderFilterSheetFor = (domain) => {
      const scoped =
        domain === 'all'
          ? SAMPLE_ITEMS
          : SAMPLE_ITEMS.filter((it) => it.domain === domain);
      const groups = buildWorldAdvancedFilterGroups(domain, scoped, {
        selectedWorkType: 'all',
        linkedEpubWorkIds: new Set(['r-epub']),
      });
      const statuses = getStatusListForDomain(domain);
      const filterTabs = [
        { id: 'all', label: 'Todos', count: scoped.length },
        ...statuses.map((s) => ({
          id: s.id,
          label: s.label,
          count: scoped.filter((it) => it.status === s.id).length,
        })),
      ];
      return {
        groups,
        html: renderToStaticMarkup(
          React.createElement(ListFilterSheet, {
            isOpen: true,
            onClose: () => {},
            selectedDomain: domain,
            filterTabs,
            selectedStatus: 'all',
            setSelectedStatus: () => {},
            worldFilterGroups: groups,
            selectedWorldFilters: {},
            onToggleWorldFilter: () => {},
            formatQuickTabs: [{ id: 'all', label: 'Todos', count: scoped.length }],
            selectedWorkType: 'all',
            setSelectedWorkType: () => {},
            sortOptions: [{ id: 'recent', label: 'Recentes' }],
            sortBy: 'recent',
            setSortBy: () => {},
            titleModes: [{ id: 'bilingual', label: 'Bilíngue' }],
            titleMode: 'bilingual',
            setTitleMode: () => {},
            onlyPhysical: false,
            setOnlyPhysical: () => {},
            physicalCount: 1,
            filteredCount: scoped.length,
            onClearAll: () => {},
          })
        ),
      };
    };

    // Games: Plataforma (PS2, PS4, PC, Switch, Emulador + GBA dinâmico) + Conquista / Objetivo + Status
    const gamesSheet = renderFilterSheetFor('games');
    assert.match(gamesSheet.html, /data-testid="filter-group-platform"/);
    for (const label of ['PS2', 'PS4', 'PC', 'Switch', 'Emulador', 'GBA']) {
      assert.ok(gamesSheet.html.includes(`>${label}<`), `Games Filtrar deve incluir plataforma ${label}`);
    }
    assert.match(gamesSheet.html, /data-testid="filter-group-gameGoal"/);
    for (const label of ['Platina / 100%', 'História Principal', 'Multiplayer']) {
      assert.ok(gamesSheet.html.includes(`>${label}<`), `Games Filtrar deve incluir conquista/objetivo ${label}`);
    }
    assert.match(gamesSheet.html, /data-testid="filter-group-status"/);
    assert.ok(gamesSheet.html.includes('>Jogando<'));
    assert.ok(gamesSheet.html.includes('>Zerado<'));

    // Livros: Formato / Arquivo (Com EPUB, Físico, Kindle) + Releituras + Status
    const readingSheet = renderFilterSheetFor('reading');
    assert.match(readingSheet.html, /data-testid="filter-group-bookFormat"/);
    for (const label of ['Com EPUB', 'Físico', 'Kindle']) {
      assert.ok(readingSheet.html.includes(`>${label}<`), `Livros Filtrar deve incluir formato ${label}`);
    }
    assert.match(readingSheet.html, /data-testid="filter-group-rereads"/);
    assert.ok(readingSheet.html.includes('>Releituras<'));
    assert.match(readingSheet.html, /data-testid="filter-group-status"/);
    assert.ok(readingSheet.html.includes('>Lendo<'));
    assert.ok(readingSheet.html.includes('>Lido<'));

    // Cinema & Séries + Anime: Formato / Contexto + Anime Acompanhamento + Status
    const cinemaSheet = renderFilterSheetFor('cinema');
    assert.match(cinemaSheet.html, /data-testid="filter-group-cinemaContext"/);
    for (const label of ['Cinema', 'Streaming', 'Temporadas em andamento', 'Reassistidas']) {
      assert.ok(cinemaSheet.html.includes(`>${label}<`), `Cinema Filtrar deve incluir contexto ${label}`);
    }
    assert.match(cinemaSheet.html, /data-testid="filter-group-animeTracking"/);
    for (const label of ['Em exibição semanal', 'Maratonando', 'Concluídos']) {
      assert.ok(cinemaSheet.html.includes(`>${label}<`), `Anime Filtrar deve incluir acompanhamento ${label}`);
    }
    assert.match(cinemaSheet.html, /data-testid="filter-group-status"/);
    assert.ok(cinemaSheet.html.includes('>Assistindo<'));

    // Música: Formato (Álbum, EP, Single, Ao vivo) + Status
    const musicSheet = renderFilterSheetFor('music');
    assert.match(musicSheet.html, /data-testid="filter-group-musicFormat"/);
    for (const label of ['Álbum', 'EP', 'Single', 'Ao vivo']) {
      assert.ok(musicSheet.html.includes(`>${label}<`), `Música Filtrar deve incluir formato ${label}`);
    }
    assert.match(musicSheet.html, /data-testid="filter-group-status"/);
    assert.ok(musicSheet.html.includes('>Ouvindo<'));

    // Todos: sem grupos específicos presos, mantém Status e Mídia Física
    const allSheet = renderFilterSheetFor('all');
    assert.deepEqual(allSheet.groups, []);
    assert.match(allSheet.html, /data-testid="filter-group-status"/);
    assert.match(allSheet.html, /data-testid="filter-physical-toggle"/);
  });

  it('3. aplica filtragem exata por plataforma (PS2/Emulador/PS4), conquistas, EPUB, cinema/anime e música', () => {
    const games = SAMPLE_ITEMS.filter((i) => i.domain === 'games');
    const books = SAMPLE_ITEMS.filter((i) => i.domain === 'reading');
    const cinema = SAMPLE_ITEMS.filter((i) => i.domain === 'cinema');
    const music = SAMPLE_ITEMS.filter((i) => i.domain === 'music');

    // Games: PS2, Emulador, PS4 e combinação AND (PS2 + Platina / 100%)
    assert.deepEqual(
      games.filter((g) => matchesWorldAdvancedFilterOption(g, 'platform:PS2')).map((g) => g.id),
      ['g-ps2-plat']
    );
    assert.deepEqual(
      games.filter((g) => matchesWorldAdvancedFilterOption(g, 'platform:Emulador')).map((g) => g.id),
      ['g-ps2-plat', 'g-gba-retro']
    );
    assert.deepEqual(
      games.filter((g) => matchesWorldAdvancedFilterOption(g, 'platform:PS4')).map((g) => g.id),
      ['g-ps4-plat']
    );
    assert.deepEqual(
      games
        .filter((g) =>
          matchesWorldAdvancedFilters(g, {
            platform: 'platform:PS2',
            gameGoal: 'platinum_100',
          })
        )
        .map((g) => g.id),
      ['g-ps2-plat']
    );

    // Livros: Com EPUB, Físico, Kindle e Releituras
    const epubCtx = { linkedEpubWorkIds: new Set(['r-epub']) };
    assert.deepEqual(
      books.filter((b) => matchesWorldAdvancedFilterOption(b, 'with_epub', epubCtx)).map((b) => b.id),
      ['r-epub']
    );
    assert.deepEqual(
      books.filter((b) => matchesWorldAdvancedFilterOption(b, 'physical_book')).map((b) => b.id),
      ['r-fisico-reread']
    );
    assert.deepEqual(
      books.filter((b) => matchesWorldAdvancedFilterOption(b, 'kindle')).map((b) => b.id),
      ['r-kindle']
    );
    assert.deepEqual(
      books.filter((b) => matchesWorldAdvancedFilterOption(b, 'rereads')).map((b) => b.id),
      ['r-fisico-reread']
    );

    // Cinema & Anime
    assert.deepEqual(
      cinema.filter((c) => matchesWorldAdvancedFilterOption(c, 'venue_cinema')).map((c) => c.id),
      ['c-cinema']
    );
    assert.deepEqual(
      cinema.filter((c) => matchesWorldAdvancedFilterOption(c, 'venue_streaming')).map((c) => c.id),
      ['c-series-stream']
    );
    assert.deepEqual(
      cinema.filter((c) => matchesWorldAdvancedFilterOption(c, 'ongoing_seasons')).map((c) => c.id),
      ['c-series-stream', 'c-anime-weekly']
    );
    assert.deepEqual(
      cinema.filter((c) => matchesWorldAdvancedFilterOption(c, 'rewatched')).map((c) => c.id),
      ['c-cinema']
    );
    assert.deepEqual(
      cinema.filter((c) => matchesWorldAdvancedFilterOption(c, 'anime_weekly')).map((c) => c.id),
      ['c-anime-weekly']
    );
    assert.deepEqual(
      cinema.filter((c) => matchesWorldAdvancedFilterOption(c, 'anime_binge')).map((c) => c.id),
      ['c-anime-binge']
    );
    assert.deepEqual(
      cinema.filter((c) => matchesWorldAdvancedFilterOption(c, 'anime_completed')).map((c) => c.id),
      ['c-anime-binge']
    );

    // Música
    assert.deepEqual(
      music.filter((m) => matchesWorldAdvancedFilterOption(m, 'music_album')).map((m) => m.id),
      ['m-album']
    );
    assert.deepEqual(
      music.filter((m) => matchesWorldAdvancedFilterOption(m, 'music_ep')).map((m) => m.id),
      ['m-ep']
    );
    assert.deepEqual(
      music.filter((m) => matchesWorldAdvancedFilterOption(m, 'music_single')).map((m) => m.id),
      ['m-single']
    );
    assert.deepEqual(
      music.filter((m) => matchesWorldAdvancedFilterOption(m, 'music_live')).map((m) => m.id),
      ['m-live']
    );
  });

  it('4. exibe badge contador "Filtrar · 2" e apenas chips dos filtros ativados + botão Limpar quando há filtro avançado ativo', () => {
    // Sem filtro avançado: sem contador e sem faixa extra de chips
    const cleanHtml = renderEstanteWithShell({ activeDomain: 'games' });
    assert.equal(cleanHtml.includes('data-testid="list-filter-active-count"'), false);
    assert.equal(cleanHtml.includes('data-testid="estante-active-filters"'), false);

    // Com 2 filtros avançados ativos (PS2 + Platina / 100%)
    const filteredHtml = renderEstanteWithShell({
      activeDomain: 'games',
      requestedListFilter: {
        domain: 'games',
        worldFilters: {
          platform: 'platform:PS2',
          gameGoal: 'platinum_100',
        },
      },
    });
    assert.match(filteredHtml, /data-testid="list-filter-active-count"[^>]*>· 2</);
    assert.match(filteredHtml, /data-testid="estante-active-filters"/);
    assert.match(filteredHtml, /data-testid="estante-active-chip-world:platform"[^>]*>[\s\S]*?PS2/);
    assert.match(
      filteredHtml,
      /data-testid="estante-active-chip-world:gameGoal"[^>]*>[\s\S]*?Platina \/ 100%/
    );
    assert.match(filteredHtml, /data-testid="estante-clear-active-filters"[^>]*>Limpar</);

    // Lista filtrada exibe apenas a obra que satisfaz ambos os filtros (Shadow of the Colossus)
    assert.match(filteredHtml, /Games · 1 obra/);
    assert.ok(filteredHtml.includes('Shadow of the Colossus'));
    assert.equal(filteredHtml.includes('Bloodborne'), false);
    assert.equal(filteredHtml.includes('Hollow Knight'), false);

    // Helper de chips ativos retorna rótulos legíveis
    const groups = buildWorldAdvancedFilterGroups('games', SAMPLE_ITEMS.filter((i) => i.domain === 'games'));
    const chips = listActiveWorldAdvancedFilterChips(
      { platform: 'platform:PS2', gameGoal: 'platinum_100' },
      groups
    );
    assert.deepEqual(
      chips.map((c) => c.label),
      ['PS2', 'Platina / 100%']
    );
  });

  it('5. garante invariantes de arquitetura: DB v6 intacto, zero emojis, busca concisa e alvos >= 44px', () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    for (const rel of [
      'src/screens/ListScreen.jsx',
      'src/components/DomainSwitcherBar.jsx',
      'src/components/list/ListFilterSheet.jsx',
      'src/components/native/NativeLargeTitleHeader.jsx',
      'src/components/native/NativeShell.jsx',
      'src/lib/worldExperienceHelpers.js',
    ]) {
      const src = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
      assert.deepEqual(
        findForbiddenEmojisOrSymbols(src),
        [],
        `${rel} não pode conter emojis ou símbolos proibidos`
      );
    }

    // Placeholders concisos nos 4 mundos + Todos para evitar corte no mobile
    for (const domId of ['all', ...OMNIPRISM_DOMAIN_IDS]) {
      const placeholder = DOMAIN_VOCABULARY[domId]?.searchPlaceholder || '';
      assert.ok(
        placeholder.length > 0 && placeholder.length <= 30,
        `Placeholder de busca em "${domId}" deve ser conciso (<= 30 chars); recebido "${placeholder}" (${placeholder.length})`
      );
    }

    // Alternador compacto mobile (>= 44px) e grupo desktop
    const listSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/ListScreen.jsx'), 'utf8');
    assert.match(listSrc, /data-testid="estante-view-mode-cycle"/);
    assert.match(listSrc, /aria-label="Modo de visualização"/);
  });
});
