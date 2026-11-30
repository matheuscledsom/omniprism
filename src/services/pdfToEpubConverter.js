/**
 * Conversor local de PDF para EPUB 3 (OmniPrism v2.7.4 — Fase 5C).
 *
 * - Carrega `pdfjs-dist` e `jszip` EXCLUSIVAMENTE via `import()` dinâmico.
 * - Extração página a página com progresso real, cancelamento via `AbortController`
 *   e cessão periódica da thread principal para não congelar a interface.
 * - Agrupa linhas em parágrafos por distância vertical, deshifeniza quebras de linha
 *   e remove cabeçalhos, rodapés e números de página repetidos (> 50% das páginas).
 * - Detecta capítulos por: (1) outline nativo do PDF (`getOutline`), (2) heurística de
 *   tamanho de fonte > 1,2× mediana + espaçamento, ou (3) blocos "Parte N".
 * - Detecta PDFs escaneados (baixa média de texto por página) e recusa gerar EPUB vazio.
 * - Todo XHTML gerado passa por escape XML estrito, sanitização (`sanitizeEpubXhtml`)
 *   e validação automática (`validateEpubArchive`).
 */

import { cleanFileTitle } from './bookImporter.js';
import { createUuid } from './codiceDatabase.js';
import { sanitizeEpubXhtml } from './epubEngine.js';
import { validateEpubArchive } from './epubValidator.js';

export const SCANNED_PDF_MIN_AVG_CHARS_PER_PAGE = 25;
export const DEFAULT_FALLBACK_PAGES_PER_PART = 20;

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

function yieldToMainThread() {
  return new Promise((resolve) => {
    if (typeof setTimeout === 'function') {
      setTimeout(resolve, 0);
    } else {
      Promise.resolve().then(resolve);
    }
  });
}

/**
 * Remove caracteres de controle proibidos em XML 1.0 e escapa `&`, `<`, `>`, `"`, `'`.
 */
