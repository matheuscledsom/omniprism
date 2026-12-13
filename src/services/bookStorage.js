/**
 * Armazenamento local-first da Biblioteca Digital (OmniPrism v2.7.4 — Fase 5A).
 *
 * Stores no IndexedDB (`cine_codice_relational_v2`, versão 3, estritamente aditiva):
 * - `book_files`: arquivos EPUB/PDF/CBZ (blobs ficam APENAS no IndexedDB; nunca no JSON de backup nem no Supabase).
 * - `reading_sessions`: sessões de leitura vinculadas por `bookId` para cálculo de ritmo e tempo estimado.
 *
 * Mantém fallback transparente em memória quando IndexedDB não está disponível
 * (ex.: `node --test` ou navegação privada restrita), suportando injeção de `idbFactory` nos testes.
 */

import { RELATIONAL_STORES } from '../api/limits.js';
import {
  formatHighlightEngineLabel,
  normalizeBookPreferredEngine,
} from '../lib/readerEngineRegistry.js';
import {
  canCoalesceReadingSessions,
  formatLocalDateISO,
  mergeCoalescedSessions,
  normalizeRereadsList,
  normalizeSessionPosition,
  SESSION_COALESCE_GAP_MS,
} from '../lib/readingTime.js';
import { isLocalStorageQuotaError } from '../lib/storagePersistence.js';
import { createUuid } from './codiceDatabase.js';
import { openRelationalDb } from './relationalDb.js';

export const LARGE_BOOK_FILE_WARNING_BYTES = 200 * 1024 * 1024; // 200 MB
export const VALID_BOOK_FORMATS = Object.freeze(['epub', 'pdf', 'cbz']);
export const ACTIVE_READING_STATUSES = Object.freeze(['reading', 'playing', 'rewatching']);

const memoryBookFiles = new Map();
const memoryBookSessions = new Map();
const memoryLibraryCollections = new Map();
let persistentStorageRequested = false;

export function clearBookStorageMemoryForTests() {
  memoryBookFiles.clear();
  memoryBookSessions.clear();
  memoryLibraryCollections.clear();
  persistentStorageRequested = false;
}

export function isStorageQuotaError(err) {
  if (!err) return false;
  if (isLocalStorageQuotaError(err)) return true;
  const msg = String(err.message || '');
  return /quota|storage.*full|disk.*full/i.test(msg);
}

export function checkLargeBookFileWarning(sizeBytes) {
  const bytes = Math.max(0, Number(sizeBytes) || 0);
  if (bytes <= LARGE_BOOK_FILE_WARNING_BYTES) return null;
  const mb = Math.round(bytes / (1024 * 1024));
  return `Este arquivo tem ${mb} MB (acima de 200 MB). Ele será salvo apenas neste aparelho e pode consumir bastante espaço ou ficar mais lento no celular.`;
}

export function normalizeBookTitleForMatch(rawTitle = '') {
  return String(rawTitle || '')
    .replace(/^\uFEFF/, '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeBookFormat(rawFormat = '') {
  const clean = String(rawFormat || '')
    .trim()
    .toLowerCase()
    .replace(/^\./, '');
  return VALID_BOOK_FORMATS.includes(clean) ? clean : 'epub';
}

export function normalizeBookStatus(rawStatus = '', { currentPage = 0, totalPages = null, progressPct = 0 } = {}) {
  const clean = String(rawStatus || '').trim().toLowerCase();
  if (clean === 'reading' || clean === 'playing' || clean === 'rewatching') return 'reading';
  if (clean === 'completed' || clean === 'finished' || clean === 'lido') return 'completed';
  if (clean === 'paused') return 'paused';
  if (clean === 'dropped') return 'dropped';
  if (clean === 'unread' || clean === 'queued') return 'unread';
  if (progressPct >= 100 || (Number(totalPages) > 0 && Number(currentPage) >= Number(totalPages))) {
    return 'completed';
  }
  if (Number(currentPage) > 0 || Number(progressPct) > 0) {
    return 'reading';
  }
  return 'unread';
}

export function bookStatusToCatalogStatus(bookStatus) {
  const clean = String(bookStatus || '').trim().toLowerCase();
  if (clean === 'reading' || clean === 'playing') return 'playing';
  if (clean === 'rewatching') return 'rewatching';
  if (clean === 'completed') return 'completed';
  if (clean === 'paused') return 'paused';
  if (clean === 'dropped') return 'dropped';
  return 'queued';
}

export function catalogStatusToBookStatus(catalogStatus) {
  const clean = String(catalogStatus || '').trim().toLowerCase();
  if (clean === 'playing' || clean === 'rewatching' || clean === 'reading') return 'reading';
  if (clean === 'completed') return 'completed';
  if (clean === 'paused') return 'paused';
  if (clean === 'dropped') return 'dropped';
  return 'unread';
}

export function computeBookProgressPct(currentPage, totalPages, explicitPct = null) {
  const safeCurrent = Math.max(0, Math.round(Number(currentPage) || 0));
  const safeTotal = Number(totalPages) > 0 ? Math.round(Number(totalPages)) : null;
  if (safeTotal && safeTotal > 0) {
    const derived = Math.round((Math.min(safeCurrent, safeTotal) / safeTotal) * 1000) / 10;
    return Math.max(0, Math.min(100, derived));
  }
  if (explicitPct !== null && explicitPct !== undefined && Number.isFinite(Number(explicitPct))) {
    return Math.max(0, Math.min(100, Math.round(Number(explicitPct) * 10) / 10));
  }
  return 0;
}

export function normalizeHighlightEntry(entry = {}, fallbackNow = new Date().toISOString()) {
  if (!entry || typeof entry !== 'object') return null;
  const text = String(entry.text ?? '').trim();
  const note = String(entry.note ?? '').trim();
  const type = ['highlight', 'note', 'bookmark'].includes(String(entry.type || '').toLowerCase())
    ? String(entry.type).toLowerCase()
    : 'highlight';
  if (!text && !note && type !== 'bookmark') return null;

  return {
    id: String(entry.id || createUuid()),
    type,
    text,
    note,
    location: entry.location !== null && entry.location !== undefined ? String(entry.location).trim() : '',
    page:
      entry.page !== null && entry.page !== undefined && Number.isFinite(Number(entry.page))
        ? Math.max(0, Math.round(Number(entry.page)))
        : null,
    locator: entry.locator ?? null,
    style: String(entry.style || 'amber').trim() || 'amber',
    source: String(entry.source || 'reader').trim() || 'reader',
    engine: normalizeBookPreferredEngine(entry.engine) || '',
    clippingHash: entry.clippingHash ? String(entry.clippingHash).trim() : '',
    createdAt: entry.createdAt || fallbackNow,
    updatedAt: entry.updatedAt || entry.createdAt || fallbackNow,
  };
}

export function normalizeBookMetadataOverrides(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  if (typeof raw.title === 'string' && raw.title.trim()) out.title = raw.title.trim().slice(0, 300);
  if (typeof raw.author === 'string' && raw.author.trim()) out.author = raw.author.trim().slice(0, 300);
  if (Array.isArray(raw.authors)) {
    const cleanAuthors = raw.authors.map((a) => String(a || '').trim()).filter(Boolean).slice(0, 12);
    if (cleanAuthors.length > 0) out.authors = cleanAuthors;
  }
  if (typeof raw.fileAs === 'string' && raw.fileAs.trim()) out.fileAs = raw.fileAs.trim().slice(0, 200);
  if (typeof raw.series === 'string' && raw.series.trim()) out.series = raw.series.trim().slice(0, 200);
  if (raw.seriesIndex !== undefined && raw.seriesIndex !== null && String(raw.seriesIndex).trim() !== '') {
    const n = Number(String(raw.seriesIndex).replace(',', '.'));
    if (Number.isFinite(n) && n >= 0 && n <= 9999) out.seriesIndex = n;
  }
  if (typeof raw.language === 'string' && raw.language.trim()) out.language = raw.language.trim().slice(0, 32);
  if (typeof raw.description === 'string' && raw.description.trim()) {
    out.description = raw.description.trim().slice(0, 4000);
  }
  if (typeof raw.coverDataUrl === 'string' && raw.coverDataUrl.startsWith('data:image/')) {
    out.coverDataUrl = raw.coverDataUrl;
  }
  if (raw.updatedAt) out.updatedAt = String(raw.updatedAt);
  return Object.keys(out).length > 0 ? out : null;
}

const VALID_SEND_VIAS = new Set(['email', 'share', 'download', 'usb-kindle', 'usb-xteink']);
export const MAX_BOOK_SEND_HISTORY = 20;

export function normalizeBookSendHistory(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const at = typeof item.at === 'string' && item.at.trim() ? item.at.trim() : '';
    const via = VALID_SEND_VIAS.has(String(item.via || '').trim())
      ? String(item.via).trim()
      : '';
    const format = String(item.format || 'epub').trim().toLowerCase().slice(0, 16) || 'epub';
    if (!at || !via) continue;
    if (item.ok !== true) continue; // Falha nunca entra como ok no histórico
    out.push({
      at,
      via,
      format,
      ok: true,
      ...(typeof item.sha256 === 'string' && item.sha256.trim()
        ? { sha256: item.sha256.trim().toLowerCase().slice(0, 64) }
        : {}),
      ...(typeof item.filename === 'string' && item.filename.trim()
        ? { filename: item.filename.trim().slice(0, 140) }
        : {}),
    });
  }
  return out.slice(0, MAX_BOOK_SEND_HISTORY);
}

