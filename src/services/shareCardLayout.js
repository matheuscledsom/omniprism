/**
 * Motor de Layout Puro do Cartão Glass (OmniPrism — Parte 1).
 *
 * 100% puro (sem acesso a DOM ou Canvas), determinístico e testável em Node:
 * - Formatos: Story (1080×1920), Post (1080×1350) e 1:1 (1080×1080)
 * - Proporções de capa por mundo: Cinema/Séries/Leitura 2:3, Games 3:4, Música 1:1
 * - Segmentação por grafemas com Intl.Segmenter e fallback seguro (ZWJ, VS, marcas combinantes, bandeiras)
 * - Quebra de texto por palavras e por grafema com re-medição estrita de reticências
 * - Cálculo de recorte centralizado (cover) para qualquer proporção
 * - Cálculo adaptativo de véu WCAG 2.2 AA (>= 4.5:1 texto branco e >= 3:1 texto secundário 55%)
 * - Invariantes: nenhum texto fora do cartão; título reduz 46 -> 36 antes de truncar; altura <= 88% do canvas
 */

import { normalizeDomainId } from '../config/domainConfig.js';

export const GLASS_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, Inter, sans-serif';

export const GLASS_MAX_CANVAS_PIXELS = 2_500_000;
export const GLASS_PREVIEW_SCALE = 0.5;

export const GLASS_CARD_FORMATS = Object.freeze({
  story: Object.freeze({
    id: 'story',
    label: 'Story (1080×1920)',
    shortLabel: 'Story',
    width: 1080,
    height: 1920,
    aspectCss: '9 / 16',
  }),
  post: Object.freeze({
    id: 'post',
    label: 'Post (1080×1350)',
    shortLabel: 'Post',
    width: 1080,
    height: 1350,
    aspectCss: '4 / 5',
  }),
  square: Object.freeze({
    id: 'square',
    label: '1:1 (1080×1080)',
    shortLabel: '1:1',
    width: 1080,
    height: 1080,
    aspectCss: '1 / 1',
  }),
});

export const GLASS_CARD_METRICS = Object.freeze({
  canvasWidth: 1080,
  cardWidth: 810,
  cardX: 135,
  cardRadius: 54,
  cardPadding: 50,
  headerPillHeight: 50,
  headerPillRadius: 25,
  headerPillFontSize: 22,
  headerPillStarRadius: 11,
  headerPillPaddingX: 24,
  headerPillGap: 12,
  headerPillLabel: 'REVIEW OMNIPRISM',
  ratingPrefixLabel: 'Nota OmniPrism:',
  coverWidth: 246,
  coverRadius: 20,
  heroColumnGap: 34,
  titleFontSizes: Object.freeze([46, 44, 42, 40, 38, 36]),
  titleMaxLines: 2,
  titleLineHeightRatio: 1.16,
  subtitleFontSize: 30,
  subtitleMaxLines: 2,
  subtitleLineHeightRatio: 1.28,
  publicBadgeHeight: 42,
  publicBadgeFontSize: 22,
  ratingLabelFontSize: 34,
  ratingValueFontSize: 52,
  ratingStarRadius: 20,
  dividerHeight: 1,
  noteHeaderFontSize: 23,
  noteTextFontSize: 31,
  noteLineHeightRatio: 1.35,
  noteLineSteps: Object.freeze([6, 4, 3]),
  pillHeight: 51,
  pillFontSize: 24,
  pillGap: 12,
  tagPillHeight: 40,
  tagPillFontSize: 21,
  tagPillGap: 10,
  tagPillPadX: 18,
  motifWidth: 343,
  motifHeight: 43,
  footerFontSize: 20,
  maxCardHeightRatio: 0.88,
  veilWhiteAlpha: 0.08,
  veilDarkMaxAlpha: 0.82,
  veilTaintedFallbackAlpha: 0.55,
  borderWidth: 1.5,
});

export function normalizeGlassFormat(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'post') return 'post';
  if (clean === 'square' || clean === '1:1' || clean === 'quadrado') return 'square';
  return 'story';
}

export function getGlassFormatConfig(format = 'story') {
  return GLASS_CARD_FORMATS[normalizeGlassFormat(format)] || GLASS_CARD_FORMATS.story;
}

/**
 * Proporção da capa no cartão glass por mundo:
 * - Cinema/Séries e Leitura: 2:3
 * - Games: 3:4
 * - Música: 1:1
 */
export function resolveGlassCoverAspect(domain = 'cinema') {
  const clean = normalizeDomainId(domain);
  const w = GLASS_CARD_METRICS.coverWidth;
  if (clean === 'music') {
    return Object.freeze({ aspect: '1:1', ratio: 1, width: w, height: w });
  }
  if (clean === 'games') {
    return Object.freeze({
      aspect: '3:4',
      ratio: 3 / 4,
      width: w,
      height: Math.round((w * 4) / 3),
    });
  }
  return Object.freeze({
    aspect: '2:3',
    ratio: 2 / 3,
    width: w,
    height: Math.round((w * 3) / 2),
  });
}

/**
 * Garante que nenhum canvas ultrapasse o teto de 2,5 megapixels.
 */
