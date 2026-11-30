/**
 * Otimizador de EPUB para leitores E-ink Xteink (OmniPrism v2.7.4 — Fase 5C).
 *
 * - Nunca altera o arquivo original: produz um novo arquivo `<nome>.xteink.epub`.
 * - Recusa EPUBs com DRM (`META-INF/encryption.xml` além de ofuscação de fontes).
 * - Limpa CSS (mantendo negrito, itálico, títulos, alinhamento e tamanho de imagem).
 * - Remove fontes embutidas (arquivos, `@font-face` e entradas no manifest).
 * - Redimensiona imagens raster para a largura do perfil (480 px, sem ampliar) em JPEG
 *   e/ou converte para escala de cinza com contraste nítido, mantendo SVG intacto e
 *   atualizando extensão, media-type e referências em XHTML, CSS e OPF.
 * - Normaliza `dc:title` e `dc:creator` (trim, NFC, fallback pelo nome do arquivo).
 * - Preserva capa válida nos padrões EPUB 3 (`properties="cover-image"`) e EPUB 2 (`meta name="cover"`).
 * - Sanitiza todo XHTML de saída (`sanitizeEpubXhtml`) e garante `mimetype` primeiro em STORE.
 */

import {
  DEFAULT_XTEINK_OPTIONS,
  XTEINK_DEVICE_PROFILE,
} from '../config/xteinkProfile.js';
import {
  cleanFileTitle,
  parseContainerOpfPath,
  resolveSafeZipPath,
} from './bookImporter.js';
import { sanitizeEpubXhtml } from './epubEngine.js';
import { validateEpubArchive } from './epubValidator.js';
import { escapeXmlText } from './pdfToEpubConverter.js';

const FONT_EXT_RE = /\.(?:ttf|otf|woff2?|eot)$/i;
const FONT_MIME_RE = /^(?:font\/|application\/(?:font-|vnd\.ms-opentype|x-font-))/i;
const RASTER_IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|gif|bmp)$/i;
const RASTER_IMAGE_MIME_RE = /^image\/(?:jpeg|jpg|png|webp|gif|bmp)$/i;
const SVG_EXT_RE = /\.svg$/i;
const SVG_MIME_RE = /^image\/svg\+xml$/i;

// Algoritmos conhecidos de ofuscação de fonte em EPUB (NÃO são DRM de conteúdo)
const ALLOWED_FONT_OBFUSCATION_ALGORITHMS = new Set([
  'http://www.idpf.org/2008/embedding',
  'http://ns.adobe.com/pdf/enc#rc',
]);

async function loadJsZip() {
  const mod = await import('jszip');
  return mod.default || mod;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const err = new Error('Otimização cancelada pelo usuário.');
    err.name = 'AbortError';
    throw err;
  }
}

export function buildXteinkOutputFileName(originalName = 'livro.epub') {
  const clean = String(originalName || 'livro.epub').trim();
  const base = clean
    .replace(/\.xteink\.epub$/i, '')
    .replace(/\.epub$/i, '')
    .trim() || 'livro';
  return `${base}${XTEINK_DEVICE_PROFILE.outputSuffix}`;
}

/**
 * Inspeciona `META-INF/encryption.xml` e detecta DRM de conteúdo.
 * Ofuscação exclusiva de fontes (IDPF / Adobe font mangling) é permitida.
 */
