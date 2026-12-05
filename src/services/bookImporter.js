/**
 * Importador de arquivos da Biblioteca local (OmniPrism v2.7.4 — Fase 5A).
 *
 * Bibliotecas pesadas (`jszip`, `pdfjs-dist`) são carregadas EXCLUSIVAMENTE via `import()`
 * dinâmico, mantendo o bundle inicial intocado.
 *
 * Formatos suportados:
 * - `.epub`: título, autor, idioma e capa a partir do OPF localizado via `META-INF/container.xml`
 * - `.pdf`: número de páginas e capa renderizada a partir da 1ª página
 * - `.cbz`: imagens em ordem natural (ignorando `__MACOSX` e arquivos não-imagem), capa = 1ª imagem
 * - `.cbr`: recusa segura com orientação clara para renomear ou reempacotar como `.cbz` (ZIP)
 */

import {
  checkLargeBookFileWarning,
  computeBinarySha256Hex,
  relinkBookFile,
  saveImportedBookFile,
} from './bookStorage.js';

export const COVER_THUMB_MAX_WIDTH = 400;
export const COVER_THUMB_ASPECT_RATIO = 2 / 3; // width / height => 400x600
export const COVER_THUMB_JPEG_QUALITY = 0.82;

const IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|gif|avif|bmp)$/i;
const NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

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
    const err = new Error('Importação cancelada pelo usuário.');
    err.name = 'AbortError';
    throw err;
  }
}

