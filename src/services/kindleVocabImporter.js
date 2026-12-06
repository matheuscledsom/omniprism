/**
 * Importador leve de Vocabulário do Kindle (`vocab.db` SQLite 3 + listas CSV/TSV/TXT/JSON)
 * (OmniPrism v2.8.0 — Parte A).
 *
 * - Parser binário SQLite 3 em JS puro (zero WASM, zero dependências externas, lazy-loaded).
 * - Lê as tabelas padrão do Kindle (`WORDS`, `LOOKUPS`, `BOOK_INFO`) diretamente das páginas
 *   B-tree do `vocab.db` (incluindo interior/leaf pages e overflow pages).
 * - Também aceita listas exportadas de palavras em CSV, TSV, TXT ou JSON.
 * - Mescla diretamente no campo `vocabulary` da obra/livro correspondente sem duplicar palavras.
 */

import { createUuid } from './codiceDatabase.js';
import { normalizeLookupWord } from './dictionaryService.js';
import { normalizeClippingsBookTitle } from './kindleClippings.js';

const SQLITE_MAGIC = 'SQLite format 3\0';

// =============================================================================
// 1. Leitor SQLite 3 B-tree puro e enxuto (somente leitura)
// =============================================================================

function readVarint(bytes, offset) {
  let value = 0n;
  let pos = offset;
  for (let i = 0; i < 8; i += 1) {
    if (pos >= bytes.length) return { value: Number(value), nextOffset: pos };
    const b = bytes[pos++];
    value = (value << 7n) | BigInt(b & 0x7f);
    if ((b & 0x80) === 0) {
      return { value: Number(value), nextOffset: pos };
    }
  }
  if (pos < bytes.length) {
    const b = bytes[pos++];
    value = (value << 8n) | BigInt(b);
  }
  return { value: Number(value), nextOffset: pos };
}

function readUint16BE(bytes, offset) {
  return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0;
}

function readUint32BE(bytes, offset) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readSignedIntBE(bytes, offset, length) {
  if (length === 0) return 0;
  let val = BigInt(bytes[offset] & 0x80 ? bytes[offset] - 256 : bytes[offset]);
  for (let i = 1; i < length; i += 1) {
    val = (val << 8n) | BigInt(bytes[offset + i]);
  }
  return Number(val);
}

function decodeSqliteText(slice, encoding = 1) {
  if (!slice || slice.length === 0) return '';
  if (encoding === 2) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(slice);
  }
  if (encoding === 3) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(slice);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(slice);
}

function readCellPayload(bytes, pageSize, usableSize, startOffset, totalPayloadSize) {
  const maxLocal = usableSize - 35;
  const minLocal = Math.floor(((usableSize - 12) * 32) / 255) - 23;

  let localSize = totalPayloadSize;
  if (totalPayloadSize > maxLocal) {
    const k = minLocal + ((totalPayloadSize - minLocal) % (usableSize - 4));
    localSize = k <= maxLocal ? k : minLocal;
  }

  if (totalPayloadSize <= localSize) {
    return bytes.subarray(startOffset, Math.min(bytes.length, startOffset + totalPayloadSize));
  }

  // Remonta payload distribuído em overflow pages
  const assembled = new Uint8Array(totalPayloadSize);
  const firstChunkLen = Math.min(localSize, bytes.length - startOffset);
  assembled.set(bytes.subarray(startOffset, startOffset + firstChunkLen), 0);

  let written = firstChunkLen;
  let overflowPage =
    startOffset + localSize + 4 <= bytes.length
      ? readUint32BE(bytes, startOffset + localSize)
      : 0;
  let guard = 0;

  while (overflowPage > 0 && written < totalPayloadSize && guard < 128) {
    guard += 1;
    const pageOffset = (overflowPage - 1) * pageSize;
    if (pageOffset < 0 || pageOffset + 4 > bytes.length) break;
    const nextOverflow = readUint32BE(bytes, pageOffset);
    const chunkMax = Math.min(usableSize - 4, totalPayloadSize - written);
    const avail = Math.min(chunkMax, bytes.length - (pageOffset + 4));
    if (avail <= 0) break;
    assembled.set(bytes.subarray(pageOffset + 4, pageOffset + 4 + avail), written);
    written += avail;
    overflowPage = nextOverflow;
  }

  return assembled;
}

