/**
 * Motor de imagem E-ink 100% client-side (OmniPrism v2.11.0 — Etapa 11A).
 *
 * - Núcleo puro operando sobre buffers de luminância (`Uint8ClampedArray`) testável em Node.
 * - Adaptadores de browser (`OffscreenCanvas` / `HTMLCanvasElement`) usados apenas para
 *   decodificar entradas (JPEG/PNG/WebP) e codificar saídas (JPEG baseline / PNG).
 * - Perfis suportados no motor:
 *   - `kindle-2024`: 1072 × 1448 (6" · 300 PPI · 16 tons de cinza · JPEG baseline 0.88)
 *   - `xteink-x4-pro`: 480 × 800 (4,3" · 219 PPI · 4 tons nativos [2|4|16] · JPEG baseline 0.80)
 * - Estratégias de mangá do Xteink (`split-rotate-2x`, `landscape-rotate-90`) existem
 *   apenas no motor (sem botões na UI do Xteink). Em `split-rotate-2x`, o ganho real de
 *   escala sobre `fit-contain` numa página 1:1,42 com 12% de sobreposição é ~1,25× (não 2×).
 *   `landscape-rotate-90` (800 × 480) não traz ganho de escala (~1,00×).
 */

const PURE_WHITE_HEX = '#FFFFFF';
const PURE_WHITE_LUM = 255;

export const DEVICE_DISPLAY_PROFILES = Object.freeze({
  'kindle-2024': Object.freeze({
    id: 'kindle-2024',
    label: 'Kindle Basic 2024',
    shortLabel: 'Kindle 2024',
    displaySpec: '6" · 300 PPI · 1072 × 1448',
    width: 1072,
    height: 1448,
    ppi: 300,
    diagonalInches: 6,
    backgroundColor: PURE_WHITE_HEX,
    grayLevels: 16,
    allowedGrayLevels: Object.freeze([2, 4, 16]),
    dither: 'none',
    steppedDownsample: true,
    antiMoireStrength: 0.18,
    unsharpAmount: 0.25,
    gamma: 1.0,
    blackPoint: 0,
    whitePoint: 255,
    outputFormat: 'image/jpeg',
    jpegQuality: 0.88,
    baselineJpeg: true,
    defaultCropMode: 'chapter-median',
    defaultFitStrategy: 'fit-contain',
    maxImageKbWarning: 0,
    supportsMangaUi: true,
  }),
  'xteink-x4-pro': Object.freeze({
    id: 'xteink-x4-pro',
    label: 'Xteink X4 Pro',
    shortLabel: 'Xteink X4 Pro',
    displaySpec: '4,3" · 219 PPI · 480 × 800',
    width: 480,
    height: 800,
    ppi: 219,
    diagonalInches: 4.3,
    backgroundColor: PURE_WHITE_HEX,
    grayLevels: 4,
    allowedGrayLevels: Object.freeze([2, 4, 16]),
    dither: 'none',
    steppedDownsample: true,
    antiMoireStrength: 0.12,
    unsharpAmount: 0.2,
    gamma: 1.18,
    blackPoint: 28,
    whitePoint: 232,
    outputFormat: 'image/jpeg',
    jpegQuality: 0.8,
    baselineJpeg: true,
    defaultCropMode: 'chapter-median',
    defaultFitStrategy: 'fit-contain',
    // Orçamento conservador de memória do firmware Xteink
    maxImageKbWarning: 140,
    supportsMangaUi: false,
  }),
});

export const MANGA_PROCESSING_PRESETS = Object.freeze({
  'manga-bw-clean': Object.freeze({
    id: 'manga-bw-clean',
    label: 'Mangá P&B limpo',
    description: 'Preserva retículas (screentones), 16 tons sem dithering e leitura RTL.',
    readingDirection: 'rtl',
    spreadMode: 'split-rtl',
    skipFirstPage: true,
    cropMode: 'chapter-median',
    cropMarginPct: 1,
    maxTrimRatio: 0.08,
    fitStrategy: 'fit-contain',
    autoLevels: false,
    whitenPaper: true,
    despeckle: false,
    dither: 'none',
    grayLevels: 16,
    unsharpAmount: 0.25,
    gamma: 1.0,
    blackPoint: 0,
    whitePoint: 255,
    webtoonSlice: false,
  }),
  'scan-rough': Object.freeze({
    id: 'scan-rough',
    label: 'Scan ruim (contraste forte)',
    description: 'Auto-níveis, papel mais branco, remoção leve de poeira e texto reforçado.',
    readingDirection: 'rtl',
    spreadMode: 'split-rtl',
    skipFirstPage: true,
    cropMode: 'chapter-median',
    cropMarginPct: 1,
    maxTrimRatio: 0.08,
    fitStrategy: 'fit-contain',
    autoLevels: true,
    whitenPaper: true,
    despeckle: true,
    despeckleMaxSize: 2,
    dither: 'none',
    grayLevels: 16,
    unsharpAmount: 0.3,
    gamma: 1.14,
    blackPoint: 22,
    whitePoint: 236,
    webtoonSlice: false,
  }),
  'color-hq': Object.freeze({
    id: 'color-hq',
    label: 'Colorido / HQ ocidental',
    description: 'Leitura LTR, dithering Bayer 4×4 para gradientes coloridos e spreads LTR.',
    readingDirection: 'ltr',
    spreadMode: 'split-ltr',
    skipFirstPage: true,
    cropMode: 'chapter-median',
    cropMarginPct: 1,
    maxTrimRatio: 0.08,
    fitStrategy: 'fit-contain',
    autoLevels: true,
    whitenPaper: false,
    despeckle: false,
    dither: 'bayer-4x4',
    grayLevels: 16,
    unsharpAmount: 0.2,
    gamma: 1.0,
    blackPoint: 0,
    whitePoint: 255,
    webtoonSlice: false,
  }),
  webtoon: Object.freeze({
    id: 'webtoon',
    label: 'Webtoon',
    description: 'Fatia tiras verticais longas em gutters brancos com leitura LTR.',
    readingDirection: 'ltr',
    spreadMode: 'keep',
    skipFirstPage: true,
    cropMode: 'per-page',
    cropMarginPct: 0,
    maxTrimRatio: 0.08,
    fitStrategy: 'fit-contain',
    autoLevels: false,
    whitenPaper: true,
    despeckle: false,
    dither: 'bayer-4x4',
    grayLevels: 16,
    unsharpAmount: 0.2,
    gamma: 1.0,
    blackPoint: 0,
    whitePoint: 255,
    webtoonSlice: true,
  }),
});

export function resolveDisplayProfile(profileId = 'kindle-2024') {
  const key = String(profileId || 'kindle-2024').trim().toLowerCase();
  if (key === 'xteink' || key === 'xteink-x4-pro' || key === 'x4-pro') {
    return DEVICE_DISPLAY_PROFILES['xteink-x4-pro'];
  }
  return DEVICE_DISPLAY_PROFILES['kindle-2024'];
}

export function resolveMangaPreset(presetId = 'manga-bw-clean') {
  const key = String(presetId || 'manga-bw-clean').trim().toLowerCase();
  return MANGA_PROCESSING_PRESETS[key] || MANGA_PROCESSING_PRESETS['manga-bw-clean'];
}

function clampByte(v) {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/**
 * Converte buffer RGBA (`Uint8ClampedArray` de 4 canais) para luminância (`Uint8ClampedArray` de 1 canal)
 * usando coeficientes Rec. 601, tratando transparência sobre fundo branco puro.
 */
export function rgbaToLuminance(rgba, width, height) {
  const total = Math.max(0, Math.floor(width) * Math.floor(height));
  const out = new Uint8ClampedArray(total);
  for (let i = 0; i < total; i += 1) {
    const off = i * 4;
    const a = rgba[off + 3] === undefined ? 255 : rgba[off + 3];
    const alpha = a / 255;
    const r = rgba[off] * alpha + 255 * (1 - alpha);
    const g = rgba[off + 1] * alpha + 255 * (1 - alpha);
    const b = rgba[off + 2] * alpha + 255 * (1 - alpha);
    out[i] = clampByte(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return out;
}

/**
 * Expande buffer de luminância (1 canal) para RGBA (4 canais, alpha opaco 255).
 */
export function luminanceToRgba(lum) {
  const out = new Uint8ClampedArray(lum.length * 4);
  for (let i = 0; i < lum.length; i += 1) {
    const v = lum[i];
    const off = i * 4;
    out[off] = v;
    out[off + 1] = v;
    out[off + 2] = v;
    out[off + 3] = 255;
  }
  return out;
}

/**
 * Detecta se bytes JPEG usam codificação progressiva (marcador SOF2 = 0xFF 0xC2).
 * O firmware do Xteink X4 Pro não suporta JPEG progressivo.
 */
export function isProgressiveJpegBytes(bytes) {
  if (!bytes || bytes.length < 4) return false;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;
    const marker = bytes[offset];
    offset += 1;

    // SOF2 = Progressive DCT
    if (marker === 0xc2 || marker === 0xc6 || marker === 0xca || marker === 0xce) {
      return true;
    }
    // SOF0 / SOF1 = Baseline / Extended Sequential
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc3) {
      return false;
    }
    // SOS ou EOI: fim dos cabeçalhos
    if (marker === 0xda || marker === 0xd9) break;
    // Marcadores sem payload (RST0..RST7, TEM)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;

    if (offset + 1 >= bytes.length) break;
    const segLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLen < 2) break;
    offset += segLen;
  }
  return false;
}

