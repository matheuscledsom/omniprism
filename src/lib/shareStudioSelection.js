/**
 * Helpers puros de seleção manual de obras e abas do Share Studio (OmniPrism v2.13.0).
 * 100% livre de DOM/Canvas para testes diretos em Node.
 */

function normalizeSearch(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveShareStudioTabs(origin = 'work') {
  const isWork = origin === 'work';
  const base = [
    { value: 'fundo', label: 'Fundo' },
    { value: 'cartao', label: 'Cartão' },
    { value: 'tags', label: 'Tags' },
  ];
  if (!isWork) {
    base.push({ value: 'obras', label: 'Obras' });
  }
  return base;
}

export function filterShareStudioWorks(works = [], query = '') {
  const list = Array.isArray(works) ? works.filter((w) => w && w.id) : [];
  const q = normalizeSearch(query);
  if (!q) return list;
  return list.filter((w) => {
    const haystack = normalizeSearch(
      [w.title, w.creator, w.director, w.author, w.artist, w.studio, w.releaseYear]
        .filter(Boolean)
        .join(' ')
    );
    return haystack.includes(q);
  });
}

export function applyManualWorkSelection(baseWorks = [], selectedIds = null) {
  const list = Array.isArray(baseWorks) ? baseWorks.filter((w) => w && w.id) : [];
  if (selectedIds === null || selectedIds === undefined) return list;
  const set = selectedIds instanceof Set ? selectedIds : new Set(selectedIds);
  return list.filter((w) => set.has(w.id));
}

export function selectTopNWorks(baseWorks = [], count = 6) {
  const list = Array.isArray(baseWorks) ? baseWorks.filter((w) => w && w.id) : [];
  const limit = Math.max(0, Math.floor(Number(count) || 0));
  const sorted = [...list].sort((a, b) => {
    const ra = Number.isFinite(Number(a.rating)) ? Number(a.rating) : -1;
    const rb = Number.isFinite(Number(b.rating)) ? Number(b.rating) : -1;
    if (rb !== ra) return rb - ra;
    const da = String(a.firstCompletedAt || a.completedDate || a.updatedAt || '');
    const db = String(b.firstCompletedAt || b.completedDate || b.updatedAt || '');
    return db.localeCompare(da);
  });
  return new Set(sorted.slice(0, limit).map((w) => w.id));
}

export function toggleWorkIdInSelection(currentSelectedIds, workId, baseWorks = []) {
  const cleanId = String(workId || '');
  if (!cleanId) return currentSelectedIds;
  const baseSet =
    currentSelectedIds === null || currentSelectedIds === undefined
      ? new Set((Array.isArray(baseWorks) ? baseWorks : []).map((w) => w?.id).filter(Boolean))
      : new Set(currentSelectedIds);
  if (baseSet.has(cleanId)) {
    baseSet.delete(cleanId);
  } else {
    baseSet.add(cleanId);
  }
  return baseSet;
}
