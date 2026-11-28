import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildCommandPaletteEntries } from '../src/components/commandPaletteSearch.js';
import { DEFAULT_FEATURE_FLAGS } from '../src/config/featureFlags.js';
import {
  clearRegisteredCommandsForTests,
  registerCommand,
} from '../src/lib/commandRegistry.js';
import {
  getWorkSectionsForDomain,
  listRegisteredWorkSections,
  resetWorkSectionsForTests,
} from '../src/lib/workSections.js';

const ROOT_DIR = process.cwd();
const CACHE_DIR = path.join(ROOT_DIR, 'node_modules', '.cache', 'omniprism-4b-test');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

async function importBundledJsx(relPath) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const slug = relPath.replace(/[^a-zA-Z0-9]+/g, '_');
  const outFile = path.join(CACHE_DIR, `${slug}.mjs`);
  const workSectionsUrl = pathToFileURL(
    path.join(ROOT_DIR, 'src/lib/workSections.js')
  ).href;
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, relPath)],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'lucide-react'],
    plugins: [
      {
        name: 'share-work-sections-singleton',
        setup(build) {
          build.onResolve({ filter: /workSections(\.js)?$/ }, () => ({
            path: workSectionsUrl,
            external: true,
          }));
        },
      },
    ],
  });
  return import(`${pathToFileURL(outFile).href}?t=${Date.now()}`);
}

afterEach(() => {
  clearRegisteredCommandsForTests();
  resetWorkSectionsForTests();
});

after(() => {
  fs.rmSync(CACHE_DIR, { recursive: true, force: true });
});

