import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  APPEARANCE_PREFS_STORAGE_KEY,
  HAPTIC_PATTERNS,
  hapticSuccess,
  hapticTap,
  hapticWarning,
  isHapticsPreferenceEnabled,
  supportsHaptics,
  triggerHaptic,
} from '../src/lib/haptics.js';

const ROOT_DIR = process.cwd();

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

describe('OMNIPRISM v2.8.0 — Fase 3A: Fundacao Nativa (Tokens, Fontes, Movimento, Haptics, Materiais)', () => {
  it('1. define escala de espaco 4/8, raios 8/12/16/20, divisores 0,5px, tipografia em rem, movimento e OKLCH em native-tokens.css', () => {
    const css = readText('src/design/native-tokens.css');

    // Escala de espaco 4/8
    assert.match(css, /--native-space-1:\s*4px/);
    assert.match(css, /--native-space-2:\s*8px/);
    assert.match(css, /--native-space-4:\s*16px/);
    assert.match(css, /--native-space-6:\s*24px/);
    assert.match(css, /--native-space-8:\s*32px/);

    // Raios 8, 12, 16, 20
    assert.match(css, /--native-radius-sm:\s*8px/);
    assert.match(css, /--native-radius-md:\s*12px/);
    assert.match(css, /--native-radius-lg:\s*16px/);
    assert.match(css, /--native-radius-xl:\s*20px/);

    // Divisores de 0,5px
    assert.match(css, /--native-divider-hairline:\s*0\.5px/);
    assert.match(css, /min-resolution:\s*2dppx/);
    assert.match(css, /--native-divider-width:\s*0\.5px/);

    // Escala tipografica em rem (Large Title 34, Title 22, Headline 17 semibold, Body 17, Callout 16, Subhead 15, Footnote 13, Caption 12)
    assert.match(css, /--native-type-large-title-size:\s*2\.125rem/);
    assert.match(css, /--native-type-title-size:\s*1\.375rem/);
    assert.match(css, /--native-type-headline-size:\s*1\.0625rem/);
    assert.match(css, /--native-type-headline-weight:\s*600/);
    assert.match(css, /--native-type-body-size:\s*1\.0625rem/);
    assert.match(css, /--native-type-callout-size:\s*1rem/);
    assert.match(css, /--native-type-subhead-size:\s*0\.9375rem/);
    assert.match(css, /--native-type-footnote-size:\s*0\.8125rem/);
    assert.match(css, /--native-type-caption-size:\s*0\.75rem/);

    // Pilha de sistema para UI, serifa editorial so para titulos de obra e numeros tabulares
    assert.match(css, /--native-font-sans:\s*-apple-system,\s*BlinkMacSystemFont,\s*"SF Pro Text"/);
    assert.match(css, /--native-font-editorial:\s*"Newsreader Variable"/);
    assert.match(css, /font-variant-numeric:\s*tabular-nums/);

    // Movimento 150 / 250 / 350 ms, curvas de mola e prefers-reduced-motion
    assert.match(css, /--native-dur-fast:\s*150ms/);
    assert.match(css, /--native-dur-normal:\s*250ms/);
    assert.match(css, /--native-dur-slow:\s*350ms/);
    assert.match(css, /--native-ease-spring:/);
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

    // Tokens semanticos derivados do motor OKLCH + 4 mundos
    assert.match(css, /--native-surface-canvas:\s*var\(--bg-canvas/);
    assert.match(css, /--native-domain-cinema-accent:/);
    assert.match(css, /--native-domain-reading-accent:/);
    assert.match(css, /--native-domain-games-accent:/);
    assert.match(css, /--native-domain-music-accent:/);

    // Translucidez SOMENTE em barra de abas e cabecalhos fixos, com fallback solido
    assert.match(css, /\.native-chrome-header,\s*\.native-chrome-tabbar/);
    assert.match(css, /prefers-reduced-transparency:\s*reduce/);
    const blurMatches = css.match(/(?<!-)backdrop-filter:\s*saturate/g) || [];
    assert.equal(blurMatches.length, 1, 'Translucidez deve estar concentrada apenas em .native-chrome-header/.native-chrome-tabbar');
  });

  it('2. preserva coexistencia com tokens legados (6px/14px) e remove blur de codigo morto', () => {
    const legacyTokens = readText('src/design/tokens.css');
    const indexCss = readText('src/index.css');

    assert.match(legacyTokens, /--radius-card:\s*6px/);
    assert.match(legacyTokens, /--radius-sheet:\s*14px/);
    assert.equal(
      /\.mat-glass[\s\S]*?backdrop-filter/.test(legacyTokens),
      false,
      'mat-glass sem uso nao deve carregar backdrop-filter'
    );
    assert.match(indexCss, /@import\s+["']\.\/design\/tokens\.css["']/);
    assert.match(indexCss, /@import\s+["']\.\/design\/native-tokens\.css["']/);
  });

  it('3. remove as 9 familias nao usadas do Google Fonts no index.html, faz self-host latino offline e ajusta CSP', () => {
    const indexHtml = readText('index.html');
    const headers = readText('public/_headers');
    const fontsCss = readText('src/design/fonts.css');
    const mainJsx = readText('src/main.jsx');
    const viteCfg = readText('vite.config.js');

    assert.equal(indexHtml.includes('fonts.googleapis.com'), false, 'index.html nao deve importar Google Fonts');
    assert.equal(indexHtml.includes('fonts.gstatic.com'), false, 'index.html nao deve fazer preconnect em fonts.gstatic.com');
    for (const removedFont of [
      'Crimson+Pro',
      'EB+Garamond',
      'IBM+Plex+Mono',
      'JetBrains+Mono',
      'Libre+Baskerville',
      'Lora',
      'Merriweather',
      'Plus+Jakarta+Sans',
      'Space+Grotesk',
    ]) {
      assert.equal(indexHtml.includes(removedFont), false, `Fonte nao usada ${removedFont} deve ser removida do index.html`);
    }

    assert.match(headers, /style-src 'self' 'unsafe-inline';/);
    assert.match(headers, /font-src 'self' data:;/);
    assert.equal(headers.includes('fonts.googleapis.com'), false);
    assert.equal(headers.includes('fonts.gstatic.com'), false);

    assert.match(fontsCss, /font-display:\s*swap/);
    assert.match(fontsCss, /newsreader-latin-wght-normal\.woff2/);
    assert.match(mainJsx, /import\s+['"]\.\/design\/fonts\.css['"]/);
    assert.match(viteCfg, /woff2/);
  });

  it('4. entrega utilitario de vibracao (src/lib/haptics.js) com padroes toque/sucesso/aviso e degradacao segura', () => {
    assert.ok(HAPTIC_PATTERNS.tap && HAPTIC_PATTERNS.toque);
    assert.ok(Array.isArray(HAPTIC_PATTERNS.success) && Array.isArray(HAPTIC_PATTERNS.sucesso));
    assert.ok(Array.isArray(HAPTIC_PATTERNS.warning) && Array.isArray(HAPTIC_PATTERNS.aviso));

    // Sem suporte nao lanca erro
    assert.equal(supportsHaptics(null), false);
    assert.equal(supportsHaptics({}), false);
    assert.equal(triggerHaptic('tap', { navigatorObj: null }), false);

    // Com suporte dispara os 3 padroes
    const calls = [];
    const mockNav = {
      vibrate(pattern) {
        calls.push(pattern);
        return true;
      },
    };
    const storageEnabled = createMemoryStorage();
    assert.equal(supportsHaptics(mockNav), true);
    assert.equal(hapticTap({ navigatorObj: mockNav, storage: storageEnabled }), true);
    assert.equal(hapticSuccess({ navigatorObj: mockNav, storage: storageEnabled }), true);
    assert.equal(hapticWarning({ navigatorObj: mockNav, storage: storageEnabled }), true);
    assert.deepEqual(calls, [HAPTIC_PATTERNS.tap, HAPTIC_PATTERNS.success, HAPTIC_PATTERNS.warning]);

    // Respeita preferencia desabilitada no aparelho
    const storageDisabled = createMemoryStorage({
      [APPEARANCE_PREFS_STORAGE_KEY]: JSON.stringify({ haptics: false }),
    });
    assert.equal(isHapticsPreferenceEnabled(storageDisabled), false);
    assert.equal(hapticTap({ navigatorObj: mockNav, storage: storageDisabled }), false);

    // Nunca lanca erro mesmo se navigator.vibrate falhar
    const throwingNav = {
      vibrate() {
        throw new Error('blocked');
      },
    };
    assert.equal(triggerHaptic('aviso', { navigatorObj: throwingNav, storage: storageEnabled }), false);
  });

  it('5. atualiza docs/DESIGN.md, cria docs/NATIVE_UI.md e adiciona regras nativas escopadas em validate-design.mjs', () => {
    const designMd = readText('docs/DESIGN.md');
    const nativeUiMd = readText('docs/NATIVE_UI.md');
    const validatorSrc = readText('scripts/validate-design.mjs');

    assert.match(designMd, /NATIVE_UI\.md/);
    assert.match(designMd, /Coexistência com a Fundação Nativa/i);
    assert.match(nativeUiMd, /native-tokens\.css/);
    assert.match(nativeUiMd, /NativeStepper/);
    assert.match(nativeUiMd, /44×44 px/);

    assert.match(validatorSrc, /rel\.startsWith\('src\/components\/native\/'\)/);
    assert.ok(validatorSrc.includes('uso de <input type="number"> cru proibido'));
    assert.match(validatorSrc, /gradiente decorativo proibido/);
    assert.match(validatorSrc, /alvo >= 44px/);
  });
});
