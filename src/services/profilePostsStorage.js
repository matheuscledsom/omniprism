/**
 * Repositório local-first de Publicações do Perfil no IndexedDB (`profile_posts`, v6).
 *
 * - Armazena imagens como `Blob` (lado maior <= 1440 px) + miniatura (`<= 360 px`) no próprio registro.
 * - NUNCA grava imagens/Base64 em `localStorage` nem envia blobs ao Supabase.
 * - Expõe `createProfilePost({ media, caption, workId, ... })` reutilizável pelo Share Studio (Fase 5).
 * - Migração idempotente e verificada dos posts antigos (`cine_codice_posts_v1` e `cine_codice_db_v1`).
 */

import { RELATIONAL_STORES } from '../api/limits.js';
import { domainConfig } from '../config/domainConfig.js';
import {
  POSTS_MIGRATED_FLAG_KEY,
  POST_MAX_IMAGES,
  countPostMedia,
  dataUrlToBlob,
  hasLocalPostMediaBlobs,
  isDataImageUrl,
  processPostMediaFile,
  sanitizePostForMetadataOnly,
  validateMediaSelectionCount,
} from '../lib/profilePostMedia.js';
import { openRelationalDb } from './relationalDb.js';

const LEGACY_DB_SNAPSHOT_KEYS = Object.freeze([
  'cine_codice_relational_db_v1',
  'cine_codice_db_v1',
]);
const memProfilePosts = new Map();

export function clearProfilePostsMemoryForTests() {
  memProfilePosts.clear();
}