describe('OMNIPRISM v2.8.0 — Fase 4B: Ficha da Obra em Seções Registradas, NativeSheets, Transição de Capa e Paleta Contextual', () => {
  it('1. WorkDetailPage vira orquestrador enxuto com cabeçalho compacto fixo, ação primária única, NativeContextMenu e zero inputs em modo leitura', () => {
    const detailSrc = readText('src/components/WorkDetailPage.jsx');
    const lineCount = detailSrc.split('\n').length;
    assert.ok(
      lineCount < 2300,
      `WorkDetailPage.jsx deve encolher mais de 50% frente às 4837 linhas anteriores (atual: ${lineCount})`
    );

    // Cabeçalho editorial + compacto fixo ao rolar + ação primária + menu de contexto + linhas agrupadas
    assert.match(detailSrc, /data-testid="work-detail-compact-header"/);
    assert.match(detailSrc, /native-chrome-header/);
    assert.match(detailSrc, /data-testid="work-primary-action"/);
    assert.match(detailSrc, /<NativeContextMenu\b/);
    assert.match(detailSrc, /<NativeGroupedList\b/);

    // Invariante estrito: zero <input>, <textarea>, <select> ou <table> no orquestrador e em TODAS as seções de leitura
    assert.equal(/<input\b|<textarea\b|<select\b/i.test(detailSrc), false);
    assert.equal(/<table\b/i.test(detailSrc), false);

    const sectionsDir = path.join(ROOT_DIR, 'src/components/work/sections');
    const sectionFiles = fs
      .readdirSync(sectionsDir)
      .filter((f) => f.endsWith('.jsx'));
    assert.ok(sectionFiles.length >= 10, `Esperado >= 10 seções extraídas, encontrado ${sectionFiles.length}`);

    for (const file of sectionFiles) {
      const src = readText(path.join('src/components/work/sections', file));
      assert.equal(
        /<input\b|<textarea\b|<select\b/i.test(src),
        false,
        `Seção de leitura ${file} não pode renderizar inputs abertos`
      );
      assert.equal(/<table\b/i.test(src), false, `Seção ${file} não pode usar <table>`);
    }

    // Sheets de edição montadas exclusivamente após {isEditDrawerOpen && ( e sem <input type="number">
    const markerIdx = detailSrc.indexOf('{isEditDrawerOpen && (');
    assert.ok(markerIdx > 0);
    const afterMarker = detailSrc.slice(markerIdx);
    assert.match(afterMarker, /<WorkEditSheet\b/);
    assert.match(afterMarker, /<WorkManualLinkSheet\b/);
    assert.match(afterMarker, /<WorkAchievementsSheet\b/);

    for (const sheetFile of [
      'src/components/work/WorkEditSheet.jsx',
      'src/components/work/WorkAchievementsSheet.jsx',
      'src/components/work/WorkManualLinkSheet.jsx',
    ]) {
      const sheetSrc = readText(sheetFile);
      assert.match(sheetSrc, /<NativeSheet\b/, `${sheetFile} deve usar NativeSheet`);
      assert.equal(
        /<input\b[^>]*\btype\s*=\s*["'{`]*number\b/i.test(sheetSrc),
        false,
        `${sheetFile} não pode conter <input type="number"> cru`
      );
    }

    const editSheetSrc = readText('src/components/work/WorkEditSheet.jsx');
    const achSheetSrc = readText('src/components/work/WorkAchievementsSheet.jsx');
    assert.match(editSheetSrc, /<NativeStepper\b/);
    assert.match(achSheetSrc, /<NativeStepper\b/);
  });

  it('2. Registro workSections.js contém todas as seções extraídas e o exemplo desativado (WorkDisabledExampleSection) + docs/UI_PATTERNS.md', async () => {
    const sectionsIndex = await importBundledJsx('src/components/work/sections/index.jsx');
    sectionsIndex.ensureWorkDetailSectionsRegistered();

    const registered = listRegisteredWorkSections();
    const ids = new Set(registered.map((s) => s.id));
    for (const requiredId of sectionsIndex.CORE_WORK_SECTION_IDS) {
      assert.ok(ids.has(requiredId), `Seção obrigatória não registrada: ${requiredId}`);
    }

    // Seção exemplo está registrada, mas DESATIVADA por padrão
    const defaultCinemaOverview = getWorkSectionsForDomain(
      'cinema',
      { item: { id: 'w1', title: 'Stalker' }, workDomain: 'cinema' },
      { slot: 'overview' }
    );
    assert.equal(
      defaultCinemaOverview.some((s) => s.id === 'example-future-echoes'),
      false,
      'Seção exemplo deve permanecer desativada por padrão'
    );

    // Quando explicitamente ativada no contexto de teste, aparece ordenada e renderiza via SSR
    const enabledOverview = getWorkSectionsForDomain(
      'cinema',
      {
        item: { id: 'w1', title: 'Stalker' },
        workDomain: 'cinema',
        enableFutureEchoesExample: true,
      },
      { slot: 'overview' }
    );
    const exampleEntry = enabledOverview.find((s) => s.id === 'example-future-echoes');
    assert.ok(exampleEntry, 'Seção exemplo deve aparecer quando habilitada em teste');

    const exampleHtml = renderToStaticMarkup(
      exampleEntry.render({ item: { id: 'w1', title: 'Stalker' } })
    );
    assert.match(exampleHtml, /data-example-disabled-section="true"/);
    assert.match(exampleHtml, /Ecos em Outros Mundos/);
    assert.match(exampleHtml, /Stalker/);

    // Documentação de extensão em docs/UI_PATTERNS.md
    const patternsDoc = readText('docs/UI_PATTERNS.md');
    assert.match(patternsDoc, /registerWorkSection/);
    assert.match(patternsDoc, /Ecos em Outros Mundos/);
    assert.match(patternsDoc, /Formato e Versão/);
    assert.match(patternsDoc, /Re-experiência/);
    assert.match(patternsDoc, /WorkDisabledExampleSection\.jsx/);
  });

  it('3. Transição capa -> ficha (view-transition-name) conectada atrás de nativeCoverTransition (padrão DESLIGADO)', () => {
    assert.equal(DEFAULT_FEATURE_FLAGS.nativeCoverTransition, false);

    const detailSrc = readText('src/components/WorkDetailPage.jsx');
    const cardSrc = readText('src/components/WorkCard.jsx');
    const appSrc = readText('src/App.jsx');

    assert.match(detailSrc, /isFeatureEnabled\('nativeCoverTransition'\)/);
    assert.match(detailSrc, /COVER_VIEW_TRANSITION_NAME/);
    assert.match(detailSrc, /viewTransitionName:/);
    assert.match(cardSrc, /data-cover-transition-origin="true"/);
    assert.match(cardSrc, /onSelectItem\?\.\(item,\s*coverContainerRef\.current\)/);
    assert.match(appSrc, /runCoverToDetailTransition/);
    assert.match(appSrc, /handleOpenWorkDetail\(item\?\.id,\s*coverEl\)/);
  });

  it('4. Paleta de comandos contextual: registra Avaliar esta obra, Marcar como concluída e Adicionar à coleção ao abrir ficha', () => {
    const detailSrc = readText('src/components/WorkDetailPage.jsx');
    assert.match(detailSrc, /registerCommand\(\{[\s\S]*Avaliar esta obra/);
    assert.match(detailSrc, /registerCommand\(\{[\s\S]*Marcar como concluída/);
    assert.match(detailSrc, /registerCommand\(\{[\s\S]*Adicionar à coleção/);

    // Verifica que comandos contextuais (order < 50) aparecem no topo sem perder comandos fixos
    const executed = [];
    const u1 = registerCommand({
      id: 'work-detail-rate',
      label: 'Avaliar esta obra',
      kind: 'Obra atual',
      keywords: ['avaliar', 'estrelas'],
      order: 5,
      run: () => executed.push('rate'),
    });
    const u2 = registerCommand({
      id: 'work-detail-complete',
      label: 'Marcar como concluída',
      kind: 'Obra atual',
      keywords: ['concluir'],
      order: 6,
      run: () => executed.push('complete'),
    });
    const u3 = registerCommand({
      id: 'work-detail-collection',
      label: 'Adicionar à coleção',
      kind: 'Obra atual',
      keywords: ['colecao'],
      order: 7,
      run: () => executed.push('collection'),
    });

    const emptyEntries = buildCommandPaletteEntries({ query: '', items: [] });
    const labels = emptyEntries.map((e) => e.label);
    assert.ok(labels.includes('Avaliar esta obra'));
    assert.ok(labels.includes('Marcar como concluída'));
    assert.ok(labels.includes('Adicionar à coleção'));
    assert.ok(labels.includes('Ir para Início'));
    assert.ok(labels.includes('Alternar tema'));

    emptyEntries.find((e) => e.label === 'Avaliar esta obra').run();
    emptyEntries.find((e) => e.label === 'Marcar como concluída').run();
    emptyEntries.find((e) => e.label === 'Adicionar à coleção').run();
    assert.deepEqual(executed, ['rate', 'complete', 'collection']);

    // Limpeza ao desmontar a ficha remove os comandos contextuais
    u1();
    u2();
    u3();
    const afterUnmount = buildCommandPaletteEntries({ query: '', items: [] });
    assert.equal(
      afterUnmount.some((e) => e.label === 'Avaliar esta obra'),
      false
    );
  });

  it('5. SSR real: WorkBookEditionsSection, WorkGamesProgressSection (com NativeStepper) e WorkAchievementsSheet renderizam sem erros nem input number', async () => {
    const editionsMod = await importBundledJsx(
      'src/components/work/sections/WorkBookEditionsSection.jsx'
    );
    const gamesMod = await importBundledJsx(
      'src/components/work/sections/WorkGamesProgressSection.jsx'
    );
    const achSheetMod = await importBundledJsx(
      'src/components/work/WorkAchievementsSheet.jsx'
    );

    const editionsHtml = renderToStaticMarkup(
      React.createElement(editionsMod.WorkBookEditionsSection, {
        editionBaseWork: { id: 'b1', title: 'Grande Sertão: Veredas', releaseYear: 1956 },
        linkedBookEditions: [{ id: 'b2', title: 'Edição Especial Capa Dura', bookFormat: 'Físico' }],
        onSelectItem: () => {},
      })
    );
    assert.match(editionsHtml, /book-editions-relation/);
    assert.match(editionsHtml, /Grande Sertão: Veredas/);
    assert.equal(/<input\b/i.test(editionsHtml), false);

    const gamesHtml = renderToStaticMarkup(
      React.createElement(gamesMod.WorkGamesProgressSection, {
        item: {
          id: 'g1',
          title: 'Shadow of the Colossus',
          domain: 'games',
          platform: 'PS2',
          hoursPlayed: 14,
          achievements: { source: 'manual', unlocked: 12, total: 40 },
        },
        runDomainQuickAction: () => {},
        achSourceTab: 'manual',
        setAchSourceTab: () => {},
        achSyncLoading: false,
        achSyncFeedback: { type: 'idle', message: '' },
        setAchSyncFeedback: () => {},
        steamIdDraft: '',
        steamAppIdDraft: '',
        raUsernameDraft: '',
        raGameIdDraft: '',
        openAchievementsSheet: () => {},
        handleSyncSteamAchievements: () => {},
        handleSyncRetroAchievements: () => {},
        onUpdateItem: () => {},
        onOpenEditDrawer: () => {},
        showToast: () => {},
      })
    );
    assert.match(gamesHtml, /game-achievements-section/);
    assert.match(gamesHtml, /data-native-stepper="true"/);
    assert.match(gamesHtml, /role="spinbutton"/);
    assert.match(gamesHtml, /Manual \/ Console Offline/);
    assert.equal(/<input\b/i.test(gamesHtml), false);

    const achSheetHtml = renderToStaticMarkup(
      React.createElement(achSheetMod.WorkAchievementsSheet, {
        isOpen: true,
        onClose: () => {},
        item: {
          id: 'g1',
          title: 'Shadow of the Colossus',
          achievements: { source: 'manual', unlocked: 12, total: 40 },
        },
        achSourceTab: 'manual',
        setAchSourceTab: () => {},
        achManualUnlockedDraft: '12',
        setAchManualUnlockedDraft: () => {},
        achManualTotalDraft: '40',
        setAchManualTotalDraft: () => {},
        steamIdDraft: '',
        setSteamIdDraft: () => {},
        steamAppIdDraft: '',
        setSteamAppIdDraft: () => {},
        raUsernameDraft: '',
        setRaUsernameDraft: () => {},
        raGameIdDraft: '',
        setRaGameIdDraft: () => {},
        achSyncLoading: false,
        achSyncFeedback: { type: 'idle', message: '' },
        setAchSyncFeedback: () => {},
        handleSyncSteamAchievements: () => {},
        handleSyncRetroAchievements: () => {},
        onUpdateItem: () => {},
        showToast: () => {},
      })
    );
    assert.match(achSheetHtml, /data-native-sheet="true"/);
    assert.match(achSheetHtml, /data-native-stepper="true"/);
    assert.equal(/type="number"/i.test(achSheetHtml), false);
  });
});
