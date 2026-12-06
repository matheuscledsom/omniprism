/**
 * Motor de Fundo Personalizado para o Share Studio e Cartão Individual (v2.8.0 — Fase 5B).
 *
 * - Dimensões recomendadas: Story 1080×1920 · Post 1080×1350 (JPG/PNG/WebP até ~10 MB).
 * - Reduz no import para lado maior <= 1920 px.
 * - Amostra luminância da imagem e calcula véu automático (Leve, Médio, Forte) garantindo
 *   contraste WCAG >= 4.5:1 tanto em fundos claros quanto escuros.
 * - Persistência estritamente local via Cache API (`omniprism-share-bg-v1`) com fallback
 *   em `codice_image_cache_v1` (`thumbnails`), NUNCA em `localStorage` nem Supabase.
 */

import {
  IMAGE_CACHE_STORES,
  openImageCacheDb,
} from './imageCacheSchema.js';

export const SHARE_BG_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const SHARE_BG_MAX_EDGE_PX = 1920;
export const SHARE_BG_CACHE_NAME = 'omniprism-share-bg-v1';
export const SHARE_BG_CACHE_URL = '/_omniprism/share-bg/latest';
export const SHARE_BG_IDB_KEY = 'share_bg::custom_latest';

export const SHARE_BG_RECOMMENDATIONS = Object.freeze({
  story: '1080×1920',
  post: '1080×1350',
  hint: 'Recomendado: Story 1080×1920 ou Post 1080×1350 (qualquer imagem maior é aceita · JPG, PNG ou WebP até 10 MB).',
});

export const SHARE_BG_VEIL_OPTIONS = Object.freeze([
  Object.freeze({ id: 'light', label: 'Leve' }),
  Object.freeze({ id: 'medium', label: 'Médio' }),
  Object.freeze({ id: 'strong', label: 'Forte' }),
]);

const LIGHT_TEXT_RGB = Object.freeze([244, 243, 238]); // #F4F3EE
const DARK_TEXT_RGB = Object.freeze([18, 18, 20]); // #121214
const DARK_VEIL_RGB = Object.freeze([12, 12, 16]);
const LIGHT_VEIL_RGB = Object.freeze([244, 243, 238]);

const BASE_DARK_VEIL_ALPHA = Object.freeze({
  light: 0.36,
  medium: 0.54,
  strong: 0.72,
});

const BASE_LIGHT_VEIL_ALPHA = Object.freeze({
  light: 0.42,
  medium: 0.6,
  strong: 0.76,
});

const memoryBgFallback = {
  blob: null,
  avgLuminance: 0.2,
  veilIntensity: 'medium',
  width: 0,
  height: 0,
};

export function normalizeVeilIntensity(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'light' || clean === 'strong') return clean;
  return 'medium';
}

