/**
 * Transicao progressiva Capa -> Ficha usando View Transitions API (v2.8.0 — Fase 3D.6).
 * - Controlada pelo interruptor `nativeCoverTransition` (padrao DESLIGADO).
 * - Respeita prefers-reduced-motion e data-motion="reduced".
 * - Fallback direto sem animacao quando a API nao existir ou a flag estiver desligada.
 */

import { isFeatureEnabled } from '../config/featureFlags.js';

export const COVER_VIEW_TRANSITION_NAME = 'omniprism-active-cover';

export function isReducedMotionActive({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  reducedMotion = null,
} = {}) {
  if (typeof reducedMotion === 'boolean') return reducedMotion;
  if (doc?.documentElement?.getAttribute('data-motion') === 'reduced') {
    return true;
  }
  if (win && typeof win.matchMedia === 'function') {
    return Boolean(win.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
  }
  return false;
}

export function canRunCoverTransition({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  reducedMotion = null,
} = {}) {
  if (!isFeatureEnabled('nativeCoverTransition', storage)) return false;
  if (isReducedMotionActive({ doc, win, reducedMotion })) return false;
  return Boolean(doc && typeof doc.startViewTransition === 'function');
}

export function runCoverToDetailTransition(
  updateFn,
  {
    coverElement = null,
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    reducedMotion = null,
  } = {}
) {
  if (typeof updateFn !== 'function') {
    return { usedViewTransition: false };
  }

  if (!canRunCoverTransition({ doc, win, storage, reducedMotion })) {
    updateFn();
    return { usedViewTransition: false };
  }

  const prevName = coverElement?.style?.viewTransitionName ?? '';
  if (coverElement?.style) {
    coverElement.style.viewTransitionName = COVER_VIEW_TRANSITION_NAME;
  }

  try {
    const transition = doc.startViewTransition(() => {
      updateFn();
    });
    if (transition?.finished && typeof transition.finished.finally === 'function') {
      transition.finished.finally(() => {
        if (coverElement?.style) {
          coverElement.style.viewTransitionName = prevName;
        }
      });
    } else if (coverElement?.style) {
      coverElement.style.viewTransitionName = prevName;
    }
    return { usedViewTransition: true, transition };
  } catch {
    if (coverElement?.style) {
      coverElement.style.viewTransitionName = prevName;
    }
    updateFn();
    return { usedViewTransition: false };
  }
}
