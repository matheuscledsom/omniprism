import { inferDomainFromWork } from '../config/domainConfig.js';
import { resolveWorkRatingState } from './ratingModel.js';

export const VISUAL_FOLDERS_STORAGE_KEY = 'omniprism_visual_folders_v1';
export const MAX_PINNED_VISUAL_FOLDERS = 3;

export const FOLDER_ROLE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'saga', label: 'Saga' }),
  Object.freeze({ id: 'theme', label: 'Temática' }),
  Object.freeze({ id: 'discography', label: 'Discografia' }),
  Object.freeze({ id: 'goal', label: 'Meta' }),
]);

export const FOLDER_ORDER_MODE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'manual', label: 'Manual' }),
  Object.freeze({ id: 'release', label: 'Lançamento' }),
  Object.freeze({ id: 'chronological', label: 'Cronológica' }),
  Object.freeze({ id: 'status', label: 'Status' }),
]);

export const FOLDER_WORLD_SCOPES = Object.freeze([
  'all',
  'books',
  'cinema',
  'games',
  'music',
]);

const VALID_ROLES = new Set(['saga', 'theme', 'discography', 'goal', '']);
const VALID_ORDER_MODES = new Set(['manual', 'release', 'chronological', 'status']);
const VALID_KINDS = new Set(['manual', 'universe']);
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function generateVisualFolderId() {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return `vf-${globalThis.crypto.randomUUID()}`;
  }
  return `vf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeFolderWorldScope(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'reading' || clean === 'book' || clean === 'books') return 'books';
  if (clean === 'cinema' || clean === 'movies' || clean === 'series' || clean === 'anime') {
    return 'cinema';
  }
  if (clean === 'games' || clean === 'game') return 'games';
  if (clean === 'music' || clean === 'album') return 'music';
  return 'all';
}

export function sanitizeFolderTargetDate(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  const ms = Date.parse(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  return Number.isFinite(ms) ? `${match[1]}-${match[2]}-${match[3]}` : '';
}

export function normalizeVisualFolder(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim().slice(0, 60);
  if (!name) return null;

  const kind = VALID_KINDS.has(raw.kind) ? raw.kind : 'manual';
  const role = VALID_ROLES.has(raw.role) ? raw.role : '';
  const orderMode = VALID_ORDER_MODES.has(raw.orderMode) ? raw.orderMode : 'manual';
  const orderedWorkIds = Array.from(
    new Set(
      (Array.isArray(raw.orderedWorkIds) ? raw.orderedWorkIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );
  const nowIso = new Date().toISOString();

  return {
    id: String(raw.id || generateVisualFolderId()).trim(),
    name,
    kind,
    role,
    worldScope: normalizeFolderWorldScope(raw.worldScope),
    linkedUniverseId: String(raw.linkedUniverseId || '').trim().slice(0, 80),
    orderedWorkIds,
    orderMode,
    pinned: Boolean(raw.pinned),
    targetDate: sanitizeFolderTargetDate(raw.targetDate),
    accentOverride: String(raw.accentOverride || '').trim().slice(0, 32),
    archived: Boolean(raw.archived),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : nowIso,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : nowIso,
  };
}

export function normalizeVisualFolderList(rawList = []) {
  if (!Array.isArray(rawList)) return [];
  const byId = new Map();
  for (const entry of rawList) {
    const norm = normalizeVisualFolder(entry);
    if (!norm) continue;
    const prev = byId.get(norm.id);
    if (!prev) {
      byId.set(norm.id, norm);
    } else {
      const prevMs = Date.parse(prev.updatedAt || '') || 0;
      const nextMs = Date.parse(norm.updatedAt || '') || 0;
      byId.set(norm.id, nextMs >= prevMs ? norm : prev);
    }
  }
  return enforcePinnedLimit(Array.from(byId.values())).folders;
}

/**
 * Garante teto máximo de 3 pastas fixadas (ao fixar a 4ª, desafixa a mais antiga).
 */
export function enforcePinnedLimit(folders = [], preferredPinnedId = null) {
  const list = (Array.isArray(folders) ? folders : []).map((f) => ({ ...f }));
  const pinned = list.filter((f) => Boolean(f.pinned));
  const unpinnedIds = [];

  if (pinned.length <= MAX_PINNED_VISUAL_FOLDERS) {
    return { folders: list, unpinnedIds };
  }

  // Ordena fixadas da mais antiga para a mais recente, protegendo preferredPinnedId
  const candidatesToUnpin = [...pinned].sort((a, b) => {
    if (preferredPinnedId && a.id === preferredPinnedId) return 1;
    if (preferredPinnedId && b.id === preferredPinnedId) return -1;
    const tA = Date.parse(a.updatedAt || a.createdAt || '') || 0;
    const tB = Date.parse(b.updatedAt || b.createdAt || '') || 0;
    return tA - tB;
  });

  const excessCount = pinned.length - MAX_PINNED_VISUAL_FOLDERS;
  for (let i = 0; i < excessCount; i += 1) {
    const victim = candidatesToUnpin[i];
    if (victim) {
      victim.pinned = false;
      unpinnedIds.push(victim.id);
    }
  }

  const unpinnedSet = new Set(unpinnedIds);
  return {
    folders: list.map((f) => (unpinnedSet.has(f.id) ? { ...f, pinned: false } : f)),
    unpinnedIds,
  };
}

export function upsertVisualFolder(existingFolders = [], folderInput = {}) {
  const cleanList = normalizeVisualFolderList(existingFolders);
  const nowIso = new Date().toISOString();
  const normalized = normalizeVisualFolder({
    ...folderInput,
    id: folderInput.id || generateVisualFolderId(),
    updatedAt: folderInput.updatedAt || nowIso,
  });
  if (!normalized) {
    return { folders: cleanList, folder: null, unpinnedIds: [] };
  }

  const idx = cleanList.findIndex((f) => f.id === normalized.id);
  const nextList =
    idx >= 0
      ? cleanList.map((f, i) => (i === idx ? normalized : f))
      : [normalized, ...cleanList];

  const enforced = enforcePinnedLimit(
    nextList,
    normalized.pinned ? normalized.id : null
  );
  const saved = enforced.folders.find((f) => f.id === normalized.id) || normalized;
  return {
    folders: enforced.folders,
    folder: saved,
    unpinnedIds: enforced.unpinnedIds,
  };
}

export function sanitizeFolderWorkIds(folder, validWorkIdsSet) {
  if (!folder || typeof folder !== 'object') return folder;
  const rawIds = Array.isArray(folder.orderedWorkIds) ? folder.orderedWorkIds : [];
  const cleanIds = [];
  const seen = new Set();
  for (const rawId of rawIds) {
    const id = String(rawId || '').trim();
    if (!id || seen.has(id)) continue;
    if (validWorkIdsSet && !validWorkIdsSet.has(id)) continue;
    seen.add(id);
    cleanIds.push(id);
  }
  return {
    ...folder,
    orderedWorkIds: cleanIds,
  };
}

/**
 * Migração suave em leitura de coleções legadas da Estante ou da Biblioteca de Livros.
 */
export function migrateLegacyCollectionToVisualFolder(legacyCol, items = []) {
  if (!legacyCol || typeof legacyCol !== 'object') return null;
  const name = String(legacyCol.name || '').trim();
  if (!name) return null;

  const colId = String(legacyCol.id || '').trim();
  if (!colId) return null;

  const legacyOrder = Array.isArray(legacyCol.workOrder)
    ? legacyCol.workOrder.map(String)
    : Array.isArray(legacyCol.bookIds)
      ? legacyCol.bookIds.map(String)
      : [];

  const linkedFromItems = (Array.isArray(items) ? items : [])
    .filter(
      (w) =>
        w &&
        Array.isArray(w.collectionIds) &&
        w.collectionIds.some((cid) => String(cid) === colId)
    )
    .map((w) => String(w.id));

  const mergedIds = Array.from(new Set([...legacyOrder, ...linkedFromItems]));
  const isLibraryBookCollection = Array.isArray(legacyCol.bookIds);

  return normalizeVisualFolder({
    id: colId,
    name,
    kind: 'manual',
    role: '',
    worldScope: isLibraryBookCollection ? 'books' : 'all',
    linkedUniverseId: '',
    orderedWorkIds: mergedIds,
    orderMode: 'manual',
    pinned: false,
    targetDate: '',
    accentOverride: '',
    archived: false,
    createdAt: legacyCol.createdAt || new Date().toISOString(),
    updatedAt: legacyCol.updatedAt || legacyCol.createdAt || new Date().toISOString(),
  });
}

/**
 * Reconciliação idempotente entre listas de pastas locais e recebidas (backup / sync).
 */
export function mergeVisualFolders(localFolders = [], incomingFolders = []) {
  const localNorm = normalizeVisualFolderList(localFolders);
  const incomingNorm = normalizeVisualFolderList(incomingFolders);
  const mergedMap = new Map();

  for (const folder of localNorm) {
    mergedMap.set(folder.id, folder);
  }

  for (const inc of incomingNorm) {
    const existing = mergedMap.get(inc.id);
    if (!existing) {
      mergedMap.set(inc.id, inc);
      continue;
    }
    const existingMs = Date.parse(existing.updatedAt || existing.createdAt || '') || 0;
    const incomingMs = Date.parse(inc.updatedAt || inc.createdAt || '') || 0;
    const winner = incomingMs > existingMs ? inc : existing;
    const loser = incomingMs > existingMs ? existing : inc;
    const mergedOrder = Array.from(
      new Set([...(winner.orderedWorkIds || []), ...(loser.orderedWorkIds || [])])
    );
    mergedMap.set(inc.id, {
      ...winner,
      orderedWorkIds: mergedOrder,
    });
  }

  return enforcePinnedLimit(Array.from(mergedMap.values())).folders;
}

export function loadVisualFolders() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(VISUAL_FOLDERS_STORAGE_KEY);
    if (!raw) return [];
    return normalizeVisualFolderList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveVisualFolders(folders = []) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      VISUAL_FOLDERS_STORAGE_KEY,
      JSON.stringify(normalizeVisualFolderList(folders))
    );
  } catch {
    // Quota indisponível
  }
}

export function getShortWorkStatusLabel(work = {}, domain = null) {
  const dom = domain || inferDomainFromWork(work);
  const status = String(work?.status || 'queued').trim().toLowerCase();

  if (status === 'completed' || status === 'finished') {
    if (dom === 'reading' || dom === 'books') return 'Lido';
    if (dom === 'games') {
      const achTotal = Number(work?.achievements?.total || 0);
      const achUnlocked = Number(work?.achievements?.unlocked || 0);
      const is100 =
        work?.gameGoal === 'platinum_100' ||
        (achTotal > 0 && achUnlocked >= achTotal);
      return is100 ? '100%' : 'Zerado';
    }
    if (dom === 'music') return 'Ouvido';
    return 'Visto';
  }

  if (status === 'playing' || status === 'in-progress' || status === 'rewatching') {
    if (dom === 'reading' || dom === 'books') return 'Lendo';
    if (dom === 'games') return 'Jogando';
    if (dom === 'music') return 'Ouvindo';
    return 'Vendo';
  }

  if (status === 'paused' || status === 'on-hold') return 'Pausado';
  if (status === 'dropped' || status === 'abandoned') return 'Desistiu';
  return 'Fila';
}

export function pickNextWorkInCollection(orderedWorks = []) {
  const list = Array.isArray(orderedWorks) ? orderedWorks.filter(Boolean) : [];
  const inProgress = list.find((w) => {
    const st = String(w.status || '').toLowerCase();
    return st === 'playing' || st === 'in-progress' || st === 'rewatching';
  });
  if (inProgress) return inProgress;

  const queued = list.find((w) => {
    const st = String(w.status || '').toLowerCase();
    return !st || st === 'queued' || st === 'planned' || st === 'paused';
  });
  return queued || null;
}

export function sortWorksForCollection(works = [], folder = {}) {
  const list = Array.isArray(works) ? [...works] : [];
  const mode = folder?.orderMode || 'manual';

  if (mode === 'release') {
    return list.sort((a, b) => {
      const yA = Number(a.releaseYear) || 0;
      const yB = Number(b.releaseYear) || 0;
      if (yA !== yB) return yA - yB;
      return String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR');
    });
  }

  if (mode === 'chronological') {
    return list.sort((a, b) => {
      const uA = Number(a.universeOrder ?? a.progress_data?.universeOrder);
      const uB = Number(b.universeOrder ?? b.progress_data?.universeOrder);
      const hasA = Number.isFinite(uA) && uA > 0;
      const hasB = Number.isFinite(uB) && uB > 0;
      if (hasA && hasB && uA !== uB) return uA - uB;
      if (hasA !== hasB) return hasA ? -1 : 1;
      const yA = Number(a.releaseYear) || 0;
      const yB = Number(b.releaseYear) || 0;
      if (yA !== yB) return yA - yB;
      return String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR');
    });
  }

  if (mode === 'status') {
    const weight = (st) => {
      if (st === 'playing' || st === 'in-progress' || st === 'rewatching') return 0;
      if (st === 'queued' || st === 'planned') return 1;
      if (st === 'paused') return 2;
      if (st === 'completed') return 3;
      return 4;
    };
    return list.sort((a, b) => {
      const diff = weight(a.status) - weight(b.status);
      if (diff !== 0) return diff;
      return String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR');
    });
  }

  return list;
}

function resolveDominantUnitLabel(works = [], worldScope = 'all') {
  if (works.length === 0) {
    if (worldScope === 'books') return 'livros';
    if (worldScope === 'games') return 'jogos';
    if (worldScope === 'music') return 'álbuns';
    if (worldScope === 'cinema') return 'títulos';
    return 'obras';
  }
  const domains = new Set(works.map((w) => inferDomainFromWork(w)));
  if (domains.size > 1) return 'obras';
  const only = Array.from(domains)[0];
  if (only === 'reading') return 'livros';
  if (only === 'games') return 'jogos';
  if (only === 'music') return 'álbuns';
  if (only === 'cinema') {
    const types = new Set(works.map((w) => w.workType || 'movie'));
    if (types.size === 1) {
      const t = Array.from(types)[0];
      if (t === 'movie') return 'filmes';
      if (t === 'series') return 'séries';
      if (t === 'anime') return 'animes';
    }
    return 'títulos';
  }
  return 'obras';
}

function estimateRemainingHours(work) {
  const dom = inferDomainFromWork(work);
  if (dom === 'cinema') {
    if (work.workType === 'series' || work.workType === 'anime') {
      const totalEps = Math.max(1, Number(work.totalEpisodes) || 12);
      const curEp = Math.max(0, Number(work.currentEpisode) || 0);
      const remEps = Math.max(0, totalEps - curEp);
      const minsPerEp = Number(work.durationMinutes) || (work.workType === 'anime' ? 24 : 45);
      return (remEps * minsPerEp) / 60;
    }
    const mins = Number(work.durationMinutes) || 110;
    const pct = Math.max(0, Math.min(100, Number(work.progress) || 0));
    return (mins * (1 - pct / 100)) / 60;
  }
  if (dom === 'games') {
    const played = Math.max(0, Number(work.hoursPlayed) || 0);
    const est = Math.max(played + 4, Number(work.estimatedHours) || 18);
    return Math.max(1, est - played);
  }
  if (dom === 'music') {
    const tracks = Array.isArray(work.tracks) ? work.tracks.length : 10;
    return Math.max(0.5, (tracks * 3.8) / 60);
  }
  return 2;
}

function computeConditionalPaceHint(pendingWorks = [], targetDateStr = '', nowMs = Date.now()) {
  const cleanDate = sanitizeFolderTargetDate(targetDateStr);
  if (!cleanDate || pendingWorks.length === 0) return null;

  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const targetMs = Date.parse(`${cleanDate}T00:00:00Z`);
  if (!Number.isFinite(targetMs) || targetMs < todayMs) return null;

  const daysRemaining = Math.max(1, Math.ceil((targetMs - todayMs) / MS_PER_DAY) + 1);
  const domains = new Set(pendingWorks.map((w) => inferDomainFromWork(w)));

  if (domains.size === 1 && domains.has('reading')) {
    const remainingPages = pendingWorks.reduce((sum, w) => {
      const total = Number(w.totalPages) > 0 ? Number(w.totalPages) : 280;
      const read = Math.max(0, Number(w.pagesRead) || 0);
      return sum + Math.max(0, total - read);
    }, 0);
    if (remainingPages <= 0) return null;
    const perDay = Math.max(1, Math.ceil(remainingPages / daysRemaining));
    return `${perDay} pág/dia`;
  }

  if (
    domains.size === 1 &&
    domains.has('cinema') &&
    pendingWorks.every((w) => w.workType === 'series' || w.workType === 'anime')
  ) {
    const remainingEps = pendingWorks.reduce((sum, w) => {
      const total = Math.max(1, Number(w.totalEpisodes) || 12);
      const cur = Math.max(0, Number(w.currentEpisode) || 0);
      return sum + Math.max(0, total - cur);
    }, 0);
    if (remainingEps <= 0) return null;
    const epPerDay = Math.max(1, Math.round((remainingEps / daysRemaining) * 10) / 10);
    const formatted = Number.isInteger(epPerDay)
      ? String(epPerDay)
      : String(epPerDay).replace('.', ',');
    return `${formatted} ep/dia`;
  }

  const remainingHours = pendingWorks.reduce((sum, w) => sum + estimateRemainingHours(w), 0);
  if (remainingHours <= 0) return null;
  if (daysRemaining <= 7) {
    return `${Math.max(1, Math.ceil(remainingHours))}h rest.`;
  }
  const weeks = Math.max(1, daysRemaining / 7);
  const perWeek = Math.max(1, Math.ceil(remainingHours / weeks));
  return `${perWeek}h/sem`;
}

export function computeCollectionCardMetrics(
  folder = {},
  itemsById = new Map(),
  { nowMs = Date.now() } = {}
) {
  const orderedWorksRaw = (Array.isArray(folder.orderedWorkIds) ? folder.orderedWorkIds : [])
    .map((id) => itemsById.get(String(id)))
    .filter(Boolean);

  const orderedWorks = sortWorksForCollection(orderedWorksRaw, folder);
  const total = orderedWorks.length;
  let completed = 0;
  let inProgress = 0;
  let queued = 0;
  let dropped = 0;

  for (const w of orderedWorks) {
    const st = String(w.status || 'queued').toLowerCase();
    if (st === 'completed' || st === 'finished') completed += 1;
    else if (st === 'playing' || st === 'in-progress' || st === 'rewatching') inProgress += 1;
    else if (st === 'dropped' || st === 'abandoned') dropped += 1;
    else queued += 1;
  }

  const nonDroppedTotal = total - dropped;
  const effectiveTotal = nonDroppedTotal > 0 ? nonDroppedTotal : total;
  const percent =
    effectiveTotal > 0 ? Math.min(100, Math.round((completed / effectiveTotal) * 100)) : 0;

  const isMusicPure =
    (orderedWorks.length > 0 &&
      orderedWorks.every((w) => inferDomainFromWork(w) === 'music')) ||
    (orderedWorks.length === 0 && normalizeFolderWorldScope(folder.worldScope) === 'music');

  const aspectVariant = isMusicPure ? 'square' : 'portrait';

  const ratedStars = [];
  for (const w of orderedWorks) {
    const r = resolveWorkRatingState(w);
    if (r?.hasConfirmedRating && typeof r.stars === 'number') {
      ratedStars.push(r.stars);
    }
  }
  const averageRating =
    ratedStars.length > 0
      ? Math.round((ratedStars.reduce((s, n) => s + n, 0) / ratedStars.length) * 10) / 10
      : null;

  const nextUpWork = pickNextWorkInCollection(orderedWorks);
  const pendingWorks = orderedWorks.filter((w) => {
    const st = String(w.status || 'queued').toLowerCase();
    return st !== 'completed' && st !== 'finished' && st !== 'dropped' && st !== 'abandoned';
  });

  const isCompleted = total > 0 && completed >= effectiveTotal;
  const paceHint = isCompleted
    ? null
    : computeConditionalPaceHint(pendingWorks, folder.targetDate, nowMs);

  return {
    orderedWorks,
    total,
    effectiveTotal,
    completed,
    inProgress,
    queued,
    dropped,
    percent,
    countUnitLabel: resolveDominantUnitLabel(orderedWorks, folder.worldScope),
    aspectVariant,
    nextUpWorkId: nextUpWork?.id ? String(nextUpWork.id) : null,
    averageRating,
    paceHint,
    isCompleted,
  };
}

export function buildUnifiedCollectionCards(
  visualFolders = [],
  items = [],
  { nowMs = Date.now(), includeLegacyCollections = [] } = {}
) {
  const safeItems = (Array.isArray(items) ? items : []).filter(
    (w) => w && w.id && w.inBacklog !== false
  );
  const itemsById = new Map(safeItems.map((w) => [String(w.id), w]));
  const validIdsSet = new Set(itemsById.keys());

  const baseFolders = normalizeVisualFolderList(visualFolders);
  const seenIds = new Set(baseFolders.map((f) => f.id));

  for (const legacyCol of Array.isArray(includeLegacyCollections)
    ? includeLegacyCollections
    : []) {
    if (!legacyCol?.id || seenIds.has(String(legacyCol.id))) continue;
    const migrated = migrateLegacyCollectionToVisualFolder(legacyCol, safeItems);
    if (migrated) {
      baseFolders.push(migrated);
      seenIds.add(migrated.id);
    }
  }

  // Agrupa obras por universeId para projeção automática (sagas >= 2 obras)
  const universeBuckets = new Map();
  for (const work of safeItems) {
    const uId = String(work.universeId || work.progress_data?.universeId || '').trim();
    if (!uId) continue;
    if (!universeBuckets.has(uId)) {
      universeBuckets.set(uId, {
        universeId: uId,
        universeName:
          String(work.universeName || work.progress_data?.universeName || work.franchiseName || '')
            .trim() || uId.replace(/^univ:/, ''),
        works: [],
      });
    }
    universeBuckets.get(uId).works.push(work);
  }

  const linkedUniverseIds = new Set();
  const cards = [];

  for (const rawFolder of baseFolders) {
    if (rawFolder.archived) continue;
    const pruned = sanitizeFolderWorkIds(rawFolder, validIdsSet);
    let mergedWorkIds = [...pruned.orderedWorkIds];

    if (pruned.linkedUniverseId && universeBuckets.has(pruned.linkedUniverseId)) {
      linkedUniverseIds.add(pruned.linkedUniverseId);
      const bucketIds = universeBuckets.get(pruned.linkedUniverseId).works.map((w) => String(w.id));
      mergedWorkIds = Array.from(new Set([...mergedWorkIds, ...bucketIds]));
    }

    const hydratedFolder = { ...pruned, orderedWorkIds: mergedWorkIds };
    const metrics = computeCollectionCardMetrics(hydratedFolder, itemsById, { nowMs });
    cards.push({
      folder: hydratedFolder,
      metrics,
      isAutoUniverse: false,
    });
  }

  // Projeta universos automáticos (>= 2 obras) sem duplicar pastas vinculadas
  for (const [uId, bucket] of universeBuckets.entries()) {
    if (linkedUniverseIds.has(uId) || bucket.works.length < 2) continue;
    const autoFolder = normalizeVisualFolder({
      id: `auto-universe:${uId}`,
      name: bucket.universeName,
      kind: 'universe',
      role: 'saga',
      worldScope: 'all',
      linkedUniverseId: uId,
      orderedWorkIds: bucket.works.map((w) => String(w.id)),
      orderMode: 'chronological',
      pinned: false,
      targetDate: '',
      accentOverride: '',
    });
    if (!autoFolder) continue;
    const metrics = computeCollectionCardMetrics(autoFolder, itemsById, { nowMs });
    cards.push({
      folder: autoFolder,
      metrics,
      isAutoUniverse: true,
    });
  }

  return cards;
}

export function detectUnlinkedSeriesCandidates(items = [], visualFolders = []) {
  const safeItems = (Array.isArray(items) ? items : []).filter(
    (w) => w && w.id && w.inBacklog !== false
  );
  const linkedUniverses = new Set(
    (Array.isArray(visualFolders) ? visualFolders : [])
      .map((f) => String(f?.linkedUniverseId || '').trim())
      .filter(Boolean)
  );
  const existingNames = new Set(
    (Array.isArray(visualFolders) ? visualFolders : [])
      .map((f) => String(f?.name || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const buckets = new Map();
  for (const work of safeItems) {
    const uId = String(work.universeId || work.progress_data?.universeId || '').trim();
    const label = String(
      work.universeName || work.progress_data?.universeName || work.franchiseName || ''
    ).trim();
    const key = uId || (label ? `franchise:${label.toLowerCase()}` : '');
    if (!key || (uId && linkedUniverses.has(uId))) continue;
    if (label && existingNames.has(label.toLowerCase())) continue;

    if (!buckets.has(key)) {
      buckets.set(key, {
        key,
        universeId: uId,
        name: label || uId.replace(/^univ:/, ''),
        workIds: [],
      });
    }
    buckets.get(key).workIds.push(String(work.id));
  }

  return Array.from(buckets.values()).filter((b) => b.workIds.length >= 2);
}
