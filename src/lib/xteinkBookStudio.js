/**
 * Estúdio de Livros para Xteink X4 Pro (OmniPrism v2.11.0 — Etapa 11C).
 *
 * - Exclusivo para LIVROS (EPUB) e TELA DE DESCANSO no Xteink X4 Pro (4,3" · 219 PPI · 480 × 800).
 * - Nenhuma função de mangá/HQ é exposta neste módulo.
 * - Reutiliza `optimizeEpubForXteink`, `sanitizeFat32Filename`, `validateEpubArchive`
 *   e o motor puro `einkImagePipeline.js`.
 * - Preferências (somente configurações, nunca arquivos) salvas em `localStorage`
 *   na chave `omniprism_eink_studio_prefs_v1`.
 */

import {
  applyNanquimMode,
  applyToneCurveGray,
  checkImageMemoryBudget,
  decodeImageBytesToLuminance,
  DEVICE_DISPLAY_PROFILES,
  encodeBmp24,
  encodeLuminanceToImage,
  isProgressiveJpegBytes,
  quantizeLuminance,
  steppedDownsampleLuminance,
} from './einkImagePipeline.js';
import { validateEpubArchive } from '../services/epubValidator.js';
import {
  detectEpubDrm,
  optimizeEpubForXteink,
  sanitizeFat32Filename,
} from '../services/xteinkOptimizer.js';

export const EINK_STUDIO_PREFS_STORAGE_KEY = 'omniprism_eink_studio_prefs_v1';

export const XTEINK_EPUB_CHECKER_DISCLAIMER =
  'Checagem local voltada ao Xteink X4 Pro (não substitui o epubcheck oficial).';

export const XTEINK_SLEEP_SCREEN_NOTE =
  'Confira no aparelho qual formato (JPG baseline ou BMP 24-bit) ele aceita como tela de descanso.';

export const XTEINK_SLEEP_STYLES = Object.freeze([
  Object.freeze({
    id: 'nanquim',
    label: 'Nanquim',
    description: 'Alto contraste com limiar adaptativo e Bayer 4×4 em 4 tons.',
  }),
  Object.freeze({
    id: 'tons-limpos',
    label: 'Tons limpos',
    description: '4 tons puros sem dithering para máxima nitidez de texto.',
  }),
  Object.freeze({
    id: 'ruido-fino',
    label: 'Ruído fino',
    description: 'Difusão de erro Floyd–Steinberg serpentina em 4 tons.',
  }),
]);

export const DEFAULT_EINK_STUDIO_PREFS = Object.freeze({
  activeDevice: 'kindle-2024',
  kindlePreset: 'manga-bw-clean',
  kindleOutputFormat: 'epub',
  kindleReadingDirection: 'rtl',
  kindleCropMode: 'chapter-median',
  kindleCropMarginPct: 1,
  kindleSpreadMode: 'split-rtl',
  kindleSkipFirstPage: true,
  kindleSplitLargeParts: true,
  xteinkRemoveFonts: true,
  xteinkFourToneImages: true,
  xteinkFat32Safe: true,
  xteinkSleepStyle: 'nanquim',
  xteinkIncludeSdIndex: true,
});

const XTEINK_PROFILE = DEVICE_DISPLAY_PROFILES['xteink-x4-pro'];
const WHITE_HEX = '#FFFFFF';
const BLACK_HEX = '#000000';
const GRAY_MUTED_HEX = '#555555';

async function loadJsZip() {
  const mod = await import('jszip');
  return mod.default || mod;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const err = new Error('Operação cancelada pelo usuário.');
    err.name = 'AbortError';
    throw err;
  }
}

async function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input && typeof input.arrayBuffer === 'function') {
    return new Uint8Array(await input.arrayBuffer());
  }
  throw new Error('Entrada binária inválida.');
}

/**
 * Lê um data URL, blob URL ou caminho local de capa como `{ bytes, mimeType }` sem acoplar `fetch` na UI.
 */
