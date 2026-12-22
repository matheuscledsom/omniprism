import { resolveWorkRatingState } from '../lib/ratingModel.js';

export const STALLED_THRESHOLD_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const SMART_COLLECTIONS = Object.freeze([
  Object.freeze({
    id: 'priority_queue',
    label: 'Próximos da Fila',
    description: 'Obras marcadas com prioridade para começar logo',
    icon: 'bookmark',
  }),
  Object.freeze({
    id: 'stalled_30d',
    label: 'Parados há +30 dias',
    description: 'Em andamento sem atualização recente nos últimos 30 dias',
    icon: 'clock',
  }),
  Object.freeze({
    id: 'favorites_5_stars',
    label: 'Favoritos 5 estrelas',
    description: 'Obras com avaliação máxima confirmada',
    icon: 'star',
  }),
  Object.freeze({
    id: 'with_review_or_quote',
    label: 'Com Review / Citação',
    description: 'Obras com crítica, citação marcante ou sub-critérios salvos',
    icon: 'quote',
  }),
  Object.freeze({
    id: 'dropped',
    label: 'Desistidos',
    description: 'Obras marcadas como abandonadas na estante',
    icon: 'archive',
  }),
]);

const SMART_COLLECTION_MAP = new Map(SMART_COLLECTIONS.map((c) => [c.id, c]));

export function getSmartCollectionById(collectionId) {
  return SMART_COLLECTION_MAP.get(String(collectionId || '').trim()) || null;
}

function parseWorkActivityTimestampMs(item = {}) {
  const candidates = [
    item.updatedAt,
    item.lastReadAt,
    item.startDate,
    item.startedReadingAt,
    item.createdAt,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const ms = Date.parse(String(raw));
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return null;
}

function hasFilledReviewCriteria(item = {}) {
  const raw = item?.reviewCriteria;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  return Object.values(raw).some(
    (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))
  );
}

export function matchesSmartCollection(
  item,
  collectionId,
  { nowMs = Date.now(), stalledDays = STALLED_THRESHOLD_DAYS } = {}
) {
  if (!item || typeof item !== 'object') return false;
  const cleanId = String(collectionId || '').trim();

  if (cleanId === 'priority_queue') {
    return Boolean(item.isPriority || item.progress_data?.isPriority);
  }

  if (cleanId === 'stalled_30d') {
    const status = String(item.status || '').trim();
    const isInProgress =
      status === 'playing' || status === 'in-progress' || status === 'rewatching';
    if (!isInProgress) return false;
    const activityMs = parseWorkActivityTimestampMs(item);
    if (activityMs === null) return false;
    return nowMs - activityMs >= stalledDays * MS_PER_DAY;
  }

  if (cleanId === 'favorites_5_stars') {
    const state = resolveWorkRatingState(item);
    return Boolean(state?.hasConfirmedRating && Number(state.stars) >= 5);
  }

  if (cleanId === 'with_review_or_quote') {
    const hasNotes = Boolean(String(item.notes || '').trim());
    const hasFichamento = Boolean(String(item.fichamento || '').trim());
    const hasFavQuote = Boolean(String(item.favoriteQuote || item.favoriteScene || '').trim());
    const hasQuotesList = Array.isArray(item.quotes) && item.quotes.length > 0;
    return hasNotes || hasFichamento || hasFavQuote || hasQuotesList || hasFilledReviewCriteria(item);
  }

  if (cleanId === 'dropped') {
    const status = String(item.status || '').trim();
    return status === 'dropped' || status === 'abandoned';
  }

  return false;
}

export function filterBySmartCollection(
  items = [],
  collectionId,
  options = {}
) {
  const list = Array.isArray(items) ? items : [];
  if (!collectionId || !SMART_COLLECTION_MAP.has(collectionId)) {
    return list;
  }
  return list.filter((item) => matchesSmartCollection(item, collectionId, options));
}

export function computeSmartCollectionCounts(items = [], options = {}) {
  const list = Array.isArray(items) ? items : [];
  const counts = {};
  for (const col of SMART_COLLECTIONS) {
    counts[col.id] = 0;
  }
  for (const item of list) {
    for (const col of SMART_COLLECTIONS) {
      if (matchesSmartCollection(item, col.id, options)) {
        counts[col.id] += 1;
      }
    }
  }
  return counts;
}

export function sortWithPriorityQueueFirst(items = [], { statusFilter = 'all' } = {}) {
  const list = Array.isArray(items) ? [...items] : [];
  if (statusFilter !== 'queued') return list;
  return list.sort((a, b) => {
    const pA = Boolean(a?.isPriority || a?.progress_data?.isPriority) ? 1 : 0;
    const pB = Boolean(b?.isPriority || b?.progress_data?.isPriority) ? 1 : 0;
    return pB - pA;
  });
}
