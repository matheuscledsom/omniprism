/**
 * Zonas de toque e máquina de gestos pura do Leitor (OmniPrism v2.8.0 — Fase 1A).
 *
 * Sem dependência de DOM ou React — 100% testável em `node --test`.
 *
 * Mapa de gestos:
 * - 1 toque na faixa direita (30%) ou borda inferior (15%): próxima página (em `tap-swipe`).
 * - 1 toque na faixa esquerda (30%) ou borda superior (15%): página anterior (em `tap-swipe`).
 * - 1 toque no centro (40%): abre/fecha HUD superior e rodapé discreto.
 * - 2 toques rápidos (double-tap) no texto: alterna Marcador de Página.
 * - Pressionar e segurar (long-press) ou seleção de texto ativa: abre Dicionário + Destaque + Vocabulário
 *   e NUNCA dispara virada de página.
 * - Em modo rolagem contínua (`scroll`), toques laterais e swipes horizontais não conflitam com a rolagem.
 */

export const GESTURE_MODE_TAP_SWIPE = 'tap-swipe';
export const GESTURE_MODE_SWIPE_ONLY = 'swipe-only';

export const LEFT_TAP_ZONE_RATIO = 0.3;
export const RIGHT_TAP_ZONE_RATIO = 0.7;
export const TOP_EDGE_ZONE_RATIO = 0.15;
export const BOTTOM_EDGE_ZONE_RATIO = 0.85;

export const TAP_MAX_MOVE_PX = 10;
export const DOUBLE_TAP_WINDOW_MS = 260;
export const DOUBLE_TAP_MAX_DIST_PX = 42;
export const LONG_PRESS_MS = 450;
export const SWIPE_THRESHOLD_RATIO = 0.16;
export const SWIPE_MAX_THRESHOLD_PX = 72;
export const SWIPE_FLICK_MIN_PX = 28;
export const SWIPE_FLICK_MAX_MS = 240;

export function normalizeGestureMode(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === GESTURE_MODE_SWIPE_ONLY || clean === 'swipe') {
    return GESTURE_MODE_SWIPE_ONLY;
  }
  return GESTURE_MODE_TAP_SWIPE;
}

/**
 * Resolve qual ação 1 toque limpo deve executar dada a posição `(x, y)` e o modo configurado.
 *
 * @param {object} params
 * @param {number} params.x Posição X relativa ao palco (px)
 * @param {number} params.width Largura do palco (px)
 * @param {string} [params.mode='tap-swipe'] 'tap-swipe' | 'swipe-only'
 * @param {number|null} [params.y=null] Posição Y relativa ao palco (px, opcional)
 * @param {number|null} [params.height=null] Altura do palco (px, opcional)
 * @param {string} [params.readingMode='swipe'] 'swipe' (paginado) | 'scroll' (rolagem contínua)
 * @param {boolean} [params.rtl=false] Direção direita-para-esquerda (Mangá CBZ)
 * @returns {'prev' | 'next' | 'hud' | 'none'}
 */
export function resolveTapZone({
  x = 0,
  width = 390,
  mode = GESTURE_MODE_TAP_SWIPE,
  y = null,
  height = null,
  readingMode = 'swipe',
  rtl = false,
} = {}) {
  const safeW = Math.max(1, Number(width) || 390);
  const relX = Math.max(0, Math.min(1, Number(x) / safeW));
  const normMode = normalizeGestureMode(mode);

  const isLeftStrip = relX < LEFT_TAP_ZONE_RATIO;
  const isRightStrip = relX > RIGHT_TAP_ZONE_RATIO;
  const isCenterStrip = !isLeftStrip && !isRightStrip;

  // Em rolagem contínua, toques nunca disparam virada de página; apenas centro alterna HUD.
  if (readingMode === 'scroll') {
    return isCenterStrip ? 'hud' : 'none';
  }

  // Em Somente Swipe, apenas a faixa central (40%) alterna o HUD; bordas são ignoradas.
  if (normMode === GESTURE_MODE_SWIPE_ONLY) {
    return isCenterStrip ? 'hud' : 'none';
  }

  // Modo Toque + Swipe (paginado)
  if (isLeftStrip) {
    return rtl ? 'next' : 'prev';
  }
  if (isRightStrip) {
    return rtl ? 'prev' : 'next';
  }

  // Faixa central (40%): verifica borda superior (15%) e borda inferior (15%) quando Y/height existem
  if (
    y !== null &&
    y !== undefined &&
    height !== null &&
    height !== undefined &&
    Number(height) > 0
  ) {
    const relY = Math.max(0, Math.min(1, Number(y) / Number(height)));
    if (relY < TOP_EDGE_ZONE_RATIO) {
      return rtl ? 'next' : 'prev';
    }
    if (relY > BOTTOM_EDGE_ZONE_RATIO) {
      return rtl ? 'prev' : 'next';
    }
  }

  return 'hud';
}

