/**
 * Renderizador Glass em 3 Fases para Cartão de Compartilhamento (OmniPrism — Parte 1).
 *
 * Fase 1: resolver entradas assíncronas (fontes com timeout 1500 ms, capa sem taint, fundo com EXIF)
 * Fase 2: layout puro via `computeGlassCardLayout` (src/services/shareCardLayout.js)
 * Fase 3: desenho Canvas 2D (blur por reduções sucessivas sem ctx.filter, vidro com véu WCAG AA,
 *         borda especular 1.5px, export PNG com fallback Safari, revogação de recursos e cancelamento)
 */

import {
  getDomainMeta,
  inferDomainFromWork,
  normalizeDomainId,
} from '../config/domainConfig.js';
import {
  buildSameOriginImageProxyUrl,
  isAllowedCoverImageUrl,
} from '../lib/coverProxyAllowlist.js';
import { getManualCoverFromIdb } from '../lib/manualCovers.js';
import { formatStarsNumber, resolveWorkRatingState } from '../lib/ratingModel.js';
import {
  cacheRemoteImageBlobInIdb,
  getAnyCachedThumbnailForUrl,
} from './imagePipeline.js';
import {
  GLASS_CARD_METRICS,
  GLASS_FONT_STACK,
  GLASS_MAX_CANVAS_PIXELS,
  GLASS_PREVIEW_SCALE,
  clampCanvasDimensions,
  computeCoverCropRect,
  computeGlassCardLayout,
  getGlassFormatConfig,
  solveAdaptiveGlassVeilAlpha,
} from './shareCardLayout.js';

export const GLASS_FONT_TIMEOUT_MS = 1500;
export const GLASS_IMAGE_TIMEOUT_MS = 8000;
export const GLASS_MIN_IMAGE_EDGE_PX = 8;

export const GLASS_BLUR_LEVELS = Object.freeze({
  none: Object.freeze({ id: 'none', label: 'Nítido', coverBgSteps: 0, photoBgSteps: 0, glassSteps: 0 }),
  soft: Object.freeze({ id: 'soft', label: 'Suave', coverBgSteps: 1, photoBgSteps: 0, glassSteps: 2 }),
  medium: Object.freeze({ id: 'medium', label: 'Médio', coverBgSteps: 2, photoBgSteps: 0, glassSteps: 4 }),
  strong: Object.freeze({ id: 'strong', label: 'Intenso', coverBgSteps: 3, photoBgSteps: 1, glassSteps: 6 }),
});

export function normalizeGlassBlurLevel(raw = 'medium') {
  const clean = String(raw || 'medium').trim().toLowerCase();
  if (clean === 'none' || clean === 'nitido' || clean === 'nítido') return 'none';
  if (clean === 'soft' || clean === 'suave') return 'soft';
  if (clean === 'strong' || clean === 'intenso') return 'strong';
  return 'medium';
}

const WORLD_GRADIENT_STOPS = Object.freeze({
  cinema: Object.freeze(['hsl(28, 48%, 18%)', 'hsl(24, 34%, 9%)', 'hsl(220, 22%, 7%)']),
  reading: Object.freeze(['hsl(160, 48%, 16%)', 'hsl(164, 32%, 9%)', 'hsl(210, 22%, 7%)']),
  games: Object.freeze(['hsl(263, 46%, 19%)', 'hsl(258, 34%, 10%)', 'hsl(230, 24%, 7%)']),
  music: Object.freeze(['hsl(347, 50%, 19%)', 'hsl(344, 34%, 10%)', 'hsl(240, 20%, 7%)']),
});

/**
 * Controlador monotônico de cancelamento de renders assíncronos.
 * Evita mistura de quadros quando o usuário alterna opções rapidamente.
 */
export function createGlassRenderController() {
  let latestToken = 0;
  return {
    begin() {
      latestToken += 1;
      const token = latestToken;
      return {
        token,
        isCancelled: () => token !== latestToken,
      };
    },
    cancelAll() {
      latestToken += 1;
      return latestToken;
    },
    currentToken() {
      return latestToken;
    },
  };
}

/**
 * Aguarda `document.fonts.ready` com teto de 1500 ms antes de medir texto.
 * Nunca trava nem rejeita em ambiente sem FontFaceSet ou com fonte lenta.
 */
export async function waitForGlassFontsReady({
  fontFaceSet = typeof document !== 'undefined' ? document.fonts : null,
  timeoutMs = GLASS_FONT_TIMEOUT_MS,
} = {}) {
  if (!fontFaceSet || !fontFaceSet.ready || typeof fontFaceSet.ready.then !== 'function') {
    return { ready: false, timedOut: false };
  }
  let timerId = null;
  try {
    const timed = await Promise.race([
      fontFaceSet.ready.then(() => ({ ready: true, timedOut: false })),
      new Promise((resolve) => {
        timerId = setTimeout(() => resolve({ ready: false, timedOut: true }), timeoutMs);
      }),
    ]);
    return timed;
  } catch {
    return { ready: false, timedOut: false };
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

export function releaseCanvasMemory(canvas) {
  if (!canvas || typeof canvas !== 'object') return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Canvas somente leitura em mock
  }
}

function defaultCreateCanvas(width, height) {
  const clamped = clampCanvasDimensions(width, height, GLASS_MAX_CANVAS_PIXELS);
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    c.width = clamped.width;
    c.height = clamped.height;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(clamped.width, clamped.height);
  }
  return null;
}

function getDrawableDimensions(img) {
  if (!img || typeof img !== 'object') return { width: 0, height: 0 };
  const width = Number(img.naturalWidth || img.width || 0);
  const height = Number(img.naturalHeight || img.height || 0);
  return {
    width: Number.isFinite(width) ? width : 0,
    height: Number.isFinite(height) ? height : 0,
  };
}

function isValidImageDimensions(img, minEdge = GLASS_MIN_IMAGE_EDGE_PX) {
  const { width, height } = getDrawableDimensions(img);
  return width >= minEdge && height >= minEdge;
}

/**
 * Decodifica Blob respeitando orientação EXIF (`imageOrientation: 'from-image'`)
 * com timeout de 8 s e revogação estrita de ObjectURL.
 */
export async function decodeLocalBlobImage(
  blob,
  {
    timeoutMs = GLASS_IMAGE_TIMEOUT_MS,
    minEdge = GLASS_MIN_IMAGE_EDGE_PX,
    createImageBitmapImpl = typeof createImageBitmap === 'function' ? createImageBitmap : null,
    urlApi = typeof URL !== 'undefined' ? URL : null,
    ImageCtor = typeof Image !== 'undefined' ? Image : null,
  } = {}
) {
  if (!blob) return null;

  // Preferência: createImageBitmap com EXIF `from-image`
  if (typeof createImageBitmapImpl === 'function') {
    let timerId = null;
    try {
      const bmp = await Promise.race([
        createImageBitmapImpl(blob, { imageOrientation: 'from-image' }),
        new Promise((_, reject) => {
          timerId = setTimeout(() => reject(new Error('Image decode timeout')), timeoutMs);
        }),
      ]);
      if (timerId !== null) clearTimeout(timerId);
      if (bmp && isValidImageDimensions(bmp, minEdge)) {
        return {
          image: bmp,
          release: () => {
            try {
              bmp.close?.();
            } catch {
              // Já liberado
            }
          },
        };
      }
      try {
        bmp?.close?.();
      } catch {
        // Ignora
      }
    } catch {
      if (timerId !== null) clearTimeout(timerId);
    }
  }

  // Fallback via ObjectURL + HTMLImageElement com revogação imediata garantida
  if (
    typeof urlApi?.createObjectURL === 'function' &&
    typeof ImageCtor === 'function'
  ) {
    const objectUrl = urlApi.createObjectURL(blob);
    let revoked = false;
    const revokeOnce = () => {
      if (revoked) return;
      revoked = true;
      try {
        urlApi.revokeObjectURL?.(objectUrl);
      } catch {
        // Ignora
      }
    };

    try {
      const img = await new Promise((resolve) => {
        const el = new ImageCtor();
        let settled = false;
        const done = (result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(result);
        };
        const timer = setTimeout(() => done(null), timeoutMs);
        el.onload = () => done(el);
        el.onerror = () => done(null);
        el.src = objectUrl;
      });
      revokeOnce();
      if (img && isValidImageDimensions(img, minEdge)) {
        return { image: img, release: () => {} };
      }
      return null;
    } catch {
      revokeOnce();
      return null;
    }
  }

  return null;
}

/**
 * Decodifica data: URL ou URL local/blob sem NUNCA atribuir crossOrigin em terceiros.
 */
