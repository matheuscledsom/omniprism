import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildCommandPaletteEntries } from '../src/components/commandPaletteSearch.js';
import {
  SWIPE_EDGE_GUARD_PX,
  computeHoldRepeatTiming,
  evaluateSwipeGesture,
  isElementInsideHorizontalCarousel,
  parseStepperTypedInput,
  resolveSwipeActionOutcome,
} from '../src/components/native/nativeHelpers.js';
import {
  EDGE_SWIPE_START_ZONE_PX,
  evaluateEdgeSwipeBack,
} from '../src/components/native/shellHelpers.js';
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAG_DEFINITIONS,
} from '../src/config/featureFlags.js';
import { clearRegisteredCommandsForTests } from '../src/lib/commandRegistry.js';
import {
  SAVED_VIEWS_STORAGE_KEY,
  createSavedView,
  deleteSavedView,
  loadSavedViews,
  registerSavedViewCommands,
  renameSavedView,
  restoreSavedView,
} from '../src/lib/savedViews.js';

const ROOT_DIR = process.cwd();
const CACHE_DIR = path.join(ROOT_DIR, 'node_modules', '.cache', 'omniprism-4c-test');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

async function importBundledJsx(relPath) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const slug = relPath.replace(/[^a-zA-Z0-9]+/g, '_');
  const outFile = path.join(CACHE_DIR, `${slug}.mjs`);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, relPath)],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'lucide-react'],
  });
  return import(`${pathToFileURL(outFile).href}?t=${Date.now()}`);
}

afterEach(() => {
  clearRegisteredCommandsForTests();
});

after(() => {
  fs.rmSync(CACHE_DIR, { recursive: true, force: true });
});

