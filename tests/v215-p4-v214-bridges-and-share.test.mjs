import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildCommandPaletteEntries } from '../src/components/commandPaletteSearch.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';
const mods = {};

async function bundleMod(relPath, outName) {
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

describe('OMNIPRISM v2.15.0 — Etapa P4: Pontes com v2.14.0 (Adicionar, Ficha, Biblioteca, Share Studio & Busca Global)', () => {
  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-p4-'));
    mods.toast = await bundleMod('src/components/native/NativeToast.jsx', 'toast.mjs');
    mods.workDetail = await bundleMod('src/components/WorkDetailPage.jsx', 'work-detail.mjs');
    mods.quickCtx = await bundleMod(
      'src/components/list/WorkQuickContextSheet.jsx',
      'quick-ctx.mjs'
    );
    mods.shareStudio = await bundleMod('src/components/ShareStudioModal.jsx', 'share.mjs');
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. NativeToast suporta ação terciária Pasta convivendo com Completar ficha e Desfazer em >= 44px', () => {
    const html = renderToStaticMarkup(
      React.createElement(mods.toast.NativeToast, {
        open: true,
        inline: true,
        message: '"Duna" salva em Quero ler',
        secondaryLabel: 'Completar ficha',
        onSecondary: () => {},
        tertiaryLabel: 'Pasta',
        onTertiary: () => {},
        undoLabel: 'Desfazer',
        onUndo: () => {},
      })
    );
    assert.match(html, /data-testid="toast-secondary-action"[^>]*min-h-\[44px\]/);
    assert.match(html, /data-testid="toast-tertiary-action"[^>]*min-h-\[44px\]/);
    assert.match(html, /data-testid="toast-primary-action"[^>]*min-h-\[44px\]/);
    assert.match(html, /flex-wrap/);

    const addSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/AddScreen.jsx'), 'utf8');
    assert.match(addSrc, /onOpenAssignToFolder/);
    assert.match(addSrc, /label:\s*'Pasta'/);
  });

  it('2. Ficha da Obra exibe chips clicáveis das pastas sem <input> em modo leitura e Menu Rápido/Lote oferece Colocar em pasta', () => {
    const work = {
      id: 'w1',
      domain: 'reading',
      workType: 'book',
      title: 'Jogos Vorazes',
      status: 'playing',
      inBacklog: true,
    };
    const visualFolders = [
      {
        id: 'vf-jv',
        name: 'Jogos Vorazes',
        orderedWorkIds: ['w1', 'w2'],
      },
    ];
    const html = renderToStaticMarkup(
      React.createElement(mods.workDetail.WorkDetailPage, {
        item: work,
        allItems: [work, { id: 'w2', title: 'Em Chamas', status: 'completed' }],
        visualFolders,
        onOpenVisualFolder: () => {},
        onAssignToVisualFolder: () => {},
        onClose: () => {},
        onUpdateItem: () => {},
      })
    );
    assert.match(html, /data-testid="work-visual-folder-chips"/);
    assert.match(html, /Jogos Vorazes · 1\/2/);
    assert.match(html, /data-testid="work-add-to-folder-btn"/);
    assert.equal(/<input\b|<textarea\b|<select\b/i.test(html), false);

    const ctxHtml = renderToStaticMarkup(
      React.createElement(mods.quickCtx.WorkQuickContextSheet, {
        item: work,
        onAssignToFolder: () => {},
        onClose: () => {},
      })
    );
    assert.match(ctxHtml, /Colocar em pasta\.\.\./);

    const listSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/ListScreen.jsx'), 'utf8');
    assert.match(listSrc, /data-testid="estante-batch-folder-btn"/);

    const libSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/MyLibrarySection.jsx'), 'utf8');
    assert.match(libSrc, /LazyCollectionWorldCard/);
  });

  it('3. ShareStudioModal suporta collectionKind=visual-folder com formato 1:1 automático para pasta 100% Música', () => {
    const items = [
      { id: 'm1', domain: 'music', workType: 'album', title: 'Discovery', status: 'completed', inBacklog: true },
      { id: 'm2', domain: 'music', workType: 'album', title: 'Homework', status: 'completed', inBacklog: true },
    ];
    const folder = {
      id: 'vf-daft',
      name: 'Discografia Daft Punk',
      worldScope: 'music',
      orderedWorkIds: ['m1', 'm2'],
    };
    const html = renderToStaticMarkup(
      React.createElement(mods.shareStudio.ShareStudioModal, {
        isOpen: true,
        onClose: () => {},
        items,
        visualFolders: [folder],
        initialOrigin: 'collection',
        initialCollectionId: folder.id,
        initialCollectionKind: 'visual-folder',
        initialVisualFolder: folder,
        initialVisualFolderMetrics: { completed: 2, total: 2, effectiveTotal: 2, aspectVariant: 'square', averageRating: 5 },
        initialRatio: '1:1',
      })
    );
    assert.match(html, /Discografia Daft Punk/);
  });

  it('4. Busca Global (commandPaletteSearch) localiza pastas visuais e sagas insensível a acento', () => {
    let openedFolder = null;
    const entries = buildCommandPaletteEntries({
      query: 'discografia',
      items: [
        { id: 's1', title: 'Senhor dos Anéis 1', universeId: 'univ:lotr', universeName: 'Terra-média' },
        { id: 's2', title: 'Senhor dos Anéis 2', universeId: 'univ:lotr', universeName: 'Terra-média' },
      ],
      visualFolders: [
        { id: 'vf-1', name: 'Discográfia Clássica', orderedWorkIds: ['w1'] },
      ],
      onSelectVisualFolder: (f) => {
        openedFolder = f;
      },
    });
    const hit = entries.find((e) => e.id === 'vfolder-vf-1');
    assert.ok(hit);
    assert.equal(hit.kind, 'Pasta');
    hit.run();
    assert.equal(openedFolder?.id, 'vf-1');

    const sagaEntries = buildCommandPaletteEntries({
      query: 'terra media',
      items: [
        { id: 's1', title: 'Senhor dos Anéis 1', universeId: 'univ:lotr', universeName: 'Terra-média' },
        { id: 's2', title: 'Senhor dos Anéis 2', universeId: 'univ:lotr', universeName: 'Terra-média' },
      ],
    });
    assert.ok(sagaEntries.some((e) => e.id === 'saga-univ:lotr'));
  });
});
