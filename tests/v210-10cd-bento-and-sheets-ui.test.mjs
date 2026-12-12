import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildNextSheetStatusPatch,
  buildSheetProgressPatch,
  buildSheetRatingPatch,
  computeSheetSummaryRow,
} from '../src/services/metricsSheetsEngine.js';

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

const SAMPLE_WORKS = [
  {
    id: 's1',
    domain: 'reading',
    workType: 'book',
    title: 'O Senhor dos Anéis',
    author: 'J.R.R. Tolkien',
    status: 'completed',
    rating: 100,
    ratingSource: 'manual',
    pagesRead: 1200,
    totalPages: 1200,
    completedDate: '2026-12-08',
    universeName: 'Terra-média',
    inBacklog: true,
  },
  {
    id: 's2',
    domain: 'games',
    workType: 'game',
    title: 'Baldur’s Gate 3',
    studio: 'Larian Studios',
    status: 'playing',
    rating: 90,
    ratingSource: 'manual',
    hoursPlayed: 82,
    progress: 65,
    playSessions: [{ id: 'p1', date: '2026-12-11', minutes: 120 }],
    updatedAt: '2026-12-11T18:00:00Z',
    inBacklog: true,
  },
  {
    id: 's3',
    domain: 'cinema',
    workType: 'series',
    title: 'Andor',
    director: 'Tony Gilroy',
    status: 'playing',
    currentEpisode: 6,
    totalEpisodes: 12,
    progress: 50,
    updatedAt: '2026-12-10T21:00:00Z',
    universeName: 'Star Wars',
    inBacklog: true,
  },
];