/**
 * Analisa as 4 bordas de uma página em escala de cinza para detectar a caixa de conteúdo real.
 *
 * - Ignora ruído/poeira leve de scanner (`dustToleranceRatio`).
 * - Limita o corte a `maxTrimRatio` por lado (padrão 8%, configurável).
 * - Se a arte encosta nas bordas (página sangrada, fundo preto ou toda escura),
 *   não aplica corte e retorna `cropped: false` com `reason: 'sem corte'`.
 */
export function detectContentBoundingBox(
  lum,
  width,
  height,
  {
    whiteThreshold = 236,
    dustToleranceRatio = 0.008,
    maxTrimRatio = 0.08,
    marginPct = 1,
    borderColorTolerance = 18,
  } = {}
) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const fullBox = {
    x: 0,
    y: 0,
    width: w,
    height: h,
    trims: { top: 0, bottom: 0, left: 0, right: 0 },
    trimRatios: { top: 0, bottom: 0, left: 0, right: 0 },
    cropped: false,
    clampedByLimit: false,
    reason: 'sem corte',
  };

  if (!lum || lum.length < w * h || w < 16 || h < 16) {
    return fullBox;
  }

  // Estima a luminância das bordas para detectar páginas escuras/sangradas
  let borderSamples = 0;
  let borderBrightSum = 0;
  let borderLightCount = 0;
  const edgeThreshold = Math.max(120, Math.min(250, Number(whiteThreshold) || 236));
  // Detecta também bordas uniformemente cinza-claro de scanner (ex.: 205..235)
  const stepX = Math.max(1, Math.floor(w / 64));
  const stepY = Math.max(1, Math.floor(h / 64));

  for (let x = 0; x < w; x += stepX) {
    const topV = lum[x];
    const botV = lum[(h - 1) * w + x];
    borderBrightSum += topV + botV;
    borderSamples += 2;
    if (topV >= 175) borderLightCount += 1;
    if (botV >= 175) borderLightCount += 1;
  }
  for (let y = 0; y < h; y += stepY) {
    const leftV = lum[y * w];
    const rightV = lum[y * w + (w - 1)];
    borderBrightSum += leftV + rightV;
    borderSamples += 2;
    if (leftV >= 175) borderLightCount += 1;
    if (rightV >= 175) borderLightCount += 1;
  }

  const avgBorderLum = borderSamples > 0 ? borderBrightSum / borderSamples : 255;
  const lightBorderRatio = borderSamples > 0 ? borderLightCount / borderSamples : 0;

  // Página escura ou fundo preto sangrado: nunca cortar
  if (avgBorderLum < 165 || lightBorderRatio < 0.55) {
    return { ...fullBox, reason: 'sem corte' };
  }

  // Limiar efetivo acompanha papel ligeiramente cinza de scan (até min 180)
  const effectivePaperThreshold = Math.min(
    edgeThreshold,
    Math.max(180, Math.round(avgBorderLum - Math.max(8, Number(borderColorTolerance) || 18)))
  );

  const rowDarkLimit = Math.max(1, Math.floor(w * Math.max(0, Number(dustToleranceRatio) || 0.008)));
  const colDarkLimit = Math.max(1, Math.floor(h * Math.max(0, Number(dustToleranceRatio) || 0.008)));

  const isRowBlank = (y) => {
    let dark = 0;
    const rowOff = y * w;
    for (let x = 0; x < w; x += 1) {
      if (lum[rowOff + x] < effectivePaperThreshold) {
        dark += 1;
        if (dark > rowDarkLimit) return false;
      }
    }
    return true;
  };

  const isColBlank = (x) => {
    let dark = 0;
    for (let y = 0; y < h; y += 1) {
      if (lum[y * w + x] < effectivePaperThreshold) {
        dark += 1;
        if (dark > colDarkLimit) return false;
      }
    }
    return true;
  };

  let rawTop = 0;
  while (rawTop < h - 1 && isRowBlank(rawTop)) rawTop += 1;

  // Página toda em branco: não colapsar
  if (rawTop >= h - 1) {
    return { ...fullBox, reason: 'sem corte' };
  }

  let rawBottom = 0;
  while (rawBottom < h - 1 - rawTop && isRowBlank(h - 1 - rawBottom)) rawBottom += 1;

  let rawLeft = 0;
  while (rawLeft < w - 1 && isColBlank(rawLeft)) rawLeft += 1;

  let rawRight = 0;
  while (rawRight < w - 1 - rawLeft && isColBlank(w - 1 - rawRight)) rawRight += 1;

  // Se todos os lados encostam na borda (página sangrada) -> sem corte
  if (rawTop === 0 && rawBottom === 0 && rawLeft === 0 && rawRight === 0) {
    return { ...fullBox, reason: 'sem corte' };
  }

  const limitRatio = Math.max(0, Math.min(0.45, Number(maxTrimRatio) ?? 0.08));
  const maxTrimX = Math.floor(w * limitRatio);
  const maxTrimY = Math.floor(h * limitRatio);

  const safeMarginPct = Math.max(0, Math.min(5, Number(marginPct) || 0));
  const breathX = Math.round(w * (safeMarginPct / 100));
  const breathY = Math.round(h * (safeMarginPct / 100));

  const desiredTop = Math.max(0, rawTop - breathY);
  const desiredBottom = Math.max(0, rawBottom - breathY);
  const desiredLeft = Math.max(0, rawLeft - breathX);
  const desiredRight = Math.max(0, rawRight - breathX);

  const clampedByLimit =
    desiredTop > maxTrimY ||
    desiredBottom > maxTrimY ||
    desiredLeft > maxTrimX ||
    desiredRight > maxTrimX;

  const top = Math.min(desiredTop, maxTrimY);
  const bottom = Math.min(desiredBottom, maxTrimY);
  const left = Math.min(desiredLeft, maxTrimX);
  const right = Math.min(desiredRight, maxTrimX);

  const cropped = top > 0 || bottom > 0 || left > 0 || right > 0;
  if (!cropped) {
    return { ...fullBox, reason: 'sem corte' };
  }

  const outW = Math.max(8, w - left - right);
  const outH = Math.max(8, h - top - bottom);

  return {
    x: left,
    y: top,
    width: outW,
    height: outH,
    trims: { top, bottom, left, right },
    trimRatios: {
      top: top / h,
      bottom: bottom / h,
      left: left / w,
      right: right / w,
    },
    cropped: true,
    clampedByLimit,
    reason: clampedByLimit ? 'recorte limitado' : 'recorte aplicado',
  };
}

function medianOf(values = []) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Calcula a caixa de corte mediana de uma amostra de páginas (`cropMode: 'chapter-median'`),
 * mantendo o zoom estável entre páginas semelhantes sem cortar páginas sangradas.
 */
export function computeChapterMedianCropBox(boxes = []) {
  const valid = (Array.isArray(boxes) ? boxes : []).filter(
    (b) => b && b.cropped && b.trimRatios
  );
  if (valid.length === 0) {
    return {
      hasMedian: false,
      trimRatios: { top: 0, bottom: 0, left: 0, right: 0 },
      sampleCount: 0,
    };
  }
  return {
    hasMedian: true,
    trimRatios: {
      top: medianOf(valid.map((b) => b.trimRatios.top)),
      bottom: medianOf(valid.map((b) => b.trimRatios.bottom)),
      left: medianOf(valid.map((b) => b.trimRatios.left)),
      right: medianOf(valid.map((b) => b.trimRatios.right)),
    },
    sampleCount: valid.length,
  };
}