function srgbChannelToLinear(channel255) {
  const c = Math.max(0, Math.min(255, Number(channel255) || 0)) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function computeRelativeLuminance(r, g, b) {
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

export function computeContrastRatio(lumA, lumB) {
  const l1 = Math.max(0, Math.min(1, Number(lumA) || 0));
  const l2 = Math.max(0, Math.min(1, Number(lumB) || 0));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function sampleLuminanceFromRgbaPixels(pixels) {
  if (!pixels || pixels.length < 4) return 0.2;
  let sum = 0;
  let count = 0;
  const step = Math.max(4, Math.floor(pixels.length / 4 / 400) * 4);
  for (let i = 0; i + 3 < pixels.length; i += step) {
    sum += computeRelativeLuminance(pixels[i], pixels[i + 1], pixels[i + 2]);
    count += 1;
  }
  return count > 0 ? Math.max(0, Math.min(1, sum / count)) : 0.2;
}

/**
 * Calcula a cor do véu, opacidade adaptativa e polaridade do texto (`light` ou `dark`)
 * garantindo contraste WCAG >= 4.5:1 sobre qualquer luminância de fundo (0..1).
 */
export function resolveCustomBackgroundVeilAndText(
  avgLuminance = 0.2,
  veilIntensity = 'medium'
) {
  const lum = Math.max(0, Math.min(1, Number(avgLuminance) || 0));
  const level = normalizeVeilIntensity(veilIntensity);
  const lightTextLum = computeRelativeLuminance(...LIGHT_TEXT_RGB);
  const darkTextLum = computeRelativeLuminance(...DARK_TEXT_RGB);

  // Fundos claros (L >= 0.5) usam véu claro + texto escuro; escuros/médios usam véu escuro + texto claro.
  if (lum >= 0.5) {
    const veilLum = computeRelativeLuminance(...LIGHT_VEIL_RGB);
    let alpha = BASE_LIGHT_VEIL_ALPHA[level];
    let blended = lum * (1 - alpha) + veilLum * alpha;
    // Garante contraste mínimo >= 4.5:1 mesmo no limite
    const minBgLumForDarkText = 4.5 * (darkTextLum + 0.05) - 0.05;
    if (blended < minBgLumForDarkText && veilLum > lum) {
      alpha = Math.min(0.88, Math.max(alpha, (minBgLumForDarkText - lum) / (veilLum - lum)));
      blended = lum * (1 - alpha) + veilLum * alpha;
    }
    const contrast = computeContrastRatio(blended, darkTextLum);
    return {
      inkMode: 'dark',
      veilIntensity: level,
      veilAlpha: Math.round(alpha * 100) / 100,
      veilColor: `rgba(${LIGHT_VEIL_RGB[0]}, ${LIGHT_VEIL_RGB[1]}, ${LIGHT_VEIL_RGB[2]}, ${(Math.round(alpha * 100) / 100).toFixed(2)})`,
      blendedLuminance: blended,
      contrastRatio: Math.round(contrast * 100) / 100,
    };
  }

  const veilLum = computeRelativeLuminance(...DARK_VEIL_RGB);
  let alpha = BASE_DARK_VEIL_ALPHA[level];
  let blended = lum * (1 - alpha) + veilLum * alpha;
  const maxBgLumForLightText = (lightTextLum + 0.05) / 4.5 - 0.05;
  if (blended > maxBgLumForLightText && lum > veilLum) {
    const requiredAlpha = (lum - maxBgLumForLightText) / (lum - veilLum);
    alpha = Math.min(0.88, Math.max(alpha, requiredAlpha + 0.03));
    blended = lum * (1 - alpha) + veilLum * alpha;
  }
  const contrast = computeContrastRatio(lightTextLum, blended);
  return {
    inkMode: 'light',
    veilIntensity: level,
    veilAlpha: Math.round(alpha * 100) / 100,
    veilColor: `rgba(${DARK_VEIL_RGB[0]}, ${DARK_VEIL_RGB[1]}, ${DARK_VEIL_RGB[2]}, ${(Math.round(alpha * 100) / 100).toFixed(2)})`,
    blendedLuminance: blended,
    contrastRatio: Math.round(contrast * 100) / 100,
  };
}

export function validateCustomBackgroundFile(file) {
  if (!file || typeof file !== 'object') {
    return { ok: false, error: 'Selecione uma imagem válida (JPG, PNG ou WebP).' };
  }
  const mime = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  const supported =
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/png' ||
    mime === 'image/webp' ||
    /\.(jpe?g|png|webp)$/i.test(name);
  if (!supported) {
    return { ok: false, error: 'Formato não aceito para fundo. Use JPG, PNG ou WebP.' };
  }
  const size = Math.max(0, Number(file.size) || 0);
  if (size === 0) {
    return { ok: false, error: 'A imagem selecionada está vazia.' };
  }
  if (size > SHARE_BG_MAX_BYTES) {
    return { ok: false, error: 'A imagem de fundo excede o limite de 10 MB.' };
  }
  return { ok: true };
}

export function computeBackgroundResizeDimensions(width, height, maxEdge = SHARE_BG_MAX_EDGE_PX) {
  const safeW = Math.max(1, Math.round(Number(width) || 1));
  const safeH = Math.max(1, Math.round(Number(height) || 1));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxEdge) return { width: safeW, height: safeH };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Reduz a imagem de fundo no import (lado maior <= 1920 px) e amostra a luminância média.
 */
export async function processCustomBackgroundFile(file, { processor = null } = {}) {
  const check = validateCustomBackgroundFile(file);
  if (!check.ok) {
    throw new Error(check.error);
  }

  if (typeof processor === 'function') {
    return processor(file, { maxEdge: SHARE_BG_MAX_EDGE_PX });
  }

  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return {
      blob: file,
      avgLuminance: 0.2,
      width: 1080,
      height: 1920,
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível abrir a imagem de fundo.'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width || 1;
    const srcH = img.naturalHeight || img.height || 1;
    const target = computeBackgroundResizeDimensions(srcW, srcH, SHARE_BG_MAX_EDGE_PX);

    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponível para processar o fundo.');
    ctx.drawImage(img, 0, 0, target.width, target.height);

    // Amostra luminância em miniatura 32x32 para velocidade
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 32;
    sampleCanvas.height = 32;
    const sampleCtx = sampleCanvas.getContext('2d');
    let avgLuminance = 0.2;
    if (sampleCtx) {
      sampleCtx.drawImage(img, 0, 0, 32, 32);
      const data = sampleCtx.getImageData(0, 0, 32, 32).data;
      avgLuminance = sampleLuminanceFromRgbaPixels(data);
    }

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (webpBlob) => {
          if (webpBlob && webpBlob.size > 0) {
            resolve(webpBlob);
            return;
          }
          canvas.toBlob(
            (jpgBlob) => {
              if (jpgBlob && jpgBlob.size > 0) resolve(jpgBlob);
              else reject(new Error('Falha ao reduzir imagem de fundo.'));
            },
            'image/jpeg',
            0.86
          );
        },
        'image/webp',
        0.86
      );
    });

    canvas.width = 0;
    canvas.height = 0;
    sampleCanvas.width = 0;
    sampleCanvas.height = 0;

    return {
      blob,
      avgLuminance,
      width: target.width,
      height: target.height,
    };
  } finally {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {
      // URL já revogada
    }
  }
}