export function detectEpubDrm(encryptionXml = '') {
  const xml = String(encryptionXml || '').trim();
  if (!xml) {
    return { hasDrm: false, fontObfuscationOnly: false, algorithms: [] };
  }

  const algorithms = [];
  const methodRe = /<(?:\w+:)?EncryptionMethod\b[^>]*\bAlgorithm\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = methodRe.exec(xml)) !== null) {
    algorithms.push(m[1].trim());
  }

  const hasEncryptedData = /<(?:\w+:)?EncryptedData\b/i.test(xml);
  if (!hasEncryptedData) {
    return { hasDrm: false, fontObfuscationOnly: false, algorithms };
  }

  if (algorithms.length === 0) {
    return { hasDrm: true, fontObfuscationOnly: false, algorithms };
  }

  const nonFontAlgos = algorithms.filter(
    (alg) => !ALLOWED_FONT_OBFUSCATION_ALGORITHMS.has(alg.toLowerCase())
  );

  // Também verifica se os URI criptografados são arquivos que NÃO são fontes
  const uriRe = /<(?:\w+:)?CipherReference\b[^>]*\bURI\s*=\s*["']([^"']+)["']/gi;
  const uris = [];
  while ((m = uriRe.exec(xml)) !== null) {
    uris.push(m[1].trim());
  }
  const encryptsNonFontResource = uris.some((u) => !FONT_EXT_RE.test(u));

  const hasDrm = nonFontAlgos.length > 0 || encryptsNonFontResource;
  return {
    hasDrm,
    fontObfuscationOnly: !hasDrm && algorithms.length > 0,
    algorithms,
  };
}

/**
 * Remove blocos `@font-face { ... }` do CSS e retorna contagem de blocos removidos.
 */
export function stripFontFaceRules(css = '') {
  let removed = 0;
  const cleaned = String(css || '').replace(/@font-face\s*\{[^{}]*\}/gi, () => {
    removed += 1;
    return '';
  });
  return { css: cleaned.trim(), removedFontFaces: removed };
}

const SAFE_CSS_PROPERTIES = new Set([
  'font-weight',
  'font-style',
  'text-align',
  'text-indent',
  'text-decoration',
]);

