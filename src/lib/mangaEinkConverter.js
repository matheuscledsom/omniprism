/**
 * Conversor client-side de Mangá & HQ para Kindle Basic 2024 (OmniPrism v2.11.0 — Etapa 11B).
 *
 * - Destino fixo de Mangá/HQ: perfil `kindle-2024` (1072 × 1448 · 300 PPI · 16 tons).
 * - Entradas: `.cbz`/`.zip`, `.pdf` (via `pdfjs-dist` dinâmico), `.epub` (imagens da spine)
 *   e imagens soltas / pasta com ordenação natural (`naturalSort`). Detecta `.cbr` (RAR)
 *   graciosamente sem travar.
 * - Saídas:
 *   1. EPUB 3 Fixed-Layout RTL/LTR (`buildFixedLayoutMangaEpub`) — recomendado (Send to Kindle).
 *   2. PDF para Kindle (`buildKindlePdf`) — saída reserva sem dependência externa.
 *   3. CBZ otimizado (`buildOptimizedMangaCbz`) — para outros leitores (Kobo, KOReader, apps).
 * - Suporta junção de capítulos em volume com TOC, divisão automática em partes (> 190 MB),
 *   fila de lote cancelável (`AbortSignal`) e relatório `.txt` opcional no `.zip`.
 */

import {
  computeChapterMedianCropBox,
  decodeImageBytesToLuminance,
  detectBlankAndDuplicatePages,
  detectContentBoundingBox,
  DEVICE_DISPLAY_PROFILES,
  encodeLuminanceToImage,
  processPageLuminancePipeline,
  resolveMangaPreset,
} from './einkImagePipeline.js';
import { parseContainerOpfPath, resolveSafeZipPath } from '../services/bookImporter.js';
import { escapeXmlText } from '../services/pdfToEpubConverter.js';
import { sanitizeFat32Filename } from '../services/xteinkOptimizer.js';

export const KINDLE_SEND_LIMIT_MB = 200;
export const KINDLE_SEND_WARN_MB = 190;
export const KINDLE_SEND_WARN_BYTES = KINDLE_SEND_WARN_MB * 1024 * 1024;
export const MOBILE_RAM_WARNING_PAGES = 80;
export const DESKTOP_RAM_WARNING_PAGES = 160;

const KINDLE_PROFILE = DEVICE_DISPLAY_PROFILES['kindle-2024'];
const IMAGE_FILE_EXT_RE = /\.(?:jpe?g|png|webp|gif|bmp)$/i;

let cachedPdfWorkerUrl = null;

async function loadJsZip() {
  const mod = await import('jszip');
  return mod.default || mod;
}

async function loadPdfJs() {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (
    typeof window !== 'undefined' &&
    pdfjs?.GlobalWorkerOptions &&
    !pdfjs.GlobalWorkerOptions.workerSrc
  ) {
    if (!cachedPdfWorkerUrl) {
      cachedPdfWorkerUrl = new URL(
        'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
    }
    pdfjs.GlobalWorkerOptions.workerSrc = cachedPdfWorkerUrl;
  }
  return pdfjs;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const err = new Error('Conversão cancelada pelo usuário.');
    err.name = 'AbortError';
    throw err;
  }
}

function yieldFrame() {
  return new Promise((resolve) => {
    if (typeof setTimeout === 'function') {
      setTimeout(resolve, 0);
    } else {
      Promise.resolve().then(resolve);
    }
  });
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
  throw new Error('Entrada binária inválida para conversão.');
}

/**
 * Comparador de ordenação natural (`2.jpg` antes de `10.jpg`, `Cap 2` antes de `Cap 10`).
 */
export function naturalCompare(a = '', b = '') {
  const strA = String(a || '');
  const strB = String(b || '');
  const tokA = strA.match(/(\d+|\D+)/g) || [];
  const tokB = strB.match(/(\d+|\D+)/g) || [];
  const len = Math.min(tokA.length, tokB.length);

  for (let i = 0; i < len; i += 1) {
    const partA = tokA[i];
    const partB = tokB[i];
    const isNumA = /^\d+$/.test(partA);
    const isNumB = /^\d+$/.test(partB);

    if (isNumA && isNumB) {
      const numA = BigInt(partA);
      const numB = BigInt(partB);
      if (numA !== numB) return numA < numB ? -1 : 1;
      if (partA.length !== partB.length) return partA.length - partB.length;
    } else {
      const cmp = partA.localeCompare(partB, undefined, { sensitivity: 'base' });
      if (cmp !== 0) return cmp;
    }
  }
  return tokA.length - tokB.length;
}

export function naturalSort(items = [], getKey = (x) => x) {
  return [...(Array.isArray(items) ? items : [])].sort((a, b) =>
    naturalCompare(getKey(a), getKey(b))
  );
}

/**
 * Identifica entradas lixo/ocultas de arquivos compactados (`__MACOSX`, `.DS_Store`, dotfiles).
 */