/**
 * Máquina de estados pura para gestos do leitor (tap, double-tap, long-press, swipe e seleção).
 * Não agenda timers internos — retorna instruções determinísticas (`delayMs`, `type`, `action`)
 * para que tanto a UI React quanto os testes unitários controlem o relógio sem flakiness.
 */
export function createReaderGestureMachine(initialConfig = {}) {
  let config = {
    mode: normalizeGestureMode(initialConfig.mode),
    readingMode: initialConfig.readingMode === 'scroll' ? 'scroll' : 'swipe',
    rtl: Boolean(initialConfig.rtl),
    viewportWidth: Math.max(1, Number(initialConfig.viewportWidth) || 390),
    viewportHeight: Math.max(1, Number(initialConfig.viewportHeight) || 640),
    doubleTapWindowMs: Number(initialConfig.doubleTapWindowMs) || DOUBLE_TAP_WINDOW_MS,
    longPressMs: Number(initialConfig.longPressMs) || LONG_PRESS_MS,
  };

  let activePointer = null;
  let pendingTap = null;

  function updateConfig(patch = {}) {
    config = {
      ...config,
      ...(patch.mode !== undefined ? { mode: normalizeGestureMode(patch.mode) } : {}),
      ...(patch.readingMode !== undefined
        ? { readingMode: patch.readingMode === 'scroll' ? 'scroll' : 'swipe' }
        : {}),
      ...(patch.rtl !== undefined ? { rtl: Boolean(patch.rtl) } : {}),
      ...(patch.viewportWidth !== undefined
        ? { viewportWidth: Math.max(1, Number(patch.viewportWidth) || 390) }
        : {}),
      ...(patch.viewportHeight !== undefined
        ? { viewportHeight: Math.max(1, Number(patch.viewportHeight) || 640) }
        : {}),
      ...(patch.doubleTapWindowMs !== undefined
        ? { doubleTapWindowMs: Math.max(50, Number(patch.doubleTapWindowMs) || DOUBLE_TAP_WINDOW_MS) }
        : {}),
      ...(patch.longPressMs !== undefined
        ? { longPressMs: Math.max(150, Number(patch.longPressMs) || LONG_PRESS_MS) }
        : {}),
    };
  }

  function cancelPendingTap() {
    pendingTap = null;
  }

  function reset() {
    activePointer = null;
    pendingTap = null;
  }

  function onPointerDown({
    x = 0,
    y = 0,
    time = 0,
    isInteractiveTarget = false,
    hasSelection = false,
  } = {}) {
    if (isInteractiveTarget) {
      activePointer = null;
      return { type: 'ignore', shouldStartLongPressTimer: false };
    }

    activePointer = {
      startX: Number(x) || 0,
      startY: Number(y) || 0,
      lastX: Number(x) || 0,
      lastY: Number(y) || 0,
      startTime: Number(time) || 0,
      moved: false,
      axis: null,
      longPressFired: false,
      startedWithSelection: Boolean(hasSelection),
    };

    return {
      type: 'pointer-down',
      shouldStartLongPressTimer: !hasSelection,
      longPressMs: config.longPressMs,
    };
  }

  function onLongPressTimer({ time = 0, hasSelection = false } = {}) {
    if (!activePointer || activePointer.moved || activePointer.longPressFired) {
      return { type: 'ignore' };
    }
    const elapsed = (Number(time) || 0) - activePointer.startTime;
    if (time > 0 && elapsed < config.longPressMs - 20) {
      return { type: 'ignore' };
    }
    activePointer.longPressFired = true;
    pendingTap = null;
    return {
      type: 'long-press',
      action: 'selection',
      shouldTurnPage: false,
      x: activePointer.startX,
      y: activePointer.startY,
      hasSelection: Boolean(hasSelection),
    };
  }

  function onPointerMove({ x = 0, y = 0, hasSelection = false } = {}) {
    if (!activePointer) return { type: 'ignore', dragOffsetX: 0 };

    if (hasSelection || activePointer.longPressFired || activePointer.startedWithSelection) {
      activePointer.moved = true;
      activePointer.axis = 'selection';
      pendingTap = null;
      return { type: 'selection-active', dragOffsetX: 0, cancelLongPressTimer: true };
    }

    const curX = Number(x) || 0;
    const curY = Number(y) || 0;
    const dx = curX - activePointer.startX;
    const dy = curY - activePointer.startY;
    activePointer.lastX = curX;
    activePointer.lastY = curY;

    if (!activePointer.moved && Math.hypot(dx, dy) > TAP_MAX_MOVE_PX) {
      activePointer.moved = true;
      activePointer.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'horizontal' : 'vertical';
      pendingTap = null;
    }

    if (activePointer.axis === 'horizontal' && config.readingMode !== 'scroll') {
      return {
        type: 'drag',
        dragOffsetX: dx,
        cancelLongPressTimer: true,
      };
    }

    if (activePointer.moved) {
      return {
        type: 'scroll',
        dragOffsetX: 0,
        cancelLongPressTimer: true,
      };
    }

    return { type: 'still', dragOffsetX: 0, cancelLongPressTimer: false };
  }

  function onPointerCancel() {
    activePointer = null;
    pendingTap = null;
    return { type: 'cancel', dragOffsetX: 0, shouldTurnPage: false };
  }

  function onPointerUp({ x = 0, y = 0, time = 0, hasSelection = false } = {}) {
    const pointer = activePointer;
    activePointer = null;
    if (!pointer) {
      return { type: 'ignore', shouldTurnPage: false };
    }

    const endX = Number(x) || pointer.lastX;
    const endY = Number(y) || pointer.lastY;
    const endTime = Number(time) || pointer.startTime;
    const dx = endX - pointer.startX;
    const elapsed = Math.max(1, endTime - pointer.startTime);

    // Seleção de texto ou long-press NUNCA disparam virada de página
    if (hasSelection || pointer.longPressFired || pointer.startedWithSelection) {
      pendingTap = null;
      return {
        type: pointer.longPressFired ? 'long-press' : 'selection',
        action: 'selection',
        shouldTurnPage: false,
      };
    }

    // Arraste horizontal em modo paginado -> virada de página por swipe
    if (pointer.moved) {
      if (pointer.axis === 'horizontal' && config.readingMode !== 'scroll') {
        const threshold = Math.min(
          SWIPE_MAX_THRESHOLD_PX,
          config.viewportWidth * SWIPE_THRESHOLD_RATIO
        );
        const isFastFlick =
          Math.abs(dx) >= SWIPE_FLICK_MIN_PX && elapsed < SWIPE_FLICK_MAX_MS;

        if (Math.abs(dx) >= threshold || isFastFlick) {
          const forward = dx < 0;
          const action = config.rtl ? (forward ? 'prev' : 'next') : forward ? 'next' : 'prev';
          return {
            type: 'swipe',
            action,
            shouldTurnPage: true,
            dx,
          };
        }
        return {
          type: 'swipe-cancel',
          action: 'none',
          shouldTurnPage: false,
        };
      }

      return { type: 'scroll-end', action: 'none', shouldTurnPage: false };
    }

    // Pressão parada longa sem disparar timer externo -> trata como long-press
    if (elapsed >= config.longPressMs) {
      pendingTap = null;
      return {
        type: 'long-press',
        action: 'selection',
        shouldTurnPage: false,
        x: endX,
        y: endY,
      };
    }

    // Verifica double-tap rápido no texto
    if (pendingTap) {
      const gapMs = endTime - pendingTap.time;
      const dist = Math.hypot(endX - pendingTap.x, endY - pendingTap.y);
      if (gapMs >= 0 && gapMs <= config.doubleTapWindowMs && dist <= DOUBLE_TAP_MAX_DIST_PX) {
        pendingTap = null;
        return {
          type: 'double-tap',
          action: 'bookmark',
          shouldTurnPage: false,
          cancelPendingTapTimer: true,
          x: endX,
          y: endY,
        };
      }
    }

    // Resolve zona para 1 toque e aguarda janela curta de double-tap
    const zone = resolveTapZone({
      x: endX,
      y: endY,
      width: config.viewportWidth,
      height: config.viewportHeight,
      mode: config.mode,
      readingMode: config.readingMode,
      rtl: config.rtl,
    });

    pendingTap = {
      x: endX,
      y: endY,
      time: endTime,
      zone,
    };

    return {
      type: 'tap-pending',
      action: zone,
      delayMs: config.doubleTapWindowMs,
      shouldTurnPage: false,
    };
  }

  function flushPendingTap() {
    if (!pendingTap) {
      return { type: 'ignore', action: 'none', shouldTurnPage: false };
    }
    const resolved = pendingTap;
    pendingTap = null;
    return {
      type: 'tap',
      action: resolved.zone,
      shouldTurnPage: resolved.zone === 'next' || resolved.zone === 'prev',
      x: resolved.x,
      y: resolved.y,
    };
  }

  return {
    updateConfig,
    onPointerDown,
    onLongPressTimer,
    onPointerMove,
    onPointerCancel,
    onPointerUp,
    flushPendingTap,
    cancelPendingTap,
    reset,
    getConfig: () => ({ ...config }),
  };
}