export async function loadImageSourceBytes(srcUrl) {
  const url = String(srcUrl || '').trim();
  if (!url) return null;
  if (url.startsWith('data:')) {
    const commaIdx = url.indexOf(',');
    if (commaIdx === -1) return null;
    const header = url.slice(5, commaIdx);
    const mimeType = header.split(';')[0] || 'image/jpeg';
    const dataPart = url.slice(commaIdx + 1);
    if (/;base64$/i.test(header)) {
      const binStr = atob(dataPart);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i += 1) bytes[i] = binStr.charCodeAt(i);
      return { bytes, mimeType, blob: typeof Blob !== 'undefined' ? new Blob([bytes], { type: mimeType }) : null };
    }
    const bytes = new TextEncoder().encode(decodeURIComponent(dataPart));
    return { bytes, mimeType, blob: typeof Blob !== 'undefined' ? new Blob([bytes], { type: mimeType }) : null };
  }
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const blob = await resp.blob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, mimeType: blob.type || 'image/jpeg', blob };
}

/**
 * Carrega preferências do Estúdio E-ink (somente configurações, nunca arquivos).
 */
export function loadEinkStudioPrefs(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { ...DEFAULT_EINK_STUDIO_PREFS };
  }
  try {
    const raw = storage.getItem(EINK_STUDIO_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_EINK_STUDIO_PREFS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_EINK_STUDIO_PREFS };
    const merged = { ...DEFAULT_EINK_STUDIO_PREFS };
    for (const key of Object.keys(DEFAULT_EINK_STUDIO_PREFS)) {
      if (parsed[key] !== undefined && parsed[key] !== null) {
        merged[key] = parsed[key];
      }
    }
    return merged;
  } catch {
    return { ...DEFAULT_EINK_STUDIO_PREFS };
  }
}

/**
 * Salva preferências do Estúdio E-ink (whitelist estrita — nunca persiste blobs/arquivos).
 */
export function saveEinkStudioPrefs(
  patch = {},
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const current = loadEinkStudioPrefs(storage);
  const next = { ...current };
  for (const key of Object.keys(DEFAULT_EINK_STUDIO_PREFS)) {
    if (patch[key] !== undefined && patch[key] !== null) {
      next[key] = patch[key];
    }
  }
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(EINK_STUDIO_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Cota cheia ou armazenamento indisponível: segue com estado em memória
    }
  }
  return next;
}

/**
 * Lê dimensões (largura × altura) diretamente de cabeçalhos binários PNG, JPEG ou BMP (sem DOM).
 */
export function readImageDimensionsFromBytes(bytes) {
  if (!bytes || bytes.length < 24) return null;

  // PNG: assinatura 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      width: view.getUint32(16, false),
      height: view.getUint32(20, false),
      format: 'png',
    };
  }

  // BMP: 'B' 'M'
  if (bytes[0] === 0x42 && bytes[1] === 0x4d && bytes.length >= 26) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      width: Math.abs(view.getInt32(18, true)),
      height: Math.abs(view.getInt32(22, true)),
      format: 'bmp',
    };
  }

  // JPEG: procura SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) break;
      const marker = bytes[offset];
      offset += 1;
      if (marker === 0xda || marker === 0xd9) break;
      if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
      if (offset + 1 >= bytes.length) break;
      const segLen = (bytes[offset] << 8) | bytes[offset + 1];
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb)
      ) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
        return { width, height, format: 'jpeg' };
      }
      if (segLen < 2) break;
      offset += segLen;
    }
  }

  return null;
}

/**
 * Cria processador de imagem Xteink para o `optimizeEpubForXteink`:
 * - Largura máxima 480 px (sem ampliar)
 * - Sempre JPEG baseline (nunca progressivo), convertendo PNG pesado para JPEG
 * - Opção "Imagens em 4 tons" (`fourToneImages`) com curva Xteink (`gamma: 1.18`, `28..232`)
 * - Registra aviso quando imagem ultrapassar 140 KB (orçamento conservador de memória)
 */