function getStorage(storageOverride = null) {
  if (storageOverride) return storageOverride;
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

function createPostId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `post-${crypto.randomUUID()}`;
  }
  return `post-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function isProcessedMediaEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (typeof Blob !== 'undefined' && entry instanceof Blob) return false;
  return Boolean(
    entry.blob ||
      entry.thumb ||
      (typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url.trim()))
  );
}

function normalizeStoredPostRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const createdAt = raw.createdAt || new Date().toISOString();
  const updatedAt = raw.updatedAt || createdAt;
  const workId = raw.workId ?? raw.itemId ?? null;
  const caption = String(raw.caption ?? raw.content ?? '').trim();
  const title = String(raw.title || '').trim();
  const media = Array.isArray(raw.media)
    ? raw.media
        .filter(Boolean)
        .map((m, idx) => ({
          id: String(m.id || `media-${idx}`),
          type: m.type === 'gif' || m.type === 'video' ? m.type : 'image',
          mimeType: String(m.mimeType || m.blob?.type || 'image/jpeg'),
          blob: m.blob || null,
          thumb: m.thumb || m.blob || null,
          url:
            typeof m.url === 'string' && /^https?:\/\//i.test(m.url.trim())
              ? m.url.trim()
              : null,
          w: Math.max(0, Math.round(Number(m.w) || 0)),
          h: Math.max(0, Math.round(Number(m.h) || 0)),
          order: Number.isFinite(Number(m.order)) ? Number(m.order) : idx,
        }))
        .sort((a, b) => a.order - b.order)
        .map((m, idx) => ({ ...m, order: idx }))
    : [];

  const mediaCount = Math.max(
    media.length,
    Math.max(0, Math.round(Number(raw.mediaCount) || 0))
  );
  const mediaOrder = Array.isArray(raw.mediaOrder)
    ? raw.mediaOrder
    : media.map((m, idx) => ({
        id: m.id,
        order: idx,
        w: m.w,
        h: m.h,
        type: m.type,
      }));
  const hasLocal = hasLocalPostMediaBlobs({ media });
  const missingLocalMedia = mediaCount > 0 && !hasLocal;

  return {
    id: String(raw.id || createPostId()),
    createdAt,
    updatedAt,
    caption,
    title,
    workId,
    itemId: workId,
    itemTitle: String(raw.itemTitle || '').trim(),
    itemSnapshot: raw.itemSnapshot || null,
    progressMarker: String(raw.progressMarker || '').trim(),
    hasSpoiler: Boolean(raw.hasSpoiler),
    visibility: raw.visibility || 'inherit',
    comments: Array.isArray(raw.comments) ? raw.comments : [],
    media,
    mediaCount,
    mediaOrder,
    missingLocalMedia,
  };
}

function sortPostsNewestFirst(list = []) {
  return [...list].sort((a, b) => {
    const tA = Date.parse(a?.createdAt || '') || 0;
    const tB = Date.parse(b?.createdAt || '') || 0;
    if (tB !== tA) return tB - tA;
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  });
}

async function idbPutRecord(db, record) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(RELATIONAL_STORES.profilePosts, 'readwrite');
      const store = tx.objectStore(RELATIONAL_STORES.profilePosts);
      store.put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error || new Error('Erro ao gravar publicação no IndexedDB.'));
      tx.onabort = () => reject(tx.error || new Error('Transação de publicação abortada no IndexedDB.'));
    } catch (err) {
      reject(err);
    }
  });
}

async function idbGetRecord(db, id) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(RELATIONAL_STORES.profilePosts, 'readonly');
      const req = tx.objectStore(RELATIONAL_STORES.profilePosts).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('Erro ao ler publicação no IndexedDB.'));
    } catch (err) {
      reject(err);
    }
  });
}

async function idbGetAllRecords(db) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(RELATIONAL_STORES.profilePosts, 'readonly');
      const req = tx.objectStore(RELATIONAL_STORES.profilePosts).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error || new Error('Erro ao listar publicações no IndexedDB.'));
    } catch (err) {
      reject(err);
    }
  });
}

async function idbDeleteRecord(db, id) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(RELATIONAL_STORES.profilePosts, 'readwrite');
      tx.objectStore(RELATIONAL_STORES.profilePosts).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Erro ao excluir publicação no IndexedDB.'));
      tx.onabort = () => reject(tx.error || new Error('Exclusão abortada no IndexedDB.'));
    } catch (err) {
      reject(err);
    }
  });
}

async function resolveMediaEntries(rawMedia = [], { imageProcessor = null } = {}) {
  const list = Array.isArray(rawMedia) ? rawMedia.filter(Boolean) : [];
  const check = validateMediaSelectionCount(0, list.length);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const resolved = [];
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    if (isProcessedMediaEntry(entry)) {
      resolved.push({
        id: String(entry.id || `media-${Date.now()}-${i}`),
        type: entry.type === 'gif' || entry.type === 'video' ? entry.type : 'image',
        mimeType: String(entry.mimeType || entry.blob?.type || 'image/jpeg'),
        blob: entry.blob || null,
        thumb: entry.thumb || entry.blob || null,
        url:
          typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url.trim())
            ? entry.url.trim()
            : null,
        w: Math.max(0, Math.round(Number(entry.w) || 0)),
        h: Math.max(0, Math.round(Number(entry.h) || 0)),
        order: i,
      });
      continue;
    }

    if (typeof entry === 'string' && isDataImageUrl(entry)) {
      const blob = dataUrlToBlob(entry);
      const processed = await processPostMediaFile(blob, {
        order: i,
        imageProcessor,
      });
      resolved.push(processed);
      continue;
    }

    if (entry && typeof entry === 'object' && isDataImageUrl(entry.url)) {
      const blob = dataUrlToBlob(entry.url);
      const processed = await processPostMediaFile(blob, {
        id: entry.id || null,
        order: i,
        imageProcessor,
      });
      resolved.push(processed);
      continue;
    }

    // File ou Blob bruto (inclui chamada do Share Studio: createProfilePost({ media: [blob] }))
    const processed = await processPostMediaFile(entry, {
      order: i,
      imageProcessor,
    });
    resolved.push(processed);
  }

  return resolved;
}

export async function listProfilePosts({ idbFactory = null } = {}) {
  const db = await openRelationalDb(idbFactory);
  if (!db) {
    return sortPostsNewestFirst(
      Array.from(memProfilePosts.values()).map(normalizeStoredPostRecord).filter(Boolean)
    );
  }
  try {
    const rows = await idbGetAllRecords(db);
    return sortPostsNewestFirst(rows.map(normalizeStoredPostRecord).filter(Boolean));
  } finally {
    db.close?.();
  }
}

export async function getProfilePost(postId, { idbFactory = null } = {}) {
  if (!postId) return null;
  const key = String(postId);
  const db = await openRelationalDb(idbFactory);
  if (!db) {
    return normalizeStoredPostRecord(memProfilePosts.get(key) || null);
  }
  try {
    const row = await idbGetRecord(db, key);
    return normalizeStoredPostRecord(row);
  } finally {
    db.close?.();
  }
}

/**
 * Cria e persiste uma publicação no store `profile_posts` (IndexedDB).
 * Assinatura reutilizável pelo Share Studio (Fase 5 — "Salvar no Perfil"):
 *   `createProfilePost({ media: [blob], caption, workId })`
 */
export async function createProfilePost(
  {
    id = null,
    media = [],
    caption = '',
    title = '',
    workId = null,
    itemId = null,
    itemTitle = '',
    itemSnapshot = null,
    progressMarker = '',
    hasSpoiler = false,
    visibility = 'inherit',
    comments = [],
    createdAt = null,
  } = {},
  { idbFactory = null, imageProcessor = null } = {}
) {
  const cleanCaption = String(caption || '').trim();
  const cleanTitle = String(title || '').trim();
  const rawMedia = Array.isArray(media) ? media.filter(Boolean) : [];

  if (rawMedia.length > POST_MAX_IMAGES) {
    throw new Error(`Limite máximo de ${POST_MAX_IMAGES} imagens por publicação.`);
  }
  if (rawMedia.length === 0 && !cleanCaption && !cleanTitle) {
    throw new Error('Adicione ao menos uma imagem ou escreva uma legenda para publicar.');
  }

  const resolvedMedia = await resolveMediaEntries(rawMedia, { imageProcessor });
  const nowIso = createdAt || new Date().toISOString();
  const resolvedWorkId = workId ?? itemId ?? null;

  const record = normalizeStoredPostRecord({
    id: id || createPostId(),
    createdAt: nowIso,
    updatedAt: nowIso,
    caption: cleanCaption,
    title: cleanTitle,
    workId: resolvedWorkId,
    itemId: resolvedWorkId,
    itemTitle: String(itemTitle || '').trim(),
    itemSnapshot: itemSnapshot || null,
    progressMarker: String(progressMarker || '').trim(),
    hasSpoiler: Boolean(hasSpoiler),
    visibility,
    comments: Array.isArray(comments) ? comments : [],
    media: resolvedMedia,
    mediaCount: resolvedMedia.length,
    missingLocalMedia: false,
  });

  const db = await openRelationalDb(idbFactory);
  if (!db) {
    memProfilePosts.set(record.id, record);
    return record;
  }
  try {
    await idbPutRecord(db, record);
    return record;
  } finally {
    db.close?.();
  }
}

export async function updateProfilePost(
  postId,
  updates = {},
  { idbFactory = null, imageProcessor = null } = {}
) {
  const existing = await getProfilePost(postId, { idbFactory });
  if (!existing) {
    throw new Error('Publicação não encontrada para edição.');
  }

  const nextCaption =
    updates.caption !== undefined ? String(updates.caption || '').trim() : existing.caption;
  const nextTitle =
    updates.title !== undefined ? String(updates.title || '').trim() : existing.title;
  const nextWorkId =
    updates.workId !== undefined
      ? updates.workId
      : updates.itemId !== undefined
        ? updates.itemId
        : existing.workId;
  const nextItemTitle =
    updates.itemTitle !== undefined ? String(updates.itemTitle || '').trim() : existing.itemTitle;
  const nextItemSnapshot =
    updates.itemSnapshot !== undefined ? updates.itemSnapshot : existing.itemSnapshot;

  let nextMedia = existing.media;
  let nextMediaCount = existing.mediaCount;
  if (updates.media !== undefined) {
    const rawMedia = Array.isArray(updates.media) ? updates.media.filter(Boolean) : [];
    if (rawMedia.length > POST_MAX_IMAGES) {
      throw new Error(`Limite máximo de ${POST_MAX_IMAGES} imagens por publicação.`);
    }
    nextMedia = await resolveMediaEntries(rawMedia, { imageProcessor });
    nextMediaCount = nextMedia.length;
  }

  if (nextMediaCount === 0 && !nextCaption && !nextTitle) {
    throw new Error('A publicação precisa manter ao menos uma imagem ou legenda.');
  }

  const updated = normalizeStoredPostRecord({
    ...existing,
    caption: nextCaption,
    ...(updates.hasSpoiler !== undefined ? { hasSpoiler: Boolean(updates.hasSpoiler) } : {}),
    title: nextTitle,
    workId: nextWorkId,
    itemId: nextWorkId,
    itemTitle: nextItemTitle,
    itemSnapshot: nextItemSnapshot,
    media: nextMedia,
    mediaCount: nextMediaCount,
    updatedAt: new Date().toISOString(),
  });

  const db = await openRelationalDb(idbFactory);
  if (!db) {
    memProfilePosts.set(updated.id, updated);
    return updated;
  }
  try {
    await idbPutRecord(db, updated);
    return updated;
  } finally {
    db.close?.();
  }
}

export async function deleteProfilePost(postId, { idbFactory = null } = {}) {
  if (!postId) return { ok: false, error: 'Identificador da publicação ausente.' };
  const key = String(postId);
  const db = await openRelationalDb(idbFactory);
  if (!db) {
    memProfilePosts.delete(key);
    return { ok: true, id: key };
  }
  try {
    await idbDeleteRecord(db, key);
    return { ok: true, id: key };
  } finally {
    db.close?.();
  }
}

export async function addProfilePostComment(postId, text, { idbFactory = null } = {}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return null;
  const existing = await getProfilePost(postId, { idbFactory });
  if (!existing) return null;
  const newComment = {
    id: `comment-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text: cleanText,
    createdAt: new Date().toISOString(),
  };
  const updated = {
    ...existing,
    comments: [...(existing.comments || []), newComment],
    updatedAt: new Date().toISOString(),
  };
  const db = await openRelationalDb(idbFactory);
  if (!db) {
    memProfilePosts.set(updated.id, updated);
    return updated;
  }
  try {
    await idbPutRecord(db, updated);
    return updated;
  } finally {
    db.close?.();
  }
}

