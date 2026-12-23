import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Cloud, CloudOff, Download, RefreshCw, Search, WifiOff } from 'lucide-react';
import { getAllEpisodeEvaluations, importEpisodeEvaluations } from './api/cacheDb';
import { BottomNav } from './components/BottomNav';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OmniLogo } from './components/OmniLogo';
import { PwaUpdateBanner } from './components/PwaUpdateBanner';
import { SkeletonScreen } from './components/SkeletonScreen';
import {
  domainConfig,
  getDomainMeta,
  getStatusLabelForDomain,
  inferDomainFromWork,
  normalizeDomainId,
} from './config/domainConfig';
import {
  getFeatureFlags,
  subscribeFeatureFlags,
} from './config/featureFlags';
import { useToast } from './context/ToastContext';
import { GraphicFilters } from './design/GraphicFilters';
import { useAiConfig } from './hooks/useAiConfig';
import {
  clearLocalDeletedIds,
  readLocalDeletedIds,
  readRawBacklogStorageState,
  useBacklog,
} from './hooks/useBacklog';
import { useReadingStreak } from './hooks/useReadingStreak';
import { useSocialProfile } from './hooks/useSocialProfile';
import { useTheme } from './hooks/useTheme';
import {
  applyPwaUpdateSafely,
  checkForPwaUpdate,
} from './lib/pwaUpdateChecker';
import { runCoverToDetailTransition } from './lib/coverTransition';
import { parseAppDeepLink } from './lib/deepLinks';
import {
  CURRENT_MIGRATION_VERSION,
  MIGRATION_VERSION_KEY,
  executeAtomicWorkspaceMigration,
  migrateProfileData,
  migrateWorkItem,
  needsWorkspaceMigration,
} from './lib/migrations';
import {
  getBackupReminderStatus,
  listAutoSnapshots,
  loadEmergencyMirror,
  mergeSnapshots,
  requestPersistentStorage,
  restoreSnapshotWithSafety,
  saveAutoSnapshot,
  saveEmergencyMirror,
  shareOrDownloadSignedBackup,
  verifyAutoSnapshotIntegrity,
} from './services/backupEngine';
import {
  bootstrapBackend,
  getBackendMode,
  syncActiveWorkspaceToBackend,
  updateActiveProfileInBackend,
} from './services/codiceBackend';
import { recordLocalError } from './lib/errorLogger';
import {
  CODICE_DB_STORAGE_KEY,
  buildCodiceDatabase,
  createUuid,
  hydrateAppSnapshotFromDatabase,
  persistCodiceDatabase,
} from './services/codiceDatabase';
import { scheduleIdleTask } from './lib/idleScheduler';
import {
  advanceEpisodeProgress,
  advanceMovieSeconds,
  getTodayLocalISO,
  isEpisodicWork,
} from './utils/backlogHelpers';
import { HomeScreen } from './screens/HomeScreen';

let _omniSyncModPromise = null;
function loadOmniSyncMod() {
  if (!_omniSyncModPromise) {
    _omniSyncModPromise = import('./services/omniSyncService');
  }
  return _omniSyncModPromise;
}

let _supabaseClientModPromise = null;
function loadSupabaseClientMod() {
  if (!_supabaseClientModPromise) {
    _supabaseClientModPromise = import('./services/supabaseClient');
  }
  return _supabaseClientModPromise;
}

const StatsScreen = lazy(() =>
  import('./screens/StatsScreen').then((m) => ({ default: m.StatsScreen }))
);
const AddScreen = lazy(() =>
  import('./screens/AddScreen').then((m) => ({ default: m.AddScreen }))
);
const ListScreen = lazy(() =>
  import('./screens/ListScreen').then((m) => ({ default: m.ListScreen }))
);
const ProfileScreen = lazy(() =>
  import('./screens/ProfileScreen').then((m) => ({ default: m.ProfileScreen }))
);
const MyLibraryScreen = lazy(() =>
  import('./screens/MyLibraryScreen').then((m) => ({ default: m.MyLibraryScreen }))
);
const BackupRestoreModal = lazy(() =>
  import('./components/BackupRestoreModal').then((m) => ({
    default: m.BackupRestoreModal,
  }))
);
const GeminiConfigModal = lazy(() =>
  import('./components/GeminiConfigModal').then((m) => ({
    default: m.GeminiConfigModal,
  }))
);
const WorkDetailPage = lazy(() =>
  import('./components/WorkDetailPage').then((m) => ({
    default: m.WorkDetailPage,
  }))
);
const JournalComposerModal = lazy(() =>
  import('./components/JournalComposerModal').then((m) => ({
    default: m.JournalComposerModal,
  }))
);
const OnboardingFlow = lazy(() =>
  import('./components/OnboardingFlow').then((m) => ({
    default: m.OnboardingFlow,
  }))
);
const PerfOverlay = lazy(() =>
  import('./components/PerfOverlay').then((m) => ({ default: m.PerfOverlay }))
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({
    default: m.CommandPalette,
  }))
);
const KeyboardShortcutsModal = lazy(() =>
  import('./components/KeyboardShortcutsModal').then((m) => ({
    default: m.KeyboardShortcutsModal,
  }))
);
const ImportCatalogModal = lazy(() =>
  import('./components/ImportCatalogModal').then((m) => ({
    default: m.ImportCatalogModal,
  }))
);
const ShareStudioModal = lazy(() =>
  import('./components/ShareStudioModal').then((m) => ({
    default: m.ShareStudioModal,
  }))
);
const CreateOrEditCollectionSheet = lazy(() =>
  import('./components/collections/CreateOrEditCollectionSheet').then((m) => ({
    default: m.CreateOrEditCollectionSheet,
  }))
);
const CollectionDetailSheet = lazy(() =>
  import('./components/collections/CollectionDetailSheet').then((m) => ({
    default: m.CollectionDetailSheet,
  }))
);
const AboutCreditsModal = lazy(() =>
  import('./components/AboutCreditsModal').then((m) => ({
    default: m.AboutCreditsModal,
  }))
);
const OmniCloudModal = lazy(() =>
  import('./components/OmniCloudModal').then((m) => ({
    default: m.OmniCloudModal,
  }))
);
const NativeShell = lazy(() =>
  import('./components/native/NativeShell').then((m) => ({
    default: m.NativeShell,
  }))
);
const NativeGalleryDev = lazy(() =>
  import('./components/native/NativeGalleryDev').then((m) => ({
    default: m.NativeGalleryDev,
  }))
);

function readRawWorkspaceSnapshotForMigration() {
  if (typeof localStorage === 'undefined') {
    return { hasExistingUserData: false, storedMigrationVersion: CURRENT_MIGRATION_VERSION, rawWorkspace: null };
  }
  try {
    const storedMigrationVersion =
      Number(localStorage.getItem(MIGRATION_VERSION_KEY) || 0) || 0;
    const rawBacklog = readRawBacklogStorageState();
    let rawProfile = null;
    try {
      const profileStr = localStorage.getItem(domainConfig.profileStorageKey);
      if (profileStr) rawProfile = JSON.parse(profileStr);
    } catch {
      rawProfile = null;
    }
    if (!rawProfile && rawBacklog.storedDb?.tables?.user_profile) {
      const dbProfile = rawBacklog.storedDb.tables.user_profile;
      rawProfile = Array.isArray(dbProfile) ? (dbProfile[0] || null) : dbProfile;
    }

    let rawPosts = [];
    try {
      const postsStr = localStorage.getItem(domainConfig.postsStorageKey);
      if (postsStr) {
        const parsed = JSON.parse(postsStr);
        if (Array.isArray(parsed)) rawPosts = parsed;
      }
    } catch {
      rawPosts = [];
    }

    const hasExistingUserData = Boolean(rawBacklog.hasStoredItems || rawProfile);
    if (!hasExistingUserData) {
      return {
        hasExistingUserData: false,
        storedMigrationVersion,
        rawWorkspace: null,
      };
    }

    return {
      hasExistingUserData: true,
      storedMigrationVersion,
      rawWorkspace: {
        items: rawBacklog.items || [],
        profile: rawProfile,
        posts: rawPosts,
      },
    };
  } catch {
    return {
      hasExistingUserData: false,
      storedMigrationVersion: 0,
      rawWorkspace: null,
    };
  }
}

function initBootMigrationState() {
  const probe = readRawWorkspaceSnapshotForMigration();
  if (!probe.hasExistingUserData || !probe.rawWorkspace) {
    return { locked: false, warning: null, status: 'up-to-date' };
  }
  const needed = needsWorkspaceMigration(
    probe.rawWorkspace,
    probe.storedMigrationVersion
  );
  return {
    locked: needed,
    warning: null,
    status: needed ? 'pending' : 'up-to-date',
  };
}