export function normalizeBookFileRecord(raw = {}, { nowIso = new Date().toISOString() } = {}) {
  const currentPage = Math.max(0, Math.round(Number(raw.currentPage) || 0));
  const totalPages =
    raw.totalPages !== null && raw.totalPages !== undefined && Number(raw.totalPages) > 0
      ? Math.round(Number(raw.totalPages))
      : null;
  const progressPct = computeBookProgressPct(currentPage, totalPages, raw.progressPct);
  const status = normalizeBookStatus(raw.status, { currentPage, totalPages, progressPct });
  const blob = raw.blob ?? null;
  const hasLocalFile = blob !== null ? true : Boolean(raw.hasLocalFile);
  const importedAt = raw.importedAt || nowIso;
  const updatedAt = raw.updatedAt || importedAt;

  const bookmarks = Array.isArray(raw.bookmarks) ? raw.bookmarks.filter(Boolean) : [];
  const highlights = Array.isArray(raw.highlights)
    ? raw.highlights.map((h) => normalizeHighlightEntry(h, updatedAt)).filter(Boolean)
    : [];
  const vocabulary = Array.isArray(raw.vocabulary) ? raw.vocabulary.filter(Boolean) : [];

  return {
    id: String(raw.id || createUuid()),
    workId: raw.workId ? String(raw.workId).trim() : null,
    title: String(raw.title || 'Sem título').trim() || 'Sem título',
    author: String(raw.author || '').trim(),
    language: String(raw.language || '').trim(),
    format: normalizeBookFormat(raw.format),
    mimeType: String(raw.mimeType || '').trim(),
    size: Math.max(0, Math.round(Number(raw.size) || 0)),
    contentHash: String(raw.contentHash || '').trim().toLowerCase(),
    blob,
    hasLocalFile,
    coverDataUrl: typeof raw.coverDataUrl === 'string' ? raw.coverDataUrl : '',
    preferredEngine: normalizeBookPreferredEngine(raw.preferredEngine),
    drmStatus: raw.drmStatus ? String(raw.drmStatus).trim().toLowerCase() : null,
    drmType: raw.drmType ? String(raw.drmType).trim() : null,
    epubInspectedAt: raw.epubInspectedAt || null,
    epubDiagnostics:
      raw.epubDiagnostics && typeof raw.epubDiagnostics === 'object'
        ? {
            status: String(raw.epubDiagnostics.status || ''),
            drmType: raw.epubDiagnostics.drmType || null,
            reasons: Array.isArray(raw.epubDiagnostics.reasons)
              ? raw.epubDiagnostics.reasons.map(String).slice(0, 8)
              : [],
            warnings: Array.isArray(raw.epubDiagnostics.warnings)
              ? raw.epubDiagnostics.warnings.map(String).slice(0, 12)
              : [],
          }
        : null,
    locator: raw.locator ?? null,
    currentPage,
    totalPages,
    ...(Number(raw.totalLocations) > 0
      ? { totalLocations: Math.round(Number(raw.totalLocations)) }
      : {}),
    ...(raw.lastExternalLocation
      ? { lastExternalLocation: String(raw.lastExternalLocation).trim() }
      : {}),
    progressPct,
    status,
    bookmarks,
    highlights,
    vocabulary,
    startedReadingAt: raw.startedReadingAt ? formatLocalDateISO(raw.startedReadingAt) : null,
    firstCompletedAt: raw.firstCompletedAt ? formatLocalDateISO(raw.firstCompletedAt) : null,
    rereads: normalizeRereadsList(raw.rereads),
    ...(raw.currentRereadStartedAt
      ? { currentRereadStartedAt: formatLocalDateISO(raw.currentRereadStartedAt) }
      : {}),
    ...(normalizeBookMetadataOverrides(raw.metadataOverrides)
      ? { metadataOverrides: normalizeBookMetadataOverrides(raw.metadataOverrides) }
      : {}),
    ...(raw.lastSentToKindleAt
      ? { lastSentToKindleAt: String(raw.lastSentToKindleAt).trim() }
      : {}),
    ...(raw.lastSentFormat
      ? { lastSentFormat: String(raw.lastSentFormat).trim().toLowerCase() }
      : {}),
    ...(raw.lastSentVia && VALID_SEND_VIAS.has(String(raw.lastSentVia).trim())
      ? { lastSentVia: String(raw.lastSentVia).trim() }
      : {}),
    ...(Array.isArray(raw.sendHistory) && normalizeBookSendHistory(raw.sendHistory).length > 0
      ? { sendHistory: normalizeBookSendHistory(raw.sendHistory) }
      : {}),
    importedAt,
    lastReadAt: raw.lastReadAt || null,
    updatedAt,
  };
}

