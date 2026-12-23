import {
  ArrowLeft, Award, Bookmark, CalendarClock, Check, ChevronDown, ChevronUp, Download, Edit3,
  Film, FolderOpen, Link2, ListVideo, Plus, Quote, RotateCcw, Send, Share2,
  SlidersHorizontal, Sparkles, Star, Trash2, X,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  domainConfig, getDomainMeta, getDomainVocabulary, getStatusListForDomain,
  getWorkTypeLabel, inferDomainFromWork, normalizeDomainId,
} from '../config/domainConfig';
import { isFeatureEnabled } from '../config/featureFlags';
import { SOCIAL_ENABLED } from '../config/flags';
import { useToast } from '../context/ToastContext';
import { formatAnimeEpisodeCountLabel } from '../lib/animeEpisodes';
import { findEditionsOfWork, resolveBaseWorkForEdition } from '../lib/bookEditions';
import { registerCommand } from '../lib/commandRegistry';
import { COVER_VIEW_TRANSITION_NAME } from '../lib/coverTransition';
import { extractWorkEntities } from '../lib/entityHelpers';
import { formatNextAiringBadge } from '../lib/episodeStats';
import {
  buildAchievementsSyncPatch, formatGameAchievementsSummary, normalizeAchievementSource,
} from '../lib/gameDepth';
import { hapticSuccess, hapticTap, hapticWarning } from '../lib/haptics';
import { looksLikeIsbnInput } from '../lib/isbn';
import { isManualWork } from '../lib/manualWorkLink';
import { computeWorkCritiqueBadge } from '../lib/ratingBadges';
import { getPresentExternalRatingBadges, workHasAnyExternalIds } from '../lib/ratings';
import { getWorkSectionsForDomain } from '../lib/workSections';
import {
  enrichSeriesAndAnimeSeasons, enrichWorkWithExternalRatings, searchCinemaMedia,
} from '../services/cinemaApi';
import { findFranchiseForItem } from '../services/franchiseEngine';
import {
  loadAchievementSyncHandles, saveAchievementSyncHandles,
  syncRetroAchievementsGame, syncSteamGameAchievements,
} from '../services/gameDepthService';
import {
  fetchBookByIsbn, getDisplayGenres, getDisplaySynopsis, searchWorksByDomain,
} from '../services/multiDomainSearchService';
import {
  advanceEpisodeProgress, formatFlexibleProgressMetric, getDisplayTitles,
  getTodayLocalISO, getVerdictForScore, getVerdictMeta, getWorkDurationBadge,
  isEpisodicWork,
} from '../utils/backlogHelpers';
import {
  computeAlbumTrackRatingPatch, computeDomainQuickActionPatch, normalizeTrackRatingsMap,
} from '../utils/catalogDraftHelpers';
import { extractWorkAdaptivePalette, getWorkAdaptivePaletteSync } from '../utils/colorExtractor';
import { downloadWorkMarkdown } from '../utils/markdownExport';
import { playTactileSound } from '../utils/soundEffects';
import { CoverArt } from './CoverArt';
import { StatusBadge } from './StatusBadge';
import { NativeContextMenu } from './native/NativeContextMenu';
import { NativeGroupedList, NativeRow } from './native/NativeGroupedList';
import { ensureWorkDetailSectionsRegistered, renderFallbackWorkSections } from './work/sections';

const EntitySheetModal = lazy(() => import('./EntitySheetModal').then((m) => ({ default: m.EntitySheetModal })));
const WorkEditSheet = lazy(() => import('./work/WorkEditSheet').then((m) => ({ default: m.WorkEditSheet })));
const WorkManualLinkSheet = lazy(() => import('./work/WorkManualLinkSheet').then((m) => ({ default: m.WorkManualLinkSheet })));
const WorkAchievementsSheet = lazy(() => import('./work/WorkAchievementsSheet').then((m) => ({ default: m.WorkAchievementsSheet })));
const WorkReexperienceSheet = lazy(() => import('./work/WorkReexperienceSheet').then((m) => ({ default: m.WorkReexperienceSheet })));
const WorkShareCardModal = lazy(() => import('./work/WorkShareCardModal').then((m) => ({ default: m.WorkShareCardModal })));
const RichReviewComposerSheet = lazy(() => import('./work/RichReviewComposerSheet').then((m) => ({ default: m.RichReviewComposerSheet })));
const OmniKindleSenderSheet = lazy(() => import('./library/OmniKindleSenderSheet').then((m) => ({ default: m.OmniKindleSenderSheet })));

