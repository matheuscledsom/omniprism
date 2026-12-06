/**
 * Motor próprio de EPUB sobre `jszip` (OmniPrism v2.7.4 — Fase 5B).
 *
 * Justificativa técnica:
 * - Zero dependência externa adicional (`jszip` já está empacotado em chunk dinâmico).
 * - Sanitização estrita do XHTML antes da renderização em iframe sandbox sem `allow-scripts`
 *   e com CSP interna que bloqueia 100% de requisições remotas.
 * - Posição fiel determinística (`{ kind: 'epub', chapterIndex, charOffset }`) e busca
 *   por capítulo sob demanda com pré-carga ociosa.
 */

import { computeColumnLayout } from '../lib/readerLayout.js';
import { parseOpfMetadata, resolveSafeZipPath } from './bookImporter.js';
import {
  decodeBytesWithDeclaredEncoding,
  findZipEntryRobust,
  validateZipSafety,
} from './epubInspector.js';

export { computeColumnLayout };

let cachedJsZip = null;

async function loadJsZip() {
  if (!cachedJsZip) {
    const mod = await import('jszip');
    cachedJsZip = mod.default || mod;
  }
  return cachedJsZip;
}

function uint8ToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < u8.length; i += chunkSize) {
    binary += String.fromCharCode(...u8.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeHtmlEntities(str = '') {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function escapeHtmlAttr(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseTagAttrs(rawAttrs = '') {
  const attrs = {};
  const attrRe = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = attrRe.exec(rawAttrs)) !== null) {
    attrs[m[1].toLowerCase()] = decodeHtmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function guessMimeFromPath(filePath = '') {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

/**
 * Sanitiza XHTML de EPUB removendo scripts, handlers `on*`, URLs `javascript:`,
 * iframes, objetos externos, estilos perigosos e qualquer referência de rede remota.
 */
export function sanitizeEpubXhtml(rawXhtml = '') {
  let html = String(rawXhtml || '');

  // Extrai somente o miolo de <body> se existir documento completo (tolerante a XHTML malformado sem </body>)
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) {
    html = bodyMatch[1];
  } else {
    const openBodyMatch = html.match(/<body\b[^>]*>([\s\S]*)$/i);
    if (openBodyMatch) {
      html = openBodyMatch[1];
    } else {
      html = html
        .replace(/<\?xml[\s\S]*?\?>/gi, '')
        .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
        .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '')
        .replace(/<\/?(?:html|body)\b[^>]*>/gi, '');
    }
  }

  // Fallback tolerante via parser HTML do navegador para XHTML malformado (sem executar scripts)
  if (
    typeof DOMParser !== 'undefined' &&
    typeof XMLSerializer !== 'undefined' &&
    /<[a-z]/i.test(html)
  ) {
    try {
      const parsedDoc = new DOMParser().parseFromString(
        `<!DOCTYPE html><html><body>${html}</body></html>`,
        'text/html'
      );
      if (parsedDoc?.body) {
        const serialized = new XMLSerializer().serializeToString(parsedDoc.body);
        const unwrapped = serialized.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
        if (unwrapped?.[1]) {
          html = unwrapped[1];
        }
      }
    } catch {
      // Segue com a sanitização regex abaixo
    }
  }

  // Remove comentários HTML (incluindo condicionais)
  html = html.replace(/<!--[\s\S]*?-->/g, '');

  // Remove tags perigosas COM seu conteúdo interno
  const strippedBlockTags = [
    'script',
    'noscript',
    'iframe',
    'frame',
    'frameset',
    'object',
    'embed',
    'applet',
    'style',
    'link',
    'meta',
    'base',
    'form',
    'input',
    'button',
    'select',
    'textarea',
    'audio',
    'video',
    'source',
    'canvas',
    'math',
  ];
  for (const tag of strippedBlockTags) {
    const pairRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    html = html.replace(pairRe, '').replace(selfRe, '');
  }

  // Remove quaisquer handlers on* (com aspas duplas, simples ou sem aspas)
  html = html.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Remove srcdoc, formaction, ping, srcset (que podem apontar para rede remota)
  html = html.replace(
    /\s+(?:srcdoc|formaction|action|ping|srcset|poster|background)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    ''
  );

  // Sanitiza atributos href, src e xlink:href bloqueando javascript:, vbscript:, data:text/html e URLs remotas
  html = html.replace(
    /\b(href|src|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (_full, attrName, dVal, sVal, uVal) => {
      const attr = attrName.toLowerCase();
      const rawVal = String(dVal ?? sVal ?? uVal ?? '').trim();
      const compactVal = rawVal.replace(/[\u0000-\u0020]+/g, '').toLowerCase();

      if (
        !rawVal ||
        compactVal.startsWith('javascript:') ||
        compactVal.startsWith('vbscript:') ||
        compactVal.startsWith('data:text/') ||
        compactVal.startsWith('data:application/')
      ) {
        return attr === 'href' ? 'href="#"' : '';
      }

      // Bloqueia qualquer URL remota (http://, https://, //)
      if (/^(?:https?:|ftp:|file:|\/\/)/i.test(compactVal)) {
        return attr === 'href' ? 'href="#" data-external-blocked="true"' : '';
      }

      // Permite data:image/* apenas para imagens embutidas locais (nunca SVG com script)
      if (compactVal.startsWith('data:')) {
        if (
          attr === 'src' &&
          /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/i.test(compactVal)
        ) {
          return `${attr}="${escapeHtmlAttr(rawVal)}"`;
        }
        return '';
      }

      return `${attr}="${escapeHtmlAttr(rawVal)}"`;
    }
  );

  // Sanitiza atributo style inline bloqueando url(...), @import, expression() e posicionamento fixo
  html = html.replace(/\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_m, dVal, sVal) => {
    const rawStyle = String(dVal ?? sVal ?? '');
    if (/url\s*\(|@import|expression\s*\(|behavior\s*:|javascript:/i.test(rawStyle)) {
      return '';
    }
    const safeDeclarations = rawStyle
      .split(';')
      .map((decl) => decl.trim())
      .filter((decl) => {
        if (!decl) return false;
        const prop = decl.split(':')[0]?.trim().toLowerCase() || '';
        return (
          prop === 'text-align' ||
          prop === 'font-style' ||
          prop === 'font-weight' ||
          prop === 'text-indent' ||
          prop === 'margin-top' ||
          prop === 'margin-bottom'
        );
      });
    return safeDeclarations.length > 0
      ? ` style="${escapeHtmlAttr(safeDeclarations.join('; '))}"`
      : '';
  });

  // Preserva imagem raster referenciada dentro de capa SVG (<svg><image href="..."/></svg>) antes de remover <svg>
  html = html.replace(/<svg\b[^>]*>([\s\S]*?)<\/svg>/gi, (_full, inner) => {
    const imgMatch = String(inner || '').match(
      /<image\b[^>]*(?:xlink:href|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/i
    );
    const rawHref = String(imgMatch?.[1] || imgMatch?.[2] || '').trim();
    const compact = rawHref.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
    if (
      rawHref &&
      !compact.startsWith('javascript:') &&
      !compact.startsWith('data:text/') &&
      !/^(?:https?:|ftp:|file:|\/\/)/i.test(compact)
    ) {
      return `<img src="${escapeHtmlAttr(rawHref)}" alt="Capa" />`;
    }
    return '';
  });

  return html.trim();
}

export function extractPlainTextFromHtml(sanitizedHtml = '') {
  return decodeHtmlEntities(
    String(sanitizedHtml || '')
      .replace(/<(?:br|\/p|\/div|\/h[1-6]|\/li|\/blockquote)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function countWordsInText(text = '') {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

function parseOpfStructure(opfXml = '', opfPath = '') {
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const manifestById = new Map();
  const manifestItems = [];

  const itemRe = /<(?:[a-z0-9_-]+:)?item\b([^>]*)\/?>/gi;
  let itemMatch;
  while ((itemMatch = itemRe.exec(opfXml)) !== null) {
    const attrs = parseTagAttrs(itemMatch[1]);
    if (!attrs.id || !attrs.href) continue;
    const resolvedPath = resolveSafeZipPath(opfDir, attrs.href);
    const entry = {
      id: attrs.id,
      href: attrs.href,
      path: resolvedPath,
      mediaType: (attrs['media-type'] || '').toLowerCase(),
      properties: (attrs.properties || '').toLowerCase(),
    };
    manifestById.set(entry.id, entry);
    manifestItems.push(entry);
  }

  const spineTagMatch = opfXml.match(/<(?:[a-z0-9_-]+:)?spine\b([^>]*)>/i);
  const spineAttrs = spineTagMatch ? parseTagAttrs(spineTagMatch[1]) : {};
  const ncxId = spineAttrs.toc || '';

  const spine = [];
  const nonLinearSpine = [];
  let missingManifestRefs = 0;
  const itemrefRe = /<(?:[a-z0-9_-]+:)?itemref\b([^>]*)\/?>/gi;
  let refMatch;
  while ((refMatch = itemrefRe.exec(opfXml)) !== null) {
    const attrs = parseTagAttrs(refMatch[1]);
    if (!attrs.idref) continue;
    const manifestEntry = manifestById.get(attrs.idref);
    if (!manifestEntry || !manifestEntry.path) {
      missingManifestRefs += 1;
      continue;
    }
    const targetList = attrs.linear === 'no' ? nonLinearSpine : spine;
    targetList.push({
      index: targetList.length,
      id: manifestEntry.id,
      path: manifestEntry.path,
      href: manifestEntry.href,
      mediaType: manifestEntry.mediaType,
      linear: attrs.linear !== 'no',
    });
  }

  // Se todos os itens estavam marcados linear="no", utiliza-os em vez de falhar
  const resolvedSpine = spine.length > 0 ? spine : nonLinearSpine;
  resolvedSpine.forEach((entry, idx) => {
    entry.index = idx;
  });

  const navItem = manifestItems.find((it) => /\bnav\b/.test(it.properties)) || null;
  const ncxItem =
    (ncxId ? manifestById.get(ncxId) : null) ||
    manifestItems.find((it) => it.mediaType === 'application/x-dtbncx+xml') ||
    null;

  return {
    opfDir,
    manifestById,
    manifestItems,
    spine: resolvedSpine,
    missingManifestRefs,
    navPath: navItem?.path || '',
    ncxPath: ncxItem?.path || '',
  };
}

function parseNavXhtmlToc(navXml = '', navPath = '', spineByPath = new Map()) {
  const navDir = navPath.includes('/') ? navPath.slice(0, navPath.lastIndexOf('/')) : '';
  // Prioriza <nav epub:type="toc"> ou qualquer <nav>
  const tocNavMatch =
    navXml.match(/<nav\b[^>]*epub:type\s*=\s*(?:"[^"]*toc[^"]*"|'[^']*toc[^']*')[^>]*>([\s\S]*?)<\/nav>/i) ||
    navXml.match(/<nav\b[^>]*role\s*=\s*(?:"doc-toc"|'doc-toc')[^>]*>([\s\S]*?)<\/nav>/i) ||
    navXml.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/i);
  const scope = tocNavMatch ? tocNavMatch[1] : navXml;

  const toc = [];
  const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRe.exec(scope)) !== null) {
    const attrs = parseTagAttrs(m[1]);
    const label = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!label || !attrs.href) continue;

    const [rawFilePart, fragment = ''] = attrs.href.split('#');
    const resolved = resolveSafeZipPath(navDir, rawFilePart);
    const chapterIndex = spineByPath.get(resolved) ?? spineByPath.get(resolved.toLowerCase());
    if (chapterIndex !== undefined) {
      toc.push({
        id: `toc-${toc.length}`,
        label,
        chapterIndex,
        fragment,
      });
    }
  }
  return toc;
}

function parseNcxToc(ncxXml = '', ncxPath = '', spineByPath = new Map()) {
  const ncxDir = ncxPath.includes('/') ? ncxPath.slice(0, ncxPath.lastIndexOf('/')) : '';
  const toc = [];
  const pointRe =
    /<(?:[a-z0-9_-]+:)?navPoint\b[^>]*>[\s\S]*?<(?:[a-z0-9_-]+:)?text\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?text>[\s\S]*?<(?:[a-z0-9_-]+:)?content\b([^>]*)\/?>/gi;
  let m;
  while ((m = pointRe.exec(ncxXml)) !== null) {
    const label = decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const attrs = parseTagAttrs(m[2]);
    if (!label || !attrs.src) continue;

    const [rawFilePart, fragment = ''] = attrs.src.split('#');
    const resolved = resolveSafeZipPath(ncxDir, rawFilePart);
    const chapterIndex = spineByPath.get(resolved) ?? spineByPath.get(resolved.toLowerCase());
    if (chapterIndex !== undefined) {
      toc.push({
        id: `toc-${toc.length}`,
        label,
        chapterIndex,
        fragment,
      });
    }
  }
  return toc;
}

function getZipEntryInsensitive(zip, targetPath) {
  return findZipEntryRobust(zip, targetPath);
}

async function readZipEntryTextDecoded(entry) {
  if (!entry) return '';
  const bytes = await entry.async('uint8array');
  return decodeBytesWithDeclaredEncoding(bytes);
}

/**
 * Valida que ao menos um capitulo do spine renderiza texto nao vazio (ou imagem),
 * evitando abrir o livro em "tela em branco" silenciosa.
 */
export async function validateEpubHasReadableText(
  epubDoc,
  { startChapterIndex = 0, maxChecks = 6 } = {}
) {
  if (!epubDoc || !epubDoc.chapterCount || typeof epubDoc.loadChapter !== 'function') {
    return { hasContent: false, firstReadableChapterIndex: -1, checkedCount: 0 };
  }
  const total = epubDoc.chapterCount;
  const order = [];
  const safeStart = Math.max(0, Math.min(total - 1, Math.round(Number(startChapterIndex) || 0)));
  order.push(safeStart);
  for (let i = 0; i < total && order.length < Math.min(total, maxChecks); i += 1) {
    if (!order.includes(i)) order.push(i);
  }

  let checkedCount = 0;
  for (const chIdx of order) {
    checkedCount += 1;
    try {
      const ch = await epubDoc.loadChapter(chIdx);
      if (ch && !ch.chapterError) {
        const hasText = Boolean(ch.plainText && ch.plainText.trim().length > 0);
        const hasImage = /<img\b/i.test(ch.sanitizedHtml || '');
        if (hasText || hasImage) {
          return { hasContent: true, firstReadableChapterIndex: chIdx, checkedCount };
        }
      }
    } catch {
      // Continua testando os proximos capitulos
    }
  }

  return { hasContent: false, firstReadableChapterIndex: -1, checkedCount };
}

/**
 * Abre um EPUB local (Blob/Uint8Array/ArrayBuffer) via `jszip` sob demanda,
 * fornecendo capítulos sanitizados, sumário (TOC), pré-carga ociosa e busca interna.
 */
export async function openEpubDocument(blobOrBytes, options = {}) {
  let bytes;
  if (blobOrBytes instanceof Uint8Array) {
    bytes = blobOrBytes;
  } else if (blobOrBytes instanceof ArrayBuffer) {
    bytes = new Uint8Array(blobOrBytes);
  } else if (blobOrBytes && typeof blobOrBytes.arrayBuffer === 'function') {
    bytes = new Uint8Array(await blobOrBytes.arrayBuffer());
  } else {
    throw new Error('Conteúdo EPUB ausente ou inválido.');
  }

  const JSZip = await loadJsZip();
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('Não foi possível abrir o arquivo EPUB (ZIP corrompido).');
  }

  const safety = validateZipSafety(zip, options.securityLimits);
  if (!safety.ok) {
    throw new Error(safety.reasons[0] || 'Arquivo EPUB rejeitado por proteção de segurança.');
  }

  const containerEntry = getZipEntryInsensitive(zip, 'META-INF/container.xml');
  if (!containerEntry) {
    throw new Error('EPUB inválido: META-INF/container.xml não encontrado.');
  }

  const containerXml = await readZipEntryTextDecoded(containerEntry);
  const rootfileRe = /<(?:[a-z0-9_-]+:)?rootfile\b[^>]*full-path\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
  let opfPath = '';
  let opfEntry = null;
  let rfMatch;
  while ((rfMatch = rootfileRe.exec(containerXml)) !== null) {
    const candidate = resolveSafeZipPath('', rfMatch[1] || rfMatch[2] || '');
    const found = candidate ? getZipEntryInsensitive(zip, candidate) : null;
    if (found) {
      opfPath = candidate;
      opfEntry = found;
      break;
    }
  }
  if (!opfEntry) {
    const fallbackMatch = containerXml.match(/full-path\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    opfPath = resolveSafeZipPath('', fallbackMatch ? fallbackMatch[1] || fallbackMatch[2] : '');
    opfEntry = getZipEntryInsensitive(zip, opfPath);
  }
  if (!opfEntry) {
    throw new Error('EPUB inválido: arquivo OPF não encontrado no pacote.');
  }

  const opfXml = await readZipEntryTextDecoded(opfEntry);
  const meta = parseOpfMetadata(opfXml, opfPath);
  const structure = parseOpfStructure(opfXml, opfPath);

  if (structure.spine.length === 0) {
    throw new Error('Este EPUB não possui capítulos legíveis no spine.');
  }

  const spineByPath = new Map();
  structure.spine.forEach((ch) => {
    spineByPath.set(ch.path, ch.index);
    spineByPath.set(ch.path.toLowerCase(), ch.index);
    spineByPath.set(ch.path.normalize('NFC').toLowerCase(), ch.index);
  });

  // Extrai TOC (EPUB 3 nav -> EPUB 2 ncx -> fallback spine)
  let toc = [];
  if (structure.navPath) {
    const navEntry = getZipEntryInsensitive(zip, structure.navPath);
    if (navEntry) {
      try {
        const navXml = await readZipEntryTextDecoded(navEntry);
        toc = parseNavXhtmlToc(navXml, structure.navPath, spineByPath);
      } catch {
        toc = [];
      }
    }
  }
  if (toc.length === 0 && structure.ncxPath) {
    const ncxEntry = getZipEntryInsensitive(zip, structure.ncxPath);
    if (ncxEntry) {
      try {
        const ncxXml = await readZipEntryTextDecoded(ncxEntry);
        toc = parseNcxToc(ncxXml, structure.ncxPath, spineByPath);
      } catch {
        toc = [];
      }
    }
  }
  const hasNativeToc = toc.length > 0;
  if (toc.length === 0) {
    toc = structure.spine.map((ch, idx) => ({
      id: `toc-${idx}`,
      label: `Capítulo ${idx + 1}`,
      chapterIndex: idx,
      fragment: '',
    }));
  }

  const chapterTitleByIndex = new Map();
  for (const item of toc) {
    if (!chapterTitleByIndex.has(item.chapterIndex)) {
      chapterTitleByIndex.set(item.chapterIndex, item.label);
    }
  }

  const chapterCache = new Map();
  const chapterCharLengths = new Array(structure.spine.length).fill(2400);
  const chapterWordCounts = new Array(structure.spine.length).fill(400);

  // Calcula comprimentos aproximados iniciais pelo tamanho comprimido/bruto para barra de progresso realista
  structure.spine.forEach((ch, idx) => {
    const entry = getZipEntryInsensitive(zip, ch.path);
    const uncompressed = entry?._data?.uncompressedSize || 0;
    if (uncompressed > 0) {
      const approxChars = Math.max(200, Math.round(uncompressed * 0.55));
      chapterCharLengths[idx] = approxChars;
      chapterWordCounts[idx] = Math.max(40, Math.round(approxChars / 5.8));
    }
  });

  async function resolveInlineZipImages(sanitizedHtml, chapterPath) {
    const chapterDir = chapterPath.includes('/')
      ? chapterPath.slice(0, chapterPath.lastIndexOf('/'))
      : '';
    const imgMatches = Array.from(sanitizedHtml.matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/gi));
    if (imgMatches.length === 0) return sanitizedHtml;

    const replacements = new Map();
    for (const match of imgMatches) {
      const rawSrc = match[1];
      if (!rawSrc || rawSrc.startsWith('data:') || replacements.has(rawSrc)) continue;
      const zipPath = resolveSafeZipPath(chapterDir, rawSrc);
      const imgEntry = getZipEntryInsensitive(zip, zipPath);
      if (!imgEntry) {
        replacements.set(rawSrc, '');
        continue;
      }
      try {
        const imgBytes = await imgEntry.async('uint8array');
        const mime = guessMimeFromPath(zipPath);
        if (mime === 'image/svg+xml') {
          replacements.set(rawSrc, '');
        } else {
          replacements.set(rawSrc, `data:${mime};base64,${uint8ToBase64(imgBytes)}`);
        }
      } catch {
        replacements.set(rawSrc, '');
      }
    }

    return sanitizedHtml.replace(/(<img\b[^>]*\bsrc=")([^"]+)("[^>]*>)/gi, (full, pre, src, post) => {
      if (!replacements.has(src)) return full;
      const next = replacements.get(src);
      return next ? `${pre}${next}${post}` : '';
    });
  }

  const createdBlobUrls = new Set();

  async function loadChapter(chapterIndex) {
    const idx = Math.max(0, Math.min(structure.spine.length - 1, Math.round(Number(chapterIndex) || 0)));
    if (chapterCache.has(idx)) {
      return chapterCache.get(idx);
    }

    const spineItem = structure.spine[idx];
    const title = chapterTitleByIndex.get(idx) || `Capítulo ${idx + 1}`;
    try {
      const entry = getZipEntryInsensitive(zip, spineItem.path);
      if (!entry) {
        const placeholder = {
          chapterIndex: idx,
          path: spineItem.path,
          title,
          chapterError: true,
          chapterErrorMessage: 'Arquivo deste capítulo não foi encontrado no pacote EPUB.',
          sanitizedHtml:
            '<p>Não foi possível carregar este capítulo (arquivo ausente no pacote). Você pode avançar para o próximo capítulo normalmente.</p>',
          plainText: '',
          charLength: 1,
          wordCount: 0,
        };
        chapterCache.set(idx, placeholder);
        return placeholder;
      }

      const rawXhtml = await readZipEntryTextDecoded(entry);
      const sanitized = sanitizeEpubXhtml(rawXhtml);
      const htmlWithLocalImages = await resolveInlineZipImages(sanitized, spineItem.path);
      const plainText = extractPlainTextFromHtml(htmlWithLocalImages);
      const charLength = Math.max(1, plainText.length);
      const wordCount = countWordsInText(plainText);

      chapterCharLengths[idx] = charLength;
      chapterWordCounts[idx] = wordCount;

      const chapterObj = {
        chapterIndex: idx,
        path: spineItem.path,
        title,
        chapterError: false,
        sanitizedHtml: htmlWithLocalImages,
        plainText,
        charLength,
        wordCount,
      };
      chapterCache.set(idx, chapterObj);
      return chapterObj;
    } catch {
      // Falha isolada: um capitulo quebrado nunca derruba o resto do livro
      const placeholder = {
        chapterIndex: idx,
        path: spineItem.path,
        title,
        chapterError: true,
        chapterErrorMessage: 'Erro ao interpretar o conteúdo deste capítulo.',
        sanitizedHtml:
          '<p>Não foi possível exibir este capítulo devido a um erro de formatação interna. Continue lendo pelos demais capítulos pelo Sumário ou avançando a página.</p>',
        plainText: '',
        charLength: 1,
        wordCount: 0,
      };
      chapterCache.set(idx, placeholder);
      return placeholder;
    }
  }

  function preloadNextChapterIdle(currentChapterIndex) {
    const nextIdx = currentChapterIndex + 1;
    if (nextIdx >= structure.spine.length || chapterCache.has(nextIdx)) return () => {};

    const run = () => {
      loadChapter(nextIdx).catch(() => {});
    };

    if (typeof globalThis.requestIdleCallback === 'function') {
      const handle = globalThis.requestIdleCallback(run, { timeout: 2500 });
      return () => {
        if (typeof globalThis.cancelIdleCallback === 'function') {
          globalThis.cancelIdleCallback(handle);
        }
      };
    }

    const timer = setTimeout(run, 350);
    return () => clearTimeout(timer);
  }

  function normalizeForSearch(str = '') {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  /**
   * Busca sob demanda em todos os capítulos do EPUB, construindo índice por capítulo
   * progressivamente e retornando trechos com contexto e `charOffset` para salto direto.
   */
  async function searchBook(query, { signal = null, maxResults = 60 } = {}) {
    const rawQuery = String(query || '').trim();
    const normQuery = normalizeForSearch(rawQuery);
    if (normQuery.length < 2) return [];

    const results = [];

    for (let chIdx = 0; chIdx < structure.spine.length; chIdx += 1) {
      if (signal?.aborted) break;
      const chapter = await loadChapter(chIdx);
      if (signal?.aborted) break;

      const text = chapter.plainText;
      const normText = normalizeForSearch(text);
      let cursor = 0;

      while (cursor < normText.length && results.length < maxResults) {
        const hitIdx = normText.indexOf(normQuery, cursor);
        if (hitIdx === -1) break;

        const snippetStart = Math.max(0, hitIdx - 48);
        const snippetEnd = Math.min(text.length, hitIdx + rawQuery.length + 72);
        const prefix = snippetStart > 0 ? '…' : '';
        const suffix = snippetEnd < text.length ? '…' : '';
        const snippet = `${prefix}${text.slice(snippetStart, snippetEnd).replace(/\s+/g, ' ').trim()}${suffix}`;

        results.push({
          id: `sr-${chIdx}-${hitIdx}`,
          chapterIndex: chIdx,
          chapterTitle: chapter.title,
          charOffset: hitIdx,
          snippet,
          matchText: text.slice(hitIdx, hitIdx + rawQuery.length),
        });

        cursor = hitIdx + Math.max(1, normQuery.length);
      }

      if (results.length >= maxResults) break;
    }

    return results;
  }

  return {
    engineId: 'omniprism',
    hasNativeToc,
    title: meta.title || '',
    author: meta.author || '',
    language: meta.language || '',
    chapterCount: structure.spine.length,
    toc,
    getChapterTitle: (idx) => chapterTitleByIndex.get(idx) || `Capítulo ${idx + 1}`,
    getChapterCharLengths: () => chapterCharLengths.slice(),
    getChapterWordCounts: () => chapterWordCounts.slice(),
    missingManifestRefs: structure.missingManifestRefs || 0,
    loadChapter,
    preloadNextChapterIdle,
    searchBook,
    destroy() {
      for (const url of createdBlobUrls) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Silencioso
        }
      }
      createdBlobUrls.clear();
      chapterCache.clear();
    },
  };
}

function applyHighlightsToSanitizedHtml(sanitizedHtml = '', highlights = [], themeTokens = {}) {
  let markedHtml = String(sanitizedHtml || '');
  const activeHighlights = (Array.isArray(highlights) ? highlights : []).filter(
    (h) => h && h.text && h.text.length >= 4
  );
  for (const hl of activeHighlights.slice(0, 60)) {
    const escapedText = hl.text
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '\\s+');
    const styleKey = ['amber', 'sage', 'cobalt'].includes(hl.style) ? hl.style : 'amber';
    const bgFill = themeTokens?.highlights?.[styleKey] || '#f7e09c';
    try {
      const re = new RegExp(`(>[^<]*?)(${escapedText})([^<]*?<)`, 'i');
      markedHtml = markedHtml.replace(
        re,
        `$1<mark data-hl-id="${escapeHtmlAttr(hl.id)}" style="background:${bgFill};color:inherit;padding:0 2px;border-radius:3px;">$2</mark>$3`
      );
    } catch {
      // Ignora regex inválida
    }
  }
  return markedHtml;
}

/**
 * Monta o trecho `<section class="omniprism-chapter">` de um capítulo sanitizado
 * para inserção incremental (prepend/append) no modo de rolagem contínua real.
 */
export function buildContinuousChapterSectionMarkup({
  chapterIndex = 0,
  title = '',
  sanitizedHtml = '',
  charLength = 0,
  themeTokens = {},
  highlights = [],
} = {}) {
  const safeIdx = Math.max(0, Math.floor(Number(chapterIndex) || 0));
  const safeLen = Math.max(1, Math.floor(Number(charLength) || 1));
  const markedHtml = applyHighlightsToSanitizedHtml(sanitizedHtml, highlights, themeTokens);
  const safeTitleAttr = escapeHtmlAttr(title || `Capítulo ${safeIdx + 1}`);
  return `<section class="omniprism-chapter" data-chapter-index="${safeIdx}" data-char-length="${safeLen}" data-chapter-title="${safeTitleAttr}">${markedHtml || '<p>Capítulo sem texto visível.</p>'}</section>`;
}

/**
 * Monta o HTML completo (`srcDoc`) do capítulo sanitizado para o iframe sandboxed
 * (sem `allow-scripts`), aplicando tokens de tema diretamente no fundo/texto (sem overlay)
 * e bloqueando toda requisição remota via CSP interna.
 */
export function buildSandboxedChapterSrcDoc({
  sanitizedHtml = '',
  themeTokens,
  fontCssStack = 'Georgia, serif',
  fontSize = 18,
  lineHeight = 1.5,
  marginPx = 28,
  textAlign = 'left',
  hyphenation = true,
  readingMode = 'swipe',
  viewportWidth = 390,
  viewportHeight = 640,
  extraFontFaceCss = '',
  highlights = [],
  chapterIndex = 0,
  chapterTitle = '',
  chapterCharLength = 0,
} = {}) {
  const safeWidth = Math.max(200, Math.floor(Number(viewportWidth) || 390));
  const safeHeight = Math.max(260, Math.floor(Number(viewportHeight) || 640));
  const safeMargin = Math.max(12, Math.round(Number(marginPx) || 28));
  const safeAlign = textAlign === 'justify' ? 'justify' : 'left';
  const safeHyphens = hyphenation === false ? 'none' : 'auto';
  const isPaginated = readingMode === 'swipe';
  const colLayout = computeColumnLayout({
    viewportWidth: safeWidth,
    paddingX: safeMargin,
  });

  const markedHtml = applyHighlightsToSanitizedHtml(sanitizedHtml, highlights, themeTokens);

  const maxImgH = Math.max(220, safeHeight - 80);

  const paginatedCss = isPaginated
    ? `
      :root {
        --reader-vp-w: ${colLayout.viewportWidth}px;
        --reader-vp-h: ${safeHeight}px;
        --reader-pad-x: ${colLayout.paddingX}px;
        --reader-col-w: ${colLayout.columnWidth}px;
        --reader-col-gap: ${colLayout.columnGap}px;
        --reader-img-max-h: ${maxImgH}px;
      }
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        box-sizing: border-box;
        overflow: hidden;
        background: ${themeTokens.background};
        color: ${themeTokens.text};
      }
      #omniprism-reader-viewport {
        position: relative;
        width: 100%;
        height: 100%;
        box-sizing: border-box;
        overflow: hidden;
        touch-action: pan-y pinch-zoom;
      }
      #omniprism-reader-track {
        position: relative;
        min-width: 100%;
        height: 100%;
        box-sizing: border-box;
      }
      #omniprism-reader-flow {
        box-sizing: border-box;
        width: var(--reader-vp-w, ${colLayout.viewportWidth}px);
        height: var(--reader-vp-h, ${safeHeight}px);
        padding: 28px var(--reader-pad-x, ${colLayout.paddingX}px) 36px var(--reader-pad-x, ${colLayout.paddingX}px);
        column-width: var(--reader-col-w, ${colLayout.columnWidth}px);
        column-gap: var(--reader-col-gap, ${colLayout.columnGap}px);
        column-fill: auto;
        will-change: transform, opacity;
        user-select: text;
        -webkit-user-select: text;
      }
    `
    : `
      :root {
        --reader-pad-x: ${colLayout.paddingX}px;
        --reader-img-max-h: ${maxImgH}px;
      }
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        min-height: 100%;
        box-sizing: border-box;
        background: ${themeTokens.background};
        color: ${themeTokens.text};
        overflow-x: hidden;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
      }
      #omniprism-reader-viewport {
        width: 100%;
        min-height: 100%;
        box-sizing: border-box;
      }
      #omniprism-reader-flow {
        box-sizing: border-box;
        max-width: min(68ch, 680px);
        margin: 0 auto;
        padding: 32px var(--reader-pad-x, ${colLayout.paddingX}px) 88px var(--reader-pad-x, ${colLayout.paddingX}px);
        user-select: text;
        -webkit-user-select: text;
      }
      .omniprism-chapter + .omniprism-chapter {
        margin-top: 2.5rem;
        padding-top: 2rem;
        border-top: 1px solid ${themeTokens.border || 'currentColor'};
      }
    `;

  const continuousInitialSection = buildContinuousChapterSectionMarkup({
    chapterIndex,
    title: chapterTitle,
    sanitizedHtml,
    charLength: chapterCharLength || sanitizedHtml.length || 1,
    themeTokens,
    highlights,
  });

  const bodyMarkup = isPaginated
    ? `<div id="omniprism-reader-viewport"><div id="omniprism-reader-track"><article id="omniprism-reader-flow">${markedHtml || '<p>Capítulo sem texto visível.</p>'}</article></div></div>`
    : `<div id="omniprism-reader-viewport"><article id="omniprism-reader-flow">${continuousInitialSection}</article></div>`;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src 'self' data: blob:;" />
<style>
${extraFontFaceCss}
${paginatedCss}
#omniprism-reader-flow {
  font-family: ${fontCssStack};
  font-size: ${fontSize}px;
  line-height: ${lineHeight};
  color: ${themeTokens.text};
  word-wrap: break-word;
  overflow-wrap: break-word;
  hyphens: ${safeHyphens};
  -webkit-hyphens: ${safeHyphens};
  text-rendering: optimizeLegibility;
}
#omniprism-reader-flow * {
  max-width: 100%;
  box-sizing: border-box;
}
#omniprism-reader-flow pre,
#omniprism-reader-flow code {
  white-space: pre-wrap;
  word-break: break-word;
}
#omniprism-reader-flow p {
  margin: 0 0 0.9em 0;
  text-align: ${safeAlign};
}
#omniprism-reader-flow h1,
#omniprism-reader-flow h2,
#omniprism-reader-flow h3,
#omniprism-reader-flow h4 {
  color: ${themeTokens.text};
  line-height: 1.25;
  margin: 1.1em 0 0.55em 0;
  break-after: avoid;
}
#omniprism-reader-flow blockquote {
  margin: 0.9em 0;
  padding-left: 1em;
  border-left: 2px solid ${themeTokens.accent};
  color: ${themeTokens.muted};
}
#omniprism-reader-flow img {
  max-width: 100%;
  max-height: var(--reader-img-max-h, ${maxImgH}px);
  height: auto;
  display: block;
  margin: 0.9em auto;
  object-fit: contain;
  break-inside: avoid;
}
#omniprism-reader-flow figure {
  margin: 0.9em 0;
  break-inside: avoid;
}
#omniprism-reader-flow a {
  color: ${themeTokens.accent};
  text-decoration: underline;
  text-underline-offset: 2px;
}
::selection {
  background: ${themeTokens.highlights?.amber || '#f7e09c'};
  color: ${themeTokens.text};
}
@media (prefers-reduced-motion: reduce) {
  #omniprism-reader-flow,
  #omniprism-reader-track {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}
</style>
</head>
<body>
${bodyMarkup}
</body>
</html>`;
}
