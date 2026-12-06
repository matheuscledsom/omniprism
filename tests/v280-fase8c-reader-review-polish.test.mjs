import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  MAX_READER_COLUMN_WIDTH,
  computeColumnLayout,
  resolveMarginPxForViewport,
} from '../src/lib/readerLayout.js';
import {
  OLED_EINK_SURFACE_HEX,
  READER_THEMES,
  buildReaderThemeTokens,
} from '../src/lib/readerThemeTokens.js';
import { buildSandboxedChapterSrcDoc } from '../src/services/epubEngine.js';

function relativeLuminance(hex) {
  const clean = String(hex || '').replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

describe('Fase 8C — Polimento do Leitor EPUB, Fluxo de Publicação/Review e Hierarquia Visual', () => {
  it('1. Limita largura máxima de coluna em telas largas/paisagem, garante respiro e prefers-reduced-motion no EPUB', () => {
    assert.equal(MAX_READER_COLUMN_WIDTH, 680);

    // Em tela larga (1024 px), a coluna paginada fica <= 680 px preservando pageStride === 1024
    const widePad = resolveMarginPxForViewport(1024, 'medium');
    const wideLayout = computeColumnLayout({ viewportWidth: 1024, paddingX: widePad });
    assert.ok(
      wideLayout.columnWidth <= MAX_READER_COLUMN_WIDTH,
      `columnWidth (${wideLayout.columnWidth}) deve respeitar teto editorial <= ${MAX_READER_COLUMN_WIDTH}`
    );
    assert.equal(wideLayout.pageStride, 1024);

    // Em celular retrato (390 px), preserva margem normal sem estreitar demais
    const mobilePad = resolveMarginPxForViewport(390, 'medium');
    const mobileLayout = computeColumnLayout({ viewportWidth: 390, paddingX: mobilePad });
    assert.ok(mobileLayout.columnWidth >= 300);

    // Documento contínuo tem max-width editorial e prefers-reduced-motion
    const tokens = buildReaderThemeTokens({ theme: 'oled' });
    const srcDoc = buildSandboxedChapterSrcDoc({
      sanitizedHtml: '<p>Parágrafo de teste editorial.</p>',
      themeTokens: tokens,
      readingMode: 'scroll',
      viewportWidth: 1024,
      viewportHeight: 768,
    });
    assert.match(srcDoc, /max-width:\s*min\(68ch,\s*680px\)/);
    assert.match(srcDoc, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  it('2. Paletas Papel, Sépia, Noturno e OLED E-ink (#000000 canvas + #050505 superfície) atingem alto contraste WCAG AAA (>= 7:1)', () => {
    assert.equal(OLED_EINK_SURFACE_HEX, '#050505');
    for (const theme of READER_THEMES) {
      const t = buildReaderThemeTokens({ theme, warmth: 0, dimmer: 0 });
      const ratio = contrastRatio(t.text, t.background);
      assert.ok(
        ratio >= 7.0,
        `Contraste do tema "${theme}" (${ratio.toFixed(2)}:1) deve ser >= 7:1`
      );
      if (theme === 'oled') {
        assert.equal(t.background, '#000000');
        assert.equal(t.surface, '#050505');
      }
    }
  });

  it('3. HUD do leitor auto-oculta em virada/rolagem, respeita reduced-motion e popover oferece Destacar, Vocabulário e Compartilhar', () => {
    const readerSrc = fs.readFileSync(
      path.resolve('src/components/EinkReaderModal.jsx'),
      'utf8'
    );
    assert.match(readerSrc, /const goForwardPage = useCallback\(\(\) => \{\s*setHudOpen\(false\)/);
    assert.match(readerSrc, /const goBackwardPage = useCallback\(\(\) => \{\s*setHudOpen\(false\)/);
    assert.match(readerSrc, /Math\.abs\(curScrollY - lastHudScrollY\) > 12[\s\S]*?setHudOpen\(false\)/);
    assert.match(readerSrc, /motion-reduce:transition-none/);
    assert.match(readerSrc, /reader-selection-vocab-btn/);
    assert.match(readerSrc, /reader-selection-share-btn/);
  });

  it('4. Fluxo unificado de Publicação & Review: preview na grade, contador tabular-nums, busca rápida, Cartão de Review e estados vazios NativeEmptyState', () => {
    const composerSrc = fs.readFileSync(
      path.resolve('src/components/JournalComposerModal.jsx'),
      'utf8'
    );
    assert.match(composerSrc, /journal-composer-preview/);
    assert.match(composerSrc, /composer-caption-counter/);
    assert.match(composerSrc, /composer-work-search/);
    assert.match(composerSrc, /composer-open-share-card-btn/);
    assert.match(composerSrc, /initialCaption/);

    const quotesSrc = fs.readFileSync(
      path.resolve('src/components/QuotesVaultTab.jsx'),
      'utf8'
    );
    assert.match(quotesSrc, /review-publish-share-actions/);
    assert.match(quotesSrc, /review-publish-profile-btn/);
    assert.match(quotesSrc, /review-share-card-btn/);

    const shareSrc = fs.readFileSync(
      path.resolve('src/components/ShareStudioModal.jsx'),
      'utf8'
    );
    assert.match(shareSrc, /initialCaption/);
    assert.match(shareSrc, /<NativeEmptyState/);
  });
});