describe('OMNIPRISM v2.8.0 — Fase 4C: Estante, Visões Salvas, NativeStepper (digitar/acelerar) e Swipe sem conflito', () => {
  it('1. NativeStepper: tocar para digitar valores altos (página 347), decimais (horas 12,5), hold acelerado e largeStep configurável', async () => {
    // Digitação direta com valores altos e decimais
    assert.equal(parseStepperTypedInput('347', { min: 0, max: 9999, step: 1 }), 347);
    assert.equal(parseStepperTypedInput('12,5', { min: 0, max: 9999, step: 0.5 }), 12.5);
    assert.equal(parseStepperTypedInput('99999', { min: 0, max: 600, step: 1 }), 600);
    assert.equal(parseStepperTypedInput('', { min: 0, max: 600, step: 1 }), null);
    assert.equal(parseStepperTypedInput('abc', { min: 0, max: 600, step: 1 }), null);

    // Aceleração ao segurar com largeStep (ex.: páginas +10, horas +2)
    const t0 = computeHoldRepeatTiming(0, { step: 1, largeStep: 10 });
    const t2 = computeHoldRepeatTiming(2, { step: 1, largeStep: 10 });
    const t6 = computeHoldRepeatTiming(6, { step: 1, largeStep: 10 });
    const t12 = computeHoldRepeatTiming(12, { step: 1, largeStep: 10 });
    assert.equal(t0.delayMs, 380);
    assert.equal(t0.deltaStep, 1);
    assert.ok(t2.delayMs < t0.delayMs);
    assert.equal(t6.deltaStep, 10);
    assert.ok(t12.delayMs < t6.delayMs);
    assert.equal(t12.deltaStep, 10);

    // SSR real com página 347 e largeStep=10 (sem <input type="number">)
    const stepperMod = await importBundledJsx('src/components/native/NativeStepper.jsx');
    const html = renderToStaticMarkup(
      React.createElement(stepperMod.NativeStepper, {
        label: 'Página atual',
        value: 347,
        min: 0,
        max: 1200,
        step: 1,
        largeStep: 10,
        onChange: () => {},
      })
    );
    assert.match(html, /data-native-stepper="true"/);
    assert.match(html, /data-large-step="10"/);
    assert.match(html, /aria-valuenow="347"/);
    assert.match(html, /Toque para digitar/);
    assert.equal(/type="number"/i.test(html), false);

    // Campos obrigatórios configurados com largeStep
    const quickSrc = readText('src/components/catalog/QuickCatalogSheet.jsx');
    const editSrc = readText('src/components/work/WorkEditSheet.jsx');
    assert.match(quickSrc, /label="Página atual"[\s\S]*?largeStep=\{10\}/);
    assert.match(quickSrc, /label="Audições"[\s\S]*?largeStep=\{5\}/);
    assert.match(quickSrc, /label="Episódio atual"[\s\S]*?largeStep=\{5\}/);
    assert.match(editSrc, /label="Páginas Lidas"[\s\S]*?largeStep=\{10\}/);
    assert.match(editSrc, /label="Horas Jogadas"[\s\S]*?step=\{0\.5\}[\s\S]*?largeStep=\{2\}/);
    assert.match(editSrc, /label="Audições"[\s\S]*?largeStep=\{5\}/);
    assert.match(editSrc, /label="Total de Episódios"[\s\S]*?largeStep=\{5\}/);
  });

  it('2. Swipe Actions: bloqueia 28px da borda esquerda (sem conflito com edge-swipe back), rolagem vertical e carrossel horizontal', () => {
    assert.equal(SWIPE_EDGE_GUARD_PX, 28);
    assert.equal(SWIPE_EDGE_GUARD_PX, EDGE_SWIPE_START_ZONE_PX);

    // Zona da borda esquerda (<= 28px): pertence exclusivamente ao gesto de voltar do shell/sistema
    for (const edgeX of [0, 10, 20, 28]) {
      const swipeRes = evaluateSwipeGesture({
        startX: edgeX,
        startY: 200,
        currentX: edgeX + 90,
        currentY: 204,
      });
      assert.equal(swipeRes.allowed, false, `Swipe não deve iniciar em startX=${edgeX}`);
      assert.equal(swipeRes.lockedAxis, 'edge-back');

      const backRes = evaluateEdgeSwipeBack({
        startX: edgeX,
        startY: 200,
        currentX: edgeX + 90,
        currentY: 204,
        canGoBack: true,
      });
      assert.equal(backRes.shouldTrigger, true, `Edge-back deve funcionar em startX=${edgeX}`);
    }

    // Fora dos 28px: edge-back NÃO dispara, swipe horizontal limpo DISPARA
    const backOutside = evaluateEdgeSwipeBack({
      startX: 40,
      startY: 200,
      currentX: 130,
      currentY: 202,
      canGoBack: true,
    });
    assert.equal(backOutside.active, false);

    const swipeOutside = evaluateSwipeGesture({
      startX: 40,
      startY: 200,
      currentX: 110,
      currentY: 205,
    });
    assert.equal(swipeOutside.allowed, true);
    assert.equal(swipeOutside.lockedAxis, 'horizontal');
    assert.equal(swipeOutside.dx, 70);
    assert.equal(resolveSwipeActionOutcome(swipeOutside.dx, 56), 'leading');

    // Rolagem vertical trava eixo vertical e ignora drift horizontal subsequente
    const verticalStart = evaluateSwipeGesture({
      startX: 120,
      startY: 300,
      currentX: 124,
      currentY: 318,
    });
    assert.equal(verticalStart.allowed, false);
    assert.equal(verticalStart.lockedAxis, 'vertical');

    const afterVerticalDrift = evaluateSwipeGesture({
      startX: 120,
      startY: 300,
      currentX: 220,
      currentY: 330,
      lockedAxis: verticalStart.lockedAxis,
    });
    assert.equal(afterVerticalDrift.allowed, false);
    assert.equal(afterVerticalDrift.lockedAxis, 'vertical');

    // Movimento diagonal ambíguo não dispara swipe
    const diagonal = evaluateSwipeGesture({
      startX: 100,
      startY: 200,
      currentX: 118,
      currentY: 215,
    });
    assert.equal(diagonal.allowed, false);

    // Dentro de carrossel horizontal nunca dispara swipe action
    const inCarousel = evaluateSwipeGesture({
      startX: 100,
      startY: 200,
      currentX: 200,
      currentY: 200,
      inHorizontalCarousel: true,
    });
    assert.equal(inCarousel.allowed, false);
    assert.equal(inCarousel.lockedAxis, 'blocked');

    assert.equal(
      isElementInsideHorizontalCarousel({
        closest: (sel) => (sel.includes('data-horizontal-carousel') ? {} : null),
      }),
      true
    );
    assert.equal(
      isElementInsideHorizontalCarousel({ closest: () => null }),
      false
    );
  });

  it('3. Visões Salvas (omniprism_saved_views_v1): somente local, CRUD com Desfazer, flags 4C padrão LIGADO e comando na paleta', () => {
    assert.equal(SAVED_VIEWS_STORAGE_KEY, 'omniprism_saved_views_v1');

    // Novas flags 4C existem com padrão LIGADO
    const flagIds = FEATURE_FLAG_DEFINITIONS.map((f) => f.id);
    for (const id of ['swipeActions', 'contextMenu', 'savedViews']) {
      assert.ok(flagIds.includes(id), `Flag 4C ausente: ${id}`);
      assert.equal(DEFAULT_FEATURE_FLAGS[id], true, `Flag ${id} deve ter padrão LIGADO`);
    }

    // Garantia explícita: NÃO sincroniza e NÃO entra no backup
    assert.equal(
      readText('src/services/omniSyncService.js').includes(SAVED_VIEWS_STORAGE_KEY),
      false
    );
    assert.equal(
      readText('src/services/backupEngine.js').includes(SAVED_VIEWS_STORAGE_KEY),
      false
    );

    const storage = createMemoryStorage();
    const created = createSavedView(
      {
        name: 'Sci-Fi Favoritos',
        domain: 'cinema',
        filters: { selectedStatus: 'completed', selectedGenre: 'Ficção Científica' },
        sortBy: 'rating',
        layoutMode: 'detailed',
      },
      storage
    );
    assert.equal(created.ok, true);
    assert.equal(loadSavedViews(storage).length, 1);

    const renamed = renameSavedView(created.view.id, 'Clássicos Sci-Fi', storage);
    assert.equal(renamed.ok, true);
    assert.equal(renamed.view.name, 'Clássicos Sci-Fi');

    // Paleta de comandos recebe "Abrir visão: Clássicos Sci-Fi"
    let applied = null;
    const stop = registerSavedViewCommands(renamed.views, (v) => {
      applied = v;
    });
    const paletteEntries = buildCommandPaletteEntries({ query: 'visão', items: [] });
    const viewEntry = paletteEntries.find(
      (e) => e.label === 'Abrir visão: Clássicos Sci-Fi'
    );
    assert.ok(viewEntry, 'Comando "Abrir visão: <nome>" deve existir na Paleta');
    viewEntry.run();
    assert.equal(applied?.id, created.view.id);
    stop();

    // Excluir e Desfazer (restaurar)
    const deleted = deleteSavedView(created.view.id, storage);
    assert.equal(deleted.ok, true);
    assert.equal(loadSavedViews(storage).length, 0);
    const restored = restoreSavedView(deleted.undoSnapshot, storage);
    assert.equal(restored.length, 1);
    assert.equal(restored[0].name, 'Clássicos Sci-Fi');
  });

  it('4. ListScreen integra primitivos nativos, pull-to-refresh, content-visibility, flags e preserva todas as funções', async () => {
    const listSrc = readText('src/screens/ListScreen.jsx');
    const shellSrc = readText('src/components/native/NativeShell.jsx');
    // Cabeçalho editorial único na Estante (NativeLargeTitleHeader vive somente no NativeShell, sem duplicar título)
    assert.match(listSrc, /data-testid="estante-header"/);
    assert.match(shellSrc, /<NativeLargeTitleHeader\b/);
    assert.match(listSrc, /<NativePullToRefresh\b/);
    assert.match(listSrc, /<NativeSwipeActions\b/);
    assert.match(listSrc, /<NativeContextMenu\b/);
    assert.match(listSrc, /<NativeEmptyState\b/);
    assert.match(listSrc, /<NativeSkeleton\b/);
    assert.match(listSrc, /contentVisibility:\s*'auto'/);
    assert.match(listSrc, /containIntrinsicSize:/);
    assert.match(listSrc, /featureFlags\.swipeActions/);
    assert.match(listSrc, /featureFlags\.contextMenu/);
    assert.match(listSrc, /featureFlags\.savedViews/);
    assert.match(listSrc, /SavedViewsSheet/);
    assert.match(listSrc, /WorkQuickContextSheet/);
    assert.match(listSrc, /CollectionManagerSheet/);
    assert.match(listSrc, /registerSavedViewCommands/);

    // SSR real de SavedViewsSheet e WorkQuickContextSheet
    const savedViewsSheetMod = await importBundledJsx(
      'src/components/list/SavedViewsSheet.jsx'
    );
    const svHtml = renderToStaticMarkup(
      React.createElement(savedViewsSheetMod.SavedViewsSheet, {
        isOpen: true,
        onClose: () => {},
        savedViews: [
          {
            id: 'v1',
            name: 'Em andamento',
            domain: 'reading',
            layoutMode: 'detailed',
          },
        ],
        currentSummary: 'Livros · Lendo',
        onCreateView: () => true,
        onApplyView: () => {},
        onRenameView: () => {},
        onDeleteView: () => {},
      })
    );
    assert.match(svHtml, /Visões Salvas/);
    assert.match(svHtml, /omniprism_saved_views_v1/);
    assert.match(svHtml, /Em andamento/);

    const quickCtxMod = await importBundledJsx(
      'src/components/list/WorkQuickContextSheet.jsx'
    );
    const ctxHtml = renderToStaticMarkup(
      React.createElement(quickCtxMod.WorkQuickContextSheet, {
        item: { id: 'w1', title: 'Duna', domain: 'reading', status: 'playing' },
        collections: [{ id: 'c1', name: 'Ficção' }],
        onClose: () => {},
        onOpenWork: () => {},
        onChangeStatus: () => {},
        onAddToCollection: () => {},
        onStartSelectionMode: () => {},
        onDeleteWork: () => {},
      })
    );
    assert.match(ctxHtml, /Abrir ficha/);
    assert.match(ctxHtml, /Mudar status/);
    assert.match(ctxHtml, /Adicionar à coleção/);
    assert.match(ctxHtml, /Excluir do catálogo/);
  });
});