/**
 * Resolve o recorte final de uma página usando a mediana do capítulo quando `cropMode === 'chapter-median'`.
 * Páginas sangradas (`!pageBox.cropped`) são mantidas sem corte; páginas semelhantes recebem
 * exatamente a mediana do capítulo para evitar "pulos" de zoom.
 */
export function resolveCropBoxWithMedian(
  pageBox,
  medianInfo,
  width,
  height,
  { similarityTolerance = 0.025 } = {}
) {
  if (!pageBox || !pageBox.cropped || !medianInfo?.hasMedian) {
    return pageBox;
  }

  const pickSideRatio = (pageRatio, medRatio) => {
    if (pageRatio <= 0.002) return 0; // lado sangrado
    if (Math.abs(pageRatio - medRatio) <= similarityTolerance) {
      return medRatio;
    }
    return Math.min(pageRatio, medRatio);
  };

  const rTop = pickSideRatio(pageBox.trimRatios.top, medianInfo.trimRatios.top);
  const rBottom = pickSideRatio(pageBox.trimRatios.bottom, medianInfo.trimRatios.bottom);
  const rLeft = pickSideRatio(pageBox.trimRatios.left, medianInfo.trimRatios.left);
  const rRight = pickSideRatio(pageBox.trimRatios.right, medianInfo.trimRatios.right);

  const top = Math.round(rTop * height);
  const bottom = Math.round(rBottom * height);
  const left = Math.round(rLeft * width);
  const right = Math.round(rRight * width);
  const cropped = top > 0 || bottom > 0 || left > 0 || right > 0;

  if (!cropped) {
    return {
      x: 0,
      y: 0,
      width,
      height,
      trims: { top: 0, bottom: 0, left: 0, right: 0 },
      trimRatios: { top: 0, bottom: 0, left: 0, right: 0 },
      cropped: false,
      clampedByLimit: false,
      reason: 'sem corte',
    };
  }

  return {
    x: left,
    y: top,
    width: Math.max(8, width - left - right),
    height: Math.max(8, height - top - bottom),
    trims: { top, bottom, left, right },
    trimRatios: {
      top: top / height,
      bottom: bottom / height,
      left: left / width,
      right: right / width,
    },
    cropped: true,
    clampedByLimit: Boolean(pageBox.clampedByLimit),
    reason: 'mediana do capítulo',
  };
}

/**
 * Recorta um buffer de luminância segundo a caixa fornecida.
 */
export function cropLuminanceBuffer(lum, width, height, box) {
  if (!box || !box.cropped) {
    return { luminance: new Uint8ClampedArray(lum), width, height };
  }
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(box.x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(box.y)));
  const outW = Math.max(1, Math.min(width - x0, Math.floor(box.width)));
  const outH = Math.max(1, Math.min(height - y0, Math.floor(box.height)));

  const out = new Uint8ClampedArray(outW * outH);
  for (let y = 0; y < outH; y += 1) {
    const srcOff = (y0 + y) * width + x0;
    const dstOff = y * outW;
    out.set(lum.subarray(srcOff, srcOff + outW), dstOff);
  }
  return { luminance: out, width: outW, height: outH };
}

/**
 * Conveniência de auto-crop em uma única etapa (detecta caixa + aplica recorte + opcional mediana).
 */
export function autoCropMangaPage(lum, width, height, options = {}) {
  const detected = detectContentBoundingBox(lum, width, height, options);
  const effectiveBox =
    options.cropMode === 'chapter-median' && options.chapterMedian
      ? resolveCropBoxWithMedian(detected, options.chapterMedian, width, height)
      : detected;
  const croppedBuf = cropLuminanceBuffer(lum, width, height, effectiveBox);
  return {
    ...croppedBuf,
    box: effectiveBox,
  };
}

/**
 * Gira um buffer de luminância 90° no sentido horário (`width × height` -> `height × width`).
 */
export function rotateLuminance90CW(lum, width, height) {
  const outW = height;
  const outH = width;
  const out = new Uint8ClampedArray(outW * outH);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width;
    const dstX = height - 1 - y;
    for (let x = 0; x < width; x += 1) {
      out[x * outW + dstX] = lum[rowOff + x];
    }
  }
  return { luminance: out, width: outW, height: outH };
}

/**
 * Detecta página dupla (spread) em meio a capítulo retrato.
 */
export function isSpreadPage(
  width,
  height,
  {
    pageIndex = 0,
    aspectRatioThreshold = 1.15,
    skipFirstPage = true,
    keepPages = null,
  } = {}
) {
  if (!width || !height) return false;
  if (skipFirstPage && pageIndex === 0) return false;
  if (keepPages) {
    if (keepPages instanceof Set && keepPages.has(pageIndex)) return false;
    if (Array.isArray(keepPages) && keepPages.includes(pageIndex)) return false;
  }
  return width > height * aspectRatioThreshold;
}

/**
 * Trata páginas duplas conforme a estratégia configurada:
 * - `split-rtl`: direita primeiro, depois esquerda (mangá japonês)
 * - `split-ltr`: esquerda primeiro, depois direita (HQ ocidental)
 * - `rotate-90`: gira 90° sentido horário
 * - `keep`: mantém inteira
 */
export function processSpreadPage(
  lum,
  width,
  height,
  {
    pageIndex = 0,
    spreadMode = 'split-rtl',
    skipFirstPage = true,
    keepPages = null,
    aspectRatioThreshold = 1.15,
  } = {}
) {
  const spread = isSpreadPage(width, height, {
    pageIndex,
    aspectRatioThreshold,
    skipFirstPage,
    keepPages,
  });

  if (!spread || spreadMode === 'keep') {
    return {
      wasSpread: spread,
      action: spread ? 'keep' : 'single',
      pages: [{ luminance: lum, width, height, side: 'full' }],
    };
  }

  if (spreadMode === 'rotate-90') {
    const rotated = rotateLuminance90CW(lum, width, height);
    return {
      wasSpread: true,
      action: 'rotate-90',
      pages: [{ ...rotated, side: 'rotated-90' }],
    };
  }

  const leftW = Math.floor(width / 2);
  const rightW = width - leftW;
  const leftBuf = cropLuminanceBuffer(lum, width, height, {
    x: 0,
    y: 0,
    width: leftW,
    height,
    cropped: true,
  });
  const rightBuf = cropLuminanceBuffer(lum, width, height, {
    x: leftW,
    y: 0,
    width: rightW,
    height,
    cropped: true,
  });

  if (spreadMode === 'split-ltr') {
    return {
      wasSpread: true,
      action: 'split-ltr',
      pages: [
        { ...leftBuf, side: 'left' },
        { ...rightBuf, side: 'right' },
      ],
    };
  }

  // Padrão mangá japonês: direita primeiro, depois esquerda
  return {
    wasSpread: true,
    action: 'split-rtl',
    pages: [
      { ...rightBuf, side: 'right' },
      { ...leftBuf, side: 'left' },
    ],
  };
}

/**
 * Esticamento de histograma (auto-levels) com cortes configuráveis nas pontas (padrão 0,5%).
 * Preserva páginas uniformes/em branco sem gerar ruído.
 */
export function autoLevelsGray(lum, { lowClip = 0.005, highClip = 0.005 } = {}) {
  const out = new Uint8ClampedArray(lum.length);
  if (lum.length === 0) return out;

  const hist = new Uint32Array(256);
  for (let i = 0; i < lum.length; i += 1) hist[lum[i]] += 1;

  const total = lum.length;
  const lowTarget = Math.floor(total * Math.max(0, Math.min(0.1, Number(lowClip) || 0.005)));
  const highTarget = Math.floor(total * Math.max(0, Math.min(0.1, Number(highClip) || 0.005)));

  let acc = 0;
  let minVal = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc > lowTarget) {
      minVal = v;
      break;
    }
  }

  acc = 0;
  let maxVal = 255;
  for (let v = 255; v >= 0; v -= 1) {
    acc += hist[v];
    if (acc > highTarget) {
      maxVal = v;
      break;
    }
  }

  // Página quase uniforme (ex.: folha branca ou preta): não estourar
  if (maxVal - minVal < 24) {
    out.set(lum);
    return out;
  }

  const lut = new Uint8ClampedArray(256);
  const span = maxVal - minVal;
  for (let v = 0; v < 256; v += 1) {
    if (v <= minVal) lut[v] = 0;
    else if (v >= maxVal) lut[v] = 255;
    else lut[v] = clampByte(((v - minVal) / span) * 255);
  }

  for (let i = 0; i < lum.length; i += 1) {
    out[i] = lut[lum[i]];
  }
  return out;
}

