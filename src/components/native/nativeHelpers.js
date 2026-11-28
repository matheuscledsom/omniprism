/**
 * Logica pura e estado compartilhado dos primitivos em src/components/native/.
 * Separado para testes deterministicos de teclado, gestos, reduced-motion e
 * garantia "nunca modal sobre modal".
 */

let activeSheetId = null;
const sheetForceCloseCallbacks = new Map();

export const SWIPE_EDGE_GUARD_PX = 28;
export const SWIPE_ACTIVATE_DX_PX = 12;
export const SWIPE_DIRECTION_RATIO = 1.4;
export const SWIPE_TRIGGER_PX = 56;

export function computeLargeTitleProgress(scrollTop = 0, collapseDistance = 56) {
  const safeTop = Math.max(0, Number(scrollTop) || 0);
  const safeDist = Math.max(1, Number(collapseDistance) || 56);
  const progress = Math.min(1, safeTop / safeDist);
  return {
    progress,
    collapsed: progress >= 0.72,
    largeOpacity: Number(Math.max(0, 1 - progress * 1.35).toFixed(3)),
    compactOpacity: Number(Math.max(0, (progress - 0.55) / 0.45).toFixed(3)),
  };
}

export function clampStepperValue(value, { min = 0, max = 9999, step = 1 } = {}) {
  const safeMin = Number.isFinite(min) ? min : 0;
  const safeMax = Number.isFinite(max) ? Math.max(safeMin, max) : 9999;
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  const numeric = Number.isFinite(Number(value)) ? Number(value) : safeMin;
  const clamped = Math.min(safeMax, Math.max(safeMin, numeric));
  // Evita residuo de ponto flutuante (ex.: 0.5 + 0.5 ou 0.1 + 0.2)
  const decimals = String(safeStep).includes('.')
    ? String(safeStep).split('.')[1].length
    : 0;
  return Number(clamped.toFixed(decimals));
}

export function stepStepperValue(value, direction, { min = 0, max = 9999, step = 1 } = {}) {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  const current = clampStepperValue(value, { min, max, step: safeStep });
  return clampStepperValue(current + direction * safeStep, {
    min,
    max,
    step: safeStep,
  });
}

export function parseStepperTypedInput(raw, { min = 0, max = 9999, step = 1 } = {}) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const allowsDecimal = String(step).includes('.');
  const normalized = allowsDecimal
    ? text.replace(',', '.').replace(/[^0-9.-]/g, '')
    : text.replace(/[^0-9-]/g, '');
  if (!normalized || normalized === '-' || normalized === '.' || normalized === '-.') {
    return null;
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  return clampStepperValue(parsed, { min, max, step });
}

export function computeHoldRepeatTiming(
  tickCount = 0,
  { step = 1, largeStep = null } = {}
) {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  const safeLarge =
    Number.isFinite(Number(largeStep)) && Number(largeStep) > safeStep
      ? Number(largeStep)
      : safeStep;
  const ticks = Math.max(0, Number(tickCount) || 0);
  if (ticks === 0) return { delayMs: 380, deltaStep: safeStep };
  if (ticks < 5) return { delayMs: 150, deltaStep: safeStep };
  if (ticks < 10) return { delayMs: 90, deltaStep: safeLarge };
  return { delayMs: 55, deltaStep: safeLarge };
}

export function resolveSegmentedNextIndex(currentIndex, key, count) {
  if (!Number.isInteger(count) || count <= 0) return -1;
  const safeIdx = Math.max(0, Math.min(count - 1, currentIndex));
  if (key === 'ArrowRight' || key === 'ArrowDown') {
    return (safeIdx + 1) % count;
  }
  if (key === 'ArrowLeft' || key === 'ArrowUp') {
    return (safeIdx - 1 + count) % count;
  }
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return safeIdx;
}

export function resolveMenuKeyboardIndex(currentIndex, key, count) {
  if (!Number.isInteger(count) || count <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % count;
  }
  if (key === 'ArrowUp') {
    return currentIndex < 0 ? count - 1 : (currentIndex - 1 + count) % count;
  }
  return currentIndex;
}

export function resolveSwipeActionOutcome(offsetX, threshold = SWIPE_TRIGGER_PX) {
  const dx = Number(offsetX) || 0;
  const minDist = Math.max(24, Number(threshold) || SWIPE_TRIGGER_PX);
  if (dx >= minDist) return 'leading';
  if (dx <= -minDist) return 'trailing';
  return 'none';
}

