/**
 * Funções puras de posição fiel (`locator`), paginação virtual EPUB,
 * preset de 8–12 palavras por linha, mapeamento para páginas do catálogo
 * e estimativa de tempo restante por capítulo e livro (OmniPrism v2.7.4 — Fase 5B).
 */

import {
  EPUB_ENGINE_FOLIATE,
  EPUB_ENGINE_OMNIPRISM,
  normalizeEpubEngineId,
} from './readerEngineRegistry.js';
import {
  READER_FONT_SIZE_STEPS,
  READER_MARGIN_PRESETS,
} from './readerThemeTokens.js';

export const DEFAULT_READING_WPM = 230;
export const MIN_SESSIONS_FOR_PERSONAL_WPM = 3;
export const ESTIMATED_WORDS_PER_PAGE = 260;

/**
 * Calcula o tamanho de fonte ideal (em passos de `READER_FONT_SIZE_STEPS`)
 * para entregar entre 8 e 12 palavras por linha (~55 a 64 caracteres) na largura atual.
 */
export function computeIdealFontSizeForWidth({
  viewportWidthPx = 390,
  marginPreset = 'medium',
  fontFamily = 'serif',
} = {}) {
  const safeViewport = Math.max(260, Number(viewportWidthPx) || 390);
  const marginMeta =
    READER_MARGIN_PRESETS.find((m) => m.id === marginPreset) || READER_MARGIN_PRESETS[1];
  const marginSide = Math.max(marginMeta.px, Math.round(safeViewport * marginMeta.ratio));
  const usableWidth = Math.min(720, Math.max(200, safeViewport - marginSide * 2));

  // Largura média de caractere em proporção ao font-size
  const charRatio =
    fontFamily === 'opendyslexic' ? 0.58 : fontFamily === 'sans' ? 0.5 : 0.48;
  // Alvo de 10 palavras por linha (~58 caracteres médios em português/inglês)
  const targetCharsPerLine = 58;
  const idealPx = usableWidth / (targetCharsPerLine * charRatio);

  let closest = READER_FONT_SIZE_STEPS[0];
  let smallestDiff = Math.abs(idealPx - closest);
  for (const step of READER_FONT_SIZE_STEPS) {
    const diff = Math.abs(idealPx - step);
    if (diff < smallestDiff) {
      smallestDiff = diff;
      closest = step;
    }
  }

  const estimatedCharsPerLine = Math.round(usableWidth / (closest * charRatio));
  const estimatedWordsPerLine = Math.max(
    4,
    Math.round((estimatedCharsPerLine / 5.8) * 10) / 10
  );

  return {
    fontSize: closest,
    usableWidth,
    estimatedCharsPerLine,
    estimatedWordsPerLine,
  };
}

/**
 * Estima quantos caracteres cabem em uma página virtual dada a geometria e tipografia atuais.
 */
export function estimateCharsPerVirtualPage({
  viewportWidthPx = 390,
  viewportHeightPx = 700,
  fontSize = 18,
  lineHeight = 1.5,
  marginPreset = 'medium',
  fontFamily = 'serif',
} = {}) {
  const safeW = Math.max(240, Number(viewportWidthPx) || 390);
  const safeH = Math.max(300, Number(viewportHeightPx) || 700);
  const marginMeta =
    READER_MARGIN_PRESETS.find((m) => m.id === marginPreset) || READER_MARGIN_PRESETS[1];
  const sideMargin = Math.max(marginMeta.px, Math.round(safeW * marginMeta.ratio));
  const textWidth = Math.min(720, Math.max(180, safeW - sideMargin * 2));
  const textHeight = Math.max(200, safeH - 96); // reserva respiro superior + rodapé discreto

  const charRatio =
    fontFamily === 'opendyslexic' ? 0.58 : fontFamily === 'sans' ? 0.5 : 0.48;
  const charsPerLine = Math.max(20, Math.floor(textWidth / (Math.max(12, fontSize) * charRatio)));
  const linesPerPage = Math.max(6, Math.floor(textHeight / (Math.max(12, fontSize) * Math.max(1.2, lineHeight))));

  return Math.max(180, Math.round(charsPerLine * linesPerPage * 0.86));
}

/**
 * Recalcula páginas virtuais totais e página atual a partir de um `locator` fiel
 * (`{ kind: 'epub', chapterIndex, charOffset }`) quando fonte, entrelinha ou margem mudam.
 *
 * A posição textual (`chapterIndex` + `charOffset`) permanece idêntica enquanto
 * `totalVirtualPages` e `currentVirtualPage` são recalculados.
 */