export function normalizeBookReadingSession(raw = {}, { nowIso = new Date().toISOString() } = {}) {
  const startedAt = raw.startedAt || nowIso;
  const endedAt = raw.endedAt || startedAt;
  const localDate =
    typeof raw.localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.localDate.trim())
      ? raw.localDate.trim()
      : formatLocalDateISO(Date.parse(String(startedAt)) || Date.now());
  const hasExplicitActiveMs =
    raw.activeMs !== undefined &&
    raw.activeMs !== null &&
    raw.activeMs !== '' &&
    Number.isFinite(Number(raw.activeMs));
  const startPosition = normalizeSessionPosition(raw.startPosition);
  const endPosition = normalizeSessionPosition(raw.endPosition);

  return {
    id: String(raw.id || createUuid()),
    bookId: String(raw.bookId || '').trim(),
    startedAt,
    endedAt,
    localDate,
    pagesRead: Math.max(0, Number(raw.pagesRead) || 0),
    ...(hasExplicitActiveMs
      ? { activeMs: Math.max(0, Math.round(Number(raw.activeMs))) }
      : {}),
    ...(startPosition ? { startPosition } : {}),
    ...(endPosition ? { endPosition } : {}),
    ...(raw.wordsRead !== undefined && Number.isFinite(Number(raw.wordsRead))
      ? { wordsRead: Math.max(0, Math.round(Number(raw.wordsRead))) }
      : {}),
  };
}

/**
 * Calcula SHA-256 hex de ArrayBuffer, Uint8Array ou Blob.
 * Em ambiente sem `crypto.subtle`, usa fallback determinístico de 64 hex chars.
 */
export async function computeBinarySha256Hex(input) {
  let bytes;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else if (input && typeof input.arrayBuffer === 'function') {
    bytes = new Uint8Array(await input.arrayBuffer());
  } else {
    bytes = new TextEncoder().encode(String(input ?? ''));
  }

  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle?.digest) {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hashBuffer), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Fallback determinístico caso crypto.subtle não exista (ex.: contexto HTTP inseguro antigo)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < bytes.length; i += 1) {
    const v = bytes[i];
    h1 = Math.imul(h1 ^ v, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (v + (i & 255)), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (v * 31), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (v + 17), 0x27d4eb2f) >>> 0;
  }
  const part = [h1, h2, h3, h4].map((n) => n.toString(16).padStart(8, '0')).join('');
  return `${part}${bytes.length.toString(16).padStart(32, '0')}`;
}

export async function requestPersistentStorageOnFirstImport(
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null
) {
  if (persistentStorageRequested) {
    return { supported: Boolean(navigatorObj?.storage?.persist), persisted: null, alreadyRequested: true };
  }
  persistentStorageRequested = true;
  if (!navigatorObj?.storage || typeof navigatorObj.storage.persist !== 'function') {
    return { supported: false, persisted: false, alreadyRequested: false };
  }
  try {
    const persisted = Boolean(await navigatorObj.storage.persist());
    return { supported: true, persisted, alreadyRequested: false };
  } catch {
    return { supported: true, persisted: false, alreadyRequested: false };
  }
}

/**
 * Remove qualquer binário (`blob`, buffers e capas data: URL) para exportação em
 * `omniprism-backup-v2`. Mantém apenas metadados e `hasLocalFile`.
 */
export function stripBookFileForBackup(book = {}) {
  if (!book || typeof book !== 'object') return null;
  const normalized = normalizeBookFileRecord({ ...book, blob: book.blob ?? null });
  return {
    id: normalized.id,
    workId: normalized.workId,
    title: normalized.title,
    author: normalized.author,
    language: normalized.language,
    format: normalized.format,
    mimeType: normalized.mimeType,
    size: normalized.size,
    contentHash: normalized.contentHash,
    hasLocalFile: Boolean(book.blob != null || book.hasLocalFile === true),
    preferredEngine: normalized.preferredEngine,
    drmStatus: normalized.drmStatus,
    drmType: normalized.drmType,
    epubInspectedAt: normalized.epubInspectedAt,
    epubDiagnostics: normalized.epubDiagnostics,
    locator: normalized.locator,
    currentPage: normalized.currentPage,
    totalPages: normalized.totalPages,
    progressPct: normalized.progressPct,
    status: normalized.status,
    bookmarks: normalized.bookmarks,
    highlights: normalized.highlights,
    vocabulary: normalized.vocabulary,
    startedReadingAt: normalized.startedReadingAt || null,
    firstCompletedAt: normalized.firstCompletedAt || null,
    rereads: normalized.rereads || [],
    ...(normalized.metadataOverrides
      ? {
          metadataOverrides: {
            ...normalized.metadataOverrides,
            coverDataUrl: undefined,
          },
        }
      : {}),
    ...(normalized.lastSentToKindleAt
      ? { lastSentToKindleAt: normalized.lastSentToKindleAt }
      : {}),
    ...(normalized.lastSentFormat ? { lastSentFormat: normalized.lastSentFormat } : {}),
    ...(normalized.lastSentVia ? { lastSentVia: normalized.lastSentVia } : {}),
    ...(normalized.sendHistory ? { sendHistory: normalized.sendHistory } : {}),
    importedAt: normalized.importedAt,
    lastReadAt: normalized.lastReadAt,
    updatedAt: normalized.updatedAt,
  };
}

// =============================================================================
// Low-level IDB helpers
// =============================================================================

function idbPutRecord(db, storeName, record) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve({ ok: true });
      tx.onerror = () => reject(tx.error || new Error('IDB put failed'));
      tx.onabort = () => reject(tx.error || new Error('IDB transaction aborted'));
    } catch (err) {
      reject(err);
    }
  });
}

function idbGetAllRecords(db, storeName) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error || new Error('IDB read failed'));
    } catch (err) {
      reject(err);
    }
  });
}

function idbGetRecord(db, storeName, key) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('IDB get failed'));
    } catch (err) {
      reject(err);
    }
  });
}

function idbDeleteRecord(db, storeName, key) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('IDB delete failed'));
      tx.onabort = () => reject(tx.error || new Error('IDB delete aborted'));
    } catch (err) {
      reject(err);
    }
  });
}

async function openLibraryDb(idbFactory = null) {
  const db = await openRelationalDb(idbFactory);
  if (!db) return null;
  if (
    !db.objectStoreNames?.contains?.(RELATIONAL_STORES.bookFiles) ||
    !db.objectStoreNames?.contains?.(RELATIONAL_STORES.readingSessions)
  ) {
    db.close?.();
    return null;
  }
  return db;
}

// =============================================================================
// CRUD de `book_files`
// =============================================================================

