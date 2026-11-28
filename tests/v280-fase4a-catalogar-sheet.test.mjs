import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  getQuickFieldsForDomain,
  listRegisteredQuickFields,
  registerQuickField,
  resetQuickFieldsForTests,
} from '../src/lib/quickFields.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';
let quickSheetMod = null;
let manualSheetMod = null;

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

describe('OMNIPRISM v2.8.0 — Fase 4A: Catalogar como Sheet Nativa + quickFields.js', () => {
  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-4a-'));
    quickSheetMod = await buildAndImport(
      'src/components/catalog/QuickCatalogSheet.jsx',
      'quick-sheet.mjs'
    );
    manualSheetMod = await buildAndImport(
      'src/components/catalog/ManualCatalogSheet.jsx',
      'manual-sheet.mjs'
    );
  });

  after(() => {
    resetQuickFieldsForTests();
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. quickFields.js: registerQuickField ordena, filtra por dominio/status e aceita campos futuros sem editar AddScreen', () => {
    resetQuickFieldsForTests();
    const unregWhere = registerQuickField('cinema', {
      id: 'where-watched',
      order: 20,
      visibleIf: (status) => status === 'playing' || status === 'completed',
      render: () => 'onde-assisti',
    });
    registerQuickField('*', {
      id: 'format-version',
      order: 10,
      visibleIf: (status) => status !== 'queued',
      render: () => 'formato-versao',
    });

    // Fila (queued) -> nenhum campo extra visivel
    assert.deepEqual(getQuickFieldsForDomain('cinema', 'queued'), []);

    // Em andamento -> ordenado por order (10 -> 20)
    assert.deepEqual(
      getQuickFieldsForDomain('cinema', 'playing').map((f) => f.id),
      ['format-version', 'where-watched']
    );

    // Outro dominio herda apenas '*'
    assert.deepEqual(
      getQuickFieldsForDomain('reading', 'completed').map((f) => f.id),
      ['format-version']
    );

    unregWhere();
    assert.equal(listRegisteredQuickFields().some((f) => f.id === 'where-watched'), false);
  });

  it('2. QuickCatalogSheet: abre em NativeSheet sem pre-selecao, Fila = zero perguntas extras e campos sob demanda por dominio', () => {
    const { QuickCatalogSheet } = quickSheetMod;

    // Sem pre-selecao de status -> botao Adicionar desabilitado
    const noStatusHtml = renderToStaticMarkup(
      React.createElement(QuickCatalogSheet, {
        draftItem: { id: 'c1', domain: 'cinema', workType: 'movie', title: 'Solaris', releaseYear: 1972, status: '' },
        effectiveDomain: 'cinema',
        onClose: () => {},
        onSave: () => {},
        onPatchDraft: () => {},
      })
    );
    assert.match(noStatusHtml, /data-native-sheet="true"/);
    assert.match(noStatusHtml, />Cancelar</);
    assert.match(noStatusHtml, />Solaris</);
    assert.match(noStatusHtml, /disabled=""/);
    assert.equal(noStatusHtml.includes('data-native-stepper'), false);

    // Fila (queued) -> ZERO perguntas extras (sem stepper, sem estrelas, sem Mais detalhes)
    const queuedHtml = renderToStaticMarkup(
      React.createElement(QuickCatalogSheet, {
        draftItem: { id: 'b1', domain: 'reading', workType: 'book', title: 'Grande Sertão', status: 'queued', totalPages: 600 },
        effectiveDomain: 'reading',
        onClose: () => {},
        onSave: () => {},
        onPatchDraft: () => {},
      })
    );
    assert.equal(queuedHtml.includes('Página atual'), false);
    assert.equal(queuedHtml.includes('Mais detalhes'), false);
    assert.equal(queuedHtml.includes('Avaliar por 5 critérios'), false);

    // Livros (Lendo): pagina atual com NativeStepper + formato (sem <input type="number">)
    const readingPlayingHtml = renderToStaticMarkup(
      React.createElement(QuickCatalogSheet, {
        draftItem: { id: 'b2', domain: 'reading', workType: 'book', title: 'Dom Casmurro', status: 'playing', pagesRead: 42, totalPages: 256 },
        effectiveDomain: 'reading',
        onClose: () => {},
        onSave: () => {},
        onPatchDraft: () => {},
      })
    );
    assert.match(readingPlayingHtml, /Página atual/);
    assert.match(readingPlayingHtml, /data-native-stepper="true"/);
    assert.equal(/<input[^>]*type="number"/i.test(readingPlayingHtml), false);

    // Musica (Ouvindo): tipo + audicoes com NativeStepper
    const musicHtml = renderToStaticMarkup(
      React.createElement(QuickCatalogSheet, {
        draftItem: { id: 'm1', domain: 'music', workType: 'album', title: 'Clube da Esquina', status: 'playing', listenCount: 3 },
        effectiveDomain: 'music',
        onClose: () => {},
        onSave: () => {},
        onPatchDraft: () => {},
      })
    );
    assert.match(musicHtml, /Audições/);
    assert.match(musicHtml, /data-native-stepper="true"/);

    // Cinema serie (Assistindo): Temporada e Episodio com NativeStepper
    const seriesHtml = renderToStaticMarkup(
      React.createElement(QuickCatalogSheet, {
        draftItem: { id: 's1', domain: 'cinema', workType: 'series', title: 'Dark', status: 'playing', currentSeason: 2, currentEpisode: 4, totalEpisodes: 26 },
        effectiveDomain: 'cinema',
        onClose: () => {},
        onSave: () => {},
        onPatchDraft: () => {},
      })
    );
    assert.match(seriesHtml, /Temporada/);
    assert.match(seriesHtml, /Episódio/);
    assert.match(seriesHtml, /data-native-stepper="true"/);

    // Concluido -> StarRatingPicker (5 estrelas + Avaliar por 5 criterios) + Mais detalhes recolhido
    const completedHtml = renderToStaticMarkup(
      React.createElement(QuickCatalogSheet, {
        draftItem: { id: 'g1', domain: 'games', workType: 'game', title: 'Hollow Knight', status: 'completed', availablePlatforms: ['PC', 'Nintendo Switch'] },
        effectiveDomain: 'games',
        onClose: () => {},
        onSave: () => {},
        onPatchDraft: () => {},
      })
    );
    assert.match(completedHtml, /Avaliar por 5 critérios/);
    assert.match(completedHtml, /quick-sheet-game-chips/);
    assert.match(completedHtml, /Mais detalhes/);
  });

  it('3. ManualCatalogSheet: NativeSheet com linhas agrupadas, ISBN em Livros, capa upload/URL, Mais detalhes recolhido e zero <input type="number">', () => {
    const { ManualCatalogSheet } = manualSheetMod;
    const html = renderToStaticMarkup(
      React.createElement(ManualCatalogSheet, {
        isOpen: true,
        manualDraft: {
          id: 'man-1',
          domain: 'reading',
          workType: 'book',
          title: 'A Hora da Estrela',
          status: 'queued',
        },
        effectiveDomain: 'reading',
        onClose: () => {},
        onSave: () => {},
        onPatchManual: () => {},
        onIsbnLookup: () => {},
      })
    );
    assert.match(html, /data-native-sheet="true"/);
    assert.match(html, /data-native-grouped-list="true"/);
    assert.match(html, /Buscar ISBN/);
    assert.match(html, /accept="image\/\*"/);
    assert.match(html, /Mais detalhes \(opcional\)/);
    assert.equal(/<input[^>]*type="number"/i.test(html), false);
  });

  it('4. AddScreen e App.jsx: preservam busca primeiro, banner Entre para carregar capas, haptica e Desfazer apos adicionar', () => {
    const addSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/AddScreen.jsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.jsx'), 'utf8');

    assert.match(addSrc, /const QuickCatalogSheet = lazy\(/);
    assert.match(addSrc, /const ManualCatalogSheet = lazy\(/);
    assert.match(addSrc, /Entrar para carregar capas/);
    assert.match(addSrc, /hapticSuccess\(\)/);
    assert.match(addSrc, /<NativeSkeleton/);
    assert.match(addSrc, /<NativeEmptyState/);
    assert.match(appSrc, /Adição desfeita/);
    assert.match(appSrc, /label:\s*'Desfazer'/);
  });
});
