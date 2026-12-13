import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GLASS_CARD_FORMATS,
  GLASS_CARD_METRICS,
  GLASS_FONT_STACK,
  GLASS_MAX_CANVAS_PIXELS,
  GLASS_PREVIEW_SCALE,
  clampCanvasDimensions,
  computeCoverCropRect,
  computeGlassCardLayout,
  computeWcagRelativeLuminance,
  defaultPureMeasureText,
  evaluateGlassContrastForRgb,
  resolveGlassCoverAspect,
  segmentGraphemesSafe,
  solveAdaptiveGlassVeilAlpha,
  wrapGraphemeText,
} from '../src/services/shareCardLayout.js';
import {
  buildFoundationGlassModel,
  createGlassRenderController,
  createSteppedBlurredCanvas,
  decodeLocalBlobImage,
  drawGlassCardToCanvas,
  exportGlassCanvasToPngBlob,
  renderGlassCardPipeline,
  resolveGlassBackgroundSource,
  resolveGlassCoverImage,
  sampleGlassCardRegionContrast,
  waitForGlassFontsReady,
} from '../src/services/shareCardGlassRenderer.js';
import { segmentGraphemes } from '../src/lib/workShareCard.js';

/**
 * Cria um Canvas 2D simulado com buffer RGBA real e armadilha em `ctx.filter`
 * (lança erro imediatamente se qualquer código tentar atribuir `ctx.filter`).
 */
