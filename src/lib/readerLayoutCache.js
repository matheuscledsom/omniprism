/**
 * Cache de layout de paginação do leitor E-Ink + debounce de redimensionamento
 * (OmniPrism v2.8.0 — Fase 6).
 *
 * A chave inclui estritamente TODOS os parâmetros que alteram o fluxo de páginas:
 *   bookId, chapterIndex, fontSize, fontFamily, lineHeight, marginPreset, paddingX,
 *   viewportWidth, viewportHeight, orientation, readingMode, twoPageSpread.
 * Qualquer rotação de tela, troca de fonte/tamanho/entrelinha/margem ou alternância
 * paginado/contínuo produz uma chave distinta e NUNCA devolve paginação obsoleta.
 */

export const READER_LAYOUT_CACHE_MAX_ENTRIES = 48;
export const READER_RESIZE_DEBOUNCE_MS = 120;

export function resolveViewportOrientation(viewportWidth, viewportHeight, explicitOrientation = '') {
  const clean = String(explicitOrientation || '').trim().toLowerCase();
  if (clean === 'portrait' || clean === 'landscape') return clean;
  const w = Math.max(0, Math.floor(Number(viewportWidth) || 0));
  const h = Math.max(0, Math.floor(Number(viewportHeight) || 0));
  return w > h ? 'landscape' : 'portrait';
}

export function buildReaderLayoutCacheKey({
  bookId = '',
  chapterIndex = 0,
  fontSize = 18,
  fontFamily = 'serif',
  lineHeight = 1.65,
  marginPreset = 'medium',
  paddingX = 0,
  viewportWidth = 390,
  viewportHeight = 640,
  orientation = '',
  readingMode = 'swipe',
  twoPageSpread = false,
} = {}) {
  const safeBook = String(bookId || 'unknown').trim() || 'unknown';
  const safeChapter = Math.max(0, Math.floor(Number(chapterIndex) || 0));
  const safeFontSize = Math.round((Number(fontSize) || 18) * 10) / 10;
  const safeFontFamily = String(fontFamily || 'serif').trim().toLowerCase();
  const safeLineHeight = Math.round((Number(lineHeight) || 1.65) * 100) / 100;
  const safeMargin = String(marginPreset || 'medium').trim().toLowerCase();
  const safePadX = Math.max(0, Math.floor(Number(paddingX) || 0));
  const safeW = Math.max(1, Math.floor(Number(viewportWidth) || 390));
  const safeH = Math.max(1, Math.floor(Number(viewportHeight) || 640));
  const safeOrient = resolveViewportOrientation(safeW, safeH, orientation);
  const safeMode = String(readingMode || 'swipe').trim().toLowerCase();
  const safeSpread = twoPageSpread ? '2p' : '1p';

  return [
    safeBook,
    `ch:${safeChapter}`,
    `fs:${safeFontSize}`,
    `ff:${safeFontFamily}`,
    `lh:${safeLineHeight}`,
    `mg:${safeMargin}`,
    `px:${safePadX}`,
    `vp:${safeW}x${safeH}`,
    `or:${safeOrient}`,
    `md:${safeMode}`,
    `sp:${safeSpread}`,
  ].join('|');
}

export function createReaderLayoutCache({ maxEntries = READER_LAYOUT_CACHE_MAX_ENTRIES } = {}) {
  const limit = Math.max(4, Math.floor(Number(maxEntries) || READER_LAYOUT_CACHE_MAX_ENTRIES));
  const map = new Map();
  let hits = 0;
  let misses = 0;

  return {
    get(key) {
      if (!key || !map.has(key)) {
        misses += 1;
        return null;
      }
      const entry = map.get(key);
      // Promove para mais recente (LRU)
      map.delete(key);
      map.set(key, entry);
      hits += 1;
      return entry;
    },

    set(key, value) {
      if (!key || !value || typeof value !== 'object') return;
      if (map.has(key)) {
        map.delete(key);
      } else if (map.size >= limit) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) map.delete(oldestKey);
      }
      map.set(key, {
        ...value,
        cachedAt: Date.now(),
      });
    },

    invalidateBook(bookId) {
      const prefix = `${String(bookId || '').trim()}|`;
      if (!prefix || prefix === '|') return 0;
      let removed = 0;
      for (const k of Array.from(map.keys())) {
        if (k.startsWith(prefix)) {
          map.delete(k);
          removed += 1;
        }
      }
      return removed;
    },

    clear() {
      map.clear();
    },

    size() {
      return map.size;
    },

    stats() {
      return { hits, misses, size: map.size, limit };
    },
  };
}

export function createDebouncedHandler(fn, delayMs = READER_RESIZE_DEBOUNCE_MS) {
  const wait = Math.max(0, Math.floor(Number(delayMs) || 0));
  let timerId = null;
  let lastArgs = null;

  const debounced = (...args) => {
    lastArgs = args;
    if (timerId !== null) clearTimeout(timerId);
    timerId = setTimeout(() => {
      timerId = null;
      const runArgs = lastArgs || [];
      lastArgs = null;
      fn(...runArgs);
    }, wait);
  };

  debounced.cancel = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    lastArgs = null;
  };

  debounced.flush = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
      const runArgs = lastArgs || [];
      lastArgs = null;
      fn(...runArgs);
    }
  };

  return debounced;
}
