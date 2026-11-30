/**
 * Registro dos motores de leitura de EPUB (OmniPrism v2.7.4 — Fase 5B.1).
 *
 * - `omniprism`: Padrão OmniPrism (src/services/epubEngine.js), leve e rápido.
 * - `foliate`: Compatível (foliate-js), parser EPUB 2/3 consagrado com suporte a CFI,
 *   carregado exclusivamente via `import()` dinâmico quando selecionado.
 */

export const EPUB_ENGINE_OMNIPRISM = 'omniprism';
export const EPUB_ENGINE_FOLIATE = 'foliate';

export const EPUB_ENGINE_IDS = Object.freeze([
  EPUB_ENGINE_OMNIPRISM,
  EPUB_ENGINE_FOLIATE,
]);

export const EPUB_ENGINE_OPTIONS = Object.freeze([
  Object.freeze({
    id: EPUB_ENGINE_OMNIPRISM,
    name: 'Padrão OmniPrism',
    shortLabel: 'Padrão OmniPrism',
    badgeLabel: 'Padrão',
    locatorType: 'offset',
    description: 'Leve e rápido. Ideal para a maioria dos livros EPUB.',
  }),
  Object.freeze({
    id: EPUB_ENGINE_FOLIATE,
    name: 'Compatível (foliate-js)',
    shortLabel: 'foliate-js',
    badgeLabel: 'foliate-js',
    locatorType: 'cfi',
    description: 'EPUB 2/3 com CFI. Use se um livro complexo falhar ou abrir mal.',
  }),
]);

export function normalizeEpubEngineId(raw, fallback = EPUB_ENGINE_OMNIPRISM) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === EPUB_ENGINE_FOLIATE || clean === 'epubjs' || clean === 'compatible') {
    return EPUB_ENGINE_FOLIATE;
  }
  if (clean === EPUB_ENGINE_OMNIPRISM || clean === 'default') {
    return EPUB_ENGINE_OMNIPRISM;
  }
  return fallback;
}

export function normalizeBookPreferredEngine(raw) {
  if (raw === null || raw === undefined || raw === '' || raw === 'global') {
    return null;
  }
  return normalizeEpubEngineId(raw, null);
}

export function getAlternateEpubEngineId(engineId) {
  const norm = normalizeEpubEngineId(engineId);
  return norm === EPUB_ENGINE_OMNIPRISM ? EPUB_ENGINE_FOLIATE : EPUB_ENGINE_OMNIPRISM;
}

export function getEpubEngineMeta(engineId) {
  const norm = normalizeEpubEngineId(engineId);
  return (
    EPUB_ENGINE_OPTIONS.find((opt) => opt.id === norm) || EPUB_ENGINE_OPTIONS[0]
  );
}

export function resolveEffectiveEpubEngine(book = null, globalPrefs = null) {
  const bookChoice = normalizeBookPreferredEngine(book?.preferredEngine);
  if (bookChoice) {
    return {
      engineId: bookChoice,
      source: 'book',
    };
  }
  const globalChoice = normalizeEpubEngineId(
    globalPrefs?.epubEngine,
    EPUB_ENGINE_OMNIPRISM
  );
  return {
    engineId: globalChoice,
    source: 'global',
  };
}

export function formatHighlightEngineLabel(highlight = {}) {
  if (highlight?.source === 'kindle') return 'Kindle';
  const eng = normalizeBookPreferredEngine(highlight?.engine);
  if (eng === EPUB_ENGINE_FOLIATE) return 'foliate-js';
  if (eng === EPUB_ENGINE_OMNIPRISM) return 'Padrão OmniPrism';
  return '';
}