function createPixelMockCanvas(width = 64, height = 64, { throwOnGetImageData = false } = {}) {
  let w = Math.max(0, Math.round(width));
  let h = Math.max(0, Math.round(height));
  let pixels = new Uint8ClampedArray(w * h * 4);
  const ops = [];

  function resize(nw, nh) {
    w = Math.max(0, Math.round(nw));
    h = Math.max(0, Math.round(nh));
    pixels = new Uint8ClampedArray(w * h * 4);
  }

  function parseRgba(style) {
    if (typeof style !== 'string') return [0, 0, 0, 255];
    const m = style.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (m) {
      return [
        Math.round(Number(m[1])),
        Math.round(Number(m[2])),
        Math.round(Number(m[3])),
        Math.round((m[4] !== undefined ? Number(m[4]) : 1) * 255),
      ];
    }
    return [32, 36, 48, 255];
  }

  const ctx = {
    fillStyle: 'rgb(0, 0, 0)',
    strokeStyle: 'rgb(0, 0, 0)',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    scale: (sx, sy) => ops.push(['scale', sx, sy]),
    beginPath: () => ops.push('beginPath'),
    closePath: () => ops.push('closePath'),
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    rect: () => {},
    clip: () => ops.push('clip'),
    fill: () => ops.push('fill'),
    stroke: () => ops.push('stroke'),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    measureText: (txt) => {
      const m = String(ctx.font || '').match(/(\d+(?:\.\d+)?)px/);
      const fs = m ? Number(m[1]) : 32;
      return { width: defaultPureMeasureText(txt, fs, 600) };
    },
    fillText: (text, x, y) => {
      ops.push(['fillText', String(text), x, y]);
    },
    fillRect: (x, y, rw, rh) => {
      ops.push(['fillRect', x, y, rw, rh]);
      if (w === 0 || h === 0) return;
      const [r, g, b, a] = parseRgba(ctx.fillStyle);
      const x0 = Math.max(0, Math.floor(x));
      const y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(w, Math.ceil(x + rw));
      const y1 = Math.min(h, Math.ceil(y + rh));
      const af = a / 255;
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const idx = (py * w + px) * 4;
          pixels[idx] = Math.round(r * af + pixels[idx] * (1 - af));
          pixels[idx + 1] = Math.round(g * af + pixels[idx + 1] * (1 - af));
          pixels[idx + 2] = Math.round(b * af + pixels[idx + 2] * (1 - af));
          pixels[idx + 3] = 255;
        }
      }
    },
    drawImage: (src, ...args) => {
      ops.push(['drawImage', args.length]);
      if (!src || !src._pixels || w === 0 || h === 0) return;
      const srcW = src.width || 1;
      const srcH = src.height || 1;
      const srcPx = src._pixels();
      let sx = 0;
      let sy = 0;
      let sw = srcW;
      let sh = srcH;
      let dx = 0;
      let dy = 0;
      let dw = w;
      let dh = h;
      if (args.length === 2) {
        [dx, dy] = args;
        dw = srcW;
        dh = srcH;
      } else if (args.length === 4) {
        [dx, dy, dw, dh] = args;
      } else if (args.length === 8) {
        [sx, sy, sw, sh, dx, dy, dw, dh] = args;
      }
      const x0 = Math.max(0, Math.floor(dx));
      const y0 = Math.max(0, Math.floor(dy));
      const x1 = Math.min(w, Math.ceil(dx + dw));
      const y1 = Math.min(h, Math.ceil(dy + dh));
      // Amostragem bilinear real (box/bilinear sobre source sem borda preta)
      for (let py = y0; py < y1; py += 1) {
        const fy = ((py - dy + 0.5) / Math.max(1, dh)) * sh + sy - 0.5;
        const iy0 = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
        const iy1 = Math.max(0, Math.min(srcH - 1, iy0 + 1));
        const ty = Math.max(0, Math.min(1, fy - iy0));
        for (let px = x0; px < x1; px += 1) {
          const fx = ((px - dx + 0.5) / Math.max(1, dw)) * sw + sx - 0.5;
          const ix0 = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
          const ix1 = Math.max(0, Math.min(srcW - 1, ix0 + 1));
          const tx = Math.max(0, Math.min(1, fx - ix0));
          const i00 = (iy0 * srcW + ix0) * 4;
          const i10 = (iy0 * srcW + ix1) * 4;
          const i01 = (iy1 * srcW + ix0) * 4;
          const i11 = (iy1 * srcW + ix1) * 4;
          const dst = (py * w + px) * 4;
          for (let c = 0; c < 4; c += 1) {
            const top = srcPx[i00 + c] * (1 - tx) + srcPx[i10 + c] * tx;
            const bot = srcPx[i01 + c] * (1 - tx) + srcPx[i11 + c] * tx;
            pixels[dst + c] = Math.round(top * (1 - ty) + bot * ty);
          }
        }
      }
    },
    getImageData: (gx, gy, gw, gh) => {
      if (throwOnGetImageData) {
        throw new Error('SecurityError: The canvas has been tainted by cross-origin data.');
      }
      const out = new Uint8ClampedArray(gw * gh * 4);
      for (let py = 0; py < gh; py += 1) {
        for (let px = 0; px < gw; px += 1) {
          const sx = Math.max(0, Math.min(w - 1, Math.floor(gx + px)));
          const sy = Math.max(0, Math.min(h - 1, Math.floor(gy + py)));
          const si = (sy * w + sx) * 4;
          const di = (py * gw + px) * 4;
          out[di] = pixels[si];
          out[di + 1] = pixels[si + 1];
          out[di + 2] = pixels[si + 2];
          out[di + 3] = pixels[si + 3];
        }
      }
      return { data: out, width: gw, height: gh };
    },
  };

  // Armadilha: ctx.filter NUNCA pode ser atribuído
  Object.defineProperty(ctx, 'filter', {
    configurable: true,
    enumerable: true,
    get() {
      return 'none';
    },
    set(val) {
      throw new Error(`ctx.filter é proibido no cartão glass (tentou atribuir: ${val})`);
    },
  });

  const canvas = {
    get width() {
      return w;
    },
    set width(val) {
      resize(val, h);
    },
    get height() {
      return h;
    },
    set height(val) {
      resize(w, val);
    },
    getContext: () => ctx,
    _pixels: () => pixels,
    _ops: () => ops,
    _fillSolid: (r, g, b, a = 255) => {
      for (let i = 0; i < w * h; i += 1) {
        pixels[i * 4] = r;
        pixels[i * 4 + 1] = g;
        pixels[i * 4 + 2] = b;
        pixels[i * 4 + 3] = a;
      }
    },
  };

  return canvas;
}