export async function listBookFiles({ idbFactory = null, includeBlob = false } = {}) {
  const db = await openLibraryDb(idbFactory);
  let records = [];
  if (db) {
    try {
      records = await idbGetAllRecords(db, RELATIONAL_STORES.bookFiles);
    } catch {
      records = Array.from(memoryBookFiles.values());
    } finally {
      db.close?.();
    }
  } else {
    records = Array.from(memoryBookFiles.values());
  }

  return records
    .map((rec) => {
      const norm = normalizeBookFileRecord(rec);
      if (includeBlob) return norm;
      const { blob: _ignoredBlob, ...meta } = norm;
      return { ...meta, hasLocalFile: Boolean(rec.blob != null) };
    })
    .sort((a, b) => {
      const tA = Date.parse(a.lastReadAt || a.updatedAt || a.importedAt || '') || 0;
      const tB = Date.parse(b.lastReadAt || b.updatedAt || b.importedAt || '') || 0;
      return tB - tA;
    });
}

export async function getBookFileById(bookId, { idbFactory = null, includeBlob = true } = {}) {
  const cleanId = String(bookId || '').trim();
  if (!cleanId) return null;

  const db = await openLibraryDb(idbFactory);
  let raw = null;
  if (db) {
    try {
      raw = await idbGetRecord(db, RELATIONAL_STORES.bookFiles, cleanId);
    } catch {
      raw = memoryBookFiles.get(cleanId) || null;
    } finally {
      db.close?.();
    }
  } else {
    raw = memoryBookFiles.get(cleanId) || null;
  }

  if (!raw) return null;
  const norm = normalizeBookFileRecord(raw);
  if (includeBlob) return norm;
  const { blob: _ignoredBlob, ...meta } = norm;
  return { ...meta, hasLocalFile: Boolean(raw.blob != null) };
}

export async function findBookFileByHash(contentHash, { idbFactory = null, includeBlob = false } = {}) {
  const cleanHash = String(contentHash || '').trim().toLowerCase();
  if (!cleanHash) return null;
  const all = await listBookFiles({ idbFactory, includeBlob });
  return all.find((b) => b.contentHash && b.contentHash === cleanHash) || null;
}

export async function putBookFileRaw(record, { idbFactory = null } = {}) {
  const normalized = normalizeBookFileRecord(record);
  const db = await openLibraryDb(idbFactory);

  if (db) {
    try {
      await idbPutRecord(db, RELATIONAL_STORES.bookFiles, normalized);
      memoryBookFiles.set(normalized.id, normalized);
      return { ok: true, persisted: true, book: normalized };
    } catch (err) {
      if (isStorageQuotaError(err)) {
        return {
          ok: false,
          persisted: false,
          quotaExceeded: true,
          error:
            'Espaço de armazenamento do navegador cheio. Remova arquivos antigos da Biblioteca ou libere espaço no aparelho antes de importar novos livros.',
        };
      }
      return {
        ok: false,
        persisted: false,
        quotaExceeded: false,
        error: 'Não foi possível salvar o livro no armazenamento local do navegador.',
      };
    } finally {
      db.close?.();
    }
  }

  memoryBookFiles.set(normalized.id, normalized);
  return { ok: true, persisted: false, book: normalized };
}

/**
 * Salva um novo livro em `book_files` com:
 * - chamada única a `navigator.storage.persist()` no 1º import
 * - detecção de duplicata por `contentHash` (SHA-256)
 * - religação automática se o livro já existir sem arquivo local (após restauração de backup)
 * - alerta para arquivos maiores que 200 MB
 */
export async function saveImportedBookFile(
  rawRecord,
  { idbFactory = null, navigatorObj = typeof navigator !== 'undefined' ? navigator : null } = {}
) {
  await requestPersistentStorageOnFirstImport(navigatorObj);

  const nowIso = new Date().toISOString();
  const contentHash =
    String(rawRecord?.contentHash || '').trim().toLowerCase() ||
    (rawRecord?.blob ? await computeBinarySha256Hex(rawRecord.blob) : '');

  const largeFileWarning = checkLargeBookFileWarning(rawRecord?.size || rawRecord?.blob?.size || 0);

  if (contentHash) {
    const existing = await findBookFileByHash(contentHash, { idbFactory, includeBlob: true });
    if (existing) {
      if (!existing.hasLocalFile && rawRecord?.blob != null) {
        const relinked = normalizeBookFileRecord(
          {
            ...existing,
            blob: rawRecord.blob,
            hasLocalFile: true,
            size: rawRecord.size || existing.size,
            mimeType: rawRecord.mimeType || existing.mimeType,
            coverDataUrl: existing.coverDataUrl || rawRecord.coverDataUrl || '',
            totalPages: existing.totalPages || rawRecord.totalPages || null,
            updatedAt: nowIso,
          },
          { nowIso }
        );
        const putRes = await putBookFileRaw(relinked, { idbFactory });
        if (!putRes.ok) return putRes;
        return {
          ok: true,
          status: 'relinked',
          duplicate: false,
          largeFileWarning,
          book: putRes.book,
        };
      }

      return {
        ok: false,
        status: 'duplicate',
        duplicate: true,
        existingBook: existing,
        largeFileWarning,
        error: `“${existing.title}” já está na sua Biblioteca (arquivo duplicado ignorado).`,
      };
    }
  }

  const candidate = normalizeBookFileRecord(
    {
      ...rawRecord,
      contentHash,
      importedAt: rawRecord?.importedAt || nowIso,
      updatedAt: rawRecord?.updatedAt || nowIso,
    },
    { nowIso }
  );

  const putRes = await putBookFileRaw(candidate, { idbFactory });
  if (!putRes.ok) return putRes;

  return {
    ok: true,
    status: 'imported',
    duplicate: false,
    largeFileWarning,
    book: putRes.book,
  };
}

/**
 * Religa um arquivo reimportado a um item sem arquivo local (restaurado via backup),
 * preservando 100% do progresso, locator, destaques, marcadores, vocabulário e vínculo.
 */
export async function relinkBookFile(
  targetBookId,
  fileData = {},
  { idbFactory = null, navigatorObj = typeof navigator !== 'undefined' ? navigator : null } = {}
) {
  await requestPersistentStorageOnFirstImport(navigatorObj);

  const nowIso = new Date().toISOString();
  const incomingHash =
    String(fileData.contentHash || '').trim().toLowerCase() ||
    (fileData.blob ? await computeBinarySha256Hex(fileData.blob) : '');

  let target = targetBookId
    ? await getBookFileById(targetBookId, { idbFactory, includeBlob: true })
    : null;

  let matchMethod = 'explicit';

  if (!target && incomingHash) {
    const all = await listBookFiles({ idbFactory, includeBlob: true });
    target = all.find((b) => !b.hasLocalFile && b.contentHash && b.contentHash === incomingHash) || null;
    if (target) matchMethod = 'hash';
  }

  if (!target && fileData.title) {
    const normTitle = normalizeBookTitleForMatch(fileData.title);
    if (normTitle) {
      const all = await listBookFiles({ idbFactory, includeBlob: true });
      const titleMatches = all.filter(
        (b) => !b.hasLocalFile && normalizeBookTitleForMatch(b.title) === normTitle
      );
      if (titleMatches.length === 1) {
        target = titleMatches[0];
        matchMethod = 'title';
      }
    }
  }

  if (!target) {
    return {
      ok: false,
      error: 'Não encontramos o livro correspondente na Biblioteca para religar este arquivo.',
    };
  }

  if (target.contentHash && incomingHash && target.contentHash === incomingHash) {
    matchMethod = 'hash';
  } else if (
    fileData.title &&
    normalizeBookTitleForMatch(target.title) === normalizeBookTitleForMatch(fileData.title)
  ) {
    matchMethod = 'title';
  }

  const relinked = normalizeBookFileRecord(
    {
      ...target,
      blob: fileData.blob ?? target.blob,
      hasLocalFile: Boolean(fileData.blob ?? target.blob),
      size: fileData.size || target.size,
      mimeType: fileData.mimeType || target.mimeType,
      format: fileData.format || target.format,
      contentHash: incomingHash || target.contentHash,
      coverDataUrl: fileData.coverDataUrl || target.coverDataUrl || '',
      totalPages: target.totalPages || fileData.totalPages || null,
      updatedAt: nowIso,
    },
    { nowIso }
  );

  const putRes = await putBookFileRaw(relinked, { idbFactory });
  if (!putRes.ok) return putRes;

  return {
    ok: true,
    matchMethod,
    largeFileWarning: checkLargeBookFileWarning(relinked.size),
    book: putRes.book,
  };
}

