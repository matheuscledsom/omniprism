import {
  Bookmark,
  Check,
  CheckSquare,
  Copy,
  Dices,
  Disc3,
  ExternalLink,
  FolderPlus,
  LayoutGrid,
  LayoutList,
  Library,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  SlidersHorizontal,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  Suspense,
  lazy,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CoverArt } from '../components/CoverArt';
import { DomainSwitcherBar } from '../components/DomainSwitcherBar';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { StarRatingDisplay } from '../components/StarRatingPicker';
import { StatusBadge } from '../components/StatusBadge';
import { WorkCard } from '../components/WorkCard';
import { NativeContextMenu } from '../components/native/NativeContextMenu';
import { NativeEmptyState } from '../components/native/NativeEmptyState';
import { NativePullToRefresh } from '../components/native/NativePullToRefresh';
import { NativeSegmentedControl } from '../components/native/NativeSegmentedControl';
import { NativeSkeleton } from '../components/native/NativeSkeleton';
import { NativeSwipeActions } from '../components/native/NativeSwipeActions';
import {
  OMNIPRISM_DOMAINS,
  domainConfig,
  getDomainMeta,
  getDomainVocabulary,
  getMediaTypesForDomain,
  getStatusConfigForDomain,
  getStatusListForDomain,
  getWorkTypeLabel,
  inferDomainFromWork,
  normalizeDomainId,
  normalizeWorkTypeForDomain,
} from '../config/domainConfig';
import {
  getFeatureFlags,
  subscribeFeatureFlags,
} from '../config/featureFlags';
import { isFlagEnabled } from '../config/flags';
import { useToast } from '../context/ToastContext';
import { hasPhysicalOwnership } from '../lib/akashicFields';
import { buildDeduplicatedListDetailLine } from '../lib/listRowMetadata';
import { buildEditionLinkPatch } from '../lib/bookEditions';
import { computeOneTapCardProgressPatch } from '../lib/quickProgress';
import {
  buildWorldAdvancedFilterGroups,
  listActiveWorldAdvancedFilterChips,
  matchesWorldAdvancedFilters,
} from '../lib/worldExperienceHelpers';
import {
  CATALOG_PAGE_BATCH_SIZE,
  computeCatalogVisibleSlice,
} from '../lib/catalogPagination';
import { hapticSuccess, hapticTap, hapticWarning } from '../lib/haptics';
import {
  createSavedView,
  deleteSavedView,
  loadSavedViews,
  registerSavedViewCommands,
  renameSavedView,
  restoreSavedView,
} from '../lib/savedViews';
import { searchCinemaMedia } from '../services/cinemaApi';
import {
  detectCatalogDuplicates,
  mergeDuplicateWorksManual,
} from '../services/relationalDb';
import {
  formatCatalogCardFormatBadge,
  formatFlexibleProgressMetric,
  getDisplayTitles,
  getHypeMeta,
  getTodayLocalISO,
  getWatchedMinutes,
} from '../utils/backlogHelpers';
import {
  filterWorksByCollection,
  sortWorksInCollection,
} from '../utils/collections';
import {
  WORKER_ITEM_THRESHOLD,
  queryLibraryIndex,
} from '../workers/searchIndexClient';

const CollectionManagerSheet = lazy(() =>
  import('../components/list/CollectionManagerSheet').then((m) => ({
    default: m.CollectionManagerSheet,
  }))
);
const DuplicatesComparisonSheet = lazy(() =>
  import('../components/list/DuplicatesComparisonSheet').then((m) => ({
    default: m.DuplicatesComparisonSheet,
  }))
);
const ListFilterSheet = lazy(() =>
  import('../components/list/ListFilterSheet').then((m) => ({
    default: m.ListFilterSheet,
  }))
);
const SavedViewsSheet = lazy(() =>
  import('../components/list/SavedViewsSheet').then((m) => ({
    default: m.SavedViewsSheet,
  }))
);
const SpineRenderer = lazy(() =>
  import('../graphics/SpineRenderer').then((m) => ({
    default: m.SpineRenderer,
  }))
);
const WorkQuickContextSheet = lazy(() =>
  import('../components/list/WorkQuickContextSheet').then((m) => ({
    default: m.WorkQuickContextSheet,
  }))
);
const SmartOrganizeSheet = lazy(() =>
  import('../components/list/SmartOrganizeSheet').then((m) => ({
    default: m.SmartOrganizeSheet,
  }))
);
const CollectionsShelfView = lazy(() =>
  import('../components/collections/CollectionsShelfView').then((m) => ({
    default: m.CollectionsShelfView,
  }))
);
const CollectionDetailSheet = lazy(() =>
  import('../components/collections/CollectionDetailSheet').then((m) => ({
    default: m.CollectionDetailSheet,
  }))
);
const CreateOrEditCollectionSheet = lazy(() =>
  import('../components/collections/CreateOrEditCollectionSheet').then((m) => ({
    default: m.CreateOrEditCollectionSheet,
  }))
);
const EntitySheetModal = lazy(() =>
  import('../components/EntitySheetModal').then((m) => ({
    default: m.EntitySheetModal,
  }))
);
const MusicDiscographyView = lazy(() =>
  import('../components/MusicDiscographyView').then((m) => ({
    default: m.MusicDiscographyView,
  }))
);
const OfflineBookPickerModal = lazy(() =>
  import('../components/OfflineBookPickerModal').then((m) => ({
    default: m.OfflineBookPickerModal,
  }))
);

const VIEW_MODE_STORAGE_KEY = 'cine_codice_list_view_mode_v1';
const TITLE_MODE_STORAGE_KEY = 'cine_codice_list_title_mode_v1';
const FOLDERS_LAYOUT_STORAGE_KEY = 'omniprism_folders_layout_v1';

const TITLE_MODES = [
  { id: 'bilingual', label: 'Bilíngue' },
  { id: 'pt', label: 'PT-BR' },
  { id: 'original', label: 'Original' },
];

const VIEW_MODES = [
  { id: 'grid', label: 'Grade', icon: LayoutGrid },
  { id: 'detailed', label: 'Lista', icon: LayoutList },
  { id: 'shelf', label: 'Estante', icon: Library },
];

const LIST_WINDOW_BATCH = CATALOG_PAGE_BATCH_SIZE;
export { formatCatalogCardFormatBadge };

function loadSavedTitleMode() {
  try {
    const val = localStorage.getItem(TITLE_MODE_STORAGE_KEY);
    return TITLE_MODES.some((m) => m.id === val) ? val : 'bilingual';
  } catch {
    return 'bilingual';
  }
}

function loadSavedViewMode() {
  try {
    const val = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (val === 'shelf' && !isFlagEnabled('spineShelf')) return 'grid';
    if (val === 'discography') return 'discography';
    return VIEW_MODES.some((m) => m.id === val) ? val : 'grid';
  } catch {
    return 'grid';
  }
}

function loadSavedFoldersLayout() {
  try {
    const val = localStorage.getItem(FOLDERS_LAYOUT_STORAGE_KEY);
    return val === 'mosaic' ? 'mosaic' : 'strip';
  } catch {
    return 'strip';
  }
}

