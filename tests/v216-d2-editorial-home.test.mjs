import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveActiveHomeBanner } from '../src/components/home/homeBannerPriority.js';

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

describe('OmniPrism v2.16.0 D2 — Início editorial (Destaque, Carrosséis, Banners e View Transitions)', () => {
  const mods = {};

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(ROOT_DIR, 'node_modules', '.cache', 'v216-d2-'));
    mods.hero = await bundleComponent('src/components/home/HomeHeroSpotlight.jsx', 'hero.mjs');
    mods.carousel = await bundleComponent(
      'src/components/home/HomeCoverCarousel.jsx',
      'carousel.mjs'
    );
    mods.rhythm = await bundleComponent('src/components/HomeWeeklyRhythmCard.jsx', 'rhythm.mjs');
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. Prioridade de banner exibe no máximo 1 por vez: backup > check-in > instalar', () => {
    assert.equal(
      resolveActiveHomeBanner({
        hasBackupReminder: true,
        hasCheckInReminder: true,
        canShowInstall: true,
      }),
      'backup'
    );
    assert.equal(
      resolveActiveHomeBanner({
        hasBackupReminder: false,
        hasCheckInReminder: true,
        canShowInstall: true,
      }),
      'checkin'
    );
    assert.equal(
      resolveActiveHomeBanner({
        hasBackupReminder: false,
        hasCheckInReminder: false,
        canShowInstall: true,
      }),
      'install'
    );
    assert.equal(
      resolveActiveHomeBanner({
        hasBackupReminder: false,
        hasCheckInReminder: false,
        canShowInstall: false,
      }),
      null
    );
  });

  it('2. HomeHeroSpotlight renderiza destaque em andamento (1 botão de avanço, 1:1 em Música), fallback para fila e convite vazio', () => {
    const { HomeHeroSpotlight } = mods.hero;

    // Em andamento (Música -> 1:1)
    const musicEntry = {
      work: {
        id: 'm1',
        title: 'Discovery',
        director: 'Daft Punk',
        domain: 'music',
        workType: 'album',
        status: 'playing',
        currentTrack: 4,
        totalTracks: 14,
      },
      domain: 'music',
      domainMeta: { shortLabel: 'Música', tintHex: '#B20033' },
      statusLabel: 'Ouvindo',
      metricLabel: 'Faixa 4 de 14',
      progressPct: 29,
      hasKnownTotal: true,
      quickActions: [{ actionType: 'music_track', label: '+1 faixa' }],
    };
    const htmlMusic = renderToStaticMarkup(
      React.createElement(HomeHeroSpotlight, { spotlightEntry: musicEntry })
    );
    assert.match(htmlMusic, /data-testid="home-hero-spotlight"/);
    assert.match(htmlMusic, /data-spotlight-mode="in-progress"/);
    assert.match(htmlMusic, /Discovery/);
    assert.match(htmlMusic, /aspect-square/);
    assert.match(htmlMusic, /data-testid="home-hero-advance-btn"/);

    // Sem nada em andamento -> sugere próximo da fila
    const queueEntry = {
      work: {
        id: 'b1',
        title: 'Duna',
        director: 'Frank Herbert',
        domain: 'reading',
        workType: 'book',
        status: 'wishlist',
      },
      domain: 'reading',
      domainMeta: { shortLabel: 'Livros', tintHex: '#007446' },
    };
    const htmlQueue = renderToStaticMarkup(
      React.createElement(HomeHeroSpotlight, {
        spotlightEntry: null,
        fallbackQueueEntry: queueEntry,
      })
    );
    assert.match(htmlQueue, /data-spotlight-mode="queue-suggestion"/);
    assert.match(htmlQueue, /Começar agora/);

    // Sem andamento nem fila -> convida a adicionar
    const htmlEmpty = renderToStaticMarkup(
      React.createElement(HomeHeroSpotlight, {
        spotlightEntry: null,
        fallbackQueueEntry: null,
      })
    );
    assert.match(htmlEmpty, /data-testid="home-hero-empty"/);
    assert.match(htmlEmpty, /Adicionar obra/);
  });

  it('3. HomeCoverCarousel renderiza carrossel com efeito peek e barra de progresso; HomeWeeklyRhythmCard suporta linha única discreta', () => {
    const { HomeCoverCarousel } = mods.carousel;
    const htmlCarousel = renderToStaticMarkup(
      React.createElement(HomeCoverCarousel, {
        title: 'Outras em andamento',
        showProgress: true,
        seeAllLabel: 'Ver todos',
        seeAllTestId: 'home-see-all-active-btn',
        onSeeAll: () => {},
        entries: [
          {
            work: { id: 'w1', title: 'Andor', domain: 'cinema', workType: 'series' },
            domain: 'cinema',
            progressPct: 60,
            metricLabel: 'Ep 7/12',
          },
        ],
      })
    );
    assert.match(htmlCarousel, /Outras em andamento/);
    assert.match(htmlCarousel, /Ver todos/);
    assert.match(htmlCarousel, /data-horizontal-carousel="true"/);
    assert.match(htmlCarousel, /width:60%/);

    const { HomeWeeklyRhythmCard } = mods.rhythm;
    const htmlLine = renderToStaticMarkup(
      React.createElement(HomeWeeklyRhythmCard, {
        items: [],
        dailyLogs: {},
        bookReadingSessionsOverride: [],
        compactLine: true,
      })
    );
    assert.match(htmlLine, /data-variant="compact-line"/);
    assert.match(htmlLine, /Ritmo semanal/);
    assert.match(htmlLine, /0\/7 dias/);
  });

  it('4. HomeScreen usa runSafeViewTransition, oferece Desfazer no avanço e carrega carrosséis via lazy', () => {
    const homeSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/HomeScreen.jsx'), 'utf8');
    assert.match(homeSrc, /runSafeViewTransition/);
    assert.match(homeSrc, /label:\s*'Desfazer'/);
    assert.match(homeSrc, /import\('\.\.\/components\/home\/HomeCoverCarousel'\)/);
    assert.match(homeSrc, /resolveActiveHomeBanner/);
    assert.match(homeSrc, /inProgressEntries\.slice\(1,\s*11\)/);
  });
});