export function isIgnoredArchiveEntry(entryPath = '') {
  const clean = String(entryPath || '').replace(/\\/g, '/').trim();
  if (!clean) return true;
  if (/(?:^|\/)__MACOSX(?:\/|$)/i.test(clean)) return true;
  if (/(?:^|\/)(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(clean)) return true;
  if (/(?:^|\/)\.[^/]+/.test(clean)) return true;
  return false;
}

export function isSupportedImageName(fileName = '') {
  return IMAGE_FILE_EXT_RE.test(String(fileName || ''));
}

/**
 * Detecta assinatura binária de arquivo RAR/CBR (`Rar!` = `52 61 72 21`).
 */
export function isRarSignature(bytes) {
  if (!bytes || bytes.length < 4) return false;
  return (
    bytes[0] === 0x52 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x72 &&
    bytes[3] === 0x21
  );
}

export function buildCbrGuidanceMessage(fileName = 'arquivo.cbr') {
  return `"${fileName}" está em formato RAR (.cbr). O navegador não descompacta RAR localmente — extraia as imagens em uma pasta ou salve como .cbz (.zip) e importe novamente.`;
}

/**
 * Avalia risco de memória RAM no navegador para arquivos grandes (pré-aviso antes de iniciar).
 */
export function estimateBrowserRamWarning({ pageCount = 0, isMobile = false } = {}) {
  const count = Math.max(0, Math.floor(Number(pageCount) || 0));
  const limit = isMobile ? MOBILE_RAM_WARNING_PAGES : DESKTOP_RAM_WARNING_PAGES;
  if (count < limit) {
    return { highRisk: false, message: '' };
  }
  return {
    highRisk: true,
    message: isMobile
      ? `Este arquivo tem ${count} páginas. Em celulares, a conversão pode levar alguns minutos — mantenha a aba aberta ou divida em capítulos menores.`
      : `Este arquivo tem ${count} páginas. A conversão será feita página por página para economizar memória.`,
  };
}

/**
 * Deriva título limpo de capítulo a partir do nome do arquivo; sem nome útil, retorna `"Capítulo N"`.
 */
export function deriveChapterTitleFromFileName(fileName = '', chapterNumber = 1) {
  const base = String(fileName || '')
    .split(/[\\/]/)
    .pop()
    .replace(/\.(?:cbz|zip|pdf|epub|cbr)$/i, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Ignora nomes puramente numéricos/aleatórios ou curtos demais
  if (!base || /^[\d\s.#-]+$/.test(base) || base.length < 2) {
    return `Capítulo ${chapterNumber}`;
  }
  return base;
}

/**
 * Gera nome padrão de saída seguro para FAT32: `Série - Vol 01 [Kindle].epub`.
 */
export function buildMangaOutputFileName({
  series = '',
  title = '',
  volume = '',
  partIndex = 0,
  partTotal = 1,
  format = 'epub',
  deviceTag = 'Kindle',
} = {}) {
  const cleanSeries = String(series || '').trim();
  const cleanTitle = String(title || '').trim();
  const volNum = String(volume || '').trim();

  let stem = cleanSeries || cleanTitle || 'Manga';
  if (volNum) {
    const padded = /^\d+$/.test(volNum) ? volNum.padStart(2, '0') : volNum;
    stem = `${stem} - Vol ${padded}`;
  } else if (cleanSeries && cleanTitle && cleanSeries.toLowerCase() !== cleanTitle.toLowerCase()) {
    stem = `${cleanSeries} - ${cleanTitle}`;
  }

  if (partTotal > 1 && partIndex >= 1) {
    stem = `${stem} - Parte ${partIndex} de ${partTotal}`;
  }

  const ext = format === 'pdf' ? 'pdf' : format === 'cbz' ? 'cbz' : 'epub';
  const tag = deviceTag ? ` [${deviceTag}]` : '';
  const safeStem = sanitizeFat32Filename(`${stem}${tag}`, { asciiOnly: false, maxLength: 96 });
  return `${safeStem}.${ext}`;
}

/**
 * Busca obra correspondente no catálogo do OmniPrism para "Preencher pelo catálogo".
 */
export function matchCatalogWorkForManga(works = [], rawQuery = '') {
  const query = String(rawQuery || '')
    .replace(/\.(?:cbz|zip|pdf|epub|cbr)$/i, '')
    .replace(/\b(?:vol(?:ume)?|cap(?:itulo)?|ch(?:apter)?)\s*\.?\s*\d+\b/gi, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!query || !Array.isArray(works) || works.length === 0) return [];

  const qTokens = new Set(query.split(' ').filter((t) => t.length >= 2));
  const scored = [];

  for (const work of works) {
    if (!work?.title) continue;
    const normTitle = String(work.title)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!normTitle) continue;

    let score = 0;
    if (normTitle === query) score = 100;
    else if (normTitle.includes(query) || query.includes(normTitle)) score = 75;
    else {
      const wTokens = normTitle.split(' ').filter((t) => t.length >= 2);
      let hits = 0;
      for (const tok of wTokens) {
        if (qTokens.has(tok)) hits += 1;
      }
      if (hits > 0 && wTokens.length > 0) {
        score = Math.round((hits / Math.max(wTokens.length, qTokens.size)) * 65);
      }
    }

    if (score >= 30) {
      scored.push({
        workId: work.id,
        title: work.title,
        series: work.universeName || work.title,
        author: work.author || work.creator || work.studio || '',
        coverUrl: work.manualCoverDataUrl || work.coverDataUrl || work.posterUrl || work.cover || '',
        domain: work.domain || 'reading',
        score,
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, 8);
}

/**
 * Detecta o número de componentes de cor em bytes JPEG (1 = Grayscale, 3 = YCbCr/RGB)
 * lendo o cabeçalho SOF para escolher `/DeviceGray` vs `/DeviceRGB` no PDF sem corromper cores.
 */
export function detectJpegComponents(bytes) {
  if (!bytes || bytes.length < 10) return 3;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 3;
  let offset = 2;
  while (offset + 8 < bytes.length) {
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
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb)
    ) {
      if (offset + 7 < bytes.length) {
        return bytes[offset + 7] === 1 ? 1 : 3;
      }
      break;
    }
    if (segLen < 2) break;
    offset += segLen;
  }
  return 3;
}

/**
 * Extrai lista ordenada de imagens de um arquivo `.cbz` / `.zip`.
 */
export async function extractImagesFromCbz(input, { fileName = 'manga.cbz', signal = null } = {}) {
  throwIfAborted(signal);
  const bytes = await toUint8Array(input);
  if (isRarSignature(bytes)) {
    return { ok: false, isCbr: true, error: buildCbrGuidanceMessage(fileName), entries: [] };
  }

  const JSZip = await loadJsZip();
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return {
      ok: false,
      isCbr: false,
      error: `Não foi possível abrir "${fileName}" como arquivo .cbz/.zip.`,
      entries: [],
    };
  }

  const imagePaths = naturalSort(
    Object.keys(zip.files).filter((path) => {
      if (zip.files[path].dir) return false;
      if (isIgnoredArchiveEntry(path)) return false;
      return isSupportedImageName(path);
    })
  );

  const entries = [];
  for (const imgPath of imagePaths) {
    throwIfAborted(signal);
    const data = await zip.file(imgPath).async('uint8array');
    const lower = imgPath.toLowerCase();
    const mimeType = lower.endsWith('.png')
      ? 'image/png'
      : lower.endsWith('.webp')
        ? 'image/webp'
        : lower.endsWith('.bmp')
          ? 'image/bmp'
          : 'image/jpeg';
    entries.push({ name: imgPath, bytes: data, mimeType });
  }

  return { ok: true, isCbr: false, entries };
}

/**
 * Extrai imagens na ordem da spine de um `.epub` existente para reotimizar como mangá Kindle.
 */
export async function extractImagesFromEpub(input, { fileName = 'manga.epub', signal = null } = {}) {
  throwIfAborted(signal);
  const bytes = await toUint8Array(input);
  const JSZip = await loadJsZip();
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return {
      ok: false,
      error: `Não foi possível abrir "${fileName}" como EPUB.`,
      entries: [],
    };
  }

  const findEntry = (target) => {
    const clean = String(target || '').replace(/^\/+/, '');
    if (zip.file(clean)) return clean;
    const low = clean.toLowerCase();
    return Object.keys(zip.files).find((k) => !zip.files[k].dir && k.toLowerCase() === low) || null;
  };

  const containerKey = findEntry('META-INF/container.xml');
  const orderedImgPaths = [];
  const seen = new Set();

  if (containerKey) {
    const containerXml = await zip.file(containerKey).async('string');
    const opfRel = parseContainerOpfPath(containerXml);
    const opfKey = opfRel ? findEntry(opfRel) : null;

    if (opfKey) {
      const opfDir = opfKey.includes('/') ? opfKey.slice(0, opfKey.lastIndexOf('/')) : '';
      const opfXml = await zip.file(opfKey).async('string');

      const manifestById = new Map();
      const itemRe = /<item\b([^>]*?)\/?>/gi;
      let m;
      while ((m = itemRe.exec(opfXml)) !== null) {
        const idM = m[1].match(/\bid\s*=\s*["']([^"']+)["']/i);
        const hrefM = m[1].match(/\bhref\s*=\s*["']([^"']+)["']/i);
        const typeM = m[1].match(/\bmedia-type\s*=\s*["']([^"']+)["']/i);
        if (idM && hrefM) {
          manifestById.set(idM[1], {
            href: hrefM[1],
            mediaType: typeM ? typeM[1] : '',
          });
        }
      }

      const spineIds = [...opfXml.matchAll(/<itemref\b[^>]*\bidref\s*=\s*["']([^"']+)["'][^>]*>/gi)].map(
        (match) => match[1]
      );

      for (const idref of spineIds) {
        throwIfAborted(signal);
        const item = manifestById.get(idref);
        if (!item) continue;
        const pageRel = resolveSafeZipPath(opfDir, item.href);
        const pageKey = pageRel ? findEntry(pageRel) : null;
        if (!pageKey) continue;

        const pageDir = pageKey.includes('/') ? pageKey.slice(0, pageKey.lastIndexOf('/')) : '';
        const xhtml = await zip.file(pageKey).async('string');
        const imgRefRe = /(?:src|xlink:href|href)\s*=\s*["']([^"']+\.(?:jpe?g|png|webp|gif|bmp))(?:#[^"']*)?["']/gi;
        let im;
        while ((im = imgRefRe.exec(xhtml)) !== null) {
          const resolved = resolveSafeZipPath(pageDir, im[1]);
          const actual = resolved ? findEntry(resolved) : null;
          if (actual && !seen.has(actual)) {
            seen.add(actual);
            orderedImgPaths.push(actual);
          }
        }
      }
    }
  }

  // Fallback para imagens do ZIP em ordem natural se a spine não expôs tags <img> diretas
  if (orderedImgPaths.length === 0) {
    const fallback = naturalSort(
      Object.keys(zip.files).filter(
        (k) => !zip.files[k].dir && !isIgnoredArchiveEntry(k) && isSupportedImageName(k)
      )
    );
    orderedImgPaths.push(...fallback);
  }

  const entries = [];
  for (const imgPath of orderedImgPaths) {
    throwIfAborted(signal);
    const data = await zip.file(imgPath).async('uint8array');
    const lower = imgPath.toLowerCase();
    const mimeType = lower.endsWith('.png')
      ? 'image/png'
      : lower.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    entries.push({ name: imgPath, bytes: data, mimeType });
  }

  return { ok: true, entries };
}

/**
 * Extrai páginas de um `.pdf` renderizando na escala mínima necessária para 1072 × 1448,
 * liberando cada canvas imediatamente após extrair a luminância.
 */
export async function extractLuminancePagesFromPdf(
  input,
  {
    targetWidth = KINDLE_PROFILE.width,
    targetHeight = KINDLE_PROFILE.height,
    signal = null,
    onPage = null,
  } = {}
) {
  throwIfAborted(signal);
  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') {
    throw new Error('Renderização de PDF em imagem requer ambiente de navegador.');
  }
  const bytes = await toUint8Array(input);
  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({ data: bytes });
  const onAbortLoad = () => {
    loadingTask.destroy?.().catch?.(() => {});
  };
  signal?.addEventListener?.('abort', onAbortLoad, { once: true });
  let pdfDoc;
  try {
    pdfDoc = await loadingTask.promise;
  } finally {
    signal?.removeEventListener?.('abort', onAbortLoad);
  }

  const pages = [];
  try {
    const total = pdfDoc.numPages;
    for (let i = 1; i <= total; i += 1) {
      throwIfAborted(signal);
      const page = await pdfDoc.getPage(i);
      const baseVp = page.getViewport({ scale: 1 });
      // Escala mínima necessária para preencher 1072×1448 sem desperdício de memória
      const neededScale = Math.max(
        0.5,
        Math.min(
          3.0,
          Math.max(targetWidth / Math.max(1, baseVp.width), targetHeight / Math.max(1, baseVp.height))
        )
      );
      const vp = page.getViewport({ scale: neededScale });
      const w = Math.max(1, Math.round(vp.width));
      const h = Math.max(1, Math.round(vp.height));

      const canvas =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(w, h)
          : document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      try {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Contexto 2D indisponível para renderizar PDF.');
        ctx.fillStyle = KINDLE_PROFILE.backgroundColor;
        ctx.fillRect(0, 0, w, h);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const imgData = ctx.getImageData(0, 0, w, h);
        const lum = new Uint8ClampedArray(w * h);
        for (let p = 0; p < lum.length; p += 1) {
          const off = p * 4;
          lum[p] = Math.round(
            0.299 * imgData.data[off] + 0.587 * imgData.data[off + 1] + 0.114 * imgData.data[off + 2]
          );
        }
        pages.push({ name: `page-${String(i).padStart(4, '0')}.jpg`, luminance: lum, width: w, height: h });
        onPage?.(i, total);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup?.();
      }
      if (i % 4 === 0) await yieldFrame();
    }
  } finally {
    await pdfDoc.destroy?.();
  }
  return { ok: true, pages };
}