/**
 * Clareia fundo de papel amarelado/acinzentado de scans para branco puro (`255`)
 * sem estourar os tons escuros e médios da arte.
 */
export function whitenPaperGray(
  lum,
  { paperPercentile = 0.9, minPaperLum = 185, preserveDarkBelow = 135 } = {}
) {
  const out = new Uint8ClampedArray(lum.length);
  if (lum.length === 0) return out;

  const hist = new Uint32Array(256);
  for (let i = 0; i < lum.length; i += 1) hist[lum[i]] += 1;

  const target = Math.floor(lum.length * Math.max(0.5, Math.min(0.99, Number(paperPercentile) || 0.9)));
  let acc = 0;
  let paperLum = 255;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= target) {
      paperLum = v;
      break;
    }
  }

  // Se o papel já é branco ou se a página é muito escura, preserva intacto
  if (paperLum >= 252 || paperLum < minPaperLum) {
    out.set(lum);
    return out;
  }

  const anchor = Math.max(64, Math.min(paperLum - 20, Math.floor(preserveDarkBelow)));
  const span = Math.max(1, paperLum - anchor);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v += 1) {
    if (v <= anchor) {
      lut[v] = v;
    } else if (v >= paperLum) {
      lut[v] = 255;
    } else {
      const t = (v - anchor) / span;
      lut[v] = clampByte(anchor + t * (255 - anchor));
    }
  }

  for (let i = 0; i < lum.length; i += 1) {
    out[i] = lut[lum[i]];
  }
  return out;
}

/**
 * Despeckle leve: remove pontos escuros isolados menores ou iguais a `maxSpeckleSize` pixels
 * cercados por fundo branco (ruído de scanner), preservando traços, texto e retículas.
 */
export function despeckleGray(
  lum,
  width,
  height,
  { maxSpeckleSize = 2, darkThreshold = 165, whiteThreshold = 230 } = {}
) {
  const out = new Uint8ClampedArray(lum);
  const maxSize = Math.max(1, Math.min(6, Math.floor(Number(maxSpeckleSize) || 2)));
  if (width < 3 || height < 3) return out;

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(maxSize + 4);

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const idx = y * width + x;
      if (visited[idx] || lum[idx] >= darkThreshold) continue;

      let head = 0;
      let tail = 0;
      queue[tail] = idx;
      tail += 1;
      visited[idx] = 1;
      let tooLarge = false;
      let surroundedByWhite = true;

      while (head < tail) {
        const cur = queue[head];
        head += 1;
        const cx = cur % width;
        const cy = (cur - cx) / width;

        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = cy + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = ny * width + nx;
            const nv = lum[nIdx];
            if (nv < darkThreshold) {
              if (!visited[nIdx]) {
                visited[nIdx] = 1;
                if (tail < maxSize) {
                  queue[tail] = nIdx;
                  tail += 1;
                } else {
                  tooLarge = true;
                }
              }
            } else if (nv < whiteThreshold) {
              surroundedByWhite = false;
            }
          }
        }
      }

      if (!tooLarge && surroundedByWhite && tail <= maxSize) {
        for (let k = 0; k < tail; k += 1) {
          out[queue[k]] = PURE_WHITE_LUM;
        }
      }
    }
  }
  return out;
}

/**
 * Aplica curva gamma + ancoragem de preto e branco (todos parametrizáveis).
 */
export function applyToneCurveGray(
  lum,
  { gamma = 1.0, blackPoint = 0, whitePoint = 255 } = {}
) {
  const g = Math.max(0.25, Math.min(4.0, Number(gamma) || 1.0));
  const bp = Math.max(0, Math.min(200, Math.floor(Number(blackPoint) || 0)));
  const wp = Math.max(bp + 16, Math.min(255, Math.floor(Number(whitePoint) ?? 255)));

  if (Math.abs(g - 1.0) < 0.001 && bp === 0 && wp === 255) {
    return new Uint8ClampedArray(lum);
  }

  const lut = new Uint8ClampedArray(256);
  const span = wp - bp;
  for (let v = 0; v < 256; v += 1) {
    if (v <= bp) {
      lut[v] = 0;
    } else if (v >= wp) {
      lut[v] = 255;
    } else {
      const norm = (v - bp) / span;
      lut[v] = clampByte(Math.pow(norm, g) * 255);
    }
  }

  const out = new Uint8ClampedArray(lum.length);
  for (let i = 0; i < lum.length; i += 1) {
    out[i] = lut[lum[i]];
  }
  return out;
}

/**
 * Redimensionamento em degraus 2× (stepped downsampling) + filtro anti-moiré leve
 * antes da reamostragem bilinear final.
 */
export function steppedDownsampleLuminance(
  src,
  srcW,
  srcH,
  dstW,
  dstH,
  { stepped = true, antiMoireStrength = 0.18 } = {}
) {
  let cur = src;
  let curW = Math.max(1, Math.floor(srcW));
  let curH = Math.max(1, Math.floor(srcH));
  const targetW = Math.max(1, Math.floor(dstW));
  const targetH = Math.max(1, Math.floor(dstH));

  if (curW === targetW && curH === targetH) {
    return new Uint8ClampedArray(cur);
  }

  // Degraus 2× com média de blocos 2×2 (reduz aliasing/moiré em retículas)
  if (stepped) {
    while (curW >= targetW * 2 && curH >= targetH * 2) {
      const nextW = Math.max(targetW, Math.floor(curW / 2));
      const nextH = Math.max(targetH, Math.floor(curH / 2));
      const next = new Uint8ClampedArray(nextW * nextH);
      for (let y = 0; y < nextH; y += 1) {
        const sy = Math.min(curH - 2, y * 2);
        const row0 = sy * curW;
        const row1 = (sy + 1) * curW;
        const dstRow = y * nextW;
        for (let x = 0; x < nextW; x += 1) {
          const sx = Math.min(curW - 2, x * 2);
          next[dstRow + x] =
            (cur[row0 + sx] + cur[row0 + sx + 1] + cur[row1 + sx] + cur[row1 + sx + 1] + 2) >> 2;
        }
      }
      cur = next;
      curW = nextW;
      curH = nextH;
    }
  }

  // Anti-moiré leve antes da escala final quando houver redução
  const moire = Math.max(0, Math.min(0.5, Number(antiMoireStrength) || 0));
  if (moire > 0.01 && (curW > targetW || curH > targetH) && curW >= 3 && curH >= 3) {
    const smoothed = new Uint8ClampedArray(curW * curH);
    const wCenter = 1 - moire;
    const wCross = moire / 4;
    for (let y = 0; y < curH; y += 1) {
      const ym = y > 0 ? y - 1 : 0;
      const yp = y < curH - 1 ? y + 1 : curH - 1;
      for (let x = 0; x < curW; x += 1) {
        const xm = x > 0 ? x - 1 : 0;
        const xp = x < curW - 1 ? x + 1 : curW - 1;
        const center = cur[y * curW + x];
        const neighbors =
          cur[ym * curW + x] + cur[yp * curW + x] + cur[y * curW + xm] + cur[y * curW + xp];
        smoothed[y * curW + x] = clampByte(center * wCenter + neighbors * wCross);
      }
    }
    cur = smoothed;
  }

  // Bilinear final
  const out = new Uint8ClampedArray(targetW * targetH);
  const scaleX = curW / targetW;
  const scaleY = curH / targetH;

  for (let y = 0; y < targetH; y += 1) {
    const fy = (y + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(curH - 1, Math.floor(fy)));
    const y1 = Math.min(curH - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, fy - y0));
    const row0 = y0 * curW;
    const row1 = y1 * curW;
    const dstRow = y * targetW;

    for (let x = 0; x < targetW; x += 1) {
      const fx = (x + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.min(curW - 1, Math.floor(fx)));
      const x1 = Math.min(curW - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, fx - x0));

      const v00 = cur[row0 + x0];
      const v10 = cur[row0 + x1];
      const v01 = cur[row1 + x0];
      const v11 = cur[row1 + x1];

      const top = v00 + (v10 - v00) * wx;
      const bot = v01 + (v11 - v01) * wx;
      out[dstRow + x] = clampByte(top + (bot - top) * wy);
    }
  }
  return out;
}