export function cleanFileTitle(fileName = '') {
  return String(fileName || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Livro sem título';
}

export function detectFileExtension(fileName = '') {
  const match = String(fileName || '')
    .trim()
    .toLowerCase()
    .match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

function hasRarMagicBytes(bytes) {
  // RAR4: 52 61 72 21 1A 07 00 | RAR5: 52 61 72 21 1A 07 01 00
  return (
    bytes &&
    bytes.length >= 6 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x72 &&
    bytes[3] === 0x21 &&
    bytes[4] === 0x1a &&
    bytes[5] === 0x07
  );
}

function hasZipMagicBytes(bytes) {
  // PK\x03\x04 or PK\x05\x06 (empty) or PK\x07\x08
  return (
    bytes &&
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  );
}

function hasPdfMagicBytes(bytes) {
  if (!bytes || bytes.length < 5) return false;
  // Permite até 1024 bytes de preâmbulo conforme especificação PDF
  const limit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= limit; i += 1) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Normaliza e resolve caminhos internos de ZIP/EPUB bloqueando path traversal (`..`).
 */
export function resolveSafeZipPath(baseDir = '', relativePath = '') {
  const cleanRel = String(relativePath || '')
    .split('#')[0]
    .split('?')[0]
    .replace(/\\/g, '/')
    .trim();
  if (!cleanRel) return '';

  let decoded = cleanRel;
  try {
    decoded = decodeURIComponent(cleanRel);
  } catch {
    decoded = cleanRel;
  }

  const combined = decoded.startsWith('/')
    ? decoded.slice(1)
    : baseDir
      ? `${baseDir.replace(/\/+$/, '')}/${decoded}`
      : decoded;

  const segments = [];
  for (const part of combined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (segments.length === 0) return '';
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  return segments.join('/');
}

function decodeXmlEntities(str = '') {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTagAttributes(rawAttrs = '') {
  const attrs = {};
  const attrRe = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = attrRe.exec(rawAttrs)) !== null) {
    attrs[m[1].toLowerCase()] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

/**
 * Extrai metadados seguros do OPF (sem executar scripts nem rede).
 */
export function parseContainerOpfPath(containerXml = '') {
  const match = String(containerXml || '').match(/full-path\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  const raw = match ? match[1] || match[2] : '';
  return resolveSafeZipPath('', raw);
}

export function parseOpfMetadata(opfXml = '', opfPath = '') {
  const xml = String(opfXml || '');
  const titleMatch = xml.match(/<(?:[a-z0-9_-]+:)?title\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?title>/i);
  const creatorMatch = xml.match(/<(?:[a-z0-9_-]+:)?creator\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?creator>/i);
  const langMatch = xml.match(/<(?:[a-z0-9_-]+:)?language\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?language>/i);

  const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
  const author = creatorMatch ? decodeXmlEntities(creatorMatch[1]) : '';
  const language = langMatch ? decodeXmlEntities(langMatch[1]) : '';

  // Coleta itens do manifest
  const manifestItems = [];
  const itemRe = /<(?:[a-z0-9_-]+:)?item\b([^>]*)\/?>/gi;
  let itemMatch;
  while ((itemMatch = itemRe.exec(xml)) !== null) {
    const attrs = parseTagAttributes(itemMatch[1]);
    if (attrs.href) {
      manifestItems.push({
        id: attrs.id || '',
        href: attrs.href,
        mediaType: (attrs['media-type'] || '').toLowerCase(),
        properties: (attrs.properties || '').toLowerCase(),
      });
    }
  }

  // Coleta meta EPUB 2 (ex.: <meta name="cover" content="cover-img" />)
  let epub2CoverId = '';
  const metaRe = /<(?:[a-z0-9_-]+:)?meta\b([^>]*)\/?>/gi;
  let metaMatch;
  while ((metaMatch = metaRe.exec(xml)) !== null) {
    const attrs = parseTagAttributes(metaMatch[1]);
    if ((attrs.name || '').toLowerCase() === 'cover' && attrs.content) {
      epub2CoverId = attrs.content;
      break;
    }
  }

  // Prioridade de capa: EPUB 3 cover-image -> EPUB 2 meta cover -> heurística segura de imagem "cover"
  let coverItem =
    manifestItems.find((it) => /\bcover-image\b/.test(it.properties)) ||
    (epub2CoverId
      ? manifestItems.find(
          (it) =>
            it.id === epub2CoverId ||
            it.id.toLowerCase() === epub2CoverId.toLowerCase() ||
            it.href === epub2CoverId
        )
      : null) ||
    manifestItems.find(
      (it) =>
        it.mediaType.startsWith('image/') &&
        (/\bcover\b|capa/i.test(it.id) || /\bcover\b|capa/i.test(it.href))
    ) ||
    null;

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const coverZipPath = coverItem ? resolveSafeZipPath(opfDir, coverItem.href) : '';

  // Conta itens de spine (usado para validação mínima de EPUB íntegro)
  const spineRefs = [];
  const itemrefRe = /<(?:[a-z0-9_-]+:)?itemref\b([^>]*)\/?>/gi;
  let refMatch;
  while ((refMatch = itemrefRe.exec(xml)) !== null) {
    const attrs = parseTagAttributes(refMatch[1]);
    if (attrs.idref) spineRefs.push(attrs.idref);
  }

  return {
    title,
    author,
    language,
    coverZipPath,
    coverMediaType: coverItem?.mediaType || '',
    manifestCount: manifestItems.length,
    spineCount: spineRefs.length,
  };
}

/**
 * Filtra e ordena naturalmente as imagens válidas de um arquivo `.cbz`,
 * ignorando `__MACOSX`, arquivos ocultos (`._*`, `.DS_Store`) e não-imagens.
 */
export function filterAndSortCbzImageEntries(entryPaths = []) {
  return (Array.isArray(entryPaths) ? entryPaths : [])
    .filter((rawPath) => {
      const p = String(rawPath || '').replace(/\\/g, '/');
      if (!p || p.endsWith('/')) return false;
      const parts = p.split('/');
      if (parts.some((seg) => seg === '__MACOSX' || seg.startsWith('.'))) return false;
      return IMAGE_EXT_RE.test(p);
    })
    .sort((a, b) => NATURAL_COLLATOR.compare(a, b));
}

/**
 * Redimensiona uma imagem binária ou canvas para miniatura 2:3 de até 400 px de largura em JPEG.
 * Retorna `''` com segurança quando executado fora do navegador (ex.: Node tests).
 */
export async function generateCoverThumbnailDataUrl(
  source,
  {
    maxWidth = COVER_THUMB_MAX_WIDTH,
    quality = COVER_THUMB_JPEG_QUALITY,
    mimeType = 'image/jpeg',
  } = {}
) {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return '';
  }

  const targetW = Math.max(120, Math.min(COVER_THUMB_MAX_WIDTH, Math.round(Number(maxWidth) || COVER_THUMB_MAX_WIDTH)));
  const targetH = Math.round(targetW / COVER_THUMB_ASPECT_RATIO); // 2:3 -> 400x600

  // Caso já seja um canvas (ex.: 1ª página do PDF renderizada)
  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    return drawCenteredCoverCanvas(source, source.width, source.height, targetW, targetH, quality);
  }

  // Caso seja Uint8Array / ArrayBuffer / Blob de imagem
  const blob =
    source instanceof Blob
      ? source
      : new Blob([source], { type: mimeType || 'image/jpeg' });

  if (typeof createImageBitmap === 'function') {
    let bitmap = null;
    try {
      bitmap = await createImageBitmap(blob);
      return drawCenteredCoverCanvas(bitmap, bitmap.width, bitmap.height, targetW, targetH, quality);
    } catch {
      // Fallback via HTMLImageElement abaixo
    } finally {
      bitmap?.close?.();
    }
  }

  if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return '';
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao decodificar imagem de capa'));
      el.src = objectUrl;
    });
    return drawCenteredCoverCanvas(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      targetW,
      targetH,
      quality
    );
  } catch {
    return '';
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function drawCenteredCoverCanvas(sourceEl, srcW, srcH, maxW, maxH, quality) {
  if (!srcW || !srcH || typeof document === 'undefined') return '';

  // Ajusta largura até 400 px mantendo proporção 2:3 com recorte central suave (object-cover)
  const outW = Math.min(maxW, Math.max(160, Math.round(srcW)));
  const outH = Math.round(outW / COVER_THUMB_ASPECT_RATIO);

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Fundo neutro para PNGs com transparência antes de exportar JPEG
  ctx.fillStyle = '#f5f2eb';
  ctx.fillRect(0, 0, outW, outH);

  const scale = Math.max(outW / srcW, outH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const offsetX = (outW - drawW) / 2;
  const offsetY = (outH - drawH) / 2;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceEl, offsetX, offsetY, drawW, drawH);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  canvas.width = 0;
  canvas.height = 0;
  return dataUrl;
}

function guessImageMime(path = '') {
  const lower = String(path || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

// =============================================================================
// Parsers por formato
// =============================================================================

export async function inspectEpubBuffer(
  bytes,
  fileName = 'livro.epub',
  { signal = null, onStage = null } = {}
) {
  throwIfAborted(signal);
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

  onStage?.('Inspecionando pacote EPUB...', 25);
  const { findZipEntryRobust, inspectEpub } = await import('./epubInspector.js');
  throwIfAborted(signal);

  const preflight = await inspectEpub(u8, { fileName });
  throwIfAborted(signal);

  if (preflight.status === 'unsupported') {
    throw new Error(
      preflight.reasons?.[0] ||
        'Formato de livro não suportado. Use arquivos .epub sem DRM, .pdf ou .cbz.'
    );
  }

  if (preflight.status === 'corrupt') {
    throw new Error(
      preflight.reasons?.[0] ||
        'Não foi possível abrir este EPUB. O arquivo parece estar corrompido.'
    );
  }

  onStage?.('Lendo metadados OPF...', 55);
  const meta = preflight.meta || {};
  let coverDataUrl = '';

  if (meta.coverZipPath) {
    try {
      const JSZip = await loadJsZip();
      throwIfAborted(signal);
      const zip = await JSZip.loadAsync(u8);
      const coverEntry = findZipEntryRobust(zip, meta.coverZipPath);
      if (coverEntry) {
        onStage?.('Gerando miniatura da capa...', 75);
        const imgBytes = await coverEntry.async('uint8array');
        const mime = meta.coverMediaType || guessImageMime(meta.coverZipPath);
        if (mime === 'image/svg+xml' || /\.svg$/i.test(meta.coverZipPath)) {
          // Extrai imagem raster embutida em capa SVG, se existir, sem executar scripts SVG
          const svgText = new TextDecoder('utf-8', { fatal: false }).decode(imgBytes);
          const hrefMatch = svgText.match(
            /<image\b[^>]*(?:xlink:href|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/i
          );
          const embeddedHref = hrefMatch ? hrefMatch[1] || hrefMatch[2] : '';
          const svgDir = meta.coverZipPath.includes('/')
            ? meta.coverZipPath.slice(0, meta.coverZipPath.lastIndexOf('/'))
            : '';
          const embeddedPath = embeddedHref ? resolveSafeZipPath(svgDir, embeddedHref) : '';
          const embeddedEntry = embeddedPath ? findZipEntryRobust(zip, embeddedPath) : null;
          if (embeddedEntry) {
            const embBytes = await embeddedEntry.async('uint8array');
            coverDataUrl = await generateCoverThumbnailDataUrl(embBytes, {
              mimeType: guessImageMime(embeddedPath),
            });
          } else {
            // Renderiza SVG sanitizado (sem scripts/foreignObject) em canvas se no navegador
            const safeSvg = svgText
              .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
              .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, '')
              .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
            coverDataUrl = await generateCoverThumbnailDataUrl(
              new TextEncoder().encode(safeSvg),
              { mimeType: 'image/svg+xml' }
            );
          }
        } else {
          coverDataUrl = await generateCoverThumbnailDataUrl(imgBytes, {
            mimeType: mime,
          });
        }
      }
    } catch {
      coverDataUrl = '';
    }
  }

  return {
    format: 'epub',
    mimeType: 'application/epub+zip',
    title: meta.title || cleanFileTitle(fileName),
    author: meta.author || '',
    language: meta.language || '',
    totalPages: null,
    coverDataUrl,
    locator: null,
    drmStatus: preflight.status,
    drmType: preflight.drmType || null,
    epubInspectedAt: preflight.inspectedAt,
    epubDiagnostics: {
      status: preflight.status,
      drmType: preflight.drmType || null,
      reasons: preflight.reasons || [],
      warnings: preflight.warnings || [],
    },
  };
}

export async function inspectCbzBuffer(
  bytes,
  fileName = 'quadrinho.cbz',
  { signal = null, onStage = null } = {}
) {
  throwIfAborted(signal);
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (hasRarMagicBytes(u8)) {
    throw new Error(
      'Este arquivo está em formato RAR (CBR), mesmo com extensão .cbz. Reempacote as imagens como ZIP e salve como .cbz.'
    );
  }
  if (!hasZipMagicBytes(u8)) {
    throw new Error('Arquivo CBZ inválido ou corrompido (assinatura ZIP ausente).');
  }

  onStage?.('Lendo páginas do CBZ...', 30);
  const JSZip = await loadJsZip();
  throwIfAborted(signal);

  let zip;
  try {
    zip = await JSZip.loadAsync(u8);
  } catch {
    throw new Error('Não foi possível abrir este CBZ. O arquivo parece estar corrompido.');
  }

  throwIfAborted(signal);
  const allPaths = Object.keys(zip.files).filter((p) => !zip.files[p].dir);
  const imagePaths = filterAndSortCbzImageEntries(allPaths);

  if (imagePaths.length === 0) {
    throw new Error('O arquivo CBZ não contém nenhuma imagem válida.');
  }

  onStage?.('Gerando capa da 1ª página...', 70);
  let coverDataUrl = '';
  const firstEntry = zip.file(imagePaths[0]);
  if (firstEntry) {
    try {
      const firstBytes = await firstEntry.async('uint8array');
      coverDataUrl = await generateCoverThumbnailDataUrl(firstBytes, {
        mimeType: guessImageMime(imagePaths[0]),
      });
    } catch {
      coverDataUrl = '';
    }
  }

  return {
    format: 'cbz',
    mimeType: 'application/vnd.comicbook+zip',
    title: cleanFileTitle(fileName),
    author: '',
    language: '',
    totalPages: imagePaths.length,
    coverDataUrl,
    locator: { pageIndex: 0 },
  };
}

export async function inspectPdfBuffer(
  bytes,
  fileName = 'documento.pdf',
  { signal = null, onStage = null } = {}
) {
  throwIfAborted(signal);
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!hasPdfMagicBytes(u8)) {
    throw new Error('Arquivo PDF inválido ou corrompido (cabeçalho %PDF ausente).');
  }

  onStage?.('Carregando motor PDF...', 25);
  const pdfjs = await loadPdfJs();
  throwIfAborted(signal);

  // Copia o buffer porque o pdf.js pode transferir o ArrayBuffer ao worker
  const pdfCopy = new Uint8Array(u8);
  const loadingTask = pdfjs.getDocument({
    data: pdfCopy,
    disableAutoFetch: true,
    disableStream: true,
    isEvalSupported: false,
    useSystemFonts: false,
  });

  const abortListener = () => {
    try {
      loadingTask.destroy();
    } catch {
      // Ignora erro ao abortar
    }
  };
  signal?.addEventListener?.('abort', abortListener, { once: true });

  let pdfDoc = null;
  try {
    pdfDoc = await loadingTask.promise;
    throwIfAborted(signal);

    onStage?.('Lendo informações do PDF...', 55);
    const numPages = Math.max(0, Number(pdfDoc.numPages) || 0);
    if (numPages === 0) {
      throw new Error('O PDF não contém páginas legíveis.');
    }

    let pdfTitle = '';
    let pdfAuthor = '';
    try {
      const meta = await pdfDoc.getMetadata();
      pdfTitle = String(meta?.info?.Title || '').trim();
      pdfAuthor = String(meta?.info?.Author || '').trim();
    } catch {
      // Metadados opcionais
    }

    let coverDataUrl = '';
    if (typeof document !== 'undefined') {
      onStage?.('Renderizando capa da 1ª página...', 75);
      let page = null;
      try {
        page = await pdfDoc.getPage(1);
        throwIfAborted(signal);
        const baseViewport = page.getViewport({ scale: 1 });
        const scale =
          baseViewport.width > 0
            ? Math.min(2, Math.max(0.5, COVER_THUMB_MAX_WIDTH / baseViewport.width))
            : 1;
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport }).promise;
          coverDataUrl = await generateCoverThumbnailDataUrl(canvas);
        }
        canvas.width = 0;
        canvas.height = 0;
      } catch (renderErr) {
        if (renderErr?.name === 'AbortError') throw renderErr;
        coverDataUrl = '';
      } finally {
        page?.cleanup?.();
      }
    }

    return {
      format: 'pdf',
      mimeType: 'application/pdf',
      title: pdfTitle || cleanFileTitle(fileName),
      author: pdfAuthor,
      language: '',
      totalPages: numPages,
      coverDataUrl,
      locator: { pageIndex: 0 },
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    if (err?.name === 'PasswordException') {
      throw new Error('Este PDF está protegido por senha e não pode ser importado.');
    }
    throw new Error(
      err?.message?.startsWith('O PDF') || err?.message?.startsWith('Arquivo PDF')
        ? err.message
        : 'Não foi possível ler este PDF. O arquivo pode estar corrompido ou incompatível.'
    );
  } finally {
    signal?.removeEventListener?.('abort', abortListener);
    try {
      await pdfDoc?.destroy?.();
    } catch {
      // Silencioso
    }
  }
}

/**
 * Inspeciona um arquivo local (`File` ou `{ name, size, type, arrayBuffer }`) sem gravar ainda.
 */
export async function inspectBookFileInput(
  file,
  { signal = null, onStage = null } = {}
) {
  throwIfAborted(signal);
  if (!file) {
    throw new Error('Nenhum arquivo selecionado.');
  }

  const fileName = String(file.name || 'arquivo');
  const ext = detectFileExtension(fileName);

  if (ext === 'cbr') {
    throw new Error(
      'Arquivos .cbr (formato RAR) não são suportados diretamente. Se ele já for um ZIP, renomeie para .cbz; caso contrário, extraia as imagens, compacte em .zip e renomeie a extensão para .cbz.'
    );
  }

  if (['azw', 'azw3', 'kfx', 'mobi', 'prc'].includes(ext)) {
    throw new Error(
      `Formato Kindle (.${ext}) não é suportado pelo OmniPrism. Use arquivos .epub sem DRM, .pdf ou .cbz.`
    );
  }

  if (!['epub', 'pdf', 'cbz'].includes(ext)) {
    throw new Error(
      `Formato “. ${ext || 'desconhecido'}” não suportado na Biblioteca. Use arquivos .epub, .pdf, .cbz ou My Clippings.txt.`.replace(
        '. ',
        '.'
      )
    );
  }

  onStage?.('Lendo arquivo...', 10);
  let arrayBuffer;
  try {
    arrayBuffer =
      file instanceof ArrayBuffer
        ? file
        : ArrayBuffer.isView(file)
          ? file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
          : await file.arrayBuffer();
  } catch {
    throw new Error('Não foi possível ler o conteúdo deste arquivo.');
  }

  throwIfAborted(signal);
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.byteLength === 0) {
    throw new Error('O arquivo selecionado está vazio e não foi importado.');
  }

  if (hasRarMagicBytes(bytes)) {
    throw new Error(
      'Este arquivo usa compactação RAR (.cbr). Extraia as imagens, reempacote em .zip e renomeie para .cbz.'
    );
  }

  const contentHash = await computeBinarySha256Hex(bytes);
  throwIfAborted(signal);

  let inspected;
  if (ext === 'epub') {
    inspected = await inspectEpubBuffer(bytes, fileName, { signal, onStage });
  } else if (ext === 'pdf') {
    inspected = await inspectPdfBuffer(bytes, fileName, { signal, onStage });
  } else {
    inspected = await inspectCbzBuffer(bytes, fileName, { signal, onStage });
  }

  throwIfAborted(signal);
  const blob =
    typeof Blob !== 'undefined'
      ? file instanceof Blob
        ? file
        : new Blob([bytes], { type: inspected.mimeType })
      : bytes;

  return {
    ...inspected,
    size: bytes.byteLength,
    contentHash,
    blob,
    largeFileWarning: checkLargeBookFileWarning(bytes.byteLength),
  };
}

