import {
  Award,
  Bookmark,
  BookOpen,
  Camera,
  Check,
  Disc3,
  Film,
  Gamepad2,
  Grid3x3,
  Layers,
  Music,
  PenLine,
  Plus,
  Quote,
  Search,
  Settings,
  Star,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { BackupReminderBanner } from '../components/BackupReminderBanner';
import { CoverArt } from '../components/CoverArt';
import {
  AVATAR_EMBLEM_COMPONENTS,
  ProfileEditModal,
} from '../components/ProfileEditModal';
import { ProfilePostsGrid } from '../components/ProfilePostsGrid';
import { NativeEmptyState } from '../components/native/NativeEmptyState';
import { NativeGroupedList, NativeRow } from '../components/native/NativeGroupedList';
import { NativeSkeleton } from '../components/native/NativeSkeleton';

const AiProvidersPanel = lazy(() =>
  import('../components/AiProvidersPanel').then((m) => ({ default: m.AiProvidersPanel }))
);
const BadgesGallery = lazy(() =>
  import('../components/BadgesGallery').then((m) => ({ default: m.BadgesGallery }))
);
const PostDetailModal = lazy(() =>
  import('../components/PostDetailModal').then((m) => ({ default: m.PostDetailModal }))
);
const ProfilePinCarouselModal = lazy(() =>
  import('../components/ProfilePinCarouselModal').then((m) => ({
    default: m.ProfilePinCarouselModal,
  }))
);
const ProfilePinsSheet = lazy(() =>
  import('../components/ProfilePinsSheet').then((m) => ({
    default: m.ProfilePinsSheet,
  }))
);
const ProfileSettingsDrawer = lazy(() =>
  import('../components/ProfileSettingsDrawer').then((m) => ({ default: m.ProfileSettingsDrawer }))
);
const ReaderPassportWidget = lazy(() =>
  import('../components/ReaderPassportWidget').then((m) => ({ default: m.ReaderPassportWidget }))
);
const ReleaseHistoryModal = lazy(() =>
  import('../components/ReleaseHistoryModal').then((m) => ({ default: m.ReleaseHistoryModal }))
);
const TitlesBadgesModal = lazy(() =>
  import('../components/TitlesBadgesModal').then((m) => ({ default: m.TitlesBadgesModal }))
);

import {
  OMNIPRISM_DOMAINS,
  domainConfig,
  getDomainVocabulary,
  inferDomainFromWork,
  normalizeDomainId,
} from '../config/domainConfig';
import { CODICE_RELEASE } from '../config/versioning';
import { useToast } from '../context/ToastContext';
import { useAiConfig } from '../hooks/useAiConfig';
import { hapticTap } from '../lib/haptics';
import {
  computeCollectorMilestones,
  computeProfileHeaderStats,
  computeProfileMetrics,
  computeRecentActivityWorks,
  normalizeCollectorHandle,
  resolveCollectorIdentity,
  resolveTop4Favorites,
} from '../lib/profileMetrics';
import {
  normalizeProfilePins,
  resolveActiveProfilePins,
} from '../lib/profilePins';
import {
  evaluateReaderTitles,
  pinTitleBadge,
} from '../services/readerTitlesEngine';
import { getRelationalApiCache } from '../services/relationalDb';
import { getWatchedEpisodesCount, getWatchedMinutes } from '../utils/backlogHelpers';
import {
  isSoundEnabled,
  playTactileSound,
  setSoundEnabled,
} from '../utils/soundEffects';

const PROFILE_TAB_SESSION_KEY = 'codice_profile_active_tab_v2';
const PROFILE_TABS_IDS = ['posts', 'collection', 'achievements'];

function loadSessionActiveTab(initialTab = null) {
  if (initialTab && PROFILE_TABS_IDS.includes(initialTab)) {
    return initialTab;
  }
  try {
    if (typeof sessionStorage === 'undefined') return 'posts';
    const raw = sessionStorage.getItem(PROFILE_TAB_SESSION_KEY);
    return PROFILE_TABS_IDS.includes(raw) ? raw : 'posts';
  } catch {
    return 'posts';
  }
}

function getDomainIcon(domainId) {
  if (domainId === 'reading') return BookOpen;
  if (domainId === 'games') return Gamepad2;
  if (domainId === 'music') return Music;
  return Film;
}

export function ProfileScreen({
  items = [],
  profile,
  posts = [],
  readingSessions = [],
  streakCount = 0,
  storedReaderBooksCount = 0,
  themeProps,
  activeDomain = 'cinema',
  themeMode = 'dark',
  geminiKey = '',
  hasGeminiKey = false,
  aiConfig = null,
  backupReminder = null,
  initialTab = null,
  onSaveBackupNow,
  onDismissBackupReminder,
  onOpenGeminiSettings,
  onSaveGeminiKey,
  onReopenOnboarding,
  onUpdateProfile,
  onUpdateItem,
  onSelectItem,
  onOpenDedicatedLibrary = null,
  onOpenJournalComposer,
  onEditPost = null,
  onDeletePost,
  onAddPostComment,
  onDeletePostComment,
  onExportBackup,
  onImportBackup,
  onOpenBackupModal,
  onOpenImportCatalog,
  onOpenShortcuts,
  onOpenAboutCredits,
  cloudState = null,
  onOpenAuthModal = null,
  onOpenCloudModal,
  pwaCheckState = 'idle',
  pwaRemoteVersion = '',
  onCheckPwaUpdate,
  onApplyPwaUpdate,
  requestedSettingsTab = null,
  onConsumeRequestedSettingsTab = null,
  onOpenNativeGallery = null,
}) {
  const { showToast } = useToast();
  const { ui } = domainConfig;
  const { profile: profileCfg } = ui;

  const [activeTab, setActiveTab] = useState(() => loadSessionActiveTab(initialTab));
  const [favoritesDomain, setFavoritesDomain] = useState(() =>
    normalizeDomainId(activeDomain)
  );

  useEffect(() => {
    setFavoritesDomain(normalizeDomainId(activeDomain));
  }, [activeDomain]);

  useEffect(() => {
    if (initialTab && PROFILE_TABS_IDS.includes(initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [titlesModalOpen, setTitlesModalOpen] = useState(false);
  const [releaseModalOpen, setReleaseModalOpen] = useState(false);
  const [pinsSheetOpen, setPinsSheetOpen] = useState(false);
  const [activePinId, setActivePinId] = useState(null);
  const [pickerSlot, setPickerSlot] = useState(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [selectedPostId, setSelectedPostId] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [soundOn, setSoundOn] = useState(isSoundEnabled);
  const [achievementsOpen, setAchievementsOpen] = useState(false);
  const [recentActivityOpen, setRecentActivityOpen] = useState(false);
  const [librarySummary, setLibrarySummary] = useState({
    totalBooks: Number(storedReaderBooksCount) || 0,
    avgReadPct: 0,
  });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      import('../services/bookStorage.js'),
      import('../lib/libraryMetrics.js'),
    ])
      .then(async ([storageMod, metricsMod]) => {
        const loadedBooks = await storageMod.listBookFiles({ includeBlob: false });
        if (cancelled) return;
        const computed = metricsMod.computeLibraryMetrics(loadedBooks, []);
        setLibrarySummary({
          totalBooks: loadedBooks.length,
          avgReadPct: computed.averageProgressPct || 0,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [storedReaderBooksCount]);

  useEffect(() => {
    if (!requestedSettingsTab) return;
    setSettingsInitialTab(requestedSettingsTab);
    setSettingsOpen(true);
    onConsumeRequestedSettingsTab?.();
  }, [requestedSettingsTab, onConsumeRequestedSettingsTab]);

  // Estado da edição inline suave do cabeçalho de identidade
  const [inlineEditing, setInlineEditing] = useState(false);
  const [inlineName, setInlineName] = useState('');
  const [inlineHandle, setInlineHandle] = useState('');
  const [inlineTitle, setInlineTitle] = useState('');
  const [inlineBio, setInlineBio] = useState('');

  const localAiConfig = useAiConfig();
  const resolvedAiConfig = aiConfig || localAiConfig;
  const hasAnyAiConfigured = Boolean(
    hasGeminiKey || resolvedAiConfig.hasAnyAiKey || geminiKey
  );

  const fileInputRef = useRef(null);
  const settingsBtnRef = useRef(null);
  const tabRefs = useRef([]);

  useEffect(() => {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(PROFILE_TAB_SESSION_KEY, activeTab);
      }
    } catch {
      // Ignora erro de sessionStorage
    }
  }, [activeTab]);

  // Hidrata avatar local do IndexedDB (api_cache) caso o perfil ainda não tenha avatarUrl/avatarIcon
  useEffect(() => {
    let cancelled = false;
    getRelationalApiCache('profile:local_avatar_v120')
      .then((res) => {
        if (cancelled || !res?.hit || !res.data) return;
        const patch = {};
        if (res.data.avatarUrl && !profile?.avatarUrl) {
          patch.avatarUrl = res.data.avatarUrl;
        }
        if (res.data.avatarIcon && !profile?.avatarIcon) {
          patch.avatarIcon = res.data.avatarIcon;
        }
        if (Object.keys(patch).length > 0) {
          onUpdateProfile?.(patch);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => setFeedback(null), 3000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const result = await onImportBackup?.(file);
    if (result?.ok) {
      setFeedback({
        type: 'success',
        text: `${profileCfg.backup.importSuccessPrefix} ${result.count}`,
      });
    } else if (result?.error) {
      setFeedback({ type: 'error', text: result.error });
    }
  };

  const backlogItems = useMemo(
    () => items.filter((item) => item && item.inBacklog !== false),
    [items]
  );

  const favoritesDomainWorks = useMemo(
    () => backlogItems.filter((item) => inferDomainFromWork(item) === favoritesDomain),
    [backlogItems, favoritesDomain]
  );

  const filteredSwapWorks = useMemo(() => {
    const cleanQ = pickerQuery.trim().toLowerCase();
    if (!cleanQ) return favoritesDomainWorks.slice(0, 16);
    return favoritesDomainWorks
      .filter((w) => {
        const hay = `${w.title || ''} ${w.originalTitle || ''} ${w.creator || ''} ${w.director || ''} ${w.author || ''}`.toLowerCase();
        return hay.includes(cleanQ);
      })
      .slice(0, 16);
  }, [favoritesDomainWorks, pickerQuery]);

  const favoritesVocab = useMemo(
    () => getDomainVocabulary(favoritesDomain),
    [favoritesDomain]
  );

  const top4Slots = useMemo(
    () => resolveTop4Favorites(items, favoritesDomain),
    [items, favoritesDomain]
  );

  const recentActivityWorks = useMemo(
    () => computeRecentActivityWorks(items, 8),
    [items]
  );

  const collectorMilestones = useMemo(
    () => computeCollectorMilestones(items),
    [items]
  );

  const profileMetrics = useMemo(() => computeProfileMetrics(items), [items]);
  const headerStats = useMemo(
    () => computeProfileHeaderStats(items, posts),
    [items, posts]
  );

  const normalizedActiveDomain = normalizeDomainId(activeDomain);

  const selectedPinIds = useMemo(
    () => normalizeProfilePins(profile?.profilePins),
    [profile?.profilePins]
  );

  const resolvedPins = useMemo(
    () =>
      resolveActiveProfilePins(selectedPinIds, items, {
        activeDomain: normalizedActiveDomain,
      }),
    [selectedPinIds, items, normalizedActiveDomain]
  );

  const activePinData = useMemo(
    () => resolvedPins.find((p) => p.id === activePinId) ?? null,
    [resolvedPins, activePinId]
  );

  const statsData = useMemo(() => {
    const completedCount = backlogItems.filter(
      (item) => item.status === 'completed'
    ).length;
    const platinumCount = backlogItems.filter((item) => item.isPlatinum).length;
    const totalMinutesWatched = backlogItems.reduce(
      (sum, item) => sum + getWatchedMinutes(item),
      0
    );
    const totalEpisodesWatched = backlogItems.reduce(
      (sum, item) => sum + getWatchedEpisodesCount(item),
      0
    );

    const { perMinute, perEpisode, perCompleted, perPlatinum, xpPerLevel } =
      profileCfg.xpConfig;
    const totalXp = Math.round(
      totalMinutesWatched * (perMinute ?? 0.25) +
        totalEpisodesWatched * (perEpisode ?? 12) +
        completedCount * perCompleted +
        platinumCount * perPlatinum
    );
    const level = Math.floor(totalXp / xpPerLevel) + 1;
    const currentLevelXp = totalXp % xpPerLevel;
    const xpPct = Math.round((currentLevelXp / xpPerLevel) * 100);

    return {
      level,
      totalXp,
      currentLevelXp,
      xpPerLevel,
      xpPct,
    };
  }, [backlogItems, profileCfg.xpConfig]);

  const selectedPost = useMemo(
    () => posts.find((p) => p.id === selectedPostId) ?? null,
    [posts, selectedPostId]
  );

  const selectedPostLinkedItem = useMemo(() => {
    const targetId = selectedPost?.workId ?? selectedPost?.itemId ?? null;
    if (!targetId) return null;
    return items.find((i) => i.id === targetId) ?? null;
  }, [items, selectedPost]);

  const calmMode = Boolean(profile?.calmMode);
  const gamificationEnabled = profile?.gamificationEnabled !== false && !calmMode;

  const titleEvaluation = useMemo(
    () =>
      evaluateReaderTitles({
        items,
        profile,
        readingSessions,
        streakCount,
        posts,
        wallPostsCount: 0,
        chatMessagesCount: 0,
        storedReaderBooksCount,
      }),
    [items, profile, readingSessions, streakCount, posts, storedReaderBooksCount]
  );

  const collectorIdentity = useMemo(
    () => resolveCollectorIdentity(profile, titleEvaluation, items),
    [profile, titleEvaluation, items]
  );

  const handleOpenInlineEdit = () => {
    setInlineName(collectorIdentity.displayName);
    setInlineHandle(collectorIdentity.handle);
    setInlineTitle(profile?.collectorTitle || '');
    setInlineBio(collectorIdentity.bio);
    setInlineEditing(true);
  };

  const handleSaveInlineEdit = (e) => {
    e?.preventDefault?.();
    const nextName = inlineName.trim() || 'Meu arquivo';
    const nextHandle = normalizeCollectorHandle(inlineHandle);
    const nextTitle = inlineTitle.trim().slice(0, 48);
    const nextBio = inlineBio.trim().slice(0, 220);
    onUpdateProfile?.({
      displayName: nextName,
      handle: nextHandle,
      collectorTitle: nextTitle,
      bio: nextBio,
    });
    setInlineEditing(false);
    playTactileSound('page');
    showToast({ message: 'Perfil atualizado.', type: 'success' });
  };

  const handlePinTitleBadge = (badge) => {
    const result = pinTitleBadge(profile, badge, titleEvaluation.catalog);
    if (!result.allowed) {
      showToast({
        message: result.reason || 'Conquiste esta insígnia antes de fixá-la.',
        type: 'info',
      });
      return;
    }
    onUpdateProfile?.({ activeTitleBadge: result.activeTitleBadge });
    setTitlesModalOpen(false);
  };

  const handleAssignTop4Slot = (slotNum, targetWork) => {
    if (!onUpdateItem || !targetWork?.id) return;
    const targetDomain = inferDomainFromWork(targetWork);
    const prevOccupant = backlogItems.find(
      (w) =>
        w.id !== targetWork.id &&
        inferDomainFromWork(w) === targetDomain &&
        Number(w.favoriteRank) === slotNum
    );
    if (prevOccupant) {
      onUpdateItem(prevOccupant.id, { favoriteRank: null });
    }
    onUpdateItem(targetWork.id, {
      favoriteRank: slotNum,
      isFavorite: true,
    });
    playTactileSound('complete');
    showToast({
      message: `"${targetWork.title}" fixado no Top #${slotNum} (${getDomainVocabulary(targetDomain).tabLabel}).`,
      type: 'success',
    });
    setPickerSlot(null);
    setPickerQuery('');
  };

  const handleClearTop4Slot = (slotNum) => {
    if (!onUpdateItem) return;
    const currentOccupant = favoritesDomainWorks.find(
      (w) => Number(w.favoriteRank) === slotNum
    );
    if (currentOccupant) {
      onUpdateItem(currentOccupant.id, { favoriteRank: null });
      showToast({
        message: `"${currentOccupant.title}" removido do Top #${slotNum}.`,
        type: 'info',
      });
    }
    setPickerSlot(null);
    setPickerQuery('');
  };

  const handleSavePins = (nextPins) => {
    onUpdateProfile?.({ profilePins: normalizeProfilePins(nextPins) });
    showToast({ message: 'Tops fixados atualizados.', type: 'success' });
  };

  const tabs = useMemo(
    () => [
      { id: 'posts', label: 'Publicações', icon: Grid3x3, testId: 'profile-tab-posts' },
      { id: 'collection', label: 'Coleção', icon: Bookmark, testId: 'profile-tab-collection' },
      { id: 'achievements', label: 'Conquistas', icon: Trophy, testId: 'profile-tab-achievements' },
    ],
    []
  );

  const resolvedActiveTab = PROFILE_TABS_IDS.includes(activeTab)
    ? activeTab
    : 'posts';

  const handleTabKeyDown = (e, idx) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (idx + dir + tabs.length) % tabs.length;
    setActiveTab(tabs[nextIdx].id);
    tabRefs.current[nextIdx]?.focus();
  };

  const ActiveDomainIcon = getDomainIcon(normalizedActiveDomain);
  const AvatarEmblemIcon =
    (profile?.avatarIcon && AVATAR_EMBLEM_COMPONENTS[profile.avatarIcon]) ||
    ActiveDomainIcon;

  return (
    <div className="space-y-4 pb-24" data-theme-mode={themeMode}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleFileChange}
        className="hidden"
      />

      {feedback && (
        <div
          role="status"
          className="rounded-[8px] border border-line bg-card px-3 py-2 text-xs text-ink"
        >
          {feedback.text}
        </div>
      )}

      {backupReminder?.shouldRemind && (
        <BackupReminderBanner
          daysWithoutBackup={backupReminder.daysWithoutBackup}
          onSaveBackupNow={onSaveBackupNow}
          onDismiss={onDismissBackupReminder}
        />
      )}

      {/* 1. CABEÇALHO CLEAN ESTILO FEED (avatar, nome, 3 números discretos, 1 linha bio, Publicar, Editar perfil, engrenagem) */}
      <header className="space-y-3.5 pt-1" data-testid="collector-identity-hero">
        {/* Linha superior: @handle + título + engrenagem */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              data-testid="collector-handle"
              className="truncate text-sm font-semibold text-ink"
            >
              {collectorIdentity.handle}
            </span>
            <button
              type="button"
              onClick={() =>
                gamificationEnabled ? setTitlesModalOpen(true) : handleOpenInlineEdit()
              }
              data-testid="collector-title-badge"
              className="inline-flex min-h-[32px] max-w-[180px] items-center gap-1 truncate rounded-full border border-line bg-card px-2.5 text-[11px] font-medium text-muted hover:border-muted hover:text-ink"
            >
              <Award className="h-3 w-3 shrink-0 text-accent" strokeWidth={1.75} />
              <span className="truncate">{collectorIdentity.collectorTitle}</span>
            </button>
          </div>

          <button
            ref={settingsBtnRef}
            type="button"
            data-testid="profile-settings-gear-btn"
            onClick={() => {
              hapticTap();
              setSettingsInitialTab(null);
              setSettingsOpen(true);
            }}
            aria-label="Configurações"
            aria-expanded={settingsOpen}
            title="Configurações"
            className={`relative flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] border transition-colors ${
              hasAnyAiConfigured
                ? 'border-line bg-card text-accent hover:border-muted'
                : 'border-line bg-card text-muted hover:border-muted hover:text-ink'
            }`}
          >
            <Settings className="h-4 w-4" strokeWidth={1.75} />
            {pwaCheckState === 'update_available' && (
              <span
                aria-hidden="true"
                className="absolute right-2 top-2 h-2 w-2 rounded-full bg-accent"
              />
            )}
          </button>
        </div>

        {/* Linha Avatar + 3 números discretos (Obras · Publicações · Média em pt-BR) */}
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setEditModalOpen(true)}
            aria-label="Personalizar avatar"
            className="group relative flex h-18 w-18 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line bg-card text-accent transition-transform hover:scale-[1.02] sm:h-20 sm:w-20"
          >
            {profile?.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={collectorIdentity.displayName}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-elevated text-accent">
                <AvatarEmblemIcon className="h-7 w-7" strokeWidth={1.5} />
              </div>
            )}
            <span className="absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-[6px] bg-black/75 text-white opacity-90">
              <Camera className="h-3 w-3" strokeWidth={1.5} />
            </span>
          </button>

          <div
            data-testid="profile-header-stats"
            className="grid flex-1 grid-cols-3 gap-2 text-center tabular-nums"
          >
            <div className="flex flex-col items-center justify-center py-1">
              <span
                data-testid="profile-stat-works"
                className="text-base font-bold leading-tight text-ink"
              >
                {headerStats.worksCount}
              </span>
              <span className="text-[11px] text-subtle">Obras</span>
            </div>

            <div className="flex flex-col items-center justify-center py-1">
              <span
                data-testid="profile-stat-posts"
                className="text-base font-bold leading-tight text-ink"
              >
                {headerStats.postsCount}
              </span>
              <span className="text-[11px] text-subtle">Publicações</span>
            </div>

            <div className="flex flex-col items-center justify-center py-1">
              <span
                data-testid="profile-stat-average"
                aria-label={
                  headerStats.averageStars !== null
                    ? `Média ${headerStats.averageLabel} de 5 estrelas em ${profileMetrics.ratedWorksCount} obras avaliadas`
                    : 'Sem média calculada ainda'
                }
                className="text-base font-bold leading-tight text-ink"
              >
                {headerStats.averageLabel}
              </span>
              <span className="text-[11px] text-subtle">Média</span>
            </div>
          </div>
        </div>

        {/* Nome + 1 linha de bio OU formulário de edição inline */}
        {inlineEditing ? (
          <form
            onSubmit={handleSaveInlineEdit}
            data-testid="inline-identity-form"
            className="space-y-3 rounded-[12px] border border-line bg-card p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-ink">Editar perfil</p>
              <button
                type="button"
                onClick={() => {
                  setInlineEditing(false);
                  setEditModalOpen(true);
                }}
                className="inline-flex min-h-[44px] items-center gap-1 text-xs font-medium text-muted underline underline-offset-2 hover:text-ink"
              >
                <Camera className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Trocar avatar</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Nome
                </span>
                <input
                  type="text"
                  value={inlineName}
                  onChange={(e) => setInlineName(e.target.value)}
                  maxLength={48}
                  placeholder="Meu arquivo"
                  aria-label="Nome do perfil"
                  className="min-h-[44px] w-full rounded-[8px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Arroba (@handle)
                </span>
                <input
                  type="text"
                  value={inlineHandle}
                  onChange={(e) => setInlineHandle(e.target.value)}
                  maxLength={32}
                  placeholder="@meu-arquivo"
                  aria-label="Arroba do perfil"
                  className="min-h-[44px] w-full rounded-[8px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">
                Título (opcional)
              </span>
              <input
                type="text"
                value={inlineTitle}
                onChange={(e) => setInlineTitle(e.target.value)}
                maxLength={48}
                placeholder={collectorIdentity.collectorTitle}
                aria-label="Título de colecionador"
                className="min-h-[44px] w-full rounded-[8px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">
                Bio curta
              </span>
              <input
                type="text"
                value={inlineBio}
                onChange={(e) => setInlineBio(e.target.value)}
                maxLength={140}
                placeholder="Filmes, livros, games e discos que marcaram sua trajetória..."
                aria-label="Bio curta"
                className="min-h-[44px] w-full rounded-[8px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setInlineEditing(false)}
                className="min-h-[44px] rounded-[8px] border border-line bg-app px-4 text-xs font-medium text-muted hover:text-ink"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-90"
              >
                <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Salvar</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-1">
            <h1
              className="font-editorial truncate text-lg font-bold text-ink"
              style={{ letterSpacing: '-0.02em', lineHeight: 1.2 }}
            >
              {collectorIdentity.displayName}
            </h1>
            {collectorIdentity.bio && (
              <p
                data-testid="profile-header-bio"
                className="line-clamp-1 text-xs text-muted"
              >
                {collectorIdentity.bio}
              </p>
            )}
          </div>
        )}

        {/* Ação primária ("Publicar") + secundária ("Editar perfil") */}
        <div className="flex items-center gap-2">
          {onOpenJournalComposer && (
            <button
              type="button"
              data-testid="profile-quick-post-btn"
              onClick={() => {
                hapticTap();
                onOpenJournalComposer(null);
              }}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-accent px-4 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90"
            >
              <Plus className="h-4 w-4" strokeWidth={2} />
              <span>Publicar</span>
            </button>
          )}

          <button
            type="button"
            data-testid="inline-identity-edit-btn"
            onClick={() => {
              hapticTap();
              if (inlineEditing) {
                setInlineEditing(false);
              } else {
                handleOpenInlineEdit();
              }
            }}
            aria-expanded={inlineEditing}
            className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border px-4 text-xs font-medium transition-colors ${
              inlineEditing
                ? 'border-accent bg-accent text-accent-ink'
                : 'border-line bg-card text-ink hover:border-muted'
            }`}
          >
            <PenLine className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>{inlineEditing ? 'Fechar edição' : profileCfg.editProfileLabel}</span>
          </button>
        </div>
      </header>

      {/* 2. ABAS POR ÍCONE (UMA POR VEZ): Publicações · Coleção · Conquistas */}
      <section className="-mx-4 sm:-mx-6">
        <div
          role="tablist"
          aria-label="Seções do perfil"
          data-testid="profile-icon-tabs"
          className="grid grid-cols-3 border-y border-line"
        >
          {tabs.map((tab, idx) => {
            const TabIcon = tab.icon;
            const isActive = resolvedActiveTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                data-testid={tab.testId}
                aria-selected={isActive}
                aria-label={tab.label}
                tabIndex={isActive ? 0 : -1}
                onClick={() => {
                  hapticTap();
                  setActiveTab(tab.id);
                }}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 px-2 py-2 transition-colors ${
                  isActive ? 'text-ink' : 'text-subtle hover:text-ink'
                }`}
              >
                <TabIcon
                  className={`h-4 w-4 ${isActive ? 'text-accent' : ''}`}
                  strokeWidth={isActive ? 2 : 1.75}
                />
                <span className="text-[11px] font-medium">{tab.label}</span>
                {isActive && (
                  <span className="absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-accent" />
                )}
              </button>
            );
          })}
        </div>

        {/* ABA 1: PUBLICAÇÕES (Grade 3 colunas com Pins primeiro + Carrossel) */}
        {resolvedActiveTab === 'posts' && (
          <div className="pt-3">
            <ProfilePostsGrid
              pins={resolvedPins}
              posts={posts}
              items={items}
              onOpenPin={(pin) => setActivePinId(pin.id)}
              onOpenPost={(post) => setSelectedPostId(post.id)}
              onManagePins={() => setPinsSheetOpen(true)}
              onOpenComposer={onOpenJournalComposer}
            />
          </div>
        )}

        {/* ABA 2: COLEÇÃO (Linha Minha Biblioteca + Vitrine Top 4) */}
        {resolvedActiveTab === 'collection' && (
          <div
            className="space-y-5 px-4 pt-4 sm:px-6"
            data-testid="profile-collection-tab-panel"
          >
            {/* Minha Biblioteca — 1 única linha */}
            <div data-testid="profile-library-summary-row">
              <NativeGroupedList>
                <NativeRow
                  icon={BookOpen}
                  title="Minha Biblioteca"
                  detail={`${librarySummary.totalBooks} ${librarySummary.totalBooks === 1 ? 'livro' : 'livros'} · ${librarySummary.avgReadPct}% lidos`}
                  accessory="Abrir"
                  chevron
                  onClick={() => {
                    hapticTap();
                    onOpenDedicatedLibrary?.();
                  }}
                />
              </NativeGroupedList>
            </div>

            {/* Vitrine Top 4 (Favoritos da Vida, favorite_rank 1..4) */}
            <section
              aria-label={favoritesVocab.favoritesTitle}
              data-testid="collector-top4-showcase"
              className="space-y-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  {favoritesVocab.favoritesTitle}
                </h2>
                <span className="text-xs tabular-nums text-subtle">
                  {top4Slots.filter((s) => Boolean(s.work)).length}/4 fixados
                </span>
              </div>

              <div
                role="tablist"
                aria-label="Domínios da Vitrine Top 4"
                className="grid grid-cols-4 gap-1.5"
              >
                {OMNIPRISM_DOMAINS.map((dom) => {
                  const isFavTabActive = favoritesDomain === dom.id;
                  return (
                    <button
                      key={dom.id}
                      type="button"
                      role="tab"
                      aria-selected={isFavTabActive}
                      onClick={() => {
                        hapticTap();
                        setFavoritesDomain(dom.id);
                        setPickerSlot(null);
                        setPickerQuery('');
                      }}
                      className={`min-h-[44px] rounded-[10px] border px-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        isFavTabActive
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line bg-card text-muted hover:text-ink'
                      }`}
                    >
                      {dom.tabLabel}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {top4Slots.map(({ slot, work }) => {
                  const isEditingSlot = pickerSlot === slot;
                  const ratioClass =
                    favoritesDomain === 'music' ? 'aspect-square' : 'aspect-[2/3]';
                  return work ? (
                    <div
                      key={`top4-slot-${slot}`}
                      className="group flex flex-col justify-between"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectItem?.(work)}
                        className={`relative w-full overflow-hidden rounded-[8px] text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          isEditingSlot ? 'ring-2 ring-accent' : ''
                        }`}
                      >
                        <CoverArt
                          item={work}
                          compact
                          className={`${ratioClass} w-full rounded-[8px] object-cover`}
                        />
                      </button>

                      <div className="mt-1.5 flex items-center justify-between gap-1">
                        <p className="font-editorial min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                          <span className="mr-1 font-sans text-[11px] tabular-nums text-subtle">
                            #{slot}
                          </span>
                          {work.title}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setPickerQuery('');
                            setPickerSlot((curr) => (curr === slot ? null : slot));
                          }}
                          aria-label={`Trocar favorito #${slot}`}
                          aria-expanded={isEditingSlot}
                          className={`min-h-[44px] shrink-0 px-1.5 text-xs font-medium transition-colors ${
                            isEditingSlot ? 'text-accent' : 'text-muted hover:text-ink'
                          }`}
                        >
                          {isEditingSlot ? 'Fechar' : 'Trocar'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      key={`top4-slot-${slot}`}
                      type="button"
                      onClick={() => {
                        setPickerQuery('');
                        setPickerSlot((curr) => (curr === slot ? null : slot));
                      }}
                      aria-expanded={isEditingSlot}
                      className={`flex ${ratioClass} min-h-[44px] w-full flex-col items-center justify-center gap-1.5 rounded-[8px] border p-3 text-center transition-colors ${
                        isEditingSlot
                          ? 'border-accent bg-elevated'
                          : 'border-line bg-card hover:border-muted'
                      }`}
                    >
                      <Plus className="h-4 w-4 text-muted" strokeWidth={1.5} />
                      <span className="text-xs font-medium text-ink">
                        Escolher favorito
                      </span>
                      <span className="text-[11px] tabular-nums text-subtle">
                        #{slot}
                      </span>
                    </button>
                  );
                })}
              </div>

              {pickerSlot !== null && (
                <div
                  data-testid="top4-inline-swap-panel"
                  className="space-y-3 rounded-[12px] border border-line bg-card p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold tabular-nums text-ink">
                        Trocar posição #{pickerSlot} · {favoritesVocab.tabLabel}
                      </p>
                      <p className="text-[11px] text-muted">
                        Toque em uma obra para fixar imediatamente na vitrine
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {favoritesDomainWorks.some(
                        (w) => Number(w.favoriteRank) === pickerSlot
                      ) && (
                        <button
                          type="button"
                          onClick={() => handleClearTop4Slot(pickerSlot)}
                          className="min-h-[44px] rounded-[8px] border border-line bg-app px-3 text-xs font-medium text-muted hover:text-ink"
                        >
                          Limpar #{pickerSlot}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setPickerSlot(null);
                          setPickerQuery('');
                        }}
                        aria-label="Fechar troca da vitrine"
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-line bg-app text-muted hover:text-ink"
                      >
                        <X className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>

                  {favoritesDomainWorks.length > 4 && (
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle"
                        strokeWidth={1.5}
                      />
                      <input
                        type="search"
                        value={pickerQuery}
                        onChange={(e) => setPickerQuery(e.target.value)}
                        placeholder={`Filtrar em ${favoritesVocab.tabLabel}...`}
                        aria-label={`Filtrar obras de ${favoritesVocab.tabLabel}`}
                        className="min-h-[44px] w-full rounded-[8px] border border-line bg-app pl-9 pr-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                      />
                    </div>
                  )}

                  {filteredSwapWorks.length === 0 ? (
                    <p className="py-3 text-xs text-muted">
                      {favoritesDomainWorks.length === 0
                        ? `Catalogue obras em ${favoritesVocab.tabLabel} para montar sua vitrine Top 4.`
                        : 'Nenhuma obra encontrada com esse filtro.'}
                    </p>
                  ) : (
                    <div className="max-h-64 divide-y divide-line overflow-y-auto border-y border-line no-scrollbar">
                      {filteredSwapWorks.map((work) => {
                        const isCurrent = Number(work.favoriteRank) === pickerSlot;
                        return (
                          <button
                            key={work.id}
                            type="button"
                            onClick={() => handleAssignTop4Slot(pickerSlot, work)}
                            className={`flex min-h-[52px] w-full items-center justify-between gap-3 px-1.5 py-2 text-left transition-colors hover:bg-app ${
                              isCurrent ? 'bg-elevated' : ''
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <CoverArt
                                item={work}
                                compact
                                className={`w-8 shrink-0 rounded-[6px] ${
                                  favoritesDomain === 'music'
                                    ? 'aspect-square'
                                    : 'aspect-[2/3]'
                                }`}
                              />
                              <div className="min-w-0">
                                <p className="font-editorial truncate text-xs font-semibold text-ink">
                                  {work.title}
                                </p>
                                <p className="truncate text-[11px] tabular-nums text-muted">
                                  {[
                                    work.creator ||
                                      work.director ||
                                      work.author ||
                                      work.studio,
                                    work.releaseYear,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              </div>
                            </div>
                            <span
                              className={`shrink-0 text-[11px] font-semibold tabular-nums ${
                                isCurrent ? 'text-accent' : 'text-muted'
                              }`}
                            >
                              {isCurrent ? `Atual #${pickerSlot}` : `Fixar #${pickerSlot}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ABA 3: CONQUISTAS (Seção única de Marcos + Insígnias/Passaporte + Atividade Recente) */}
        {resolvedActiveTab === 'achievements' && (
          <div
            className="space-y-4 px-4 pt-4 sm:px-6"
            data-testid="profile-achievements-tab-panel"
          >
            <section
              aria-label="Conquistas"
              data-testid="profile-achievements-section"
              className="space-y-3"
            >
              <div data-testid="collector-milestones-shelf">
                <NativeGroupedList header="Conquistas">
                  <div data-testid="milestone-platinums">
                    <NativeRow
                      icon={Trophy}
                      title="Platinas / 100%"
                      detail={
                        collectorMilestones.platinums.works.length > 0
                          ? collectorMilestones.platinums.works
                              .slice(0, 2)
                              .map((g) => g.title)
                              .join(' · ')
                          : 'Conclua um jogo em 100% / Platina'
                      }
                      accessory={
                        <span className="font-semibold tabular-nums text-ink">
                          {collectorMilestones.platinums.count}
                        </span>
                      }
                      onClick={
                        collectorMilestones.platinums.works[0]
                          ? () => onSelectItem?.(collectorMilestones.platinums.works[0])
                          : undefined
                      }
                    />
                  </div>
                  <div data-testid="milestone-sagas">
                    <NativeRow
                      icon={Layers}
                      iconTone="muted"
                      title="Sagas Concluídas"
                      detail={
                        collectorMilestones.completedSagas.sagas.length > 0
                          ? collectorMilestones.completedSagas.sagas
                              .slice(0, 2)
                              .map((s) => `${s.name} (${s.completedCount}/${s.totalCount})`)
                              .join(' · ')
                          : 'Finalize uma franquia principal'
                      }
                      accessory={
                        <span className="font-semibold tabular-nums text-ink">
                          {collectorMilestones.completedSagas.count}
                        </span>
                      }
                      onClick={
                        collectorMilestones.completedSagas.sagas[0]?.coverWork
                          ? () =>
                              onSelectItem?.(
                                collectorMilestones.completedSagas.sagas[0].coverWork
                              )
                          : undefined
                      }
                    />
                  </div>
                  <div data-testid="milestone-discographies">
                    <NativeRow
                      icon={Disc3}
                      iconTone="muted"
                      title="Discografias Completas"
                      detail={
                        collectorMilestones.completedDiscographies.artists.length > 0
                          ? collectorMilestones.completedDiscographies.artists
                              .slice(0, 2)
                              .map((a) => `${a.artist} (${a.completedCount})`)
                              .join(' · ')
                          : 'Complete álbuns de estúdio de um artista'
                      }
                      accessory={
                        <span className="font-semibold tabular-nums text-ink">
                          {collectorMilestones.completedDiscographies.count}
                        </span>
                      }
                      onClick={
                        collectorMilestones.completedDiscographies.artists[0]?.coverWork
                          ? () =>
                              onSelectItem?.(
                                collectorMilestones.completedDiscographies.artists[0]
                                  .coverWork
                              )
                          : undefined
                      }
                    />
                  </div>
                  <div data-testid="milestone-lifeworks">
                    <NativeRow
                      icon={Award}
                      title="Obras da Vida"
                      detail={
                        collectorMilestones.lifeWorks.works.length > 0
                          ? collectorMilestones.lifeWorks.works
                              .slice(0, 2)
                              .map((w) => w.title)
                              .join(' · ')
                          : 'Marque obras que definem seu gosto'
                      }
                      accessory={
                        <span className="font-semibold tabular-nums text-ink">
                          {collectorMilestones.lifeWorks.count}
                        </span>
                      }
                      onClick={
                        collectorMilestones.lifeWorks.works[0]
                          ? () => onSelectItem?.(collectorMilestones.lifeWorks.works[0])
                          : undefined
                      }
                    />
                  </div>
                  <NativeRow
                    icon={Zap}
                    title={
                      calmMode ? 'Passaporte do Colecionador' : 'Insígnias & Passaporte'
                    }
                    detail={
                      gamificationEnabled
                        ? `${profileCfg.levelPrefix} ${statsData.level} · ${titleEvaluation.unlockedCount}/${titleEvaluation.totalCount} insígnias`
                        : calmMode
                          ? 'Modo Calmo ativo'
                          : 'Gamificação desativada'
                    }
                    accessory={achievementsOpen ? 'Ocultar' : 'Ver'}
                    chevron
                    onClick={() => {
                      hapticTap();
                      setAchievementsOpen((prev) => !prev);
                    }}
                  />
                </NativeGroupedList>
              </div>

              {achievementsOpen && (
                <Suspense
                  fallback={
                    <div className="pt-1">
                      <NativeSkeleton variant="row" count={2} />
                    </div>
                  }
                >
                  <div className="space-y-3 pt-1">
                    <ReaderPassportWidget
                      items={items}
                      posts={posts}
                      streakCount={streakCount}
                    />

                    {!gamificationEnabled ? (
                      <p className="border-y border-line py-4 text-xs text-muted">
                        {calmMode
                          ? 'Modo Calmo ativo: XP e contadores numéricos permanecem ocultos.'
                          : 'Gamificação desativada nas configurações do perfil.'}
                      </p>
                    ) : (
                      <>
                        <div className="space-y-2 rounded-[12px] border border-line bg-card p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                              <span className="inline-flex items-center gap-1 rounded-[6px] bg-accent px-2 py-0.5 text-[11px] font-bold tabular-nums text-accent-ink">
                                <Zap className="h-3 w-3" strokeWidth={1.5} />
                                {profileCfg.levelPrefix} {statsData.level}
                              </span>
                              <span className="font-medium tabular-nums text-muted">
                                {titleEvaluation.unlockedCount}/{titleEvaluation.totalCount}{' '}
                                insígnias
                              </span>
                            </span>
                            <span className="text-[11px] tabular-nums text-subtle">
                              {statsData.currentLevelXp}/{statsData.xpPerLevel} XP
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label="Progresso de XP do espectador"
                            aria-valuemin={0}
                            aria-valuemax={statsData.xpPerLevel}
                            aria-valuenow={statsData.currentLevelXp}
                            className="h-1 w-full overflow-hidden rounded-full bg-line"
                          >
                            <div
                              className="h-full bg-accent transition-all duration-300"
                              style={{ width: `${Math.max(4, statsData.xpPct)}%` }}
                            />
                          </div>
                        </div>

                        <BadgesGallery
                          evaluation={titleEvaluation}
                          onSelectAutoMode={() =>
                            onUpdateProfile?.({ activeTitleBadge: 'auto' })
                          }
                          onPinTitleBadge={handlePinTitleBadge}
                        />
                      </>
                    )}
                  </div>
                </Suspense>
              )}
            </section>

            {/* Atividade Recente */}
            {recentActivityWorks.length > 0 ? (
              <section aria-label="Atividade Recente" className="space-y-3">
                <NativeGroupedList>
                  <NativeRow
                    icon={Star}
                    iconTone="muted"
                    title="Atividade Recente"
                    detail={`Últimas ${recentActivityWorks.length} obras`}
                    accessory={recentActivityOpen ? 'Ocultar' : 'Ver'}
                    chevron
                    onClick={() => {
                      hapticTap();
                      setRecentActivityOpen((prev) => !prev);
                    }}
                  />
                </NativeGroupedList>

                {recentActivityOpen && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
                    {recentActivityWorks.map(
                      ({ id, work, rating, critiqueBadge, hasNotes, hasScene }) => {
                        const isMusicWork = inferDomainFromWork(work) === 'music';
                        return (
                          <button
                            key={`recent-${id}`}
                            type="button"
                            onClick={() => onSelectItem?.(work)}
                            className="group flex flex-col rounded-[6px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            <div
                              className={`relative ${
                                isMusicWork ? 'aspect-square' : 'aspect-[2/3]'
                              } w-full overflow-hidden rounded-[6px] bg-app`}
                            >
                              <CoverArt
                                item={work}
                                compact
                                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                              />
                            </div>

                            <p className="font-editorial mt-1.5 truncate text-xs font-semibold text-ink group-hover:text-accent">
                              {work.title}
                            </p>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums text-muted">
                              {rating !== null && (
                                <span className="inline-flex items-center gap-0.5 font-semibold text-ink">
                                  <Star
                                    className="h-3 w-3 text-accent"
                                    strokeWidth={1.5}
                                    fill="currentColor"
                                  />
                                  <span>{rating}</span>
                                </span>
                              )}
                              {hasScene && (
                                <Quote
                                  className="h-3 w-3 text-subtle"
                                  strokeWidth={1.5}
                                  aria-label="Possui cena favorita"
                                />
                              )}
                              {hasNotes && (
                                <PenLine
                                  className="h-3 w-3 text-subtle"
                                  strokeWidth={1.5}
                                  aria-label="Possui anotação pessoal"
                                />
                              )}
                            </div>
                            {critiqueBadge && (
                              <span className="truncate text-[10px] text-subtle">
                                {critiqueBadge.label}
                              </span>
                            )}
                          </button>
                        );
                      }
                    )}
                  </div>
                )}
              </section>
            ) : (
              <div className="rounded-[12px] border border-line bg-card">
                <NativeEmptyState
                  icon={Trophy}
                  title="Sem atividade recente"
                  description="Avalie ou conclua obras na Estante para ver sua atividade recente aqui."
                  actionLabel={
                    typeof onOpenJournalComposer === 'function'
                      ? 'Nova publicação'
                      : undefined
                  }
                  onAction={
                    typeof onOpenJournalComposer === 'function'
                      ? () => {
                          hapticTap();
                          onOpenJournalComposer();
                        }
                      : undefined
                  }
                />
              </div>
            )}
          </div>
        )}
      </section>

      <Suspense fallback={null}>
        {settingsOpen && (
          <ProfileSettingsDrawer
            isOpen={settingsOpen}
            onClose={() => {
              setSettingsOpen(false);
              setSettingsInitialTab(null);
            }}
            returnFocusRef={settingsBtnRef}
            items={items}
            initialTab={settingsInitialTab}
            profile={profile}
            cloudState={cloudState}
            onOpenReleaseNotes={() => setReleaseModalOpen(true)}
            soundOn={soundOn}
            onToggleSound={() => {
              const next = !soundOn;
              setSoundEnabled(next);
              setSoundOn(next);
              if (next) playTactileSound('tap');
            }}
            onOpenAuthModal={onOpenAuthModal || onOpenCloudModal}
            onOpenCloudModal={onOpenCloudModal}
            onOpenDedicatedLibrary={onOpenDedicatedLibrary}
            onUpdateProfile={onUpdateProfile}
            themeProps={themeProps}
            onReopenOnboarding={onReopenOnboarding}
            onOpenGeminiSettings={onOpenGeminiSettings}
            onExportBackup={onExportBackup}
            onOpenBackupModal={onOpenBackupModal}
            onOpenImportCatalog={onOpenImportCatalog}
            onOpenShortcuts={onOpenShortcuts}
            onOpenAboutCredits={onOpenAboutCredits}
            onOpenNativeGallery={onOpenNativeGallery}
            pwaCheckState={pwaCheckState}
            pwaRemoteVersion={pwaRemoteVersion}
            onCheckPwaUpdate={onCheckPwaUpdate}
            onApplyPwaUpdate={onApplyPwaUpdate}
            aiPanelSlot={
              <Suspense fallback={null}>
                <AiProvidersPanel
                  keys={resolvedAiConfig.keys}
                  preferences={resolvedAiConfig.preferences}
                  onSaveKey={(providerId, val) => {
                    const saved = resolvedAiConfig.saveProviderKey(providerId, val);
                    if (providerId === 'gemini') onSaveGeminiKey?.(saved);
                    return saved;
                  }}
                  onClearKey={(providerId) => {
                    resolvedAiConfig.clearProviderKey(providerId);
                    if (providerId === 'gemini') onSaveGeminiKey?.('');
                  }}
                  onUpdatePreferences={(next) => resolvedAiConfig.updatePreferences(next)}
                />
              </Suspense>
            }
          />
        )}
      </Suspense>

      <ProfileEditModal
        isOpen={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        profile={profile}
        onSave={onUpdateProfile}
      />

      <Suspense fallback={null}>
        {titlesModalOpen && (
          <TitlesBadgesModal
            isOpen={titlesModalOpen}
            onClose={() => setTitlesModalOpen(false)}
            evaluation={titleEvaluation}
            onSelectAutoMode={() => {
              onUpdateProfile?.({ activeTitleBadge: 'auto' });
              setTitlesModalOpen(false);
            }}
            onPinTitleBadge={handlePinTitleBadge}
          />
        )}

        {selectedPost && (
          <PostDetailModal
            post={selectedPost}
            profile={profile}
            linkedItem={selectedPostLinkedItem}
            onClose={() => setSelectedPostId(null)}
            onSelectItem={onSelectItem}
            onEditPost={(postToEdit) => {
              setSelectedPostId(null);
              onEditPost?.(postToEdit);
            }}
            onDeletePost={onDeletePost}
            onAddComment={onAddPostComment}
            onDeleteComment={onDeletePostComment}
          />
        )}

        {pinsSheetOpen && (
          <ProfilePinsSheet
            isOpen={pinsSheetOpen}
            onClose={() => setPinsSheetOpen(false)}
            selectedPinIds={selectedPinIds}
            items={items}
            activeDomain={normalizedActiveDomain}
            onSavePins={handleSavePins}
          />
        )}

        {activePinData && (
          <ProfilePinCarouselModal
            pin={activePinData}
            onClose={() => setActivePinId(null)}
            onSelectWork={onSelectItem}
          />
        )}
      </Suspense>

      <footer className="flex flex-wrap items-center justify-center gap-3 pt-1 text-center">
        <button
          type="button"
          onClick={() => setReleaseModalOpen(true)}
          className="min-h-[44px] px-2 text-[11px] tabular-nums text-subtle underline-offset-2 hover:text-ink hover:underline"
        >
          OmniPrism {CODICE_RELEASE.label}
        </button>
        {onOpenAboutCredits && (
          <button
            type="button"
            onClick={onOpenAboutCredits}
            className="min-h-[44px] px-2 text-[11px] text-subtle underline-offset-2 hover:text-ink hover:underline"
          >
            Sobre / Créditos &amp; Fontes
          </button>
        )}
      </footer>

      <Suspense fallback={null}>
        {releaseModalOpen && (
          <ReleaseHistoryModal
            isOpen={releaseModalOpen}
            onClose={() => setReleaseModalOpen(false)}
          />
        )}
      </Suspense>
    </div>
  );
}