const HEADING_SELECTOR_RE = /(?:^|[\s,>+~])h[1-6](?:$|[\s,>+~.:#[])/i;
const IMG_SELECTOR_RE = /(?:^|[\s,>+~])img(?:$|[\s,>+~.:#[])/i;

/**
 * Limpa CSS mantendo apenas propriedades essenciais para E-ink:
 * negrito, itálico, títulos, alinhamento e tamanho de imagem.
 * Também bloqueia `@import` e URLs remotas (`http(s)://`).
 */
export function cleanEpubCssForEink(rawCss = '', { removeFontFace = true } = {}) {
  let css = String(rawCss || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import\b[^;]+;/gi, '');

  let removedFontFaces = 0;
  if (removeFontFace) {
    const ff = stripFontFaceRules(css);
    css = ff.css;
    removedFontFaces = ff.removedFontFaces;
  }

  // Remove quaisquer URLs remotas de CSS
  css = css.replace(/url\(\s*['"]?\s*(?:https?:|\/\/)[^)]+\)/gi, 'none');

  const keptRules = [];
  const ruleRe = /([^{}@][^{}]*?)\{([^{}]*)\}/g;
  let match;

  while ((match = ruleRe.exec(css)) !== null) {
    const selector = match[1].replace(/\s+/g, ' ').trim();
    const declarationsRaw = match[2];
    if (!selector || !declarationsRaw.trim()) continue;

    const isHeading = HEADING_SELECTOR_RE.test(selector);
    const isImage = IMG_SELECTOR_RE.test(selector);

    const keptDecls = [];
    for (const decl of declarationsRaw.split(';')) {
      const colonIdx = decl.indexOf(':');
      if (colonIdx === -1) continue;
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      const val = decl.slice(colonIdx + 1).trim();
      if (!prop || !val) continue;
      if (/expression\(|javascript:|https?:\/\//i.test(val)) continue;

      if (SAFE_CSS_PROPERTIES.has(prop)) {
        keptDecls.push(`${prop}: ${val}`);
      } else if (
        isHeading &&
        ['font-size', 'margin', 'margin-top', 'margin-bottom', 'line-height', 'page-break-after'].includes(prop)
      ) {
        keptDecls.push(`${prop}: ${val}`);
      } else if (
        isImage &&
        ['width', 'max-width', 'height', 'max-height', 'display', 'margin', 'margin-left', 'margin-right'].includes(prop)
      ) {
        keptDecls.push(`${prop}: ${val}`);
      }
    }

    if (keptDecls.length > 0) {
      keptRules.push(`${selector} { ${keptDecls.join('; ')}; }`);
    }
  }

  // Garante regra base segura para imagens caberem na tela E-ink
  keptRules.push('img { max-width: 100%; height: auto; }');

  return {
    css: `${keptRules.join('\n')}\n`,
    removedFontFaces,
  };
}

/**
 * Converte buffer RGBA em escala de cinza com contraste nítido (função pura testável sem DOM).
 */
export function applyEinkGrayscaleContrastToRgba(
  rgbaData,
  {
    contrastFactor = XTEINK_DEVICE_PROFILE.contrastFactor,
    midpoint = XTEINK_DEVICE_PROFILE.contrastMidpoint,
  } = {}
) {
  if (!rgbaData || rgbaData.length === 0) return rgbaData;
  const factor = Math.max(0.5, Number(contrastFactor) || 1.28);
  const mid = Number.isFinite(Number(midpoint)) ? Number(midpoint) : 128;

  for (let i = 0; i < rgbaData.length; i += 4) {
    const r = rgbaData[i];
    const g = rgbaData[i + 1];
    const b = rgbaData[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const contrasted = Math.max(0, Math.min(255, Math.round((lum - mid) * factor + mid)));
    rgbaData[i] = contrasted;
    rgbaData[i + 1] = contrasted;
    rgbaData[i + 2] = contrasted;
  }
  return rgbaData;
}

/**
 * Processador de imagem via Canvas 2D do navegador:
 * - Redimensiona para caber em `maxWidth` (480 px) SEM ampliar.
 * - Opcionalmente aplica escala de cinza com contraste nítido.
 * - Codifica em JPEG na qualidade definida no perfil.
 */
async function processRasterImageInBrowserCanvas(
  bytes,
  mimeType,
  {
    maxWidth = XTEINK_DEVICE_PROFILE.width,
    resize = true,
    grayscale = true,
    quality = XTEINK_DEVICE_PROFILE.jpegQuality,
  } = {}
) {
  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') {
    return { processed: false, bytes, mimeType };
  }

  const blob = new Blob([bytes], { type: mimeType || 'image/jpeg' });
  let sourceEl = null;
  let origW = 0;
  let origH = 0;
  let objectUrl = null;

  try {
    if (typeof createImageBitmap === 'function') {
      sourceEl = await createImageBitmap(blob);
      origW = sourceEl.width;
      origH = sourceEl.height;
    } else if (typeof Image !== 'undefined' && typeof URL !== 'undefined') {
      objectUrl = URL.createObjectURL(blob);
      sourceEl = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Falha ao decodificar imagem.'));
        img.src = objectUrl;
      });
      origW = sourceEl.naturalWidth;
      origH = sourceEl.naturalHeight;
    }
  } catch {
    sourceEl = null;
  }

  if (!sourceEl || origW <= 0 || origH <= 0) {
    if (objectUrl && typeof URL !== 'undefined') URL.revokeObjectURL(objectUrl);
    return { processed: false, bytes, mimeType };
  }

  try {
    // Nunca amplia imagens menores que a largura alvo
    const scale = resize && origW > maxWidth ? maxWidth / origW : 1;
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(targetW, targetH)
        : document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { processed: false, bytes, mimeType };

    // Fundo branco para PNG/WebP com transparência antes de virar JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(sourceEl, 0, 0, targetW, targetH);

    if (grayscale) {
      const imgData = ctx.getImageData(0, 0, targetW, targetH);
      applyEinkGrayscaleContrastToRgba(imgData.data);
      ctx.putImageData(imgData, 0, 0);
    }

    let outBlob = null;
    if (typeof canvas.convertToBlob === 'function') {
      outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    } else if (typeof canvas.toBlob === 'function') {
      outBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    }

    if (!outBlob) return { processed: false, bytes, mimeType };
    const outBytes = new Uint8Array(await outBlob.arrayBuffer());
    return {
      processed: true,
      bytes: outBytes,
      mimeType: 'image/jpeg',
      width: targetW,
      height: targetH,
    };
  } finally {
    sourceEl?.close?.();
    if (objectUrl && typeof URL !== 'undefined') URL.revokeObjectURL(objectUrl);
  }
}

function getRelativePath(fromDir, targetFullPath) {
  const fromParts = String(fromDir || '').split('/').filter(Boolean);
  const toParts = String(targetFullPath || '').split('/').filter(Boolean);
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common += 1;
  }
  const up = new Array(fromParts.length - common).fill('..');
  const down = toParts.slice(common);
  return [...up, ...down].join('/');
}

function parseAttributes(attrStr = '') {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = m[2] ?? m[3] ?? '';
  }
  return attrs;
}

function serializeAttributes(attrs = {}) {
  return Object.entries(attrs)
    .filter(([, val]) => val !== undefined && val !== null && val !== '')
    .map(([key, val]) => `${key}="${escapeXmlText(val)}"`)
    .join(' ');
}

function getDirOf(zipPath = '') {
  const clean = String(zipPath || '').replace(/^\/+/, '');
  return clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : '';
}

/**
 * Reescreve referências de arquivos renomeados (ex.: `.png` -> `.jpg`) dentro de um XHTML ou CSS.
 */
export function rewriteResourceReferences(content = '', ownerZipPath = '', renameMap = new Map()) {
  if (!renameMap || renameMap.size === 0) return content;
  const ownerDir = getDirOf(ownerZipPath);

  const replaceRef = (rawRef) => {
    const clean = String(rawRef || '').trim();
    if (!clean || /^(?:https?:|data:|mailto:|javascript:|#)/i.test(clean)) return rawRef;
    const hashIdx = clean.indexOf('#');
    const pathPart = hashIdx === -1 ? clean : clean.slice(0, hashIdx);
    const hashPart = hashIdx === -1 ? '' : clean.slice(hashIdx);
    const resolved = resolveSafeZipPath(ownerDir, pathPart);
    if (!resolved) return rawRef;

    const newTarget = renameMap.get(resolved) || renameMap.get(resolved.toLowerCase());
    if (!newTarget) return rawRef;
    const nextRel = getRelativePath(ownerDir, newTarget);
    return `${nextRel}${hashPart}`;
  };

  let out = String(content || '');
  // Atributos src, href, xlink:href, poster
  out = out.replace(
    /(\b(?:src|href|xlink:href|poster)\s*=\s*)(["'])([^"']+)\2/gi,
    (full, prefix, quote, ref) => `${prefix}${quote}${replaceRef(ref)}${quote}`
  );
  // CSS url(...)
  out = out.replace(
    /(url\(\s*)(['"]?)([^)'"]+)\2(\s*\))/gi,
    (full, open, quote, ref, close) => `${open}${quote}${replaceRef(ref)}${quote}${close}`
  );
  return out;
}

function sanitizeFullXhtmlDocument(rawXhtml = '') {
  const xml = String(rawXhtml || '');
  const bodyMatch = xml.match(/(<body\b[^>]*>)([\s\S]*?)(<\/body>)/i);
  if (!bodyMatch) {
    return sanitizeEpubXhtml(xml);
  }
  const cleanHead = xml
    .slice(0, bodyMatch.index)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*href\s*=\s*["']https?:\/\/[^"']*["'][^>]*\/?>/gi, '');
  const cleanBodyInner = sanitizeEpubXhtml(bodyMatch[2]);
  const tail = xml.slice(bodyMatch.index + bodyMatch[0].length);
  return `${cleanHead}${bodyMatch[1]}${cleanBodyInner}${bodyMatch[3]}${tail}`;
}

/**
 * Normaliza `dc:title`, `dc:creator` (trim, NFC, fallback) e garante capa válida
 * nos padrões EPUB 3 (`properties="cover-image"`) e EPUB 2 (`meta name="cover"`).
 */
export function normalizeOpfMetadataAndCover(
  opfXml = '',
  { fallbackTitle = 'Livro sem título', fallbackAuthor = 'Autor desconhecido', coverItemId = '' } = {}
) {
  let xml = String(opfXml || '');
  const safeFallbackTitle = String(fallbackTitle || 'Livro sem título').normalize('NFC').trim();
  const safeFallbackAuthor = String(fallbackAuthor || 'Autor desconhecido').normalize('NFC').trim();

  // Normaliza dc:title (trim + NFC)
  if (/<dc:title\b[^>]*>[\s\S]*?<\/dc:title>/i.test(xml)) {
    xml = xml.replace(/(<dc:title\b[^>]*>)([\s\S]*?)(<\/dc:title>)/i, (_, open, inner, close) => {
      const text = inner.replace(/<[^>]+>/g, '').normalize('NFC').trim() || safeFallbackTitle;
      return `${open}${escapeXmlText(text)}${close}`;
    });
  } else {
    xml = xml.replace(
      /(<metadata\b[^>]*>)/i,
      `$1\n    <dc:title>${escapeXmlText(safeFallbackTitle)}</dc:title>`
    );
  }

  // Normaliza dc:creator (trim + NFC)
  if (/<dc:creator\b[^>]*>[\s\S]*?<\/dc:creator>/i.test(xml)) {
    xml = xml.replace(/(<dc:creator\b[^>]*>)([\s\S]*?)(<\/dc:creator>)/i, (_, open, inner, close) => {
      const text = inner.replace(/<[^>]+>/g, '').normalize('NFC').trim() || safeFallbackAuthor;
      return `${open}${escapeXmlText(text)}${close}`;
    });
  } else {
    xml = xml.replace(
      /(<\/metadata>)/i,
      `    <dc:creator>${escapeXmlText(safeFallbackAuthor)}</dc:creator>\n  $1`
    );
  }

  // Garante capa consistente em EPUB 2 (`meta name="cover"`) e EPUB 3 (`properties="cover-image"`)
  let resolvedCoverId = String(coverItemId || '').trim();
  if (!resolvedCoverId) {
    const epub3Cover = xml.match(
      /<item\b[^>]*\bproperties\s*=\s*["'][^"']*\bcover-image\b[^"']*["'][^>]*>/i
    );
    if (epub3Cover) {
      resolvedCoverId = parseAttributes(epub3Cover[0]).id || '';
    }
  }
  if (!resolvedCoverId) {
    const epub2Cover =
      xml.match(/<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\/?>/i) ||
      xml.match(/<meta\b[^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\bname\s*=\s*["']cover["'][^>]*\/?>/i);
    if (epub2Cover) {
      resolvedCoverId = epub2Cover[1].trim();
    }
  }

  if (resolvedCoverId) {
    // 1. Garante properties="cover-image" no item correspondente no manifest
    xml = xml.replace(/<item\b([^>]*?)\/?>/gi, (full, attrsRaw) => {
      const attrs = parseAttributes(attrsRaw);
      if (attrs.id !== resolvedCoverId) return full;
      const props = String(attrs.properties || '').split(/\s+/).filter(Boolean);
      if (!props.includes('cover-image')) props.push('cover-image');
      attrs.properties = props.join(' ');
      return `<item ${serializeAttributes(attrs)} />`;
    });

    // 2. Garante exatamente um `<meta name="cover" content="..." />` no metadata
    const metaCoverRe = /<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*\/?>/gi;
    if (metaCoverRe.test(xml)) {
      let replacedFirst = false;
      xml = xml.replace(metaCoverRe, () => {
        if (replacedFirst) return '';
        replacedFirst = true;
        return `<meta name="cover" content="${escapeXmlText(resolvedCoverId)}" />`;
      });
    } else {
      xml = xml.replace(
        /(<\/metadata>)/i,
        `    <meta name="cover" content="${escapeXmlText(resolvedCoverId)}" />\n  $1`
      );
    }
  }

  return xml;
}

async function toBytesFromInput(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input && typeof input.arrayBuffer === 'function') {
    return new Uint8Array(await input.arrayBuffer());
  }
  throw new Error('Arquivo EPUB inválido ou ausente.');
}

function findZipPathCaseInsensitive(zip, targetPath) {
  const clean = String(targetPath || '').replace(/^\/+/, '');
  if (zip.file(clean)) return clean;
  const lower = clean.toLowerCase();
  return (
    Object.keys(zip.files).find((k) => !zip.files[k].dir && k.toLowerCase() === lower) || null
  );
}

/**
 * Otimiza um EPUB gerando um NOVO arquivo `<nome>.xteink.epub` sem alterar o original.
 */
export async function optimizeEpubForXteink(
  epubInput,
  {
    fileName = 'livro.epub',
    options = DEFAULT_XTEINK_OPTIONS,
    signal = null,
    onProgress = null,
    imageProcessor = processRasterImageInBrowserCanvas,
  } = {}
) {
  throwIfAborted(signal);
  const opts = {
    ...DEFAULT_XTEINK_OPTIONS,
    ...(options || {}),
  };

  const originalBytes = await toBytesFromInput(epubInput);
  const originalSize = originalBytes.byteLength;

  onProgress?.({ stage: 'Verificando estrutura e DRM...', pct: 8 });

  const JSZip = await loadJsZip();
  let sourceZip;
  try {
    sourceZip = await JSZip.loadAsync(originalBytes);
  } catch {
    return {
      ok: false,
      error: 'Este arquivo EPUB está corrompido ou não pôde ser aberto.',
    };
  }

  // 1. Checagem obrigatória de DRM (`META-INF/encryption.xml`)
  const encryptionPath = findZipPathCaseInsensitive(sourceZip, 'META-INF/encryption.xml');
  let hadFontObfuscationOnly = false;
  if (encryptionPath) {
    const encXml = await sourceZip.file(encryptionPath).async('string');
    const drmCheck = detectEpubDrm(encXml);
    if (drmCheck.hasDrm) {
      return {
        ok: false,
        drmProtected: true,
        error:
          'Este EPUB está protegido por DRM (criptografia de conteúdo) e não pode ser otimizado pelo OmniPrism.',
      };
    }
    hadFontObfuscationOnly = drmCheck.fontObfuscationOnly;
  }

  // 2. Localiza OPF pelo container.xml (sem assumir pasta fixa)
  const containerPath = findZipPathCaseInsensitive(sourceZip, 'META-INF/container.xml');
  if (!containerPath) {
    return {
      ok: false,
      error: 'EPUB inválido: arquivo META-INF/container.xml ausente.',
    };
  }
  const containerXml = await sourceZip.file(containerPath).async('string');
  const opfRelPath = parseContainerOpfPath(containerXml);
  const opfZipPath = opfRelPath ? findZipPathCaseInsensitive(sourceZip, opfRelPath) : null;
  if (!opfZipPath) {
    return {
      ok: false,
      error: 'EPUB inválido: arquivo OPF indicado pelo container não foi encontrado.',
    };
  }

  const opfDir = getDirOf(opfZipPath);
  let opfXml = await sourceZip.file(opfZipPath).async('string');

  // 3. Mapeia itens do manifest
  const manifestItemRegex = /<item\b([^>]*?)\/?>/gi;
  const manifestItems = [];
  let m;
  while ((m = manifestItemRegex.exec(opfXml)) !== null) {
    const attrs = parseAttributes(m[1]);
    if (attrs.id && attrs.href) {
      const fullPath = resolveSafeZipPath(opfDir, attrs.href);
      const actualZipPath = fullPath ? findZipPathCaseInsensitive(sourceZip, fullPath) : null;
      manifestItems.push({
        raw: m[0],
        attrs,
        fullPath: actualZipPath || fullPath,
      });
    }
  }

  const removedZipPaths = new Set();
  const removedManifestIds = new Set();
  const renameMap = new Map(); // oldZipPath -> newZipPath
  const replacedFiles = new Map(); // zipPath -> Uint8Array | string

  let removedFontsCount = 0;
  let cleanedCssFilesCount = 0;
  let removedFontFaceBlocksCount = 0;
  let processedImagesCount = 0;
  let keptSvgCount = 0;

  // 4. Remover fontes embutidas (arquivos, manifest, @font-face)
  if (opts.removeEmbeddedFonts) {
    onProgress?.({ stage: 'Removendo fontes embutidas...', pct: 22 });
    for (const item of manifestItems) {
      const isFont =
        FONT_EXT_RE.test(item.attrs.href || '') ||
        FONT_MIME_RE.test(item.attrs['media-type'] || '');
      if (isFont) {
        removedManifestIds.add(item.attrs.id);
        if (item.fullPath) removedZipPaths.add(item.fullPath);
        removedFontsCount += 1;
      }
    }
    // Também remove fontes soltas no ZIP mesmo fora do manifest
    for (const entryName of Object.keys(sourceZip.files)) {
      if (sourceZip.files[entryName].dir) continue;
      if (FONT_EXT_RE.test(entryName) && !removedZipPaths.has(entryName)) {
        removedZipPaths.add(entryName);
        removedFontsCount += 1;
      }
    }
    if (hadFontObfuscationOnly && encryptionPath) {
      removedZipPaths.add(encryptionPath);
    }
  }

  // 5. Redimensionar e/ou converter imagens raster para escala de cinza JPEG (mantendo SVG intacto)
  const shouldTransformImages = Boolean(opts.resizeImages || opts.grayscaleImages);
  const imageItems = manifestItems.filter((item) => {
    const href = item.attrs.href || '';
    const mime = item.attrs['media-type'] || '';
    if (SVG_EXT_RE.test(href) || SVG_MIME_RE.test(mime)) {
      keptSvgCount += 1;
      return false;
    }
    return RASTER_IMAGE_EXT_RE.test(href) || RASTER_IMAGE_MIME_RE.test(mime);
  });

  if (shouldTransformImages && imageItems.length > 0) {
    for (let i = 0; i < imageItems.length; i += 1) {
      throwIfAborted(signal);
      const item = imageItems[i];
      const pct = 30 + Math.round(((i + 1) / imageItems.length) * 38);
      onProgress?.({
        stage: `Otimizando imagens (${i + 1}/${imageItems.length})...`,
        pct,
      });

      if (!item.fullPath || !sourceZip.file(item.fullPath)) continue;
      const rawImgBytes = await sourceZip.file(item.fullPath).async('uint8array');
      const isCover = /\bcover-image\b/i.test(item.attrs.properties || '');
      const result = await imageProcessor(rawImgBytes, item.attrs['media-type'] || 'image/jpeg', {
        maxWidth: XTEINK_DEVICE_PROFILE.width,
        resize: Boolean(opts.resizeImages),
        grayscale: Boolean(opts.grayscaleImages),
        quality: isCover
          ? XTEINK_DEVICE_PROFILE.coverJpegQuality
          : XTEINK_DEVICE_PROFILE.jpegQuality,
      });

      if (result?.processed && result.bytes) {
        const oldPath = item.fullPath;
        const newPath = oldPath.replace(/\.(?:png|webp|gif|bmp|jpeg|jpg)$/i, '.jpg');
        if (newPath !== oldPath) {
          removedZipPaths.add(oldPath);
          renameMap.set(oldPath, newPath);
          renameMap.set(oldPath.toLowerCase(), newPath);
        }
        replacedFiles.set(newPath, result.bytes);
        item.nextHref = getRelativePath(opfDir, newPath);
        item.nextMediaType = 'image/jpeg';
        processedImagesCount += 1;
      }
    }
  }

  throwIfAborted(signal);
  onProgress?.({ stage: 'Limpando CSS e atualizando referências...', pct: 74 });

  // 6. Limpar CSS e atualizar referências de imagens no CSS
  for (const entryName of Object.keys(sourceZip.files)) {
    if (sourceZip.files[entryName].dir || removedZipPaths.has(entryName)) continue;
    if (/\.css$/i.test(entryName)) {
      let cssText = await sourceZip.file(entryName).async('string');
      cssText = rewriteResourceReferences(cssText, entryName, renameMap);

      if (opts.cleanCss) {
        const cleaned = cleanEpubCssForEink(cssText, {
          removeFontFace: Boolean(opts.removeEmbeddedFonts),
        });
        cssText = cleaned.css;
        removedFontFaceBlocksCount += cleaned.removedFontFaces;
        cleanedCssFilesCount += 1;
      } else if (opts.removeEmbeddedFonts) {
        const ff = stripFontFaceRules(cssText);
        cssText = ff.css;
        removedFontFaceBlocksCount += ff.removedFontFaces;
      }

      replacedFiles.set(entryName, cssText);
    }
  }

  // 7. Atualizar referências e sanitizar XHTML/HTML (zero scripts e zero rede)
  for (const entryName of Object.keys(sourceZip.files)) {
    if (sourceZip.files[entryName].dir || removedZipPaths.has(entryName)) continue;
    if (/\.(?:xhtml|html|htm)$/i.test(entryName)) {
      let htmlText = await sourceZip.file(entryName).async('string');
      htmlText = rewriteResourceReferences(htmlText, entryName, renameMap);
      htmlText = sanitizeFullXhtmlDocument(htmlText);
      replacedFiles.set(entryName, htmlText);
    }
  }

  // 8. Atualizar manifest + normalizar título/autor + garantir capa válida no OPF
  const itemUpdateMap = new Map(manifestItems.map((it) => [it.attrs.id, it]));
  opfXml = opfXml.replace(/<item\b([^>]*?)\/?>/gi, (full, attrsRaw) => {
    const attrs = parseAttributes(attrsRaw);
    if (removedManifestIds.has(attrs.id)) {
      return '';
    }
    const tracked = itemUpdateMap.get(attrs.id);
    if (tracked?.nextHref) {
      attrs.href = tracked.nextHref;
    }
    if (tracked?.nextMediaType) {
      attrs['media-type'] = tracked.nextMediaType;
    }
    return `<item ${serializeAttributes(attrs)} />`;
  });

  opfXml = normalizeOpfMetadataAndCover(opfXml, {
    fallbackTitle: cleanFileTitle(fileName),
    fallbackAuthor: 'Autor desconhecido',
  });
  replacedFiles.set(opfZipPath, opfXml);

  throwIfAborted(signal);
  onProgress?.({ stage: 'Empacotando EPUB otimizado...', pct: 88 });

  // 9. Monta NOVO ZIP garantindo `mimetype` 1º em STORE (nunca altera o original)
  const outZip = new JSZip();
  outZip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  const writtenPaths = new Set(['mimetype']);

  for (const entryName of Object.keys(sourceZip.files)) {
    const entry = sourceZip.files[entryName];
    if (entry.dir) continue;
    if (entryName.toLowerCase() === 'mimetype') continue;
    if (removedZipPaths.has(entryName)) continue;

    if (replacedFiles.has(entryName)) {
      outZip.file(entryName, replacedFiles.get(entryName), { compression: 'DEFLATE' });
      writtenPaths.add(entryName);
    } else {
      const buf = await entry.async('uint8array');
      outZip.file(entryName, buf, { compression: 'DEFLATE' });
      writtenPaths.add(entryName);
    }
  }

  // Escreve arquivos renomeados (ex.: `.png` -> `.jpg`)
  for (const [pathKey, content] of replacedFiles.entries()) {
    if (!writtenPaths.has(pathKey)) {
      outZip.file(pathKey, content, { compression: 'DEFLATE' });
      writtenPaths.add(pathKey);
    }
  }

  const optimizedBytes = await outZip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
  });

  const validation = await validateEpubArchive(optimizedBytes, { requireEpub3: false });
  const optimizedSize = optimizedBytes.byteLength;
  const savedBytes = Math.max(0, originalSize - optimizedSize);
  const savedPct =
    originalSize > 0 ? Math.round(((originalSize - optimizedSize) / originalSize) * 100) : 0;

  onProgress?.({ stage: 'Concluído', pct: 100 });

  const blob =
    typeof Blob !== 'undefined'
      ? new Blob([optimizedBytes], { type: 'application/epub+zip' })
      : null;

  return {
    ok: true,
    drmProtected: false,
    bytes: optimizedBytes,
    blob,
    fileName: buildXteinkOutputFileName(fileName),
    validation,
    report: {
      originalBytes: originalSize,
      optimizedBytes: optimizedSize,
      savedBytes,
      savedPct,
      removedFontsCount,
      removedFontFaceBlocksCount,
      cleanedCssFilesCount,
      processedImagesCount,
      keptSvgCount,
      profileWidth: XTEINK_DEVICE_PROFILE.width,
      profileHeight: XTEINK_DEVICE_PROFILE.height,
    },
  };
}