/**
 * Máscara de nitidez sutil (unsharp mask 3×3) com limiar para preservar retículas sem ruído.
 */
export function applyUnsharpMaskLuminance(lum, width, height, { amount = 0.25, threshold = 4 } = {}) {
  const amt = Math.max(0, Math.min(1.5, Number(amount) || 0));
  if (amt <= 0.01 || width < 3 || height < 3) {
    return new Uint8ClampedArray(lum);
  }
  const out = new Uint8ClampedArray(lum.length);
  for (let y = 0; y < height; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;
      const idx = y * width + x;
      const c = lum[idx];
      const blur =
        (lum[ym * width + xm] +
          2 * lum[ym * width + x] +
          lum[ym * width + xp] +
          2 * lum[y * width + xm] +
          4 * c +
          2 * lum[y * width + xp] +
          lum[yp * width + xm] +
          2 * lum[yp * width + x] +
          lum[yp * width + xp]) /
        16;
      const diff = c - blur;
      out[idx] = Math.abs(diff) >= threshold ? clampByte(c + diff * amt) : c;
    }
  }
  return out;
}

// Matriz Bayer 4×4 normalizada em [-0.5, +0.5]
const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

/**
 * Quantização de luminância para `2`, `4` ou `16` tons com opção de dithering:
 * - `'none'`: limiar direto (ideal para mangá P&B com screentones).
 * - `'bayer-4x4'`: dithering ordenado Bayer 4×4 (ideal para capas/ilustrações coloridas).
 * - `'floyd-steinberg'`: difusão de erro serpentina (exclusivo para tela de descanso).
 */
export function quantizeLuminance(
  lum,
  width,
  height,
  { levels = 16, dither = 'none' } = {}
) {
  const safeLevels = levels === 2 || levels === 4 || levels === 16 ? levels : Math.max(2, Math.min(256, Math.round(Number(levels) || 16)));
  const step = 255 / (safeLevels - 1);
  const out = new Uint8ClampedArray(lum.length);

  if (dither === 'floyd-steinberg') {
    const work = new Float32Array(lum.length);
    for (let i = 0; i < lum.length; i += 1) work[i] = lum[i];

    for (let y = 0; y < height; y += 1) {
      const leftToRight = y % 2 === 0;
      const startX = leftToRight ? 0 : width - 1;
      const endX = leftToRight ? width : -1;
      const dir = leftToRight ? 1 : -1;

      for (let x = startX; x !== endX; x += dir) {
        const idx = y * width + x;
        const oldVal = Math.max(0, Math.min(255, work[idx]));
        const q = Math.round(oldVal / step) * step;
        const clampedQ = clampByte(q);
        out[idx] = clampedQ;
        const err = oldVal - clampedQ;

        const nx = x + dir;
        if (nx >= 0 && nx < width) {
          work[idx + dir] += err * (7 / 16);
        }
        if (y + 1 < height) {
          const nextRow = (y + 1) * width;
          const bx = x - dir;
          if (bx >= 0 && bx < width) work[nextRow + bx] += err * (3 / 16);
          work[nextRow + x] += err * (5 / 16);
          if (nx >= 0 && nx < width) work[nextRow + nx] += err * (1 / 16);
        }
      }
    }
    return out;
  }

  if (dither === 'bayer-4x4') {
    for (let y = 0; y < height; y += 1) {
      const rowOff = y * width;
      const by = (y & 3) * 4;
      for (let x = 0; x < width; x += 1) {
        const thresholdOffset = (BAYER_4X4[by + (x & 3)] / 16 - 0.5) * step;
        const adjusted = Math.max(0, Math.min(255, lum[rowOff + x] + thresholdOffset));
        out[rowOff + x] = clampByte(Math.round(adjusted / step) * step);
      }
    }
    return out;
  }

  // Sem dithering
  for (let i = 0; i < lum.length; i += 1) {
    out[i] = clampByte(Math.round(lum[i] / step) * step);
  }
  return out;
}

/**
 * Modo nanquim (alto contraste com limiar adaptativo local via imagem integral + 4 tons).
 */
export function applyNanquimMode(
  lum,
  width,
  height,
  { levels = 4, blockRadius = 8, bias = 8, dither = 'bayer-4x4' } = {}
) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const r = Math.max(2, Math.min(32, Math.floor(Number(blockRadius) || 8)));

  // Imagem integral para média local O(1) por pixel
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let rowSum = 0;
    const srcRow = y * w;
    const prevIntRow = y * (w + 1);
    const curIntRow = (y + 1) * (w + 1);
    for (let x = 0; x < w; x += 1) {
      rowSum += lum[srcRow + x];
      integral[curIntRow + x + 1] = integral[prevIntRow + x + 1] + rowSum;
    }
  }

  const boosted = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (w + 1) + (x1 + 1)] -
        integral[y0 * (w + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (w + 1) + x0] +
        integral[y0 * (w + 1) + x0];
      const localMean = sum / area;
      const px = lum[y * w + x];
      const delta = px - (localMean - bias);
      // Mistura contraste global com realce adaptativo local para aspecto nanquim
      const inkVal = delta < -22 ? 0 : delta > 18 ? 255 : clampByte(px * 0.55 + (128 + delta * 3.2) * 0.45);
      boosted[y * w + x] = inkVal;
    }
  }

  return quantizeLuminance(boosted, w, h, { levels, dither });
}

/**
 * Detecta se a imagem é uma tira vertical longa (webtoon): `height > 2.8 * width`.
 */
export function isWebtoonStrip(width, height, { aspectThreshold = 2.8 } = {}) {
  if (!width || !height) return false;
  return height > width * aspectThreshold;
}

/**
 * Fatia uma tira vertical (webtoon) em páginas na proporção do perfil alvo:
 * - Busca a linha de gutter branco mais próxima do ponto de corte ideal.
 * - Se não houver gutter limpo na janela, escolhe a linha de menor densidade de tinta
 *   e aplica sobreposição de 4% (`overlapRatio = 0.04`) sem cortar no meio de tinta densa.
 */