/**
 * Filtra e ordena naturalmente imagens soltas ou arrastadas de uma pasta.
 */
export function collectLooseImageFiles(files = []) {
  const arr = Array.from(files || []).filter((f) => {
    if (!f) return false;
    const relPath = f.webkitRelativePath || f.path || f.name || '';
    if (isIgnoredArchiveEntry(relPath)) return false;
    return isSupportedImageName(relPath) || Boolean(f.luminance);
  });

  return naturalSort(arr, (f) => f.webkitRelativePath || f.path || f.name || '');
}

/**
 * Gera fallback de TOC quando não há capítulos (`Página 1`, `Página 10`, `Página 20`...).
 */
export function buildFallbackTocEntries(pageCount = 0, step = 10) {
  const total = Math.max(0, Math.floor(pageCount));
  if (total === 0) return [];
  const out = [{ title: 'Página 1', pageIndex: 0 }];
  for (let p = step; p <= total; p += step) {
    out.push({ title: `Página ${p}`, pageIndex: p - 1 });
  }
  return out;
}

/**
 * Divide páginas processadas em partes menores que `maxPartBytes` (padrão 190 MB para Send to Kindle),
 * remapeando entradas de sumário (TOC) para cada parte.
 */
export function splitPagesIntoParts(
  encodedPages = [],
  { tocEntries = [], maxPartBytes = KINDLE_SEND_WARN_BYTES, overheadPerPageBytes = 2048 } = {}
) {
  if (!encodedPages.length) return [];
  const limit = Math.max(1024, Number(maxPartBytes) || KINDLE_SEND_WARN_BYTES);
  const parts = [];
  let curPages = [];
  let curStartIdx = 0;
  let curBytes = 16 * 1024; // overhead fixo OPF/NCX/NAV

  for (let i = 0; i < encodedPages.length; i += 1) {
    const page = encodedPages[i];
    const pageSize = (page.bytes?.byteLength || 0) + overheadPerPageBytes;
    if (curPages.length > 0 && curBytes + pageSize > limit) {
      parts.push({
        startIndex: curStartIdx,
        endIndex: i - 1,
        pages: curPages,
      });
      curPages = [];
      curStartIdx = i;
      curBytes = 16 * 1024;
    }
    curPages.push(page);
    curBytes += pageSize;
  }
  if (curPages.length > 0) {
    parts.push({
      startIndex: curStartIdx,
      endIndex: encodedPages.length - 1,
      pages: curPages,
    });
  }

  return parts.map((part, idx) => {
    const localToc = (Array.isArray(tocEntries) ? tocEntries : [])
      .filter((entry) => entry.pageIndex >= part.startIndex && entry.pageIndex <= part.endIndex)
      .map((entry) => ({
        title: entry.title,
        pageIndex: entry.pageIndex - part.startIndex,
      }));
    return {
      partIndex: idx + 1,
      partTotal: parts.length,
      startIndex: part.startIndex,
      endIndex: part.endIndex,
      pages: part.pages,
      tocEntries: localToc.length > 0 ? localToc : buildFallbackTocEntries(part.pages.length),
    };
  });
}