export async function deleteProfilePostComment(postId, commentId, { idbFactory = null } = {}) {
  const existing = await getProfilePost(postId, { idbFactory });
  if (!existing) return null;
  const updated = {
    ...existing,
    comments: (existing.comments || []).filter((c) => c.id !== commentId),
    updatedAt: new Date().toISOString(),
  };
  const db = await openRelationalDb(idbFactory);
  if (!db) {
    memProfilePosts.set(updated.id, updated);
    return updated;
  }
  try {
    await idbPutRecord(db, updated);
    return updated;
  } finally {
    db.close?.();
  }
}

/**
 * Hidrata metadados de posts vindos de um Backup v2 (sem Blobs) em `profile_posts`:
 * - Se um post com mesmo `id` já possui Blobs locais neste aparelho, preserva os Blobs locais.
 * - Se for restaurado em outro aparelho (sem Blobs locais) com `mediaCount > 0`, marca
 *   `missingLocalMedia: true` para exibir o placeholder discreto.
 */
export async function hydratePostsFromBackupMetadata(
  backupPosts = [],
  { idbFactory = null } = {}
) {
  const list = Array.isArray(backupPosts) ? backupPosts.filter((p) => p && p.id) : [];
  if (list.length === 0) {
    return listProfilePosts({ idbFactory });
  }

  const existingPosts = await listProfilePosts({ idbFactory });
  const existingById = new Map(existingPosts.map((p) => [p.id, p]));
  const db = await openRelationalDb(idbFactory);

  try {
    for (const incoming of list) {
      const sanitized = sanitizePostForMetadataOnly(incoming);
      if (!sanitized) continue;
      const local = existingById.get(sanitized.id);
      const keepLocalMedia = local && hasLocalPostMediaBlobs(local);
      const merged = normalizeStoredPostRecord({
        ...sanitized,
        media: keepLocalMedia ? local.media : sanitized.media || [],
        mediaCount: keepLocalMedia
          ? Math.max(local.media.length, sanitized.mediaCount)
          : sanitized.mediaCount,
      });

      if (!db) {
        memProfilePosts.set(merged.id, merged);
      } else {
        await idbPutRecord(db, merged);
      }
    }
  } finally {
    db?.close?.();
  }

  return listProfilePosts({ idbFactory });
}