/**
 * Importa e persiste um arquivo de livro (`.epub`, `.pdf` ou `.cbz`) no IndexedDB.
 */
export async function importSingleBookFile(
  file,
  {
    signal = null,
    onStage = null,
    idbFactory = null,
    relinkBookId = null,
  } = {}
) {
  const inspected = await inspectBookFileInput(file, { signal, onStage });
  throwIfAborted(signal);

  onStage?.('Salvando na Biblioteca local...', 90);
  if (relinkBookId) {
    const res = await relinkBookFile(relinkBookId, inspected, { idbFactory });
    if (!res.ok) {
      return {
        ok: false,
        status: 'error',
        fileName: file.name || inspected.title,
        error: res.error || 'Não foi possível religar o arquivo.',
      };
    }
    return {
      ok: true,
      status: 'relinked',
      fileName: file.name || inspected.title,
      book: res.book,
      matchMethod: res.matchMethod,
      largeFileWarning: res.largeFileWarning || inspected.largeFileWarning,
    };
  }

  const saved = await saveImportedBookFile(inspected, { idbFactory });
  if (!saved.ok) {
    return {
      ok: false,
      status: saved.duplicate ? 'duplicate' : saved.quotaExceeded ? 'quota' : 'error',
      duplicate: Boolean(saved.duplicate),
      quotaExceeded: Boolean(saved.quotaExceeded),
      fileName: file.name || inspected.title,
      existingBook: saved.existingBook || null,
      error: saved.error || 'Não foi possível importar este arquivo.',
    };
  }

  return {
    ok: true,
    status: saved.status, // 'imported' | 'relinked'
    fileName: file.name || inspected.title,
    book: saved.book,
    largeFileWarning: saved.largeFileWarning || inspected.largeFileWarning,
  };
}
