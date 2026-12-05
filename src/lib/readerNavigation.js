/**
 * Funções puras de navegação avançada do Leitor (OmniPrism v2.8.0 — Fase 1B):
 * - Rolagem contínua real entre capítulos (carregamento incremental e compensação de scroll no prepend)
 * - Scrubber com prévia de capítulo/página/percentual
 * - Histórico de salto ("Voltar onde estava")
 * - Formatação de barra de progresso (paginado vs contínuo)
 * - Animação de virada respeitando `prefers-reduced-motion`
 * - Atalhos de teclado no desktop
 * - Wake Lock API com fallback silencioso
 *
 * Sem dependência direta de DOM ou React — 100% testável em `node --test`.
 */

export const CONTINUOUS_EDGE_THRESHOLD_PX = 420;
export const MEANINGFUL_JUMP_CHAR_DELTA = 400;
export const MEANINGFUL_JUMP_PAGE_DELTA = 2;
export const MEANINGFUL_JUMP_PCT_DELTA = 1.5;

/**
 * Decide se o modo de rolagem contínua deve carregar o capítulo anterior ou próximo
 * sem recarregar o documento. Também trata capítulos curtos que não preenchem a tela.
 *
 * @param {object} params
 * @param {number[]} params.loadedIndices Índices de capítulos já montados (ordenados)
 * @param {number} params.totalChapters Total de capítulos do livro
 * @param {number} params.scrollTop Posição vertical atual (px)
 * @param {number} params.scrollHeight Altura total do conteúdo rolável (px)
 * @param {number} params.clientHeight Altura visível da janela (px)
 * @param {number} [params.thresholdPx=420] Distância das extremidades para pré-carregar
 * @returns {{ direction: 'next' | 'prev' | null, chapterIndex: number | null }}
 */
export function resolveNextContinuousLoad({
  loadedIndices = [],
  totalChapters = 0,
  scrollTop = 0,
  scrollHeight = 0,
  clientHeight = 640,
  thresholdPx = CONTINUOUS_EDGE_THRESHOLD_PX,
} = {}) {
  const total = Math.max(0, Math.floor(Number(totalChapters) || 0));
  if (total <= 1 || !Array.isArray(loadedIndices) || loadedIndices.length === 0) {
    return { direction: null, chapterIndex: null };
  }

  const sorted = [...loadedIndices]
    .map((n) => Math.floor(Number(n)))
    .filter((n) => Number.isFinite(n) && n >= 0 && n < total)
    .sort((a, b) => a - b);

  if (sorted.length === 0) {
    return { direction: null, chapterIndex: null };
  }

  const minIdx = sorted[0];
  const maxIdx = sorted[sorted.length - 1];
  const safeTop = Math.max(0, Number(scrollTop) || 0);
  const safeH = Math.max(0, Number(scrollHeight) || 0);
  const safeClient = Math.max(1, Number(clientHeight) || 640);
  const threshold = Math.max(60, Number(thresholdPx) || CONTINUOUS_EDGE_THRESHOLD_PX);

  const distanceToBottom = safeH - (safeTop + safeClient);
  if (distanceToBottom <= threshold && maxIdx + 1 < total) {
    return { direction: 'next', chapterIndex: maxIdx + 1 };
  }

  if (safeTop <= threshold && minIdx - 1 >= 0) {
    return { direction: 'prev', chapterIndex: minIdx - 1 };
  }

  return { direction: null, chapterIndex: null };
}

/**
 * Calcula o `scrollTop` compensado após inserir (prepend) o capítulo anterior acima do texto atual,
 * evitando salto visual ou perda do parágrafo visível.
 */
export function computeScrollTopAfterPrepend({
  previousScrollTop = 0,
  previousScrollHeight = 0,
  nextScrollHeight = 0,
} = {}) {
  const prevTop = Math.max(0, Number(previousScrollTop) || 0);
  const delta = Math.max(0, (Number(nextScrollHeight) || 0) - (Number(previousScrollHeight) || 0));
  return Math.max(0, Math.round(prevTop + delta));
}

