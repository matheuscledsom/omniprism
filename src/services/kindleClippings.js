/**
 * Parser e vinculador de `My Clippings.txt` do Kindle (OmniPrism v2.7.4 — Fase 5A).
 *
 * Suporta:
 * - Português (Brasil): "Seu destaque", "Sua nota", "Seu marcador", "posição", "Adicionado:" / "Adicionado em"
 * - Inglês: "Your Highlight", "Your Note", "Your Bookmark", "Location", "Added on"
 * - Separador `==========` e múltiplos BOMs (`\uFEFF`)
 * - Posição preservada como `location` (nunca convertida para número de página)
 * - Descarte de duplicatas e resolução de destaques sobrepostos mantendo o mais longo
 * - Vínculo por título normalizado (sem acentos, sem diferença de caixa, sem "(Autor)")
 *   com separação explícita entre correspondência única, ambígua e sem correspondência
 */

import { createUuid } from './codiceDatabase.js';

const CLIPPING_SEPARATOR_RE = /^\s*={8,}\s*$/m;

const PT_MONTHS = Object.freeze({
  janeiro: 0,
  jan: 0,
  fevereiro: 1,
  fev: 1,
  marco: 2,
  mar: 2,
  abril: 3,
  abr: 3,
  maio: 4,
  mai: 4,
  junho: 5,
  jun: 5,
  julho: 6,
  jul: 6,
  agosto: 7,
  ago: 7,
  setembro: 8,
  set: 8,
  outubro: 9,
  out: 9,
  novembro: 10,
  nov: 10,
  dezembro: 11,
  dez: 11,
});

const EN_MONTHS = Object.freeze({
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
});

function stripBom(str) {
  return String(str || '').replace(/\uFEFF/g, '');
}

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Extrai título limpo e autor opcional de linhas no formato Kindle:
 * "Dom Casmurro (Machado de Assis)" -> { title: "Dom Casmurro", author: "Machado de Assis" }
 */
export function parseKindleTitleLine(rawLine = '') {
  const clean = stripBom(rawLine).trim();
  if (!clean) return { title: '', author: '' };

  const match = clean.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (match && match[1].trim().length > 0) {
    return {
      title: match[1].trim(),
      author: match[2].trim(),
    };
  }
  return { title: clean, author: '' };
}

/**
 * Normaliza título para vínculo: remove BOM, "(Autor)" final, acentos, caixa e pontuação redundante.
 */