export function sliceWebtoonLuminance(
  lum,
  width,
  height,
  {
    profileId = 'kindle-2024',
    aspectThreshold = 2.8,
    gutterWhiteThreshold = 240,
    gutterMinWhiteRatio = 0.985,
    overlapRatio = 0.04,
  } = {}
) {
  const profile = resolveDisplayProfile(profileId);
  if (!isWebtoonStrip(width, height, { aspectThreshold })) {
    return [{ y: 0, height, width, cutMode: 'single', luminance: lum }];
  }

  const idealHeight = Math.max(
    64,
    Math.round(width * (profile.height / profile.width))
  );
  const overlapPx = Math.max(4, Math.round(idealHeight * Math.max(0.01, Math.min(0.15, overlapRatio))));

  // Pré-calcula densidade de tinta (fração de pixels < gutterWhiteThreshold) por linha
  const rowInkRatio = new Float32Array(height);
  for (let y = 0; y < height; y += 1) {
    let ink = 0;
    const off = y * width;
    for (let x = 0; x < width; x += 1) {
      if (lum[off + x] < gutterWhiteThreshold) ink += 1;
    }
    rowInkRatio[y] = ink / width;
  }

  const maxInkForGutter = 1 - gutterMinWhiteRatio;
  const slices = [];
  let cursorY = 0;

  while (cursorY < height) {
    const remaining = height - cursorY;
    if (remaining <= Math.round(idealHeight * 1.15)) {
      const sliceBuf = cropLuminanceBuffer(lum, width, height, {
        x: 0,
        y: cursorY,
        width,
        height: remaining,
        cropped: true,
      });
      slices.push({
        y: cursorY,
        height: remaining,
        width,
        cutMode: slices.length === 0 ? 'single' : 'tail',
        luminance: sliceBuf.luminance,
      });
      break;
    }

    const idealCut = cursorY + idealHeight;
    const minSearch = Math.max(cursorY + Math.round(idealHeight * 0.55), idealCut - Math.round(idealHeight * 0.28));
    const maxSearch = Math.min(height - 16, idealCut + Math.round(idealHeight * 0.14));

    // Procura faixas contínuas de gutter branco na janela e escolhe o centro mais próximo de idealCut
    let bestGutterY = -1;
    let bestGutterDist = Infinity;
    let runStart = -1;

    for (let y = minSearch; y <= maxSearch; y += 1) {
      if (rowInkRatio[y] <= maxInkForGutter) {
        if (runStart === -1) runStart = y;
      } else if (runStart !== -1) {
        const center = Math.floor((runStart + y - 1) / 2);
        const dist = Math.abs(center - idealCut);
        if (dist < bestGutterDist) {
          bestGutterDist = dist;
          bestGutterY = center;
        }
        runStart = -1;
      }
    }
    if (runStart !== -1) {
      const center = Math.floor((runStart + maxSearch) / 2);
      const dist = Math.abs(center - idealCut);
      if (dist < bestGutterDist) {
        bestGutterDist = dist;
        bestGutterY = center;
      }
    }

    let cutY = idealCut;
    let cutMode = 'gutter';
    let nextCursorY = idealCut;

    if (bestGutterY !== -1) {
      cutY = bestGutterY;
      cutMode = 'gutter';
      nextCursorY = bestGutterY;
    } else {
      // Sem gutter branco: procura linha com menor densidade de tinta perto de idealCut e aplica 4% de sobreposição
      let lowestInk = Infinity;
      let safestY = idealCut;
      const fineStart = Math.max(minSearch, idealCut - Math.round(idealHeight * 0.12));
      const fineEnd = Math.min(maxSearch, idealCut + Math.round(idealHeight * 0.08));
      for (let y = fineStart; y <= fineEnd; y += 1) {
        const score = rowInkRatio[y] + Math.abs(y - idealCut) / (idealHeight * 20);
        if (score < lowestInk) {
          lowestInk = score;
          safestY = y;
        }
      }
      cutY = safestY;
      cutMode = 'overlap';
      nextCursorY = Math.max(cursorY + Math.round(idealHeight * 0.5), cutY - overlapPx);
    }

    const sliceH = Math.max(16, cutY - cursorY);
    const sliceBuf = cropLuminanceBuffer(lum, width, height, {
      x: 0,
      y: cursorY,
      width,
      height: sliceH,
      cropped: true,
    });
    slices.push({
      y: cursorY,
      height: sliceH,
      width,
      cutMode,
      luminance: sliceBuf.luminance,
    });
    cursorY = Math.max(cursorY + 16, nextCursorY);
  }

  return slices;
}

/**
 * Verifica se uma página está em branco (>= 99,5% dos pixels com luminância > 245).
 */
export function isBlankPageLuminance(
  lum,
  { whiteLuminanceThreshold = 245, minWhiteRatio = 0.995 } = {}
) {
  if (!lum || lum.length === 0) return true;
  let bright = 0;
  for (let i = 0; i < lum.length; i += 1) {
    if (lum[i] > whiteLuminanceThreshold) bright += 1;
  }
  return bright / lum.length >= minWhiteRatio;
}

/**
 * Calcula dHash de 64 bits (grade 9 × 8) em string hexadecimal de 16 caracteres.
 */
export function computeDHash64(lum, width, height) {
  const small = steppedDownsampleLuminance(lum, width, height, 9, 8, {
    stepped: true,
    antiMoireStrength: 0,
  });
  let bits = 0n;
  for (let y = 0; y < 8; y += 1) {
    const off = y * 9;
    for (let x = 0; x < 8; x += 1) {
      bits <<= 1n;
      if (small[off + x] > small[off + x + 1]) {
        bits |= 1n;
      }
    }
  }
  return bits.toString(16).padStart(16, '0');
}

/**
 * Distância de Hamming entre dois dHashes hexadecimais de 64 bits.
 */
export function hammingDistance64(hashA, hashB) {
  const a = BigInt(`0x${String(hashA || '0').padStart(16, '0')}`);
  const b = BigInt(`0x${String(hashB || '0').padStart(16, '0')}`);
  let xor = a ^ b;
  let count = 0;
  while (xor > 0n) {
    count += Number(xor & 1n);
    xor >>= 1n;
  }
  return count;
}

/**
 * Analisa uma sequência de páginas para apontar páginas em branco e duplicadas (dHash <= 2).
 * Não apaga nada sozinha — devolve os índices para relatório e opção explícita de remoção.
 */
export function detectBlankAndDuplicatePages(
  pages = [],
  { whiteLuminanceThreshold = 245, minWhiteRatio = 0.995, maxDuplicateDistance = 2 } = {}
) {
  const blankIndices = [];
  const duplicatePairs = [];
  const seenHashes = [];

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (!page?.luminance) continue;

    if (isBlankPageLuminance(page.luminance, { whiteLuminanceThreshold, minWhiteRatio })) {
      blankIndices.push(i);
      continue;
    }

    const hash = computeDHash64(page.luminance, page.width, page.height);
    let matchedPrev = null;
    for (const prev of seenHashes) {
      const dist = hammingDistance64(hash, prev.hash);
      if (dist <= maxDuplicateDistance) {
        matchedPrev = { index: i, duplicateOf: prev.index, distance: dist };
        break;
      }
    }
    if (matchedPrev) {
      duplicatePairs.push(matchedPrev);
    } else {
      seenHashes.push({ index: i, hash });
    }
  }

  const flaggedSet = new Set([
    ...blankIndices,
    ...duplicatePairs.map((p) => p.index),
  ]);

  return {
    blankIndices,
    duplicatePairs,
    flaggedIndices: Array.from(flaggedSet).sort((a, b) => a - b),
  };
}

/**
 * Compõe um buffer de luminância em um canvas destino (`targetW × targetH`) com fundo branco puro `#FFFFFF`.
 */
function placeCenteredOnCanvas(
  srcLum,
  srcW,
  srcH,
  targetW,
  targetH,
  { stepped = true, antiMoireStrength = 0.18, unsharpAmount = 0.25 } = {}
) {
  const scale = Math.min(targetW / srcW, targetH / srcH);
  const drawW = Math.max(1, Math.min(targetW, Math.round(srcW * scale)));
  const drawH = Math.max(1, Math.min(targetH, Math.round(srcH * scale)));

  let resized = steppedDownsampleLuminance(srcLum, srcW, srcH, drawW, drawH, {
    stepped,
    antiMoireStrength,
  });
  if (unsharpAmount > 0.01) {
    resized = applyUnsharpMaskLuminance(resized, drawW, drawH, { amount: unsharpAmount });
  }

  const canvas = new Uint8ClampedArray(targetW * targetH);
  canvas.fill(PURE_WHITE_LUM);

  const offsetX = Math.floor((targetW - drawW) / 2);
  const offsetY = Math.floor((targetH - drawH) / 2);

  for (let y = 0; y < drawH; y += 1) {
    const srcOff = y * drawW;
    const dstOff = (offsetY + y) * targetW + offsetX;
    canvas.set(resized.subarray(srcOff, srcOff + drawW), dstOff);
  }

  return {
    luminance: canvas,
    width: targetW,
    height: targetH,
    drawWidth: drawW,
    drawHeight: drawH,
    offsetX,
    offsetY,
    scale,
  };
}

/**
 * Enquadra uma página em um perfil E-ink segundo `fitStrategy`:
 * - `fit-contain`: 100% da área útil, fundo `#FFFFFF`, sem barras cinzas.
 * - `smart-fill-height`: auto-crop lateral adicional para ampliar a arte útil preservando balões.
 * - `split-rotate-2x` (somente motor, perfil Xteink): fatia metade superior e inferior com
 *   12% de sobreposição, gira cada metade 90° e encaixa em 480 × 800 (ganho real de escala
 *   ~1,25× sobre `fit-contain` numa página 1:1,42 — nunca prometer "2×").
 * - `landscape-rotate-90` (somente motor, perfil Xteink): gira 90° em 800 × 480 (sem ganho de escala).
 */
