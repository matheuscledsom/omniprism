import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  GLOBAL_SEARCH_RECENT_KEY,
  MAX_RECENT_GLOBAL_SEARCHES,
  buildCommandPaletteEntries,
  clearRecentGlobalSearches,
  loadRecentGlobalSearches,
  recordRecentGlobalSearch,
} from '../src/components/commandPaletteSearch.js';
import {
  computeWeeklyRhythmSummary,
  formatCompactDurationMinutes,
} from '../src/lib/weeklyRhythm.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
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

describe('OMNIPRISM v2.9.0 — Etapa 9C: Busca Global Inteligente, Seu Ritmo Semanal, Polimento Visual & Performance', () => {
  let weeklyRhythmMod = null;
  let coverImageMod = null;
  let nativeSheetMod = null;

  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-9c-'));
    [weeklyRhythmMod, coverImageMod, nativeSheetMod] = await Promise.all([
      bundleComponent('src/components/HomeWeeklyRhythmCard.jsx', 'weekly-rhythm-card'),
      bundleComponent('src/components/CoverImage.jsx', 'cover-image'),
      bundleComponent('src/components/native/NativeSheet.jsx', 'native-sheet'),
    ]);
  });

  after(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. Busca global unificada cruza título, autor/diretor/estúdio, universo, notas/citações e livros da Biblioteca + histórico de 5 buscas', () => {
    const items = [
      {
        id: 'w-dune-movie',
        domain: 'cinema',
        workType: 'movie',
        title: 'Duna: Parte Dois',
        director: 'Denis Villeneuve',
        universeName: 'Crônicas de Arrakis',
        personalNotes: 'Fotografia monumental no deserto com trilha avassaladora.',
        favoriteQuote: 'O medo é o assassino da mente.',
        inBacklog: true,
      },
      {
        id: 'w-elden',
        domain: 'games',
        workType: 'game',
        title: 'Elden Ring',
        studio: 'FromSoftware',
        playSessions: [{ id: 's1', date: '2026-12-05', durationMinutes: 90, note: 'Derrotei Malenia finalmente' }],
        inBacklog: true,
      },
    ];
    const libraryBooks = [
      {
        id: 'lib-1',
        title: 'Meditações',
        author: 'Marco Aurélio',
        format: 'epub',
        highlights: [{ id: 'h1', text: 'A felicidade da sua vida depende da qualidade dos seus pensamentos.' }],
      },
    ];

    // Match por universo (insensível a acentos)
    const byUniverse = buildCommandPaletteEntries({ query: 'cronicas de arrakis', items, libraryBooks });
    assert.ok(byUniverse.some((e) => e.id === 'work-w-dune-movie'));

    // Match por nota/citação com snippet contextual
    const byQuote = buildCommandPaletteEntries({ query: 'assassino da mente', items, libraryBooks });
    const quoteHit = byQuote.find((e) => e.id === 'work-w-dune-movie');
    assert.ok(quoteHit);
    assert.match(quoteHit.hint, /Nota\/Destaque:/);

    // Match em sessão de jogatina
    const bySession = buildCommandPaletteEntries({ query: 'malenia', items, libraryBooks });
    assert.ok(bySession.some((e) => e.id === 'work-w-elden'));

    // Match em trecho de livro local na Biblioteca
    const byLibHighlight = buildCommandPaletteEntries({
      query: 'qualidade dos seus pensamentos',
      items,
      libraryBooks,
    });
    const libHit = byLibHighlight.find((e) => e.id === 'libbook-lib-1');
    assert.ok(libHit);
    assert.equal(libHit.kind, 'Biblioteca');
    assert.match(libHit.hint, /Trecho no leitor:/);

    // Histórico local de até 5 buscas recentes sem duplicatas
    const storage = createMemoryStorage();
    assert.deepEqual(loadRecentGlobalSearches(storage), []);
    recordRecentGlobalSearch('a', storage); // < 2 chars ignorado
    assert.deepEqual(loadRecentGlobalSearches(storage), []);
    for (const term of ['Duna', 'Villeneuve', 'FromSoftware', 'Marco Aurélio', 'Tarkovsky', 'Kurosawa']) {
      recordRecentGlobalSearch(term, storage);
    }
    const saved = loadRecentGlobalSearches(storage);
    assert.equal(saved.length, MAX_RECENT_GLOBAL_SEARCHES);
    assert.equal(saved[0], 'Kurosawa');
    assert.equal(saved.includes('Duna'), false);

    // Deduplica ao repetir termo com caixa/acento diferente
    recordRecentGlobalSearch('marco aurelio', storage);
    const deduped = loadRecentGlobalSearches(storage);
    assert.equal(deduped.length, 5);
    assert.equal(deduped[0], 'marco aurelio');
    assert.ok(storage.getItem(GLOBAL_SEARCH_RECENT_KEY));

    assert.deepEqual(clearRecentGlobalSearches(storage), []);
    assert.deepEqual(loadRecentGlobalSearches(storage), []);

    // Atalho '/' e acesso mobile no NativeShell
    const appSrc = readSrc('src/App.jsx');
    const shellSrc = readSrc('src/components/native/NativeShell.jsx');
    assert.match(appSrc, /e\.key === '\/'[\s\S]*setPaletteOpen\(true\)/);
    assert.match(shellSrc, /data-testid="shell-quick-search-btn"/);
  });

  it('2. "Seu Ritmo" (7 dias) agrega leitura, tela e jogos da semana com tipografia limpa, sem gráficos pesados e lazy na Home', () => {
    const nowMs = Date.parse('2026-12-06T15:00:00Z');
    const summary = computeWeeklyRhythmSummary({
      nowMs,
      bookReadingSessions: [
        { dateKey: '2026-12-06', activeMs: 45 * 60_000 },
        { dateKey: '2026-12-04', activeMs: 30 * 60_000 },
        { dateKey: '2026-11-10', activeMs: 120 * 60_000 }, // fora dos 7 dias
      ],
      items: [
        {
          id: 'c1',
          domain: 'cinema',
          workType: 'series',
          title: 'Andor',
          status: 'playing',
          updatedAt: '2026-12-05T20:00:00Z',
          inBacklog: true,
        },
        {
          id: 'g1',
          domain: 'games',
          workType: 'game',
          title: 'Hades II',
          status: 'playing',
          playSessions: [
            { id: 'ps1', date: '2026-12-03', durationMinutes: 120 },
            { id: 'ps-old', date: '2026-10-01', durationMinutes: 300 }, // fora dos 7 dias
          ],
          inBacklog: true,
        },
      ],
    });

    assert.equal(summary.hasActivity, true);
    assert.equal(summary.readingMinutes, 75);
    assert.equal(summary.readingLabel, '1h 15m');
    assert.equal(summary.cinemaLabel, '1 título');
    assert.equal(summary.gamesMinutes, 120);
    assert.equal(summary.gamesLabel, '2h');
    assert.equal(summary.activeDaysCount, 4);
    assert.equal(formatCompactDurationMinutes(95), '1h 35m');

    // SSR real do HomeWeeklyRhythmCard: usa <section> (nunca <article>) e tabular-nums
    const html = renderToStaticMarkup(
      React.createElement(weeklyRhythmMod.HomeWeeklyRhythmCard, {
        items: [
          {
            id: 'g1',
            domain: 'games',
            workType: 'game',
            title: 'Hades II',
            status: 'playing',
            playSessions: [{ id: 'ps1', date: '2026-12-06', durationMinutes: 60 }],
            inBacklog: true,
          },
        ],
        bookReadingSessionsOverride: [{ dateKey: '2026-12-06', activeMs: 30 * 60_000 }],
      })
    );
    assert.match(html, /data-testid="home-weekly-rhythm-card"/);
    assert.match(html, /Seu Ritmo/);
    assert.match(html, /tabular-nums/);
    assert.equal(html.includes('<article'), false);
    assert.equal(html.includes('<canvas'), false);

    // HomeScreen importa HomeWeeklyRhythmCard via lazy()
    const homeSrc = readSrc('src/screens/HomeScreen.jsx');
    assert.match(homeSrc, /const HomeWeeklyRhythmCard = lazy\(/);
  });

  it('3. CoverImage exibe fallback tipográfico editorial com filete de mundo (nunca caixa cinza vazia) e NativeSheet respeita prefers-reduced-motion', () => {
    const coverHtml = renderToStaticMarkup(
      React.createElement(coverImageMod.CoverImage, {
        sources: ['https://example.invalid/offline-poster.jpg'],
        title: 'Solaris',
        director: 'Andrei Tarkovsky',
        domain: 'cinema',
        workType: 'movie',
        releaseYear: '1972',
      })
    );
    assert.match(coverHtml, /data-testid="cover-typographic-fallback"/);
    assert.match(coverHtml, /Solaris/);
    assert.match(coverHtml, /Andrei Tarkovsky/);
    assert.match(coverHtml, /1972/);
    assert.match(coverHtml, /motion-reduce:transition-none/);

    // NativeSheet: animação de entrada ativa quando reducedMotion=false e desativada quando reducedMotion=true
    const normalSheetHtml = renderToStaticMarkup(
      React.createElement(
        nativeSheetMod.NativeSheet,
        { isOpen: true, onClose: () => {}, title: 'Filtros', reducedMotion: false },
        React.createElement('p', null, 'Conteúdo')
      )
    );
    assert.match(normalSheetHtml, /native-sheet-backdrop-enter/);
    assert.match(normalSheetHtml, /native-sheet-panel-enter/);

    const reducedSheetHtml = renderToStaticMarkup(
      React.createElement(
        nativeSheetMod.NativeSheet,
        { isOpen: true, onClose: () => {}, title: 'Filtros', reducedMotion: true },
        React.createElement('p', null, 'Conteúdo')
      )
    );
    assert.equal(reducedSheetHtml.includes('native-sheet-panel-enter'), false);
    assert.match(reducedSheetHtml, /data-reduced-motion="true"/);
  });

  it('4. Otimizações de renderização: content-visibility: auto em Estante e Biblioteca + memoização cirúrgica', () => {
    const listSrc = readSrc('src/screens/ListScreen.jsx');
    const librarySrc = readSrc('src/components/MyLibrarySection.jsx');
    const transmediaSrc = readSrc('src/components/work/sections/WorkTransmediaSection.jsx');
    const statsSrc = readSrc('src/screens/StatsScreen.jsx');
    const workCardSrc = readSrc('src/components/WorkCard.jsx');

    assert.ok((listSrc.match(/contentVisibility:\s*'auto'/g) || []).length >= 2);
    assert.ok((librarySrc.match(/contentVisibility:\s*'auto'/g) || []).length >= 2);
    assert.match(transmediaSrc, /export const WorkTransmediaSection = memo\(/);
    assert.match(statsSrc, /const activeDistributionRows = useMemo\(/);
    assert.match(statsSrc, /const activeRankingRows = useMemo\(/);
    assert.match(workCardSrc, /clearTimeout\(feedbackTimerRef\.current\)/);
  });
});