/**
 * Determina o capítulo ativo e o offset textual estimado durante a rolagem contínua
 * com base nas seções montadas (`{ chapterIndex, top, height, charLength }`).
 */
export function resolveActiveContinuousChapter({
  sections = [],
  scrollTop = 0,
  viewportHeight = 640,
} = {}) {
  if (!Array.isArray(sections) || sections.length === 0) {
    return { chapterIndex: 0, charOffset: 0, chapterRatio: 0 };
  }

  const safeTop = Math.max(0, Number(scrollTop) || 0);
  const safeVpH = Math.max(100, Number(viewportHeight) || 640);
  const readingLine = safeTop + Math.min(96, safeVpH * 0.16);

  let active = sections[0];
  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    if (sec.top <= readingLine) {
      active = sec;
    } else {
      break;
    }
  }

  const secHeight = Math.max(1, Number(active.height) || 1);
  const scrollableSpan = Math.max(1, secHeight - Math.min(secHeight * 0.5, safeVpH * 0.4));
  const insideY = Math.max(0, readingLine - (Number(active.top) || 0));
  const ratio = Math.max(0, Math.min(1, insideY / scrollableSpan));
  const charLen = Math.max(1, Number(active.charLength) || 1);

  return {
    chapterIndex: Math.max(0, Math.floor(Number(active.chapterIndex) || 0)),
    charOffset: Math.max(0, Math.min(charLen, Math.round(ratio * charLen))),
    chapterRatio: ratio,
  };
}

/**
 * Calcula a prévia (capítulo, página estimada e %) para um percentual arrastado no scrubber.
 */
export function computeScrubPreview({
  pct = 0,
  format = 'epub',
  chapterCharLengths = [],
  getChapterTitle = null,
  fixedTotalPages = 1,
  totalPages = 1,
  toc = [],
} = {}) {
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  const safeTotalPages = Math.max(1, Math.round(Number(totalPages) || 1));

  if (format === 'epub' && Array.isArray(chapterCharLengths) && chapterCharLengths.length > 0) {
    const totalChars = chapterCharLengths.reduce((acc, n) => acc + Math.max(0, Number(n) || 0), 0);
    let remaining = Math.round((safePct / 100) * totalChars);
    let chIdx = 0;
    while (chIdx < chapterCharLengths.length - 1 && remaining > (chapterCharLengths[chIdx] || 0)) {
      remaining -= Math.max(0, chapterCharLengths[chIdx] || 0);
      chIdx += 1;
    }
    const chLen = Math.max(0, chapterCharLengths[chIdx] || 0);
    const targetCharOffset = Math.max(0, Math.min(chLen, remaining));
    const titleFromFn =
      typeof getChapterTitle === 'function' ? String(getChapterTitle(chIdx) || '').trim() : '';
    const titleFromToc = Array.isArray(toc)
      ? toc.find((t) => t?.chapterIndex === chIdx)?.label || ''
      : '';
    const chapterTitle = titleFromFn || titleFromToc || `Capítulo ${chIdx + 1}`;
    const estimatedPage = Math.max(
      1,
      Math.min(safeTotalPages, Math.round((safePct / 100) * (safeTotalPages - 1)) + 1)
    );

    return {
      progressPct: safePct,
      targetChapterIndex: chIdx,
      targetCharOffset,
      targetPageIndex: null,
      estimatedPage,
      chapterTitle,
    };
  }

  const safeFixed = Math.max(1, Math.round(Number(fixedTotalPages) || safeTotalPages));
  const targetPageIndex = Math.max(
    0,
    Math.min(safeFixed - 1, Math.round((safePct / 100) * (safeFixed - 1)))
  );
  const matchingToc = Array.isArray(toc)
    ? [...toc].reverse().find((t) => Number(t?.pageIndex) <= targetPageIndex)
    : null;

  return {
    progressPct: safePct,
    targetChapterIndex: null,
    targetCharOffset: 0,
    targetPageIndex,
    estimatedPage: targetPageIndex + 1,
    chapterTitle: matchingToc?.label || `Página ${targetPageIndex + 1}`,
  };
}

