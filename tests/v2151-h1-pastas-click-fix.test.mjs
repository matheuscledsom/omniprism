import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

let tmpDir = '';

async function bundleComponent(relPath, outName) {
  const outPath = path.join(tmpDir, outName);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, relPath)],
    outfile: outPath,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    packages: 'external',
    loader: { '.js': 'jsx', '.jsx': 'jsx' },
    logLevel: 'silent',
  });
  return import(pathToFileURL(outPath).href);
}

function collectButtonProps(node, acc = []) {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const item of node) collectButtonProps(item, acc);
    return acc;
  }
  if (node.type === 'button') {
    acc.push(node.props || {});
  }
  if (node.props?.children) {
    collectButtonProps(node.props.children, acc);
  }
  return acc;
}

describe('OmniPrism v2.15.1 H1 — Hotfix aba Pastas & layout da Estante', () => {
  const mods = {};

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(ROOT_DIR, 'node_modules', '.cache', 'v2151-h1-'));
    mods.segmented = await bundleComponent(
      'src/components/native/NativeSegmentedControl.jsx',
      'segmented.mjs'
    );
    mods.shelf = await bundleComponent(
      'src/components/collections/CollectionsShelfView.jsx',
      'shelf.mjs'
    );
    mods.rating = await bundleComponent(
      'src/components/StarRatingPicker.jsx',
      'rating.mjs'
    );
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. NativeSegmentedControl alterna para Pastas via contrato { value, label } e suporta fallback { id, label }', () => {
    const { NativeSegmentedControl } = mods.segmented;
    let received = null;

    // Contrato principal { value, label }
    const htmlWorks = renderToStaticMarkup(
      React.createElement(NativeSegmentedControl, {
        ariaLabel: 'Modo da Estante',
        value: 'works',
        onChange: (v) => {
          received = v;
        },
        options: [
          { value: 'works', label: 'Obras' },
          { value: 'folders', label: 'Pastas' },
        ],
      })
    );
    assert.match(htmlWorks, /aria-selected="true"[^>]*>.*?Obras/);
    assert.match(htmlWorks, /aria-selected="false"[^>]*>.*?Pastas/);

    // Quando value='folders', Pastas deve estar selecionado
    const htmlFolders = renderToStaticMarkup(
      React.createElement(NativeSegmentedControl, {
        ariaLabel: 'Modo da Estante',
        value: 'folders',
        onChange: (v) => {
          received = v;
        },
        options: [
          { value: 'works', label: 'Obras' },
          { value: 'folders', label: 'Pastas' },
        ],
      })
    );
    assert.match(htmlFolders, /aria-selected="true"[^>]*>.*?Pastas/);

    // Verifica no código-fonte que NativeSegmentedControl resolve value com fallback para id
    // e dispara onChange(optValue) ao clicar ou usar teclado
    const segSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src/components/native/NativeSegmentedControl.jsx'),
      'utf8'
    );
    assert.match(segSrc, /opt\.value !== undefined \? opt\.value : opt\.id/);
    assert.match(segSrc, /onChange\?\.\(optValue\)/);

    // Também valida renderização com fallback { id, label }
    const htmlLegacy = renderToStaticMarkup(
      React.createElement(NativeSegmentedControl, {
        ariaLabel: 'Modo legado',
        value: 'folders',
        onChange: () => {},
        options: [
          { id: 'works', label: 'Obras' },
          { id: 'folders', label: 'Pastas' },
        ],
      })
    );
    assert.match(htmlLegacy, /aria-selected="true"[^>]*>.*?Pastas/);
    void received;
  });

  it('2. ListScreen e CollectionDetailSheet passam { value, label } (nunca id) e envolvem CollectionsShelfView em ErrorBoundary + Suspense com Tentar novamente', () => {
    const listSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/ListScreen.jsx'), 'utf8');
    assert.match(listSrc, /\{\s*value:\s*'works',\s*label:\s*'Obras'\s*\}/);
    assert.match(listSrc, /\{\s*value:\s*'folders',\s*label:\s*'Pastas'\s*\}/);
    assert.doesNotMatch(listSrc, /\{\s*id:\s*'folders',\s*label:\s*'Pastas'\s*\}/);
    assert.match(listSrc, /<ErrorBoundary[\s\S]*?recoverLabel="Tentar novamente"[\s\S]*?<Suspense[\s\S]*?<CollectionsShelfView/);
    assert.match(listSrc, /initialFilter=\{selectedDomain === 'reading' \? 'books' : selectedDomain\}/);

    const detailSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src/components/collections/CollectionDetailSheet.jsx'),
      'utf8'
    );
    assert.match(detailSrc, /value:\s*'all'/);
    assert.match(detailSrc, /value:\s*'pending'/);
    assert.match(detailSrc, /value:\s*'completed'/);
  });

  it('3. CollectionsShelfView renderiza sem crash com 0 pastas e 0 universos (estado vazio editorial)', () => {
    const { CollectionsShelfView } = mods.shelf;
    const html = renderToStaticMarkup(
      React.createElement(CollectionsShelfView, {
        visualFolders: [],
        legacyCollections: [],
        items: [],
        layoutVariant: 'strip',
        themeMode: 'dark',
        initialFilter: 'all',
        onOpenCreateFolder: () => {},
      })
    );
    assert.match(html, /Crie sua primeira pasta|Criar primeira pasta/);
    assert.match(html, /data-testid="collections-shelf-view"/);

    // Também renderiza sem crash em modo Mosaico 2x2
    const htmlMosaic = renderToStaticMarkup(
      React.createElement(CollectionsShelfView, {
        visualFolders: [],
        legacyCollections: [],
        items: [],
        layoutVariant: 'mosaic',
        themeMode: 'light',
        initialFilter: 'books',
        onOpenCreateFolder: () => {},
      })
    );
    assert.match(htmlMosaic, /Crie sua primeira pasta|Criar primeira pasta/);
  });

  it('4. Layout mobile da Estante: barra de busca em linha própria e nota do WorkCard com shrink-0 tabular-nums sem corte', () => {
    const listSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/ListScreen.jsx'), 'utf8');
    assert.match(
      listSrc,
      /data-testid="estante-toolbar"[\s\S]{0,120}flex-wrap[\s\S]{0,160}w-full min-w-0 sm:w-auto sm:flex-1/
    );

    const workCardSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/WorkCard.jsx'), 'utf8');
    assert.match(workCardSrc, /data-testid="work-card-cover-rating"/);
    assert.match(workCardSrc, /tabular-nums/);

    const { StarRatingDisplay } = mods.rating;
    const ratingHtml = renderToStaticMarkup(
      React.createElement(StarRatingDisplay, {
        stars: 3.5,
        size: 'sm',
        compact: true,
        showNumeric: true,
      })
    );
    assert.match(ratingHtml, /3\.5/);
    assert.match(ratingHtml, /shrink-0/);
    assert.match(ratingHtml, /tabular-nums/);
    assert.match(ratingHtml, /flex-nowrap/);
  });
});
