import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Film,
  Gamepad2,
  Link2,
  Music,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CoverArt } from '../components/CoverArt';
import { DomainSwitcherBar } from '../components/DomainSwitcherBar';
import { NativeEmptyState } from '../components/native/NativeEmptyState';
import { NativeGroupedList, NativeRow } from '../components/native/NativeGroupedList';
import { NativeSkeleton } from '../components/native/NativeSkeleton';
import { useToast } from '../context/ToastContext';
import { hapticSuccess, hapticTap } from '../lib/haptics';

const QuickCatalogSheet = lazy(() =>
  import('../components/catalog/QuickCatalogSheet').then((m) => ({
    default: m.QuickCatalogSheet,
  }))
);
const ManualCatalogSheet = lazy(() =>
  import('../components/catalog/ManualCatalogSheet').then((m) => ({
    default: m.ManualCatalogSheet,
  }))
);
import {
  BOOK_FORMATS,
  EXTENDED_GAME_PLATFORMS,
  GAME_COMPLETION_TYPES,
  GAME_EDITION_TYPES,
  GAME_PLATFORMS,
  GAME_PLATFORM_UNSET_LABEL,
  GAME_STORES_LAUNCHERS,
  MUSIC_RELEASE_FORMATS,
  domainConfig,
  getDomainMeta,
  getDomainVocabulary,
  getMediaTypesForDomain,
  getStatusConfigForDomain,
  getWorkTypeLabel,
  normalizeDomainId,
  normalizeGameEditionType,
  normalizeWorkTypeForDomain,
} from '../config/domainConfig';
import { GAME_ATTRIBUTION_LINKS, extractGameDepthDraftFields } from '../lib/gameDepth';
import {
  CINEMA_API_SOURCES,
  CINEMA_SOURCE_PRESETS,
  enrichSeriesAndAnimeSeasons,
  enrichWorkWithExternalRatings,
  formatWorkStructureBadge,
  getCachedCinemaSearch,
  getDefaultSourcesForFilter,
  loadActiveCinemaSources,
  normalizeBrazilStreamingProviders,
  resolveCuratedSuggestions,
  saveActiveCinemaSources,
  searchCinemaMedia,
  searchMockCinema,
} from '../services/cinemaApi';
import {
  detectCinemaExtraOrSpecial,
  fetchBookByIsbn,
  fetchMusicReleaseTracks,
  formatTrackDuration,
  getDisplayGenres,
  getDisplaySynopsis,
  getQuickSuggestionsForDomain,
  hasRealPosterUrl,
  searchWorksByDomain,
} from '../services/multiDomainSearchService';
import {
  cleanIsbn,
  looksLikeIsbnInput,
  parseAndValidateIsbn,
} from '../lib/isbn';
import { compressManualCoverImage } from '../lib/manualCovers';
import { buildManualExternalIds } from '../lib/manualWorkLink';
import {
  findInlineDuplicateInCatalog,
  parsePastedWorkLinkOrIsbn,
} from '../lib/quickImportLinkParser';
import { getPresentExternalRatingBadges, workHasAnyExternalIds } from '../lib/ratings';
import {
  SEARCH_DEBOUNCE_MS,
  clearRecentSearches,
  readRecentSearches,
  recordRecentSearch,
  removeRecentSearch,
  searchLocalCatalogWorks,
} from '../lib/searchHelpers';
import { createUuid } from '../services/codiceDatabase';
import {
  formatFlexibleProgressMetric,
  getDisplayTitles,
  getTodayLocalISO,
  getVerdictForScore,
  isEpisodicWork,
} from '../utils/backlogHelpers';
import {
  QUICK_GAME_COMPLETION_OPTIONS,
  QUICK_GAME_EDITION_OPTIONS,
  buildQuickCatalogDraftWithStatus,
  buildQuickGamePlatformOptions,
  findCatalogDuplicate,
  getQuickSheetLeanFields,
  shouldShowSynopsisExpandToggle,
} from '../utils/catalogDraftHelpers';
import { findDuplicateMatch } from '../utils/catalogImporters';
import {
  autoMapAtmosphereAndTags,
  buildPrefilledCatalogDraft,
} from '../utils/genreMapper';
import { GENRE_OPTIONS } from '../utils/readerPreferences';

const QUICK_SCORES_100 = [60, 70, 75, 80, 85, 90, 95, 100];

const SEARCH_FILTER_STORAGE_KEY = 'cine_codice_add_search_filter_v1';
const MIN_SEARCH_QUERY_LENGTH = 3;