function decodeSqliteRecord(payload, textEncoding = 1) {
  if (!payload || payload.length === 0) return [];
  const headerInfo = readVarint(payload, 0);
  const headerEnd = Math.min(payload.length, headerInfo.value);
  let hPos = headerInfo.nextOffset;
  const serialTypes = [];

  while (hPos < headerEnd) {
    const st = readVarint(payload, hPos);
    serialTypes.push(st.value);
    if (st.nextOffset <= hPos) break;
    hPos = st.nextOffset;
  }

  let dataPos = headerEnd;
  const values = [];

  for (const st of serialTypes) {
    if (st === 0) {
      values.push(null);
    } else if (st === 1) {
      values.push(readSignedIntBE(payload, dataPos, 1));
      dataPos += 1;
    } else if (st === 2) {
      values.push(readSignedIntBE(payload, dataPos, 2));
      dataPos += 2;
    } else if (st === 3) {
      values.push(readSignedIntBE(payload, dataPos, 3));
      dataPos += 3;
    } else if (st === 4) {
      values.push(readSignedIntBE(payload, dataPos, 4));
      dataPos += 4;
    } else if (st === 5) {
      values.push(readSignedIntBE(payload, dataPos, 6));
      dataPos += 6;
    } else if (st === 6) {
      values.push(readSignedIntBE(payload, dataPos, 8));
      dataPos += 8;
    } else if (st === 7) {
      const view = new DataView(payload.buffer, payload.byteOffset + dataPos, 8);
      values.push(view.getFloat64(0, false));
      dataPos += 8;
    } else if (st === 8) {
      values.push(0);
    } else if (st === 9) {
      values.push(1);
    } else if (st >= 12 && st % 2 === 0) {
      const len = (st - 12) / 2;
      values.push(payload.subarray(dataPos, Math.min(payload.length, dataPos + len)));
      dataPos += len;
    } else if (st >= 13 && st % 2 === 1) {
      const len = (st - 13) / 2;
      const slice = payload.subarray(dataPos, Math.min(payload.length, dataPos + len));
      values.push(decodeSqliteText(slice, textEncoding));
      dataPos += len;
    } else {
      values.push(null);
    }
  }

  return values;
}

function readTableRows(bytes, pageSize, usableSize, textEncoding, rootPage, visited = new Set()) {
  if (!rootPage || rootPage < 1 || visited.has(rootPage)) return [];
  visited.add(rootPage);

  const pageOffset = (rootPage - 1) * pageSize;
  if (pageOffset < 0 || pageOffset >= bytes.length) return [];

  const headerOffset = rootPage === 1 ? 100 : 0;
  const btreeStart = pageOffset + headerOffset;
  if (btreeStart + 8 > bytes.length) return [];

  const pageType = bytes[btreeStart];
  const cellCount = readUint16BE(bytes, btreeStart + 3);
  const rows = [];

  if (pageType === 0x0d) {
    // Leaf Table B-Tree Page
    const ptrArrayOffset = btreeStart + 8;
    for (let i = 0; i < cellCount; i += 1) {
      const ptrPos = ptrArrayOffset + i * 2;
      if (ptrPos + 2 > bytes.length) break;
      const cellRel = readUint16BE(bytes, ptrPos);
      const cellAbs = pageOffset + cellRel;
      if (cellAbs >= bytes.length) continue;

      const payloadLen = readVarint(bytes, cellAbs);
      const rowIdInfo = readVarint(bytes, payloadLen.nextOffset);
      const payload = readCellPayload(
        bytes,
        pageSize,
        usableSize,
        rowIdInfo.nextOffset,
        payloadLen.value
      );
      rows.push({
        rowid: rowIdInfo.value,
        values: decodeSqliteRecord(payload, textEncoding),
      });
    }
    return rows;
  }

  if (pageType === 0x05) {
    // Interior Table B-Tree Page
    const rightMostChild = readUint32BE(bytes, btreeStart + 8);
    const ptrArrayOffset = btreeStart + 12;
    for (let i = 0; i < cellCount; i += 1) {
      const ptrPos = ptrArrayOffset + i * 2;
      if (ptrPos + 2 > bytes.length) break;
      const cellRel = readUint16BE(bytes, ptrPos);
      const cellAbs = pageOffset + cellRel;
      if (cellAbs + 4 > bytes.length) continue;
      const childPage = readUint32BE(bytes, cellAbs);
      rows.push(
        ...readTableRows(bytes, pageSize, usableSize, textEncoding, childPage, visited)
      );
    }
    if (rightMostChild > 0) {
      rows.push(
        ...readTableRows(bytes, pageSize, usableSize, textEncoding, rightMostChild, visited)
      );
    }
  }

  return rows;
}

