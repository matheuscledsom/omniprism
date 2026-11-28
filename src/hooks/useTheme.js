import { useEffect, useState } from 'react';
import {
  DEFAULT_THEME_STATE,
  THEME_STORAGE_KEY,
  parseThemeStorage,
  resolveActiveThemePalette,
} from '../data/themePresets';
import {
  DENSITY_OPTIONS,
  MOTION_OPTIONS,
  applyThemeEngineAttributes,
  loadThemeEnginePrefs,
  runWithViewTransition,
  saveThemeEnginePrefs,
} from '../design/themeEngine';
import {
  AMBIENT_TINT_SWATCHES,
  FONT_PRESETS,
  TEXTURE_OPTIONS,
  THEME_MODES,
  normalizeHex,
  normalizeThemeModeId,
} from '../utils/themeTokens';
import {
  applyDeviceAppearanceToRoot,
  loadDeviceAppearance,
  resolveEffectiveThemeMode,
  saveDeviceAppearance,
  textSizeToFontScaleAttr,
} from '../lib/deviceAppearance';

export {
  AMBIENT_TINT_SWATCHES,
  DENSITY_OPTIONS,
  FONT_PRESETS,
  MOTION_OPTIONS,
  TEXTURE_OPTIONS,
  THEME_MODES,
};

function loadSavedTheme() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return parseThemeStorage(raw);
  } catch {
    return { ...DEFAULT_THEME_STATE };
  }
}