function formatLinkedBookSentSummary(book) {
  if (!book || typeof book !== 'object') return '';
  const history = Array.isArray(book.sendHistory) ? book.sendHistory : [];
  const latest = history.find((e) => e && e.ok === true && e.at) || null;
  const rawDate = latest?.at || book.lastSentToKindleAt || '';
  if (!rawDate) return '';
  let dateLabel = '';
  const str = String(rawDate).trim();
  const dateOnly = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    dateLabel = `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  } else {
    const parsed = new Date(str);
    if (!Number.isNaN(parsed.getTime())) {
      dateLabel = `${String(parsed.getDate()).padStart(2, '0')}/${String(
        parsed.getMonth() + 1
      ).padStart(2, '0')}/${parsed.getFullYear()}`;
    }
  }
  if (!dateLabel) return '';
  const via = latest?.via || book.lastSentVia || 'email';
  const target =
    via === 'usb-xteink' ? 'Xteink' : via === 'email' || via === 'usb-kindle' ? 'Kindle' : 'leitor';
  return `Enviado ao ${target} em ${dateLabel}`;
}

export function computeNextTop4Patch(item, allItems = []) {
  const currentRank = Number(item?.favoriteRank);
  if (Number.isInteger(currentRank) && currentRank >= 1 && currentRank <= 4) {
    return {
      favoriteRank: null,
      removedRank: currentRank,
    };
  }

  const targetDomain = inferDomainFromWork(item || {});
  const occupied = new Set(
    (Array.isArray(allItems) ? allItems : [])
      .filter((w) => w && w.id !== item?.id && inferDomainFromWork(w) === targetDomain)
      .map((w) => Number(w.favoriteRank))
      .filter((r) => Number.isInteger(r) && r >= 1 && r <= 4)
  );

  let chosenRank = 4;
  for (let slot = 1; slot <= 4; slot += 1) {
    if (!occupied.has(slot)) {
      chosenRank = slot;
      break;
    }
  }

  return {
    favoriteRank: chosenRank,
    isFavorite: true,
    removedRank: null,
  };
}

export function WorkDetailPage({
  item, allItems = [], profile = null, collections = [], visualFolders = [],
  geminiKey = '', tmdbKey = '', omdbKey = '', onClose, onUpdateItem,
  onSelectItem, onQuickCatalogItem, onToggleCollection, onCreateCollection,
  onOpenVisualFolder = null, onAssignToVisualFolder = null,
  onRemoveItem, onOpenJournal = null, onSavedProfilePost = null, onOpenGeminiSettings,
}) {
  ensureWorkDetailSectionsRegistered();

  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState('overview');
  const [synopsisExpanded, setSynopsisExpanded] = useState(false);
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);
  const [isEditDrawerOpen, setIsEditDrawerOpen] = useState(false);
  const [editMoreDetailsOpen, setEditMoreDetailsOpen] = useState(false);
  const [editFocusSection, setEditFocusSection] = useState(null);
  const [activeEntity, setActiveEntity] = useState(null);
  const [activeTrackRatingKey, setActiveTrackRatingKey] = useState(null);
  const [pendingPagesFillPrompt, setPendingPagesFillPrompt] = useState(false);
  const [top4PickerOpen, setTop4PickerOpen] = useState(false);
  const [subgenresLoading, setSubgenresLoading] = useState(false);
  const [rawgLoading, setRawgLoading] = useState(false);
  const [ratingsLoading, setRatingsLoading] = useState(false);
  const [linkSourceModalOpen, setLinkSourceModalOpen] = useState(false);
  const [linkSearchQuery, setLinkSearchQuery] = useState('');
  const [linkSearchLoading, setLinkSearchLoading] = useState(false);
  const [linkSearchResults, setLinkSearchResults] = useState([]);
  const [linkSearchError, setLinkSearchError] = useState('');
  const [isCompactHeaderVisible, setIsCompactHeaderVisible] = useState(false);
  const [achSourceTab, setAchSourceTab] = useState(() =>
    normalizeAchievementSource(item?.achievements?.source)
  );
  const [achSyncLoading, setAchSyncLoading] = useState(false);
  const [achSyncFeedback, setAchSyncFeedback] = useState({ type: 'idle', message: '' });
  const [achievementsModalOpen, setAchievementsModalOpen] = useState(false);
  const [reexperienceSheetOpen, setReexperienceSheetOpen] = useState(false);
  const [richReviewSheetOpen, setRichReviewSheetOpen] = useState(false);
  const [shareCardModalOpen, setShareCardModalOpen] = useState(false);
  const [shareCardInitialCaption, setShareCardInitialCaption] = useState('');
  const [shareCardItemOverride, setShareCardItemOverride] = useState(null);
  const [linkedLocalBook, setLinkedLocalBook] = useState(null);
  const [readerSenderOpen, setReaderSenderOpen] = useState(false);

  const refreshLinkedLocalBook = useCallback(async () => {
    if (!item?.id || normalizeDomainId(inferDomainFromWork(item)) !== 'reading') {
      setLinkedLocalBook(null);
      return;
    }
    try {
      const mod = await import('../services/bookStorage.js');
      const allBooks = await mod.listBookFiles({ includeBlob: false });
      const found =
        (Array.isArray(allBooks) ? allBooks : []).find(
          (b) => b && b.workId === item.id && b.hasLocalFile
        ) || null;
      setLinkedLocalBook(found);
    } catch {
      setLinkedLocalBook(null);
    }
  }, [item]);

  useEffect(() => {
    refreshLinkedLocalBook();
  }, [refreshLinkedLocalBook]);

  const linkedBookSentSummary = useMemo(
    () => formatLinkedBookSentSummary(linkedLocalBook),
    [linkedLocalBook]
  );
  const [achManualUnlockedDraft, setAchManualUnlockedDraft] = useState('');
  const [achManualTotalDraft, setAchManualTotalDraft] = useState('');
  const [steamIdDraft, setSteamIdDraft] = useState(
    () => loadAchievementSyncHandles().steamId
  );
  const [steamAppIdDraft, setSteamAppIdDraft] = useState(() =>
    item?.ids?.steam ? String(item.ids.steam) : ''
  );
  const [raUsernameDraft, setRaUsernameDraft] = useState(
    () => loadAchievementSyncHandles().retroachievementsUsername
  );
  const [raGameIdDraft, setRaGameIdDraft] = useState(() =>
    item?.ids?.retroachievements ? String(item.ids.retroachievements) : ''
  );
  const [ratingsMeta, setRatingsMeta] = useState({
    failedSources: [],
    omdbMissingKey: false,
    isOfflineCache: false,
    cacheDateLabel: '',
    hasAttempted: false,
  });

  const scrollContainerRef = useRef(null);
  const autoEnrichedIdsRef = useRef(new Set());
  const enrichAbortRef = useRef(null);
  const latestItemRef = useRef(item);
  latestItemRef.current = item;

  const runEnrichmentForWork = async (targetItem, { forceRefresh = false } = {}) => {
    if (!targetItem?.id) return;
    if (normalizeDomainId(inferDomainFromWork(targetItem)) !== 'cinema') return;
    enrichAbortRef.current?.abort();
    const controller = new AbortController();
    enrichAbortRef.current = controller;

    if (!workHasAnyExternalIds(targetItem)) {
      if (isEpisodicWork(targetItem) && Number(targetItem.totalSeasons || 1) <= 1) {
        enrichSeriesAndAnimeSeasons(targetItem, {
          tmdbApiKey: tmdbKey,
          signal: controller.signal,
        })
          .then((seasonRes) => {
            if (!seasonRes || controller.signal.aborted) return;
            const seasonPatch = {};
            if (Number(seasonRes.totalSeasons) > Number(targetItem.totalSeasons || 1)) {
              seasonPatch.totalSeasons = seasonRes.totalSeasons;
            }
            if (seasonRes.totalEpisodes && !targetItem.totalEpisodes) {
              seasonPatch.totalEpisodes = seasonRes.totalEpisodes;
            }
            if (
              Array.isArray(seasonRes.episodesPerSeason) &&
              seasonRes.episodesPerSeason.length > 0
            ) {
              seasonPatch.episodesPerSeason = seasonRes.episodesPerSeason;
            }
            if (seasonRes.tvmazeId && !targetItem.tvmazeId) {
              seasonPatch.tvmazeId = seasonRes.tvmazeId;
            }
            if (Object.keys(seasonPatch).length > 0) {
              onUpdateItem(targetItem.id, seasonPatch);
            }
          })
          .catch(() => {});
      }
      setRatingsLoading(false);
      setRatingsMeta({
        failedSources: [],
        omdbMissingKey: false,
        isOfflineCache: false,
        cacheDateLabel: '',
        hasAttempted: true,
      });
      return;
    }

    setRatingsLoading(true);
    try {
      const res = await enrichWorkWithExternalRatings(targetItem, {
        tmdbApiKey: tmdbKey,
        omdbApiKey: omdbKey,
        forceRefresh,
        allowStaleOffline: true,
        signal: controller.signal,
        maxConcurrency: 2,
      });
      if (controller.signal.aborted) return;

      const updatedWork = res?.work;
      if (updatedWork) {
        const patch = {};
        if (JSON.stringify(updatedWork.ids || {}) !== JSON.stringify(targetItem.ids || {})) {
          patch.ids = updatedWork.ids;
          patch.tmdbId = updatedWork.tmdbId ?? null;
          patch.imdbId = updatedWork.imdbId ?? '';
          patch.tvmazeId = updatedWork.tvmazeId ?? null;
          patch.anilistId = updatedWork.anilistId ?? null;
          patch.malId = updatedWork.malId ?? null;
          if (updatedWork.tmdbMediaType) patch.tmdbMediaType = updatedWork.tmdbMediaType;
        }
        if (updatedWork.backdropUrl && updatedWork.backdropUrl !== targetItem.backdropUrl) {
          patch.backdropUrl = updatedWork.backdropUrl;
        }
        if (
          JSON.stringify(updatedWork.externalRatings || {}) !==
          JSON.stringify(targetItem.externalRatings || {})
        ) {
          patch.externalRatings = updatedWork.externalRatings;
        }
        if (updatedWork.belongsToCollection && !targetItem.belongsToCollection) {
          patch.belongsToCollection = updatedWork.belongsToCollection;
        }
        if (updatedWork.tmdbStatus && updatedWork.tmdbStatus !== targetItem.tmdbStatus) {
          patch.tmdbStatus = updatedWork.tmdbStatus;
        }
        if (updatedWork.showStatus && updatedWork.showStatus !== targetItem.showStatus) {
          patch.showStatus = updatedWork.showStatus;
        }
        if (
          JSON.stringify(updatedWork.nextEpisode || null) !==
          JSON.stringify(targetItem.nextEpisode || null)
        ) {
          patch.nextEpisode = updatedWork.nextEpisode;
        }
        if (
          JSON.stringify(updatedWork.nextAiringEpisode || null) !==
          JSON.stringify(targetItem.nextAiringEpisode || null)
        ) {
          patch.nextAiringEpisode = updatedWork.nextAiringEpisode;
        }
        if (updatedWork.franchiseName && !targetItem.franchiseName) {
          patch.franchiseName = updatedWork.franchiseName;
        }
        if (
          Array.isArray(updatedWork.franchiseRelations) &&
          updatedWork.franchiseRelations.length > 0 &&
          (!Array.isArray(targetItem.franchiseRelations) ||
            targetItem.franchiseRelations.length === 0)
        ) {
          patch.franchiseRelations = updatedWork.franchiseRelations;
        }
        if (updatedWork.director && !targetItem.director) {
          patch.director = updatedWork.director;
        }
        if (updatedWork.studio && !targetItem.studio) {
          patch.studio = updatedWork.studio;
        }
        if (
          String(updatedWork.synopsis || '').length >
          String(targetItem.synopsis || '').length
        ) {
          patch.synopsis = updatedWork.synopsis;
          patch.overview = updatedWork.synopsis;
        }
        if (
          isEpisodicWork(targetItem) &&
          Number(updatedWork.totalSeasons) > Number(targetItem.totalSeasons || 1)
        ) {
          patch.totalSeasons = updatedWork.totalSeasons;
        }
        if (
          isEpisodicWork(targetItem) &&
          updatedWork.totalEpisodes &&
          !targetItem.totalEpisodes
        ) {
          patch.totalEpisodes = updatedWork.totalEpisodes;
        }
        if (
          isEpisodicWork(targetItem) &&
          Array.isArray(updatedWork.episodesPerSeason) &&
          updatedWork.episodesPerSeason.length > 0 &&
          (!Array.isArray(targetItem.episodesPerSeason) ||
            targetItem.episodesPerSeason.length === 0)
        ) {
          patch.episodesPerSeason = updatedWork.episodesPerSeason;
        }
        if (Object.keys(patch).length > 0) {
          onUpdateItem(targetItem.id, patch);
        }
      }

      setRatingsMeta({
        failedSources: res?.meta?.failedSources || [],
        omdbMissingKey: Boolean(res?.meta?.omdbMissingKey),
        isOfflineCache: Boolean(res?.meta?.isOfflineCache),
        cacheDateLabel: res?.meta?.cacheDateLabel || '',
        hasAttempted: true,
      });
    } catch {
      if (!controller.signal.aborted) {
        setRatingsMeta((prev) => ({
          ...prev,
          failedSources: ['rede'],
          hasAttempted: true,
        }));
      }
    } finally {
      if (!controller.signal.aborted) {
        setRatingsLoading(false);
      }
    }
  };

  useEffect(() => {
    setActiveTab('overview');
    setSynopsisExpanded(false);
    setMoreDetailsOpen(false);
    setIsEditDrawerOpen(false);
    setEditMoreDetailsOpen(false);
    setEditFocusSection(null);
    setActiveTrackRatingKey(null);
    setPendingPagesFillPrompt(false);
    setTop4PickerOpen(false);
    setAchievementsModalOpen(false);
    setLinkSourceModalOpen(false);
    setRichReviewSheetOpen(false);
    setShareCardItemOverride(null);
    setIsCompactHeaderVisible(false);
    setAchSyncLoading(false);
    setAchSyncFeedback({ type: 'idle', message: '' });
    const savedHandles = loadAchievementSyncHandles();
    setSteamIdDraft(savedHandles.steamId);
    setRaUsernameDraft(savedHandles.retroachievementsUsername);
    const currentForAch = latestItemRef.current;
    setAchSourceTab(normalizeAchievementSource(currentForAch?.achievements?.source));
    setSteamAppIdDraft(
      currentForAch?.ids?.steam ? String(currentForAch.ids.steam) : ''
    );
    setRaGameIdDraft(
      currentForAch?.ids?.retroachievements
        ? String(currentForAch.ids.retroachievements)
        : ''
    );
    setRatingsMeta({
      failedSources: [],
      omdbMissingKey: false,
      isOfflineCache: false,
      cacheDateLabel: '',
      hasAttempted: false,
    });

    const current = latestItemRef.current;
    if (!current?.id) return undefined;
    if (normalizeDomainId(inferDomainFromWork(current)) !== 'cinema') {
      return () => {
        enrichAbortRef.current?.abort();
      };
    }

    const badges = getPresentExternalRatingBadges(current.externalRatings);
    const missingSeasons =
      isEpisodicWork(current) &&
      Number(current.totalSeasons || 1) <= 1 &&
      (!Array.isArray(current.episodesPerSeason) ||
        current.episodesPerSeason.length === 0);
    const hasMissingExpected =
      missingSeasons ||
      (current.workType === 'anime'
        ? !current.externalRatings?.anilist ||
          (Boolean(current.ids?.mal || current.malId) && !current.externalRatings?.mal) ||
          !Array.isArray(current.franchiseRelations) ||
          current.franchiseRelations.length === 0
        : !current.externalRatings?.tmdb ||
          (Boolean(current.ids?.imdb || current.imdbId) &&
            !current.externalRatings?.imdb));
    const needsAutoFetch =
      (workHasAnyExternalIds(current) || missingSeasons) &&
      !autoEnrichedIdsRef.current.has(current.id) &&
      (!current.backdropUrl || badges.length === 0 || hasMissingExpected);

    if (needsAutoFetch) {
      autoEnrichedIdsRef.current.add(current.id);
      runEnrichmentForWork(current, { forceRefresh: false });
    }

    return () => {
      enrichAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  // Suporte a tecla Escape para fechar a folha ativa ou a página
  useEffect(() => {
    if (!item) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (activeEntity) setActiveEntity(null);
        else if (shareCardModalOpen) setShareCardModalOpen(false);
        else if (richReviewSheetOpen) setRichReviewSheetOpen(false);
        else if (reexperienceSheetOpen) setReexperienceSheetOpen(false);
        else if (achievementsModalOpen) setAchievementsModalOpen(false);
        else if (linkSourceModalOpen) setLinkSourceModalOpen(false);
        else if (isEditDrawerOpen) setIsEditDrawerOpen(false);
        else onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    item,
    activeEntity,
    shareCardModalOpen,
    richReviewSheetOpen,
    reexperienceSheetOpen,
    achievementsModalOpen,
    linkSourceModalOpen,
    isEditDrawerOpen,
    onClose,
  ]);

  // Politica nunca modal sobre modal: abrir uma sheet fecha qualquer outra
  const openEditDrawer = useCallback(
    ({ expandMoreDetails = false, focusSection = null } = {}) => {
      setAchievementsModalOpen(false);
      setLinkSourceModalOpen(false);
      setReexperienceSheetOpen(false);
      setRichReviewSheetOpen(false);
      setShareCardModalOpen(false);
      setActiveEntity(null);
      if (expandMoreDetails) setEditMoreDetailsOpen(true);
      setEditFocusSection(focusSection);
      setIsEditDrawerOpen(true);
    },
    []
  );

  const openRichReviewSheet = useCallback(() => {
    setIsEditDrawerOpen(false);
    setAchievementsModalOpen(false);
    setLinkSourceModalOpen(false);
    setReexperienceSheetOpen(false);
    setShareCardModalOpen(false);
    setActiveEntity(null);
    hapticTap();
    setRichReviewSheetOpen(true);
  }, []);

  const openShareCardModal = useCallback((customCaption = '', itemOverride = null) => {
    setIsEditDrawerOpen(false);
    setAchievementsModalOpen(false);
    setLinkSourceModalOpen(false);
    setReexperienceSheetOpen(false);
    setRichReviewSheetOpen(false);
    setActiveEntity(null);
    setShareCardInitialCaption(typeof customCaption === 'string' ? customCaption : '');
    setShareCardItemOverride(
      itemOverride && typeof itemOverride === 'object' && itemOverride.id
        ? itemOverride
        : null
    );
    hapticTap();
    setShareCardModalOpen(true);
  }, []);

  const openAchievementsSheet = useCallback(
    (mode = achSourceTab) => {
      const current = latestItemRef.current;
      const cleanMode = normalizeAchievementSource(mode);
      setIsEditDrawerOpen(false);
      setLinkSourceModalOpen(false);
      setRichReviewSheetOpen(false);
      setActiveEntity(null);
      setAchSourceTab(cleanMode);
      setAchSyncFeedback({ type: 'idle', message: '' });
      setAchManualUnlockedDraft(
        current?.achievements?.unlocked !== null &&
          current?.achievements?.unlocked !== undefined
          ? String(current.achievements.unlocked)
          : ''
      );
      setAchManualTotalDraft(
        current?.achievements?.total !== null && current?.achievements?.total !== undefined
          ? String(current.achievements.total)
          : ''
      );
      const handles = loadAchievementSyncHandles();
      if (!steamIdDraft && handles.steamId) setSteamIdDraft(handles.steamId);
      if (!raUsernameDraft && handles.retroachievementsUsername) {
        setRaUsernameDraft(handles.retroachievementsUsername);
      }
      setSteamAppIdDraft(
        current?.ids?.steam ? String(current.ids.steam) : steamAppIdDraft || ''
      );
      setRaGameIdDraft(
        current?.ids?.retroachievements
          ? String(current.ids.retroachievements)
          : raGameIdDraft || ''
      );
      setAchievementsModalOpen(true);
    },
    [achSourceTab, steamIdDraft, steamAppIdDraft, raUsernameDraft, raGameIdDraft]
  );

  const openManualLinkSheet = useCallback(() => {
    const current = latestItemRef.current;
    if (!current) return;
    const domain = normalizeDomainId(inferDomainFromWork(current));
    setIsEditDrawerOpen(false);
    setAchievementsModalOpen(false);
    setRichReviewSheetOpen(false);
    setActiveEntity(null);
    const defaultQ = String(
      current.isbnOrDoi ||
        `${current.title || ''} ${current.creator || current.author || ''}`.trim()
    ).trim();
    setLinkSearchQuery(defaultQ);
    setLinkSearchError('');
    setLinkSearchResults([]);
    setLinkSourceModalOpen(true);
    if (defaultQ.length >= 2) {
      setLinkSearchLoading(true);
      const runner =
        domain === 'reading' && looksLikeIsbnInput(defaultQ)
          ? fetchBookByIsbn(defaultQ)
          : domain === 'cinema'
            ? searchCinemaMedia(defaultQ, { tmdbApiKey: tmdbKey })
            : searchWorksByDomain(domain, defaultQ);
      Promise.resolve(runner)
        .then((out) => {
          setLinkSearchResults(
            Array.isArray(out?.results) ? out.results.slice(0, 12) : []
          );
          if (!out?.ok && out?.error) setLinkSearchError(out.error);
        })
        .catch(() => setLinkSearchError('Falha ao buscar nas fontes externas.'))
        .finally(() => setLinkSearchLoading(false));
    }
  }, [tmdbKey]);

  const handleMarkCompletedWithUndo = useCallback(() => {
    const current = latestItemRef.current;
    if (!current?.id) return;
    const domain = normalizeDomainId(inferDomainFromWork(current));
    const vocab = getDomainVocabulary(domain);
    const undoSnapshot = {
      status: current.status,
      completedDate: current.completedDate || null,
      completedAt: current.completedAt || null,
      progress: current.progress ?? 0,
    };
    const today = getTodayLocalISO();
    onUpdateItem(current.id, {
      status: 'completed',
      inBacklog: true,
      completedDate: today,
      completedAt: today,
      progress: 100,
    });
    if (
      domain === 'reading' &&
      Number(current.totalPages) > 0 &&
      Number(current.pagesRead || 0) < Number(current.totalPages)
    ) {
      setPendingPagesFillPrompt(true);
    }
    hapticSuccess();
    playTactileSound('complete');
    showToast({
      message: `"${current.title}" marcado como ${vocab.statuses.completed}.`,
      type: 'success',
      duration: 6000,
      action: {
        label: 'Desfazer',
        onClick: () => {
          setPendingPagesFillPrompt(false);
          onUpdateItem(current.id, undoSnapshot);
        },
      },
    });
  }, [onUpdateItem, showToast]);

  const focusRatingSection = useCallback(() => {
    setActiveTab('overview');
    setTimeout(() => {
      const el = scrollContainerRef.current?.querySelector(
        '[data-section-anchor="work-rating"]'
      );
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus?.();
      }
    }, 60);
  }, []);

  // Comandos contextuais da ficha na Paleta de Comandos (Fase 4B.6)
  useEffect(() => {
    if (!item?.id) return undefined;
    const workTitle = item.title || 'esta obra';
    const unregisterRate = registerCommand({
      id: 'work-detail-rate',
      label: 'Avaliar esta obra',
      hint: `Ir para avaliação em estrelas de "${workTitle}"`,
      kind: 'Obra atual',
      iconKey: 'film',
      keywords: ['avaliar', 'nota', 'estrelas', workTitle],
      order: 5,
      run: () => focusRatingSection(),
    });
    const unregisterComplete = registerCommand({
      id: 'work-detail-complete',
      label: 'Marcar como concluída',
      hint: `Concluir "${workTitle}" agora (com Desfazer)`,
      kind: 'Obra atual',
      iconKey: 'activity',
      keywords: ['concluir', 'concluida', 'zerar', 'terminar', workTitle],
      order: 6,
      run: () => handleMarkCompletedWithUndo(),
    });
    const unregisterCollection = registerCommand({
      id: 'work-detail-collection',
      label: 'Adicionar à coleção',
      hint: `Escolher coleções para "${workTitle}"`,
      kind: 'Obra atual',
      iconKey: 'folder',
      keywords: ['colecao', 'lista', 'mostra', workTitle],
      order: 7,
      run: () => openEditDrawer({ focusSection: 'collections' }),
    });

    return () => {
      unregisterRate();
      unregisterComplete();
      unregisterCollection();
    };
  }, [
    item?.id,
    item?.title,
    focusRatingSection,
    handleMarkCompletedWithUndo,
    openEditDrawer,
  ]);

  const handleSyncSteamAchievements = async ({
    overrideSteamId = steamIdDraft,
    overrideAppId =
      steamAppIdDraft || (item?.ids?.steam ? String(item.ids.steam) : ''),
  } = {}) => {
    if (!item?.id || achSyncLoading) return;
    const cleanSteamId = String(overrideSteamId || '').trim();
    const cleanAppId = String(overrideAppId || '').trim();
    if (!cleanSteamId) {
      openAchievementsSheet('steam');
      return;
    }

    setAchSyncLoading(true);
    setAchSyncFeedback({
      type: 'info',
      message: 'Sincronizando conquistas na Steam...',
    });
    try {
      saveAchievementSyncHandles({ steamId: cleanSteamId });
      const res = await syncSteamGameAchievements({
        steamId: cleanSteamId,
        appId: cleanAppId,
        gameTitle: item.title || '',
      });
      if (!res.ok || !res.achievements) {
        setAchSyncFeedback({
          type: 'error',
          message:
            res.error || 'Não foi possível sincronizar conquistas Steam.',
        });
        showToast({
          message: res.error || 'Falha ao sincronizar conquistas Steam.',
          type: 'error',
        });
        return;
      }

      const patch = buildAchievementsSyncPatch(item, res.achievements, {
        steamAppId: res.resolvedAppId || cleanAppId,
      });
      if (patch) onUpdateItem(item.id, patch);
      if (res.resolvedAppId) setSteamAppIdDraft(String(res.resolvedAppId));
      const summary = formatGameAchievementsSummary(res.achievements);
      setAchSyncFeedback({
        type: 'success',
        message: `Steam sincronizada: ${summary?.label || `${res.achievements.unlocked} obtidos`}.`,
      });
      setAchievementsModalOpen(false);
      hapticSuccess();
      showToast({
        message: `Conquistas Steam atualizadas (${summary?.label || `${res.achievements.unlocked} obtidos`}).`,
        type: 'success',
      });
    } finally {
      setAchSyncLoading(false);
    }
  };

  const handleSyncRetroAchievements = async ({
    overrideUsername = raUsernameDraft,
    overrideGameId =
      raGameIdDraft ||
      (item?.ids?.retroachievements
        ? String(item.ids.retroachievements)
        : ''),
  } = {}) => {
    if (!item?.id || achSyncLoading) return;
    const cleanUser = String(overrideUsername || '').trim();
    const cleanGameId = String(overrideGameId || '').trim();
    if (!cleanUser || !cleanGameId) {
      openAchievementsSheet('retroachievements');
      return;
    }

    setAchSyncLoading(true);
    setAchSyncFeedback({
      type: 'info',
      message: 'Sincronizando conquistas no RetroAchievements...',
    });
    try {
      saveAchievementSyncHandles({ retroachievementsUsername: cleanUser });
      const res = await syncRetroAchievementsGame({
        username: cleanUser,
        gameId: cleanGameId,
      });
      if (!res.ok || !res.achievements) {
        setAchSyncFeedback({
          type: 'error',
          message:
            res.error || 'Não foi possível sincronizar no RetroAchievements.',
        });
        showToast({
          message: res.error || 'Falha ao sincronizar RetroAchievements.',
          type: 'error',
        });
        return;
      }

      const patch = buildAchievementsSyncPatch(item, res.achievements, {
        retroachievementsGameId: cleanGameId,
      });
      if (patch) onUpdateItem(item.id, patch);
      setRaGameIdDraft(cleanGameId);
      const summary = formatGameAchievementsSummary(res.achievements);
      const consoleSuffix = res.consoleName ? ` · ${res.consoleName}` : '';
      setAchSyncFeedback({
        type: 'success',
        message: `RetroAchievements sincronizado: ${summary?.label || `${res.achievements.unlocked} obtidos`}${consoleSuffix}.`,
      });
      setAchievementsModalOpen(false);
      hapticSuccess();
      showToast({
        message: `RetroAchievements atualizado (${summary?.label || `${res.achievements.unlocked} obtidos`}).`,
        type: 'success',
      });
    } finally {
      setAchSyncLoading(false);
    }
  };

  const franchise = useMemo(
    () =>
      item
        ? findFranchiseForItem(item, allItems.length > 0 ? allItems : [item])
        : null,
    [item, allItems]
  );

  const [adaptivePalette, setAdaptivePalette] = useState(() =>
    item ? getWorkAdaptivePaletteSync(item) : null
  );

  useEffect(() => {
    if (!item) return undefined;
    let cancelled = false;
    setAdaptivePalette(getWorkAdaptivePaletteSync(item));
    extractWorkAdaptivePalette(item)
      .then((res) => {
        if (!cancelled && res) setAdaptivePalette(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [item]);

  if (!item) return null;

  const critiqueBadge = computeWorkCritiqueBadge(item);
  const workDomain = normalizeDomainId(inferDomainFromWork(item));
  const domainMeta = getDomainMeta(workDomain);
  const workVocab = getDomainVocabulary(workDomain);
  const statuses = getStatusListForDomain(workDomain);
  const { ui } = domainConfig;
  const genres = getDisplayGenres(item, { max: 3 });
  const moods = Array.isArray(item.moods)
    ? item.moods
    : Array.isArray(item.atmosphere)
      ? item.atmosphere
      : [];
  const tags = Array.isArray(item.tags) ? item.tags : [];
  const verdictMeta = item.verdict ? getVerdictMeta(item.verdict) : null;
  const quotesCount = Array.isArray(item.quotes) ? item.quotes.length : 0;
  const displayTitles = getDisplayTitles(item, 'bilingual');
  const creatorLabel =
    item.creator || item.director || item.studio || item.author || '';
  const episodic = workDomain === 'cinema' && isEpisodicWork(item);
  const nextAiringBadge = episodic ? formatNextAiringBadge(item) : null;
  const durationBadge = getWorkDurationBadge(item);
  const workFormatLabel = getWorkTypeLabel(item, workDomain);
  const domainQuickMetric =
    workDomain !== 'cinema' ? formatFlexibleProgressMetric(item) : null;
  const albumTrackRatings = normalizeTrackRatingsMap(item.trackRatings);
  const synopsisText = getDisplaySynopsis(item);
  const isLongSynopsis = synopsisText.length > 260;

  const curSeason = Math.max(1, Number(item.currentSeason) || 1);
  const curEp = Math.max(0, Number(item.currentEpisode) || 0);
  const currentFavRank =
    Number.isInteger(Number(item.favoriteRank)) &&
    Number(item.favoriteRank) >= 1 &&
    Number(item.favoriteRank) <= 4
      ? Number(item.favoriteRank)
      : null;

  const runDomainQuickAction = (actionType) => {
    const plan = computeDomainQuickActionPatch(item, actionType, {
      allowCompletion: true,
    });
    if (!plan) return;
    onUpdateItem(item.id, plan.patch);
    hapticSuccess();
    playTactileSound(plan.sound || 'page');
    showToast({
      message: plan.toastMessage,
      type: 'success',
      duration: 6000,
      action: {
        label: 'Desfazer',
        onClick: () => {
          onUpdateItem(item.id, plan.undoSnapshot);
        },
      },
    });
  };

  const handleTrackRatingSelect = (track, idx, score10) => {
    const result = computeAlbumTrackRatingPatch(item, track, idx, score10);
    if (!result) return;
    onUpdateItem(item.id, result.patch);
    playTactileSound('page');
    showToast({
      message: result.toastMessage,
      type: 'success',
      duration: 6000,
      action: {
        label: 'Desfazer',
        onClick: () => {
          onUpdateItem(item.id, result.undoSnapshot);
        },
      },
    });
  };

  const handleStatusSelect = (nextStatusId) => {
    hapticTap();
    onUpdateItem(item.id, { status: nextStatusId, inBacklog: true });
    if (
      workDomain === 'reading' &&
      nextStatusId === 'completed' &&
      Number(item.totalPages) > 0 &&
      Number(item.pagesRead || 0) < Number(item.totalPages)
    ) {
      setPendingPagesFillPrompt(true);
    } else {
      setPendingPagesFillPrompt(false);
    }
  };

  const handlePrimaryContextualAction = () => {
    if (workDomain === 'reading') {
      runDomainQuickAction('reading_pages');
      return;
    }
    if (workDomain === 'games') {
      runDomainQuickAction('games_1h');
      return;
    }
    if (workDomain === 'music') {
      runDomainQuickAction('music_listen');
      return;
    }
    if (episodic) {
      const undoSnapshot = {
        status: item.status,
        currentSeason: item.currentSeason ?? 1,
        currentEpisode: item.currentEpisode ?? 0,
        watchedEpisodes: item.watchedEpisodes || {},
        progress: item.progress ?? 0,
        completedDate: item.completedDate || null,
        updatedAt: item.updatedAt || item.createdAt || null,
      };
      const patch = advanceEpisodeProgress(item, 1, {
        allowExpandSeasons: true,
      });
      hapticSuccess();
      playTactileSound(patch.status === 'completed' ? 'complete' : 'page');
      onUpdateItem(item.id, patch);
      showToast({
        message: `Progresso atualizado: T${patch.currentSeason || curSeason} · E${patch.currentEpisode || curEp + 1}`,
        type: 'success',
        duration: 6000,
        action: {
          label: 'Desfazer',
          onClick: () => onUpdateItem(item.id, undoSnapshot),
        },
      });
    } else {
      const undoSnapshot = {
        status: item.status,
        rewatchCount: Number(item.rewatchCount || 0),
        completedDate: item.completedDate || null,
        progress: item.progress ?? 0,
        updatedAt: item.updatedAt || item.createdAt || null,
      };
      const alreadyDone = item.status === 'completed';
      const patch = alreadyDone
        ? {
            rewatchCount: Number(item.rewatchCount || 0) + 1,
            completedDate: getTodayLocalISO(),
          }
        : {
            status: 'completed',
            inBacklog: true,
            completedDate: getTodayLocalISO(),
          };
      hapticSuccess();
      playTactileSound('complete');
      onUpdateItem(item.id, patch);
      showToast({
        message: alreadyDone
          ? `${workVocab.revisitBadgePrefix} #${patch.rewatchCount} registrado para "${item.title}".`
          : `"${item.title}" marcado como ${workVocab.statuses.completed}.`,
        type: 'success',
        duration: 6000,
        action: {
          label: 'Desfazer',
          onClick: () => onUpdateItem(item.id, undoSnapshot),
        },
      });
    }
  };

  const handleToggleTop4 = (explicitSlot = null) => {
    hapticTap();
    if (explicitSlot !== null) {
      if (currentFavRank === explicitSlot) {
        onUpdateItem(item.id, { favoriteRank: null });
        showToast({
          message: 'Removido da vitrine Top 4 Favoritos.',
          type: 'info',
        });
      } else {
        const currentOccupant = allItems.find(
          (w) =>
            w.id !== item.id &&
            inferDomainFromWork(w) === workDomain &&
            Number(w.favoriteRank) === explicitSlot
        );
        if (currentOccupant) {
          onUpdateItem(currentOccupant.id, {
            favoriteRank: currentFavRank || null,
          });
        }
        onUpdateItem(item.id, { favoriteRank: explicitSlot, isFavorite: true });
        showToast({
          message: `"${item.title}" fixado no Top #${explicitSlot} (${workVocab.favoritesTabLabel}).`,
          type: 'success',
        });
      }
      setTop4PickerOpen(false);
      return;
    }

    const res = computeNextTop4Patch(item, allItems);
    if (res.favoriteRank === null) {
      onUpdateItem(item.id, { favoriteRank: null });
      showToast({
        message: 'Removido da vitrine Top 4 Favoritos.',
        type: 'info',
      });
    } else {
      const currentOccupant = allItems.find(
        (w) =>
          w.id !== item.id &&
          inferDomainFromWork(w) === workDomain &&
          Number(w.favoriteRank) === res.favoriteRank
      );
      if (currentOccupant) {
        onUpdateItem(currentOccupant.id, { favoriteRank: null });
      }
      onUpdateItem(item.id, {
        favoriteRank: res.favoriteRank,
        isFavorite: true,
      });
      showToast({
        message: `"${item.title}" fixado no Top #${res.favoriteRank} (${workVocab.favoritesTabLabel}).`,
        type: 'success',
      });
    }
  };

  const animeReleasedInfo =
    workDomain === 'cinema' && item.workType === 'anime'
      ? formatAnimeEpisodeCountLabel(item)
      : null;
  const editionBaseWork =
    workDomain === 'reading' ? resolveBaseWorkForEdition(item, allItems) : null;
  const linkedBookEditions =
    workDomain === 'reading' ? findEditionsOfWork(item.id, allItems) : [];

  const metadataParts = [
    domainMeta.shortLabel,
    item.releaseYear ? String(item.releaseYear) : null,
    creatorLabel || null,
    workDomain === 'cinema'
      ? animeReleasedInfo?.kind === 'released-so-far' && animeReleasedInfo.label
        ? animeReleasedInfo.label
        : durationBadge ||
          (episodic
            ? `${Math.max(1, Number(item.totalSeasons) || 1)} temp.`
            : null)
      : domainQuickMetric,
    workFormatLabel,
  ].filter(Boolean);

  // UMA ação primária contextual no cabeçalho editorial e no cabeçalho compacto ao rolar
  const primaryActionLabel =
    workDomain === 'reading'
      ? `+10 págs (${Number(item.pagesRead || 0)}${Number(item.totalPages) > 0 ? `/${item.totalPages}` : ''})`
      : workDomain === 'games'
        ? `+1 h (${Number(item.hoursPlayed || 0)}h)`
        : workDomain === 'music'
          ? `+1 audição (${Number(item.listenCount || 0)}x)`
          : episodic
            ? `+1 Ep (T${curSeason} · E${curEp})`
            : item.status === 'completed'
              ? 'Registrar Rewatch (+1)'
              : `Marcar como ${workVocab.statuses.completed}`;

  const primaryActionCompactLabel =
    workDomain === 'reading'
      ? '+10 págs'
      : workDomain === 'games'
        ? '+1 h'
        : workDomain === 'music'
          ? '+1 audição'
          : episodic
            ? '+1 Ep'
            : item.status === 'completed'
              ? '+1 Rewatch'
              : 'Concluir';

  const PrimaryActionIcon = !episodic && workDomain === 'cinema' ? Check : Plus;

  const handleTogglePriority = useCallback(() => {
    const current = latestItemRef.current;
    if (!current?.id) return;
    const nextPriority = !Boolean(current.isPriority || current.progress_data?.isPriority);
    hapticSuccess();
    onUpdateItem(current.id, { isPriority: nextPriority });
    showToast({
      message: nextPriority
        ? `"${current.title}" marcado como Próximo da Fila.`
        : `"${current.title}" removido da Fila Prioritária.`,
      type: 'success',
    });
  }, [onUpdateItem, showToast]);

  const contextMenuItems = [
    {
      id: 'ctx-rate',
      label: 'Avaliar esta obra',
      icon: Star,
      onSelect: () => focusRatingSection(),
    },
    {
      id: 'ctx-priority',
      label: item.isPriority ? 'Remover da Fila Prioritária' : 'Próximo da Fila',
      icon: Bookmark,
      onSelect: () => handleTogglePriority(),
    },
    {
      id: 'ctx-rich-review',
      label: 'Escrever Review Rica',
      icon: Sparkles,
      onSelect: () => openRichReviewSheet(),
    },
    {
      id: 'ctx-complete',
      label: 'Marcar como concluída',
      icon: Check,
      onSelect: () => handleMarkCompletedWithUndo(),
    },
    {
      id: 'ctx-top4',
      label: currentFavRank ? `Remover do Top #${currentFavRank}` : 'Fixar nos Top 4',
      icon: Award,
      onSelect: () => handleToggleTop4(null),
    },
    {
      id: 'ctx-collections',
      label: 'Adicionar à coleção',
      icon: FolderOpen,
      onSelect: () => openEditDrawer({ focusSection: 'collections' }),
    },
    {
      id: 'ctx-edit',
      label: 'Editar Metadados',
      icon: SlidersHorizontal,
      onSelect: () => openEditDrawer({ expandMoreDetails: false }),
    },
    ...(isManualWork(item)
      ? [
          {
            id: 'ctx-link-source',
            label: 'Vincular a uma fonte',
            icon: Link2,
            onSelect: () => openManualLinkSheet(),
          },
        ]
      : []),
    ...(typeof onOpenJournal === 'function'
      ? [
          {
            id: 'ctx-publish-work',
            label: 'Publicar sobre esta obra',
            icon: Edit3,
            onSelect: () => {
              onClose?.();
              onOpenJournal(item.id);
            },
          },
        ]
      : []),
    ...(linkedLocalBook?.hasLocalFile
      ? [
          {
            id: 'ctx-send-to-reader',
            label: 'Enviar para o leitor',
            icon: Send,
            onSelect: () => {
              setIsEditDrawerOpen(false);
              setReaderSenderOpen(true);
            },
          },
        ]
      : []),
    {
      id: 'ctx-export',
      label: 'Exportar ficha (.md)',
      icon: Download,
      onSelect: () => {
        downloadWorkMarkdown(item);
        hapticSuccess();
        showToast({ message: 'Ficha exportada em Markdown (.md).', type: 'success' });
      },
    },
    {
      id: 'ctx-delete',
      label: ui.detail.removeLabel,
      icon: Trash2,
      destructive: true,
      onSelect: () => {
        hapticWarning();
        onRemoveItem(item.id);
        onClose?.();
      },
    },
  ];

  const isSquareCover = workDomain === 'music';
  const coverFrameClass = isSquareCover
    ? 'h-[144px] w-[144px] sm:h-[184px] sm:w-[184px]'
    : 'h-[180px] w-[120px] sm:h-[240px] sm:w-[160px]';
  const coverAspectStyle = isSquareCover
    ? { aspectRatio: '1 / 1' }
    : { aspectRatio: '2 / 3' };

  const sectionContext = {
    item,
    allItems,
    workDomain,
    domainMeta,
    workVocab,
    workFormatLabel,
    uiDetail: ui.detail,
    isEpisodic: episodic,
    curSeason,
    curEp,
    genres,
    moods,
    tags,
    franchise,
    editionBaseWork,
    linkedBookEditions,
    albumTrackRatings,
    activeTrackRatingKey,
    setActiveTrackRatingKey,
    moreDetailsOpen,
    setMoreDetailsOpen,
    rawgLoading,
    setRawgLoading,
    subgenresLoading,
    setSubgenresLoading,
    ratingsLoading,
    ratingsMeta,
    tmdbKey,
    omdbKey,
    achSourceTab,
    setAchSourceTab,
    achSyncLoading,
    achSyncFeedback,
    setAchSyncFeedback,
    steamIdDraft,
    steamAppIdDraft,
    raUsernameDraft,
    raGameIdDraft,
    openAchievementsSheet,
    handleSyncSteamAchievements,
    handleSyncRetroAchievements,
    runDomainQuickAction,
    handleTrackRatingSelect,
    handleStatusSelect,
    setPendingPagesFillPrompt,
    onRetryExternalRatings: () => {
      autoEnrichedIdsRef.current.add(item.id);
      runEnrichmentForWork(item, { forceRefresh: true });
    },
    onOpenApiSettings: () => {
      onClose?.();
      onOpenGeminiSettings?.();
    },
    onOpenEditDrawer: openEditDrawer,
    onOpenRichReview: openRichReviewSheet,
    onOpenReexperienceSheet: () => {
      setIsEditDrawerOpen(false);
      setAchievementsModalOpen(false);
      setLinkSourceModalOpen(false);
      setRichReviewSheetOpen(false);
      setReexperienceSheetOpen(true);
    },
    onSelectEntity: setActiveEntity,
    onSelectItem,
    onQuickCatalogItem,
    onUpdateItem,
    onOpenJournal:
      typeof onOpenJournal === 'function'
        ? (workId, opts) => {
            onClose?.();
            onOpenJournal(workId, opts);
          }
        : null,
    onOpenShareReview: (reviewText = '') => openShareCardModal(reviewText),
    onMarkCompleted: handlePrimaryContextualAction,
    showToast,
  };

  const useSectionRegistry = isFeatureEnabled('workSectionRegistry');

  const renderSlotSections = (slot) => {
    if (useSectionRegistry) {
      return getWorkSectionsForDomain(workDomain, sectionContext, { slot }).map(
        (sec) => sec.render(sectionContext)
      );
    }
    return renderFallbackWorkSections(slot, sectionContext);
  };

  const entities = extractWorkEntities(item);
  const memberVisualFolders = useMemo(() => {
    const idStr = String(item?.id || '');
    if (!idStr || !Array.isArray(visualFolders)) return [];
    const byId = new Map((Array.isArray(allItems) ? allItems : []).map((w) => [String(w.id), w]));
    return visualFolders
      .filter((f) => f && !f.archived && Array.isArray(f.orderedWorkIds) && f.orderedWorkIds.some((wid) => String(wid) === idStr))
      .map((f) => {
        const works = f.orderedWorkIds.map((wid) => byId.get(String(wid))).filter(Boolean);
        const done = works.filter((w) => w.status === 'completed' || w.status === 'finished').length;
        return { folder: f, done, total: works.length };
      });
  }, [visualFolders, item?.id, allItems]);

  return (
    <div
      ref={scrollContainerRef}
      onScroll={(e) => {
        const nextCompact = e.currentTarget.scrollTop > 220;
        if (nextCompact !== isCompactHeaderVisible) {
          setIsCompactHeaderVisible(nextCompact);
        }
      }}
      className="fixed inset-0 z-50 overflow-y-auto bg-app text-ink"
      role="dialog"
      aria-modal="true"
      aria-label={`Página da obra ${item.title}`}
      style={
        adaptivePalette
          ? {
              '--work-accent': adaptivePalette.workAccent,
              '--work-glow': adaptivePalette.workGlow,
              '--work-contrast': adaptivePalette.workContrast,
            }
          : undefined
      }
    >
      {/* Cabeçalho compacto fixo ao rolar (título + UMA ação primária) */}
      <div
        data-testid="work-detail-compact-header"
        data-visible={isCompactHeaderVisible ? 'true' : 'false'}
        aria-hidden={!isCompactHeaderVisible}
        className={`native-chrome-header sticky top-0 z-30 border-b border-line transition-opacity ${
          isCompactHeaderVisible
            ? 'pointer-events-auto opacity-100'
            : 'pointer-events-none h-0 overflow-hidden border-b-0 opacity-0'
        }`}
        style={{
          paddingTop: isCompactHeaderVisible ? 'var(--native-safe-top)' : '0px',
          transitionDuration: 'var(--native-dur-fast)',
        }}
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-1.5 sm:px-6">
          <button
            type="button"
            tabIndex={isCompactHeaderVisible ? 0 : -1}
            onClick={onClose}
            aria-label={ui.detail.closeLabel}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[12px] text-ink hover:text-accent"
          >
            <ArrowLeft className="h-5 w-5" strokeWidth={1.5} />
          </button>

          <p className="native-headline min-w-0 flex-1 truncate text-center text-ink">
            {displayTitles.primary}
          </p>

          <button
            type="button"
            tabIndex={isCompactHeaderVisible ? 0 : -1}
            onClick={handlePrimaryContextualAction}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[12px] bg-accent px-3 text-xs font-semibold tabular-nums text-accent-ink hover:opacity-90"
          >
            <PrimaryActionIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
            <span>{primaryActionCompactLabel}</span>
          </button>
        </div>
      </div>

      {/* Fundo imersivo desfocado (blur(32px)) sob véu legível do tema ativo */}
      {(item.backdropUrl || item.coverUrl) && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden opacity-25"
        >
          <img
            src={item.backdropUrl || item.coverUrl}
            alt=""
            className="h-full w-full scale-110 object-cover"
            style={{ filter: 'blur(32px) saturate(1.25)' }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 0%, var(--work-glow, transparent), var(--bg-primary) 75%)',
            }}
          />
        </div>
      )}

      {/* CABEÇALHO EDITORIAL: capa 2:3 ou 1:1 com profundidade sutil, metadados em 1 linha e UMA ação primária */}
      <header className="relative z-10 w-full overflow-hidden border-b border-line bg-card">
        <div className="relative aspect-video w-full sm:aspect-auto sm:h-[340px] lg:h-[380px]">
          {item.backdropUrl ? (
            <img
              src={item.backdropUrl}
              alt=""
              aria-hidden="true"
              className="h-full w-full object-cover"
              style={{ objectPosition: 'center 20%' }}
            />
          ) : item.coverUrl ? (
            <img
              src={item.coverUrl}
              alt=""
              aria-hidden="true"
              className="h-full w-full scale-110 object-cover opacity-55 blur-2xl"
              style={{ objectPosition: 'center 20%' }}
            />
          ) : (
            <div
              className="h-full w-full"
              style={{
                background:
                  'radial-gradient(circle at 25% 20%, var(--accent-soft), transparent 65%), var(--bg-secondary)',
              }}
            />
          )}

          {/* Scrim cinematográfico protetor >= 72% opacidade para contraste WCAG 2.2 AA */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              background:
                'linear-gradient(180deg, rgba(10,12,16,0.74) 0%, rgba(10,12,16,0.84) 55%, var(--bg-primary) 100%)',
            }}
          />

          {/* Barra Superior de Navegação da Página */}
          <div className="absolute inset-x-0 top-0 z-10 mx-auto flex max-w-5xl items-center justify-between px-4 pt-3 sm:px-6">
            <button
              type="button"
              onClick={onClose}
              aria-label={ui.detail.closeLabel}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/15 bg-black/60 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:border-accent"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
              <span>Voltar</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openEditDrawer({ expandMoreDetails: false })}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:border-accent"
              >
                <Edit3 className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Editar Metadados</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar página da obra"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md transition-colors hover:border-accent"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        </div>

        {/* Conteúdo Editorial Sobreposto ao Hero */}
        <div className="relative z-10 mx-auto -mt-20 max-w-5xl px-4 pb-6 sm:-mt-36 sm:px-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
            {/* Capa 2:3 (ou 1:1 em Música) com profundidade sutil + View Transition atrás de nativeCoverTransition */}
            <div
              data-cover-transition-target="true"
              className={`${coverFrameClass} shrink-0 overflow-hidden rounded-[12px]`}
              style={{
                ...coverAspectStyle,
                border: '1px solid var(--border-subtle)',
                boxShadow: 'var(--native-shadow-card)',
                viewTransitionName: isFeatureEnabled('nativeCoverTransition')
                  ? COVER_VIEW_TRANSITION_NAME
                  : undefined,
              }}
            >
              <CoverArt
                item={item}
                className="h-full w-full rounded-[12px] object-cover"
              />
            </div>

            <div className="min-w-0 flex-1 space-y-2.5">
              {/* Selos de Status, Top 4 e Próxima Exibição */}
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge statusId={item.status} domain={workDomain} />
                {currentFavRank && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-accent bg-accent/20 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-accent">
                    <Award className="h-3 w-3" strokeWidth={1.5} />
                    <span>Top #{currentFavRank} Favorito</span>
                  </span>
                )}
                {nextAiringBadge && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-accent">
                    <CalendarClock className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                    <span>{nextAiringBadge.text}</span>
                  </span>
                )}
                {typeof item.rating === 'number' &&
                  (item.ratingSource === 'legacy-default' ? (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateItem(item.id, {
                          rating: item.rating,
                          ratingSource: 'manual',
                          verdict: item.verdict || getVerdictForScore(item.rating),
                        })
                      }
                      title="Nota padrão criada automaticamente na versão anterior — toque para confirmar"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-dashed border-line bg-app px-3 py-1 text-[11px] font-medium tabular-nums text-muted hover:border-accent hover:text-ink"
                    >
                      <Star className="h-3 w-3 text-subtle" strokeWidth={1.5} />
                      <span>{item.rating}/100 · nota padrão</span>
                      <span className="font-semibold text-accent">Confirmar</span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/15 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-accent">
                      <Star className="h-3 w-3 fill-current" strokeWidth={1.5} />
                      <span>{item.rating}/100</span>
                    </span>
                  ))}
                {Number(item.rewatchCount) > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-line bg-app px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-ink">
                    <RotateCcw className="h-3 w-3 text-accent" strokeWidth={1.5} />
                    <span>
                      {workVocab.revisitBadgePrefix} #{item.rewatchCount}
                    </span>
                  </span>
                )}
                {verdictMeta && (
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${verdictMeta.badgeClass}`}
                  >
                    {verdictMeta.id}
                  </span>
                )}
                {critiqueBadge && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums"
                    style={{
                      borderColor: 'var(--work-accent, var(--accent-color))',
                      backgroundColor: 'var(--work-glow, var(--accent-soft))',
                      color: 'var(--work-accent, var(--accent-color))',
                    }}
                  >
                    <Sparkles className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                    <span>
                      {critiqueBadge.label} · {critiqueBadge.detail}
                    </span>
                  </span>
                )}
              </div>

              {/* Título Principal e Título Original Discreto */}
              <div>
                <h1
                  className="text-2xl font-bold text-ink sm:text-3xl"
                  style={{ letterSpacing: '-0.02em', lineHeight: 1.15 }}
                >
                  {displayTitles.primary}
                </h1>
                {displayTitles.secondary && (
                  <p className="mt-1 text-xs italic text-muted sm:text-sm">
                    {displayTitles.secondary}
                  </p>
                )}
              </div>

              {/* Linha Editorial de Metadados (0.8125rem / 13px separados por pontos médios ·) */}
              <p
                className="truncate tabular-nums text-muted"
                style={{ fontSize: '0.8125rem' }}
              >
                {metadataParts.join(' · ')}
              </p>

              {linkedBookSentSummary && (
                <p
                  data-testid="work-reader-sent-summary"
                  className="text-xs font-medium tabular-nums text-muted"
                >
                  {linkedBookSentSummary}
                </p>
              )}

              {/* Entidades clicáveis: Autor, Diretor, Estúdio, Elenco, Banda */}
              {entities.length > 0 && (
                <div
                  className="flex flex-wrap items-center gap-1.5 pt-1"
                  data-testid="work-clickable-entities"
                >
                  {entities.map((ent) => (
                    <button
                      key={`${ent.role}:${ent.name}`}
                      type="button"
                      onClick={() => {
                        hapticTap();
                        setActiveEntity(ent);
                      }}
                      aria-label={`Abrir página de ${ent.roleLabel} ${ent.name}`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 py-1.5 text-left text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent"
                    >
                      <span className="text-[10px] uppercase tracking-wider text-subtle">
                        {ent.roleLabel}
                      </span>
                      <span>{ent.name}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Chips clicáveis das Pastas Visuais + atalho + Pasta (modo leitura, zero input) */}
              {(memberVisualFolders.length > 0 || typeof onAssignToVisualFolder === 'function') && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1" data-testid="work-visual-folder-chips">
                  {memberVisualFolders.map(({ folder, done, total }) => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => { hapticTap(); onOpenVisualFolder?.(folder); }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-card px-3 py-1.5 text-xs font-medium tabular-nums text-ink hover:border-accent hover:text-accent"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
                      <span>{folder.name} · {done}/{total}</span>
                    </button>
                  ))}
                  {typeof onAssignToVisualFolder === 'function' && (
                    <button
                      type="button"
                      data-testid="work-add-to-folder-btn"
                      onClick={() => { hapticTap(); onAssignToVisualFolder(item); }}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-dashed border-line bg-app px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-ink"
                    >
                      <Plus className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
                      <span>Pasta</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* UMA ação primária contextual + Menu de contexto com ações secundárias */}
          <div className="mt-5 border-t border-line pt-4">
            <NativeContextMenu
              triggerLabel="Mais ações da obra"
              items={contextMenuItems}
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="work-primary-action"
                  onClick={handlePrimaryContextualAction}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[12px] bg-accent px-5 py-2.5 text-xs font-semibold tabular-nums text-accent-ink transition-opacity hover:opacity-90 sm:flex-initial"
                >
                  <PrimaryActionIcon className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                  <span>{primaryActionLabel}</span>
                </button>

                <button
                  type="button"
                  data-testid="work-top-share-btn"
                  onClick={openShareCardModal}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] border border-line bg-card px-3.5 py-2.5 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                >
                  <Share2 className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
                  <span>Compartilhar nota</span>
                </button>

                {isManualWork(item) && (
                  <button
                    type="button"
                    data-testid="link-manual-source-btn"
                    onClick={openManualLinkSheet}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] border border-accent/60 bg-accent/10 px-4 py-2.5 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                  >
                    <Link2 className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
                    <span>Vincular a uma fonte</span>
                  </button>
                )}
              </div>
            </NativeContextMenu>
          </div>

          {/* Seletor Rápido de Status Editorial */}
          <div
            className="mt-3 flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Status da obra"
          >
            {statuses.map((status) => {
              const isSelected = item.inBacklog && item.status === status.id;
              return (
                <button
                  key={status.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleStatusSelect(status.id)}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-[12px] border px-3.5 py-2 text-xs font-medium transition-colors ${
                    isSelected
                      ? 'border-accent bg-accent/15 text-ink'
                      : 'border-line bg-app text-muted hover:text-ink'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${status.dotClass}`} />
                  <span>{status.label}</span>
                </button>
              );
            })}
          </div>

          {pendingPagesFillPrompt &&
            workDomain === 'reading' &&
            Number(item.totalPages) > 0 &&
            Number(item.pagesRead || 0) < Number(item.totalPages) && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-accent/40 bg-accent/10 px-3.5 py-2.5 text-xs">
                <span className="text-ink">
                  Preencher páginas lidas com o total ({item.totalPages} págs)?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const prevPages = Number(item.pagesRead || 0);
                      const prevProgress = Number(item.progress || 0);
                      onUpdateItem(item.id, {
                        pagesRead: Number(item.totalPages),
                        progress: 100,
                      });
                      setPendingPagesFillPrompt(false);
                      hapticSuccess();
                      showToast({
                        message: `Páginas lidas atualizadas para ${item.totalPages}/${item.totalPages}.`,
                        type: 'success',
                        duration: 6000,
                        action: {
                          label: 'Desfazer',
                          onClick: () =>
                            onUpdateItem(item.id, {
                              pagesRead: prevPages,
                              progress: prevProgress,
                            }),
                        },
                      });
                    }}
                    className="min-h-[44px] rounded-[10px] bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90"
                  >
                    Confirmar ({item.totalPages} págs)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingPagesFillPrompt(false)}
                    className="min-h-[44px] rounded-[10px] border border-line bg-card px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
                  >
                    Manter em {Number(item.pagesRead || 0)}
                  </button>
                </div>
              </div>
            )}
        </div>
      </header>

      {/* CORPO DA PÁGINA: 3 ABAS EDITORIAIS COM SEÇÕES REGISTRADAS */}
      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 pb-20 sm:px-6">
        <nav
          aria-label="Seções da página da obra"
          className="grid grid-cols-3 gap-1.5 border border-line bg-card p-1.5"
          style={{ borderRadius: 'var(--native-radius-lg)' }}
        >
          <button
            type="button"
            onClick={() => {
              hapticTap();
              setActiveTab('overview');
            }}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] px-3 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'overview'
                ? 'bg-accent text-accent-ink'
                : 'text-muted hover:text-ink'
            }`}
          >
            <Film className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span className="truncate">Visão Geral</span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticTap();
              setActiveTab('episodes');
            }}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] px-3 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'episodes'
                ? 'bg-accent text-accent-ink'
                : 'text-muted hover:text-ink'
            }`}
          >
            <ListVideo className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span className="truncate">
              {workDomain === 'reading'
                ? 'Leitura & Páginas'
                : workDomain === 'games'
                  ? 'Plataforma & Horas'
                  : workDomain === 'music'
                    ? 'Faixas & Audições'
                    : episodic
                      ? 'Temporadas & Episódios'
                      : 'Sessão & Duração'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticTap();
              setActiveTab('diary');
            }}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] px-3 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'diary'
                ? 'bg-accent text-accent-ink'
                : 'text-muted hover:text-ink'
            }`}
          >
            <Quote className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span className="truncate">
              {workDomain === 'cinema' ? <>Cenas &amp; Diário</> : workVocab.notesTabLabel}
            </span>
            {quotesCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                  activeTab === 'diary'
                    ? 'bg-black/20 text-accent-ink'
                    : 'bg-accent/15 text-accent'
                }`}
              >
                {quotesCount}
              </span>
            )}
          </button>
        </nav>

        {/* ABA 1 — VISÃO GERAL (Modo leitura limpo + seções registradas em workSections.js) */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {/* Sinopse Editorial (max-width: 68ch, line-height: 1.65) */}
            <section
              aria-label="Sinopse editorial"
              className="space-y-3 border border-line bg-card p-5"
              style={{ borderRadius: 'var(--native-radius-lg)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Sinopse Editorial
                </h2>
                <button
                  type="button"
                  onClick={() => openEditDrawer({ expandMoreDetails: false })}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-app px-3 py-1.5 text-[11px] font-medium text-muted hover:border-accent hover:text-ink"
                >
                  <Edit3 className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                  <span>{synopsisText ? 'Editar sinopse' : 'Adicionar sinopse'}</span>
                </button>
              </div>

              {synopsisText ? (
                <div className="space-y-2">
                  <p
                    className={`text-sm text-ink ${
                      !synopsisExpanded && isLongSynopsis ? 'line-clamp-4' : ''
                    }`}
                    style={{ maxWidth: '68ch', lineHeight: 1.65 }}
                  >
                    {synopsisText}
                  </p>
                  {isLongSynopsis && (
                    <button
                      type="button"
                      onClick={() => setSynopsisExpanded((v) => !v)}
                      className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-accent hover:underline"
                    >
                      <span>
                        {synopsisExpanded
                          ? 'Recolher sinopse'
                          : 'Ler sinopse completa'}
                      </span>
                    </button>
                  )}
                </div>
              ) : (
                <p
                  className="text-xs text-muted"
                  style={{ maxWidth: '68ch', lineHeight: 1.6 }}
                >
                  Nenhuma sinopse registrada ainda para esta obra. Use o botão
                  Editar Metadados caso queira redigir ou autopreencher a premissa.
                </p>
              )}
            </section>

            {/* Seções registradas para o slot overview */}
            {renderSlotSections('overview')}

            {/* Ações Secundárias em Linhas Agrupadas (NativeGroupedList) */}
            <NativeGroupedList header="Ações da obra">
              <NativeRow
                icon={Bookmark}
                title={item.isPriority ? 'Remover da Fila Prioritária' : 'Próximo da Fila'}
                detail="Destaca esta obra no topo da sua fila"
                accessory={item.isPriority ? 'Prioritário' : 'Normal'}
                onClick={handleTogglePriority}
              />
              <NativeRow
                icon={Award}
                title={
                  currentFavRank
                    ? `Top #${currentFavRank} Favorito (Remover)`
                    : 'Fixar nos Top 4'
                }
                detail="Vitrine Favoritos da Vida do perfil"
                accessory={currentFavRank ? `#${currentFavRank}` : 'Livre'}
                onClick={() => handleToggleTop4(null)}
              />
              <NativeRow
                icon={Sparkles}
                title="Escolher posição Top 1–4"
                detail="Trocar ou definir vaga exata nos Top 4"
                accessory={
                  top4PickerOpen ? (
                    <ChevronUp className="h-4 w-4" strokeWidth={1.5} />
                  ) : (
                    <ChevronDown className="h-4 w-4" strokeWidth={1.5} />
                  )
                }
                onClick={() => setTop4PickerOpen((v) => !v)}
              />
              <NativeRow
                icon={FolderOpen}
                title="Coleções & Mostras"
                detail="Organizar esta obra em listas personalizadas"
                accessory={`${Array.isArray(item.collectionIds) ? item.collectionIds.length : 0}`}
                showChevron
                onClick={() => openEditDrawer({ focusSection: 'collections' })}
              />
              <NativeRow
                icon={SlidersHorizontal}
                title="Editar Metadados"
                detail="Ficha completa, capa, sinopse, tags e empréstimo"
                showChevron
                onClick={() => openEditDrawer({ expandMoreDetails: false })}
              />
              <NativeRow
                icon={Download}
                title="Exportar crítica e ficha (.md)"
                detail="Baixar arquivo Markdown da obra"
                onClick={() => {
                  downloadWorkMarkdown(item);
                  hapticSuccess();
                  showToast({
                    message: 'Ficha exportada em Markdown (.md).',
                    type: 'success',
                  });
                }}
              />
              <NativeRow
                icon={Trash2}
                title={ui.detail.removeLabel}
                detail="Permite desfazer logo após excluir"
                destructive
                onClick={() => {
                  hapticWarning();
                  onRemoveItem(item.id);
                  onClose?.();
                }}
              />
            </NativeGroupedList>

            {top4PickerOpen && (
              <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-line bg-card p-3">
                <span className="text-xs font-medium text-muted">
                  Escolha a posição na vitrine Favoritos da Vida:
                </span>
                {[1, 2, 3, 4].map((slot) => {
                  const active = currentFavRank === slot;
                  return (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => handleToggleTop4(slot)}
                      className={`min-h-[44px] min-w-[44px] rounded-[12px] border px-3 text-xs font-semibold tabular-nums transition-colors ${
                        active
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line bg-app text-ink hover:border-accent'
                      }`}
                    >
                      Top #{slot}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ABA 2 — PROGRESSO DO DOMÍNIO / TEMPORADAS & EPISÓDIOS (via workSections.js) */}
        {activeTab === 'episodes' && (
          <div className="space-y-5">{renderSlotSections('episodes')}</div>
        )}

        {/* ABA 3 — CENAS & DIÁRIO DA OBRA (via workSections.js) */}
        {activeTab === 'diary' && (
          <div className="space-y-5">{renderSlotSections('diary')}</div>
        )}

        {/* Compatibilidade SOCIAL_ENABLED legado (desativado por padrão) */}
        {SOCIAL_ENABLED && activeTab === 'buddy' && (
          <div className="rounded-[12px] border border-line bg-card p-4 text-xs text-muted">
            Sessão Conjunta
          </div>
        )}
      </main>

      {/* FOLHAS DE EDIÇÃO SOB DEMANDA (Montadas somente após {isEditDrawerOpen && ( — nunca modal sobre modal) */}
      {isEditDrawerOpen && (
        <Suspense fallback={null}>
          <WorkEditSheet
            isOpen={isEditDrawerOpen}
            onClose={() => {
              setIsEditDrawerOpen(false);
              setEditFocusSection(null);
            }}
            item={item}
            allItems={allItems}
            collections={collections}
            workDomain={workDomain}
            domainMeta={domainMeta}
            workVocab={workVocab}
            uiDetail={ui.detail}
            episodic={episodic}
            geminiKey={geminiKey}
            editMoreDetailsOpen={editMoreDetailsOpen}
            setEditMoreDetailsOpen={setEditMoreDetailsOpen}
            focusSection={editFocusSection}
            setSteamAppIdDraft={setSteamAppIdDraft}
            setRaGameIdDraft={setRaGameIdDraft}
            onUpdateItem={onUpdateItem}
            onToggleCollection={onToggleCollection}
            onCreateCollection={onCreateCollection}
            onRemoveItem={onRemoveItem}
            onClosePage={onClose}
            onOpenGeminiSettings={onOpenGeminiSettings}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Folha sob demanda: Vincular obra manual a uma fonte externa */}
      {linkSourceModalOpen && (
        <Suspense fallback={null}>
          <WorkManualLinkSheet
            isOpen={linkSourceModalOpen}
            onClose={() => setLinkSourceModalOpen(false)}
            item={item}
            workDomain={workDomain}
            tmdbKey={tmdbKey}
            linkSearchQuery={linkSearchQuery}
            setLinkSearchQuery={setLinkSearchQuery}
            linkSearchLoading={linkSearchLoading}
            setLinkSearchLoading={setLinkSearchLoading}
            linkSearchResults={linkSearchResults}
            setLinkSearchResults={setLinkSearchResults}
            linkSearchError={linkSearchError}
            setLinkSearchError={setLinkSearchError}
            onUpdateItem={onUpdateItem}
            showToast={showToast}
            ariaLabel="Vincular obra manual a uma fonte"
          />
        </Suspense>
      )}

      {/* Folha sob demanda: Troféus & Conquistas (Manual com Stepper / Steam / RetroAchievements) */}
      {achievementsModalOpen && workDomain === 'games' && (
        <Suspense fallback={null}>
          <WorkAchievementsSheet
            isOpen={achievementsModalOpen}
            onClose={() => setAchievementsModalOpen(false)}
            item={item}
            achSourceTab={achSourceTab}
            setAchSourceTab={setAchSourceTab}
            achManualUnlockedDraft={achManualUnlockedDraft}
            setAchManualUnlockedDraft={setAchManualUnlockedDraft}
            achManualTotalDraft={achManualTotalDraft}
            setAchManualTotalDraft={setAchManualTotalDraft}
            steamIdDraft={steamIdDraft}
            setSteamIdDraft={setSteamIdDraft}
            steamAppIdDraft={steamAppIdDraft}
            setSteamAppIdDraft={setSteamAppIdDraft}
            raUsernameDraft={raUsernameDraft}
            setRaUsernameDraft={setRaUsernameDraft}
            raGameIdDraft={raGameIdDraft}
            setRaGameIdDraft={setRaGameIdDraft}
            achSyncLoading={achSyncLoading}
            achSyncFeedback={achSyncFeedback}
            setAchSyncFeedback={setAchSyncFeedback}
            handleSyncSteamAchievements={handleSyncSteamAchievements}
            handleSyncRetroAchievements={handleSyncRetroAchievements}
            onUpdateItem={onUpdateItem}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Folha sob demanda: Registrar nova re-experiência (Rewatch / Releitura / Rejogada / Revisita) */}
      {reexperienceSheetOpen && (
        <Suspense fallback={null}>
          <WorkReexperienceSheet
            isOpen={reexperienceSheetOpen}
            onClose={() => setReexperienceSheetOpen(false)}
            item={item}
            workDomain={workDomain}
            onUpdateItem={onUpdateItem}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Folha sob demanda: Review Rica & Modular por Mundo */}
      {richReviewSheetOpen && (
        <Suspense fallback={null}>
          <RichReviewComposerSheet
            isOpen={richReviewSheetOpen}
            onClose={() => setRichReviewSheetOpen(false)}
            item={item}
            workDomain={workDomain}
            onUpdateItem={onUpdateItem}
            onSavedProfilePost={onSavedProfilePost}
            onOpenJournal={sectionContext.onOpenJournal}
            onOpenShareGlassCard={(obs, patchedWork) => openShareCardModal(obs, patchedWork)}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Folha sob demanda: Cartão editorial de compartilhamento (Share Studio unificado, lazy-load) */}
      {shareCardModalOpen && (
        <Suspense fallback={null}>
          <WorkShareCardModal
            isOpen={shareCardModalOpen}
            onClose={() => {
              setShareCardModalOpen(false);
              setShareCardInitialCaption('');
              setShareCardItemOverride(null);
            }}
            item={item}
            itemOverride={shareCardItemOverride}
            allItems={allItems}
            collections={collections}
            workDomain={workDomain}
            initialCaption={shareCardInitialCaption}
            onSavedProfilePost={onSavedProfilePost}
            onUpdateItem={onUpdateItem}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Folha sob demanda: Enviar para o Leitor (somente quando há arquivo local vinculado) */}
      {readerSenderOpen && linkedLocalBook && (
        <Suspense fallback={null}>
          <OmniKindleSenderSheet
            isOpen={readerSenderOpen}
            onClose={() => setReaderSenderOpen(false)}
            book={linkedLocalBook}
            catalogItems={allItems}
            profile={profile}
            onLibraryChanged={refreshLinkedLocalBook}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* Página / Folha de Entidade (Autor, Diretor, Estúdio, Elenco, Banda) */}
      <Suspense fallback={null}>
        {activeEntity && (
          <EntitySheetModal
            entity={activeEntity}
            allItems={allItems}
            tmdbKey={tmdbKey}
            onClose={() => setActiveEntity(null)}
            onSelectWork={(work) => {
              setActiveEntity(null);
              onSelectItem?.(work);
            }}
            onQuickCatalogCandidate={(cand) => {
              onQuickCatalogItem?.({
                ...cand,
                status: cand?.status || 'queued',
                inBacklog: cand?.inBacklog !== false,
              });
              setActiveEntity(null);
            }}
          />
        )}
      </Suspense>
    </div>
  );
}

export { WorkDetailPage as WorkDetailModal };