function parseCreateTableColumns(sql = '') {
  const clean = String(sql || '');
  const openIdx = clean.indexOf('(');
  const closeIdx = clean.lastIndexOf(')');
  if (openIdx === -1 || closeIdx <= openIdx) return [];

  const inner = clean.slice(openIdx + 1, closeIdx);
  // Divide apenas nas vírgulas de nível 0 (fora de parênteses)
  const parts = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());

  const cols = [];
  for (const part of parts) {
    if (/^(?:PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT)\b/i.test(part)) continue;
    const match = part.match(/^[`"[]?([A-Za-z0-9_]+)[`"\]]?/);
    if (match) cols.push(match[1].toLowerCase());
  }
  return cols;
}

export function isSqliteBuffer(bytes) {
  if (!bytes || bytes.byteLength < 100) return false;
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const header = new TextDecoder('ascii', { fatal: false }).decode(u8.subarray(0, 16));
  return header === SQLITE_MAGIC;
}

/**
 * Faz o parse de um arquivo `vocab.db` SQLite 3 do Kindle em JS puro.
 * Extrai palavras consultadas + frase de contexto (`LOOKUPS.usage`) + livro (`BOOK_INFO`).
 */
export function parseKindleVocabDb(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || []);
  if (!isSqliteBuffer(bytes)) {
    return {
      ok: false,
      error: 'O arquivo não é um banco SQLite 3 válido (`vocab.db`).',
      entries: [],
      books: [],
    };
  }

  const rawPageSize = readUint16BE(bytes, 16);
  const pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
  const reservedSpace = bytes[20] || 0;
  const usableSize = Math.max(512, pageSize - reservedSpace);
  const textEncoding = readUint32BE(bytes, 56) || 1;

  if (pageSize < 512 || bytes.length < pageSize) {
    return {
      ok: false,
      error: 'Banco `vocab.db` truncado ou com tamanho de página inválido.',
      entries: [],
      books: [],
    };
  }

  const masterRows = readTableRows(bytes, pageSize, usableSize, textEncoding, 1);
  const tables = new Map();

  for (const row of masterRows) {
    const [type, name, , rootpage, sql] = row.values;
    if (String(type || '').toLowerCase() === 'table' && name && Number(rootpage) > 0) {
      tables.set(String(name).toUpperCase(), {
        name: String(name),
        rootpage: Number(rootpage),
        columns: parseCreateTableColumns(String(sql || '')),
      });
    }
  }

  const wordsMeta = tables.get('WORDS');
  const lookupsMeta = tables.get('LOOKUPS');
  const booksMeta = tables.get('BOOK_INFO');

  if (!wordsMeta && !lookupsMeta) {
    return {
      ok: false,
      error: 'Este arquivo SQLite não contém as tabelas `WORDS` e `LOOKUPS` do Kindle.',
      entries: [],
      books: [],
    };
  }

  const mapRowsToObjects = (meta) => {
    if (!meta) return [];
    const raw = readTableRows(bytes, pageSize, usableSize, textEncoding, meta.rootpage);
    return raw.map((r) => {
      const obj = { _rowid: r.rowid };
      meta.columns.forEach((col, idx) => {
        obj[col] = r.values[idx] ?? null;
      });
      return obj;
    });
  };

  const wordsById = new Map();
  for (const w of mapRowsToObjects(wordsMeta)) {
    const key = String(w.id ?? w._rowid ?? '');
    if (key) wordsById.set(key, w);
  }

  const booksById = new Map();
  for (const b of mapRowsToObjects(booksMeta)) {
    const key = String(b.id ?? b._rowid ?? '');
    if (key) booksById.set(key, b);
  }

  const lookups = mapRowsToObjects(lookupsMeta);
  const entries = [];

  if (lookups.length > 0) {
    for (const lk of lookups) {
      const wordRec = wordsById.get(String(lk.word_key ?? ''));
      const bookRec = booksById.get(String(lk.book_key ?? ''));
      const rawWord = String(wordRec?.word || wordRec?.stem || '').trim();
      if (!rawWord) continue;

      const rawBookTitle = String(bookRec?.title || '').trim();
      const rawAuthor = String(bookRec?.authors || bookRec?.author || '').trim();
      const usage = String(lk.usage || '').trim();
      const tsNum = Number(lk.timestamp || wordRec?.timestamp || 0);
      const createdAt =
        tsNum > 1e11
          ? new Date(tsNum).toISOString()
          : tsNum > 1e8
            ? new Date(tsNum * 1000).toISOString()
            : new Date().toISOString();

      entries.push({
        word: rawWord,
        stem: String(wordRec?.stem || rawWord).trim(),
        context: usage,
        definition: '',
        bookTitle: rawBookTitle,
        bookAuthor: rawAuthor,
        normalizedBookTitle: normalizeClippingsBookTitle(rawBookTitle),
        source: 'kindle-vocab',
        createdAt,
      });
    }
  } else {
    // Fallback caso haja apenas WORDS
    for (const w of wordsById.values()) {
      const rawWord = String(w.word || w.stem || '').trim();
      if (!rawWord) continue;
      entries.push({
        word: rawWord,
        stem: String(w.stem || rawWord).trim(),
        context: '',
        definition: '',
        bookTitle: '',
        bookAuthor: '',
        normalizedBookTitle: '',
        source: 'kindle-vocab',
        createdAt: new Date().toISOString(),
      });
    }
  }

  return groupVocabEntries(entries);
}

