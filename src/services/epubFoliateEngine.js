/**
 * Motor alternativo compatível de leitura EPUB baseado em `foliate-js` (OmniPrism v2.7.4 — Fase 5B.1).
 *
 * Carregado EXCLUSIVAMENTE via `import()` dinâmico quando selecionado pelo usuário
 * ou no fallback automático. Mantém exatamente as mesmas garantias de segurança do
 * motor padrão:
 * - Todo XHTML passa por `sanitizeEpubXhtml` (zero scripts, handlers `on*`, `javascript:`,
 *   `<iframe>`, `<object>` ou URLs remotas).
 * - Renderizado pelo leitor no mesmo `iframe sandbox="allow-same-origin"` sem `allow-scripts`
 *   e com CSP interna bloqueando 100% das requisições remotas.
 * - Gera e interpreta localizadores EPUB CFI reais via `foliate-js/epubcfi.js`.
 */

import { EPUB_ENGINE_FOLIATE } from '../lib/readerEngineRegistry.js';
import { resolveSafeZipPath } from './bookImporter.js';
import {
  decodeBytesWithDeclaredEncoding,
  findZipEntryRobust,
  validateZipSafety,
} from './epubInspector.js';
import {
  countWordsInText,
  extractPlainTextFromHtml,
  openEpubDocument as openFallbackEpubDocument,
  sanitizeEpubXhtml,
} from './epubEngine.js';

let cachedJsZip = null;
let cachedFoliateCfi = null;
let cachedFoliateEpubMod = null;

async function loadJsZip() {
  if (!cachedJsZip) {
    const mod = await import('jszip');
    cachedJsZip = mod.default || mod;
  }
  return cachedJsZip;
}

async function loadFoliateCfi() {
  if (!cachedFoliateCfi) {
    cachedFoliateCfi = await import('foliate-js/epubcfi.js');
  }
  return cachedFoliateCfi;
}

async function loadFoliateEpubClass() {
  if (!cachedFoliateEpubMod) {
    cachedFoliateEpubMod = await import('foliate-js/epub.js');
  }
  return cachedFoliateEpubMod.EPUB;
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

function guessMimeFromPath(filePath = '') {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

function getZipEntryInsensitive(zip, targetPath) {
  return findZipEntryRobust(zip, targetPath);
}

async function computeSha1Bytes(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle?.digest) {
    const digest = await globalThis.crypto.subtle.digest('SHA-1', bytes);
    return new Uint8Array(digest);
  }
  return new Uint8Array(20);
}

/**
 * Gera um EPUB CFI válido usando `foliate-js/epubcfi.js` (`joinIndir`).
 */
export async function buildFoliateCfi(chapterIndex = 0, charOffset = 0, sectionCfiBase = null) {
  const CFI = await loadFoliateCfi();
  const safeIdx = Math.max(0, Math.round(Number(chapterIndex) || 0));
  const safeOffset = Math.max(0, Math.round(Number(charOffset) || 0));
  const spinePart = sectionCfiBase || `/6/${(safeIdx + 1) * 2}`;
  const innerPart = `/4/2:${safeOffset}`;
  return CFI.joinIndir(spinePart, innerPart);
}

/**
 * Interpreta um EPUB CFI usando `foliate-js/epubcfi.js` (`parse`) devolvendo
 * `{ chapterIndex, charOffset }` aproximados quando aplicável.
 */
export async function parseFoliateCfi(cfiString = '') {
  const CFI = await loadFoliateCfi();
  const clean = String(cfiString || '').trim();
  if (!clean || !CFI.isCFI.test(clean)) {
    return null;
  }
  try {
    const parsed = CFI.parse(clean);
    const steps = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.parent)
        ? parsed.parent
        : [];
    const spineStep = Array.isArray(steps[0]) ? steps[0] : [];
    const innerStep = Array.isArray(steps[1]) ? steps[1] : [];

    // Passo padrão EPUB spine: /6/<(chapterIndex + 1) * 2>
    const spineNode = spineStep[1] || spineStep[0] || null;
    const rawIndex = Number(spineNode?.index);
    const chapterIndex =
      Number.isFinite(rawIndex) && rawIndex >= 2 ? Math.max(0, Math.floor(rawIndex / 2) - 1) : 0;

    const lastInner = innerStep[innerStep.length - 1] || null;
    const charOffset =
      lastInner && Number.isFinite(Number(lastInner.offset))
        ? Math.max(0, Math.round(Number(lastInner.offset)))
        : 0;

    return { chapterIndex, charOffset, validCfi: true };
  } catch {
    return null;
  }
}

