import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { findForbiddenEmojisOrSymbols } from '../src/lib/emojiCheck.js';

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

describe('OMNIPRISM v2.15.0 — Etapa P3: Visão Pastas na Estante, Categorização & Criador em 1 Passo', () => {
  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-p3-'));
    mods.shelf = await bundleMod(
      'src/components/collections/CollectionsShelfView.jsx',
      'shelf.mjs'
    );
    mods.detail = await bundleMod(
      'src/components/collections/CollectionDetailSheet.jsx',
      'detail.mjs'
    );
    mods.creator = await bundleMod(
      'src/components/collections/CreateOrEditCollectionSheet.jsx',
      'creator.mjs'
    );
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. ListScreen integra alternador Obras ↔ Pastas e alternador Faixa ↔ Mosaico 2x2 preservando Estante limpa', () => {
    const listSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/ListScreen.jsx'), 'utf8');
    assert.match(listSrc, /NativeSegmentedControl/);
    assert.match(listSrc, /value:\s*'works',\s*label:\s*'Obras'/);
    assert.match(listSrc, /value:\s*'folders',\s*label:\s*'Pastas'/);
    assert.match(listSrc, /data-testid="folders-layout-toggle"/);
    assert.match(listSrc, /data-testid="folders-new-btn"/);
  });

  it('2. CollectionsShelfView renderiza filtros em 1 linha, Fixadas (máx 3), Em aberto, Concluídas recolhida com média e estado vazio editorial', () => {
    const items = [
      { id: 'b1', title: 'Duna', domain: 'reading', workType: 'book', status: 'completed', rating: 90, inBacklog: true },
      { id: 'b2', title: 'Messias de Duna', domain: 'reading', workType: 'book', status: 'playing', inBacklog: true },
      { id: 'm1', title: 'Discovery', domain: 'music', workType: 'album', status: 'completed', rating: 100, inBacklog: true },
    ];
    const visualFolders = [
      { id: 'f-pin', name: 'Duna Fixada', kind: 'manual', worldScope: 'books', orderedWorkIds: ['b1', 'b2'], pinned: true },
      { id: 'f-open', name: 'Para Ler', kind: 'manual', worldScope: 'books', orderedWorkIds: ['b2'], pinned: false },
      { id: 'f-done', name: 'Daft Punk Completa', kind: 'manual', worldScope: 'music', orderedWorkIds: ['m1'], pinned: false },
    ];

    const html = renderToStaticMarkup(
      React.createElement(mods.shelf.CollectionsShelfView, {
        visualFolders,
        items,
        layoutVariant: 'strip',
        themeMode: 'dark',
      })
    );
    assert.equal(findForbiddenEmojisOrSymbols(html).length, 0);
    assert.match(html, /data-testid="collections-filter-chips"/);
    assert.match(html, /Livros/);
    assert.match(html, /Cinema &amp; Séries/);
    assert.match(html, /Games/);
    assert.match(html, /Música/);
    assert.match(html, /Em andamento/);
    assert.match(html, /Completas/);
    assert.match(html, /data-testid="collections-pinned-section"/);
    assert.match(html, /data-testid="collections-open-section"/);
    assert.match(html, /data-testid="collections-completed-section"/);
    assert.match(html, /Concluídas \(1 pasta · média 5\)/);

    // Estado vazio com sugestão de sagas quando houver franchiseName >= 2 sem pasta ainda
    const sagaItems = [
      { id: 's1', title: 'Matrix 1', domain: 'cinema', franchiseName: 'Matrix', inBacklog: true },
      { id: 's2', title: 'Matrix 2', domain: 'cinema', franchiseName: 'Matrix', inBacklog: true },
    ];
    const emptyHtml = renderToStaticMarkup(
      React.createElement(mods.shelf.CollectionsShelfView, {
        visualFolders: [],
        items: sagaItems,
        onOpenCreateFolder: () => {},
        onCreateFromSeriesCandidates: () => {},
      })
    );
    assert.match(emptyHtml, /data-testid="collections-empty-state"/);
    assert.match(emptyHtml, /Criar primeira pasta/);
    assert.match(emptyHtml, /data-testid="collections-create-from-sagas-btn"/);
  });

  it('3. CollectionDetailSheet expõe Subir/Descer em ordem Manual e aviso claro na exclusão; CreateOrEditCollectionSheet cria em 1 passo', () => {
    const items = [
      { id: 'w1', title: 'Obra A', domain: 'cinema', workType: 'movie', status: 'completed', rating: 90 },
      { id: 'w2', title: 'Obra B', domain: 'cinema', workType: 'movie', status: 'queued' },
    ];
    const folder = {
      id: 'f-detail',
      name: 'Maratona',
      kind: 'manual',
      orderMode: 'manual',
      orderedWorkIds: ['w1', 'w2'],
    };

    const detailHtml = renderToStaticMarkup(
      React.createElement(mods.detail.CollectionDetailSheet, {
        isOpen: true,
        folder,
        items,
        onClose: () => {},
        onReorderWorks: () => {},
        onDeleteFolder: () => {},
      })
    );
    assert.match(detailHtml, /data-testid="collection-detail-sheet"/);
    assert.match(detailHtml, /data-testid="collection-move-up-w1"/);
    assert.match(detailHtml, /data-testid="collection-move-down-w1"/);
    assert.match(detailHtml, /data-testid="collection-detail-delete-btn"/);

    // Criador em 1 passo sem exigir campos opcionais
    const creatorHtml = renderToStaticMarkup(
      React.createElement(mods.creator.CreateOrEditCollectionSheet, {
        isOpen: true,
        onClose: () => {},
        items,
        existingFolders: [folder],
      })
    );
    assert.match(creatorHtml, /data-testid="create-collection-sheet"/);
    assert.match(creatorHtml, /data-testid="collection-name-input"/);
    assert.match(creatorHtml, /data-testid="collection-picker-cover-w1"/);
    assert.match(creatorHtml, /data-testid="collection-optional-toggle"/);

    // Modo Atribuir
    const assignHtml = renderToStaticMarkup(
      React.createElement(mods.creator.CreateOrEditCollectionSheet, {
        isOpen: true,
        onClose: () => {},
        items,
        existingFolders: [folder],
        assignWorkIds: ['w2'],
      })
    );
    assert.match(assignHtml, /data-testid="assign-collection-sheet"/);
    assert.match(assignHtml, /Criar nova pasta já com esta obra/);
  });
});
