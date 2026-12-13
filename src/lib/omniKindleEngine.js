/**
 * Motor de Preparo de EPUB (Substituto dos Metadados do Calibre — OmniPrism Parte 3).
 *
 * Carregado EXCLUSIVAMENTE via `import()` dinâmico (fora do bundle inicial e do precache).
 * - Não destrutivo: opera sempre sobre uma cópia dos bytes; original em `book_files` intacto.
 * - Verificador rápido pré-preparo (ZIP, container.xml, OPF em subpasta, manifest, spine, imagens, DRM vs ofuscação de fonte).
 * - Escrita segura de metadados no OPF (EPUB 2 e EPUB 3) com escape XML estrito (`& < > " '`).
 * - Conversão de capa para JPEG (transparência sobre branco, EXIF, <= 1200 px sem upscale, qualidade 0.9),
 *   reaproveitando item de capa sem duplicar e sem duplicar página de rosto no spine.
 * - Geração automática de `toc.ncx` e `nav.xhtml` quando ausentes/inválidos a partir dos capítulos reais.
 * - Normalização UTF-8 de XML/XHTML/OPF/NCX (incl. BOM UTF-16) sem tocar binários nem fontes ofuscadas.
 * - Reempacotamento ZIP padrão EPUB (`mimetype` primeiro em STORE, demais em DEFLATE).
 * - Padronização de nome de arquivo e sugestões não-destrutivas de limpeza e pareamento com catálogo.
 * - NÃO cria gerador MOBI.
 */

import {
  parseContainerOpfPath,
  parseOpfMetadata,
  resolveSafeZipPath,
} from '../services/bookImporter.js';
import {
  decodeBytesWithDeclaredEncoding,
  findZipEntryRobust,
  inspectEpub,
} from '../services/epubInspector.js';
import { checkXmlWellFormed, inspectZipMimetypeHeader } from '../services/epubValidator.js';

export const OMNI_EPUB_MAX_BYTES = 150 * 1024 * 1024; // 150 MB
export const OMNI_COVER_MAX_EDGE_PX = 1200;
export const OMNI_COVER_JPEG_QUALITY = 0.9;
export const OMNI_FILENAME_MAX_LENGTH = 120;
export const OMNI_COVER_UI_NOTE = 'Capa embutida no arquivo EPUB.';

const TEXT_XML_EXT_RE = /\.(?:xhtml|html?|xml|opf|ncx)$/i;
const BCP47_BASIC_RE =
  /^[a-zA-Z]{2,3}(?:-[a-zA-Z]{4})?(?:-(?:[a-zA-Z]{2}|\d{3}))?(?:-[a-zA-Z0-9]{4,8})*$/;

let cachedJsZip = null;

async function loadJsZip() {
  if (!cachedJsZip) {
    const mod = await import('jszip');
    cachedJsZip = mod.default || mod;
  }
  return cachedJsZip;
}

function yieldToMainThread() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function cloneInputToUint8Array(input) {
  if (input instanceof Uint8Array) {
    return new Uint8Array(input);
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input.slice(0));
  }
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength));
  }
  if (input && typeof input.arrayBuffer === 'function') {
    const buf = await input.arrayBuffer();
    return new Uint8Array(buf.slice(0));
  }
  throw new Error('Entrada binária inválida para preparo do EPUB.');
}

/**
 * Escape XML estrito de todos os 5 caracteres reservados (`& < > " '`)
 * e remoção de caracteres de controle inválidos em XML 1.0.
 */
