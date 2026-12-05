import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  computeAnnualGoalsProgress,
  normalizeAnnualGoalValue,
  resolveAnnualGoalsByDomain,
  updateDomainAnnualGoal,
} from '../src/lib/annualGoals.js';
import {
  APP_FUNCTION_LOCATIONS,
  getAliasesForFunction,
  validateSettingsRegistry,
} from '../src/lib/settingsRegistry.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
  migrateDatabase,
} from '../src/services/codiceDatabase.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

async function bundleComponent(relPath, outName) {
  const outfile = path.join(tmpDir, `${outName}.mjs`);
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
  return import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
}

describe('OMNIPRISM v2.8.0 — Fase 3B: Biblioteca com Gavetas, Alias Único, Perfil Enxuto, Métricas Recolhidas e Metas Anuais', () => {
  let profileScreenMod = null;
  let statsScreenMod = null;
  let sharedSettingsMod = null;

  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-3b-'));
    [profileScreenMod, statsScreenMod, sharedSettingsMod] = await Promise.all([
      bundleComponent('src/screens/ProfileScreen.jsx', 'profile-screen'),
      bundleComponent('src/screens/StatsScreen.jsx', 'stats-screen'),
      bundleComponent('src/components/LibraryReadingSettingsContent.jsx', 'shared-lib-settings'),
    ]);
  });

  after(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. Biblioteca enxuta: topo com Título + Busca + 3 ícones + chips + Lista/Grade, sem blocos removidos e com as 2 gavetas', () => {
    const libSrc = readSrc('src/components/MyLibrarySection.jsx');
    const readerSrc = readSrc('src/components/EinkReaderModal.jsx');

    // Novo topo limpo com 3 ícones (+ Adicionar, Ferramentas, Configurações da Biblioteca), busca, chips e Lista/Grade
    assert.match(libSrc, /data-testid="library-clean-header"/);
    assert.match(libSrc, /data-testid="library-top-icon-actions"/);
    assert.match(libSrc, /data-testid="library-import-button"/);
    assert.match(libSrc, /data-testid="library-tools-sheet-btn"/);
    assert.match(libSrc, /data-testid="library-settings-sheet-btn"/);
    assert.match(libSrc, /data-testid="library-search-input"/);
    assert.match(libSrc, /data-testid="library-view-list"/);
    assert.match(libSrc, /data-testid="library-view-grid"/);
    assert.match(libSrc, /label:\s*'Todos'/);
    assert.match(libSrc, /label:\s*'Lendo'/);
    assert.match(libSrc, /label:\s*'Concluídos'/);
    assert.match(libSrc, /data-testid="library-collections-chip"/);

    // Blocos antigos removidos da tela principal da Biblioteca
    assert.equal(libSrc.includes('data-testid="library-tools-toolbar"'), false);
    assert.equal(libSrc.includes('data-testid="library-metrics-summary"'), false);
    assert.equal(libSrc.includes('data-testid="library-global-engine-selector"'), false);
    assert.equal(libSrc.includes('readingTimeSettingsOpen'), false);
    assert.equal(libSrc.includes('<ReadingTimeSettingsList'), false);

    // Gaveta Ferramentas (NativeSheet) com os 4 fluxos obrigatórios
    assert.match(libSrc, /data-testid="library-tools-sheet"/);
    assert.match(libSrc, /Converter PDF → EPUB/);
    assert.match(libSrc, /Otimizar EPUB para Xteink/);
    assert.match(libSrc, /Criar \/ Trocar Capa/);
    assert.match(libSrc, /Importar My Clippings\.txt/);

    // Gaveta Configurações da Biblioteca (NativeSheet) renderiza o componente único compartilhado
    assert.match(libSrc, /data-testid="library-settings-sheet"/);
    assert.match(libSrc, /<LibrarySettingsSheetContent/);

    // Motor por livro preservado somente no detalhe do livro; leitor exibe no máximo 1 linha + link para Configurações da Biblioteca
    assert.match(libSrc, /Motor de leitura deste livro/);
    assert.match(readerSrc, /data-testid="reader-current-engine-line"/);
    assert.match(readerSrc, /data-testid="reader-more-library-settings-link"/);
    assert.match(readerSrc, /Mais em Configurações da Biblioteca/);
    assert.equal(readerSrc.includes('data-testid="reader-engine-selector"'), false);
    assert.equal(readerSrc.includes('<ReadingTimeSettingsList'), false);
  });

  it('2. Configurações sem duplicar: gaveta da Biblioteca é alias explícito da mesma fonte de estado/componentes (sem Importar CSV) e duplicata real falha', () => {
    const validation = validateSettingsRegistry(APP_FUNCTION_LOCATIONS);
    assert.equal(validation.ok, true);
    assert.deepEqual(validation.duplicateIds, []);
    assert.deepEqual(validation.invalidAliases, []);
    assert.deepEqual(validation.emptyGroups, []);

    // Aliases explícitos apontam para funções canônicas de Leitura/Biblioteca/Backup
    const engineAliases = getAliasesForFunction('settings.reader_engine_and_navigation');
    const timeAliases = getAliasesForFunction('settings.reading_time_switches');
    assert.equal(engineAliases.length, 1);
    assert.equal(engineAliases[0].surface, 'library-settings-sheet');
    assert.equal(timeAliases.length, 1);
    assert.equal(timeAliases[0].surface, 'library-settings-sheet');

    // Importar CSV NÃO é repetido na gaveta da Biblioteca
    assert.equal(getAliasesForFunction('settings.import_catalog_csv').length, 0);

    // Duplicata real entre grupos continua sendo reprovada
    const realDup = validateSettingsRegistry([
      ...APP_FUNCTION_LOCATIONS,
      {
        id: 'settings.reading_time_switches',
        label: 'Duplicata real',
        area: 'settings',
        groupId: 'advanced',
        tapsFromBar: 3,
      },
    ]);
    assert.equal(realDup.ok, false);
    assert.ok(realDup.duplicateIds.includes('settings.reading_time_switches'));

    // Alias apontando para função inexistente ou tentando ocupar um grupo de Configurações também é reprovado
    const badAlias = validateSettingsRegistry([
      ...APP_FUNCTION_LOCATIONS,
      {
        id: 'alias.invalido',
        label: 'Alias quebrado',
        area: 'alias',
        aliasOf: 'settings.nao_existe',
        groupId: 'advanced',
      },
    ]);
    assert.equal(badAlias.ok, false);
    assert.equal(badAlias.invalidAliases.length, 1);

    // Fonte única compartilhada entre ProfileSettingsDrawer e MyLibrarySection
    const drawerSrc = readSrc('src/components/ProfileSettingsDrawer.jsx');
    const libSrc = readSrc('src/components/MyLibrarySection.jsx');
    assert.match(drawerSrc, /useSharedReaderPreferences/);
    assert.match(drawerSrc, /<ReaderEngineAndNavigationSettings/);
    assert.match(drawerSrc, /<ReadingTimeSettingsList/);
    assert.match(libSrc, /useSharedReaderPreferences/);
    assert.match(libSrc, /<LibrarySettingsSheetContent/);

    // SSR real do conteúdo da gaveta Configurações da Biblioteca: contém motor + 6 interruptores + métricas, SEM Importar CSV
    const sheetHtml = renderToStaticMarkup(
      React.createElement(sharedSettingsMod.LibrarySettingsSheetContent, {
        prefs: {
          epubEngine: 'omniprism',
          readingMode: 'swipe',
          gestureMode: 'tap-swipe',
          pageAnimation: 'slide',
          trackReadingTime: true,
          showReadingTotal: true,
          showReadingToday: true,
          showReadingDates: true,
          showReadingSessionDetail: true,
          includeLegacyReadingHistory: true,
        },
        onUpdatePrefs: () => {},
        metrics: {
          totalFiles: 4,
          readingCount: 2,
          byFormat: { epub: 3, pdf: 1, cbz: 0 },
          pagesRead: 320,
          pagesRemaining: 180,
          averageProgressPct: 64,
          hasReadingPace: true,
          pacePagesPerDay: 25,
          estimatedTimeLabel: '7 dias',
        },
        onOpenBackupModal: () => {},
      })
    );
    assert.match(sheetHtml, /Motor de Leitura Padrão \(EPUB\)/);
    assert.match(sheetHtml, /Modo de toque/);
    assert.match(sheetHtml, /Animação de página/);
    assert.match(sheetHtml, /toggle-track-reading-time/);
    assert.match(sheetHtml, /toggle-include-legacy-history/);
    assert.match(sheetHtml, /Backup e Restauração/);
    assert.equal(sheetHtml.includes('Importar CSV'), false);
  });

  it('3. Perfil enxuto em abas por ícone: Publicar no topo, Biblioteca + Top 4 em Coleção, Conquistas unificada em Conquistas, sem 4 cards de mundos nem histograma', () => {
    const baseProps = {
      items: [
        {
          id: 'w1',
          domain: 'cinema',
          title: 'Stalker',
          status: 'completed',
          rating: 96,
          ratingSource: 'manual',
          favoriteRank: 1,
          lifeWork: true,
        },
      ],
      profile: {
        displayName: 'Leitor Teste',
        handle: '@leitor',
      },
      posts: [],
      storedReaderBooksCount: 3,
      onOpenDedicatedLibrary: () => {},
      onOpenJournalComposer: () => {},
    };

    // Aba padrão: Publicações (botão Publicar no topo sem rolagem)
    const postsTabHtml = renderToStaticMarkup(
      React.createElement(profileScreenMod.ProfileScreen, {
        ...baseProps,
        initialTab: 'posts',
      })
    );
    assert.match(postsTabHtml, /data-testid="profile-quick-post-btn"/);
    assert.match(postsTabHtml, /Publicar/);
    assert.match(postsTabHtml, /data-testid="profile-posts-tab-panel"/);
    assert.equal(postsTabHtml.includes('data-testid="collector-top4-showcase"'), false);
    assert.equal(postsTabHtml.includes('data-testid="four-worlds-progress-panel"'), false);
    assert.equal(postsTabHtml.includes('Histograma de Notas (0–100)'), false);

    // Aba Coleção: 1 linha compacta da Biblioteca -> Abrir + Vitrine Top 4 preservada intacta
    const collectionTabHtml = renderToStaticMarkup(
      React.createElement(profileScreenMod.ProfileScreen, {
        ...baseProps,
        initialTab: 'collection',
      })
    );
    assert.match(collectionTabHtml, /data-testid="profile-library-summary-row"/);
    assert.match(collectionTabHtml, /Minha Biblioteca/);
    assert.match(collectionTabHtml, /3 livros · 0% lidos/);
    assert.match(collectionTabHtml, /Abrir/);
    assert.match(collectionTabHtml, /data-testid="collector-top4-showcase"/);
    assert.equal(collectionTabHtml.includes('data-testid="profile-achievements-section"'), false);

    // Botão Publicar permanece no topo (antes da Vitrine Top 4 / sem rolagem)
    const postBtnIdx = collectionTabHtml.indexOf('data-testid="profile-quick-post-btn"');
    const top4Idx = collectionTabHtml.indexOf('data-testid="collector-top4-showcase"');
    assert.ok(postBtnIdx > 0 && postBtnIdx < top4Idx);

    // Aba Conquistas: Marcos + Insígnias unificados em NativeGroupedList
    const achievementsTabHtml = renderToStaticMarkup(
      React.createElement(profileScreenMod.ProfileScreen, {
        ...baseProps,
        initialTab: 'achievements',
      })
    );
    assert.match(achievementsTabHtml, /data-testid="profile-achievements-section"/);
    assert.match(achievementsTabHtml, /Conquistas/);
    assert.match(achievementsTabHtml, /data-testid="collector-milestones-shelf"/);
    assert.match(achievementsTabHtml, /Insígnias &amp; Passaporte/);
  });

  it('4. Métricas enxutas: 1 botão Compartilhar, seletor de mundo/período, KPIs e 5 seções recolhidas por padrão em NativeGroupedList', () => {
    const html = renderToStaticMarkup(
      React.createElement(statsScreenMod.StatsScreen, {
        items: [
          {
            id: 'c1',
            domain: 'cinema',
            workType: 'movie',
            title: 'Blade Runner 2049',
            status: 'completed',
            durationMinutes: 164,
            rating: 95,
            ratingSource: 'manual',
            completedDate: '2026-11-10',
          },
        ],
        profile: {
          annualGoal: { cinema: 20, reading: 12, games: 8, music: 15 },
        },
        activeDomain: 'cinema',
        onSelectDomain: () => {},
        onUpdateProfile: () => {},
        onOpenWrapped: () => {},
      })
    );

    // Exatamente UM botão Compartilhar (sem botão duplicado Gerar Omni Wrapped no rodapé)
    const shareMatches = html.match(/data-testid="stats-share-btn"/g) || [];
    assert.equal(shareMatches.length, 1);
    assert.match(html, />Compartilhar</);
    assert.equal(html.includes('Gerar Omni Wrapped (PNG)'), false);

    // Seletor de período e 5 seções presentes na ordem correta
    assert.match(html, /data-testid="stats-period-selector"/);
    assert.match(html, /data-testid="stats-collapsible-sections"/);
    for (const id of ['reading', 'goals', 'distribution', 'top5', 'heatmap']) {
      assert.match(html, new RegExp(`data-testid="stats-section-${id}"`));
    }

    // Todas as seções recolhidas por padrão no primeiro render
    assert.equal(html.includes('data-testid="metrics-reading-time-section"'), false);
    assert.equal(html.includes('data-testid="annual-goals-editor"'), false);

    // Sem <input type="number"> em StatsScreen (usa NativeStepper no editor de metas)
    const statsSrc = readSrc('src/screens/StatsScreen.jsx');
    assert.equal(/type\s*=\s*["']number["']/.test(statsSrc), false);
    assert.match(statsSrc, /<NativeStepper\b/);
  });

  it('5. Metas anuais persistem no annualGoal já existente (sem duplicar campos), mantêm legado numérico e restauram via backup v2', () => {
    // a) Preserva legado numérico intacto
    assert.equal(normalizeAnnualGoalValue(40), 40);
    assert.deepEqual(resolveAnnualGoalsByDomain(40), {
      cinema: 40,
      reading: 12,
      games: 12,
      music: 12,
    });

    // b) Atualiza meta por mundo usando apenas `annualGoal`
    let goal = updateDomainAnnualGoal(24, 'reading', 18);
    goal = updateDomainAnnualGoal(goal, 'games', 6);
    goal = updateDomainAnnualGoal(goal, 'music', 30);
    assert.deepEqual(goal, {
      cinema: 24,
      reading: 18,
      games: 6,
      music: 30,
    });

    // c) Progresso anual por mundo calcula apenas conclusões no ano local alvo
    const items = [
      { id: 'c1', domain: 'cinema', status: 'completed', completedDate: '2026-03-10' },
      { id: 'c2', domain: 'cinema', status: 'completed', completedDate: '2025-11-20' }, // ano anterior
      { id: 'r1', domain: 'reading', status: 'completed', firstCompletedAt: '2026-05-01' },
      { id: 'r2', domain: 'reading', status: 'completed', firstCompletedAt: '2026-08-12' },
      { id: 'g1', domain: 'games', status: 'playing', updatedAt: '2026-09-01' }, // não concluído
    ];
    const prog = computeAnnualGoalsProgress(items, goal, 2026);
    assert.equal(prog.year, 2026);
    assert.equal(prog.domains.find((d) => d.domainId === 'cinema').completed, 1);
    assert.equal(prog.domains.find((d) => d.domainId === 'reading').completed, 2);
    assert.equal(prog.domains.find((d) => d.domainId === 'games').completed, 0);
    assert.equal(prog.totalCompleted, 3);
    assert.equal(prog.totalTarget, 78);

    // d) Backup v2 (buildCodiceDatabase -> JSON -> migrateDatabase -> hydrateAppSnapshotFromDatabase) preserva annualGoal por mundo
    const db = buildCodiceDatabase({
      items,
      profile: {
        displayName: 'Colecionador',
        handle: '@colec',
        annualGoal: goal,
      },
    });
    const roundTripped = hydrateAppSnapshotFromDatabase(
      migrateDatabase(JSON.parse(JSON.stringify(db)))
    );
    assert.deepEqual(roundTripped.profile.annualGoal, {
      cinema: 24,
      reading: 18,
      games: 6,
      music: 30,
    });
    // Nenhum campo duplicado criado no perfil
    assert.equal('annualGoals' in roundTripped.profile, false);
    assert.equal('goalsByDomain' in roundTripped.profile, false);
  });
});
