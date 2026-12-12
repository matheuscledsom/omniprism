import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyNanquimMode,
  applyToneCurveGray,
  autoCropMangaPage,
  autoLevelsGray,
  checkImageMemoryBudget,
  computeChapterMedianCropBox,
  computeDHash64,
  despeckleGray,
  detectBlankAndDuplicatePages,
  detectContentBoundingBox,
  DEVICE_DISPLAY_PROFILES,
  encodeBmp24,
  frameLuminanceForProfile,
  hammingDistance64,
  isProgressiveJpegBytes,
  isSpreadPage,
  isWebtoonStrip,
  MANGA_PROCESSING_PRESETS,
  processPageLuminancePipeline,
  processSpreadPage,
  quantizeLuminance,
  resolveCropBoxWithMedian,
  sliceWebtoonLuminance,
  whitenPaperGray,
} from '../src/lib/einkImagePipeline.js';

function createPage(width, height, bg = 255) {
  const lum = new Uint8ClampedArray(width * height);
  lum.fill(bg);
  return lum;
}

function fillRect(lum, width, height, x0, y0, rw, rh, val) {
  const xEnd = Math.min(width, x0 + rw);
  const yEnd = Math.min(height, y0 + rh);
  for (let y = Math.max(0, y0); y < yEnd; y += 1) {
    const off = y * width;
    for (let x = Math.max(0, x0); x < xEnd; x += 1) {
      lum[off + x] = val;
    }
  }
}

