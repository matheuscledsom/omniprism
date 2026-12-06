/**
 * Funções puras de geometria de colunas, paginação horizontal exata e
 * ancoragem de posição na rotação de tela do Leitor EPUB (OmniPrism v2.8.0 — Fase 1A).
 *
 * Sem dependência de DOM ou React — 100% testável em `node --test`.
 *
 * Invariante anti-vazamento lateral:
 * - Container externo tem `width: 100%`, `box-sizing: border-box`, `overflow: hidden`.
 * - Fluxo interno tem `padding-left = padding-right = paddingX`.
 * - `columnWidth = viewportWidth - 2 * paddingX`
 * - `columnGap = 2 * paddingX`
 * - `pageStride = columnWidth + columnGap === viewportWidth`
 *
 * Assim, a coluna `k` ocupa exatamente `[k * viewportWidth + paddingX, (k + 1) * viewportWidth - paddingX]`,
 * deixando `paddingX` limpo em ambos os lados e ZERO letras da coluna `k + 1` visíveis na borda direita.
 */

import { READER_MARGIN_PRESETS } from './readerThemeTokens.js';

export const MIN_READER_VIEWPORT_WIDTH = 200;
export const MIN_READER_COLUMN_WIDTH = 80;
export const MAX_READER_COLUMN_WIDTH = 680;

/**
 * Resolve o padding horizontal (em px inteiros) para uma largura de viewport e preset de margem.
 * Em telas largas ou paisagem (> 760 px), limita a largura maxima da coluna de texto a ~680 px
 * para manter medida tipografica confortavel sem quebrar `pageStride === viewportWidth`.
 */
export function resolveMarginPxForViewport(viewportWidth = 390, marginPreset = 'medium') {
  const safeWidth = Math.max(
    MIN_READER_VIEWPORT_WIDTH,
    Math.floor(Number(viewportWidth) || 390)
  );
  const preset =
    READER_MARGIN_PRESETS.find((m) => m.id === marginPreset) || READER_MARGIN_PRESETS[1];
  const maxColPad =
    safeWidth > 760 ? Math.floor((safeWidth - MAX_READER_COLUMN_WIDTH) / 2) : 0;
  const desired = Math.max(preset.px, Math.round(safeWidth * preset.ratio), maxColPad);
  const maxSafe = Math.max(0, Math.floor((safeWidth - MIN_READER_COLUMN_WIDTH) / 2));
  return Math.max(0, Math.min(maxSafe, desired));
}

/**
 * Calcula a geometria exata de 1 coluna por viewport sem vazamento lateral.
 *
 * @param {object} params
 * @param {number} params.viewportWidth Largura exata do palco de leitura (px)
 * @param {number} params.paddingX Padding horizontal de cada lado (px)
 * @returns {{ viewportWidth: number, paddingX: number, columnWidth: number, columnGap: number, pageStride: number }}
 */
export function computeColumnLayout({ viewportWidth = 390, paddingX = 24 } = {}) {
  const safeViewportWidth = Math.max(
    MIN_READER_COLUMN_WIDTH,
    Math.floor(Number(viewportWidth) || 390)
  );
  const maxPaddingX = Math.max(
    0,
    Math.floor((safeViewportWidth - MIN_READER_COLUMN_WIDTH) / 2)
  );
  const safePaddingX = Math.max(
    0,
    Math.min(maxPaddingX, Math.round(Number(paddingX) || 0))
  );

  const columnWidth = safeViewportWidth - safePaddingX * 2;
  const columnGap = safePaddingX * 2;
  const pageStride = columnWidth + columnGap;

  return {
    viewportWidth: safeViewportWidth,
    paddingX: safePaddingX,
    columnWidth,
    columnGap,
    pageStride,
  };
}

/**
 * Calcula o intervalo horizontal [left, right] ocupado pela coluna `pageIndex` (0-based),
 * útil para validar ausência de sobreposição ou vazamento no viewport `[k*W, (k+1)*W]`.
 */
export function computeColumnBounds(layout, pageIndex = 0) {
  const k = Math.max(0, Math.round(Number(pageIndex) || 0));
  const left = k * layout.pageStride + layout.paddingX;
  const right = left + layout.columnWidth;
  return { left, right };
}