function flattenFoliateToc(items = [], resolveHrefFn, depth = 0, out = []) {
  for (const item of Array.isArray(items) ? items : []) {
    if (!item) continue;
    const label = String(item.label || '').trim();
    if (label && item.href) {
      const resolved = resolveHrefFn(item.href);
      if (resolved && Number.isInteger(resolved.index) && resolved.index >= 0) {
        const [, fragment = ''] = String(item.href).split('#');
        out.push({
          id: `ftoc-${out.length}`,
          label: depth > 0 ? `${'— '.repeat(Math.min(2, depth))}${label}` : label,
          chapterIndex: resolved.index,
          fragment,
          depth,
        });
      }
    }
    if (Array.isArray(item.subitems) && item.subitems.length > 0) {
      flattenFoliateToc(item.subitems, resolveHrefFn, depth + 1, out);
    }
  }
  return out;
}

function extractTitleString(rawTitle) {
  if (!rawTitle) return '';
  if (typeof rawTitle === 'string') return rawTitle.trim();
  if (typeof rawTitle === 'object') {
    const vals = Object.values(rawTitle).filter((v) => typeof v === 'string' && v.trim());
    return vals[0]?.trim() || '';
  }
  return '';
}

function extractAuthorString(rawAuthor) {
  if (!rawAuthor) return '';
  if (typeof rawAuthor === 'string') return rawAuthor.trim();
  if (Array.isArray(rawAuthor)) {
    return rawAuthor
      .map((a) => (typeof a === 'string' ? a : extractTitleString(a?.name || a)))
      .filter(Boolean)
      .join(', ');
  }
  if (typeof rawAuthor === 'object') {
    return extractTitleString(rawAuthor.name || rawAuthor);
  }
  return '';
}

/**
 * Abre um EPUB usando `foliate-js` (`EPUB` + `epubcfi.js`) sob demanda,
 * com sanitização estrita de XHTML e resolução local de imagens sem rede.
 */