export async function updateBookFileMetadata(bookId, patch = {}, { idbFactory = null } = {}) {
  const existing = await getBookFileById(bookId, { idbFactory, includeBlob: true });
  if (!existing) {
    return { ok: false, error: 'Livro não encontrado na Biblioteca local.' };
  }

  const nowIso = patch.updatedAt || new Date().toISOString();
  const next = normalizeBookFileRecord(
    {
      ...existing,
      ...patch,
      id: existing.id,
      blob: patch.blob !== undefined ? patch.blob : existing.blob,
      updatedAt: nowIso,
    },
    { nowIso }
  );

  return putBookFileRaw(next, { idbFactory });
}

export async function deleteBookFile(bookId, { idbFactory = null } = {}) {
  const cleanId = String(bookId || '').trim();
  if (!cleanId) return { ok: false };

  memoryBookFiles.delete(cleanId);
  const db = await openLibraryDb(idbFactory);
  if (db) {
    try {
      await idbDeleteRecord(db, RELATIONAL_STORES.bookFiles, cleanId);
      return { ok: true, persisted: true };
    } catch {
      return { ok: false, persisted: false };
    } finally {
      db.close?.();
    }
  }
  return { ok: true, persisted: false };
}

// =============================================================================
// CRUD de `reading_sessions`
// =============================================================================

export async function saveBookReadingSession(
  rawSession,
  { idbFactory = null, coalesce = true, coalesceGapMs = SESSION_COALESCE_GAP_MS } = {}
) {
  let session = normalizeBookReadingSession(rawSession);
  if (!session.bookId) {
    return { ok: false, error: 'Sessão de leitura sem identificador de livro.' };
  }

  let coalesced = false;
  if (coalesce && session.activeMs !== undefined) {
    const existingForBook = await listBookReadingSessions({
      idbFactory,
      bookId: session.bookId,
    });
    const candidate = existingForBook.find(
      (prev) =>
        prev.id !== session.id &&
        canCoalesceReadingSessions(prev, session, { gapMs: coalesceGapMs })
    );
    if (candidate) {
      session = normalizeBookReadingSession(mergeCoalescedSessions(candidate, session));
      coalesced = true;
    }
  }

  const db = await openLibraryDb(idbFactory);
  if (db) {
    try {
      await idbPutRecord(db, RELATIONAL_STORES.readingSessions, session);
      memoryBookSessions.set(session.id, session);
      return { ok: true, persisted: true, coalesced, session };
    } catch (err) {
      if (isStorageQuotaError(err)) {
        return {
          ok: false,
          quotaExceeded: true,
          error: 'Espaço de armazenamento cheio ao salvar sessão de leitura.',
        };
      }
      return { ok: false, error: 'Falha ao salvar sessão de leitura.' };
    } finally {
      db.close?.();
    }
  }

  memoryBookSessions.set(session.id, session);
  return { ok: true, persisted: false, coalesced, session };
}

export async function listBookReadingSessions({ idbFactory = null, bookId = null } = {}) {
  const db = await openLibraryDb(idbFactory);
  let records = [];
  if (db) {
    try {
      records = await idbGetAllRecords(db, RELATIONAL_STORES.readingSessions);
    } catch {
      records = Array.from(memoryBookSessions.values());
    } finally {
      db.close?.();
    }
  } else {
    records = Array.from(memoryBookSessions.values());
  }

  const normalized = records.map((r) => normalizeBookReadingSession(r));
  const filtered = bookId ? normalized.filter((r) => r.bookId === String(bookId)) : normalized;
  return filtered.sort(
    (a, b) => (Date.parse(b.endedAt || b.startedAt) || 0) - (Date.parse(a.endedAt || a.startedAt) || 0)
  );
}

// =============================================================================
// Destaques (merge + exportação)
// =============================================================================