/**
 * Cria um ponto de retorno para o chip discreto "Voltar onde estava".
 */
export function createJumpReturnPoint({
  format = 'epub',
  chapterIndex = 0,
  charOffset = 0,
  pageIndex = 0,
  currentPage = 1,
  progressPct = 0,
  chapterTitle = '',
  reason = 'jump',
} = {}) {
  return {
    format,
    chapterIndex: Math.max(0, Math.floor(Number(chapterIndex) || 0)),
    charOffset: Math.max(0, Math.floor(Number(charOffset) || 0)),
    pageIndex: Math.max(0, Math.floor(Number(pageIndex) || 0)),
    currentPage: Math.max(1, Math.round(Number(currentPage) || 1)),
    progressPct: Math.max(0, Math.min(100, Number(progressPct) || 0)),
    chapterTitle: String(chapterTitle || '').trim(),
    reason: String(reason || 'jump'),
    createdAt: Date.now(),
  };
}

/**
 * Avalia se um salto alterou a posição de forma relevante o bastante para oferecer "Voltar onde estava".
 */
export function isMeaningfulJump(origin, target) {
  if (!origin || !target) return false;
  if (origin.format === 'epub') {
    if (origin.chapterIndex !== target.chapterIndex) return true;
    if (Math.abs((target.charOffset || 0) - (origin.charOffset || 0)) >= MEANINGFUL_JUMP_CHAR_DELTA) {
      return true;
    }
    return Math.abs((target.progressPct || 0) - (origin.progressPct || 0)) >= MEANINGFUL_JUMP_PCT_DELTA;
  }
  return Math.abs((target.pageIndex || 0) - (origin.pageIndex || 0)) >= MEANINGFUL_JUMP_PAGE_DELTA;
}

/**
 * Formata o texto curto do chip "Voltar onde estava".
 */
export function formatReturnChipLabel(point, readingMode = 'swipe') {
  if (!point) return '';
  if (point.format === 'epub' && readingMode === 'scroll') {
    return `Voltar onde estava · ${Math.round(point.progressPct)}%`;
  }
  return `Voltar onde estava · Pág. ${point.currentPage}`;
}

/**
 * Formata a linha de progresso limpa em tabular-nums:
 * - Paginado (ou PDF/CBZ): "Pág. X de Y · Faltam Z págs · W%"
 * - Rolagem contínua (EPUB): "W% · capítulo atual"
 */
export function formatReaderProgressStatus({
  readingMode = 'swipe',
  format = 'epub',
  currentPage = 1,
  totalPages = 1,
  remainingPages = 0,
  progressPct = 0,
  chapterTitle = '',
} = {}) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(progressPct) || 0)));
  if (format === 'epub' && readingMode === 'scroll') {
    const cleanTitle = String(chapterTitle || 'Capítulo atual').trim() || 'Capítulo atual';
    return `${pct}% · ${cleanTitle}`;
  }
  const cur = Math.max(1, Math.round(Number(currentPage) || 1));
  const total = Math.max(cur, Math.round(Number(totalPages) || 1));
  const rem = Math.max(0, Math.round(Number(remainingPages) || 0));
  return `Pág. ${cur} de ${total} · Faltam ${rem} págs · ${pct}%`;
}

/**
 * Resolve a animação efetiva de virada de página respeitando `prefers-reduced-motion`.
 */
export function resolveEffectivePageAnimation(pageAnimation = 'slide', reducedMotion = false) {
  if (reducedMotion) return 'none';
  if (pageAnimation === 'fade' || pageAnimation === 'none') return pageAnimation;
  return 'slide';
}

/**
 * Resolve atalhos de teclado no desktop de forma determinística e sem conflito com campos digitáveis.
 */