export function App() {
  const [activeTab, setActiveTab] = useState('home');
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [geminiModalOpen, setGeminiModalOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [importCatalogOpen, setImportCatalogOpen] = useState(false);
  const [shareStudio, setShareStudio] = useState({
    open: false,
    origin: 'month',
    domain: 'all',
    workId: null,
    selectedIds: [],
    collectionId: '',
    collectionKind: 'catalog',
    initialCaption: '',
  });
  const [aboutCreditsOpen, setAboutCreditsOpen] = useState(false);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [pwaUpdateAvailable, setPwaUpdateAvailable] = useState(false);
  const [pwaRemoteVersion, setPwaRemoteVersion] = useState('');
  const [pwaCheckState, setPwaCheckState] = useState('idle'); // 'idle' | 'checking' | 'up_to_date' | 'update_available' | 'error'
  const [cloudConfigVersion, setCloudConfigVersion] = useState(0);
  const [pullRefreshHint, setPullRefreshHint] = useState(''); // '' | 'pull' | 'release' | 'syncing'
  const [cloudSyncState, setCloudSyncState] = useState(() => ({
    configured: false,
    authenticated: false,
    user: null,
    syncing: false,
    offline: typeof navigator !== 'undefined' ? navigator.onLine === false : false,
    lastSyncAt: null,
    pendingCount: 0,
    sessionExpired: false,
    tombstoneMode: 'unknown',
    firstSyncPreview: null,
    preSyncSnapshotId: null,
    error: null,
  }));
  const [migrationState, setMigrationState] = useState(initBootMigrationState);
  const bootMigrationPromiseRef = useRef(null);
  const [requestedCollectionId, setRequestedCollectionId] = useState(null);
  const [requestedCreatorQuery, setRequestedCreatorQuery] = useState('');
  const [requestedListFilter, setRequestedListFilter] = useState(null);
  const [requestedAddQuery, setRequestedAddQuery] = useState('');
  const [requestedSettingsTab, setRequestedSettingsTab] = useState(null);
  const [featureFlags, setFeatureFlags] = useState(getFeatureFlags);
  const [nativeGalleryOpen, setNativeGalleryOpen] = useState(false);
  const previousTabRef = useRef('home');
  const [privateStorageMode, setPrivateStorageMode] = useState(false);
  const [onboardingReopened, setOnboardingReopened] = useState(false);
  const [backendReady, setBackendReady] = useState(false);
  const [backendSession, setBackendSession] = useState(() => ({
    mode: getBackendMode(),
    authenticated: false,
    user: null,
    profile: null,
  }));
  const [journalComposer, setJournalComposer] = useState({
    open: false,
    itemId: null,
    initialCaption: '',
    initialHasSpoiler: false,
    editingPost: null,
  });
  const [postsReadyForMirror, setPostsReadyForMirror] = useState(false);
  const [globalFolderAssignWorkIds, setGlobalFolderAssignWorkIds] = useState(null);
  const [globalFolderDetail, setGlobalFolderDetail] = useState(null);
  const [backupReminderDismissed, setBackupReminderDismissed] = useState(false);
  const [backupReminderTick, setBackupReminderTick] = useState(0);

  const perfDebugEnabled = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search || '').get('perf') === '1';
  }, []);

  const { showToast } = useToast();

  const {
    mode,
    themePreference,
    deviceAppearance,
    updateDeviceAppearance,
    bgTintColor,
    font,
    texture,
    density,
    motion,
    fontScale,
    dyslexiaSpacing,
    bgColor,
    accentColor,
    hasCustomBg,
    setMode,
    setBgTintColor,
    setFont,
    setTexture,
    setDensity,
    setMotion,
    setFontScale,
    setDyslexiaSpacing,
    setCustomBgColor,
    setCustomAccentColor,
    resetCustomColors,
  } = useTheme();

  const [activeDomain, setActiveDomain] = useState(() => {
    try {
      if (typeof localStorage === 'undefined') return 'cinema';
      const saved = localStorage.getItem('omniprism_active_domain_v1');
      return saved ? normalizeDomainId(saved) : 'cinema';
    } catch {
      return 'cinema';
    }
  });
  const activeDomainMeta = useMemo(() => getDomainMeta(activeDomain), [activeDomain]);
  const initialTintAppliedRef = useRef(false);

  useEffect(() => {
    if (initialTintAppliedRef.current) return;
    initialTintAppliedRef.current = true;
    if (!bgTintColor) {
      setCustomAccentColor(null);
      setBgTintColor(getDomainMeta(activeDomain).tintHex);
    }
  }, [activeDomain, bgTintColor, setBgTintColor, setCustomAccentColor]);

  useEffect(() => {
    return subscribeFeatureFlags((nextFlags) => {
      setFeatureFlags(nextFlags);
      if (!nextFlags.nativeGallery) {
        setNativeGalleryOpen(false);
      }
    });
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-domain', activeDomain);
    }
  }, [activeDomain]);

  const handleChangeTabWithHistory = useCallback(
    (nextTab) => {
      setActiveTab((prev) => {
        if (prev && prev !== nextTab) {
          previousTabRef.current = prev;
        }
        return nextTab;
      });
    },
    []
  );

  const handleNavigateBack = useCallback(() => {
    if (selectedItemId) {
      setSelectedItemId(null);
      return;
    }
    if (nativeGalleryOpen) {
      setNativeGalleryOpen(false);
      return;
    }
    if (activeTab === 'add') {
      previousTabRef.current = 'home';
      setActiveTab('list');
      return;
    }
    if (activeTab !== 'home') {
      const target =
        previousTabRef.current && previousTabRef.current !== activeTab
          ? previousTabRef.current
          : 'home';
      previousTabRef.current = 'home';
      setActiveTab(target);
    }
  }, [selectedItemId, nativeGalleryOpen, activeTab]);

  const handleOpenDiagnostics = useCallback(() => {
    setRequestedSettingsTab('diagnostics');
    handleChangeTabWithHistory('profile');
  }, [handleChangeTabWithHistory]);

  const handleOpenAppearanceSettings = useCallback(() => {
    setRequestedSettingsTab('appearance');
    handleChangeTabWithHistory('profile');
  }, [handleChangeTabWithHistory]);

  const handleNavigateList = useCallback(
    (filter = null) => {
      if (filter && typeof filter === 'object') {
        setRequestedListFilter(filter);
      }
      handleChangeTabWithHistory('list');
    },
    [handleChangeTabWithHistory]
  );

  const handleOpenWorkDetail = useCallback((nextItemId, coverElement = null) => {
    runCoverToDetailTransition(
      () => {
        setSelectedItemId(nextItemId || null);
      },
      { coverElement }
    );
  }, []);

  const handleCycleTheme = useCallback(() => {
    const order = ['dark', 'white', 'sepia', 'auto'];
    const current = themePreference || mode || 'dark';
    const idx = order.indexOf(current);
    const next = order[(idx + 1) % order.length];
    setMode(next);
  }, [themePreference, mode, setMode]);

  // Deep links por hash (#/add, #/search, #/doing) e Web Share Target GET (NUNCA salva automaticamente)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const applyCurrentDeepLink = () => {
      const parsed = parseAppDeepLink({
        hash: window.location.hash,
        search: window.location.search,
      });
      if (!parsed) return;
      if (parsed.tab) {
        setActiveTab(parsed.tab);
      }
      if (parsed.query) {
        setRequestedAddQuery(parsed.query);
      }
      if (parsed.openCommandPalette && featureFlags.commandPalette) {
        setPaletteOpen(true);
      }
      if (parsed.shouldCleanUrl && typeof window.history?.replaceState === 'function') {
        const cleanUrl = parsed.tab === 'add' ? `${window.location.pathname}#/add` : window.location.pathname;
        window.history.replaceState({}, '', cleanUrl);
      }
    };

    applyCurrentDeepLink();
    window.addEventListener('hashchange', applyCurrentDeepLink);
    return () => window.removeEventListener('hashchange', applyCurrentDeepLink);
  }, [featureFlags.commandPalette]);

  const handleSelectDomain = useCallback(
    (nextDomain) => {
      const clean = normalizeDomainId(nextDomain);
      setActiveDomain(clean);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('omniprism_active_domain_v1', clean);
        }
      } catch {
        // Ignora erro de storage
      }
      setCustomAccentColor(null);
      setBgTintColor(getDomainMeta(clean).tintHex);
    },
    [setBgTintColor, setCustomAccentColor]
  );

  const aiConfig = useAiConfig();
  const geminiKey = aiConfig.geminiKey;
  const hasGeminiKey = aiConfig.hasGeminiKey;
  const saveApiKey = useCallback(
    (key) => aiConfig.saveProviderKey('gemini', key),
    [aiConfig]
  );
  const clearApiKey = useCallback(
    () => aiConfig.clearProviderKey('gemini'),
    [aiConfig]
  );

  const {
    profile,
    posts,
    updateProfile,
    addPost,
    updatePost,
    replacePosts,
    deletePost,
    addPostComment,
    deletePostComment,
    restoreSocialBackup,
  } = useSocialProfile({ migrationLocked: migrationState.locked });

  const {
    items,
    readingSessions,
    collections,
    visualFolders,
    addItem,
    batchAddItems,
    updateItem,
    batchUpdateItems,
    batchRemoveItems,
    restoreRemovedItems,
    createCollection,
    deleteCollection,
    moveCollection,
    moveCollectionWork,
    toggleWorkCollection,
    saveVisualFolder,
    deleteVisualFolder,
    togglePinVisualFolder,
    assignWorksToVisualFolder,
    reorderVisualFolderWorks,
    addReadingSession,
    replaceWorkspaceData,
    exportBackup,
    exportCatalogCsv,
    exportCatalogMarkdown,
    importBackup,
    storageError,
    retryPersistStorage,
  } = useBacklog(profile?.readerDna || null, {
    migrationLocked: migrationState.locked,
  });
  const [secondaryStorageWarning, setSecondaryStorageWarning] = useState('');

  const {
    streakData,
    streakCount,
    loggedToday,
    isPaused,
    history,
    dailyLogs,
    restDaysRemaining,
    isRestDayToday,
    useRestDay,
    registerToday,
    restoreStreakBackup,
  } = useReadingStreak();

  const bootSnapshotRef = useRef({
    profile,
    items,
    posts,
    streak: streakData,
    readingSessions,
  });

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const dailyLogsRef = useRef(dailyLogs);
  dailyLogsRef.current = dailyLogs;

  // Lembrete de check-in leve (lazy): só ativa scheduler quando enabled === true
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let stopScheduler = null;
    let cancelled = false;

    const syncScheduler = () => {
      stopScheduler?.();
      stopScheduler = null;
      try {
        const raw = localStorage.getItem('omniprism_checkin_reminder_v1');
        if (!raw || !raw.includes('"enabled":true')) return;
      } catch {
        return;
      }
      import('./lib/checkInReminder.js')
        .then((mod) => {
          if (!cancelled) {
            stopScheduler = mod.startCheckInReminderScheduler({
              getItems: () => itemsRef.current,
              getDailyLogs: () => dailyLogsRef.current,
            });
          }
        })
        .catch(() => {});
    };

    syncScheduler();
    window.addEventListener('omniprism:checkin-reminder-changed', syncScheduler);
    return () => {
      cancelled = true;
      stopScheduler?.();
      window.removeEventListener('omniprism:checkin-reminder-changed', syncScheduler);
    };
  }, []);
  const realtimeUnsubRef = useRef(null);
  const cloudApplyingRemoteRef = useRef(false);
  const lastPushedMapRef = useRef(new Map());
  const initialSyncDoneForUserRef = useRef(null);
  const syncRetryTimerRef = useRef(null);
  const lastFocusSyncAtRef = useRef(0);
  const pullTouchStartYRef = useRef(null);
  const cloudSyncStateRef = useRef(cloudSyncState);
  cloudSyncStateRef.current = cloudSyncState;

  const scheduleCloudRetryRef = useRef(null);

  const realtimeAttachGenRef = useRef(0);

  const attachRealtimeForUser = useCallback(
    (userId) => {
      realtimeAttachGenRef.current += 1;
      const gen = realtimeAttachGenRef.current;
      if (realtimeUnsubRef.current) {
        realtimeUnsubRef.current();
        realtimeUnsubRef.current = null;
      }
      if (!userId) return;
      loadOmniSyncMod()
        .then((syncMod) => {
          if (gen !== realtimeAttachGenRef.current) return;
          realtimeUnsubRef.current = syncMod.subscribeToCatalogRealtime({
            userId,
            getCurrentWorks: () => itemsRef.current,
            onRemoteWorksMerged: (mergedWorks) => {
              const nextMap = new Map();
              mergedWorks.forEach((w) => {
                if (w?.id) nextMap.set(String(w.id), w.updatedAt || '');
              });
              lastPushedMapRef.current = nextMap;
              cloudApplyingRemoteRef.current = true;
              replaceWorkspaceData({ items: mergedWorks });
              setCloudSyncState((prev) => ({
                ...prev,
                lastSyncAt: new Date().toISOString(),
                pendingCount: syncMod.getPendingSyncCount(),
                tombstoneMode: syncMod.getTombstoneSyncMode(),
                error: null,
              }));
            },
          });
        })
        .catch(() => {});
    },
    [replaceWorkspaceData]
  );

  const runCloudSyncNow = useCallback(
    async ({ localWorksOverride = null, silent = true } = {}) => {
      const [syncMod, sbMod] = await Promise.all([
        loadOmniSyncMod(),
        loadSupabaseClientMod(),
      ]);
      const cfg = sbMod.getSupabaseConfig();
      const offlineNow =
        typeof navigator !== 'undefined' && navigator.onLine === false;

      if (!cfg.isConfigured) {
        setCloudSyncState((prev) => ({
          ...prev,
          configured: false,
          syncing: false,
          offline: offlineNow,
          pendingCount: syncMod.getPendingSyncCount(),
        }));
        return { ok: false, unconfigured: true };
      }

      if (offlineNow) {
        setCloudSyncState((prev) => ({
          ...prev,
          configured: true,
          syncing: false,
          offline: true,
          pendingCount: syncMod.getPendingSyncCount(),
        }));
        return { ok: false, offline: true };
      }

      if (syncRetryTimerRef.current) {
        clearTimeout(syncRetryTimerRef.current);
        syncRetryTimerRef.current = null;
      }

      setCloudSyncState((prev) => ({
        ...prev,
        configured: true,
        syncing: true,
        offline: false,
        error: null,
      }));

      const res = await syncMod.syncCatalogWithSupabase({
        localWorksOverride: localWorksOverride ?? itemsRef.current,
      });

      if (res.ok) {
        if (res.user?.id) {
          initialSyncDoneForUserRef.current = res.user.id;
        }
        const nextMap = new Map();
        (res.works || []).forEach((w) => {
          if (w?.id) nextMap.set(String(w.id), w.updatedAt || '');
        });
        lastPushedMapRef.current = nextMap;
        cloudApplyingRemoteRef.current = true;
        replaceWorkspaceData({ items: res.works || [] });
        setCloudSyncState((prev) => ({
          ...prev,
          configured: true,
          authenticated: true,
          user: res.user || null,
          syncing: false,
          offline: false,
          sessionExpired: false,
          lastSyncAt: res.syncedAt,
          pendingCount: syncMod.getPendingSyncCount(),
          tombstoneMode: res.tombstoneMode || syncMod.getTombstoneSyncMode(),
          firstSyncPreview: null,
          error: null,
        }));
        if (!silent) {
          showToast({
            message: `Catálogo sincronizado com a nuvem (${(res.works || []).length} obras).`,
            type: 'success',
          });
        }
        return res;
      }

      if (res.error) {
        recordLocalError(res.error, { source: 'cloud-sync' });
      }

      const nextPending = syncMod.getPendingSyncCount();
      const sessionExpired = Boolean(res.sessionExpired);
      setCloudSyncState((prev) => ({
        ...prev,
        configured: true,
        syncing: false,
        offline: Boolean(res.offline),
        authenticated: res.unauthenticated || sessionExpired ? false : prev.authenticated,
        user: res.unauthenticated || sessionExpired ? null : prev.user,
        sessionExpired,
        pendingCount: nextPending,
        tombstoneMode: syncMod.getTombstoneSyncMode(),
        error:
          res.offline || res.unconfigured
            ? null
            : res.error ||
              (sessionExpired
                ? 'Sua sessão expirou. Entre novamente para retomar a sincronização — seus dados locais estão seguros.'
                : null),
      }));

      if (!silent && res.error) {
        showToast({ message: res.error, type: 'error' });
      }

      if (!res.offline && !res.unauthenticated && !sessionExpired && !res.unconfigured) {
        scheduleCloudRetryRef.current?.();
      }
      return res;
    },
    [replaceWorkspaceData, showToast]
  );

  scheduleCloudRetryRef.current = () => {
    if (syncRetryTimerRef.current) return;
    loadOmniSyncMod()
      .then((syncMod) => {
        if (syncRetryTimerRef.current) return;
        const queue = syncMod.readSyncQueue();
        const delayMs = syncMod.computeRetryBackoffMs(Math.max(0, queue.retryCount - 1));
        syncRetryTimerRef.current = setTimeout(() => {
          syncRetryTimerRef.current = null;
          if (
            cloudSyncStateRef.current.authenticated &&
            !cloudSyncStateRef.current.offline &&
            !cloudSyncStateRef.current.firstSyncPreview
          ) {
            runCloudSyncNow({ localWorksOverride: itemsRef.current, silent: true }).catch((err) => {
              recordLocalError(err, { source: 'cloud-sync-retry' });
            });
          }
        }, delayMs);
      })
      .catch(() => {});
  };

  // Auto-configuração pública do Supabase via `/api/config` fora do caminho crítico de boot
  useEffect(() => {
    if (migrationState.locked) return undefined;
    let active = true;
    const cancelIdle = scheduleIdleTask(
      () => {
        Promise.all([loadSupabaseClientMod(), loadOmniSyncMod()])
          .then(async ([sbMod, syncMod]) => {
            if (!active) return;
            const syncMeta = syncMod.readSyncMeta();
            const syncQueue = syncMod.readSyncQueue();
            const initialCfg = sbMod.getSupabaseConfig();
            setCloudSyncState((prev) => ({
              ...prev,
              configured: initialCfg.isConfigured,
              lastSyncAt: syncMeta.lastSyncAt,
              pendingCount: syncMod.getPendingSyncCount(),
              tombstoneMode: syncMeta.tombstoneMode || syncMod.getTombstoneSyncMode(),
              preSyncSnapshotId: syncMeta.lastPreSyncSnapshotId || null,
              error: prev.error || syncQueue.lastError || null,
            }));

            const res = await sbMod.hydrateSupabaseConfigFromServer();
            if (!active) return;
            const cfg = sbMod.getSupabaseConfig();
            setCloudSyncState((prev) => ({
              ...prev,
              configured: cfg.isConfigured,
            }));
            if (res?.changed || cfg.isConfigured) {
              setCloudConfigVersion((v) => v + 1);
            }
          })
          .catch((err) => {
            recordLocalError(err, { source: 'cloud-config' });
          });
      },
      { timeout: 1000, fallbackDelayMs: 60 }
    );
    return () => {
      active = false;
      cancelIdle();
    };
  }, [migrationState.locked]);

  useEffect(() => {
    if (migrationState.locked) return undefined;
    let active = true;
    let unsubAuth = () => {};

    const setupCloudListeners = async () => {
      const [syncMod, sbMod] = await Promise.all([
        loadOmniSyncMod(),
        loadSupabaseClientMod(),
      ]);
      if (!active) return;

      const triggerSafeBootSync = async (userId) => {
        if (!userId || !active) return;
        const offlineNow =
          typeof navigator !== 'undefined' && navigator.onLine === false;
        if (offlineNow) return;

        const meta = syncMod.readSyncMeta();
        const isFirstDeviceLink = meta.lastUserId !== userId || !meta.initialPushDone;
        if (isFirstDeviceLink && itemsRef.current.length > 0) {
          const preview = await syncMod.previewCloudSyncWithSupabase({
            localWorksOverride: itemsRef.current,
          });
          if (!active) return;
          if (preview.ok && preview.needsConfirmation) {
            setCloudSyncState((prev) => ({
              ...prev,
              firstSyncPreview: preview,
              syncing: false,
            }));
            return;
          }
        }

        if (initialSyncDoneForUserRef.current !== userId) {
          const syncRes = await runCloudSyncNow({
            localWorksOverride: itemsRef.current,
            silent: true,
          });
          if (!active) return;
          if (syncRes?.ok) {
            initialSyncDoneForUserRef.current = userId;
          }
        }
      };

      const bootstrapCloudAuth = async () => {
        const cfg = sbMod.getSupabaseConfig();
        const offlineNow =
          typeof navigator !== 'undefined' && navigator.onLine === false;

        if (!cfg.isConfigured) {
          if (active) {
            setCloudSyncState((prev) => ({
              ...prev,
              configured: false,
              authenticated: false,
              user: null,
              offline: offlineNow,
              pendingCount: syncMod.getPendingSyncCount(),
            }));
          }
          return;
        }

        const sessionRes = await syncMod.getActiveSupabaseSession();
        if (!active) return;

        const user = sessionRes.user || null;
        const syncMeta = syncMod.readSyncMeta();
        const expiredFlag = Boolean(
          sessionRes.sessionExpired ||
            (!user && !offlineNow && syncMeta.lastUserId && sessionRes.error)
        );

        setCloudSyncState((prev) => ({
          ...prev,
          configured: true,
          authenticated: Boolean(user),
          user,
          offline: offlineNow,
          sessionExpired: expiredFlag,
          pendingCount: syncMod.getPendingSyncCount(),
          error: expiredFlag
            ? sessionRes.error ||
              'Sua sessão expirou. Entre novamente para retomar a sincronização — seus dados locais estão seguros.'
            : prev.error,
        }));

        if (user?.id) {
          attachRealtimeForUser(user.id);
          triggerSafeBootSync(user.id).catch((err) => {
            recordLocalError(err, { source: 'cloud-boot-sync' });
          });
        }
      };

      bootstrapCloudAuth();

      unsubAuth = syncMod.subscribeToAuthChanges((event, session) => {
        if (!active) return;
        const user = session?.user || null;
        const offlineNow =
          typeof navigator !== 'undefined' && navigator.onLine === false;

        if (!user && offlineNow && cloudSyncStateRef.current.authenticated) {
          setCloudSyncState((prev) => ({ ...prev, offline: true }));
          return;
        }

        setCloudSyncState((prev) => ({
          ...prev,
          configured: sbMod.getSupabaseConfig().isConfigured,
          authenticated: Boolean(user),
          user,
          sessionExpired:
            !user && event === 'TOKEN_REFRESHED'
              ? true
              : Boolean(user)
                ? false
                : prev.sessionExpired,
        }));

        if (user?.id) {
          attachRealtimeForUser(user.id);
          if (initialSyncDoneForUserRef.current !== user.id) {
            triggerSafeBootSync(user.id).catch((err) => {
              recordLocalError(err, { source: 'cloud-auth-sync' });
            });
          }
        } else {
          initialSyncDoneForUserRef.current = null;
          if (realtimeUnsubRef.current) {
            realtimeUnsubRef.current();
            realtimeUnsubRef.current = null;
          }
        }
      });
    };

    const cancelCloudInit = scheduleIdleTask(
      () => {
        setupCloudListeners().catch((err) => {
          recordLocalError(err, { source: 'cloud-init' });
        });
      },
      { timeout: 1000, fallbackDelayMs: 60 }
    );

    const onOnline = () => {
      setCloudSyncState((prev) => ({ ...prev, offline: false }));
      loadSupabaseClientMod()
        .then((sbMod) => sbMod.hydrateSupabaseConfigFromServer())
        .then((res) => {
          if (res?.changed) setCloudConfigVersion((v) => v + 1);
        })
        .catch(() => {});
      if (cloudSyncStateRef.current.authenticated && !cloudSyncStateRef.current.firstSyncPreview) {
        runCloudSyncNow({ localWorksOverride: itemsRef.current, silent: true }).catch((err) => {
          recordLocalError(err, { source: 'cloud-online-sync' });
        });
      }
    };
    const onOffline = () => {
      loadOmniSyncMod()
        .then((syncMod) => {
          setCloudSyncState((prev) => ({
            ...prev,
            offline: true,
            syncing: false,
            pendingCount: syncMod.getPendingSyncCount(),
          }));
        })
        .catch(() => {
          setCloudSyncState((prev) => ({ ...prev, offline: true, syncing: false }));
        });
    };

    const onFocusOrVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!cloudSyncStateRef.current.authenticated || cloudSyncStateRef.current.offline) return;
      if (cloudSyncStateRef.current.firstSyncPreview || cloudSyncStateRef.current.syncing) return;
      const now = Date.now();
      if (now - lastFocusSyncAtRef.current < 20_000) return;
      lastFocusSyncAtRef.current = now;
      runCloudSyncNow({ localWorksOverride: itemsRef.current, silent: true }).catch((err) => {
        recordLocalError(err, { source: 'cloud-focus-sync' });
      });
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      window.addEventListener('focus', onFocusOrVisible);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onFocusOrVisible);
    }

    return () => {
      active = false;
      cancelCloudInit();
      unsubAuth();
      if (syncRetryTimerRef.current) {
        clearTimeout(syncRetryTimerRef.current);
        syncRetryTimerRef.current = null;
      }
      if (realtimeUnsubRef.current) {
        realtimeUnsubRef.current();
        realtimeUnsubRef.current = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        window.removeEventListener('focus', onFocusOrVisible);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onFocusOrVisible);
      }
    };
  }, [migrationState.locked, cloudConfigVersion, attachRealtimeForUser, runCloudSyncNow]);

  useEffect(() => {
    if (migrationState.locked) {
      return undefined;
    }

    if (cloudApplyingRemoteRef.current) {
      cloudApplyingRemoteRef.current = false;
      return undefined;
    }

    if (!cloudSyncState.authenticated || cloudSyncState.firstSyncPreview) {
      return undefined;
    }

    const changedWorks = items.filter((w) => {
      if (!w?.id) return false;
      return lastPushedMapRef.current.get(String(w.id)) !== (w.updatedAt || '');
    });

    if (changedWorks.length === 0) return undefined;

    let cancelled = false;
    let timer = null;

    loadOmniSyncMod()
      .then((syncMod) => {
        if (cancelled) return;
        // Enfileira imediatamente para sobreviver a offline ou fechamento da aba antes do debounce
        syncMod.enqueuePendingWorkUpserts(changedWorks.map((w) => w.id));
        setCloudSyncState((prev) => ({
          ...prev,
          pendingCount: syncMod.getPendingSyncCount(),
        }));

        if (cloudSyncState.offline) return;

        timer = setTimeout(() => {
          syncMod
            .pushWorksToCloud(changedWorks)
            .then((res) => {
              if (res?.ok) {
                changedWorks.forEach((w) => {
                  lastPushedMapRef.current.set(String(w.id), w.updatedAt || '');
                });
                setCloudSyncState((prev) => ({
                  ...prev,
                  lastSyncAt: new Date().toISOString(),
                  pendingCount: syncMod.getPendingSyncCount(),
                  tombstoneMode: res.tombstoneMode || prev.tombstoneMode,
                  error: null,
                }));
              } else if (res && !res.skipped) {
                if (Array.isArray(res.succeededWorkIds) && res.succeededWorkIds.length > 0) {
                  const okSet = new Set(res.succeededWorkIds.map(String));
                  changedWorks.forEach((w) => {
                    if (okSet.has(String(w.id))) {
                      lastPushedMapRef.current.set(String(w.id), w.updatedAt || '');
                    }
                  });
                }
                if (res.error) recordLocalError(res.error, { source: 'cloud-push' });
                setCloudSyncState((prev) => ({
                  ...prev,
                  offline: Boolean(res.offline),
                  sessionExpired: Boolean(res.sessionExpired),
                  authenticated: res.sessionExpired ? false : prev.authenticated,
                  user: res.sessionExpired ? null : prev.user,
                  pendingCount: syncMod.getPendingSyncCount(),
                  error: res.error || prev.error,
                }));
                if (!res.offline && !res.sessionExpired && !res.unauthenticated) {
                  scheduleCloudRetryRef.current?.();
                }
              }
            })
            .catch((err) => {
              const msg = err?.message || 'Falha inesperada ao enviar alterações para a nuvem.';
              recordLocalError(msg, { source: 'cloud-push' });
              setCloudSyncState((prev) => ({
                ...prev,
                pendingCount: syncMod.getPendingSyncCount(),
                error: msg,
              }));
              scheduleCloudRetryRef.current?.();
            });
        }, 650);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [
    items,
    migrationState.locked,
    cloudSyncState.authenticated,
    cloudSyncState.offline,
    cloudSyncState.firstSyncPreview,
  ]);

  const createPreSyncAutoSnapshot = useCallback(async () => {
    try {
      const currentEvals = await getAllEpisodeEvaluations().catch(() => []);
      const snapRes = await saveAutoSnapshot(
        {
          items: itemsRef.current,
          profile,
          posts,
          streak: streakData,
          readingSessions,
          collections,
          episodeEvaluations: currentEvals,
        },
        {
          reason: 'pre-cloud-first-sync',
          label: 'Snapshot automático antes da 1ª sincronização na nuvem',
          force: true,
        }
      );
      const snapId = snapRes?.snapshot?.id || null;
      if (snapId) {
        const syncMod = await loadOmniSyncMod();
        syncMod.writeSyncMeta({ lastPreSyncSnapshotId: snapId });
        setCloudSyncState((prev) => ({ ...prev, preSyncSnapshotId: snapId }));
      }
      return snapId;
    } catch (err) {
      recordLocalError(err, { source: 'cloud-presync-snapshot' });
      return null;
    }
  }, [profile, posts, streakData, readingSessions, collections]);

  const handleCloudSignIn = useCallback(
    async ({ email, password }) => {
      const syncMod = await loadOmniSyncMod();
      const authRes = await syncMod.signInWithEmailPassword({ email, password });
      if (!authRes.ok) {
        return authRes;
      }
      const user = authRes.user;
      if (user?.id) {
        attachRealtimeForUser(user.id);
      }
      setCloudSyncState((prev) => ({
        ...prev,
        configured: true,
        authenticated: Boolean(user),
        user,
        sessionExpired: false,
        error: null,
      }));

      const meta = syncMod.readSyncMeta();
      const isFirstDeviceLink = !user?.id || meta.lastUserId !== user.id || !meta.initialPushDone;

      if (isFirstDeviceLink && itemsRef.current.length > 0) {
        const preview = await syncMod.previewCloudSyncWithSupabase({
          localWorksOverride: itemsRef.current,
        });
        if (preview.ok && preview.needsConfirmation) {
          setCloudSyncState((prev) => ({
            ...prev,
            firstSyncPreview: preview,
            syncing: false,
          }));
          return { ok: true, user, awaitingConfirmation: true };
        }
        // 1º aparelho com nuvem vazia: ainda assim cria snapshot automático antes do 1º push
        await createPreSyncAutoSnapshot();
      }

      const syncRes = await runCloudSyncNow({
        localWorksOverride: itemsRef.current,
        silent: false,
      });
      if (syncRes?.ok && user?.id) {
        initialSyncDoneForUserRef.current = user.id;
      }
      return { ok: true, user };
    },
    [attachRealtimeForUser, createPreSyncAutoSnapshot, runCloudSyncNow]
  );

  const handleConfirmFirstSync = useCallback(async () => {
    await createPreSyncAutoSnapshot();
    const res = await runCloudSyncNow({
      localWorksOverride: itemsRef.current,
      silent: false,
    });
    if (res?.ok && res.user?.id) {
      initialSyncDoneForUserRef.current = res.user.id;
    }
    return res;
  }, [createPreSyncAutoSnapshot, runCloudSyncNow]);

  const handleCancelFirstSync = useCallback(() => {
    setCloudSyncState((prev) => ({
      ...prev,
      firstSyncPreview: null,
    }));
    showToast({
      message: 'Mesclagem adiada. Seus dados continuam intactos neste aparelho.',
      type: 'info',
    });
  }, [showToast]);

  const handleCloudSignOut = useCallback(async () => {
    initialSyncDoneForUserRef.current = null;
    if (syncRetryTimerRef.current) {
      clearTimeout(syncRetryTimerRef.current);
      syncRetryTimerRef.current = null;
    }
    if (realtimeUnsubRef.current) {
      realtimeUnsubRef.current();
      realtimeUnsubRef.current = null;
    }
    const syncMod = await loadOmniSyncMod();
    await syncMod.signOutFromCloud();
    lastPushedMapRef.current.clear();
    setCloudSyncState((prev) => ({
      ...prev,
      authenticated: false,
      user: null,
      syncing: false,
      sessionExpired: false,
      firstSyncPreview: null,
      error: null,
    }));
    showToast({
      message: 'Conta desconectada. Seus dados continuam salvos localmente.',
      type: 'info',
    });
  }, [showToast]);

  const handleCloudConfigChanged = useCallback(async () => {
    const sbMod = await loadSupabaseClientMod();
    const cfg = sbMod.getSupabaseConfig();
    setCloudSyncState((prev) => ({
      ...prev,
      configured: cfg.isConfigured,
    }));
    // Re-anexa listener onAuthStateChange com o novo cliente Supabase
    setCloudConfigVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    let active = true;
    bootstrapBackend(bootSnapshotRef.current)
      .then((res) => {
        if (!active) return;
        setBackendSession({
          mode: res.mode,
          authenticated: Boolean(res.authenticated),
          user: res.user || null,
          profile: res.profile || null,
        });
        if (res.mode === 'supabase' && res.profile) {
          restoreSocialBackup({ profile: res.profile });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setBackendReady(true);
      });
    return () => {
      active = false;
    };
  }, [restoreSocialBackup]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onSwUpdate = () => {
      setPwaUpdateAvailable(true);
      showToast({
        message: 'Nova versão disponível — Atualizar',
        type: 'info',
        duration: 0,
        action: {
          label: 'Atualizar',
          onClick: () => {
            window.__codiceApplySwUpdate?.();
          },
        },
      });
    };
    window.addEventListener('codice:pwa-update-available', onSwUpdate);
    return () => window.removeEventListener('codice:pwa-update-available', onSwUpdate);
  }, [showToast]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      setPrivateStorageMode(true);
      return;
    }
    try {
      const probe = window.indexedDB.open('cine_codice_probe_v1', 1);
      probe.onerror = () => setPrivateStorageMode(true);
      probe.onsuccess = () => {
        try {
          probe.result?.close?.();
        } catch {
          // Ignora
        }
      };
    } catch {
      setPrivateStorageMode(true);
    }
  }, []);

  useEffect(() => {
    if (migrationState.status !== 'pending') return undefined;
    let active = true;

    const runMigration = async () => {
      if (!bootMigrationPromiseRef.current) {
        bootMigrationPromiseRef.current = (async () => {
          const probe = readRawWorkspaceSnapshotForMigration();
          if (!probe.hasExistingUserData || !probe.rawWorkspace) {
            return { status: 'up-to-date', workspace: null };
          }
          const episodeEvaluations = await getAllEpisodeEvaluations().catch(() => []);
          const rawWorkspace = {
            ...probe.rawWorkspace,
            streak: streakData,
            readingSessions,
            collections,
            episodeEvaluations,
          };

          return executeAtomicWorkspaceMigration({
            rawWorkspace,
            storedMigrationVersion: probe.storedMigrationVersion,
            saveSnapshotFn: saveAutoSnapshot,
            verifySnapshotFn: verifyAutoSnapshotIntegrity,
            commitFn: async (migrated) => {
              if (typeof localStorage === 'undefined') return;
              const prevStorage = localStorage.getItem(domainConfig.storageKey);
              const prevProfile = localStorage.getItem(domainConfig.profileStorageKey);
              const prevDb = localStorage.getItem(CODICE_DB_STORAGE_KEY);
              const prevVersion = localStorage.getItem(MIGRATION_VERSION_KEY);

              try {
                localStorage.setItem(
                  domainConfig.storageKey,
                  JSON.stringify(migrated.items)
                );
                if (migrated.profile) {
                  localStorage.setItem(
                    domainConfig.profileStorageKey,
                    JSON.stringify(migrated.profile)
                  );
                }
                const db = buildCodiceDatabase({
                  items: migrated.items,
                  profile: migrated.profile || null,
                  posts: migrated.posts || [],
                  streak: migrated.streak || null,
                  readingSessions: migrated.readingSessions || [],
                  collections: migrated.collections || [],
                  episodeEvaluations: migrated.episodeEvaluations || [],
                });
                localStorage.setItem(CODICE_DB_STORAGE_KEY, JSON.stringify(db));
                localStorage.setItem(
                  MIGRATION_VERSION_KEY,
                  String(CURRENT_MIGRATION_VERSION)
                );
              } catch (err) {
                const restoreKey = (k, prevVal) => {
                  if (prevVal === null) localStorage.removeItem(k);
                  else localStorage.setItem(k, prevVal);
                };
                try {
                  restoreKey(domainConfig.storageKey, prevStorage);
                  restoreKey(domainConfig.profileStorageKey, prevProfile);
                  restoreKey(CODICE_DB_STORAGE_KEY, prevDb);
                  restoreKey(MIGRATION_VERSION_KEY, prevVersion);
                } catch {
                  // Silencioso
                }
                throw err;
              }
            },
          });
        })();
      }

      const result = await bootMigrationPromiseRef.current;
      if (!active) return;

      if (result.status === 'migrated' || result.status === 'up-to-date') {
        if (result.workspace?.items) {
          replaceWorkspaceData({ items: result.workspace.items });
        }
        if (result.workspace?.profile) {
          restoreSocialBackup({ profile: result.workspace.profile });
        }
        setMigrationState({
          locked: false,
          warning: null,
          status: result.status,
        });
      } else {
        setMigrationState({
          locked: true,
          warning:
            result.warning ||
            'Não foi possível validar o snapshot antes da migração. Seus dados antigos permanecem intactos.',
          status: 'aborted',
        });
      }
    };

    runMigration();
    return () => {
      active = false;
    };
  }, [
    migrationState.status,
    streakData,
    readingSessions,
    collections,
    replaceWorkspaceData,
    restoreSocialBackup,
  ]);

  useEffect(() => {
    if (!backendReady || migrationState.locked) return undefined;
    const timer = setTimeout(() => {
      syncActiveWorkspaceToBackend({
        profile,
        items,
        posts,
        streak: streakData,
        readingSessions,
      }).catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [
    backendReady,
    migrationState.locked,
    profile,
    items,
    posts,
    streakData,
    readingSessions,
  ]);

  const handleUpdateProfileWithSync = useCallback(
    (updates, toastMessage = 'Perfil atualizado') => {
      updateProfile(updates);
      const mergedProfile = { ...profile, ...updates };
      updateActiveProfileInBackend(mergedProfile)
        .then((synced) => {
          if (synced) {
            setBackendSession((prev) => ({ ...prev, profile: synced }));
          }
        })
        .catch(() => {});
      if (toastMessage) {
        showToast({ message: toastMessage, type: 'success' });
      }
    },
    [profile, updateProfile, showToast]
  );

  const handleAuthSuccess = useCallback(
    (result) => {
      if (!result) return;
      setBackendSession({
        mode: result.mode || getBackendMode(),
        authenticated: Boolean(result.user),
        user: result.user || null,
        profile: result.profile || null,
      });

      if (result.profile && result.workspace) {
        replaceWorkspaceData({
          items: result.workspace.items || [],
          readingSessions: result.workspace.readingSessions || [],
        });
        restoreSocialBackup({
          profile: result.profile,
          posts: result.workspace.posts || [],
        });
        restoreStreakBackup(
          result.workspace.streak || { count: 0, lastDate: null, history: [] }
        );
        showToast({
          message:
            result.mode === 'supabase'
              ? `Conectado como ${result.profile.handle}`
              : `Perfil ativo: ${result.profile.handle}`,
          type: 'success',
        });
      } else if (result.authenticated === false) {
        showToast({ message: 'Sessão encerrada', type: 'info' });
      }
    },
    [replaceWorkspaceData, restoreSocialBackup, restoreStreakBackup, showToast]
  );

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedItemId) ?? null,
    [items, selectedItemId]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let gChordUntil = 0;
    const handleGlobalKeys = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
        if (!featureFlags.commandPalette) return;
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }

      if (paletteOpen || importCatalogOpen || backupModalOpen) {
        return;
      }

      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
        return;
      }

      if (e.key === '?' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      const lowerKey = String(e.key || '').toLowerCase();
      const now = Date.now();
      if (gChordUntil > now) {
        gChordUntil = 0;
        if (lowerKey === 'h') {
          e.preventDefault();
          setActiveTab('home');
          return;
        }
        if (lowerKey === 'a') {
          e.preventDefault();
          setActiveTab('list');
          return;
        }
        if (lowerKey === 'm') {
          e.preventDefault();
          setActiveTab('stats');
          return;
        }
      }

      if (lowerKey === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        gChordUntil = now + 900;
        return;
      }

      if (e.key === '/' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (featureFlags.commandPalette) {
          setPaletteOpen(true);
          return;
        }
        setActiveTab('list');
        requestAnimationFrame(() => {
          document.querySelector('input[aria-label="Buscar obras no catálogo"]')?.focus();
        });
        return;
      }

      if (lowerKey === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && !shortcutsOpen) {
        e.preventDefault();
        setActiveTab('add');
      }
    };
    window.addEventListener('keydown', handleGlobalKeys);
    return () => window.removeEventListener('keydown', handleGlobalKeys);
  }, [paletteOpen, importCatalogOpen, backupModalOpen, shortcutsOpen, featureFlags.commandPalette]);

  const handleAddItem = (newItem, meta = {}) => {
    const itemId = String(newItem?.id || createUuid());
    const itemWithId = { ...newItem, id: itemId };
    addItem(itemWithId);
    const itemDomain = inferDomainFromWork(itemWithId);
    const completedLabel = getStatusLabelForDomain('completed', itemDomain);
    const targetStatusLabel = getStatusLabelForDomain(
      itemWithId.status || 'queued',
      itemDomain
    );
    showToast({
      message: meta?.quickCapture
        ? `"${itemWithId.title}" salva em ${targetStatusLabel}`
        : newItem?.status === 'completed'
          ? `Obra catalogada como ${completedLabel}`
          : 'Obra salva no catálogo',
      type: 'success',
      duration: meta?.quickCapture ? 6500 : 3200,
      secondaryAction:
        typeof meta?.onCompleteFicha === 'function'
          ? {
              label: 'Completar ficha',
              onClick: () => meta.onCompleteFicha(itemWithId),
            }
          : null,
      action: {
        label: 'Desfazer',
        onClick: () => {
          handleBatchRemoveWithCloud([itemId]);
          showToast({ message: 'Adição desfeita', type: 'info' });
        },
      },
    });

    if (itemWithId.coverUrl) {
      loadOmniSyncMod()
        .then((syncMod) => syncMod.cacheCoverImageToSupabaseStorage(itemWithId))
        .then((cacheRes) => {
          if (cacheRes?.ok && cacheRes.url) {
            updateItem(itemId, {
              coverUrl: cacheRes.url,
              coverSources: Array.from(
                new Set(
                  [
                    cacheRes.url,
                    ...(Array.isArray(itemWithId.coverSources)
                      ? itemWithId.coverSources
                      : []),
                    itemWithId.coverUrl,
                  ].filter(Boolean)
                )
              ),
            });
          }
        })
        .catch(() => {});
    }

    return { ok: true, id: itemId, item: itemWithId, toastHandled: true };
  };

  const handleUpdateItem = (id, updates) => {
    const prev = items.find((entry) => entry.id === id);
    updateItem(id, updates);
    if (updates?.status === 'completed' && prev?.status !== 'completed') {
      const doneLabel = getStatusLabelForDomain(
        'completed',
        inferDomainFromWork(prev || updates)
      );
      showToast({
        message: `Status atualizado para ${doneLabel}`,
        type: 'success',
      });
    }
  };

  const handleBatchRemoveWithCloud = useCallback(
    (ids = []) => {
      const snap = batchRemoveItems(ids);
      if (Array.isArray(ids) && ids.length > 0) {
        loadOmniSyncMod()
          .then((syncMod) =>
            syncMod.deleteWorksFromCloud(ids).then((res) => ({ res, syncMod }))
          )
          .then(({ res, syncMod }) => {
            setCloudSyncState((prev) => ({
              ...prev,
              pendingCount: syncMod.getPendingSyncCount(),
              tombstoneMode: res?.tombstoneMode || prev.tombstoneMode,
              error: res?.ok || res?.offline ? prev.error : res?.error || prev.error,
            }));
            if (res && !res.ok && !res.offline && !res.unauthenticated) {
              if (res.error) recordLocalError(res.error, { source: 'cloud-delete' });
              scheduleCloudRetryRef.current?.();
            }
          })
          .catch((err) => {
            const msg = err?.message || 'Falha ao enviar exclusão para a nuvem.';
            recordLocalError(msg, { source: 'cloud-delete' });
            loadOmniSyncMod()
              .then((syncMod) => {
                setCloudSyncState((prev) => ({
                  ...prev,
                  pendingCount: syncMod.getPendingSyncCount(),
                  error: msg,
                }));
              })
              .catch(() => {
                setCloudSyncState((prev) => ({ ...prev, error: msg }));
              });
            scheduleCloudRetryRef.current?.();
          });
      }
      return snap;
    },
    [batchRemoveItems]
  );

  const handleRestoreRemovedWithCloud = useCallback(
    (snap) => {
      restoreRemovedItems(snap);
      const nowIso = new Date().toISOString();
      const restoredWorks = (snap?.removedItems || []).map((w) => ({
        ...w,
        updatedAt: nowIso,
        updated_at: nowIso,
      }));
      if (restoredWorks.length > 0) {
        loadOmniSyncMod()
          .then((syncMod) => {
            restoredWorks.forEach((w) => {
              if (w?.id) syncMod.cancelPendingCloudDelete(w.id);
            });
            return syncMod.pushWorksToCloud(restoredWorks).then((res) => ({ res, syncMod }));
          })
          .then(({ res, syncMod }) => {
            setCloudSyncState((prev) => ({
              ...prev,
              pendingCount: syncMod.getPendingSyncCount(),
              error: res?.ok ? null : res?.error || prev.error,
            }));
            if (res && !res.ok && !res.offline && !res.skipped) {
              if (res.error) recordLocalError(res.error, { source: 'cloud-restore-push' });
              scheduleCloudRetryRef.current?.();
            }
          })
          .catch((err) => {
            const msg = err?.message || 'Falha ao reenviar obra restaurada para a nuvem.';
            recordLocalError(msg, { source: 'cloud-restore-push' });
            loadOmniSyncMod()
              .then((syncMod) => {
                setCloudSyncState((prev) => ({
                  ...prev,
                  pendingCount: syncMod.getPendingSyncCount(),
                  error: msg,
                }));
              })
              .catch(() => {
                setCloudSyncState((prev) => ({ ...prev, error: msg }));
              });
          });
      }
    },
    [restoreRemovedItems]
  );

  const handleRemoveItem = (id) => {
    const snap = handleBatchRemoveWithCloud([id]);
    showToast({
      message: 'Obra removida do catálogo',
      type: 'info',
      duration: 8000,
      action:
        snap?.removedItems?.length > 0
          ? {
              label: 'Desfazer',
              onClick: () => {
                handleRestoreRemovedWithCloud(snap);
                showToast({ message: 'Obra restaurada no catálogo', type: 'success' });
              },
            }
          : undefined,
    });
  };

  const handleOpenJournalComposer = (itemId = null, options = null) => {
    setJournalComposer({
      open: true,
      itemId,
      initialCaption: typeof options?.initialCaption === 'string' ? options.initialCaption : '',
      initialHasSpoiler: Boolean(options?.initialHasSpoiler),
      editingPost: null,
    });
  };

  const handleOpenEditPost = (post) => {
    if (!post?.id) return;
    setJournalComposer({
      open: true,
      itemId: post.workId ?? post.itemId ?? null,
      editingPost: post,
    });
  };

  const handlePublishPost = async (postData, { isEdit = false } = {}) => {
    try {
      const postsMod = await import('./services/profilePostsStorage.js');
      if (isEdit && postData?.id) {
        const updated = await postsMod.updateProfilePost(postData.id, postData);
        updatePost(updated.id, updated);
        showToast({ message: 'Publicação atualizada', type: 'success' });
        return { ok: true, post: updated };
      }
      const created = await postsMod.createProfilePost(postData);
      addPost(created);
      setActiveTab('profile');
      showToast({ message: 'Publicação salva no Perfil', type: 'success' });
      return { ok: true, post: created };
    } catch (err) {
      const msg =
        err?.message || 'Não foi possível salvar a publicação no aparelho.';
      showToast({ message: msg, type: 'error' });
      return { ok: false, error: msg };
    }
  };

  const handleDeleteProfilePost = async (postId) => {
    if (!postId) return;
    try {
      const postsMod = await import('./services/profilePostsStorage.js');
      await postsMod.deleteProfilePost(postId);
      deletePost(postId);
      showToast({ message: 'Publicação excluída', type: 'info' });
    } catch (err) {
      showToast({
        message: err?.message || 'Não foi possível excluir a publicação.',
        type: 'error',
      });
    }
  };

  const handleAddProfilePostComment = async (postId, text) => {
    addPostComment(postId, text);
    try {
      const postsMod = await import('./services/profilePostsStorage.js');
      const updated = await postsMod.addProfilePostComment(postId, text);
      if (updated) updatePost(updated.id, updated);
    } catch {
      // Estado em memória já refletido
    }
  };

  const handleDeleteProfilePostComment = async (postId, commentId) => {
    deletePostComment(postId, commentId);
    try {
      const postsMod = await import('./services/profilePostsStorage.js');
      const updated = await postsMod.deleteProfilePostComment(postId, commentId);
      if (updated) updatePost(updated.id, updated);
    } catch {
      // Estado em memória já refletido
    }
  };

  const handleExportBackup = async () => {
    await exportBackup({ profile, posts, streak: streakData });
    showToast({
      message: 'Backup assinado (.json + SHA-256) exportado',
      type: 'success',
    });
  };

  const handleExportCsv = () => {
    exportCatalogCsv({ profile, posts, streak: streakData });
    showToast({ message: 'Catálogo (.csv) exportado', type: 'success' });
  };

  const handleExportMarkdown = () => {
    exportCatalogMarkdown({ profile, posts, streak: streakData });
    showToast({ message: 'Catálogo Markdown (.md) exportado', type: 'success' });
  };

  const handleImportBackup = async (file) => {
    const result = await importBackup(file);
    if (result.ok) {
      let hydratedPosts = result.posts || [];
      if (Array.isArray(hydratedPosts) && hydratedPosts.length > 0) {
        try {
          const postsMod = await import('./services/profilePostsStorage.js');
          hydratedPosts = await postsMod.hydratePostsFromBackupMetadata(hydratedPosts);
        } catch {
          // Mantém metadados do backup em memória
        }
      }
      restoreSocialBackup({ profile: result.profile, posts: hydratedPosts });
      restoreStreakBackup(result.streak);
      const orphanCount = result.integrity?.orphanCount || 0;
      showToast({
        message:
          orphanCount > 0
            ? `Backup restaurado (${result.count} obras, ${orphanCount} órfão(s) sinalizado(s))`
            : `Backup restaurado (${result.count} obras)`,
        type: 'success',
      });
    } else {
      showToast({ message: result.error, type: 'error' });
    }
    return result;
  };

  const handleCheckPwaUpdate = useCallback(async () => {
    setPwaCheckState('checking');
    const result = await checkForPwaUpdate();
    if (result.updateAvailable) {
      setPwaRemoteVersion(result.remoteInfo?.version || '');
      setPwaUpdateAvailable(true);
      setPwaCheckState('update_available');
      showToast({
        message: result.message || 'Nova versão disponível.',
        type: 'info',
        duration: 6000,
      });
    } else if (result.status === 'error') {
      setPwaCheckState('error');
      showToast({
        message: result.message || 'Não foi possível verificar atualizações agora.',
        type: 'error',
      });
    } else {
      setPwaCheckState('up_to_date');
      showToast({
        message: 'App atualizado',
        type: 'success',
      });
    }
    return result;
  }, [showToast]);

  const handleApplyPwaUpdate = useCallback(async () => {
    setPwaUpdateAvailable(false);
    await applyPwaUpdateSafely();
  }, []);

  const handleApplyRestoreSnapshot = useCallback(
    async (incomingSnapshot, modeArg = 'merge', _previewMeta = null, options = {}) => {
      if (!incomingSnapshot) return;
      const currentEvals = await getAllEpisodeEvaluations().catch(() => []);
      const localDeletedIds = readLocalDeletedIds();
      const restored = await restoreSnapshotWithSafety({
        currentWorkspace: {
          items,
          profile,
          posts,
          streak: streakData,
          readingSessions,
          collections,
          episodeEvaluations: currentEvals,
        },
        incomingSnapshot,
        mode: modeArg,
        deletedIds: localDeletedIds,
        includeDeleted: Boolean(options?.includeDeleted),
        saveSnapshotFn: saveAutoSnapshot,
      });

      if (!restored?.ok || !restored.workspace) return;
      const nextWs = restored.workspace;

      if (restored.mode === 'replace' || options?.includeDeleted) {
        clearLocalDeletedIds((nextWs.items || []).map((w) => w?.id).filter(Boolean));
      }

      replaceWorkspaceData({
        items: nextWs.items || [],
        readingSessions: nextWs.readingSessions || [],
        collections: nextWs.collections || [],
      });
      let restoredPosts = nextWs.posts || [];
      if (Array.isArray(restoredPosts) && restoredPosts.length > 0) {
        try {
          const postsMod = await import('./services/profilePostsStorage.js');
          restoredPosts = await postsMod.hydratePostsFromBackupMetadata(restoredPosts);
        } catch {
          // Mantém metadados do snapshot restaurado
        }
      }
      restoreSocialBackup({
        profile: nextWs.profile,
        posts: restoredPosts,
      });
      restoreStreakBackup(
        nextWs.streak || { count: 0, lastDate: null, history: [] }
      );
      if (
        Array.isArray(nextWs.episodeEvaluations) &&
        nextWs.episodeEvaluations.length > 0
      ) {
        await importEpisodeEvaluations(nextWs.episodeEvaluations).catch(() => {});
      }
      if (
        (Array.isArray(nextWs.bookFiles) && nextWs.bookFiles.length > 0) ||
        (Array.isArray(nextWs.bookReadingSessions) && nextWs.bookReadingSessions.length > 0) ||
        (Array.isArray(nextWs.libraryCollections) && nextWs.libraryCollections.length > 0)
      ) {
        try {
          const storageMod = await import('./services/bookStorage.js');
          if (Array.isArray(nextWs.bookFiles) && nextWs.bookFiles.length > 0) {
            await storageMod.restoreBookFilesFromBackup(nextWs.bookFiles, {
              mode: restored.mode,
            });
          }
          if (Array.isArray(nextWs.bookReadingSessions)) {
            for (const session of nextWs.bookReadingSessions) {
              await storageMod.saveBookReadingSession(session);
            }
          }
          if (Array.isArray(nextWs.libraryCollections) && nextWs.libraryCollections.length > 0) {
            await storageMod.restoreLibraryCollectionsFromBackup(nextWs.libraryCollections, {
              mode: restored.mode,
            });
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('omniprism:library-updated'));
          }
        } catch {
          // Protege restauração principal mesmo em modo privado restrito
        }
      }
      const summaryText = restored.summary?.label ? ` (${restored.summary.label})` : '';
      showToast({
        message:
          restored.mode === 'replace'
            ? `Catálogo substituído com auto-snapshot prévio (${(nextWs.items || []).length} obras).`
            : `Backup mesclado com proteção temporal${summaryText}.`,
        type: 'success',
        duration: 7000,
        action: restored.snapshotSaved
          ? {
              label: 'Restaurar snapshot',
              onClick: () => setBackupModalOpen(true),
            }
          : undefined,
      });
    },
    [
      items,
      profile,
      posts,
      streakData,
      readingSessions,
      collections,
      replaceWorkspaceData,
      restoreSocialBackup,
      restoreStreakBackup,
      showToast,
    ]
  );

  const handleRestorePreSyncSnapshot = useCallback(
    async (snapshotId) => {
      if (!snapshotId) return;
      try {
        const allSnaps = await listAutoSnapshots();
        const target = allSnaps.find((s) => s.id === snapshotId);
        if (!target?.payload) {
          showToast({
            message: 'Snapshot não encontrado neste aparelho.',
            type: 'error',
          });
          return;
        }
        const hydrated = hydrateAppSnapshotFromDatabase(target.payload);
        await handleApplyRestoreSnapshot(hydrated, 'replace', null, { includeDeleted: true });
      } catch (err) {
        recordLocalError(err, { source: 'cloud-restore-snapshot' });
        showToast({
          message: 'Não foi possível restaurar o snapshot agora.',
          type: 'error',
        });
      }
    },
    [handleApplyRestoreSnapshot, showToast]
  );

  const mirrorRecoveryDoneRef = useRef(false);

  // Migração idempotente e verificada dos posts antigos (Base64 -> Blob no IndexedDB `profile_posts`),
  // agendada fora do caminho crítico de primeiro frame via `requestIdleCallback` (com fallback seguro).
  useEffect(() => {
    if (migrationState.locked) return undefined;
    let cancelled = false;

    const cancelIdle = scheduleIdleTask(
      () => {
        import('./services/profilePostsStorage.js')
          .then(async (postsMod) => {
            const migrationRes = await postsMod.migrateLegacyPostsToIndexedDb();
            if (cancelled) return;
            if (!migrationRes?.ok) {
              showToast({
                message:
                  migrationRes?.error ||
                  'Falha ao migrar publicações antigas. Os registros originais foram preservados.',
                type: 'error',
              });
              return;
            }
            const storedPosts = await postsMod.listProfilePosts();
            if (cancelled) return;
            replacePosts(storedPosts);
            setPostsReadyForMirror(true);
          })
          .catch((err) => {
            if (!cancelled) {
              showToast({
                message:
                  err?.message ||
                  'Erro ao carregar publicações locais do IndexedDB.',
                type: 'error',
              });
            }
          });
      },
      { timeout: 1200, fallbackDelayMs: 60 }
    );

    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [migrationState.locked, replacePosts, showToast]);

  useEffect(() => {
    if (migrationState.locked || !postsReadyForMirror) return undefined;
    let cancelled = false;

    const syncLocalMirrors = async () => {
      let episodeEvaluations = await getAllEpisodeEvaluations().catch(() => []);
      if (!mirrorRecoveryDoneRef.current) {
        mirrorRecoveryDoneRef.current = true;
        if (episodeEvaluations.length === 0) {
          const mirror = loadEmergencyMirror();
          if (mirror.ok && Array.isArray(mirror.episodeEvaluations) && mirror.episodeEvaluations.length > 0) {
            await importEpisodeEvaluations(mirror.episodeEvaluations).catch(() => {});
            episodeEvaluations = mirror.episodeEvaluations;
          }
        }
      }
      if (cancelled) return;

      const db = buildCodiceDatabase({
        items,
        profile,
        posts,
        streak: streakData,
        readingSessions,
        collections,
        episodeEvaluations,
      });
      const dbRes = persistCodiceDatabase(db);
      if (!dbRes?.persisted) {
        setSecondaryStorageWarning(
          dbRes?.warning ||
            'Falha ao gravar cópia relacional no localStorage: alterações recentes estão provisórias até liberar espaço ou exportar backup.'
        );
      } else {
        setSecondaryStorageWarning((prev) => (prev ? '' : prev));
      }

      const mirrorOk = saveEmergencyMirror({
        items,
        profile,
        collections,
        streak: streakData,
        readingSessions,
        episodeEvaluations,
      });
      if (!mirrorOk && dbRes?.persisted) {
        setSecondaryStorageWarning(
          'Cota do localStorage atingida ao atualizar o espelho de emergência LZW. Exporte um backup (.json) por segurança.'
        );
      }
    };

    syncLocalMirrors();
    return () => {
      cancelled = true;
    };
  }, [migrationState.locked, postsReadyForMirror, items, profile, posts, streakData, readingSessions, collections]);

  useEffect(() => {
    requestPersistentStorage().catch(() => {});
  }, []);

  useEffect(() => {
    if (migrationState.locked || !items || items.length === 0) return undefined;
    Promise.all([listAutoSnapshots(), getAllEpisodeEvaluations().catch(() => [])])
      .then(([snaps, episodeEvaluations]) => {
        if (!Array.isArray(snaps) || snaps.length === 0) {
          return saveAutoSnapshot(
            {
              items,
              profile,
              posts,
              streak: streakData,
              readingSessions,
              collections,
              episodeEvaluations,
            },
            { reason: 'auto', label: 'Recuperação automática do espelho local' }
          );
        }
        return null;
      })
      .catch(() => {});
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [migrationState.locked]);

  useEffect(() => {
    if (migrationState.locked || !items || items.length === 0) return undefined;
    const timer = setTimeout(async () => {
      const episodeEvaluations = await getAllEpisodeEvaluations().catch(() => []);
      saveAutoSnapshot(
        {
          items,
          profile,
          posts,
          streak: streakData,
          readingSessions,
          collections,
          episodeEvaluations,
        },
        { reason: 'auto', label: 'Auto-snapshot automático' }
      ).catch(() => {});
    }, 8000);
    return () => clearTimeout(timer);
  }, [
    migrationState.locked,
    items,
    profile,
    posts,
    streakData,
    readingSessions,
    collections,
  ]);

  const handleRegisterToday = () => {
    registerToday();
    showToast({ message: 'Constância de sessões registrada hoje', type: 'success' });
  };

  const handleQuickReadingCheckIn = useCallback(
    ({
      workId = null,
      minutes = 0,
      episodes = 0,
      note = '',
      allowCompletion = true,
    } = {}) => {
      const cleanMinutes = Math.max(0, Math.round(Number(minutes) || 0));
      const cleanEpisodes = Math.max(0, Math.round(Number(episodes) || 0));
      const cleanNote = String(note || '').trim();
      if (cleanMinutes <= 0 && cleanEpisodes <= 0 && !cleanNote) return;

      const targetWork = workId ? items.find((entry) => entry.id === workId) : null;

      let prevSnapshot = null;
      if (targetWork) {
        prevSnapshot = {
          status: targetWork.status,
          startDate: targetWork.startDate || null,
          completedDate: targetWork.completedDate || null,
          currentSeason: targetWork.currentSeason ?? 1,
          currentEpisode: targetWork.currentEpisode ?? 0,
          watchedEpisodes: targetWork.watchedEpisodes || {},
          currentSeconds: targetWork.currentSeconds ?? 0,
          totalSeconds: targetWork.totalSeconds ?? null,
          progress: targetWork.progress ?? 0,
          updatedAt: targetWork.updatedAt || targetWork.createdAt || null,
        };

        const episodic = isEpisodicWork(targetWork);
        const updates = {
          updatedAt: new Date().toISOString(),
          ...(targetWork.status === 'queued'
            ? { status: 'playing', startDate: targetWork.startDate || getTodayLocalISO() }
            : {}),
        };

        if (cleanEpisodes > 0 && episodic) {
          const next = advanceEpisodeProgress(targetWork, { addEpisodes: cleanEpisodes });
          updates.currentSeason = next.currentSeason;
          updates.currentEpisode = next.currentEpisode;
          updates.watchedEpisodes = next.watchedEpisodes;
          updates.progress = next.progress;
          if (allowCompletion && targetWork.totalEpisodes > 0 && next.progress >= 100) {
            updates.status = 'completed';
            updates.completedDate = getTodayLocalISO();
          }
        } else if (cleanMinutes > 0 && !episodic) {
          const next = advanceMovieSeconds(targetWork, cleanMinutes);
          updates.currentSeconds = next.currentSeconds;
          if (next.totalSeconds) updates.totalSeconds = next.totalSeconds;
          updates.progress = next.progress;
          if (allowCompletion && next.totalSeconds && next.currentSeconds >= next.totalSeconds) {
            updates.status = 'completed';
            updates.completedDate = getTodayLocalISO();
          }
        }

        updateItem(targetWork.id, updates);

        addReadingSession({
          workId: targetWork.id,
          minutesWatched: cleanMinutes,
          episodesWatched: cleanEpisodes,
          durationSeconds: cleanMinutes * 60,
          notes:
            cleanEpisodes > 0 && !cleanNote
              ? `+${cleanEpisodes} episódio(s)`
              : cleanNote,
        });
        registerToday({ note: cleanNote });
      } else {
        registerToday({
          standalonePages: cleanMinutes,
          standaloneSessions: 1,
          note: cleanNote,
        });
      }

      showToast({
        message:
          cleanEpisodes > 0
            ? `+${cleanEpisodes} ${cleanEpisodes === 1 ? 'episódio registrado' : 'episódios registrados'}`
            : cleanMinutes > 0
              ? `+${cleanMinutes} min registrados hoje`
              : 'Impressão de sessão salva',
        type: 'success',
        duration: 6000,
        action:
          targetWork && prevSnapshot
            ? {
                label: 'Desfazer',
                onClick: () => {
                  updateItem(targetWork.id, prevSnapshot);
                },
              }
            : null,
      });
    },
    [items, updateItem, addReadingSession, registerToday, showToast]
  );

  const handleQuickAdvanceWork = useCallback(
    (work, options = {}) => {
      if (!work?.id) return;
      const { allowCompletion = true, actionType = null } = options || {};

      if (typeof actionType === 'string' && actionType.startsWith('card_')) {
        import('./lib/quickProgress')
          .then(({ computeOneTapCardProgressPatch }) => {
            const plan = computeOneTapCardProgressPatch(work, { allowCompletion });
            if (!plan) return;
            updateItem(work.id, plan.patch);
            registerToday?.();
            showToast({
              message: plan.toastMessage,
              type: 'success',
              duration: 6000,
              action: {
                label: 'Desfazer',
                onClick: () => {
                  updateItem(work.id, plan.undoSnapshot);
                },
              },
            });
          })
          .catch(() => {});
        return;
      }

      const workDomain = inferDomainFromWork(work);

      if (workDomain === 'reading' || workDomain === 'games' || workDomain === 'music') {
        const resolvedAction =
          actionType ||
          (workDomain === 'reading'
            ? 'reading_pages'
            : workDomain === 'games'
              ? 'games_1h'
              : 'music_listen');
        import('./utils/catalogDraftHelpers')
          .then(({ computeDomainQuickActionPatch }) => {
            const plan = computeDomainQuickActionPatch(work, resolvedAction, {
              allowCompletion,
            });
            if (!plan) return;
            updateItem(work.id, plan.patch);
            registerToday?.();
            showToast({
              message: plan.toastMessage,
              type: 'success',
              duration: 6000,
              action: {
                label: 'Desfazer',
                onClick: () => {
                  updateItem(work.id, plan.undoSnapshot);
                },
              },
            });
          })
          .catch(() => {});
        return;
      }

      if (isEpisodicWork(work)) {
        const dur = Number(work.episodeDurationMinutes) || (work.workType === 'anime' ? 24 : 45);
        handleQuickReadingCheckIn({
          workId: work.id,
          episodes: 1,
          minutes: dur,
          allowCompletion,
        });
      } else {
        handleQuickReadingCheckIn({
          workId: work.id,
          minutes: 20,
          allowCompletion,
        });
      }
    },
    [handleQuickReadingCheckIn, updateItem, registerToday, showToast]
  );

  const handleStartPickedWork = useCallback(
    (work) => {
      if (!work?.id) return;
      const workDomain = inferDomainFromWork(work);
      const activeStatusLabel = getStatusLabelForDomain('playing', workDomain);
      updateItem(work.id, {
        status: 'playing',
        inBacklog: true,
        startDate: work.startDate || getTodayLocalISO(),
      });
      setSelectedItemId(work.id);
      showToast({
        message: `"${work.title}" movida para ${activeStatusLabel}`,
        type: 'success',
      });
    },
    [updateItem, showToast]
  );

  const activeViewerId =
    backendSession?.user?.id || backendSession?.profile?.id || profile?.id || null;

  const [resolvedTitleBadge, setResolvedTitleBadge] = useState('');

  // Carrega `readerTitlesEngine` sob demanda fora do bundle inicial para verificar selo fixado
  useEffect(() => {
    if (!backendReady || !profile?.activeTitleBadge || profile.activeTitleBadge === 'auto') {
      return undefined;
    }
    let cancelled = false;
    const cancelIdle = scheduleIdleTask(
      () => {
        import('./services/readerTitlesEngine')
          .then(({ evaluateReaderTitles }) => {
            if (cancelled) return;
            const titleEval = evaluateReaderTitles({
              items,
              profile,
              readingSessions,
              streakCount,
              posts,
              wallPostsCount: 0,
              chatMessagesCount: 0,
            });
            setResolvedTitleBadge(titleEval?.resolvedActiveBadge?.name || '');
            if (titleEval?.stalePinnedCleared) {
              updateProfile({ activeTitleBadge: 'auto' });
            }
          })
          .catch(() => {});
      },
      { timeout: 1500, fallbackDelayMs: 120 }
    );
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [backendReady, items, profile, readingSessions, streakCount, posts, updateProfile]);

  const backupReminder = useMemo(() => {
    if (backupReminderDismissed) {
      return { shouldRemind: false, daysWithoutBackup: 0 };
    }
    const backlogCount = items.filter((item) => item && item.inBacklog !== false).length;
    return getBackupReminderStatus({
      itemCount: backlogCount,
      nowMs: Date.now() + backupReminderTick * 0,
    });
  }, [items, backupReminderDismissed, backupReminderTick]);

  const handleSaveBackupCopyNow = useCallback(async () => {
    try {
      const episodeEvaluations = await getAllEpisodeEvaluations().catch(() => []);
      const res = await shareOrDownloadSignedBackup({
        items,
        profile,
        posts,
        streak: streakData,
        readingSessions,
        collections,
        episodeEvaluations,
      });
      setBackupReminderTick((t) => t + 1);
      if (res.method === 'share') {
        showToast({ message: 'Cópia de segurança compartilhada.', type: 'success' });
      } else if (res.method === 'download') {
        showToast({
          message: 'Cópia de segurança (.json + SHA-256) salva no aparelho.',
          type: 'success',
        });
      }
    } catch {
      showToast({
        message: 'Não foi possível gerar a cópia agora.',
        type: 'error',
      });
    }
  }, [items, profile, posts, streakData, readingSessions, collections, showToast]);

  const handleCopyWorkToWishlist = useCallback(
    (work) => {
      if (!work?.title) return;
      const alreadyExists = items.some(
        (i) =>
          String(i.title || '').trim().toLowerCase() ===
          String(work.title || '').trim().toLowerCase()
      );
      if (alreadyExists) {
        showToast({
          message: `"${work.title}" já faz parte da seu catálogo.`,
          type: 'info',
        });
        return;
      }
      addItem({
        ...work,
        id: createUuid(),
        status: 'queued',
        isWishlist: true,
        inBacklog: true,
        currentSeconds: 0,
        currentEpisode: 0,
        currentSeason: 1,
        progress: 0,
        rating: null,
        verdict: null,
        notes: work.notes ? `Referência externa: ${work.notes}` : '',
        addedAt: new Date().toISOString(),
      });
      const queueLabel = getStatusLabelForDomain('queued', inferDomainFromWork(work));
      showToast({
        message: `"${work.title}" adicionada à fila ${queueLabel}.`,
        type: 'success',
      });
    },
    [items, addItem, showToast]
  );

  const handleNavigateAdd = useCallback(
    (initialQuery = '', targetDomain = null) => {
      if (targetDomain && targetDomain !== 'all') {
        handleSelectDomain(targetDomain);
      }
      if (typeof initialQuery === 'string' && initialQuery.trim()) {
        setRequestedAddQuery(initialQuery.trim());
      }
      setActiveTab('add');
    },
    [handleSelectDomain]
  );

  const handleRecommendWorkToFeed = useCallback(
    async (work, noteText = '') => {
      if (!work?.title) return;
      const creator = work.director || work.studio || work.author || '';
      const payload = {
        workId: work.id || null,
        itemId: work.id || null,
        itemTitle: work.title,
        itemSnapshot: {
          title: work.title,
          director: creator,
          author: creator,
          coverUrl: work.coverUrl || null,
        },
        title: `Indicação de sessão: ${work.title}`,
        caption:
          noteText ||
          `Recomendo assistir "${work.title}"${creator ? ` (${creator})` : ''}.`,
        visibility: 'private',
      };
      try {
        const postsMod = await import('./services/profilePostsStorage.js');
        const created = await postsMod.createProfilePost(payload);
        addPost(created);
        showToast({
          message: `"${work.title}" publicada no Perfil`,
          type: 'success',
        });
      } catch (err) {
        showToast({
          message: err?.message || 'Não foi possível publicar a indicação.',
          type: 'error',
        });
      }
    },
    [addPost, showToast]
  );

  const handleSelectOrAddFromRecommendation = useCallback(
    (recItem, coverEl = null) => {
      if (!recItem) return;
      const existing = items.find(
        (i) =>
          i.id === recItem.id ||
          String(i.title || '').trim().toLowerCase() ===
            String(recItem.title || '').trim().toLowerCase()
      );
      if (existing) {
        handleOpenWorkDetail(existing.id, coverEl);
      } else {
        handleCopyWorkToWishlist(recItem);
      }
    },
    [items, handleOpenWorkDetail, handleCopyWorkToWishlist]
  );

  const handleUseRestDay = useCallback(() => {
    const ok = useRestDay();
    if (ok) {
      showToast({
        message: 'Dia de descanso gentil registrado — sua sequência está protegida.',
        type: 'info',
      });
    }
  }, [useRestDay, showToast]);

  const streakProps = {
    streakCount,
    loggedToday,
    isPaused,
    history,
    restDaysRemaining,
    isRestDayToday,
    onUseRestDay: handleUseRestDay,
    onRegisterToday: handleRegisterToday,
  };

  const textureClass =
    texture === 'paper'
      ? 'app-texture-paper'
      : texture === 'grid'
        ? 'app-texture-grid'
        : texture === 'glow'
          ? 'app-texture-glow'
          : '';

  const shellAlertsElement = (
    <>
      {migrationState.warning && (
        <div
          role="alert"
          className="mx-4 sm:mx-6 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-accent bg-card px-3 py-2.5 text-xs text-ink"
        >
          <span className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
            <span>{migrationState.warning}</span>
          </span>
          <button
            type="button"
            onClick={handleSaveBackupCopyNow}
            className="min-h-[44px] rounded-[4px] border border-accent bg-accent/10 px-3 text-[11px] font-semibold text-accent hover:bg-accent hover:text-accent-ink"
          >
            Salvar Cópia
          </button>
        </div>
      )}
      {privateStorageMode && (
        <div
          role="status"
          className="mx-4 sm:mx-6 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-line bg-card px-3 py-2 text-xs text-muted"
        >
          <span>
            Modo privado ou IndexedDB indisponível. Exporte uma cópia de segurança antes de fechar.
          </span>
          <button
            type="button"
            onClick={handleSaveBackupCopyNow}
            className="min-h-[44px] rounded-[4px] border border-accent bg-accent/10 px-3 text-[11px] font-semibold text-accent hover:bg-accent hover:text-accent-ink"
          >
            Salvar Cópia
          </button>
        </div>
      )}
    </>
  );

  const legacyHeaderElement = (
    <header
      aria-label="Barra superior OmniPrism"
      className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-line/70 bg-app/90 px-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 backdrop-blur-md sm:px-6"
    >
      <button
        type="button"
        onClick={() => handleChangeTabWithHistory('home')}
        className="inline-flex min-h-[44px] items-center gap-2 text-left text-ink transition-opacity hover:opacity-85"
      >
        <OmniLogo size={22} className="text-ink" />
        <span className="text-sm font-semibold tracking-tight text-ink">
          {domainConfig.appName}
        </span>
        <span className="hidden sm:inline rounded-full border border-line bg-card px-2 py-0.5 text-[10px] font-medium text-accent">
          {activeDomainMeta.tabLabel || activeDomainMeta.shortLabel}
        </span>
      </button>

      <div className="flex items-center gap-1.5">
        {featureFlags.commandPalette && (
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Abrir busca rápida e paleta de comandos"
            title="Buscar e comandos (Ctrl/Cmd+K)"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line bg-card text-muted transition-colors hover:border-accent hover:text-ink"
          >
            <Search className="h-4 w-4" strokeWidth={1.5} />
          </button>
        )}

      <button
        type="button"
        onClick={() => setCloudModalOpen(true)}
        aria-label="Status de sincronização na nuvem OmniPrism"
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors ${
          cloudSyncState.sessionExpired || cloudSyncState.error || cloudSyncState.firstSyncPreview
            ? 'border-accent bg-accent/10 text-ink hover:border-accent'
            : cloudSyncState.authenticated
              ? cloudSyncState.offline
                ? 'border-line bg-card text-muted hover:border-accent'
                : 'border-accent/45 bg-accent/10 text-ink hover:border-accent'
              : 'border-line bg-card text-muted hover:border-accent hover:text-ink'
        }`}
      >
        {cloudSyncState.syncing ? (
          <>
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-accent" strokeWidth={1.5} />
            <span>Sincronizando...</span>
          </>
        ) : cloudSyncState.firstSyncPreview ? (
          <>
            <Cloud className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
            <span>Confirmar 1ª sincronização</span>
          </>
        ) : cloudSyncState.sessionExpired ? (
          <>
            <AlertTriangle className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
            <span>Sessão Expirada</span>
          </>
        ) : cloudSyncState.authenticated ? (
          cloudSyncState.offline ? (
            <>
              <WifiOff className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
              <span>
                {cloudSyncState.pendingCount > 0
                  ? `Offline (${cloudSyncState.pendingCount})`
                  : 'Offline (Salvo local)'}
              </span>
            </>
          ) : cloudSyncState.error ? (
            <>
              <AlertTriangle className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
              <span>
                {cloudSyncState.pendingCount > 0
                  ? `Pendente (${cloudSyncState.pendingCount})`
                  : 'Erro no sync'}
              </span>
            </>
          ) : (
            <>
              <Cloud className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
              <span>
                {cloudSyncState.pendingCount > 0
                  ? `Na fila (${cloudSyncState.pendingCount})`
                  : 'Sincronizado Supabase'}
              </span>
            </>
          )
        ) : (
          <>
            <CloudOff className="h-3.5 w-3.5 text-subtle" strokeWidth={1.5} />
            <span>Local Offline</span>
          </>
        )}
      </button>
      </div>
    </header>
  );

  const mainContentElement = (
    <main
          id="main-content"
          tabIndex={-1}
          onTouchStart={(e) => {
            if (
              !cloudSyncState.authenticated ||
              cloudSyncState.offline ||
              cloudSyncState.syncing ||
              cloudSyncState.firstSyncPreview
            ) {
              pullTouchStartYRef.current = null;
              return;
            }
            if (typeof window !== 'undefined' && window.scrollY <= 2 && e.touches?.length === 1) {
              pullTouchStartYRef.current = e.touches[0].clientY;
            } else {
              pullTouchStartYRef.current = null;
            }
          }}
          onTouchMove={(e) => {
            if (pullTouchStartYRef.current === null || !e.touches?.length) return;
            const delta = e.touches[0].clientY - pullTouchStartYRef.current;
            if (delta < 18) {
              if (pullRefreshHint) setPullRefreshHint('');
              return;
            }
            setPullRefreshHint(delta >= 72 ? 'release' : 'pull');
          }}
          onTouchEnd={() => {
            const shouldTrigger = pullRefreshHint === 'release';
            pullTouchStartYRef.current = null;
            if (shouldTrigger) {
              setPullRefreshHint('syncing');
              runCloudSyncNow({ localWorksOverride: itemsRef.current, silent: false }).finally(() => {
                setPullRefreshHint('');
              });
            } else if (pullRefreshHint) {
              setPullRefreshHint('');
            }
          }}
          className="px-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[calc(6rem+env(safe-area-inset-bottom))] focus:outline-none"
        >
          {pullRefreshHint && (
            <div
              role="status"
              className="mb-3 flex items-center justify-center gap-2 rounded-[6px] border border-line bg-card px-3 py-1.5 text-[11px] font-medium text-muted"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-accent ${pullRefreshHint === 'syncing' ? 'animate-spin' : ''}`}
                strokeWidth={1.5}
              />
              <span>
                {pullRefreshHint === 'release'
                  ? 'Solte para sincronizar com a nuvem'
                  : pullRefreshHint === 'syncing'
                    ? 'Sincronizando catálogo...'
                    : 'Puxe para atualizar da nuvem'}
              </span>
            </div>
          )}
          {(storageError?.warning || secondaryStorageWarning) && (
            <div
              role="alert"
              data-testid="storage-quota-alert"
              className="mb-4 flex w-full flex-col gap-2.5 rounded-[4px] border border-accent bg-card p-3 text-xs text-ink sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                <div className="min-w-0 break-words">
                  <p className="font-semibold">
                    Atenção: Provisório (não salvo no localStorage)
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                    {storageError?.warning || secondaryStorageWarning}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    const primaryRes = retryPersistStorage();
                    const epEvals = await getAllEpisodeEvaluations().catch(() => []);
                    const db = buildCodiceDatabase({
                      items,
                      profile,
                      posts,
                      streak: streakData,
                      readingSessions,
                      collections,
                      episodeEvaluations: epEvals,
                    });
                    const dbRes = persistCodiceDatabase(db);
                    const mirrorOk = saveEmergencyMirror({
                      items,
                      profile,
                      collections,
                      streak: streakData,
                      readingSessions,
                      episodeEvaluations: epEvals,
                    });
                    if (primaryRes.persisted && dbRes.persisted && mirrorOk) {
                      setSecondaryStorageWarning('');
                      showToast({
                        message: 'Catálogo gravado no aparelho com sucesso.',
                        type: 'success',
                      });
                    } else if (!dbRes.persisted) {
                      setSecondaryStorageWarning(dbRes.warning || 'Falha ao gravar cópia relacional.');
                    }
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[4px] border border-accent bg-accent px-3 text-xs font-semibold text-accent-ink"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Tentar de novo</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveBackupCopyNow}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[4px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent"
                >
                  <Download className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                  <span>Baixar cópia (.json)</span>
                </button>
              </div>
            </div>
          )}
          <ErrorBoundary
            key={activeTab}
            screenName={
              {
                home: 'Início',
                list: 'Estante',
                library: 'Biblioteca',
                stats: 'Métricas',
                add: 'Adicionar',
                profile: 'Perfil',
              }[activeTab] || 'esta tela'
            }
            onOpenBackup={() => setBackupModalOpen(true)}
          >
            <Suspense fallback={<SkeletonScreen variant={activeTab} />}>
              {activeTab === 'home' && (
                <HomeScreen
                  items={items}
                  profile={profile}
                  streakProps={streakProps}
                  readingSessions={readingSessions}
                  dailyLogs={dailyLogs}
                  resolvedBadgeName={resolvedTitleBadge}
                  themeMode={mode}
                  activeDomain={activeDomain}
                  onSelectDomain={handleSelectDomain}
                  tmdbKey={aiConfig.tmdbKey}
                  geminiKey={geminiKey}
                  backupReminder={backupReminder}
                  onSaveBackupNow={handleSaveBackupCopyNow}
                  onDismissBackupReminder={() => setBackupReminderDismissed(true)}
                  onQuickAdvanceWork={handleQuickAdvanceWork}
                  onUpdateItem={handleUpdateItem}
                  onStartPickedWork={handleStartPickedWork}
                  onSelectItem={handleSelectOrAddFromRecommendation}
                  onAddToWishlist={handleCopyWorkToWishlist}
                  onCatalogFranchiseEntry={handleAddItem}
                  onNavigateList={handleNavigateList}
                  onNavigateAdd={handleNavigateAdd}
                  onOpenGeminiSettings={() => setGeminiModalOpen(true)}
                />
              )}
              {activeTab === 'library' && (
                <MyLibraryScreen
                  embedded
                  items={items}
                  profile={profile}
                  onUpdateProfile={(updates) =>
                    handleUpdateProfileWithSync(updates, 'Perfil Kindle atualizado')
                  }
                  onAddItem={handleAddItem}
                  onUpdateItem={handleUpdateItem}
                  onSelectItem={(item, coverEl) => handleOpenWorkDetail(item?.id, coverEl)}
                  onOpenBackupModal={() => setBackupModalOpen(true)}
                  onOpenShareStudio={(config = {}) =>
                    setShareStudio({
                      open: true,
                      origin: config.origin || 'collection',
                      domain: config.domain || 'reading',
                      workId: config.workId || null,
                      selectedIds: Array.isArray(config.selectedIds) ? config.selectedIds : [],
                      collectionId: config.collectionId || '',
                      collectionKind: config.collectionKind || 'library',
                      initialCaption: config.initialCaption || '',
                    })
                  }
                />
              )}
              {activeTab === 'stats' && (
                <StatsScreen
                  items={items}
                  profile={profile}
                  onUpdateProfile={(updates) =>
                    handleUpdateProfileWithSync(updates, 'Meta anual atualizada')
                  }
                  onUpdateItem={handleUpdateItem}
                  onSelectItem={(item, coverEl) => handleOpenWorkDetail(item?.id, coverEl)}
                  activeDomain={activeDomain}
                  onSelectDomain={handleSelectDomain}
                  themeMode={mode}
                  readingSessions={readingSessions}
                  streakHistory={history}
                  dailyLogs={dailyLogs}
                  onOpenWrapped={(scopeArg) =>
                    setShareStudio({
                      open: true,
                      origin: 'month',
                      domain: scopeArg === 'global' ? 'all' : activeDomain,
                      workId: null,
                      selectedIds: [],
                      collectionId: '',
                      collectionKind: 'catalog',
                    })
                  }
                />
              )}
              {activeTab === 'add' && (
                <AddScreen
                  items={items}
                  geminiKey={geminiKey}
                  tmdbKey={aiConfig.tmdbKey}
                  omdbKey={aiConfig.omdbKey}
                  activeDomain={activeDomain}
                  onSelectDomain={handleSelectDomain}
                  themeMode={mode}
                  onAddItem={handleAddItem}
                  onUpdateItem={handleUpdateItem}
                  onRemoveItem={handleRemoveItem}
                  onOpenAssignToFolder={(work) => {
                    if (work?.id) setGlobalFolderAssignWorkIds([String(work.id)]);
                  }}
                  onSelectExisting={(item, coverEl) => handleOpenWorkDetail(item?.id, coverEl)}
                  onBack={() => handleChangeTabWithHistory('list')}
                  requestedSearchQuery={requestedAddQuery}
                  onConsumeRequestedSearchQuery={() => setRequestedAddQuery('')}
                  isCloudAuthenticated={Boolean(cloudSyncState.authenticated)}
                  onOpenCloudModal={() => setCloudModalOpen(true)}
                />
              )}
              {activeTab === 'list' && (
                <ListScreen
                  items={items}
                  profile={profile}
                  collections={collections}
                  visualFolders={visualFolders}
                  activeDomain={activeDomain}
                  onSelectDomain={handleSelectDomain}
                  themeMode={mode}
                  onCreateCollection={createCollection}
                  onDeleteCollection={deleteCollection}
                  onMoveCollection={moveCollection}
                  onMoveCollectionWork={moveCollectionWork}
                  onSaveVisualFolder={saveVisualFolder}
                  onDeleteVisualFolder={deleteVisualFolder}
                  onTogglePinVisualFolder={togglePinVisualFolder}
                  onAssignWorksToVisualFolder={assignWorksToVisualFolder}
                  onReorderVisualFolderWorks={reorderVisualFolderWorks}
                  onBatchUpdateItems={batchUpdateItems}
                  onBatchRemoveItems={handleBatchRemoveWithCloud}
                  onRestoreRemovedItems={handleRestoreRemovedWithCloud}
                  onUpdateItem={handleUpdateItem}
                  onStartPickedWork={handleStartPickedWork}
                  onSelectItem={(item, coverEl) => handleOpenWorkDetail(item?.id, coverEl)}
                  onOpenCommandPalette={
                    featureFlags.commandPalette ? () => setPaletteOpen(true) : undefined
                  }
                  onNavigateAdd={handleNavigateAdd}
                  onSyncNow={() =>
                    runCloudSyncNow({ localWorksOverride: itemsRef.current, silent: false })
                  }
                  isSyncing={Boolean(cloudSyncState.syncing)}
                  requestedCollectionId={requestedCollectionId}
                  onConsumeRequestedCollection={() => setRequestedCollectionId(null)}
                  requestedCreatorQuery={requestedCreatorQuery}
                  onConsumeRequestedCreatorQuery={() => setRequestedCreatorQuery('')}
                  requestedListFilter={requestedListFilter}
                  onConsumeRequestedListFilter={() => setRequestedListFilter(null)}
                  tmdbKey={aiConfig.tmdbKey}
                  onAddItem={handleAddItem}
                  onOpenShareStudio={(config = {}) =>
                    setShareStudio({
                      open: true,
                      origin: config.origin || 'month',
                      domain: config.domain || activeDomain,
                      workId: config.workId || null,
                      selectedIds: Array.isArray(config.selectedIds) ? config.selectedIds : [],
                      collectionId: config.collectionId || '',
                      collectionKind: config.collectionKind || 'catalog',
                      visualFolder: config.visualFolder || null,
                      visualFolderMetrics: config.visualFolderMetrics || null,
                      initialRatio: config.initialRatio || '',
                    })
                  }
                />
              )}
              {activeTab === 'profile' && (
                <ProfileScreen
                  items={items}
                  profile={profile}
                  posts={posts}
                  readingSessions={readingSessions}
                  streakCount={streakCount}
                  themeMode={mode}
                  activeDomain={activeDomain}
                  onSelectDomain={handleSelectDomain}
                  geminiKey={geminiKey}
                  hasGeminiKey={aiConfig.hasAnyAiKey || hasGeminiKey}
                  aiConfig={aiConfig}
                  backupReminder={backupReminder}
                  onSaveBackupNow={handleSaveBackupCopyNow}
                  onDismissBackupReminder={() => setBackupReminderDismissed(true)}
                  onOpenGeminiSettings={() => setGeminiModalOpen(true)}
                  onOpenImportCatalog={() => setImportCatalogOpen(true)}
                  onOpenShortcuts={() => setShortcutsOpen(true)}
                  onSaveGeminiKey={(key) => {
                    saveApiKey(key);
                    showToast({
                      message: key ? 'Chave Google Gemini salva' : 'Chave Gemini removida',
                      type: 'success',
                    });
                  }}
                  onReopenOnboarding={() => setOnboardingReopened(true)}
                  themeProps={{
                    mode,
                    themePreference,
                    deviceAppearance,
                    onUpdateDeviceAppearance: updateDeviceAppearance,
                    bgTintColor,
                    font,
                    texture,
                    density,
                    motion,
                    fontScale,
                    dyslexiaSpacing,
                    bgColor,
                    accentColor,
                    hasCustomBg,
                    onSelectMode: setMode,
                    onChangeBgTintColor: setBgTintColor,
                    onSelectFont: setFont,
                    onSelectTexture: setTexture,
                    onSelectDensity: setDensity,
                    onSelectMotion: setMotion,
                    onSelectFontScale: setFontScale,
                    onToggleDyslexia: setDyslexiaSpacing,
                    onChangeBgColor: setCustomBgColor,
                    onChangeAccentColor: setCustomAccentColor,
                    onResetTheme: resetCustomColors,
                  }}
                  onUpdateProfile={(updates) =>
                    handleUpdateProfileWithSync(updates, 'Perfil atualizado')
                  }
                  onAddItem={handleAddItem}
                  onUpdateItem={handleUpdateItem}
                  onSelectItem={(item, coverEl) => handleOpenWorkDetail(item?.id, coverEl)}
                  onOpenDedicatedLibrary={() => handleChangeTabWithHistory('library')}
                  onOpenJournalComposer={handleOpenJournalComposer}
                  onEditPost={handleOpenEditPost}
                  onDeletePost={handleDeleteProfilePost}
                  onAddPostComment={handleAddProfilePostComment}
                  onDeletePostComment={handleDeleteProfilePostComment}
                  onExportBackup={handleExportBackup}
                  onExportCsv={handleExportCsv}
                  onExportBibtex={handleExportMarkdown}
                  onImportBackup={handleImportBackup}
                  onOpenBackupModal={() => setBackupModalOpen(true)}
                  onOpenAboutCredits={() => setAboutCreditsOpen(true)}
                  cloudState={cloudSyncState}
                  onOpenCloudModal={() => setCloudModalOpen(true)}
                  pwaCheckState={pwaCheckState}
                  pwaRemoteVersion={pwaRemoteVersion}
                  onCheckPwaUpdate={handleCheckPwaUpdate}
                  onApplyPwaUpdate={handleApplyPwaUpdate}
                  requestedSettingsTab={requestedSettingsTab}
                  onConsumeRequestedSettingsTab={() => setRequestedSettingsTab(null)}
                  onOpenNativeGallery={
                    featureFlags.nativeGallery
                      ? () => setNativeGalleryOpen(true)
                      : null
                  }
                />
              )}
            </Suspense>
          </ErrorBoundary>
        </main>
  );

  return (
    <div className="relative min-h-screen bg-app text-ink transition-colors duration-200">
      <GraphicFilters />
      {textureClass && (
        <div
          aria-hidden="true"
          className={`app-texture-overlay ${textureClass}`}
        />
      )}

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-[4px] focus:bg-accent focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-accent-ink"
      >
        Ir para o conteúdo principal
      </a>
      <div role="status" aria-live="polite" className="sr-only">
        Tela ativa: {
          {
            home: 'Início',
            list: 'Estante',
            library: 'Biblioteca',
            stats: 'Métricas',
            add: 'Adicionar',
            profile: 'Perfil',
          }[activeTab] || activeTab
        }
      </div>

      {featureFlags.nativeGallery && nativeGalleryOpen ? (
        <Suspense fallback={<SkeletonScreen variant="home" />}>
          <NativeGalleryDev
            initialMode={mode}
            initialDomain={activeDomain}
            onClose={() => setNativeGalleryOpen(false)}
          />
        </Suspense>
      ) : featureFlags.nativeShell ? (
        <Suspense fallback={<SkeletonScreen variant={activeTab} />}>
          <NativeShell
            activeTab={activeTab}
            onChangeTab={handleChangeTabWithHistory}
            activeDomain={activeDomain}
            activeDomainMeta={activeDomainMeta}
            onSelectDomain={handleSelectDomain}
            cloudSyncState={cloudSyncState}
            onOpenCloudModal={() => setCloudModalOpen(true)}
            onOpenCommandPalette={
              featureFlags.commandPalette ? () => setPaletteOpen(true) : null
            }
            showCommandPaletteButton={Boolean(featureFlags.commandPalette)}
            canGoBack={Boolean(selectedItemId || activeTab === 'add' || activeTab !== 'home')}
            onNavigateBack={handleNavigateBack}
            headerAlerts={shellAlertsElement}
          >
            {mainContentElement}
          </NativeShell>
        </Suspense>
      ) : (
        <div
          data-legacy-shell="true"
          className="relative z-10 mx-auto min-h-screen max-w-md md:max-w-2xl lg:max-w-4xl bg-transparent sm:border-x sm:border-line/60"
        >
          {legacyHeaderElement}
          {shellAlertsElement}
          {mainContentElement}
          <BottomNav
            activeTab={activeTab}
            onChangeTab={handleChangeTabWithHistory}
          />
        </div>
      )}

      <Suspense fallback={null}>
          {Boolean(selectedItem) && (
            <WorkDetailPage
              key={selectedItem.id}
              item={selectedItem}
              allItems={items}
              profile={profile}
              posts={posts}
              collections={collections}
              visualFolders={visualFolders}
              geminiKey={geminiKey}
              tmdbKey={aiConfig.tmdbKey}
              omdbKey={aiConfig.omdbKey}
              viewerId={activeViewerId}
              onClose={() => setSelectedItemId(null)}
              onUpdateItem={handleUpdateItem}
              onSelectItem={(next) => {
                if (next?.id) setSelectedItemId(next.id);
              }}
              onQuickCatalogItem={handleAddItem}
              onToggleCollection={toggleWorkCollection}
              onCreateCollection={createCollection}
              onOpenVisualFolder={(folder) => setGlobalFolderDetail(folder)}
              onAssignToVisualFolder={(work) => {
                if (work?.id) setGlobalFolderAssignWorkIds([String(work.id)]);
              }}
              onRemoveItem={handleRemoveItem}
              onOpenJournal={handleOpenJournalComposer}
              onSavedProfilePost={addPost}
              onOpenGeminiSettings={() => setGeminiModalOpen(true)}
              onFilterByCreator={(creatorName) => {
                setSelectedItemId(null);
                setRequestedCreatorQuery(String(creatorName || '').trim());
                setActiveTab('list');
              }}
            />
          )}

          {journalComposer.open && (
            <JournalComposerModal
              isOpen={journalComposer.open}
              onClose={() =>
                setJournalComposer({
                  open: false,
                  itemId: null,
                  initialCaption: '',
                  initialHasSpoiler: false,
                  editingPost: null,
                })
              }
              items={items}
              initialItemId={journalComposer.itemId}
              initialCaption={journalComposer.initialCaption}
              initialHasSpoiler={Boolean(journalComposer.initialHasSpoiler)}
              editingPost={journalComposer.editingPost}
              onPublish={handlePublishPost}
              onOpenShareStudio={(config = {}) =>
                setShareStudio({
                  open: true,
                  origin: config.origin || 'work',
                  domain: config.domain || activeDomain,
                  workId: config.workId || null,
                  selectedIds: [],
                  collectionId: '',
                  collectionKind: 'catalog',
                  initialCaption: config.initialCaption || '',
                })
              }
            />
          )}

          {geminiModalOpen && (
            <GeminiConfigModal
              isOpen={geminiModalOpen}
              onClose={() => setGeminiModalOpen(false)}
              apiKey={geminiKey}
              aiConfig={aiConfig}
              onSaveKey={(key) => {
                saveApiKey(key);
                showToast({
                  message: key ? 'Chave Google Gemini salva' : 'Chave Gemini removida',
                  type: 'success',
                });
              }}
              onClearKey={() => {
                clearApiKey();
                showToast({ message: 'Chave Gemini removida', type: 'info' });
              }}
            />
          )}

          {(!profile.onboardingCompleted || onboardingReopened) && (
            <OnboardingFlow
              isOpen={!profile.onboardingCompleted || onboardingReopened}
              canDismiss={Boolean(profile.onboardingCompleted)}
              profile={profile}
              geminiKey={geminiKey}
              onSelectThemeMode={setMode}
              onChangeAccentColor={setCustomAccentColor}
              onSaveGeminiKey={saveApiKey}
              onImportBackup={handleImportBackup}
              onComplete={(updates) => {
                handleUpdateProfileWithSync(updates, 'Perfil salvo');
                setOnboardingReopened(false);
              }}
              onDismiss={() => setOnboardingReopened(false)}
            />
          )}

          {backupModalOpen && (
            <BackupRestoreModal
              isOpen={backupModalOpen}
              onClose={() => setBackupModalOpen(false)}
              currentWorkspace={{
                items,
                profile,
                posts,
                streak: streakData,
                readingSessions,
                collections,
              }}
              onExportBackup={handleExportBackup}
              onExportCsv={handleExportCsv}
              onExportBibtex={handleExportMarkdown}
              onApplyRestore={handleApplyRestoreSnapshot}
            />
          )}

          {paletteOpen && featureFlags.commandPalette && (
            <CommandPalette
              isOpen={paletteOpen}
              onClose={() => setPaletteOpen(false)}
              items={items}
              collections={collections}
              visualFolders={visualFolders}
              onNavigateTab={handleChangeTabWithHistory}
              onSelectItem={(item) => {
                if (item?.id) handleOpenWorkDetail(item.id);
              }}
              onSelectCollection={(colId) => {
                setRequestedCollectionId(colId);
                handleChangeTabWithHistory('list');
              }}
              onSelectVisualFolder={(folder) => {
                if (folder?.id) setGlobalFolderDetail(folder);
              }}
              onSelectLibraryBook={(book) => {
                if (book?.workId) {
                  handleOpenWorkDetail(book.workId);
                } else {
                  handleChangeTabWithHistory('library');
                }
              }}
              onOpenThemeStudio={handleOpenAppearanceSettings}
              onExportBackup={handleSaveBackupCopyNow}
              onToggleFocusTheme={() => {
                setMode(mode === 'dark' ? 'sepia' : 'dark');
              }}
              onSyncNow={() =>
                runCloudSyncNow({ localWorksOverride: itemsRef.current, silent: false })
              }
              onCheckPwaUpdate={handleCheckPwaUpdate}
              onOpenDiagnostics={handleOpenDiagnostics}
              onCycleTheme={handleCycleTheme}
            />
          )}

          {shortcutsOpen && (
            <KeyboardShortcutsModal
              isOpen={shortcutsOpen}
              onClose={() => setShortcutsOpen(false)}
            />
          )}

          {importCatalogOpen && (
            <ImportCatalogModal
              isOpen={importCatalogOpen}
              onClose={() => setImportCatalogOpen(false)}
              existingItems={items}
              onCommitImport={(records) => {
                const inserted = batchAddItems(records);
                showToast({
                  message: `${inserted.length} obra(s) importada(s) para o catálogo.`,
                  type: 'success',
                });
                if (inserted.length > 0) setActiveTab('list');
              }}
            />
          )}

          {shareStudio.open && (
            <ShareStudioModal
              isOpen={shareStudio.open}
              onClose={() =>
                setShareStudio((prev) => ({ ...prev, open: false }))
              }
              items={items}
              collections={collections}
              visualFolders={visualFolders}
              initialOrigin={shareStudio.origin}
              initialDomain={shareStudio.domain}
              initialWorkId={shareStudio.workId}
              initialSelectedIds={shareStudio.selectedIds}
              initialCollectionId={shareStudio.collectionId}
              initialCollectionKind={shareStudio.collectionKind}
              initialVisualFolder={shareStudio.visualFolder || null}
              initialVisualFolderMetrics={shareStudio.visualFolderMetrics || null}
              initialRatio={shareStudio.initialRatio || ''}
              initialCaption={shareStudio.initialCaption}
              onSavedProfilePost={addPost}
              showToast={showToast}
            />
          )}

          {Array.isArray(globalFolderAssignWorkIds) && globalFolderAssignWorkIds.length > 0 && (
            <CreateOrEditCollectionSheet
              isOpen
              onClose={() => setGlobalFolderAssignWorkIds(null)}
              items={items}
              existingFolders={visualFolders}
              assignWorkIds={globalFolderAssignWorkIds}
              onSaveFolder={saveVisualFolder}
              onAssignWorksToFolder={assignWorksToVisualFolder}
            />
          )}

          {Boolean(globalFolderDetail) && (
            <CollectionDetailSheet
              isOpen
              folder={
                visualFolders.find((f) => f.id === globalFolderDetail.id) ||
                globalFolderDetail
              }
              items={items}
              isAutoUniverse={globalFolderDetail.kind === 'universe'}
              themeMode={mode}
              onClose={() => setGlobalFolderDetail(null)}
              onSelectWork={(work) => {
                if (work?.id) handleOpenWorkDetail(work.id);
              }}
              onDeleteFolder={deleteVisualFolder}
              onChangeOrderMode={(folder, nextOrderMode) =>
                saveVisualFolder({
                  ...folder,
                  orderMode: nextOrderMode,
                  updatedAt: new Date().toISOString(),
                })
              }
              onReorderWorks={reorderVisualFolderWorks}
              onShareFolder={(folder, metrics) =>
                setShareStudio({
                  open: true,
                  origin: 'collection',
                  collectionId: folder.id,
                  collectionKind: 'visual-folder',
                  visualFolder: folder,
                  visualFolderMetrics: metrics,
                  domain: folder.worldScope === 'books' ? 'reading' : folder.worldScope || 'all',
                  initialRatio: metrics?.aspectVariant === 'square' ? '1:1' : 'post',
                  selectedIds: [],
                  workId: null,
                  initialCaption: '',
                })
              }
            />
          )}

          {aboutCreditsOpen && (
            <AboutCreditsModal
              isOpen={aboutCreditsOpen}
              onClose={() => setAboutCreditsOpen(false)}
            />
          )}

          {cloudModalOpen && (
            <OmniCloudModal
              isOpen={cloudModalOpen}
              onClose={() => setCloudModalOpen(false)}
              cloudState={cloudSyncState}
              worksCount={items.length}
              onSignIn={handleCloudSignIn}
              onSignOut={handleCloudSignOut}
              onSyncNow={() =>
                runCloudSyncNow({ localWorksOverride: itemsRef.current, silent: false })
              }
              onConfigChanged={handleCloudConfigChanged}
              onConfirmFirstSync={handleConfirmFirstSync}
              onCancelFirstSync={handleCancelFirstSync}
              onRestorePreSyncSnapshot={handleRestorePreSyncSnapshot}
            />
          )}

          {perfDebugEnabled && <PerfOverlay />}
        </Suspense>

        <PwaUpdateBanner
          visible={pwaUpdateAvailable}
          remoteVersion={pwaRemoteVersion}
          onUpdate={handleApplyPwaUpdate}
          onDismiss={() => setPwaUpdateAvailable(false)}
        />
    </div>
  );
}

export default App;