describe('Etapa 11A — Motor de Imagem E-ink (Kindle 2024 & Xteink X4 Pro)', () => {
  it('define os perfis de hardware Kindle 2024 (1072×1448 · 16 tons) e Xteink X4 Pro (480×800 · 4 tons)', () => {
    const kindle = DEVICE_DISPLAY_PROFILES['kindle-2024'];
    const xteink = DEVICE_DISPLAY_PROFILES['xteink-x4-pro'];

    assert.equal(kindle.width, 1072);
    assert.equal(kindle.height, 1448);
    assert.equal(kindle.grayLevels, 16);
    assert.equal(kindle.unsharpAmount, 0.25);
    assert.equal(kindle.jpegQuality, 0.88);
    assert.equal(kindle.supportsMangaUi, true);

    assert.equal(xteink.width, 480);
    assert.equal(xteink.height, 800);
    assert.equal(xteink.grayLevels, 4);
    assert.deepEqual([...xteink.allowedGrayLevels], [2, 4, 16]);
    assert.equal(xteink.gamma, 1.18);
    assert.equal(xteink.blackPoint, 28);
    assert.equal(xteink.whitePoint, 232);
    assert.equal(xteink.jpegQuality, 0.8);
    assert.equal(xteink.maxImageKbWarning, 140);
    assert.equal(xteink.supportsMangaUi, false);

    assert.ok(MANGA_PROCESSING_PRESETS['manga-bw-clean']);
    assert.ok(MANGA_PROCESSING_PRESETS['scan-rough']);
    assert.ok(MANGA_PROCESSING_PRESETS['color-hq']);
    assert.ok(MANGA_PROCESSING_PRESETS.webtoon);

    const budgetWarn = checkImageMemoryBudget(160 * 1024, 'xteink-x4-pro');
    assert.equal(budgetWarn.exceedsBudget, true);
    assert.match(budgetWarn.warning, /140 KB/);
  });

  it('detecta bounding box com bordas brancas/cinzas, aplica margem de respiro e respeita limite de 8% e sem corte em sangria', () => {
    const w = 200;
    const h = 300;
    // Página com bordas cinza-claro (230) de 5% (10px lateral, 15px vertical)
    const lum = createPage(w, h, 230);
    fillRect(lum, w, h, 10, 15, 180, 270, 40);
    // Um ponto isolado de poeira na margem deve ser ignorado
    lum[2 * w + 2] = 20;

    const box0 = detectContentBoundingBox(lum, w, h, { marginPct: 0, maxTrimRatio: 0.08 });
    assert.equal(box0.cropped, true);
    assert.equal(box0.trims.left, 10);
    assert.equal(box0.trims.right, 10);
    assert.equal(box0.trims.top, 15);
    assert.equal(box0.trims.bottom, 15);

    const box2 = detectContentBoundingBox(lum, w, h, { marginPct: 2, maxTrimRatio: 0.08 });
    assert.equal(box2.cropped, true);
    assert.ok(box2.trims.left < box0.trims.left, 'Margem de 2% deve recuar o corte para dar respiro');

    // Bordas muito largas (20% = 40px): deve limitar em 8% (16px)
    const wideMargin = createPage(w, h, 255);
    fillRect(wideMargin, w, h, 40, 60, 120, 180, 30);
    const clamped = detectContentBoundingBox(wideMargin, w, h, { marginPct: 0, maxTrimRatio: 0.08 });
    assert.equal(clamped.cropped, true);
    assert.equal(clamped.clampedByLimit, true);
    assert.equal(clamped.trims.left, 16);
    assert.equal(clamped.trims.top, 24);

    // Página sangrada (arte encostando nas 4 bordas) -> sem corte
    const bleed = createPage(w, h, 255);
    fillRect(bleed, w, h, 0, 0, w, h, 60);
    const bleedBox = detectContentBoundingBox(bleed, w, h);
    assert.equal(bleedBox.cropped, false);
    assert.equal(bleedBox.reason, 'sem corte');

    // Página com fundo preto escuro -> sem corte
    const darkPage = createPage(w, h, 15);
    fillRect(darkPage, w, h, 30, 30, 140, 240, 210);
    const darkBox = detectContentBoundingBox(darkPage, w, h);
    assert.equal(darkBox.cropped, false);
    assert.equal(darkBox.reason, 'sem corte');
  });

  it('estabiliza recorte entre páginas com chapter-median sem cortar páginas sangradas', () => {
    const w = 200;
    const h = 300;
    const margins = [10, 12, 11, 12, 10];
    const boxes = margins.map((m) => {
      const p = createPage(w, h, 255);
      fillRect(p, w, h, m, m, w - m * 2, h - m * 2, 30);
      return detectContentBoundingBox(p, w, h, { marginPct: 0, maxTrimRatio: 0.08 });
    });

    const median = computeChapterMedianCropBox(boxes);
    assert.equal(median.hasMedian, true);
    assert.equal(median.sampleCount, 5);

    const resolved0 = resolveCropBoxWithMedian(boxes[0], median, w, h);
    const resolved1 = resolveCropBoxWithMedian(boxes[1], median, w, h);
    assert.equal(resolved0.width, resolved1.width, 'Páginas semelhantes devem receber exatamente a mesma caixa mediana');
    assert.equal(resolved0.trims.left, 11);

    // Página sangrada continua intocada mesmo com mediana ativa
    const bleedPage = createPage(w, h, 40);
    const bleedRes = autoCropMangaPage(bleedPage, w, h, {
      cropMode: 'chapter-median',
      chapterMedian: median,
    });
    assert.equal(bleedRes.box.cropped, false);
    assert.equal(bleedRes.box.reason, 'sem corte');
    assert.equal(bleedRes.width, w);
  });

  it('divide spreads em ordem RTL (direita -> esquerda) vs LTR e pula a 1ª página por padrão', () => {
    const w = 400;
    const h = 250; // aspect 1.6 > 1.15
    const spread = createPage(w, h, 255);
    // Metade esquerda escura (40), metade direita média (180)
    fillRect(spread, w, h, 0, 0, 200, h, 40);
    fillRect(spread, w, h, 200, 0, 200, h, 180);

    // Página 0 (capa) com skipFirstPage=true não é dividida
    assert.equal(isSpreadPage(w, h, { pageIndex: 0, skipFirstPage: true }), false);
    const coverRes = processSpreadPage(spread, w, h, { pageIndex: 0, skipFirstPage: true, spreadMode: 'split-rtl' });
    assert.equal(coverRes.pages.length, 1);

    // Página 2 com split-rtl: direita (180) vem primeiro, esquerda (40) depois
    const rtl = processSpreadPage(spread, w, h, { pageIndex: 2, skipFirstPage: true, spreadMode: 'split-rtl' });
    assert.equal(rtl.wasSpread, true);
    assert.equal(rtl.pages.length, 2);
    assert.equal(rtl.pages[0].side, 'right');
    assert.equal(rtl.pages[0].luminance[100], 180);
    assert.equal(rtl.pages[1].side, 'left');
    assert.equal(rtl.pages[1].luminance[100], 40);

    // split-ltr: esquerda (40) vem primeiro, direita (180) depois
    const ltr = processSpreadPage(spread, w, h, { pageIndex: 2, skipFirstPage: true, spreadMode: 'split-ltr' });
    assert.equal(ltr.pages[0].side, 'left');
    assert.equal(ltr.pages[0].luminance[100], 40);
    assert.equal(ltr.pages[1].side, 'right');
    assert.equal(ltr.pages[1].luminance[100], 180);

    // keepPages mantém página específica inteira
    const kept = processSpreadPage(spread, w, h, {
      pageIndex: 4,
      skipFirstPage: true,
      keepPages: [4],
      spreadMode: 'split-rtl',
    });
    assert.equal(kept.pages.length, 1);
  });

  it('enquadra fit-contain e smart-fill-height nos perfis Kindle 2024 e Xteink X4 Pro e mede split-rotate-2x (~1,25×)', () => {
    // Página de mangá típica 1 : 1,42 (500 × 710)
    const srcW = 500;
    const srcH = 710;
    const manga = createPage(srcW, srcH, 255);
    fillRect(manga, srcW, srcH, 50, 20, 400, 670, 50);

    // Kindle 2024: encaixa por altura 1448 com ~26px de margem branca pura lateral
    const kContain = frameLuminanceForProfile(manga, srcW, srcH, {
      profileId: 'kindle-2024',
      fitStrategy: 'fit-contain',
    });
    assert.equal(kContain.frames.length, 1);
    assert.equal(kContain.frames[0].width, 1072);
    assert.equal(kContain.frames[0].height, 1448);
    assert.equal(kContain.frames[0].drawHeight, 1448);
    assert.ok(
      kContain.frames[0].offsetX >= 22 && kContain.frames[0].offsetX <= 30,
      `Margem lateral esperada ~26px, obtido ${kContain.frames[0].offsetX}px`
    );
    assert.equal(kContain.frames[0].luminance[0], 255, 'Margem deve ser branco puro #FFFFFF');

    // Xteink fit-contain vs smart-fill-height
    const xContain = frameLuminanceForProfile(manga, srcW, srcH, {
      profileId: 'xteink-x4-pro',
      fitStrategy: 'fit-contain',
    });
    assert.equal(xContain.frames[0].width, 480);
    assert.equal(xContain.frames[0].height, 800);

    const xSmart = frameLuminanceForProfile(manga, srcW, srcH, {
      profileId: 'xteink-x4-pro',
      fitStrategy: 'smart-fill-height',
    });
    assert.ok(xSmart.scaleGain > 1.05, 'smart-fill-height deve ampliar arte ao recortar margens laterais');

    // Xteink split-rotate-2x (somente motor): 2 metades com 12% sobreposição e ganho real ~1,25×
    const xSplit = frameLuminanceForProfile(manga, srcW, srcH, {
      profileId: 'xteink-x4-pro',
      fitStrategy: 'split-rotate-2x',
      overlapRatio: 0.12,
    });
    assert.equal(xSplit.frames.length, 2);
    assert.equal(xSplit.frames[0].width, 480);
    assert.equal(xSplit.frames[0].height, 800);
    assert.ok(
      Math.abs(xSplit.overlapRatio - 0.12) < 0.01,
      `Sobreposição esperada ~12%, obtido ${(xSplit.overlapRatio * 100).toFixed(1)}%`
    );
    assert.ok(
      xSplit.scaleGain >= 1.2 && xSplit.scaleGain <= 1.32,
      `Ganho de escala real de split-rotate-2x deve ficar em ~1,25× (obtido ${xSplit.scaleGain.toFixed(2)}×)`
    );

    // landscape-rotate-90: 800×480 sem ganho de escala
    const xLand = frameLuminanceForProfile(manga, srcW, srcH, {
      profileId: 'xteink-x4-pro',
      fitStrategy: 'landscape-rotate-90',
    });
    assert.equal(xLand.frames[0].width, 800);
    assert.equal(xLand.frames[0].height, 480);
    assert.ok(Math.abs(xLand.scaleGain - 1) < 0.02, 'landscape-rotate-90 não deve prometer ganho de escala');
  });

  it('fatia tiras verticais de webtoon no gutter branco e usa 4% de sobreposição quando não há gutter', () => {
    const w = 100;
    const h = 420; // > 2.8 * 100
    assert.equal(isWebtoonStrip(w, h), true);

    // Ideal slice height para Kindle (1072×1448) com largura 100 é ~135px.
    // Colocamos tinta densa com gutters brancos claros em y=128..142 e y=268..282
    const strip = createPage(w, h, 50);
    fillRect(strip, w, h, 0, 128, w, 15, 255);
    fillRect(strip, w, h, 0, 268, w, 15, 255);

    const slices = sliceWebtoonLuminance(strip, w, h, { profileId: 'kindle-2024' });
    assert.ok(slices.length >= 3);
    assert.equal(slices[0].cutMode, 'gutter');
    const firstCutY = slices[0].y + slices[0].height;
    assert.ok(firstCutY >= 128 && firstCutY <= 143, `Corte deve cair dentro do gutter branco (obtido y=${firstCutY})`);

    // Sem gutter (tira toda preenchida com variação de tinta): deve usar overlap de 4%
    const denseStrip = createPage(w, h, 70);
    const overlapSlices = sliceWebtoonLuminance(denseStrip, w, h, {
      profileId: 'kindle-2024',
      overlapRatio: 0.04,
    });
    assert.ok(overlapSlices.length >= 3);
    assert.equal(overlapSlices[0].cutMode, 'overlap');
    assert.ok(
      overlapSlices[1].y < overlapSlices[0].y + overlapSlices[0].height,
      'Segunda fatia sem gutter deve ter sobreposição com a anterior'
    );
  });

  it('executa limpeza (autoLevels, whitenPaper, despeckle, curva) preservando tons da arte', () => {
    const w = 64;
    const h = 64;
    // Scan amarelado/cinza (papel ~215, arte escura ~45, meio-tom ~120)
    const scan = createPage(w, h, 215);
    fillRect(scan, w, h, 8, 8, 20, 20, 45);
    fillRect(scan, w, h, 34, 8, 20, 20, 120);
    // Poeira isolada de 1 pixel em (60, 60)
    scan[60 * w + 60] = 30;

    const whitened = whitenPaperGray(scan);
    assert.equal(whitened[0], 255, 'Papel amarelado (215) deve virar branco puro');
    assert.equal(whitened[10 * w + 10], 45, 'Tinta escura deve permanecer intacta');
    assert.equal(whitened[10 * w + 40], 120, 'Meio-tom abaixo do ancoramento deve permanecer preservado');

    const leveled = autoLevelsGray(scan);
    assert.equal(leveled[10 * w + 10], 0, 'Preto mais escuro encosta em 0');
    assert.equal(leveled[0], 255, 'Papel claro encosta em 255');
    assert.ok(leveled[10 * w + 40] > 70 && leveled[10 * w + 40] < 160, 'Meio-tom não deve estourar');

    const cleaned = despeckleGray(whitened, w, h, { maxSpeckleSize: 2 });
    assert.equal(cleaned[60 * w + 60], 255, 'Ponto isolado de poeira deve ser removido');
    assert.equal(cleaned[10 * w + 10], 45, 'Bloco real de tinta deve ser preservado');

    const curved = applyToneCurveGray(new Uint8ClampedArray([10, 28, 128, 232, 250]), {
      gamma: 1.18,
      blackPoint: 28,
      whitePoint: 232,
    });
    assert.equal(curved[0], 0);
    assert.equal(curved[1], 0);
    assert.equal(curved[3], 255);
    assert.equal(curved[4], 255);
  });

  it('detecta páginas em branco (>= 99,5% > 245) e duplicadas (dHash <= 2) sem apagar sozinho', () => {
    const w = 64;
    const h = 64;
    const blank = createPage(w, h, 252);
    const pageA = createPage(w, h, 255);
    fillRect(pageA, w, h, 6, 6, 24, 52, 20);
    fillRect(pageA, w, h, 36, 18, 22, 24, 110);
    // Quase idêntica (1 pixel diferente)
    const pageADup = new Uint8ClampedArray(pageA);
    pageADup[0] = 240;

    const pageB = createPage(w, h, 255);
    fillRect(pageB, w, h, 34, 4, 26, 56, 30);

    const hashA = computeDHash64(pageA, w, h);
    const hashDup = computeDHash64(pageADup, w, h);
    const hashB = computeDHash64(pageB, w, h);
    assert.ok(hammingDistance64(hashA, hashDup) <= 2);
    assert.ok(hammingDistance64(hashA, hashB) > 2);

    const pages = [
      { luminance: pageA, width: w, height: h },
      { luminance: blank, width: w, height: h },
      { luminance: pageADup, width: w, height: h },
      { luminance: pageB, width: w, height: h },
    ];
    const detection = detectBlankAndDuplicatePages(pages);
    assert.deepEqual(detection.blankIndices, [1]);
    assert.equal(detection.duplicatePairs.length, 1);
    assert.equal(detection.duplicatePairs[0].index, 2);
    assert.equal(detection.duplicatePairs[0].duplicateOf, 0);
    assert.equal(pages.length, 4, 'Detector nunca deve apagar páginas sozinho');
  });

  it('quantiza em 2/4/16 tons (direto, Bayer 4×4, Floyd-Steinberg, nanquim), detecta JPEG progressivo e gera BMP 24-bit válido', () => {
    const w = 32;
    const h = 32;
    const gradient = new Uint8ClampedArray(w * h);
    for (let i = 0; i < gradient.length; i += 1) {
      gradient[i] = Math.round((i / (gradient.length - 1)) * 255);
    }

    for (const levels of [2, 4, 16]) {
      const q = quantizeLuminance(gradient, w, h, { levels, dither: 'none' });
      const unique = new Set(q);
      assert.ok(unique.size <= levels, `Quantização ${levels} tons não pode gerar mais que ${levels} valores`);
    }

    const qBayer = quantizeLuminance(gradient, w, h, { levels: 4, dither: 'bayer-4x4' });
    assert.ok(new Set(qBayer).size <= 4);

    const qFs = quantizeLuminance(gradient, w, h, { levels: 4, dither: 'floyd-steinberg' });
    assert.ok(new Set(qFs).size <= 4);

    const nanquim = applyNanquimMode(gradient, w, h, { levels: 4 });
    assert.ok(new Set(nanquim).size <= 4);

    // JPEG baseline (SOF0 = 0xFF 0xC0) vs progressivo (SOF2 = 0xFF 0xC2)
    const baselineStub = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x08, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0xff, 0xd9]);
    const progressiveStub = new Uint8Array([0xff, 0xd8, 0xff, 0xc2, 0x00, 0x08, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0xff, 0xd9]);
    assert.equal(isProgressiveJpegBytes(baselineStub), false);
    assert.equal(isProgressiveJpegBytes(progressiveStub), true);

    // BMP 24-bit com largura não-múltipla de 4 (testa padding de linha)
    const bmpW = 5;
    const bmpH = 3;
    const bmpLum = new Uint8ClampedArray(bmpW * bmpH).fill(170);
    const bmpBytes = encodeBmp24(bmpLum, bmpW, bmpH);
    const view = new DataView(bmpBytes.buffer);
    assert.equal(bmpBytes[0], 0x42); // 'B'
    assert.equal(bmpBytes[1], 0x4d); // 'M'
    const expectedStride = Math.ceil((bmpW * 3) / 4) * 4; // 16 bytes
    assert.equal(view.getUint32(2, true), 54 + expectedStride * bmpH);
    assert.equal(view.getUint32(10, true), 54);
    assert.equal(view.getUint32(14, true), 40);
    assert.equal(view.getInt32(18, true), bmpW);
    assert.equal(view.getInt32(22, true), bmpH);
    assert.equal(view.getUint16(28, true), 24);
    assert.equal(bmpBytes[54], 170);

    // Pipeline integrado no perfil Kindle 2024
    const pipeOut = processPageLuminancePipeline(gradient, w, h, {
      profileId: 'kindle-2024',
      presetId: 'manga-bw-clean',
      cropEnabled: false,
    });
    assert.equal(pipeOut.pages.length, 1);
    assert.equal(pipeOut.pages[0].width, 1072);
    assert.equal(pipeOut.pages[0].height, 1448);
  });
});
