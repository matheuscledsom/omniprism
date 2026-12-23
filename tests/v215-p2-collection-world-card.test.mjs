import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { findForbiddenEmojisOrSymbols } from '../src/lib/emojiCheck.js';
import { computeCollectionCardMetrics } from '../src/lib/visualCollectionsModel.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';
let cardMod = null;

describe('OMNIPRISM v2.15.0 — Etapa P2: Cartão Mundinho Editorial (Faixa Peek & Mosaico 2x2)', () => {
  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-p2-'));
    const outfile = path.join(tmpDir, 'collection-world-card.mjs');
    await esbuild.build({
      entryPoints: [path.join(ROOT_DIR, 'src/components/collections/CollectionWorldCard.jsx')],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      jsx: 'automatic',
      packages: 'external',
      logLevel: 'silent',
    });
    cardMod = await import(pathToFileURL(outfile).href);
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. renderiza faixa peek sem emojis, sem rótulos de ruído quando sem prazo e destaca nextUpWorkId', () => {
    const folder = {
      id: 'vf-books-1',
      name: 'Trilogia Fundação',
      kind: 'manual',
      role: 'saga',
      worldScope: 'books',
      orderedWorkIds: ['b1', 'b2', 'b3'],
      pinned: true,
      targetDate: '',
    };
    const items = [
      { id: 'b1', title: 'Fundação', domain: 'reading', workType: 'book', status: 'completed', totalPages: 250, pagesRead: 250 },
      { id: 'b2', title: 'Fundação e Império', domain: 'reading', workType: 'book', status: 'queued', totalPages: 300, pagesRead: 0 },
      { id: 'b3', title: 'Segunda Fundação', domain: 'reading', workType: 'book', status: 'queued', totalPages: 320, pagesRead: 0 },
    ];
    const metrics = computeCollectionCardMetrics(
      folder,
      new Map(items.map((i) => [i.id, i]))
    );

    const html = renderToStaticMarkup(
      React.createElement(cardMod.CollectionWorldCard, {
        folder,
        metrics,
        variant: 'strip',
        themeMode: 'dark',
        onAddWorksToFolder: () => {},
      })
    );

    assert.equal(findForbiddenEmojisOrSymbols(html).length, 0);
    assert.match(html, /Trilogia Fundação/);
    assert.match(html, /1 \/ 3 livros/);
    assert.match(html, /aspect-\[2\/3\]/);
    assert.match(html, /data-testid="collection-cover-tile-b2"[^>]*data-next-up="true"/);
    assert.equal(html.includes('sem prazo'), false);
    assert.equal(html.includes('ainda não iniciada'), false);
    assert.equal(html.includes('0 pág'), false);
    assert.equal(html.includes('collection-conditional-footer-vf-books-1'), false);
    assert.match(html, /data-testid="collection-add-tile-vf-books-1"/);
  });

  it('2. exibe ritmo condicional quando há targetDate e usa proporção 1:1 para música pura', () => {
    const nowMs = Date.parse('2026-12-01T12:00:00.000Z');
    const booksFolder = {
      id: 'vf-goal',
      name: 'Meta Dezembro',
      kind: 'manual',
      worldScope: 'books',
      orderedWorkIds: ['b1'],
      targetDate: '2026-12-10',
    };
    const b1 = {
      id: 'b1',
      title: 'Duna',
      domain: 'reading',
      workType: 'book',
      status: 'playing',
      totalPages: 520,
      pagesRead: 100,
    };
    const bookMetrics = computeCollectionCardMetrics(
      booksFolder,
      new Map([['b1', b1]]),
      { nowMs }
    );
    const bookHtml = renderToStaticMarkup(
      React.createElement(cardMod.CollectionWorldCard, {
        folder: booksFolder,
        metrics: bookMetrics,
        variant: 'strip',
        themeMode: 'white',
      })
    );
    assert.match(bookHtml, /data-testid="collection-conditional-footer-vf-goal"/);
    assert.match(bookHtml, /Até 10 dez/);
    assert.match(bookHtml, /42 pág\/dia/);

    const musicFolder = {
      id: 'vf-music',
      name: 'Discografia Daft Punk',
      kind: 'manual',
      worldScope: 'music',
      orderedWorkIds: ['m1', 'm2'],
    };
    const musicItems = new Map([
      ['m1', { id: 'm1', title: 'Discovery', domain: 'music', workType: 'album', status: 'completed' }],
      ['m2', { id: 'm2', title: 'Random Access Memories', domain: 'music', workType: 'album', status: 'playing' }],
    ]);
    const musicMetrics = computeCollectionCardMetrics(musicFolder, musicItems, { nowMs });
    const musicHtml = renderToStaticMarkup(
      React.createElement(cardMod.CollectionWorldCard, {
        folder: musicFolder,
        metrics: musicMetrics,
        variant: 'strip',
        themeMode: 'dark',
      })
    );
    assert.match(musicHtml, /aspect-square/);
    assert.match(musicHtml, /Ouvido/);
    assert.match(musicHtml, /Ouvindo/);
  });

  it('3. suporta Mosaico 2x2 para 1, 2, 3 e 4 capas e cancela long-press ao deslizar > 8px', () => {
    for (const count of [1, 2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => `w${i + 1}`);
      const itemsMap = new Map(
        ids.map((id, idx) => [
          id,
          { id, title: `Obra ${idx + 1}`, domain: 'cinema', workType: 'movie', status: 'queued' },
        ])
      );
      const folder = {
        id: `vf-mos-${count}`,
        name: `Mosaico ${count}`,
        kind: 'manual',
        worldScope: 'cinema',
        orderedWorkIds: ids,
      };
      const metrics = computeCollectionCardMetrics(folder, itemsMap);
      const html = renderToStaticMarkup(
        React.createElement(cardMod.CollectionWorldCard, {
          folder,
          metrics,
          variant: 'mosaic',
          themeMode: 'dark',
        })
      );
      assert.match(html, new RegExp(`data-testid="collection-mosaic-grid-${count}"`));
      if (count === 1) assert.match(html, /grid-cols-1 grid-rows-1/);
      if (count === 2) assert.match(html, /grid-cols-2 grid-rows-1/);
      if (count >= 3) assert.match(html, /grid-cols-2 grid-rows-2/);
    }

    assert.equal(
      cardMod.shouldCancelLongPressOnMove({ x: 100, y: 200 }, { x: 104, y: 203 }),
      false
    );
    assert.equal(
      cardMod.shouldCancelLongPressOnMove({ x: 100, y: 200 }, { x: 112, y: 200 }),
      true
    );
  });
});