describe('Parte 1 — Cartão Glass: constantes, formatos, medidas e proporções por mundo', () => {
  it('define Story 1080×1920, Post 1080×1350, 1:1 1080×1080, medidas do cartão e teto 2.5 MP', () => {
    assert.deepEqual(
      { w: GLASS_CARD_FORMATS.story.width, h: GLASS_CARD_FORMATS.story.height },
      { w: 1080, h: 1920 }
    );
    assert.deepEqual(
      { w: GLASS_CARD_FORMATS.post.width, h: GLASS_CARD_FORMATS.post.height },
      { w: 1080, h: 1350 }
    );
    assert.deepEqual(
      { w: GLASS_CARD_FORMATS.square.width, h: GLASS_CARD_FORMATS.square.height },
      { w: 1080, h: 1080 }
    );

    assert.equal(GLASS_CARD_METRICS.cardWidth, 810);
    assert.equal(GLASS_CARD_METRICS.cardX, 135);
    assert.equal(GLASS_CARD_METRICS.cardRadius, 54);
    assert.equal(GLASS_CARD_METRICS.cardPadding, 50);
    assert.equal(GLASS_CARD_METRICS.headerPillHeight, 50);
    assert.equal(GLASS_CARD_METRICS.coverWidth, 246);
    assert.equal(GLASS_CARD_METRICS.coverRadius, 20);
    assert.equal(GLASS_CARD_METRICS.maxCardHeightRatio, 0.88);
    assert.equal(GLASS_PREVIEW_SCALE, 0.5);
    assert.equal(GLASS_MAX_CANVAS_PIXELS, 2_500_000);
    assert.ok(GLASS_FONT_STACK.includes('SF Pro Display') && GLASS_FONT_STACK.includes('Inter'));

    // Proporções de capa: Cinema/Leitura 2:3, Games 3:4, Música 1:1
    assert.equal(resolveGlassCoverAspect('cinema').aspect, '2:3');
    assert.equal(resolveGlassCoverAspect('reading').aspect, '2:3');
    assert.equal(resolveGlassCoverAspect('games').aspect, '3:4');
    assert.equal(resolveGlassCoverAspect('music').aspect, '1:1');

    // Teto 2.5 MP mantém Story 1080×1920 intacto (2.073.600 px) e reduz canvas > 2.5 MP
    const storyClamped = clampCanvasDimensions(1080, 1920);
    assert.deepEqual({ w: storyClamped.width, h: storyClamped.height }, { w: 1080, h: 1920 });
    const hugeClamped = clampCanvasDimensions(3000, 3000);
    assert.ok(hugeClamped.width * hugeClamped.height <= GLASS_MAX_CANVAS_PIXELS);
  });
});