export function escapeXmlText(raw = '') {
  return String(raw || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function computeMedian(values = []) {
  const valid = values
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  if (valid.length === 0) return 12;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 0 ? (valid[mid - 1] + valid[mid]) / 2 : valid[mid];
}

function normalizeBandKey(text = '') {
  return String(text || '')
    .normalize('NFC')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isStandalonePageNumber(text = '') {
  const clean = String(text || '').trim();
  return /^(?:[-–—·•|]\s*)?(?:p(?:ág|ag|age)?\.?\s*)?(?:\d{1,5}|[ivxlcdm]{1,7})(?:\s*[-–—·•|])?$/i.test(
    clean
  );
}

/**
 * Converte `textContent.items` do pdfjs-dist em linhas ordenadas de cima para baixo.
 */
export function extractPageLinesFromTextItems(items = [], pageHeight = 842) {
  const safeHeight = Math.max(100, Number(pageHeight) || 842);
  const rawTokens = [];

  for (const item of Array.isArray(items) ? items : []) {
    const str = String(item?.str ?? '');
    if (!str.trim()) continue;
    const tr = Array.isArray(item.transform) ? item.transform : [12, 0, 0, 12, 0, 0];
    const fontSize = Math.max(
      4,
      Math.hypot(Number(tr[0]) || 0, Number(tr[1]) || 0) ||
        Math.abs(Number(item.height) || Number(tr[3]) || 12)
    );
    const x = Number(tr[4]) || 0;
    const y = Number(tr[5]) || 0;
    const width = Math.max(0, Number(item.width) || 0);
    rawTokens.push({ str, x, y, width, fontSize });
  }

  if (rawTokens.length === 0) return [];

  // Ordena por Y decrescente (topo -> base no sistema PDF) e X crescente
  rawTokens.sort((a, b) => {
    const dy = b.y - a.y;
    const tol = Math.max(2.5, Math.min(a.fontSize, b.fontSize) * 0.42);
    if (Math.abs(dy) > tol) return dy;
    return a.x - b.x;
  });

  const lines = [];
  for (const token of rawTokens) {
    const lastLine = lines[lines.length - 1];
    const tol = lastLine
      ? Math.max(2.5, Math.min(lastLine.fontSize, token.fontSize) * 0.48)
      : 3;

    if (lastLine && Math.abs(lastLine.y - token.y) <= tol) {
      lastLine.tokens.push(token);
      lastLine.fontSize = Math.max(lastLine.fontSize, token.fontSize);
    } else {
      lines.push({
        y: token.y,
        yNorm: Math.max(0, Math.min(1, 1 - token.y / safeHeight)), // 0 = topo, 1 = base
        fontSize: token.fontSize,
        tokens: [token],
      });
    }
  }

  return lines
    .map((line) => {
      line.tokens.sort((a, b) => a.x - b.x);
      let text = '';
      for (let i = 0; i < line.tokens.length; i += 1) {
        const cur = line.tokens[i];
        const prev = i > 0 ? line.tokens[i - 1] : null;
        if (prev) {
          const gap = cur.x - (prev.x + prev.width);
          const needsSpace =
            gap > cur.fontSize * 0.16 &&
            !text.endsWith(' ') &&
            !cur.str.startsWith(' ');
          if (needsSpace) text += ' ';
        }
        text += cur.str;
      }
      const clean = text.replace(/\s+/g, ' ').trim();
      return {
        text: clean,
        y: line.y,
        yNorm: line.yNorm,
        fontSize: Number(line.fontSize.toFixed(2)),
      };
    })
    .filter((l) => l.text.length > 0);
}

/**
 * Identifica linhas de cabeçalho, rodapé e números de página que se repetem na mesma
 * faixa vertical (topo <= 15% ou base >= 85%) em mais de 50% das páginas.
 */
export function removeRepeatingHeadersAndFooters(pagesLines = []) {
  const totalPages = Array.isArray(pagesLines) ? pagesLines.length : 0;
  if (totalPages === 0) {
    return { cleanedPages: [], removedCount: 0 };
  }

  const bandCounts = new Map();
  const pageSeenBands = pagesLines.map((lines) => {
    const seen = new Set();
    for (const line of lines) {
      const zone = line.yNorm <= 0.16 ? 'top' : line.yNorm >= 0.84 ? 'bottom' : '';
      if (!zone) continue;
      const bandBucket = Math.round(line.yNorm * 20);
      const key = `${zone}:${bandBucket}:${normalizeBandKey(line.text)}`;
      if (!seen.has(key)) {
        seen.add(key);
        bandCounts.set(key, (bandCounts.get(key) || 0) + 1);
      }
    }
    return seen;
  });

  // Limite estrito > 50% das páginas (com mínimo de 2 páginas para evitar falsos positivos em 1 página)
  const threshold = totalPages >= 2 ? totalPages * 0.5 : Infinity;
  const repeatingKeys = new Set();
  for (const [key, count] of bandCounts.entries()) {
    if (count > threshold) {
      repeatingKeys.add(key);
    }
  }

  let removedCount = 0;
  const cleanedPages = pagesLines.map((lines, pageIdx) => {
    const keep = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const zone = line.yNorm <= 0.16 ? 'top' : line.yNorm >= 0.84 ? 'bottom' : '';
      const isEdgeLine = i === 0 || i === lines.length - 1;
      let shouldRemove = false;

      if (zone) {
        const bandBucket = Math.round(line.yNorm * 20);
        const key = `${zone}:${bandBucket}:${normalizeBandKey(line.text)}`;
        if (repeatingKeys.has(key) && pageSeenBands[pageIdx].has(key)) {
          shouldRemove = true;
        } else if (isEdgeLine && isStandalonePageNumber(line.text) && totalPages >= 2) {
          shouldRemove = true;
        }
      }

      if (shouldRemove) {
        removedCount += 1;
      } else {
        keep.push(line);
      }
    }
    return keep;
  });

  return { cleanedPages, removedCount };
}

/**
 * Une palavra hifenizada no fim de uma linha com o início da próxima linha.
 */
export function joinDeHyphenatedLines(prevText = '', nextText = '') {
  const prev = String(prevText || '').trimEnd();
  const next = String(nextText || '').trimStart();
  if (!prev) return next;
  if (!next) return prev;

  // Caso clássico: termina com letra + hífen (`-` ou soft hyphen `\u00AD`) e próxima começa com letra minúscula
  if (/[A-Za-zÀ-ÖØ-öø-ÿ][-\u00AD]$/.test(prev) && /^[a-zà-öø-ÿ]/.test(next)) {
    return `${prev.slice(0, -1)}${next}`;
  }
  return `${prev} ${next}`;
}

/**
 * Agrupa linhas de uma página em blocos (`heading` ou `paragraph`) usando distância vertical
 * e tamanho de fonte relativo à mediana do documento.
 */
export function reconstructBlocksFromPageLines(
  lines = [],
  { medianFontSize = 12, medianLineGap = 15 } = {}
) {
  if (!Array.isArray(lines) || lines.length === 0) return [];

  const safeFont = Math.max(6, Number(medianFontSize) || 12);
  const safeGap = Math.max(safeFont * 1.1, Number(medianLineGap) || safeFont * 1.35);
  const blocks = [];
  let currentPara = null;

  const flushParagraph = () => {
    if (currentPara && currentPara.text.trim()) {
      blocks.push({
        type: 'paragraph',
        text: currentPara.text.replace(/\s+/g, ' ').trim(),
        fontSize: currentPara.fontSize,
      });
    }
    currentPara = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prev = i > 0 ? lines[i - 1] : null;
    const next = i + 1 < lines.length ? lines[i + 1] : null;

    const gapBefore = prev ? Math.abs(prev.y - line.y) : safeGap * 1.5;
    const gapAfter = next ? Math.abs(line.y - next.y) : safeGap * 1.5;

    const isHeadingByFont =
      line.fontSize > safeFont * 1.2 &&
      line.text.length >= 2 &&
      line.text.length <= 140 &&
      (i === 0 || gapBefore >= safeGap * 1.15 || gapAfter >= safeGap * 1.15);

    if (isHeadingByFont) {
      flushParagraph();
      // Se o bloco anterior também for heading de tamanho similar imediatamente colado, concatena
      const lastBlock = blocks[blocks.length - 1];
      if (
        lastBlock &&
        lastBlock.type === 'heading' &&
        Math.abs(lastBlock.fontSize - line.fontSize) <= 1.5 &&
        gapBefore <= line.fontSize * 1.65 &&
        lastBlock.text.length + line.text.length < 140
      ) {
        lastBlock.text = `${lastBlock.text} ${line.text}`.replace(/\s+/g, ' ').trim();
      } else {
        blocks.push({
          type: 'heading',
          text: line.text,
          fontSize: line.fontSize,
        });
      }
      continue;
    }

    const startsNewParagraph =
      !currentPara ||
      gapBefore > safeGap * 1.42 ||
      (/[.!?:"”»]$/.test(currentPara.text) &&
        gapBefore > safeGap * 1.18 &&
        /^[A-ZÀ-ÖØ-Þ0-9“"«—–-]/.test(line.text));

    if (startsNewParagraph) {
      flushParagraph();
      currentPara = { text: line.text, fontSize: line.fontSize };
    } else {
      currentPara.text = joinDeHyphenatedLines(currentPara.text, line.text);
    }
  }

  flushParagraph();
  return blocks;
}

/**
 * Resolve capítulos a partir de:
 * 1) outline do PDF (`[{ title, pageIndex }]`),
 * 2) heurística de headings (> 1,2× mediana + espaçamento),
 * 3) blocos automáticos "Parte N".
 */
export function buildChaptersFromPages(
  pagesBlocks = [],
  { outlineEntries = [], fallbackPagesPerPart = DEFAULT_FALLBACK_PAGES_PER_PART } = {}
) {
  const totalPages = Array.isArray(pagesBlocks) ? pagesBlocks.length : 0;
  if (totalPages === 0) return [];

  // 1. Prioridade máxima: outline do PDF
  const cleanOutline = (Array.isArray(outlineEntries) ? outlineEntries : [])
    .filter((o) => Number.isInteger(o?.pageIndex) && o.pageIndex >= 0 && o.pageIndex < totalPages)
    .sort((a, b) => a.pageIndex - b.pageIndex);

  const dedupedOutline = [];
  for (const entry of cleanOutline) {
    const prev = dedupedOutline[dedupedOutline.length - 1];
    if (prev && prev.pageIndex === entry.pageIndex) continue;
    dedupedOutline.push({
      title: String(entry.title || '').trim() || `Capítulo ${dedupedOutline.length + 1}`,
      pageIndex: entry.pageIndex,
    });
  }

  if (dedupedOutline.length > 0) {
    const chapters = [];
    // Conteúdo inicial antes do 1º item do outline
    if (dedupedOutline[0].pageIndex > 0) {
      const preBlocks = [];
      for (let p = 0; p < dedupedOutline[0].pageIndex; p += 1) {
        preBlocks.push(...(pagesBlocks[p] || []));
      }
      if (preBlocks.length > 0) {
        chapters.push({ title: 'Abertura', blocks: preBlocks, source: 'outline' });
      }
    }

    for (let i = 0; i < dedupedOutline.length; i += 1) {
      const startPage = dedupedOutline[i].pageIndex;
      const endPage = i + 1 < dedupedOutline.length ? dedupedOutline[i + 1].pageIndex : totalPages;
      const blocks = [];
      for (let p = startPage; p < endPage; p += 1) {
        blocks.push(...(pagesBlocks[p] || []));
      }
      if (blocks.length > 0) {
        chapters.push({
          title: dedupedOutline[i].title,
          blocks,
          source: 'outline',
        });
      }
    }

    if (chapters.length > 0) return chapters;
  }

  // 2. Heurística por headings (> 1,2× mediana + espaçamento)
  const flatBlocks = pagesBlocks.flat();
  const hasHeadings = flatBlocks.some((b) => b.type === 'heading');
  if (hasHeadings) {
    const chapters = [];
    let current = null;

    for (const block of flatBlocks) {
      if (block.type === 'heading') {
        if (current && current.blocks.length > 0) {
          chapters.push(current);
        }
        current = {
          title: block.text,
          blocks: [],
          source: 'heuristic',
        };
      } else {
        if (!current) {
          current = { title: 'Parte 1', blocks: [], source: 'heuristic' };
        }
        current.blocks.push(block);
      }
    }
    if (current && (current.blocks.length > 0 || current.title)) {
      chapters.push(current);
    }
    const nonEmpty = chapters.filter((c) => c.blocks.length > 0);
    if (nonEmpty.length > 0) return nonEmpty;
  }

  // 3. Fallback determinístico em blocos "Parte N"
  const perPart = Math.max(1, Number(fallbackPagesPerPart) || DEFAULT_FALLBACK_PAGES_PER_PART);
  const parts = [];
  for (let start = 0; start < totalPages; start += perPart) {
    const blocks = [];
    for (let p = start; p < Math.min(totalPages, start + perPart); p += 1) {
      blocks.push(...(pagesBlocks[p] || []));
    }
    if (blocks.length > 0) {
      parts.push({
        title: `Parte ${parts.length + 1}`,
        blocks,
        source: 'parts',
      });
    }
  }
  return parts;
}

const MINIMAL_EPUB_CSS = `body {
  margin: 0;
  padding: 0;
  line-height: 1.55;
  text-align: left;
}
h1, h2 {
  font-weight: 700;
  line-height: 1.25;
  margin: 1.2em 0 0.7em;
  page-break-after: avoid;
}
p {
  margin: 0 0 0.85em;
  text-indent: 1.15em;
}
h1 + p, h2 + p {
  text-indent: 0;
}
img {
  max-width: 100%;
  height: auto;
}
`;

function formatIsoModifiedNow() {
  return `${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}`;
}

function buildSanitizedChapterXhtml({ title, blocks, language }) {
  const safeLang = escapeXmlText(language || 'pt-BR');
  const safeTitle = escapeXmlText(title || 'Capítulo');

  const bodyParts = [`<h1>${safeTitle}</h1>`];
  for (const block of Array.isArray(blocks) ? blocks : []) {
    const cleanText = escapeXmlText(block?.text || '');
    if (!cleanText.trim()) continue;
    if (block.type === 'heading') {
      if (cleanText !== safeTitle) {
        bodyParts.push(`<h2>${cleanText}</h2>`);
      }
    } else {
      bodyParts.push(`<p>${cleanText}</p>`);
    }
  }

  // Passa o corpo gerado pelo mesmo sanitizador do leitor para garantia absoluta (zero scripts/rede)
  const sanitizedBody = sanitizeEpubXhtml(bodyParts.join('\n    '));

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${safeLang}" lang="${safeLang}">
  <head>
    <meta charset="utf-8" />
    <title>${safeTitle}</title>
    <link rel="stylesheet" type="text/css" href="styles.css" />
  </head>
  <body>
    ${sanitizedBody}
  </body>
</html>
`;
}

/**
 * Monta um arquivo EPUB 3 válido em memória (mimetype 1º em STORE, container.xml,
 * content.opf, nav.xhtml, styles.css e capítulos XHTML) e executa validação automática.
 */
export async function buildEpub3FromChapters({
  title = 'Livro convertido',
  author = 'Autor desconhecido',
  language = 'pt-BR',
  chapters = [],
} = {}) {
  const safeChapters = (Array.isArray(chapters) ? chapters : []).filter(
    (ch) => Array.isArray(ch?.blocks) && ch.blocks.length > 0
  );
  if (safeChapters.length === 0) {
    throw new Error('Nenhum conteúdo textual suficiente para montar o EPUB.');
  }

  const cleanTitle = String(title || '').normalize('NFC').trim() || 'Livro convertido';
  const cleanAuthor = String(author || '').normalize('NFC').trim() || 'Autor desconhecido';
  const cleanLang = String(language || 'pt-BR').trim() || 'pt-BR';
  const uuid = `urn:uuid:${createUuid()}`;
  const modifiedIso = formatIsoModifiedNow();

  const JSZip = await loadJsZip();
  const zip = new JSZip();

  // REGRA EPUB 3: `mimetype` DEVE ser a primeira entrada e sem compressão (STORE)
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>
`,
    { compression: 'DEFLATE' }
  );

  zip.file('OEBPS/styles.css', MINIMAL_EPUB_CSS, { compression: 'DEFLATE' });

  const manifestEntries = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />',
    '<item id="css" href="styles.css" media-type="text/css" />',
  ];
  const spineEntries = [];
  const navItems = [];

  for (let i = 0; i < safeChapters.length; i += 1) {
    const ch = safeChapters[i];
    const idxStr = String(i + 1).padStart(3, '0');
    const id = `ch${idxStr}`;
    const href = `chapter-${idxStr}.xhtml`;
    const chTitle = String(ch.title || `Capítulo ${i + 1}`).normalize('NFC').trim();

    const xhtml = buildSanitizedChapterXhtml({
      title: chTitle,
      blocks: ch.blocks,
      language: cleanLang,
    });
    zip.file(`OEBPS/${href}`, xhtml, { compression: 'DEFLATE' });
    manifestEntries.push(`<item id="${id}" href="${href}" media-type="application/xhtml+xml" />`);
    spineEntries.push(`<itemref idref="${id}" />`);
    navItems.push(`<li><a href="${href}">${escapeXmlText(chTitle)}</a></li>`);
  }

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXmlText(cleanLang)}" lang="${escapeXmlText(cleanLang)}">
  <head>
    <meta charset="utf-8" />
    <title>Sumário</title>
    <link rel="stylesheet" type="text/css" href="styles.css" />
  </head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>Sumário</h1>
      <ol>
        ${navItems.join('\n        ')}
      </ol>
    </nav>
  </body>
</html>
`;
  zip.file('OEBPS/nav.xhtml', navXhtml, { compression: 'DEFLATE' });

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${escapeXmlText(cleanLang)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">${escapeXmlText(uuid)}</dc:identifier>
    <dc:title>${escapeXmlText(cleanTitle)}</dc:title>
    <dc:creator>${escapeXmlText(cleanAuthor)}</dc:creator>
    <dc:language>${escapeXmlText(cleanLang)}</dc:language>
    <meta property="dcterms:modified">${escapeXmlText(modifiedIso)}</meta>
  </metadata>
  <manifest>
    ${manifestEntries.join('\n    ')}
  </manifest>
  <spine>
    ${spineEntries.join('\n    ')}
  </spine>
</package>
`;
  zip.file('OEBPS/content.opf', contentOpf, { compression: 'DEFLATE' });

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
  });

  const validation = await validateEpubArchive(bytes, { requireEpub3: true });
  if (!validation.ok) {
    throw new Error(`EPUB gerado não passou na validação interna: ${validation.errors[0]}`);
  }

  const blob =
    typeof Blob !== 'undefined'
      ? new Blob([bytes], { type: 'application/epub+zip' })
      : null;

  return {
    bytes,
    blob,
    validation,
    chapterCount: safeChapters.length,
  };
}