export function resolveReaderKeyboardAction({
  key = '',
  shiftKey = false,
  ctrlKey = false,
  metaKey = false,
  altKey = false,
  isInputFocused = false,
  activeSheet = null,
  hasSelection = false,
  readingMode = 'swipe',
  rtl = false,
  allowSearch = true,
} = {}) {
  if (!key) return 'none';

  if (key === 'Escape') {
    if (isInputFocused || activeSheet) return 'close-sheet';
    if (hasSelection) return 'close-selection';
    return 'close-reader';
  }

  if (isInputFocused) return 'none';

  // Ctrl+F / Cmd+F abre busca interna no livro (EPUB/PDF)
  if ((ctrlKey || metaKey) && !altKey && key.toLowerCase() === 'f') {
    return allowSearch ? 'open-search' : 'none';
  }

  if (ctrlKey || metaKey || altKey || activeSheet) return 'none';

  if (readingMode === 'scroll') {
    if (key === 'PageDown' || (key === ' ' && !shiftKey)) return 'scroll-page-down';
    if (key === 'PageUp' || (key === ' ' && shiftKey)) return 'scroll-page-up';
    if (key === 'ArrowDown') return 'scroll-line-down';
    if (key === 'ArrowUp') return 'scroll-line-up';
    if (key === 'Home') return 'go-start';
    if (key === 'End') return 'go-end';
    if (key === 'ArrowRight') return 'next-chapter';
    if (key === 'ArrowLeft') return 'prev-chapter';
    return 'none';
  }

  // Modo paginado (EPUB, PDF, CBZ)
  if (key === 'ArrowRight') return rtl ? 'prev-page' : 'next-page';
  if (key === 'ArrowLeft') return rtl ? 'next-page' : 'prev-page';
  if (key === 'PageDown' || (key === ' ' && !shiftKey)) return 'next-page';
  if (key === 'PageUp' || (key === ' ' && shiftKey)) return 'prev-page';
  if (key === 'Home') return 'go-start';
  if (key === 'End') return 'go-end';

  return 'none';
}

/**
 * Controlador seguro da Screen Wake Lock API com fallback silencioso.
 * Re-adquire automaticamente quando a aba volta para `visible` (exigência da especificação W3C).
 */
export function createScreenWakeLockController({
  wakeLockApi = typeof navigator !== 'undefined' ? navigator.wakeLock : null,
  documentRef = typeof document !== 'undefined' ? document : null,
} = {}) {
  let sentinel = null;
  let desiredActive = false;

  const isSupported = Boolean(wakeLockApi && typeof wakeLockApi.request === 'function');

  async function acquire() {
    desiredActive = true;
    if (!isSupported) return { ok: false, supported: false };
    if (documentRef && documentRef.visibilityState && documentRef.visibilityState !== 'visible') {
      return { ok: false, supported: true, deferred: true };
    }
    if (sentinel && !sentinel.released) {
      return { ok: true, supported: true, active: true };
    }
    try {
      const nextSentinel = await wakeLockApi.request('screen');
      sentinel = nextSentinel;
      if (typeof nextSentinel?.addEventListener === 'function') {
        nextSentinel.addEventListener('release', () => {
          if (sentinel === nextSentinel) {
            sentinel = null;
          }
        });
      }
      return { ok: true, supported: true, active: true };
    } catch {
      sentinel = null;
      return { ok: false, supported: true, active: false };
    }
  }

  async function release() {
    desiredActive = false;
    const current = sentinel;
    sentinel = null;
    if (!current || typeof current.release !== 'function') {
      return { ok: true, released: true };
    }
    try {
      await current.release();
    } catch {
      // Fallback silencioso
    }
    return { ok: true, released: true };
  }

  async function handleVisibilityChange() {
    if (!desiredActive) return { ok: false, active: false };
    if (documentRef?.visibilityState === 'visible') {
      return acquire();
    }
    return { ok: false, active: false };
  }

  return {
    isSupported,
    isActive: () => Boolean(sentinel && !sentinel.released),
    isDesired: () => desiredActive,
    acquire,
    release,
    handleVisibilityChange,
  };
}