describe('Parte 1 — Layout Puro (fuzz, invariantes, redução de título e compactação)', () => {
  it('suporta fuzz de títulos (1..200 chars, palavra gigante, ZWJ, CJK, só espaços) sem vazar do cartão', () => {
    const fuzzTitles = [
      'A',
      '   \t\n  ',
      'Interestelar',
      'X'.repeat(180),
      'SupercalifragilisticexpialidociousSemEspacosNemHifenizacaoParaTestarQuebraPorGrafema',
      '千と千尋の神隠し — A Viagem de Chihiro no Reino dos Espíritos Misteriosos',
      'Família \u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466} Bandeira \u{1F1E7}\u{1F1F7} Coração \u2764\uFE0F',
      'Uma Odisseia Cinematográfica Absurdamente Extensa com Mais de Duzentos Caracteres Para Garantir Que o Layout Puro Nunca Transborde a Largura Nem a Altura do Cartão Glass em Nenhum Formato Suportado'.repeat(2),
    ];

    for (const format of ['story', 'post', 'square']) {
      for (const domain of ['cinema', 'reading', 'games', 'music']) {
        for (const title of fuzzTitles) {
          const model = {
            domain,
            title,
            subtitle: '2026 • Diretor ou Estúdio Muito Longo Para Testar Quebra Segura',
            personalRating: { hasRating: true, formattedValue: '4,5/5' },
            note: 'Observação extensa '.repeat(40),
            pills: [
              { label: 'Visto em:', value: '10/12/2026' },
              { label: 'Assistido no:', value: 'Cinema (IMAX Laser 70mm em São Paulo)' },
            ],
            footer: { brandText: 'Compartilhado via OmniPrism', motif: domain },
          };

          const layout = computeGlassCardLayout(model, { format });
          const cardRight = layout.card.x + layout.card.width;
          const cardBottom = layout.card.y + layout.card.height;
          const innerRight = layout.card.innerLeft + layout.card.innerWidth;

          // Altura <= 88% do canvas
          assert.ok(
            layout.card.height <= layout.maxAllowedCardHeight,
            `[${format}/${domain}] card height ${layout.card.height} > ${layout.maxAllowedCardHeight}`
          );
          assert.ok(layout.card.y >= 0 && cardBottom <= layout.canvasHeight);

          // Título: máx 2 linhas, tamanho entre 36 e 46, todas as linhas cabem em rightW
          assert.ok(layout.hero.title.lines.length >= 1 && layout.hero.title.lines.length <= 2);
          assert.ok(layout.hero.title.fontSize >= 36 && layout.hero.title.fontSize <= 46);
          for (const line of layout.hero.title.lines) {
            const w = defaultPureMeasureText(line, layout.hero.title.fontSize, 700);
            assert.ok(
              w <= layout.hero.title.maxWidth + 0.5,
              `Linha do título "${line}" (${w}px) excedeu ${layout.hero.title.maxWidth}px`
            );
          }
          assert.ok(layout.hero.title.x + layout.hero.title.maxWidth <= innerRight + 1);

          // Nota pessoal dentro do cartão
          if (layout.hero.personalRating) {
            const pr = layout.hero.personalRating;
            assert.ok(pr.valueX + pr.valueWidth <= cardRight + 1);
          }

          // Pílulas dentro da área interna
          if (layout.pills) {
            for (const p of layout.pills.items) {
              assert.ok(p.x >= layout.card.innerLeft && p.x + p.width <= innerRight + 1);
            }
          }
        }
      }
    }
  });

  it('reduz o título de 46 até 36 antes de truncar e compacta linhas de observação (6->4->3) antes de espaçamentos', () => {
    const shortLayout = computeGlassCardLayout({ title: 'Duna', domain: 'cinema' }, { format: 'story' });
    assert.equal(shortLayout.hero.title.fontSize, 46);
    assert.equal(shortLayout.hero.title.truncated, false);

    const midLayout = computeGlassCardLayout(
      { title: 'O Estranho Mundo de Jack e as Aventuras', domain: 'cinema' },
      { format: 'story' }
    );
    assert.ok(midLayout.hero.title.fontSize < 46 && midLayout.hero.title.fontSize >= 36);
    assert.equal(midLayout.hero.title.truncated, false);

    // No formato Post com observação longa + pílulas + rodapé, compactação reduz linhas de observação primeiro
    const postTight = computeGlassCardLayout(
      {
        domain: 'cinema',
        title: 'Interestelar',
        subtitle: '2014 • Christopher Nolan',
        publicBadge: { source: 'IMDb', value: '8,7', scale: '/10' },
        personalRating: { hasRating: true, formattedValue: '5,0/5' },
        note: 'Uma jornada épica sobre tempo, gravidade e amor que atravessa galáxias inteiras e transforma cada cena em memória cinematográfica inesquecível. '.repeat(
          8
        ),
        pills: [
          { label: 'Visto em:', value: '10/12/2026' },
          { label: 'Assistido no:', value: 'Cinema IMAX 70mm' },
        ],
        footer: { brandText: 'Compartilhado via OmniPrism', motif: 'cinema' },
      },
      { format: 'post' }
    );
    assert.ok(postTight.card.height <= postTight.maxAllowedCardHeight);
    assert.ok(postTight.note.lines.length <= 4, 'Deve reduzir linhas de observação antes de apertar margens');
  });
});