function createMonogram(title) {
  const words = String(title || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return String(title || 'OB').slice(0, 2).toUpperCase();
}

function buildDraftWithStatus(baseDraft, nextStatus, options = {}) {
  return buildQuickCatalogDraftWithStatus(baseDraft, nextStatus, options);
}

function loadSavedSearchFilter(domain = 'cinema') {
  const cleanDomain = normalizeDomainId(domain);
  const validIds = ['all', ...getMediaTypesForDomain(cleanDomain).map((m) => m.id)];
  try {
    if (typeof localStorage === 'undefined') return 'all';
    const raw =
      cleanDomain === 'cinema'
        ? localStorage.getItem(SEARCH_FILTER_STORAGE_KEY)
        : localStorage.getItem(`${SEARCH_FILTER_STORAGE_KEY}_${cleanDomain}`);
    return validIds.includes(raw) ? raw : 'all';
  } catch {
    return 'all';
  }
}

export function AddScreen({
  items = [],
  tmdbKey = '',
  omdbKey = '',
  activeDomain = 'cinema',
  onSelectDomain,
  themeMode = 'dark',
  onAddItem,
  onUpdateItem,
  onRemoveItem = null,
  onOpenAssignToFolder = null,
  onSelectExisting,
  onBack = null,
  requestedSearchQuery = '',
  onConsumeRequestedSearchQuery,
  isCloudAuthenticated = false,
  onOpenCloudModal,
}) {
  const [internalDomain, setInternalDomain] = useState(() => normalizeDomainId(activeDomain));
  useEffect(() => {
    setInternalDomain(normalizeDomainId(activeDomain));
  }, [activeDomain]);
  const effectiveDomain = internalDomain;
  const domainMeta = useMemo(() => getDomainMeta(effectiveDomain), [effectiveDomain]);
  const domainVocab = useMemo(() => getDomainVocabulary(effectiveDomain), [effectiveDomain]);
  const domainMediaTypes = useMemo(
    () => getMediaTypesForDomain(effectiveDomain),
    [effectiveDomain]
  );

  const [query, setQuery] = useState('');
  const [recognizedLink, setRecognizedLink] = useState(null);
  useEffect(() => {
    const cleanRequested = String(requestedSearchQuery || '').trim();
    if (!cleanRequested) return;
    setQuery(cleanRequested);
    onConsumeRequestedSearchQuery?.();
  }, [requestedSearchQuery, onConsumeRequestedSearchQuery]);
  const [searchFilter, setSearchFilter] = useState(() =>
    loadSavedSearchFilter(activeDomain)
  );
  const [activeSources, setActiveSources] = useState(() =>
    loadActiveCinemaSources(loadSavedSearchFilter('cinema'))
  );
  const [sourcesPopoverOpen, setSourcesPopoverOpen] = useState(false);
  const [results, setResults] = useState(() =>
    normalizeDomainId(activeDomain) === 'cinema'
      ? searchMockCinema('', loadSavedSearchFilter('cinema'))
      : []
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isStreamingMore, setIsStreamingMore] = useState(false);
  const [recentSearches, setRecentSearches] = useState(() =>
    readRecentSearches(activeDomain)
  );
  const [enrichingCandidate, setEnrichingCandidate] = useState(false);

  useEffect(() => {
    setRecentSearches(readRecentSearches(effectiveDomain));
  }, [effectiveDomain]);

  const localMatches = useMemo(
    () =>
      searchLocalCatalogWorks(items, query, {
        domain: effectiveDomain,
        mediaTypeFilter: searchFilter,
        limit: 6,
      }),
    [items, query, effectiveDomain, searchFilter]
  );

  const enrichAbortRef = useRef(null);
  const drawerOpenTokenRef = useRef(0);
  const enrichedDraftIdsRef = useRef(new Set());
  const oneShotSourcesRef = useRef(null);
  const [partialFailure, setPartialFailure] = useState(false);
  const [failedSourcesCount, setFailedSourcesCount] = useState(0);
  const [allFailed, setAllFailed] = useState(false);
  const [offlineNotice, setOfflineNotice] = useState(false);
  const [tmdbAuthRequired, setTmdbAuthRequired] = useState(false);
  const [sourceStatusHint, setSourceStatusHint] = useState('');
  const [gameCardOverrides, setGameCardOverrides] = useState({});

  const { showToast } = useToast();
  const isMountedRef = useRef(true);
  const latestItemsRef = useRef(items);
  latestItemsRef.current = items;
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [draftItem, setDraftItem] = useState(null);
  const [editingExistingId, setEditingExistingId] = useState(null);
  const [forceExpandWorldDetails, setForceExpandWorldDetails] = useState(false);
  const [showDraftTypePicker, setShowDraftTypePicker] = useState(false);
  const [synopsisExpanded, setSynopsisExpanded] = useState(false);
  const [otherPlatformOpen, setOtherPlatformOpen] = useState(false);
  const [customPlatformText, setCustomPlatformText] = useState('');
  const [confirmFillFullPages, setConfirmFillFullPages] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDraft, setManualDraft] = useState(null);
  const [manualMoreDetailsOpen, setManualMoreDetailsOpen] = useState(false);
  const [manualCoverMode, setManualCoverMode] = useState('upload'); // 'upload' | 'url'
  const [manualCoverBusy, setManualCoverBusy] = useState(false);
  const [manualCoverError, setManualCoverError] = useState('');
  const [isbnInput, setIsbnInput] = useState('');
  const [isbnLoading, setIsbnLoading] = useState(false);
  const [isbnFeedback, setIsbnFeedback] = useState(null); // { type: 'error' | 'not_found' | 'ok', message: string }
  const searchInputRef = useRef(null);

  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  const { ui, addFlowStatuses, mediaFormats, audioFormatTags } = domainConfig;
  const { add } = ui;
  const searchFilters = useMemo(
    () => [
      { id: 'all', label: 'Todos' },
      ...domainMediaTypes.map((m) => ({
        id: m.id,
        label: m.pluralLabel || m.label,
      })),
    ],
    [domainMediaTypes]
  );

  const isEasterEgg67 = query.trim().toLowerCase() === '#ovodepascoa67';
  const debounceTimerRef = useRef(null);
  const searchAbortRef = useRef(null);
  const sourcesPopoverRef = useRef(null);
  const sourcesButtonRef = useRef(null);

  const backlogLookup = useMemo(() => {
    const byId = new Map();
    const byTitle = new Map();
    items
      .filter((item) => item && item.inBacklog !== false)
      .forEach((item) => {
        byId.set(item.id, item);
        byTitle.set(String(item.title || '').trim().toLowerCase(), item);
        if (item.originalTitle) {
          byTitle.set(String(item.originalTitle).trim().toLowerCase(), item);
        }
      });
    return { byId, byTitle };
  }, [items]);

  const findDuplicateInfo = (candidate) => {
    if (!candidate) return null;
    const dup = findCatalogDuplicate(candidate, items);
    if (dup) return dup;
    const byId = backlogLookup.byId.get(candidate.id);
    if (byId) return { match: byId, reason: 'external_id', label: `Já catalogado (${byId.title})` };
    const fallback = findDuplicateMatch(candidate, items);
    if (fallback) {
      return { match: fallback, reason: 'title_year', label: `Já catalogado (${fallback.title})` };
    }
    return null;
  };

  const findExisting = (candidate) => findDuplicateInfo(candidate)?.match || null;

  const quickSuggestions = useMemo(
    () => getQuickSuggestionsForDomain(effectiveDomain),
    [effectiveDomain]
  );

  const updateSearchFilter = useCallback(
    (nextFilter, domainArg = effectiveDomain) => {
      const cleanDomain = normalizeDomainId(domainArg);
      setSearchFilter(nextFilter);
      try {
        if (typeof localStorage !== 'undefined') {
          const storageKey =
            cleanDomain === 'cinema'
              ? SEARCH_FILTER_STORAGE_KEY
              : `${SEARCH_FILTER_STORAGE_KEY}_${cleanDomain}`;
          localStorage.setItem(storageKey, nextFilter);
        }
      } catch {
        // Ignora erro de storage
      }
    },
    [effectiveDomain]
  );

  const handleDomainSwitch = (nextDomain) => {
    const cleanNext = normalizeDomainId(nextDomain);
    if (cleanNext === effectiveDomain) return;
    searchAbortRef.current?.abort();
    enrichAbortRef.current?.abort();
    setInternalDomain(cleanNext);
    setSourcesPopoverOpen(false);
    setPartialFailure(false);
    setFailedSourcesCount(0);
    setAllFailed(false);
    setOfflineNotice(false);
    setSourceStatusHint('');
    setGameCardOverrides({});
    setResults(cleanNext === 'cinema' ? searchMockCinema('', 'all') : []);
    setSearchFilter('all');
    onSelectDomain?.(cleanNext);
  };

  const updateSources = useCallback((nextList) => {
    setActiveSources(nextList);
    saveActiveCinemaSources(nextList);
  }, []);

  useEffect(() => {
    if (!sourcesPopoverOpen) return undefined;
    const handlePointerDown = (e) => {
      if (
        sourcesPopoverRef.current &&
        !sourcesPopoverRef.current.contains(e.target)
      ) {
        setSourcesPopoverOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSourcesPopoverOpen(false);
        sourcesButtonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [sourcesPopoverOpen]);

  const handleToggleSource = (sourceId) => {
    const exists = activeSources.includes(sourceId);
    if (exists && activeSources.length === 1) return;
    const next = exists
      ? activeSources.filter((s) => s !== sourceId)
      : [...activeSources, sourceId];
    updateSources(next);
  };

  const handleSelectPreset = (preset) => {
    updateSources(preset.sources);
    updateSearchFilter(preset.filter);
  };

  const handleSelectFilterTab = (nextFilter) => {
    updateSearchFilter(nextFilter, effectiveDomain);
    if (effectiveDomain === 'cinema') {
      updateSources(getDefaultSourcesForFilter(nextFilter));
    }
  };

  const executeSearch = useCallback(
    async (
      cleanQuery,
      filter,
      sources,
      { skipCache = false, domainOverride = effectiveDomain } = {}
    ) => {
      const targetDomain = normalizeDomainId(domainOverride);
      searchAbortRef.current?.abort();

      if (targetDomain !== 'cinema') {
        setOfflineNotice(false);
        setSourceStatusHint('');
        if (!cleanQuery || cleanQuery.length < 2) {
          setResults([]);
          setIsLoading(false);
          setPartialFailure(false);
          setFailedSourcesCount(0);
          setAllFailed(false);
          return;
        }

        const controller = new AbortController();
        searchAbortRef.current = controller;
        setIsLoading(true);
        setIsStreamingMore(false);
        setPartialFailure(false);
        setFailedSourcesCount(0);
        setAllFailed(false);
        setRecentSearches(recordRecentSearch(targetDomain, cleanQuery));

        try {
          const response = await searchWorksByDomain(targetDomain, cleanQuery, {
            signal: controller.signal,
            mediaTypeFilter: filter,
            onPartialResults: (partialPayload) => {
              if (controller.signal.aborted) return;
              if (Array.isArray(partialPayload?.results) && partialPayload.results.length > 0) {
                setResults(partialPayload.results);
                setIsLoading(false);
                setIsStreamingMore(Boolean(partialPayload.partial));
                if (partialPayload.sourceStatusHint) {
                  setSourceStatusHint(String(partialPayload.sourceStatusHint));
                }
              }
            },
          });
          if (controller.signal.aborted) return;

          setResults(response.results || []);
          setOfflineNotice(Boolean(response.offline));
          setPartialFailure(Boolean(response.partialFailure));
          setFailedSourcesCount(response.partialFailure ? 1 : 0);
          setSourceStatusHint(String(response.sourceStatusHint || ''));
          setAllFailed(
            !response.offline && !response.ok && (response.results || []).length === 0
          );
        } catch (err) {
          if (err?.name === 'AbortError' || controller.signal.aborted) return;
          setResults([]);
          setAllFailed(true);
        } finally {
          if (!controller.signal.aborted) {
            setIsLoading(false);
            setIsStreamingMore(false);
          }
        }
        return;
      }

      if (!cleanQuery || cleanQuery.length < MIN_SEARCH_QUERY_LENGTH) {
        const mockList = searchMockCinema(cleanQuery, filter);
        setResults(mockList);
        setIsLoading(false);
        setIsStreamingMore(false);
        setPartialFailure(false);
        setFailedSourcesCount(0);
        setAllFailed(false);
        setOfflineNotice(false);
        resolveCuratedSuggestions(mockList, { tmdbApiKey: tmdbKey })
          .then((resolved) => {
            if (Array.isArray(resolved) && resolved.length > 0) {
              setResults((curr) =>
                curr.length === resolved.length &&
                curr.every((c, idx) => c.id === resolved[idx]?.id)
                  ? resolved
                  : curr
              );
            }
          })
          .catch(() => {});
        return;
      }

      if (cleanQuery.toLowerCase() === '#ovodepascoa67') {
        setResults([]);
        setIsLoading(false);
        setIsStreamingMore(false);
        setPartialFailure(false);
        setFailedSourcesCount(0);
        setAllFailed(false);
        return;
      }

      setRecentSearches(recordRecentSearch('cinema', cleanQuery));
      const cinemaAuthState =
        isCloudAuthenticated || Boolean(String(tmdbKey || '').trim()) ? 'auth' : 'anon';

      if (!skipCache) {
        const cached = getCachedCinemaSearch(cleanQuery, filter, sources, {
          authState: cinemaAuthState,
        });
        if (cached) {
          setResults(cached.results);
          setPartialFailure(Boolean(cached.partialFailure));
          setFailedSourcesCount(Number(cached.failedCount) || 0);
          setTmdbAuthRequired(Boolean(cached.tmdbAuthRequired));
          setAllFailed(false);
          setIsLoading(false);
          setIsStreamingMore(false);
          return;
        }
      }

      const controller = new AbortController();
      searchAbortRef.current = controller;
      setIsLoading(true);
      setIsStreamingMore(false);
      setPartialFailure(false);
      setFailedSourcesCount(0);
      setAllFailed(false);
      setOfflineNotice(false);
      setTmdbAuthRequired(false);

      try {
        const response = await searchCinemaMedia(cleanQuery, {
          filter,
          sources,
          tmdbApiKey: tmdbKey,
          signal: controller.signal,
          skipCache,
          onPartialResults: (partialPayload) => {
            if (controller.signal.aborted) return;
            const rawPartial = Array.isArray(partialPayload?.results)
              ? partialPayload.results
              : [];
            const visiblePartial = partialPayload?.partial
              ? rawPartial.filter(hasRealPosterUrl)
              : rawPartial;
            if (visiblePartial.length > 0) {
              setResults(visiblePartial);
              setIsLoading(false);
              setIsStreamingMore(Boolean(partialPayload.partial));
            }
          },
        });
        if (controller.signal.aborted) return;

        setResults(response.results || []);
        setPartialFailure(Boolean(response.partialFailure));
        setFailedSourcesCount(Number(response.failedCount) || 0);
        setTmdbAuthRequired(Boolean(response.tmdbAuthRequired));
        setAllFailed(Boolean(response.allFailed) && (response.results || []).length === 0);
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        const offlineFallback = searchMockCinema(cleanQuery, filter);
        setResults(offlineFallback);
        setAllFailed(offlineFallback.length === 0);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
          setIsStreamingMore(false);
        }
      }
    },
    [effectiveDomain, tmdbKey, isCloudAuthenticated]
  );

  useEffect(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    const clean = query.trim();
    const effectiveSources = oneShotSourcesRef.current || activeSources;
    oneShotSourcesRef.current = null;
    const minLen = effectiveDomain === 'cinema' ? MIN_SEARCH_QUERY_LENGTH : 2;

    if (!clean || clean.length < minLen) {
      executeSearch(clean, searchFilter, effectiveSources, {
        domainOverride: effectiveDomain,
      });
      return undefined;
    }

    debounceTimerRef.current = setTimeout(() => {
      executeSearch(clean, searchFilter, effectiveSources, {
        domainOverride: effectiveDomain,
      });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      searchAbortRef.current?.abort();
    };
  }, [query, searchFilter, activeSources, effectiveDomain, executeSearch]);

  const applyEnrichedFieldsToWork = (base, enriched) => {
    const nextSynopsis =
      String(enriched.synopsis ?? enriched.overview ?? '').length >
      String(base.synopsis ?? base.overview ?? '').length
        ? String(enriched.synopsis ?? enriched.overview ?? '').trim()
        : String(base.synopsis ?? base.overview ?? '').trim();
    const nextGenres =
      Array.isArray(enriched.genres) && enriched.genres.length > 0
        ? Array.from(new Set([...(base.genres || []), ...enriched.genres])).slice(0, 4)
        : base.genres || [];
    const autoMapped = autoMapAtmosphereAndTags({
      genres: nextGenres,
      synopsis: nextSynopsis,
      workType: base.workType,
    });
    const nextAtmosphere =
      Array.isArray(base.atmosphere) && base.atmosphere.length > 0
        ? base.atmosphere
        : autoMapped.atmosphere;
    const nextTropes =
      Array.isArray(base.tropes) && base.tropes.length > 0
        ? Array.from(new Set([...base.tropes, ...autoMapped.tropes])).slice(0, 5)
        : autoMapped.tropes;

    return {
      ...base,
      ids: enriched.ids || base.ids,
      tmdbId: enriched.tmdbId ?? base.tmdbId ?? null,
      imdbId: enriched.imdbId ?? base.imdbId ?? '',
      tvmazeId: enriched.tvmazeId ?? base.tvmazeId ?? null,
      anilistId: enriched.anilistId ?? base.anilistId ?? null,
      malId: enriched.malId ?? base.malId ?? null,
      tmdbMediaType: enriched.tmdbMediaType || base.tmdbMediaType || null,
      backdropUrl: enriched.backdropUrl || base.backdropUrl || null,
      externalRatings: enriched.externalRatings || base.externalRatings,
      belongsToCollection: enriched.belongsToCollection || base.belongsToCollection || null,
      tmdbStatus: enriched.tmdbStatus || base.tmdbStatus || null,
      showStatus: enriched.showStatus || base.showStatus || null,
      animeStatus: enriched.animeStatus || base.animeStatus || null,
      streamingProvidersBR: normalizeBrazilStreamingProviders(
        enriched.streamingProvidersBR || [],
        base.streamingProvidersBR || []
      ),
      franchiseName: base.franchiseName || enriched.franchiseName || '',
      franchiseRelations:
        Array.isArray(enriched.franchiseRelations) && enriched.franchiseRelations.length > 0
          ? enriched.franchiseRelations
          : base.franchiseRelations || [],
      director: base.director || enriched.director || '',
      author: base.director || enriched.director || '',
      studio: base.studio || enriched.studio || '',
      genres: nextGenres,
      atmosphere: nextAtmosphere,
      moods: nextAtmosphere,
      tropes: nextTropes,
      tags: nextTropes,
      totalSeasons: Math.max(
        Number(base.totalSeasons) || 1,
        Number(enriched.totalSeasons) || 1
      ),
      totalEpisodes: enriched.totalEpisodes || base.totalEpisodes,
      episodesPerSeason:
        Array.isArray(enriched.episodesPerSeason) && enriched.episodesPerSeason.length > 0
          ? enriched.episodesPerSeason
          : base.episodesPerSeason,
      episodeList: enriched.episodeList || base.episodeList,
      episodeDurationMinutes:
        enriched.episodeDurationMinutes || base.episodeDurationMinutes,
      durationMinutes: enriched.durationMinutes || base.durationMinutes,
      totalSeconds:
        enriched.durationMinutes && base.workType === 'movie'
          ? enriched.durationMinutes * 60
          : base.totalSeconds,
      synopsis: nextSynopsis,
      overview: nextSynopsis,
    };
  };

  const buildBaseCandidateDraft = (candidate) => {
    const candDomain = normalizeDomainId(candidate?.domain || effectiveDomain);
    if (candDomain !== 'cinema') {
      const cardOverride = gameCardOverrides[candidate?.id] || {};
      const normalizedType = normalizeWorkTypeForDomain(candidate?.workType, candDomain);
      const draftId = candidate?.id || createUuid();
      const creatorName = String(
        candidate?.creator || candidate?.director || candidate?.artist || ''
      ).trim();
      const genres = Array.isArray(candidate?.genres) ? candidate.genres.slice(0, 4) : [];
      const resolvedEdition =
        candDomain === 'games'
          ? normalizeGameEditionType(cardOverride.editionType || candidate?.editionType)
          : '';
      const gameDepthFields =
        candDomain === 'games' ? extractGameDepthDraftFields(candidate) : {};
      return {
        id: draftId,
        domain: candDomain,
        workType: normalizedType,
        status: '',
        title: String(candidate?.title || '').trim(),
        originalTitle: String(candidate?.originalTitle || '').trim(),
        creator: creatorName,
        director: creatorName,
        author: creatorName,
        studio: candDomain === 'games' ? creatorName : '',
        releaseYear: candidate?.releaseYear || null,
        coverUrl: candidate?.coverUrl || null,
        coverSources: Array.isArray(candidate?.coverSources)
          ? candidate.coverSources
          : candidate?.coverUrl
            ? [candidate.coverUrl]
            : [],
        synopsis: String(candidate?.synopsis || '').trim(),
        overview: String(candidate?.synopsis || '').trim(),
        genres,
        ids: candidate?.ids || {},
        rating: null,
        ratingSource: null,
        ratingManualOverride: false,
        lifeWork: false,
        reviewCriteria: null,
        reviewCriteria5: null,
        verdict: null,
        language: String(candidate?.language || '').trim(),
        pagesRead: Number(candidate?.pagesRead) || 0,
        totalPages: Number(candidate?.totalPages) > 0 ? Number(candidate.totalPages) : null,
        chaptersRead: Number(candidate?.chaptersRead) || 0,
        isbnOrDoi: String(candidate?.isbnOrDoi || '').trim(),
        bookFormat: candidate?.bookFormat || '',
        favoriteScene: String(candidate?.favoriteScene || '').trim(),
        ...gameDepthFields,
        platform: '',
        platforms: Array.isArray(candidate?.platforms) ? candidate.platforms : [],
        editionType: resolvedEdition,
        gameRating11: null,
        masterpieceJustification: '',
        hoursPlayed: Number(candidate?.hoursPlayed) || 0,
        completionType: '',
        storeOrLauncher: String(candidate?.storeOrLauncher || '').trim(),
        buildOrCharacter: String(candidate?.buildOrCharacter || '').trim(),
        albumName: String(candidate?.albumName || '').trim(),
        durationMs: Number(candidate?.durationMs) > 0 ? Number(candidate.durationMs) : null,
        trackRating10: null,
        favoriteTrack: String(candidate?.favoriteTrack || '').trim(),
        subgenre: String(candidate?.subgenre || '').trim(),
        releaseFormat:
          candidate?.releaseFormat ||
          (normalizedType === 'track' ? 'Faixa Individual' : MUSIC_RELEASE_FORMATS[0]),
        listenCount: Number(candidate?.listenCount) || 0,
        tracks: Array.isArray(candidate?.tracks) ? candidate.tracks : [],
        trackCount: Number(candidate?.trackCount) || null,
        atmosphere: [],
        tropes: [],
        tags: [],
        monogram: createMonogram(candidate?.title),
        inBacklog: true,
      };
    }

    const draftBase = buildPrefilledCatalogDraft(candidate, {
      defaultFormat: mediaFormats[0],
      defaultAudioFormat: candidate?.workType === 'anime' ? 'Legendado' : audioFormatTags[0],
    });
    const draftId = draftBase.id || candidate?.id || createUuid();
    return {
      ...draftBase,
      domain: 'cinema',
      id: draftId,
      status: '',
      rating: null,
      ratingSource: null,
      ratingManualOverride: false,
      lifeWork: false,
      reviewCriteria: null,
      reviewCriteria5: null,
      format: mediaFormats[0],
      audioFormat: candidate?.workType === 'anime' ? 'Legendado' : audioFormatTags[0],
    };
  };

  const triggerBackgroundCinemaEnrichment = (targetWork) => {
    if (
      !targetWork?.id ||
      normalizeDomainId(targetWork.domain || effectiveDomain) !== 'cinema' ||
      enrichedDraftIdsRef.current.has(targetWork.id) ||
      !onUpdateItem ||
      (!workHasAnyExternalIds(targetWork) && !isEpisodicWork(targetWork))
    ) {
      return;
    }
    Promise.all([
      workHasAnyExternalIds(targetWork)
        ? enrichWorkWithExternalRatings(targetWork, {
            tmdbApiKey: tmdbKey,
            omdbApiKey: omdbKey,
            maxConcurrency: 2,
          }).catch(() => null)
        : Promise.resolve(null),
      isEpisodicWork(targetWork) && Number(targetWork.totalSeasons || 1) <= 1
        ? enrichSeriesAndAnimeSeasons(targetWork, { tmdbApiKey: tmdbKey }).catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([res, seasonRes]) => {
        if (!res?.work && !seasonRes) return;
        let patched = res?.work ? applyEnrichedFieldsToWork(targetWork, res.work) : targetWork;
        if (seasonRes) patched = applyEnrichedFieldsToWork(patched, seasonRes);
        onUpdateItem(targetWork.id, {
          ids: patched.ids,
          tmdbId: patched.tmdbId,
          imdbId: patched.imdbId,
          tvmazeId: patched.tvmazeId,
          anilistId: patched.anilistId,
          malId: patched.malId,
          tmdbMediaType: patched.tmdbMediaType,
          backdropUrl: patched.backdropUrl,
          externalRatings: patched.externalRatings,
          belongsToCollection: patched.belongsToCollection,
          tmdbStatus: patched.tmdbStatus,
          franchiseName: patched.franchiseName,
          franchiseRelations: patched.franchiseRelations,
          director: patched.director,
          studio: patched.studio,
          genres: patched.genres,
          atmosphere: patched.atmosphere,
          moods: patched.moods,
          tropes: patched.tropes,
          tags: patched.tags,
          totalSeasons: patched.totalSeasons,
          totalEpisodes: patched.totalEpisodes,
          episodesPerSeason: patched.episodesPerSeason,
          episodeList: patched.episodeList,
          episodeDurationMinutes: patched.episodeDurationMinutes,
          durationMinutes: patched.durationMinutes,
          totalSeconds: patched.totalSeconds,
          synopsis: patched.synopsis,
          overview: patched.overview,
        });
      })
      .catch(() => {});
  };

  const handleOpenCompleteExistingDraft = (savedWork) => {
    if (!savedWork?.id) return;
    const latestMatch =
      (Array.isArray(latestItemsRef.current) ? latestItemsRef.current : []).find(
        (it) => it && String(it.id) === String(savedWork.id)
      ) || savedWork;
    if (!isMountedRef.current) {
      onSelectExisting?.(latestMatch);
      return;
    }
    enrichAbortRef.current?.abort();
    setEditingExistingId(String(latestMatch.id));
    setForceExpandWorldDetails(true);
    setShowDraftTypePicker(false);
    setSynopsisExpanded(false);
    setOtherPlatformOpen(false);
    setCustomPlatformText('');
    setConfirmFillFullPages(false);
    setDraftItem({ ...latestMatch });
  };

  const handleInstantCapture = (candidate, targetStatus = 'queued') => {
    if (!candidate) return;
    const baseDraft = buildBaseCandidateDraft(candidate);
    const candDomain = normalizeDomainId(baseDraft.domain || effectiveDomain);
    const withStatus = buildQuickCatalogDraftWithStatus(baseDraft, targetStatus);
    const todayIso = getTodayLocalISO();
    const finalItem = {
      ...withStatus,
      id: withStatus.id || createUuid(),
      domain: candDomain,
      status: targetStatus,
      inBacklog: true,
      ...(targetStatus === 'playing'
        ? {
            startDate: withStatus.startDate || todayIso,
            ...(candDomain === 'reading'
              ? { startedReadingAt: withStatus.startedReadingAt || todayIso }
              : {}),
          }
        : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    hapticSuccess();
    const statusCfg = getStatusConfigForDomain(targetStatus, candDomain);
    const addRes = onAddItem?.(finalItem, {
      quickCapture: true,
      onCompleteFicha: (saved) => handleOpenCompleteExistingDraft(saved || finalItem),
    });

    if (!addRes?.toastHandled) {
      showToast({
        message: `"${finalItem.title}" salva em ${statusCfg?.label || targetStatus}`,
        type: 'success',
        duration: 6500,
        secondaryAction: {
          label: 'Completar ficha',
          onClick: () => handleOpenCompleteExistingDraft(finalItem),
        },
        tertiaryAction:
          typeof onOpenAssignToFolder === 'function'
            ? {
                label: 'Pasta',
                onClick: () => onOpenAssignToFolder(finalItem),
              }
            : null,
        action: onRemoveItem
          ? {
              label: 'Desfazer',
              onClick: () => {
                onRemoveItem(finalItem.id);
                showToast({ message: 'Adição desfeita', type: 'info' });
              },
            }
          : null,
      });
    }

    if (candDomain === 'cinema') {
      triggerBackgroundCinemaEnrichment(finalItem);
    } else if (
      candDomain === 'music' &&
      finalItem.workType !== 'track' &&
      finalItem.workType !== 'discography' &&
      onUpdateItem &&
      (!Array.isArray(finalItem.tracks) || finalItem.tracks.length === 0)
    ) {
      fetchMusicReleaseTracks(candidate)
        .then((tracks) => {
          if (Array.isArray(tracks) && tracks.length > 0) {
            onUpdateItem(finalItem.id, { tracks });
          }
        })
        .catch(() => {});
    }
  };

  const handleOpenCandidateDrawer = async (candidate) => {
    enrichAbortRef.current?.abort();
    const openToken = ++drawerOpenTokenRef.current;
    const controller = new AbortController();
    enrichAbortRef.current = controller;
    setEditingExistingId(null);
    setForceExpandWorldDetails(false);
    setShowDraftTypePicker(false);
    setSynopsisExpanded(false);
    setOtherPlatformOpen(false);
    setCustomPlatformText('');
    setConfirmFillFullPages(false);

    const candDomain = normalizeDomainId(candidate?.domain || effectiveDomain);

    if (candDomain !== 'cinema') {
      const baseDomainDraft = buildBaseCandidateDraft(candidate);
      const draftId = baseDomainDraft.id;
      const normalizedType = baseDomainDraft.workType;
      setDraftItem(baseDomainDraft);

      if (
        candDomain === 'music' &&
        normalizedType !== 'track' &&
        normalizedType !== 'discography' &&
        (!Array.isArray(baseDomainDraft.tracks) || baseDomainDraft.tracks.length === 0)
      ) {
        setEnrichingCandidate(true);
        fetchMusicReleaseTracks(candidate, { signal: controller.signal })
          .then((tracks) => {
            if (controller.signal.aborted || drawerOpenTokenRef.current !== openToken) return;
            if (Array.isArray(tracks) && tracks.length > 0) {
              setDraftItem((curr) =>
                curr && curr.id === draftId ? { ...curr, tracks } : curr
              );
            }
          })
          .catch(() => {})
          .finally(() => {
            if (!controller.signal.aborted && drawerOpenTokenRef.current === openToken) {
              setEnrichingCandidate(false);
            }
          });
      }
      return;
    }

    // Reseta explicitamente rascunho anterior e constrói cópia limpa 100% isolada (sem status pré-selecionado)
    const initialDraft = buildBaseCandidateDraft(candidate);
    const draftId = initialDraft.id;
    setDraftItem(initialDraft);

    const needsSeasonLookup =
      initialDraft.workType === 'series' || initialDraft.workType === 'anime';

    if (workHasAnyExternalIds(initialDraft) || needsSeasonLookup) {
      setEnrichingCandidate(true);
      try {
        const [enrichRes, seasonRes] = await Promise.all([
          workHasAnyExternalIds(initialDraft)
            ? enrichWorkWithExternalRatings(initialDraft, {
                tmdbApiKey: tmdbKey,
                omdbApiKey: omdbKey,
                signal: controller.signal,
                maxConcurrency: 2,
              }).catch(() => null)
            : Promise.resolve(null),
          needsSeasonLookup && Number(initialDraft.totalSeasons || 1) <= 1
            ? enrichSeriesAndAnimeSeasons(initialDraft, {
                tmdbApiKey: tmdbKey,
                signal: controller.signal,
              }).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (controller.signal.aborted || drawerOpenTokenRef.current !== openToken) {
          return;
        }
        enrichedDraftIdsRef.current.add(draftId);
        setDraftItem((curr) => {
          if (!curr || curr.id !== draftId) return curr;
          let updated = enrichRes?.work ? applyEnrichedFieldsToWork(curr, enrichRes.work) : curr;
          if (seasonRes) {
            updated = applyEnrichedFieldsToWork(updated, seasonRes);
          }
          return updated;
        });
      } catch {
        // Mantém rascunho inicial sem travar
      } finally {
        if (!controller.signal.aborted && drawerOpenTokenRef.current === openToken) {
          setEnrichingCandidate(false);
        }
      }
    }
  };

  const handleSaveDraft = () => {
    if (!draftItem || !draftItem.status) return;
    enrichAbortRef.current?.abort();
    const draftDomain = normalizeDomainId(draftItem.domain || effectiveDomain);
    const shouldFillPages =
      draftDomain === 'reading' &&
      draftItem.status === 'completed' &&
      confirmFillFullPages &&
      Number(draftItem.totalPages) > 0;
    const resolvedPlatform =
      draftDomain === 'games'
        ? String(draftItem.gamePlatform || draftItem.platform || customPlatformText || '').trim()
        : draftItem.platform || '';
    const finalDraft = {
      ...draftItem,
      domain: draftDomain,
      id: draftItem.id || createUuid(),
      platform: resolvedPlatform,
      ...(draftDomain === 'games' && resolvedPlatform
        ? { gamePlatform: resolvedPlatform }
        : {}),
      pagesRead: shouldFillPages
        ? Number(draftItem.totalPages)
        : Math.max(0, Number(draftItem.pagesRead) || 0),
      creator:
        draftItem.creator || draftItem.director || draftItem.author || draftItem.studio || '',
    };
    const isUpdatingExisting =
      Boolean(editingExistingId) && String(editingExistingId) === String(finalDraft.id);
    const alreadyEnriched = enrichedDraftIdsRef.current.has(finalDraft.id);

    if (isUpdatingExisting && onUpdateItem) {
      onUpdateItem(finalDraft.id, {
        ...finalDraft,
        updatedAt: new Date().toISOString(),
      });
      showToast({
        message: `Ficha de "${finalDraft.title}" atualizada.`,
        type: 'success',
      });
    } else {
      onAddItem(finalDraft);
    }

    hapticSuccess();
    setDraftItem(null);
    setEditingExistingId(null);
    setForceExpandWorldDetails(false);
    setShowDraftTypePicker(false);
    setSynopsisExpanded(false);
    setConfirmFillFullPages(false);

    if (
      !isUpdatingExisting &&
      draftDomain === 'cinema' &&
      !alreadyEnriched &&
      onUpdateItem &&
      (workHasAnyExternalIds(finalDraft) || isEpisodicWork(finalDraft))
    ) {
      triggerBackgroundCinemaEnrichment(finalDraft);
    }
  };

  const handleOpenManualModal = (prefillOverrides = {}) => {
    const overrides =
      prefillOverrides && typeof prefillOverrides === 'object' && !prefillOverrides.nativeEvent
        ? prefillOverrides
        : {};
    setManualMoreDetailsOpen(false);
    setManualCoverMode('upload');
    setManualCoverError('');
    setManualCoverBusy(false);
    const validTypes = domainMediaTypes.map((m) => m.id);
    const defaultType =
      searchFilter !== 'all' && validTypes.includes(searchFilter)
        ? searchFilter
        : validTypes[0] || 'movie';
    const rawTyped = String(query || '').trim();
    const typedIsbn =
      overrides.isbnOrDoi ||
      (effectiveDomain === 'reading' && looksLikeIsbnInput(rawTyped)
        ? cleanIsbn(rawTyped)
        : effectiveDomain === 'reading' && isbnInput.trim()
          ? cleanIsbn(isbnInput)
          : '');
    const prefilledTitle =
      overrides.title ??
      (looksLikeIsbnInput(rawTyped) ? '' : rawTyped);
    const manualId = createUuid();
    setManualDraft(
      buildDraftWithStatus(
        {
          id: manualId,
          domain: effectiveDomain,
          workType: defaultType,
          title: prefilledTitle,
          originalTitle: '',
          creator: '',
          director: '',
          author: '',
          studio: '',
          franchiseName: '',
          seriesVolume: '',
          workUrl: '',
          releaseYear: domainConfig.currentYear,
          coverUrl: '',
          manualCoverDataUrl: '',
          isManual: true,
          ids: buildManualExternalIds(manualId, { isbn: typedIsbn }),
          durationMinutes: defaultType === 'movie' ? 120 : null,
          totalSeconds: defaultType === 'movie' ? 7200 : null,
          currentSeconds: 0,
          totalSeasons: 1,
          currentSeason: 1,
          totalEpisodes: defaultType === 'movie' ? null : 12,
          currentEpisode: 0,
          episodeDurationMinutes: defaultType === 'anime' ? 24 : 45,
          pagesRead: 0,
          totalPages: effectiveDomain === 'reading' ? 280 : null,
          chaptersRead: 0,
          isbnOrDoi: typedIsbn,
          bookFormat: BOOK_FORMATS[0],
          favoriteScene: '',
          platform: '',
          platforms: [],
          editionType: GAME_EDITION_TYPES[0],
          gameRating11: null,
          masterpieceJustification: '',
          hoursPlayed: 0,
          completionType: GAME_COMPLETION_TYPES[0],
          storeOrLauncher: '',
          buildOrCharacter: '',
          albumName: '',
          durationMs: null,
          trackRating10: null,
          favoriteTrack: '',
          subgenre: '',
          releaseFormat:
            defaultType === 'track' ? 'Faixa Individual' : MUSIC_RELEASE_FORMATS[0],
          listenCount: 0,
          tracks: [],
          genresText: '',
          synopsis: '',
          format: mediaFormats[0],
          audioFormat: audioFormatTags[0],
          atmosphere: [],
          tropes: [],
          notes: '',
        },
        add.defaultNewStatus
      )
    );
    setManualOpen(true);
  };

  const handleManualCoverFile = async (file) => {
    if (!file) return;
    setManualCoverBusy(true);
    setManualCoverError('');
    try {
      const res = await compressManualCoverImage(file);
      if (!res.ok || !res.dataUrl) {
        setManualCoverError(res.error || 'Não foi possível processar a imagem.');
        return;
      }
      setManualDraft((curr) =>
        curr
          ? {
              ...curr,
              coverUrl: res.dataUrl,
              manualCoverDataUrl: res.dataUrl,
            }
          : curr
      );
    } finally {
      setManualCoverBusy(false);
    }
  };

  const handleIsbnLookup = async (e) => {
    e?.preventDefault?.();
    const raw = isbnInput.trim();
    const parsed = parseAndValidateIsbn(raw);
    if (!parsed.valid) {
      setIsbnFeedback({ type: 'error', message: parsed.error });
      return;
    }
    setIsbnLoading(true);
    setIsbnFeedback(null);
    setPartialFailure(false);
    setAllFailed(false);
    setOfflineNotice(false);
    try {
      const outcome = await fetchBookByIsbn(raw);
      if (outcome.offline) {
        setOfflineNotice(true);
        setIsbnFeedback({ type: 'error', message: outcome.error });
        return;
      }
      if (outcome.ok && outcome.results.length > 0) {
        setResults(outcome.results);
        setSourceStatusHint(outcome.sourceStatusHint || 'BrasilAPI (ISBN)');
        const firstBook = outcome.results[0];
        if (manualOpen && firstBook) {
          setManualDraft((curr) =>
            curr
              ? {
                  ...curr,
                  title: firstBook.title || curr.title,
                  director: firstBook.author || firstBook.creator || curr.director,
                  creator: firstBook.author || firstBook.creator || curr.creator,
                  author: firstBook.author || firstBook.creator || curr.author,
                  releaseYear: firstBook.releaseYear || curr.releaseYear,
                  totalPages: firstBook.totalPages || curr.totalPages,
                  coverUrl: firstBook.coverUrl || curr.coverUrl,
                  synopsis: firstBook.synopsis || curr.synopsis,
                  isbnOrDoi: outcome.isbn || curr.isbnOrDoi,
                }
              : curr
          );
        }
        setIsbnFeedback({
          type: 'ok',
          message: `Livro encontrado pelo ${outcome.format} (${outcome.isbn}).`,
        });
      } else {
        setResults([]);
        setSourceStatusHint('');
        setIsbnFeedback({
          type: 'not_found',
          message:
            outcome.error ||
            `ISBN ${parsed.normalized} não encontrado nas bases. Você pode cadastrar manualmente.`,
        });
      }
    } finally {
      setIsbnLoading(false);
    }
  };

  const handleSaveManual = (e) => {
    e?.preventDefault?.();
    if (!manualDraft?.title?.trim()) return;
    const genres = String(manualDraft.genresText || '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean)
      .slice(0, 4);
    const nowIso = new Date().toISOString();
    const title = manualDraft.title.trim();
    const targetDomain = normalizeDomainId(manualDraft.domain || effectiveDomain);
    const durationMin = Number(manualDraft.durationMinutes) || null;
    const creatorName = String(manualDraft.director || manualDraft.creator || '').trim();
    const cleanCoverUrl = String(manualDraft.manualCoverDataUrl || manualDraft.coverUrl || '').trim() || null;
    const manualUuid = String(manualDraft.id || createUuid());
    const cleanIsbnVal = targetDomain === 'reading' ? cleanIsbn(manualDraft.isbnOrDoi || '') : '';
    const safeWorkUrl = /^https?:\/\//i.test(String(manualDraft.workUrl || '').trim())
      ? String(manualDraft.workUrl).trim()
      : '';

    const payload = {
      ...manualDraft,
      id: manualUuid,
      domain: targetDomain,
      workType: normalizeWorkTypeForDomain(manualDraft.workType, targetDomain),
      title,
      creator: creatorName,
      director: creatorName,
      author: creatorName,
      studio: String(manualDraft.studio || (targetDomain === 'games' ? creatorName : '')).trim(),
      franchiseName: String(manualDraft.franchiseName || '').trim(),
      seriesVolume: String(manualDraft.seriesVolume || '').trim(),
      workUrl: safeWorkUrl,
      isbnOrDoi: String(manualDraft.isbnOrDoi || '').trim(),
      isManual: true,
      ids: buildManualExternalIds(manualUuid, { isbn: cleanIsbnVal }),
      coverUrl: cleanCoverUrl,
      manualCoverDataUrl: manualDraft.manualCoverDataUrl || '',
      coverSources: cleanCoverUrl ? [cleanCoverUrl] : [],
      sourceBadge: 'Cadastro Manual',
      mergedSources: ['Cadastro Manual'],
      totalSeconds:
        targetDomain === 'cinema' && manualDraft.workType === 'movie' && durationMin
          ? durationMin * 60
          : null,
      pagesRead: Math.max(0, Number(manualDraft.pagesRead) || 0),
      totalPages: Number(manualDraft.totalPages) > 0 ? Number(manualDraft.totalPages) : null,
      chaptersRead: Math.max(0, Number(manualDraft.chaptersRead) || 0),
      hoursPlayed: Math.max(0, Number(manualDraft.hoursPlayed) || 0),
      listenCount: Math.max(0, Number(manualDraft.listenCount) || 0),
      genres,
      monogram: createMonogram(title),
      palette: null,
      inBacklog: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    delete payload.genresText;
    onAddItem(payload);
    hapticSuccess();
    setManualOpen(false);
    setManualDraft(null);
  };

  const searchPlaceholder = domainVocab.addSearchPlaceholder;

  const domainApiHint =
    effectiveDomain === 'reading'
      ? 'Google Books (PT/BR) · Open Library · BrasilAPI (ISBN)'
      : effectiveDomain === 'games'
        ? 'IGDB · RAWG · Steam · Wikidata'
        : effectiveDomain === 'music'
          ? 'iTunes · MusicBrainz'
          : '';

  const EmptyDomainIcon =
    effectiveDomain === 'reading'
      ? BookOpen
      : effectiveDomain === 'games'
        ? Gamepad2
        : effectiveDomain === 'music'
          ? Music
          : Film;

  const draftDomain = draftItem
    ? normalizeDomainId(draftItem.domain || effectiveDomain)
    : effectiveDomain;
  const draftDomainMeta = getDomainMeta(draftDomain);
  const draftVocab = getDomainVocabulary(draftDomain);
  const draftLeanFields = draftItem
    ? getQuickSheetLeanFields(draftDomain, draftItem.status)
    : null;
  const draftDuplicate = draftItem
    ? findInlineDuplicateInCatalog(
        { ...draftItem, domain: draftItem.domain || effectiveDomain },
        items
      ) || findDuplicateInfo(draftItem)
    : null;
  const manualDuplicate = manualDraft
    ? findInlineDuplicateInCatalog(
        { ...manualDraft, domain: manualDraft.domain || effectiveDomain },
        items
      )
    : null;
  const queryInlineDuplicate = useMemo(() => {
    const clean = String(query || '').trim();
    if (clean.length < 2) return null;
    return findInlineDuplicateInCatalog({ title: clean, domain: effectiveDomain }, items);
  }, [query, effectiveDomain, items]);

  const handleSearchInputChange = (rawVal) => {
    const parsed = parsePastedWorkLinkOrIsbn(rawVal);
    if (parsed.matched) {
      setRecognizedLink(parsed);
      if (parsed.suggestedDomain && parsed.suggestedDomain !== effectiveDomain) {
        handleDomainSwitch(parsed.suggestedDomain);
      }
      if (parsed.provider === 'isbn' && parsed.isbn) {
        setIsbnInput(parsed.isbn);
      }
      setQuery(parsed.cleanQuery);
      return;
    }
    if (!String(rawVal || '').trim()) {
      setRecognizedLink(null);
    }
    setQuery(rawVal);
  };
  const draftDisplayGenres = draftItem ? getDisplayGenres(draftItem, { max: 3 }) : [];
  const draftDisplaySynopsis = draftItem ? getDisplaySynopsis(draftItem) : '';
  const draftShowSynopsisToggle = shouldShowSynopsisExpandToggle(draftDisplaySynopsis);
  const draftExtraInfo =
    draftItem && draftDomain === 'cinema'
      ? draftItem.isExtraOrSpecial
        ? { isExtra: true, label: draftItem.extraBadgeLabel || 'Extra' }
        : detectCinemaExtraOrSpecial(draftItem)
      : { isExtra: false, label: '' };
  const draftGamePlatformChips =
    draftItem && draftDomain === 'games' ? buildQuickGamePlatformOptions(draftItem) : [];
  const draftGameEditionOptions =
    draftItem && draftDomain === 'games'
      ? normalizeGameEditionType(draftItem.editionType) === 'Coletânea'
        ? [...QUICK_GAME_EDITION_OPTIONS, 'Coletânea']
        : QUICK_GAME_EDITION_OPTIONS
      : QUICK_GAME_EDITION_OPTIONS;
  const manualDomain = manualDraft
    ? normalizeDomainId(manualDraft.domain || effectiveDomain)
    : effectiveDomain;
  const manualDomainMeta = getDomainMeta(manualDomain);
  const manualVocab = getDomainVocabulary(manualDomain);

  return (
    <div className="space-y-4 pb-24">
      <header className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {typeof onBack === 'function' && (
            <button
              type="button"
              data-testid="add-back-to-shelf-btn"
              onClick={onBack}
              aria-label="Voltar para Estante"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[10px] border border-line bg-card px-3 text-xs font-medium text-ink transition-colors hover:border-accent"
            >
              <ArrowLeft className="h-4 w-4 text-accent" strokeWidth={1.5} />
              <span>Voltar</span>
            </button>
          )}
          <div className="min-w-0">
            <h1 className="font-editorial text-2xl font-semibold tracking-tight text-ink">
              {add.title}
            </h1>
            <p className="mt-0.5 truncate text-xs text-muted">
              {domainMeta.label} · {domainMeta.description}
            </p>
          </div>
        </div>
      </header>

      <DomainSwitcherBar
        compact
        activeDomain={effectiveDomain}
        onSelectDomain={handleDomainSwitch}
        items={items}
        themeMode={themeMode}
      />

      {/* Barra de Busca Search-First com Foco Automático + Link Discreto de Cadastro Manual */}
      <div className="relative space-y-1.5" ref={sourcesPopoverRef}>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
              strokeWidth={1.5}
            />
            <input
              ref={searchInputRef}
              autoFocus
              type="search"
              value={query}
              onChange={(e) => handleSearchInputChange(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="min-h-[46px] w-full rounded-[6px] border border-line bg-card py-2 pl-9 pr-10 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setRecognizedLink(null);
                }}
                aria-label="Limpar busca"
                className="absolute right-2 top-1/2 flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center text-subtle hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            )}
          </div>

          {effectiveDomain === 'cinema' && (
            <button
              ref={sourcesButtonRef}
              type="button"
              onClick={() => setSourcesPopoverOpen((v) => !v)}
              aria-expanded={sourcesPopoverOpen}
              aria-label="Configurar fontes da pesquisa"
              className={`inline-flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-[6px] border px-3 text-xs font-medium transition-colors ${
                sourcesPopoverOpen
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-line bg-card text-muted hover:text-ink'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" strokeWidth={1.5} />
              <span>Fontes</span>
              <span className="text-[11px] font-semibold tabular-nums opacity-80">
                {activeSources.length}
              </span>
            </button>
          )}
        </div>

        {recognizedLink && (
          <div
            data-testid="pasted-link-detected-pill"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs text-ink"
          >
            <span className="min-w-0 flex-1 truncate">
              Link reconhecido ({recognizedLink.providerLabel}):{' '}
              <strong className="font-semibold">{recognizedLink.cleanQuery}</strong>
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {results[0] && !findExisting(results[0]) && (
                <>
                  <button
                    type="button"
                    data-testid="pasted-link-quick-queue-btn"
                    onClick={() => handleInstantCapture(results[0], 'queued')}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] border border-line bg-card px-2.5 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                  >
                    + Fila
                  </button>
                  <button
                    type="button"
                    data-testid="pasted-link-quick-now-btn"
                    onClick={() => handleInstantCapture(results[0], 'playing')}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] bg-accent px-2.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90"
                  >
                    + Agora
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setRecognizedLink(null)}
                aria-label="Dispensar aviso de link reconhecido"
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] text-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            </div>
          </div>
        )}

        {queryInlineDuplicate && (
          <div
            role="status"
            data-testid="add-inline-duplicate-notice"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-line bg-card px-3 py-2 text-xs"
          >
            <span className="min-w-0 flex-1 text-muted">
              <strong className="font-semibold text-ink">
                {queryInlineDuplicate.item.title}
              </strong>{' '}
              — {queryInlineDuplicate.message}
            </span>
            {onSelectExisting && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onSelectExisting(queryInlineDuplicate.item);
                }}
                className="inline-flex min-h-[44px] shrink-0 items-center rounded-[8px] px-2.5 text-xs font-semibold text-accent hover:underline"
              >
                Abrir ficha
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-muted">
          <button
            type="button"
            onClick={() => handleOpenManualModal()}
            data-testid="manual-catalog-link"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-muted underline-offset-4 hover:text-ink hover:underline"
          >
            <PenLine className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Não achou? Cadastrar manualmente</span>
          </button>
          {effectiveDomain !== 'cinema' && domainApiHint && (
            <span className="text-[11px] text-subtle">{domainApiHint}</span>
          )}
        </div>

        {effectiveDomain === 'reading' && (
          <form
            onSubmit={handleIsbnLookup}
            data-testid="reading-isbn-lookup-form"
            className="space-y-1.5 rounded-[6px] border border-line bg-card p-2.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="reading-isbn-input" className="text-[11px] font-semibold text-ink">
                Buscar por ISBN
              </label>
              <input
                id="reading-isbn-input"
                type="text"
                inputMode="numeric"
                value={isbnInput}
                onChange={(e) => {
                  setIsbnInput(e.target.value);
                  if (isbnFeedback) setIsbnFeedback(null);
                }}
                placeholder="ISBN-10 ou ISBN-13 (com ou sem hífen)"
                aria-label="Buscar por ISBN"
                className="min-h-[44px] min-w-[190px] flex-1 rounded-[6px] border border-line bg-app px-3 text-xs tabular-nums text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                disabled={isbnLoading || !isbnInput.trim()}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
              >
                {isbnLoading ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-accent" strokeWidth={1.5} />
                ) : (
                  <Search className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
                <span>{isbnLoading ? 'Buscando...' : 'Buscar ISBN'}</span>
              </button>
            </div>
            {isbnFeedback && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span
                  role={isbnFeedback.type === 'error' ? 'alert' : 'status'}
                  className={
                    isbnFeedback.type === 'ok'
                      ? 'font-medium text-accent'
                      : 'text-muted'
                  }
                >
                  {isbnFeedback.message}
                </span>
                {isbnFeedback.type === 'ok' && results[0] && !findExisting(results[0]) && (
                  <div className="flex items-center gap-1.5" data-testid="isbn-quick-capture-actions">
                    <button
                      type="button"
                      data-testid="isbn-quick-queue-btn"
                      onClick={() => handleInstantCapture(results[0], 'queued')}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                    >
                      + Fila
                    </button>
                    <button
                      type="button"
                      data-testid="isbn-quick-now-btn"
                      onClick={() => handleInstantCapture(results[0], 'playing')}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90"
                    >
                      + Agora
                    </button>
                  </div>
                )}
                {isbnFeedback.type === 'not_found' && (
                  <button
                    type="button"
                    onClick={() => handleOpenManualModal({ isbnOrDoi: cleanIsbn(isbnInput) })}
                    className="min-h-[44px] font-semibold text-accent underline underline-offset-2"
                  >
                    Cadastrar manualmente com este ISBN
                  </button>
                )}
              </div>
            )}
          </form>
        )}

        {sourcesPopoverOpen && effectiveDomain === 'cinema' && (
          <div className="mt-2 space-y-3 rounded-[6px] border border-line bg-card p-3.5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">Presets rápidos</span>
              <div className="flex flex-wrap gap-1">
                {CINEMA_SOURCE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className="min-h-[44px] rounded-[6px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-muted"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {CINEMA_API_SOURCES.map((src) => {
                const checked = activeSources.includes(src.id);
                return (
                  <label
                    key={src.id}
                    className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-[4px] border px-2.5 py-1.5 text-xs ${
                      checked
                        ? 'border-accent/60 bg-accent/10 text-ink'
                        : 'border-line bg-app text-muted'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block font-semibold">{src.label}</span>
                      <span className="block truncate text-[10px] text-subtle">
                        {src.hint}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleSource(src.id)}
                      className="h-4 w-4 shrink-0 accent-[var(--accent-color)]"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Abas de Formato (Todos | Filmes | Séries | Animes) */}
      <div className="flex gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
        {searchFilters.map((f) => {
          const active = searchFilter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => handleSelectFilterTab(f.id)}
              className={`min-h-[40px] shrink-0 rounded-[4px] border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-line bg-card text-muted hover:text-ink'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* Histórico local de buscas recentes quando query está vazia */}
      {!query.trim() && recentSearches.length > 0 && (
        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar"
          data-testid="recent-searches-strip"
        >
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-subtle">
            <Clock className="h-3 w-3" strokeWidth={1.5} />
            Recentes:
          </span>
          {recentSearches.map((term) => (
            <div
              key={term}
              className="inline-flex shrink-0 items-center rounded-[6px] border border-line bg-card"
            >
              <button
                type="button"
                onClick={() => setQuery(term)}
                className="min-h-[44px] px-2.5 text-xs font-medium text-ink hover:text-accent"
              >
                {term}
              </button>
              <button
                type="button"
                onClick={() =>
                  setRecentSearches(removeRecentSearch(effectiveDomain, term))
                }
                className="inline-flex min-h-[44px] min-w-[32px] items-center justify-center pr-1.5 text-subtle hover:text-ink"
                aria-label={`Remover busca recente ${term}`}
              >
                <X className="h-3 w-3" strokeWidth={1.5} />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setRecentSearches(clearRecentSearches(effectiveDomain))}
            className="min-h-[44px] shrink-0 px-2 text-[11px] font-medium text-subtle hover:text-ink"
          >
            Limpar
          </button>
        </div>
      )}

      {/* Sugestões rápidas quando query está vazia */}
      {!query.trim() && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          <span className="shrink-0 text-[11px] font-medium text-subtle">
            Sugestões:
          </span>
          {quickSuggestions.map((sug) => (
            <button
              key={sug.label}
              type="button"
              onClick={() => {
                searchAbortRef.current?.abort();
                oneShotSourcesRef.current = sug.sources?.length ? sug.sources : null;
                updateSearchFilter(sug.filter || 'all', effectiveDomain);
                setQuery(sug.query);
              }}
              className="min-h-[44px] shrink-0 rounded-[6px] border border-line bg-card px-3 text-xs font-medium text-muted hover:text-ink"
            >
              {sug.label}
            </button>
          ))}
        </div>
      )}

      {/* Busca local primeiro (instantânea antes da rede responder) */}
      {query.trim().length >= 2 && localMatches.length > 0 && (
        <div data-testid="local-search-results">
          <NativeGroupedList header={`No seu catálogo (${localMatches.length}) · Instantâneo`}>
            {localMatches.map((localItem) => {
              const stCfg = getStatusConfigForDomain(localItem.status, effectiveDomain);
              return (
                <NativeRow
                  key={localItem.id}
                  icon={
                    <CoverArt
                      item={localItem}
                      compact
                      className={`w-8 shrink-0 rounded-[6px] ${
                        effectiveDomain === 'music' ? 'aspect-square' : 'aspect-[2/3]'
                      }`}
                    />
                  }
                  title={localItem.title}
                  detail={[localItem.creator || localItem.director, localItem.releaseYear, stCfg?.label]
                    .filter(Boolean)
                    .join(' · ')}
                  accessory="Abrir"
                  showChevron
                  onClick={() => onSelectExisting?.(localItem)}
                />
              );
            })}
          </NativeGroupedList>
        </div>
      )}

      {isStreamingMore && (
        <div
          role="status"
          className="flex items-center gap-2 text-[11px] text-muted"
          data-testid="streaming-sources-indicator"
        >
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-accent" strokeWidth={1.5} />
          <span>Atualizando com resultados de fontes adicionais...</span>
        </div>
      )}

      {offlineNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[4px] border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-ink"
        >
          <span>
            Modo offline detectado — faça o cadastro manual instantâneo ou tente quando reconectar.
          </span>
          <button
            type="button"
            onClick={handleOpenManualModal}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[6px] bg-accent px-3 text-xs font-semibold text-accent-ink"
          >
            Cadastro Manual
          </button>
        </div>
      )}

      {effectiveDomain === 'cinema' &&
        !isCloudAuthenticated &&
        !tmdbKey &&
        searchFilter !== 'anime' &&
        (tmdbAuthRequired || (query.trim().length >= MIN_SEARCH_QUERY_LENGTH && !isLoading)) && (
          <div
            role="status"
            data-testid="cinema-auth-covers-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-accent/40 bg-card px-3 py-2.5 text-xs text-ink"
          >
            <span className="leading-relaxed">
              Entre na sua conta para carregar capas e pôsteres completos de filmes e séries pelo TMDB.
            </span>
            {onOpenCloudModal && (
              <button
                type="button"
                onClick={onOpenCloudModal}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[6px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
              >
                Entrar para carregar capas
              </button>
            )}
          </div>
        )}

      {partialFailure && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[4px] border border-line bg-card px-3 py-2 text-xs text-muted"
        >
          <span>
            {failedSourcesCount} fonte(s) oscilaram ou atingiram timeout (8s) — exibindo resultados das demais APIs.
          </span>
          <button
            type="button"
            onClick={() =>
              executeSearch(query.trim(), searchFilter, activeSources, { skipCache: true })
            }
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 text-xs font-medium text-accent hover:underline"
          >
            <RefreshCw className="h-3 w-3" strokeWidth={1.5} />
            Tentar novamente
          </button>
        </div>
      )}

      {isEasterEgg67 ? (
        <div className="rounded-[6px] border border-accent/50 bg-card p-5 text-center space-y-2">
          <Sparkles className="mx-auto h-6 w-6 text-accent" strokeWidth={1.5} />
          <h2 className="text-sm font-semibold text-ink">
            Sessão Secreta dos Irmãos Lumière (1895)
          </h2>
          <p className="text-xs text-muted">
            Catálogo calibrado. Pronto para novas descobertas nos 4 domínios.
          </p>
        </div>
      ) : isLoading ? (
        <NativeSkeleton
          variant="cover"
          count={6}
          aspect={effectiveDomain === 'music' ? '1/1' : '2/3'}
          ariaLabel="Buscando obras..."
        />
      ) : allFailed ? (
        <NativeEmptyState
          icon={AlertCircle}
          title="Fontes externas indisponíveis"
          description="Você pode tentar novamente ou cadastrar manualmente agora."
          actionLabel="Cadastro Manual"
          onAction={() => handleOpenManualModal()}
        >
          <button
            type="button"
            onClick={() =>
              executeSearch(query.trim(), searchFilter, activeSources, { skipCache: true })
            }
            className="native-touch-target native-footnote mt-1 inline-flex min-h-[44px] items-center justify-center rounded-[12px] px-4 font-medium"
            style={{
              backgroundColor: 'var(--native-surface-fill)',
              color: 'var(--native-text-primary)',
            }}
          >
            Tentar Novamente
          </button>
        </NativeEmptyState>
      ) : results.length === 0 ? (
        <NativeEmptyState
          icon={EmptyDomainIcon}
          title={
            effectiveDomain !== 'cinema' && query.trim().length < 2
              ? domainVocab.emptyDescription
              : add.emptySearchTitle
          }
          description={`Busque por título ou cadastre manualmente em ${domainMeta.shortLabel}.`}
        >
          <button
            type="button"
            data-testid="empty-results-manual-btn"
            onClick={() => handleOpenManualModal()}
            className="native-touch-target native-footnote inline-flex min-h-[44px] items-center justify-center rounded-[12px] px-4 font-semibold"
            style={{
              backgroundColor: 'var(--native-surface-fill)',
              color: 'var(--native-text-primary)',
            }}
          >
            Não achou? Cadastrar manualmente ({domainMeta.shortLabel})
          </button>
        </NativeEmptyState>
      ) : (
        <section aria-label={add.resultsLabel} className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-subtle tabular-nums">
            <span>
              {query.trim() ? add.resultsLabel : add.suggestionsLabel} ({results.length})
            </span>
            {effectiveDomain !== 'cinema' && sourceStatusHint && (
              <span
                data-testid="domain-source-hint"
                className="rounded-[3px] border border-line bg-card px-2 py-0.5 text-[10px] font-medium text-muted"
              >
                {sourceStatusHint}
              </span>
            )}
          </div>

          <div
            className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4"
            data-testid="search-results-cover-grid"
          >
            {results.map((candidate) => {
              const dupInfo = findDuplicateInfo(candidate);
              const existing = dupInfo?.match || null;
              const titles = getDisplayTitles(candidate, 'bilingual');
              const candDomain = normalizeDomainId(candidate.domain || effectiveDomain);
              const workLabel = getWorkTypeLabel(candidate, candDomain);
              const isMusic = candDomain === 'music';
              const metaLine = [
                candidate.creator || candidate.director || candidate.studio || workLabel,
                candidate.releaseYear,
              ]
                .filter(Boolean)
                .join(' · ');
              const searchRatings = getPresentExternalRatingBadges(
                candidate.externalRatings
              ).slice(0, 1);
              const extraInfo =
                candDomain === 'cinema'
                  ? candidate.isExtraOrSpecial
                    ? { isExtra: true, label: candidate.extraBadgeLabel || 'Extra' }
                    : detectCinemaExtraOrSpecial(candidate)
                  : { isExtra: false, label: '' };

              return (
                <article
                  key={candidate.id}
                  className="group flex flex-col justify-between gap-2 text-left"
                >
                  <button
                    type="button"
                    onClick={() =>
                      existing
                        ? onSelectExisting?.(existing)
                        : handleOpenCandidateDrawer(candidate)
                    }
                    className="block w-full rounded-[6px] text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <div className="relative overflow-hidden rounded-[6px]">
                      <CoverArt
                        item={candidate}
                        compact
                        className={`${isMusic ? 'aspect-square' : 'aspect-[2/3]'} w-full rounded-[6px] transition-transform duration-150 group-hover:scale-[1.015]`}
                      />
                    </div>
                    <div className="mt-2 space-y-0.5">
                      <h3 className="font-editorial line-clamp-2 text-sm font-semibold leading-snug text-ink group-hover:text-accent">
                        {titles.primary}
                      </h3>
                      {extraInfo.isExtra && (
                        <span
                          data-testid="cinema-extra-badge"
                          className="inline-flex items-center rounded-[4px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted"
                        >
                          {extraInfo.label}
                        </span>
                      )}
                      {metaLine && (
                        <p className="truncate text-xs tabular-nums text-muted">
                          {metaLine}
                        </p>
                      )}
                      {searchRatings.length > 0 && (
                        <p className="text-[11px] font-medium tabular-nums text-subtle">
                          {searchRatings[0].displayText}
                        </p>
                      )}
                    </div>
                  </button>

                  {existing ? (
                    <button
                      type="button"
                      onClick={() => onSelectExisting?.(existing)}
                      title={dupInfo?.label || add.inListBadge}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1 rounded-[6px] border border-line bg-card px-2.5 text-xs font-medium text-muted hover:text-ink"
                    >
                      <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                      <span className="truncate">{add.inListBadge}</span>
                    </button>
                  ) : (
                    <div
                      className="grid grid-cols-2 gap-1.5"
                      data-testid="quick-capture-actions"
                    >
                      <button
                        type="button"
                        data-testid="quick-capture-queue-btn"
                        onClick={() => handleInstantCapture(candidate, 'queued')}
                        aria-label={`Adicionar ${titles.primary} à fila (${getStatusConfigForDomain('queued', candDomain).label})`}
                        title={getStatusConfigForDomain('queued', candDomain).label}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] border border-line bg-card px-2 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                      >
                        <span>+ Fila</span>
                      </button>
                      <button
                        type="button"
                        data-testid="quick-capture-now-btn"
                        onClick={() => handleInstantCapture(candidate, 'playing')}
                        aria-label={`Começar ${titles.primary} agora (${getStatusConfigForDomain('playing', candDomain).label})`}
                        title={getStatusConfigForDomain('playing', candDomain).label}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] border border-accent/45 bg-accent/12 px-2 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-accent-ink"
                      >
                        <span>+ Agora</span>
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line">
            <button
              type="button"
              data-testid="results-footer-manual-btn"
              onClick={() => handleOpenManualModal()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-card px-3.5 text-xs font-semibold text-ink hover:border-accent"
            >
              <PenLine className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
              <span>Não achou? Cadastrar manualmente</span>
            </button>

            {effectiveDomain === 'games' && results.length > 0 && (
              <p className="text-[10px] text-subtle">
                Fontes de Games:{' '}
                <a
                  href={GAME_ATTRIBUTION_LINKS.igdb.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2 hover:text-ink"
                >
                  {GAME_ATTRIBUTION_LINKS.igdb.label}
                </a>{' '}
                ·{' '}
                <a
                  href={GAME_ATTRIBUTION_LINKS.rawg.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2 hover:text-ink"
                >
                  {GAME_ATTRIBUTION_LINKS.rawg.label}
                </a>
              </p>
            )}
          </div>
        </section>
      )}

      {/* Folha Nativa Enxuta de Catalogação Rápida e Cadastro Manual (Fase 4A — lazy-load) */}
      <Suspense fallback={null}>
        {draftItem && draftLeanFields && (
          <QuickCatalogSheet
            key={`draft-drawer-${draftItem.id}`}
            draftItem={draftItem}
            effectiveDomain={effectiveDomain}
            enrichingCandidate={enrichingCandidate}
            draftDuplicate={editingExistingId ? null : draftDuplicate}
            isCompletingExisting={Boolean(editingExistingId)}
            initialExpandDetails={forceExpandWorldDetails}
            onClose={() => {
              enrichAbortRef.current?.abort();
              setDraftItem(null);
              setEditingExistingId(null);
              setForceExpandWorldDetails(false);
              setShowDraftTypePicker(false);
              setSynopsisExpanded(false);
              setOtherPlatformOpen(false);
              setCustomPlatformText('');
              setConfirmFillFullPages(false);
            }}
            onSave={handleSaveDraft}
            onPatchDraft={setDraftItem}
            onSelectExisting={onSelectExisting}
            otherPlatformOpen={otherPlatformOpen}
            setOtherPlatformOpen={setOtherPlatformOpen}
            customPlatformText={customPlatformText}
            setCustomPlatformText={setCustomPlatformText}
            confirmFillFullPages={confirmFillFullPages}
            setConfirmFillFullPages={setConfirmFillFullPages}
          />
        )}

        {manualOpen && manualDraft && (
          <ManualCatalogSheet
            isOpen={manualOpen}
            manualDraft={manualDraft}
            effectiveDomain={effectiveDomain}
            manualDuplicate={manualDuplicate}
            onSelectExisting={onSelectExisting}
            onClose={() => setManualOpen(false)}
            onSave={handleSaveManual}
            onPatchManual={setManualDraft}
            manualCoverMode={manualCoverMode}
            setManualCoverMode={setManualCoverMode}
            manualCoverBusy={manualCoverBusy}
            manualCoverError={manualCoverError}
            onManualCoverFile={handleManualCoverFile}
            isbnInput={isbnInput}
            setIsbnInput={(val) => {
              setIsbnInput(val);
              if (isbnFeedback) setIsbnFeedback(null);
            }}
            isbnLoading={isbnLoading}
            isbnFeedback={isbnFeedback}
            onIsbnLookup={handleIsbnLookup}
          />
        )}
      </Suspense>
    </div>
  );
}
