/**
 * Perfis de hardware e otimização de leitura E-ink (OmniPrism v2.8.0 — Parte A).
 *
 * O rótulo padrão exibido na interface para o perfil principal continua `XTEINK_UI_LABEL` ("Xteink").
 * Os nomes de modelo permanecem isolados apenas neste módulo de configuração.
 */

export const XTEINK_UI_LABEL = 'Xteink';

export const XTEINK_DEVICE_PROFILE = Object.freeze({
  modelName: 'Xteink X4',
  uiLabel: XTEINK_UI_LABEL,
  orientation: 'portrait',
  width: 480,
  height: 800,
  jpegQuality: 0.78,
  coverJpegQuality: 0.84,
  grayscale: true,
  contrastFactor: 1.28,
  contrastMidpoint: 128,
  outputSuffix: '.xteink.epub',
});

export const EINK_OPTIMIZER_PROFILES = Object.freeze({
  xteink: Object.freeze({
    id: 'xteink',
    label: 'Xteink X4 Pro',
    shortLabel: 'Xteink X4 Pro',
    description: 'Compacto E-ink · 480 px escala de cinza, sem fontes pesadas e nomes normalizados',
    width: 480,
    height: 800,
    jpegQuality: 0.76,
    coverJpegQuality: 0.84,
    grayscale: true,
    cleanCss: true,
    cleanCssMode: 'strict',
    removeEmbeddedFonts: true,
    resizeImages: true,
    preserveKindleToc: false,
    normalizeInternalPaths: true,
    defaultMaxMb: 10,
    outputSuffix: '.xteink.epub',
  }),
  kindle: Object.freeze({
    id: 'kindle',
    label: 'Kindle',
    shortLabel: 'Kindle',
    description: 'Paperwhite / Basic · TOC NCX+NAV preservado, imagens até 800 px e CSS limpo',
    width: 800,
    height: 1200,
    jpegQuality: 0.84,
    coverJpegQuality: 0.88,
    grayscale: false,
    cleanCss: true,
    cleanCssMode: 'kindle',
    removeEmbeddedFonts: false,
    resizeImages: true,
    preserveKindleToc: true,
    normalizeInternalPaths: false,
    defaultMaxMb: 50,
    outputSuffix: '.kindle.epub',
  }),
  kobo: Object.freeze({
    id: 'kobo',
    label: 'Kobo / E-ink',
    shortLabel: 'Kobo / E-ink',
    description: 'Kobo e E-ink geral · imagens até 1024 px e tipografia limpa',
    width: 1024,
    height: 1440,
    jpegQuality: 0.86,
    coverJpegQuality: 0.9,
    grayscale: false,
    cleanCss: true,
    cleanCssMode: 'balanced',
    removeEmbeddedFonts: false,
    resizeImages: true,
    preserveKindleToc: false,
    normalizeInternalPaths: false,
    defaultMaxMb: 60,
    outputSuffix: '.eink.epub',
  }),
});

export const EINK_OPTIMIZER_PROFILE_OPTIONS = Object.freeze(
  Object.values(EINK_OPTIMIZER_PROFILES).map((p) =>
    Object.freeze({
      value: p.id,
      label: p.shortLabel,
    })
  )
);

export const EINK_MAX_MB_PRESETS = Object.freeze([
  Object.freeze({ value: '5', label: '5 MB', mb: 5 }),
  Object.freeze({ value: '10', label: '10 MB', mb: 10 }),
  Object.freeze({ value: '25', label: '25 MB', mb: 25 }),
  Object.freeze({ value: '50', label: '50 MB', mb: 50 }),
]);

export function resolveEinkOptimizerProfile(profileId = 'xteink') {
  const key = String(profileId || 'xteink').trim().toLowerCase();
  return EINK_OPTIMIZER_PROFILES[key] || EINK_OPTIMIZER_PROFILES.xteink;
}

export const DEFAULT_XTEINK_OPTIONS = Object.freeze({
  cleanCss: true,
  removeEmbeddedFonts: true,
  resizeImages: true,
  grayscaleImages: true,
});