export function clampCanvasDimensions(width, height, maxPixels = GLASS_MAX_CANVAS_PIXELS) {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const limit = Math.max(1, Math.floor(Number(maxPixels) || GLASS_MAX_CANVAS_PIXELS));
  const pixels = w * h;
  if (pixels <= limit) {
    return { width: w, height: h, scale: 1 };
  }
  const scale = Math.sqrt(limit / pixels);
  return {
    width: Math.max(1, Math.floor(w * scale)),
    height: Math.max(1, Math.floor(h * scale)),
    scale,
  };
}

/**
 * Matemática pura de recorte centralizado (object-fit: cover).
 * Retorna `null` se qualquer dimensão for <= 0 ou inválida (permite cair no próximo fundo).
 */
export function computeCoverCropRect(srcWidth, srcHeight, dstWidth, dstHeight) {
  const sw0 = Number(srcWidth);
  const sh0 = Number(srcHeight);
  const dw = Number(dstWidth);
  const dh = Number(dstHeight);
  if (
    !Number.isFinite(sw0) ||
    !Number.isFinite(sh0) ||
    !Number.isFinite(dw) ||
    !Number.isFinite(dh) ||
    sw0 <= 0 ||
    sh0 <= 0 ||
    dw <= 0 ||
    dh <= 0
  ) {
    return null;
  }

  const srcRatio = sw0 / sh0;
  const dstRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let sw = sw0;
  let sh = sh0;

  if (srcRatio > dstRatio) {
    sw = sh0 * dstRatio;
    sx = (sw0 - sw) / 2;
  } else if (srcRatio < dstRatio) {
    sh = sw0 / dstRatio;
    sy = (sh0 - sh) / 2;
  }

  return { sx, sy, sw, sh, dx: 0, dy: 0, dw, dh };
}

// Classificadores de code points para fallback de segmentação de grafemas sem Intl.Segmenter
const COMBINING_MARK_RE = /^\p{Mark}$/u;

function isRegionalIndicator(cp) {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
}

function isVariationSelector(cp) {
  return (
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

function isSkinToneModifier(cp) {
  return cp >= 0x1f3fb && cp <= 0x1f3ff;
}

function isTagChar(cp) {
  return cp >= 0xe0020 && cp <= 0xe007f;
}

function isExtendChar(ch, cp) {
  return (
    isVariationSelector(cp) ||
    isSkinToneModifier(cp) ||
    cp === 0x20e3 || // Combining Enclosing Keycap
    isTagChar(cp) ||
    COMBINING_MARK_RE.test(ch)
  );
}

/**
 * Segmenta string em grafemas preservando ZWJ, seletores de variação, modificadores de pele,
 * bandeiras (Regional Indicators) e marcas combinantes — mesmo sem Intl.Segmenter.
 */
export function segmentGraphemesSafe(raw, { forceFallback = false } = {}) {
  const str = String(raw ?? '');
  if (!str) return [];

  if (!forceFallback && typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });
    return Array.from(segmenter.segment(str), (entry) => entry.segment);
  }

  const cps = Array.from(str);
  const clusters = [];
  let i = 0;

  while (i < cps.length) {
    let cluster = cps[i];
    const firstCp = cluster.codePointAt(0);
    i += 1;

    // Par CRLF
    if (firstCp === 0x0d && i < cps.length && cps[i].codePointAt(0) === 0x0a) {
      cluster += cps[i];
      i += 1;
      clusters.push(cluster);
      continue;
    }

    // Par de indicadores regionais (bandeiras ISO, ex.: BR)
    if (isRegionalIndicator(firstCp) && i < cps.length) {
      const nextCp = cps[i].codePointAt(0);
      if (isRegionalIndicator(nextCp)) {
        cluster += cps[i];
        i += 1;
      }
    }

    // Estende com marcas combinantes, seletores de variação, tons de pele e sequências ZWJ
    while (i < cps.length) {
      const ch = cps[i];
      const cp = ch.codePointAt(0);

      if (isExtendChar(ch, cp)) {
        cluster += ch;
        i += 1;
        continue;
      }

      if (cp === 0x200d) {
        // ZWJ: consome o ZWJ e o próximo símbolo base (se houver)
        cluster += ch;
        i += 1;
        if (i < cps.length) {
          cluster += cps[i];
          i += 1;
        }
        continue;
      }

      break;
    }

    clusters.push(cluster);
  }

  return clusters;
}

/**
 * Quebra texto por palavras e, quando uma palavra excede `maxWidth`, divide por grafema.
 * Garante que todas as linhas respeitam `measureFn(line) <= maxWidth` (inclusive após reticências).
 */