export function ListScreen({
  items = [],
  profile = null,
  collections = [],
  visualFolders = [],
  activeDomain = 'cinema',
  onSelectDomain,
  themeMode = 'dark',
  onCreateCollection,
  onDeleteCollection,
  onMoveCollection,
  onMoveCollectionWork,
  onSaveVisualFolder,
  onDeleteVisualFolder,
  onTogglePinVisualFolder,
  onAssignWorksToVisualFolder,
  onReorderVisualFolderWorks,
  onBatchUpdateItems,
  onBatchRemoveItems,
  onRestoreRemovedItems,
  onUpdateItem,
  onStartPickedWork,
  onSelectItem,
  onOpenCommandPalette,
  onNavigateAdd,
  onSyncNow,
  isSyncing = false,
  requestedCollectionId = null,
  onConsumeRequestedCollection,
  requestedCreatorQuery = '',
  onConsumeRequestedCreatorQuery,
  requestedListFilter = null,
  onConsumeRequestedListFilter,
  requestedSavedView = null,
  onConsumeRequestedSavedView,
  tmdbKey = '',
  onAddItem,
  onOpenShareStudio = null,
}) {
  const { showToast } = useToast();
  const [featureFlags, setFeatureFlags] = useState(() => getFeatureFlags());
  useEffect(() => subscribeFeatureFlags(setFeatureFlags), []);

  const swipeActionsEnabled = Boolean(featureFlags.swipeActions);
  const contextMenuEnabled = Boolean(featureFlags.contextMenu);
  const savedViewsEnabled = Boolean(featureFlags.savedViews);

  const [selectedDomain, setSelectedDomain] = useState(() =>
    requestedListFilter?.domain === 'all'
      ? 'all'
      : normalizeDomainId(requestedListFilter?.domain || activeDomain)
  );
  const prevActiveDomainRef = useRef(normalizeDomainId(activeDomain));
  useEffect(() => {
    const normalized = normalizeDomainId(activeDomain);
    if (prevActiveDomainRef.current === normalized) return;
    prevActiveDomainRef.current = normalized;
    setSelectedDomain(normalized);
    setSelectedWorkType('all');
    setSelectedWorldFilters({});
  }, [activeDomain]);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [batchColTarget, setBatchColTarget] = useState('');
  const [selectedStatus, setSelectedStatus] = useState(
    () => requestedListFilter?.status || 'all'
  );
  const [selectedWorkType, setSelectedWorkType] = useState('all');
  const [selectedCollectionId, setSelectedCollectionId] = useState('all');
  const [selectedGenre, setSelectedGenre] = useState('all');
  const [selectedFormat, setSelectedFormat] = useState('all');
  const [selectedAudioFormat, setSelectedAudioFormat] = useState('all');
  const [onlyPhysical, setOnlyPhysical] = useState(false);
  const [selectedWorldFilters, setSelectedWorldFilters] = useState(() =>
    requestedListFilter?.worldFilters &&
    typeof requestedListFilter.worldFilters === 'object'
      ? { ...requestedListFilter.worldFilters }
      : {}
  );
  const [linkedEpubWorkIds, setLinkedEpubWorkIds] = useState(() => new Set());

  const prevSelectedDomainRef = useRef(selectedDomain);
  useEffect(() => {
    if (prevSelectedDomainRef.current !== selectedDomain) {
      prevSelectedDomainRef.current = selectedDomain;
      setSelectedWorldFilters({});
    }
    if (selectedDomain !== 'reading' && selectedWorkType !== 'domain:reading') {
      return undefined;
    }
    let cancelled = false;
    import('../services/bookStorage')
      .then((mod) => mod.listBookFiles({ includeBlob: false }))
      .then((books) => {
        if (cancelled) return;
        const ids = new Set(
          (Array.isArray(books) ? books : [])
            .filter((b) => b && b.workId && b.format === 'epub')
            .map((b) => String(b.workId))
        );
        setLinkedEpubWorkIds(ids);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedDomain, selectedWorkType]);
  const [shelfGroupByTheme, setShelfGroupByTheme] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const [activeSmartCollectionId, setActiveSmartCollectionId] = useState(null);
  const [smartCollectionsMod, setSmartCollectionsMod] = useState(null);
  const [collectionManagerOpen, setCollectionManagerOpen] = useState(false);
  const [duplicatesModalOpen, setDuplicatesModalOpen] = useState(false);
  const [savedViewsSheetOpen, setSavedViewsSheetOpen] = useState(false);
  const [contextTargetWork, setContextTargetWork] = useState(null);
  const [chosenPrimaryByGroup, setChosenPrimaryByGroup] = useState({});
  const [rouletteOpen, setRouletteOpen] = useState(false);
  const [activeEntity, setActiveEntity] = useState(null);
  const [localQuery, setLocalQuery] = useState('');
  const [creatorFilterBanner, setCreatorFilterBanner] = useState('');
  const [savedViews, setSavedViews] = useState(() => loadSavedViews());
  const [activeSavedViewId, setActiveSavedViewId] = useState(null);
  const [moreCreatorState, setMoreCreatorState] = useState({
    open: false,
    query: '',
    loading: false,
    results: [],
    error: '',
    offline: false,
  });
  const deferredQuery = useDeferredValue(localQuery);
  const [titleMode, setTitleMode] = useState(loadSavedTitleMode);
  const [sortBy, setSortBy] = useState('recent');
  const [layoutMode, setLayoutMode] = useState(loadSavedViewMode);
  const [shelfSection, setShelfSection] = useState('works');
  const [foldersRetryKey, setFoldersRetryKey] = useState(0);
  const [foldersLayout, setFoldersLayout] = useState(loadSavedFoldersLayout);
  const [activeFolderDetail, setActiveFolderDetail] = useState(null);
  const [folderEditorState, setFolderEditorState] = useState({
    open: false,
    editingFolder: null,
    assignWorkIds: null,
  });
  const [visibleLimit, setVisibleLimit] = useState(LIST_WINDOW_BATCH);
  useEffect(() => {
    try {
      localStorage.setItem(FOLDERS_LAYOUT_STORAGE_KEY, foldersLayout);
    } catch {
      // Silencioso
    }
  }, [foldersLayout]);

  const [workerResult, setWorkerResult] = useState(null);
  const loadMoreRef = useRef(null);
  const statusBarRef = useRef(null);
  const [statusBarCanScroll, setStatusBarCanScroll] = useState(false);

  const updateStatusBarOverflow = useCallback(() => {
    const el = statusBarRef.current;
    if (!el) {
      setStatusBarCanScroll(false);
      return;
    }
    const overflow = el.scrollWidth > el.clientWidth + 2 && el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setStatusBarCanScroll(overflow);
  }, []);

  useEffect(() => {
    updateStatusBarOverflow();
    if (typeof window === 'undefined') return undefined;
    window.addEventListener('resize', updateStatusBarOverflow);
    return () => window.removeEventListener('resize', updateStatusBarOverflow);
  }, [updateStatusBarOverflow, selectedDomain, selectedStatus, items.length]);

  useEffect(() => {
    if ((!activeSmartCollectionId && !organizeOpen) || smartCollectionsMod) {
      return undefined;
    }
    let active = true;
    import('../services/smartCollectionsEngine.js')
      .then((mod) => {
        if (active) setSmartCollectionsMod(mod);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeSmartCollectionId, organizeOpen, smartCollectionsMod]);

  useEffect(() => {
    try {
      localStorage.setItem(TITLE_MODE_STORAGE_KEY, titleMode);
    } catch {
      // Ignora erro de storage
    }
  }, [titleMode]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, layoutMode);
    } catch {
      // Ignora erro de storage
    }
  }, [layoutMode]);

  const { ui, cardFields } = domainConfig;
  const { list } = ui;
  const listVocab = useMemo(
    () => getDomainVocabulary(selectedDomain),
    [selectedDomain]
  );
  const statuses = useMemo(
    () => getStatusListForDomain(selectedDomain),
    [selectedDomain]
  );

  const selectedWorldDisplayLabel = useMemo(() => {
    if (selectedDomain === 'all') return 'Todos os mundos';
    return (
      getDomainMeta(selectedDomain)?.tabLabel ||
      getDomainMeta(selectedDomain)?.shortLabel ||
      'Todos'
    );
  }, [selectedDomain]);

  const domainHeadingTitle = useMemo(() => {
    if (selectedDomain === 'all') return list.title;
    const domLabel =
      getDomainMeta(selectedDomain)?.tabLabel ||
      getDomainMeta(selectedDomain)?.shortLabel;
    return domLabel ? `${list.title} · ${domLabel}` : list.title;
  }, [selectedDomain, list.title]);

  const backlogItems = useMemo(
    () => items.filter((item) => item && item.inBacklog !== false),
    [items]
  );

  const domainScopedItems = useMemo(() => {
    if (selectedDomain === 'all') return backlogItems;
    return backlogItems.filter(
      (item) => inferDomainFromWork(item) === selectedDomain
    );
  }, [backlogItems, selectedDomain]);

  const applySavedView = useCallback(
    (view) => {
      if (!view) return;
      const targetDomain = view.domain || 'all';
      setSelectedDomain(targetDomain);
      if (targetDomain !== 'all') {
        onSelectDomain?.(normalizeDomainId(targetDomain));
      }
      const f = view.filters || {};
      setSelectedStatus(f.selectedStatus || 'all');
      setSelectedWorkType(f.selectedWorkType || 'all');
      setSelectedCollectionId(f.selectedCollectionId || 'all');
      setSelectedGenre(f.selectedGenre || 'all');
      setSelectedFormat(f.selectedFormat || 'all');
      setSelectedAudioFormat(f.selectedAudioFormat || 'all');
      setOnlyPhysical(Boolean(f.onlyPhysical));
      setSelectedWorldFilters(
        f.selectedWorldFilters && typeof f.selectedWorldFilters === 'object'
          ? { ...f.selectedWorldFilters }
          : {}
      );
      setLocalQuery(f.query || '');
      setSortBy(view.sortBy || 'recent');
      setLayoutMode(view.layoutMode || 'grid');
      setActiveSavedViewId(view.id);
      hapticTap();
      showToast?.({
        message: `Visão "${view.name}" aplicada.`,
        type: 'info',
      });
    },
    [onSelectDomain, showToast]
  );

  // Registra visões salvas na Paleta de Comandos: "Abrir visão: <nome>"
  useEffect(() => {
    if (!savedViewsEnabled) return undefined;
    return registerSavedViewCommands(savedViews, applySavedView);
  }, [savedViewsEnabled, savedViews, applySavedView]);

  useEffect(() => {
    if (!requestedListFilter) return;
    if (requestedListFilter.domain) {
      if (requestedListFilter.domain === 'all') {
        setSelectedDomain('all');
      } else {
        setSelectedDomain(normalizeDomainId(requestedListFilter.domain));
      }
    }
    if (requestedListFilter.status) {
      setSelectedStatus(requestedListFilter.status);
    }
    if (
      requestedListFilter.worldFilters &&
      typeof requestedListFilter.worldFilters === 'object'
    ) {
      setSelectedWorldFilters({ ...requestedListFilter.worldFilters });
    }
    setActiveSavedViewId(null);
    onConsumeRequestedListFilter?.();
  }, [requestedListFilter, onConsumeRequestedListFilter]);

  useEffect(() => {
    if (!requestedSavedView) return;
    applySavedView(requestedSavedView);
    onConsumeRequestedSavedView?.();
  }, [requestedSavedView, applySavedView, onConsumeRequestedSavedView]);

  useEffect(() => {
    if (
      selectedCollectionId !== 'all' &&
      !collections.some((c) => c.id === selectedCollectionId)
    ) {
      setSelectedCollectionId('all');
    }
  }, [collections, selectedCollectionId]);

  useEffect(() => {
    if (!requestedCollectionId) return;
    if (collections.some((c) => c.id === requestedCollectionId)) {
      setSelectedCollectionId(requestedCollectionId);
    }
    onConsumeRequestedCollection?.();
  }, [requestedCollectionId, collections, onConsumeRequestedCollection]);

  useEffect(() => {
    const cleanCreator = String(requestedCreatorQuery || '').trim();
    if (!cleanCreator) return;
    setLocalQuery(cleanCreator);
    setCreatorFilterBanner(cleanCreator);
    setMoreCreatorState({
      open: false,
      query: cleanCreator,
      loading: false,
      results: [],
      error: '',
      offline: false,
    });
    onConsumeRequestedCreatorQuery?.();
  }, [requestedCreatorQuery, onConsumeRequestedCreatorQuery]);

  const availableGenres = useMemo(() => {
    const map = new Map();
    domainScopedItems.forEach((item) => {
      if (Array.isArray(item.genres)) {
        item.genres.forEach((g) => {
          const clean = String(g || '').trim();
          if (clean) map.set(clean, (map.get(clean) || 0) + 1);
        });
      }
    });
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))
      .slice(0, 16)
      .map(([name, count]) => ({ name, count }));
  }, [domainScopedItems]);

  const availableFormats = useMemo(() => {
    const map = new Map();
    domainScopedItems.forEach((item) => {
      const fmt = String(item.format || '').trim();
      if (fmt) map.set(fmt, (map.get(fmt) || 0) + 1);
    });
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [domainScopedItems]);

  const availableAudioTags = useMemo(() => {
    const map = new Map();
    domainScopedItems.forEach((item) => {
      const tag = String(item.audioFormat || '').trim();
      if (tag) map.set(tag, (map.get(tag) || 0) + 1);
    });
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [domainScopedItems]);

  const effectiveFilterDomain = useMemo(() => {
    if (selectedDomain !== 'all') return selectedDomain;
    if (selectedWorkType.startsWith('domain:')) {
      return normalizeDomainId(selectedWorkType.slice('domain:'.length));
    }
    return 'all';
  }, [selectedDomain, selectedWorkType]);

  const hasActiveWorldFilters = useMemo(
    () =>
      Object.values(selectedWorldFilters || {}).some(
        (v) => typeof v === 'string' && v.trim().length > 0
      ),
    [selectedWorldFilters]
  );

  const handleToggleWorldFilter = useCallback((groupId, optionId) => {
    if (!groupId || !optionId) return;
    hapticTap();
    setSelectedWorldFilters((prev) => {
      const next = { ...(prev || {}) };
      if (next[groupId] === optionId) {
        delete next[groupId];
      } else {
        next[groupId] = optionId;
      }
      return next;
    });
    setActiveSavedViewId(null);
  }, []);

  const syncFilteredItems = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const filtered = domainScopedItems.filter((item) => {
      if (selectedStatus !== 'all' && item.status !== selectedStatus) return false;
      if (selectedWorkType !== 'all') {
        if (selectedWorkType.startsWith('domain:')) {
          const domFilter = selectedWorkType.slice('domain:'.length);
          if (inferDomainFromWork(item) !== domFilter) return false;
        } else if (selectedDomain === 'all') {
          if ((item.workType || 'movie') !== selectedWorkType) return false;
        } else if (
          normalizeWorkTypeForDomain(item.workType, selectedDomain) !==
          selectedWorkType
        ) {
          return false;
        }
      }
      if (selectedCollectionId !== 'all') {
        const cols = Array.isArray(item.collectionIds)
          ? item.collectionIds.map(String)
          : [];
        if (!cols.includes(String(selectedCollectionId))) return false;
      }
      if (selectedGenre !== 'all') {
        const genres = Array.isArray(item.genres) ? item.genres : [];
        if (!genres.some((g) => String(g || '').trim() === selectedGenre)) {
          return false;
        }
      }
      if (
        selectedFormat !== 'all' &&
        String(item.format || '').trim() !== selectedFormat
      ) {
        return false;
      }
      if (
        selectedAudioFormat !== 'all' &&
        String(item.audioFormat || '').trim() !== selectedAudioFormat
      ) {
        return false;
      }
      if (onlyPhysical && !hasPhysicalOwnership(item)) {
        return false;
      }
      if (
        activeSmartCollectionId &&
        smartCollectionsMod &&
        !smartCollectionsMod.matchesSmartCollection(item, activeSmartCollectionId)
      ) {
        return false;
      }
      if (
        hasActiveWorldFilters &&
        !matchesWorldAdvancedFilters(item, selectedWorldFilters, {
          linkedEpubWorkIds,
        })
      ) {
        return false;
      }
      if (!q) return true;

      const inTitle = String(item.title || '').toLowerCase().includes(q);
      const inOrig = String(item.originalTitle || '').toLowerCase().includes(q);
      const inCreator = [item.creator, item.director, item.studio, item.author]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
      const inDomainMeta = [
        item.platform,
        item.storeOrLauncher,
        item.buildOrCharacter,
        item.subgenre,
        item.favoriteTrack,
        item.isbnOrDoi,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
      const inFranchise = String(item.franchiseName || item.seriesName || '')
        .toLowerCase()
        .includes(q);
      const inImdb = String(item.imdbId || '').toLowerCase().includes(q);
      const inGenres = Array.isArray(item.genres)
        ? item.genres.some((g) => String(g).toLowerCase().includes(q))
        : false;
      const inTags = Array.isArray(item.tags)
        ? item.tags.some((t) => String(t).toLowerCase().includes(q))
        : false;
      return (
        inTitle ||
        inOrig ||
        inCreator ||
        inDomainMeta ||
        inFranchise ||
        inImdb ||
        inGenres ||
        inTags
      );
    });

    return [...filtered].sort((a, b) => {
      if (selectedStatus === 'queued') {
        const pA = Boolean(a.isPriority || a.progress_data?.isPriority) ? 1 : 0;
        const pB = Boolean(b.isPriority || b.progress_data?.isPriority) ? 1 : 0;
        if (pA !== pB) return pB - pA;
      }
      if (sortBy === 'rating') {
        const rA =
          typeof a[cardFields.rating] === 'number' ? a[cardFields.rating] : -1;
        const rB =
          typeof b[cardFields.rating] === 'number' ? b[cardFields.rating] : -1;
        return rB - rA;
      }
      if (sortBy === 'hype') {
        return (
          (getHypeMeta(b.hype)?.weight ?? 0) - (getHypeMeta(a.hype)?.weight ?? 0)
        );
      }
      if (sortBy === 'duration' || sortBy === 'runtime') {
        const dA =
          Number(a.durationMinutes) ||
          getWatchedMinutes(a) ||
          (Number(a.totalEpisodes) || 0) * 24 ||
          (Number(a.hoursPlayed) || 0) * 60 ||
          Number(a.totalPages) ||
          0;
        const dB =
          Number(b.durationMinutes) ||
          getWatchedMinutes(b) ||
          (Number(b.totalEpisodes) || 0) * 24 ||
          (Number(b.hoursPlayed) || 0) * 60 ||
          Number(b.totalPages) ||
          0;
        return dB - dA;
      }
      if (sortBy === 'title') {
        return String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR');
      }
      const timeA = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const timeB = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return timeB - timeA;
    });
  }, [
    domainScopedItems,
    selectedDomain,
    selectedStatus,
    selectedWorkType,
    selectedCollectionId,
    selectedGenre,
    selectedFormat,
    selectedAudioFormat,
    onlyPhysical,
    activeSmartCollectionId,
    smartCollectionsMod,
    hasActiveWorldFilters,
    selectedWorldFilters,
    linkedEpubWorkIds,
    deferredQuery,
    sortBy,
    cardFields.rating,
  ]);

  const worldFilterGroups = useMemo(
    () =>
      buildWorldAdvancedFilterGroups(effectiveFilterDomain, domainScopedItems, {
        selectedWorkType,
        linkedEpubWorkIds,
      }),
    [effectiveFilterDomain, domainScopedItems, selectedWorkType, linkedEpubWorkIds]
  );

  const physicalCount = useMemo(
    () => domainScopedItems.filter((item) => hasPhysicalOwnership(item)).length,
    [domainScopedItems]
  );

  useEffect(() => {
    if (
      domainScopedItems.length <= WORKER_ITEM_THRESHOLD ||
      selectedWorkType.startsWith('domain:') ||
      selectedDomain !== 'cinema' ||
      onlyPhysical ||
      activeSmartCollectionId ||
      hasActiveWorldFilters
    ) {
      setWorkerResult(null);
      return undefined;
    }
    let active = true;
    queryLibraryIndex(domainScopedItems, {
      selectedStatus,
      selectedWorkType,
      selectedCollectionId,
      selectedGenre,
      selectedFormat,
      selectedAudioFormat,
      query: deferredQuery,
      sortBy: sortBy === 'duration' ? 'runtime' : sortBy,
      creatorField: cardFields.creator,
      ratingField: cardFields.rating,
    }).then((result) => {
      if (active && Array.isArray(result)) {
        startTransition(() => {
          setWorkerResult(result);
        });
      }
    });
    return () => {
      active = false;
    };
  }, [
    domainScopedItems,
    selectedDomain,
    selectedStatus,
    selectedWorkType,
    selectedCollectionId,
    selectedGenre,
    selectedFormat,
    selectedAudioFormat,
    onlyPhysical,
    activeSmartCollectionId,
    hasActiveWorldFilters,
    deferredQuery,
    sortBy,
    cardFields.creator,
    cardFields.rating,
  ]);

  const filteredAndSortedItems =
    domainScopedItems.length > WORKER_ITEM_THRESHOLD &&
    !onlyPhysical &&
    !activeSmartCollectionId &&
    !hasActiveWorldFilters &&
    Array.isArray(workerResult)
      ? workerResult
      : syncFilteredItems;

  useEffect(() => {
    setVisibleLimit(LIST_WINDOW_BATCH);
  }, [
    selectedDomain,
    selectedStatus,
    selectedWorkType,
    selectedCollectionId,
    selectedGenre,
    selectedFormat,
    selectedAudioFormat,
    onlyPhysical,
    activeSmartCollectionId,
    selectedWorldFilters,
    deferredQuery,
    sortBy,
    layoutMode,
  ]);

  const paginationSlice = useMemo(
    () => computeCatalogVisibleSlice(filteredAndSortedItems, visibleLimit),
    [filteredAndSortedItems, visibleLimit]
  );
  const visibleItems = paginationSlice.visibleItems;
  const hasMoreVisible = paginationSlice.hasMore;

  useEffect(() => {
    setSelectedIds((prev) =>
      prev.filter((id) =>
        backlogItems.some((item) => String(item.id) === String(id))
      )
    );
  }, [backlogItems]);

  useEffect(() => {
    if (
      !hasMoreVisible ||
      !loadMoreRef.current ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          startTransition(() => {
            setVisibleLimit((prev) => prev + LIST_WINDOW_BATCH);
          });
        }
      },
      { rootMargin: '220px' }
    );
    observer.observe(loadMoreRef.current);
    return () => observer.disconnect();
  }, [hasMoreVisible]);

  const toggleSelectedId = useCallback((workId) => {
    const targetId = String(workId || '');
    if (!targetId) return;
    setSelectedIds((prev) =>
      prev.includes(targetId)
        ? prev.filter((id) => id !== targetId)
        : [...prev, targetId]
    );
  }, []);

  const handleWorkCardClick = useCallback(
    (item, coverEl = null) => {
      if (!item) return;
      if (selectionMode) {
        toggleSelectedId(item.id);
        return;
      }
      onSelectItem?.(item, coverEl);
    },
    [selectionMode, toggleSelectedId, onSelectItem]
  );

  const handleLongPressWork = useCallback(
    (item) => {
      if (!item) return;
      if (!selectionMode && contextMenuEnabled) {
        hapticTap();
        setContextTargetWork(item);
        return;
      }
      if (!selectionMode) {
        setSelectionMode(true);
        setSelectedIds([String(item.id)]);
      } else {
        toggleSelectedId(item.id);
      }
    },
    [selectionMode, contextMenuEnabled, toggleSelectedId]
  );

  // Ações individuais com Desfazer (usadas por Swipe Actions e Menu de Contexto)
  const handleQuickTogglePriority = useCallback(
    (work) => {
      if (!work?.id || !onUpdateItem) return;
      const prevPriority = Boolean(work.isPriority || work.progress_data?.isPriority);
      const nextPriority = !prevPriority;
      onUpdateItem(work.id, { isPriority: nextPriority });
      hapticSuccess();
      showToast?.({
        message: nextPriority
          ? `"${work.title}" marcado como Próximo da Fila.`
          : `"${work.title}" removido da Fila Prioritária.`,
        type: 'success',
        duration: 6000,
        action: {
          label: 'Desfazer',
          onClick: () => onUpdateItem(work.id, { isPriority: prevPriority }),
        },
      });
    },
    [onUpdateItem, showToast]
  );

  const handleQuickStatusChange = useCallback(
    (work, nextStatus) => {
      if (!work?.id || !onUpdateItem) return;
      const prev = {
        status: work.status,
        completedDate: work.completedDate || null,
        completedAt: work.completedAt || null,
        progress: work.progress ?? 0,
      };
      const patch = {
        status: nextStatus,
        inBacklog: true,
        ...(nextStatus === 'completed'
          ? {
              completedDate: getTodayLocalISO(),
              completedAt: getTodayLocalISO(),
              progress: 100,
            }
          : {}),
      };
      onUpdateItem(work.id, patch);
      const dom = inferDomainFromWork(work);
      const statusLabel =
        getStatusConfigForDomain(nextStatus, dom)?.label || nextStatus;
      hapticSuccess();
      showToast?.({
        message: `"${work.title}" marcada como ${statusLabel}.`,
        type: 'success',
        duration: 7000,
        action: {
          label: 'Desfazer',
          onClick: () => onUpdateItem(work.id, prev),
        },
      });
    },
    [onUpdateItem, showToast]
  );

  const handleCardQuickTapProgress = useCallback(
    (work) => {
      if (!work?.id || !onUpdateItem) return;
      const plan = computeOneTapCardProgressPatch(work, { allowCompletion: true });
      if (!plan) return;
      onUpdateItem(work.id, plan.patch);
      if (plan.completed) hapticSuccess();
      else hapticTap();
      showToast?.({
        message: plan.toastMessage,
        type: 'success',
        duration: 6000,
        action: {
          label: 'Desfazer',
          onClick: () => onUpdateItem(work.id, plan.undoSnapshot),
        },
      });
    },
    [onUpdateItem, showToast]
  );

  const handleQuickAddCollection = useCallback(
    (work, col) => {
      if (!work?.id || !col?.id || !onUpdateItem) return;
      const prevCols = Array.isArray(work.collectionIds)
        ? [...work.collectionIds]
        : [];
      const hasCol = prevCols.map(String).includes(String(col.id));
      const nextCols = hasCol
        ? prevCols.filter((cid) => String(cid) !== String(col.id))
        : [...prevCols, col.id];
      onUpdateItem(work.id, { collectionIds: nextCols });
      hapticSuccess();
      showToast?.({
        message: hasCol
          ? `"${work.title}" removida de "${col.name}".`
          : `"${work.title}" adicionada a "${col.name}".`,
        type: 'success',
        duration: 7000,
        action: {
          label: 'Desfazer',
          onClick: () => onUpdateItem(work.id, { collectionIds: prevCols }),
        },
      });
    },
    [onUpdateItem, showToast]
  );

  const handleQuickDeleteSingleWork = useCallback(
    (work) => {
      if (!work?.id || !onBatchRemoveItems) return;
      const snap = onBatchRemoveItems([work.id]);
      hapticWarning();
      showToast?.({
        message: `"${work.title}" removida do catálogo.`,
        type: 'info',
        duration: 8000,
        action:
          onRestoreRemovedItems && snap?.removedItems?.length > 0
            ? {
                label: 'Desfazer',
                onClick: () => {
                  onRestoreRemovedItems(snap);
                  showToast?.({
                    message: `"${work.title}" restaurada no catálogo.`,
                    type: 'success',
                  });
                },
              }
            : undefined,
      });
    },
    [onBatchRemoveItems, onRestoreRemovedItems, showToast]
  );

  const toggleSelectAllVisible = () => {
    const visibleIdSet = visibleItems.map((i) => String(i.id));
    const allSelected =
      visibleIdSet.length > 0 &&
      visibleIdSet.every((id) => selectedIds.includes(id));
    setSelectedIds(allSelected ? [] : visibleIdSet);
  };

  const clearSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds([]);
    setBatchColTarget('');
  };

  const handleBatchTogglePriority = () => {
    if (selectedIds.length === 0 || !onUpdateItem) return;
    const selectedWorks = backlogItems.filter((it) =>
      selectedIds.includes(String(it.id))
    );
    if (selectedWorks.length === 0) return;
    const allAlreadyPriority = selectedWorks.every((it) =>
      Boolean(it.isPriority || it.progress_data?.isPriority)
    );
    const nextPriority = !allAlreadyPriority;
    const prevSnapshots = selectedWorks.map((it) => ({
      id: it.id,
      isPriority: Boolean(it.isPriority || it.progress_data?.isPriority),
    }));
    selectedWorks.forEach((it) => {
      onUpdateItem(it.id, { isPriority: nextPriority });
    });
    hapticSuccess();
    showToast({
      message: nextPriority
        ? `${selectedWorks.length} obra(s) marcada(s) como Próximo da Fila.`
        : `${selectedWorks.length} obra(s) removida(s) da Fila Prioritária.`,
      type: 'success',
      duration: 8000,
      action: {
        label: 'Desfazer',
        onClick: () => {
          prevSnapshots.forEach((snap) => {
            onUpdateItem(snap.id, { isPriority: snap.isPriority });
          });
        },
      },
    });
    clearSelectionMode();
  };

  const handleBatchStatusChange = (nextStatus) => {
    if (!nextStatus || selectedIds.length === 0 || !onBatchUpdateItems) return;
    const prevSnapshots = backlogItems
      .filter((it) => selectedIds.includes(String(it.id)))
      .map((it) => ({
        id: it.id,
        status: it.status,
        completedDate: it.completedDate || null,
        completedAt: it.completedAt || null,
      }));
    const count = selectedIds.length;
    onBatchUpdateItems(selectedIds, { status: nextStatus });
    const statusLabel =
      getStatusConfigForDomain(nextStatus, selectedDomain)?.label || nextStatus;
    hapticSuccess();
    showToast({
      message: `${count} obra(s) movida(s) para ${statusLabel}.`,
      type: 'success',
      duration: 8000,
      action:
        onUpdateItem && prevSnapshots.length > 0
          ? {
              label: 'Desfazer',
              onClick: () => {
                prevSnapshots.forEach((snap) => {
                  onUpdateItem(snap.id, {
                    status: snap.status,
                    completedDate: snap.completedDate,
                    completedAt: snap.completedAt,
                  });
                });
                showToast({
                  message: `Alteração de status desfeita para ${prevSnapshots.length} obra(s).`,
                  type: 'info',
                });
              },
            }
          : undefined,
    });
    clearSelectionMode();
  };

  const handleBatchAssignCollection = (collectionId) => {
    if (!collectionId || selectedIds.length === 0 || !onBatchUpdateItems) return;
    const prevSnapshots = backlogItems
      .filter((it) => selectedIds.includes(String(it.id)))
      .map((it) => ({
        id: it.id,
        collectionIds: Array.isArray(it.collectionIds)
          ? [...it.collectionIds]
          : [],
      }));
    const count = selectedIds.length;
    onBatchUpdateItems(selectedIds, { addCollectionId: collectionId });
    const colName =
      collections.find((c) => c.id === collectionId)?.name || 'Coleção';
    hapticSuccess();
    showToast({
      message: `${count} obra(s) adicionada(s) a "${colName}".`,
      type: 'success',
      duration: 8000,
      action:
        onUpdateItem && prevSnapshots.length > 0
          ? {
              label: 'Desfazer',
              onClick: () => {
                prevSnapshots.forEach((snap) => {
                  onUpdateItem(snap.id, { collectionIds: snap.collectionIds });
                });
                showToast({
                  message: `Coleção desfeita para ${prevSnapshots.length} obra(s).`,
                  type: 'info',
                });
              },
            }
          : undefined,
    });
    setBatchColTarget('');
    clearSelectionMode();
  };

  const handleBatchDelete = () => {
    if (selectedIds.length === 0 || !onBatchRemoveItems) return;
    const snap = onBatchRemoveItems(selectedIds);
    const removedCount = snap?.removedItems?.length || selectedIds.length;
    clearSelectionMode();
    hapticWarning();
    showToast({
      message: `${removedCount} obra(s) removida(s) do catálogo.`,
      type: 'info',
      duration: 8000,
      action:
        onRestoreRemovedItems && snap?.removedItems?.length > 0
          ? {
              label: 'Desfazer',
              onClick: () => {
                onRestoreRemovedItems(snap);
                showToast({
                  message: `${snap.removedItems.length} obra(s) restaurada(s).`,
                  type: 'success',
                });
              },
            }
          : undefined,
    });
  };

  const activeCustomCollection = useMemo(
    () =>
      selectedCollectionId !== 'all'
        ? collections.find((c) => c.id === selectedCollectionId) || null
        : null,
    [collections, selectedCollectionId]
  );

  const activeCollectionWorks = useMemo(
    () =>
      activeCustomCollection
        ? sortWorksInCollection(
            filterWorksByCollection(backlogItems, activeCustomCollection.id),
            activeCustomCollection
          )
        : [],
    [activeCustomCollection, backlogItems]
  );

  const visibleViewModes = useMemo(() => {
    const spineEnabled = isFlagEnabled('spineShelf');
    const base = VIEW_MODES.filter((m) => m.id !== 'shelf' || spineEnabled);
    if (selectedDomain === 'music') {
      return [
        ...base.slice(0, 2),
        { id: 'discography', label: 'Discografia', icon: Disc3 },
        ...base.slice(2),
      ];
    }
    return base;
  }, [selectedDomain]);

  useEffect(() => {
    if (selectedDomain !== 'music' && layoutMode === 'discography') {
      setLayoutMode('grid');
    }
  }, [selectedDomain, layoutMode]);

  const duplicateReport = useMemo(
    () => detectCatalogDuplicates(domainScopedItems),
    [domainScopedItems]
  );

  const handleManualMergeDuplicates = useCallback(
    (primaryWork, secondaryWork) => {
      if (
        !primaryWork?.id ||
        !secondaryWork?.id ||
        !onUpdateItem ||
        !onBatchRemoveItems
      ) {
        return;
      }
      const result = mergeDuplicateWorksManual(primaryWork, secondaryWork);
      if (!result) return;
      onUpdateItem(primaryWork.id, result.mergedWork);
      onBatchRemoveItems([result.removedWorkId]);
      hapticSuccess();
      showToast?.({
        message: `"${result.mergedWork.title}" mesclada preservando os dados mais completos.`,
        type: 'success',
        duration: 7000,
        action: {
          label: 'Desfazer',
          onClick: () => {
            onUpdateItem(primaryWork.id, result.undoPrimarySnapshot);
            onRestoreRemovedItems?.([result.undoRemovedSnapshot]);
          },
        },
      });
    },
    [onUpdateItem, onBatchRemoveItems, onRestoreRemovedItems, showToast]
  );

  const handleMarkDuplicateAsEdition = useCallback(
    (primaryWork, secondaryWork) => {
      if (!primaryWork?.id || !secondaryWork?.id || !onUpdateItem) return;
      const patch = buildEditionLinkPatch(secondaryWork, primaryWork.id, items);
      if (!patch) return;
      const prevEditionOf = secondaryWork.editionOf ?? null;
      const prevProgressData = secondaryWork.progress_data
        ? { ...secondaryWork.progress_data }
        : undefined;
      onUpdateItem(secondaryWork.id, patch);
      hapticSuccess();
      showToast?.({
        message: `"${secondaryWork.title}" vinculada como edição sob a obra principal.`,
        type: 'info',
        duration: 6000,
        action: {
          label: 'Desfazer',
          onClick: () =>
            onUpdateItem(secondaryWork.id, {
              editionOf: prevEditionOf,
              ...(prevProgressData ? { progress_data: prevProgressData } : {}),
            }),
        },
      });
    },
    [items, onUpdateItem, showToast]
  );

  const filterTabs = [
    { id: 'all', label: list.allTabLabel, count: domainScopedItems.length },
    ...statuses.map((status) => ({
      id: status.id,
      label: status.label,
      count: domainScopedItems.filter((item) => item.status === status.id).length,
    })),
  ];

  const formatQuickTabs = useMemo(() => {
    if (selectedDomain === 'all') {
      return [
        { id: 'all', label: 'Todos', count: domainScopedItems.length },
        ...OMNIPRISM_DOMAINS.map((dom) => ({
          id: `domain:${dom.id}`,
          label: dom.shortLabel,
          count: domainScopedItems.filter(
            (it) => inferDomainFromWork(it) === dom.id
          ).length,
        })),
      ];
    }
    const domainTypes = getMediaTypesForDomain(selectedDomain);
    return [
      { id: 'all', label: 'Todos', count: domainScopedItems.length },
      ...domainTypes.map((wt) => ({
        id: wt.id,
        label: wt.pluralLabel || wt.label,
        count: domainScopedItems.filter(
          (it) =>
            normalizeWorkTypeForDomain(it.workType, selectedDomain) === wt.id
        ).length,
      })),
    ];
  }, [domainScopedItems, selectedDomain]);

  const activeAdvancedFilters = useMemo(() => {
    const chips = [];
    const worldChips = listActiveWorldAdvancedFilterChips(
      selectedWorldFilters,
      worldFilterGroups
    );
    worldChips.forEach((chip) => {
      chips.push({
        key: `world:${chip.groupId}`,
        label: chip.label,
        onRemove: () => handleToggleWorldFilter(chip.groupId, chip.optionId),
      });
    });

    if (selectedWorkType !== 'all') {
      const wtLabel =
        formatQuickTabs.find((opt) => opt.id === selectedWorkType)?.label ||
        selectedWorkType;
      chips.push({
        key: 'workType',
        label: wtLabel,
        onRemove: () => {
          hapticTap();
          setSelectedWorkType('all');
          setActiveSavedViewId(null);
        },
      });
    }

    if (selectedCollectionId !== 'all') {
      const colName =
        collections.find((c) => String(c.id) === String(selectedCollectionId))
          ?.name || 'Coleção';
      chips.push({
        key: 'collection',
        label: colName,
        onRemove: () => {
          hapticTap();
          setSelectedCollectionId('all');
          setActiveSavedViewId(null);
        },
      });
    }

    if (selectedGenre !== 'all') {
      chips.push({
        key: 'genre',
        label: selectedGenre,
        onRemove: () => {
          hapticTap();
          setSelectedGenre('all');
          setActiveSavedViewId(null);
        },
      });
    }

    if (selectedFormat !== 'all') {
      chips.push({
        key: 'format',
        label: selectedFormat,
        onRemove: () => {
          hapticTap();
          setSelectedFormat('all');
          setActiveSavedViewId(null);
        },
      });
    }

    if (selectedAudioFormat !== 'all') {
      chips.push({
        key: 'audio',
        label: selectedAudioFormat,
        onRemove: () => {
          hapticTap();
          setSelectedAudioFormat('all');
          setActiveSavedViewId(null);
        },
      });
    }

    if (onlyPhysical) {
      chips.push({
        key: 'physical',
        label: 'Físicos',
        onRemove: () => {
          hapticTap();
          setOnlyPhysical(false);
          setActiveSavedViewId(null);
        },
      });
    }

    if (activeSmartCollectionId) {
      const smartLabel =
        smartCollectionsMod?.getSmartCollectionById(activeSmartCollectionId)?.label ||
        'Coleção inteligente';
      chips.push({
        key: 'smartCollection',
        label: smartLabel,
        onRemove: () => {
          hapticTap();
          setActiveSmartCollectionId(null);
        },
      });
    }

    return chips;
  }, [
    selectedWorldFilters,
    worldFilterGroups,
    handleToggleWorldFilter,
    selectedWorkType,
    formatQuickTabs,
    selectedCollectionId,
    collections,
    selectedGenre,
    selectedFormat,
    selectedAudioFormat,
    onlyPhysical,
    activeSmartCollectionId,
    smartCollectionsMod,
  ]);

  const extraFilterCount = activeAdvancedFilters.length;

  const handleDomainSelect = (nextDomain) => {
    setSelectedWorkType('all');
    setSelectedWorldFilters({});
    setSelectedGenre('all');
    setSelectedFormat('all');
    setSelectedAudioFormat('all');
    setActiveSavedViewId(null);
    if (nextDomain === 'all') {
      setSelectedDomain('all');
      return;
    }
    const clean = normalizeDomainId(nextDomain);
    setSelectedDomain(clean);
    onSelectDomain?.(clean);
  };

  const clearAdvancedFilters = () => {
    hapticTap();
    setSelectedWorldFilters({});
    setSelectedWorkType('all');
    setSelectedCollectionId('all');
    setSelectedGenre('all');
    setSelectedFormat('all');
    setSelectedAudioFormat('all');
    setOnlyPhysical(false);
    setActiveSmartCollectionId(null);
    setActiveSavedViewId(null);
  };

  const clearAllFilters = () => {
    setSelectedStatus('all');
    setSelectedWorkType('all');
    setSelectedCollectionId('all');
    setSelectedGenre('all');
    setSelectedFormat('all');
    setSelectedAudioFormat('all');
    setOnlyPhysical(false);
    setActiveSmartCollectionId(null);
    setSelectedWorldFilters({});
    setLocalQuery('');
    setCreatorFilterBanner('');
    setActiveSavedViewId(null);
    setMoreCreatorState({
      open: false,
      query: '',
      loading: false,
      results: [],
      error: '',
      offline: false,
    });
    setSortBy('recent');
  };

  const handleSaveCurrentView = (name) => {
    const res = createSavedView({
      name,
      domain: selectedDomain,
      filters: {
        selectedStatus,
        selectedWorkType,
        selectedCollectionId,
        selectedGenre,
        selectedFormat,
        selectedAudioFormat,
        onlyPhysical,
        selectedWorldFilters,
        query: localQuery,
      },
      sortBy,
      layoutMode,
    });
    if (!res.ok) {
      showToast?.({ message: res.error || 'Não foi possível salvar a visão.', type: 'info' });
      return false;
    }
    setSavedViews(res.views);
    setActiveSavedViewId(res.view.id);
    showToast?.({
      message: `Visão "${res.view.name}" salva neste aparelho.`,
      type: 'success',
    });
    return true;
  };

  const handleRenameSavedView = (id, nextName) => {
    const res = renameSavedView(id, nextName);
    if (res.ok) {
      setSavedViews(res.views);
      showToast?.({ message: `Visão renomeada para "${res.view.name}".`, type: 'success' });
    }
  };

  const handleDeleteSavedView = (view) => {
    const res = deleteSavedView(view.id);
    if (!res.ok) return;
    setSavedViews(res.views);
    if (activeSavedViewId === view.id) setActiveSavedViewId(null);
    showToast?.({
      message: `Visão "${view.name}" removida.`,
      type: 'info',
      duration: 7000,
      action: {
        label: 'Desfazer',
        onClick: () => {
          const restored = restoreSavedView(res.undoSnapshot);
          setSavedViews(restored);
          showToast?.({
            message: `Visão "${view.name}" restaurada.`,
            type: 'success',
          });
        },
      },
    });
  };

  const handleSearchMoreByCreator = async (
    targetQuery = creatorFilterBanner || localQuery
  ) => {
    const cleanQuery = String(targetQuery || '').trim();
    if (!cleanQuery) return;
    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    setMoreCreatorState({
      open: true,
      query: cleanQuery,
      loading: true,
      results: [],
      error: '',
      offline: isOffline,
    });

    try {
      const response = await searchCinemaMedia(cleanQuery, {
        tmdbApiKey: tmdbKey,
      });

      const existingIds = new Set();
      const existingTitles = new Set();
      backlogItems.forEach((work) => {
        if (work.tmdbId) existingIds.add(`tmdb:${work.tmdbId}`);
        if (work.imdbId) existingIds.add(`imdb:${work.imdbId}`);
        if (work.anilistId) existingIds.add(`ani:${work.anilistId}`);
        if (work.malId) existingIds.add(`mal:${work.malId}`);
        if (work.tvmazeId) existingIds.add(`tvmaze:${work.tvmazeId}`);
        const normTitle = String(work.title || '').trim().toLowerCase();
        if (normTitle) existingTitles.add(normTitle);
      });

      const fresh = (Array.isArray(response?.results) ? response.results : [])
        .filter((cand) => {
          if (!cand) return false;
          if (cand.tmdbId && existingIds.has(`tmdb:${cand.tmdbId}`)) return false;
          if (cand.imdbId && existingIds.has(`imdb:${cand.imdbId}`)) return false;
          if (cand.anilistId && existingIds.has(`ani:${cand.anilistId}`)) return false;
          if (cand.malId && existingIds.has(`mal:${cand.malId}`)) return false;
          if (cand.tvmazeId && existingIds.has(`tvmaze:${cand.tvmazeId}`)) return false;
          const candTitle = String(cand.title || '').trim().toLowerCase();
          if (candTitle && existingTitles.has(candTitle)) return false;
          return true;
        })
        .slice(0, 6);

      setMoreCreatorState({
        open: true,
        query: cleanQuery,
        loading: false,
        results: fresh,
        error: response?.allFailed
          ? isOffline
            ? 'Sem conexão com a internet para buscar novos títulos.'
            : 'Nenhuma fonte externa respondeu no momento.'
          : '',
        partialWarning: Boolean(response?.partialFailure),
        offline: isOffline,
      });
    } catch {
      setMoreCreatorState({
        open: true,
        query: cleanQuery,
        loading: false,
        results: [],
        error: isOffline
          ? 'Sem conexão no momento. Tente novamente quando voltar a ficar online.'
          : 'Não foi possível buscar outros títulos agora.',
        partialWarning: false,
        offline: isOffline,
      });
    }
  };

  const currentViewSummary = [
    domainHeadingTitle,
    selectedStatus !== 'all'
      ? getStatusConfigForDomain(selectedStatus, selectedDomain)?.label ||
        selectedStatus
      : 'Todos os status',
    list.sortOptions.find((o) => o.id === sortBy)?.label || sortBy,
    layoutMode === 'detailed'
      ? 'Lista'
      : layoutMode === 'shelf'
        ? 'Estante'
        : layoutMode === 'discography'
          ? 'Discografia'
          : 'Grade',
  ].join(' · ');

  const shelfOverflowItems = useMemo(
    () => [
      {
        id: 'collections',
        label: 'Coleções',
        icon: FolderPlus,
        onSelect: () => setCollectionManagerOpen(true),
      },
      ...(savedViewsEnabled
        ? [
            {
              id: 'saved-views',
              label:
                savedViews.length > 0
                  ? `Visões salvas (${savedViews.length})`
                  : 'Visões salvas',
              icon: Bookmark,
              onSelect: () => setSavedViewsSheetOpen(true),
            },
          ]
        : []),
      {
        id: 'batch-select',
        label: selectionMode
          ? 'Sair da seleção em lote'
          : 'Selecionar em lote',
        icon: CheckSquare,
        onSelect: () => {
          if (selectionMode) clearSelectionMode();
          else setSelectionMode(true);
        },
      },
      ...(typeof onOpenShareStudio === 'function'
        ? [
            {
              id: 'share-studio',
              label: 'Compartilhar coleção / mês',
              icon: Share2,
              onSelect: () =>
                onOpenShareStudio({
                  origin:
                    selectedCollectionId && selectedCollectionId !== 'all'
                      ? 'collection'
                      : 'month',
                  collectionId:
                    selectedCollectionId && selectedCollectionId !== 'all'
                      ? selectedCollectionId
                      : '',
                  collectionKind: 'catalog',
                  domain: selectedDomain || 'all',
                }),
            },
          ]
        : []),
      {
        id: 'roulette',
        label: 'Sortear',
        icon: Dices,
        onSelect: () => setRouletteOpen(true),
      },
      {
        id: 'duplicates',
        label:
          duplicateReport.count > 0
            ? `Possíveis duplicatas (${duplicateReport.count})`
            : 'Duplicatas',
        icon: Copy,
        onSelect: () => setDuplicatesModalOpen(true),
      },
    ],
    [
      savedViewsEnabled,
      savedViews.length,
      selectionMode,
      duplicateReport.count,
      onOpenShareStudio,
      selectedCollectionId,
      selectedDomain,
    ]
  );

  const activeViewMode =
    visibleViewModes.find((m) => m.id === layoutMode) ||
    visibleViewModes[0] ||
    VIEW_MODES[0];
  const ActiveViewModeIcon = activeViewMode?.icon || LayoutGrid;
  const handleCycleLayoutMode = () => {
    if (visibleViewModes.length <= 1) return;
    const idx = visibleViewModes.findIndex((m) => m.id === layoutMode);
    const next = visibleViewModes[(idx + 1) % visibleViewModes.length];
    if (next) {
      hapticTap();
      setLayoutMode(next.id);
    }
  };

  return (
    <NativePullToRefresh
      onRefresh={async () => {
        if (typeof onSyncNow === 'function') {
          await onSyncNow();
        }
      }}
      isRefreshing={isSyncing}
      className="pb-24"
    >
      <div className="space-y-3">
        {/* Elemento 1: Cabeçalho editorial único (Estante + Obras|Pastas ao lado do título + ações) */}
        <header
          data-testid="estante-header"
          className="flex items-center justify-between gap-1.5 pt-0.5"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="min-w-0 shrink-0">
              <h1
                className="font-editorial text-xl font-bold tracking-tight text-ink sm:text-[28px]"
                style={{ lineHeight: 1.12 }}
              >
                {list.title}
              </h1>
              <p
                data-testid="estante-header-subtitle"
                className="mt-0.5 truncate text-[11px] font-medium tabular-nums text-subtle sm:text-xs"
              >
                {selectedWorldDisplayLabel} · {filteredAndSortedItems.length}{' '}
                {filteredAndSortedItems.length === 1 ? 'obra' : 'obras'}
              </p>
            </div>

            <NativeSegmentedControl
              ariaLabel="Modo da Estante"
              compact
              value={shelfSection}
              onChange={(next) => {
                if (!next) return;
                hapticTap();
                setShelfSection(next);
              }}
              className="w-[132px] shrink-0 sm:w-[156px]"
              options={[
                { value: 'works', label: 'Obras' },
                { value: 'folders', label: 'Pastas' },
              ]}
            />
          </div>

          <div className="flex shrink-0 items-center justify-end gap-1">
            {typeof onNavigateAdd === 'function' && (
              <button
                type="button"
                data-testid="estante-add-btn"
                onClick={() => {
                  hapticTap();
                  onNavigateAdd(
                    '',
                    selectedDomain === 'all' ? activeDomain : selectedDomain
                  );
                }}
                aria-label="Adicionar obra à Estante"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[10px] bg-accent px-2.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 sm:px-3"
              >
                <Plus className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span className="hidden sm:inline">Adicionar</span>
              </button>
            )}

            <NativeContextMenu
              triggerLabel="Mais ações da Estante"
              items={shelfOverflowItems}
            >
              <span className="sr-only">Mais ações da Estante</span>
            </NativeContextMenu>
          </div>
        </header>

        {/* Elemento 2: Barra horizontal limpa de portais dos 4 mundos */}
        <DomainSwitcherBar
          compact
          includeAll
          activeDomain={selectedDomain}
          onSelectDomain={handleDomainSelect}
          items={backlogItems}
          themeMode={themeMode}
        />

        {shelfSection === 'folders' && (
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              data-testid="folders-layout-toggle"
              onClick={() => {
                hapticTap();
                setFoldersLayout((prev) => (prev === 'strip' ? 'mosaic' : 'strip'));
              }}
              aria-label={
                foldersLayout === 'strip'
                  ? 'Alternar para Mosaico 2x2'
                  : 'Alternar para Faixa de capas'
              }
              title={foldersLayout === 'strip' ? 'Mosaico 2x2' : 'Faixa de capas'}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[12px] border border-line bg-card text-ink hover:border-accent"
            >
              {foldersLayout === 'strip' ? (
                <LayoutGrid className="h-4 w-4" strokeWidth={1.6} />
              ) : (
                <LayoutList className="h-4 w-4" strokeWidth={1.6} />
              )}
            </button>

            <button
              type="button"
              data-testid="folders-new-btn"
              onClick={() => {
                hapticTap();
                setFolderEditorState({
                  open: true,
                  editingFolder: null,
                  assignWorkIds: null,
                });
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
            >
              <Plus className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Nova pasta</span>
            </button>
          </div>
        )}

        {shelfSection === 'folders' ? (
          <ErrorBoundary
            key={foldersRetryKey}
            screenName="a aba Pastas"
            recoverLabel="Tentar novamente"
            onRecover={() => setFoldersRetryKey((k) => k + 1)}
          >
            <Suspense fallback={<NativeSkeleton variant="card" count={3} />}>
              <CollectionsShelfView
                visualFolders={visualFolders}
                legacyCollections={collections}
                items={backlogItems}
                layoutVariant={foldersLayout}
                themeMode={themeMode}
                initialFilter={selectedDomain === 'reading' ? 'books' : selectedDomain}
              onOpenCreateFolder={() =>
                setFolderEditorState({
                  open: true,
                  editingFolder: null,
                  assignWorkIds: null,
                })
              }
              onCreateFromSeriesCandidates={async (candidates) => {
                if (!onSaveVisualFolder || !Array.isArray(candidates)) return;
                for (const cand of candidates.slice(0, 6)) {
                  await onSaveVisualFolder({
                    name: cand.name,
                    kind: 'manual',
                    role: 'saga',
                    worldScope: 'all',
                    linkedUniverseId: cand.universeId || '',
                    orderedWorkIds: cand.workIds,
                  });
                }
                hapticSuccess();
                showToast({
                  message: `${Math.min(6, candidates.length)} pasta(s) criada(s) das suas sagas.`,
                  type: 'success',
                });
              }}
              onOpenFolder={(folder, _metrics) =>
                setActiveFolderDetail({
                  folder,
                  isAutoUniverse: folder.kind === 'universe',
                })
              }
              onEditFolder={(folder) =>
                setFolderEditorState({
                  open: true,
                  editingFolder: folder,
                  assignWorkIds: null,
                })
              }
              onTogglePin={async (folder) => {
                const res = await onTogglePinVisualFolder?.(folder);
                if (res?.unpinnedIds?.length > 0) {
                  showToast({
                    message: 'Limite de 3 pastas fixadas: a mais antiga foi desafixada.',
                    type: 'info',
                  });
                }
              }}
              onShareFolder={(folder, metrics) => {
                if (typeof onOpenShareStudio !== 'function') return;
                const isMusicPure = metrics?.aspectVariant === 'square';
                onOpenShareStudio({
                  origin: 'collection',
                  collectionId: folder.id,
                  collectionKind: 'visual-folder',
                  visualFolder: folder,
                  visualFolderMetrics: metrics,
                  domain: folder.worldScope === 'books' ? 'reading' : folder.worldScope || 'all',
                  initialRatio: isMusicPure ? '1:1' : 'post',
                });
              }}
              onDeleteFolder={(folder) => {
                onDeleteVisualFolder?.(folder.id);
                showToast({
                  message: `Pasta "${folder.name}" excluída. As obras continuam na Estante.`,
                  type: 'info',
                });
              }}
              onAddWorksToFolder={(folder) =>
                setFolderEditorState({
                  open: true,
                  editingFolder: folder,
                  assignWorkIds: null,
                })
              }
              onSelectWork={(work) => onSelectItem?.(work)}
              onToggleWorkComplete={(work) => {
                const isDone = work.status === 'completed' || work.status === 'finished';
                handleQuickStatusChange(work, isDone ? 'playing' : 'completed');
              }}
              onStartWorkNow={(work) => handleQuickStatusChange(work, 'playing')}
              onToggleWorkPriority={(work) => handleQuickTogglePriority(work)}
              onRemoveWorkFromFolder={(work, folder) => {
                onAssignWorksToVisualFolder?.([work.id], folder.id, false);
                showToast({
                  message: `"${work.title}" removida de "${folder.name}".`,
                  type: 'info',
                });
              }}
              onSelectSmartCollection={(smartId) => {
                setShelfSection('works');
                setActiveSmartCollectionId(smartId);
              }}
            />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <>

        {/* Elemento 3: Busca respirada + Filtrar (com contador discreto) + Seletor compacto de visualização */}
        <div
          data-testid="estante-toolbar"
          className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap sm:gap-2"
        >
          <div className="relative w-full min-w-0 sm:w-auto sm:flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle"
              strokeWidth={1.5}
            />
            <input
              type="search"
              data-testid="estante-search-input"
              value={localQuery}
              onChange={(e) => {
                setLocalQuery(e.target.value);
                setActiveSavedViewId(null);
              }}
              placeholder={listVocab.searchPlaceholder}
              aria-label={listVocab.searchPlaceholder}
              className={`min-h-[44px] w-full rounded-[12px] border border-line bg-card py-1.5 pl-8 text-[13px] text-ink placeholder:text-subtle focus:border-accent focus:outline-none ${
                localQuery ? 'pr-11' : 'pr-3'
              }`}
            />
            {localQuery && (
              <button
                type="button"
                onClick={() => setLocalQuery('')}
                aria-label="Limpar busca"
                className="absolute right-0 top-1/2 flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-[10px] text-subtle hover:text-ink"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setOrganizeOpen(true)}
            aria-expanded={organizeOpen}
            aria-label="Organizar estante e coleções inteligentes"
            title="Organizar"
            data-testid="estante-organize-button"
            className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[12px] border px-3 py-1.5 text-xs font-medium transition-colors ${
              activeSmartCollectionId
                ? 'border-accent bg-card text-ink'
                : 'border-line bg-card text-muted hover:text-ink'
            }`}
          >
            <Bookmark
              className="h-3.5 w-3.5 shrink-0 text-accent"
              strokeWidth={1.6}
            />
            <span className="hidden sm:inline">Organizar</span>
          </button>

          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            aria-expanded={filtersOpen}
            aria-label={
              extraFilterCount > 0
                ? `Filtrar e ordenar Estante (${extraFilterCount} ativos)`
                : 'Filtrar e ordenar Estante'
            }
            title="Filtrar"
            data-testid="list-filter-button"
            className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[12px] border px-3 py-1.5 text-xs font-medium tabular-nums transition-colors ${
              extraFilterCount > 0
                ? 'border-accent bg-card text-ink'
                : 'border-line bg-card text-muted hover:text-ink'
            }`}
          >
            <SlidersHorizontal
              className="h-3.5 w-3.5 shrink-0 text-accent"
              strokeWidth={1.6}
            />
            <span>Filtrar</span>
            {extraFilterCount > 0 && (
              <span
                data-testid="list-filter-active-count"
                className="font-semibold tabular-nums text-accent"
              >
                · {extraFilterCount}
              </span>
            )}
          </button>

          {/* Botão Grade | Lista reconhecível no mobile com aria-label */}
          <div
            role="group"
            aria-label="Alternar entre Grade e Lista"
            data-testid="estante-grid-list-toggle"
            className="flex shrink-0 items-center rounded-[12px] border border-line bg-card p-0.5 sm:hidden"
          >
            <button
              type="button"
              data-testid="estante-view-mode-grid"
              onClick={() => {
                hapticTap();
                setLayoutMode('grid');
              }}
              aria-label="Visualização em Grade"
              aria-pressed={layoutMode === 'grid'}
              title="Grade"
              className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] transition-colors ${
                layoutMode === 'grid'
                  ? 'bg-accent text-accent-ink'
                  : 'text-subtle hover:text-ink'
              }`}
            >
              <LayoutGrid className="h-4 w-4" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              data-testid="estante-view-mode-list"
              onClick={() => {
                hapticTap();
                setLayoutMode('detailed');
              }}
              aria-label="Visualização em Lista"
              aria-pressed={layoutMode === 'detailed'}
              title="Lista"
              className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] transition-colors ${
                layoutMode === 'detailed'
                  ? 'bg-accent text-accent-ink'
                  : 'text-subtle hover:text-ink'
              }`}
            >
              <LayoutList className="h-4 w-4" strokeWidth={1.6} />
            </button>
          </div>

          {/* Seletor segmentado direto em telas >= sm */}
          <div
            role="group"
            aria-label="Modo de visualização"
            className="hidden shrink-0 items-center rounded-[12px] border border-line bg-card p-0.5 sm:flex"
          >
            {visibleViewModes.map((mode) => {
              const Icon = mode.icon;
              const isActive = layoutMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setLayoutMode(mode.id);
                  }}
                  aria-label={mode.label}
                  aria-pressed={isActive}
                  title={mode.label}
                  className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] transition-colors ${
                    isActive
                      ? 'bg-accent text-accent-ink'
                      : 'text-subtle hover:text-ink'
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.5} />
                </button>
              );
            })}
          </div>
        </div>

        {/* Elemento 4: Linha única de Status com snap-x, ponto colorido e esmaecimento apenas se houver rolagem */}
        <div className="relative">
          <div
            ref={statusBarRef}
            onScroll={updateStatusBarOverflow}
            data-testid="estante-status-bar"
            data-horizontal-carousel="true"
            className="no-scrollbar flex snap-x snap-mandatory items-center gap-3.5 overflow-x-auto border-b border-line/60 pb-0.5 pr-4"
            role="tablist"
            aria-label="Filtrar por status"
          >
            {filterTabs
              .filter((tab) => tab.id === 'all' || tab.id === selectedStatus || tab.count > 0)
              .map((tab) => {
                const active = selectedStatus === tab.id;
                const dotColor =
                  tab.id === 'playing'
                    ? 'var(--accent-primary)'
                    : tab.id === 'completed'
                      ? 'var(--native-success, var(--accent-primary))'
                      : tab.id === 'paused'
                        ? 'var(--native-warning, var(--text-muted))'
                        : tab.id === 'dropped'
                          ? 'var(--native-danger, var(--text-muted))'
                          : 'var(--text-subtle, var(--text-muted))';
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      hapticTap();
                      setSelectedStatus(tab.id);
                      setActiveSavedViewId(null);
                    }}
                    className={`relative inline-flex min-h-[44px] shrink-0 snap-start items-center gap-1.5 px-1 text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      active
                        ? 'font-semibold text-ink'
                        : 'font-medium text-muted hover:text-ink'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: dotColor }}
                    />
                    <span>{tab.label}</span>
                    <span
                      className={`text-[11px] tabular-nums ${
                        active ? 'font-semibold text-muted' : 'text-subtle'
                      }`}
                    >
                      {tab.count}
                    </span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-accent"
                      />
                    )}
                  </button>
                );
              })}
          </div>
          {statusBarCanScroll && (
            <div
              aria-hidden="true"
              data-testid="estante-status-fade"
              className="pointer-events-none absolute inset-y-0 right-0 w-8"
              style={{
                background:
                  'linear-gradient(90deg, transparent 0%, var(--bg-canvas, var(--bg-app)) 100%)',
              }}
            />
          )}
        </div>

        {/* Chips discretos APENAS dos filtros avançados realmente ativados + botão compacto Limpar */}
        {activeAdvancedFilters.length > 0 && (
          <div
            data-testid="estante-active-filters"
            role="group"
            aria-label="Filtros avançados ativos"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {activeAdvancedFilters.map((chip) => (
              <button
                key={chip.key}
                type="button"
                data-testid={`estante-active-chip-${chip.key}`}
                aria-label={`Remover filtro ${chip.label}`}
                onClick={chip.onRemove}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-accent/50 bg-card px-3 text-xs font-medium text-ink transition-colors hover:border-accent"
              >
                <span>{chip.label}</span>
                <X className="h-3.5 w-3.5 text-subtle" strokeWidth={1.75} />
              </button>
            ))}
            <button
              type="button"
              data-testid="estante-clear-active-filters"
              onClick={clearAdvancedFilters}
              className="inline-flex min-h-[44px] shrink-0 items-center rounded-full px-2.5 text-xs font-semibold text-accent transition-opacity hover:opacity-85"
            >
              Limpar
            </button>
          </div>
        )}

        {/* Filtro ativo por Diretor/Estúdio + Descoberta limitada a 6 */}
        {creatorFilterBanner && (
          <section
            aria-label="Filtro por diretor ou estúdio"
            className="space-y-2.5 rounded-[12px] border border-accent/40 bg-card p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <User className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-ink">
                    Criador / Estúdio: {creatorFilterBanner}
                  </p>
                  <p className="text-[11px] tabular-nums text-subtle">
                    {filteredAndSortedItems.length} título(s) encontrado(s) no
                    catálogo local
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSearchMoreByCreator(creatorFilterBanner)}
                  disabled={moreCreatorState.loading}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-accent bg-accent px-3 text-xs font-semibold text-accent-ink disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${moreCreatorState.loading ? 'animate-spin' : ''}`}
                    strokeWidth={1.5}
                  />
                  <span>Buscar mais títulos</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatorFilterBanner('');
                    setLocalQuery('');
                    setMoreCreatorState({
                      open: false,
                      query: '',
                      loading: false,
                      results: [],
                      error: '',
                      offline: false,
                    });
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-muted hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Limpar</span>
                </button>
              </div>
            </div>

            {moreCreatorState.open && (
              <div className="space-y-2 border-t border-line pt-2.5">
                {moreCreatorState.loading ? (
                  <NativeSkeleton variant="row" count={2} />
                ) : moreCreatorState.error &&
                  moreCreatorState.results.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-line bg-app px-3 py-2.5 text-xs text-muted">
                    <span>{moreCreatorState.error}</span>
                    <button
                      type="button"
                      onClick={() => handleSearchMoreByCreator(creatorFilterBanner)}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-line bg-card px-3 text-xs font-semibold text-ink hover:border-accent"
                    >
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Tentar novamente</span>
                    </button>
                  </div>
                ) : moreCreatorState.results.length === 0 ? (
                  <p className="rounded-[10px] border border-line bg-app px-3 py-2 text-xs text-muted">
                    Nenhum outro título novo encontrado para {creatorFilterBanner}{' '}
                    além do que já está no seu catálogo.
                  </p>
                ) : (
                  <>
                    {moreCreatorState.partialWarning && (
                      <p className="text-[11px] text-subtle">
                        Algumas fontes externas não responderam; exibindo os títulos
                        disponíveis (máximo de 6).
                      </p>
                    )}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {moreCreatorState.results.slice(0, 6).map((cand, idx) => {
                        const alreadyInLibrary = backlogItems.some(
                          (work) =>
                            (cand.tmdbId && work.tmdbId === cand.tmdbId) ||
                            (cand.imdbId && work.imdbId === cand.imdbId) ||
                            (cand.anilistId && work.anilistId === cand.anilistId) ||
                            (cand.malId && work.malId === cand.malId) ||
                            (cand.tvmazeId && work.tvmazeId === cand.tvmazeId) ||
                            (cand.title &&
                              String(work.title || '').trim().toLowerCase() ===
                                String(cand.title || '').trim().toLowerCase())
                        );
                        return (
                          <div
                            key={`${cand.id || cand.tmdbId || cand.anilistId || cand.title}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded-[10px] border border-line bg-app p-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-ink">
                                {cand.title}
                              </p>
                              <p className="truncate text-[11px] tabular-nums text-subtle">
                                {[
                                  cand.releaseYear,
                                  cand.director || cand.studio,
                                  cand.workType,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            </div>
                            {alreadyInLibrary ? (
                              <span className="inline-flex min-h-[44px] items-center rounded-[10px] border border-line bg-card px-2.5 text-[11px] font-medium text-muted">
                                No catálogo
                              </span>
                            ) : (
                              onAddItem && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onAddItem({
                                      ...cand,
                                      status: 'wishlist',
                                      inBacklog: true,
                                    })
                                  }
                                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[10px] border border-accent bg-accent/15 px-3 text-[11px] font-semibold text-accent hover:bg-accent hover:text-accent-ink"
                                >
                                  <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                                  <span>+ Catalogar</span>
                                </button>
                              )
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {/* Barra contextual de Seleção em Lote */}
        {selectionMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line bg-card p-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold tabular-nums text-ink">
                {selectedIds.length} selecionada(s)
              </span>
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                className="min-h-[44px] rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-muted"
              >
                Marcar visíveis
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="Mover seleção para status"
                value=""
                disabled={selectedIds.length === 0}
                onChange={(e) => {
                  if (e.target.value) handleBatchStatusChange(e.target.value);
                }}
                className="min-h-[44px] rounded-[10px] border border-line bg-app px-2.5 text-xs text-ink disabled:opacity-45"
              >
                <option value="">Status...</option>
                {statuses.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>

              {collections.length > 0 && (
                <select
                  aria-label="Adicionar seleção a uma coleção"
                  value={batchColTarget}
                  disabled={selectedIds.length === 0}
                  onChange={(e) => {
                    if (e.target.value) handleBatchAssignCollection(e.target.value);
                  }}
                  className="min-h-[44px] rounded-[10px] border border-line bg-app px-2.5 text-xs text-ink disabled:opacity-45"
                >
                  <option value="">Coleção...</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                data-testid="estante-batch-priority-btn"
                disabled={selectedIds.length === 0}
                onClick={handleBatchTogglePriority}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-accent/40 bg-accent/10 px-3 text-xs font-semibold text-accent hover:bg-accent/20 disabled:opacity-45"
              >
                <Bookmark className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Prioridade</span>
              </button>

              <button
                type="button"
                data-testid="estante-batch-folder-btn"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  hapticTap();
                  setFolderEditorState({
                    open: true,
                    editingFolder: null,
                    assignWorkIds: [...selectedIds],
                  });
                }}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent disabled:opacity-45"
              >
                <FolderPlus className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                <span>Pasta...</span>
              </button>

              {typeof onOpenShareStudio === 'function' && (
                <button
                  type="button"
                  data-testid="estante-batch-share-btn"
                  disabled={selectedIds.length === 0}
                  onClick={() => {
                    hapticTap();
                    onOpenShareStudio({
                      origin: 'batch',
                      selectedIds: [...selectedIds],
                      domain: selectedDomain || 'all',
                    });
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-accent/40 bg-accent/15 px-3 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-45"
                >
                  <Share2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Compartilhar seleção</span>
                </button>
              )}

              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={handleBatchDelete}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-rose-400 hover:border-rose-400 disabled:opacity-45"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                Excluir
              </button>

              <button
                type="button"
                onClick={clearSelectionMode}
                className="min-h-[44px] rounded-[10px] px-3 text-xs text-muted hover:text-ink"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {/* Conteúdo Principal */}
        {isSyncing && domainScopedItems.length === 0 ? (
          <NativeSkeleton variant={layoutMode === 'detailed' ? 'row' : 'card'} count={6} />
        ) : domainScopedItems.length === 0 ? (
          <NativeEmptyState
            icon={Library}
            title={listVocab.emptyTitle}
            message="Adicione a primeira obra deste mundo para começar sua estante."
            actionLabel={
              onNavigateAdd ? listVocab.emptyCta || list.emptyBacklogCta : ''
            }
            onAction={
              onNavigateAdd
                ? () =>
                    onNavigateAdd(
                      '',
                      selectedDomain === 'all' ? activeDomain : selectedDomain
                    )
                : null
            }
          />
        ) : filteredAndSortedItems.length === 0 ? (
          <NativeEmptyState
            icon={Search}
            title="Nenhuma obra encontrada"
            message={list.emptyMessage}
            actionLabel="Limpar filtros"
            onAction={clearAllFilters}
          />
        ) : selectedDomain === 'music' && layoutMode === 'discography' ? (
          <Suspense fallback={<NativeSkeleton variant="card" count={2} />}>
            <MusicDiscographyView
              items={filteredAndSortedItems}
              onSelectItem={handleWorkCardClick}
              onUpdateItem={onUpdateItem}
              onQuickCatalogItem={onAddItem}
              onOpenEntity={(ent) => setActiveEntity(ent)}
              onShowToast={showToast}
            />
          </Suspense>
        ) : layoutMode === 'shelf' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-xs text-subtle">
                Lombadas pela cor dominante da capa
              </span>
              <button
                type="button"
                onClick={() => setShelfGroupByTheme((v) => !v)}
                className="min-h-[44px] rounded-[10px] border border-line bg-card px-3 text-xs font-medium text-ink hover:border-muted"
              >
                {shelfGroupByTheme ? 'Agrupar: Por Gênero' : 'Agrupar: Contínuo'}
              </button>
            </div>
            <Suspense fallback={<NativeSkeleton variant="card" count={2} />}>
              <SpineRenderer
                items={visibleItems}
                titleMode={titleMode}
                groupByTheme={shelfGroupByTheme}
                selectionMode={selectionMode}
                selectedIds={selectedIds}
                onSelectItem={handleWorkCardClick}
                onLongPressItem={handleLongPressWork}
              />
            </Suspense>
          </div>
        ) : layoutMode === 'detailed' ? (
          <div className="divide-y divide-line overflow-hidden rounded-[16px] border border-line bg-card">
            {visibleItems.map((item) => {
              const titles = getDisplayTitles(item, titleMode);
              const itemDomain = inferDomainFromWork(item);
              const formatBadge = formatCatalogCardFormatBadge(item);
              const workLabel = getWorkTypeLabel(item, itemDomain);
              const isSelected = selectedIds.includes(String(item.id));

              const rowBody = (
                <button
                  type="button"
                  onClick={() => handleWorkCardClick(item)}
                  className={`flex min-h-[76px] w-full items-center gap-3 p-3 text-left transition-colors hover:bg-app ${
                    isSelected ? 'bg-accent/10' : ''
                  }`}
                >
                  {selectionMode && (
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border ${
                        isSelected
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line bg-app'
                      }`}
                    >
                      {isSelected && <Check className="h-3.5 w-3.5" strokeWidth={2} />}
                    </span>
                  )}
                  <CoverArt
                    item={item}
                    compact
                    aspectRatio={itemDomain === 'music' ? '1:1' : '2:3'}
                    className={
                      itemDomain === 'music'
                        ? 'h-16 w-16 shrink-0 rounded-[10px]'
                        : 'h-20 w-14 shrink-0 rounded-[10px]'
                    }
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 truncate font-editorial text-sm font-semibold text-ink">
                        {titles.primary}
                      </p>
                      <StarRatingDisplay
                        work={item}
                        size="sm"
                        compact
                        showNumeric
                        className="shrink-0"
                      />
                    </div>

                    <p
                      data-testid="list-row-detail-line"
                      className="truncate text-xs text-muted"
                    >
                      {buildDeduplicatedListDetailLine([
                        item.creator || item.director || item.studio || item.author,
                        item.releaseYear,
                        formatBadge?.label || workLabel,
                        itemDomain === 'games'
                          ? item.gamePlatform || item.completionType || item.storeOrLauncher
                          : itemDomain === 'reading'
                            ? item.readingMedium || item.bookFormat
                            : itemDomain === 'music'
                              ? item.subgenre || item.audioVenue || item.releaseFormat
                              : item.watchVenue || item.audioFormat,
                        Array.isArray(item.genres) ? item.genres[0] : '',
                      ])}
                    </p>

                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        statusId={item.status}
                        domain={itemDomain}
                        size="xs"
                      />
                      <span className="text-[11px] font-medium tabular-nums text-muted">
                        {formatFlexibleProgressMetric(item)}
                      </span>
                      {Number(item.rewatchCount) > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] tabular-nums text-accent">
                          <RotateCcw className="h-2.5 w-2.5" strokeWidth={1.5} />
                          #{item.rewatchCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );

              const rowWithMenu =
                contextMenuEnabled && !selectionMode ? (
                  <NativeContextMenu
                    triggerLabel={`Mais ações para ${titles.primary}`}
                    items={[
                      {
                        id: 'open',
                        label: 'Abrir ficha',
                        icon: ExternalLink,
                        onSelect: () => handleWorkCardClick(item),
                      },
                      {
                        id: 'priority',
                        label: item.isPriority ? 'Remover da Fila Prioritária' : 'Próximo da Fila',
                        icon: Bookmark,
                        onSelect: () => handleQuickTogglePriority(item),
                      },
                      {
                        id: 'status',
                        label: 'Mudar status',
                        icon: Check,
                        onSelect: () => setContextTargetWork(item),
                      },
                      {
                        id: 'collection',
                        label: 'Adicionar à coleção',
                        icon: FolderPlus,
                        onSelect: () => setContextTargetWork(item),
                      },
                      {
                        id: 'delete',
                        label: 'Excluir',
                        icon: Trash2,
                        destructive: true,
                        onSelect: () => handleQuickDeleteSingleWork(item),
                      },
                    ]}
                  >
                    {rowBody}
                  </NativeContextMenu>
                ) : (
                  rowBody
                );

              return (
                <div
                  key={item.id}
                  data-list-virtual-item="true"
                  style={{
                    contentVisibility: 'auto',
                    containIntrinsicSize: 'auto 88px',
                  }}
                >
                  {swipeActionsEnabled && !selectionMode ? (
                    <NativeSwipeActions
                      itemLabel={titles.primary}
                      onComplete={() => handleQuickStatusChange(item, 'completed')}
                      onEdit={() => handleWorkCardClick(item)}
                      onDelete={() => handleQuickDeleteSingleWork(item)}
                    >
                      {rowWithMenu}
                    </NativeSwipeActions>
                  ) : (
                    rowWithMenu
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-5">
            {visibleItems.map((item, idx) => (
              <div
                key={item.id}
                data-list-virtual-item="true"
                style={{
                  contentVisibility: 'auto',
                  containIntrinsicSize: 'auto 260px',
                }}
              >
                <WorkCard
                  item={item}
                  titleMode={titleMode}
                  priority={idx < 6}
                  selectionMode={selectionMode}
                  selected={selectedIds.includes(String(item.id))}
                  onSelectItem={handleWorkCardClick}
                  onLongPressItem={handleLongPressWork}
                  onQuickTapProgress={handleCardQuickTapProgress}
                />
              </div>
            ))}
          </div>
        )}

        {hasMoreVisible && (
          <div ref={loadMoreRef} className="pt-2 text-center">
            <button
              type="button"
              onClick={() =>
                setVisibleLimit((prev) => prev + LIST_WINDOW_BATCH)
              }
              className="min-h-[44px] rounded-[12px] border border-line bg-card px-4 text-xs font-medium text-ink hover:border-accent"
            >
              Carregar mais ({filteredAndSortedItems.length - visibleItems.length}{' '}
              restantes)
            </button>
          </div>
        )}
          </>
        )}
      </div>

      {/* Folha única lazy de Filtros e Ordenação ("Filtrar") */}
      {filtersOpen && (
        <Suspense fallback={null}>
          <ListFilterSheet
            isOpen={filtersOpen}
            onClose={() => setFiltersOpen(false)}
            selectedDomain={selectedDomain}
            filterTabs={filterTabs}
            selectedStatus={selectedStatus}
            setSelectedStatus={(next) => {
              setSelectedStatus(next);
              setActiveSavedViewId(null);
            }}
            worldFilterGroups={worldFilterGroups}
            selectedWorldFilters={selectedWorldFilters}
            onToggleWorldFilter={handleToggleWorldFilter}
            formatQuickTabs={formatQuickTabs}
            selectedWorkType={selectedWorkType}
            setSelectedWorkType={setSelectedWorkType}
            sortOptions={list.sortOptions}
            sortBy={sortBy}
            setSortBy={setSortBy}
            visibleViewModes={visibleViewModes}
            layoutMode={layoutMode}
            setLayoutMode={setLayoutMode}
            collections={collections}
            selectedCollectionId={selectedCollectionId}
            setSelectedCollectionId={setSelectedCollectionId}
            availableGenres={availableGenres}
            selectedGenre={selectedGenre}
            setSelectedGenre={setSelectedGenre}
            availableFormats={availableFormats}
            selectedFormat={selectedFormat}
            setSelectedFormat={setSelectedFormat}
            availableAudioTags={availableAudioTags}
            selectedAudioFormat={selectedAudioFormat}
            setSelectedAudioFormat={setSelectedAudioFormat}
            titleModes={TITLE_MODES}
            titleMode={titleMode}
            setTitleMode={setTitleMode}
            onlyPhysical={onlyPhysical}
            setOnlyPhysical={setOnlyPhysical}
            physicalCount={physicalCount}
            filteredCount={filteredAndSortedItems.length}
            onClearAll={clearAllFilters}
          />
        </Suspense>
      )}

      {/* Folha lazy de Organizar Estante & Coleções Inteligentes */}
      {organizeOpen && (
        <Suspense fallback={null}>
          <SmartOrganizeSheet
            isOpen={organizeOpen}
            onClose={() => setOrganizeOpen(false)}
            items={domainScopedItems}
            activeSmartCollectionId={activeSmartCollectionId}
            onSelectSmartCollection={(colId) => {
              setActiveSmartCollectionId(colId);
              setActiveSavedViewId(null);
            }}
            onStartSelectionMode={() => setSelectionMode(true)}
            onOpenCustomCollections={() => setCollectionManagerOpen(true)}
          />
        </Suspense>
      )}

      {/* Folha lazy de Coleções Personalizadas */}
      {collectionManagerOpen && (
        <Suspense fallback={null}>
          <CollectionManagerSheet
            isOpen={collectionManagerOpen}
            onClose={() => setCollectionManagerOpen(false)}
            collections={collections}
            backlogItems={backlogItems}
            activeCustomCollection={activeCustomCollection}
            activeCollectionWorks={activeCollectionWorks}
            onSelectCollection={(colId) => setSelectedCollectionId(colId)}
            onCreateCollection={onCreateCollection}
            onMoveCollection={onMoveCollection}
            onDeleteCollection={onDeleteCollection}
            onMoveCollectionWork={onMoveCollectionWork}
          />
        </Suspense>
      )}

      {/* Folha lazy de Visões Salvas */}
      {savedViewsSheetOpen && savedViewsEnabled && (
        <Suspense fallback={null}>
          <SavedViewsSheet
            isOpen={savedViewsSheetOpen}
            onClose={() => setSavedViewsSheetOpen(false)}
            savedViews={savedViews}
            activeViewId={activeSavedViewId}
            currentSummary={currentViewSummary}
            onCreateView={handleSaveCurrentView}
            onApplyView={applySavedView}
            onRenameView={handleRenameSavedView}
            onDeleteView={handleDeleteSavedView}
          />
        </Suspense>
      )}

      {/* Folha lazy de Menu de Contexto (pressionar e segurar / ações rápidas) */}
      {contextTargetWork && contextMenuEnabled && (
        <Suspense fallback={null}>
          <WorkQuickContextSheet
            item={contextTargetWork}
            collections={collections}
            onClose={() => setContextTargetWork(null)}
            onOpenWork={(w) => onSelectItem?.(w)}
            onChangeStatus={handleQuickStatusChange}
            onTogglePriority={handleQuickTogglePriority}
            onAssignToFolder={(w) =>
              setFolderEditorState({
                open: true,
                editingFolder: null,
                assignWorkIds: [String(w.id)],
              })
            }
            onAddToCollection={handleQuickAddCollection}
            onStartSelectionMode={(w) => {
              setSelectionMode(true);
              setSelectedIds([String(w.id)]);
            }}
            onDeleteWork={handleQuickDeleteSingleWork}
          />
        </Suspense>
      )}

      {rouletteOpen && (
        <Suspense fallback={null}>
          <OfflineBookPickerModal
            isOpen={rouletteOpen}
            onClose={() => setRouletteOpen(false)}
            items={items}
            domain={selectedDomain}
            readerDna={profile?.readerDna || null}
            onStartReading={onStartPickedWork}
            onSelectItem={onSelectItem}
          />
        </Suspense>
      )}

      {/* Folha lazy de Comparação e Mesclagem Manual de Duplicatas */}
      {duplicatesModalOpen && (
        <Suspense fallback={null}>
          <DuplicatesComparisonSheet
            isOpen={duplicatesModalOpen}
            onClose={() => setDuplicatesModalOpen(false)}
            duplicateReport={duplicateReport}
            chosenPrimaryByGroup={chosenPrimaryByGroup}
            setChosenPrimaryByGroup={setChosenPrimaryByGroup}
            onMarkAsEdition={handleMarkDuplicateAsEdition}
            onManualMerge={handleManualMergeDuplicates}
          />
        </Suspense>
      )}

      {/* Folha lazy de Detalhes da Pasta Visual */}
      {activeFolderDetail?.folder && (
        <Suspense fallback={null}>
          <CollectionDetailSheet
            isOpen={Boolean(activeFolderDetail?.folder)}
            folder={
              visualFolders.find((f) => f.id === activeFolderDetail.folder.id) ||
              activeFolderDetail.folder
            }
            items={backlogItems}
            isAutoUniverse={Boolean(activeFolderDetail.isAutoUniverse)}
            themeMode={themeMode}
            onClose={() => setActiveFolderDetail(null)}
            onSelectWork={(work) => onSelectItem?.(work)}
            onEditFolder={(folder) =>
              setFolderEditorState({
                open: true,
                editingFolder: folder,
                assignWorkIds: null,
              })
            }
            onAddWorks={(folder) =>
              setFolderEditorState({
                open: true,
                editingFolder: folder,
                assignWorkIds: null,
              })
            }
            onShareFolder={(folder, metrics) => {
              if (typeof onOpenShareStudio !== 'function') return;
              const isMusicPure = metrics?.aspectVariant === 'square';
              onOpenShareStudio({
                origin: 'collection',
                collectionId: folder.id,
                collectionKind: 'visual-folder',
                visualFolder: folder,
                visualFolderMetrics: metrics,
                domain: folder.worldScope === 'books' ? 'reading' : folder.worldScope || 'all',
                initialRatio: isMusicPure ? '1:1' : 'post',
              });
            }}
            onDeleteFolder={(folderId) => {
              onDeleteVisualFolder?.(folderId);
              showToast({
                message: 'Pasta excluída. As obras continuam na Estante.',
                type: 'info',
              });
            }}
            onChangeOrderMode={(folder, nextOrderMode) =>
              onSaveVisualFolder?.({
                ...folder,
                orderMode: nextOrderMode,
                updatedAt: new Date().toISOString(),
              })
            }
            onReorderWorks={(folderId, nextWorkIds) =>
              onReorderVisualFolderWorks?.(folderId, nextWorkIds)
            }
          />
        </Suspense>
      )}

      {/* Folha lazy de Criar / Editar / Atribuir Pasta Visual em 1 Passo */}
      {folderEditorState.open && (
        <Suspense fallback={null}>
          <CreateOrEditCollectionSheet
            isOpen={folderEditorState.open}
            onClose={() =>
              setFolderEditorState({
                open: false,
                editingFolder: null,
                assignWorkIds: null,
              })
            }
            items={backlogItems}
            existingFolders={visualFolders}
            editingFolder={folderEditorState.editingFolder}
            assignWorkIds={folderEditorState.assignWorkIds}
            initialWorldScope={
              selectedDomain === 'reading'
                ? 'books'
                : selectedDomain === 'all'
                  ? 'all'
                  : selectedDomain
            }
            onSaveFolder={async (payload) => {
              const res = await onSaveVisualFolder?.(payload);
              if (res?.unpinnedIds?.length > 0) {
                showToast({
                  message: 'Limite de 3 pastas fixadas: a mais antiga foi desafixada.',
                  type: 'info',
                });
              }
            }}
            onAssignWorksToFolder={onAssignWorksToVisualFolder}
          />
        </Suspense>
      )}

      {/* Página / Folha de Entidade (Autor, Diretor, Estúdio, Elenco, Banda) */}
      <Suspense fallback={null}>
        {activeEntity && (
          <EntitySheetModal
            entity={activeEntity}
            allItems={items}
            tmdbKey={tmdbKey}
            onClose={() => setActiveEntity(null)}
            onSelectWork={(work) => {
              setActiveEntity(null);
              onSelectItem?.(work);
            }}
            onQuickCatalogCandidate={(cand) => {
              onAddItem?.({
                ...cand,
                status: 'queued',
                inBacklog: true,
              });
              setActiveEntity(null);
            }}
          />
        )}
      </Suspense>
    </NativePullToRefresh>
  );
}