function safeParseJson(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function collectLegacyPostsFromStorage(storage) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { merged: [], dbSnapshots: [] };
  }
  const postsKey = domainConfig.postsStorageKey;
  const rawPostsStr = storage.getItem(postsKey);
  const parsedPosts = safeParseJson(rawPostsStr);
  const fromPostsKey = Array.isArray(parsedPosts) ? parsedPosts : [];

  const dbSnapshots = [];
  const byId = new Map();

  // Carrega cópias em `cine_codice_relational_db_v1` e `cine_codice_db_v1` (se existirem)
  for (const key of LEGACY_DB_SNAPSHOT_KEYS) {
    const rawDbStr = storage.getItem(key);
    const parsedDb = safeParseJson(rawDbStr);
    if (parsedDb && typeof parsedDb === 'object') {
      dbSnapshots.push({ key, parsed: parsedDb });
      const fromDb = Array.isArray(parsedDb?.tables?.journal_entries)
        ? parsedDb.tables.journal_entries
        : Array.isArray(parsedDb?.posts)
          ? parsedDb.posts
          : [];
      for (const entry of fromDb) {
        if (!entry || typeof entry !== 'object') continue;
        const id = String(entry.id || createPostId());
        if (!byId.has(id)) {
          byId.set(id, { ...entry, id });
        }
      }
    }
  }

  // Sobrepõe com `cine_codice_posts_v1` preservando a versão com mídia mais rica
  for (const entry of fromPostsKey) {
    if (!entry || typeof entry !== 'object') continue;
    const id = String(entry.id || createPostId());
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, { ...entry, id });
    } else {
      const prevMediaLen = Array.isArray(prev.media) ? prev.media.length : 0;
      const curMediaLen = Array.isArray(entry.media) ? entry.media.length : 0;
      byId.set(id, {
        ...prev,
        ...entry,
        id,
        caption: entry.caption || entry.content || prev.caption || prev.content || '',
        media: curMediaLen >= prevMediaLen ? entry.media : prev.media,
      });
    }
  }

  return {
    merged: Array.from(byId.values()),
    dbSnapshots,
  };
}