/**
 * Avalia se um gesto de toque pode disparar swipe actions sem conflitar com:
 * 1) Borda esquerda de 28px (gesto de voltar do shell/sistema);
 * 2) Rolagem vertical (trava eixo vertical quando |dy| vence primeiro);
 * 3) Carrosseis horizontais (nunca sequestra rolagem horizontal interna).
 */
export function evaluateSwipeGesture({
  startX = 0,
  startY = 0,
  currentX = 0,
  currentY = 0,
  lockedAxis = null,
  inHorizontalCarousel = false,
  edgeGuardPx = SWIPE_EDGE_GUARD_PX,
} = {}) {
  if (inHorizontalCarousel) {
    return { allowed: false, lockedAxis: 'blocked', dx: 0 };
  }
  const safeStartX = Number(startX) || 0;
  const safeEdge = Math.max(0, Number(edgeGuardPx) || SWIPE_EDGE_GUARD_PX);
  if (safeStartX <= safeEdge) {
    return { allowed: false, lockedAxis: 'edge-back', dx: 0 };
  }
  if (lockedAxis === 'vertical' || lockedAxis === 'edge-back' || lockedAxis === 'blocked') {
    return { allowed: false, lockedAxis, dx: 0 };
  }

  const dx = (Number(currentX) || 0) - safeStartX;
  const dy = (Number(currentY) || 0) - (Number(startY) || 0);
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  if (lockedAxis === 'horizontal') {
    return { allowed: true, lockedAxis: 'horizontal', dx };
  }

  if (absDy >= 10 && absDy >= absDx) {
    return { allowed: false, lockedAxis: 'vertical', dx: 0 };
  }
  if (absDx >= SWIPE_ACTIVATE_DX_PX && absDx > absDy * SWIPE_DIRECTION_RATIO) {
    return { allowed: true, lockedAxis: 'horizontal', dx };
  }
  if (absDy > 8 && absDx < SWIPE_ACTIVATE_DX_PX) {
    return { allowed: false, lockedAxis: 'vertical', dx: 0 };
  }
  return { allowed: false, lockedAxis: null, dx: 0 };
}

export function isElementInsideHorizontalCarousel(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(
    target.closest(
      '[data-horizontal-carousel="true"], [data-carousel="true"], [data-swipe-ignore="true"], .overflow-x-auto'
    )
  );
}

export function computePullRefreshState(pullDistance = 0, threshold = 64) {
  const dist = Math.max(0, Number(pullDistance) || 0);
  const safeThreshold = Math.max(24, Number(threshold) || 64);
  const progress = Math.min(1, dist / safeThreshold);
  if (dist <= 2) return { phase: 'idle', progress: 0 };
  if (dist >= safeThreshold) return { phase: 'ready', progress: 1 };
  return { phase: 'pulling', progress: Number(progress.toFixed(3)) };
}

export function shouldReduceNativeMotion(explicitOverride = null) {
  if (typeof explicitOverride === 'boolean') return explicitOverride;
  if (typeof document !== 'undefined') {
    if (document.documentElement?.getAttribute('data-motion') === 'reduced') {
      return true;
    }
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  return false;
}

/**
 * Garante a politica "nunca modal sobre modal":
 * Ao abrir uma nova NativeSheet enquanto outra esta ativa, a anterior
 * recebe solicitacao de fechamento imediato antes da nova assumir o foco.
 */
export function acquireNativeSheetLock(sheetId, onForceClose) {
  if (!sheetId) return null;
  if (activeSheetId && activeSheetId !== sheetId) {
    const prevClose = sheetForceCloseCallbacks.get(activeSheetId);
    sheetForceCloseCallbacks.delete(activeSheetId);
    activeSheetId = sheetId;
    if (typeof onForceClose === 'function') {
      sheetForceCloseCallbacks.set(sheetId, onForceClose);
    }
    if (typeof prevClose === 'function') {
      try {
        prevClose();
      } catch {
        // Ignora erro ao fechar folha anterior
      }
    }
    return sheetId;
  }
  activeSheetId = sheetId;
  if (typeof onForceClose === 'function') {
    sheetForceCloseCallbacks.set(sheetId, onForceClose);
  }
  return sheetId;
}

export function releaseNativeSheetLock(sheetId) {
  sheetForceCloseCallbacks.delete(sheetId);
  if (activeSheetId === sheetId) {
    activeSheetId = null;
  }
}

export function getActiveNativeSheetId() {
  return activeSheetId;
}

export function resetNativeSheetLockForTests() {
  activeSheetId = null;
  sheetForceCloseCallbacks.clear();
}