export function frameLuminanceForProfile(
  srcLum,
  srcW,
  srcH,
  {
    profileId = 'kindle-2024',
    fitStrategy = 'fit-contain',
    stepped = true,
    antiMoireStrength = null,
    unsharpAmount = null,
    overlapRatio = 0.12,
  } = {}
) {
  const profile = resolveDisplayProfile(profileId);
  const moire = antiMoireStrength ?? profile.antiMoireStrength;
  const unsharp = unsharpAmount ?? profile.unsharpAmount;
  const containScale = Math.min(profile.width / srcW, profile.height / srcH);

  // Estratégias exclusivas do motor Xteink (sem exposição na UI do Xteink)
  if (fitStrategy === 'split-rotate-2x' && profile.id === 'xteink-x4-pro') {
    const safeOverlap = Math.max(0.05, Math.min(0.25, Number(overlapRatio) || 0.12));
    // Metade superior: 0 .. (0.5 + safeOverlap/2)*H; Metade inferior: (0.5 - safeOverlap/2)*H .. H
    // Sobreposição exata entre as duas metades = safeOverlap * H (12% da altura da página)
    const halfH = Math.min(srcH, Math.round(srcH * (0.5 + safeOverlap / 2)));
    const bottomStartY = Math.max(0, srcH - halfH);
    const actualOverlapRatio = Math.max(0, (halfH - bottomStartY) / srcH);

    const topSlice = cropLuminanceBuffer(srcLum, srcW, srcH, {
      x: 0,
      y: 0,
      width: srcW,
      height: halfH,
      cropped: true,
    });
    const botSlice = cropLuminanceBuffer(srcLum, srcW, srcH, {
      x: 0,
      y: bottomStartY,
      width: srcW,
      height: srcH - bottomStartY,
      cropped: true,
    });

    const rotTop = rotateLuminance90CW(topSlice.luminance, topSlice.width, topSlice.height);
    const rotBot = rotateLuminance90CW(botSlice.luminance, botSlice.width, botSlice.height);

    const frameTop = placeCenteredOnCanvas(
      rotTop.luminance,
      rotTop.width,
      rotTop.height,
      profile.width,
      profile.height,
      { stepped, antiMoireStrength: moire, unsharpAmount: unsharp }
    );
    const frameBot = placeCenteredOnCanvas(
      rotBot.luminance,
      rotBot.width,
      rotBot.height,
      profile.width,
      profile.height,
      { stepped, antiMoireStrength: moire, unsharpAmount: unsharp }
    );

    const scaleGain = containScale > 0 ? frameTop.scale / containScale : 1;
    return {
      strategy: 'split-rotate-2x',
      overlapRatio: actualOverlapRatio,
      scaleGain,
      frames: [
        { ...frameTop, part: 'top', scaleGain },
        { ...frameBot, part: 'bottom', scaleGain },
      ],
    };
  }

  if (fitStrategy === 'landscape-rotate-90' && profile.id === 'xteink-x4-pro') {
    const rot = rotateLuminance90CW(srcLum, srcW, srcH);
    // Tela em paisagem 800 × 480 (documentado como sem ganho de escala sobre fit-contain)
    const frame = placeCenteredOnCanvas(
      rot.luminance,
      rot.width,
      rot.height,
      profile.height,
      profile.width,
      { stepped, antiMoireStrength: moire, unsharpAmount: unsharp }
    );
    const scaleGain = containScale > 0 ? frame.scale / containScale : 1;
    return {
      strategy: 'landscape-rotate-90',
      scaleGain,
      frames: [{ ...frame, part: 'landscape', scaleGain }],
    };
  }

  // smart-fill-height: tenta recorte lateral adicional conservador nas margens brancas
  let workLum = srcLum;
  let workW = srcW;
  let workH = srcH;
  if (fitStrategy === 'smart-fill-height') {
    const tightBox = detectContentBoundingBox(srcLum, srcW, srcH, {
      maxTrimRatio: 0.14,
      marginPct: 0,
      dustToleranceRatio: 0.005,
    });
    if (tightBox.cropped && (tightBox.trims.left > 0 || tightBox.trims.right > 0)) {
      // Aplica somente recorte lateral preservando topo/base para não cortar balões
      const lateralBox = {
        x: tightBox.trims.left,
        y: 0,
        width: Math.max(16, srcW - tightBox.trims.left - tightBox.trims.right),
        height: srcH,
        cropped: true,
      };
      const trimmed = cropLuminanceBuffer(srcLum, srcW, srcH, lateralBox);
      workLum = trimmed.luminance;
      workW = trimmed.width;
      workH = trimmed.height;
    }
  }

  const placed = placeCenteredOnCanvas(
    workLum,
    workW,
    workH,
    profile.width,
    profile.height,
    { stepped, antiMoireStrength: moire, unsharpAmount: unsharp }
  );
  const scaleGain = containScale > 0 ? placed.scale / containScale : 1;
  return {
    strategy: fitStrategy === 'smart-fill-height' ? 'smart-fill-height' : 'fit-contain',
    scaleGain,
    frames: [{ ...placed, part: 'full', scaleGain }],
  };
}

/**
 * Pipeline completo sobre uma página em luminância (puro, testável em Node):
 * spread -> webtoon -> auto-crop -> limpeza -> enquadramento -> curva -> quantização/dithering.
 */
export function processPageLuminancePipeline(
  lum,
  width,
  height,
  options = {}
) {
  const profile = resolveDisplayProfile(options.profileId || 'kindle-2024');
  const preset = options.presetId ? resolveMangaPreset(options.presetId) : null;

  const cfg = {
    cropEnabled: options.cropEnabled ?? true,
    cropMode: options.cropMode ?? preset?.cropMode ?? profile.defaultCropMode,
    cropMarginPct: options.cropMarginPct ?? preset?.cropMarginPct ?? 1,
    maxTrimRatio: options.maxTrimRatio ?? preset?.maxTrimRatio ?? 0.08,
    chapterMedian: options.chapterMedian ?? null,
    spreadMode: options.spreadMode ?? preset?.spreadMode ?? 'split-rtl',
    skipFirstPage: options.skipFirstPage ?? preset?.skipFirstPage ?? true,
    keepPages: options.keepPages ?? null,
    pageIndex: options.pageIndex ?? 0,
    webtoonSlice: options.webtoonSlice ?? preset?.webtoonSlice ?? false,
    autoLevels: options.autoLevels ?? preset?.autoLevels ?? false,
    whitenPaper: options.whitenPaper ?? preset?.whitenPaper ?? false,
    despeckle: options.despeckle ?? preset?.despeckle ?? false,
    despeckleMaxSize: options.despeckleMaxSize ?? preset?.despeckleMaxSize ?? 2,
    fitStrategy: options.fitStrategy ?? preset?.fitStrategy ?? profile.defaultFitStrategy,
    grayLevels: options.grayLevels ?? (profile.id === 'xteink-x4-pro' ? profile.grayLevels : preset?.grayLevels ?? profile.grayLevels),
    dither: options.dither ?? preset?.dither ?? profile.dither,
    unsharpAmount: options.unsharpAmount ?? preset?.unsharpAmount ?? profile.unsharpAmount,
    gamma: options.gamma ?? (profile.id === 'xteink-x4-pro' ? profile.gamma : preset?.gamma ?? profile.gamma),
    blackPoint: options.blackPoint ?? (profile.id === 'xteink-x4-pro' ? profile.blackPoint : preset?.blackPoint ?? profile.blackPoint),
    whitePoint: options.whitePoint ?? (profile.id === 'xteink-x4-pro' ? profile.whitePoint : preset?.whitePoint ?? profile.whitePoint),
  };

  // 1. Spreads
  const spreadResult = processSpreadPage(lum, width, height, {
    pageIndex: cfg.pageIndex,
    spreadMode: cfg.spreadMode,
    skipFirstPage: cfg.skipFirstPage,
    keepPages: cfg.keepPages,
  });

  const outputPages = [];
  let croppedCount = 0;
  let webtoonSlicesCount = 0;

  for (const subPage of spreadResult.pages) {
    // 2. Webtoon slicing (se ativo e tira vertical > 2.8x)
    const segments = cfg.webtoonSlice
      ? sliceWebtoonLuminance(subPage.luminance, subPage.width, subPage.height, {
          profileId: profile.id,
        })
      : [{ y: 0, width: subPage.width, height: subPage.height, cutMode: 'single', luminance: subPage.luminance }];

    if (segments.length > 1) {
      webtoonSlicesCount += segments.length;
    }

    for (const seg of segments) {
      // 3. Auto-crop
      let workLum = seg.luminance;
      let workW = seg.width;
      let workH = seg.height;
      let cropBox = null;

      if (cfg.cropEnabled) {
        const cropped = autoCropMangaPage(workLum, workW, workH, {
          cropMode: cfg.cropMode,
          cropMarginPct: cfg.cropMarginPct,
          maxTrimRatio: cfg.maxTrimRatio,
          chapterMedian: cfg.chapterMedian,
        });
        workLum = cropped.luminance;
        workW = cropped.width;
        workH = cropped.height;
        cropBox = cropped.box;
        if (cropBox.cropped) croppedCount += 1;
      }

      // 4. Limpeza de página
      if (cfg.autoLevels) {
        workLum = autoLevelsGray(workLum);
      }
      if (cfg.whitenPaper) {
        workLum = whitenPaperGray(workLum);
      }
      if (cfg.despeckle) {
        workLum = despeckleGray(workLum, workW, workH, {
          maxSpeckleSize: cfg.despeckleMaxSize,
        });
      }

      // 5. Enquadramento & downsampling em degraus + nitidez
      const framed = frameLuminanceForProfile(workLum, workW, workH, {
        profileId: profile.id,
        fitStrategy: cfg.fitStrategy,
        stepped: profile.steppedDownsample,
        antiMoireStrength: profile.antiMoireStrength,
        unsharpAmount: cfg.unsharpAmount,
      });

      for (const frame of framed.frames) {
        // 6. Curva de contraste + quantização / dithering
        const curved = applyToneCurveGray(frame.luminance, {
          gamma: cfg.gamma,
          blackPoint: cfg.blackPoint,
          whitePoint: cfg.whitePoint,
        });
        const quantized = quantizeLuminance(curved, frame.width, frame.height, {
          levels: cfg.grayLevels,
          dither: cfg.dither,
        });

        outputPages.push({
          luminance: quantized,
          width: frame.width,
          height: frame.height,
          scaleGain: frame.scaleGain,
          cropBox,
          side: subPage.side,
          cutMode: seg.cutMode,
        });
      }
    }
  }

  return {
    profileId: profile.id,
    wasSpread: spreadResult.wasSpread,
    spreadAction: spreadResult.action,
    croppedCount,
    webtoonSlicesCount,
    pages: outputPages,
  };
}