function highlightDedupKey(h) {
  if (h?.clippingHash) {
    return `hash::${String(h.clippingHash).trim().toLowerCase()}`;
  }
  const normText = String(h?.text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const normNote = String(h?.note || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const loc = String(h?.location || h?.page || '').trim().toLowerCase();
  return `${h?.type || 'highlight'}::${loc}::${normText}::${normNote}`;
}

export function mergeBookHighlights(existingList = [], incomingList = []) {
  const map = new Map();
  const contentKeys = new Set();
  const contentFingerprint = (h) => {
    const normText = String(h?.text || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
    const normNote = String(h?.note || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
    const loc = String(h?.location || h?.page || '').trim().toLowerCase();
    return `${h?.type || 'highlight'}::${loc}::${normText}::${normNote}`;
  };

  for (const h of Array.isArray(existingList) ? existingList : []) {
    const norm = normalizeHighlightEntry(h);
    if (!norm) continue;
    map.set(highlightDedupKey(norm), norm);
    contentKeys.add(contentFingerprint(norm));
  }
  for (const h of Array.isArray(incomingList) ? incomingList : []) {
    const norm = normalizeHighlightEntry(h);
    if (!norm) continue;
    const key = highlightDedupKey(norm);
    const cKey = contentFingerprint(norm);
    if (!map.has(key) && !contentKeys.has(cKey)) {
      map.set(key, norm);
      contentKeys.add(cKey);
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0)
  );
}

export function formatHighlightsForExport(book = {}) {
  const highlights = Array.isArray(book.highlights) ? book.highlights : [];
  const header = [
    `# ${book.title || 'Livro sem título'}`,
    book.author ? `Autor: ${book.author}` : null,
    `Destaques e notas: ${highlights.length}`,
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');

  if (highlights.length === 0) {
    return `${header}Nenhum destaque registrado ainda.\n`;
  }

  const blocks = highlights.map((item, idx) => {
    const metaParts = [];
    if (item.type === 'note') metaParts.push('Nota');
    else if (item.type === 'bookmark') metaParts.push('Marcador');
    else metaParts.push('Destaque');

    if (item.location) metaParts.push(`Pos. ${item.location}`);
    else if (Number(item.page) > 0) metaParts.push(`Pág. ${item.page}`);

    const originLabel = formatHighlightEngineLabel(item);
    if (originLabel) metaParts.push(originLabel);

    const lines = [`## ${idx + 1}. ${metaParts.join(' · ')}`];
    if (item.text) lines.push(`> ${item.text}`);
    if (item.note) lines.push(`Nota: ${item.note}`);
    return lines.join('\n');
  });

  return `${header}${blocks.join('\n\n')}\n`;
}

// =============================================================================
// Backup (somente metadados, sem blob)
// =============================================================================

export async function listBookFilesForBackup({ idbFactory = null } = {}) {
  const books = await listBookFiles({ idbFactory, includeBlob: true });
  return books.map((b) => stripBookFileForBackup(b)).filter(Boolean);
}

export async function restoreBookFilesFromBackup(
  incomingBookFiles = [],
  { idbFactory = null, mode = 'merge' } = {}
) {
  const incoming = Array.isArray(incomingBookFiles) ? incomingBookFiles.filter(Boolean) : [];
  if (incoming.length === 0) {
    return { ok: true, restored: 0, missingFilesCount: 0 };
  }

  const existingBooks = await listBookFiles({ idbFactory, includeBlob: true });
  const byId = new Map(existingBooks.map((b) => [b.id, b]));
  const byHash = new Map(
    existingBooks.filter((b) => b.contentHash).map((b) => [b.contentHash, b])
  );

  let restored = 0;
  let missingFilesCount = 0;

  for (const raw of incoming) {
    const stripped = stripBookFileForBackup(raw);
    if (!stripped) continue;

    const existing =
      byId.get(stripped.id) || (stripped.contentHash ? byHash.get(stripped.contentHash) : null);

    if (existing && existing.blob != null) {
      const existingMs = Date.parse(existing.updatedAt || '') || 0;
      const incomingMs = Date.parse(stripped.updatedAt || '') || 0;
      const incomingWins = mode === 'replace' || incomingMs > existingMs;

      const mergedStart = [existing.startedReadingAt, stripped.startedReadingAt]
        .filter(Boolean)
        .sort()[0] || null;
      const mergedFirstCompleted = [existing.firstCompletedAt, stripped.firstCompletedAt]
        .filter(Boolean)
        .sort()[0] || null;
      const mergedRereads = normalizeRereadsList([
        ...(Array.isArray(existing.rereads) ? existing.rereads : []),
        ...(Array.isArray(stripped.rereads) ? stripped.rereads : []),
      ]);

      const merged = normalizeBookFileRecord({
        ...existing,
        ...(incomingWins
          ? {
              workId: stripped.workId ?? existing.workId,
              locator: stripped.locator ?? existing.locator,
              currentPage: stripped.currentPage,
              totalPages: stripped.totalPages ?? existing.totalPages,
              progressPct: stripped.progressPct,
              status: stripped.status,
              lastReadAt: stripped.lastReadAt || existing.lastReadAt,
              updatedAt: stripped.updatedAt || existing.updatedAt,
            }
          : {}),
        startedReadingAt: mergedStart,
        firstCompletedAt: mergedFirstCompleted,
        rereads: mergedRereads,
        blob: existing.blob,
        hasLocalFile: true,
        coverDataUrl: existing.coverDataUrl || '',
        highlights: mergeBookHighlights(existing.highlights, stripped.highlights),
        bookmarks: mergeUniqueByKey(
          existing.bookmarks,
          stripped.bookmarks,
          (x) =>
            x?.id ||
            x?.cfi ||
            (typeof x?.locator === 'string'
              ? x.locator
              : x?.locator?.cfi ||
                (x?.locator?.chapterIndex !== undefined
                  ? `ch:${x.locator.chapterIndex}:${x.locator.charOffset || 0}`
                  : null)) ||
            x?.page
        ),
        vocabulary: mergeUniqueByKey(
          existing.vocabulary,
          stripped.vocabulary,
          (x) => String(x?.word || '').trim().toLowerCase()
        ),
      });

      const res = await putBookFileRaw(merged, { idbFactory });
      if (res.ok) restored += 1;
    } else {
      // Outro aparelho sem o arquivo binário: mantém metadados, progresso, destaques e vocabulário
      const missingRecord = normalizeBookFileRecord({
        ...stripped,
        blob: null,
        hasLocalFile: false,
        coverDataUrl: '',
      });
      const res = await putBookFileRaw(missingRecord, { idbFactory });
      if (res.ok) {
        restored += 1;
        missingFilesCount += 1;
      }
    }
  }

  return { ok: true, restored, missingFilesCount };
}

function mergeUniqueByKey(curr = [], inc = [], keyFn) {
  const map = new Map();
  for (const item of [...(Array.isArray(curr) ? curr : []), ...(Array.isArray(inc) ? inc : [])]) {
    if (!item) continue;
    const k = String(keyFn(item) || createUuid());
    if (!map.has(k)) {
      map.set(k, item);
    } else if (typeof item === 'object') {
      const prev = map.get(k);
      if (prev && typeof prev === 'object') {
        const merged = { ...prev };
        for (const [field, val] of Object.entries(item)) {
          if (
            (merged[field] === undefined || merged[field] === null || merged[field] === '') &&
            val !== undefined &&
            val !== null &&
            val !== ''
          ) {
            merged[field] = val;
          }
        }
        map.set(k, merged);
      }
    }
  }
  return Array.from(map.values());
}

// =============================================================================
// Vínculo e Sync de Metadados com Obra do Catálogo (`public.catalog_works`)
// =============================================================================

function resolveTimestampMs(value) {
  if (!value) return 0;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/**
 * Resolve sincronização de metadados entre um livro local (`book_files`) e
 * uma obra catalogada (`works` / `public.catalog_works`), seguindo exatamente
 * o mesmo critério do sync atual: maior `updated_at` vence.
 *
 * Sincroniza APENAS `currentPage`, `totalPages`, `status` e `updated_at`.
 * NUNCA envia `blob`, capa binária ou hash ao catálogo/Supabase.
 */
export function resolveLinkedBookCatalogSync(book, work, { preferBookOnTie = false, nowIso = null } = {}) {
  if (!book || !work) {
    return { winner: 'none', bookPatch: null, workPatch: null };
  }

  const bookMs = resolveTimestampMs(book.updatedAt);
  const workMs = resolveTimestampMs(work.updatedAt || work.updated_at);
  const workCurrentPage = Math.max(0, Math.round(Number(work.pagesRead ?? work.currentPage) || 0));
  const workTotalPages = Number(work.totalPages) > 0 ? Math.round(Number(work.totalPages)) : null;
  const bookCurrentPage = Math.max(0, Math.round(Number(book.currentPage) || 0));
  const bookTotalPages = Number(book.totalPages) > 0 ? Math.round(Number(book.totalPages)) : null;

  const bookWins = bookMs > workMs || (bookMs === workMs && preferBookOnTie);

  const mergedStarted =
    [book.startedReadingAt, work.startedReadingAt, work.startDate]
      .filter(Boolean)
      .map((d) => formatLocalDateISO(d))
      .sort()[0] || null;
  const mergedFirstCompleted =
    [
      book.firstCompletedAt,
      work.firstCompletedAt,
      String(work.status || '').toLowerCase() === 'completed' ? work.completedDate : null,
    ]
      .filter(Boolean)
      .map((d) => formatLocalDateISO(d))
      .sort()[0] || null;
  const mergedRereads = normalizeRereadsList([
    ...(Array.isArray(book.rereads) ? book.rereads : []),
    ...(Array.isArray(work.rereads) ? work.rereads : []),
  ]);

  if (bookWins) {
    const resolvedTotal = bookTotalPages ?? workTotalPages;
    const nextUpdatedAt = nowIso || book.updatedAt || new Date().toISOString();
    const mappedStatus = bookStatusToCatalogStatus(book.status);
    return {
      winner: 'book',
      bookPatch: {
        workId: String(work.id),
        totalPages: resolvedTotal,
        progressPct: computeBookProgressPct(bookCurrentPage, resolvedTotal, book.progressPct),
        ...(mergedStarted ? { startedReadingAt: mergedStarted } : {}),
        ...(mergedFirstCompleted ? { firstCompletedAt: mergedFirstCompleted } : {}),
        ...(mergedRereads.length > 0 ? { rereads: mergedRereads } : {}),
        updatedAt: nextUpdatedAt,
      },
      workPatch: {
        pagesRead: bookCurrentPage,
        currentPage: bookCurrentPage,
        totalPages: resolvedTotal,
        status: mappedStatus,
        ...(mergedStarted ? { startedReadingAt: mergedStarted, startDate: work.startDate || mergedStarted } : {}),
        ...(mergedFirstCompleted ? { firstCompletedAt: mergedFirstCompleted } : {}),
        ...(mergedRereads.length > 0 ? { rereads: mergedRereads } : {}),
        updatedAt: nextUpdatedAt,
        updated_at: nextUpdatedAt,
      },
    };
  }

  if (workMs > bookMs) {
    const resolvedTotal = workTotalPages ?? bookTotalPages;
    const nextUpdatedAt = work.updatedAt || work.updated_at || new Date().toISOString();
    const mappedBookStatus = catalogStatusToBookStatus(work.status);
    return {
      winner: 'catalog',
      bookPatch: {
        workId: String(work.id),
        currentPage: workCurrentPage,
        totalPages: resolvedTotal,
        progressPct: computeBookProgressPct(workCurrentPage, resolvedTotal, book.progressPct),
        status: mappedBookStatus,
        ...(mergedStarted ? { startedReadingAt: mergedStarted } : {}),
        ...(mergedFirstCompleted ? { firstCompletedAt: mergedFirstCompleted } : {}),
        ...(mergedRereads.length > 0 ? { rereads: mergedRereads } : {}),
        updatedAt: nextUpdatedAt,
      },
      workPatch: null,
    };
  }

  return {
    winner: 'equal',
    bookPatch: {
      workId: String(work.id),
      totalPages: bookTotalPages ?? workTotalPages,
      ...(mergedStarted ? { startedReadingAt: mergedStarted } : {}),
      ...(mergedFirstCompleted ? { firstCompletedAt: mergedFirstCompleted } : {}),
      ...(mergedRereads.length > 0 ? { rereads: mergedRereads } : {}),
    },
    workPatch: null,
  };
}

export async function linkBookToCatalogWork(
  bookId,
  work,
  { idbFactory = null, nowIso = new Date().toISOString() } = {}
) {
  if (!work?.id) {
    return { ok: false, error: 'Selecione uma obra válida do Catálogo de Leitura.' };
  }
  const existing = await getBookFileById(bookId, { idbFactory, includeBlob: true });
  if (!existing) {
    return { ok: false, error: 'Livro não encontrado na Biblioteca local.' };
  }

  const bookHasProgress = existing.currentPage > 0 || existing.status === 'completed';
  const workHasProgress =
    Number(work.pagesRead ?? work.currentPage ?? 0) > 0 || work.status === 'completed';

  // Ao vincular explicitamente: se o livro local tem progresso ou é mais recente, envia ao catálogo com novo updated_at;
  // se a obra catalogada é mais recente e tem progresso, puxa dela; mas SEMPRE marca o vínculo com updatedAt.
  const resolution = resolveLinkedBookCatalogSync(existing, work, {
    preferBookOnTie: bookHasProgress || !workHasProgress,
    nowIso,
  });

  const bookPatch = {
    ...(resolution.bookPatch || {}),
    workId: String(work.id),
    updatedAt:
      resolution.winner === 'catalog'
        ? resolution.bookPatch?.updatedAt || nowIso
        : nowIso,
  };

  const saved = await updateBookFileMetadata(existing.id, bookPatch, { idbFactory });
  if (!saved.ok) return saved;

  // Garante workPatch com updated_at atualizado quando o livro vence ou quando o vínculo atualiza o catálogo
  const workPatch =
    resolution.workPatch ||
    (bookHasProgress
      ? {
          pagesRead: saved.book.currentPage,
          currentPage: saved.book.currentPage,
          totalPages: saved.book.totalPages ?? work.totalPages ?? null,
          status: bookStatusToCatalogStatus(saved.book.status),
          updatedAt: nowIso,
          updated_at: nowIso,
        }
      : {
          pagesRead: Math.max(0, Math.round(Number(work.pagesRead ?? work.currentPage) || 0)),
          currentPage: Math.max(0, Math.round(Number(work.pagesRead ?? work.currentPage) || 0)),
          totalPages: work.totalPages ?? saved.book.totalPages ?? null,
          status: work.status || bookStatusToCatalogStatus(saved.book.status),
          updatedAt: nowIso,
          updated_at: nowIso,
        });

  return {
    ok: true,
    winner: resolution.winner,
    book: saved.book,
    workPatch,
  };
}

export async function unlinkBookFromCatalogWork(bookId, { idbFactory = null } = {}) {
  return updateBookFileMetadata(
    bookId,
    { workId: null, updatedAt: new Date().toISOString() },
    { idbFactory }
  );
}

// =============================================================================
// Coleções da Minha Biblioteca (`library_collections` no IndexedDB v5)
// Metadados puros sem binários; alterar coleções nunca altera o arquivo original.
// =============================================================================

export function normalizeLibraryCollection(
  raw = {},
  { nowIso = new Date().toISOString() } = {}
) {
  const name = String(raw.name || '').trim().slice(0, 80);
  const rawBookIds = Array.isArray(raw.bookIds) ? raw.bookIds : [];
  const bookIds = Array.from(
    new Set(rawBookIds.map((id) => String(id || '').trim()).filter(Boolean))
  );
  const createdAt = raw.createdAt || nowIso;
  const updatedAt = raw.updatedAt || createdAt;
  return {
    id: String(raw.id || createUuid()),
    name,
    bookIds,
    createdAt,
    updatedAt,
  };
}

async function putLibraryCollectionRaw(record, { idbFactory = null } = {}) {
  const normalized = normalizeLibraryCollection(record);
  memoryLibraryCollections.set(normalized.id, normalized);
  const db = await openLibraryDb(idbFactory);
  if (db) {
    try {
      await idbPutRecord(db, RELATIONAL_STORES.libraryCollections, normalized);
      return { ok: true, persisted: true, collection: normalized };
    } catch {
      // Fallback em memória já atualizado
    } finally {
      db.close?.();
    }
  }
  return { ok: true, persisted: false, collection: normalized };
}

export async function listLibraryCollections({ idbFactory = null } = {}) {
  const db = await openLibraryDb(idbFactory);
  let records = [];
  if (db) {
    try {
      records = await idbGetAllRecords(db, RELATIONAL_STORES.libraryCollections);
    } catch {
      records = Array.from(memoryLibraryCollections.values());
    } finally {
      db.close?.();
    }
  } else {
    records = Array.from(memoryLibraryCollections.values());
  }

  return records
    .map((r) => normalizeLibraryCollection(r))
    .filter((c) => Boolean(c.name))
    .sort((a, b) => {
      const tDiff = (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0);
      if (tDiff !== 0) return tDiff;
      return a.name.localeCompare(b.name, 'pt-BR');
    });
}

export async function createLibraryCollection(
  name,
  { bookIds = [], idbFactory = null, nowIso = new Date().toISOString() } = {}
) {
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) {
    return { ok: false, error: 'Informe um nome para a coleção.' };
  }
  const existing = await listLibraryCollections({ idbFactory });
  const dup = existing.find(
    (c) => normalizeBookTitleForMatch(c.name) === normalizeBookTitleForMatch(cleanName)
  );
  if (dup) {
    return { ok: false, duplicate: true, collection: dup, error: 'Já existe uma coleção com esse nome.' };
  }

  const record = normalizeLibraryCollection(
    {
      id: createUuid(),
      name: cleanName,
      bookIds,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    { nowIso }
  );
  return putLibraryCollectionRaw(record, { idbFactory });
}

export async function renameLibraryCollection(
  collectionId,
  nextName,
  { idbFactory = null, nowIso = new Date().toISOString() } = {}
) {
  const cleanName = String(nextName || '').trim().slice(0, 80);
  if (!cleanName) {
    return { ok: false, error: 'Informe um nome válido para a coleção.' };
  }
  const all = await listLibraryCollections({ idbFactory });
  const target = all.find((c) => c.id === String(collectionId));
  if (!target) {
    return { ok: false, error: 'Coleção não encontrada.' };
  }
  return putLibraryCollectionRaw(
    {
      ...target,
      name: cleanName,
      updatedAt: nowIso,
    },
    { idbFactory }
  );
}

export async function deleteLibraryCollection(collectionId, { idbFactory = null } = {}) {
  const cleanId = String(collectionId || '').trim();
  if (!cleanId) return { ok: false, error: 'ID da coleção inválido.' };
  memoryLibraryCollections.delete(cleanId);
  const db = await openLibraryDb(idbFactory);
  if (db) {
    try {
      await idbDeleteRecord(db, RELATIONAL_STORES.libraryCollections, cleanId);
      return { ok: true, persisted: true };
    } catch {
      // Fallback em memória já removido
    } finally {
      db.close?.();
    }
  }
  return { ok: true, persisted: false };
}

export async function addBookToLibraryCollection(
  collectionId,
  bookId,
  { idbFactory = null, nowIso = new Date().toISOString() } = {}
) {
  const cleanBookId = String(bookId || '').trim();
  if (!cleanBookId) return { ok: false, error: 'Livro inválido.' };
  const all = await listLibraryCollections({ idbFactory });
  const target = all.find((c) => c.id === String(collectionId));
  if (!target) return { ok: false, error: 'Coleção não encontrada.' };
  const nextIds = Array.from(new Set([...target.bookIds, cleanBookId]));
  return putLibraryCollectionRaw(
    { ...target, bookIds: nextIds, updatedAt: nowIso },
    { idbFactory }
  );
}

export async function removeBookFromLibraryCollection(
  collectionId,
  bookId,
  { idbFactory = null, nowIso = new Date().toISOString() } = {}
) {
  const cleanBookId = String(bookId || '').trim();
  const all = await listLibraryCollections({ idbFactory });
  const target = all.find((c) => c.id === String(collectionId));
  if (!target) return { ok: false, error: 'Coleção não encontrada.' };
  const nextIds = target.bookIds.filter((id) => id !== cleanBookId);
  return putLibraryCollectionRaw(
    { ...target, bookIds: nextIds, updatedAt: nowIso },
    { idbFactory }
  );
}

export async function toggleBookInLibraryCollection(
  collectionId,
  bookId,
  { idbFactory = null, nowIso = new Date().toISOString() } = {}
) {
  const cleanBookId = String(bookId || '').trim();
  if (!cleanBookId) return { ok: false, error: 'Livro inválido.' };
  const all = await listLibraryCollections({ idbFactory });
  const target = all.find((c) => c.id === String(collectionId));
  if (!target) return { ok: false, error: 'Coleção não encontrada.' };
  const alreadyIn = target.bookIds.includes(cleanBookId);
  const nextIds = alreadyIn
    ? target.bookIds.filter((id) => id !== cleanBookId)
    : [...target.bookIds, cleanBookId];
  const saved = await putLibraryCollectionRaw(
    { ...target, bookIds: nextIds, updatedAt: nowIso },
    { idbFactory }
  );
  return { ...saved, included: !alreadyIn };
}

export async function restoreLibraryCollectionsFromBackup(
  incomingCollections = [],
  { idbFactory = null, mode = 'merge' } = {}
) {
  const incoming = Array.isArray(incomingCollections) ? incomingCollections.filter(Boolean) : [];
  if (incoming.length === 0) {
    return { ok: true, restored: 0 };
  }

  const existing = await listLibraryCollections({ idbFactory });
  const byId = new Map(existing.map((c) => [c.id, c]));
  const byNormName = new Map(
    existing.map((c) => [normalizeBookTitleForMatch(c.name), c])
  );

  let restored = 0;
  for (const raw of incoming) {
    const clean = normalizeLibraryCollection(raw);
    if (!clean.name) continue;
    const match = byId.get(clean.id) || byNormName.get(normalizeBookTitleForMatch(clean.name));
    const merged =
      match && mode !== 'replace'
        ? normalizeLibraryCollection({
            ...match,
            name: clean.name || match.name,
            bookIds: Array.from(new Set([...match.bookIds, ...clean.bookIds])),
            updatedAt:
              (Date.parse(clean.updatedAt || '') || 0) > (Date.parse(match.updatedAt || '') || 0)
                ? clean.updatedAt
                : match.updatedAt,
          })
        : clean;
    const res = await putLibraryCollectionRaw(merged, { idbFactory });
    if (res.ok) restored += 1;
  }

  return { ok: true, restored };
}