async function resolvePdfOutlineEntries(pdfDoc) {
  const entries = [];
  if (!pdfDoc || typeof pdfDoc.getOutline !== 'function') return entries;

  let outline = null;
  try {
    outline = await pdfDoc.getOutline();
  } catch {
    return entries;
  }
  if (!Array.isArray(outline) || outline.length === 0) return entries;

  const walk = async (nodes) => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      const title = String(node?.title || '').trim();
      let dest = node?.dest || null;
      if (typeof dest === 'string' && typeof pdfDoc.getDestination === 'function') {
        try {
          dest = await pdfDoc.getDestination(dest);
        } catch {
          dest = null;
        }
      }
      if (Array.isArray(dest) && dest[0] && typeof pdfDoc.getPageIndex === 'function') {
        try {
          const pageIndex = await pdfDoc.getPageIndex(dest[0]);
          if (Number.isInteger(pageIndex) && pageIndex >= 0) {
            entries.push({ title: title || `Capítulo ${entries.length + 1}`, pageIndex });
          }
        } catch {
          // Ignora destino quebrado no PDF
        }
      }
      if (Array.isArray(node?.items) && node.items.length > 0) {
        await walk(node.items);
      }
    }
  };

  await walk(outline);
  return entries;
}

async function toBytesFromPdfInput(fileOrBytes) {
  if (fileOrBytes instanceof Uint8Array) return fileOrBytes;
  if (fileOrBytes instanceof ArrayBuffer) return new Uint8Array(fileOrBytes);
  if (ArrayBuffer.isView(fileOrBytes)) {
    return new Uint8Array(fileOrBytes.buffer, fileOrBytes.byteOffset, fileOrBytes.byteLength);
  }
  if (fileOrBytes && typeof fileOrBytes.arrayBuffer === 'function') {
    return new Uint8Array(await fileOrBytes.arrayBuffer());
  }
  throw new Error('Arquivo PDF inválido ou ausente.');
}

