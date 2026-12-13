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
  resolveEinkOptimizerProfile,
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

const FAT32_ILLEGAL_RE = /[<>:"/\\|?*\u0000-\u001F]/g;
const FAT32_RESERVED_BASENAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

/**
 * Sanitiza nomes de arquivo para cartões SD / FAT32:
 * - Remove caracteres inválidos `/ \ : * ? " < > |` e controle.
 * - Opcionalmente remove acentos e caracteres não-ASCII (`asciiOnly: true`).
 * - Evita nomes reservados de FAT32/Windows e pontos/espaços no final.
 */
export function sanitizeFat32Filename(
  rawName = 'livro',
  { asciiOnly = false, maxLength = 96 } = {}
) {
  let name = String(rawName || '').normalize('NFC').trim();
  if (asciiOnly) {
    name = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]/g, ' ');
  }
  name = name
    .replace(FAT32_ILLEGAL_RE, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');

  if (!name) name = 'livro';
  if (FAT32_RESERVED_BASENAMES.has(name.toLowerCase())) {
    name = `${name}_book`;
  }
  const limit = Math.max(12, Math.floor(Number(maxLength) || 96));
  if (name.length > limit) {
    name = name.slice(0, limit).replace(/[.\s]+$/g, '') || 'livro';
  }
  return name;
}

export function buildXteinkOutputFileName(
  originalName = 'livro.epub',
  { profileId = 'xteink', fat32Safe = false } = {}
) {
  const profile = resolveEinkOptimizerProfile(profileId);
  const clean = String(originalName || 'livro.epub').trim();
  const rawBase =
    clean
      .replace(/\.(?:xteink|kindle|eink)\.epub$/i, '')
      .replace(/\.epub$/i, '')
      .trim() || 'livro';
  const safeBase = sanitizeFat32Filename(rawBase, {
    asciiOnly: Boolean(fat32Safe),
    maxLength: 80,
  });
  return `${safeBase}${profile.outputSuffix}`;
}

/**
 * Normaliza caminhos internos de recursos dentro do EPUB para leitores compactos (ex.: Xteink):
 * preserva estrutura de pastas, mas remove espaços, acentos e símbolos problemáticos dos nomes.
 */
