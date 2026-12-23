import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ImagePlus,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { inferDomainFromWork } from '../config/domainConfig.js';
import {
  buildCollectionShareFilename,
  computeShareMonthReadingHours,
  filterWorksByMonthYear,
  formatMonthYearTitle,
  paginateShareWorks,
  renderCollectionShareCardToCanvas,
  SHARE_STUDIO_MODELS,
  shareOrDownloadPngFiles,
} from '../lib/collectionShareCard.js';
import { hapticSuccess, hapticTap, hapticWarning } from '../lib/haptics.js';
import { loadReaderPreferences } from '../lib/readerThemeTokens.js';
import {
  loadCustomShareBackground,
  processCustomBackgroundFile,
  removeCustomShareBackground,
  resolveCustomBackgroundVeilAndText,
  saveCustomShareBackground,
  SHARE_BG_VEIL_OPTIONS,
} from '../lib/shareBackground.js';
import {
  applyManualWorkSelection,
  filterShareStudioWorks,
  resolveShareStudioTabs,
  selectTopNWorks,
  toggleWorkIdInSelection,
} from '../lib/shareStudioSelection.js';
import {
  buildShareCardFilename,
  clampShareReviewText,
  countShareReviewChars,
  exportShareCardPngBlob,
  getDefaultShareReview,
  renderWorkShareCardToCanvas,
  resolveWorkShareCoverImage,
  SHARE_CARD_MAX_REVIEW_CHARS,
  SHARE_CARD_PALETTES,
  SHARE_CARD_RATIOS,
} from '../lib/workShareCard.js';
import { NativeEmptyState } from './native/NativeEmptyState.jsx';
import { NativeGroupedList, NativeRow } from './native/NativeGroupedList.jsx';
import { NativeSegmentedControl } from './native/NativeSegmentedControl.jsx';
import { NativeSheet } from './native/NativeSheet.jsx';

const ORIGIN_OPTIONS = Object.freeze([
  { value: 'work', label: 'Obra' },
  { value: 'batch', label: 'Seleção' },
  { value: 'month', label: 'Mês/Ano' },
  { value: 'collection', label: 'Coleção' },
]);

const WORLD_OPTIONS = Object.freeze([
  { id: 'all', label: 'Todos' },
  { id: 'reading', label: 'Livros' },
  { id: 'games', label: 'Games' },
  { id: 'cinema', label: 'Cinema' },
  { id: 'music', label: 'Música' },
]);

const RATIO_OPTIONS = Object.freeze([
  { value: 'story', label: 'Story' },
  { value: 'post', label: 'Post' },
]);

const WORK_RATIO_OPTIONS = Object.freeze([
  { value: 'story', label: 'Story' },
  { value: 'post', label: 'Post' },
  { value: 'square', label: '1:1' },
]);

const WORK_RATIO_META = Object.freeze({
  story: { width: 1080, height: 1920, aspectCss: '9 / 16' },
  post: { width: 1080, height: 1350, aspectCss: '4 / 5' },
  square: { width: 1080, height: 1080, aspectCss: '1 / 1' },
});

const GLASS_BLUR_OPTIONS = Object.freeze([
  { value: 'none', label: 'Nítido' },
  { value: 'soft', label: 'Suave' },
  { value: 'medium', label: 'Médio' },
  { value: 'strong', label: 'Intenso' },
]);

const GLASS_VEIL_OPTIONS = Object.freeze([
  { value: 'auto', label: 'Auto' },
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Escuro' },
]);

const GLASS_PREVIEW_DEBOUNCE_MS = 150;

const MONTH_SELECT_OPTIONS = Object.freeze([
  { value: 1, label: 'Janeiro' },
  { value: 2, label: 'Fevereiro' },
  { value: 3, label: 'Março' },
  { value: 4, label: 'Abril' },
  { value: 5, label: 'Maio' },
  { value: 6, label: 'Junho' },
  { value: 7, label: 'Julho' },
  { value: 8, label: 'Agosto' },
  { value: 9, label: 'Setembro' },
  { value: 10, label: 'Outubro' },
  { value: 11, label: 'Novembro' },
  { value: 12, label: 'Dezembro' },
]);

/**
 * Switch nativo estilo iOS (51×31px visual dentro de alvo tátil >= 44px).
 */
function IosToggleSwitch({ checked, onChange, ariaLabel, testId }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={ariaLabel}
      data-testid={testId}
      onClick={() => {
        hapticTap();
        onChange?.(!checked);
      }}
      className="inline-flex min-h-[44px] min-w-[56px] shrink-0 items-center justify-end"
    >
      <span
        className="relative inline-flex h-[31px] w-[51px] items-center rounded-full p-[2px] transition-colors"
        style={{
          backgroundColor: checked ? 'var(--native-accent)' : 'var(--native-surface-fill)',
          border: 'var(--native-divider-width) solid var(--native-separator)',
        }}
      >
        <span
          className="h-[27px] w-[27px] rounded-full bg-white shadow-sm transition-transform"
          style={{
            transform: checked ? 'translateX(20px)' : 'translateX(0px)',
          }}
        />
      </span>
    </button>
  );
}

/**
 * Mini emblema colorido estilo squircle iOS para os chips de plataforma na UI.
 */
function PlatformSquircleDot({ badge }) {
  if (!badge) return null;
  const labelInitial = String(badge.label || '?').slice(0, 1).toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] text-[10px] font-bold"
      style={{
        backgroundColor: badge.bgColor,
        color: badge.fgColor,
        border: '1px solid rgba(255,255,255,0.18)',
      }}
    >
      {labelInitial}
    </span>
  );
}

function mapLibraryBookToShareWork(book, catalogById) {
  if (!book) return null;
  if (book.workId && catalogById.has(book.workId)) {
    const linked = catalogById.get(book.workId);
    return {
      ...linked,
      coverDataUrl: linked.coverDataUrl || book.coverDataUrl || null,
      firstCompletedAt: linked.firstCompletedAt || book.firstCompletedAt || null,
    };
  }
  return {
    id: `libbook:${book.id}`,
    domain: 'reading',
    workType: 'book',
    title: book.title || 'Livro sem título',
    author: book.author || '',
    creator: book.author || '',
    coverDataUrl: book.coverDataUrl || null,
    status: book.status === 'completed' ? 'completed' : 'playing',
    firstCompletedAt: book.firstCompletedAt || null,
    createdAt: book.addedAt || book.updatedAt || null,
    rating: null,
    inBacklog: true,
  };
}