/**
 * Calcula quantas páginas (colunas) um capítulo ocupa a partir do `scrollWidth` real
 * do elemento multi-coluna. Funciona de forma idêntica no Chromium/WebKit (que retornam
 * `N * stride - paddingX`) e no Firefox (que retorna `N * stride`), com tolerância de 2 px
 * para arredondamento subpixel.
 */
export function computeColumnPageCount({
  scrollWidth = 0,
  pageStride = 390,
  tolerancePx = 2,
} = {}) {
  const safeStride = Math.max(1, Math.floor(Number(pageStride) || 390));
  const safeScrollWidth = Math.max(0, Number(scrollWidth) || 0);
  const safeTol = Math.max(0, Number(tolerancePx) || 0);

  if (safeScrollWidth <= safeStride + safeTol) {
    return 1;
  }
  return Math.max(1, Math.ceil((safeScrollWidth - safeTol) / safeStride));
}

/**
 * Calcula o `scrollLeft` exato para alinhar a página virtual ao viewport sem buraco preto.
 */
export function computeAlignedScrollLeft({
  pageIndex = 0,
  pageCount = 1,
  pageStride = 390,
} = {}) {
  const safeCount = Math.max(1, Math.round(Number(pageCount) || 1));
  const safeStride = Math.max(1, Math.floor(Number(pageStride) || 390));
  const safePageIndex = Math.max(0, Math.min(safeCount - 1, Math.round(Number(pageIndex) || 0)));

  return {
    pageIndex: safePageIndex,
    pageCount: safeCount,
    scrollLeft: safePageIndex * safeStride,
    trackWidth: safeCount * safeStride,
  };
}

/**
 * Converte um offset de caractere no capítulo para o índice de página (0-based)
 * proporcional ao novo número de páginas após reflow/rotação.
 */
export function computePageIndexFromCharOffset({
  charOffset = 0,
  chapterCharLength = 1,
  pageCount = 1,
} = {}) {
  const safeLen = Math.max(1, Number(chapterCharLength) || 1);
  const safeOffset = Math.max(0, Math.min(safeLen, Number(charOffset) || 0));
  const safeCount = Math.max(1, Math.round(Number(pageCount) || 1));

  if (safeCount <= 1 || safeOffset <= 0) return 0;
  if (safeOffset >= safeLen) return safeCount - 1;

  return Math.max(0, Math.min(safeCount - 1, Math.floor((safeOffset / safeLen) * safeCount)));
}

/**
 * Estima o offset de caractere correspondente ao início de uma página (0-based) do capítulo.
 */
export function computeCharOffsetFromPageIndex({
  pageIndex = 0,
  pageCount = 1,
  chapterCharLength = 1,
} = {}) {
  const safeCount = Math.max(1, Math.round(Number(pageCount) || 1));
  const safePage = Math.max(0, Math.min(safeCount - 1, Math.round(Number(pageIndex) || 0)));
  const safeLen = Math.max(1, Math.round(Number(chapterCharLength) || 1));

  if (safePage <= 0) return 0;
  return Math.max(0, Math.min(safeLen, Math.round((safePage / safeCount) * safeLen)));
}

/**
 * Resolve a página ancorada e o `scrollLeft` exato ao redimensionar ou rotacionar a tela,
 * priorizando a coordenada DOM real do offset textual (`domAnchorX`) quando disponível e
 * recorrendo ao `charOffset` proporcional como fallback determinístico.
 */
export function resolveAnchorPageOnResize({
  charOffset = 0,
  chapterCharLength = 1,
  newPageCount = 1,
  pageStride = 390,
  domAnchorX = null,
} = {}) {
  const safeCount = Math.max(1, Math.round(Number(newPageCount) || 1));
  const safeStride = Math.max(1, Math.floor(Number(pageStride) || 390));

  let resolvedPageIndex;
  if (domAnchorX !== null && domAnchorX !== undefined && Number.isFinite(Number(domAnchorX))) {
    const clampedX = Math.max(0, Number(domAnchorX));
    resolvedPageIndex = Math.max(0, Math.min(safeCount - 1, Math.floor(clampedX / safeStride)));
  } else {
    resolvedPageIndex = computePageIndexFromCharOffset({
      charOffset,
      chapterCharLength,
      pageCount: safeCount,
    });
  }

  return computeAlignedScrollLeft({
    pageIndex: resolvedPageIndex,
    pageCount: safeCount,
    pageStride: safeStride,
  });
}
