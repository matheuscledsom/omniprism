/**
 * Tokens puros de tema e controle de luz do Leitor Kindle/OLED (OmniPrism v2.7.4 — Fase 5B).
 *
 * Implementa filtro de luz quente (0%..60%) e brilho interno (0%..65%) misturando
 * matematicamente os canais RGB de fundo e texto — NUNCA via camada sobreposta (overlay).
 *
 * Invariante OLED: no tema `oled`, `background` permanece EXATAMENTE `#000000`
 * em qualquer combinação de luz quente e brilho interno; apenas texto, bordas e acento
 * esquentam ou escurecem.
 */

import {
  EPUB_ENGINE_OMNIPRISM,
  normalizeEpubEngineId,
} from './readerEngineRegistry.js';

export const READER_PREFS_STORAGE_KEY = 'omniprism_reader_prefs_v1';
export const READER_PREFS_EVENT = 'omniprism:reader-prefs-changed';

export const READER_THEMES = Object.freeze(['white', 'sepia', 'dark', 'oled']);
export const READER_FONT_SIZE_STEPS = Object.freeze([14, 16, 18, 20, 22, 24, 26, 28]);
export const READER_LINE_HEIGHTS = Object.freeze([1.4, 1.5, 1.6, 1.7]);
export const READER_MARGIN_PRESETS = Object.freeze([
  Object.freeze({ id: 'narrow', label: 'Estreita', px: 16, ratio: 0.04 }),
  Object.freeze({ id: 'medium', label: 'Média', px: 32, ratio: 0.08 }),
  Object.freeze({ id: 'wide', label: 'Ampla', px: 52, ratio: 0.14 }),
]);
export const READER_FONT_FAMILIES = Object.freeze([
  Object.freeze({
    id: 'serif',
    label: 'Serifa Editorial',
    cssStack: '"Newsreader Variable", Georgia, "Times New Roman", serif',
  }),
  Object.freeze({
    id: 'sans',
    label: 'Sans Nativa',
    cssStack: '"Source Sans 3 Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  }),
  Object.freeze({
    id: 'opendyslexic',
    label: 'OpenDyslexic',
    cssStack: '"OpenDyslexic", "Source Sans 3 Variable", sans-serif',
  }),
]);

export const HIGHLIGHT_STYLE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'amber', label: 'Âmbar' }),
  Object.freeze({ id: 'sage', label: 'Sálvia' }),
  Object.freeze({ id: 'cobalt', label: 'Cobalto' }),
]);

export const READER_GESTURE_MODES = Object.freeze([
  Object.freeze({ id: 'tap-swipe', label: 'Toque + Swipe' }),
  Object.freeze({ id: 'swipe-only', label: 'Somente Swipe' }),
]);

export const READER_PAGE_ANIMATIONS = Object.freeze([
  Object.freeze({ id: 'slide', label: 'Deslizar' }),
  Object.freeze({ id: 'fade', label: 'Esmaecer' }),
  Object.freeze({ id: 'none', label: 'Nenhuma' }),
]);

export const READER_TEXT_ALIGNS = Object.freeze([
  Object.freeze({ id: 'left', label: 'À esquerda' }),
  Object.freeze({ id: 'justify', label: 'Justificado' }),
]);

export const DEFAULT_READER_PREFS = Object.freeze({
  theme: 'sepia',
  warmth: 0, // 0..60
  dimmer: 0, // 0..65 (redução de brilho interno)
  fontSize: 18,
  lineHeight: 1.5,
  marginPreset: 'medium',
  fontFamily: 'serif',
  textAlign: 'left', // 'left' | 'justify'
  hyphenation: true, // true | false
  readingMode: 'swipe', // 'swipe' | 'scroll'
  gestureMode: 'tap-swipe', // 'tap-swipe' | 'swipe-only'
  pageAnimation: 'slide', // 'slide' | 'fade' | 'none'
  keepScreenAwake: true, // Wake Lock API quando suportado
  trackReadingTime: true, // Interruptor mestre: Registrar tempo de leitura
  showReadingTotal: true, // Exibir tempo total
  showReadingToday: true, // Exibir tempo de hoje
  showReadingDates: true, // Exibir datas (iniciado / concluído)
  showReadingSessionDetail: true, // Exibir detalhe por sessão na folha
  includeLegacyReadingHistory: true, // Incluir histórico antigo (sem activeMs, teto 30 min + estimado)
  mangaDirection: 'rtl', // 'rtl' | 'ltr'
  epubEngine: EPUB_ENGINE_OMNIPRISM, // 'omniprism' | 'foliate'
});

