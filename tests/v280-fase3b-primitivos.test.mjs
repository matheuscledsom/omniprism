import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  acquireNativeSheetLock,
  clampStepperValue,
  computeLargeTitleProgress,
  computePullRefreshState,
  getActiveNativeSheetId,
  releaseNativeSheetLock,
  resetNativeSheetLockForTests,
  resolveMenuKeyboardIndex,
  resolveSegmentedNextIndex,
  resolveSwipeActionOutcome,
  shouldReduceNativeMotion,
  stepStepperValue,
} from '../src/components/native/nativeHelpers.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';
let nativeMod = null;
let galleryMod = null;

async function buildAndImport(entryRelPath, outName) {
  const outfile = path.join(tmpDir, outName);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, entryRelPath)],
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

describe('OMNIPRISM v2.8.0 — Fase 3B: Primitivos Nativos (src/components/native/) e Galeria Dev', () => {
  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-3b-'));
    nativeMod = await buildAndImport('src/components/native/index.js', 'native-index.mjs');
    galleryMod = await buildAndImport('src/components/native/NativeGalleryDev.jsx', 'native-gallery.mjs');
  });

  after(() => {
    resetNativeSheetLockForTests();
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. NativeLargeTitleHeader: renderiza titulo grande, modo encolhido ao rolar e respeita reduced-motion', () => {
    const { NativeLargeTitleHeader } = nativeMod;
    const expandedHtml = renderToStaticMarkup(
      React.createElement(NativeLargeTitleHeader, {
        title: 'Catálogo',
        subtitle: 'Cinema & Séries',
        forceCollapsed: false,
        reducedMotion: false,
      })
    );
    assert.match(expandedHtml, /data-collapsed="false"/);
    assert.match(expandedHtml, /native-chrome-header/);
    assert.match(expandedHtml, /<h1[^>]*native-large-title/);
    assert.match(expandedHtml, /Catálogo/);

    const collapsedHtml = renderToStaticMarkup(
      React.createElement(NativeLargeTitleHeader, {
        title: 'Catálogo',
        forceCollapsed: true,
        reducedMotion: true,
      })
    );
    assert.match(collapsedHtml, /data-collapsed="true"/);
    assert.match(collapsedHtml, /data-reduced-motion="true"/);
    assert.equal(collapsedHtml.includes('<h1'), false);

    assert.equal(computeLargeTitleProgress(0, 56).collapsed, false);
    assert.equal(computeLargeTitleProgress(56, 56).collapsed, true);
  });

  it('2. NativeTabBar: limita a no maximo 5 destinos, garante alvos >= 44px e aria-current', () => {
    const { NativeTabBar, NATIVE_TABBAR_MAX_ITEMS } = nativeMod;
    assert.equal(NATIVE_TABBAR_MAX_ITEMS, 5);

    const sixItems = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({
      id,
      label: `Aba ${id}`,
      badge: id === 'a' ? 3 : null,
    }));
    const html = renderToStaticMarkup(
      React.createElement(NativeTabBar, {
        items: sixItems,
        activeId: 'b',
        onSelect: () => {},
        reducedMotion: true,
      })
    );
    const buttons = html.match(/<button\b/g) || [];
    assert.equal(buttons.length, 5, 'NativeTabBar deve aceitar no maximo 5 destinos');
    assert.match(html, /aria-current="page"/);
    assert.match(html, /min-h-\[44px\]/);
    assert.match(html, /native-chrome-tabbar/);
    assert.match(html, /data-reduced-motion="true"/);
  });

  it('3. NativeGroupedList e NativeRow: slots icone, titulo, detalhe, acessorio, acao e divisores hairline', () => {
    const { NativeGroupedList, NativeRow } = nativeMod;
    const html = renderToStaticMarkup(
      React.createElement(
        NativeGroupedList,
        { header: 'Preferências', footer: 'Salvo localmente neste aparelho' },
        React.createElement(NativeRow, {
          key: 'r1',
          title: 'Modo de superfície',
          detail: 'OKLCH Dark',
          accessory: 'Dark',
          showChevron: true,
          onClick: () => {},
        }),
        React.createElement(NativeRow, {
          key: 'r2',
          title: 'Remover item',
          destructive: true,
          action: React.createElement(
            'button',
            { type: 'button', className: 'min-h-[44px] min-w-[44px]' },
            'Ação'
          ),
        })
      )
    );
    assert.match(html, /role="list"/);
    assert.match(html, /role="listitem"/);
    assert.match(html, /native-divider/);
    assert.match(html, /Preferências/);
    assert.match(html, /Salvo localmente neste aparelho/);
    assert.match(html, /min-h-\[44px\]/);
  });

  it('4. NativeSegmentedControl: indicador deslizante, navegacao por teclado e reduced-motion', () => {
    const { NativeSegmentedControl } = nativeMod;
    const html = renderToStaticMarkup(
      React.createElement(NativeSegmentedControl, {
        ariaLabel: 'Modo',
        value: 'white',
        onChange: () => {},
        reducedMotion: true,
        options: [
          { value: 'dark', label: 'Dark' },
          { value: 'white', label: 'White' },
          { value: 'sepia', label: 'Sépia' },
        ],
      })
    );
    assert.match(html, /role="tablist"/);
    assert.match(html, /role="tab"/);
    assert.match(html, /aria-selected="true"/);
    assert.match(html, /data-native-segmented-indicator="true"/);
    assert.match(html, /translateX\(100%\)/);
    assert.match(html, /transition:none/);

    // Navegacao de teclado (ArrowRight, ArrowLeft, Home, End)
    assert.equal(resolveSegmentedNextIndex(0, 'ArrowRight', 3), 1);
    assert.equal(resolveSegmentedNextIndex(2, 'ArrowRight', 3), 0);
    assert.equal(resolveSegmentedNextIndex(0, 'ArrowLeft', 3), 2);
    assert.equal(resolveSegmentedNextIndex(1, 'Home', 3), 0);
    assert.equal(resolveSegmentedNextIndex(1, 'End', 3), 2);
  });

  it('5. NativeSheet: alca, Cancelar/Titulo/Salvar, aria-modal e garantia nunca modal sobre modal', () => {
    const { NativeSheet } = nativeMod;
    const closedHtml = renderToStaticMarkup(
      React.createElement(NativeSheet, { isOpen: false, title: 'Oculta', onClose: () => {} }, 'Corpo')
    );
    assert.equal(closedHtml, '');

    const openHtml = renderToStaticMarkup(
      React.createElement(
        NativeSheet,
        {
          isOpen: true,
          title: 'Editar Progresso',
          onClose: () => {},
          onSave: () => {},
          reducedMotion: true,
        },
        React.createElement('p', null, 'Conteúdo da folha')
      )
    );
    assert.match(openHtml, /role="dialog"/);
    assert.match(openHtml, /aria-modal="true"/);
    assert.match(openHtml, /data-native-sheet-handle="true"/);
    assert.match(openHtml, />Cancelar</);
    assert.match(openHtml, />Editar Progresso</);
    assert.match(openHtml, />Salvar</);
    assert.match(openHtml, /min-h-\[44px\]/);

    // Garantia "nunca modal sobre modal"
    resetNativeSheetLockForTests();
    let closedA = 0;
    acquireNativeSheetLock('sheet-a', () => {
      closedA += 1;
    });
    assert.equal(getActiveNativeSheetId(), 'sheet-a');
    acquireNativeSheetLock('sheet-b', () => {});
    assert.equal(closedA, 1, 'Abrir Sheet B deve solicitar fechamento imediato da Sheet A');
    assert.equal(getActiveNativeSheetId(), 'sheet-b');
    releaseNativeSheetLock('sheet-b');
    assert.equal(getActiveNativeSheetId(), null);
  });

  it('6. NativeStepper: substitui input numerico cru por - valor +, spinbutton, clamping e alvos >= 44px', () => {
    const { NativeStepper } = nativeMod;
    const html = renderToStaticMarkup(
      React.createElement(NativeStepper, {
        label: 'Episódios',
        value: 5,
        min: 0,
        max: 24,
        step: 1,
        unit: 'eps',
        onChange: () => {},
      })
    );
    assert.equal(/<input/i.test(html), false, 'NativeStepper nao pode renderizar <input type="number"> cru');
    assert.match(html, /role="spinbutton"/);
    assert.match(html, /aria-valuenow="5"/);
    assert.match(html, /aria-valuemin="0"/);
    assert.match(html, /aria-valuemax="24"/);
    assert.match(html, /5 eps/);
    assert.match(html, /native-tabular/);
    assert.match(html, /min-h-\[44px\]/);

    assert.equal(clampStepperValue(-5, { min: 0, max: 10 }), 0);
    assert.equal(clampStepperValue(99, { min: 0, max: 10 }), 10);
    assert.equal(stepStepperValue(3.5, 1, { min: 0, max: 5, step: 0.5 }), 4);
    assert.equal(stepStepperValue(0, -1, { min: 0, max: 5, step: 1 }), 0);
  });

  it('7. NativeSwipeActions, NativeContextMenu, NativePullToRefresh, NativeEmptyState, NativeSkeleton e NativeToast', () => {
    const {
      NativeSwipeActions,
      NativeContextMenu,
      NativePullToRefresh,
      NativeEmptyState,
      NativeSkeleton,
      NativeToast,
    } = nativeMod;

    // SwipeActions
    const swipeHtml = renderToStaticMarkup(
      React.createElement(
        NativeSwipeActions,
        {
          itemLabel: 'Solaris',
          onComplete: () => {},
          onEdit: () => {},
          onDelete: () => {},
          onUndoDelete: () => {},
          showInlineAccessibleActions: true,
          reducedMotion: true,
        },
        React.createElement('div', null, 'Solaris')
      )
    );
    assert.match(swipeHtml, /Concluir/);
    assert.match(swipeHtml, /Editar/);
    assert.match(swipeHtml, /Excluir/);
    assert.match(swipeHtml, /min-h-\[44px\]/);
    assert.equal(resolveSwipeActionOutcome(80, 60), 'leading');
    assert.equal(resolveSwipeActionOutcome(-80, 60), 'trailing');
    assert.equal(resolveSwipeActionOutcome(20, 60), 'none');

    // ContextMenu
    const menuHtml = renderToStaticMarkup(
      React.createElement(
        NativeContextMenu,
        {
          initialOpen: true,
          triggerLabel: 'Opções da obra',
          items: [
            { id: 'edit', label: 'Editar', onSelect: () => {} },
            { id: 'del', label: 'Excluir', destructive: true, onSelect: () => {} },
          ],
        },
        React.createElement('span', null, 'Item')
      )
    );
    assert.match(menuHtml, /role="menu"/);
    assert.match(menuHtml, /role="menuitem"/);
    assert.match(menuHtml, /aria-haspopup="menu"/);
    assert.equal(resolveMenuKeyboardIndex(0, 'ArrowDown', 2), 1);
    assert.equal(resolveMenuKeyboardIndex(0, 'ArrowUp', 2), 1);
    assert.equal(resolveMenuKeyboardIndex(1, 'Home', 2), 0);
    assert.equal(resolveMenuKeyboardIndex(0, 'End', 2), 1);

    // PullToRefresh
    const ptrHtml = renderToStaticMarkup(
      React.createElement(
        NativePullToRefresh,
        {
          isRefreshing: true,
          showManualButton: true,
          reducedMotion: true,
          onRefresh: () => {},
        },
        React.createElement('div', null, 'Lista')
      )
    );
    assert.match(ptrHtml, /Atualizando\.\.\./);
    assert.equal(ptrHtml.includes('animate-spin'), false, 'Reduced motion desliga animate-spin');
    assert.equal(computePullRefreshState(0, 64).phase, 'idle');
    assert.equal(computePullRefreshState(32, 64).phase, 'pulling');
    assert.equal(computePullRefreshState(72, 64).phase, 'ready');

    // EmptyState
    const emptyHtml = renderToStaticMarkup(
      React.createElement(NativeEmptyState, {
        title: 'Sem obras',
        description: 'Busque um título para começar.',
        actionLabel: 'Catalogar',
        onAction: () => {},
      })
    );
    assert.match(emptyHtml, /Sem obras/);
    assert.match(emptyHtml, /Catalogar/);
    assert.equal(emptyHtml.includes('border-dashed'), false);

    // Skeleton
    const skelCoverHtml = renderToStaticMarkup(
      React.createElement(NativeSkeleton, {
        variant: 'cover',
        count: 3,
        aspect: '1/1',
        reducedMotion: true,
      })
    );
    assert.match(skelCoverHtml, /aria-busy="true"/);
    assert.match(skelCoverHtml, /aspect-square/);
    assert.match(skelCoverHtml, /animation:none/);

    // Toast com Desfazer
    const toastHtml = renderToStaticMarkup(
      React.createElement(NativeToast, {
        open: true,
        inline: true,
        tone: 'success',
        message: 'Removido da fila',
        onUndo: () => {},
        onDismiss: () => {},
      })
    );
    assert.match(toastHtml, /role="status"/);
    assert.match(toastHtml, /Removido da fila/);
    assert.match(toastHtml, />Desfazer</);
    assert.match(toastHtml, /min-h-\[44px\]/);

    // Helper reduced-motion
    assert.equal(shouldReduceNativeMotion(true), true);
    assert.equal(shouldReduceNativeMotion(false), false);
  });

  it('8. NativeGalleryDev: renderiza todos os primitivos nos 3 modos de superficie (dark/white/sepia) e 4 mundos', () => {
    const { NativeGalleryDev, GALLERY_SURFACE_MODES, GALLERY_DOMAIN_OPTIONS } = galleryMod;
    assert.deepEqual(
      GALLERY_SURFACE_MODES.map((m) => m.value),
      ['dark', 'white', 'sepia']
    );
    assert.deepEqual(
      GALLERY_DOMAIN_OPTIONS.map((d) => d.value),
      ['cinema', 'reading', 'games', 'music']
    );

    for (const mode of ['dark', 'white', 'sepia']) {
      for (const domain of ['cinema', 'reading', 'games', 'music']) {
        const html = renderToStaticMarkup(
          React.createElement(NativeGalleryDev, {
            initialMode: mode,
            initialDomain: domain,
          })
        );
        assert.match(html, new RegExp(`data-preview-mode="${mode}"`));
        assert.match(html, new RegExp(`data-native-domain="${domain}"`));
        assert.match(html, /data-native-header="large-title"/);
        assert.match(html, /data-native-tabbar="true"/);
        assert.match(html, /data-native-grouped-list="true"/);
        assert.match(html, /data-native-segmented="true"/);
        assert.match(html, /data-native-stepper="true"/);
        assert.match(html, /data-native-swipe-actions="true"/);
        assert.match(html, /data-native-context-menu="true"/);
        assert.match(html, /data-native-pull-refresh="true"/);
        assert.match(html, /data-native-empty-state="true"/);
        assert.match(html, /data-native-skeleton=/);
        assert.match(html, /data-native-toast="true"/);
      }
    }
  });
});
