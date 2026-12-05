/**
 * Metadados leves e validação de Tops fixados (Pins do Perfil) — zero dependências pesadas.
 * Mantido separado de `profileMetrics.js` para preservar o orçamento do bundle inicial.
 */

export const MAX_PROFILE_PINS = 3;
export const PROFILE_PINS_STORAGE_KEY = 'omniprism_profile_pins_v1';

export const PROFILE_PIN_CATALOG = Object.freeze([
  Object.freeze({
    id: 'top5:cinema',
    kind: 'top5',
    domain: 'cinema',
    title: 'Top 5 · Cinema',
    shortLabel: 'Cinema',
    maxSlots: 5,
  }),
  Object.freeze({
    id: 'top5:reading',
    kind: 'top5',
    domain: 'reading',
    title: 'Top 5 · Livros',
    shortLabel: 'Livros',
    maxSlots: 5,
  }),
  Object.freeze({
    id: 'top5:games',
    kind: 'top5',
    domain: 'games',
    title: 'Top 5 · Games',
    shortLabel: 'Games',
    maxSlots: 5,
  }),
  Object.freeze({
    id: 'top5:music',
    kind: 'top5',
    domain: 'music',
    title: 'Top 5 · Música',
    shortLabel: 'Música',
    maxSlots: 5,
  }),
  Object.freeze({
    id: 'favorites:life',
    kind: 'favorites',
    domain: null,
    title: 'Favoritos da Vida',
    shortLabel: 'Favoritos',
    maxSlots: 4,
  }),
]);

const VALID_PIN_IDS = new Set(PROFILE_PIN_CATALOG.map((p) => p.id));
const PIN_DEF_BY_ID = new Map(PROFILE_PIN_CATALOG.map((p) => [p.id, p]));

export function getProfilePinDefinition(pinId) {
  return PIN_DEF_BY_ID.get(String(pinId || '').trim()) || null;
}

export function normalizeProfilePins(rawPins) {
  if (!Array.isArray(rawPins)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of rawPins) {
    const id = typeof raw === 'string' ? raw.trim() : String(raw?.id || '').trim();
    if (!id || !VALID_PIN_IDS.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_PROFILE_PINS) break;
  }
  return out;
}

export function toggleProfilePin(currentPins = [], pinId) {
  const normalized = normalizeProfilePins(currentPins);
  const cleanId = String(pinId || '').trim();
  if (!VALID_PIN_IDS.has(cleanId)) {
    return { ok: false, pins: normalized, error: 'Tipo de Top inválido.' };
  }
  if (normalized.includes(cleanId)) {
    return {
      ok: true,
      pins: normalized.filter((id) => id !== cleanId),
      error: null,
    };
  }
  if (normalized.length >= MAX_PROFILE_PINS) {
    return {
      ok: false,
      pins: normalized,
      error: `Você pode fixar no máximo ${MAX_PROFILE_PINS} Tops por vez.`,
    };
  }
  return {
    ok: true,
    pins: [...normalized, cleanId],
    error: null,
  };
}

export function reorderProfilePins(currentPins = [], fromIndex, toIndex) {
  const list = normalizeProfilePins(currentPins);
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return list;
  }
  const [moved] = list.splice(fromIndex, 1);
  list.splice(toIndex, 0, moved);
  return list;
}

export function loadStoredProfilePins(storage = null) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store || typeof store.getItem !== 'function') return [];
  try {
    const raw = store.getItem(PROFILE_PINS_STORAGE_KEY);
    if (!raw) return [];
    return normalizeProfilePins(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveStoredProfilePins(pins = [], storage = null) {
  const clean = normalizeProfilePins(pins);
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store || typeof store.setItem !== 'function') return clean;
  try {
    store.setItem(PROFILE_PINS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Sem espaço no storage; mantém em memória/perfil
  }
  return clean;
}