describe('Parte 1 — Segmentação por grafemas sem Intl.Segmenter e matemática de cover', () => {
  it('preserva ZWJ, seletores de variação, modificadores de pele, bandeiras e marcas combinantes no fallback', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
    const heartVs = '\u2764\uFE0F';
    const waveSkin = '\u{1F44B}\u{1F3FD}';
    const flagBr = '\u{1F1E7}\u{1F1F7}';
    const combiningE = 'e\u0301';

    const sample = `A${family}${heartVs}${waveSkin}${flagBr}${combiningE}Z`;
    const fallbackClusters = segmentGraphemesSafe(sample, { forceFallback: true });
    assert.deepEqual(fallbackClusters, ['A', family, heartVs, waveSkin, flagBr, combiningE, 'Z']);

    // workShareCard.segmentGraphemes delega para o mesmo motor seguro
    assert.deepEqual(segmentGraphemes(sample, { forceFallback: true }), fallbackClusters);

    // Quebra de palavra sem espaços nunca corta grafema composto no meio
    const wrapped = wrapGraphemeText(
      (s) => segmentGraphemesSafe(s, { forceFallback: true }).length * 20,
      `${family}${flagBr}${heartVs}${combiningE}`,
      40,
      { maxLines: 2, forceFallback: true }
    );
    assert.equal(wrapped.lines[0], `${family}${flagBr}`);
    assert.equal(wrapped.lines[1], `${heartVs}${combiningE}`);
  });

  it('calcula computeCoverCropRect corretamente para 1:1, 2:3, 16:9, 1×1 px e retorna null para 0×0', () => {
    const sqOnStory = computeCoverCropRect(1000, 1000, 1080, 1920);
    assert.ok(sqOnStory);
    assert.ok(Math.abs(sqOnStory.sw / sqOnStory.sh - 1080 / 1920) < 0.001);
    assert.ok(sqOnStory.sx > 0 && sqOnStory.sy === 0);

    const portrait23OnPost = computeCoverCropRect(600, 900, 1080, 1350);
    assert.ok(portrait23OnPost);
    assert.ok(Math.abs(portrait23OnPost.sw / portrait23OnPost.sh - 1080 / 1350) < 0.001);

    const wide169OnSquare = computeCoverCropRect(1920, 1080, 1080, 1080);
    assert.ok(wide169OnSquare);
    assert.equal(Math.round(wide169OnSquare.sw), 1080);
    assert.equal(Math.round(wide169OnSquare.sh), 1080);
    assert.equal(Math.round(wide169OnSquare.sx), 420);

    const oneByOne = computeCoverCropRect(1, 1, 1080, 1920);
    assert.ok(oneByOne);
    assert.ok(oneByOne.sw > 0 && oneByOne.sh > 0);

    assert.equal(computeCoverCropRect(0, 0, 1080, 1920), null);
    assert.equal(computeCoverCropRect(100, 0, 1080, 1920), null);
    assert.equal(computeCoverCropRect(0, 100, 1080, 1920), null);
  });
});