export function recalculateEpubPositionFromLocator({
  chapterCharLengths = [],
  locator = null,
  charsPerVirtualPage = 1200,
} = {}) {
  const lengths = (Array.isArray(chapterCharLengths) ? chapterCharLengths : []).map((n) =>
    Math.max(1, Math.round(Number(n) || 1))
  );
  if (lengths.length === 0) {
    return {
      locator: { kind: 'epub', chapterIndex: 0, charOffset: 0 },
      chapterIndex: 0,
      charOffset: 0,
      chapterPageIndex: 0,
      chapterPageCount: 1,
      currentVirtualPage: 1,
      totalVirtualPages: 1,
      progressPct: 0,
    };
  }

  const safeCharsPerPage = Math.max(120, Math.round(Number(charsPerVirtualPage) || 1200));
  const chapterIndex = Math.max(
    0,
    Math.min(lengths.length - 1, Math.round(Number(locator?.chapterIndex) || 0))
  );
  const currentChapterLen = lengths[chapterIndex];
  const charOffset = Math.max(
    0,
    Math.min(currentChapterLen, Math.round(Number(locator?.charOffset) || 0))
  );

  const pagesPerChapter = lengths.map((len) => Math.max(1, Math.ceil(len / safeCharsPerPage)));
  const totalVirtualPages = pagesPerChapter.reduce((acc, p) => acc + p, 0);

  let pagesBefore = 0;
  for (let i = 0; i < chapterIndex; i += 1) {
    pagesBefore += pagesPerChapter[i];
  }

  const chapterPageCount = pagesPerChapter[chapterIndex];
  const chapterPageIndex = Math.max(
    0,
    Math.min(chapterPageCount - 1, Math.floor(charOffset / safeCharsPerPage))
  );
  const currentVirtualPage = Math.min(totalVirtualPages, pagesBefore + chapterPageIndex + 1);

  const totalBookChars = lengths.reduce((acc, n) => acc + n, 0);
  let charsBefore = 0;
  for (let i = 0; i < chapterIndex; i += 1) {
    charsBefore += lengths[i];
  }
  const progressPct =
    totalBookChars > 0
      ? Math.max(
          0,
          Math.min(100, Math.round(((charsBefore + charOffset) / totalBookChars) * 1000) / 10)
        )
      : 0;

  return {
    locator: {
      kind: 'epub',
      chapterIndex,
      charOffset,
    },
    chapterIndex,
    charOffset,
    chapterPageIndex,
    chapterPageCount,
    currentVirtualPage,
    totalVirtualPages,
    progressPct,
  };
}

/**
 * Resolve o número de página exibido no rodapé.
 * Se o livro estiver vinculado a uma obra do Catálogo com `totalPages`, calcula:
 *   `page = round(progresso × totalPages do catálogo)`
 */
export function resolveDisplayedPageNumbers({
  progressPct = 0,
  currentPage = 1,
  totalPages = 1,
  catalogTotalPages = null,
} = {}) {
  const safePct = Math.max(0, Math.min(100, Number(progressPct) || 0));
  const safeCatalogTotal =
    Number(catalogTotalPages) > 0 ? Math.round(Number(catalogTotalPages)) : null;

  if (safeCatalogTotal) {
    const mapped = Math.max(
      0,
      Math.min(safeCatalogTotal, Math.round((safePct / 100) * safeCatalogTotal))
    );
    const displayCurrent = safePct > 0 && mapped === 0 ? 1 : mapped;
    return {
      usingCatalogPages: true,
      currentPage: displayCurrent,
      totalPages: safeCatalogTotal,
      remainingPages: Math.max(0, safeCatalogTotal - displayCurrent),
      progressPct: Math.round(safePct * 10) / 10,
    };
  }

  const safeTotal = Math.max(1, Math.round(Number(totalPages) || 1));
  const safeCurrent = Math.max(1, Math.min(safeTotal, Math.round(Number(currentPage) || 1)));
  return {
    usingCatalogPages: false,
    currentPage: safeCurrent,
    totalPages: safeTotal,
    remainingPages: Math.max(0, safeTotal - safeCurrent),
    progressPct: Math.round(safePct * 10) / 10,
  };
}

/**
 * Calcula palavras por minuto (WPM) a partir das sessões gravadas em `reading_sessions`.
 * Usa 230 WPM como padrão até existirem pelo menos 3 sessões válidas (>= 20 s).
 */