export function wrapGraphemeText(
  measureFn,
  rawText,
  maxWidth,
  { maxLines = Infinity, ellipsis = '...', forceFallback = false } = {}
) {
  const clean = String(rawText ?? '').trim();
  if (!clean) return { lines: [], truncated: false };

  const safeMeasure =
    typeof measureFn === 'function'
      ? (s) => Math.max(0, Number(measureFn(s)) || 0)
      : (s) => segmentGraphemesSafe(s, { forceFallback }).length * 16;
  const safeMaxW = Math.max(1, Number(maxWidth) || 1);
  const safeMaxLines =
    Number.isFinite(maxLines) && maxLines > 0 ? Math.floor(maxLines) : Infinity;

  const fits = (candidate) => safeMeasure(candidate) <= safeMaxW;

  const splitTokenByGrapheme = (token) => {
    const graphemes = segmentGraphemesSafe(token, { forceFallback });
    const chunks = [];
    let current = '';
    for (const g of graphemes) {
      if (!current) {
        current = g;
        continue;
      }
      if (fits(current + g)) {
        current += g;
      } else {
        chunks.push(current);
        current = g;
      }
    }
    if (current) chunks.push(current);
    return chunks;
  };

  const paragraphs = clean
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((p) => p.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);

  const allLines = [];
  for (const para of paragraphs) {
    const words = para.split(' ').filter(Boolean);
    let current = '';

    for (const word of words) {
      if (!current) {
        if (fits(word)) {
          current = word;
        } else {
          const parts = splitTokenByGrapheme(word);
          for (let idx = 0; idx < parts.length - 1; idx += 1) {
            allLines.push(parts[idx]);
          }
          current = parts[parts.length - 1] || '';
        }
        continue;
      }

      const candidate = `${current} ${word}`;
      if (fits(candidate)) {
        current = candidate;
      } else {
        allLines.push(current);
        if (fits(word)) {
          current = word;
        } else {
          const parts = splitTokenByGrapheme(word);
          for (let idx = 0; idx < parts.length - 1; idx += 1) {
            allLines.push(parts[idx]);
          }
          current = parts[parts.length - 1] || '';
        }
      }
    }

    if (current) allLines.push(current);
  }

  if (allLines.length <= safeMaxLines) {
    return { lines: allLines, truncated: false };
  }

  const kept = allLines.slice(0, safeMaxLines);
  const lastIdx = kept.length - 1;
  const base = kept[lastIdx].replace(/[.,;:!?\s]+$/u, '');
  const baseGraphemes = segmentGraphemesSafe(base, { forceFallback });

  let truncatedLine = '';
  for (let len = baseGraphemes.length; len >= 0; len -= 1) {
    const prefix = baseGraphemes.slice(0, len).join('').trimEnd();
    const cand = prefix ? `${prefix}${ellipsis}` : ellipsis;
    if (fits(cand)) {
      truncatedLine = cand;
      break;
    }
  }
  if (!truncatedLine) {
    truncatedLine = fits(ellipsis)
      ? ellipsis
      : segmentGraphemesSafe(ellipsis, { forceFallback }).slice(0, 1).join('');
  }
  kept[lastIdx] = truncatedLine;
  return { lines: kept, truncated: true };
}

/**
 * Linearização sRGB e luminância relativa (WCAG 2.2).
 */
