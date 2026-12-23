import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveNativeShellScreenMeta } from '../src/components/native/shellHelpers.js';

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

describe('OmniPrism v2.16.0 D1 — Navegação, barra inferior, DomainSwitcherBar e Status', () => {
  const mods = {};

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(ROOT_DIR, 'node_modules', '.cache', 'v216-d1-'));
    mods.switcher = await bundleComponent('src/components/DomainSwitcherBar.jsx', 'switcher.mjs');
    mods.bottomNav = await bundleComponent('src/components/BottomNav.jsx', 'bottomNav.mjs');
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. Barra inferior (NativeTabBar e BottomNav) usa fundo >= 96% via tokens com blur e toasts acima dela', () => {
    const tokensCss = fs.readFileSync(path.join(ROOT_DIR, 'src/design/native-tokens.css'), 'utf8');
    assert.match(tokensCss, /--native-surface-tabbar-translucent:\s*color-mix\([^;]*96%/);
    assert.match(tokensCss, /\.native-chrome-tabbar\s*\{[\s\S]*?backdrop-filter:[\s\S]*?blur\(/);
    assert.match(tokensCss, /\.native-chrome-tabbar\s*\{\s*background-color:\s*var\(--native-surface-tabbar-translucent\)/);

    const { BottomNav } = mods.bottomNav;
    const html = renderToStaticMarkup(
      React.createElement(BottomNav, { activeTab: 'home', onChangeTab: () => {} })
    );
    assert.match(html, /--native-surface-tabbar-translucent/);
    assert.match(html, /backdrop-blur/);

    const toastCtx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/ToastContext.jsx'), 'utf8');
    assert.match(toastCtx, /bottom:\s*'calc\(84px \+ var\(--native-safe-bottom/);
  });

  it('2. DomainSwitcherBar compact abre só o mundo ativo em pílula (ícone, nome, contagem) e os outros em ícones com aria-label', () => {
    const { DomainSwitcherBar } = mods.switcher;
    const items = [
      { id: '1', domain: 'cinema', workType: 'movie' },
      { id: '2', domain: 'reading', workType: 'book' },
      { id: '3', domain: 'games', workType: 'game' },
      { id: '4', domain: 'music', workType: 'album' },
    ];
    const html = renderToStaticMarkup(
      React.createElement(DomainSwitcherBar, {
        compact: true,
        includeAll: true,
        activeDomain: 'reading',
        items,
        themeMode: 'dark',
      })
    );

    // Ativo ('reading' -> Livros) tem nome visível + contagem
    assert.match(html, /aria-selected="true"[^>]*aria-label="Livros \(1\)"/);
    assert.match(html, />Livros</);
    // Inativos têm aria-label com nome + contagem, mas não renderizam texto solto de rótulo
    assert.match(html, /aria-selected="false"[^>]*aria-label="Todos \(4\)"/);
    assert.match(html, /aria-selected="false"[^>]*aria-label="Cinema \(1\)"/);
    assert.match(html, /aria-selected="false"[^>]*aria-label="Games \(1\)"/);
    assert.match(html, /aria-selected="false"[^>]*aria-label="Música \(1\)"/);
    assert.doesNotMatch(html, />Cinema</);
    assert.doesNotMatch(html, />Games</);
    assert.doesNotMatch(html, />Música</);
  });

  it('3. Início não exibe subtítulo (remove "Música" quando "Todos" está selecionado)', () => {
    const meta = resolveNativeShellScreenMeta('home', { label: 'Música', shortLabel: 'Música' });
    assert.equal(meta.title, 'Início');
    assert.equal(meta.subtitle, '');
  });

  it('4. Estante posiciona Obras | Pastas ao lado do título e Status usa snap-x, ponto colorido e oculta contagem 0', () => {
    const listSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/screens/ListScreen.jsx'), 'utf8');
    assert.match(
      listSrc,
      /data-testid="estante-header"[\s\S]*?<h1[\s\S]*?<NativeSegmentedControl[\s\S]*?ariaLabel="Modo da Estante"[\s\S]*?<\/header>/
    );
    assert.match(listSrc, /data-testid="estante-status-bar"[\s\S]*?snap-x/);
    assert.match(listSrc, /tab\.id === 'all' \|\| tab\.id === selectedStatus \|\| tab\.count > 0/);
    assert.match(listSrc, /statusBarCanScroll && \(/);
  });
});