describe('Parte 1 — Blur uniforme sem borda escura, ZERO ctx.filter e contraste WCAG adaptativo', () => {
  it('mantém cor uniforme idêntica (±1) inclusive nas bordas após blur sucessivo e nunca define ctx.filter', () => {
    const src = createPixelMockCanvas(256, 256);
    src._fillSolid(182, 124, 91, 255);

    const blurred = createSteppedBlurredCanvas(src, {
      steps: 4,
      createCanvas: (w, h) => createPixelMockCanvas(w, h),
    });

    assert.equal(blurred.width, 16);
    assert.equal(blurred.height, 16);

    // Re-expande para o tamanho original (como feito no clip do cartão) e verifica TODOS os pixels
    const expanded = createPixelMockCanvas(256, 256);
    const eCtx = expanded.getContext('2d');
    eCtx.drawImage(blurred, 0, 0, blurred.width, blurred.height, 0, 0, 256, 256);
    const px = expanded._pixels();
    for (let i = 0; i < px.length; i += 4) {
      assert.ok(Math.abs(px[i] - 182) <= 1, `R divergiu na posição ${i}: ${px[i]}`);
      assert.ok(Math.abs(px[i + 1] - 124) <= 1, `G divergiu na posição ${i}: ${px[i + 1]}`);
      assert.ok(Math.abs(px[i + 2] - 91) <= 1, `B divergiu na posição ${i}: ${px[i + 2]}`);
      assert.equal(px[i + 3], 255);
    }

    // Pipeline completo de desenho no canvas também nunca toca ctx.filter
    const target = createPixelMockCanvas(1080, 1920);
    const model = buildFoundationGlassModel({
      id: 'w-interstellar',
      domain: 'cinema',
      title: 'Interestelar',
      director: 'Christopher Nolan',
      releaseYear: 2014,
      rating: 90,
      ratingSource: 'manual',
    });
    const drawn = drawGlassCardToCanvas(target, model, {
      format: 'story',
      scale: 0.5,
      createCanvas: (w, h) => createPixelMockCanvas(w, h),
    });
    assert.equal(drawn.width, 540);
    assert.equal(drawn.height, 960);
    assert.ok(target._ops().some((op) => Array.isArray(op) && op[0] === 'fillText' && op[1] === 'REVIEW OMNIPRISM'));
    assert.ok(target._ops().some((op) => Array.isArray(op) && op[0] === 'fillText' && op[1] === 'Interestelar'));
    assert.ok(target._ops().some((op) => Array.isArray(op) && op[0] === 'fillText' && op[1] === '4,5/5'));
  });

  it('resolve véu adaptativo com contraste >= 4.5:1 (primário) e >= 3:1 (secundário) em branco puro e preto puro + fallback 0.55 se getImageData lançar', () => {
    // Fundo branco puro (255, 255, 255)
    const whitePixels = new Uint8ClampedArray(24 * 24 * 4);
    whitePixels.fill(255);
    const onWhite = solveAdaptiveGlassVeilAlpha(whitePixels);
    assert.ok(onWhite.darkAlpha <= 0.82 && onWhite.darkAlpha >= 0.55);
    assert.ok(onWhite.primaryContrast >= 4.5, `Primário sobre branco: ${onWhite.primaryContrast}`);
    assert.ok(onWhite.secondaryContrast >= 3.0, `Secundário sobre branco: ${onWhite.secondaryContrast}`);
    const verifyWhite = evaluateGlassContrastForRgb([255, 255, 255], onWhite.darkAlpha);
    assert.ok(verifyWhite.primaryContrast >= 4.5);

    // Fundo preto puro (0, 0, 0)
    const blackPixels = new Uint8ClampedArray(24 * 24 * 4);
    for (let i = 3; i < blackPixels.length; i += 4) blackPixels[i] = 255;
    const onBlack = solveAdaptiveGlassVeilAlpha(blackPixels);
    assert.equal(onBlack.darkAlpha, 0, 'Sobre preto puro o menor alpha suficiente é 0');
    assert.ok(onBlack.primaryContrast >= 4.5);
    assert.ok(onBlack.secondaryContrast >= 3.0);
    assert.equal(computeWcagRelativeLuminance(0, 0, 0), 0);
    assert.ok(Math.abs(computeWcagRelativeLuminance(255, 255, 255) - 1) < 0.001);

    // Canvas contaminado (getImageData lança SecurityError) -> fallback 0.55 sem quebrar
    const bgCanvas = createPixelMockCanvas(100, 100);
    const tainted = sampleGlassCardRegionContrast(
      bgCanvas,
      { x: 10, y: 10, width: 50, height: 50 },
      {
        canvasWidth: 100,
        canvasHeight: 100,
        createCanvas: (w, h) => createPixelMockCanvas(w, h, { throwOnGetImageData: true }),
      }
    );
    assert.equal(tainted.usedFallback, true);
    assert.equal(tainted.darkAlpha, 0.55);
  });
});

