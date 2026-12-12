import {
  Activity,
  BookOpen,
  Check,
  Cloud,
  Cpu,
  Database,
  Feather,
  FileSpreadsheet,
  Film,
  GitBranch,
  Globe,
  HardDrive,
  Info,
  Keyboard,
  Layers,
  Library,
  Lock,
  MessageSquare,
  MessagesSquare,
  Moon,
  Palette,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Type,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  FEATURE_FLAG_DEFINITIONS,
  getFeatureFlags,
  resetFeatureFlagOverrides,
  setFeatureFlagOverride,
  subscribeFeatureFlags,
} from '../config/featureFlags';
import { SOCIAL_ENABLED } from '../config/flags';
import { CODICE_RELEASE } from '../config/versioning';
import { normalizeEinkDevicesList } from '../lib/einkDevicesMeta.js';
import { upsertEinkDevice } from '../lib/einkSyncSeeds.js';
import { getLocalBackup14DayStatus } from '../services/backupEngine';
import {
  AMBIENT_TINT_SWATCHES,
  FONT_PRESETS,
  TEXTURE_OPTIONS,
  THEME_MODES,
  buildHarmonizedThemeVars,
} from '../utils/themeTokens';
import {
  DEVICE_DENSITY_OPTIONS,
  DEVICE_MOTION_OPTIONS,
  TEXT_SIZE_OPTIONS,
  THEME_PREFERENCE_OPTIONS,
  loadDeviceAppearance,
  saveDeviceAppearance,
} from '../lib/deviceAppearance';
import {
  SETTINGS_GROUPS,
  resolveSettingsTabId,
} from '../lib/settingsRegistry';
import {
  DNA_DENSITY_OPTIONS,
  DNA_DIMENSIONS,
  DNA_EXCLUSION_PRESETS,
  DNA_PACING_OPTIONS,
  createDefaultReaderDna,
  normalizeReaderDna,
} from '../services/dnaScoring';
import {
  CRITERION_OPTIONS,
  FOCUS_OPTIONS_META,
  getOrderedGenreGroups,
  getStructuredGenresByGroup,
  normalizeFavoriteGenreObjects,
  normalizePreferredCriteria,
  normalizeViewerFocusList,
  toggleCriterionInList,
  toggleStructuredGenre,
  toggleViewerFocusInList,
} from '../utils/readerPreferences';
import { ApiStatusPanel } from './ApiStatusPanel';
import { InstallAppBanner } from './InstallAppBanner';
import {
  ReaderEngineAndNavigationSettings,
  useSharedReaderPreferences,
} from './LibraryReadingSettingsContent';
import { ReadingTimeSettingsList } from './ReadingTimeSettingsList';

const DiagnosticsPanel = lazy(() =>
  import('./DiagnosticsPanel').then((m) => ({ default: m.DiagnosticsPanel }))
);

const GROUP_ICONS = {
  reading: BookOpen,
  library: Library,
  apis: Cpu,
  'sync-backup': Cloud,
  appearance: Palette,
  advanced: SlidersHorizontal,
};

const MODE_ICONS = {
  dark: Moon,
  white: Sun,
  sepia: Sparkles,
};

export const SETTINGS_TABS = SETTINGS_GROUPS.map((group) => ({
  ...group,
  icon: GROUP_ICONS[group.id] || Settings,
}));

const VISIBILITY_OPTIONS = [
  {
    id: 'public',
    label: 'Público',
    description: 'Qualquer espectador no OmniPrism pode ver seu perfil e catálogo.',
    icon: Globe,
  },
  {
    id: 'followers',
    label: 'Apenas Seguidores',
    description: 'Somente quem segue você acompanha suas atividades.',
    icon: Users,
  },
  {
    id: 'private',
    label: 'Privado',
    description: 'Arquivo pessoal reservado apenas para você.',
    icon: Lock,
  },
];