export function normalizeInternalEpubPath(zipPath = '') {
  const clean = String(zipPath || '').replace(/^\/+/, '');
  if (!clean) return '';
  const parts = clean.split('/').filter(Boolean);
  const lastIdx = parts.length - 1;
  const normalizedParts = parts.map((seg, idx) => {
    if (idx < lastIdx) {
      return seg
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'dir';
    }
    const dotIdx = seg.lastIndexOf('.');
    const stem = dotIdx > 0 ? seg.slice(0, dotIdx) : seg;
    const ext = dotIdx > 0 ? seg.slice(dotIdx).toLowerCase() : '';
    const safeStem =
      stem
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/-{2,}/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase() || 'item';
    return `${safeStem}${ext}`;
  });
  return normalizedParts.join('/');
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

const KINDLE_BROKEN_CSS_PROP_RE = /^(?:-webkit-|-moz-|-ms-|-o-|-epub-|mso-|adobe-|behavior$|filter$|backdrop-filter$|clip-path$|grid-|flex)/i;
const KINDLE_UNSAFE_LAYOUT_VAL_RE = /\b(?:fixed|sticky|grid|inline-grid|flex|inline-flex)\b/i;
const BALANCED_SAFE_CSS_PROPERTIES = new Set([
  'font-weight',
  'font-style',
  'text-align',
  'text-indent',
  'text-decoration',
  'font-size',
  'line-height',
  'margin',
  'margin-top',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'padding',
  'padding-top',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'page-break-before',
  'page-break-after',
  'break-before',
  'break-after',
  'widows',
  'orphans',
  'list-style-type',
  'vertical-align',
]);

/**
 * Limpa CSS conforme o perfil de dispositivo:
 * - `strict` (Xteink X4 Pro): mantém apenas negrito/itálico (`em`/`strong`), títulos `h1-h3`, alinhamento e imagens.
 * - `kindle` (Kindle Paperwhite/Basic): remove CSS proprietário quebrado (`-webkit-*`, `mso-*`, `position: fixed`, URLs remotas) mantendo tipografia e capítulos.
 * - `balanced` (Kobo / E-ink geral): tipografia limpa e espaçamento seguro sem layouts complexos nem URLs remotas.
 */
export function cleanEpubCssForEink(
  rawCss = '',
  { removeFontFace = true, mode = 'strict' } = {}
) {
  const cleanMode = mode === 'kindle' || mode === 'balanced' ? mode : 'strict';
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

      if (cleanMode === 'strict') {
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
      } else {
        // Modos `kindle` e `balanced`
        if (KINDLE_BROKEN_CSS_PROP_RE.test(prop)) continue;
        if (prop === 'position' && KINDLE_UNSAFE_LAYOUT_VAL_RE.test(val)) continue;
        if (prop === 'display' && KINDLE_UNSAFE_LAYOUT_VAL_RE.test(val)) continue;
        if (prop === 'float' && cleanMode === 'kindle') continue;

        if (BALANCED_SAFE_CSS_PROPERTIES.has(prop)) {
          keptDecls.push(`${prop}: ${val}`);
        } else if (
          isImage &&
          ['width', 'max-width', 'height', 'max-height', 'display', 'margin'].includes(prop)
        ) {
          keptDecls.push(`${prop}: ${val}`);
        } else if (prop === 'font-family' && !removeFontFace) {
          keptDecls.push(`${prop}: ${val}`);
        }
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

  // Garante dc:language (obrigatório para validação estrita do Send to Kindle)
  if (!/<dc:language\b[^>]*>[\s\S]*?<\/dc:language>/i.test(xml)) {
    xml = xml.replace(/(<\/metadata>)/i, '    <dc:language>pt-BR</dc:language>\n  $1');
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
 * Garante compatibilidade de sumário NCX + NAV para Send-to-Kindle:
 * - Preserva tanto `<item properties="nav">` (EPUB 3) quanto `application/x-dtbncx+xml` (EPUB 2).
 * - Se não possuir `toc.ncx`, sintetiza um `toc.ncx` mínimo válido a partir do spine.
 * - Se não possuir `nav.xhtml` (`properties="nav"`), sintetiza um `nav.xhtml` EPUB 3 válido a partir do spine.
 */
function ensureKindleTocCompatibility({ opfXml, manifestItems, opfDir, replacedFiles, fallbackTitle }) {
  const hasNcxInitially = manifestItems.some(
    (it) =>
      String(it.attrs['media-type'] || '').toLowerCase() === 'application/x-dtbncx+xml' ||
      /\.ncx$/i.test(it.attrs.href || '')
  );
  const hasNavInitially = manifestItems.some((it) => /\bnav\b/i.test(it.attrs.properties || ''));

  if (hasNcxInitially && hasNavInitially) {
    return {
      opfXml,
      tocPreserved: true,
      generatedNcx: false,
      generatedNav: false,
      hasNav: true,
      hasNcx: true,
    };
  }

  const spineIdMatches = [...opfXml.matchAll(/<itemref\b[^>]*\bidref\s*=\s*["']([^"']+)["'][^>]*>/gi)].map(
    (match) => match[1]
  );
  const byId = new Map(manifestItems.map((it) => [it.attrs.id, it]));
  const spineEntries = spineIdMatches
    .map((idref, idx) => {
      const item = byId.get(idref);
      if (!item?.attrs?.href) return null;
      return {
        index: idx + 1,
        href: item.nextHref || item.attrs.href,
        label: `Capítulo ${idx + 1}`,
      };
    })
    .filter(Boolean);

  if (spineEntries.length === 0) {
    return {
      opfXml,
      tocPreserved: hasNcxInitially || hasNavInitially,
      generatedNcx: false,
      generatedNav: false,
      hasNav: hasNavInitially,
      hasNcx: hasNcxInitially,
    };
  }

  let nextOpf = opfXml;
  let generatedNcx = false;
  let generatedNav = false;

  if (!hasNcxInitially) {
    const navPoints = spineEntries.map(
      (entry) =>
        `    <navPoint id="navPoint-${entry.index}" playOrder="${entry.index}">\n      <navLabel><text>${escapeXmlText(entry.label)}</text></navLabel>\n      <content src="${escapeXmlText(entry.href)}" />\n    </navPoint>`
    );
    const ncxZipPath = opfDir ? `${opfDir}/toc.ncx` : 'toc.ncx';
    const ncxXml = `<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n  <head>\n    <meta name="dtb:uid" content="omniprism-kindle-ncx" />\n    <meta name="dtb:depth" content="1" />\n  </head>\n  <docTitle><text>${escapeXmlText(fallbackTitle || 'Livro')}</text></docTitle>\n  <navMap>\n${navPoints.join('\n')}\n  </navMap>\n</ncx>\n`;

    replacedFiles.set(ncxZipPath, ncxXml);
    nextOpf = nextOpf.replace(
      /(<\/manifest>)/i,
      '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />\n  $1'
    );
    if (!/<spine\b[^>]*\btoc\s*=/i.test(nextOpf)) {
      nextOpf = nextOpf.replace(/<spine\b/i, '<spine toc="ncx"');
    }
    generatedNcx = true;
  }

  if (!hasNavInitially) {
    const navItems = spineEntries.map(
      (entry) => `      <li><a href="${escapeXmlText(entry.href)}">${escapeXmlText(entry.label)}</a></li>`
    );
    const navZipPath = opfDir ? `${opfDir}/nav.xhtml` : 'nav.xhtml';
    const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="pt-BR">\n<head>\n  <meta charset="utf-8" />\n  <title>Sumário</title>\n</head>\n<body>\n  <nav epub:type="toc" id="toc">\n    <h1>Sumário</h1>\n    <ol>\n${navItems.join('\n')}\n    </ol>\n  </nav>\n</body>\n</html>\n`;

    replacedFiles.set(navZipPath, navXhtml);
    nextOpf = nextOpf.replace(
      /(<\/manifest>)/i,
      '    <item id="omniprism-nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />\n  $1'
    );
    generatedNav = true;
  }

  return {
    opfXml: nextOpf,
    tocPreserved: true,
    generatedNcx,
    generatedNav,
    hasNav: true,
    hasNcx: true,
  };
}

/**
 * Otimiza um EPUB gerando um NOVO arquivo conforme o perfil escolhido (`xteink`, `kindle` ou `kobo`)
 * sem alterar o arquivo original.
 */
export async function optimizeEpubForXteink(
  epubInput,
  {
    fileName = 'livro.epub',
    profileId = 'xteink',
    options = null,
    maxMbThreshold = null,
    fat32Safe = false,
    signal = null,
    onProgress = null,
    imageProcessor = processRasterImageInBrowserCanvas,
  } = {}
) {
  throwIfAborted(signal);
  const profile = resolveEinkOptimizerProfile(profileId);
  const profileDefaults = {
    cleanCss: profile.cleanCss,
    removeEmbeddedFonts: profile.removeEmbeddedFonts,
    resizeImages: profile.resizeImages,
    grayscaleImages: profile.grayscale,
    normalizeInternalPaths: profile.normalizeInternalPaths,
    preserveKindleToc: profile.preserveKindleToc,
  };
  const opts = {
    ...DEFAULT_XTEINK_OPTIONS,
    ...profileDefaults,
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
  let normalizedPathsCount = 0;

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

  // 4B. Normaliza nomes de arquivos internos problemáticos (perfil Xteink)
  if (opts.normalizeInternalPaths) {
    const usedNormalized = new Set(Object.keys(sourceZip.files).map((k) => k.toLowerCase()));
    for (const item of manifestItems) {
      if (removedManifestIds.has(item.attrs.id) || !item.fullPath) continue;
      if (item.fullPath === opfZipPath) continue;
      const normalized = normalizeInternalEpubPath(item.fullPath);
      if (normalized && normalized !== item.fullPath && !usedNormalized.has(normalized.toLowerCase())) {
        usedNormalized.add(normalized.toLowerCase());
        const fileObj = sourceZip.file(item.fullPath);
        if (fileObj) {
          const rawBuf = await fileObj.async('uint8array');
          removedZipPaths.add(item.fullPath);
          renameMap.set(item.fullPath, normalized);
          renameMap.set(item.fullPath.toLowerCase(), normalized);
          replacedFiles.set(normalized, rawBuf);
          item.fullPath = normalized;
          item.nextHref = getRelativePath(opfDir, normalized);
          normalizedPathsCount += 1;
        }
      }
    }
  }

  // 5. Redimensionar e/ou converter imagens raster conforme perfil (mantendo SVG intacto)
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

  const resolvedImageProcessor =
    typeof imageProcessor === 'function'
      ? imageProcessor
      : processRasterImageInBrowserCanvas;

  if (shouldTransformImages && imageItems.length > 0) {
    for (let i = 0; i < imageItems.length; i += 1) {
      throwIfAborted(signal);
      const item = imageItems[i];
      const pct = 30 + Math.round(((i + 1) / imageItems.length) * 38);
      onProgress?.({
        stage: `Otimizando imagens (${i + 1}/${imageItems.length})...`,
        pct,
      });

      const rawImgBytes = replacedFiles.has(item.fullPath)
        ? replacedFiles.get(item.fullPath)
        : item.fullPath && sourceZip.file(item.fullPath)
          ? await sourceZip.file(item.fullPath).async('uint8array')
          : null;
      if (!rawImgBytes) continue;
      const isCover = /\bcover-image\b/i.test(item.attrs.properties || '');
      const result = await resolvedImageProcessor(rawImgBytes, item.attrs['media-type'] || 'image/jpeg', {
        maxWidth: profile.width,
        resize: Boolean(opts.resizeImages),
        grayscale: Boolean(opts.grayscaleImages),
        quality: isCover ? profile.coverJpegQuality : profile.jpegQuality,
      });

      if (result?.processed && result.bytes) {
        const oldPath = item.fullPath;
        const newPath = oldPath.replace(/\.(?:png|webp|gif|bmp|jpeg|jpg)$/i, '.jpg');
        if (newPath !== oldPath) {
          removedZipPaths.add(oldPath);
          replacedFiles.delete(oldPath);
          renameMap.set(oldPath, newPath);
          renameMap.set(oldPath.toLowerCase(), newPath);
          // Preserva cadeias de renomeação (ex.: normalizado -> .jpg)
          for (const [k, v] of Array.from(renameMap.entries())) {
            if (v === oldPath) renameMap.set(k, newPath);
          }
        }
        replacedFiles.set(newPath, result.bytes);
        item.fullPath = newPath;
        item.nextHref = getRelativePath(opfDir, newPath);
        item.nextMediaType = 'image/jpeg';
        processedImagesCount += 1;
      }
    }
  }

  throwIfAborted(signal);
  onProgress?.({ stage: 'Limpando CSS e atualizando referências...', pct: 74 });

  // 6. Limpar CSS e atualizar referências de imagens no CSS
  const cssEntriesToProcess = new Set(
    [...Object.keys(sourceZip.files), ...replacedFiles.keys()].filter(
      (entryName) =>
        /\.css$/i.test(entryName) &&
        !removedZipPaths.has(entryName) &&
        !sourceZip.files[entryName]?.dir
    )
  );
  for (const entryName of cssEntriesToProcess) {
    let cssText;
    if (replacedFiles.has(entryName)) {
      const raw = replacedFiles.get(entryName);
      cssText =
        typeof raw === 'string'
          ? raw
          : new TextDecoder('utf-8').decode(raw);
    } else {
      cssText = await sourceZip.file(entryName).async('string');
    }
    cssText = rewriteResourceReferences(cssText, entryName, renameMap);

    if (opts.cleanCss) {
      const cleaned = cleanEpubCssForEink(cssText, {
        removeFontFace: Boolean(opts.removeEmbeddedFonts),
        mode: profile.cleanCssMode,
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

  // 7. Atualizar referências e sanitizar XHTML/HTML e NCX (zero scripts e zero rede)
  const markupEntriesToProcess = new Set(
    [...Object.keys(sourceZip.files), ...replacedFiles.keys()].filter(
      (entryName) =>
        /\.(?:xhtml|html|htm|ncx)$/i.test(entryName) &&
        !removedZipPaths.has(entryName) &&
        !sourceZip.files[entryName]?.dir
    )
  );
  for (const entryName of markupEntriesToProcess) {
    let text;
    if (replacedFiles.has(entryName)) {
      const raw = replacedFiles.get(entryName);
      text =
        typeof raw === 'string'
          ? raw
          : new TextDecoder('utf-8').decode(raw);
    } else {
      text = await sourceZip.file(entryName).async('string');
    }
    text = rewriteResourceReferences(text, entryName, renameMap);
    if (!/\.ncx$/i.test(entryName)) {
      text = sanitizeFullXhtmlDocument(text);
    }
    replacedFiles.set(entryName, text);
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

  let tocPreserved = true;
  let hasNcx = false;
  let hasNav = false;
  if (opts.preserveKindleToc) {
    const tocOutcome = ensureKindleTocCompatibility({
      opfXml,
      manifestItems,
      opfDir,
      replacedFiles,
      fallbackTitle: cleanFileTitle(fileName),
    });
    opfXml = tocOutcome.opfXml;
    tocPreserved = tocOutcome.tocPreserved;
    hasNcx = Boolean(tocOutcome.hasNcx);
    hasNav = Boolean(tocOutcome.hasNav);
  }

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

  // Escreve arquivos renomeados/sintetizados (ex.: `.png` -> `.jpg`, `toc.ncx`)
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

  const resolvedMaxMb =
    maxMbThreshold !== null && maxMbThreshold !== undefined && Number(maxMbThreshold) > 0
      ? Number(maxMbThreshold)
      : profile.defaultMaxMb;
  const exceedsSizeLimit =
    Number.isFinite(resolvedMaxMb) &&
    resolvedMaxMb > 0 &&
    optimizedSize > resolvedMaxMb * 1024 * 1024;
  const sizeWarningMessage = exceedsSizeLimit
    ? `O arquivo otimizado (${(optimizedSize / (1024 * 1024)).toFixed(2)} MB) ultrapassa o teto de ${resolvedMaxMb} MB configurado para ${profile.label}.`
    : '';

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
    fileName: buildXteinkOutputFileName(fileName, {
      profileId: profile.id,
      fat32Safe: Boolean(fat32Safe),
    }),
    validation,
    report: {
      profileId: profile.id,
      profileLabel: profile.label,
      originalBytes: originalSize,
      optimizedBytes: optimizedSize,
      savedBytes,
      savedPct,
      removedFontsCount,
      removedFontFaceBlocksCount,
      cleanedCssFilesCount,
      processedImagesCount,
      keptSvgCount,
      normalizedPathsCount,
      tocPreserved,
      hasNcx,
      hasNav,
      maxWidth: profile.width,
      profileWidth: profile.width,
      profileHeight: profile.height,
      maxMbThreshold: resolvedMaxMb,
      exceedsSizeLimit,
      sizeWarningMessage,
    },
  };
}

/**
 * Otimiza múltiplos EPUBs (ex.: uma coleção inteira) e empacota em um único `.zip`
 * com nomes seguros para cartão SD (FAT32).
 */
export async function optimizeCollectionEpubsToZip(
  entries = [],
  {
    collectionName = 'colecao',
    profileId = 'xteink',
    options = null,
    maxMbThreshold = null,
    fat32Safe = true,
    signal = null,
    onProgress = null,
    imageProcessor = processRasterImageInBrowserCanvas,
  } = {}
) {
  throwIfAborted(signal);
  const list = (Array.isArray(entries) ? entries : []).filter((e) => e && (e.bytes || e.blob));
  if (list.length === 0) {
    return {
      ok: false,
      error: 'Nenhum arquivo EPUB disponível nesta coleção para exportar.',
    };
  }

  const JSZip = await loadJsZip();
  const bundleZip = new JSZip();
  const usedNames = new Set();
  const failedItems = [];
  const exportedFiles = [];
  let totalOriginalBytes = 0;
  let totalOptimizedBytes = 0;

  for (let i = 0; i < list.length; i += 1) {
    throwIfAborted(signal);
    const entry = list[i];
    const pct = Math.min(92, Math.round(((i + 0.2) / list.length) * 90));
    onProgress?.({
      stage: `Otimizando ${i + 1}/${list.length}: ${entry.title || entry.fileName || 'EPUB'}`,
      pct,
    });

    const outcome = await optimizeEpubForXteink(entry.bytes || entry.blob, {
      fileName: entry.fileName || `${entry.title || `livro-${i + 1}`}.epub`,
      profileId,
      options,
      maxMbThreshold,
      fat32Safe,
      signal,
      imageProcessor:
        typeof imageProcessor === 'function'
          ? imageProcessor
          : processRasterImageInBrowserCanvas,
    });

    if (!outcome.ok || !outcome.bytes) {
      failedItems.push({
        title: entry.title || entry.fileName || `Item ${i + 1}`,
        error: outcome.error || 'Falha ao otimizar EPUB.',
      });
      continue;
    }

    let finalName = outcome.fileName;
    let suffix = 2;
    while (usedNames.has(finalName.toLowerCase())) {
      finalName = outcome.fileName.replace(/(\.[^.]+)$/, `-${suffix}$1`);
      suffix += 1;
    }
    usedNames.add(finalName.toLowerCase());

    bundleZip.file(finalName, outcome.bytes, { compression: 'STORE' });
    exportedFiles.push({
      fileName: finalName,
      originalBytes: outcome.report.originalBytes,
      optimizedBytes: outcome.report.optimizedBytes,
      exceedsSizeLimit: outcome.report.exceedsSizeLimit,
    });
    totalOriginalBytes += outcome.report.originalBytes;
    totalOptimizedBytes += outcome.report.optimizedBytes;
  }

  if (exportedFiles.length === 0) {
    return {
      ok: false,
      error: failedItems[0]?.error || 'Nenhum EPUB pôde ser otimizado para o pacote.',
      failedItems,
    };
  }

  onProgress?.({ stage: 'Gerando pacote .zip para cartão SD...', pct: 95 });
  const zipBytes = await bundleZip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
  });
  const profile = resolveEinkOptimizerProfile(profileId);
  const safeCol = sanitizeFat32Filename(collectionName || 'colecao', {
    asciiOnly: Boolean(fat32Safe),
    maxLength: 60,
  });
  const zipFileName = `${safeCol}-${profile.id}.zip`;
  const blob =
    typeof Blob !== 'undefined'
      ? new Blob([zipBytes], { type: 'application/zip' })
      : null;

  onProgress?.({ stage: 'Concluído', pct: 100 });

  return {
    ok: true,
    bytes: zipBytes,
    blob,
    fileName: zipFileName,
    profileId: profile.id,
    profileLabel: profile.label,
    succeededCount: exportedFiles.length,
    failedItems,
    exportedFiles,
    totalOriginalBytes,
    totalOptimizedBytes,
    savedPct:
      totalOriginalBytes > 0
        ? Math.max(0, Math.round(((totalOriginalBytes - totalOptimizedBytes) / totalOriginalBytes) * 100))
        : 0,
  };
}
