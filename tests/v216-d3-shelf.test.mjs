import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildDeduplicatedListDetailLine } from '../src/lib/listRowMetadata.js';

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

describe('OmniPrism v2.16.0 D3 — Estante (Grade | Lista, capa com nota e linha de detalhes sem repetição)', () => {
  const mods = {};

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(ROOT_DIR, 'node_modules', '.cache', 'v216-d3-'));
    mods.workCard = await bundleComponent('src/components/WorkCard.jsx', 'workCard.mjs');
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. buildDeduplicatedListDetailLine elimina "Metal · Metal", "Físico · Físico" e páginas duplicadas', () => {
    assert.equal(
      buildDeduplicatedListDetailLine(['Metallica', 1986, 'Metal', 'Metal', 'metal']),
      'Metallica · 1986 · Metal'
    );
    assert.equal(
      buildDeduplicatedListDetailLine(['Frank Herbert', 'Físico · Físico', 'Fisico']),
      'Frank Herbert · Físico'
    );
    assert.equal(
      buildDeduplicatedListDetailLine(['Duna', 'p. 120/300', '120/300 págs', '300 páginas']),
      'Duna · p. 120/300'
    );
    assert.equal(
      buildDeduplicatedListDetailLine([null, '', undefined, 'Vinil', 'vinil']),
      'Vinil'
    );
  });

  it('2. WorkCard (Grade) usa capa 2:3 (1:1 em Música), nota pequena sobre a capa e barra de progresso na base', () => {
    const { WorkCard } = mods.workCard;

    const bookHtml = renderToStaticMarkup(
      React.createElement(WorkCard, {
        item: {
          id: 'b1',
          title: 'Duna',
          director: 'Frank Herbert',
          domain: 'reading',
          workType: 'book',
          status: 'playing',
          pagesRead: 200,
          totalPages: 400,
          rating: 90,
          ratingSource: 'manual',
        },
      })
    );
    assert.match(bookHtml, /aspect-\[2\/3\]/);
    assert.match(bookHtml, /data-testid="work-card-cover-rating"/);
    assert.match(bookHtml, />4\.5</);
    assert.match(bookHtml, /width:50%/);

    const musicHtml = renderToStaticMarkup(
      React.createElement(WorkCard, {
        item: {
          id: 'm1',
          title: 'Master of Puppets',
          director: 'Metallica',
          domain: 'music',
          workType: 'album',
          status: 'completed',
          rating: 100,
          ratingSource: 'manual',
        },
      })
    );
    assert.match(musicHtml, /aspect-square/);
    assert.match(musicHtml, /data-testid="work-card-cover-rating"/);
    assert.match(musicHtml, />5\.0</);
  });

  it('3. ListScreen expõe botão Grade | Lista reconhecível com aria-label e usa buildDeduplicatedListDetailLine no modo Lista', () => {
    const listSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/ListScreen.jsx'), 'utf8');
    assert.match(listSrc, /data-testid="estante-grid-list-toggle"/);
    assert.match(listSrc, /aria-label="Visualização em Grade"/);
    assert.match(listSrc, /aria-label="Visualização em Lista"/);
    assert.match(listSrc, /buildDeduplicatedListDetailLine\(/);
    assert.match(listSrc, /h-20 w-14 shrink-0 rounded-\[10px\]/);
  });
});