export function computeReadingSpeedWpm(
  sessions = [],
  {
    defaultWpm = DEFAULT_READING_WPM,
    minSessions = MIN_SESSIONS_FOR_PERSONAL_WPM,
  } = {}
) {
  const list = Array.isArray(sessions) ? sessions : [];
  let validCount = 0;
  let totalWords = 0;
  let totalMinutes = 0;

  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const startMs = Date.parse(String(s.startedAt || ''));
    const endMs = Date.parse(String(s.endedAt || ''));
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    const durationSec = (endMs - startMs) / 1000;
    if (durationSec < 20) continue;

    const explicitWords = Number(s.wordsRead);
    const derivedWords =
      Number.isFinite(explicitWords) && explicitWords > 0
        ? explicitWords
        : Math.max(0, Number(s.pagesRead) || 0) * ESTIMATED_WORDS_PER_PAGE;

    if (derivedWords <= 0) continue;

    validCount += 1;
    totalWords += derivedWords;
    totalMinutes += durationSec / 60;
  }

  if (validCount < minSessions || totalMinutes <= 0) {
    return {
      wpm: defaultWpm,
      isDefault: true,
      validSessionsCount: validCount,
    };
  }

  const rawWpm = totalWords / totalMinutes;
  const clampedWpm = Math.max(80, Math.min(650, Math.round(rawWpm)));

  return {
    wpm: clampedWpm,
    isDefault: false,
    validSessionsCount: validCount,
  };
}

export function formatMinutesLabel(minutes) {
  const safe = Number(minutes);
  if (!Number.isFinite(safe) || safe <= 0) return 'Concluído';
  if (safe < 1) return '< 1 min';
  const rounded = Math.round(safe);
  if (rounded < 60) return `${rounded} min`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m > 0 ? `${h}h ${m} min` : `${h}h`;
}

export function computeRemainingReadingTime({
  remainingChapterWords = 0,
  remainingBookWords = 0,
  wpm = DEFAULT_READING_WPM,
} = {}) {
  const safeWpm = Math.max(60, Number(wpm) || DEFAULT_READING_WPM);
  const chapWords = Math.max(0, Number(remainingChapterWords) || 0);
  const bookWords = Math.max(0, Number(remainingBookWords) || 0);

  const chapterMinutes = chapWords > 0 ? chapWords / safeWpm : 0;
  const bookMinutes = bookWords > 0 ? bookWords / safeWpm : 0;

  return {
    wpm: safeWpm,
    chapterMinutes: Math.round(chapterMinutes * 10) / 10,
    bookMinutes: Math.round(bookMinutes * 10) / 10,
    chapterLabel: formatMinutesLabel(chapterMinutes),
    bookLabel: formatMinutesLabel(bookMinutes),
  };
}

/**
 * Monta um localizador EPUB padronizado incluindo o motor de origem, tipo de localizador
 * (`offset` ou `cfi`), posição no capítulo e porcentagem comum (`progressPct`).
 */
export function buildEpubEngineLocator({
  engine = EPUB_ENGINE_OMNIPRISM,
  chapterIndex = 0,
  charOffset = 0,
  chapterCharLengths = [],
  cfi = null,
  explicitProgressPct = null,
} = {}) {
  const normEngine = normalizeEpubEngineId(engine);
  const lengths = (Array.isArray(chapterCharLengths) ? chapterCharLengths : []).map((n) =>
    Math.max(1, Math.round(Number(n) || 1))
  );
  const safeChIdx =
    lengths.length > 0
      ? Math.max(0, Math.min(lengths.length - 1, Math.round(Number(chapterIndex) || 0)))
      : Math.max(0, Math.round(Number(chapterIndex) || 0));
  const currentChLen = lengths[safeChIdx] || 1;
  const safeOffset = Math.max(0, Math.min(currentChLen, Math.round(Number(charOffset) || 0)));
  const chapterProgress = Math.max(
    0,
    Math.min(1, Math.round((safeOffset / Math.max(1, currentChLen)) * 10000) / 10000)
  );

  let progressPct = 0;
  if (
    explicitProgressPct !== null &&
    explicitProgressPct !== undefined &&
    Number.isFinite(Number(explicitProgressPct))
  ) {
    progressPct = Math.max(0, Math.min(100, Math.round(Number(explicitProgressPct) * 10) / 10));
  } else if (lengths.length > 0) {
    const totalChars = lengths.reduce((acc, n) => acc + n, 0);
    let charsBefore = 0;
    for (let i = 0; i < safeChIdx; i += 1) charsBefore += lengths[i];
    progressPct =
      totalChars > 0
        ? Math.max(0, Math.min(100, Math.round(((charsBefore + safeOffset) / totalChars) * 1000) / 10))
        : 0;
  }

  return {
    kind: 'epub',
    engine: normEngine,
    locatorType: normEngine === EPUB_ENGINE_FOLIATE ? 'cfi' : 'offset',
    chapterIndex: safeChIdx,
    charOffset: safeOffset,
    chapterProgress,
    progressPct,
    ...(normEngine === EPUB_ENGINE_FOLIATE && cfi ? { cfi: String(cfi) } : {}),
  };
}

