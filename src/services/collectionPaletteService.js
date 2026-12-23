/**
 * Serviço de Paleta Adaptativa para Pastas & Mundinhos Visuais (v2.15.0).
 * - Amostragem leve em <canvas> 16x16 reutilizável (ignora quase-branco, quase-preto e cinzas).
 * - Cache LRU em memória (máx. 120 entradas).
 * - Fallback silencioso em CORS/offline para tokens semânticos suaves por mundo.
 * - Tokens com contraste WCAG AA (>= 4.5:1) para temas Claro e OLED Escuro (#050505).
 */

export const MAX_PALETTE_CACHE = 120;

export const EDITORIAL_FOLDER_PRESETS = Object.freeze([
  Object.freeze({ id: 'amber', label: 'Âmbar', hex: '#D97706' }),
  Object.freeze({ id: 'cobalt', label: 'Cobalto', hex: '#2563EB' }),
  Object.freeze({ id: 'emerald', label: 'Esmeralda', hex: '#059669' }),
  Object.freeze({ id: 'crimson', label: 'Carmesim', hex: '#DC2626' }),
  Object.freeze({ id: 'plum', label: 'Ameixa', hex: '#9333EA' }),
  Object.freeze({ id: 'slate', label: 'Ardósia', hex: '#475569' }),
]);

const WORLD_FALLBACK_HEX = Object.freeze({
  all: '#6366F1',
  books: '#D97706',
  reading: '#D97706',
  cinema: '#E11D48',
  games: '#2563EB',
  music: '#059669',
});

const paletteCache = new Map();
let sharedSampleCanvas = null;

function setLruCache(key, value) {
  if (!key) return;
  if (paletteCache.has(key)) paletteCache.delete(key);
  paletteCache.set(key, value);
  if (paletteCache.size > MAX_PALETTE_CACHE) {
    const oldestKey = paletteCache.keys().next().value;
    if (oldestKey !== undefined) paletteCache.delete(oldestKey);
  }
}

export function clearPaletteCacheForTests() {
  paletteCache.clear();
}

export function getPaletteCacheSize() {
  return paletteCache.size;
}

function getReusableCanvas16() {
  if (sharedSampleCanvas) return sharedSampleCanvas;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  sharedSampleCanvas = canvas;
  return canvas;
}

function parseHexToRgb(hex) {
  const clean = String(hex || '').replace(/^#/, '').trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) return { r: 99, g: 102, b: 241 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }) {
  const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s, l };
}

function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function relativeLuminance({ r, g, b }) {
  const linearize = (ch) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function computeContrastRatio(rgbA, rgbB) {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function mixRgb(baseRgb, tintRgb, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  return {
    r: Math.round(baseRgb.r * (1 - a) + tintRgb.r * a),
    g: Math.round(baseRgb.g * (1 - a) + tintRgb.g * a),
    b: Math.round(baseRgb.b * (1 - a) + tintRgb.b * a),
  };
}

export function resolvePresetOrWorldHex(tintInput, worldFallback = 'all') {
  const clean = String(tintInput || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(clean)) return clean;
  const preset = EDITORIAL_FOLDER_PRESETS.find((p) => p.id === clean.toLowerCase());
  if (preset) return preset.hex;
  return WORLD_FALLBACK_HEX[worldFallback] || WORLD_FALLBACK_HEX.all;
}

/**
 * Amostra cor predominante da capa em um canvas 16x16 reutilizável.
 * Ignora pixels quase brancos (L > 0.92), quase pretos (L < 0.08) e cinza (S < 0.08).
 * Cai silenciosamente para o fallback do mundo em CORS / offline / falha.
 */
export async function extractAdaptiveTintFromCover(coverUrl, worldFallback = 'all') {
  const fallbackHex = WORLD_FALLBACK_HEX[worldFallback] || WORLD_FALLBACK_HEX.all;
  const cleanUrl = String(coverUrl || '').trim();
  if (!cleanUrl || /^data:image\/svg/i.test(cleanUrl)) {
    return { hex: fallbackHex, source: 'fallback' };
  }

  const cacheKey = `${worldFallback}:${cleanUrl}`;
  if (paletteCache.has(cacheKey)) {
    const hit = paletteCache.get(cacheKey);
    setLruCache(cacheKey, hit);
    return hit;
  }

  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return { hex: fallbackHex, source: 'fallback' };
  }

  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image_load_error'));
      el.src = cleanUrl;
    });

    const canvas = getReusableCanvas16();
    if (!canvas) return { hex: fallbackHex, source: 'fallback' };
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { hex: fallbackHex, source: 'fallback' };

    ctx.clearRect(0, 0, 16, 16);
    ctx.drawImage(img, 0, 0, 16, 16);
    const { data } = ctx.getImageData(0, 0, 16, 16);

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 180) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const { s, l } = rgbToHsl(r, g, b);
      if (l > 0.92 || l < 0.08 || s < 0.08) continue;
      rSum += r;
      gSum += g;
      bSum += b;
      count += 1;
    }

    if (count === 0) {
      const res = { hex: fallbackHex, source: 'fallback' };
      setLruCache(cacheKey, res);
      return res;
    }

    const avgHex = rgbToHex({
      r: rSum / count,
      g: gSum / count,
      b: bSum / count,
    });
    const res = { hex: avgHex, source: 'cover' };
    setLruCache(cacheKey, res);
    return res;
  } catch {
    const res = { hex: fallbackHex, source: 'fallback' };
    setLruCache(cacheKey, res);
    return res;
  }
}