/**
 * Migração idempotente e verificada dos posts antigos (`cine_codice_posts_v1` e `cine_codice_db_v1`)
 * para o store `profile_posts` no IndexedDB.
 *
 * - Flag idempotente: `omniprism_posts_migrated_v280`.
 * - Converte imagens Base64 em `Blob` + miniatura (`<= 360 px`).
 * - Verifica por leitura de volta (contagem e integridade de texto + Blobs).
 * - SÓ remove as imagens Base64 do `localStorage` e do snapshot `cine_codice_db_v1`
 *   APÓS confirmação integral; se falhar, mantém originais intactos e informa o erro.
 */
export async function migrateLegacyPostsToIndexedDb({
  storage = null,
  idbFactory = null,
  imageProcessor = null,
  verifyOverride = null,
} = {}) {
  const store = getStorage(storage);
  if (!store) {
    return { ok: true, skipped: true, migratedCount: 0, verified: true };
  }

  if (store.getItem(POSTS_MIGRATED_FLAG_KEY) === 'true') {
    return { ok: true, skipped: true, migratedCount: 0, verified: true };
  }

  const { merged: legacyPosts, dbSnapshots } = collectLegacyPostsFromStorage(store);
  if (legacyPosts.length === 0) {
    try {
      store.setItem(POSTS_MIGRATED_FLAG_KEY, 'true');
    } catch {
      // Sem espaço para flag; inofensivo pois não há posts legados
    }
    return { ok: true, skipped: false, migratedCount: 0, verified: true };
  }

  const convertedPosts = [];
  const expectedImageCounts = new Map();

  try {
    for (const legacy of legacyPosts) {
      const rawMedia = Array.isArray(legacy.media) ? legacy.media.filter(Boolean) : [];
      const convertedMedia = [];
      let expectedBlobCount = 0;

      for (let i = 0; i < Math.min(rawMedia.length, POST_MAX_IMAGES); i += 1) {
        const m = rawMedia[i];
        if (m && typeof m === 'object' && isDataImageUrl(m.url)) {
          const blob = dataUrlToBlob(m.url);
          const processed = await processPostMediaFile(blob, {
            id: m.id || null,
            order: i,
            imageProcessor,
          });
          convertedMedia.push(processed);
          expectedBlobCount += 1;
        } else if (typeof m === 'string' && isDataImageUrl(m)) {
          const blob = dataUrlToBlob(m);
          const processed = await processPostMediaFile(blob, {
            order: i,
            imageProcessor,
          });
          convertedMedia.push(processed);
          expectedBlobCount += 1;
        } else if (m && typeof m === 'object' && m.blob) {
          convertedMedia.push({
            id: String(m.id || `media-${i}`),
            type: m.type === 'gif' ? 'gif' : 'image',
            mimeType: m.mimeType || m.blob.type || 'image/jpeg',
            blob: m.blob,
            thumb: m.thumb || m.blob,
            w: Number(m.w) || 1,
            h: Number(m.h) || 1,
            order: i,
          });
          expectedBlobCount += 1;
        } else if (m && typeof m === 'object' && typeof m.url === 'string' && /^https?:\/\//i.test(m.url.trim())) {
          convertedMedia.push({
            id: String(m.id || `ext-${i}`),
            type: m.type === 'gif' || m.type === 'video' ? m.type : 'image',
            mimeType: 'text/uri-list',
            blob: null,
            thumb: null,
            url: m.url.trim(),
            w: Number(m.w) || 0,
            h: Number(m.h) || 0,
            order: i,
          });
        }
      }

      const workId = legacy.workId ?? legacy.itemId ?? null;
      const normalized = normalizeStoredPostRecord({
        ...legacy,
        id: String(legacy.id),
        caption: String(legacy.caption ?? legacy.content ?? '').trim(),
        title: String(legacy.title || '').trim(),
        workId,
        itemId: workId,
        media: convertedMedia,
        mediaCount: Math.max(convertedMedia.length, countPostMedia(legacy)),
      });
      convertedPosts.push(normalized);
      expectedImageCounts.set(normalized.id, expectedBlobCount);
    }

    // Grava no store `profile_posts` do IndexedDB
    const db = await openRelationalDb(idbFactory);
    if (!db && idbFactory) {
      throw new Error('Banco local IndexedDB indisponível durante a migração das publicações.');
    }
    try {
      for (const post of convertedPosts) {
        if (!db) {
          memProfilePosts.set(post.id, post);
        } else {
          await idbPutRecord(db, post);
        }
      }
    } finally {
      db?.close?.();
    }

    // VERIFICAÇÃO OBRIGATÓRIA POR LEITURA DE VOLTA (contagem + integridade)
    const readBackPosts =
      typeof verifyOverride === 'function'
        ? await verifyOverride(convertedPosts)
        : await listProfilePosts({ idbFactory });

    const readBackMap = new Map(
      (Array.isArray(readBackPosts) ? readBackPosts : []).map((p) => [p.id, p])
    );

    if (readBackMap.size < convertedPosts.length) {
      return {
        ok: false,
        verified: false,
        migratedCount: 0,
        error:
          'Verificação da migração falhou: a contagem lida do IndexedDB é menor que o esperado. Os posts originais foram mantidos intactos.',
      };
    }

    for (const expected of convertedPosts) {
      const actual = readBackMap.get(expected.id);
      if (!actual) {
        return {
          ok: false,
          verified: false,
          migratedCount: 0,
          error: `Verificação da migração falhou: publicação "${expected.id}" não foi encontrada após gravar. Os originais foram mantidos intactos.`,
        };
      }
      if (
        String(actual.caption || '') !== String(expected.caption || '') ||
        String(actual.title || '') !== String(expected.title || '')
      ) {
        return {
          ok: false,
          verified: false,
          migratedCount: 0,
          error: `Verificação da migração falhou: integridade de texto divergente na publicação "${expected.id}". Os originais foram mantidos intactos.`,
        };
      }
      const expectedBlobs = expectedImageCounts.get(expected.id) || 0;
      const actualBlobs = (Array.isArray(actual.media) ? actual.media : []).filter(
        (m) => m && m.blob && Number(m.blob.size) > 0 && m.thumb && Number(m.thumb.size) > 0
      ).length;
      if (actualBlobs < expectedBlobs) {
        return {
          ok: false,
          verified: false,
          migratedCount: 0,
          error: `Verificação da migração falhou: imagens convertidas incompletas na publicação "${expected.id}". Os originais foram mantidos intactos.`,
        };
      }
    }

    // SÓ AGORA (após 100% verificado!) remove imagens Base64 do localStorage e dos snapshots de DB
    const metadataOnlyPosts = convertedPosts
      .map(sanitizePostForMetadataOnly)
      .filter(Boolean);

    store.setItem(domainConfig.postsStorageKey, JSON.stringify(metadataOnlyPosts));

    for (const snap of dbSnapshots) {
      if (snap.parsed?.tables && typeof snap.parsed.tables === 'object') {
        const cleanedDb = {
          ...snap.parsed,
          tables: {
            ...snap.parsed.tables,
            journal_entries: metadataOnlyPosts,
          },
        };
        store.setItem(snap.key, JSON.stringify(cleanedDb));
      } else if (Array.isArray(snap.parsed?.posts)) {
        const cleanedDb = {
          ...snap.parsed,
          posts: metadataOnlyPosts,
        };
        store.setItem(snap.key, JSON.stringify(cleanedDb));
      }
    }

    store.setItem(POSTS_MIGRATED_FLAG_KEY, 'true');

    return {
      ok: true,
      skipped: false,
      verified: true,
      migratedCount: convertedPosts.length,
    };
  } catch (err) {
    return {
      ok: false,
      verified: false,
      migratedCount: 0,
      error:
        err?.message ||
        'Erro ao migrar publicações antigas para o IndexedDB. Os dados originais foram preservados.',
    };
  }
}