describe('Parte 1 — Ordem de fundo, capa sem taint, revogação de ObjectURL, export Safari e cancelamento', () => {
  it('respeita a ordem estrita de fundo (custom > backdrop > cover com blur leve > gradiente) e cai para o próximo quando 0×0', async () => {
    const validCustom = { width: 1200, height: 800 };
    const validBackdrop = { width: 1920, height: 1080 };
    const validCover = { width: 600, height: 900 };
    const brokenZero = { width: 0, height: 0 };

    const r1 = await resolveGlassBackgroundSource({
      customImage: validCustom,
      backdropImage: validBackdrop,
      coverImage: validCover,
      domain: 'cinema',
    });
    assert.equal(r1.kind, 'custom');
    assert.equal(r1.lightBlur, false);

    // Custom 0x0 cai para backdrop
    const r2 = await resolveGlassBackgroundSource({
      customImage: brokenZero,
      backdropImage: validBackdrop,
      coverImage: validCover,
      domain: 'cinema',
    });
    assert.equal(r2.kind, 'backdrop');
    assert.equal(r2.lightBlur, false);

    // Backdrop 0x0 cai para cover com lightBlur = true
    const r3 = await resolveGlassBackgroundSource({
      customImage: brokenZero,
      backdropImage: brokenZero,
      coverImage: validCover,
      domain: 'reading',
    });
    assert.equal(r3.kind, 'cover');
    assert.equal(r3.lightBlur, true);

    // Tudo inválido/ausente cai para gradiente do mundo
    const r4 = await resolveGlassBackgroundSource({
      customImage: brokenZero,
      backdropImage: brokenZero,
      coverImage: brokenZero,
      domain: 'games',
    });
    assert.equal(r4.kind, 'gradient');
    assert.equal(r4.domain, 'games');
  });

  it('resolve capa sem crossOrigin em terceiros, descarta imagem < 8×8 px e revoga toda ObjectURL criada', async () => {
    const revokedUrls = [];
    const createdUrls = [];
    const mockUrlApi = {
      createObjectURL: () => {
        const u = `blob:mock-${createdUrls.length + 1}`;
        createdUrls.push(u);
        return u;
      },
      revokeObjectURL: (u) => {
        revokedUrls.push(u);
      },
    };

    class MockImage {
      constructor() {
        this._src = '';
      }
      set crossOrigin(_v) {
        throw new Error('Nunca deve definir crossOrigin em imagem do cartão glass');
      }
      set src(val) {
        this._src = val;
        queueMicrotask(() => {
          this.naturalWidth = this._src.includes('tiny') ? 4 : 400;
          this.naturalHeight = this._src.includes('tiny') ? 4 : 600;
          this.onload?.();
        });
      }
    }

    // Decodificação via fallback ObjectURL garante revogação imediata
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const decoded = await decodeLocalBlobImage(blob, {
      createImageBitmapImpl: null,
      urlApi: mockUrlApi,
      ImageCtor: MockImage,
    });
    assert.ok(decoded?.image);
    assert.equal(createdUrls.length, 1);
    assert.deepEqual(revokedUrls, createdUrls, 'Toda ObjectURL criada deve ser revogada');

    // Imagem menor que 8x8 px é descartada e cai no próximo nível (placeholder)
    const tinyRes = await resolveGlassCoverImage(
      { id: 'w1', coverDataUrl: 'data:image/png;base64,tiny' },
      {
        getManualCover: async () => null,
        getCachedThumb: async () => null,
        decodeSource: async () => ({ width: 4, height: 4 }),
      }
    );
    assert.equal(tinyRes.source, 'placeholder');
    assert.equal(tinyRes.image, null);

    // Terceiro HTTPS sem cache não faz fetch cross-origin; cai no placeholder limpo
    let fetchCalled = false;
    const thirdPartyRes = await resolveGlassCoverImage(
      { id: 'w2', coverUrl: 'https://third-party.example.com/poster.jpg' },
      {
        currentOrigin: 'https://cine-codice.pages.dev',
        getManualCover: async () => null,
        getCachedThumb: async () => null,
        fetchImpl: async () => {
          fetchCalled = true;
          return { ok: true, blob: async () => blob };
        },
      }
    );
    assert.equal(fetchCalled, false, 'Nunca deve buscar URL de terceiro direto');
    assert.equal(thirdPartyRes.source, 'placeholder');
  });

  it('faz fallback para toDataURL quando toBlob retorna null (Safari), cancela renders antigos e respeita timeout de fontes', async () => {
    // Safari toBlob -> null cai para toDataURL -> Blob PNG válido
    const png1x1Base64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const safariCanvas = {
      toBlob: (cb) => cb(null),
      toDataURL: () => png1x1Base64,
    };
    const exportedBlob = await exportGlassCanvasToPngBlob(safariCanvas);
    assert.ok(exportedBlob instanceof Blob);
    assert.equal(exportedBlob.type, 'image/png');
    assert.ok(exportedBlob.size > 0);

    // Timeout de fontes (1500ms -> testado rápido com 30ms) nunca trava
    const hangingFonts = { ready: new Promise(() => {}) };
    const fontRes = await waitForGlassFontsReady({ fontFaceSet: hangingFonts, timeoutMs: 30 });
    assert.equal(fontRes.timedOut, true);

    // Cancelamento de render antigo quando usuário muda opções rapidamente
    const controller = createGlassRenderController();
    let releaseFirst;
    const slowFonts = {
      ready: new Promise((resolve) => {
        releaseFirst = resolve;
      }),
    };
    const fastFonts = { ready: Promise.resolve() };
    const canvas = createPixelMockCanvas(540, 960);

    const firstPromise = renderGlassCardPipeline({
      canvas,
      work: { id: 'w1', title: 'Primeiro Render', domain: 'cinema', rating: 80, ratingSource: 'manual' },
      format: 'story',
      mode: 'preview',
      renderController: controller,
      fontFaceSet: slowFonts,
      createCanvas: (w, h) => createPixelMockCanvas(w, h),
      coverResolverOptions: {
        getManualCover: async () => null,
        getCachedThumb: async () => null,
      },
    });

    const secondPromise = renderGlassCardPipeline({
      canvas,
      work: { id: 'w2', title: 'Segundo Render', domain: 'music', rating: 100, ratingSource: 'manual' },
      format: 'square',
      mode: 'preview',
      renderController: controller,
      fontFaceSet: fastFonts,
      createCanvas: (w, h) => createPixelMockCanvas(w, h),
      coverResolverOptions: {
        getManualCover: async () => null,
        getCachedThumb: async () => null,
      },
    });

    const secondRes = await secondPromise;
    releaseFirst();
    const firstRes = await firstPromise;

    assert.equal(firstRes.cancelled, true, 'Render anterior deve ser cancelado ao iniciar novo');
    assert.equal(secondRes.cancelled, false);
    assert.equal(secondRes.result.width, 540);
    assert.equal(secondRes.result.height, 540);
  });
});