export function createXteinkBookImageProcessor({
  fourToneImages = true,
  maxWidth = XTEINK_PROFILE.width,
  quality = XTEINK_PROFILE.jpegQuality,
  warningsOut = null,
  decodeImage = decodeImageBytesToLuminance,
  encodeImage = encodeLuminanceToImage,
} = {}) {
  return async (rawBytes, mimeType, opts = {}) => {
    const targetMaxW = Math.min(maxWidth, Number(opts.maxWidth) || maxWidth);
    const decoded = await decodeImage(rawBytes, mimeType);
    if (!decoded || !decoded.luminance || decoded.width <= 0 || decoded.height <= 0) {
      return { processed: false, bytes: rawBytes, mimeType };
    }

    const scale = decoded.width > targetMaxW ? targetMaxW / decoded.width : 1;
    const outW = Math.max(1, Math.round(decoded.width * scale));
    const outH = Math.max(1, Math.round(decoded.height * scale));

    let lum =
      outW !== decoded.width || outH !== decoded.height
        ? steppedDownsampleLuminance(decoded.luminance, decoded.width, decoded.height, outW, outH, {
            stepped: true,
            antiMoireStrength: XTEINK_PROFILE.antiMoireStrength,
          })
        : decoded.luminance;

    if (fourToneImages) {
      lum = applyToneCurveGray(lum, {
        gamma: XTEINK_PROFILE.gamma,
        blackPoint: XTEINK_PROFILE.blackPoint,
        whitePoint: XTEINK_PROFILE.whitePoint,
      });
      lum = quantizeLuminance(lum, outW, outH, { levels: 4, dither: 'none' });
    }

    const encoded = await encodeImage(lum, outW, outH, {
      format: 'image/jpeg',
      quality: opts.quality || quality,
    });

    const budget = checkImageMemoryBudget(encoded.bytes?.byteLength || 0, 'xteink-x4-pro');
    if (budget.exceedsBudget && Array.isArray(warningsOut)) {
      warningsOut.push(budget.warning);
    }

    return {
      processed: true,
      bytes: encoded.bytes,
      mimeType: 'image/jpeg',
      width: outW,
      height: outH,
    };
  };
}

/**
 * Otimiza um livro EPUB especificamente para o Xteink X4 Pro, estendendo `optimizeEpubForXteink`:
 * - Limpa CSS complexo (floats, flexbox, grid)
 * - Remove fontes embutidas quando `removeEmbeddedFonts: true`
 * - Garante TOC NCX + NAV e capa válida
 * - Reprocessa imagens internas para largura <= 480 px, JPEG baseline e opcionalmente 4 tons
 */
export async function optimizeBookForXteinkStudio(
  epubInput,
  {
    fileName = 'livro.epub',
    removeEmbeddedFonts = true,
    fourToneImages = true,
    fat32Safe = true,
    maxMbThreshold = 10,
    signal = null,
    onProgress = null,
    imageProcessor = null,
    decodeImage = decodeImageBytesToLuminance,
    encodeImage = encodeLuminanceToImage,
  } = {}
) {
  const imageWarnings = [];
  const processor =
    imageProcessor ||
    createXteinkBookImageProcessor({
      fourToneImages,
      maxWidth: XTEINK_PROFILE.width,
      quality: XTEINK_PROFILE.jpegQuality,
      warningsOut: imageWarnings,
      decodeImage,
      encodeImage,
    });

  const result = await optimizeEpubForXteink(epubInput, {
    fileName,
    profileId: 'xteink',
    maxMbThreshold,
    fat32Safe,
    signal,
    onProgress,
    imageProcessor: processor,
    options: {
      cleanCss: true,
      removeEmbeddedFonts: Boolean(removeEmbeddedFonts),
      resizeImages: true,
      grayscaleImages: true,
      normalizeInternalPaths: true,
      // Garante TOC NCX + NAV completo também no Xteink
      preserveKindleToc: true,
    },
  });

  if (!result.ok) {
    return result;
  }

  const warnings = [...imageWarnings];
  if (result.report?.sizeWarningMessage) {
    warnings.push(result.report.sizeWarningMessage);
  }

  return {
    ...result,
    report: {
      ...result.report,
      fourToneImages: Boolean(fourToneImages),
      warnings,
    },
  };
}

/**
 * Verificador local de EPUB para Xteink X4 Pro (não substitui o epubcheck oficial).
 * Avalia: DRM, spine coerente, nav.xhtml + toc.ncx, capa, JPEGs progressivos restantes,
 * tabelas/imagens mais largas que 480 px, fontes embutidas e tamanho total.
 *
 * Retorna status simples: `'pronto'`, `'atencao'` ou `'nao-recomendado'`.
 */