export const OLED_EINK_SURFACE_HEX = '#050505';

const BASE_PALETTES = Object.freeze({
  white: Object.freeze({
    isDark: false,
    keepPureBlackBg: false,
    bg: [250, 249, 245],
    surface: [241, 239, 232],
    text: [26, 26, 24],
    muted: [94, 92, 86],
    border: [224, 220, 210],
    accent: [28, 86, 138],
  }),
  sepia: Object.freeze({
    isDark: false,
    keepPureBlackBg: false,
    bg: [244, 234, 214],
    surface: [234, 221, 195],
    text: [56, 44, 32],
    muted: [110, 91, 70],
    border: [212, 196, 168],
    accent: [138, 75, 20],
  }),
  dark: Object.freeze({
    isDark: true,
    keepPureBlackBg: false,
    bg: [26, 27, 30],
    surface: [36, 38, 43],
    text: [224, 226, 232],
    muted: [148, 152, 162],
    border: [52, 55, 62],
    accent: [132, 176, 244],
  }),
  oled: Object.freeze({
    isDark: true,
    keepPureBlackBg: true,
    bg: [0, 0, 0],
    surface: [5, 5, 5],
    text: [214, 214, 220],
    muted: [142, 142, 150],
    border: [34, 34, 38],
    accent: [144, 184, 248],
  }),
});

const AMBER_LIGHT_BG = [255, 206, 132];
const AMBER_LIGHT_TEXT = [82, 46, 16];
const AMBER_DARK_BG = [48, 34, 16];
const AMBER_DARK_TEXT = [246, 194, 122];

function clamp(val, min, max) {
  const num = Number(val);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

function mixRgb(baseRgb, targetRgb, ratio) {
  const t = clamp(ratio, 0, 1);
  return [
    Math.round(baseRgb[0] + (targetRgb[0] - baseRgb[0]) * t),
    Math.round(baseRgb[1] + (targetRgb[1] - baseRgb[1]) * t),
    Math.round(baseRgb[2] + (targetRgb[2] - baseRgb[2]) * t),
  ];
}

function dimRgb(rgb, dimmerPct) {
  // Escurece os canais mantendo legibilidade mesmo em 65%
  const factor = 1 - (clamp(dimmerPct, 0, 65) / 100) * 0.72;
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[1] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[2] * factor))),
  ];
}