// =============================================================================
// 2. Parser de listas exportadas de vocabulário (CSV / TSV / JSON / TXT)
// =============================================================================

function parseDelimitedLine(line, delimiter) {
  const out = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      out.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  out.push(current.trim());
  return out;
}

export function parseKindleVocabTextList(rawText = '') {
  const clean = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!clean) {
    return { ok: false, error: 'Lista de vocabulário vazia.', entries: [], books: [] };
  }

  // Suporte a JSON estruturado ([{ word, context, bookTitle, definition }])
  if (clean.startsWith('[') || clean.startsWith('{')) {
    try {
      const parsed = JSON.parse(clean);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.words)
          ? parsed.words
          : Array.isArray(parsed?.entries)
            ? parsed.entries
            : [];
      const entries = arr
        .map((row) => {
          const word = String(row?.word || row?.term || row?.palavra || '').trim();
          if (!word) return null;
          const bookTitle = String(row?.bookTitle || row?.book || row?.title || row?.livro || '').trim();
          return {
            word,
            stem: String(row?.stem || word).trim(),
            context: String(row?.context || row?.usage || row?.sentence || row?.frase || '').trim(),
            definition: String(row?.definition || row?.meaning || row?.definicao || '').trim(),
            bookTitle,
            bookAuthor: String(row?.bookAuthor || row?.author || '').trim(),
            normalizedBookTitle: normalizeClippingsBookTitle(bookTitle),
            source: 'kindle-vocab',
            createdAt: row?.createdAt || new Date().toISOString(),
          };
        })
        .filter(Boolean);
      return groupVocabEntries(entries);
    } catch {
      // Segue para parser tabular
    }
  }

  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return { ok: false, error: 'Nenhuma palavra encontrada.', entries: [], books: [] };
  }

  const firstLine = lines[0];
  const delimiter = firstLine.includes('\t')
    ? '\t'
    : firstLine.includes(';')
      ? ';'
      : ',';

  const firstCols = parseDelimitedLine(firstLine, delimiter).map((c) => c.toLowerCase());
  const hasHeader = firstCols.some((c) =>
    ['word', 'palavra', 'term', 'termo', 'usage', 'context', 'contexto', 'book', 'livro', 'title'].includes(c)
  );

  let idxWord = 0;
  let idxContext = 1;
  let idxBook = 2;
  let idxDef = 3;
  let startRow = 0;

  if (hasHeader) {
    startRow = 1;
    const findIdx = (names) => firstCols.findIndex((c) => names.includes(c));
    const wIdx = findIdx(['word', 'palavra', 'term', 'termo', 'stem']);
    const cIdx = findIdx(['context', 'usage', 'sentence', 'contexto', 'frase', 'excerpt']);
    const bIdx = findIdx(['book', 'booktitle', 'title', 'livro', 'titulo', 'obra']);
    const dIdx = findIdx(['definition', 'meaning', 'definicao', 'significado', 'translation', 'traducao']);
    idxWord = wIdx >= 0 ? wIdx : 0;
    idxContext = cIdx >= 0 ? cIdx : -1;
    idxBook = bIdx >= 0 ? bIdx : -1;
    idxDef = dIdx >= 0 ? dIdx : -1;
  }

  const entries = [];
  for (let i = startRow; i < lines.length; i += 1) {
    const cols = parseDelimitedLine(lines[i], delimiter);
    const word = String(cols[idxWord] || '').trim();
    if (!word) continue;
    const context = idxContext >= 0 ? String(cols[idxContext] || '').trim() : '';
    const bookTitle = idxBook >= 0 ? String(cols[idxBook] || '').trim() : '';
    const definition = idxDef >= 0 ? String(cols[idxDef] || '').trim() : '';

    entries.push({
      word,
      stem: word,
      context,
      definition,
      bookTitle,
      bookAuthor: '',
      normalizedBookTitle: normalizeClippingsBookTitle(bookTitle),
      source: 'kindle-vocab',
      createdAt: new Date().toISOString(),
    });
  }

  return groupVocabEntries(entries);
}