export async function saveCustomShareBackground(
  { blob, avgLuminance = 0.2, veilIntensity = 'medium', width = 0, height = 0 },
  { cacheStorage = null, idbFactory = null } = {}
) {
  if (!blob) return false;
  const cleanVeil = normalizeVeilIntensity(veilIntensity);
  memoryBgFallback.blob = blob;
  memoryBgFallback.avgLuminance = avgLuminance;
  memoryBgFallback.veilIntensity = cleanVeil;
  memoryBgFallback.width = width;
  memoryBgFallback.height = height;

  const cachesApi =
    cacheStorage || (typeof caches !== 'undefined' ? caches : null);
  if (cachesApi && typeof cachesApi.open === 'function' && typeof Response !== 'undefined') {
    try {
      const cache = await cachesApi.open(SHARE_BG_CACHE_NAME);
      const res = new Response(blob, {
        headers: {
          'Content-Type': blob.type || 'image/webp',
          'X-Omniprism-Luminance': String(avgLuminance),
          'X-Omniprism-Veil': cleanVeil,
          'X-Omniprism-Width': String(width || 0),
          'X-Omniprism-Height': String(height || 0),
        },
      });
      await cache.put(SHARE_BG_CACHE_URL, res);
      return true;
    } catch {
      // Fallback para codice_image_cache_v1 (sem criar store novo nem usar localStorage)
    }
  }

  const db = await openImageCacheDb(idbFactory);
  if (!db) return true;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IMAGE_CACHE_STORES.thumbnails, 'readwrite');
      tx.objectStore(IMAGE_CACHE_STORES.thumbnails).put({
        cacheKey: SHARE_BG_IDB_KEY,
        blob,
        avgLuminance,
        veilIntensity: cleanVeil,
        width,
        height,
        lastUsedAt: Date.now(),
      });
      tx.oncomplete = () => {
        db.close?.();
        resolve(true);
      };
      tx.onerror = () => {
        db.close?.();
        resolve(false);
      };
    } catch {
      db.close?.();
      resolve(false);
    }
  });
}