export function rgbToHex([r, g, b]) {
  const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Calcula os tokens finais de cor do leitor misturando luz quente e brilho interno
 * diretamente nas cores do tema (sem overlay).
 */
export function buildReaderThemeTokens({
  theme = 'sepia',
  warmth = 0,
  dimmer = 0,
} = {}) {
  const themeId = READER_THEMES.includes(theme) ? theme : 'sepia';
  const base = BASE_PALETTES[themeId];
  const safeWarmth = clamp(warmth, 0, 60);
  const safeDimmer = clamp(dimmer, 0, 65);
  const warmRatio = safeWarmth / 100;

  // OLED mantém fundo estritamente #000000 em qualquer valor de warmth ou dimmer
  const bgRgb = base.keepPureBlackBg
    ? [0, 0, 0]
    : dimRgb(
        mixRgb(base.bg, base.isDark ? AMBER_DARK_BG : AMBER_LIGHT_BG, warmRatio * 0.85),
        safeDimmer
      );

  const surfaceRgb = dimRgb(
    mixRgb(base.surface, base.isDark ? AMBER_DARK_BG : AMBER_LIGHT_BG, warmRatio * 0.75),
    safeDimmer * (base.keepPureBlackBg ? 0.5 : 1)
  );

  const textRgb = dimRgb(
    mixRgb(base.text, base.isDark ? AMBER_DARK_TEXT : AMBER_LIGHT_TEXT, warmRatio * 0.85),
    safeDimmer * (base.isDark ? 0.75 : 0.6)
  );

  const mutedRgb = dimRgb(
    mixRgb(base.muted, base.isDark ? AMBER_DARK_TEXT : AMBER_LIGHT_TEXT, warmRatio * 0.75),
    safeDimmer * (base.isDark ? 0.75 : 0.6)
  );

  const borderRgb = dimRgb(
    mixRgb(base.border, base.isDark ? AMBER_DARK_BG : AMBER_LIGHT_BG, warmRatio * 0.6),
    safeDimmer * 0.65
  );

  const accentRgb = dimRgb(
    mixRgb(base.accent, base.isDark ? AMBER_DARK_TEXT : AMBER_LIGHT_TEXT, warmRatio * 0.4),
    safeDimmer * 0.55
  );

  // 3 estilos sólidos de destaque (sem gradiente), harmonizados ao modo claro/escuro
  const highlightFills = base.isDark
    ? {
        amber: rgbToHex(dimRgb([92, 66, 20], safeDimmer * 0.5)),
        sage: rgbToHex(dimRgb([28, 76, 54], safeDimmer * 0.5)),
        cobalt: rgbToHex(dimRgb([28, 58, 102], safeDimmer * 0.5)),
      }
    : {
        amber: rgbToHex(dimRgb(mixRgb([247, 224, 156], AMBER_LIGHT_BG, warmRatio * 0.4), safeDimmer * 0.8)),
        sage: rgbToHex(dimRgb(mixRgb([196, 232, 204], AMBER_LIGHT_BG, warmRatio * 0.35), safeDimmer * 0.8)),
        cobalt: rgbToHex(dimRgb(mixRgb([198, 222, 248], AMBER_LIGHT_BG, warmRatio * 0.35), safeDimmer * 0.8)),
      };

  // Filtro calibrado apenas para canvas de PDF em temas escuros (inversão + escala de cinza)
  const pdfBrightness = Number((1 - (safeDimmer / 100) * 0.55).toFixed(2));
  const pdfSepia = Number(((safeWarmth / 60) * 0.45).toFixed(2));
  const pdfCanvasFilter = base.isDark
    ? `grayscale(1) invert(1) contrast(0.92) sepia(${pdfSepia}) brightness(${pdfBrightness})`
    : `sepia(${pdfSepia}) brightness(${pdfBrightness})`;

  return {
    theme: themeId,
    isDark: base.isDark,
    isOled: base.keepPureBlackBg,
    warmth: safeWarmth,
    dimmer: safeDimmer,
    usesOverlay: false,
    background: base.keepPureBlackBg ? '#000000' : rgbToHex(bgRgb),
    surface: rgbToHex(surfaceRgb),
    text: rgbToHex(textRgb),
    muted: rgbToHex(mutedRgb),
    border: rgbToHex(borderRgb),
    accent: rgbToHex(accentRgb),
    highlights: highlightFills,
    pdfCanvasFilter,
  };
}

export function normalizeReaderPreferences(raw = {}) {
  const theme = READER_THEMES.includes(raw?.theme) ? raw.theme : DEFAULT_READER_PREFS.theme;
  const warmth = Math.round(clamp(raw?.warmth ?? DEFAULT_READER_PREFS.warmth, 0, 60));
  const dimmer = Math.round(clamp(raw?.dimmer ?? DEFAULT_READER_PREFS.dimmer, 0, 65));

  const rawFont = Number(raw?.fontSize);
  const fontSize = READER_FONT_SIZE_STEPS.includes(rawFont)
    ? rawFont
    : DEFAULT_READER_PREFS.fontSize;

  const rawLh = Number(raw?.lineHeight);
  const lineHeight = READER_LINE_HEIGHTS.includes(rawLh)
    ? rawLh
    : DEFAULT_READER_PREFS.lineHeight;

  const marginPreset = READER_MARGIN_PRESETS.some((m) => m.id === raw?.marginPreset)
    ? raw.marginPreset
    : DEFAULT_READER_PREFS.marginPreset;

  const fontFamily = READER_FONT_FAMILIES.some((f) => f.id === raw?.fontFamily)
    ? raw.fontFamily
    : DEFAULT_READER_PREFS.fontFamily;

  const textAlign = raw?.textAlign === 'justify' ? 'justify' : 'left';
  const hyphenation =
    raw?.hyphenation === undefined ? DEFAULT_READER_PREFS.hyphenation : Boolean(raw.hyphenation);
  const readingMode = raw?.readingMode === 'scroll' ? 'scroll' : 'swipe';
  const gestureMode =
    raw?.gestureMode === 'swipe-only' ? 'swipe-only' : DEFAULT_READER_PREFS.gestureMode;
  const pageAnimation = READER_PAGE_ANIMATIONS.some((a) => a.id === raw?.pageAnimation)
    ? raw.pageAnimation
    : DEFAULT_READER_PREFS.pageAnimation;
  const keepScreenAwake =
    raw?.keepScreenAwake === undefined
      ? DEFAULT_READER_PREFS.keepScreenAwake
      : Boolean(raw.keepScreenAwake);
  const trackReadingTime =
    raw?.trackReadingTime === undefined
      ? DEFAULT_READER_PREFS.trackReadingTime
      : Boolean(raw.trackReadingTime);
  const showReadingTotal =
    raw?.showReadingTotal === undefined
      ? DEFAULT_READER_PREFS.showReadingTotal
      : Boolean(raw.showReadingTotal);
  const showReadingToday =
    raw?.showReadingToday === undefined
      ? DEFAULT_READER_PREFS.showReadingToday
      : Boolean(raw.showReadingToday);
  const showReadingDates =
    raw?.showReadingDates === undefined
      ? DEFAULT_READER_PREFS.showReadingDates
      : Boolean(raw.showReadingDates);
  const showReadingSessionDetail =
    raw?.showReadingSessionDetail === undefined
      ? DEFAULT_READER_PREFS.showReadingSessionDetail
      : Boolean(raw.showReadingSessionDetail);
  const includeLegacyReadingHistory =
    raw?.includeLegacyReadingHistory === undefined
      ? DEFAULT_READER_PREFS.includeLegacyReadingHistory
      : Boolean(raw.includeLegacyReadingHistory);
  const mangaDirection = raw?.mangaDirection === 'ltr' ? 'ltr' : 'rtl';
  const epubEngine = normalizeEpubEngineId(raw?.epubEngine, DEFAULT_READER_PREFS.epubEngine);

  return {
    theme,
    warmth,
    dimmer,
    fontSize,
    lineHeight,
    marginPreset,
    fontFamily,
    textAlign,
    hyphenation,
    readingMode,
    gestureMode,
    pageAnimation,
    keepScreenAwake,
    trackReadingTime,
    showReadingTotal,
    showReadingToday,
    showReadingDates,
    showReadingSessionDetail,
    includeLegacyReadingHistory,
    mangaDirection,
    epubEngine,
  };
}

export function loadReaderPreferences(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { ...DEFAULT_READER_PREFS };
  }
  try {
    const raw = storage.getItem(READER_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_READER_PREFS };
    return normalizeReaderPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_READER_PREFS };
  }
}

export function saveReaderPreferences(
  prefs,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalized = normalizeReaderPreferences(prefs);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(READER_PREFS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Silencioso em modo privado/cota
    }
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function' &&
    (typeof localStorage === 'undefined' || storage === localStorage)
  ) {
    window.dispatchEvent(new CustomEvent(READER_PREFS_EVENT, { detail: normalized }));
  }
  return normalized;
}

export function subscribeReaderPreferences(listener) {
  if (typeof window === 'undefined' || typeof listener !== 'function') {
    return () => {};
  }
  const handleCustom = (e) => {
    listener(e?.detail ? normalizeReaderPreferences(e.detail) : loadReaderPreferences());
  };
  const handleStorage = (e) => {
    if (!e || e.key === READER_PREFS_STORAGE_KEY) {
      listener(loadReaderPreferences());
    }
  };
  window.addEventListener(READER_PREFS_EVENT, handleCustom);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(READER_PREFS_EVENT, handleCustom);
    window.removeEventListener('storage', handleStorage);
  };
}