export async function verifyEpubForXteink(epubInput) {
  const bytes = await toUint8Array(epubInput);
  const totalBytes = bytes.byteLength;
  const totalMb = totalBytes / (1024 * 1024);

  const issues = [];
  const criticalReasons = [];
  const attentionReasons = [];

  const validation = await validateEpubArchive(bytes, { requireEpub3: false });
  const JSZip = await loadJsZip();
  let zip = null;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return {
      status: 'nao-recomendado',
      statusLabel: 'Não recomendado',
      disclaimer: XTEINK_EPUB_CHECKER_DISCLAIMER,
      issues: [{ severity: 'critical', message: 'Arquivo EPUB corrompido ou ilegível.' }],
      checks: {
        drmFree: false,
        spineCoherent: false,
        hasNav: false,
        hasNcx: false,
        hasCover: false,
        progressiveJpegCount: 0,
        oversizedImageCount: 0,
        wideTableCount: 0,
        embeddedFontCount: 0,
      },
      stats: { totalBytes, totalMb },
    };
  }

  // 1. DRM
  let drmProtected = false;
  const encKey = Object.keys(zip.files).find(
    (k) => !zip.files[k].dir && k.toLowerCase() === 'meta-inf/encryption.xml'
  );
  if (encKey) {
    const encXml = await zip.file(encKey).async('string');
    if (detectEpubDrm(encXml).hasDrm) {
      drmProtected = true;
      criticalReasons.push('EPUB protegido por DRM (não abre no Xteink).');
    }
  }

  // 2. Spine & estrutura
  const spineCoherent = Boolean(validation.ok);
  if (!spineCoherent) {
    criticalReasons.push(
      `Estrutura/spine com falhas: ${(validation.errors || []).slice(0, 2).join('; ')}`
    );
  }

  // 3. TOC (nav.xhtml + toc.ncx) e Capa
  let hasNav = Boolean(validation.summary?.hasNav);
  let hasNcx = false;
  let hasCover = false;
  if (validation.summary?.opfPath && zip.file(validation.summary.opfPath)) {
    const opfXml = await zip.file(validation.summary.opfPath).async('string');
    hasNcx =
      /media-type\s*=\s*["']application\/x-dtbncx\+xml["']/i.test(opfXml) ||
      /href\s*=\s*["'][^"']+\.ncx["']/i.test(opfXml);
    hasNav = hasNav || /\bproperties\s*=\s*["'][^"']*\bnav\b[^"']*["']/i.test(opfXml);
    hasCover =
      /\bproperties\s*=\s*["'][^"']*\bcover-image\b[^"']*["']/i.test(opfXml) ||
      /<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*>/i.test(opfXml);
  }

  if (!hasNav && !hasNcx) {
    attentionReasons.push('Sumário ausente (nem nav.xhtml nem toc.ncx encontrado).');
  } else if (!hasNcx) {
    attentionReasons.push('Sem toc.ncx (alguns leitores compactos dependem do NCX para capítulos).');
  } else if (!hasNav) {
    attentionReasons.push('Sem nav.xhtml (EPUB 3).');
  }

  if (!hasCover) {
    attentionReasons.push('Capa não declarada no OPF (cover-image / meta cover).');
  }

  // 4. Imagens (progressivas ou mais largas que 480 px) + Fontes + Tabelas largas
  let progressiveJpegCount = 0;
  let oversizedImageCount = 0;
  let wideTableCount = 0;
  let embeddedFontCount = 0;

  for (const entryName of Object.keys(zip.files)) {
    const entry = zip.files[entryName];
    if (entry.dir) continue;
    const lower = entryName.toLowerCase();

    if (/\.(?:ttf|otf|woff2?|eot)$/.test(lower)) {
      embeddedFontCount += 1;
      continue;
    }

    if (/\.(?:jpe?g|png|bmp)$/.test(lower)) {
      const imgBytes = await entry.async('uint8array');
      if (/\.(?:jpe?g)$/.test(lower) && isProgressiveJpegBytes(imgBytes)) {
        progressiveJpegCount += 1;
      }
      const dims = readImageDimensionsFromBytes(imgBytes);
      if (dims && dims.width > XTEINK_PROFILE.width) {
        oversizedImageCount += 1;
      }
      continue;
    }

    if (/\.(?:xhtml|html|htm)$/.test(lower)) {
      const html = await entry.async('string');
      const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) || [];
      for (const tbl of tables) {
        const firstRow = tbl.match(/<tr\b[\s\S]*?<\/tr>/i)?.[0] || tbl;
        const cells = firstRow.match(/<t[dh]\b/gi) || [];
        const hasWideAttr = /\bwidth\s*=\s*["']?(?:[5-9]\d{2}|\d{4,})/i.test(tbl);
        if (cells.length >= 4 || hasWideAttr) {
          wideTableCount += 1;
        }
      }
    }
  }

  if (progressiveJpegCount > 0) {
    criticalReasons.push(
      `${progressiveJpegCount} imagem(ns) em JPEG progressivo (não suportado no firmware Xteink).`
    );
  }
  if (oversizedImageCount > 0) {
    attentionReasons.push(
      `${oversizedImageCount} imagem(ns) mais larga(s) que 480 px (otimize antes para economizar memória).`
    );
  }
  if (wideTableCount > 0) {
    attentionReasons.push(
      `${wideTableCount} tabela(s) larga(s) detectada(s) que podem cortar na tela de 4,3".`
    );
  }
  if (embeddedFontCount > 0) {
    attentionReasons.push(
      `${embeddedFontCount} fonte(s) embutida(s) encontrada(s) (remover economiza espaço e RAM).`
    );
  }

  // 5. Tamanho total
  if (totalMb > 25) {
    criticalReasons.push(`Arquivo muito grande (${totalMb.toFixed(1)} MB > 25 MB) para o orçamento conservador do Xteink.`);
  } else if (totalMb > 10) {
    attentionReasons.push(`Arquivo acima de 10 MB (${totalMb.toFixed(1)} MB); recomenda-se otimizar imagens.`);
  }

  for (const msg of criticalReasons) issues.push({ severity: 'critical', message: msg });
  for (const msg of attentionReasons) issues.push({ severity: 'warning', message: msg });

  const status =
    criticalReasons.length > 0
      ? 'nao-recomendado'
      : attentionReasons.length > 0
        ? 'atencao'
        : 'pronto';
  const statusLabel =
    status === 'pronto'
      ? 'Pronto'
      : status === 'atencao'
        ? 'Atenção'
        : 'Não recomendado';

  return {
    status,
    statusLabel,
    disclaimer: XTEINK_EPUB_CHECKER_DISCLAIMER,
    issues,
    checks: {
      drmFree: !drmProtected,
      spineCoherent,
      hasNav,
      hasNcx,
      hasCover,
      progressiveJpegCount,
      oversizedImageCount,
      wideTableCount,
      embeddedFontCount,
    },
    stats: {
      totalBytes,
      totalMb: Number(totalMb.toFixed(2)),
    },
  };
}

/**
 * Renderiza cartão tipográfico de citação (480 × 800) localmente em Canvas (ou buffer puro em Node).
 */
function renderQuoteCardToLuminance({
  quoteText = '',
  bookTitle = '',
  author = '',
  width = XTEINK_PROFILE.width,
  height = XTEINK_PROFILE.height,
} = {}) {
  const safeQuote = String(quoteText || '').trim() || 'Sem citação selecionada.';
  const safeTitle = String(bookTitle || '').trim();
  const safeAuthor = String(author || '').trim();

  if (typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined') {
    const canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.fillStyle = WHITE_HEX;
        ctx.fillRect(0, 0, width, height);

        // Moldura editorial limpa
        ctx.strokeStyle = BLACK_HEX;
        ctx.lineWidth = 3;
        ctx.strokeRect(26, 26, width - 52, height - 52);

        // Aspas tipográficas e texto da citação
        ctx.fillStyle = BLACK_HEX;
        ctx.font = '600 28px Georgia, "Times New Roman", serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';

        const maxLineW = width - 108;
        const words = safeQuote.split(/\s+/);
        const lines = [];
        let cur = '';
        for (const word of words) {
          const test = cur ? `${cur} ${word}` : word;
          if (ctx.measureText(test).width <= maxLineW) {
            cur = test;
          } else {
            if (cur) lines.push(cur);
            cur = word;
          }
        }
        if (cur) lines.push(cur);

        const maxLines = 13;
        const clipped = lines.slice(0, maxLines);
        if (lines.length > maxLines) {
          clipped[maxLines - 1] = `${clipped[maxLines - 1].slice(0, -3)}...`;
        }

        const lineHeight = 40;
        const totalTextH = clipped.length * lineHeight;
        let y = Math.max(96, Math.round((height - 150 - totalTextH) / 2));

        for (const line of clipped) {
          ctx.fillText(line, 54, y);
          y += lineHeight;
        }

        // Rodapé com livro e autor
        ctx.fillStyle = BLACK_HEX;
        ctx.fillRect(54, height - 154, 72, 2);

        if (safeTitle) {
          ctx.font = '700 20px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = BLACK_HEX;
          ctx.fillText(safeTitle.slice(0, 40), 54, height - 134);
        }
        if (safeAuthor) {
          ctx.font = '400 17px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = GRAY_MUTED_HEX;
          ctx.fillText(safeAuthor.slice(0, 44), 54, height - 104);
        }

        const imgData = ctx.getImageData(0, 0, width, height);
        const lum = new Uint8ClampedArray(width * height);
        for (let i = 0; i < lum.length; i += 1) {
          const off = i * 4;
          lum[i] = Math.round(
            0.299 * imgData.data[off] + 0.587 * imgData.data[off + 1] + 0.114 * imgData.data[off + 2]
          );
        }
        return lum;
      }
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  // Fallback determinístico em Node (sem Canvas): desenha moldura + faixas tipográficas limpas
  const lum = new Uint8ClampedArray(width * height).fill(255);
  for (let x = 24; x < width - 24; x += 1) {
    lum[24 * width + x] = 0;
    lum[(height - 25) * width + x] = 0;
  }
  for (let y = 24; y < height - 24; y += 1) {
    lum[y * width + 24] = 0;
    lum[y * width + (width - 25)] = 0;
  }
  const lineCount = Math.max(2, Math.min(10, Math.ceil(safeQuote.length / 28)));
  for (let i = 0; i < lineCount; i += 1) {
    const y0 = 160 + i * 36;
    for (let dy = 0; dy < 10 && y0 + dy < height - 180; dy += 1) {
      for (let x = 56; x < width - 72; x += 1) {
        lum[(y0 + dy) * width + x] = 20;
      }
    }
  }
  return lum;
}

/**
 * Recorte cover centralizado (`aspect-fill`) para tela de descanso 480 × 800 sem distorção.
 */
function coverCropAndResizeLuminance(srcLum, srcW, srcH, targetW, targetH) {
  const srcRatio = srcW / srcH;
  const dstRatio = targetW / targetH;
  let cropW = srcW;
  let cropH = srcH;
  let cropX = 0;
  let cropY = 0;

  if (srcRatio > dstRatio) {
    cropW = Math.max(1, Math.round(srcH * dstRatio));
    cropX = Math.floor((srcW - cropW) / 2);
  } else if (srcRatio < dstRatio) {
    cropH = Math.max(1, Math.round(srcW / dstRatio));
    cropY = Math.floor((srcH - cropH) / 2);
  }

  const cropped = new Uint8ClampedArray(cropW * cropH);
  for (let y = 0; y < cropH; y += 1) {
    const srcOff = (cropY + y) * srcW + cropX;
    cropped.set(srcLum.subarray(srcOff, srcOff + cropW), y * cropW);
  }

  return steppedDownsampleLuminance(cropped, cropW, cropH, targetW, targetH, {
    stepped: true,
    antiMoireStrength: XTEINK_PROFILE.antiMoireStrength,
  });
}

/**
 * Gera tela de descanso 480 × 800 em 4 tons para Xteink X4 Pro (100% local, sem IA e sem rede).
 * Fontes: capa da Minha Biblioteca, imagem do aparelho ou cartão de citação.
 * Estilos: `'nanquim'`, `'tons-limpos'` ou `'ruido-fino'`.
 * Exporta BMP 24-bit e JPEG baseline com nomes seguros FAT32.
 */
export async function buildSleepScreen({
  sourceType = 'quote-card', // 'library-cover' | 'device-image' | 'quote-card'
  imageBytes = null,
  imageMimeType = 'image/jpeg',
  luminance = null,
  srcWidth = 0,
  srcHeight = 0,
  quoteText = '',
  bookTitle = '',
  author = '',
  style = 'nanquim', // 'nanquim' | 'tons-limpos' | 'ruido-fino'
  baseName = 'tela-descanso',
  decodeImage = decodeImageBytesToLuminance,
  encodeImage = encodeLuminanceToImage,
} = {}) {
  const width = XTEINK_PROFILE.width; // 480
  const height = XTEINK_PROFILE.height; // 800

  let baseLum;
  if (sourceType === 'quote-card') {
    baseLum = renderQuoteCardToLuminance({ quoteText, bookTitle, author, width, height });
  } else if (luminance && srcWidth > 0 && srcHeight > 0) {
    baseLum = coverCropAndResizeLuminance(luminance, srcWidth, srcHeight, width, height);
  } else if (imageBytes) {
    const raw = await toUint8Array(imageBytes);
    const decoded = await decodeImage(raw, imageMimeType);
    baseLum = coverCropAndResizeLuminance(
      decoded.luminance,
      decoded.width,
      decoded.height,
      width,
      height
    );
  } else {
    throw new Error('Forneça uma imagem, capa da biblioteca ou texto de citação.');
  }

  let processedLum;
  if (style === 'tons-limpos') {
    const curved = applyToneCurveGray(baseLum, {
      gamma: XTEINK_PROFILE.gamma,
      blackPoint: XTEINK_PROFILE.blackPoint,
      whitePoint: XTEINK_PROFILE.whitePoint,
    });
    processedLum = quantizeLuminance(curved, width, height, { levels: 4, dither: 'none' });
  } else if (style === 'ruido-fino') {
    const curved = applyToneCurveGray(baseLum, {
      gamma: XTEINK_PROFILE.gamma,
      blackPoint: XTEINK_PROFILE.blackPoint,
      whitePoint: XTEINK_PROFILE.whitePoint,
    });
    processedLum = quantizeLuminance(curved, width, height, {
      levels: 4,
      dither: 'floyd-steinberg',
    });
  } else {
    // 'nanquim'
    processedLum = applyNanquimMode(baseLum, width, height, {
      levels: 4,
      dither: 'bayer-4x4',
    });
  }

  const bmpBytes = encodeBmp24(processedLum, width, height);
  const bmpBlob = typeof Blob !== 'undefined' ? new Blob([bmpBytes], { type: 'image/bmp' }) : null;

  let jpegBytes = null;
  let jpegBlob = null;
  try {
    const jpgOut = await encodeImage(processedLum, width, height, {
      format: 'image/jpeg',
      quality: XTEINK_PROFILE.jpegQuality,
    });
    jpegBytes = jpgOut.bytes;
    jpegBlob = jpgOut.blob;
  } catch {
    // Em ambiente Node sem encoder JPEG nativo, mantém BMP pronto e jpegBytes nulo
    jpegBytes = null;
    jpegBlob = null;
  }

  const safeBase = sanitizeFat32Filename(baseName || bookTitle || 'tela-descanso', {
    asciiOnly: true,
    maxLength: 56,
  });

  return {
    width,
    height,
    grayLevels: 4,
    style,
    luminance: processedLum,
    bmpBytes,
    bmpBlob,
    bmpFileName: `${safeBase}_xteink.bmp`,
    jpegBytes,
    jpegBlob,
    jpegFileName: `${safeBase}_xteink.jpg`,
    hardwareNote: XTEINK_SLEEP_SCREEN_NOTE,
  };
}

/**
 * Monta caminho seguro `Autor/Série/arquivo.epub` para cartão SD FAT32,
 * limitando comprimento total e garantindo unicidade sem colisões.
 */
export function buildSdCardBookPath(
  { author = '', series = '', fileName = 'livro.epub' } = {},
  usedPaths = new Set(),
  { asciiOnly = true, maxTotalLength = 120 } = {}
) {
  const safeAuthor = sanitizeFat32Filename(author || 'Sem Autor', {
    asciiOnly,
    maxLength: 32,
  });
  const safeSeries = series
    ? sanitizeFat32Filename(series, { asciiOnly, maxLength: 32 })
    : '';
  const dirPrefix = safeSeries ? `${safeAuthor}/${safeSeries}` : safeAuthor;

  const dotIdx = String(fileName || '').lastIndexOf('.');
  const rawStem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName || 'livro';
  const ext = dotIdx > 0 ? fileName.slice(dotIdx).toLowerCase() : '.epub';

  const maxStemLen = Math.max(12, maxTotalLength - dirPrefix.length - ext.length - 6);
  const safeStem = sanitizeFat32Filename(rawStem, { asciiOnly, maxLength: maxStemLen });

  let candidate = `${dirPrefix}/${safeStem}${ext}`;
  let counter = 2;
  while (usedPaths.has(candidate.toLowerCase())) {
    candidate = `${dirPrefix}/${safeStem}-${counter}${ext}`;
    counter += 1;
  }
  usedPaths.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Exporta uma coleção de livros EPUB para o cartão SD do Xteink X4 Pro em um único `.zip`
 * organizado em `Autor/Série/` com nomes FAT32 únicos, otimização em lote opcional,
 * cancelamento via `AbortSignal` e índice `.txt` opcional.
 */
export async function exportCollectionForXteinkSd(
  books = [],
  {
    collectionName = 'xteink-sd',
    optimizeBooks = true,
    removeEmbeddedFonts = true,
    fourToneImages = true,
    fat32Safe = true,
    includeIndexTxt = true,
    signal = null,
    onProgress = null,
    imageProcessor = null,
  } = {}
) {
  throwIfAborted(signal);
  const list = (Array.isArray(books) ? books : []).filter((b) => b && (b.bytes || b.blob));
  if (list.length === 0) {
    return { ok: false, error: 'Nenhum livro EPUB disponível para exportar ao cartão SD.' };
  }

  const JSZip = await loadJsZip();
  const sdZip = new JSZip();
  const usedPaths = new Set();
  const exportedEntries = [];
  const failedEntries = [];
  let totalOriginalBytes = 0;
  let totalFinalBytes = 0;

  for (let i = 0; i < list.length; i += 1) {
    throwIfAborted(signal);
    const book = list[i];
    const title = book.title || book.fileName || `Livro ${i + 1}`;

    onProgress?.({
      stage: `Preparando ${i + 1}/${list.length}: ${title}`,
      current: i + 1,
      total: list.length,
      percent: Math.round(((i + 0.2) / list.length) * 90),
    });

    const rawBytes = await toUint8Array(book.bytes || book.blob);
    let finalBytes = rawBytes;
    let outName = book.fileName || `${title}.epub`;
    let report = null;

    if (optimizeBooks) {
      const opt = await optimizeBookForXteinkStudio(rawBytes, {
        fileName: outName,
        removeEmbeddedFonts,
        fourToneImages,
        fat32Safe,
        signal,
        imageProcessor,
      });
      if (!opt.ok || !opt.bytes) {
        failedEntries.push({ title, error: opt.error || 'Falha ao otimizar EPUB.' });
        continue;
      }
      finalBytes = opt.bytes;
      outName = opt.fileName;
      report = opt.report;
    }

    const sdPath = buildSdCardBookPath(
      {
        author: book.author || 'Sem Autor',
        series: book.series || book.universeName || '',
        fileName: outName,
      },
      usedPaths,
      { asciiOnly: Boolean(fat32Safe) }
    );

    sdZip.file(sdPath, finalBytes, { compression: 'STORE' });
    totalOriginalBytes += rawBytes.byteLength;
    totalFinalBytes += finalBytes.byteLength;

    exportedEntries.push({
      title,
      author: book.author || 'Sem Autor',
      series: book.series || book.universeName || '',
      sdPath,
      originalBytes: rawBytes.byteLength,
      finalBytes: finalBytes.byteLength,
      report,
    });
  }

  if (exportedEntries.length === 0) {
    return {
      ok: false,
      error: failedEntries[0]?.error || 'Nenhum EPUB pôde ser preparado para o cartão SD.',
      failedEntries,
    };
  }

  let indexTxt = '';
  if (includeIndexTxt) {
    const lines = [
      `OMNIPRISM — ÍNDICE CARTÃO SD (XTEINK X4 PRO)`,
      `Coleção: ${collectionName}`,
      `Livros exportados: ${exportedEntries.length}`,
      `Gerado em: ${new Date().toISOString()}`,
      '',
    ];
    for (const entry of exportedEntries) {
      const mb = (entry.finalBytes / (1024 * 1024)).toFixed(2);
      lines.push(`- ${entry.sdPath} (${mb} MB)`);
    }
    if (failedEntries.length > 0) {
      lines.push('', 'Falhas ignoradas:');
      for (const f of failedEntries) {
        lines.push(`- ${f.title}: ${f.error}`);
      }
    }
    indexTxt = `${lines.join('\n')}\n`;
    sdZip.file('indice-cartao-sd.txt', indexTxt, { compression: 'DEFLATE' });
  }

  onProgress?.({ stage: 'Gerando .zip para o cartão SD...', current: list.length, total: list.length, percent: 96 });
  const zipBytes = await sdZip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
  });
  const safeZipName = `${sanitizeFat32Filename(collectionName || 'xteink-sd', {
    asciiOnly: Boolean(fat32Safe),
    maxLength: 56,
  })}-cartao-sd.zip`;
  const blob = typeof Blob !== 'undefined' ? new Blob([zipBytes], { type: 'application/zip' }) : null;

  onProgress?.({ stage: 'Concluído', current: list.length, total: list.length, percent: 100 });

  return {
    ok: true,
    bytes: zipBytes,
    blob,
    fileName: safeZipName,
    exportedEntries,
    failedEntries,
    totalOriginalBytes,
    totalFinalBytes,
    savedPct:
      totalOriginalBytes > 0
        ? Math.max(0, Math.round(((totalOriginalBytes - totalFinalBytes) / totalOriginalBytes) * 100))
        : 0,
    indexTxt,
  };
}
