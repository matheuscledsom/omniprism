/**
 * Preferencias de aparencia exclusivas deste aparelho (v2.8.0 — Fase 3D.2).
 * - Armazenadas em `omniprism_appearance_v1` no localStorage.
 * - NAO sincronizam com a nuvem (omniSyncService) e NAO entram no backup (backupEngine).
 */

export const DEVICE_APPEARANCE_KEY = 'omniprism_appearance_v1';
export const DEVICE_APPEARANCE_EVENT = 'omniprism:device-appearance-changed';

export const TEXT_SIZE_OPTIONS = Object.freeze([
  { id: 'default', label: 'Padrão', fontScaleAttr: 'normal', rootPercent: '100%' },
  { id: 'large', label: 'Grande', fontScaleAttr: 'large', rootPercent: '112%' },
  { id: 'larger', label: 'Maior', fontScaleAttr: 'xlarge', rootPercent: '124%' },
]);

export const DEVICE_MOTION_OPTIONS = Object.freeze([
  { id: 'system', label: 'Sistema' },
  { id: 'reduced', label: 'Reduzido' },
]);

export const DEVICE_DENSITY_OPTIONS = Object.freeze([
  { id: 'comfortable', label: 'Confortável' },
  { id: 'compact', label: 'Compacta' },
]);

export const THEME_PREFERENCE_OPTIONS = Object.freeze([
  { id: 'auto', label: 'Automático (segue o sistema)' },
  { id: 'dark', label: 'Dark' },
  { id: 'white', label: 'White' },
  { id: 'sepia', label: 'Sépia' },
]);

export const DEFAULT_DEVICE_APPEARANCE = Object.freeze({
  textSize: 'default',
  motion: 'system',
  haptics: true,
  density: 'comfortable',
  themePreference: 'dark',
});

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function normalizeTextSize(value) {
  if (value === 'large' || value === 'larger') return value;
  if (value === 'xlarge') return 'larger';
  return 'default';
}

export function normalizeDeviceMotion(value) {
  return value === 'reduced' ? 'reduced' : 'system';
}

export function normalizeDeviceDensity(value) {
  return value === 'compact' ? 'compact' : 'comfortable';
}

export function normalizeThemePreference(value) {
  if (value === 'auto' || value === 'dark' || value === 'white' || value === 'sepia') {
    return value;
  }
  return 'dark';
}

export function normalizeDeviceAppearance(raw = {}) {
  return {
    textSize: normalizeTextSize(raw?.textSize),
    motion: normalizeDeviceMotion(raw?.motion),
    haptics: typeof raw?.haptics === 'boolean' ? raw.haptics : DEFAULT_DEVICE_APPEARANCE.haptics,
    density: normalizeDeviceDensity(raw?.density),
    themePreference: normalizeThemePreference(raw?.themePreference),
  };
}

export function loadDeviceAppearance(storage = getDefaultStorage()) {
  try {
    if (!storage || typeof storage.getItem !== 'function') {
      return { ...DEFAULT_DEVICE_APPEARANCE };
    }
    const raw = storage.getItem(DEVICE_APPEARANCE_KEY);
    if (!raw) return { ...DEFAULT_DEVICE_APPEARANCE };
    const parsed = JSON.parse(raw);
    return normalizeDeviceAppearance(parsed);
  } catch {
    return { ...DEFAULT_DEVICE_APPEARANCE };
  }
}

export function saveDeviceAppearance(
  nextPrefs,
  { storage = getDefaultStorage(), emitEvent = true } = {}
) {
  const normalized = normalizeDeviceAppearance(nextPrefs);
  try {
    if (storage && typeof storage.setItem === 'function') {
      storage.setItem(DEVICE_APPEARANCE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // Silencioso em quota restrita
  }
  if (emitEvent && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(DEVICE_APPEARANCE_EVENT, { detail: normalized }));
  }
  return normalized;
}

export function resolveEffectiveThemeMode(
  themePreference = 'dark',
  matchMediaFn = typeof window !== 'undefined' ? window.matchMedia?.bind(window) : null
) {
  const pref = normalizeThemePreference(themePreference);
  if (pref !== 'auto') return pref;
  try {
    if (typeof matchMediaFn === 'function') {
      if (matchMediaFn('(prefers-color-scheme: light)')?.matches) {
        return 'white';
      }
    }
  } catch {
    // Fallback para dark
  }
  return 'dark';
}

export function textSizeToFontScaleAttr(textSize = 'default') {
  const found = TEXT_SIZE_OPTIONS.find((opt) => opt.id === normalizeTextSize(textSize));
  return found ? found.fontScaleAttr : 'normal';
}

export function applyDeviceAppearanceToRoot(
  prefs = DEFAULT_DEVICE_APPEARANCE,
  {
    root = typeof document !== 'undefined' ? document.documentElement : null,
    matchMediaFn = typeof window !== 'undefined' ? window.matchMedia?.bind(window) : null,
  } = {}
) {
  if (!root) return;
  const normalized = normalizeDeviceAppearance(prefs);
  root.setAttribute('data-font-scale', textSizeToFontScaleAttr(normalized.textSize));
  root.setAttribute('data-density', normalized.density);
  const sysReduced =
    typeof matchMediaFn === 'function' &&
    Boolean(matchMediaFn('(prefers-reduced-motion: reduce)')?.matches);
  root.setAttribute(
    'data-motion',
    normalized.motion === 'reduced' || sysReduced ? 'reduced' : 'full'
  );
  root.setAttribute('data-haptics', normalized.haptics ? 'on' : 'off');
  root.setAttribute('data-theme-pref', normalized.themePreference);
}

export function subscribeDeviceAppearance(listener) {
  if (typeof window === 'undefined' || typeof listener !== 'function') {
    return () => {};
  }
  const onCustom = (e) => listener(normalizeDeviceAppearance(e?.detail || loadDeviceAppearance()));
  const onStorage = (e) => {
    if (!e || e.key === DEVICE_APPEARANCE_KEY) {
      listener(loadDeviceAppearance());
    }
  };
  window.addEventListener(DEVICE_APPEARANCE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(DEVICE_APPEARANCE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}
