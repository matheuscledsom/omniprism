/**
 * Processamento de mídia, limites e sanitização de metadados para Publicações do Perfil (v2.8.0 — Fase 4).
 *
 * Regras:
 * - Limite de 1 a 10 imagens por publicação (posts só de texto legados continuam suportados).
 * - Imagens estáticas reduzidas no import para lado maior <= 1440 px (JPEG/WebP ~0,85)
 *   + miniatura para a grade (lado maior <= 360 px).
 * - GIF aceito até 5 MB sem recompressão; acima de 5 MB retorna erro visível.
 * - NUNCA grava Blob nem Base64 data: URL no localStorage ou backup v2.
 */

import {
  MISSING_LOCAL_MEDIA_LABEL,
  POSTS_MIGRATED_FLAG_KEY,
  POST_MAX_IMAGES,
  countPostMedia,
  hasLocalPostMediaBlobs,
  isAnyDataUrl,
  isDataImageUrl,
  sanitizePostForMetadataOnly,
} from './profilePostMeta.js';

export {
  MISSING_LOCAL_MEDIA_LABEL,
  POSTS_MIGRATED_FLAG_KEY,
  POST_MAX_IMAGES,
  countPostMedia,
  hasLocalPostMediaBlobs,
  isAnyDataUrl,
  isDataImageUrl,
  sanitizePostForMetadataOnly,
};

export const POST_MAX_IMAGE_EDGE_PX = 1440;
export const POST_THUMB_MAX_EDGE_PX = 360;
export const POST_IMAGE_QUALITY = 0.85;
export const POST_THUMB_QUALITY = 0.8;
export const POST_GIF_MAX_BYTES = 5 * 1024 * 1024;

export function formatBytesShortPtBr(bytes) {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe >= 1024 * 1024) {
    const mb = safe / (1024 * 1024);
    return `${new Intl.NumberFormat('pt-BR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(mb)} MB`;
  }
  const kb = Math.max(1, Math.round(safe / 1024));
  return `${kb} KB`;
}

export function computeScaledDimensions(width, height, maxEdge = POST_MAX_IMAGE_EDGE_PX) {
  const safeW = Math.max(1, Math.round(Number(width) || 1));
  const safeH = Math.max(1, Math.round(Number(height) || 1));
  const safeMax = Math.max(1, Math.round(Number(maxEdge) || POST_MAX_IMAGE_EDGE_PX));
  const longest = Math.max(safeW, safeH);
  if (longest <= safeMax) {
    return { w: safeW, h: safeH };
  }
  const ratio = safeMax / longest;
  return {
    w: Math.max(1, Math.round(safeW * ratio)),
    h: Math.max(1, Math.round(safeH * ratio)),
  };
}

export function validateMediaSelectionCount(existingCount = 0, addingCount = 0) {
  const current = Math.max(0, Math.round(Number(existingCount) || 0));
  const incoming = Math.max(0, Math.round(Number(addingCount) || 0));
  if (current + incoming > POST_MAX_IMAGES) {
    const remaining = Math.max(0, POST_MAX_IMAGES - current);
    const message =
      remaining === 0
        ? `Limite máximo de ${POST_MAX_IMAGES} imagens por publicação atingido.`
        : `Limite de ${POST_MAX_IMAGES} imagens por publicação (você ainda pode adicionar ${remaining}).`;
    return { ok: false, error: message, remaining };
  }
  return { ok: true, remaining: Math.max(0, POST_MAX_IMAGES - (current + incoming)) };
}

export function isGifBlobOrFile(file) {
  if (!file || typeof file !== 'object') return false;
  const mime = String(file.type || '').toLowerCase();
  if (mime === 'image/gif') return true;
  const name = String(file.name || '').toLowerCase();
  return /\.gif$/i.test(name);
}

export function validatePostImageFile(file) {
  if (!file || typeof file !== 'object') {
    return { ok: false, error: 'Arquivo de imagem inválido.' };
  }
  const mime = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  const looksLikeImage =
    mime.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp)$/i.test(name);
  if (!looksLikeImage) {
    return {
      ok: false,
      error: `Formato não suportado (${file.name || mime || 'desconhecido'}). Escolha imagens JPG, PNG, WebP ou GIF.`,
    };
  }
  const size = Math.max(0, Number(file.size) || 0);
  if (size === 0) {
    return {
      ok: false,
      error: `A imagem "${file.name || 'selecionada'}" está vazia e não pôde ser lida.`,
    };
  }
  if (isGifBlobOrFile(file) && size > POST_GIF_MAX_BYTES) {
    return {
      ok: false,
      error: `GIF "${file.name || 'selecionado'}" tem ${formatBytesShortPtBr(size)} e excede o limite de 5 MB sem recompressão.`,
    };
  }
  return { ok: true, isGif: isGifBlobOrFile(file) };
}

export function reorderPostMedia(mediaList = [], fromIndex, toIndex) {
  const list = Array.isArray(mediaList) ? [...mediaList] : [];
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return list.map((item, idx) => ({ ...item, order: idx }));
  }
  const [moved] = list.splice(fromIndex, 1);
  list.splice(toIndex, 0, moved);
  return list.map((item, idx) => ({ ...item, order: idx }));
}