/**
 * Converte um localizador salvo ao trocar de motor (`omniprism` <-> `foliate`).
 * Como os localizadores diferem (`chapterIndex + charOffset` vs `CFI`), retoma
 * por capítulo + porcentagem aproximada (ou porcentagem global se a contagem de capítulos divergir)
 * e retorna `approximate: true` com o aviso "Posição aproximada".
 */
export function convertEpubLocatorBetweenEngines({
  locator = null,
  targetEngine = EPUB_ENGINE_OMNIPRISM,
  chapterCharLengths = [],
  bookProgressPct = 0,
  targetCfiBuilder = null,
} = {}) {
  const target = normalizeEpubEngineId(targetEngine);
  const lengths = (Array.isArray(chapterCharLengths) ? chapterCharLengths : []).map((n) =>
    Math.max(1, Math.round(Number(n) || 1))
  );
  const safeLengths = lengths.length > 0 ? lengths : [1000];

  const sourceEngine = locator?.engine
    ? normalizeEpubEngineId(locator.engine)
    : locator?.locatorType === 'cfi' || locator?.cfi
      ? EPUB_ENGINE_FOLIATE
      : locator?.kind === 'epub'
        ? EPUB_ENGINE_OMNIPRISM
        : null;

  const isSwitchingEngine = Boolean(sourceEngine && sourceEngine !== target);

  // Se já está no mesmo motor, preserva posição exata sem aviso de aproximação
  if (!isSwitchingEngine && locator && typeof locator === 'object') {
    const sameCh = Math.max(
      0,
      Math.min(safeLengths.length - 1, Math.round(Number(locator.chapterIndex) || 0))
    );
    const sameOffset = Math.max(
      0,
      Math.min(safeLengths[sameCh], Math.round(Number(locator.charOffset) || 0))
    );
    return {
      approximate: false,
      notice: '',
      locator: buildEpubEngineLocator({
        engine: target,
        chapterIndex: sameCh,
        charOffset: sameOffset,
        chapterCharLengths: safeLengths,
        cfi: locator.cfi || (typeof targetCfiBuilder === 'function' ? targetCfiBuilder(sameCh, sameOffset) : null),
        explicitProgressPct: locator.progressPct ?? bookProgressPct,
      }),
    };
  }

  // Conversão entre motores: retoma por capítulo + porcentagem aproximada (ou progresso global)
  let resolvedChIdx = 0;
  let resolvedOffset = 0;
  const fallbackPct = Math.max(
    0,
    Math.min(100, Number(locator?.progressPct ?? bookProgressPct) || 0)
  );

  const hasValidChapter =
    locator &&
    Number.isInteger(Number(locator.chapterIndex)) &&
    Number(locator.chapterIndex) >= 0 &&
    Number(locator.chapterIndex) < safeLengths.length;

  if (hasValidChapter) {
    resolvedChIdx = Number(locator.chapterIndex);
    const chLen = safeLengths[resolvedChIdx];
    if (
      locator.chapterProgress !== null &&
      locator.chapterProgress !== undefined &&
      Number.isFinite(Number(locator.chapterProgress))
    ) {
      resolvedOffset = Math.round(
        Math.max(0, Math.min(1, Number(locator.chapterProgress))) * chLen
      );
    } else if (Number.isFinite(Number(locator.charOffset)) && Number(locator.charOffset) > 0) {
      resolvedOffset = Math.min(chLen, Math.round(Number(locator.charOffset)));
    } else {
      resolvedOffset = 0;
    }
  } else if (fallbackPct > 0) {
    const totalChars = safeLengths.reduce((acc, n) => acc + n, 0);
    let remaining = Math.round((fallbackPct / 100) * totalChars);
    for (let i = 0; i < safeLengths.length; i += 1) {
      if (remaining <= safeLengths[i] || i === safeLengths.length - 1) {
        resolvedChIdx = i;
        resolvedOffset = Math.max(0, Math.min(safeLengths[i], remaining));
        break;
      }
      remaining -= safeLengths[i];
    }
  }

  const nextCfi =
    target === EPUB_ENGINE_FOLIATE && typeof targetCfiBuilder === 'function'
      ? targetCfiBuilder(resolvedChIdx, resolvedOffset)
      : target === EPUB_ENGINE_FOLIATE
        ? `epubcfi(/6/${(resolvedChIdx + 1) * 2}!/4/2:${resolvedOffset})`
        : null;

  return {
    approximate: isSwitchingEngine,
    notice: isSwitchingEngine
      ? 'Posição aproximada (capítulo e porcentagem convertidos ao trocar de motor).'
      : '',
    locator: buildEpubEngineLocator({
      engine: target,
      chapterIndex: resolvedChIdx,
      charOffset: resolvedOffset,
      chapterCharLengths: safeLengths,
      cfi: nextCfi,
      explicitProgressPct: fallbackPct,
    }),
  };
}
