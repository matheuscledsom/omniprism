/**
 * SEMENTE — Visões Salvas da Estante (v2.8.0 — Fase 4C.4).
 *
 * IMPORTANTE:
 * - Salvo SOMENTE localmente neste aparelho na chave `omniprism_saved_views_v1`.
 * - NÃO sincroniza com a nuvem (Supabase) e NÃO entra no backup assinado ainda.
 * - Controlado pela flag `savedViews` (padrão LIGADO).
 */

import { registerCommand } from './commandRegistry.js';

export const SAVED_VIEWS_STORAGE_KEY = 'omniprism_saved_views_v1';
export const MAX_SAVED_VIEWS = 20;

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function sanitizeSavedViewName(raw) {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

export function normalizeSavedViewRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = sanitizeSavedViewName(raw.name);
  if (!name) return null;
  const id = String(raw.id || '').trim() || `view-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const filters = raw.filters && typeof raw.filters === 'object' ? raw.filters : {};

  return {
    id,
    name,
    domain: String(raw.domain || 'all').trim() || 'all',
    filters: {
      selectedStatus: String(filters.selectedStatus || 'all'),
      selectedWorkType: String(filters.selectedWorkType || 'all'),
      selectedCollectionId: String(filters.selectedCollectionId || 'all'),
      selectedGenre: String(filters.selectedGenre || 'all'),
      selectedFormat: String(filters.selectedFormat || 'all'),
      selectedAudioFormat: String(filters.selectedAudioFormat || 'all'),
      query: String(filters.query || '').slice(0, 120),
    },
    sortBy: String(raw.sortBy || 'recent'),
    layoutMode: String(raw.layoutMode || 'grid'),
    createdAt: raw.createdAt || new Date().toISOString(),
  };
}

export function loadSavedViews(storage = getDefaultStorage()) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return [];
    const raw = storage.getItem(SAVED_VIEWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeSavedViewRecord)
      .filter(Boolean)
      .slice(0, MAX_SAVED_VIEWS);
  } catch {
    return [];
  }
}

export function saveSavedViews(views, storage = getDefaultStorage()) {
  const clean = (Array.isArray(views) ? views : [])
    .map(normalizeSavedViewRecord)
    .filter(Boolean)
    .slice(0, MAX_SAVED_VIEWS);
  try {
    if (storage && typeof storage.setItem === 'function') {
      storage.setItem(SAVED_VIEWS_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Falha silenciosa em modo privado/quota
  }
  return clean;
}

export function createSavedView(input, storage = getDefaultStorage()) {
  const existing = loadSavedViews(storage);
  const record = normalizeSavedViewRecord({
    ...input,
    id: `view-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  });
  if (!record) return { ok: false, error: 'Informe um nome para a visão.', views: existing };

  // Substitui se ja existir com mesmo nome (case-insensitive)
  const deduped = existing.filter(
    (v) => v.name.toLowerCase() !== record.name.toLowerCase()
  );
  const next = saveSavedViews([record, ...deduped], storage);
  return { ok: true, view: record, views: next };
}

export function renameSavedView(id, nextName, storage = getDefaultStorage()) {
  const cleanName = sanitizeSavedViewName(nextName);
  const existing = loadSavedViews(storage);
  if (!cleanName) return { ok: false, error: 'Nome inválido.', views: existing };
  let updated = null;
  const nextList = existing.map((v) => {
    if (v.id !== id) return v;
    updated = { ...v, name: cleanName };
    return updated;
  });
  if (!updated) return { ok: false, error: 'Visão não encontrada.', views: existing };
  return { ok: true, view: updated, views: saveSavedViews(nextList, storage) };
}

export function deleteSavedView(id, storage = getDefaultStorage()) {
  const existing = loadSavedViews(storage);
  const removedIndex = existing.findIndex((v) => v.id === id);
  if (removedIndex < 0) return { ok: false, removed: null, views: existing };
  const removed = existing[removedIndex];
  const nextList = existing.filter((v) => v.id !== id);
  return {
    ok: true,
    removed,
    undoSnapshot: { view: removed, index: removedIndex },
    views: saveSavedViews(nextList, storage),
  };
}

export function restoreSavedView(undoSnapshot, storage = getDefaultStorage()) {
  if (!undoSnapshot?.view) return loadSavedViews(storage);
  const existing = loadSavedViews(storage).filter((v) => v.id !== undoSnapshot.view.id);
  const insertAt = Math.max(0, Math.min(existing.length, Number(undoSnapshot.index) || 0));
  const next = [...existing.slice(0, insertAt), undoSnapshot.view, ...existing.slice(insertAt)];
  return saveSavedViews(next, storage);
}

/**
 * Registra cada visão salva na Paleta de Comandos como "Abrir visão: <nome>".
 * Retorna função de limpeza que desregistra todos os comandos criados.
 */
export function registerSavedViewCommands(views = [], onApplyView) {
  const cleanups = [];
  const safeViews = Array.isArray(views) ? views : [];
  safeViews.forEach((view, idx) => {
    if (!view?.id || !view?.name) return;
    const stop = registerCommand({
      id: `saved-view-${view.id}`,
      label: `Abrir visão: ${view.name}`,
      hint: `Aplica filtros e ordenação salvos (${view.domain})`,
      kind: 'Visão salva',
      iconKey: 'library',
      keywords: ['visao', 'filtro', 'estante', view.name, view.domain],
      order: 30 + idx,
      run: () => onApplyView?.(view),
    });
    cleanups.push(stop);
  });
  return () => {
    cleanups.forEach((fn) => fn());
  };
}