export function useTheme() {
  const [theme, setTheme] = useState(loadSavedTheme);
  const [enginePrefs, setEnginePrefs] = useState(loadThemeEnginePrefs);
  const [deviceAppearance, setDeviceAppearance] = useState(loadDeviceAppearance);
  const [systemSchemeTick, setSystemSchemeTick] = useState(0);

  // Observa mudancas do tema do sistema operacional quando themePreference === 'auto'
  useEffect(() => {
    if (deviceAppearance.themePreference !== 'auto') return undefined;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => setSystemSchemeTick((t) => t + 1);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, [deviceAppearance.themePreference]);

  const effectiveMode =
    deviceAppearance.themePreference === 'auto'
      ? resolveEffectiveThemeMode('auto')
      : theme.mode;

  const fontConfig =
    FONT_PRESETS.find((f) => f.id === theme.font) ??
    FONT_PRESETS[5] ??
    FONT_PRESETS[0];

  const palette = resolveActiveThemePalette({ ...theme, mode: effectiveMode });
  const activeBgColor = palette.vars['--bg-canvas'];
  const activeAccentColor = palette.accentColor;
  const accentContrast = palette.accentContrast;

  useEffect(() => {
    const root = document.documentElement;
    Object.entries(palette.vars).forEach(([key, value]) => {
      root.style.setProperty(key, value);
    });

    const mergedDensity = deviceAppearance.density || enginePrefs.density;
    const mergedMotion =
      deviceAppearance.motion === 'reduced' ? 'reduced' : enginePrefs.motion;
    const mergedFontScale =
      deviceAppearance.textSize !== 'default'
        ? textSizeToFontScaleAttr(deviceAppearance.textSize)
        : enginePrefs.fontScale;

    applyThemeEngineAttributes({
      root,
      styleAttr: palette.mode,
      density: mergedDensity,
      motion: mergedMotion,
      fontScale: mergedFontScale,
      dyslexiaSpacing: enginePrefs.dyslexiaSpacing,
    });
    applyDeviceAppearanceToRoot(
      {
        ...deviceAppearance,
        density: mergedDensity,
        motion: mergedMotion === 'reduced' ? 'reduced' : 'system',
      },
      { root }
    );

    root.style.setProperty('--font-app', fontConfig.cssValue);
    root.classList.toggle('dark', !palette.isLight);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', activeBgColor);
    }

    saveThemeEnginePrefs(enginePrefs);
    saveDeviceAppearance(deviceAppearance, { emitEvent: false });
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(theme));
    } catch {
      // Ignora erro de persistência
    }
  }, [
    theme,
    enginePrefs,
    deviceAppearance,
    systemSchemeTick,
    palette,
    activeBgColor,
    activeAccentColor,
    accentContrast,
    fontConfig,
  ]);

  const setDensity = (density) => {
    const clean = density === 'compact' ? 'compact' : 'comfortable';
    setEnginePrefs((prev) => ({ ...prev, density: clean }));
    setDeviceAppearance((prev) => ({ ...prev, density: clean }));
  };

  const setMotion = (motion) => {
    const clean = motion === 'full' || motion === 'reduced' ? motion : 'system';
    setEnginePrefs((prev) => ({ ...prev, motion: clean }));
    setDeviceAppearance((prev) => ({
      ...prev,
      motion: clean === 'reduced' ? 'reduced' : 'system',
    }));
  };

  const setFontScale = (fontScale) => {
    const clean =
      fontScale === 'large' || fontScale === 'xlarge' ? fontScale : 'normal';
    setEnginePrefs((prev) => ({ ...prev, fontScale: clean }));
    setDeviceAppearance((prev) => ({
      ...prev,
      textSize: clean === 'xlarge' ? 'larger' : clean === 'large' ? 'large' : 'default',
    }));
  };

  const setDyslexiaSpacing = (dyslexiaSpacing) =>
    setEnginePrefs((prev) => ({
      ...prev,
      dyslexiaSpacing: Boolean(dyslexiaSpacing),
    }));

  const setMode = (nextMode) =>
    runWithViewTransition(
      () => {
        if (nextMode === 'auto') {
          setDeviceAppearance((prev) => ({ ...prev, themePreference: 'auto' }));
          return;
        }
        const normalized = normalizeThemeModeId(nextMode);
        setDeviceAppearance((prev) => ({ ...prev, themePreference: normalized }));
        setTheme((prev) => ({
          ...prev,
          mode: normalized,
        }));
      },
      enginePrefs.motion
    );

  const updateDeviceAppearance = (patch = {}) => {
    setDeviceAppearance((prev) => {
      const next = saveDeviceAppearance({ ...prev, ...patch });
      if (patch.density) {
        setEnginePrefs((e) => ({ ...e, density: next.density }));
      }
      if (patch.motion) {
        setEnginePrefs((e) => ({ ...e, motion: next.motion }));
      }
      if (patch.textSize) {
        setEnginePrefs((e) => ({
          ...e,
          fontScale: textSizeToFontScaleAttr(next.textSize),
        }));
      }
      if (patch.themePreference && patch.themePreference !== 'auto') {
        setTheme((t) => ({
          ...t,
          mode: normalizeThemeModeId(patch.themePreference),
        }));
      }
      return next;
    });
  };

  const setBgTintColor = (hexOrNull) =>
    runWithViewTransition(
      () =>
        setTheme((prev) => ({
          ...prev,
          bgTintColor: hexOrNull ? normalizeHex(hexOrNull) : null,
          customAccentColor: null,
        })),
      enginePrefs.motion
    );

  const setFont = (font) =>
    setTheme((prev) => ({
      ...prev,
      font,
    }));

  const setTexture = (texture) =>
    setTheme((prev) => ({
      ...prev,
      texture,
    }));

  const setCustomAccentColor = (hex) => {
    const valid = normalizeHex(hex);
    setTheme((prev) => ({
      ...prev,
      customAccentColor: valid,
    }));
  };

  const resetCustomColors = () =>
    setTheme({
      ...DEFAULT_THEME_STATE,
    });

  return {
    mode: palette.mode,
    themePreference: deviceAppearance.themePreference,
    deviceAppearance,
    updateDeviceAppearance,
    bgTintColor: theme.bgTintColor,
    font: theme.font,
    texture: theme.texture,
    density: enginePrefs.density,
    motion: enginePrefs.motion,
    fontScale: enginePrefs.fontScale,
    dyslexiaSpacing: enginePrefs.dyslexiaSpacing,
    bgColor: activeBgColor,
    accentColor: activeAccentColor,
    hasCustomBg: Boolean(theme.bgTintColor),
    setMode,
    setBgTintColor,
    setFont,
    setTexture,
    setDensity,
    setMotion,
    setFontScale,
    setDyslexiaSpacing,
    setCustomBgColor: setBgTintColor,
    setCustomAccentColor,
    resetCustomColors,
  };
}