/**
 * Gera tokens de superfície editorial para o cartão da pasta garantindo contraste WCAG AA (>= 4.5:1)
 * nos temas Claro e OLED Escuro (#050505 / #0A0A0F).
 */
export function buildFolderSurfaceTokens(tintInput, themeMode = 'dark', worldFallback = 'all') {
  const baseHex = resolvePresetOrWorldHex(tintInput, worldFallback);
  const tintRgb = parseHexToRgb(baseHex);
  const { h, s } = rgbToHsl(tintRgb.r, tintRgb.g, tintRgb.b);
  const isLight = themeMode === 'white' || themeMode === 'light' || themeMode === 'sepia';

  if (isLight) {
    const canvasRgb = themeMode === 'sepia' ? { r: 247, g: 241, b: 229 } : { r: 255, g: 255, b: 255 };
    const bgRgb = mixRgb(canvasRgb, tintRgb, 0.08);
    const borderRgb = mixRgb(canvasRgb, tintRgb, 0.18);
    const trackRgb = mixRgb(canvasRgb, tintRgb, 0.16);
    const textRgb = { r: 17, g: 24, b: 39 };
    const mutedRgb = { r: 71, g: 85, b: 105 };

    // Garante accent com contraste >= 4.5:1 sobre o fundo tintado claro
    let accentLightness = 0.36;
    let accentRgb = hslToRgb(h, Math.min(0.78, Math.max(0.45, s)), accentLightness);
    while (computeContrastRatio(accentRgb, bgRgb) < 4.5 && accentLightness > 0.18) {
      accentLightness -= 0.03;
      accentRgb = hslToRgb(h, Math.min(0.78, Math.max(0.45, s)), accentLightness);
    }

    return {
      isLight: true,
      baseHex,
      background: `rgba(${tintRgb.r}, ${tintRgb.g}, ${tintRgb.b}, 0.08)`,
      borderColor: `rgba(${tintRgb.r}, ${tintRgb.g}, ${tintRgb.b}, 0.18)`,
      solidBackground: rgbToHex(bgRgb),
      solidBorder: rgbToHex(borderRgb),
      textColor: rgbToHex(textRgb),
      mutedColor: rgbToHex(mutedRgb),
      accentColor: rgbToHex(accentRgb),
      progressTrack: rgbToHex(trackRgb),
      progressFill: rgbToHex(accentRgb),
      contrastRatio: Math.round(computeContrastRatio(textRgb, bgRgb) * 100) / 100,
      accentContrastRatio: Math.round(computeContrastRatio(accentRgb, bgRgb) * 100) / 100,
    };
  }

  // Tema OLED Escuro (#050505 / #0A0A0F)
  const oledBaseRgb = { r: 10, g: 10, b: 15 };
  const bgRgb = mixRgb(oledBaseRgb, tintRgb, 0.1);
  const borderRgb = mixRgb(oledBaseRgb, tintRgb, 0.22);
  const trackRgb = mixRgb(oledBaseRgb, tintRgb, 0.2);
  const textRgb = { r: 244, g: 243, b: 238 };
  const mutedRgb = { r: 168, g: 168, b: 179 };

  let accentLightness = 0.68;
  let accentRgb = hslToRgb(h, Math.min(0.82, Math.max(0.48, s)), accentLightness);
  while (computeContrastRatio(accentRgb, bgRgb) < 4.5 && accentLightness < 0.88) {
    accentLightness += 0.03;
    accentRgb = hslToRgb(h, Math.min(0.82, Math.max(0.48, s)), accentLightness);
  }

  return {
    isLight: false,
    baseHex,
    background: `rgba(${tintRgb.r}, ${tintRgb.g}, ${tintRgb.b}, 0.10)`,
    borderColor: `rgba(${tintRgb.r}, ${tintRgb.g}, ${tintRgb.b}, 0.20)`,
    solidBackground: rgbToHex(bgRgb),
    solidBorder: rgbToHex(borderRgb),
    textColor: rgbToHex(textRgb),
    mutedColor: rgbToHex(mutedRgb),
    accentColor: rgbToHex(accentRgb),
    progressTrack: rgbToHex(trackRgb),
    progressFill: rgbToHex(accentRgb),
    contrastRatio: Math.round(computeContrastRatio(textRgb, bgRgb) * 100) / 100,
    accentContrastRatio: Math.round(computeContrastRatio(accentRgb, bgRgb) * 100) / 100,
  };
}