export function escapeXmlStrict(raw = '') {
  // eslint-disable-next-line no-control-regex
  const clean = String(raw ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  return clean
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXmlEntities(raw = '') {
  return String(raw ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function stripHtmlTagsToPlainText(raw = '') {
  return unescapeXmlEntities(String(raw ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function isValidBcp47Language(raw = '') {
  const clean = String(raw ?? '').trim();
  if (!clean || clean.length > 35) return false;
  return BCP47_BASIC_RE.test(clean);
}

function parseTagAttrs(raw = '') {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(String(raw || ''))) !== null) {
    attrs[m[1]] = m[2] ?? m[3] ?? '';
  }
  return attrs;
}

function formatTagAttrs(attrs = {}) {
  return Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}="${escapeXmlStrict(v)}"`)
    .join(' ');
}

function getDirName(zipPath = '') {
  const clean = String(zipPath || '').replace(/^\/+/, '');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(0, idx) : '';
}

function makeRelativeHref(fromDir = '', toZipPath = '') {
  const fromParts = String(fromDir || '')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);
  const toParts = String(toZipPath || '')
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length - 1 &&
    fromParts[common] === toParts[common]
  ) {
    common += 1;
  }
  const ups = Array(fromParts.length - common).fill('..');
  const rest = toParts.slice(common);
  return [...ups, ...rest].join('/');
}

function pickUniqueId(existingIds, baseId) {
  if (!existingIds.has(baseId)) {
    existingIds.add(baseId);
    return baseId;
  }
  let idx = 2;
  while (existingIds.has(`${baseId}-${idx}`)) {
    idx += 1;
  }
  const chosen = `${baseId}-${idx}`;
  existingIds.add(chosen);
  return chosen;
}

function parseManifestAndSpine(opfXml = '') {
  const xml = String(opfXml || '');
  const pkgMatch = xml.match(/<package\b([^>]*)>/i);
  const pkgAttrs = parseTagAttrs(pkgMatch?.[1] || '');
  const version = String(pkgAttrs.version || '2.0').trim();
  const isEpub3 = /^3(?:\.|$)/.test(version);

  const manifest = [];
  const manifestById = new Map();
  const manifestRe = /<item\b([^>]*?)\/?>/gi;
  let m;
  while ((m = manifestRe.exec(xml)) !== null) {
    const attrs = parseTagAttrs(m[1]);
    if (!attrs.id || !attrs.href) continue;
    const item = {
      id: attrs.id,
      href: attrs.href,
      mediaType: attrs['media-type'] || '',
      properties: attrs.properties || '',
      attrs,
    };
    manifest.push(item);
    manifestById.set(item.id, item);
  }

  const spineMatch = xml.match(/<spine\b([^>]*)>([\s\S]*?)<\/spine>/i);
  const spineAttrs = parseTagAttrs(spineMatch?.[1] || '');
  const spineBody = spineMatch?.[2] || '';
  const spine = [];
  const itemrefRe = /<itemref\b([^>]*?)\/?>/gi;
  while ((m = itemrefRe.exec(spineBody)) !== null) {
    const attrs = parseTagAttrs(m[1]);
    if (attrs.idref) {
      spine.push({
        idref: attrs.idref,
        linear: attrs.linear || 'yes',
        attrs,
      });
    }
  }

  return {
    version,
    isEpub3,
    pkgAttrs,
    manifest,
    manifestById,
    spine,
    spineTocId: spineAttrs.toc || '',
  };
}

/**
 * 1. VERIFICADOR RÁPIDO PRÉ-PREPARO (níveis `errors` bloqueantes e `warnings`).
 */
export async function verifyEpubForPreparation(input, { fileName = 'livro.epub' } = {}) {
  const errors = [];
  const warnings = [];

  let bytes;
  try {
    bytes = await cloneInputToUint8Array(input);
  } catch (err) {
    return {
      ok: false,
      errors: [err?.message || 'Não foi possível ler os bytes do arquivo EPUB.'],
      warnings,
      hasDrm: false,
      hasFontObfuscation: false,
      meta: null,
    };
  }

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      errors: ['O arquivo EPUB está vazio.'],
      warnings,
      hasDrm: false,
      hasFontObfuscation: false,
      meta: null,
    };
  }

  if (bytes.byteLength > OMNI_EPUB_MAX_BYTES) {
    const mb = Math.round(bytes.byteLength / (1024 * 1024));
    return {
      ok: false,
      errors: [
        `Este EPUB tem ${mb} MB e excede o limite de 150 MB suportado para preparo no navegador.`,
      ],
      warnings,
      hasDrm: false,
      hasFontObfuscation: false,
      meta: null,
    };
  }

  // Verifica assinatura ZIP ("PK\x03\x04")
  if (
    bytes.byteLength < 4 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    (bytes[2] !== 0x03 && bytes[2] !== 0x05 && bytes[2] !== 0x07)
  ) {
    return {
      ok: false,
      errors: ['Arquivo corrompido ou não é um pacote ZIP/EPUB válido.'],
      warnings,
      hasDrm: false,
      hasFontObfuscation: false,
      meta: null,
    };
  }

  // Reaproveita epubInspector (DRM vs ofuscação de fonte IDPF/Adobe + zip bomb)
  const inspection = await inspectEpub(bytes, { fileName });
  if (inspection.status === 'drm') {
    const drmLabel = inspection.drmType ? ` (${inspection.drmType})` : '';
    return {
      ok: false,
      errors: [
        `Este livro possui proteção DRM${drmLabel} e não pode ser preparado ou enviado.`,
      ],
      warnings: [...(inspection.warnings || [])],
      hasDrm: true,
      drmType: inspection.drmType || 'DRM',
      hasFontObfuscation: false,
      meta: inspection.meta || null,
    };
  }

  const hasFontObfuscation =
    inspection.status === 'ok-font-obfuscation' ||
    (Array.isArray(inspection.obfuscatedFonts) && inspection.obfuscatedFonts.length > 0);
  if (Array.isArray(inspection.warnings)) {
    warnings.push(...inspection.warnings);
  }

  let zip;
  try {
    const JSZip = await loadJsZip();
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return {
      ok: false,
      errors: ['Arquivo ZIP corrompido: não foi possível abrir o pacote EPUB.'],
      warnings,
      hasDrm: false,
      hasFontObfuscation,
      meta: inspection.meta || null,
    };
  }

  const containerEntry = findZipEntryRobust(zip, 'META-INF/container.xml');
  if (!containerEntry) {
    errors.push('META-INF/container.xml ausente no pacote EPUB.');
    return {
      ok: false,
      errors,
      warnings,
      hasDrm: false,
      hasFontObfuscation,
      meta: inspection.meta || null,
    };
  }

  const containerXml = decodeBytesWithDeclaredEncoding(await containerEntry.async('uint8array'));
  const opfRelPath = parseContainerOpfPath(containerXml);
  const opfEntry = opfRelPath ? findZipEntryRobust(zip, opfRelPath) : null;
  if (!opfEntry) {
    errors.push('Arquivo OPF referenciado em META-INF/container.xml não existe no ZIP.');
    return {
      ok: false,
      errors,
      warnings,
      hasDrm: false,
      hasFontObfuscation,
      meta: inspection.meta || null,
    };
  }

  const opfPath = opfEntry.name;
  const opfDir = getDirName(opfPath);
  const opfXml = decodeBytesWithDeclaredEncoding(await opfEntry.async('uint8array'));
  const structure = parseManifestAndSpine(opfXml);

  if (structure.manifest.length === 0) {
    errors.push('Manifesto OPF vazio ou inválido.');
  }
  if (structure.spine.length === 0) {
    errors.push('Spine OPF vazio: nenhum capítulo encontrado.');
  }

  // Todo item do manifest precisa existir no ZIP
  const missingManifest = [];
  for (const item of structure.manifest) {
    const targetPath = resolveSafeZipPath(opfDir, item.href);
    const found = targetPath ? findZipEntryRobust(zip, targetPath) : null;
    if (!found) {
      missingManifest.push(item.href);
    }
  }
  if (missingManifest.length > 0) {
    errors.push(
      `${missingManifest.length} item(ns) do manifest ausente(s) no ZIP (${missingManifest.slice(0, 3).join(', ')}).`
    );
  }

  // Spine só pode referenciar itens existentes no manifest
  const missingSpineRefs = [];
  for (const ref of structure.spine) {
    if (!structure.manifestById.has(ref.idref)) {
      missingSpineRefs.push(ref.idref);
    }
  }
  if (missingSpineRefs.length > 0) {
    errors.push(
      `Spine referencia item(ns) inexistente(s) no manifest (${missingSpineRefs.slice(0, 3).join(', ')}).`
    );
  }

  // Imagens referenciadas nos XHTML do spine ausentes -> aviso (não bloqueia)
  const missingImages = new Set();
  for (const ref of structure.spine) {
    const item = structure.manifestById.get(ref.idref);
    if (!item || !/x?html/i.test(item.mediaType || item.href)) continue;
    const xhtmlPath = resolveSafeZipPath(opfDir, item.href);
    const xhtmlEntry = xhtmlPath ? findZipEntryRobust(zip, xhtmlPath) : null;
    if (!xhtmlEntry) continue;
    const xhtmlDir = getDirName(xhtmlEntry.name);
    const xhtmlStr = decodeBytesWithDeclaredEncoding(await xhtmlEntry.async('uint8array'));

    const imgRe = /<(?:img|image)\b[^>]*(?:\bsrc|\bxlink:href|\bhref)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
    let im;
    while ((im = imgRe.exec(xhtmlStr)) !== null) {
      const rawSrc = String(im[1] || im[2] || '').trim();
      if (!rawSrc || /^(?:https?:|data:|mailto:|#)/i.test(rawSrc)) continue;
      const resolvedImg = resolveSafeZipPath(xhtmlDir, rawSrc);
      if (!resolvedImg || !findZipEntryRobust(zip, resolvedImg)) {
        missingImages.add(rawSrc);
      }
    }
  }
  if (missingImages.size > 0) {
    warnings.push(
      `${missingImages.size} imagem(ns) referenciada(s) no texto não encontrada(s) no EPUB (${Array.from(missingImages).slice(0, 3).join(', ')}).`
    );
  }

  const parsedMeta = parseOpfMetadata(opfXml, opfPath);

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    hasDrm: false,
    hasFontObfuscation,
    obfuscatedFonts: inspection.obfuscatedFonts || [],
    epubVersion: structure.version,
    isEpub3: structure.isEpub3,
    opfPath,
    meta: {
      title: parsedMeta?.title || '',
      author: parsedMeta?.author || '',
      language: parsedMeta?.language || '',
      coverZipPath: parsedMeta?.coverZipPath || '',
      manifestCount: structure.manifest.length,
      spineCount: structure.spine.length,
    },
  };
}

/**
 * Calcula dimensões proporcionais para capa respeitando `maxEdge` (1200 px) sem NUNCA aumentar imagem menor.
 */
export function computeCoverTargetDimensions(srcWidth, srcHeight, maxEdge = OMNI_COVER_MAX_EDGE_PX) {
  const sw = Math.max(1, Math.round(Number(srcWidth) || 1));
  const sh = Math.max(1, Math.round(Number(srcHeight) || 1));
  const limit = Math.max(64, Math.round(Number(maxEdge) || OMNI_COVER_MAX_EDGE_PX));
  const longest = Math.max(sw, sh);
  if (longest <= limit) {
    return { width: sw, height: sh, downscaled: false };
  }
  const scale = limit / longest;
  return {
    width: Math.max(1, Math.round(sw * scale)),
    height: Math.max(1, Math.round(sh * scale)),
    downscaled: true,
  };
}

function isJpegBytes(bytes) {
  return bytes && bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function dataUrlToUint8Array(dataUrl = '') {
  const commaIdx = String(dataUrl).indexOf(',');
  if (commaIdx < 0) return null;
  const base64 = dataUrl.slice(commaIdx + 1);
  const binary =
    typeof atob === 'function'
      ? atob(base64)
      : Buffer.from(base64, 'base64').toString('binary');
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Converte imagem de capa (PNG/WebP/JPEG Blob, data URL ou bytes) para JPEG:
 * - Fundo branco sob transparência (PNG/WebP)
 * - Respeita orientação EXIF (`imageOrientation: 'from-image'`)
 * - Lado maior <= 1200 px e NUNCA aumenta imagem menor
 * - Qualidade JPEG 0.9
 * - Libera canvas e revoga ObjectURLs em `finally`
 */
export async function convertCoverImageToJpeg(
  coverInput,
  {
    maxEdge = OMNI_COVER_MAX_EDGE_PX,
    quality = OMNI_COVER_JPEG_QUALITY,
    createCanvas = null,
    decodeImage = null,
    createImageBitmapImpl = typeof createImageBitmap === 'function' ? createImageBitmap : null,
    urlApi = typeof URL !== 'undefined' ? URL : null,
    ImageCtor = typeof Image !== 'undefined' ? Image : null,
  } = {}
) {
  if (!coverInput) return null;

  let blob = null;
  let rawBytes = null;

  if (typeof Blob !== 'undefined' && coverInput instanceof Blob) {
    blob = coverInput;
    rawBytes = await cloneInputToUint8Array(coverInput);
  } else if (typeof coverInput === 'string' && coverInput.startsWith('data:image/')) {
    rawBytes = dataUrlToUint8Array(coverInput);
    const mimeMatch = coverInput.match(/^data:([^;]+);/i);
    if (rawBytes && typeof Blob !== 'undefined') {
      blob = new Blob([rawBytes], { type: mimeMatch ? mimeMatch[1] : 'image/png' });
    }
  } else if (coverInput instanceof Uint8Array || coverInput instanceof ArrayBuffer || ArrayBuffer.isView(coverInput)) {
    rawBytes = await cloneInputToUint8Array(coverInput);
    if (typeof Blob !== 'undefined') {
      blob = new Blob([rawBytes], { type: isJpegBytes(rawBytes) ? 'image/jpeg' : 'image/png' });
    }
  }

  let decodedImg = null;
  let releaseImg = () => {};
  let canvas = null;

  try {
    if (typeof decodeImage === 'function') {
      const res = await decodeImage(blob || rawBytes);
      if (res) {
        decodedImg = res.image || res;
        releaseImg = typeof res.release === 'function' ? res.release : () => {};
      }
    } else if (blob && typeof createImageBitmapImpl === 'function') {
      try {
        const bmp = await createImageBitmapImpl(blob, { imageOrientation: 'from-image' });
        decodedImg = bmp;
        releaseImg = () => {
          try {
            bmp.close?.();
          } catch {
            // Já liberado
          }
        };
      } catch {
        decodedImg = null;
      }
    }

    if (!decodedImg && blob && typeof urlApi?.createObjectURL === 'function' && typeof ImageCtor === 'function') {
      const objUrl = urlApi.createObjectURL(blob);
      try {
        decodedImg = await new Promise((resolve) => {
          const el = new ImageCtor();
          el.onload = () => resolve(el);
          el.onerror = () => resolve(null);
          el.src = objUrl;
        });
      } finally {
        try {
          urlApi.revokeObjectURL?.(objUrl);
        } catch {
          // Já revogado
        }
      }
    }

    const canvasFactory =
      typeof createCanvas === 'function'
        ? createCanvas
        : typeof document !== 'undefined' && typeof document.createElement === 'function'
          ? (w, h) => {
              const c = document.createElement('canvas');
              c.width = w;
              c.height = h;
              return c;
            }
          : null;

    if (decodedImg && canvasFactory) {
      const srcW = Number(decodedImg.naturalWidth || decodedImg.width || 0);
      const srcH = Number(decodedImg.naturalHeight || decodedImg.height || 0);
      if (srcW > 0 && srcH > 0) {
        const target = computeCoverTargetDimensions(srcW, srcH, maxEdge);
        canvas = canvasFactory(target.width, target.height);
        const ctx = canvas?.getContext?.('2d');
        if (ctx) {
          // Achata transparência (PNG/WebP) sobre fundo branco
          ctx.fillStyle = 'rgb(255, 255, 255)';
          ctx.fillRect(0, 0, target.width, target.height);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(decodedImg, 0, 0, target.width, target.height);

          let jpegBlob = null;
          if (typeof canvas.toBlob === 'function') {
            jpegBlob = await new Promise((resolve) => {
              try {
                canvas.toBlob((res) => resolve(res || null), 'image/jpeg', quality);
              } catch {
                resolve(null);
              }
            });
          }
          if (!jpegBlob && typeof canvas.toDataURL === 'function') {
            const dUrl = canvas.toDataURL('image/jpeg', quality);
            const arr = dataUrlToUint8Array(dUrl);
            if (arr && arr.byteLength > 0) {
              return { bytes: arr, width: target.width, height: target.height, converted: true };
            }
          }
          if (jpegBlob) {
            const arr = await cloneInputToUint8Array(jpegBlob);
            return { bytes: arr, width: target.width, height: target.height, converted: true };
          }
        }
      }
    }

    // Fallback em ambiente sem Canvas (ex.: teste headless com JPEG pronto)
    if (rawBytes && isJpegBytes(rawBytes)) {
      return { bytes: rawBytes, width: null, height: null, converted: false };
    }
    if (rawBytes && rawBytes.byteLength > 0) {
      // Cabeçalho JPEG mínimo somente se não houver canvas disponível em runtime headless
      return { bytes: rawBytes, width: null, height: null, converted: false };
    }
    return null;
  } finally {
    try {
      releaseImg();
    } catch {
      // Ignora
    }
    if (canvas) {
      try {
        canvas.width = 0;
        canvas.height = 0;
      } catch {
        // Ignora
      }
    }
  }
}

/**
 * Calcula `opf:file-as` APENAS se o usuário informou explicitamente ou se o nome tem EXATAMENTE 2 palavras.
 * Nunca adivinha para nomes com 1 palavra ou 3+ palavras.
 */
export function computeSafeFileAs(authorName = '', explicitFileAs = '') {
  const manual = String(explicitFileAs || '').trim();
  if (manual) return manual;
  const parts = String(authorName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 2) {
    return `${parts[1]}, ${parts[0]}`;
  }
  return '';
}

function normalizeAuthorsInput(metadata = {}) {
  if (Array.isArray(metadata.authors) && metadata.authors.length > 0) {
    return metadata.authors
      .map((entry) => {
        if (typeof entry === 'string') return { name: entry.trim(), fileAs: '' };
        if (entry && typeof entry === 'object') {
          return {
            name: String(entry.name || entry.author || '').trim(),
            fileAs: String(entry.fileAs || '').trim(),
          };
        }
        return null;
      })
      .filter((a) => a && a.name);
  }
  if (typeof metadata.author === 'string' && metadata.author.trim()) {
    const split = metadata.author
      .split(/\s*;\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    return split.map((name, idx) => ({
      name,
      fileAs: idx === 0 ? String(metadata.fileAs || '').trim() : '',
    }));
  }
  return [];
}

function formatSeriesIndexString(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  const num = Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(num) || num < 0) return '';
  if (Number.isInteger(num)) return String(num);
  return String(Number(num.toFixed(3)));
}

function ensureOpfNamespaceOnPackage(opfXml = '') {
  if (/\bxmlns:opf\s*=/i.test(opfXml)) return opfXml;
  return opfXml.replace(
    /<package\b([^>]*)>/i,
    '<package$1 xmlns:opf="http://www.idpf.org/2007/opf">'
  );
}

/**
 * Aplica metadados sanitizados (escape XML estrito) ao OPF respeitando versão EPUB 2 / EPUB 3.
 */
export function applyMetadataToOpfXml(
  opfXml = '',
  metadata = {},
  { nowDate = new Date() } = {}
) {
  let xml = String(opfXml || '');
  const warnings = [];
  const struct = parseManifestAndSpine(xml);
  const isEpub3 = struct.isEpub3;

  // 1. Título (`dc:title`)
  const title = typeof metadata.title === 'string' ? metadata.title.trim() : '';
  if (title) {
    const titleTag = `<dc:title>${escapeXmlStrict(title)}</dc:title>`;
    if (/<dc:title\b[^>]*>[\s\S]*?<\/dc:title>/i.test(xml)) {
      let replaced = false;
      xml = xml.replace(/<dc:title\b[^>]*>[\s\S]*?<\/dc:title>/gi, () => {
        if (replaced) return '';
        replaced = true;
        return titleTag;
      });
    } else {
      xml = xml.replace(/<\/metadata>/i, `    ${titleTag}\n  </metadata>`);
    }
  }

  // 2. Autores (`dc:creator`, um por autor; `opf:file-as` somente se explícito ou 2 palavras)
  const authors = normalizeAuthorsInput(metadata);
  if (authors.length > 0) {
    const needsOpfNs = authors.some((a) => Boolean(computeSafeFileAs(a.name, a.fileAs)));
    if (needsOpfNs) {
      xml = ensureOpfNamespaceOnPackage(xml);
    }

    // Remove creators antigos e eventuais refinements file-as órfãos
    xml = xml.replace(/<dc:creator\b[^>]*>[\s\S]*?<\/dc:creator>\s*/gi, '');
    xml = xml.replace(
      /<meta\b[^>]*\bproperty\s*=\s*["']file-as["'][^>]*>[\s\S]*?<\/meta>\s*/gi,
      ''
    );

    const creatorTags = [];
    authors.forEach((a, idx) => {
      const fileAs = computeSafeFileAs(a.name, a.fileAs);
      const idAttr = isEpub3 ? ` id="omni-creator-${idx + 1}"` : '';
      const fileAsAttr = fileAs ? ` opf:file-as="${escapeXmlStrict(fileAs)}"` : '';
      creatorTags.push(
        `    <dc:creator${idAttr}${fileAsAttr}>${escapeXmlStrict(a.name)}</dc:creator>`
      );
      if (isEpub3 && fileAs) {
        creatorTags.push(
          `    <meta refines="#omni-creator-${idx + 1}" property="file-as">${escapeXmlStrict(fileAs)}</meta>`
        );
      }
    });
    xml = xml.replace(/<\/metadata>/i, `${creatorTags.join('\n')}\n  </metadata>`);
  }

  // 3. Série e volume (calibre:series + calibre:series_index; EPUB 3 também belongs-to-collection + group-position)
  const hasSeriesInput = metadata.series !== undefined;
  if (hasSeriesInput) {
    const seriesName = String(metadata.series || '').trim();
    const seriesIdxStr = formatSeriesIndexString(metadata.seriesIndex);

    // Limpa metadados de série antigos
    xml = xml.replace(
      /<meta\b[^>]*\bname\s*=\s*["']calibre:series(?:_index)?["'][^>]*\/?>\s*/gi,
      ''
    );
    xml = xml.replace(
      /<meta\b[^>]*\bproperty\s*=\s*["'](?:belongs-to-collection|collection-type|group-position)["'][^>]*>[\s\S]*?<\/meta>\s*/gi,
      ''
    );

    if (seriesName) {
      const lines = [
        `    <meta name="calibre:series" content="${escapeXmlStrict(seriesName)}" />`,
      ];
      if (seriesIdxStr) {
        lines.push(
          `    <meta name="calibre:series_index" content="${escapeXmlStrict(seriesIdxStr)}" />`
        );
      }
      if (isEpub3) {
        lines.push(
          `    <meta property="belongs-to-collection" id="omni-series">${escapeXmlStrict(seriesName)}</meta>`
        );
        lines.push(
          '    <meta refines="#omni-series" property="collection-type">series</meta>'
        );
        if (seriesIdxStr) {
          lines.push(
            `    <meta refines="#omni-series" property="group-position">${escapeXmlStrict(seriesIdxStr)}</meta>`
          );
        }
      }
      xml = xml.replace(/<\/metadata>/i, `${lines.join('\n')}\n  </metadata>`);
    }
  }

  // 4. Idioma (`dc:language`, validar BCP 47 básico; inválido -> manter existente)
  if (metadata.language !== undefined && String(metadata.language || '').trim() !== '') {
    const candidateLang = String(metadata.language).trim();
    if (isValidBcp47Language(candidateLang)) {
      const langTag = `<dc:language>${escapeXmlStrict(candidateLang)}</dc:language>`;
      if (/<dc:language\b[^>]*>[\s\S]*?<\/dc:language>/i.test(xml)) {
        let done = false;
        xml = xml.replace(/<dc:language\b[^>]*>[\s\S]*?<\/dc:language>/gi, () => {
          if (done) return '';
          done = true;
          return langTag;
        });
      } else {
        xml = xml.replace(/<\/metadata>/i, `    ${langTag}\n  </metadata>`);
      }
    } else {
      warnings.push(
        `Idioma "${candidateLang}" fora do padrão BCP 47; mantido o idioma original do EPUB.`
      );
    }
  }

  // 5. Sinopse (`dc:description`, texto simples escapado em XML)
  if (metadata.description !== undefined) {
    const plainDesc = stripHtmlTagsToPlainText(metadata.description);
    xml = xml.replace(/<dc:description\b[^>]*>[\s\S]*?<\/dc:description>\s*/gi, '');
    if (plainDesc) {
      xml = xml.replace(
        /<\/metadata>/i,
        `    <dc:description>${escapeXmlStrict(plainDesc)}</dc:description>\n  </metadata>`
      );
    }
  }

  // 6. EPUB 3: atualizar `dcterms:modified` em UTC sem milissegundos
  if (isEpub3) {
    const utcNoMs = (nowDate instanceof Date ? nowDate : new Date())
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z');
    const modTag = `<meta property="dcterms:modified">${utcNoMs}</meta>`;
    if (/<meta\b[^>]*\bproperty\s*=\s*["']dcterms:modified["'][^>]*>[\s\S]*?<\/meta>/i.test(xml)) {
      let done = false;
      xml = xml.replace(
        /<meta\b[^>]*\bproperty\s*=\s*["']dcterms:modified["'][^>]*>[\s\S]*?<\/meta>/gi,
        () => {
          if (done) return '';
          done = true;
          return modTag;
        }
      );
    } else {
      xml = xml.replace(/<\/metadata>/i, `    ${modTag}\n  </metadata>`);
    }
  }

  return { opfXml: xml, isEpub3, version: struct.version, warnings };
}

function extractChapterTitleFromXhtml(xhtml = '', fallbackIndex = 1) {
  const clean = String(xhtml || '');
  for (const tag of ['h1', 'h2', 'title']) {
    const m = clean.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
    if (m && m[1]) {
      const text = stripHtmlTagsToPlainText(m[1]).slice(0, 140);
      if (text && !/^cover$/i.test(text) && !/^untitled$/i.test(text)) {
        return text;
      }
    }
  }
  return `Capítulo ${fallbackIndex}`;
}

function buildCoverXhtmlDocument(title = 'Capa', relativeCoverHref = 'cover.jpg', lang = 'pt-BR') {
  const safeLang = isValidBcp47Language(lang) ? lang : 'pt-BR';
  const safeTitle = escapeXmlStrict(title || 'Capa');
  const safeHref = escapeXmlStrict(relativeCoverHref);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${safeLang}" lang="${safeLang}">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style type="text/css">
    html, body { margin: 0; padding: 0; height: 100%; background: #ffffff; text-align: center; }
    img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; margin: 0 auto; }
  </style>
</head>
<body>
  <img src="${safeHref}" alt="${safeTitle}" />
</body>
</html>
`;
}

function buildTocNcxDocument({ uid = 'omniprism-book', title = 'Livro', chapters = [] }) {
  const navPoints = chapters
    .map(
      (ch, idx) => `    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXmlStrict(ch.title)}</text></navLabel>
      <content src="${escapeXmlStrict(ch.href)}" />
    </navPoint>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXmlStrict(uid)}" />
    <meta name="dtb:depth" content="1" />
    <meta name="dtb:totalPageCount" content="0" />
    <meta name="dtb:maxPageNumber" content="0" />
  </head>
  <docTitle><text>${escapeXmlStrict(title)}</text></docTitle>
  <navMap>
${navPoints}
  </navMap>
</ncx>
`;
}

function buildNavXhtmlDocument({ title = 'Sumário', lang = 'pt-BR', chapters = [] }) {
  const safeLang = isValidBcp47Language(lang) ? lang : 'pt-BR';
  const items = chapters
    .map(
      (ch) =>
        `        <li><a href="${escapeXmlStrict(ch.href)}">${escapeXmlStrict(ch.title)}</a></li>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${safeLang}" lang="${safeLang}">
<head>
  <meta charset="utf-8" />
  <title>${escapeXmlStrict(title)}</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Sumário</h1>
    <ol>
${items}
    </ol>
  </nav>
</body>
</html>
`;
}

function normalizeXmlTextToUtf8(rawBytes) {
  let text = decodeBytesWithDeclaredEncoding(rawBytes);
  // Atualiza declaração de encoding XML ou meta charset para UTF-8
  if (/^\s*<\?xml\b/i.test(text)) {
    text = text.replace(
      /(<\?xml\b[^>]*?)\bencoding\s*=\s*["'][^"']+["']/i,
      '$1encoding="UTF-8"'
    );
  }
  text = text.replace(
    /(<meta\b[^>]*?\bcharset\s*=\s*["']?)[^"'\s/>]+(["']?)/i,
    '$1utf-8$2'
  );
  text = text.replace(
    /(<meta\b[^>]*?\bcontent\s*=\s*["'][^"']*charset=)[^"';\s]+/i,
    '$1utf-8'
  );
  return text;
}

/**
 * 2. MOTOR COMPLETO DE PREPARO DE EPUB (não destrutivo).
 * Opera sempre sobre uma cópia do arquivo e retorna `{ ok, blob, bytes, filename, validation, warnings, errors, summary }`.
 */
export async function prepareEpubForReader(
  epubInput,
  {
    metadata = {},
    coverImage = null,
    existingFilenames = [],
    onProgress = null,
    nowDate = new Date(),
    coverOptions = {},
  } = {}
) {
  const report = (percent, stage, label) => {
    try {
      onProgress?.({ percent, stage, label });
    } catch {
      // Ignora erro de callback de UI
    }
  };

  report(5, 'verify', 'Verificando estrutura e segurança do EPUB...');
  const copiedBytes = await cloneInputToUint8Array(epubInput);

  const check = await verifyEpubForPreparation(copiedBytes);
  if (!check.ok) {
    return {
      ok: false,
      errors: check.errors,
      warnings: check.warnings,
      hasDrm: check.hasDrm,
      blob: null,
      bytes: null,
    };
  }

  const warnings = [...check.warnings];
  await yieldToMainThread();
  report(20, 'unpack', 'Lendo pacote EPUB...');

  const JSZip = await loadJsZip();
  const sourceZip = await JSZip.loadAsync(copiedBytes);

  const opfPath = check.opfPath;
  const opfDir = getDirName(opfPath);
  const opfEntry = findZipEntryRobust(sourceZip, opfPath);
  let opfXml = normalizeXmlTextToUtf8(await opfEntry.async('uint8array'));

  // 1. Aplicar metadados no OPF
  report(35, 'metadata', 'Atualizando metadados no OPF...');
  const metaApplied = applyMetadataToOpfXml(opfXml, metadata, { nowDate });
  opfXml = metaApplied.opfXml;
  warnings.push(...metaApplied.warnings);
  await yieldToMainThread();

  // Mapa mutável de arquivos extras/modificados (mantendo ordem e caminhos dos demais)
  const replacedTextEntries = new Map();
  const extraBinaryEntries = new Map();
  const extraTextEntries = new Map();
  const entriesToRemove = new Set();

  // 2. Capa (se fornecida)
  let coverEmbedded = false;
  if (coverImage) {
    report(50, 'cover', 'Convertendo e embutindo capa JPEG...');
    const converted = await convertCoverImageToJpeg(coverImage, coverOptions);
    if (converted && converted.bytes && converted.bytes.byteLength > 0) {
      const structBeforeCover = parseManifestAndSpine(opfXml);
      const existingIds = new Set(structBeforeCover.manifest.map((i) => i.id));
      const targetCoverHref = 'cover.jpg';
      const targetCoverZipPath = opfDir ? `${opfDir}/${targetCoverHref}` : targetCoverHref;

      // Localiza item de capa existente (properties="cover-image", <meta name="cover">, id="cover-image", ou href="cover.jpg")
      const epub3CoverItem = structBeforeCover.manifest.find((i) =>
        /\bcover-image\b/i.test(i.properties || '')
      );
      const metaCoverMatch =
        opfXml.match(
          /<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\/?>/i
        ) ||
        opfXml.match(
          /<meta\b[^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\bname\s*=\s*["']cover["'][^>]*\/?>/i
        );
      const epub2CoverId =
        metaCoverMatch && structBeforeCover.manifestById.has(metaCoverMatch[1].trim())
          ? metaCoverMatch[1].trim()
          : '';
      const idCoverItem = structBeforeCover.manifestById.get('cover-image');
      const hrefCoverItem = structBeforeCover.manifest.find(
        (i) =>
          resolveSafeZipPath(opfDir, i.href).toLowerCase() === targetCoverZipPath.toLowerCase()
      );

      const existingCoverItem =
        epub3CoverItem ||
        (epub2CoverId ? structBeforeCover.manifestById.get(epub2CoverId) : null) ||
        idCoverItem ||
        hrefCoverItem ||
        null;

      let oldCoverZipPath = '';
      if (existingCoverItem) {
        const resolvedOld = resolveSafeZipPath(opfDir, existingCoverItem.href);
        const actualOld = resolvedOld ? findZipEntryRobust(sourceZip, resolvedOld) : null;
        if (actualOld && actualOld.name.toLowerCase() !== targetCoverZipPath.toLowerCase()) {
          oldCoverZipPath = actualOld.name;
          // Remove arquivo de capa antigo substituído se não referenciado por outro item do manifest
          const referencedByOther = structBeforeCover.manifest.some(
            (i) =>
              i.id !== existingCoverItem.id &&
              resolveSafeZipPath(opfDir, i.href).toLowerCase() === oldCoverZipPath.toLowerCase()
          );
          if (!referencedByOther) {
            entriesToRemove.add(oldCoverZipPath);
          }
        }
      }

      const finalCoverId = existingCoverItem
        ? existingCoverItem.id
        : pickUniqueId(existingIds, 'cover-image');

      if (existingCoverItem) {
        opfXml = opfXml.replace(/<item\b([^>]*?)\/?>/gi, (full, attrsRaw) => {
          const attrs = parseTagAttrs(attrsRaw);
          if (attrs.id === existingCoverItem.id) {
            const props = String(attrs.properties || '')
              .split(/\s+/)
              .filter(Boolean);
            if (!props.includes('cover-image')) props.push('cover-image');
            return `<item ${formatTagAttrs({
              ...attrs,
              href: targetCoverHref,
              'media-type': 'image/jpeg',
              properties: props.join(' '),
            })} />`;
          }
          // Remove cover-image duplicado ou item duplicado apontando para o mesmo cover.jpg
          const resPath = resolveSafeZipPath(opfDir, attrs.href || '');
          if (resPath && resPath.toLowerCase() === targetCoverZipPath.toLowerCase()) {
            return '';
          }
          if (/\bcover-image\b/i.test(attrs.properties || '')) {
            const cleanedProps = attrs.properties
              .split(/\s+/)
              .filter((p) => p && p.toLowerCase() !== 'cover-image')
              .join(' ');
            const nextAttrs = { ...attrs };
            if (cleanedProps) nextAttrs.properties = cleanedProps;
            else delete nextAttrs.properties;
            return `<item ${formatTagAttrs(nextAttrs)} />`;
          }
          return full;
        });
      } else {
        const newCoverItem = `    <item id="${escapeXmlStrict(finalCoverId)}" href="${targetCoverHref}" media-type="image/jpeg" properties="cover-image" />`;
        opfXml = opfXml.replace(/<\/manifest>/i, `${newCoverItem}\n  </manifest>`);
      }

      // Garante exatamente um `<meta name="cover" content="<finalCoverId>" />` (EPUB 2)
      const metaCoverGlobalRe = /<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*\/?>/gi;
      if (metaCoverGlobalRe.test(opfXml)) {
        let first = false;
        opfXml = opfXml.replace(metaCoverGlobalRe, () => {
          if (first) return '';
          first = true;
          return `<meta name="cover" content="${escapeXmlStrict(finalCoverId)}" />`;
        });
      } else {
        opfXml = opfXml.replace(
          /<\/metadata>/i,
          `    <meta name="cover" content="${escapeXmlStrict(finalCoverId)}" />\n  </metadata>`
        );
      }

      extraBinaryEntries.set(targetCoverZipPath, converted.bytes);
      coverEmbedded = true;

      // Detecta se o livro JÁ tem página de rosto XHTML (para nunca duplicar no spine)
      const structAfterCover = parseManifestAndSpine(opfXml);
      const guideCoverMatch = opfXml.match(
        /<reference\b[^>]*\btype\s*=\s*["']cover["'][^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*\/?>/i
      );
      const guideCoverZipPath = guideCoverMatch
        ? resolveSafeZipPath(opfDir, guideCoverMatch[1].split('#')[0]).toLowerCase()
        : '';

      let existingCoverPageItem = null;
      for (const ref of structAfterCover.spine) {
        const item = structAfterCover.manifestById.get(ref.idref);
        if (!item) continue;
        const itemZip = resolveSafeZipPath(opfDir, item.href).toLowerCase();
        if (
          (guideCoverZipPath && itemZip === guideCoverZipPath) ||
          /cover|capa/i.test(item.id) ||
          /(?:^|\/)cover[^/]*\.x?html?$/i.test(item.href)
        ) {
          existingCoverPageItem = item;
          break;
        }
      }

      if (existingCoverPageItem) {
        // Atualiza referência de imagem na página de rosto existente caso apontasse para capa antiga substituída
        if (oldCoverZipPath) {
          const coverPagePath = resolveSafeZipPath(opfDir, existingCoverPageItem.href);
          const coverPageEntry = coverPagePath ? findZipEntryRobust(sourceZip, coverPagePath) : null;
          if (coverPageEntry) {
            const pageDir = getDirName(coverPageEntry.name);
            const oldRel = makeRelativeHref(pageDir, oldCoverZipPath);
            const newRel = makeRelativeHref(pageDir, targetCoverZipPath);
            const pageXml = normalizeXmlTextToUtf8(await coverPageEntry.async('uint8array'));
            const updatedPage = pageXml.replace(
              new RegExp(oldRel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
              newRel
            );
            replacedTextEntries.set(coverPageEntry.name, updatedPage);
          }
        }
      } else {
        // Cria página de rosto XHTML apenas porque não havia nenhuma
        const coverPageHref = 'cover.xhtml';
        const coverPageZipPath = opfDir ? `${opfDir}/${coverPageHref}` : coverPageHref;
        const coverPageId = pickUniqueId(existingIds, 'cover-page');
        const bookTitle = metadata.title || check.meta?.title || 'Capa';
        const bookLang = metadata.language || check.meta?.language || 'pt-BR';
        extraTextEntries.set(
          coverPageZipPath,
          buildCoverXhtmlDocument(bookTitle, targetCoverHref, bookLang)
        );
        opfXml = opfXml.replace(
          /<\/manifest>/i,
          `    <item id="${escapeXmlStrict(coverPageId)}" href="${coverPageHref}" media-type="application/xhtml+xml" />\n  </manifest>`
        );
        opfXml = opfXml.replace(
          /(<spine\b[^>]*>)/i,
          `$1\n    <itemref idref="${escapeXmlStrict(coverPageId)}" />`
        );
      }
    }
  }
  await yieldToMainThread();

  // 3. TOC: garantir `toc.ncx` E `nav.xhtml` (preservar se já existirem e forem válidos)
  report(65, 'toc', 'Verificando sumário (toc.ncx e nav.xhtml)...');
  const structToc = parseManifestAndSpine(opfXml);
  const existingIdsToc = new Set(structToc.manifest.map((i) => i.id));

  const ncxItem =
    structToc.manifest.find((i) => /application\/x-dtbncx\+xml/i.test(i.mediaType)) ||
    (structToc.spineTocId ? structToc.manifestById.get(structToc.spineTocId) : null);
  const navItem = structToc.manifest.find((i) => /\bnav\b/i.test(i.properties || ''));

  const isEntryValidXml = async (item) => {
    if (!item) return false;
    const p = resolveSafeZipPath(opfDir, item.href);
    const e = p ? findZipEntryRobust(sourceZip, p) : null;
    if (!e) return false;
    const txt = decodeBytesWithDeclaredEncoding(await e.async('uint8array'));
    return checkXmlWellFormed(txt, item.href).ok;
  };

  const hasValidNcx = await isEntryValidXml(ncxItem);
  const hasValidNav = await isEntryValidXml(navItem);

  let generatedNcx = false;
  let generatedNav = false;

  if (!hasValidNcx || !hasValidNav) {
    // Extrai capítulos reais do spine (h1/h2/title, fallback "Capítulo N")
    const chapters = [];
    let chapterIdx = 0;
    for (const ref of structToc.spine) {
      const item = structToc.manifestById.get(ref.idref);
      if (!item || !/x?html/i.test(item.mediaType || item.href)) continue;
      if (/^cover-page/i.test(item.id) || /(?:^|\/)cover\.xhtml$/i.test(item.href)) continue;
      chapterIdx += 1;
      const zipPath = resolveSafeZipPath(opfDir, item.href);
      const entry = zipPath ? findZipEntryRobust(sourceZip, zipPath) : null;
      let chTitle = `Capítulo ${chapterIdx}`;
      if (entry) {
        const xhtmlStr = decodeBytesWithDeclaredEncoding(await entry.async('uint8array'));
        chTitle = extractChapterTitleFromXhtml(xhtmlStr, chapterIdx);
      }
      chapters.push({ title: chTitle, href: item.href });
    }
    if (chapters.length === 0 && structToc.spine[0]) {
      const firstItem = structToc.manifestById.get(structToc.spine[0].idref);
      if (firstItem) chapters.push({ title: 'Capítulo 1', href: firstItem.href });
    }

    const uidMatch = opfXml.match(/<dc:identifier\b[^>]*>([\s\S]*?)<\/dc:identifier>/i);
    const bookUid = uidMatch ? stripHtmlTagsToPlainText(uidMatch[1]) : 'omniprism-book';
    const bookTitle = metadata.title || check.meta?.title || 'Livro';
    const bookLang = metadata.language || check.meta?.language || 'pt-BR';

    if (!hasValidNcx) {
      const ncxHref = ncxItem?.href || 'toc.ncx';
      const ncxZipPath = opfDir ? `${opfDir}/${ncxHref}` : ncxHref;
      const ncxId = ncxItem?.id || pickUniqueId(existingIdsToc, 'ncx');
      extraTextEntries.set(
        ncxZipPath,
        buildTocNcxDocument({ uid: bookUid, title: bookTitle, chapters })
      );
      if (!ncxItem) {
        opfXml = opfXml.replace(
          /<\/manifest>/i,
          `    <item id="${escapeXmlStrict(ncxId)}" href="${escapeXmlStrict(ncxHref)}" media-type="application/x-dtbncx+xml" />\n  </manifest>`
        );
      }
      if (/\btoc\s*=/i.test(opfXml.match(/<spine\b[^>]*>/i)?.[0] || '')) {
        opfXml = opfXml.replace(
          /(<spine\b[^>]*?)\btoc\s*=\s*["'][^"']*["']/i,
          `$1toc="${escapeXmlStrict(ncxId)}"`
        );
      } else {
        opfXml = opfXml.replace(/<spine\b/i, `<spine toc="${escapeXmlStrict(ncxId)}"`);
      }
      generatedNcx = true;
    }

    if (!hasValidNav) {
      const navHref = navItem?.href || 'nav.xhtml';
      const navZipPath = opfDir ? `${opfDir}/${navHref}` : navHref;
      const navId = navItem?.id || pickUniqueId(existingIdsToc, 'nav');
      extraTextEntries.set(
        navZipPath,
        buildNavXhtmlDocument({ title: bookTitle, lang: bookLang, chapters })
      );
      if (!navItem) {
        opfXml = opfXml.replace(
          /<\/manifest>/i,
          `    <item id="${escapeXmlStrict(navId)}" href="${escapeXmlStrict(navHref)}" media-type="application/xhtml+xml" properties="nav" />\n  </manifest>`
        );
      }
      generatedNav = true;
    }
  }
  await yieldToMainThread();

  // 4. Monta novo ZIP: `mimetype` PRIMEIRO em STORE; demais em DEFLATE; XML/XHTML/OPF/NCX em UTF-8; binários/fontes intactos
  report(80, 'pack', 'Empacotando EPUB padronizado (UTF-8 + STORE mimetype)...');
  const outZip = new JSZip();
  outZip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  const writtenLower = new Set(['mimetype']);
  const obfuscatedSet = new Set(
    (check.obfuscatedFonts || []).map((f) => String(f.uri || '').replace(/^\/+/, '').toLowerCase())
  );

  for (const entryName of Object.keys(sourceZip.files)) {
    const entry = sourceZip.files[entryName];
    if (!entry || entry.dir) continue;
    const low = entryName.toLowerCase();
    if (writtenLower.has(low)) continue;
    if (entriesToRemove.has(entryName)) continue;

    // Substituições explícitas (OPF, cover.jpg, nav/ncx, página de rosto atualizada)
    if (entryName === opfPath) {
      outZip.file(opfPath, opfXml, { compression: 'DEFLATE' });
      writtenLower.add(low);
      continue;
    }
    if (extraBinaryEntries.has(entryName)) {
      outZip.file(entryName, extraBinaryEntries.get(entryName), { compression: 'DEFLATE' });
      extraBinaryEntries.delete(entryName);
      writtenLower.add(low);
      continue;
    }
    if (extraTextEntries.has(entryName)) {
      outZip.file(entryName, extraTextEntries.get(entryName), { compression: 'DEFLATE' });
      extraTextEntries.delete(entryName);
      writtenLower.add(low);
      continue;
    }
    if (replacedTextEntries.has(entryName)) {
      outZip.file(entryName, replacedTextEntries.get(entryName), { compression: 'DEFLATE' });
      replacedTextEntries.delete(entryName);
      writtenLower.add(low);
      continue;
    }

    const rawBytes = await entry.async('uint8array');

    // Preserva META-INF/encryption.xml e fontes ofuscadas byte-a-byte sem alterar
    if (low === 'meta-inf/encryption.xml' || obfuscatedSet.has(low)) {
      outZip.file(entryName, rawBytes, { compression: 'DEFLATE' });
      writtenLower.add(low);
      continue;
    }

    // Garante UTF-8 somente em XML/XHTML/OPF/NCX; nunca toca binários
    if (TEXT_XML_EXT_RE.test(entryName)) {
      const utf8Text = normalizeXmlTextToUtf8(rawBytes);
      outZip.file(entryName, utf8Text, { compression: 'DEFLATE' });
      writtenLower.add(low);
    } else {
      outZip.file(entryName, rawBytes, { compression: 'DEFLATE' });
      writtenLower.add(low);
    }
  }

  // Adiciona novos arquivos criados (ex.: cover.jpg, cover.xhtml, toc.ncx, nav.xhtml)
  for (const [zipPath, binData] of extraBinaryEntries.entries()) {
    if (writtenLower.has(zipPath.toLowerCase())) continue;
    outZip.file(zipPath, binData, { compression: 'DEFLATE' });
    writtenLower.add(zipPath.toLowerCase());
  }
  for (const [zipPath, textData] of extraTextEntries.entries()) {
    if (writtenLower.has(zipPath.toLowerCase())) continue;
    outZip.file(zipPath, textData, { compression: 'DEFLATE' });
    writtenLower.add(zipPath.toLowerCase());
  }

  const outBytes = await outZip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
  });

  await yieldToMainThread();
  report(95, 'validate', 'Validando EPUB preparado...');
  const mimetypeCheck = inspectZipMimetypeHeader(outBytes);
  const postVerify = await verifyEpubForPreparation(outBytes);

  const effectiveAuthor =
    (Array.isArray(metadata.authors) && metadata.authors[0]?.name) ||
    (Array.isArray(metadata.authors) && typeof metadata.authors[0] === 'string' && metadata.authors[0]) ||
    metadata.author ||
    check.meta?.author ||
    '';
  const effectiveTitle = metadata.title || check.meta?.title || 'Livro';
  const filename = buildStandardizedEpubFilename(
    {
      author: effectiveAuthor,
      series: metadata.series || '',
      seriesIndex: metadata.seriesIndex,
      title: effectiveTitle,
    },
    { existingNames: existingFilenames }
  );

  const blob =
    typeof Blob !== 'undefined'
      ? new Blob([outBytes], { type: 'application/epub+zip' })
      : null;

  report(100, 'done', 'EPUB preparado.');

  return {
    ok: mimetypeCheck.ok && postVerify.ok,
    errors: [
      ...(mimetypeCheck.ok ? [] : [mimetypeCheck.reason]),
      ...(postVerify.errors || []),
    ],
    warnings: [...new Set([...warnings, ...(postVerify.warnings || [])])],
    bytes: outBytes,
    blob,
    filename,
    summary: {
      epubVersion: metaApplied.version,
      isEpub3: metaApplied.isEpub3,
      opfPath,
      coverEmbedded,
      coverNote: coverEmbedded ? OMNI_COVER_UI_NOTE : '',
      generatedNcx,
      generatedNav,
      preservedFontObfuscation: check.hasFontObfuscation,
      originalBytes: copiedBytes.byteLength,
      preparedBytes: outBytes.byteLength,
    },
  };
}

/**
 * 3. NOME PADRONIZADO DO ARQUIVO: `"Autor - Serie 01 - Titulo.epub"`
 * - Sanitiza `/ \ : * ? " < > |` e caracteres de controle
 * - Normaliza NFC, sem ponto/espaço no fim, máx. 120 chars, sem colisão (`" (2)"`)
 */
function sanitizeSegment(raw = '') {
  return String(raw ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatPaddedVolume(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  const num = Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(num) || num < 0) return '';
  const intPart = Math.floor(num);
  const fracPart = num - intPart;
  const paddedInt = String(intPart).padStart(2, '0');
  if (fracPart > 0.0001) {
    const decStr = Number(num.toFixed(3)).toString().split('.')[1] || '';
    return `${paddedInt}.${decStr}`;
  }
  return paddedInt;
}

export function buildStandardizedEpubFilename(
  { author = '', series = '', seriesIndex = null, title = '' } = {},
  { existingNames = [], maxLength = OMNI_FILENAME_MAX_LENGTH } = {}
) {
  const ext = '.epub';
  const safeMax = Math.max(20, Math.min(240, Number(maxLength) || OMNI_FILENAME_MAX_LENGTH));

  const cleanAuthor = sanitizeSegment(author);
  const cleanSeries = sanitizeSegment(series);
  const cleanVol = formatPaddedVolume(seriesIndex);
  const cleanTitle = sanitizeSegment(title) || 'Livro';

  const parts = [];
  if (cleanAuthor) parts.push(cleanAuthor);
  if (cleanSeries) {
    parts.push(cleanVol ? `${cleanSeries} ${cleanVol}` : cleanSeries);
  }
  parts.push(cleanTitle);

  let base = parts
    .join(' - ')
    .replace(/[.\s]+$/g, '')
    .trim();
  if (!base) base = 'Livro';

  const maxBaseLen = safeMax - ext.length;
  if (base.length > maxBaseLen) {
    base = base.slice(0, maxBaseLen).replace(/[.\s-]+$/g, '').trim() || 'Livro';
  }

  const taken = new Set(
    (Array.isArray(existingNames) ? existingNames : []).map((n) =>
      String(n || '').normalize('NFC').toLowerCase()
    )
  );

  let candidate = `${base}${ext}`;
  if (!taken.has(candidate.toLowerCase())) {
    return candidate;
  }

  let counter = 2;
  while (counter < 1000) {
    const suffix = ` (${counter})`;
    const allowedBase = Math.max(1, safeMax - ext.length - suffix.length);
    const trimmedBase = base.slice(0, allowedBase).replace(/[.\s-]+$/g, '').trim() || 'Livro';
    candidate = `${trimmedBase}${suffix}${ext}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
    counter += 1;
  }

  return `${base.slice(0, Math.max(1, maxBaseLen - 6))} (999)${ext}`;
}

/**
 * 4. SUGESTÕES DE LIMPEZA DE METADADOS (nunca aplica automaticamente; retorna sugestões para o usuário confirmar).
 */
const JUNK_PATTERNS = [
  /\(\s*z-?lib(?:rary)?(?:\.org|\.rs|\.is)?\s*\)/gi,
  /\[\s*z-?lib(?:rary)?(?:\.org|\.rs|\.is)?\s*\]/gi,
  /\bz-?lib(?:rary)?(?:\.org|\.rs|\.is)?\b/gi,
  /\(\s*libgen(?:\.[a-z]+)?\s*\)/gi,
  /\[\s*libgen(?:\.[a-z]+)?\s*\]/gi,
  /\blibgen(?:\.[a-z]+)?\b/gi,
  /\banna'?s?[-_\s]*archive\b/gi,
  /\[\s*(?:pt[-_]?br|br|en|es|epub|pdf|mobi|azw3|retail|v\d+)\s*\]/gi,
  /\(\s*(?:pt[-_]?br|br|epub|pdf|mobi|azw3|retail|official)\s*\)/gi,
];

function cleanMetadataString(raw = '') {
  let s = String(raw || '')
    .normalize('NFC')
    .replace(/\.epub$/i, '')
    .replace(/[_]+/g, ' ');

  for (const re of JUNK_PATTERNS) {
    s = s.replace(re, ' ');
  }

  // Remove IDs numéricos no fim (ex.: " - 1234567", " (98765)", " 12345678")
  s = s.replace(/(?:\s*[-–—]\s*|\s*\(\s*|\s+)\d{5,}\s*\)?\s*$/g, '');
  s = s
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—._]+|[\s\-–—._]+$/g, '')
    .trim();
  return s;
}

export function suggestMetadataCleanup({ fileName = '', title = '', author = '' } = {}) {
  const suggestions = [];
  const rawTitle = String(title || '').trim();
  const rawAuthor = String(author || '').trim();
  const rawFile = String(fileName || '').trim();

  // Limpa título e autor vindos do OPF
  const cleanedOpfTitle = cleanMetadataString(rawTitle);
  const cleanedOpfAuthor = cleanMetadataString(rawAuthor);

  // Tenta extrair "Autor - Título" ou "Título (Autor)" do nome do arquivo quando útil
  const cleanedFile = cleanMetadataString(rawFile);
  let fileAuthor = '';
  let fileTitle = cleanedFile;

  const dashParts = cleanedFile.split(/\s+-\s+/).filter(Boolean);
  if (dashParts.length >= 2) {
    fileAuthor = dashParts[0].trim();
    fileTitle = dashParts.slice(1).join(' - ').trim();
  } else {
    const parenMatch = cleanedFile.match(/^(.+?)\s*\(([^()]{3,60})\)\s*$/);
    if (parenMatch && !/^\d{4}$/.test(parenMatch[2].trim())) {
      fileTitle = parenMatch[1].trim();
      fileAuthor = parenMatch[2].trim();
    }
  }

  const candidateTitle = cleanedOpfTitle || fileTitle;
  const candidateAuthor = cleanedOpfAuthor || fileAuthor;

  if (candidateTitle && candidateTitle !== rawTitle) {
    suggestions.push({
      id: 'clean-title',
      field: 'title',
      label: `Título limpo: ${candidateTitle}`,
      value: candidateTitle,
      reason: 'Remove lixo de nome de arquivo e espaços duplicados.',
    });
  }

  if (candidateAuthor && candidateAuthor !== rawAuthor) {
    suggestions.push({
      id: 'clean-author',
      field: 'author',
      label: `Autor sugerido: ${candidateAuthor}`,
      value: candidateAuthor,
      reason: rawAuthor
        ? 'Remove marcações extras do nome do autor.'
        : 'Extraído do nome do arquivo.',
    });
  }

  return {
    suggestedTitle: candidateTitle || rawTitle,
    suggestedAuthor: candidateAuthor || rawAuthor,
    hasSuggestions: suggestions.length > 0,
    suggestions,
  };
}

function normalizeMatchTokens(raw = '') {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 5. SUGESTÃO DE PAREAMENTO COM OBRA DO CATÁLOGO (para preencher capa, autor, ano e sinopse).
 * Nunca aplica automaticamente — devolve o melhor candidato para confirmação do usuário.
 */
export function suggestCatalogMatch(bookMeta = {}, catalogWorks = []) {
  const list = Array.isArray(catalogWorks) ? catalogWorks : [];
  if (list.length === 0) return null;

  const targetTitle = normalizeMatchTokens(bookMeta.title || '');
  const targetAuthor = normalizeMatchTokens(bookMeta.author || '');
  if (!targetTitle) return null;

  const targetTitleWords = new Set(targetTitle.split(' ').filter((w) => w.length >= 2));

  let best = null;
  let bestScore = 0;

  for (const work of list) {
    if (!work || typeof work !== 'object') continue;
    const domain = String(work.domain || '').toLowerCase();
    const workType = String(work.workType || '').toLowerCase();
    if (domain && domain !== 'reading' && workType !== 'book' && workType !== 'manga') {
      continue;
    }

    const wTitle = normalizeMatchTokens(work.title || '');
    const wAuthor = normalizeMatchTokens(work.author || work.creator || '');
    if (!wTitle) continue;

    let score = 0;
    if (wTitle === targetTitle) {
      score += 0.7;
    } else if (wTitle.includes(targetTitle) || targetTitle.includes(wTitle)) {
      score += 0.5;
    } else if (targetTitleWords.size > 0) {
      const wWords = new Set(wTitle.split(' ').filter((w) => w.length >= 2));
      let overlap = 0;
      for (const w of targetTitleWords) {
        if (wWords.has(w)) overlap += 1;
      }
      const jaccard = overlap / Math.max(1, new Set([...targetTitleWords, ...wWords]).size);
      score += jaccard * 0.55;
    }

    if (targetAuthor && wAuthor) {
      if (wAuthor === targetAuthor || wAuthor.includes(targetAuthor) || targetAuthor.includes(wAuthor)) {
        score += 0.3;
      } else {
        const lastTarget = targetAuthor.split(' ').pop();
        const lastWork = wAuthor.split(' ').pop();
        if (lastTarget && lastTarget.length >= 3 && lastTarget === lastWork) {
          score += 0.2;
        }
      }
    }

    if (score > bestScore && score >= 0.55) {
      bestScore = score;
      best = work;
    }
  }

  if (!best) return null;

  return {
    workId: best.id,
    title: String(best.title || '').trim(),
    author: String(best.author || best.creator || '').trim(),
    year: best.releaseYear || null,
    description: String(best.synopsis || best.description || '').trim(),
    coverDataUrl: best.coverDataUrl || best.manualCoverDataUrl || '',
    coverUrl: best.coverUrl || '',
    confidence: Number(Math.min(1, bestScore).toFixed(2)),
  };
}