async function decodeDataOrLocalUrlSafe(
  urlStr,
  {
    timeoutMs = GLASS_IMAGE_TIMEOUT_MS,
    minEdge = GLASS_MIN_IMAGE_EDGE_PX,
    ImageCtor = typeof Image !== 'undefined' ? Image : null,
  } = {}
) {
  const clean = String(urlStr || '').trim();
  if (!clean || typeof ImageCtor !== 'function') return null;

  const img = await new Promise((resolve) => {
    const el = new ImageCtor();
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    el.onload = () => done(el);
    el.onerror = () => done(null);
    // Sem crossOrigin em URLs externas
    el.src = clean;
  });

  if (!img || !isValidImageDimensions(img, minEdge)) return null;
  return { image: img, release: () => {} };
}

function isSameOriginProxyUrl(rawUrl, currentOrigin = '') {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  if (clean.startsWith('/') && !clean.startsWith('//')) return true;
  if (!currentOrigin) return false;
  try {
    const parsed = new URL(clean);
    return parsed.origin === currentOrigin;
  } catch {
    return false;
  }
}

function isSafeImageHttpResponse(res) {
  if (!res || !res.ok || res.type === 'opaque') return false;
  const ct = String(res.headers?.get?.('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (ct && (!ct.startsWith('image/') || ct.includes('svg'))) return false;
  return typeof res.blob === 'function';
}

async function fetchImageBlobSafe(urlStr, fetchOpts, { timeoutMs = GLASS_IMAGE_TIMEOUT_MS, fetchImpl = null } = {}) {
  if (typeof fetchImpl !== 'function') return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), timeoutMs);
  try {
    const res = await fetchImpl(urlStr, {
      ...fetchOpts,
      signal: controller?.signal,
    });
    if (!isSafeImageHttpResponse(res)) return null;
    const blob = await res.blob();
    return blob && blob.size > 0 ? blob : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSameOriginImageBlob(
  urlStr,
  {
    timeoutMs = GLASS_IMAGE_TIMEOUT_MS,
    fetchImpl = typeof fetch === 'function' ? fetch : null,
  } = {}
) {
  return fetchImageBlobSafe(
    urlStr,
    { method: 'GET', credentials: 'same-origin' },
    { timeoutMs, fetchImpl }
  );
}

/**
 * Busca capa/backdrop de domínio explicitamente permitido (TMDB, RAWG, IGDB, AniList,
 * OpenLibrary, CoverArtArchive, Steam, etc.) convertendo para Blob local sem contaminar o canvas:
 *   1) fetch CORS direto (`mode: 'cors', credentials: 'omit'`)
 *   2) fallback para proxy same-origin `/api/image-proxy?url=...`
 * Rejeita qualquer host fora da allowlist (evita SSRF e bloqueia terceiros arbitrários).
 */
async function fetchAllowlistedRemoteImageBlob(
  rawUrl,
  {
    timeoutMs = GLASS_IMAGE_TIMEOUT_MS,
    fetchImpl = typeof fetch === 'function' ? fetch : null,
    proxyBase = '/api/image-proxy',
    online = undefined,
  } = {}
) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl || !isAllowedCoverImageUrl(cleanUrl)) return null;

  const isOnline =
    typeof online === 'boolean'
      ? online
      : typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true;
  if (!isOnline || typeof fetchImpl !== 'function') return null;

  // 1. Fetch direto com CORS
  const directBlob = await fetchImageBlobSafe(
    cleanUrl,
    { method: 'GET', mode: 'cors', credentials: 'omit' },
    { timeoutMs, fetchImpl }
  );
  if (directBlob) {
    return { blob: directBlob, source: 'network_cors_blob' };
  }

  // 2. Fallback proxy same-origin (/api/image-proxy)
  const proxyUrl = buildSameOriginImageProxyUrl(cleanUrl, proxyBase);
  if (!proxyUrl) return null;

  const proxyBlob = await fetchSameOriginImageBlob(proxyUrl, { timeoutMs, fetchImpl });
  if (proxyBlob) {
    return { blob: proxyBlob, source: 'same_origin_proxy' };
  }

  return null;
}

/**
 * FASE 1A — Resolve capa da obra SEM contaminar o canvas:
 *   1) capa manual/local (IndexedDB manual_covers, manualCoverDataUrl/coverDataUrl, coverBlob, blob:)
 *   2) codice_image_cache_v1 (full / thumbnails)
 *   3) proxy same-origin explícito ou URL same-origin
 *   4) fetch seguro para Blob local de hosts permitidos (TMDB/RAWG/IGDB/AniList/etc.:
 *      CORS direto -> fallback `/api/image-proxy`), gravando em `codice_image_cache_v1`
 *   5) placeholder tipográfico (image: null, source: 'placeholder')
 *
 * Nunca aplica crossOrigin em URLs de terceiros não permitidos. Timeout de 8 s; descarta < 8×8 px.
 */