export function srgbChannelToLinear(channel255) {
  const c = Math.max(0, Math.min(255, Number(channel255) || 0)) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function computeWcagRelativeLuminance(r, g, b) {
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

export function computeWcagContrastRatio(lumA, lumB) {
  const a = Math.max(0, Math.min(1, Number(lumA) || 0));
  const b = Math.max(0, Math.min(1, Number(lumB) || 0));
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

const DARK_VEIL_RGB = Object.freeze([10, 12, 18]);

function compositeRgbOver(fgRgb, fgAlpha, bgRgb) {
  const a = Math.max(0, Math.min(1, fgAlpha));
  return [
    fgRgb[0] * a + bgRgb[0] * (1 - a),
    fgRgb[1] * a + bgRgb[1] * (1 - a),
    fgRgb[2] * a + bgRgb[2] * (1 - a),
  ];
}

/**
 * Avalia contraste efetivo do texto primário (#FFFFFF) e secundário (branco 55%)
 * sobre uma cor de fundo amostrada após aplicar véu branco ~8% + véu escuro `darkAlpha`.
 */
export function evaluateGlassContrastForRgb(
  bgRgb,
  darkAlpha,
  { whiteVeilAlpha = GLASS_CARD_METRICS.veilWhiteAlpha } = {}
) {
  const afterWhite = compositeRgbOver([255, 255, 255], whiteVeilAlpha, bgRgb);
  const surfaceRgb = compositeRgbOver(DARK_VEIL_RGB, darkAlpha, afterWhite);
  const surfaceLum = computeWcagRelativeLuminance(surfaceRgb[0], surfaceRgb[1], surfaceRgb[2]);

  const primaryContrast = computeWcagContrastRatio(1.0, surfaceLum);

  // Texto secundário: branco 55% composto sobre a superfície do vidro
  const secondaryRgb = compositeRgbOver([255, 255, 255], 0.55, surfaceRgb);
  const secondaryLum = computeWcagRelativeLuminance(
    secondaryRgb[0],
    secondaryRgb[1],
    secondaryRgb[2]
  );
  const secondaryContrast = computeWcagContrastRatio(secondaryLum, surfaceLum);

  return {
    surfaceRgb,
    surfaceLum,
    primaryContrast,
    secondaryContrast,
  };
}

/**
 * Acha o menor alpha do véu escuro (teto 0.82) que garante:
 * - contraste >= 4.5:1 para texto branco primário (#FFFFFF)
 * - contraste >= 3.0:1 para texto secundário (branco 55%)
 */
export function solveAdaptiveGlassVeilAlpha(
  rgbaPixels,
  {
    minPrimaryContrast = 4.5,
    minSecondaryContrast = 3.0,
    whiteVeilAlpha = GLASS_CARD_METRICS.veilWhiteAlpha,
    maxDarkAlpha = GLASS_CARD_METRICS.veilDarkMaxAlpha,
  } = {}
) {
  if (!rgbaPixels || rgbaPixels.length < 4) {
    const evalFallback = evaluateGlassContrastForRgb(
      [128, 128, 128],
      GLASS_CARD_METRICS.veilTaintedFallbackAlpha,
      { whiteVeilAlpha }
    );
    return {
      darkAlpha: GLASS_CARD_METRICS.veilTaintedFallbackAlpha,
      whiteVeilAlpha,
      sampledLuminance: 0.216,
      primaryContrast: evalFallback.primaryContrast,
      secondaryContrast: evalFallback.secondaryContrast,
      usedFallback: true,
    };
  }

  // Coleta luminâncias e RGBs da grade amostrada (24x24 = 576 pixels)
  const samples = [];
  let lumSum = 0;
  for (let i = 0; i + 3 < rgbaPixels.length; i += 4) {
    const r = rgbaPixels[i];
    const g = rgbaPixels[i + 1];
    const b = rgbaPixels[i + 2];
    const lum = computeWcagRelativeLuminance(r, g, b);
    lumSum += lum;
    samples.push({ r, g, b, lum });
  }

  if (samples.length === 0) {
    return {
      darkAlpha: GLASS_CARD_METRICS.veilTaintedFallbackAlpha,
      whiteVeilAlpha,
      sampledLuminance: 0.216,
      primaryContrast: 7,
      secondaryContrast: 3.5,
      usedFallback: true,
    };
  }

  samples.sort((a, b) => a.lum - b.lum);
  // Usa o percentil 85 (região clara representativa atrás do texto) para proteger legibilidade
  const p85 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.85))];
  const avgLum = lumSum / samples.length;
  const targetRgb = [p85.r, p85.g, p85.b];

  let chosenAlpha = maxDarkAlpha;
  let chosenEval = evaluateGlassContrastForRgb(targetRgb, maxDarkAlpha, { whiteVeilAlpha });

  // Busca em passos de 0.01 o MENOR alpha que satisfaz ambos os contrastes
  const maxSteps = Math.round(maxDarkAlpha * 100);
  for (let step = 0; step <= maxSteps; step += 1) {
    const alpha = step / 100;
    const ev = evaluateGlassContrastForRgb(targetRgb, alpha, { whiteVeilAlpha });
    if (ev.primaryContrast >= minPrimaryContrast && ev.secondaryContrast >= minSecondaryContrast) {
      chosenAlpha = alpha;
      chosenEval = ev;
      break;
    }
  }

  return {
    darkAlpha: Number(chosenAlpha.toFixed(2)),
    whiteVeilAlpha,
    sampledLuminance: Number(avgLum.toFixed(4)),
    representativeLuminance: Number(p85.lum.toFixed(4)),
    primaryContrast: Number(chosenEval.primaryContrast.toFixed(2)),
    secondaryContrast: Number(chosenEval.secondaryContrast.toFixed(2)),
    usedFallback: false,
  };
}

/**
 * Medidor fallback puro (usado quando nenhum `measureText` real de canvas é fornecido).
 * Considera caracteres CJK mais largos (~0.95em) e latinos (~0.56em).
 */
export function defaultPureMeasureText(text, fontSize = 32, weight = 400) {
  const graphemes = segmentGraphemesSafe(text);
  const weightBoost = Number(weight) >= 700 ? 1.06 : Number(weight) >= 600 ? 1.03 : 1;
  let width = 0;
  for (const g of graphemes) {
    const cp = g.codePointAt(0) || 0;
    if (g === ' ') {
      width += fontSize * 0.28;
    } else if (
      (cp >= 0x3000 && cp <= 0x9fff) ||
      (cp >= 0xac00 && cp <= 0xd7af) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      cp >= 0x1f000
    ) {
      width += fontSize * 0.96;
    } else if ('ilI1|.,:;\'!'.includes(g)) {
      width += fontSize * 0.34;
    } else if ('mwMW@#%&'.includes(g)) {
      width += fontSize * 0.84;
    } else {
      width += fontSize * 0.56 * weightBoost;
    }
  }
  return width;
}

/**
 * FASE 2 — LAYOUT PURO DO CARTÃO GLASS.
 * Recebe o modelo de dados + formato + função `measureText(text, { fontSize, fontWeight })` injetável.
 * Retorna todas as coordenadas e linhas já quebradas sem depender de Canvas/DOM.
 */