export async function openFoliateEpubDocument(blobOrBytes) {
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

  const CFI = await loadFoliateCfi();

  // Em ambiente Node sem DOMParser (testes unitários), delega o parse de ZIP/XML ao núcleo seguro
  // mantendo geração/resolução real de CFI via `foliate-js/epubcfi.js` e a mesma sanitização estrita.
  if (typeof DOMParser === 'undefined') {
    const fallbackDoc = await openFallbackEpubDocument(bytes);
    return {
      ...fallbackDoc,
      engineId: EPUB_ENGINE_FOLIATE,
      usesFoliateCfi: true,
      hasNativeToc: fallbackDoc.toc.some((t) => !/^Capítulo \d+$/.test(t.label)),
      buildCfi: (chIdx, offset) => buildFoliateCfi(chIdx, offset),
      resolveCfi: (cfiStr) => parseFoliateCfi(cfiStr),
      destroy() {},
    };
  }

  const [JSZip, EPUB] = await Promise.all([loadJsZip(), loadFoliateEpubClass()]);
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('Não foi possível abrir o arquivo EPUB no motor compatível (ZIP corrompido).');
  }

  const safety = validateZipSafety(zip);
  if (!safety.ok) {
    throw new Error(safety.reasons[0] || 'Arquivo EPUB rejeitado por proteção de segurança.');
  }

  const loader = {
    async loadText(uri) {
      const entry = getZipEntryInsensitive(zip, uri);
      if (!entry) return null;
      const entryBytes = await entry.async('uint8array');
      return decodeBytesWithDeclaredEncoding(entryBytes);
    },
    async loadBlob(uri) {
      const entry = getZipEntryInsensitive(zip, uri);
      return entry ? entry.async('blob') : null;
    },
    getSize(uri) {
      const entry = getZipEntryInsensitive(zip, uri);
      return entry?._data?.uncompressedSize || 0;
    },
    sha1: computeSha1Bytes,
  };

  const foliateBook = new EPUB(loader);
  await foliateBook.init();

  const allValidSections = (Array.isArray(foliateBook.sections) ? foliateBook.sections : []).filter(
    (sec) => sec && sec.id
  );
  const onlyLinear = allValidSections.filter((sec) => sec.linear !== 'no');
  const linearSections = onlyLinear.length > 0 ? onlyLinear : allValidSections;
  if (linearSections.length === 0) {
    foliateBook.destroy?.();
    throw new Error('O motor compatível (foliate-js) não encontrou capítulos legíveis neste EPUB.');
  }

  // Mapeia índice de seção original do foliate para índice filtrado de linearSections
  const linearIndexByHref = new Map();
  linearSections.forEach((sec, idx) => {
    linearIndexByHref.set(sec.id, idx);
    linearIndexByHref.set(sec.id.toLowerCase(), idx);
  });

  const resolveLinearHref = (href) => {
    const res = foliateBook.resolveHref?.(href);
    if (res && foliateBook.sections?.[res.index]) {
      const targetId = foliateBook.sections[res.index].id;
      const mapped = linearIndexByHref.get(targetId) ?? linearIndexByHref.get(targetId.toLowerCase());
      if (mapped !== undefined) return { index: mapped };
    }
    const [pathOnly] = String(href || '').split('#');
    const clean = resolveSafeZipPath('', pathOnly);
    const direct = linearIndexByHref.get(clean) ?? linearIndexByHref.get(clean.toLowerCase());
    return direct !== undefined ? { index: direct } : null;
  };

  let toc = flattenFoliateToc(foliateBook.toc || [], resolveLinearHref);
  const hasNativeToc = toc.length > 0;
  if (toc.length === 0) {
    toc = linearSections.map((_sec, idx) => ({
      id: `ftoc-${idx}`,
      label: `Capítulo ${idx + 1}`,
      chapterIndex: idx,
      fragment: '',
      depth: 0,
    }));
  }

  const chapterTitleByIndex = new Map();
  for (const item of toc) {
    if (!chapterTitleByIndex.has(item.chapterIndex)) {
      chapterTitleByIndex.set(item.chapterIndex, item.label);
    }
  }

  const chapterCache = new Map();
  const chapterCharLengths = linearSections.map((sec) => {
    const sz = Number(sec.size) || 0;
    return sz > 0 ? Math.max(200, Math.round(sz * 0.55)) : 2400;
  });
  const chapterWordCounts = chapterCharLengths.map((c) => Math.max(40, Math.round(c / 5.8)));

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
        replacements.set(rawSrc, `data:${mime};base64,${uint8ToBase64(imgBytes)}`);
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

  async function loadChapter(chapterIndex) {
    const idx = Math.max(
      0,
      Math.min(linearSections.length - 1, Math.round(Number(chapterIndex) || 0))
    );
    if (chapterCache.has(idx)) {
      return chapterCache.get(idx);
    }

    const section = linearSections[idx];
    const title = chapterTitleByIndex.get(idx) || `Capítulo ${idx + 1}`;
    try {
      const rawXhtml = (await loader.loadText(section.id)) || '';
      const sanitized = sanitizeEpubXhtml(rawXhtml);
      const htmlWithLocalImages = await resolveInlineZipImages(sanitized, section.id);
      const plainText = extractPlainTextFromHtml(htmlWithLocalImages);
      const charLength = Math.max(1, plainText.length);
      const wordCount = countWordsInText(plainText);

      chapterCharLengths[idx] = charLength;
      chapterWordCounts[idx] = wordCount;

      const chapterObj = {
        chapterIndex: idx,
        path: section.id,
        cfiBase: section.cfi || `/6/${(idx + 1) * 2}`,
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
      const placeholder = {
        chapterIndex: idx,
        path: section.id,
        cfiBase: section.cfi || `/6/${(idx + 1) * 2}`,
        title,
        chapterError: true,
        chapterErrorMessage: 'Erro ao carregar este capítulo no motor compatível.',
        sanitizedHtml:
          '<p>Não foi possível exibir este capítulo devido a um erro interno no arquivo. Você pode avançar para os demais capítulos normalmente.</p>',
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
    if (nextIdx >= linearSections.length || chapterCache.has(nextIdx)) return () => {};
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

  async function searchBook(query, { signal = null, maxResults = 60 } = {}) {
    const rawQuery = String(query || '').trim();
    const normQuery = normalizeForSearch(rawQuery);
    if (normQuery.length < 2) return [];

    const results = [];
    for (let chIdx = 0; chIdx < linearSections.length; chIdx += 1) {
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
        const snippet = `${snippetStart > 0 ? '…' : ''}${text
          .slice(snippetStart, snippetEnd)
          .replace(/\s+/g, ' ')
          .trim()}${snippetEnd < text.length ? '…' : ''}`;

        results.push({
          id: `fsr-${chIdx}-${hitIdx}`,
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

  const languageVal = Array.isArray(foliateBook.metadata?.language)
    ? foliateBook.metadata.language[0] || ''
    : String(foliateBook.metadata?.language || '');

  return {
    engineId: EPUB_ENGINE_FOLIATE,
    usesFoliateCfi: true,
    hasNativeToc,
    title: extractTitleString(foliateBook.metadata?.title),
    author: extractAuthorString(foliateBook.metadata?.author),
    language: languageVal,
    chapterCount: linearSections.length,
    toc,
    getChapterTitle: (idx) => chapterTitleByIndex.get(idx) || `Capítulo ${idx + 1}`,
    getChapterCharLengths: () => chapterCharLengths.slice(),
    getChapterWordCounts: () => chapterWordCounts.slice(),
    loadChapter,
    preloadNextChapterIdle,
    searchBook,
    async buildCfi(chIdx, offset) {
      const sec = linearSections[Math.max(0, Math.min(linearSections.length - 1, chIdx))];
      const base = sec?.cfi || `/6/${(chIdx + 1) * 2}`;
      return CFI.joinIndir(base, `/4/2:${Math.max(0, Math.round(Number(offset) || 0))}`);
    },
    async resolveCfi(cfiStr) {
      if (typeof foliateBook.resolveCFI === 'function') {
        try {
          const resolved = foliateBook.resolveCFI(cfiStr);
          if (resolved && Number.isInteger(resolved.index)) {
            const sec = foliateBook.sections?.[resolved.index];
            const mapped =
              sec?.id
                ? (linearIndexByHref.get(sec.id) ?? linearIndexByHref.get(sec.id.toLowerCase()))
                : resolved.index;
            const parsed = await parseFoliateCfi(cfiStr);
            return {
              chapterIndex: mapped !== undefined ? mapped : Math.max(0, resolved.index),
              charOffset: parsed?.charOffset || 0,
              validCfi: true,
            };
          }
        } catch {
          // Fallback para parse estrutural abaixo
        }
      }
      return parseFoliateCfi(cfiStr);
    },
    destroy() {
      try {
        foliateBook.destroy?.();
      } catch {
        // Silencioso
      }
    },
  };
}