export async function resolveGlassCoverImage(
  work = {},
  {
    timeoutMs = GLASS_IMAGE_TIMEOUT_MS,
    minEdge = GLASS_MIN_IMAGE_EDGE_PX,
    idbFactory = null,
    getManualCover = null,
    getCachedThumb = null,
    cacheBlob = null,
    sameOriginProxyUrl = null,
    proxyBase = '/api/image-proxy',
    online = undefined,
    currentOrigin = typeof window !== 'undefined' ? window.location?.origin || '' : '',
    fetchImpl = typeof fetch === 'function' ? fetch : null,
    decodeSource = null,
    urlApi = typeof URL !== 'undefined' ? URL : null,
    createImageBitmapImpl = typeof createImageBitmap === 'function' ? createImageBitmap : null,
    ImageCtor = typeof Image !== 'undefined' ? Image : null,
  } = {}
) {
  if (!work || typeof work !== 'object') {
    return { image: null, source: 'placeholder', release: () => {} };
  }

  const tryDecode = async (input, sourceLabel) => {
    if (!input) return null;
    if (typeof decodeSource === 'function') {
      const custom = await decodeSource(input, sourceLabel, { timeoutMs, minEdge });
      if (custom) {
        const candidateImg = custom.image || custom;
        if (!isValidImageDimensions(candidateImg, minEdge)) {
          custom.release?.();
          return null;
        }
        return {
          image: candidateImg,
          source: sourceLabel,
          release: typeof custom.release === 'function' ? custom.release : () => {},
        };
      }
      return null;
    }

    if (typeof Blob !== 'undefined' && input instanceof Blob) {
      const decoded = await decodeLocalBlobImage(input, {
        timeoutMs,
        minEdge,
        createImageBitmapImpl,
        urlApi,
        ImageCtor,
      });
      return decoded ? { ...decoded, source: sourceLabel } : null;
    }

    if (typeof input === 'string') {
      const decoded = await decodeDataOrLocalUrlSafe(input, {
        timeoutMs,
        minEdge,
        ImageCtor,
      });
      return decoded ? { ...decoded, source: sourceLabel } : null;
    }
    return null;
  };

  // 1A. manual_covers (IndexedDB)
  const readManual =
    typeof getManualCover === 'function'
      ? getManualCover
      : (id) => getManualCoverFromIdb(id, { idbFactory });
  if (work.id) {
    try {
      const manualData = await readManual(work.id);
      if (manualData) {
        const res = await tryDecode(manualData, 'manual_local');
        if (res) return res;
      }
    } catch {
      // Continua cascata
    }
  }

  // 1B. manualCoverDataUrl / coverDataUrl / coverBlob / blob:
  const inlineData =
    (typeof work.manualCoverDataUrl === 'string' &&
      work.manualCoverDataUrl.trim().startsWith('data:image/') &&
      work.manualCoverDataUrl.trim()) ||
    (typeof work.coverDataUrl === 'string' &&
      work.coverDataUrl.trim().startsWith('data:image/') &&
      work.coverDataUrl.trim()) ||
    (typeof work.coverUrl === 'string' &&
      work.coverUrl.trim().startsWith('data:image/') &&
      work.coverUrl.trim()) ||
    '';
  if (inlineData) {
    const res = await tryDecode(inlineData, 'manual_local');
    if (res) return res;
  }

  const localBlobOrUrl =
    (work.coverBlob && typeof work.coverBlob === 'object' ? work.coverBlob : null) ||
    (typeof work.coverUrl === 'string' && work.coverUrl.trim().startsWith('blob:')
      ? work.coverUrl.trim()
      : null);
  if (localBlobOrUrl) {
    const res = await tryDecode(localBlobOrUrl, 'manual_local');
    if (res) return res;
  }

  // 2. codice_image_cache_v1 (full / thumbnails)
  const seenUrls = new Set();
  const candidateUrls = [
    work.coverUrl,
    work.posterUrl,
    work.poster,
    ...(Array.isArray(work.coverSources) ? work.coverSources : []),
  ]
    .map((u) => String(u || '').trim())
    .filter((u) => {
      if (!/^https?:\/\//i.test(u) || seenUrls.has(u)) return false;
      seenUrls.add(u);
      return true;
    });

  const readThumb =
    typeof getCachedThumb === 'function'
      ? getCachedThumb
      : (url) => getAnyCachedThumbnailForUrl(url, { idbFactory });

  for (const url of candidateUrls) {
    try {
      const cached = await readThumb(url);
      if (cached) {
        const res = await tryDecode(cached, 'codice_image_cache_v1');
        if (res) return res;
      }
    } catch {
      // Próximo candidato
    }
  }

  // 3. Proxy same-origin explícito ou URL já same-origin
  const proxyCandidates = [];
  if (sameOriginProxyUrl && isSameOriginProxyUrl(sameOriginProxyUrl, currentOrigin)) {
    proxyCandidates.push(sameOriginProxyUrl);
  }
  if (typeof work.coverUrl === 'string' && isSameOriginProxyUrl(work.coverUrl, currentOrigin)) {
    proxyCandidates.push(work.coverUrl.trim());
  }

  for (const proxyUrl of proxyCandidates) {
    if (typeof decodeSource === 'function') {
      const res = await tryDecode(proxyUrl, 'same_origin_proxy');
      if (res) return res;
      continue;
    }
    const blob = await fetchSameOriginImageBlob(proxyUrl, { timeoutMs, fetchImpl });
    if (blob) {
      const res = await tryDecode(blob, 'same_origin_proxy');
      if (res) return res;
    }
  }

  // 4. Fetch seguro para Blob local de hosts permitidos (TMDB, RAWG, IGDB, AniList, etc.)
  //    CORS direto -> fallback `/api/image-proxy`, salvando em `codice_image_cache_v1` para reuso instantâneo.
  const persistBlob =
    typeof cacheBlob === 'function'
      ? (u, b) => cacheBlob(u, b)
      : (u, b) => {
          cacheRemoteImageBlobInIdb(u, b, { sizeKey: 'full', itemKey: work.id || '', idbFactory }).catch(
            () => {}
          );
        };

  for (const url of candidateUrls) {
    const fetched = await fetchAllowlistedRemoteImageBlob(url, {
      timeoutMs,
      fetchImpl,
      proxyBase,
      online,
    });
    if (!fetched?.blob) continue;
    const res = await tryDecode(fetched.blob, fetched.source);
    if (res) {
      persistBlob(url, fetched.blob);
      return res;
    }
  }

  // 5. Placeholder tipográfico (iniciais + cor do mundo)
  return { image: null, source: 'placeholder', release: () => {} };
}

/**
 * FASE 1B — Resolve fonte de fundo seguindo a ordem estrita:
 *   imagem própria (custom) > backdrop salvo > capa (com blur leve) > gradiente do mundo
 *
 * Qualquer imagem inválida ou 0x0 cai automaticamente para o próximo nível.
 */
export async function resolveGlassBackgroundSource({
  mode = 'auto',
  customImage = null,
  customBlob = null,
  backdropImage = null,
  backdropUrl = '',
  coverImage = null,
  domain = 'cinema',
  idbFactory = null,
  getCachedThumb = null,
  cacheBlob = null,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  proxyBase = '/api/image-proxy',
  online = undefined,
  decodeSource = null,
  timeoutMs = GLASS_IMAGE_TIMEOUT_MS,
  urlApi = typeof URL !== 'undefined' ? URL : null,
  createImageBitmapImpl = typeof createImageBitmap === 'function' ? createImageBitmap : null,
  ImageCtor = typeof Image !== 'undefined' ? Image : null,
} = {}) {
  const cleanMode = String(mode || 'auto').trim().toLowerCase();
  const cleanDomain = normalizeDomainId(domain);

  const isUsableDrawable = (img) => {
    const { width, height } = getDrawableDimensions(img);
    return width > 0 && height > 0;
  };

  if (cleanMode === 'gradient' || cleanMode === 'world') {
    return { kind: 'gradient', image: null, domain: cleanDomain, lightBlur: false, release: () => {} };
  }

  // 1. Imagem própria (custom)
  if (cleanMode === 'auto' || cleanMode === 'custom') {
    if (isUsableDrawable(customImage)) {
      return { kind: 'custom', image: customImage, domain: cleanDomain, lightBlur: false, release: () => {} };
    }
    if (customBlob) {
      const decoded =
        typeof decodeSource === 'function'
          ? await decodeSource(customBlob, 'custom')
          : await decodeLocalBlobImage(customBlob, {
              timeoutMs,
              minEdge: 1,
              createImageBitmapImpl,
              urlApi,
              ImageCtor,
            });
      if (decoded && isUsableDrawable(decoded.image || decoded)) {
        return {
          kind: 'custom',
          image: decoded.image || decoded,
          domain: cleanDomain,
          lightBlur: false,
          release: typeof decoded.release === 'function' ? decoded.release : () => {},
        };
      }
      decoded?.release?.();
    }
  }

  // 2. Backdrop salvo (sem contaminar: imagem já decodificada, data URL ou cache local)
  if (cleanMode === 'auto' || cleanMode === 'backdrop' || cleanMode === 'artwork') {
    if (isUsableDrawable(backdropImage)) {
      return { kind: 'backdrop', image: backdropImage, domain: cleanDomain, lightBlur: false, release: () => {} };
    }
    const cleanBackdropUrl = String(backdropUrl || '').trim();
    if (cleanBackdropUrl) {
      if (cleanBackdropUrl.startsWith('data:image/') || cleanBackdropUrl.startsWith('blob:')) {
        const decoded =
          typeof decodeSource === 'function'
            ? await decodeSource(cleanBackdropUrl, 'backdrop')
            : await decodeDataOrLocalUrlSafe(cleanBackdropUrl, { timeoutMs, minEdge: 1, ImageCtor });
        if (decoded && isUsableDrawable(decoded.image || decoded)) {
          return {
            kind: 'backdrop',
            image: decoded.image || decoded,
            domain: cleanDomain,
            lightBlur: false,
            release: typeof decoded.release === 'function' ? decoded.release : () => {},
          };
        }
        decoded?.release?.();
      } else if (/^https?:\/\//i.test(cleanBackdropUrl)) {
        const readThumb =
          typeof getCachedThumb === 'function'
            ? getCachedThumb
            : (u) => getAnyCachedThumbnailForUrl(u, { idbFactory });
        try {
          const cached = await readThumb(cleanBackdropUrl);
          if (cached) {
            const decoded =
              typeof decodeSource === 'function'
                ? await decodeSource(cached, 'backdrop')
                : await decodeDataOrLocalUrlSafe(cached, { timeoutMs, minEdge: 1, ImageCtor });
            if (decoded && isUsableDrawable(decoded.image || decoded)) {
              return {
                kind: 'backdrop',
                image: decoded.image || decoded,
                domain: cleanDomain,
                lightBlur: false,
                release: typeof decoded.release === 'function' ? decoded.release : () => {},
              };
            }
            decoded?.release?.();
          }

          // Fetch seguro para Blob local do backdrop (CORS direto -> /api/image-proxy) + cache local
          const fetchedBackdrop = await fetchAllowlistedRemoteImageBlob(cleanBackdropUrl, {
            timeoutMs,
            fetchImpl,
            proxyBase,
            online,
          });
          if (fetchedBackdrop?.blob) {
            const decoded =
              typeof decodeSource === 'function'
                ? await decodeSource(fetchedBackdrop.blob, 'backdrop')
                : await decodeLocalBlobImage(fetchedBackdrop.blob, {
                    timeoutMs,
                    minEdge: 1,
                    createImageBitmapImpl,
                    urlApi,
                    ImageCtor,
                  });
            if (decoded && isUsableDrawable(decoded.image || decoded)) {
              const persistBackdrop =
                typeof cacheBlob === 'function'
                  ? (u, b) => cacheBlob(u, b)
                  : (u, b) => {
                      cacheRemoteImageBlobInIdb(u, b, { sizeKey: 'full', idbFactory }).catch(() => {});
                    };
              persistBackdrop(cleanBackdropUrl, fetchedBackdrop.blob);
              return {
                kind: 'backdrop',
                image: decoded.image || decoded,
                domain: cleanDomain,
                lightBlur: false,
                release: typeof decoded.release === 'function' ? decoded.release : () => {},
              };
            }
            decoded?.release?.();
          }
        } catch {
          // Cai para capa
        }
      }
    }
  }

  // 3. Capa com blur leve
  if (cleanMode === 'auto' || cleanMode === 'cover' || cleanMode === 'backdrop' || cleanMode === 'artwork') {
    if (isUsableDrawable(coverImage)) {
      return { kind: 'cover', image: coverImage, domain: cleanDomain, lightBlur: true, release: () => {} };
    }
  }

  // 4. Gradiente da cor do mundo (token existente)
  return { kind: 'gradient', image: null, domain: cleanDomain, lightBlur: false, release: () => {} };
}

/**
 * Desenha retângulo arredondado no path atual (compatível com todos os navegadores).
 */
export function traceRoundedRectPath(ctx, x, y, width, height, radius = 0) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Desenha estrela vetorial de 5 pontas (zero emoji).
 */
export function traceVectorStar(ctx, cx, cy, outerR, innerR = outerR * 0.44) {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const radius = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Desenha ícone vetorial de compartilhar (caixa aberta no topo + seta para cima).
 */
function drawVectorShareIcon(ctx, x, y, size) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const cx = x + size / 2;
  const boxTop = y + size * 0.38;
  const boxBottom = y + size * 0.96;
  const boxLeft = x + size * 0.12;
  const boxRight = x + size * 0.88;
  const r = size * 0.14;

  // Seta vertical para cima
  ctx.beginPath();
  ctx.moveTo(cx, y + size * 0.64);
  ctx.lineTo(cx, y + size * 0.08);
  ctx.moveTo(cx - size * 0.22, y + size * 0.28);
  ctx.lineTo(cx, y + size * 0.08);
  ctx.lineTo(cx + size * 0.22, y + size * 0.28);
  ctx.stroke();

  // Moldura inferior aberta no topo
  ctx.beginPath();
  ctx.moveTo(boxLeft + size * 0.18, boxTop);
  ctx.lineTo(boxLeft + r, boxTop);
  ctx.quadraticCurveTo(boxLeft, boxTop, boxLeft, boxTop + r);
  ctx.lineTo(boxLeft, boxBottom - r);
  ctx.quadraticCurveTo(boxLeft, boxBottom, boxLeft + r, boxBottom);
  ctx.lineTo(boxRight - r, boxBottom);
  ctx.quadraticCurveTo(boxRight, boxBottom, boxRight, boxBottom - r);
  ctx.lineTo(boxRight, boxTop + r);
  ctx.quadraticCurveTo(boxRight, boxTop, boxRight - r, boxTop);
  ctx.lineTo(boxRight - size * 0.18, boxTop);
  ctx.stroke();

  ctx.restore();
}

/**
 * Ícone vetorial de balão com aspas para a seção "OBSERVAÇÃO" (zero emoji).
 */
function drawVectorQuoteBubbleIcon(ctx, x, y, size = 24) {
  ctx.save();
  const r = size * 0.24;
  const bh = size * 0.78;
  traceRoundedRectPath(ctx, x, y, size, bh, r);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
  ctx.fill();

  // Rabicho do balão
  ctx.beginPath();
  ctx.moveTo(x + size * 0.22, y + bh - 1);
  ctx.lineTo(x + size * 0.14, y + size);
  ctx.lineTo(x + size * 0.44, y + bh - 1);
  ctx.closePath();
  ctx.fill();

  // Aspas minimalistas internas em negativo
  ctx.fillStyle = 'rgba(18, 20, 28, 0.85)';
  ctx.fillRect(x + size * 0.28, y + bh * 0.34, size * 0.15, bh * 0.28);
  ctx.fillRect(x + size * 0.56, y + bh * 0.34, size * 0.15, bh * 0.28);
  ctx.restore();
}

/**
 * Ícones vetoriais das pílulas "Onde & Quando" (calendário, claquete, livro, controle, fone).
 */
function drawVectorPillIcon(ctx, kind, x, y, size = 22) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.66)';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.66)';
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 'calendar') {
    traceRoundedRectPath(ctx, x + 2, y + 4, size - 4, size - 6, 3.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 2, y + 9.5);
    ctx.lineTo(x + size - 2, y + 9.5);
    ctx.moveTo(x + 6.5, y + 1.5);
    ctx.lineTo(x + 6.5, y + 5.5);
    ctx.moveTo(x + size - 6.5, y + 1.5);
    ctx.lineTo(x + size - 6.5, y + 5.5);
    ctx.stroke();
  } else if (kind === 'book') {
    // Livro aberto
    const cx = x + size / 2;
    ctx.beginPath();
    ctx.moveTo(cx, y + 5);
    ctx.quadraticCurveTo(x + size * 0.25, y + 3, x + 2, y + 5);
    ctx.lineTo(x + 2, y + size - 4);
    ctx.quadraticCurveTo(x + size * 0.25, y + size - 6, cx, y + size - 3.5);
    ctx.quadraticCurveTo(x + size * 0.75, y + size - 6, x + size - 2, y + size - 4);
    ctx.lineTo(x + size - 2, y + 5);
    ctx.quadraticCurveTo(x + size * 0.75, y + 3, cx, y + 5);
    ctx.moveTo(cx, y + 5);
    ctx.lineTo(cx, y + size - 3.5);
    ctx.stroke();
  } else if (kind === 'gamepad') {
    traceRoundedRectPath(ctx, x + 1.5, y + 5.5, size - 3, size - 10, 5.5);
    ctx.stroke();
    // D-pad à esquerda
    ctx.beginPath();
    ctx.moveTo(x + 5.5, y + size / 2 + 0.5);
    ctx.lineTo(x + 9.5, y + size / 2 + 0.5);
    ctx.moveTo(x + 7.5, y + size / 2 - 1.5);
    ctx.lineTo(x + 7.5, y + size / 2 + 2.5);
    ctx.stroke();
    // 2 botões à direita
    ctx.beginPath();
    ctx.arc(x + size - 7.5, y + size / 2 - 0.8, 1.2, 0, Math.PI * 2);
    ctx.arc(x + size - 5.2, y + size / 2 + 1.6, 1.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'headphones') {
    const cx = x + size / 2;
    ctx.beginPath();
    ctx.arc(cx, y + size * 0.56, size * 0.38, Math.PI, 0, false);
    ctx.stroke();
    traceRoundedRectPath(ctx, x + 2, y + size * 0.5, 4.5, size * 0.36, 2);
    ctx.fill();
    traceRoundedRectPath(ctx, x + size - 6.5, y + size * 0.5, 4.5, size * 0.36, 2);
    ctx.fill();
  } else {
    // Claquete (Cinema / Séries / Anime)
    traceRoundedRectPath(ctx, x + 2, y + 4, size - 4, size - 6, 3);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 2, y + 9.5);
    ctx.lineTo(x + size - 2, y + 9.5);
    ctx.moveTo(x + 6.5, y + 4);
    ctx.lineTo(x + 9.5, y + 9.5);
    ctx.moveTo(x + 12.5, y + 4);
    ctx.lineTo(x + 15.5, y + 9.5);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Desenha o selo de nota pública (somente texto da fonte, estrela dourada vetorial, valor e escala).
 * Nunca desenha nem inclui logos oficiais de terceiros.
 */
function drawPublicRatingBadge(ctx, badgeRect) {
  if (!badgeRect || !badgeRect.badge) return;
  const b = badgeRect.badge;
  const sourceLabel = String(b.sourceLabel || b.source || '').trim();
  const formattedVal = String(b.formattedValue || b.value || '').trim();
  const scaleText = String(b.scaleText || b.scale || '').trim();
  if (!sourceLabel || !formattedVal) return;

  ctx.save();
  const h = badgeRect.height;
  const cy = badgeRect.y + h / 2;
  const padX = 16;
  const starR = 10;
  const gap = 10;

  ctx.font = `700 20px ${GLASS_FONT_STACK}`;
  const srcW = ctx.measureText(sourceLabel).width;
  ctx.font = `700 22px ${GLASS_FONT_STACK}`;
  const valW = ctx.measureText(formattedVal).width;
  ctx.font = `500 20px ${GLASS_FONT_STACK}`;
  const scaleW = scaleText ? ctx.measureText(scaleText).width : 0;

  const chipPadX = 10;
  const chipW = srcW + chipPadX * 2;
  const totalW = Math.min(
    badgeRect.maxWidth,
    Math.round(padX + chipW + gap + starR * 2 + 8 + valW + scaleW + padX)
  );

  // Fundo translúcido da pílula
  traceRoundedRectPath(ctx, badgeRect.x, badgeRect.y, totalW, h, h / 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.11)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Rótulo textual neutro da fonte (zero logo de terceiros)
  const chipH = h - 12;
  const chipX = badgeRect.x + 6;
  const chipY = badgeRect.y + 6;
  traceRoundedRectPath(ctx, chipX, chipY, chipW, chipH, chipH / 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.font = `700 20px ${GLASS_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(sourceLabel, chipX + chipPadX, cy + 0.5);

  // Estrela dourada vetorial
  const starCx = chipX + chipW + gap + starR;
  traceVectorStar(ctx, starCx, cy, starR);
  ctx.fillStyle = 'rgb(250, 204, 21)';
  ctx.fill();

  // Valor em branco bold + escala em cinza
  const valX = starCx + starR + 8;
  ctx.fillStyle = 'rgb(255, 255, 255)';
  ctx.font = `700 22px ${GLASS_FONT_STACK}`;
  ctx.fillText(formattedVal, valX, cy + 0.5);

  if (scaleText) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
    ctx.font = `500 20px ${GLASS_FONT_STACK}`;
    ctx.fillText(scaleText, valX + valW + 1, cy + 0.5);
  }

  ctx.restore();
}

/**
 * Logo vetorial minimalista do OmniPrism (prisma triangular geométrico com faceta de luz, zero emoji).
 */
export function drawOmniPrismHeaderLogo(ctx, cx, cy, size = 22) {
  const half = size / 2;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Triângulo externo do prisma
  ctx.beginPath();
  ctx.moveTo(cx, cy - half * 0.92);
  ctx.lineTo(cx + half * 0.94, cy + half * 0.78);
  ctx.lineTo(cx - half * 0.94, cy + half * 0.78);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineWidth = Math.max(1.5, size * 0.085);
  ctx.stroke();

  // Faceta interna nítida do prisma
  ctx.beginPath();
  ctx.moveTo(cx, cy - half * 0.92);
  ctx.lineTo(cx + half * 0.22, cy + half * 0.78);
  ctx.moveTo(cx - half * 0.42, cy + half * 0.18);
  ctx.lineTo(cx + half * 0.56, cy + half * 0.18);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = Math.max(1.1, size * 0.06);
  ctx.stroke();

  ctx.restore();
}

const REACTION_TAG_TONE_STYLES = Object.freeze({
  positive: Object.freeze({
    bg: 'rgba(16, 185, 129, 0.20)',
    border: 'rgba(52, 211, 153, 0.44)',
    text: 'rgba(236, 253, 245, 0.96)',
  }),
  neutral: Object.freeze({
    bg: 'rgba(148, 163, 184, 0.20)',
    border: 'rgba(203, 213, 225, 0.36)',
    text: 'rgba(241, 245, 249, 0.95)',
  }),
  negative: Object.freeze({
    bg: 'rgba(244, 63, 94, 0.20)',
    border: 'rgba(251, 113, 133, 0.44)',
    text: 'rgba(255, 241, 242, 0.96)',
  }),
});

/**
 * Desenha as seções de conteúdo do cartão (selo público, observação, tags de sentimento,
 * pílulas de datas/desisti/plataforma com emblema colorido e rodapé/motivo) somente quando presentes.
 */
function drawGlassCardContentSections(
  ctx,
  layout,
  model,
  motifModule = null,
  platformBadgesModule = null
) {
  if (layout.hero?.publicBadge) {
    drawPublicRatingBadge(ctx, layout.hero.publicBadge);
  }

  if (layout.note && layout.note.lines.length > 0) {
    const n = layout.note;
    ctx.save();
    const iconSize = 24;
    drawVectorQuoteBubbleIcon(ctx, n.x, n.headerY + 2, iconSize);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
    ctx.font = `600 ${GLASS_CARD_METRICS.noteHeaderFontSize}px ${GLASS_FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('OBSERVAÇÃO', n.x + iconSize + 10, n.headerY);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.font = `400 ${n.fontSize}px ${GLASS_FONT_STACK}`;
    n.lines.forEach((line, idx) => {
      ctx.fillText(line, n.x, n.textY + idx * n.lineHeight);
    });
    ctx.restore();
  }

  if (layout.tags && layout.tags.items.length > 0) {
    for (const tag of layout.tags.items) {
      const toneStyle = REACTION_TAG_TONE_STYLES[tag.tone] || REACTION_TAG_TONE_STYLES.neutral;
      ctx.save();
      traceRoundedRectPath(ctx, tag.x, tag.y, tag.width, tag.height, tag.height / 2);
      ctx.fillStyle = toneStyle.bg;
      ctx.fill();
      ctx.strokeStyle = toneStyle.border;
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.fillStyle = toneStyle.text;
      ctx.font = `600 ${tag.fontSize}px ${GLASS_FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag.label, tag.x + tag.padX, tag.y + tag.height / 2 + 0.5);
      ctx.restore();
    }
  }

  if (layout.pills && layout.pills.items.length > 0) {
    const padX = 18;
    const iconGap = 10;

    for (const p of layout.pills.items) {
      const isDropped = p.tone === 'dropped' || p.id === 'dropped';
      const iconSize = p.iconWidth || (p.platformBadge ? 26 : 22);
      ctx.save();
      traceRoundedRectPath(ctx, p.x, p.y, p.width, p.height, p.height / 2);
      ctx.fillStyle = isDropped ? 'rgba(244, 63, 94, 0.22)' : 'rgba(255, 255, 255, 0.10)';
      ctx.fill();
      ctx.strokeStyle = isDropped ? 'rgba(251, 113, 133, 0.45)' : 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const cy = p.y + p.height / 2;
      if (p.platformBadge && typeof platformBadgesModule?.drawPlatformSquircleBadge === 'function') {
        platformBadgesModule.drawPlatformSquircleBadge(
          ctx,
          p.platformBadge,
          p.x + padX,
          cy - iconSize / 2,
          iconSize
        );
      } else if (isDropped) {
        // Ícone vetorial discreto de pausa/desistência (círculo + barra diagonal)
        ctx.strokeStyle = 'rgba(253, 164, 175, 0.95)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x + padX + iconSize / 2, cy, iconSize * 0.38, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(p.x + padX + iconSize * 0.24, cy + iconSize * 0.26);
        ctx.lineTo(p.x + padX + iconSize * 0.76, cy - iconSize * 0.26);
        ctx.stroke();
      } else {
        drawVectorPillIcon(ctx, p.icon || 'calendar', p.x + padX, cy - iconSize / 2, iconSize);
      }

      let tx = p.x + padX + iconSize + iconGap;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      if (p.labelPart) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
        ctx.font = `400 ${GLASS_CARD_METRICS.pillFontSize}px ${GLASS_FONT_STACK}`;
        ctx.fillText(p.labelPart, tx, cy + 0.5);
        tx += p.labelWidth;
      }

      ctx.fillStyle = isDropped ? 'rgba(255, 228, 230, 0.98)' : 'rgba(255, 255, 255, 0.96)';
      ctx.font = `600 ${GLASS_CARD_METRICS.pillFontSize}px ${GLASS_FONT_STACK}`;
      ctx.fillText(String(p.value || ''), tx, cy + 0.5);
      ctx.restore();
    }
  }

  if (layout.footer) {
    const f = layout.footer;
    ctx.save();
    // Divisor 1px do rodapé
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(f.divider.x, f.divider.y, f.divider.width, f.divider.height);

    // Motivo decorativo determinístico por mundo
    if (f.motifRect && model?.footer?.motif && typeof motifModule?.drawShareCardMotif === 'function') {
      motifModule.drawShareCardMotif(ctx, f.motifRect, model.footer.motif);
    }

    // Assinatura vetorial própria OmniPrism
    if (f.brandText) {
      const markSize = 20;
      const markGap = 10;
      ctx.font = `500 ${f.brandFontSize}px ${GLASS_FONT_STACK}`;
      const textW = ctx.measureText(f.brandText).width;
      const totalBrandW = markSize + markGap + textW;
      const startX = f.centerX - totalBrandW / 2;

      if (typeof motifModule?.drawOmniPrismFooterMark === 'function') {
        motifModule.drawOmniPrismFooterMark(ctx, startX + markSize / 2, f.brandY, markSize);
      }

      ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(f.brandText, startX + markSize + markGap, f.brandY + 0.5);
    }
    ctx.restore();
  }
}

/**
 * Blur por reduções sucessivas de escala (metade a cada passo até ~1/16, imageSmoothingQuality 'high').
 * NUNCA usa `ctx.filter`.
 * Preserva cor uniforme sem escurecer bordas.
 */
export function createSteppedBlurredCanvas(
  sourceCanvas,
  {
    steps = 4,
    createCanvas = defaultCreateCanvas,
  } = {}
) {
  const srcW = Math.max(1, Math.round(Number(sourceCanvas?.width) || 1));
  const srcH = Math.max(1, Math.round(Number(sourceCanvas?.height) || 1));
  const safeSteps = Math.max(1, Math.min(6, Math.floor(Number(steps) || 4)));

  let current = sourceCanvas;
  const intermediates = [];

  try {
    let curW = srcW;
    let curH = srcH;

    for (let i = 0; i < safeSteps; i += 1) {
      const nextW = Math.max(1, Math.round(curW / 2));
      const nextH = Math.max(1, Math.round(curH / 2));
      const stepCanvas = createCanvas(nextW, nextH);
      if (!stepCanvas) break;
      const stepCtx = stepCanvas.getContext('2d');
      if (!stepCtx) {
        releaseCanvasMemory(stepCanvas);
        break;
      }
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = 'high';
      stepCtx.drawImage(current, 0, 0, curW, curH, 0, 0, nextW, nextH);

      if (current !== sourceCanvas) {
        intermediates.push(current);
      }
      current = stepCanvas;
      curW = nextW;
      curH = nextH;
      if (curW <= 1 && curH <= 1) break;
    }

    // Libera passos intermediários descartados, devolvendo apenas o canvas final reduzido
    for (const c of intermediates) {
      releaseCanvasMemory(c);
    }
    return current;
  } catch (err) {
    for (const c of intermediates) {
      releaseCanvasMemory(c);
    }
    if (current !== sourceCanvas) {
      releaseCanvasMemory(current);
    }
    throw err;
  }
}

/**
 * Desenha o fundo completo (arte própria, backdrop, capa com blur leve ou gradiente do mundo)
 * + vinheta suave em `targetCtx` (dimensões lógicas `width × height`).
 */
function paintBackgroundToContext(
  ctx,
  bgSource,
  width,
  height,
  { createCanvas = defaultCreateCanvas, blurLevel = 'medium' } = {}
) {
  const domain = normalizeDomainId(bgSource?.domain || 'cinema');
  const stops = WORLD_GRADIENT_STOPS[domain] || WORLD_GRADIENT_STOPS.cinema;
  const meta = getDomainMeta(domain);
  const blurSpec = GLASS_BLUR_LEVELS[normalizeGlassBlurLevel(blurLevel)] || GLASS_BLUR_LEVELS.medium;

  // Base gradiente do mundo (usada como fundo principal ou base sob imagem)
  const grad = ctx.createLinearGradient(0, 0, width * 0.85, height);
  grad.addColorStop(0, stops[0]);
  grad.addColorStop(0.55, stops[1]);
  grad.addColorStop(1, stops[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  if (bgSource?.kind === 'gradient' || !bgSource?.image) {
    // Halo radial sutil na cor do mundo
    const halo = ctx.createRadialGradient(
      width * 0.58,
      height * 0.42,
      width * 0.05,
      width * 0.58,
      height * 0.42,
      width * 0.72
    );
    halo.addColorStop(0, meta?.beamHex ? `${meta.beamHex}38` : 'rgba(245, 158, 11, 0.22)');
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
  } else {
    const { width: iw, height: ih } = getDrawableDimensions(bgSource.image);
    const crop = computeCoverCropRect(iw, ih, width, height);
    if (crop) {
      const bgBlurSteps = bgSource.lightBlur ? blurSpec.coverBgSteps : blurSpec.photoBgSteps;
      if (bgBlurSteps > 0) {
        // Desfoque configurável por reduções sucessivas offscreen (zero ctx.filter)
        const tempCover = createCanvas(width, height);
        let smallBlur = null;
        try {
          if (tempCover) {
            const tCtx = tempCover.getContext('2d');
            tCtx.imageSmoothingEnabled = true;
            tCtx.imageSmoothingQuality = 'high';
            tCtx.drawImage(
              bgSource.image,
              crop.sx,
              crop.sy,
              crop.sw,
              crop.sh,
              0,
              0,
              width,
              height
            );
            smallBlur = createSteppedBlurredCanvas(tempCover, { steps: bgBlurSteps, createCanvas });
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(smallBlur, 0, 0, smallBlur.width, smallBlur.height, 0, 0, width, height);
          }
        } finally {
          if (smallBlur && smallBlur !== tempCover) releaseCanvasMemory(smallBlur);
          releaseCanvasMemory(tempCover);
        }
      } else {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          bgSource.image,
          crop.sx,
          crop.sy,
          crop.sw,
          crop.sh,
          0,
          0,
          width,
          height
        );
      }
    }
  }

  // Vinheta suave nas bordas (preserva o centro nítido)
  const vignette = ctx.createRadialGradient(
    width / 2,
    height / 2,
    Math.min(width, height) * 0.25,
    width / 2,
    height / 2,
    Math.max(width, height) * 0.78
  );
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.38)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Amostra a área atrás do cartão em offscreen 24×24 via `getImageData`
 * e resolve o menor alpha do véu escuro garantindo WCAG AA.
 * Se `getImageData` lançar (canvas contaminado), retorna alpha fallback 0.55.
 */
export function sampleGlassCardRegionContrast(
  bgCanvas,
  cardRect,
  {
    canvasWidth = 1080,
    canvasHeight = 1920,
    createCanvas = defaultCreateCanvas,
    veilMode = 'auto',
  } = {}
) {
  const sampleSize = 24;
  let sampleCanvas = null;
  try {
    sampleCanvas = createCanvas(sampleSize, sampleSize);
    if (!sampleCanvas) {
      return {
        darkAlpha: GLASS_CARD_METRICS.veilTaintedFallbackAlpha,
        whiteVeilAlpha: GLASS_CARD_METRICS.veilWhiteAlpha,
        primaryContrast: 7,
        secondaryContrast: 3.5,
        usedFallback: true,
      };
    }
    const sCtx = sampleCanvas.getContext('2d');
    if (!sCtx || typeof sCtx.getImageData !== 'function') {
      return {
        darkAlpha: GLASS_CARD_METRICS.veilTaintedFallbackAlpha,
        whiteVeilAlpha: GLASS_CARD_METRICS.veilWhiteAlpha,
        primaryContrast: 7,
        secondaryContrast: 3.5,
        usedFallback: true,
      };
    }

    const scaleX = (bgCanvas.width || canvasWidth) / canvasWidth;
    const scaleY = (bgCanvas.height || canvasHeight) / canvasHeight;
    sCtx.drawImage(
      bgCanvas,
      Math.max(0, cardRect.x * scaleX),
      Math.max(0, cardRect.y * scaleY),
      Math.max(1, cardRect.width * scaleX),
      Math.max(1, cardRect.height * scaleY),
      0,
      0,
      sampleSize,
      sampleSize
    );

    const imgData = sCtx.getImageData(0, 0, sampleSize, sampleSize);
    const solved = solveAdaptiveGlassVeilAlpha(imgData?.data);

    // Suporte antecipado aos modos de véu (auto / light / dark) da Parte 2 mantendo WCAG AA
    if (veilMode === 'dark') {
      return {
        ...solved,
        darkAlpha: Math.min(GLASS_CARD_METRICS.veilDarkMaxAlpha, Math.max(solved.darkAlpha, 0.56)),
      };
    }
    if (veilMode === 'light') {
      return {
        ...solved,
        whiteVeilAlpha: 0.14,
      };
    }
    return solved;
  } catch {
    return {
      darkAlpha: GLASS_CARD_METRICS.veilTaintedFallbackAlpha,
      whiteVeilAlpha: GLASS_CARD_METRICS.veilWhiteAlpha,
      primaryContrast: 7,
      secondaryContrast: 3.5,
      usedFallback: true,
    };
  } finally {
    releaseCanvasMemory(sampleCanvas);
  }
}

/**
 * Desenha placeholder tipográfico limpo (iniciais + cor do mundo) quando não há capa segura.
 */
function drawTypographicCoverPlaceholder(ctx, coverRect, title, domain) {
  const meta = getDomainMeta(normalizeDomainId(domain));
  const stops = WORLD_GRADIENT_STOPS[normalizeDomainId(domain)] || WORLD_GRADIENT_STOPS.cinema;
  const g = ctx.createLinearGradient(
    coverRect.x,
    coverRect.y,
    coverRect.x + coverRect.width,
    coverRect.y + coverRect.height
  );
  g.addColorStop(0, stops[0]);
  g.addColorStop(1, stops[1]);
  ctx.fillStyle = g;
  ctx.fillRect(coverRect.x, coverRect.y, coverRect.width, coverRect.height);

  // Filete superior na cor do mundo
  ctx.fillStyle = meta?.beamHex || 'rgba(255,255,255,0.6)';
  ctx.fillRect(coverRect.x, coverRect.y, coverRect.width, 6);

  // Iniciais da obra
  const words = String(title || 'OP')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : String(title || 'OP').trim().slice(0, 2).toUpperCase();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
  ctx.font = `700 68px ${GLASS_FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials, coverRect.x + coverRect.width / 2, coverRect.y + coverRect.height / 2);
}

/**
 * Converte uma obra crua em modelo mínimo da Parte 1 (sem placeholders de blocos da Parte 2).
 * Na Parte 2, `buildShareModel` fornecerá o modelo completo (com observação, selo, pílulas, motivo).
 */
export function buildFoundationGlassModel(work = {}, { domainOverride = null } = {}) {
  const domain = normalizeDomainId(domainOverride || inferDomainFromWork(work));
  const title = String(work?.title || 'Sem título').trim() || 'Sem título';
  const year = work?.releaseYear ? String(work.releaseYear).trim() : '';
  const creator = String(
    work?.director || work?.author || work?.studio || work?.creator || ''
  ).trim();
  const subtitleParts = [year, creator].filter(Boolean);
  const subtitle = subtitleParts.join(' • ');

  const ratingState = resolveWorkRatingState(work);
  const personalRating =
    ratingState.hasConfirmedRating && ratingState.stars !== null && ratingState.stars > 0
      ? {
          hasRating: true,
          stars: ratingState.stars,
          formattedValue: `${formatStarsNumber(ratingState.stars).replace('.', ',')}/5`,
        }
      : null;

  return {
    domain,
    title,
    subtitle,
    personalRating,
  };
}

/**
 * FASE 3 — Desenha o Cartão Glass (Fundação Parte 1) em `targetCanvas`.
 * Suporta `scale = 0.5` para pré-visualização e `scale = 1` (tamanho fixo 1080×H) para export.
 * NUNCA usa `ctx.filter` nem `devicePixelRatio`.
 */
export function drawGlassCardToCanvas(
  targetCanvas,
  model,
  {
    format = 'story',
    scale = 1,
    coverImage = null,
    backgroundSource = null,
    veilMode = 'auto',
    blurLevel = 'medium',
    createCanvas = defaultCreateCanvas,
    motifModule = null,
    platformBadgesModule = null,
    onDrawExtraSections = null,
  } = {}
) {
  const fmt = getGlassFormatConfig(format);
  const blurSpec = GLASS_BLUR_LEVELS[normalizeGlassBlurLevel(blurLevel)] || GLASS_BLUR_LEVELS.medium;
  const safeScale = Math.max(0.25, Math.min(1, Number(scale) || 1));
  const clamped = clampCanvasDimensions(
    Math.round(fmt.width * safeScale),
    Math.round(fmt.height * safeScale),
    GLASS_MAX_CANVAS_PIXELS
  );

  targetCanvas.width = clamped.width;
  targetCanvas.height = clamped.height;
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return null;

  const effectiveScaleX = clamped.width / fmt.width;
  const effectiveScaleY = clamped.height / fmt.height;

  // Medidor real de texto no contexto 2D (no espaço lógico de 1080)
  const measureTextFn = (text, { fontSize, fontWeight, fontFamily }) => {
    ctx.save();
    ctx.font = `${fontWeight || 400} ${fontSize || 32}px ${fontFamily || GLASS_FONT_STACK}`;
    const w = ctx.measureText(String(text ?? '')).width;
    ctx.restore();
    return w;
  };

  // FASE 2: Layout Puro
  const layout = computeGlassCardLayout(model, {
    format: fmt.id,
    measureText: measureTextFn,
  });

  const bgSpec = backgroundSource || {
    kind: 'gradient',
    image: null,
    domain: layout.domain,
    lightBlur: false,
  };

  let bgCanvas = null;
  let blurredSmallCanvas = null;

  try {
    // 1. Renderiza o fundo nítido em offscreen do tamanho do canvas final
    bgCanvas = createCanvas(clamped.width, clamped.height);
    const bgCtx = bgCanvas ? bgCanvas.getContext('2d') : null;
    if (bgCanvas && bgCtx) {
      bgCtx.save();
      bgCtx.scale(effectiveScaleX, effectiveScaleY);
      paintBackgroundToContext(bgCtx, bgSpec, fmt.width, fmt.height, {
        createCanvas,
        blurLevel: blurSpec.id,
      });
      bgCtx.restore();

      // Copia fundo para o canvas principal
      ctx.drawImage(bgCanvas, 0, 0);
    } else {
      ctx.save();
      ctx.scale(effectiveScaleX, effectiveScaleY);
      paintBackgroundToContext(ctx, bgSpec, fmt.width, fmt.height, {
        createCanvas,
        blurLevel: blurSpec.id,
      });
      ctx.restore();
    }

    // 2. Amostra contraste WCAG 24x24 atrás do cartão
    const veilInfo = bgCanvas
      ? sampleGlassCardRegionContrast(bgCanvas, layout.card, {
          canvasWidth: fmt.width,
          canvasHeight: fmt.height,
          createCanvas,
          veilMode,
        })
      : {
          darkAlpha: GLASS_CARD_METRICS.veilTaintedFallbackAlpha,
          whiteVeilAlpha: GLASS_CARD_METRICS.veilWhiteAlpha,
          primaryContrast: 7,
          secondaryContrast: 3.5,
          usedFallback: true,
        };

    // 3. Prepara fundo do vidro cobrindo o CANVAS INTEIRO (reduções sucessivas configuráveis, zero ctx.filter)
    if (bgCanvas) {
      blurredSmallCanvas =
        blurSpec.glassSteps > 0
          ? createSteppedBlurredCanvas(bgCanvas, {
              steps: blurSpec.glassSteps,
              createCanvas,
            })
          : bgCanvas;
    }

    ctx.save();
    ctx.scale(effectiveScaleX, effectiveScaleY);

    const { card, header, hero, divider } = layout;

    // 4. Sombra externa difusa do cartão
    ctx.save();
    traceRoundedRectPath(ctx, card.x, card.y, card.width, card.height, card.radius);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.44)';
    ctx.shadowBlur = 48;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 22;
    ctx.fillStyle = 'rgba(10, 12, 18, 0.35)';
    ctx.fill();
    ctx.restore();

    // 5. VIDRO (apenas dentro do cartão: clip no retângulo arredondado, desenhando blur do canvas inteiro!)
    ctx.save();
    traceRoundedRectPath(ctx, card.x, card.y, card.width, card.height, card.radius);
    ctx.clip();

    if (blurredSmallCanvas) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        blurredSmallCanvas,
        0,
        0,
        blurredSmallCanvas.width,
        blurredSmallCanvas.height,
        0,
        0,
        fmt.width,
        fmt.height
      );
    }

    // Véu de vidro: branco ~8% + escuro adaptativo (WCAG AA)
    ctx.fillStyle = `rgba(255, 255, 255, ${veilInfo.whiteVeilAlpha})`;
    ctx.fillRect(card.x, card.y, card.width, card.height);

    ctx.fillStyle = `rgba(10, 12, 18, ${veilInfo.darkAlpha})`;
    ctx.fillRect(card.x, card.y, card.width, card.height);
    ctx.restore();

    // 6. Borda 1.5px com gradiente especular (0.28 topo-esquerda -> 0.10 base-direita)
    ctx.save();
    traceRoundedRectPath(ctx, card.x, card.y, card.width, card.height, card.radius);
    const borderGrad = ctx.createLinearGradient(
      card.x,
      card.y,
      card.x + card.width,
      card.y + card.height
    );
    borderGrad.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
    borderGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)');
    borderGrad.addColorStop(1, 'rgba(255, 255, 255, 0.10)');
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = GLASS_CARD_METRICS.borderWidth;
    ctx.stroke();
    ctx.restore();

    // 7. Cabeçalho: pílula "REVIEW OMNIPRISM" com logo vetorial minimalista do prisma (sem ícone de compartilhar)
    const pill = header.pill;
    ctx.save();
    traceRoundedRectPath(ctx, pill.x, pill.y, pill.width, pill.height, pill.radius);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.13)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    drawOmniPrismHeaderLogo(
      ctx,
      pill.logoCx ?? pill.starCx,
      pill.logoCy ?? pill.starCy,
      pill.logoSize ?? pill.starRadius * 2
    );

    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.font = `600 ${pill.fontSize}px ${GLASS_FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(pill.label, pill.textX, pill.textY + 1);
    ctx.restore();

    // 8. Capa com sombra suave, raio 20 e recorte cover centralizado (nunca estica)
    const cov = hero.cover;
    ctx.save();
    traceRoundedRectPath(ctx, cov.x, cov.y, cov.width, cov.height, cov.radius);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fill();
    ctx.restore();

    ctx.save();
    traceRoundedRectPath(ctx, cov.x, cov.y, cov.width, cov.height, cov.radius);
    ctx.clip();
    const { width: covW, height: covH } = getDrawableDimensions(coverImage);
    const coverCrop = computeCoverCropRect(covW, covH, cov.width, cov.height);
    if (coverImage && coverCrop) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        coverImage,
        coverCrop.sx,
        coverCrop.sy,
        coverCrop.sw,
        coverCrop.sh,
        cov.x,
        cov.y,
        cov.width,
        cov.height
      );
    } else {
      drawTypographicCoverPlaceholder(ctx, cov, model?.title, layout.domain);
    }
    ctx.restore();

    // Brilho fino na borda da capa
    ctx.save();
    traceRoundedRectPath(ctx, cov.x, cov.y, cov.width, cov.height, cov.radius);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 9. Título (bold 46 -> 36, máx 2 linhas)
    ctx.save();
    ctx.fillStyle = 'rgb(255, 255, 255)';
    ctx.font = `${hero.title.fontWeight} ${hero.title.fontSize}px ${GLASS_FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    hero.title.lines.forEach((line, idx) => {
      ctx.fillText(line, hero.title.x, hero.title.y + idx * hero.title.lineHeight);
    });
    ctx.restore();

    // 10. Subtítulo (~30px, branco 55%)
    if (hero.subtitle && hero.subtitle.lines.length > 0) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.font = `${hero.subtitle.fontWeight} ${hero.subtitle.fontSize}px ${GLASS_FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      hero.subtitle.lines.forEach((line, idx) => {
        ctx.fillText(line, hero.subtitle.x, hero.subtitle.y + idx * hero.subtitle.lineHeight);
      });
      ctx.restore();
    }

    // 11. "Minha nota:" + estrela dourada vetorial + nota bold tabular-nums (omitida se sem nota)
    if (hero.personalRating) {
      const pr = hero.personalRating;
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.font = `500 ${pr.labelFontSize}px ${GLASS_FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(pr.prefixLabel, pr.x, pr.centerY);

      traceVectorStar(ctx, pr.starCx, pr.starCy, pr.starRadius);
      ctx.fillStyle = 'rgb(250, 204, 21)';
      ctx.fill();

      ctx.fillStyle = 'rgb(255, 255, 255)';
      ctx.font = `700 ${pr.valueFontSize}px ${GLASS_FONT_STACK}`;
      ctx.fillText(pr.valueText, pr.valueX, pr.centerY);
      ctx.restore();
    }

    // 12. Divisor 1px rgba(255,255,255,0.18)
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(divider.x, divider.y, divider.width, divider.height);
    ctx.restore();

    // Seções de conteúdo (selo público, observação, tags de sentimento, pílulas com emblemas e rodapé)
    drawGlassCardContentSections(ctx, layout, model, motifModule, platformBadgesModule);

    // Gancho extensível opcional
    if (typeof onDrawExtraSections === 'function') {
      onDrawExtraSections(ctx, layout, model);
    }

    ctx.restore();

    return {
      layout,
      veil: veilInfo,
      backgroundKind: bgSpec.kind,
      blurLevel: blurSpec.id,
      blurSteps: blurSpec.glassSteps,
      width: clamped.width,
      height: clamped.height,
    };
  } finally {
    if (blurredSmallCanvas && blurredSmallCanvas !== bgCanvas) {
      releaseCanvasMemory(blurredSmallCanvas);
    }
    releaseCanvasMemory(bgCanvas);
  }
}