/**
 * Constrói um pacote EPUB 3 Fixed-Layout (RTL ou LTR) voltado ao Kindle Basic 2024:
 * - `mimetype` em primeiro lugar sem compressão (STORE)
 * - `rendition:layout="pre-paginated"`, `rendition:spread="none"`, `rendition:orientation="portrait"`
 * - `page-progression-direction="rtl"` (ou `"ltr"`)
 * - `nav.xhtml` + `toc.ncx` válidos
 * - Viewport exato `1072×1448` em cada página XHTML
 * - Capa marcada com `properties="cover-image"` e `<meta name="cover" content="cover-img" />`
 * - Metadados de compatibilidade Amazon comic (`book-type`, `fixed-layout`, `original-resolution`,
 *   `orientation-lock`, `primary-writing-mode`, `zero-gutter`, `zero-margin`)
 */
export async function buildFixedLayoutMangaEpub(
  encodedPages = [],
  {
    title = 'Mangá sem título',
    author = 'Autor desconhecido',
    language = 'ja',
    readingDirection = 'rtl',
    width = KINDLE_PROFILE.width,
    height = KINDLE_PROFILE.height,
    tocEntries = null,
    coverBytes = null,
    coverMimeType = 'image/jpeg',
    coverPageIndex = 0,
    identifier = '',
  } = {}
) {
  if (!encodedPages.length) {
    throw new Error('Nenhuma página disponível para gerar EPUB.');
  }

  const JSZip = await loadJsZip();
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n  <rootfiles>\n    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />\n  </rootfiles>\n</container>\n`;
  zip.file('META-INF/container.xml', containerXml, { compression: 'DEFLATE' });

  const dir = readingDirection === 'ltr' ? 'ltr' : 'rtl';
  const safeTitle = String(title || 'Mangá sem título').normalize('NFC').trim();
  const safeAuthor = String(author || 'Autor desconhecido').normalize('NFC').trim();
  const safeLang = String(language || (dir === 'rtl' ? 'ja' : 'pt-BR')).trim() || 'pt-BR';
  const uid = identifier || `urn:omniprism:manga:${Date.now().toString(36)}`;
  const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  const fixedCss = `html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; background: #ffffff; overflow: hidden; }\n.page-wrap { width: ${width}px; height: ${height}px; margin: 0; padding: 0; text-align: center; }\n.page-wrap img { width: 100%; height: 100%; object-fit: contain; display: block; margin: 0 auto; }\n`;
  zip.file('OEBPS/styles/fixed.css', fixedCss, { compression: 'DEFLATE' });

  // Capa: customizada (catálogo) ou página selecionada
  const coverIdx = Math.max(0, Math.min(encodedPages.length - 1, Math.floor(Number(coverPageIndex) || 0)));
  const finalCoverBytes = coverBytes || encodedPages[coverIdx].bytes;
  const finalCoverMime = coverBytes
    ? coverMimeType || 'image/jpeg'
    : encodedPages[coverIdx].mimeType || 'image/jpeg';
  const coverExt = finalCoverMime === 'image/png' ? 'png' : 'jpg';
  const coverHref = `images/cover.${coverExt}`;
  zip.file(`OEBPS/${coverHref}`, finalCoverBytes, { compression: 'STORE' });

  const manifestLines = [
    `    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />`,
    `    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />`,
    `    <item id="fixed-css" href="styles/fixed.css" media-type="text/css" />`,
    `    <item id="cover-img" href="${coverHref}" media-type="${escapeXmlText(finalCoverMime)}" properties="cover-image" />`,
  ];
  const spineLines = [];
  const pageHrefs = [];

  for (let i = 0; i < encodedPages.length; i += 1) {
    const page = encodedPages[i];
    const num = String(i + 1).padStart(4, '0');
    const imgMime = page.mimeType || 'image/jpeg';
    const imgExt = imgMime === 'image/png' ? 'png' : 'jpg';
    const imgHref = `images/p${num}.${imgExt}`;
    const xhtmlHref = `pages/p${num}.xhtml`;
    const pw = page.width || width;
    const ph = page.height || height;

    zip.file(`OEBPS/${imgHref}`, page.bytes, { compression: 'STORE' });

    const pageXhtml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escapeXmlText(safeLang)}" lang="${escapeXmlText(safeLang)}">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=${pw}, height=${ph}" />\n  <title>${escapeXmlText(`${safeTitle} - Página ${i + 1}`)}</title>\n  <link rel="stylesheet" type="text/css" href="../styles/fixed.css" />\n</head>\n<body>\n  <div class="page-wrap"><img src="../${imgHref}" alt="${escapeXmlText(`Página ${i + 1}`)}" /></div>\n</body>\n</html>\n`;
    zip.file(`OEBPS/${xhtmlHref}`, pageXhtml, { compression: 'DEFLATE' });

    manifestLines.push(
      `    <item id="img-${num}" href="${imgHref}" media-type="${escapeXmlText(imgMime)}" />`,
      `    <item id="page-${num}" href="${xhtmlHref}" media-type="application/xhtml+xml" />`
    );
    spineLines.push(`    <itemref idref="page-${num}" />`);
    pageHrefs.push(xhtmlHref);
  }

  const resolvedToc =
    Array.isArray(tocEntries) && tocEntries.length > 0
      ? tocEntries
      : buildFallbackTocEntries(encodedPages.length);

  const navLis = resolvedToc.map((entry) => {
    const targetIdx = Math.max(0, Math.min(pageHrefs.length - 1, Math.floor(entry.pageIndex || 0)));
    return `      <li><a href="${escapeXmlText(pageHrefs[targetIdx])}">${escapeXmlText(entry.title)}</a></li>`;
  });
  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXmlText(safeLang)}" lang="${escapeXmlText(safeLang)}">\n<head>\n  <meta charset="utf-8" />\n  <title>Sumário</title>\n</head>\n<body>\n  <nav epub:type="toc" id="toc">\n    <h1>Sumário</h1>\n    <ol>\n${navLis.join('\n')}\n    </ol>\n  </nav>\n</body>\n</html>\n`;
  zip.file('OEBPS/nav.xhtml', navXhtml, { compression: 'DEFLATE' });

  const ncxPoints = resolvedToc.map((entry, idx) => {
    const targetIdx = Math.max(0, Math.min(pageHrefs.length - 1, Math.floor(entry.pageIndex || 0)));
    return `    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">\n      <navLabel><text>${escapeXmlText(entry.title)}</text></navLabel>\n      <content src="${escapeXmlText(pageHrefs[targetIdx])}" />\n    </navPoint>`;
  });
  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n  <head>\n    <meta name="dtb:uid" content="${escapeXmlText(uid)}" />\n    <meta name="dtb:depth" content="1" />\n  </head>\n  <docTitle><text>${escapeXmlText(safeTitle)}</text></docTitle>\n  <navMap>\n${ncxPoints.join('\n')}\n  </navMap>\n</ncx>\n`;
  zip.file('OEBPS/toc.ncx', tocNcx, { compression: 'DEFLATE' });

  const writingMode = dir === 'rtl' ? 'horizontal-rl' : 'horizontal-lr';
  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" prefix="rendition: http://www.idpf.org/vocab/rendition/#">\n  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n    <dc:identifier id="pub-id">${escapeXmlText(uid)}</dc:identifier>\n    <dc:title>${escapeXmlText(safeTitle)}</dc:title>\n    <dc:creator>${escapeXmlText(safeAuthor)}</dc:creator>\n    <dc:language>${escapeXmlText(safeLang)}</dc:language>\n    <meta property="dcterms:modified">${modifiedIso}</meta>\n    <meta property="rendition:layout">pre-paginated</meta>\n    <meta property="rendition:spread">none</meta>\n    <meta property="rendition:orientation">portrait</meta>\n    <meta name="book-type" content="comic" />\n    <meta name="fixed-layout" content="true" />\n    <meta name="original-resolution" content="${width}x${height}" />\n    <meta name="orientation-lock" content="portrait" />\n    <meta name="primary-writing-mode" content="${writingMode}" />\n    <meta name="zero-gutter" content="true" />\n    <meta name="zero-margin" content="true" />\n    <meta name="cover" content="cover-img" />\n  </metadata>\n  <manifest>\n${manifestLines.join('\n')}\n  </manifest>\n  <spine toc="ncx" page-progression-direction="${dir}">\n${spineLines.join('\n')}\n  </spine>\n</package>\n`;
  zip.file('OEBPS/content.opf', opfXml, { compression: 'DEFLATE' });

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
  });
  const blob =
    typeof Blob !== 'undefined'
      ? new Blob([bytes], { type: 'application/epub+zip' })
      : null;

  return { bytes, blob, mimeType: 'application/epub+zip', pageCount: encodedPages.length };
}

