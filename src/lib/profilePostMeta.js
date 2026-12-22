/**
 * Metadados leves e sanitização de Publicações do Perfil — zero dependências de Canvas/DOM.
 * Mantido separado de `profilePostMedia.js` para preservar o orçamento do bundle inicial.
 */

export const POST_MAX_IMAGES = 10;
export const POSTS_MIGRATED_FLAG_KEY = 'omniprism_posts_migrated_v280';
export const MISSING_LOCAL_MEDIA_LABEL = 'imagem não está neste aparelho';

export function isDataImageUrl(value) {
  return typeof value === 'string' && /^data:image\//i.test(value.trim());
}

export function isAnyDataUrl(value) {
  return typeof value === 'string' && /^data:/i.test(value.trim());
}

function stripSnapshotDataUrls(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const clean = { ...snapshot };
  if (isAnyDataUrl(clean.coverUrl)) {
    clean.coverUrl = null;
  }
  if (Array.isArray(clean.coverSources)) {
    clean.coverSources = clean.coverSources.filter((src) => !isAnyDataUrl(src));
  }
  return clean;
}

export function countPostMedia(post) {
  if (!post || typeof post !== 'object') return 0;
  const mediaLen = Array.isArray(post.media) ? post.media.length : 0;
  const explicitCount = Math.max(0, Math.round(Number(post.mediaCount) || 0));
  return Math.max(mediaLen, explicitCount);
}

export function hasLocalPostMediaBlobs(post) {
  if (!post || !Array.isArray(post.media) || post.media.length === 0) return false;
  return post.media.some(
    (entry) =>
      entry &&
      ((entry.blob && typeof entry.blob === 'object' && Number(entry.blob.size) > 0) ||
        (entry.thumb && typeof entry.thumb === 'object' && Number(entry.thumb.size) > 0) ||
        (typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url.trim())))
  );
}

/**
 * Converte um post para representação estritamente de metadados:
 * - Remove TODOS os Blobs, miniaturas e URLs Base64 (`data:`).
 * - Mantém id, datas, legenda, título, workId, quantidade e ordem de imagens, comentários.
 */
export function sanitizePostForMetadataOnly(post) {
  if (!post || typeof post !== 'object') return null;
  const createdAt = post.createdAt || new Date().toISOString();
  const updatedAt = post.updatedAt || createdAt;
  const workId = post.workId ?? post.itemId ?? null;
  const rawMedia = Array.isArray(post.media) ? post.media : [];
  const rawMediaOrder = Array.isArray(post.mediaOrder) ? post.mediaOrder : [];

  const mediaOrder =
    rawMedia.length > 0
      ? rawMedia.map((m, idx) => ({
          id: String(m?.id || `media-${idx}`),
          order: Number.isFinite(Number(m?.order)) ? Number(m.order) : idx,
          w: Math.max(0, Math.round(Number(m?.w) || 0)),
          h: Math.max(0, Math.round(Number(m?.h) || 0)),
          type: m?.type === 'gif' || m?.type === 'video' ? m.type : 'image',
        }))
      : rawMediaOrder.map((m, idx) => ({
          id: String(m?.id || `media-${idx}`),
          order: Number.isFinite(Number(m?.order)) ? Number(m.order) : idx,
          w: Math.max(0, Math.round(Number(m?.w) || 0)),
          h: Math.max(0, Math.round(Number(m?.h) || 0)),
          type: m?.type === 'gif' || m?.type === 'video' ? m.type : 'image',
        }));

  const mediaCount = Math.max(
    mediaOrder.length,
    Math.max(0, Math.round(Number(post.mediaCount) || 0))
  );

  const externalOnlyMedia = rawMedia
    .filter(
      (m) =>
        m &&
        typeof m.url === 'string' &&
        /^https?:\/\//i.test(m.url.trim()) &&
        !m.blob
    )
    .map((m, idx) => ({
      id: String(m.id || `ext-${idx}`),
      type: m.type === 'gif' || m.type === 'video' ? m.type : 'image',
      url: m.url.trim(),
      order: Number.isFinite(Number(m.order)) ? Number(m.order) : idx,
    }));

  return {
    id: String(post.id || `post-${Date.now()}`),
    createdAt,
    updatedAt,
    caption: String(post.caption ?? post.content ?? '').trim(),
    title: String(post.title || '').trim(),
    workId,
    itemId: workId,
    itemTitle: String(post.itemTitle || '').trim(),
    itemSnapshot: stripSnapshotDataUrls(post.itemSnapshot),
    progressMarker: String(post.progressMarker || '').trim(),
    hasSpoiler: Boolean(post.hasSpoiler),
    visibility: post.visibility || 'inherit',
    comments: Array.isArray(post.comments) ? post.comments : [],
    media: externalOnlyMedia,
    mediaCount,
    mediaOrder,
    missingLocalMedia: mediaCount > externalOnlyMedia.length,
  };
}