export function normalizeClippingsBookTitle(rawTitle = '') {
  const { title } = parseKindleTitleLine(rawTitle);
  return stripAccents(title)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTextForComparison(text = '') {
  return stripAccents(stripBom(text))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseKindleDateString(rawMetaLine = '') {
  const clean = stripBom(rawMetaLine).trim();
  if (!clean) return null;

  // Extrai segmento após "Adicionado:" / "Adicionado em" ou "Added on"
  const markerMatch = clean.match(/(?:adicionado(?:\s+em)?\s*:?|added\s+on\s*:?)\s*(.+)$/i);
  const datePart = (markerMatch ? markerMatch[1] : clean).trim();
  if (!datePart) return null;

  // 1. Formato PT-BR: "sexta-feira, 14 de março de 2025 21:30:15"
  const ptNorm = stripAccents(datePart).toLowerCase();
  const ptMatch = ptNorm.match(
    /(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})(?:\s+(?:as\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?)?/i
  );
  if (ptMatch) {
    const day = Number(ptMatch[1]);
    const monthIdx = PT_MONTHS[ptMatch[2]];
    const year = Number(ptMatch[3]);
    const hour = ptMatch[4] ? Number(ptMatch[4]) : 0;
    const min = ptMatch[5] ? Number(ptMatch[5]) : 0;
    const sec = ptMatch[6] ? Number(ptMatch[6]) : 0;
    if (monthIdx !== undefined && year >= 1970 && day >= 1 && day <= 31) {
      const dt = new Date(Date.UTC(year, monthIdx, day, hour, min, sec));
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }
  }

  // 2. Formato EN US: "Friday, March 14, 2025 9:30:15 PM"
  const enUsMatch = datePart.match(
    /([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i
  );
  if (enUsMatch) {
    const monthIdx = EN_MONTHS[enUsMatch[1].toLowerCase()];
    const day = Number(enUsMatch[2]);
    const year = Number(enUsMatch[3]);
    let hour = enUsMatch[4] ? Number(enUsMatch[4]) : 0;
    const min = enUsMatch[5] ? Number(enUsMatch[5]) : 0;
    const sec = enUsMatch[6] ? Number(enUsMatch[6]) : 0;
    const meridiem = (enUsMatch[7] || '').toUpperCase();
    if (meridiem === 'PM' && hour < 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    if (monthIdx !== undefined && year >= 1970 && day >= 1 && day <= 31) {
      const dt = new Date(Date.UTC(year, monthIdx, day, hour, min, sec));
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }
  }

  // 3. Formato EN UK/Intl: "14 March 2025 21:30:15"
  const enUkMatch = datePart.match(
    /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i
  );
  if (enUkMatch) {
    const day = Number(enUkMatch[1]);
    const monthIdx = EN_MONTHS[enUkMatch[2].toLowerCase()];
    const year = Number(enUkMatch[3]);
    let hour = enUkMatch[4] ? Number(enUkMatch[4]) : 0;
    const min = enUkMatch[5] ? Number(enUkMatch[5]) : 0;
    const sec = enUkMatch[6] ? Number(enUkMatch[6]) : 0;
    const meridiem = (enUkMatch[7] || '').toUpperCase();
    if (meridiem === 'PM' && hour < 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    if (monthIdx !== undefined && year >= 1970 && day >= 1 && day <= 31) {
      const dt = new Date(Date.UTC(year, monthIdx, day, hour, min, sec));
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }
  }

  return null;
}

function detectClippingType(metaLine = '') {
  const norm = stripAccents(metaLine).toLowerCase();
  if (/\b(?:seu\s+destaque|your\s+highlight)\b/.test(norm)) return 'highlight';
  if (/\b(?:sua\s+nota|your\s+note)\b/.test(norm)) return 'note';
  if (/\b(?:seu\s+marcador|your\s+bookmark)\b/.test(norm)) return 'bookmark';
  return null;
}

/**
 * Extrai a posição do Kindle como string (`location`), NUNCA convertendo para página.
 */
function extractKindleLocation(metaLine = '') {
  const norm = stripAccents(metaLine);
  const locMatch = norm.match(
    /\b(?:posicao|pos\.?|location|loc\.?)\s*(\d+(?:\s*-\s*\d+)?)\b/i
  );
  if (locMatch) {
    return locMatch[1].replace(/\s+/g, '');
  }
  return '';
}

function parseLocationRange(locationStr = '') {
  const clean = String(locationStr || '').trim();
  if (!clean) return null;
  const parts = clean.split('-').map((n) => Number(n));
  if (parts.length === 1 && Number.isFinite(parts[0])) {
    return [parts[0], parts[0]];
  }
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return [Math.min(parts[0], parts[1]), Math.max(parts[0], parts[1])];
  }
  return null;
}

function rangesOverlap(rangeA, rangeB) {
  if (!rangeA || !rangeB) return false;
  return rangeA[0] <= rangeB[1] && rangeB[0] <= rangeA[1];
}

function highlightsAreOverlapping(a, b) {
  const normA = normalizeTextForComparison(a.text);
  const normB = normalizeTextForComparison(b.text);
  if (!normA || !normB) return false;

  const rangeA = parseLocationRange(a.location);
  const rangeB = parseLocationRange(b.location);
  const locOverlap = rangesOverlap(rangeA, rangeB);
  const textContains = normA.includes(normB) || normB.includes(normA);

  if (locOverlap) {
    return true;
  }
  // Mesmo sem range de posição, se um texto contém o outro exatamente no mesmo livro
  if ((!rangeA || !rangeB) && textContains) {
    return true;
  }
  return false;
}

function pickLongerHighlight(a, b) {
  if (b.text.length > a.text.length) return b;
  if (a.text.length > b.text.length) return a;
  const tA = Date.parse(a.createdAt || '') || 0;
  const tB = Date.parse(b.createdAt || '') || 0;
  return tB >= tA ? b : a;
}

function deduplicateAndMergeBookEntries(entries = []) {
  const stats = {
    duplicatesDiscarded: 0,
    overlapsMerged: 0,
  };

  // 1. Descarta duplicatas exatas
  const exactMap = new Map();
  const uniqueEntries = [];

  for (const entry of entries) {
    const key =
      entry.type === 'bookmark'
        ? `bookmark::${entry.location}`
        : `${entry.type}::${normalizeTextForComparison(entry.text)}::${normalizeTextForComparison(entry.note)}`;

    if (exactMap.has(key)) {
      stats.duplicatesDiscarded += 1;
      continue;
    }
    exactMap.set(key, entry);
    uniqueEntries.push(entry);
  }

  // 2. Para destaques sobrepostos, mantém o mais longo
  const highlights = [];
  const others = [];

  for (const entry of uniqueEntries) {
    if (entry.type !== 'highlight') {
      others.push(entry);
      continue;
    }

    let merged = false;
    for (let i = 0; i < highlights.length; i += 1) {
      if (highlightsAreOverlapping(highlights[i], entry)) {
        highlights[i] = pickLongerHighlight(highlights[i], entry);
        stats.overlapsMerged += 1;
        merged = true;
        break;
      }
    }
    if (!merged) {
      highlights.push(entry);
    }
  }

  return {
    entries: [...highlights, ...others],
    stats,
  };
}

/**
 * Faz o parse completo de um arquivo `My Clippings.txt` do Kindle (PT-BR e EN).
 */
export function parseKindleClippings(rawText = '') {
  const text = stripBom(rawText);
  if (!text.trim()) {
    return {
      ok: false,
      error: 'O arquivo de clippings está vazio.',
      books: [],
      entries: [],
      stats: {
        totalBlocks: 0,
        parsedEntries: 0,
        highlights: 0,
        notes: 0,
        bookmarks: 0,
        duplicatesDiscarded: 0,
        overlapsMerged: 0,
        invalidBlocks: 0,
      },
    };
  }

  const normalizedNewlines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawBlocks = normalizedNewlines
    .split(CLIPPING_SEPARATOR_RE)
    .map((block) => stripBom(block).trim())
    .filter(Boolean);

  const groupedRaw = new Map();
  let invalidBlocks = 0;

  for (const block of rawBlocks) {
    const lines = block.split('\n');
    const titleLine = stripBom(lines[0] || '').trim();
    const metaLine = stripBom(lines[1] || '').trim();

    if (!titleLine || !metaLine) {
      invalidBlocks += 1;
      continue;
    }

    const type = detectClippingType(metaLine);
    if (!type) {
      invalidBlocks += 1;
      continue;
    }

    const { title, author } = parseKindleTitleLine(titleLine);
    const normalizedTitle = normalizeClippingsBookTitle(titleLine);
    if (!normalizedTitle) {
      invalidBlocks += 1;
      continue;
    }

    const location = extractKindleLocation(metaLine);
    const createdAt = parseKindleDateString(metaLine) || new Date().toISOString();
    const bodyText = lines
      .slice(2)
      .join('\n')
      .trim();

    if (type !== 'bookmark' && !bodyText) {
      invalidBlocks += 1;
      continue;
    }

    const entry = {
      id: createUuid(),
      type,
      text: type === 'note' ? '' : bodyText,
      note: type === 'note' ? bodyText : '',
      location,
      page: null, // Posição do Kindle NUNCA é convertida para página
      locator: null,
      style: 'amber',
      source: 'kindle',
      createdAt,
      updatedAt: createdAt,
    };

    if (!groupedRaw.has(normalizedTitle)) {
      groupedRaw.set(normalizedTitle, {
        normalizedTitle,
        rawTitle: titleLine,
        title,
        author,
        rawEntries: [],
      });
    }
    groupedRaw.get(normalizedTitle).rawEntries.push(entry);
  }

  const books = [];
  const allEntries = [];
  let duplicatesDiscarded = 0;
  let overlapsMerged = 0;
  let highlightsCount = 0;
  let notesCount = 0;
  let bookmarksCount = 0;

  for (const group of groupedRaw.values()) {
    const { entries, stats } = deduplicateAndMergeBookEntries(group.rawEntries);
    duplicatesDiscarded += stats.duplicatesDiscarded;
    overlapsMerged += stats.overlapsMerged;

    for (const e of entries) {
      if (e.type === 'highlight') highlightsCount += 1;
      else if (e.type === 'note') notesCount += 1;
      else if (e.type === 'bookmark') bookmarksCount += 1;
      allEntries.push({
        ...e,
        bookTitle: group.title,
        bookAuthor: group.author,
        normalizedBookTitle: group.normalizedTitle,
      });
    }

    books.push({
      normalizedTitle: group.normalizedTitle,
      rawTitle: group.rawTitle,
      title: group.title,
      author: group.author,
      entries,
    });
  }

  if (allEntries.length === 0) {
    return {
      ok: false,
      error:
        'Nenhum destaque, nota ou marcador válido do Kindle foi encontrado neste arquivo .txt.',
      books: [],
      entries: [],
      stats: {
        totalBlocks: rawBlocks.length,
        parsedEntries: 0,
        highlights: 0,
        notes: 0,
        bookmarks: 0,
        duplicatesDiscarded,
        overlapsMerged,
        invalidBlocks,
      },
    };
  }

  return {
    ok: true,
    error: null,
    books,
    entries: allEntries,
    stats: {
      totalBlocks: rawBlocks.length,
      parsedEntries: allEntries.length,
      highlights: highlightsCount,
      notes: notesCount,
      bookmarks: bookmarksCount,
      duplicatesDiscarded,
      overlapsMerged,
      invalidBlocks,
    },
  };
}

/**
 * Classifica cada livro encontrado no `My Clippings.txt` frente aos livros da Biblioteca local:
 * - `matched`: correspondência única exata pelo título normalizado
 * - `ambiguous`: mais de um livro na Biblioteca com o mesmo título normalizado
 * - `unmatched`: nenhum livro correspondente na Biblioteca
 */
export function matchKindleBooksToLibrary(parsedBooks = [], libraryBooks = []) {
  const libIndex = new Map();
  for (const book of Array.isArray(libraryBooks) ? libraryBooks : []) {
    if (!book?.id) continue;
    const norm = normalizeClippingsBookTitle(book.title || '');
    if (!norm) continue;
    if (!libIndex.has(norm)) libIndex.set(norm, []);
    libIndex.get(norm).push(book);
  }

  const matched = [];
  const needsResolution = [];

  for (const group of Array.isArray(parsedBooks) ? parsedBooks : []) {
    const exactCandidates = libIndex.get(group.normalizedTitle) || [];
    if (exactCandidates.length === 1) {
      matched.push({
        status: 'matched',
        group,
        book: exactCandidates[0],
        candidates: exactCandidates,
      });
    } else if (exactCandidates.length > 1) {
      needsResolution.push({
        status: 'ambiguous',
        group,
        book: null,
        candidates: exactCandidates,
      });
    } else {
      needsResolution.push({
        status: 'unmatched',
        group,
        book: null,
        candidates: Array.isArray(libraryBooks) ? libraryBooks : [],
      });
    }
  }

  return { matched, needsResolution };
}

export function isKindleClippingsFile(fileName = '', sampleText = '') {
  const lowerName = String(fileName || '').trim().toLowerCase();
  if (lowerName.endsWith('.txt')) {
    if (/clippings|recortes/i.test(lowerName)) return true;
    if (CLIPPING_SEPARATOR_RE.test(sampleText)) return true;
  }
  return false;
}