/**
 * Gerador de PDF 1.4 mínimo próprio sem dependência externa (saída reserva para Kindle).
 * - Um objeto de imagem JPEG (`/DCTDecode`) por página.
 * - Usa `/DeviceGray` automaticamente quando o stream JPEG tem 1 componente (cinza), ou `/DeviceRGB` para 3 componentes.
 * - MediaBox de `1072 × 1448` pt-equivalente.
 * - Tabela `xref` com offsets exatos em bytes.
 */
export function buildKindlePdf(
  encodedPages = [],
  { width = KINDLE_PROFILE.width, height = KINDLE_PROFILE.height, title = '' } = {}
) {
  if (!encodedPages.length) {
    throw new Error('Nenhuma página disponível para gerar PDF.');
  }

  const encoder = new TextEncoder();
  const chunks = [];
  let cursor = 0;

  const pushStr = (s) => {
    const u8 = encoder.encode(s);
    chunks.push(u8);
    cursor += u8.byteLength;
  };
  const pushBytes = (u8) => {
    chunks.push(u8);
    cursor += u8.byteLength;
  };

  // Cabeçalho PDF 1.4 com comentário binário recomendado pela especificação
  pushStr('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const pageCount = encodedPages.length;
  const totalObjects = 2 + pageCount * 3 + (title ? 1 : 0);
  const offsets = new Array(totalObjects + 1).fill(0);

  // Objeto 1: Catalog
  offsets[1] = cursor;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Objeto 2: Pages
  const kidsRefs = [];
  for (let i = 0; i < pageCount; i += 1) {
    kidsRefs.push(`${3 + i * 3} 0 R`);
  }
  offsets[2] = cursor;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${pageCount} >>\nendobj\n`);

  // Objetos de página, imagem e conteúdo
  for (let i = 0; i < pageCount; i += 1) {
    const page = encodedPages[i];
    const pw = Math.max(1, Math.round(page.width || width));
    const ph = Math.max(1, Math.round(page.height || height));
    const pageObjId = 3 + i * 3;
    const imgObjId = pageObjId + 1;
    const contentObjId = pageObjId + 2;

    const jpegBytes = page.bytes instanceof Uint8Array ? page.bytes : new Uint8Array(page.bytes);
    const components = page.colorComponents || detectJpegComponents(jpegBytes);
    const colorSpace = components === 1 ? '/DeviceGray' : '/DeviceRGB';

    offsets[pageObjId] = cursor;
    pushStr(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im1 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    offsets[imgObjId] = cursor;
    pushStr(
      `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pw} /Height ${ph} /ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`
    );
    pushBytes(jpegBytes);
    pushStr('\nendstream\nendobj\n');

    const contentStream = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im1 Do\nQ\n`;
    const contentBytes = encoder.encode(contentStream);
    offsets[contentObjId] = cursor;
    pushStr(
      `${contentObjId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`
    );
    pushBytes(contentBytes);
    pushStr('endstream\nendobj\n');
  }

  let infoRefStr = '';
  if (title) {
    const infoObjId = 3 + pageCount * 3;
    const safePdfTitle = String(title)
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/[()\\]/g, '\\$&')
      .trim();
    offsets[infoObjId] = cursor;
    pushStr(`${infoObjId} 0 obj\n<< /Title (${safePdfTitle}) /Producer (OmniPrism E-ink Studio) >>\nendobj\n`);
    infoRefStr = ` /Info ${infoObjId} 0 R`;
  }

  // Tabela xref com offsets exatos
  const xrefOffset = cursor;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id += 1) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R${infoRefStr} >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const out = new Uint8Array(cursor);
  let pos = 0;
  for (const part of chunks) {
    out.set(part, pos);
    pos += part.byteLength;
  }

  const blob = typeof Blob !== 'undefined' ? new Blob([out], { type: 'application/pdf' }) : null;
  return { bytes: out, blob, mimeType: 'application/pdf', pageCount };
}

/**
 * Constrói CBZ otimizado (`0001.jpg`..`9999.jpg`) com nome seguro FAT32 para outros leitores
 * (Kobo, KOReader, apps). Não recomendado para Kindle nem listado para Xteink.
 */
export async function buildOptimizedMangaCbz(encodedPages = []) {
  if (!encodedPages.length) {
    throw new Error('Nenhuma página disponível para gerar CBZ.');
  }
  const JSZip = await loadJsZip();
  const zip = new JSZip();

  for (let i = 0; i < encodedPages.length; i += 1) {
    const page = encodedPages[i];
    const ext = page.mimeType === 'image/png' ? 'png' : 'jpg';
    const entryName = `${String(i + 1).padStart(4, '0')}.${ext}`;
    zip.file(entryName, page.bytes, { compression: 'STORE' });
  }

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/vnd.comicbook+zip',
    compression: 'STORE',
  });
  const blob =
    typeof Blob !== 'undefined'
      ? new Blob([bytes], { type: 'application/vnd.comicbook+zip' })
      : null;

  return { bytes, blob, mimeType: 'application/vnd.comicbook+zip', pageCount: encodedPages.length };
}