export function ShareStudioModal({
  isOpen = false,
  onClose,
  items = [],
  collections = [],
  visualFolders = [],
  initialOrigin = 'month',
  initialDomain = 'all',
  initialWorkId = null,
  initialSelectedIds = [],
  initialCollectionId = '',
  initialCollectionKind = 'catalog',
  initialVisualFolder = null,
  initialVisualFolderMetrics = null,
  initialRatio = '',
  initialCaption = '',
  onSavedProfilePost = null,
  onUpdateWork = null,
  showToast = null,
}) {
  const now = useMemo(() => new Date(), []);
  const [origin, setOrigin] = useState(initialOrigin || 'month');
  const [activeTab, setActiveTab] = useState('fundo');
  const [worldFilter, setWorldFilter] = useState(initialDomain || 'all');
  const [model, setModel] = useState('mosaic');
  const [ratio, setRatio] = useState(() => {
    if (initialRatio === '1:1' || initialRatio === 'square') return 'square';
    if (initialRatio === 'post' || initialRatio === '4:5') return 'post';
    if (initialOrigin === 'collection' && initialVisualFolderMetrics?.aspectVariant === 'square') {
      return 'square';
    }
    return 'story';
  });
  const [palette, setPalette] = useState('paper');
  const [selectedWorkId, setSelectedWorkId] = useState(initialWorkId || '');
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());
  const [selectedCollectionKey, setSelectedCollectionKey] = useState(
    initialCollectionId ? `${initialCollectionKind}:${initialCollectionId}` : ''
  );
  const [includeReadingHours, setIncludeReadingHours] = useState(true);
  const [caption, setCaption] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [savingToProfile, setSavingToProfile] = useState(false);

  // Seleção manual de obras no modo multiobra (null = usa toda a lista resolvida da origem)
  const [manualSelectedIds, setManualSelectedIds] = useState(null);
  const [worksSearchQuery, setWorksSearchQuery] = useState('');

  // Biblioteca (livros, coleções e sessões de leitura carregados sob demanda)
  const [libraryBooks, setLibraryBooks] = useState([]);
  const [libraryCollections, setLibraryCollections] = useState([]);
  const [bookReadingSessions, setBookReadingSessions] = useState([]);

  // Fundo personalizado (Cache API / codice_image_cache_v1, nunca localStorage)
  const [customBgMeta, setCustomBgMeta] = useState(null);
  const [customBgDrawable, setCustomBgDrawable] = useState(null);
  const [veilIntensity, setVeilIntensity] = useState('medium');
  const [bgError, setBgError] = useState('');

  // Controles do Cartão Glass (v2.13.0)
  const [glassBgMode, setGlassBgMode] = useState('cover');
  const [glassBlurLevel, setGlassBlurLevel] = useState('medium');
  const [glassVeilMode, setGlassVeilMode] = useState('auto');
  const [showPublicBadge, setShowPublicBadge] = useState(true);
  const [showNoteBlock, setShowNoteBlock] = useState(true);
  const [showDatesBlock, setShowDatesBlock] = useState(true);
  const [showWhereBlock, setShowWhereBlock] = useState(true);
  const [showTagsBlock, setShowTagsBlock] = useState(true);
  const [showMotifBlock, setShowMotifBlock] = useState(true);
  const [pillStartedOverride, setPillStartedOverride] = useState('');
  const [pillFinishedOverride, setPillFinishedOverride] = useState('');
  const [pillDroppedOverride, setPillDroppedOverride] = useState(false);
  const [pillWhereOverride, setPillWhereOverride] = useState('');
  const [whereLabel, setWhereLabel] = useState('Assistido no:');
  const [selectedReactionTags, setSelectedReactionTags] = useState([]);
  const [copyingImage, setCopyingImage] = useState(false);

  // Módulos lazy de tags de sentimento e emblemas de plataforma
  const [reactionTagsMod, setReactionTagsMod] = useState(null);
  const [platformBadgesMod, setPlatformBadgesMod] = useState(null);

  const canCopyImageToClipboard = useMemo(
    () =>
      typeof ClipboardItem !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      typeof navigator.clipboard?.write === 'function',
    []
  );

  // Capas decodificadas para a página visível (origens multiobra)
  const [coverImagesMap, setCoverImagesMap] = useState(() => new Map());

  const canvasRef = useRef(null);
  const bgInputRef = useRef(null);
  const bgReleaseRef = useRef(() => {});
  const coversReleaseRef = useRef([]);
  const glassControllerRef = useRef(null);
  const glassModelModRef = useRef(null);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const backlogItems = useMemo(
    () => (Array.isArray(items) ? items : []).filter((w) => w && w.inBacklog !== false),
    [items]
  );

  const catalogById = useMemo(() => {
    const map = new Map();
    backlogItems.forEach((w) => {
      if (w?.id) map.set(w.id, w);
    });
    return map;
  }, [backlogItems]);

  // Declarado obrigatoriamente ANTES de todos os useEffect (evita TDZ)
  const resolvedWork = useMemo(
    () => catalogById.get(selectedWorkId) || backlogItems[0] || null,
    [catalogById, selectedWorkId, backlogItems]
  );

  const activeWorkDomain = useMemo(
    () => (resolvedWork ? inferDomainFromWork(resolvedWork) : worldFilter === 'all' ? 'cinema' : worldFilter),
    [resolvedWork, worldFilter]
  );

  const studioTabs = useMemo(() => resolveShareStudioTabs(origin), [origin]);

  // Carrega módulos lazy de tags de sentimento e emblemas de plataforma ao abrir
  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    Promise.all([
      import('../services/worldReactionTags.js'),
      import('../services/platformBadges.js'),
    ])
      .then(([tagsMod, badgesMod]) => {
        if (!active) return;
        setReactionTagsMod(tagsMod);
        setPlatformBadgesMod(badgesMod);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen]);

  // Garante que a aba ativa sempre exista ao trocar origem (ex.: Obras só existe fora de work)
  useEffect(() => {
    if (origin === 'work' && activeTab === 'obras') {
      setActiveTab('fundo');
    }
  }, [origin, activeTab]);

  // Reinicializa parâmetros de entrada apenas quando abre + carrega preferências globais
  useEffect(() => {
    if (!isOpen) return;
    const nextOrigin = initialOrigin || 'month';
    setOrigin(nextOrigin);
    setActiveTab('fundo');
    setWorldFilter(initialDomain || 'all');
    const cleanInitRatio =
      initialRatio === '1:1' || initialRatio === 'square'
        ? 'square'
        : initialRatio === 'post' || initialRatio === '4:5'
          ? 'post'
          : initialRatio === 'story' || initialRatio === '9:16'
            ? 'story'
            : nextOrigin === 'collection' && initialVisualFolderMetrics?.aspectVariant === 'square'
              ? 'square'
              : 'story';
    setRatio(cleanInitRatio);
    const nextWorkId = initialWorkId || backlogItems[0]?.id || '';
    setSelectedWorkId(nextWorkId);
    setSelectedCollectionKey(
      initialCollectionId ? `${initialCollectionKind || 'catalog'}:${initialCollectionId}` : ''
    );
    setPageIndex(0);
    setManualSelectedIds(
      nextOrigin === 'batch' && Array.isArray(initialSelectedIds) && initialSelectedIds.length > 0
        ? new Set(initialSelectedIds)
        : null
    );
    setWorksSearchQuery('');
    setBgError('');

    const targetWork = nextWorkId && catalogById.has(nextWorkId) ? catalogById.get(nextWorkId) : null;
    const cleanInitialCaption = String(initialCaption || '').trim();
    if (cleanInitialCaption) {
      setCaption(nextOrigin === 'work' ? cleanInitialCaption : cleanInitialCaption.slice(0, 140));
    } else if (nextOrigin === 'collection' && initialVisualFolderMetrics) {
      const done = initialVisualFolderMetrics.completed ?? 0;
      const tot = initialVisualFolderMetrics.effectiveTotal ?? initialVisualFolderMetrics.total ?? 0;
      const avg = initialVisualFolderMetrics.averageRating;
      const avgPart = avg !== null && avg !== undefined ? ` · média ${String(avg).replace('.', ',')}` : '';
      setCaption(`${done}/${tot} concluídos${avgPart}`);
    } else if (nextOrigin === 'work' && targetWork) {
      setCaption(
        String(
          targetWork.favoriteQuote ||
            targetWork.favoriteScene ||
            targetWork.notes ||
            getDefaultShareReview(targetWork) ||
            ''
        ).trim()
      );
    } else {
      setCaption('');
    }

    import('../services/shareCardModel.js')
      .then((mod) => {
        glassModelModRef.current = mod;
        const prefs = mod.loadGlassSharePrefs();
        if (nextOrigin === 'work') {
          setRatio(prefs.format);
        }
        const preferredBg =
          prefs.backgroundMode === 'backdrop' && !targetWork?.backdropUrl
            ? 'cover'
            : prefs.backgroundMode;
        setGlassBgMode(preferredBg);
        setGlassBlurLevel(prefs.blurLevel || 'medium');
        setGlassVeilMode(prefs.veilMode);
        if (targetWork) {
          const built = mod.buildShareModel(targetWork);
          setWhereLabel(built.pillDefaults.whereLabel);
          setPillStartedOverride(built.pillDefaults.startedValue || '');
          setPillFinishedOverride(built.pillDefaults.finishedValue || '');
          setPillDroppedOverride(Boolean(built.pillDefaults.dropped));
          setPillWhereOverride(built.pillDefaults.whereValue || '');
          setSelectedReactionTags((built.reactionTags || []).map((t) => t.id));
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialOrigin, initialDomain, initialWorkId, initialCollectionId, initialCollectionKind, initialCaption]);

  // Atualiza defaults da obra ao trocar de obra selecionada
  useEffect(() => {
    if (!isOpen || origin !== 'work' || !resolvedWork) return undefined;
    let cancelled = false;
    import('../services/shareCardModel.js')
      .then((mod) => {
        if (cancelled) return;
        glassModelModRef.current = mod;
        const built = mod.buildShareModel(resolvedWork);
        setWhereLabel(built.pillDefaults.whereLabel);
        setPillStartedOverride(built.pillDefaults.startedValue || '');
        setPillFinishedOverride(built.pillDefaults.finishedValue || '');
        setPillDroppedOverride(Boolean(built.pillDefaults.dropped));
        setPillWhereOverride(built.pillDefaults.whereValue || '');
        setSelectedReactionTags((built.reactionTags || []).map((t) => t.id));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, origin, resolvedWork?.id]);

  // Carrega coleções da Biblioteca, livros e sessões sob demanda
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    import('../services/bookStorage.js')
      .then(async (mod) => {
        const [books, libCols, sessions] = await Promise.all([
          mod.listBookFiles({ includeBlob: false }),
          mod.listLibraryCollections(),
          mod.listBookReadingSessions(),
        ]);
        if (cancelled) return;
        setLibraryBooks(Array.isArray(books) ? books : []);
        setLibraryCollections(Array.isArray(libCols) ? libCols : []);
        setBookReadingSessions(Array.isArray(sessions) ? sessions : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Lembra a última imagem de fundo personalizada salva localmente
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    loadCustomShareBackground()
      .then(async (saved) => {
        if (cancelled || !saved?.blob) return;
        setCustomBgMeta(saved);
        setVeilIntensity(saved.veilIntensity || 'medium');
        const decoded = await decodeBgBlob(saved.blob);
        if (cancelled) {
          decoded?.release?.();
          return;
        }
        bgReleaseRef.current?.();
        bgReleaseRef.current = decoded?.release || (() => {});
        setCustomBgDrawable(decoded?.image || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Limpa canvases, bitmaps e ObjectURLs ao fechar/desmontar
  useEffect(() => {
    if (isOpen) return undefined;
    glassControllerRef.current?.cancelAll?.();
    bgReleaseRef.current?.();
    bgReleaseRef.current = () => {};
    setCustomBgDrawable(null);
    coversReleaseRef.current.forEach((fn) => fn?.());
    coversReleaseRef.current = [];
    setCoverImagesMap(new Map());
    if (canvasRef.current) {
      canvasRef.current.width = 0;
      canvasRef.current.height = 0;
    }
    return undefined;
  }, [isOpen]);

  useEffect(() => {
    if (origin !== 'work' && origin !== 'collection' && ratio === 'square') {
      setRatio('story');
    }
  }, [origin, ratio]);

  useEffect(() => {
    return () => {
      bgReleaseRef.current?.();
      coversReleaseRef.current.forEach((fn) => fn?.());
    };
  }, []);

  const allCollectionOptions = useMemo(() => {
    const out = [];
    (Array.isArray(visualFolders) ? visualFolders : []).forEach((f) => {
      if (!f?.id || f.archived) return;
      out.push({
        key: `visual-folder:${f.id}`,
        kind: 'visual-folder',
        id: f.id,
        name: f.name || 'Pasta',
        sourceLabel: 'Pastas',
      });
    });
    (Array.isArray(collections) ? collections : []).forEach((c) => {
      if (!c?.id) return;
      out.push({
        key: `catalog:${c.id}`,
        kind: 'catalog',
        id: c.id,
        name: c.name || 'Coleção',
        sourceLabel: 'Estante',
      });
    });
    libraryCollections.forEach((c) => {
      if (!c?.id) return;
      out.push({
        key: `library:${c.id}`,
        kind: 'library',
        id: c.id,
        name: c.name || 'Coleção da Biblioteca',
        sourceLabel: 'Biblioteca',
      });
    });
    return out;
  }, [visualFolders, collections, libraryCollections]);

  useEffect(() => {
    if (origin === 'collection' && !selectedCollectionKey && allCollectionOptions.length > 0) {
      setSelectedCollectionKey(allCollectionOptions[0].key);
    }
  }, [origin, selectedCollectionKey, allCollectionOptions]);

  const yearOptions = useMemo(() => {
    const cur = now.getFullYear();
    const set = new Set([cur, cur - 1, cur - 2, cur - 3]);
    backlogItems.forEach((w) => {
      const yr = Number(
        String(w.firstCompletedAt || w.completedDate || w.createdAt || '').slice(0, 4)
      );
      if (yr >= 1990 && yr <= cur + 1) set.add(yr);
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [backlogItems, now]);

  // Base de obras candidatas para a origem multiobra (antes da seleção manual na aba Obras)
  const baseMultiOrigin = useMemo(() => {
    if (origin === 'work') {
      return { title: resolvedWork?.title || '', works: resolvedWork ? [resolvedWork] : [] };
    }

    if (origin === 'batch') {
      const filtered =
        worldFilter === 'all'
          ? backlogItems
          : backlogItems.filter((w) => inferDomainFromWork(w) === worldFilter);
      return {
        title: 'SELEÇÃO DO CATÁLOGO',
        works: filtered,
      };
    }

    if (origin === 'month') {
      const byPeriod = filterWorksByMonthYear(backlogItems, {
        year: selectedYear,
        month: selectedMonth,
        domain: worldFilter,
      });
      return {
        title: formatMonthYearTitle(selectedYear, selectedMonth),
        works: byPeriod,
      };
    }

    const [kind, colId] = String(selectedCollectionKey || '').split(':');
    if (kind === 'visual-folder' && colId) {
      const targetFolder =
        (initialVisualFolder && String(initialVisualFolder.id) === colId
          ? initialVisualFolder
          : (Array.isArray(visualFolders) ? visualFolders : []).find(
              (f) => String(f.id) === colId
            )) || null;
      const orderedWorks = targetFolder
        ? (Array.isArray(targetFolder.orderedWorkIds) ? targetFolder.orderedWorkIds : [])
            .map((wid) => catalogById.get(String(wid)))
            .filter(Boolean)
        : [];
      return {
        title: targetFolder?.name || 'PASTA',
        works: orderedWorks,
      };
    }

    if (kind === 'library' && colId) {
      const libCol = libraryCollections.find((c) => c.id === colId);
      const bookIds = new Set(Array.isArray(libCol?.bookIds) ? libCol.bookIds : []);
      const mapped = libraryBooks
        .filter((b) => bookIds.has(b.id))
        .map((b) => mapLibraryBookToShareWork(b, catalogById))
        .filter(Boolean);
      return {
        title: libCol?.name || 'COLEÇÃO DA BIBLIOTECA',
        works: mapped,
      };
    }

    const catCol = (Array.isArray(collections) ? collections : []).find((c) => c.id === colId);
    const worksInCatCol = catCol
      ? backlogItems.filter((w) => Array.isArray(w.collectionIds) && w.collectionIds.includes(catCol.id))
      : [];
    return {
      title: catCol?.name || 'COLEÇÃO',
      works: worksInCatCol,
    };
  }, [
    origin,
    resolvedWork,
    backlogItems,
    worldFilter,
    selectedYear,
    selectedMonth,
    selectedCollectionKey,
    libraryBooks,
    libraryCollections,
    catalogById,
    collections,
    visualFolders,
    initialVisualFolder,
  ]);

  const multiOriginResolution = useMemo(() => {
    if (origin === 'work') return baseMultiOrigin;
    return {
      title: baseMultiOrigin.title,
      works: applyManualWorkSelection(baseMultiOrigin.works, manualSelectedIds),
    };
  }, [origin, baseMultiOrigin, manualSelectedIds]);

  const pages = useMemo(
    () =>
      origin === 'work'
        ? [{ pageIndex: 0, totalPages: 1, pageLabel: '', items: resolvedWork ? [resolvedWork] : [] }]
        : paginateShareWorks(multiOriginResolution.works, {
            model,
            ratio,
            onlyTop12: false,
          }),
    [origin, resolvedWork, multiOriginResolution.works, model, ratio]
  );

  const safePageIndex = Math.max(0, Math.min(pages.length - 1, pageIndex));
  const currentPage = pages[safePageIndex] || pages[0];
  const isEmpty = !currentPage || currentPage.items.length === 0;

  useEffect(() => {
    setPageIndex(0);
  }, [origin, worldFilter, model, ratio, selectedMonth, selectedYear, selectedCollectionKey, manualSelectedIds]);

  const readingHoursInfo = useMemo(() => {
    if (origin !== 'month' || !includeReadingHours) return null;
    if (worldFilter !== 'reading' && worldFilter !== 'all') return null;
    const hasBooks = multiOriginResolution.works.some(
      (w) => inferDomainFromWork(w) === 'reading'
    );
    if (!hasBooks && worldFilter !== 'reading') return null;
    const prefs = loadReaderPreferences();
    return computeShareMonthReadingHours({
      sessions: bookReadingSessions,
      year: selectedYear,
      month: selectedMonth,
      prefs,
    });
  }, [
    origin,
    includeReadingHours,
    worldFilter,
    multiOriginResolution.works,
    bookReadingSessions,
    selectedYear,
    selectedMonth,
  ]);

  const customBgRenderConfig = useMemo(() => {
    if (palette !== 'custom' || !customBgDrawable) return null;
    const veil = resolveCustomBackgroundVeilAndText(
      customBgMeta?.avgLuminance ?? 0.2,
      veilIntensity
    );
    return {
      image: customBgDrawable,
      veilColor: veil.veilColor,
      inkMode: veil.inkMode,
      contrastRatio: veil.contrastRatio,
    };
  }, [palette, customBgDrawable, customBgMeta?.avgLuminance, veilIntensity]);

  // Carrega capas da página atual UMA POR VEZ para origens multiobra
  const pageWorkIdsKey = (currentPage?.items || []).map((w) => w.id).join('|');
  useEffect(() => {
    if (!isOpen || origin === 'work' || !currentPage || currentPage.items.length === 0) {
      return undefined;
    }
    let cancelled = false;
    const localReleases = [];

    (async () => {
      const nextMap = new Map();
      for (const work of currentPage.items) {
        if (cancelled) break;
        const res = await resolveWorkShareCoverImage(work, {
          maxWidth: 380,
          maxHeight: 570,
        });
        if (cancelled) {
          res.release?.();
          break;
        }
        if (res.image) {
          nextMap.set(work.id, res.image);
          if (typeof res.release === 'function') localReleases.push(res.release);
        }
      }

      if (cancelled) {
        localReleases.forEach((fn) => fn());
        return;
      }

      coversReleaseRef.current.forEach((fn) => fn?.());
      coversReleaseRef.current = localReleases;
      setCoverImagesMap(nextMap);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, origin, pageWorkIdsKey]);

  const renderPageToCanvas = useCallback(
    (targetCanvas, pageObj, coverMap) => {
      if (!targetCanvas || !pageObj || pageObj.items.length === 0) return;
      if (origin === 'work') {
        const w = pageObj.items[0];
        renderWorkShareCardToCanvas(targetCanvas, w, {
          ratio,
          palette,
          reviewText: caption,
          coverImage: coverMap?.get?.(w.id) || null,
          customBackground: customBgRenderConfig,
        });
        return;
      }

      renderCollectionShareCardToCanvas(targetCanvas, {
        works: pageObj.items,
        allWorksForStats: multiOriginResolution.works,
        title: multiOriginResolution.title,
        domain: worldFilter,
        ratio,
        palette,
        model,
        caption,
        pageLabel: pageObj.pageLabel,
        readingHours: readingHoursInfo,
        coverImagesById: coverMap,
        customBackground: customBgRenderConfig,
      });
    },
    [
      origin,
      ratio,
      palette,
      caption,
      customBgRenderConfig,
      multiOriginResolution.works,
      multiOriginResolution.title,
      worldFilter,
      model,
      readingHoursInfo,
    ]
  );

  // Persiste escolhas globais de formato / fundo / desfoque / véu do Cartão Glass
  const persistGlassPrefs = useCallback((nextFormat, nextBg, nextVeil, nextBlur) => {
    const save = (mod) =>
      mod.saveGlassSharePrefs({
        format: nextFormat,
        backgroundMode: nextBg,
        veilMode: nextVeil,
        blurLevel: nextBlur,
      });
    if (glassModelModRef.current) {
      save(glassModelModRef.current);
      return;
    }
    import('../services/shareCardModel.js')
      .then((mod) => {
        glassModelModRef.current = mod;
        save(mod);
      })
      .catch(() => {});
  }, []);

  // Preview ao vivo (Obra -> Cartão Glass 0.5x com debounce 150ms; Multiobra -> Share Studio clássico)
  useEffect(() => {
    if (!isOpen || !canvasRef.current || isEmpty) return undefined;
    if (origin !== 'work') {
      renderPageToCanvas(canvasRef.current, currentPage, coverImagesMap);
      return undefined;
    }

    let disposed = false;
    const targetCanvas = canvasRef.current;
    const targetWork = resolvedWork;
    const timer = setTimeout(() => {
      Promise.all([
        import('../services/shareCardGlassRenderer.js'),
        import('../services/shareCardModel.js'),
      ])
        .then(async ([rendererMod, modelMod]) => {
          if (disposed || !targetWork || !targetCanvas) return;
          glassModelModRef.current = modelMod;
          if (!glassControllerRef.current) {
            glassControllerRef.current = rendererMod.createGlassRenderController();
          }
          const shareModel = modelMod.buildShareModel(targetWork, null, {
            showPublicBadge,
            showNote: showNoteBlock,
            showDates: showDatesBlock,
            showWhere: showWhereBlock,
            showTags: showTagsBlock,
            showMotif: showMotifBlock,
            noteOverride: caption,
            startedOverride: pillStartedOverride,
            finishedOverride: pillFinishedOverride,
            droppedOverride: pillDroppedOverride,
            whereOverride: pillWhereOverride,
            reactionTagsOverride: selectedReactionTags,
          });
          await rendererMod.renderGlassCardPipeline({
            canvas: targetCanvas,
            work: targetWork,
            model: shareModel,
            format: ratio,
            mode: 'preview',
            backgroundMode: glassBgMode,
            customBackgroundImage: customBgDrawable,
            customBackgroundBlob: customBgMeta?.blob || null,
            veilMode: glassVeilMode,
            blurLevel: glassBlurLevel,
            renderController: glassControllerRef.current,
          });
        })
        .catch(() => {});
    }, GLASS_PREVIEW_DEBOUNCE_MS);

    return () => {
      disposed = true;
      clearTimeout(timer);
      glassControllerRef.current?.cancelAll?.();
    };
  }, [
    isOpen,
    isEmpty,
    origin,
    resolvedWork,
    ratio,
    glassBgMode,
    glassBlurLevel,
    glassVeilMode,
    showPublicBadge,
    showNoteBlock,
    showDatesBlock,
    showWhereBlock,
    showTagsBlock,
    showMotifBlock,
    caption,
    pillStartedOverride,
    pillFinishedOverride,
    pillDroppedOverride,
    pillWhereOverride,
    selectedReactionTags,
    customBgDrawable,
    customBgMeta,
    currentPage,
    coverImagesMap,
    renderPageToCanvas,
  ]);

  const handleBackgroundFileSelected = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setBgError('');
    try {
      const processed = await processCustomBackgroundFile(file);
      await saveCustomShareBackground({
        ...processed,
        veilIntensity,
      });
      const decoded = await decodeBgBlob(processed.blob);
      if (!isOpenRef.current) {
        decoded?.release?.();
        return;
      }
      bgReleaseRef.current?.();
      bgReleaseRef.current = decoded?.release || (() => {});
      setCustomBgMeta({ ...processed, veilIntensity });
      setCustomBgDrawable(decoded?.image || null);
      if (origin === 'work') {
        setGlassBgMode('custom');
        persistGlassPrefs(ratio, 'custom', glassVeilMode, glassBlurLevel);
      } else {
        setPalette('custom');
      }
      hapticSuccess();
    } catch (err) {
      setBgError(err?.message || 'Não foi possível aplicar a imagem de fundo.');
    }
  };

  const handleRemoveBackground = async () => {
    await removeCustomShareBackground();
    bgReleaseRef.current?.();
    bgReleaseRef.current = () => {};
    setCustomBgMeta(null);
    setCustomBgDrawable(null);
    setBgError('');
    if (palette === 'custom') setPalette('paper');
    if (glassBgMode === 'custom') {
      setGlassBgMode('cover');
      persistGlassPrefs(ratio, 'cover', glassVeilMode, glassBlurLevel);
    }
    hapticTap();
  };

  const handleChangeVeil = (nextVeil) => {
    hapticTap();
    setVeilIntensity(nextVeil);
    if (customBgMeta?.blob) {
      saveCustomShareBackground({
        ...customBgMeta,
        veilIntensity: nextVeil,
      }).catch(() => {});
    }
  };

  const handleToggleReactionTag = (tagId) => {
    if (!reactionTagsMod) return;
    hapticTap();
    const next = reactionTagsMod.toggleReactionTag(selectedReactionTags, tagId, activeWorkDomain);
    setSelectedReactionTags(next);
    if (!showTagsBlock && next.length > 0) {
      setShowTagsBlock(true);
    }
    if (resolvedWork?.id && typeof onUpdateWork === 'function') {
      onUpdateWork(resolvedWork.id, { reactionTags: next });
    }
  };

  const renderAllPagesToPngEntries = async () => {
    if (isEmpty) return [];

    if (origin === 'work' && resolvedWork) {
      const [rendererMod, modelMod] = await Promise.all([
        import('../services/shareCardGlassRenderer.js'),
        import('../services/shareCardModel.js'),
      ]);
      const shareModel = modelMod.buildShareModel(resolvedWork, null, {
        showPublicBadge,
        showNote: showNoteBlock,
        showDates: showDatesBlock,
        showWhere: showWhereBlock,
        showTags: showTagsBlock,
        showMotif: showMotifBlock,
        noteOverride: caption,
        startedOverride: pillStartedOverride,
        finishedOverride: pillFinishedOverride,
        droppedOverride: pillDroppedOverride,
        whereOverride: pillWhereOverride,
        reactionTagsOverride: selectedReactionTags,
      });
      const exportRes = await rendererMod.renderGlassCardPipeline({
        work: resolvedWork,
        model: shareModel,
        format: ratio,
        mode: 'export',
        backgroundMode: glassBgMode,
        customBackgroundImage: customBgDrawable,
        customBackgroundBlob: customBgMeta?.blob || null,
        veilMode: glassVeilMode,
        blurLevel: glassBlurLevel,
      });
      if (!exportRes?.blob) return [];
      return [{ blob: exportRes.blob, filename: buildShareCardFilename(resolvedWork, ratio) }];
    }

    const results = [];
    const offscreen = document.createElement('canvas');

    try {
      for (let i = 0; i < pages.length; i += 1) {
        const p = pages[i];
        let mapForPage = coverImagesMap;
        const tempReleases = [];

        if (i !== safePageIndex) {
          mapForPage = new Map();
          for (const w of p.items) {
            const res = await resolveWorkShareCoverImage(w, {
              maxWidth: 380,
              maxHeight: 570,
            });
            if (res.image) {
              mapForPage.set(w.id, res.image);
              if (typeof res.release === 'function') tempReleases.push(res.release);
            }
          }
        }

        renderPageToCanvas(offscreen, p, mapForPage);
        const blob = await exportShareCardPngBlob(offscreen, {
          onTaintedFallbackRender: () => {
            renderPageToCanvas(offscreen, p, new Map());
          },
        });
        tempReleases.forEach((fn) => fn());

        if (blob) {
          const filename = buildCollectionShareFilename(
            multiOriginResolution.title,
            ratio,
            p.pageIndex,
            p.totalPages
          );
          results.push({ blob, filename });
        }
      }
    } finally {
      offscreen.width = 0;
      offscreen.height = 0;
    }

    return results;
  };

  const handleShare = async () => {
    if (isEmpty || exporting) return;
    setExporting(true);
    try {
      const entries = await renderAllPagesToPngEntries();
      if (entries.length === 0) {
        hapticWarning();
        showToast?.({ message: 'Não foi possível gerar os cartões PNG.', type: 'error' });
        return;
      }
      const res = await shareOrDownloadPngFiles(entries, {
        title: `${multiOriginResolution.title || 'OmniPrism'} · OmniPrism`,
      });
      if (res.mode === 'shared') {
        hapticSuccess();
      } else if (res.mode === 'downloaded') {
        hapticSuccess();
        showToast?.({
          message:
            res.count > 1
              ? `${res.count} cartões PNG baixados.`
              : 'Cartão PNG baixado.',
          type: 'success',
        });
      }
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadAll = async () => {
    if (isEmpty || exporting) return;
    setExporting(true);
    try {
      const entries = await renderAllPagesToPngEntries();
      if (entries.length === 0) {
        hapticWarning();
        showToast?.({ message: 'Não foi possível gerar a imagem PNG.', type: 'error' });
        return;
      }
      await shareOrDownloadPngFiles(entries, {
        navigatorImpl: { share: null },
      });
      hapticSuccess();
      const meta =
        origin === 'work'
          ? WORK_RATIO_META[ratio] || WORK_RATIO_META.story
          : SHARE_CARD_RATIOS[ratio] || SHARE_CARD_RATIOS.story;
      showToast?.({
        message:
          entries.length > 1
            ? `${entries.length} cartões salvos em PNG.`
            : `Cartão salvo em PNG (${meta.width}×${meta.height}).`,
        type: 'success',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleCopyImage = async () => {
    if (!canCopyImageToClipboard || isEmpty || exporting || copyingImage) return;
    setCopyingImage(true);
    try {
      const entries = await renderAllPagesToPngEntries();
      const firstBlob = entries[0]?.blob;
      if (!firstBlob) {
        hapticWarning();
        showToast?.({ message: 'Não foi possível gerar a imagem para copiar.', type: 'error' });
        return;
      }
      const clipItem = new ClipboardItem({ 'image/png': firstBlob });
      await navigator.clipboard.write([clipItem]);
      hapticSuccess();
      showToast?.({ message: 'Imagem copiada para a área de transferência.', type: 'success' });
    } catch {
      hapticWarning();
      showToast?.({ message: 'O navegador não permitiu copiar a imagem.', type: 'error' });
    } finally {
      setCopyingImage(false);
    }
  };

  const handleSaveToProfile = async () => {
    if (isEmpty || savingToProfile || exporting) return;
    setSavingToProfile(true);
    try {
      const entries = await renderAllPagesToPngEntries();
      if (entries.length === 0) {
        hapticWarning();
        showToast?.({ message: 'Não foi possível gerar o cartão para o Perfil.', type: 'error' });
        return;
      }
      const postsMod = await import('../services/profilePostsStorage.js');
      const created = await postsMod.createProfilePost({
        media: entries.slice(0, 10).map((e) => e.blob),
        caption: caption.trim() || multiOriginResolution.title,
        workId: origin === 'work' ? resolvedWork?.id || null : null,
      });
      onSavedProfilePost?.(created);
      hapticSuccess();
      showToast?.({
        message: 'Cartão salvo como publicação no seu Perfil.',
        type: 'success',
      });
      onClose?.();
    } catch (err) {
      hapticWarning();
      showToast?.({
        message: err?.message || 'Não foi possível salvar o cartão no Perfil.',
        type: 'error',
      });
    } finally {
      setSavingToProfile(false);
    }
  };

  const ratioMeta =
    origin === 'work'
      ? WORK_RATIO_META[ratio] || WORK_RATIO_META.story
      : SHARE_CARD_RATIOS[ratio] || SHARE_CARD_RATIOS.story;
  const charCount = countShareReviewChars(caption);
  const showReadingHoursToggle =
    origin === 'month' && (worldFilter === 'reading' || worldFilter === 'all');
  const hasBackdropArtwork = Boolean(resolvedWork?.backdropUrl);

  const platformPresets = useMemo(
    () => (platformBadgesMod ? platformBadgesMod.getWorldPlatformPresets(activeWorkDomain) : []),
    [platformBadgesMod, activeWorkDomain]
  );

  const groupedReactionTags = useMemo(
    () => (reactionTagsMod ? reactionTagsMod.getGroupedWorldReactionTags(activeWorkDomain) : []),
    [reactionTagsMod, activeWorkDomain]
  );

  const filteredCandidateWorks = useMemo(
    () => filterShareStudioWorks(baseMultiOrigin.works, worksSearchQuery),
    [baseMultiOrigin.works, worksSearchQuery]
  );

  const selectedIdLookup = useMemo(() => {
    if (manualSelectedIds === null) {
      return new Set(baseMultiOrigin.works.map((w) => w.id));
    }
    return manualSelectedIds;
  }, [manualSelectedIds, baseMultiOrigin.works]);

  const bgSourceOptions = useMemo(() => {
    const opts = [{ id: 'cover', label: 'Capa da obra' }];
    if (hasBackdropArtwork) {
      opts.push({ id: 'backdrop', label: 'Arte larga' });
    }
    opts.push({ id: 'custom', label: 'Foto da galeria' });
    opts.push({ id: 'gradient', label: 'Cor do mundo' });
    return opts;
  }, [hasBackdropArtwork]);

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Estúdio de Compartilhamento"
      subtitle={
        origin === 'work' && resolvedWork
          ? resolvedWork.title
          : `${multiOriginResolution.works.length} obra${multiOriginResolution.works.length === 1 ? '' : 's'}`
      }
      maxWidth="max-w-3xl"
    >
      <div
        data-testid="share-studio-ios-root"
        className="flex flex-col gap-4 pb-2"
      >
        {/* Seletor discreto de origem */}
        <NativeSegmentedControl
          ariaLabel="Modo do cartão"
          options={ORIGIN_OPTIONS}
          value={origin}
          onChange={(nextOrigin) => {
            setOrigin(nextOrigin);
            if (nextOrigin !== 'work') {
              setManualSelectedIds(null);
            }
          }}
        />

        {/* Metade superior: Preview protagonista sobre palco escuro neutro, sem caixas duplicadas */}
        <div
          data-testid="share-studio-preview-stage"
          className="flex flex-col items-center gap-3"
        >
          <div className="flex w-full items-center justify-center rounded-[20px] bg-neutral-950 px-3 py-4">
            {isEmpty ? (
              <div className="w-full max-w-sm">
                <NativeEmptyState
                  title="Nenhuma obra selecionada"
                  description={
                    origin === 'month'
                      ? 'Não há obras concluídas nesse mês e mundo.'
                      : 'Selecione ao menos uma obra na aba Obras para montar o cartão.'
                  }
                />
              </div>
            ) : (
              <canvas
                ref={canvasRef}
                data-testid="share-studio-preview-canvas"
                aria-label={`Prévia do cartão: ${multiOriginResolution.title || 'Coleção'}`}
                className="max-h-[420px] w-auto max-w-full rounded-[16px] shadow-lg"
                style={{ aspectRatio: ratioMeta.aspectCss }}
              />
            )}
          </div>

          {/* Paginação discreta quando multi-página */}
          {!isEmpty && pages.length > 1 && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={safePageIndex <= 0}
                onClick={() => {
                  hapticTap();
                  setPageIndex((i) => Math.max(0, i - 1));
                }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line bg-card text-ink disabled:opacity-40"
                aria-label="Página anterior"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
              </button>
              <span className="text-xs font-medium text-muted tabular-nums">
                {safePageIndex + 1} / {pages.length}
              </span>
              <button
                type="button"
                disabled={safePageIndex >= pages.length - 1}
                onClick={() => {
                  hapticTap();
                  setPageIndex((i) => Math.min(pages.length - 1, i + 1));
                }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line bg-card text-ink disabled:opacity-40"
                aria-label="Próxima página"
              >
                <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          )}

          {/* Seletor segmentado minimalista Story · Post · 1:1 logo abaixo do preview */}
          <div className="w-full max-w-xs">
            <NativeSegmentedControl
              ariaLabel="Proporção do cartão"
              options={
                origin === 'work' || origin === 'collection'
                  ? WORK_RATIO_OPTIONS
                  : RATIO_OPTIONS
              }
              value={ratio}
              onChange={(nextRatio) => {
                setRatio(nextRatio);
                if (origin === 'work') {
                  persistGlassPrefs(nextRatio, glassBgMode, glassVeilMode, glassBlurLevel);
                }
              }}
            />
          </div>
        </div>

        {/* Input de imagem oculto compartilhado */}
        <input
          ref={bgInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={handleBackgroundFileSelected}
        />

        {/* Abas compactas estilo iOS: Fundo · Cartão · Tags · (Obras) */}
        <NativeSegmentedControl
          ariaLabel="Controles do estúdio"
          options={studioTabs}
          value={activeTab}
          onChange={setActiveTab}
        />

        {/* ABA 1: FUNDO */}
        {activeTab === 'fundo' && (
          <div data-testid="share-studio-tab-fundo" className="space-y-4">
            {origin === 'work' ? (
              <>
                <NativeGroupedList header="Fundo do cartão">
                  <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
                    {bgSourceOptions.map((opt) => {
                      const active = glassBgMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            hapticTap();
                            if (opt.id === 'custom' && !customBgDrawable) {
                              bgInputRef.current?.click();
                              return;
                            }
                            setGlassBgMode(opt.id);
                            persistGlassPrefs(ratio, opt.id, glassVeilMode, glassBlurLevel);
                          }}
                          className={`flex min-h-[44px] items-center justify-center rounded-[10px] border px-2.5 text-xs font-medium transition-colors ${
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
                  {(glassBgMode === 'custom' || customBgDrawable) && (
                    <NativeRow
                      icon={ImagePlus}
                      title={customBgDrawable ? 'Foto da galeria aplicada' : 'Escolher foto da galeria'}
                      detail={
                        customBgMeta?.width
                          ? `${customBgMeta.width}×${customBgMeta.height} px`
                          : 'JPEG, PNG ou WebP'
                      }
                      action={
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              hapticTap();
                              bgInputRef.current?.click();
                            }}
                            className="inline-flex min-h-[44px] items-center rounded-[10px] px-3 text-xs font-semibold text-accent"
                          >
                            {customBgDrawable ? 'Trocar' : 'Escolher'}
                          </button>
                          {customBgDrawable && (
                            <button
                              type="button"
                              onClick={handleRemoveBackground}
                              aria-label="Remover foto da galeria"
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-rose-500"
                            >
                              <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      }
                    />
                  )}
                </NativeGroupedList>

                <div className="space-y-2">
                  <span className="block px-1 text-xs font-semibold uppercase tracking-wider text-muted">
                    Desfoque
                  </span>
                  <NativeSegmentedControl
                    ariaLabel="Intensidade de desfoque"
                    options={GLASS_BLUR_OPTIONS}
                    value={glassBlurLevel}
                    onChange={(nextBlur) => {
                      setGlassBlurLevel(nextBlur);
                      persistGlassPrefs(ratio, glassBgMode, glassVeilMode, nextBlur);
                    }}
                  />
                </div>

                <div className="space-y-2">
                  <span className="block px-1 text-xs font-semibold uppercase tracking-wider text-muted">
                    Vidro
                  </span>
                  <NativeSegmentedControl
                    ariaLabel="Estilo do vidro"
                    options={GLASS_VEIL_OPTIONS}
                    value={glassVeilMode}
                    onChange={(nextVeil) => {
                      setGlassVeilMode(nextVeil);
                      persistGlassPrefs(ratio, glassBgMode, nextVeil, glassBlurLevel);
                    }}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <span className="block px-1 text-xs font-semibold uppercase tracking-wider text-muted">
                    Layout multiobra
                  </span>
                  <NativeSegmentedControl
                    ariaLabel="Layout do cartão multiobra"
                    options={SHARE_STUDIO_MODELS.map((m) => ({ value: m.id, label: m.label }))}
                    value={model}
                    onChange={setModel}
                  />
                </div>

                <NativeGroupedList header="Estilo visual">
                  <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
                    {SHARE_CARD_PALETTES.map((p) => {
                      const active = palette === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            hapticTap();
                            if (p.id === 'custom' && !customBgDrawable) {
                              bgInputRef.current?.click();
                              return;
                            }
                            setPalette(p.id);
                          }}
                          className={`flex min-h-[44px] items-center justify-center rounded-[10px] border px-2.5 text-xs font-medium transition-colors ${
                            active
                              ? 'border-accent bg-accent/15 text-ink'
                              : 'border-line bg-app text-muted hover:text-ink'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                  {palette === 'custom' && (
                    <NativeRow
                      icon={ImagePlus}
                      title={customBgDrawable ? 'Foto personalizada ativa' : 'Escolher foto'}
                      action={
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => bgInputRef.current?.click()}
                            className="inline-flex min-h-[44px] items-center px-3 text-xs font-semibold text-accent"
                          >
                            Trocar
                          </button>
                          {customBgDrawable && (
                            <button
                              type="button"
                              onClick={handleRemoveBackground}
                              aria-label="Remover foto"
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-rose-500"
                            >
                              <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      }
                    />
                  )}
                </NativeGroupedList>

                {palette === 'custom' && customBgDrawable && (
                  <div className="space-y-2">
                    <span className="block px-1 text-xs font-semibold uppercase tracking-wider text-muted">
                      Contraste sobre a foto
                    </span>
                    <NativeSegmentedControl
                      ariaLabel="Intensidade do véu"
                      options={SHARE_BG_VEIL_OPTIONS.map((v) => ({ value: v.id, label: v.label }))}
                      value={veilIntensity}
                      onChange={handleChangeVeil}
                    />
                  </div>
                )}
              </>
            )}

            {bgError && <p className="px-2 text-xs text-rose-500">{bgError}</p>}
          </div>
        )}

        {/* ABA 2: CARTÃO */}
        {activeTab === 'cartao' && (
          <div data-testid="share-studio-tab-cartao" className="space-y-4">
            {origin === 'work' ? (
              <>
                <NativeGroupedList header="Blocos do cartão">
                  <NativeRow
                    title="Nota pública"
                    detail="IMDb, TMDB, Metacritic, IGDB ou AniList"
                    action={
                      <IosToggleSwitch
                        checked={showPublicBadge}
                        onChange={setShowPublicBadge}
                        ariaLabel="Exibir nota pública"
                        testId="share-switch-public-badge"
                      />
                    }
                  />
                  <NativeRow
                    title="Observação"
                    detail="Seu comentário ou citação pessoal"
                    action={
                      <IosToggleSwitch
                        checked={showNoteBlock}
                        onChange={setShowNoteBlock}
                        ariaLabel="Exibir observação"
                        testId="share-switch-note"
                      />
                    }
                  />
                  <NativeRow
                    title="Datas (Comecei / Terminei / Desisti)"
                    detail={pillDroppedOverride ? 'Marcado como Desisti' : 'Datas de início e conclusão'}
                    action={
                      <IosToggleSwitch
                        checked={showDatesBlock}
                        onChange={setShowDatesBlock}
                        ariaLabel="Exibir datas e status"
                        testId="share-switch-dates"
                      />
                    }
                  />
                  <NativeRow
                    title="Onde consumi"
                    detail={whereLabel.replace(':', '')}
                    action={
                      <IosToggleSwitch
                        checked={showWhereBlock}
                        onChange={setShowWhereBlock}
                        ariaLabel="Exibir onde consumiu"
                        testId="share-switch-where"
                      />
                    }
                  />
                  <NativeRow
                    title="Tags de sentimento"
                    detail={`${selectedReactionTags.length}/3 selecionadas`}
                    action={
                      <IosToggleSwitch
                        checked={showTagsBlock}
                        onChange={setShowTagsBlock}
                        ariaLabel="Exibir tags de sentimento"
                        testId="share-switch-tags"
                      />
                    }
                  />
                  <NativeRow
                    title="Assinatura do mundo"
                    detail="Motivo decorativo e marca OmniPrism"
                    action={
                      <IosToggleSwitch
                        checked={showMotifBlock}
                        onChange={setShowMotifBlock}
                        ariaLabel="Exibir assinatura do mundo"
                        testId="share-switch-motif"
                      />
                    }
                  />
                </NativeGroupedList>

                {/* Chips rápidos de plataformas com emblema colorido + campo livre */}
                {showWhereBlock && (
                  <NativeGroupedList header={whereLabel.replace(':', '')}>
                    <div className="space-y-3 p-3.5">
                      {platformPresets.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {platformPresets.map((preset) => {
                            const isSelected =
                              pillWhereOverride.trim().toLowerCase() === preset.value.toLowerCase();
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                data-testid={`share-platform-chip-${preset.id}`}
                                aria-pressed={isSelected}
                                onClick={() => {
                                  hapticTap();
                                  setPillWhereOverride(isSelected ? '' : preset.value);
                                }}
                                className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                                  isSelected
                                    ? 'border-accent bg-accent/15 text-ink'
                                    : 'border-line bg-app text-muted hover:text-ink'
                                }`}
                              >
                                <PlatformSquircleDot badge={preset.badge} />
                                <span>{preset.value}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <input
                        type="text"
                        value={pillWhereOverride}
                        onChange={(e) => setPillWhereOverride(e.target.value.slice(0, 48))}
                        placeholder="Outro local ou plataforma (só para o cartão)"
                        aria-label="Local ou plataforma personalizada"
                        className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                      />
                    </div>
                  </NativeGroupedList>
                )}

                {/* Datas rápidas (Comecei / Terminei / Desisti) somente para o cartão */}
                {showDatesBlock && (
                  <NativeGroupedList header="Datas no cartão">
                    <NativeRow
                      title="Marcar como Desisti"
                      detail="Oculta a data de conclusão e exibe o selo Desisti"
                      action={
                        <IosToggleSwitch
                          checked={pillDroppedOverride}
                          onChange={setPillDroppedOverride}
                          ariaLabel="Marcar como Desisti no cartão"
                          testId="share-switch-dropped"
                        />
                      }
                    />
                    <div className="grid grid-cols-1 gap-2.5 p-3.5 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-medium text-muted">
                          Comecei
                        </span>
                        <input
                          type="text"
                          value={pillStartedOverride}
                          onChange={(e) => setPillStartedOverride(e.target.value.slice(0, 16))}
                          placeholder="DD/MM/AAAA"
                          className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink tabular-nums placeholder:text-muted focus:border-accent focus:outline-none"
                        />
                      </label>
                      {!pillDroppedOverride && (
                        <label className="block">
                          <span className="mb-1 block text-[11px] font-medium text-muted">
                            Terminei
                          </span>
                          <input
                            type="text"
                            value={pillFinishedOverride}
                            onChange={(e) => setPillFinishedOverride(e.target.value.slice(0, 16))}
                            placeholder="DD/MM/AAAA"
                            className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink tabular-nums placeholder:text-muted focus:border-accent focus:outline-none"
                          />
                        </label>
                      )}
                    </div>
                  </NativeGroupedList>
                )}

                {/* Observação */}
                {showNoteBlock && (
                  <NativeGroupedList header="Observação">
                    <div className="space-y-1.5 p-3.5">
                      <textarea
                        rows={3}
                        value={caption}
                        onChange={(e) => setCaption(e.target.value.slice(0, 800))}
                        placeholder="Escreva uma impressão rápida sobre esta obra..."
                        aria-label="Texto da observação no cartão"
                        className="w-full resize-none rounded-[10px] border border-line bg-app p-3 text-xs leading-relaxed text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                      />
                      <div className="flex justify-end">
                        <span className="text-[11px] text-muted tabular-nums">
                          {charCount} caracteres
                        </span>
                      </div>
                    </div>
                  </NativeGroupedList>
                )}

                {backlogItems.length > 1 && (
                  <NativeGroupedList header="Trocar obra">
                    <div className="p-3">
                      <select
                        value={resolvedWork?.id || ''}
                        aria-label="Selecionar obra"
                        onChange={(e) => {
                          setSelectedWorkId(e.target.value);
                          const chosen = catalogById.get(e.target.value);
                          if (chosen) {
                            setCaption(getDefaultShareReview(chosen));
                          }
                        }}
                        className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        {backlogItems.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </NativeGroupedList>
                )}
              </>
            ) : (
              <>
                <NativeGroupedList header="Origem e recorte">
                  {origin !== 'collection' && (
                    <div className="flex flex-wrap gap-1.5 p-3">
                      {WORLD_OPTIONS.map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => {
                            hapticTap();
                            setWorldFilter(w.id);
                            setManualSelectedIds(null);
                          }}
                          className={`inline-flex min-h-[44px] items-center rounded-full border px-3 text-xs font-medium ${
                            worldFilter === w.id
                              ? 'border-accent bg-accent/15 text-ink'
                              : 'border-line bg-app text-muted hover:text-ink'
                          }`}
                        >
                          {w.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {origin === 'month' && (
                    <div className="grid grid-cols-2 gap-2.5 p-3">
                      <select
                        aria-label="Mês"
                        value={selectedMonth}
                        onChange={(e) => {
                          setSelectedMonth(Number(e.target.value));
                          setManualSelectedIds(null);
                        }}
                        className="min-h-[44px] rounded-[10px] border border-line bg-app px-3 text-xs text-ink"
                      >
                        {MONTH_SELECT_OPTIONS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Ano"
                        value={selectedYear}
                        onChange={(e) => {
                          setSelectedYear(Number(e.target.value));
                          setManualSelectedIds(null);
                        }}
                        className="min-h-[44px] rounded-[10px] border border-line bg-app px-3 text-xs text-ink tabular-nums"
                      >
                        {yearOptions.map((yr) => (
                          <option key={yr} value={yr}>
                            {yr}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {origin === 'collection' && (
                    <div className="p-3">
                      <select
                        aria-label="Coleção"
                        value={selectedCollectionKey}
                        onChange={(e) => {
                          setSelectedCollectionKey(e.target.value);
                          setManualSelectedIds(null);
                        }}
                        className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink"
                      >
                        {allCollectionOptions.length === 0 ? (
                          <option value="">Nenhuma coleção encontrada</option>
                        ) : (
                          allCollectionOptions.map((opt) => (
                            <option key={opt.key} value={opt.key}>
                              {opt.name} · {opt.sourceLabel}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                  )}

                  {showReadingHoursToggle && (
                    <NativeRow
                      title="Incluir horas lidas no mês"
                      detail="Soma automática das sessões de leitura"
                      action={
                        <IosToggleSwitch
                          checked={includeReadingHours}
                          onChange={setIncludeReadingHours}
                          ariaLabel="Incluir horas lidas no mês"
                          testId="share-switch-reading-hours"
                        />
                      }
                    />
                  )}
                </NativeGroupedList>

                <NativeGroupedList header="Legenda do cartão">
                  <div className="space-y-1.5 p-3.5">
                    <textarea
                      rows={2}
                      value={caption}
                      onChange={(e) =>
                        setCaption(clampShareReviewText(e.target.value, SHARE_CARD_MAX_REVIEW_CHARS))
                      }
                      placeholder="Legenda curta opcional..."
                      className="w-full resize-none rounded-[10px] border border-line bg-app p-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <span className="text-[11px] text-muted tabular-nums">
                        {charCount}/{SHARE_CARD_MAX_REVIEW_CHARS}
                      </span>
                    </div>
                  </div>
                </NativeGroupedList>
              </>
            )}
          </div>
        )}

        {/* ABA 3: TAGS (10 tags do mundo ativo agrupadas por tom, máx 3) */}
        {activeTab === 'tags' && (
          <div data-testid="share-studio-tab-tags" className="space-y-3">
            {origin !== 'work' ? (
              <NativeEmptyState
                title="Tags de sentimento por obra"
                description="Selecione o modo Obra no topo para marcar até 3 tags de sentimento no Cartão Glass."
              />
            ) : (
              <>
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-medium text-muted">
                    Escolha até 3 tags que resumem sua experiência
                  </span>
                  <span className="text-xs font-semibold text-ink tabular-nums">
                    {selectedReactionTags.length}/3
                  </span>
                </div>

                {groupedReactionTags.map((group) => (
                  <NativeGroupedList key={group.tone} header={group.label}>
                    <div className="flex flex-wrap gap-2 p-3.5">
                      {group.tags.map((tag) => {
                        const isSelected = selectedReactionTags.includes(tag.id);
                        const isDisabled = !isSelected && selectedReactionTags.length >= 3;
                        const activeStyle =
                          tag.tone === 'positive'
                            ? 'border-emerald-500/60 bg-emerald-500/15 text-ink'
                            : tag.tone === 'negative'
                              ? 'border-rose-500/60 bg-rose-500/15 text-ink'
                              : 'border-accent/60 bg-accent/15 text-ink';
                        return (
                          <button
                            key={tag.id}
                            type="button"
                            disabled={isDisabled}
                            aria-pressed={isSelected}
                            data-testid={`share-reaction-tag-${tag.id}`}
                            onClick={() => handleToggleReactionTag(tag.id)}
                            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors disabled:opacity-40 ${
                              isSelected
                                ? activeStyle
                                : 'border-line bg-app text-muted hover:text-ink'
                            }`}
                          >
                            {isSelected && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />}
                            <span>{tag.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </NativeGroupedList>
                ))}
              </>
            )}
          </div>
        )}

        {/* ABA 4: OBRAS (visível nos modos Seleção / Mês / Coleção) */}
        {activeTab === 'obras' && origin !== 'work' && (
          <div data-testid="share-studio-tab-obras" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  strokeWidth={1.75}
                />
                <input
                  type="search"
                  value={worksSearchQuery}
                  onChange={(e) => setWorksSearchQuery(e.target.value)}
                  placeholder="Buscar obra por título ou criador..."
                  aria-label="Buscar obras para o cartão"
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-app pl-9 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                />
              </div>
              <span className="text-xs font-medium text-muted tabular-nums">
                {multiOriginResolution.works.length}/{baseMultiOrigin.works.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="share-obras-top6-btn"
                onClick={() => {
                  hapticTap();
                  setManualSelectedIds(selectTopNWorks(baseMultiOrigin.works, 6));
                }}
                className="inline-flex min-h-[44px] items-center rounded-full border border-line bg-card px-3.5 text-xs font-medium text-ink hover:border-accent"
              >
                Top 6
              </button>
              <button
                type="button"
                data-testid="share-obras-top12-btn"
                onClick={() => {
                  hapticTap();
                  setManualSelectedIds(selectTopNWorks(baseMultiOrigin.works, 12));
                }}
                className="inline-flex min-h-[44px] items-center rounded-full border border-line bg-card px-3.5 text-xs font-medium text-ink hover:border-accent"
              >
                Top 12
              </button>
              <button
                type="button"
                data-testid="share-obras-clear-btn"
                onClick={() => {
                  hapticTap();
                  setManualSelectedIds(new Set());
                }}
                className="inline-flex min-h-[44px] items-center rounded-full border border-line bg-card px-3.5 text-xs font-medium text-muted hover:text-ink"
              >
                Limpar
              </button>
              {manualSelectedIds !== null && (
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setManualSelectedIds(null);
                  }}
                  className="inline-flex min-h-[44px] items-center rounded-full px-3 text-xs font-semibold text-accent"
                >
                  Selecionar todas
                </button>
              )}
            </div>

            {filteredCandidateWorks.length === 0 ? (
              <NativeEmptyState
                title="Nenhuma obra encontrada"
                description="Ajuste a busca ou o filtro de mundo/mês."
              />
            ) : (
              <div className="max-h-72 overflow-y-auto">
                <NativeGroupedList ariaLabel="Lista de obras para incluir no cartão">
                  {filteredCandidateWorks.map((w) => {
                    const checked = selectedIdLookup.has(w.id);
                    const thumbSrc = w.coverDataUrl || w.coverUrl || '';
                    return (
                      <button
                        key={w.id}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        data-testid={`share-obra-item-${w.id}`}
                        onClick={() => {
                          hapticTap();
                          setManualSelectedIds((prev) =>
                            toggleWorkIdInSelection(prev, w.id, baseMultiOrigin.works)
                          );
                        }}
                        className="flex min-h-[56px] w-full items-center gap-3 px-3.5 py-2 text-left transition-colors hover:bg-app/60"
                      >
                        <div className="flex h-11 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[6px] border border-line bg-app text-[10px] font-bold text-muted">
                          {thumbSrc ? (
                            <img
                              src={thumbSrc}
                              alt=""
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span>{String(w.title || 'OP').slice(0, 2).toUpperCase()}</span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-ink">{w.title}</div>
                          <div className="truncate text-[11px] text-muted tabular-nums">
                            {[w.releaseYear, w.director || w.author || w.studio || w.artist || w.creator]
                              .filter(Boolean)
                              .join(' · ') || 'Obra do catálogo'}
                          </div>
                        </div>
                        <span
                          aria-hidden="true"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors"
                          style={{
                            backgroundColor: checked ? 'var(--native-accent)' : 'transparent',
                            borderColor: checked ? 'var(--native-accent)' : 'var(--native-separator)',
                            color: '#ffffff',
                          }}
                        >
                          {checked && <Check className="h-3.5 w-3.5" strokeWidth={2.5} />}
                        </span>
                      </button>
                    );
                  })}
                </NativeGroupedList>
              </div>
            )}
          </div>
        )}

        {/* Rodapé fixo estilo iOS */}
        <div className="sticky bottom-0 z-10 -mx-1 space-y-2 border-t border-line bg-card/95 px-1 pt-3 backdrop-blur-md">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="share-studio-download-btn"
              disabled={isEmpty || exporting || savingToProfile}
              onClick={handleDownloadAll}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] border border-line bg-app px-3 text-xs font-semibold text-ink transition-colors hover:border-accent disabled:opacity-45"
            >
              <Download className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{exporting ? 'Gerando...' : 'Salvar imagem'}</span>
            </button>

            <button
              type="button"
              data-testid="share-studio-share-btn"
              disabled={isEmpty || exporting || savingToProfile}
              onClick={handleShare}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] px-3 text-xs font-semibold text-white transition-opacity disabled:opacity-45"
              style={{ backgroundColor: 'var(--native-accent)' }}
            >
              <Share2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{exporting ? 'Preparando...' : 'Compartilhar'}</span>
            </button>
          </div>

          <div className={`grid gap-2 ${canCopyImageToClipboard ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {canCopyImageToClipboard && (
              <button
                type="button"
                data-testid="share-studio-copy-btn"
                disabled={isEmpty || exporting || savingToProfile || copyingImage}
                onClick={handleCopyImage}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] border border-line bg-card px-3 text-xs font-medium text-ink hover:border-accent disabled:opacity-45"
              >
                <Copy className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
                <span>{copyingImage ? 'Copiando...' : 'Copiar imagem'}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="share-studio-save-profile-btn"
              disabled={isEmpty || exporting || savingToProfile}
              onClick={handleSaveToProfile}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] border border-line bg-card px-3 text-xs font-medium text-ink hover:border-accent disabled:opacity-45"
            >
              <BookmarkPlus className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
              <span>{savingToProfile ? 'Publicando...' : 'Publicar no Perfil'}</span>
            </button>
          </div>
        </div>
      </div>
    </NativeSheet>
  );
}

async function decodeBgBlob(blob) {
  if (!blob) return null;
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return {
        image: bitmap,
        release: () => {
          try {
            bitmap.close?.();
          } catch {
            // Já fechado
          }
        },
      };
    } catch {
      // Fallback para Image via ObjectURL
    }
  }
  if (
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = url;
    });
    return img ? { image: img, release: () => {} } : null;
  } finally {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Já revogada
    }
  }
}

export default ShareStudioModal;