export function computeGlassCardLayout(
  model = {},
  { format = 'story', measureText = null, forceFallbackGraphemes = false } = {}
) {
  const fmt = getGlassFormatConfig(format);
  const M = GLASS_CARD_METRICS;
  const maxAllowedCardHeight = Math.floor(fmt.height * M.maxCardHeightRatio);
  const domain = normalizeDomainId(model?.domain || 'cinema');
  const coverAspect = resolveGlassCoverAspect(domain);

  const measure = (text, fontSize, fontWeight = 400) => {
    if (typeof measureText === 'function') {
      const val = measureText(String(text ?? ''), {
        fontSize,
        fontWeight,
        fontFamily: GLASS_FONT_STACK,
      });
      if (Number.isFinite(val) && val >= 0) return val;
    }
    return defaultPureMeasureText(text, fontSize, fontWeight);
  };

  const titleText = String(model?.title ?? '').trim() || 'Sem título';
  const subtitleText = String(model?.subtitle ?? '').trim();
  const noteText = String(model?.note ?? '').trim();
  const pillsInput = Array.isArray(model?.pills) ? model.pills.filter((p) => p && p.value) : [];
  const publicBadgeInput =
    model?.publicBadge &&
    typeof model.publicBadge === 'object' &&
    (model.publicBadge.formattedValue || model.publicBadge.value)
      ? model.publicBadge
      : null;
  const personalRatingInput =
    model?.personalRating &&
    typeof model.personalRating === 'object' &&
    model.personalRating.hasRating &&
    model.personalRating.formattedValue
      ? model.personalRating
      : null;
  const reactionTagsInput = Array.isArray(model?.reactionTags)
    ? model.reactionTags
        .filter((t) => t && String(t.label || '').trim())
        .slice(0, 3)
        .map((t) => ({
          id: String(t.id || t.label),
          label: String(t.label).trim(),
          tone: t.tone === 'positive' || t.tone === 'negative' ? t.tone : 'neutral',
        }))
    : [];
  const hasFooter = Boolean(model?.footer && (model.footer.brandText || model.footer.motif));

  // Sequência de compactação: primeiro reduz linhas da observação (6 -> 4 -> 3), depois espaçamentos
  const compactionPlans = [
    { level: 0, noteMaxLines: 6, padding: M.cardPadding, gapScale: 1.0, coverScale: 1.0 },
    { level: 1, noteMaxLines: 4, padding: M.cardPadding, gapScale: 1.0, coverScale: 1.0 },
    { level: 2, noteMaxLines: 3, padding: M.cardPadding, gapScale: 1.0, coverScale: 1.0 },
    { level: 3, noteMaxLines: 3, padding: 40, gapScale: 0.78, coverScale: 0.94 },
    { level: 4, noteMaxLines: 3, padding: 34, gapScale: 0.62, coverScale: 0.88 },
    { level: 5, noteMaxLines: 2, padding: 28, gapScale: 0.5, coverScale: 0.82 },
  ];

  let finalLayout = null;

  for (const plan of compactionPlans) {
    const pad = plan.padding;
    const innerWidth = M.cardWidth - pad * 2;
    const innerLeft = M.cardX + pad;

    const gHeaderToHero = Math.round(40 * plan.gapScale);
    const gHeroToDivider = Math.round(38 * plan.gapScale);
    const gSection = Math.round(30 * plan.gapScale);
    const gSmall = Math.round(14 * plan.gapScale);

    let y = pad;

    // 1. Cabeçalho: pílula centralizada "REVIEW OMNIPRISM" com logo vetorial do prisma (sem ícone de compartilhar)
    const pillTextW = measure(M.headerPillLabel, M.headerPillFontSize, 600);
    const logoBoxW = M.headerPillStarRadius * 2;
    const maxPillW = Math.max(200, innerWidth);
    const pillW = Math.min(
      maxPillW,
      Math.round(M.headerPillPaddingX * 2 + logoBoxW + M.headerPillGap + pillTextW)
    );
    const pillH = M.headerPillHeight;
    const pillX = M.cardX + Math.round((M.cardWidth - pillW) / 2);
    const headerPill = {
      x: pillX,
      y,
      width: pillW,
      height: pillH,
      radius: M.headerPillRadius,
      label: M.headerPillLabel,
      fontSize: M.headerPillFontSize,
      logoCx: pillX + M.headerPillPaddingX + M.headerPillStarRadius,
      logoCy: y + pillH / 2,
      logoSize: logoBoxW,
      starCx: pillX + M.headerPillPaddingX + M.headerPillStarRadius,
      starCy: y + pillH / 2,
      starRadius: M.headerPillStarRadius,
      textX: pillX + M.headerPillPaddingX + logoBoxW + M.headerPillGap,
      textY: y + pillH / 2,
    };

    y += pillH + gHeaderToHero;

    // 2. Bloco da Obra (Capa à esquerda + Título, Subtítulo, [Selo Público], Minha Nota à direita)
    const heroTopY = y;
    const coverW = Math.round(coverAspect.width * plan.coverScale);
    const coverH = Math.round(coverAspect.height * plan.coverScale);
    const colGap = Math.round(M.heroColumnGap * Math.max(0.8, plan.gapScale));
    const rightX = innerLeft + coverW + colGap;
    const rightW = Math.max(120, innerWidth - coverW - colGap);

    // Título: reduz de 46 até 36 antes de truncar (máx. 2 linhas)
    let chosenTitleSize = M.titleFontSizes[M.titleFontSizes.length - 1];
    let titleWrap = { lines: [], truncated: false };
    for (const candidateSize of M.titleFontSizes) {
      const res = wrapGraphemeText(
        (s) => measure(s, candidateSize, 700),
        titleText,
        rightW,
        { maxLines: M.titleMaxLines, forceFallback: forceFallbackGraphemes }
      );
      chosenTitleSize = candidateSize;
      titleWrap = res;
      if (!res.truncated) break;
    }
    const titleLineH = Math.round(chosenTitleSize * M.titleLineHeightRatio);
    const titleBlockH = titleWrap.lines.length * titleLineH;

    // Subtítulo (30px, branco 55%, máx. 2 linhas)
    let subtitleLines = [];
    let subtitleLineH = Math.round(M.subtitleFontSize * M.subtitleLineHeightRatio);
    let subtitleBlockH = 0;
    if (subtitleText) {
      const subWrap = wrapGraphemeText(
        (s) => measure(s, M.subtitleFontSize, 400),
        subtitleText,
        rightW,
        { maxLines: M.subtitleMaxLines, forceFallback: forceFallbackGraphemes }
      );
      subtitleLines = subWrap.lines;
      subtitleBlockH = subtitleLines.length * subtitleLineH;
    }

    // Slot opcional do Selo Público (Parte 2; ausente na Parte 1 -> 0px)
    const publicBadgeH = publicBadgeInput ? M.publicBadgeHeight : 0;

    // Bloco "Nota OmniPrism:" + estrela dourada + valor bold tabular-nums
    let ratingLayout = null;
    if (personalRatingInput) {
      const prefixLabel = M.ratingPrefixLabel || 'Nota OmniPrism:';
      const ratingStr = String(personalRatingInput.formattedValue).trim();
      let labelSize = M.ratingLabelFontSize;
      let valSize = M.ratingValueFontSize;
      let starR = M.ratingStarRadius;
      const gap1 = 12;
      const gap2 = 10;

      // Reduz suavemente até caber estritamente em rightW (invariante: nenhum texto fora do cartão)
      for (let shrink = 0; shrink < 10; shrink += 1) {
        const totalW =
          measure(prefixLabel, labelSize, 500) +
          gap1 +
          starR * 2 +
          gap2 +
          measure(ratingStr, valSize, 700);
        if (totalW <= rightW) break;
        const ratio = Math.max(0.75, (rightW - gap1 - gap2) / Math.max(1, totalW - gap1 - gap2));
        labelSize = Math.max(16, Math.floor(labelSize * ratio));
        valSize = Math.max(22, Math.floor(valSize * ratio));
        starR = Math.max(10, Math.floor(starR * ratio));
      }

      const prefixW = measure(prefixLabel, labelSize, 500);
      const valueW = measure(ratingStr, valSize, 700);
      const rowH = Math.max(Math.round(valSize * 1.1), Math.round(starR * 2 + 4));
      ratingLayout = {
        prefixLabel,
        labelFontSize: labelSize,
        valueText: ratingStr,
        valueFontSize: valSize,
        starRadius: starR,
        gapBeforeStar: gap1,
        gapAfterStar: gap2,
        prefixWidth: prefixW,
        valueWidth: valueW,
        height: rowH,
        maxWidth: rightW,
      };
    }

    // Empilha conteúdo da coluna direita e alinha verticalmente de forma equilibrada com a capa
    let rightContentH = titleBlockH;
    if (subtitleBlockH > 0) rightContentH += gSmall + subtitleBlockH;
    if (publicBadgeH > 0) rightContentH += Math.round(20 * plan.gapScale) + publicBadgeH;
    if (ratingLayout) rightContentH += Math.round(32 * plan.gapScale) + ratingLayout.height;

    const heroHeight = Math.max(coverH, rightContentH);
    const coverY = heroTopY + Math.round((heroHeight - coverH) / 2);
    let ry = heroTopY + Math.round((heroHeight - rightContentH) / 2);

    const titleRect = {
      x: rightX,
      y: ry,
      maxWidth: rightW,
      fontSize: chosenTitleSize,
      fontWeight: 700,
      lineHeight: titleLineH,
      height: titleBlockH,
      lines: titleWrap.lines,
      truncated: titleWrap.truncated,
    };
    ry += titleBlockH;

    let subtitleRect = null;
    if (subtitleLines.length > 0) {
      ry += gSmall;
      subtitleRect = {
        x: rightX,
        y: ry,
        maxWidth: rightW,
        fontSize: M.subtitleFontSize,
        fontWeight: 400,
        lineHeight: subtitleLineH,
        height: subtitleBlockH,
        lines: subtitleLines,
      };
      ry += subtitleBlockH;
    }

    let publicBadgeRect = null;
    if (publicBadgeInput) {
      ry += Math.round(20 * plan.gapScale);
      publicBadgeRect = {
        x: rightX,
        y: ry,
        maxWidth: rightW,
        height: publicBadgeH,
        badge: publicBadgeInput,
      };
      ry += publicBadgeH;
    }

    let personalRatingRect = null;
    if (ratingLayout) {
      ry += Math.round(32 * plan.gapScale);
      const centerY = ry + Math.round(ratingLayout.height / 2);
      personalRatingRect = {
        ...ratingLayout,
        x: rightX,
        y: ry,
        centerY,
        starCx: rightX + ratingLayout.prefixWidth + ratingLayout.gapBeforeStar + ratingLayout.starRadius,
        starCy: centerY,
        valueX:
          rightX +
          ratingLayout.prefixWidth +
          ratingLayout.gapBeforeStar +
          ratingLayout.starRadius * 2 +
          ratingLayout.gapAfterStar,
      };
      ry += ratingLayout.height;
    }

    const coverRect = {
      x: innerLeft,
      y: coverY,
      width: coverW,
      height: coverH,
      radius: M.coverRadius,
      aspect: coverAspect.aspect,
    };

    y = heroTopY + heroHeight + gHeroToDivider;

    // 3. Divisor horizontal 1px
    const dividerRect = {
      x: innerLeft,
      y,
      width: innerWidth,
      height: M.dividerHeight,
    };
    y += M.dividerHeight;

    // 4. Slot opcional de Observação (Parte 2; omitido quando vazio -> 0px)
    let noteLayout = null;
    if (noteText) {
      y += gSection;
      const noteHeaderH = Math.round(M.noteHeaderFontSize * 1.25);
      const noteLineH = Math.round(M.noteTextFontSize * M.noteLineHeightRatio);
      const noteWrap = wrapGraphemeText(
        (s) => measure(s, M.noteTextFontSize, 400),
        noteText,
        innerWidth,
        { maxLines: plan.noteMaxLines, forceFallback: forceFallbackGraphemes }
      );
      const noteLinesH = noteWrap.lines.length * noteLineH;
      noteLayout = {
        x: innerLeft,
        y,
        headerY: y,
        headerHeight: noteHeaderH,
        textY: y + noteHeaderH + Math.round(14 * plan.gapScale),
        maxWidth: innerWidth,
        fontSize: M.noteTextFontSize,
        lineHeight: noteLineH,
        maxLines: plan.noteMaxLines,
        lines: noteWrap.lines,
        truncated: noteWrap.truncated,
        height: noteHeaderH + Math.round(14 * plan.gapScale) + noteLinesH,
      };
      y += noteLayout.height;
    }

    // 4B. Slot opcional de Tags de Sentimento (até 3 tags escolhidas, logo abaixo da Observação)
    let tagsLayout = null;
    if (reactionTagsInput.length > 0) {
      y += Math.round((noteLayout ? 20 : gSection) * plan.gapScale);
      const tagRowGap = Math.round(10 * plan.gapScale);
      const tagH = M.tagPillHeight;
      const tagItems = [];
      let tx = innerLeft;
      let ty = y;

      for (const tag of reactionTagsInput) {
        const textW = measure(tag.label, M.tagPillFontSize, 600);
        const w = Math.min(innerWidth, Math.round(M.tagPillPadX * 2 + textW));
        if (tx > innerLeft && tx + w > innerLeft + innerWidth) {
          tx = innerLeft;
          ty += tagH + tagRowGap;
        }
        const availW = Math.max(40, w - M.tagPillPadX * 2);
        const wrappedTag = wrapGraphemeText(
          (s) => measure(s, M.tagPillFontSize, 600),
          tag.label,
          availW,
          { maxLines: 1, forceFallback: forceFallbackGraphemes }
        );
        tagItems.push({
          ...tag,
          label: wrappedTag.lines[0] || tag.label,
          x: tx,
          y: ty,
          width: w,
          height: tagH,
          fontSize: M.tagPillFontSize,
          padX: M.tagPillPadX,
        });
        tx += w + M.tagPillGap;
      }

      const tagsBlockH = ty - y + tagH;
      tagsLayout = {
        x: innerLeft,
        y,
        height: tagsBlockH,
        items: tagItems,
      };
      y += tagsBlockH;
    }

    // 5. Slot opcional de Pílulas de Status, Datas (Comecei/Terminei/Desisti) e Onde Consumi (até 3)
    let pillsLayout = null;
    if (pillsInput.length > 0) {
      y += gSection;
      const pillPadX = 18;
      const iconGap = 10;
      const rowGap = Math.round(12 * plan.gapScale);
      const computedPills = pillsInput.slice(0, 3).map((pill) => {
        const iconW = pill.platformBadge ? 26 : 22;
        const labelPart = pill.label ? `${pill.label} ` : '';
        const labelW = labelPart ? measure(labelPart, M.pillFontSize, 400) : 0;
        const valueW = measure(pill.value, M.pillFontSize, 600);
        const naturalW = Math.round(pillPadX * 2 + iconW + iconGap + labelW + valueW);
        return {
          ...pill,
          iconWidth: iconW,
          labelPart,
          labelWidth: labelW,
          naturalWidth: naturalW,
          height: M.pillHeight,
        };
      });

      const items = [];
      let px = innerLeft;
      let py = y;

      for (const p of computedPills) {
        const clampedW = Math.min(innerWidth, p.naturalWidth);
        if (px > innerLeft && px + clampedW > innerLeft + innerWidth) {
          px = innerLeft;
          py += M.pillHeight + rowGap;
        }
        const availValW = Math.max(40, clampedW - pillPadX * 2 - p.iconWidth - iconGap - p.labelWidth);
        const wrappedVal =
          clampedW < p.naturalWidth
            ? wrapGraphemeText(
                (s) => measure(s, M.pillFontSize, 600),
                p.value,
                availValW,
                { maxLines: 1, forceFallback: forceFallbackGraphemes }
              )
            : { lines: [p.value] };
        items.push({
          ...p,
          value: wrappedVal.lines[0] || p.value,
          x: px,
          y: py,
          width: clampedW,
          valueMaxWidth: availValW,
        });
        px += clampedW + M.pillGap;
      }

      const pillsBlockH = py - y + M.pillHeight;
      pillsLayout = {
        x: innerLeft,
        y,
        height: pillsBlockH,
        items,
      };
      y += pillsBlockH;
    }

    // 6. Slot opcional de Rodapé + Motivo (Parte 2; omitido na Parte 1 -> 0px)
    let footerLayout = null;
    if (hasFooter) {
      y += gSection;
      const footerDivY = y;
      y += M.dividerHeight + Math.round(24 * plan.gapScale);
      const motifX = M.cardX + Math.round((M.cardWidth - M.motifWidth) / 2);
      const motifRect = model.footer?.motif
        ? { x: motifX, y, width: M.motifWidth, height: M.motifHeight }
        : null;
      if (motifRect) {
        y += M.motifHeight + Math.round(16 * plan.gapScale);
      }
      const brandY = y + Math.round(M.footerFontSize / 2);
      const brandH = Math.round(M.footerFontSize * 1.4);
      y += brandH;
      footerLayout = {
        divider: { x: innerLeft, y: footerDivY, width: innerWidth, height: M.dividerHeight },
        motifRect,
        brandText: String(model.footer?.brandText || ''),
        brandY,
        brandFontSize: M.footerFontSize,
        centerX: M.cardX + M.cardWidth / 2,
      };
    }

    const totalCardHeight = y + pad;
    const cardY = Math.max(
      Math.round((fmt.height - Math.min(totalCardHeight, maxAllowedCardHeight)) / 2),
      Math.round((fmt.height - totalCardHeight) / 2)
    );

    // Transpõe todos os Ys relativos ao cartão para coordenadas absolutas no canvas
    const shiftY = (val) => val + cardY;

    const candidateLayout = {
      format: fmt.id,
      canvasWidth: fmt.width,
      canvasHeight: fmt.height,
      domain,
      compactLevel: plan.level,
      maxAllowedCardHeight,
      card: {
        x: M.cardX,
        y: cardY,
        width: M.cardWidth,
        height: totalCardHeight,
        radius: M.cardRadius,
        padding: pad,
        innerLeft,
        innerWidth,
      },
      header: {
        pill: {
          ...headerPill,
          y: shiftY(headerPill.y),
          logoCy: shiftY(headerPill.logoCy),
          starCy: shiftY(headerPill.starCy),
          textY: shiftY(headerPill.textY),
        },
        shareIcon: null,
      },
      hero: {
        topY: shiftY(heroTopY),
        height: heroHeight,
        cover: { ...coverRect, y: shiftY(coverRect.y) },
        title: { ...titleRect, y: shiftY(titleRect.y) },
        subtitle: subtitleRect ? { ...subtitleRect, y: shiftY(subtitleRect.y) } : null,
        publicBadge: publicBadgeRect
          ? { ...publicBadgeRect, y: shiftY(publicBadgeRect.y) }
          : null,
        personalRating: personalRatingRect
          ? {
              ...personalRatingRect,
              y: shiftY(personalRatingRect.y),
              centerY: shiftY(personalRatingRect.centerY),
              starCy: shiftY(personalRatingRect.starCy),
            }
          : null,
      },
      divider: {
        ...dividerRect,
        y: shiftY(dividerRect.y),
      },
      note: noteLayout
        ? {
            ...noteLayout,
            y: shiftY(noteLayout.y),
            headerY: shiftY(noteLayout.headerY),
            textY: shiftY(noteLayout.textY),
          }
        : null,
      tags: tagsLayout
        ? {
            ...tagsLayout,
            y: shiftY(tagsLayout.y),
            items: tagsLayout.items.map((t) => ({ ...t, y: shiftY(t.y) })),
          }
        : null,
      pills: pillsLayout
        ? {
            ...pillsLayout,
            y: shiftY(pillsLayout.y),
            items: pillsLayout.items.map((p) => ({ ...p, y: shiftY(p.y) })),
          }
        : null,
      footer: footerLayout
        ? {
            ...footerLayout,
            divider: { ...footerLayout.divider, y: shiftY(footerLayout.divider.y) },
            motifRect: footerLayout.motifRect
              ? { ...footerLayout.motifRect, y: shiftY(footerLayout.motifRect.y) }
              : null,
            brandY: shiftY(footerLayout.brandY),
          }
        : null,
    };

    finalLayout = candidateLayout;
    if (totalCardHeight <= maxAllowedCardHeight) {
      break;
    }
  }

  return finalLayout;
}