function dataUrlToPngBlob(dataUrl) {
  const clean = String(dataUrl || '');
  const commaIdx = clean.indexOf(',');
  if (commaIdx < 0) return null;
  const header = clean.slice(0, commaIdx);
  const base64 = clean.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary =
    typeof atob === 'function'
      ? atob(base64)
      : Buffer.from(base64, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Exporta canvas para PNG Blob com fallback seguro para `toDataURL` quando `toBlob` retorna null (Safari).
 */
export async function exportGlassCanvasToPngBlob(canvas) {
  if (!canvas) return null;

  if (typeof canvas.toBlob === 'function') {
    try {
      const blob = await new Promise((resolve) => {
        try {
          canvas.toBlob((result) => resolve(result || null), 'image/png');
        } catch {
          resolve(null);
        }
      });
      if (blob) return blob;
    } catch {
      // Cai para fallback toDataURL
    }
  }

  if (typeof canvas.toDataURL === 'function') {
    try {
      const dataUrl = canvas.toDataURL('image/png');
      return dataUrlToPngBlob(dataUrl);
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Pipeline completo assíncrono (Fases 1 -> 2 -> 3) com cancelamento por token,
 * escala 0.5 (preview) ou 1.0 (export), liberação de ObjectURLs e canvases em finally.
 */
export async function renderGlassCardPipeline({
  canvas,
  work = {},
  model = null,
  format = 'story',
  mode = 'preview',
  backgroundMode = 'auto',
  customBackgroundImage = null,
  customBackgroundBlob = null,
  backdropImage = null,
  coverImageOverride = null,
  veilMode = 'auto',
  blurLevel = 'medium',
  renderController = null,
  createCanvas = defaultCreateCanvas,
  fontFaceSet = typeof document !== 'undefined' ? document.fonts : null,
  coverResolverOptions = {},
  onDrawExtraSections = null,
} = {}) {
  const guard = renderController ? renderController.begin() : { token: 0, isCancelled: () => false };
  const releases = [];
  const cleanup = () => {
    while (releases.length > 0) {
      const fn = releases.pop();
      try {
        fn?.();
      } catch {
        // Ignora
      }
    }
  };

  try {
    // Fase 1A: aguarda fontes (máx 1500ms)
    await waitForGlassFontsReady({ fontFaceSet });
    if (guard.isCancelled()) return { cancelled: true, token: guard.token };

    const resolvedModel = model || buildFoundationGlassModel(work);
    const hasPlatformBadge = Array.isArray(resolvedModel?.pills)
      ? resolvedModel.pills.some((p) => Boolean(p?.platformBadge))
      : false;
    const [motifModule, platformBadgesModule] = await Promise.all([
      resolvedModel?.footer ? import('./shareCardMotifs.js') : Promise.resolve(null),
      hasPlatformBadge ? import('./platformBadges.js') : Promise.resolve(null),
    ]);
    if (guard.isCancelled()) return { cancelled: true, token: guard.token };

    // Fase 1B: capa sem taint
    let coverImg = coverImageOverride;
    if (!coverImg) {
      const covRes = await resolveGlassCoverImage(work, coverResolverOptions);
      if (covRes.release) releases.push(covRes.release);
      if (guard.isCancelled()) return { cancelled: true, token: guard.token };
      coverImg = covRes.image;
    }

    // Fase 1C: fundo
    const bgRes = await resolveGlassBackgroundSource({
      mode: backgroundMode,
      customImage: customBackgroundImage,
      customBlob: customBackgroundBlob,
      backdropImage,
      backdropUrl: work?.backdropUrl || '',
      coverImage: coverImg,
      domain: resolvedModel.domain,
      ...coverResolverOptions,
    });
    if (bgRes.release) releases.push(bgRes.release);
    if (guard.isCancelled()) return { cancelled: true, token: guard.token };

    const scale = mode === 'export' ? 1 : GLASS_PREVIEW_SCALE;
    const isTempCanvas = !canvas;
    const fmt = getGlassFormatConfig(format);
    const target = canvas || createCanvas(fmt.width * scale, fmt.height * scale);
    if (!target) {
      return { cancelled: false, token: guard.token, blob: null, result: null };
    }

    try {
      const result = drawGlassCardToCanvas(target, resolvedModel, {
        format,
        scale,
        coverImage: coverImg,
        backgroundSource: bgRes,
        veilMode,
        blurLevel,
        createCanvas,
        motifModule,
        platformBadgesModule,
        onDrawExtraSections,
      });

      if (guard.isCancelled()) {
        return { cancelled: true, token: guard.token };
      }

      if (mode === 'export') {
        const blob = await exportGlassCanvasToPngBlob(target);
        if (guard.isCancelled()) {
          return { cancelled: true, token: guard.token };
        }
        return { cancelled: false, token: guard.token, blob, result };
      }

      return { cancelled: false, token: guard.token, blob: null, result };
    } finally {
      if (isTempCanvas) {
        releaseCanvasMemory(target);
      }
    }
  } finally {
    cleanup();
  }
}