export async function loadCustomShareBackground({
  cacheStorage = null,
  idbFactory = null,
} = {}) {
  const cachesApi =
    cacheStorage || (typeof caches !== 'undefined' ? caches : null);
  if (cachesApi && typeof cachesApi.open === 'function') {
    try {
      const cache = await cachesApi.open(SHARE_BG_CACHE_NAME);
      const res = await cache.match(SHARE_BG_CACHE_URL);
      if (res) {
        const blob = await res.blob();
        if (blob && blob.size > 0) {
          const avgLuminance = Number(res.headers.get('X-Omniprism-Luminance'));
          const veilIntensity = normalizeVeilIntensity(res.headers.get('X-Omniprism-Veil'));
          const width = Number(res.headers.get('X-Omniprism-Width')) || 0;
          const height = Number(res.headers.get('X-Omniprism-Height')) || 0;
          return {
            blob,
            avgLuminance: Number.isFinite(avgLuminance) ? avgLuminance : 0.2,
            veilIntensity,
            width,
            height,
          };
        }
      }
    } catch {
      // Continua para fallback IDB
    }
  }

  const db = await openImageCacheDb(idbFactory);
  if (db) {
    const idbRes = await new Promise((resolve) => {
      try {
        const tx = db.transaction(IMAGE_CACHE_STORES.thumbnails, 'readonly');
        const req = tx.objectStore(IMAGE_CACHE_STORES.thumbnails).get(SHARE_BG_IDB_KEY);
        req.onsuccess = () => {
          db.close?.();
          resolve(req.result || null);
        };
        req.onerror = () => {
          db.close?.();
          resolve(null);
        };
      } catch {
        db.close?.();
        resolve(null);
      }
    });
    if (idbRes?.blob) {
      return {
        blob: idbRes.blob,
        avgLuminance: Number.isFinite(Number(idbRes.avgLuminance))
          ? Number(idbRes.avgLuminance)
          : 0.2,
        veilIntensity: normalizeVeilIntensity(idbRes.veilIntensity),
        width: Number(idbRes.width) || 0,
        height: Number(idbRes.height) || 0,
      };
    }
  }

  if (memoryBgFallback.blob) {
    return { ...memoryBgFallback };
  }
  return null;
}

export async function removeCustomShareBackground({
  cacheStorage = null,
  idbFactory = null,
} = {}) {
  memoryBgFallback.blob = null;
  const cachesApi =
    cacheStorage || (typeof caches !== 'undefined' ? caches : null);
  if (cachesApi && typeof cachesApi.open === 'function') {
    try {
      const cache = await cachesApi.open(SHARE_BG_CACHE_NAME);
      await cache.delete(SHARE_BG_CACHE_URL);
    } catch {
      // Ignora indisponibilidade
    }
  }
  const db = await openImageCacheDb(idbFactory);
  if (db) {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(IMAGE_CACHE_STORES.thumbnails, 'readwrite');
        tx.objectStore(IMAGE_CACHE_STORES.thumbnails).delete(SHARE_BG_IDB_KEY);
        tx.oncomplete = () => {
          db.close?.();
          resolve();
        };
        tx.onerror = () => {
          db.close?.();
          resolve();
        };
      } catch {
        db.close?.();
        resolve();
      }
    });
  }
  return true;
}

export function drawCoverCroppedBackground(ctx, image, width, height, veilColor = '') {
  if (!ctx || !image) return false;
  const imgW = image.naturalWidth || image.width || 0;
  const imgH = image.naturalHeight || image.height || 0;
  if (imgW <= 0 || imgH <= 0) return false;

  const targetRatio = width / height;
  const sourceRatio = imgW / imgH;
  let sx = 0;
  let sy = 0;
  let sw = imgW;
  let sh = imgH;

  if (sourceRatio > targetRatio) {
    sw = imgH * targetRatio;
    sx = (imgW - sw) / 2;
  } else {
    sh = imgW / targetRatio;
    sy = (imgH - sh) / 2;
  }

  ctx.save();
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, width, height);
  if (veilColor) {
    ctx.fillStyle = veilColor;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
  return true;
}