export function dataUrlToBlob(dataUrl) {
  if (!isDataImageUrl(dataUrl)) {
    throw new Error('Conteúdo de imagem Base64 inválido.');
  }
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Formato de imagem Base64 malformado.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;]+)/i);
  const mimeType = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
  const isBase64 = /;base64/i.test(header);

  let bytes;
  if (isBase64) {
    if (typeof atob === 'function') {
      const binary = atob(body);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(body, 'base64'));
    } else {
      throw new Error('Decodificador Base64 indisponível neste ambiente.');
    }
  } else {
    const decoded = decodeURIComponent(body);
    bytes = new TextEncoder().encode(decoded);
  }

  return new Blob([bytes], { type: mimeType });
}

function canvasToBlobWithFallback(canvas, preferMime = 'image/webp', quality = POST_IMAGE_QUALITY) {
  return new Promise((resolve, reject) => {
    if (!canvas || typeof canvas.toBlob !== 'function') {
      reject(new Error('Canvas indisponível para processar imagem.'));
      return;
    }
    canvas.toBlob(
      (webpOrTarget) => {
        if (webpOrTarget && webpOrTarget.size > 0) {
          resolve(webpOrTarget);
          return;
        }
        canvas.toBlob(
          (jpegBlob) => {
            if (jpegBlob && jpegBlob.size > 0) {
              resolve(jpegBlob);
            } else {
              reject(new Error('Não foi possível gerar o arquivo de imagem reduzido.'));
            }
          },
          'image/jpeg',
          quality
        );
      },
      preferMime,
      quality
    );
  });
}

function loadBlobIntoImage(blob) {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      reject(new Error('Decodificador de imagem do navegador indisponível.'));
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width || 1;
      const h = img.naturalHeight || img.height || 1;
      resolve({ img, w, h, cleanup: () => URL.revokeObjectURL(objectUrl) });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Não foi possível abrir esta imagem.'));
    };
    img.src = objectUrl;
  });
}

async function renderScaledCanvasBlob(img, srcW, srcH, maxEdge, quality) {
  const { w, h } = computeScaledDimensions(srcW, srcH, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto 2D indisponível para reduzir a imagem.');
  }
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await canvasToBlobWithFallback(canvas, 'image/webp', quality);
  return { blob, w, h };
}

/**
 * Processa um File/Blob de imagem:
 * - GIF <= 5 MB: mantém o Blob original sem recompressão e gera miniatura estática <= 360 px (ou fallback p/ original).
 * - Outras imagens: redimensiona lado maior <= 1440 px (~0,85) + miniatura <= 360 px.
 * Aceita `imageProcessor` injetável para testes unitários em Node.
 */
export async function processPostMediaFile(
  file,
  { order = 0, id = null, imageProcessor = null } = {}
) {
  const validation = validatePostImageFile(file);
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const mediaId =
    id || `media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  if (typeof imageProcessor === 'function') {
    const custom = await imageProcessor(file, {
      isGif: validation.isGif,
      maxEdge: POST_MAX_IMAGE_EDGE_PX,
      thumbMaxEdge: POST_THUMB_MAX_EDGE_PX,
      quality: POST_IMAGE_QUALITY,
    });
    const outBlob = custom?.blob || file;
    const outThumb = custom?.thumb || outBlob;
    return {
      id: mediaId,
      type: validation.isGif ? 'gif' : 'image',
      mimeType: outBlob?.type || file.type || (validation.isGif ? 'image/gif' : 'image/jpeg'),
      blob: outBlob,
      thumb: outThumb,
      w: Math.max(1, Math.round(Number(custom?.w) || 1)),
      h: Math.max(1, Math.round(Number(custom?.h) || 1)),
      order: Math.max(0, Math.round(Number(order) || 0)),
    };
  }

  const hasBrowserCanvas =
    typeof document !== 'undefined' &&
    typeof document.createElement === 'function' &&
    typeof Image !== 'undefined';

  if (!hasBrowserCanvas) {
    return {
      id: mediaId,
      type: validation.isGif ? 'gif' : 'image',
      mimeType: file.type || (validation.isGif ? 'image/gif' : 'image/jpeg'),
      blob: file,
      thumb: file,
      w: 1,
      h: 1,
      order: Math.max(0, Math.round(Number(order) || 0)),
    };
  }

  const loaded = await loadBlobIntoImage(file);
  try {
    if (validation.isGif) {
      let thumbBlob = file;
      try {
        const renderedThumb = await renderScaledCanvasBlob(
          loaded.img,
          loaded.w,
          loaded.h,
          POST_THUMB_MAX_EDGE_PX,
          POST_THUMB_QUALITY
        );
        thumbBlob = renderedThumb.blob;
      } catch {
        thumbBlob = file;
      }
      return {
        id: mediaId,
        type: 'gif',
        mimeType: 'image/gif',
        blob: file,
        thumb: thumbBlob,
        w: loaded.w,
        h: loaded.h,
        order: Math.max(0, Math.round(Number(order) || 0)),
      };
    }

    const main = await renderScaledCanvasBlob(
      loaded.img,
      loaded.w,
      loaded.h,
      POST_MAX_IMAGE_EDGE_PX,
      POST_IMAGE_QUALITY
    );
    const thumb = await renderScaledCanvasBlob(
      loaded.img,
      loaded.w,
      loaded.h,
      POST_THUMB_MAX_EDGE_PX,
      POST_THUMB_QUALITY
    );

    return {
      id: mediaId,
      type: 'image',
      mimeType: main.blob.type || 'image/jpeg',
      blob: main.blob,
      thumb: thumb.blob,
      w: main.w,
      h: main.h,
      order: Math.max(0, Math.round(Number(order) || 0)),
    };
  } finally {
    loaded.cleanup();
  }
}
