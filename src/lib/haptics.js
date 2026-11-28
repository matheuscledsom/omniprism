/**
 * Feedback tatil discreto (Vibration API) com degradacao silenciosa.
 * Nunca lanca erro em ambientes sem suporte (desktop, iOS Safari, SSR/Node).
 */

export const APPEARANCE_PREFS_STORAGE_KEY = 'omniprism_appearance_v1';

export const HAPTIC_PATTERNS = Object.freeze({
  tap: 10,
  toque: 10,
  success: [12, 40, 18],
  sucesso: [12, 40, 18],
  warning: [20, 45, 20, 45, 14],
  aviso: [20, 45, 20, 45, 14],
});

export function supportsHaptics(nav = typeof navigator !== 'undefined' ? navigator : null) {
  return Boolean(nav && typeof nav.vibrate === 'function');
}

export function isHapticsPreferenceEnabled(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return true;
    const raw = storage.getItem(APPEARANCE_PREFS_STORAGE_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.haptics === 'boolean') {
      return parsed.haptics;
    }
    return true;
  } catch {
    return true;
  }
}

export function triggerHaptic(
  patternName = 'tap',
  {
    navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    force = false,
  } = {}
) {
  if (!force && !isHapticsPreferenceEnabled(storage)) {
    return false;
  }
  if (!supportsHaptics(navigatorObj)) {
    return false;
  }
  const pattern =
    typeof patternName === 'number' || Array.isArray(patternName)
      ? patternName
      : HAPTIC_PATTERNS[patternName] ?? HAPTIC_PATTERNS.tap;

  try {
    const result = navigatorObj.vibrate(pattern);
    return result !== false;
  } catch {
    return false;
  }
}

export function hapticTap(options) {
  return triggerHaptic('tap', options);
}

export function hapticSuccess(options) {
  return triggerHaptic('success', options);
}

export function hapticWarning(options) {
  return triggerHaptic('warning', options);
}