describe('OMNIPRISM v2.10.0 — Etapas 10C & 10D: Bento Dashboard Editorial e Modo Sheets Interativo', () => {
  let statsScreenMod = null;
  let bentoMod = null;
  let sheetsMod = null;
  let toastMod = null;

  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-10cd-'));
    [statsScreenMod, bentoMod, sheetsMod, toastMod] = await Promise.all([
      bundleComponent('src/screens/StatsScreen.jsx', 'stats-screen'),
      bundleComponent('src/components/metrics/BentoMetricsDashboard.jsx', 'bento-dashboard'),
      bundleComponent('src/components/metrics/MetricsSheetsView.jsx', 'metrics-sheets'),
      bundleComponent('src/context/ToastContext.jsx', 'toast-context'),
    ]);
  });

  after(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. StatsScreen alterna entre Métricas e Sheets preservando filtros compartilhados e lazy-loading', () => {
    const metricsHtml = renderToStaticMarkup(
      React.createElement(statsScreenMod.StatsScreen, {
        items: SAMPLE_WORKS,
        profile: { annualGoal: { cinema: 12, reading: 12, games: 6, music: 10 } },
        activeDomain: 'cinema',
        initialViewMode: 'metrics',
        onSelectDomain: () => {},
        onOpenWrapped: () => {},
      })
    );
    assert.match(metricsHtml, /data-testid="stats-view-mode-switcher"/);
    assert.match(metricsHtml, />Métricas</);
    assert.match(metricsHtml, />Sheets</);
    assert.match(metricsHtml, /data-testid="stats-shared-filters"/);
    assert.match(metricsHtml, /data-testid="stats-shared-search-input"/);
    assert.match(metricsHtml, /data-testid="stats-share-btn"/);
    assert.match(metricsHtml, /data-testid="stats-collapsible-sections"/);

    const sheetsModeHtml = renderToStaticMarkup(
      React.createElement(statsScreenMod.StatsScreen, {
        items: SAMPLE_WORKS,
        profile: { annualGoal: { cinema: 12, reading: 12, games: 6, music: 10 } },
        activeDomain: 'cinema',
        initialViewMode: 'sheets',
        onSelectDomain: () => {},
        onOpenWrapped: () => {},
      })
    );
    assert.match(sheetsModeHtml, /data-testid="stats-shared-filters"/);
    assert.match(sheetsModeHtml, /data-testid="stats-sheets-container"/);

    const statsSrc = readSrc('src/screens/StatsScreen.jsx');
    const appSrc = readSrc('src/App.jsx');
    assert.match(statsSrc, /const BentoMetricsDashboard = lazy\(/);
    assert.match(statsSrc, /const MetricsSheetsView = lazy\(/);
    assert.equal(appSrc.includes('BentoMetricsDashboard'), false);
    assert.equal(appSrc.includes('MetricsSheetsView'), false);
    assert.equal(appSrc.includes('metricsSheetsEngine'), false);
    assert.equal(appSrc.includes('kindleSyncHub'), false);
  });

  it('2. BentoMetricsDashboard renderiza os 4 cards Bento, Heatmap (Menos -> Mais), SVG hachurado e Arco Semicircular', () => {
    const html = renderToStaticMarkup(
      React.createElement(bentoMod.BentoMetricsDashboard, {
        items: SAMPLE_WORKS,
        filteredItems: SAMPLE_WORKS,
        profile: { annualGoal: { cinema: 10, reading: 10, games: 5, music: 5 } },
        bookReadingSessions: [{ workId: 's1', dateKey: '2026-12-11', activeMs: 3_600_000 }],
        world: 'all',
        period: 'all',
      })
    );

    assert.match(html, /data-testid="bento-kpi-grid"/);
    assert.match(html, /data-testid="bento-kpi-total"/);
    assert.match(html, /bg-accent/);
    assert.match(html, /text-accent-ink/);
    assert.match(html, /data-testid="bento-kpi-streak"/);
    assert.match(html, /data-testid="bento-kpi-pace"/);
    assert.match(html, /data-testid="bento-kpi-goal"/);
    assert.match(html, /data-testid="bento-heatmap-card"/);
    assert.match(html, /Menos/);
    assert.match(html, /Mais/);
    assert.match(html, /data-testid="bento-bars-svg"/);
    assert.match(html, /patternTransform="rotate\(45\)"/);
    assert.match(html, /data-testid="bento-progress-arc-svg"/);
    assert.match(html, /tabular-nums/);
  });

  it('3. MetricsSheetsView renderiza barra fx, ordenação por coluna, sticky header, botão Exportar CSV e janela incremental de 40 linhas', () => {
    const htmlAsc = renderToStaticMarkup(
      React.createElement(
        toastMod.ToastProvider,
        null,
        React.createElement(sheetsMod.MetricsSheetsView, {
          filteredItems: SAMPLE_WORKS,
          initialSortKey: 'title',
          initialSortDir: 'asc',
          onUpdateItem: () => {},
          onSelectItem: () => {},
        })
      )
    );

    assert.match(htmlAsc, /data-testid="metrics-sheets-view"/);
    assert.match(htmlAsc, /data-testid="sheets-formula-bar"/);
    assert.match(htmlAsc, /CONT:/);
    assert.match(htmlAsc, /MÉDIA:/);
    assert.match(htmlAsc, /SOMA:/);
    assert.match(htmlAsc, /CONCLUÍDO:/);
    assert.match(htmlAsc, /data-testid="sheets-export-csv-btn"/);
    assert.match(htmlAsc, /Exportar CSV/);
    assert.match(htmlAsc, /sticky top-0/);
    assert.match(htmlAsc, /aria-sort="ascending"/);

    // Ordem ascendente por título: Andor antes de Baldur’s Gate 3 antes de O Senhor dos Anéis
    const posAndor = htmlAsc.indexOf('data-testid="sheets-row-s3"');
    const posBg3 = htmlAsc.indexOf('data-testid="sheets-row-s2"');
    const posLotr = htmlAsc.indexOf('data-testid="sheets-row-s1"');
    assert.ok(posAndor > 0 && posAndor < posBg3 && posBg3 < posLotr);

    // Janela incremental de 40 linhas: 55 obras -> renderiza exatamente 40 linhas iniciais + botão Carregar mais (15 restantes)
    const manyWorks = Array.from({ length: 55 }, (_, i) => ({
      id: `bulk-${i + 1}`,
      domain: 'reading',
      workType: 'book',
      title: `Obra ${String(i + 1).padStart(2, '0')}`,
      status: i % 2 === 0 ? 'completed' : 'playing',
      progress: i % 2 === 0 ? 100 : 40,
      inBacklog: true,
    }));
    const manyHtml = renderToStaticMarkup(
      React.createElement(
        toastMod.ToastProvider,
        null,
        React.createElement(sheetsMod.MetricsSheetsView, {
          filteredItems: manyWorks,
          onUpdateItem: () => {},
        })
      )
    );
    const renderedRows = manyHtml.match(/data-testid="sheets-row-bulk-/g) || [];
    assert.equal(renderedRows.length, sheetsMod.SHEETS_ROW_BATCH);
    assert.equal(sheetsMod.SHEETS_ROW_BATCH, 40);
    assert.match(manyHtml, /data-testid="sheets-load-more-btn"/);
    assert.match(manyHtml, /15 restantes/);
  });

  it('4. Edição inline (status, nota e progresso) atualiza o estado e recalcula a barra de fórmulas fx em tempo real', () => {
    const beforeSummary = computeSheetSummaryRow(SAMPLE_WORKS);
    assert.equal(beforeSummary.completedCount, 1);
    assert.equal(beforeSummary.completionRate, 33);
    assert.equal(beforeSummary.averageRatingPtBr, '4,8'); // (5.0 + 4.5) / 2 = 4.75 -> 4.8

    // 1) Alternar status de Andor (in_progress -> completed)
    const statusPatch = buildNextSheetStatusPatch(SAMPLE_WORKS[2], '2026-12-11T22:00:00Z');
    assert.equal(statusPatch.status, 'completed');
    assert.equal(statusPatch.progress, 100);

    // 2) Atribuir nota 4.0 a Andor
    const ratingPatch = buildSheetRatingPatch(4, '2026-12-11T22:01:00Z');
    assert.equal(ratingPatch.rating, 80);
    assert.equal(ratingPatch.ratingSource, 'manual');

    // 3) Avançar progresso (+1) em Baldur's Gate 3 (+0.5h e +5%)
    const progPatch = buildSheetProgressPatch(SAMPLE_WORKS[1], { quickStep: true }, '2026-12-11T22:02:00Z');
    assert.equal(progPatch.hoursPlayed, 82.5);
    assert.equal(progPatch.progress, 70);

    const updatedWorks = SAMPLE_WORKS.map((w) => {
      if (w.id === 's3') return { ...w, ...statusPatch, ...ratingPatch };
      if (w.id === 's2') return { ...w, ...progPatch };
      return w;
    });

    const afterSummary = computeSheetSummaryRow(updatedWorks);
    assert.equal(afterSummary.completedCount, 2);
    assert.equal(afterSummary.completionRate, 67);
    // (5.0 + 4.5 + 4.0) / 3 = 4.5
    assert.equal(afterSummary.averageRatingPtBr, '4,5');
    assert.equal(afterSummary.totalHours, 82.5);

    // Sem <input type="number"> em nenhum dos novos componentes
    const sheetsSrc = readSrc('src/components/metrics/MetricsSheetsView.jsx');
    const bentoSrc = readSrc('src/components/metrics/BentoMetricsDashboard.jsx');
    assert.equal(/type\s*=\s*["']number["']/.test(sheetsSrc), false);
    assert.equal(/type\s*=\s*["']number["']/.test(bentoSrc), false);
  });
});