function SettingsSwitchRow({
  icon: Icon,
  label,
  description,
  checked,
  onToggle,
  testId = undefined,
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
      onClick={onToggle}
      className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[8px] border border-line bg-app px-3 py-2.5 text-left transition-colors hover:border-accent/50"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
        <div className="min-w-0">
          <span className="block text-xs font-medium text-ink">{label}</span>
          {description && (
            <span className="mt-0.5 block text-[11px] leading-snug text-muted">
              {description}
            </span>
          )}
        </div>
      </div>

      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
          checked ? 'border-accent bg-accent' : 'border-line bg-elevated'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full transition-transform ${
            checked ? 'translate-x-5.5 bg-accent-ink' : 'translate-x-1 bg-subtle'
          }`}
        />
      </span>
    </button>
  );
}

export function ProfileSettingsDrawer({
  isOpen,
  onClose,
  returnFocusRef,
  items = [],
  initialTab = null,
  profile,
  backendSession = null,
  cloudState = null,
  soundOn = false,
  onToggleSound,
  onOpenAuthModal,
  onOpenCloudModal,
  onOpenDedicatedLibrary = null,
  onUpdateProfile,
  themeProps = null,
  onReopenOnboarding,
  onOpenGeminiSettings,
  onExportBackup,
  onOpenBackupModal,
  onOpenImportCatalog,
  onOpenShortcuts,
  onOpenAboutCredits,
  onOpenReleaseNotes,
  onOpenNativeGallery = null,
  pwaCheckState = 'idle',
  pwaRemoteVersion = '',
  onCheckPwaUpdate = null,
  onApplyPwaUpdate = null,
  aiPanelSlot = null,
}) {
  const drawerRef = useRef(null);
  const closeBtnRef = useRef(null);
  const tabRefs = useRef([]);
  const [activeTab, setActiveTab] = useState(() => {
    if (initialTab) return resolveSettingsTabId(initialTab);
    return typeof window !== 'undefined' && window.location.hash.startsWith('#settings-')
      ? resolveSettingsTabId(window.location.hash)
      : SETTINGS_TABS[0].id;
  });
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(
    () => String(initialTab || '').toLowerCase() === 'diagnostics'
  );
  const [exclusionInput, setExclusionInput] = useState('');
  const [featureFlags, setFeatureFlags] = useState(getFeatureFlags);
  const [localDeviceAppearance, setLocalDeviceAppearance] = useState(loadDeviceAppearance);
  const [readerPrefs, updateReaderPrefs] = useSharedReaderPreferences();
  const primaryKindleDevice = useMemo(
    () => normalizeEinkDevicesList(profile?.einkDevices || []).find((d) => d.type === 'kindle') || null,
    [profile?.einkDevices]
  );
  const [kindleLabelDraft, setKindleLabelDraft] = useState(
    () => primaryKindleDevice?.label || 'Kindle Paperwhite'
  );
  const [editingKindleDevice, setEditingKindleDevice] = useState(false);

  useEffect(() => {
    setKindleLabelDraft(primaryKindleDevice?.label || 'Kindle Paperwhite');
  }, [primaryKindleDevice?.label]);

  useEffect(() => subscribeFeatureFlags(setFeatureFlags), []);

  const resolvedDeviceAppearance = themeProps?.deviceAppearance || localDeviceAppearance;
  const handleDeviceAppearanceChange = (patch) => {
    if (typeof themeProps?.onUpdateDeviceAppearance === 'function') {
      themeProps.onUpdateDeviceAppearance(patch);
    } else {
      const next = saveDeviceAppearance({ ...resolvedDeviceAppearance, ...patch });
      setLocalDeviceAppearance(next);
    }
    if (patch.density && typeof themeProps?.onSelectDensity === 'function') {
      themeProps.onSelectDensity(patch.density);
    }
    if (patch.motion && typeof themeProps?.onSelectMotion === 'function') {
      themeProps.onSelectMotion(patch.motion);
    }
  };

  const handleOpenAuthOrCloud = () => {
    onClose?.();
    if (typeof onOpenAuthModal === 'function') {
      onOpenAuthModal();
    } else {
      onOpenCloudModal?.();
    }
  };

  const isSupabaseMode = backendSession?.mode === 'supabase';
  const gamificationEnabled = profile?.gamificationEnabled !== false;
  const privacyLevel = profile?.privacyLevel || 'public';
  const activeVisibilityMeta =
    VISIBILITY_OPTIONS.find((opt) => opt.id === privacyLevel) ||
    VISIBILITY_OPTIONS[0];
  const selectedCriteria = normalizePreferredCriteria(
    profile?.preferredCriteria ?? profile?.preferred_criteria,
    profile?.preferredCriterion ?? profile?.preferred_criterion
  );
  const selectedGenreObjects = normalizeFavoriteGenreObjects(
    profile?.favoriteGenres ?? profile?.favorite_genres
  );
  const selectedGenreIds = new Set(selectedGenreObjects.map((g) => g.id));
  const selectedFocusList = normalizeViewerFocusList(
    profile?.viewerFocus ?? profile?.viewer_focus,
    profile?.readerFocus ?? profile?.reader_focus
  );
  const orderedGenreGroups = getOrderedGenreGroups(selectedFocusList);
  const outrosGenreObjects = selectedGenreObjects.filter((g) => g.group === 'outros');
  const readerDna = normalizeReaderDna(profile?.readerDna ?? profile?.reader_dna);

  const activeThemeMode = themeProps?.mode || 'dark';
  const activeBgTint = themeProps?.bgTintColor ?? null;
  const previewPalette = buildHarmonizedThemeVars(activeThemeMode, activeBgTint);
  const currentTintHex =
    activeBgTint ||
    AMBIENT_TINT_SWATCHES[1]?.previewHex ||
    themeProps?.accentColor ||
    previewPalette.vars['--accent-primary'];

  const handleSelectTint = (nextHexOrNull) => {
    if (themeProps?.onChangeBgTintColor) {
      themeProps.onChangeBgTintColor(nextHexOrNull);
    } else if (themeProps?.onChangeBgColor) {
      themeProps.onChangeBgColor(nextHexOrNull);
    }
  };

  const selectTab = (tabId) => {
    const resolved = resolveSettingsTabId(tabId);
    setActiveTab(resolved);
    const meta = SETTINGS_TABS.find((t) => t.id === resolved);
    if (meta && typeof window !== 'undefined' && typeof window.history?.replaceState === 'function') {
      const nextUrl = `${window.location.pathname}${window.location.search || ''}${meta.hash}`;
      window.history.replaceState(null, '', nextUrl);
    }
  };

  const handleTabKeyDown = (e, idx) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (idx + dir + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    selectTab(SETTINGS_TABS[nextIdx].id);
    tabRefs.current[nextIdx]?.focus();
  };

  const handleToggleCriterion = (criterion) => {
    const next = toggleCriterionInList(selectedCriteria, criterion);
    onUpdateProfile?.({
      preferredCriteria: next,
      preferredCriterion: next.join(', '),
    });
  };

  const handleToggleFocus = (focusId) => {
    const nextFocus = toggleViewerFocusInList(selectedFocusList, focusId, {
      allowEmpty: false,
    });
    onUpdateProfile?.({
      viewerFocus: nextFocus,
      readerFocus: nextFocus[0] || 'Cinéfilo Curador',
    });
  };

  const handleToggleGenre = (entry) => {
    const next = toggleStructuredGenre(selectedGenreObjects, entry);
    onUpdateProfile?.({ favoriteGenres: next });
  };

  const updateDna = (patch) => {
    const nextDna = normalizeReaderDna({
      ...readerDna,
      ...patch,
      weights: {
        ...readerDna.weights,
        ...(patch.weights || {}),
      },
    });
    onUpdateProfile?.({ readerDna: nextDna });
  };

  const toggleExclusionTerm = (term) => {
    const clean = String(term || '').trim();
    if (!clean) return;
    const exists = readerDna.exclusions.some(
      (e) => e.toLowerCase() === clean.toLowerCase()
    );
    const nextExclusions = exists
      ? readerDna.exclusions.filter((e) => e.toLowerCase() !== clean.toLowerCase())
      : [...readerDna.exclusions, clean];
    updateDna({ exclusions: nextExclusions });
  };

  const handleAddExclusionSubmit = (e) => {
    e.preventDefault();
    const clean = exclusionInput.trim();
    if (!clean) return;
    if (!readerDna.exclusions.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      updateDna({ exclusions: [...readerDna.exclusions, clean] });
    }
    setExclusionInput('');
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    if (initialTab) {
      setActiveTab(resolveSettingsTabId(initialTab));
      if (String(initialTab).toLowerCase() === 'diagnostics') {
        setDiagnosticsExpanded(true);
      }
    } else if (typeof window !== 'undefined' && window.location.hash.startsWith('#settings-')) {
      setActiveTab(resolveSettingsTabId(window.location.hash));
    }
    if (typeof window === 'undefined') return undefined;
    const onHashChange = () => {
      if (window.location.hash.startsWith('#settings-')) {
        setActiveTab(resolveSettingsTabId(window.location.hash));
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const prevFocused = returnFocusRef?.current || document.activeElement;
    closeBtnRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose?.();
        return;
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const focusables = drawerRef.current.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (prevFocused && typeof prevFocused.focus === 'function') {
        prevFocused.focus();
      }
    };
  }, [isOpen, onClose, returnFocusRef]);

  if (!isOpen) return null;

  const laboratoryFlags = FEATURE_FLAG_DEFINITIONS.filter((def) => def.id !== 'nativeShell');

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60"
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Configurações do OmniPrism"
        data-testid="central-settings-drawer"
        onClick={(e) => e.stopPropagation()}
        className="flex h-[100dvh] w-full max-w-md flex-col border-l border-line bg-card text-ink pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-accent" strokeWidth={1.5} />
            <h2 className="text-sm font-semibold tracking-tight text-ink">
              Configurações
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-line text-muted hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* 6 Grupos oficiais: Leitura · Biblioteca · APIs · Sync e Backup · Aparência · Avançado */}
        <div
          role="tablist"
          aria-label="Grupos de configurações"
          className="flex shrink-0 overflow-x-auto border-b border-line bg-app no-scrollbar"
        >
          {SETTINGS_TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                id={`settings-tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`settings-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => selectTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`flex min-h-[48px] min-w-[76px] shrink-0 flex-col items-center justify-center gap-0.5 border-b-2 px-2.5 py-1.5 text-[10px] font-medium transition-colors ${
                  active
                    ? 'border-accent bg-card text-ink'
                    : 'border-transparent text-muted hover:text-ink'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${active ? 'text-accent' : 'text-subtle'}`}
                  strokeWidth={1.5}
                />
                <span className="whitespace-nowrap">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto no-scrollbar">
          {/* GRUPO 1: LEITURA (DNA, Preferências de Sessão & Modo Calmo) */}
          {activeTab === 'reading' && (
            <div
              role="tabpanel"
              id="settings-panel-reading"
              aria-labelledby="settings-tab-reading"
              className="divide-y divide-line"
            >
              <section className="space-y-2.5 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                  Experiência &amp; Modo Calmo
                </h3>
                <div className="space-y-2">
                  <SettingsSwitchRow
                    icon={Zap}
                    label="Ativar Gamificação (XP, Níveis e Insígnias)"
                    description="Exibe horas assistidas, sequência e patente do catálogo."
                    checked={gamificationEnabled}
                    onToggle={() =>
                      onUpdateProfile?.({
                        gamificationEnabled: !gamificationEnabled,
                      })
                    }
                  />
                  <SettingsSwitchRow
                    icon={Feather}
                    label="Modo Calmo (Sem Contadores)"
                    description="Oculta streaks, XP, contadores numéricos e insígnias para acompanhar no seu ritmo."
                    checked={Boolean(profile?.calmMode)}
                    onToggle={() =>
                      onUpdateProfile?.({
                        calmMode: !profile?.calmMode,
                      })
                    }
                  />
                </div>

                {SOCIAL_ENABLED && (
                  <div className="space-y-2.5 pt-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink">
                        <Shield className="h-4 w-4 text-accent" strokeWidth={1.5} />
                        <span>Privacidade Social</span>
                      </span>
                      <span className="text-[11px] text-muted">
                        {activeVisibilityMeta.label}
                      </span>
                    </div>

                    <div
                      role="radiogroup"
                      aria-label="Visibilidade do perfil"
                      className="grid grid-cols-3 gap-1.5"
                    >
                      {VISIBILITY_OPTIONS.map((option) => {
                        const Icon = option.icon;
                        const isSelected = privacyLevel === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            onClick={() => onUpdateProfile?.({ privacyLevel: option.id })}
                            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-[8px] border px-2 py-2 text-[11px] font-medium transition-colors ${
                              isSelected
                                ? 'border-accent bg-accent/15 text-ink'
                                : 'border-line bg-app text-muted hover:text-ink'
                            }`}
                          >
                            <Icon
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isSelected ? 'text-accent' : 'text-subtle'
                              }`}
                              strokeWidth={1.5}
                            />
                            <span className="truncate">{option.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-subtle">
                      {activeVisibilityMeta.description}
                    </p>

                    <SettingsSwitchRow
                      icon={PenLine}
                      label="Permitir recados no mural"
                      description="Outros espectadores podem deixar mensagens públicas no seu perfil."
                      checked={profile?.allowWallPosts !== false}
                      onToggle={() =>
                        onUpdateProfile?.({
                          allowWallPosts: !(profile?.allowWallPosts !== false),
                        })
                      }
                    />
                    <SettingsSwitchRow
                      icon={MessageSquare}
                      label="Permitir comentários"
                      description="Habilita comentários nas suas notas e mural."
                      checked={profile?.allowComments !== false}
                      onToggle={() =>
                        onUpdateProfile?.({
                          allowComments: !(profile?.allowComments !== false),
                        })
                      }
                    />
                    <SettingsSwitchRow
                      icon={MessagesSquare}
                      label="Receber mensagens no chat"
                      description="Permite iniciar conversas diretas com você."
                      checked={profile?.allowDms !== false}
                      onToggle={() =>
                        onUpdateProfile?.({
                          allowDms: !(profile?.allowDms !== false),
                        })
                      }
                    />
                  </div>
                )}

              </section>

              <section className="space-y-2.5 p-4" data-testid="settings-reading-time-section">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                  Tempo de Leitura
                </h3>
                <ReadingTimeSettingsList
                  prefs={readerPrefs}
                  onUpdatePrefs={updateReaderPrefs}
                />
              </section>

              <section className="space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                      DNA do Espectador (8 Dimensões)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-muted">
                      Ajuste o peso de cada eixo nas suas recomendações locais.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateDna({ weights: createDefaultReaderDna().weights })
                    }
                    title="Restaurar pesos neutros"
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[8px] border border-line bg-app px-2.5 text-[11px] font-medium text-muted hover:text-ink"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                    <span>Neutro</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {DNA_DIMENSIONS.map((dim) => {
                    const value = readerDna.weights[dim.id] ?? 50;
                    return (
                      <div
                        key={dim.id}
                        className="rounded-[8px] border border-line bg-app px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={`dna-slider-${dim.id}`}
                            className="text-xs font-medium text-ink"
                          >
                            {dim.label}
                          </label>
                          <span className="text-xs font-semibold tabular-nums text-accent">
                            {value}
                          </span>
                        </div>
                        <input
                          id={`dna-slider-${dim.id}`}
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={value}
                          onChange={(e) =>
                            updateDna({
                              weights: { [dim.id]: Number(e.target.value) },
                            })
                          }
                          aria-label={`${dim.label}: ${value} de 100`}
                          className="mt-1.5 h-2 w-full cursor-pointer accent-[var(--accent-color)]"
                        />
                        <p className="mt-1 text-[10px] text-subtle">{dim.description}</p>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-3 p-4">
                <div>
                  <p className="mb-1.5 text-[11px] font-medium text-muted">Ritmo Preferido</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {DNA_PACING_OPTIONS.map((opt) => {
                      const active = readerDna.pacingPreference === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateDna({ pacingPreference: opt.id })}
                          className={`min-h-[44px] rounded-[8px] border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-accent bg-accent/15 text-ink'
                              : 'border-line bg-app text-muted hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-[11px] font-medium text-muted">
                    Densidade / Extensão
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {DNA_DENSITY_OPTIONS.map((opt) => {
                      const active = readerDna.densityPreference === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateDna({ densityPreference: opt.id })}
                          className={`min-h-[44px] rounded-[8px] border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-accent bg-accent/15 text-ink'
                              : 'border-line bg-app text-muted hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-[11px] font-medium text-muted">
                    Gatilhos &amp; Exclusões (filtrados das recomendações)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {DNA_EXCLUSION_PRESETS.map((preset) => {
                      const active = readerDna.exclusions.some(
                        (e) => e.toLowerCase() === preset.toLowerCase()
                      );
                      return (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleExclusionTerm(preset)}
                          className={`min-h-[44px] rounded-[8px] border px-2.5 py-1 text-[11px] font-medium ${
                            active
                              ? 'border-accent bg-accent/15 text-ink'
                              : 'border-line bg-app text-muted hover:text-ink'
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>

                  <form onSubmit={handleAddExclusionSubmit} className="mt-2 flex gap-1.5">
                    <input
                      type="text"
                      value={exclusionInput}
                      onChange={(e) => setExclusionInput(e.target.value)}
                      placeholder="Adicionar tema ou gatilho para evitar..."
                      aria-label="Adicionar termo de exclusão"
                      maxLength={48}
                      className="min-h-[44px] min-w-0 flex-1 rounded-[8px] border border-line bg-app px-2.5 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Adicionar exclusão"
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-line bg-app px-3 text-accent hover:border-accent"
                    >
                      <Plus className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </form>

                  {readerDna.exclusions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {readerDna.exclusions.map((term) => (
                        <button
                          key={term}
                          type="button"
                          onClick={() => toggleExclusionTerm(term)}
                          className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] text-ink"
                        >
                          <span>{term}</span>
                          <X className="h-3 w-3 text-accent" strokeWidth={1.5} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="space-y-3.5 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                  Preferências de Sessão &amp; Gêneros
                </h3>
                <div>
                  <div className="mb-1.5 flex items-baseline justify-between gap-2">
                    <p className="text-[11px] font-medium text-muted">
                      Focos de visualização
                    </p>
                    <span className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                      1 ou mais
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {FOCUS_OPTIONS_META.map((opt) => {
                      const isSelected = selectedFocusList.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => handleToggleFocus(opt.id)}
                          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors ${
                            isSelected
                              ? 'border-accent bg-accent/15 text-ink'
                              : 'border-line bg-app hover:text-ink'
                          }`}
                          style={!isSelected ? { color: 'var(--text-secondary)' } : undefined}
                        >
                          {isSelected && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.5} />
                          )}
                          <span>{opt.id}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-baseline justify-between gap-2">
                    <p className="text-[11px] font-medium text-muted">
                      Critérios que você mais valoriza
                    </p>
                    <span className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                      1 ou mais
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {CRITERION_OPTIONS.map((criterion) => {
                      const isSelected = selectedCriteria.includes(criterion);
                      return (
                        <button
                          key={criterion}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => handleToggleCriterion(criterion)}
                          className={`flex min-h-[44px] items-center gap-1.5 rounded-[8px] border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors ${
                            isSelected
                              ? 'border-accent bg-accent/15 text-ink'
                              : 'border-line bg-app hover:text-ink'
                          }`}
                          style={!isSelected ? { color: 'var(--text-secondary)' } : undefined}
                        >
                          {isSelected && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.5} />
                          )}
                          <span className="leading-snug">{criterion}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-3">
                  <p className="text-[11px] font-medium tabular-nums text-muted">
                    Gêneros Favoritos ({selectedGenreObjects.length})
                  </p>
                  {orderedGenreGroups.map((group) => {
                    const { genres, tags } = getStructuredGenresByGroup(group.id);
                    return (
                      <div key={group.id} className="space-y-1.5 rounded-[8px] border border-line bg-app p-2.5">
                        <p className="text-[11px] font-semibold text-ink">{group.label}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {genres.map((entry) => {
                            const isSelected = selectedGenreIds.has(entry.id);
                            return (
                              <button
                                key={entry.id}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => handleToggleGenre(entry)}
                                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                                  isSelected
                                    ? 'border-accent bg-accent/15 text-ink'
                                    : 'border-line bg-card hover:text-ink'
                                }`}
                                style={!isSelected ? { color: 'var(--text-secondary)' } : undefined}
                              >
                                {isSelected && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.5} />
                                )}
                                <span>{entry.label}</span>
                              </button>
                            );
                          })}
                        </div>
                        {tags.length > 0 && (
                          <div className="space-y-1 border-t border-line/60 pt-1.5">
                            <p className="text-[10px] font-medium uppercase tracking-wider text-subtle">
                              Tags de Anime (Demografias &amp; Temas)
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {tags.map((entry) => {
                                const isSelected = selectedGenreIds.has(entry.id);
                                return (
                                  <button
                                    key={entry.id}
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={() => handleToggleGenre(entry)}
                                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                                      isSelected
                                        ? 'border-accent bg-accent/15 text-ink'
                                        : 'border-line bg-card hover:text-ink'
                                    }`}
                                    style={!isSelected ? { color: 'var(--text-secondary)' } : undefined}
                                  >
                                    {isSelected && (
                                      <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.5} />
                                    )}
                                    <span>{entry.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {outrosGenreObjects.length > 0 && (
                    <div className="space-y-1.5 rounded-[8px] border border-line bg-app p-2.5">
                      <p className="text-[11px] font-semibold text-muted">
                        Outros (preservados do perfil anterior)
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {outrosGenreObjects.map((entry) => (
                          <button
                            key={entry.id}
                            type="button"
                            aria-pressed={true}
                            onClick={() => handleToggleGenre(entry)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-accent bg-accent/15 px-2.5 py-1.5 text-[11px] font-medium text-ink"
                          >
                            <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.5} />
                            <span>{entry.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {/* GRUPO 2: BIBLIOTECA (Motor Padrão + Navegação do Leitor + Armazenamento Local + Importação CSV) */}
          {activeTab === 'library' && (
            <div
              role="tabpanel"
              id="settings-panel-library"
              aria-labelledby="settings-tab-library"
              className="divide-y divide-line"
            >
              <section className="space-y-3 p-4" data-testid="settings-library-reader-section">
                <ReaderEngineAndNavigationSettings
                  prefs={readerPrefs}
                  onUpdatePrefs={updateReaderPrefs}
                />
              </section>

              <section className="space-y-3 p-4">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-accent" strokeWidth={1.5} />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                    Arquivos Locais da Biblioteca
                  </h3>
                </div>
                <p className="text-[11px] leading-relaxed text-muted">
                  Seus arquivos EPUB, PDF e CBZ ficam gravados no IndexedDB deste aparelho (nunca enviados à nuvem).
                </p>
                {typeof onOpenDedicatedLibrary === 'function' && (
                  <button
                    type="button"
                    data-testid="settings-open-library-btn"
                    onClick={() => {
                      onClose?.();
                      onOpenDedicatedLibrary();
                    }}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] border border-line bg-app px-3 py-2 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                  >
                    <BookOpen className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                    <span>Abrir aba Biblioteca</span>
                  </button>
                )}
              </section>

              <section className="space-y-2.5 p-4" data-testid="settings-kindle-device-card">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                      Dispositivo Kindle
                    </h3>
                    <p className="mt-0.5 text-[11px] tabular-nums text-muted">
                      {primaryKindleDevice
                        ? `${primaryKindleDevice.label} · Última sincronia: ${
                            primaryKindleDevice.lastSyncedAt
                              ? String(primaryKindleDevice.lastSyncedAt).slice(0, 10)
                              : 'Pendente'
                          }`
                        : 'Cadastre seu Kindle para acompanhar destaques e vocabulário sincronizados.'}
                    </p>
                  </div>
                  {typeof onUpdateProfile === 'function' && (
                    <button
                      type="button"
                      onClick={() => setEditingKindleDevice((prev) => !prev)}
                      className="inline-flex min-h-[44px] shrink-0 items-center rounded-[8px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent"
                    >
                      {editingKindleDevice ? 'Fechar' : primaryKindleDevice ? 'Renomear' : 'Registrar'}
                    </button>
                  )}
                </div>

                {primaryKindleDevice && (
                  <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                    <div className="rounded-[8px] border border-line bg-app px-2.5 py-1.5">
                      <span className="text-subtle">Destaques importados</span>
                      <p className="text-sm font-semibold text-ink">
                        {primaryKindleDevice.highlightsImportedCount || 0}
                      </p>
                    </div>
                    <div className="rounded-[8px] border border-line bg-app px-2.5 py-1.5">
                      <span className="text-subtle">Palavras importadas</span>
                      <p className="text-sm font-semibold text-ink">
                        {primaryKindleDevice.vocabImportedCount || 0}
                      </p>
                    </div>
                  </div>
                )}

                {editingKindleDevice && typeof onUpdateProfile === 'function' && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={kindleLabelDraft}
                      onChange={(e) => setKindleLabelDraft(e.target.value)}
                      placeholder="Ex.: Kindle Paperwhite"
                      aria-label="Nome do seu Kindle"
                      className="min-h-[44px] min-w-0 flex-1 rounded-[8px] border border-line bg-app px-3 text-xs text-ink"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nextDevices = upsertEinkDevice(profile?.einkDevices || [], {
                          id: primaryKindleDevice?.id || 'kindle-primary',
                          type: 'kindle',
                          label: kindleLabelDraft.trim() || 'Meu Kindle',
                          lastSyncedAt: primaryKindleDevice?.lastSyncedAt || null,
                          highlightsImportedCount: primaryKindleDevice?.highlightsImportedCount || 0,
                          vocabImportedCount: primaryKindleDevice?.vocabImportedCount || 0,
                          booksSyncedCount: primaryKindleDevice?.booksSyncedCount || 0,
                        });
                        onUpdateProfile({ einkDevices: nextDevices });
                        setEditingKindleDevice(false);
                      }}
                      className="inline-flex min-h-[44px] shrink-0 items-center rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink"
                    >
                      Salvar
                    </button>
                  </div>
                )}
              </section>

              {typeof onOpenImportCatalog === 'function' && (
                <section className="space-y-3 p-4">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-accent" strokeWidth={1.5} />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                      Importar Catálogo (CSV)
                    </h3>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted">
                    Importe listas externas de Letterboxd, IMDb, MyAnimeList ou CSV simples diretamente para a sua Estante.
                  </p>
                  <button
                    type="button"
                    data-testid="settings-import-csv-btn"
                    onClick={() => {
                      onClose?.();
                      onOpenImportCatalog();
                    }}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] border border-accent bg-accent/15 px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-accent hover:text-accent-ink"
                  >
                    <FileSpreadsheet className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                    <span>Importar CSV (Letterboxd / IMDb / MAL)</span>
                  </button>
                </section>
              )}
            </div>
          )}

          {/* GRUPO 3: APIs (ApiStatusPanel 1 única vez + Chaves de API) */}
          {activeTab === 'apis' && (
            <div
              role="tabpanel"
              id="settings-panel-apis"
              aria-labelledby="settings-tab-apis"
              className="divide-y divide-line"
            >
              <section className="space-y-2.5 p-4">
                <ApiStatusPanel authenticated={Boolean(cloudState?.authenticated)} />
              </section>

              <section className="space-y-2.5 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink">
                    <Cpu className="h-4 w-4 text-accent" strokeWidth={1.5} />
                    <span>Chaves de API (TMDB, OMDb &amp; IA)</span>
                  </span>
                  {onOpenGeminiSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onOpenGeminiSettings();
                      }}
                      className="min-h-[44px] px-2 text-[11px] font-medium text-accent hover:underline"
                    >
                      Abrir em modal
                    </button>
                  )}
                </div>
                {aiPanelSlot}
              </section>
            </div>
          )}

          {/* GRUPO 4: SYNC E BACKUP (1 lugar para Supabase + 1 entrada para Backup/Restauração) */}
          {activeTab === 'sync-backup' && (
            <div
              role="tabpanel"
              id="settings-panel-sync-backup"
              aria-labelledby="settings-tab-sync-backup"
              className="divide-y divide-line"
            >
              {(onOpenCloudModal || onOpenAuthModal) && (
                <section className="space-y-2.5 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink">
                      {isSupabaseMode || cloudState?.authenticated ? (
                        <Cloud className="h-4 w-4 text-accent" strokeWidth={1.5} />
                      ) : (
                        <HardDrive className="h-4 w-4 text-accent" strokeWidth={1.5} />
                      )}
                      <span>Sincronização Supabase</span>
                    </span>
                    <span className="rounded-[6px] border border-line bg-app px-2 py-0.5 text-[10px] font-medium text-accent">
                      {cloudState?.authenticated
                        ? cloudState?.offline
                          ? 'Offline (Conectado)'
                          : 'Sincronizado'
                        : 'Local Offline'}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted">
                    {cloudState?.authenticated
                      ? `Conta conectada (${cloudState.user?.email || 'Supabase Auth'}) sincronizando automaticamente entre PC e celular.`
                      : 'Modo local-first ativo no IndexedDB. Conecte sua conta Supabase para sincronizar entre dispositivos.'}
                  </p>
                  <button
                    type="button"
                    data-testid="settings-supabase-sync-btn"
                    onClick={handleOpenAuthOrCloud}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] border border-accent bg-accent/15 px-3 py-2 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
                  >
                    <Cloud className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                    <span>
                      {cloudState?.authenticated
                        ? 'Gerenciar Conta & Sync Supabase'
                        : 'Conectar Conta & Sync Supabase'}
                    </span>
                  </button>
                </section>
              )}

              <section className="space-y-2.5 p-4">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-accent" strokeWidth={1.5} />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                    Backup e Restauração
                  </h3>
                </div>
                <p className="text-[11px] leading-relaxed text-muted">
                  Exporte ou restaure cópias assinadas (.json, .ccodex criptografado, .csv, .md), snapshots locais e Google Drive em uma única central.
                </p>
                {(() => {
                  const backlogCount = Array.isArray(items)
                    ? items.filter((item) => item && item.inBacklog !== false).length
                    : 0;
                  const status14d = getLocalBackup14DayStatus({ itemCount: backlogCount });
                  if (!status14d.shouldRemind) return null;
                  return (
                    <div
                      data-testid="settings-backup-14d-reminder"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-accent/40 bg-elevated px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-xs font-semibold text-ink tabular-nums">
                          {status14d.daysWithoutBackup} dias sem backup local
                        </p>
                        <p className="text-[11px] text-muted tabular-nums">
                          Você tem {backlogCount} obras na Estante. Salve uma cópia assinada no aparelho.
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="settings-export-backup-now-btn"
                        onClick={() => {
                          if (typeof onExportBackup === 'function') {
                            onExportBackup();
                          } else {
                            onClose?.();
                            onOpenBackupModal?.();
                          }
                        }}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
                      >
                        Exportar backup agora
                      </button>
                    </div>
                  );
                })()}
                <button
                  type="button"
                  data-testid="settings-backup-restore-btn"
                  onClick={() => {
                    onClose?.();
                    if (typeof onOpenBackupModal === 'function') {
                      onOpenBackupModal();
                    } else {
                      onExportBackup?.();
                    }
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] border border-line bg-app px-3 py-2 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                >
                  <Database className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                  <span>Abrir Backup e Restauração</span>
                </button>
              </section>
            </div>
          )}

          {/* GRUPO 5: APARÊNCIA (Estúdio Visual OKLCH + Preferências do Aparelho unificados) */}
          {activeTab === 'appearance' && (
            <div
              role="tabpanel"
              id="settings-panel-appearance"
              aria-labelledby="settings-tab-appearance"
              className="space-y-4 p-4"
            >
              {/* 1. Modos Base OKLCH + Reset */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink">
                    <Layers className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                    <span>Modos Base OKLCH</span>
                  </span>
                  {themeProps?.onResetTheme && (
                    <button
                      type="button"
                      onClick={themeProps.onResetTheme}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] border border-line bg-app px-2.5 text-[11px] font-medium text-muted hover:border-accent hover:text-ink"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                      <span>Padrão</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {THEME_MODES.map((m) => {
                    const isSelected = activeThemeMode === m.id;
                    const IconComp = MODE_ICONS[m.id] || Moon;
                    const previewForMode = buildHarmonizedThemeVars(m.id, activeBgTint);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          themeProps?.onSelectMode?.(m.id);
                          handleDeviceAppearanceChange({ themePreference: m.id });
                        }}
                        className={`flex min-h-[82px] flex-col justify-between rounded-[12px] border p-2.5 text-left transition-colors ${
                          isSelected
                            ? 'border-accent bg-accent/15 text-ink'
                            : 'border-line bg-app text-muted hover:border-accent/50 hover:text-ink'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-1">
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
                            <IconComp className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                            <span>{m.shortLabel}</span>
                          </span>
                          {isSelected && (
                            <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                          )}
                        </div>
                        <div
                          aria-hidden="true"
                          className="mt-2 flex h-6 w-full items-center justify-between rounded-[6px] border px-1.5"
                          style={{
                            backgroundColor: previewForMode.vars['--bg-canvas'],
                            borderColor: previewForMode.vars['--border-hairline'],
                          }}
                        >
                          <span
                            className="h-2.5 w-6 rounded-sm border"
                            style={{
                              backgroundColor: previewForMode.vars['--bg-surface'],
                              borderColor: previewForMode.vars['--border-hairline'],
                            }}
                          />
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{
                              backgroundColor: previewForMode.vars['--accent-primary'],
                            }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 2. Cor de Ambiente / Fundo OKLCH */}
              <section className="space-y-2.5 rounded-[12px] border border-line bg-app p-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Palette className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                    <span>Cor de Ambiente (OKLCH)</span>
                  </span>
                  <p className="mt-0.5 text-[11px] text-subtle">
                    Harmonização suave com contraste WCAG 2.2 AA automático.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {AMBIENT_TINT_SWATCHES.map((swatch) => {
                    const isSelected =
                      swatch.color === null
                        ? !activeBgTint
                        : String(activeBgTint || '').toUpperCase() ===
                          String(swatch.color).toUpperCase();
                    const swatchPreview = buildHarmonizedThemeVars(activeThemeMode, swatch.color);
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleSelectTint(swatch.color)}
                        className={`flex min-h-[44px] items-center justify-between gap-2 rounded-[8px] border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors ${
                          isSelected
                            ? 'border-accent bg-accent/15 text-ink'
                            : 'border-line bg-card text-muted hover:border-accent/50 hover:text-ink'
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate">{swatch.label}</span>
                        <span
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0 rounded-full border border-line"
                          style={{
                            backgroundColor: swatchPreview.vars['--accent-primary'],
                          }}
                        />
                      </button>
                    );
                  })}
                </div>

                <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-[8px] border border-line bg-card px-3 py-2">
                  <div className="min-w-0">
                    <span className="block text-xs font-medium text-ink">
                      Cor Livre Personalizada
                    </span>
                    <span className="block font-mono text-[10px] tabular-nums text-subtle">
                      {activeBgTint || 'Neutro ativo'}
                    </span>
                  </div>
                  <input
                    type="color"
                    value={currentTintHex}
                    onChange={(e) => handleSelectTint(e.target.value)}
                    aria-label="Escolher cor de ambiente livre"
                    className="h-8 w-8 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border border-line bg-transparent p-0"
                  />
                </label>
              </section>

              {/* 3. Tipografia e Acabamento */}
              {themeProps && (
                <section className="space-y-3 rounded-[12px] border border-line bg-app p-3">
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <Type className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                      <span>Tipografia</span>
                    </span>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {FONT_PRESETS.map((f) => {
                        const active = themeProps.font === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => themeProps.onSelectFont?.(f.id)}
                            style={{ fontFamily: f.cssValue }}
                            className={`flex min-h-[44px] items-center justify-between rounded-[8px] border px-3 py-1.5 text-left text-xs transition-colors ${
                              active
                                ? 'border-accent bg-accent/15 font-semibold text-ink'
                                : 'border-line bg-card text-muted hover:text-ink'
                            }`}
                          >
                            <span className="truncate">{f.label}</span>
                            {active && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.5} />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-muted">
                      Acabamento da superfície
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {TEXTURE_OPTIONS.map((opt) => {
                        const active = themeProps.texture === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => themeProps.onSelectTexture?.(opt.id)}
                            className={`min-h-[44px] rounded-[8px] border px-2 text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-line bg-card text-muted hover:text-ink'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <SettingsSwitchRow
                    icon={Feather}
                    label="Espaçamento para Dislexia"
                    description="Amplia distância entre letras, palavras e entrelinhas na interface."
                    checked={Boolean(themeProps.dyslexiaSpacing)}
                    onToggle={() =>
                      themeProps.onToggleDyslexia?.(!themeProps.dyslexiaSpacing)
                    }
                  />
                </section>
              )}

              {/* 4. Preferências locais deste aparelho (omniprism_appearance_v1) */}
              <section
                aria-label="Preferências de aparência deste aparelho"
                data-device-appearance-section="true"
                className="space-y-3 rounded-[12px] border border-line bg-app p-3"
              >
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                    Preferências deste Aparelho
                  </h3>
                  <p className="mt-0.5 text-[11px] text-subtle">
                    Salvas localmente (não sincronizam na nuvem nem entram no backup).
                  </p>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-muted">
                    Tema neste aparelho
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {THEME_PREFERENCE_OPTIONS.map((opt) => {
                      const active = resolvedDeviceAppearance.themePreference === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleDeviceAppearanceChange({ themePreference: opt.id })}
                          className={`min-h-[44px] rounded-[8px] border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-accent bg-accent/15 text-ink'
                              : 'border-line bg-card text-muted hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-muted">
                    Tamanho do texto
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {TEXT_SIZE_OPTIONS.map((opt) => {
                      const active = resolvedDeviceAppearance.textSize === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleDeviceAppearanceChange({ textSize: opt.id })}
                          className={`min-h-[44px] rounded-[8px] border px-2 text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-accent bg-accent text-accent-ink'
                              : 'border-line bg-card text-muted hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-muted">
                      Movimento
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {DEVICE_MOTION_OPTIONS.map((opt) => {
                        const active = resolvedDeviceAppearance.motion === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleDeviceAppearanceChange({ motion: opt.id })}
                            className={`min-h-[44px] rounded-[8px] border px-2 text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-line bg-card text-muted hover:text-ink'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-muted">
                      Densidade
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {DEVICE_DENSITY_OPTIONS.map((opt) => {
                        const active = resolvedDeviceAppearance.density === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleDeviceAppearanceChange({ density: opt.id })}
                            className={`min-h-[44px] rounded-[8px] border px-2 text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-line bg-card text-muted hover:text-ink'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <SettingsSwitchRow
                  icon={Zap}
                  label="Vibração Tátil"
                  description="Pulso suave ao navegar e confirmar ações quando o aparelho suportar."
                  checked={Boolean(resolvedDeviceAppearance.haptics)}
                  onToggle={() =>
                    handleDeviceAppearanceChange({ haptics: !resolvedDeviceAppearance.haptics })
                  }
                />

                {typeof onToggleSound === 'function' && (
                  <SettingsSwitchRow
                    icon={soundOn ? Volume2 : VolumeX}
                    label="Efeitos Sonoros Táteis"
                    description={soundOn ? 'Som tátil ativo.' : 'Mudo.'}
                    checked={Boolean(soundOn)}
                    onToggle={onToggleSound}
                  />
                )}
              </section>
            </div>
          )}

          {/* GRUPO 6: AVANÇADO (Shell clássico, Atualização PWA, Diagnóstico, Laboratório & Ajuda) */}
          {activeTab === 'advanced' && (
            <div
              role="tabpanel"
              id="settings-panel-advanced"
              aria-labelledby="settings-tab-advanced"
              className="divide-y divide-line"
            >
              {/* Shell clássico fallback */}
              <section className="space-y-2.5 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                  Navegação &amp; Atualização
                </h3>

                <SettingsSwitchRow
                  icon={Layers}
                  testId="settings-classic-shell-toggle"
                  label="Shell clássico (fallback)"
                  description="O Shell Nativo é o padrão. Ative esta opção apenas se preferir voltar ao layout clássico de cabeçalho e barra inferior."
                  checked={!featureFlags.nativeShell}
                  onToggle={() => {
                    const next = setFeatureFlagOverride(
                      'nativeShell',
                      !featureFlags.nativeShell
                    );
                    setFeatureFlags(next);
                  }}
                />

                {pwaCheckState === 'update_available' && onApplyPwaUpdate ? (
                  <button
                    type="button"
                    data-testid="settings-pwa-update-btn"
                    onClick={onApplyPwaUpdate}
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[8px] bg-accent px-3 py-2 text-left text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90"
                  >
                    <span className="inline-flex items-center gap-2">
                      <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                      <span>Atualizar agora (PWA)</span>
                    </span>
                    <span className="text-[11px] tabular-nums">
                      {pwaRemoteVersion
                        ? `v${pwaRemoteVersion.replace(/^v/i, '')}`
                        : CODICE_RELEASE.label}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="settings-pwa-update-btn"
                    disabled={pwaCheckState === 'checking' || !onCheckPwaUpdate}
                    onClick={() => onCheckPwaUpdate?.()}
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[8px] border border-line bg-app px-3 py-2 text-left text-xs font-medium text-ink transition-colors hover:border-accent disabled:opacity-60"
                  >
                    <span className="inline-flex items-center gap-2">
                      <RefreshCw
                        className={`h-4 w-4 shrink-0 text-accent ${
                          pwaCheckState === 'checking' ? 'animate-spin' : ''
                        }`}
                        strokeWidth={1.5}
                      />
                      <span>
                        {pwaCheckState === 'checking'
                          ? 'Verificando atualização...'
                          : pwaCheckState === 'up_to_date'
                            ? 'App atualizado'
                            : 'Verificar atualização (PWA)'}
                      </span>
                    </span>
                    <span className="text-[11px] tabular-nums text-subtle">
                      {CODICE_RELEASE.label}
                    </span>
                  </button>
                )}
              </section>

              {/* Diagnóstico Local (1 entrada única) */}
              <section className="space-y-2.5 p-4">
                <button
                  type="button"
                  data-testid="settings-diagnostics-toggle"
                  aria-expanded={diagnosticsExpanded}
                  onClick={() => setDiagnosticsExpanded((prev) => !prev)}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[8px] border border-line bg-app px-3 py-2 text-left text-xs font-semibold text-ink hover:border-accent"
                >
                  <span className="inline-flex items-center gap-2">
                    <Activity className="h-4 w-4 text-accent" strokeWidth={1.5} />
                    <span>Diagnóstico Local</span>
                  </span>
                  <span className="text-[11px] font-normal text-subtle">
                    {diagnosticsExpanded ? 'Ocultar' : 'Abrir'}
                  </span>
                </button>

                {diagnosticsExpanded && (
                  <div className="overflow-hidden rounded-[8px] border border-line bg-card">
                    <Suspense
                      fallback={
                        <div className="p-4">
                          <div className="h-32 animate-pulse rounded-[6px] border border-line bg-app" />
                        </div>
                      }
                    >
                      <DiagnosticsPanel
                        items={items}
                        authenticated={Boolean(cloudState?.authenticated)}
                        cloudState={cloudState}
                        onOpenCloudModal={onOpenCloudModal}
                        onOpenReleaseNotes={
                          onOpenReleaseNotes
                            ? () => {
                                onClose?.();
                                onOpenReleaseNotes();
                              }
                            : undefined
                        }
                      />
                    </Suspense>
                  </div>
                )}
              </section>

              {/* Laboratório (Interruptores de Recursos — recolhido por padrão) */}
              <section aria-label="Configurações Avançadas" className="space-y-2.5 p-4">
                <details
                  data-laboratory-section="true"
                  className="rounded-[8px] border border-line bg-app"
                >
                  <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-xs font-semibold text-ink">
                    <span className="inline-flex items-center gap-2">
                      <SlidersHorizontal className="h-4 w-4 text-accent" strokeWidth={1.5} />
                      <span>Laboratório (Interruptores de Recursos)</span>
                    </span>
                    <span className="text-[10px] font-normal text-subtle">
                      Recolhido
                    </span>
                  </summary>

                  <div className="space-y-2.5 border-t border-line p-3">
                    <p className="text-[11px] leading-relaxed text-muted">
                      Sobrescritas locais deste aparelho. Interruptores nunca escondem nem alteram dados do seu catálogo.
                    </p>

                    <div className="space-y-2">
                      {laboratoryFlags.map((def) => {
                        const enabled = Boolean(featureFlags[def.id]);
                        return (
                          <div
                            key={def.id}
                            className="flex items-start justify-between gap-3 rounded-[8px] border border-line bg-card p-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-ink">
                                  {def.label}
                                </span>
                                <code className="rounded-[4px] bg-app px-1.5 py-0.5 text-[10px] text-subtle">
                                  {def.id}
                                </code>
                              </div>
                              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                                {def.description}
                              </p>
                            </div>

                            <button
                              type="button"
                              role="switch"
                              aria-checked={enabled}
                              aria-label={`${def.label} (${def.id})`}
                              onClick={() => {
                                const next = setFeatureFlagOverride(def.id, !enabled);
                                setFeatureFlags(next);
                              }}
                              className={`min-h-[44px] min-w-[68px] shrink-0 rounded-[8px] border px-2.5 text-[11px] font-semibold transition-colors ${
                                enabled
                                  ? 'border-accent bg-accent text-accent-ink'
                                  : 'border-line bg-app text-muted hover:text-ink'
                              }`}
                            >
                              {enabled ? 'Ligado' : 'Desligado'}
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {featureFlags.nativeGallery && typeof onOpenNativeGallery === 'function' && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose?.();
                            onOpenNativeGallery();
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-accent bg-accent/15 px-3 text-xs font-semibold text-ink"
                        >
                          <span>Abrir Galeria Nativa (Dev)</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          const reset = resetFeatureFlagOverrides();
                          setFeatureFlags(reset);
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-card px-3 text-xs font-medium text-muted hover:text-ink"
                      >
                        <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Restaurar padrões</span>
                      </button>
                    </div>
                  </div>
                </details>
              </section>

              {/* Sistema & Ajuda */}
              <section className="space-y-3 p-4">
                <div className="divide-y divide-line rounded-[8px] border border-line bg-app">
                  {onOpenShortcuts && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onOpenShortcuts();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-ink hover:bg-card"
                    >
                      <Keyboard className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                      <span>Atalhos de Teclado (?)</span>
                    </button>
                  )}
                  {onReopenOnboarding && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onReopenOnboarding();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-ink hover:bg-card"
                    >
                      <Film className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                      <span>Reabrir Boas-Vindas e Tutorial</span>
                    </button>
                  )}
                  {onOpenReleaseNotes && (
                    <button
                      type="button"
                      data-testid="settings-release-notes-btn"
                      onClick={() => {
                        onClose?.();
                        onOpenReleaseNotes();
                      }}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2.5 px-3 py-2 text-left text-xs font-medium text-ink hover:bg-card"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <GitBranch className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                        <span>Novidades da versão</span>
                      </span>
                      <span className="text-[11px] tabular-nums text-subtle">
                        {CODICE_RELEASE.label}
                      </span>
                    </button>
                  )}
                  {onOpenAboutCredits && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onOpenAboutCredits();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-ink hover:bg-card"
                    >
                      <Info className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                      <span>Sobre, Créditos &amp; Fontes</span>
                    </button>
                  )}
                </div>

                <InstallAppBanner variant="settings" />

                <p className="pt-1 text-center text-[10px] tabular-nums text-subtle">
                  OmniPrism {CODICE_RELEASE.label}
                </p>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