/**
 * Converte um arquivo PDF em EPUB 3 válido com progresso real, cancelamento e detecção
 * automática de PDF escaneado.
 */
export async function convertPdfToEpub(
  fileOrBytes,
  {
    fileName = 'documento.pdf',
    title = '',
    author = '',
    language = 'pt-BR',
    chapterMode = 'auto', // 'auto' | 'parts'
    removeHeadersFooters = true,
    signal = null,
    onProgress = null,
  } = {}
) {
  throwIfAborted(signal);
  const bytes = await toBytesFromPdfInput(fileOrBytes);
  if (bytes.length < 16) {
    throw new Error('Arquivo PDF inválido ou vazio.');
  }

  onProgress?.({ stage: 'Abrindo PDF...', processedPages: 0, totalPages: 0, pct: 2 });

  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  });

  let pdfDoc = null;
  try {
    pdfDoc = await loadingTask.promise;
    throwIfAborted(signal);

    const totalPages = Math.max(0, Number(pdfDoc.numPages) || 0);
    if (totalPages === 0) {
      throw new Error('Este PDF não contém páginas legíveis.');
    }

    let metaInfo = {};
    try {
      const meta = await pdfDoc.getMetadata();
      metaInfo = meta?.info || {};
    } catch {
      metaInfo = {};
    }

    const outlineEntries =
      chapterMode === 'auto' ? await resolvePdfOutlineEntries(pdfDoc) : [];

    const rawPagesLines = [];
    const allFontSizes = [];
    const allLineGaps = [];
    let totalReadableChars = 0;

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      throwIfAborted(signal);
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const lines = extractPageLinesFromTextItems(textContent?.items || [], viewport?.height || 842);

      for (let i = 0; i < lines.length; i += 1) {
        allFontSizes.push(lines[i].fontSize);
        totalReadableChars += lines[i].text.replace(/\s+/g, '').length;
        if (i > 0) {
          const gap = Math.abs(lines[i - 1].y - lines[i].y);
          if (gap > 2 && gap < 80) allLineGaps.push(gap);
        }
      }
      rawPagesLines.push(lines);
      page.cleanup?.();

      const pct = Math.min(82, Math.round((pageNum / totalPages) * 80) + 2);
      onProgress?.({
        stage: `Extraindo texto (pág. ${pageNum} de ${totalPages})...`,
        processedPages: pageNum,
        totalPages,
        pct,
      });

      // Cede o thread principal a cada 3 páginas para não congelar a interface
      if (pageNum % 3 === 0) {
        await yieldToMainThread();
      }
    }

    throwIfAborted(signal);

    const avgCharsPerPage = totalPages > 0 ? totalReadableChars / totalPages : 0;
    if (avgCharsPerPage < SCANNED_PDF_MIN_AVG_CHARS_PER_PAGE) {
      return {
        ok: false,
        scannedPdf: true,
        avgCharsPerPage: Number(avgCharsPerPage.toFixed(1)),
        pageCount: totalPages,
        error:
          'Este PDF parece ser escaneado (imagens sem camada de texto). O OmniPrism não realiza OCR e nenhum EPUB vazio foi gerado.',
      };
    }

    onProgress?.({
      stage: 'Organizando parágrafos e capítulos...',
      processedPages: totalPages,
      totalPages,
      pct: 88,
    });

    const { cleanedPages, removedCount } = removeHeadersFooters
      ? removeRepeatingHeadersAndFooters(rawPagesLines)
      : { cleanedPages: rawPagesLines, removedCount: 0 };

    const medianFontSize = computeMedian(allFontSizes);
    const medianLineGap = computeMedian(allLineGaps);

    const pagesBlocks = cleanedPages.map((lines) =>
      reconstructBlocksFromPageLines(lines, { medianFontSize, medianLineGap })
    );

    const chapters = buildChaptersFromPages(pagesBlocks, {
      outlineEntries: chapterMode === 'auto' ? outlineEntries : [],
      fallbackPagesPerPart: DEFAULT_FALLBACK_PAGES_PER_PART,
    });

    if (chapters.length === 0) {
      return {
        ok: false,
        scannedPdf: true,
        avgCharsPerPage: Number(avgCharsPerPage.toFixed(1)),
        pageCount: totalPages,
        error:
          'Não foi possível extrair texto suficiente deste PDF (provavelmente escaneado). Nenhum EPUB vazio foi gerado.',
      };
    }

    const resolvedTitle =
      String(title || metaInfo.Title || '').trim() || cleanFileTitle(fileName);
    const resolvedAuthor =
      String(author || metaInfo.Author || '').trim() || 'Autor desconhecido';
    const resolvedLanguage = String(language || 'pt-BR').trim() || 'pt-BR';

    onProgress?.({
      stage: 'Gerando e validando EPUB 3...',
      processedPages: totalPages,
      totalPages,
      pct: 94,
    });

    const built = await buildEpub3FromChapters({
      title: resolvedTitle,
      author: resolvedAuthor,
      language: resolvedLanguage,
      chapters,
    });

    throwIfAborted(signal);

    const baseSlug =
      cleanFileTitle(fileName)
        .replace(/[^\w\sÀ-ÖØ-öø-ÿ-]/g, '')
        .replace(/\s+/g, '-')
        .toLowerCase()
        .slice(0, 80) || 'livro-convertido';

    onProgress?.({
      stage: 'Concluído',
      processedPages: totalPages,
      totalPages,
      pct: 100,
    });

    return {
      ok: true,
      scannedPdf: false,
      bytes: built.bytes,
      blob: built.blob,
      fileName: `${baseSlug}.epub`,
      title: resolvedTitle,
      author: resolvedAuthor,
      language: resolvedLanguage,
      pageCount: totalPages,
      chapterCount: built.chapterCount,
      chapterDetectionSource: chapters[0]?.source || 'parts',
      removedHeadersFootersCount: removedCount,
      avgCharsPerPage: Number(avgCharsPerPage.toFixed(1)),
      validation: built.validation,
    };
  } finally {
    try {
      await pdfDoc?.destroy?.();
    } catch {
      // ignora
    }
    try {
      await loadingTask?.destroy?.();
    } catch {
      // ignora
    }
  }
}
