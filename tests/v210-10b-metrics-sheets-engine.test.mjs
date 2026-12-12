import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildActivityHeatmapGrid,
  buildBentoBarSeries,
  canonicalStatusToInternalStatus,
  computeBentoMetricsSnapshot,
  computeSheetSummaryRow,
  exportFilteredWorksToCsv,
  filterWorksForMetricsView,
  sortWorksForSheet,
} from '../src/services/metricsSheetsEngine.js';

const NOW_MS = Date.parse('2026-12-11T15:00:00Z');

const SAMPLE_ITEMS = [
  {
    id: 'w-dune-book',
    domain: 'reading',
    workType: 'book',
    title: 'Duna',
    author: 'Frank Herbert',
    status: 'completed',
    rating: 96,
    ratingSource: 'manual',
    pagesRead: 680,
    totalPages: 680,
    completedDate: '2026-12-10',
    universeName: 'Crônicas de Arrakis',
    inBacklog: true,
  },
  {
    id: 'w-elden',
    domain: 'games',
    workType: 'game',
    title: 'Elden Ring',
    studio: 'FromSoftware',
    status: 'playing',
    rating: 90,
    ratingSource: 'manual',
    hoursPlayed: 64.5,
    progress: 70,
    playSessions: [
      { id: 'ps1', date: '2026-12-11', minutes: 90 },
      { id: 'ps2', date: '2026-12-10', minutes: 60 },
      { id: 'ps3', date: '2026-12-09', minutes: 45 },
    ],
    updatedAt: '2026-12-11T10:00:00Z',
    inBacklog: true,
  },
  {
    id: 'w-blade',
    domain: 'cinema',
    workType: 'movie',
    title: 'Blade Runner 2049',
    director: 'Denis Villeneuve',
    status: 'completed',
    rating: 88,
    ratingSource: 'manual',
    durationMinutes: 164,
    completedDate: '2026-11-20',
    universeName: 'Blade Runner',
    inBacklog: true,
  },
  {
    id: 'w-unrated-anime',
    domain: 'cinema',
    workType: 'anime',
    title: 'Frieren',
    studio: 'Madhouse',
    status: 'queued',
    totalEpisodes: 28,
    currentEpisode: 0,
    createdAt: '2026-06-15T10:00:00Z',
    inBacklog: true,
  },
  {
    id: 'w-paused-music',
    domain: 'music',
    workType: 'album',
    title: 'Random Access Memories',
    creator: 'Daft Punk',
    status: 'paused',
    rating: null,
    trackCount: 13,
    updatedAt: '2025-05-01T10:00:00Z',
    inBacklog: true,
  },
];

