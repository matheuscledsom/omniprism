import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const ROOT_DIR = process.cwd();
const TMP_DIR = path.join(ROOT_DIR, 'node_modules/.cache/omniprism-4d-test');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function collectSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(js|jsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

async function bundleComponent(entryRelPath, outName) {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const outfile = path.join(TMP_DIR, `${outName}.mjs`);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, entryRelPath)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'lucide-react'],
  });
  return import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
}

after(() => {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

describe('OMNIPRISM v2.8.0 — Fase 4D: Polimento Global, Acessibilidade, Limpeza CSS e Receitas', () => {
  it('1. elimina 100% dos <input type="number"> crus em toda a arvore src/', () => {
    const srcFiles = collectSourceFiles(path.join(ROOT_DIR, 'src'));
    const offenders = [];
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (/type\s*=\s*["']number["']/.test(content)) {
        offenders.push(path.relative(ROOT_DIR, file));
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `Ainda existem <input type="number"> crus em: ${offenders.join(', ')}`
    );
  });

  it('2. unifica ToastContext global no NativeToast com Desfazer, haptica e safe-area', () => {
    const toastCtxSrc = readText('src/context/ToastContext.jsx');
    assert.match(toastCtxSrc, /import\s*\{\s*NativeToast\s*\}\s*from\s*'\.\.\/components\/native\/NativeToast'/);
    assert.match(toastCtxSrc, /<NativeToast/);
    assert.match(toastCtxSrc, /hapticSuccess|hapticWarning|hapticTap/);
    assert.match(toastCtxSrc, /--native-safe-bottom/);
    assert.match(toastCtxSrc, /onUndo=/);
  });

  it('3. harmoniza HomeScreen, StatsScreen e ProfileScreen com primitivos nativos preservando invariantes', () => {
    const homeSrc = readText('src/screens/HomeScreen.jsx');
    const carouselSrc = readText('src/components/home/HomeCoverCarousel.jsx');
    assert.match(homeSrc, /NativeSkeleton/);
    assert.match(homeSrc, /HomeHeroSpotlight/);
    assert.match(homeSrc, /hapticTap/);
    assert.match(homeSrc, /hapticSuccess/);
    assert.match(carouselSrc, /data-horizontal-carousel="true"/);

    const statsSrc = readText('src/screens/StatsScreen.jsx');
    assert.match(statsSrc, /NativeEmptyState/);
    assert.match(statsSrc, /NativeSegmentedControl/);
    assert.match(statsSrc, /hapticTap/);
    assert.equal(statsSrc.includes('min-h-[40px]'), false, 'Botao Omni Wrapped deve ter >= 44px');

    const profileSrc = readText('src/screens/ProfileScreen.jsx');
    assert.match(profileSrc, /NativeEmptyState/);
    assert.match(profileSrc, /NativeSkeleton/);
    assert.match(profileSrc, /hapticTap/);
    assert.match(profileSrc, /data-testid="collector-identity-hero"/);
    assert.match(profileSrc, /data-testid="profile-settings-gear-btn"/);
    const drawerSrc = readText('src/components/ProfileSettingsDrawer.jsx');
    assert.match(drawerSrc, /data-testid="central-settings-drawer"/);
  });

  it('4. remove CSS comprovadamente morto de src/index.css e aplica preferencias de aparencia globalmente', () => {
    const indexCss = readText('src/index.css');

    // Removidos por terem zero referencias em todo src/
    assert.equal(indexCss.includes('codice-reader-slider'), false);
    assert.equal(indexCss.includes('data-theme-style="win-xp"'), false);
    assert.equal(indexCss.includes('data-theme-style="win-7"'), false);
    assert.equal(indexCss.includes('data-theme-style="glass-pastel"'), false);
    assert.equal(indexCss.includes('data-theme-style="frutiger-aero"'), false);
    assert.equal(indexCss.includes('data-theme-style="manga"'), false);
    assert.equal(indexCss.includes('data-theme-style="focus"'), false);

    // Preferencias do aparelho (tamanho de fonte, densidade, movimento reduzido e foco visivel)
    assert.match(indexCss, /:root\[data-motion="reduced"\]/);
    assert.match(indexCss, /:root\[data-density="compact"\]/);
    assert.match(indexCss, /:root\[data-font-scale="large"\]/);
    assert.match(indexCss, /:root\[data-font-scale="xlarge"\]/);
    assert.match(indexCss, /:focus-visible/);
  });

  it('5. docs/UI_PATTERNS.md documenta todas as 6 receitas de extensao da interface', () => {
    const doc = readText('docs/UI_PATTERNS.md');
    assert.match(doc, /registerWorkSection/);
    assert.match(doc, /registerQuickField/);
    assert.match(doc, /registerCommand/);
    assert.match(doc, /OMNIPRISM_DOMAINS/);
    assert.match(doc, /createSavedView/);
    assert.match(doc, /registerSavedViewCommands/);
    assert.match(doc, /FEATURE_FLAG_DEFINITIONS/);
    assert.match(doc, /isFeatureEnabled/);
    assert.match(doc, /subscribeFeatureFlags/);
    assert.match(doc, /NUNCA pode esconder nem apagar dados/i);
  });

  it('6. NativeGalleryDev renderiza em SSR os estados Vazio, Carregando e Erro das telas principais', async () => {
    const mod = await bundleComponent('src/components/native/NativeGalleryDev.jsx', 'gallery-4d');
    const NativeGalleryDev = mod.NativeGalleryDev || mod.default;

    const htmlEmpty = renderToStaticMarkup(
      React.createElement(NativeGalleryDev, {
        initialMode: 'dark',
        initialDomain: 'cinema',
        initialScreenState: 'empty',
      })
    );
    assert.match(htmlEmpty, /data-gallery-screen-states="true"/);
    assert.match(htmlEmpty, /Estados das Telas/);
    assert.match(htmlEmpty, /Nada em andamento agora/);
    assert.match(htmlEmpty, /Estante/);
    assert.match(htmlEmpty, /Ficha da Obra/);

    const htmlLoading = renderToStaticMarkup(
      React.createElement(NativeGalleryDev, {
        initialMode: 'white',
        initialDomain: 'reading',
        initialScreenState: 'loading',
      })
    );
    assert.match(htmlLoading, /aria-busy="true"/);
    assert.match(htmlLoading, /Início · Carregando/);

    const htmlError = renderToStaticMarkup(
      React.createElement(NativeGalleryDev, {
        initialMode: 'sepia',
        initialDomain: 'games',
        initialScreenState: 'error',
      })
    );
    assert.match(htmlError, /Não foi possível atualizar o painel/);
    assert.match(htmlError, /Tentar novamente/);
  });
});
