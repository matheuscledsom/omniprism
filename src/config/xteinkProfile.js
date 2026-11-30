/**
 * Perfil de hardware e otimização de leitura E-ink (OmniPrism v2.7.4 — Fase 5C).
 *
 * O rótulo exibido na interface é sempre `XTEINK_UI_LABEL` ("Xteink").
 * O identificador exato do modelo permanece isolado apenas nesta constante.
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

export const DEFAULT_XTEINK_OPTIONS = Object.freeze({
  cleanCss: true,
  removeEmbeddedFonts: true,
  resizeImages: true,
  grayscaleImages: true,
});