function groupVocabEntries(entries = []) {
  const valid = (Array.isArray(entries) ? entries : []).filter((e) => e?.word);
  if (valid.length === 0) {
    return {
      ok: false,
      error: 'Nenhuma palavra de vocabulário foi encontrada no arquivo.',
      entries: [],
      books: [],
    };
  }

  const byBook = new Map();
  for (const e of valid) {
    const key = e.normalizedBookTitle || '__unassigned__';
    if (!byBook.has(key)) {
      byBook.set(key, {
        normalizedTitle: e.normalizedBookTitle || '',
        title: e.bookTitle || 'Sem livro identificado',
        author: e.bookAuthor || '',
        entries: [],
      });
    }
    byBook.get(key).entries.push(e);
  }

  return {
    ok: true,
    error: null,
    entries: valid,
    books: Array.from(byBook.values()),
  };
}

/**
 * Detecta automaticamente se o arquivo é `vocab.db` (binário SQLite 3) ou lista exportada de palavras.
 */
export async function parseKindleVocabInput(input, fileName = '') {
  if (!input) {
    return { ok: false, error: 'Arquivo de vocabulário ausente.', entries: [], books: [] };
  }

  if (typeof input === 'string') {
    return parseKindleVocabTextList(input);
  }

  let bytes;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (typeof input.arrayBuffer === 'function') {
    bytes = new Uint8Array(await input.arrayBuffer());
  } else {
    return { ok: false, error: 'Formato de arquivo de vocabulário não suportado.', entries: [], books: [] };
  }

  if (isSqliteBuffer(bytes) || /\.db$/i.test(String(fileName || ''))) {
    return parseKindleVocabDb(bytes);
  }

  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return parseKindleVocabTextList(text);
}

/**
 * Mescla entradas de vocabulário do Kindle com o array `vocabulary` de um livro
 * evitando duplicatas por palavra normalizada e preservando frase de contexto.
 */
export function mergeVocabularyEntries(existingVocab = [], incomingEntries = []) {
  const current = Array.isArray(existingVocab) ? existingVocab.filter(Boolean) : [];
  const seen = new Set(current.map((item) => normalizeLookupWord(item?.word || '')).filter(Boolean));
  const added = [];
  let skippedDuplicatesCount = 0;

  for (const raw of Array.isArray(incomingEntries) ? incomingEntries : []) {
    const cleanWord = String(raw?.word || '').trim();
    const norm = normalizeLookupWord(cleanWord);
    if (!norm) continue;
    if (seen.has(norm)) {
      skippedDuplicatesCount += 1;
      continue;
    }
    seen.add(norm);
    added.push({
      id: createUuid(),
      word: cleanWord,
      definition: String(raw?.definition || '').trim() || 'Consultada no Kindle',
      context: String(raw?.context || '').trim().slice(0, 280),
      source: 'kindle-vocab',
      createdAt: raw?.createdAt || new Date().toISOString(),
    });
  }

  return {
    vocabulary: [...added, ...current],
    addedCount: added.length,
    skippedDuplicatesCount,
    addedEntries: added,
  };
}

/**
 * Vincula grupos de vocabulário do Kindle aos livros da Biblioteca local pelo título normalizado.
 */
export function matchKindleVocabToBooks(parsedBooks = [], libraryBooks = []) {
  const libByNorm = new Map();
  for (const book of Array.isArray(libraryBooks) ? libraryBooks : []) {
    if (!book?.id) continue;
    const norm = normalizeClippingsBookTitle(book.title || '');
    if (!norm) continue;
    if (!libByNorm.has(norm)) libByNorm.set(norm, []);
    libByNorm.get(norm).push(book);
  }

  const matched = [];
  const unmatched = [];

  for (const group of Array.isArray(parsedBooks) ? parsedBooks : []) {
    const cands = group.normalizedTitle ? libByNorm.get(group.normalizedTitle) || [] : [];
    if (cands.length === 1) {
      const book = cands[0];
      const merged = mergeVocabularyEntries(book.vocabulary, group.entries);
      matched.push({
        book,
        group,
        ...merged,
      });
    } else {
      unmatched.push({
        group,
        candidates: cands.length > 1 ? cands : Array.isArray(libraryBooks) ? libraryBooks : [],
      });
    }
  }

  return { matched, unmatched };
}