describe('OMNIPRISM v2.10.0 — Etapa 10B: Motor Analítico Unificado, Heatmap e Seletores Estilo Sheets', () => {
  it('1. filterWorksForMetricsView combina mundo, status, período, nota mínima e busca textual sem acentos', () => {
    assert.equal(filterWorksForMetricsView(SAMPLE_ITEMS, {}, { nowMs: NOW_MS }).length, 5);

    const completed2026 = filterWorksForMetricsView(
      SAMPLE_ITEMS,
      { status: 'completed', period: 'year' },
      { nowMs: NOW_MS }
    );
    assert.deepEqual(
      completed2026.map((w) => w.id).sort(),
      ['w-blade', 'w-dune-book']
    );

    const monthOnly = filterWorksForMetricsView(
      SAMPLE_ITEMS,
      { period: 'month' },
      { nowMs: NOW_MS }
    );
    assert.deepEqual(
      monthOnly.map((w) => w.id).sort(),
      ['w-dune-book', 'w-elden']
    );

    const highRated = filterWorksForMetricsView(
      SAMPLE_ITEMS,
      { minRating: 4.5 },
      { nowMs: NOW_MS }
    );
    assert.deepEqual(
      highRated.map((w) => w.id).sort(),
      ['w-dune-book', 'w-elden']
    );

    const byUniverse = filterWorksForMetricsView(
      SAMPLE_ITEMS,
      { query: 'cronicas de arrakis' },
      { nowMs: NOW_MS }
    );
    assert.deepEqual(byUniverse.map((w) => w.id), ['w-dune-book']);

    assert.equal(canonicalStatusToInternalStatus('in_progress'), 'playing');
    assert.equal(canonicalStatusToInternalStatus('planned'), 'queued');
  });

  it('2. sortWorksForSheet ordena deterministicamente por todas as colunas suportadas (asc/desc)', () => {
    const byTitleAsc = sortWorksForSheet(SAMPLE_ITEMS, { sortKey: 'title', sortDir: 'asc' });
    assert.equal(byTitleAsc[0].title, 'Blade Runner 2049');
    assert.equal(byTitleAsc[byTitleAsc.length - 1].title, 'Random Access Memories');

    const byRatingDesc = sortWorksForSheet(SAMPLE_ITEMS, { sortKey: 'rating', sortDir: 'desc' });
    assert.equal(byRatingDesc[0].id, 'w-dune-book'); // 4.8
    assert.equal(byRatingDesc[1].id, 'w-elden'); // 4.5
    assert.equal(byRatingDesc[2].id, 'w-blade'); // 4.4
    // Não avaliados ficam por último
    assert.equal(byRatingDesc[3].ratingStars, null);

    const byProgressDesc = sortWorksForSheet(SAMPLE_ITEMS, { sortKey: 'progressPercent', sortDir: 'desc' });
    assert.equal(byProgressDesc[0].progressPercent, 100);

    const byCompletedDesc = sortWorksForSheet(SAMPLE_ITEMS, { sortKey: 'completedAt', sortDir: 'desc' });
    assert.equal(byCompletedDesc[0].id, 'w-dune-book'); // 2026-12-10
    assert.equal(byCompletedDesc[1].id, 'w-blade'); // 2026-11-20

    const byUniverseAsc = sortWorksForSheet(SAMPLE_ITEMS, { sortKey: 'universeName', sortDir: 'asc' });
    assert.equal(byUniverseAsc[0].universeName, 'Blade Runner');
    assert.equal(byUniverseAsc[1].universeName, 'Crônicas de Arrakis');
  });

  it('3. computeSheetSummaryRow calcula CONT, MÉDIA (ignorando sem nota), SOMA de horas e CONCLUÍDO %', () => {
    const summary = computeSheetSummaryRow(SAMPLE_ITEMS, {
      bookReadingSessions: [
        { workId: 'w-dune-book', dateKey: '2026-12-08', activeMs: 12 * 3_600_000 },
      ],
    });
    assert.equal(summary.totalRows, 5);
    assert.equal(summary.completedCount, 2);
    assert.equal(summary.completionRate, 40);
    assert.equal(summary.ratedCount, 3);
    // (4.8 + 4.5 + 4.4) / 3 = 4.566 -> 4.6
    assert.equal(summary.averageRating, 4.6);
    assert.equal(summary.averageRatingPtBr, '4,6');
    // 12h lidas + 64.5h jogadas = 76.5h
    assert.equal(summary.totalHours, 76.5);
    assert.equal(summary.totalHoursPtBr, '76,5h');
    assert.ok(summary.totalPagesOrEpisodes >= 680);
  });

  it('4. buildActivityHeatmapGrid, buildBentoBarSeries e computeBentoMetricsSnapshot calculam streak, níveis 0..4 e metas', () => {
    const heatmap = buildActivityHeatmapGrid({
      items: SAMPLE_ITEMS,
      bookReadingSessions: [
        { workId: 'w-dune-book', dateKey: '2026-12-08', activeMs: 40 * 60_000 },
      ],
      weeks: 16,
      nowMs: NOW_MS,
    });

    assert.equal(heatmap.weeks, 16);
    assert.equal(heatmap.columns.length, 16);
    assert.equal(heatmap.columns[0].length, 7);
    // Atividade contínua em 2026-12-08, 09, 10, 11 -> streak atual = 4 dias
    assert.equal(heatmap.currentStreak, 4);
    assert.ok(heatmap.longestStreak >= 4);

    const flatCells = heatmap.columns.flat();
    for (const cell of flatCells) {
      assert.ok(cell.level >= 0 && cell.level <= 4);
    }

    const weekly = buildBentoBarSeries({ items: SAMPLE_ITEMS, mode: 'weekly', nowMs: NOW_MS });
    assert.equal(weekly.bars.length, 7);
    const monthly = buildBentoBarSeries({ items: SAMPLE_ITEMS, mode: 'monthly', nowMs: NOW_MS });
    assert.equal(monthly.bars.length, 12);
    assert.equal(monthly.bars[11].completed, 1); // Dezembro: Duna
    assert.equal(monthly.bars[10].completed, 1); // Novembro: Blade Runner

    const snapshot = computeBentoMetricsSnapshot({
      items: SAMPLE_ITEMS,
      profile: { annualGoal: { cinema: 10, reading: 10, games: 5, music: 5 } },
      bookReadingSessions: [{ workId: 'w-dune-book', dateKey: '2026-12-08', activeMs: 3_600_000 }],
      nowMs: NOW_MS,
    });
    assert.equal(snapshot.kpis.total, 5);
    assert.equal(snapshot.kpis.currentStreak, 4);
    assert.equal(snapshot.kpis.goalTarget, 30);
    assert.equal(snapshot.kpis.goalCompleted, 2);
    assert.equal(snapshot.overallProgress.completionPct, 40);
    assert.equal(snapshot.worldDistribution.length, 4);
  });

  it('5. exportFilteredWorksToCsv gera CSV UTF-8 com BOM e escape RFC-4180 pronto para o Google Sheets', () => {
    const csv = exportFilteredWorksToCsv([
      {
        ...SAMPLE_ITEMS[0],
        title: 'Duna, "Edição Especial"',
      },
    ]);
    assert.equal(csv.startsWith('\uFEFF'), true, 'CSV deve iniciar com BOM UTF-8');
    assert.match(csv, /#,Obra,Criador,Mundo,Status,Nota,Progresso \(%\),Tempo \/ Volume,Concluído,Universo/);
    assert.match(csv, /"Duna, ""Edição Especial"""/);
    assert.match(csv, /"4,8"/);
    assert.match(csv, /2026-12-10/);
  });
});