/**
 * Formata relatório curto `.txt` opcional para inclusão no `.zip` de lote.
 */
export function formatConversionReportText(reports = []) {
  const list = Array.isArray(reports) ? reports : [reports];
  const lines = [
    'OMNIPRISM — RELATÓRIO DE CONVERSÃO (KINDLE 2024)',
    `Gerado em: ${new Date().toISOString()}`,
    '',
  ];
  for (const r of list) {
    if (!r) continue;
    lines.push(`Arquivo: ${r.outputFileName || r.title || 'Volume'}`);
    lines.push(`- Formato: ${String(r.outputFormat || 'epub').toUpperCase()} (${r.readingDirection || 'rtl'})`);
    lines.push(`- Páginas de entrada: ${r.inputPages || 0} -> Páginas finais: ${r.outputPages || 0}`);
    lines.push(`- Bordas recortadas: ${r.croppedPages || 0}`);
    lines.push(`- Páginas duplas (spreads) divididas: ${r.spreadsSplit || 0}`);
    lines.push(`- Tiras webtoon fatiadas: ${r.webtoonSlices || 0}`);
    lines.push(
      `- Páginas em branco encontradas: ${r.blankPagesFound || 0} · Duplicadas encontradas: ${r.duplicatePagesFound || 0}`
    );
    if (r.partsCount > 1) {
      lines.push(`- Dividido em ${r.partsCount} partes (limite de aviso: ${KINDLE_SEND_WARN_MB} MB)`);
    }
    lines.push(`- Tamanho final: ${((r.totalBytes || 0) / (1024 * 1024)).toFixed(2)} MB`);
    if (r.warnings?.length) {
      lines.push(`- Avisos: ${r.warnings.join(' | ')}`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

async function resolveInputPagesFromSource(source, { signal = null, decodeImage = decodeImageBytesToLuminance } = {}) {
  throwIfAborted(signal);
  // Fonte já em luminância (útil para testes e prévia em memória)
  if (Array.isArray(source.luminancePages)) {
    return {
      ok: true,
      chapterTitle: source.chapterTitle || deriveChapterTitleFromFileName(source.name || '', 1),
      pages: source.luminancePages,
    };
  }

  // Fonte de imagens soltas / pasta
  if (Array.isArray(source.files)) {
    const sorted = collectLooseImageFiles(source.files);
    const decoded = [];
    for (const file of sorted) {
      throwIfAborted(signal);
      if (file.luminance) {
        decoded.push({ name: file.name, luminance: file.luminance, width: file.width, height: file.height });
      } else {
        const raw = file.bytes ? file.bytes : await toUint8Array(file.blob || file);
        const img = await decodeImage(raw, file.type || file.mimeType || 'image/jpeg');
        decoded.push({ name: file.name || 'page.jpg', ...img });
      }
    }
    return {
      ok: true,
      chapterTitle: source.chapterTitle || deriveChapterTitleFromFileName(source.name || 'Pasta', 1),
      pages: decoded,
    };
  }

  const name = String(source.name || 'manga.cbz');
  const lower = name.toLowerCase();
  const bytes = await toUint8Array(source.bytes || source.blob || source);

  if (lower.endsWith('.cbr') || isRarSignature(bytes)) {
    return { ok: false, isCbr: true, error: buildCbrGuidanceMessage(name), pages: [] };
  }

  if (lower.endsWith('.pdf')) {
    const res = await extractLuminancePagesFromPdf(bytes, { signal });
    return {
      ok: res.ok,
      chapterTitle: source.chapterTitle || deriveChapterTitleFromFileName(name, 1),
      pages: res.pages,
    };
  }

  if (lower.endsWith('.epub')) {
    const extracted = await extractImagesFromEpub(bytes, { fileName: name, signal });
    if (!extracted.ok) return { ok: false, error: extracted.error, pages: [] };
    const decoded = [];
    for (const entry of extracted.entries) {
      throwIfAborted(signal);
      const img = await decodeImage(entry.bytes, entry.mimeType);
      decoded.push({ name: entry.name, ...img });
    }
    return {
      ok: true,
      chapterTitle: source.chapterTitle || deriveChapterTitleFromFileName(name, 1),
      pages: decoded,
    };
  }

  // Padrão: .cbz / .zip
  const extracted = await extractImagesFromCbz(bytes, { fileName: name, signal });
  if (!extracted.ok) return { ok: false, isCbr: extracted.isCbr, error: extracted.error, pages: [] };

  const decoded = [];
  for (const entry of extracted.entries) {
    throwIfAborted(signal);
    const img = await decodeImage(entry.bytes, entry.mimeType);
    decoded.push({ name: entry.name, ...img });
  }
  return {
    ok: true,
    chapterTitle: source.chapterTitle || deriveChapterTitleFromFileName(name, 1),
    pages: decoded,
  };
}

/**
 * Converte uma entrada (ou vários capítulos para juntar em um volume) para Kindle Basic 2024
 * em EPUB 3 Fixed-Layout RTL/LTR, PDF reserva ou CBZ otimizado.
 */
export async function convertMangaForKindle(
  sourcesInput,
  {
    presetId = 'manga-bw-clean',
    outputFormat = 'epub', // 'epub' | 'pdf' | 'cbz'
    readingDirection = null,
    spreadMode = null,
    skipFirstPage = true,
    keepPages = null,
    cropEnabled = true,
    cropMode = null,
    cropMarginPct = null,
    maxTrimRatio = 0.08,
    autoLevels = null,
    whitenPaper = null,
    despeckle = null,
    webtoonSlice = null,
    dither = null,
    grayLevels = 16,
    removeBlankPages = false,
    removeDuplicatePages = false,
    splitLargeParts = true,
    maxPartBytes = KINDLE_SEND_WARN_BYTES,
    mergeChapters = false,
    metadata = {},
    coverBytes = null,
    coverMimeType = 'image/jpeg',
    coverPageIndex = 0,
    signal = null,
    onProgress = null,
    fileIndex = 0,
    fileTotal = 1,
    decodeImage = decodeImageBytesToLuminance,
    encodeImage = encodeLuminanceToImage,
  } = {}
) {
  throwIfAborted(signal);
  const preset = resolveMangaPreset(presetId);
  const resolvedDir = readingDirection || preset.readingDirection || 'rtl';
  const resolvedSpread = spreadMode || preset.spreadMode || (resolvedDir === 'rtl' ? 'split-rtl' : 'split-ltr');
  const resolvedCropMode = cropMode || preset.cropMode || 'chapter-median';
  const resolvedCropMargin = cropMarginPct ?? preset.cropMarginPct ?? 1;
  const resolvedAutoLevels = autoLevels ?? preset.autoLevels;
  const resolvedWhiten = whitenPaper ?? preset.whitenPaper;
  const resolvedDespeckle = despeckle ?? preset.despeckle;
  const resolvedWebtoon = webtoonSlice ?? preset.webtoonSlice;
  const resolvedDither = dither ?? preset.dither;

  const sources = Array.isArray(sourcesInput) ? sourcesInput : [sourcesInput];
  const rawPages = [];
  const rawChapterStarts = [];

  for (let sIdx = 0; sIdx < sources.length; sIdx += 1) {
    throwIfAborted(signal);
    const src = sources[sIdx];
    const resolved = await resolveInputPagesFromSource(src, { signal, decodeImage });
    if (!resolved.ok) {
      return {
        ok: false,
        isCbr: Boolean(resolved.isCbr),
        error: resolved.error || 'Falha ao ler arquivo de mangá.',
      };
    }
    if (resolved.pages.length > 0) {
      if (mergeChapters || sources.length > 1) {
        rawChapterStarts.push({
          title: src.chapterTitle || deriveChapterTitleFromFileName(src.name || '', sIdx + 1),
          rawStartIndex: rawPages.length,
        });
      }
      rawPages.push(...resolved.pages);
    }
  }

  if (rawPages.length === 0) {
    return { ok: false, error: 'Nenhuma imagem válida encontrada no arquivo.' };
  }

  // Amostra para calcular chapter-median estável
  let chapterMedian = null;
  if (cropEnabled && resolvedCropMode === 'chapter-median') {
    const sampleStep = Math.max(1, Math.floor(rawPages.length / 12));
    const sampleBoxes = [];
    for (let i = 0; i < rawPages.length; i += sampleStep) {
      const p = rawPages[i];
      sampleBoxes.push(
        detectContentBoundingBox(p.luminance, p.width, p.height, {
          marginPct: resolvedCropMargin,
          maxTrimRatio,
        })
      );
    }
    chapterMedian = computeChapterMedianCropBox(sampleBoxes);
  }

  // Processamento página a página (streaming)
  const processedFrames = [];
  const rawToOutputStart = new Map();
  let croppedPages = 0;
  let spreadsSplit = 0;
  let webtoonSlices = 0;

  for (let i = 0; i < rawPages.length; i += 1) {
    throwIfAborted(signal);
    rawToOutputStart.set(i, processedFrames.length);
    const p = rawPages[i];

    const pipeOut = processPageLuminancePipeline(p.luminance, p.width, p.height, {
      profileId: KINDLE_PROFILE.id,
      presetId: preset.id,
      pageIndex: i,
      cropEnabled,
      cropMode: resolvedCropMode,
      cropMarginPct: resolvedCropMargin,
      maxTrimRatio,
      chapterMedian,
      spreadMode: resolvedSpread,
      skipFirstPage,
      keepPages,
      webtoonSlice: resolvedWebtoon,
      autoLevels: resolvedAutoLevels,
      whitenPaper: resolvedWhiten,
      despeckle: resolvedDespeckle,
      dither: resolvedDither,
      grayLevels,
    });

    croppedPages += pipeOut.croppedCount;
    if (pipeOut.wasSpread && (pipeOut.spreadAction === 'split-rtl' || pipeOut.spreadAction === 'split-ltr')) {
      spreadsSplit += 1;
    }
    webtoonSlices += pipeOut.webtoonSlicesCount;

    for (const frame of pipeOut.pages) {
      processedFrames.push(frame);
    }

    onProgress?.({
      stage: `Processando página ${i + 1}/${rawPages.length}...`,
      current: i + 1,
      total: rawPages.length,
      percent: Math.round(((i + 1) / rawPages.length) * 65),
      estimatedBytes: processedFrames.length * 140 * 1024,
      fileIndex,
      fileTotal,
    });
    if (i % 5 === 0) await yieldFrame();
  }

  // Detecção de páginas em branco e duplicadas (nunca apaga sem opção explícita)
  const anomalyCheck = detectBlankAndDuplicatePages(processedFrames);
  const removeSet = new Set();
  if (removeBlankPages) {
    for (const idx of anomalyCheck.blankIndices) removeSet.add(idx);
  }
  if (removeDuplicatePages) {
    for (const pair of anomalyCheck.duplicatePairs) removeSet.add(pair.index);
  }

  const keptFrames = [];
  const oldToNewIdx = new Map();
  for (let i = 0; i < processedFrames.length; i += 1) {
    if (removeSet.has(i)) continue;
    oldToNewIdx.set(i, keptFrames.length);
    keptFrames.push(processedFrames[i]);
  }

  const finalFrames = keptFrames.length > 0 ? keptFrames : processedFrames;

  // Remapeia TOC dos capítulos
  const tocEntries = rawChapterStarts
    .map((ch) => {
      const outStart = rawToOutputStart.get(ch.rawStartIndex) ?? 0;
      const mapped = oldToNewIdx.get(outStart) ?? Math.min(finalFrames.length - 1, outStart);
      return { title: ch.title, pageIndex: mapped };
    })
    .filter((entry, idx, arr) => idx === 0 || entry.pageIndex !== arr[idx - 1].pageIndex);

  // Codificação das páginas em JPEG baseline (ou PNG se pedido)
  const encodedPages = [];
  let estimatedBytes = 0;
  const imgFormat = outputFormat === 'pdf' ? 'image/jpeg' : KINDLE_PROFILE.outputFormat;

  for (let i = 0; i < finalFrames.length; i += 1) {
    throwIfAborted(signal);
    const frame = finalFrames[i];
    const encoded = await encodeImage(frame.luminance, frame.width, frame.height, {
      format: imgFormat,
      quality: KINDLE_PROFILE.jpegQuality,
    });
    estimatedBytes += encoded.bytes?.byteLength || 0;
    encodedPages.push({
      bytes: encoded.bytes,
      mimeType: encoded.mimeType || 'image/jpeg',
      width: encoded.width || frame.width,
      height: encoded.height || frame.height,
      colorComponents: encoded.colorComponents,
    });

    onProgress?.({
      stage: `Codificando página ${i + 1}/${finalFrames.length}...`,
      current: i + 1,
      total: finalFrames.length,
      percent: 65 + Math.round(((i + 1) / finalFrames.length) * 28),
      estimatedBytes,
      fileIndex,
      fileTotal,
    });
    if (i % 5 === 0) await yieldFrame();
  }

  // Divisão automática em partes quando ultrapassa 190 MB (ou limite configurado)
  const parts = splitLargeParts
    ? splitPagesIntoParts(encodedPages, { tocEntries, maxPartBytes })
    : [
        {
          partIndex: 1,
          partTotal: 1,
          startIndex: 0,
          endIndex: encodedPages.length - 1,
          pages: encodedPages,
          tocEntries: tocEntries.length > 0 ? tocEntries : buildFallbackTocEntries(encodedPages.length),
        },
      ];

  const baseTitle =
    metadata.title ||
    metadata.series ||
    deriveChapterTitleFromFileName(sources[0]?.name || 'Mangá', 1);
  const series = metadata.series || '';
  const volume = metadata.volume || '';
  const author = metadata.author || 'Autor desconhecido';
  const language = metadata.language || (resolvedDir === 'rtl' ? 'ja' : 'pt-BR');

  const outputs = [];
  let totalOutputBytes = 0;

  for (const part of parts) {
    throwIfAborted(signal);
    const partTitle =
      part.partTotal > 1 ? `${baseTitle} (Parte ${part.partIndex}/${part.partTotal})` : baseTitle;
    const partFileName = buildMangaOutputFileName({
      series: series || baseTitle,
      title: baseTitle,
      volume,
      partIndex: part.partIndex,
      partTotal: part.partTotal,
      format: outputFormat,
      deviceTag: outputFormat === 'cbz' ? 'Otimizado' : 'Kindle',
    });

    let built;
    if (outputFormat === 'pdf') {
      built = buildKindlePdf(part.pages, {
        width: KINDLE_PROFILE.width,
        height: KINDLE_PROFILE.height,
        title: partTitle,
      });
    } else if (outputFormat === 'cbz') {
      built = await buildOptimizedMangaCbz(part.pages);
    } else {
      built = await buildFixedLayoutMangaEpub(part.pages, {
        title: partTitle,
        author,
        language,
        readingDirection: resolvedDir,
        width: KINDLE_PROFILE.width,
        height: KINDLE_PROFILE.height,
        tocEntries: part.tocEntries,
        coverBytes: part.partIndex === 1 ? coverBytes : null,
        coverMimeType,
        coverPageIndex: part.partIndex === 1 ? coverPageIndex : 0,
      });
    }

    totalOutputBytes += built.bytes.byteLength;
    outputs.push({
      partIndex: part.partIndex,
      partTotal: part.partTotal,
      fileName: partFileName,
      bytes: built.bytes,
      blob: built.blob,
      mimeType: built.mimeType,
      pageCount: part.pages.length,
    });
  }

  const warnings = [];
  if (totalOutputBytes >= KINDLE_SEND_WARN_BYTES && !splitLargeParts) {
    warnings.push(
      `Arquivo com ${(totalOutputBytes / (1024 * 1024)).toFixed(1)} MB se aproxima do limite de ~${KINDLE_SEND_LIMIT_MB} MB do Send to Kindle. Ative "Dividir em partes".`
    );
  }
  if (anomalyCheck.blankIndices.length > 0 && !removeBlankPages) {
    warnings.push(`${anomalyCheck.blankIndices.length} página(s) em branco detectada(s) (mantidas).`);
  }
  if (anomalyCheck.duplicatePairs.length > 0 && !removeDuplicatePages) {
    warnings.push(`${anomalyCheck.duplicatePairs.length} página(s) duplicada(s) detectada(s) (mantidas).`);
  }

  const report = {
    title: baseTitle,
    outputFileName: outputs[0]?.fileName || '',
    outputFormat,
    readingDirection: resolvedDir,
    inputPages: rawPages.length,
    outputPages: encodedPages.length,
    croppedPages,
    spreadsSplit,
    webtoonSlices,
    blankPagesFound: anomalyCheck.blankIndices.length,
    duplicatePagesFound: anomalyCheck.duplicatePairs.length,
    blankIndices: anomalyCheck.blankIndices,
    duplicatePairs: anomalyCheck.duplicatePairs,
    removedPagesCount: removeSet.size,
    partsCount: outputs.length,
    totalBytes: totalOutputBytes,
    exceedsSendToKindleWarn: outputs.some((o) => o.bytes.byteLength >= KINDLE_SEND_WARN_BYTES),
    warnings,
  };

  onProgress?.({
    stage: 'Concluído',
    current: finalFrames.length,
    total: finalFrames.length,
    percent: 100,
    estimatedBytes: totalOutputBytes,
    fileIndex,
    fileTotal,
  });

  return {
    ok: true,
    outputs,
    primaryOutput: outputs[0],
    report,
  };
}

/**
 * Processa fila de lote (múltiplos arquivos um por vez), com progresso por arquivo,
 * cancelamento global (`signal`) ou individual (`isItemCancelled(idx)`), e `.zip` final
 * com relatório `.txt` opcional.
 */
export async function convertMangaBatchQueue(
  jobs = [],
  {
    zipName = 'manga-kindle-lote',
    includeReportTxt = true,
    signal = null,
    isItemCancelled = null,
    onProgress = null,
    onJobComplete = null,
    ...conversionOptions
  } = {}
) {
  throwIfAborted(signal);
  const queue = Array.isArray(jobs) ? jobs : [];
  if (queue.length === 0) {
    return { ok: false, error: 'Nenhum arquivo na fila de conversão.' };
  }

  const JSZip = await loadJsZip();
  const bundleZip = new JSZip();
  const usedNames = new Set();
  const reports = [];
  const failed = [];
  const cancelled = [];

  for (let i = 0; i < queue.length; i += 1) {
    throwIfAborted(signal);
    const job = queue[i];
    if (typeof isItemCancelled === 'function' && isItemCancelled(i, job)) {
      cancelled.push({ index: i, name: job?.name || `Item ${i + 1}` });
      continue;
    }

    const jobResult = await convertMangaForKindle(job.sources || job, {
      ...conversionOptions,
      ...(job.options || {}),
      metadata: { ...(conversionOptions.metadata || {}), ...(job.metadata || {}) },
      signal,
      fileIndex: i,
      fileTotal: queue.length,
      onProgress: (p) => {
        onProgress?.({
          ...p,
          fileIndex: i,
          fileTotal: queue.length,
          fileName: job?.name || `Item ${i + 1}`,
        });
      },
    });

    if (!jobResult.ok) {
      failed.push({ index: i, name: job?.name || `Item ${i + 1}`, error: jobResult.error });
      onJobComplete?.({ index: i, ok: false, error: jobResult.error });
      continue;
    }

    for (const out of jobResult.outputs) {
      let safeName = out.fileName;
      let n = 2;
      while (usedNames.has(safeName.toLowerCase())) {
        safeName = out.fileName.replace(/(\.[^.]+)$/, `-${n}$1`);
        n += 1;
      }
      usedNames.add(safeName.toLowerCase());
      bundleZip.file(safeName, out.bytes, { compression: 'STORE' });
    }

    reports.push(jobResult.report);
    onJobComplete?.({ index: i, ok: true, report: jobResult.report });
  }

  if (reports.length === 0) {
    return {
      ok: false,
      error: failed[0]?.error || 'Nenhum arquivo da fila pôde ser convertido.',
      failed,
      cancelled,
    };
  }

  const reportText = formatConversionReportText(reports);
  if (includeReportTxt) {
    bundleZip.file('relatorio-conversao.txt', reportText, { compression: 'DEFLATE' });
  }

  const zipBytes = await bundleZip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
  });
  const finalZipName = `${sanitizeFat32Filename(zipName || 'manga-kindle-lote', { maxLength: 64 })}.zip`;
  const blob = typeof Blob !== 'undefined' ? new Blob([zipBytes], { type: 'application/zip' }) : null;

  return {
    ok: true,
    bytes: zipBytes,
    blob,
    fileName: finalZipName,
    succeededCount: reports.length,
    failed,
    cancelled,
    reports,
    reportText,
  };
}