/**
 * Encoder BMP 24-bit próprio sem dependências (cabeçalho BITMAPFILEHEADER + BITMAPINFOHEADER,
 * bottom-up para compatibilidade máxima com firmwares embarcados como Xteink X4 Pro).
 * Aceita buffer de luminância (`w * h`) ou RGBA (`w * h * 4`).
 */
export function encodeBmp24(pixelBuffer, width, height) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const isRgba = pixelBuffer.length >= w * h * 4;
  const rowStride = Math.ceil((w * 3) / 4) * 4;
  const pixelDataSize = rowStride * h;
  const headerSize = 54;
  const fileSize = headerSize + pixelDataSize;

  const out = new Uint8Array(fileSize);
  const view = new DataView(out.buffer);

  // BITMAPFILEHEADER (14 bytes)
  out[0] = 0x42; // 'B'
  out[1] = 0x4d; // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint32(6, 0, true);
  view.setUint32(10, headerSize, true);

  // BITMAPINFOHEADER (40 bytes)
  view.setUint32(14, 40, true);
  view.setInt32(18, w, true);
  view.setInt32(22, h, true); // positivo = bottom-up
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 24, true); // 24 bits por pixel
  view.setUint32(30, 0, true); // BI_RGB sem compressão
  view.setUint32(34, pixelDataSize, true);
  view.setInt32(38, 2835, true); // ~72 DPI
  view.setInt32(42, 2835, true);
  view.setUint32(46, 0, true);
  view.setUint32(50, 0, true);

  // Dados de pixel (bottom-up, ordem BGR)
  for (let y = 0; y < h; y += 1) {
    const srcY = h - 1 - y;
    const dstRow = headerSize + y * rowStride;
    for (let x = 0; x < w; x += 1) {
      const dstOff = dstRow + x * 3;
      if (isRgba) {
        const srcOff = (srcY * w + x) * 4;
        out[dstOff] = pixelBuffer[srcOff + 2]; // B
        out[dstOff + 1] = pixelBuffer[srcOff + 1]; // G
        out[dstOff + 2] = pixelBuffer[srcOff]; // R
      } else {
        const v = pixelBuffer[srcY * w + x];
        out[dstOff] = v;
        out[dstOff + 1] = v;
        out[dstOff + 2] = v;
      }
    }
  }

  return out;
}

/**
 * Adaptador de navegador: decodifica Blob/Uint8Array (JPEG/PNG/WebP) para buffer de luminância,
 * liberando imediatamente bitmaps, objectURLs e canvas temporário.
 */
export async function decodeImageBytesToLuminance(input, mimeType = 'image/jpeg') {
  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') {
    throw new Error('Decodificação de imagem via Canvas requer ambiente de navegador.');
  }

  const blob =
    input instanceof Blob
      ? input
      : new Blob([input], { type: mimeType || 'image/jpeg' });

  let source = null;
  let objectUrl = null;
  let width = 0;
  let height = 0;
  let canvas = null;

  try {
    if (typeof createImageBitmap === 'function') {
      source = await createImageBitmap(blob);
      width = source.width;
      height = source.height;
    } else if (typeof Image !== 'undefined' && typeof URL !== 'undefined') {
      objectUrl = URL.createObjectURL(blob);
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Falha ao decodificar imagem.'));
        img.src = objectUrl;
      });
      width = source.naturalWidth;
      height = source.naturalHeight;
    }

    if (!source || width <= 0 || height <= 0) {
      throw new Error('Imagem inválida ou vazia.');
    }

    canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Contexto 2D indisponível.');

    ctx.fillStyle = PURE_WHITE_HEX;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);

    const imgData = ctx.getImageData(0, 0, width, height);
    const luminance = rgbaToLuminance(imgData.data, width, height);
    return { luminance, width, height };
  } finally {
    source?.close?.();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    if (objectUrl && typeof URL !== 'undefined') {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

/**
 * Adaptador de navegador: codifica luminância (`Uint8ClampedArray`) em Blob/Uint8Array
 * (JPEG baseline, PNG ou BMP 24-bit), liberando o canvas imediatamente após codificar.
 */
export async function encodeLuminanceToImage(
  lum,
  width,
  height,
  { format = 'image/jpeg', quality = 0.88 } = {}
) {
  const mime = String(format || 'image/jpeg').toLowerCase();
  if (mime === 'image/bmp' || mime === 'bmp') {
    const bytes = encodeBmp24(lum, width, height);
    const blob = typeof Blob !== 'undefined' ? new Blob([bytes], { type: 'image/bmp' }) : null;
    return { bytes, blob, mimeType: 'image/bmp', width, height };
  }

  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') {
    throw new Error('Codificação JPEG/PNG via Canvas requer ambiente de navegador.');
  }

  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Contexto 2D indisponível.');

    const rgba = luminanceToRgba(lum);
    const imgData =
      typeof ImageData !== 'undefined'
        ? new ImageData(rgba, width, height)
        : (() => {
            const d = ctx.createImageData(width, height);
            d.data.set(rgba);
            return d;
          })();
    ctx.putImageData(imgData, 0, 0);

    const outMime = mime === 'image/png' || mime === 'png' ? 'image/png' : 'image/jpeg';
    let blob = null;
    if (typeof canvas.convertToBlob === 'function') {
      blob = await canvas.convertToBlob({ type: outMime, quality });
    } else if (typeof canvas.toBlob === 'function') {
      blob = await new Promise((resolve) => canvas.toBlob(resolve, outMime, quality));
    }
    if (!blob) throw new Error('Falha ao codificar imagem de saída.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { bytes, blob, mimeType: outMime, width, height };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Avalia se uma imagem codificada excede o orçamento conservador de memória do perfil
 * (ex.: > 140 KB no Xteink X4 Pro).
 */
export function checkImageMemoryBudget(byteLength, profileId = 'xteink-x4-pro') {
  const profile = resolveDisplayProfile(profileId);
  const limitKb = Number(profile.maxImageKbWarning) || 0;
  const sizeKb = Math.round((Number(byteLength) || 0) / 1024);
  const exceedsBudget = limitKb > 0 && sizeKb > limitKb;
  return {
    sizeKb,
    limitKb,
    exceedsBudget,
    warning: exceedsBudget
      ? `Imagem com ${sizeKb} KB ultrapassa o alerta conservador de ${limitKb} KB para ${profile.shortLabel}.`
      : '',
  };
}
