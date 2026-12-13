import {
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ImagePlus,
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
  MOSAIC_MAX_PER_PAGE,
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
  SHARE_BG_RECOMMENDATIONS,
  SHARE_BG_VEIL_OPTIONS,
} from '../lib/shareBackground.js';
import {
  buildShareCardFilename,
  clampShareReviewText,
  countShareReviewChars,
  exportShareCardPngBlob,
  getDefaultShareReview,
  renderWorkShareCardToCanvas,
  resolveShareCardColors,
  resolveWorkShareCoverImage,
  SHARE_CARD_MAX_REVIEW_CHARS,
  SHARE_CARD_PALETTES,
  SHARE_CARD_RATIOS,
} from '../lib/workShareCard.js';
import { NativeEmptyState } from './native/NativeEmptyState.jsx';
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
  { value: 'story', label: 'Story (1080×1920)' },
  { value: 'post', label: 'Post (1080×1350)' },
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

const GLASS_BG_OPTIONS = Object.freeze([
  { id: 'backdrop', label: 'Arte da obra' },
  { id: 'cover', label: 'Capa desfocada' },
  { id: 'custom', label: 'Minha imagem' },
  { id: 'gradient', label: 'Cor do mundo' },
]);

const GLASS_VEIL_OPTIONS = Object.freeze([
  { value: 'auto', label: 'Automático' },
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
  initialOrigin = 'month',
  initialDomain = 'all',
  initialWorkId = null,
  initialSelectedIds = [],
  initialCollectionId = '',
  initialCollectionKind = 'catalog',
  initialCaption = '',
  onSavedProfilePost = null,
  showToast = null,
}) {
  const now = useMemo(() => new Date(), []);
  const [origin, setOrigin] = useState(initialOrigin || 'month');
  const [worldFilter, setWorldFilter] = useState(initialDomain || 'all');
  const [model, setModel] = useState('mosaic');
  const [ratio, setRatio] = useState('story');
  const [palette, setPalette] = useState('paper');
  const [selectedWorkId, setSelectedWorkId] = useState(initialWorkId || '');
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());
  const [selectedCollectionKey, setSelectedCollectionKey] = useState(
    initialCollectionId ? `${initialCollectionKind}:${initialCollectionId}` : ''
  );
  const [onlyTop12, setOnlyTop12] = useState(false);
  const [includeReadingHours, setIncludeReadingHours] = useState(true);
  const [caption, setCaption] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [savingToProfile, setSavingToProfile] = useState(false);

  // Biblioteca (livros, coleções e sessões de leitura carregados sob demanda)
  const [libraryBooks, setLibraryBooks] = useState([]);
  const [libraryCollections, setLibraryCollections] = useState([]);
  const [bookReadingSessions, setBookReadingSessions] = useState([]);

  // Fundo personalizado (Cache API / codice_image_cache_v1, nunca localStorage)
  const [customBgMeta, setCustomBgMeta] = useState(null);
  const [customBgDrawable, setCustomBgDrawable] = useState(null);
  const [veilIntensity, setVeilIntensity] = useState('medium');
  const [bgError, setBgError] = useState('');

  // Controles do Cartão Glass (Obra — Parte 2)
  const [glassBgMode, setGlassBgMode] = useState('backdrop');
  const [glassVeilMode, setGlassVeilMode] = useState('auto');
  const [showPublicBadge, setShowPublicBadge] = useState(true);
  const [showNoteBlock, setShowNoteBlock] = useState(true);
  const [showPillsBlock, setShowPillsBlock] = useState(true);
  const [showMotifBlock, setShowMotifBlock] = useState(true);
  const [pillWhenOverride, setPillWhenOverride] = useState('');
  const [pillWhereOverride, setPillWhereOverride] = useState('');
  const [pillMetaLabels, setPillMetaLabels] = useState({
    whenLabel: 'Visto em:',
    whereLabel: 'Assistido no:',
  });
  const [copyingImage, setCopyingImage] = useState(false);

  const canCopyImageToClipboard = useMemo(
    () =>
      typeof ClipboardItem !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      typeof navigator.clipboard?.write === 'function',
    []
  );

  // Capas decodificadas para a página visível (uma por vez, liberadas no unmount)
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

  const resolvedWork = useMemo(
    () => catalogById.get(selectedWorkId) || backlogItems[0] || null,
    [catalogById, selectedWorkId, backlogItems]
  );

  // Reinicializa parâmetros de entrada apenas quando abre + lembra preferências globais (formato/fundo/véu)
  useEffect(() => {
    if (!isOpen) return;
    const nextOrigin = initialOrigin || 'month';
    setOrigin(nextOrigin);
    setWorldFilter(initialDomain || 'all');
    const nextWorkId = initialWorkId || backlogItems[0]?.id || '';
    setSelectedWorkId(nextWorkId);
    setSelectedCollectionKey(
      initialCollectionId ? `${initialCollectionKind || 'catalog'}:${initialCollectionId}` : ''
    );
    setPageIndex(0);
    setOnlyTop12(false);
    setBgError('');

    const targetWork = nextWorkId && catalogById.has(nextWorkId) ? catalogById.get(nextWorkId) : null;
    const cleanInitialCaption = String(initialCaption || '').trim();
    if (cleanInitialCaption) {
      setCaption(nextOrigin === 'work' ? cleanInitialCaption : cleanInitialCaption.slice(0, 140));
    } else if (nextOrigin === 'work' && targetWork) {
      setCaption(
        String(
          targetWork.favoriteScene ||
            targetWork.notes ||
            getDefaultShareReview(targetWork) ||
            ''
        ).trim()
      );
    } else {
      setCaption('');
    }

    // Carrega preferências globais de formato/fundo/véu + defaults das pílulas da obra atual
    import('../services/shareCardModel.js')
      .then((mod) => {
        glassModelModRef.current = mod;
        const prefs = mod.loadGlassSharePrefs();
        if (nextOrigin === 'work') {
          setRatio(prefs.format);
        }
        setGlassBgMode(prefs.backgroundMode);
        setGlassVeilMode(prefs.veilMode);
        if (targetWork) {
          const built = mod.buildShareModel(targetWork);
          setPillMetaLabels({
            whenLabel: built.pillDefaults.whenLabel,
            whereLabel: built.pillDefaults.whereLabel,
          });
          setPillWhenOverride(built.pillDefaults.whenValue);
          setPillWhereOverride(built.pillDefaults.whereValue);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialOrigin, initialDomain, initialWorkId, initialCollectionId, initialCollectionKind, initialCaption]);

  // Atualiza defaults das pílulas ao trocar de obra (somente estado local do cartão, nunca grava na obra)
  useEffect(() => {
    if (!isOpen || origin !== 'work' || !resolvedWork) return undefined;
    let cancelled = false;
    import('../services/shareCardModel.js')
      .then((mod) => {
        if (cancelled) return;
        glassModelModRef.current = mod;
        const built = mod.buildShareModel(resolvedWork);
        setPillMetaLabels({
          whenLabel: built.pillDefaults.whenLabel,
          whereLabel: built.pillDefaults.whereLabel,
        });
        setPillWhenOverride(built.pillDefaults.whenValue);
        setPillWhereOverride(built.pillDefaults.whereValue);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, origin, resolvedWork?.id]);

  // Carrega coleções da Biblioteca, livros e sessões de leitura da Fase 2 sob demanda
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
    if (origin !== 'work' && ratio === 'square') {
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
  }, [collections, libraryCollections]);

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

  // Resolve a lista de obras para origens multi-obra (Seleção, Mês/Ano, Coleção)
  const multiOriginResolution = useMemo(() => {
    if (origin === 'work') {
      return { title: resolvedWork?.title || '', works: resolvedWork ? [resolvedWork] : [] };
    }

    if (origin === 'batch') {
      const idSet = new Set(Array.isArray(initialSelectedIds) ? initialSelectedIds : []);
      const base =
        idSet.size > 0
          ? backlogItems.filter((w) => idSet.has(w.id))
          : backlogItems;
      const filtered =
        worldFilter === 'all'
          ? base
          : base.filter((w) => inferDomainFromWork(w) === worldFilter);
      return { title: 'SELEÇÃO EDITORIAL', works: filtered };
    }

    if (origin === 'month') {
      const filtered = filterWorksByMonthYear(backlogItems, {
        year: selectedYear,
        month: selectedMonth,
        domain: worldFilter,
        books: libraryBooks,
      });
      return {
        title: formatMonthYearTitle(selectedYear, selectedMonth),
        works: filtered,
      };
    }

    // Coleção (Estante ou Biblioteca)
    const [kind, colId] = String(selectedCollectionKey || '').split(':');
    if (kind === 'library' && colId) {
      const libCol = libraryCollections.find((c) => c.id === colId);
      const bookIdSet = new Set(Array.isArray(libCol?.bookIds) ? libCol.bookIds : []);
      const mapped = libraryBooks
        .filter((b) => bookIdSet.has(b.id))
        .map((b) => mapLibraryBookToShareWork(b, catalogById))
        .filter(Boolean);
      const filtered =
        worldFilter === 'all' || worldFilter === 'reading' ? mapped : [];
      return {
        title: String(libCol?.name || 'COLEÇÃO DA BIBLIOTECA').toUpperCase(),
        works: filtered,
      };
    }

    const catCol = (Array.isArray(collections) ? collections : []).find((c) => c.id === colId);
    const matching = catCol
      ? backlogItems.filter(
          (w) =>
            (Array.isArray(w.collectionIds) && w.collectionIds.includes(catCol.id)) ||
            (Array.isArray(catCol.workOrder) && catCol.workOrder.includes(w.id))
        )
      : [];
    const filtered =
      worldFilter === 'all'
        ? matching
        : matching.filter((w) => inferDomainFromWork(w) === worldFilter);
    return {
      title: String(catCol?.name || 'COLEÇÃO').toUpperCase(),
      works: filtered,
    };
  }, [
    origin,
    resolvedWork,
    initialSelectedIds,
    backlogItems,
    worldFilter,
    selectedYear,
    selectedMonth,
    libraryBooks,
    selectedCollectionKey,
    libraryCollections,
    catalogById,
    collections,
  ]);

  const pages = useMemo(
    () =>
      origin === 'work'
        ? [{ pageIndex: 0, totalPages: 1, pageLabel: '', items: resolvedWork ? [resolvedWork] : [] }]
        : paginateShareWorks(multiOriginResolution.works, {
            model,
            ratio,
            onlyTop12,
          }),
    [origin, resolvedWork, multiOriginResolution.works, model, ratio, onlyTop12]
  );

  const safePageIndex = Math.max(0, Math.min(pages.length - 1, pageIndex));
  const currentPage = pages[safePageIndex] || pages[0];
  const isEmpty = !currentPage || currentPage.items.length === 0;

  useEffect(() => {
    setPageIndex(0);
  }, [origin, worldFilter, model, ratio, onlyTop12, selectedMonth, selectedYear, selectedCollectionKey]);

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

  // Carrega capas da página atual UMA POR VEZ para origens multiobra (obra única usa pipeline Glass sem taint)
  const pageWorkIdsKey = (currentPage?.items || []).map((w) => w.id).join('|');
  useEffect(() => {
    if (!isOpen || origin === 'work' || !currentPage || currentPage.items.length === 0) {
      return undefined;
    }
    let cancelled = false;
    const localReleases = [];

    (async () => {
      const nextMap = new Map();
      const targetMaxW = 380;
      const targetMaxH = 570;

      for (const work of currentPage.items) {
        if (cancelled) break;
        const res = await resolveWorkShareCoverImage(work, {
          maxWidth: targetMaxW,
          maxHeight: targetMaxH,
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

  // Persiste escolhas globais de formato / fundo / véu do Cartão Glass (nunca por obra)
  const persistGlassPrefs = useCallback((nextFormat, nextBg, nextVeil) => {
    const save = (mod) =>
      mod.saveGlassSharePrefs({
        format: nextFormat,
        backgroundMode: nextBg,
        veilMode: nextVeil,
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

  // Preview ao vivo (Obra -> Cartão Glass em baixa resolução 0.5 com debounce 150ms e cancelamento; Multiobra -> Share Studio clássico)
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
            showPills: showPillsBlock,
            showMotif: showMotifBlock,
            noteOverride: caption,
            whenOverride: pillWhenOverride,
            whereOverride: pillWhereOverride,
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
    glassVeilMode,
    showPublicBadge,
    showNoteBlock,
    showPillsBlock,
    showMotifBlock,
    caption,
    pillWhenOverride,
    pillWhereOverride,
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
        persistGlassPrefs(ratio, 'custom', glassVeilMode);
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
      setGlassBgMode('backdrop');
      persistGlassPrefs(ratio, 'backdrop', glassVeilMode);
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
        showPills: showPillsBlock,
        showMotif: showMotifBlock,
        noteOverride: caption,
        whenOverride: pillWhenOverride,
        whereOverride: pillWhereOverride,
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
          const filename =
            origin === 'work'
              ? buildShareCardFilename(p.items[0], ratio)
              : buildCollectionShareFilename(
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
      const meta = origin === 'work' ? WORK_RATIO_META[ratio] || WORK_RATIO_META.story : SHARE_CARD_RATIOS[ratio] || SHARE_CARD_RATIOS.story;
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
  const previewThemeDomain =
    origin === 'work'
      ? inferDomainFromWork(resolvedWork || {})
      : worldFilter === 'all'
        ? 'cinema'
        : worldFilter;

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Share Studio"
      cancelLabel="Fechar"
      ariaLabel="Share Studio editorial OmniPrism"
    >
      <div data-testid="share-studio-modal" className="space-y-4">
        {/* 1. Origem do conteúdo */}
        <NativeSegmentedControl
          ariaLabel="Origem do cartão"
          options={ORIGIN_OPTIONS}
          value={origin}
          onChange={(val) => {
            hapticTap();
            setOrigin(val);
          }}
        />

        {/* 2. Controles contextuais da origem */}
        {origin === 'work' ? (
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Obra</span>
            <select
              value={resolvedWork?.id || ''}
              onChange={(e) => {
                setSelectedWorkId(e.target.value);
                const next = catalogById.get(e.target.value);
                if (next) setCaption(getDefaultShareReview(next));
              }}
              className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
            >
              {backlogItems.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="space-y-2.5">
            {/* Filtro de Mundo */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por mundo">
              {WORLD_OPTIONS.map((w) => {
                const active = worldFilter === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      hapticTap();
                      setWorldFilter(w.id);
                    }}
                    className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-line bg-card text-muted hover:text-ink'
                    }`}
                  >
                    {w.label}
                  </button>
                );
              })}
            </div>

            {origin === 'month' && (
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="Selecionar mês"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="min-h-[44px] rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                >
                  {MONTH_SELECT_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Selecionar ano"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="min-h-[44px] rounded-[10px] border border-line bg-app px-3 text-xs font-medium tabular-nums text-ink focus:border-accent focus:outline-none"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {origin === 'collection' && (
              <select
                aria-label="Escolher coleção"
                value={selectedCollectionKey}
                onChange={(e) => setSelectedCollectionKey(e.target.value)}
                className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
              >
                {allCollectionOptions.length === 0 ? (
                  <option value="">Nenhuma coleção criada</option>
                ) : (
                  allCollectionOptions.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.name} ({c.sourceLabel})
                    </option>
                  ))
                )}
              </select>
            )}

            {/* Modelo A (Mosaico) vs Modelo B (Lista) */}
            <NativeSegmentedControl
              ariaLabel="Escolher modelo do cartão"
              options={SHARE_STUDIO_MODELS.map((m) => ({ value: m.id, label: m.label }))}
              value={model}
              onChange={(val) => {
                hapticTap();
                setModel(val);
              }}
            />

            {showReadingHoursToggle && (
              <label className="flex min-h-[44px] items-center justify-between gap-3 rounded-[10px] border border-line bg-card px-3 py-2 text-xs text-ink">
                <span>Incluir horas lidas (Livros)</span>
                <input
                  type="checkbox"
                  checked={includeReadingHours}
                  onChange={(e) => setIncludeReadingHours(e.target.checked)}
                  className="h-5 w-5 accent-accent"
                />
              </label>
            )}

            {multiOriginResolution.works.length > MOSAIC_MAX_PER_PAGE && (
              <label className="flex min-h-[44px] items-center justify-between gap-3 rounded-[10px] border border-line bg-card px-3 py-2 text-xs text-ink">
                <span>Somente as 12 melhores notas</span>
                <input
                  type="checkbox"
                  checked={onlyTop12}
                  onChange={(e) => setOnlyTop12(e.target.checked)}
                  className="h-5 w-5 accent-accent"
                />
              </label>
            )}
          </div>
        )}

        {/* 3. Pré-visualização ao vivo + paginação (1/2, 2/2) */}
        <div className="flex flex-col items-center gap-2 rounded-[12px] border border-line bg-app p-3">
          {isEmpty ? (
            <div data-testid="share-studio-empty" className="w-full">
              <NativeEmptyState
                icon={Share2}
                title="Nenhuma obra neste recorte"
                description="Troque o período, o mundo ou escolha uma obra individual para gerar seu cartão."
                actionLabel={
                  worldFilter !== 'all'
                    ? 'Mostrar todos os mundos'
                    : origin !== 'work' && backlogItems.length > 0
                      ? 'Escolher uma obra'
                      : undefined
                }
                onAction={
                  worldFilter !== 'all'
                    ? () => {
                        hapticTap();
                        setWorldFilter('all');
                      }
                    : origin !== 'work' && backlogItems.length > 0
                      ? () => {
                          hapticTap();
                          setOrigin('work');
                        }
                      : undefined
                }
              />
            </div>
          ) : (
            <>
              <div
                className="w-full overflow-hidden rounded-[10px] border border-line"
                style={{
                  maxWidth: ratio === 'story' ? '230px' : '270px',
                  aspectRatio: ratioMeta.aspectCss,
                }}
              >
                <canvas
                  ref={canvasRef}
                  data-testid="share-card-canvas"
                  aria-label={`Pré-visualização editorial ${multiOriginResolution.title}`}
                  className="block h-full w-full"
                />
              </div>

              <div className="flex items-center justify-center gap-3">
                {pages.length > 1 && (
                  <button
                    type="button"
                    disabled={safePageIndex === 0}
                    onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                    aria-label="Cartão anterior"
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-line bg-card text-ink disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                )}
                <span className="text-[11px] tabular-nums text-subtle">
                  {ratioMeta.width}×{ratioMeta.height} px
                  {pages.length > 1 ? ` · Cartão ${safePageIndex + 1}/${pages.length}` : ''}
                </span>
                {pages.length > 1 && (
                  <button
                    type="button"
                    disabled={safePageIndex >= pages.length - 1}
                    onClick={() => setPageIndex((p) => Math.min(pages.length - 1, p + 1))}
                    aria-label="Próximo cartão"
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-line bg-card text-ink disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* 4. Formato (Story / Post / 1:1 para Obra) */}
        <NativeSegmentedControl
          ariaLabel="Escolher formato do cartão"
          options={origin === 'work' ? WORK_RATIO_OPTIONS : RATIO_OPTIONS}
          value={ratio}
          onChange={(val) => {
            hapticTap();
            setRatio(val);
            if (origin === 'work') {
              persistGlassPrefs(val, glassBgMode, glassVeilMode);
            }
          }}
        />

        {/* 5. Controles de Fundo / Véu / Blocos (Obra = Cartão Glass; Multiobra = Paletas clássicas) */}
        {origin === 'work' ? (
          <div data-testid="share-glass-controls" className="space-y-3">
            {/* Fundo */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                Fundo
              </p>
              <div className="grid grid-cols-2 gap-2">
                {GLASS_BG_OPTIONS.map((opt) => {
                  const active = glassBgMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`share-glass-bg-${opt.id}`}
                      aria-pressed={active}
                      onClick={() => {
                        hapticTap();
                        setGlassBgMode(opt.id);
                        persistGlassPrefs(ratio, opt.id, glassVeilMode);
                      }}
                      className={`flex min-h-[44px] items-center justify-center rounded-[10px] border px-3 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-accent bg-elevated text-ink'
                          : 'border-line bg-card text-muted hover:border-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {glassBgMode === 'custom' && (
                <div
                  data-testid="share-custom-bg-panel"
                  className="space-y-2 rounded-[10px] border border-line bg-card p-3"
                >
                  <p className="text-[11px] leading-relaxed text-muted">
                    {SHARE_BG_RECOMMENDATIONS.hint}
                  </p>
                  {bgError && (
                    <p role="alert" className="text-xs text-rose-400">
                      {bgError}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="share-choose-bg-btn"
                      onClick={() => bgInputRef.current?.click()}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-accent/40 bg-accent/10 px-3 text-xs font-semibold text-accent hover:bg-accent/20"
                    >
                      <ImagePlus className="h-4 w-4" strokeWidth={1.75} />
                      <span>{customBgDrawable ? 'Trocar imagem' : 'Escolher imagem'}</span>
                    </button>
                    {customBgDrawable && (
                      <button
                        type="button"
                        data-testid="share-remove-bg-btn"
                        onClick={handleRemoveBackground}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-muted hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                        <span>Remover</span>
                      </button>
                    )}
                    <input
                      ref={bgInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleBackgroundFileSelected}
                      className="hidden"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Véu do vidro */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                Véu do vidro
              </p>
              <NativeSegmentedControl
                ariaLabel="Escolher tom do véu de vidro"
                options={GLASS_VEIL_OPTIONS}
                value={glassVeilMode}
                onChange={(val) => {
                  hapticTap();
                  setGlassVeilMode(val);
                  persistGlassPrefs(ratio, glassBgMode, val);
                }}
              />
            </div>

            {/* Elementos visíveis no cartão */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                Elementos no cartão
              </p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  {
                    id: 'public-badge',
                    label: 'Selo público',
                    checked: showPublicBadge,
                    toggle: () => setShowPublicBadge((v) => !v),
                  },
                  {
                    id: 'note',
                    label: 'Observação',
                    checked: showNoteBlock,
                    toggle: () => setShowNoteBlock((v) => !v),
                  },
                  {
                    id: 'pills',
                    label: 'Onde e Quando',
                    checked: showPillsBlock,
                    toggle: () => setShowPillsBlock((v) => !v),
                  },
                  {
                    id: 'motif',
                    label: 'Motivo do mundo',
                    checked: showMotifBlock,
                    toggle: () => setShowMotifBlock((v) => !v),
                  },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`share-glass-toggle-${item.id}`}
                    aria-pressed={item.checked}
                    onClick={() => {
                      hapticTap();
                      item.toggle();
                    }}
                    className={`flex min-h-[44px] items-center justify-between gap-2 rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                      item.checked
                        ? 'border-accent bg-elevated text-ink'
                        : 'border-line bg-card text-muted'
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    <span
                      aria-hidden="true"
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                        item.checked ? 'bg-accent' : 'bg-line'
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>

            {/* Ajuste das 2 pílulas somente para este cartão (não altera a obra) */}
            {showPillsBlock && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-muted">
                    {pillMetaLabels.whenLabel}
                  </span>
                  <input
                    type="text"
                    data-testid="share-glass-pill-when"
                    value={pillWhenOverride}
                    onChange={(e) => setPillWhenOverride(e.target.value)}
                    placeholder="Ex.: 10/12/2026"
                    className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs tabular-nums text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-muted">
                    {pillMetaLabels.whereLabel}
                  </span>
                  <input
                    type="text"
                    data-testid="share-glass-pill-where"
                    value={pillWhereOverride}
                    onChange={(e) => setPillWhereOverride(e.target.value)}
                    placeholder="Opcional"
                    className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                  />
                </label>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Paleta
            </p>
            <div className="grid grid-cols-2 gap-2">
              {SHARE_CARD_PALETTES.map((pal) => {
                const active = palette === pal.id;
                const previewColors = resolveShareCardColors(pal.id, previewThemeDomain);
                return (
                  <button
                    key={pal.id}
                    type="button"
                    data-testid={`share-card-palette-${pal.id}`}
                    aria-pressed={active}
                    onClick={() => {
                      hapticTap();
                      setPalette(pal.id);
                    }}
                    className={`flex min-h-[44px] items-center gap-2 rounded-[10px] border px-3 py-2 text-left transition-colors ${
                      active
                        ? 'border-accent bg-elevated text-ink'
                        : 'border-line bg-card text-muted hover:border-muted hover:text-ink'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 rounded-full border"
                      style={{
                        backgroundColor: previewColors.bg,
                        borderColor: previewColors.accent,
                      }}
                    />
                    <span className="truncate text-xs font-semibold">{pal.label}</span>
                  </button>
                );
              })}
            </div>

            {palette === 'custom' && (
              <div
                data-testid="share-custom-bg-panel"
                className="space-y-2.5 rounded-[10px] border border-line bg-card p-3"
              >
                <p className="text-[11px] leading-relaxed text-muted">
                  {SHARE_BG_RECOMMENDATIONS.hint}
                </p>

                {bgError && (
                  <p role="alert" className="text-xs text-rose-400">
                    {bgError}
                  </p>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="share-choose-bg-btn"
                    onClick={() => bgInputRef.current?.click()}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-accent/40 bg-accent/10 px-3 text-xs font-semibold text-accent hover:bg-accent/20"
                  >
                    <ImagePlus className="h-4 w-4" strokeWidth={1.75} />
                    <span>{customBgDrawable ? 'Trocar imagem' : 'Escolher imagem'}</span>
                  </button>

                  {customBgDrawable && (
                    <button
                      type="button"
                      data-testid="share-remove-bg-btn"
                      onClick={handleRemoveBackground}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-muted hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                      <span>Remover fundo</span>
                    </button>
                  )}

                  <input
                    ref={bgInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleBackgroundFileSelected}
                    className="hidden"
                  />
                </div>

                {customBgDrawable && (
                  <div className="space-y-1">
                    <span className="block text-[11px] font-medium text-muted">
                      Intensidade do véu
                    </span>
                    <NativeSegmentedControl
                      ariaLabel="Intensidade do véu sobre o fundo"
                      options={SHARE_BG_VEIL_OPTIONS.map((v) => ({
                        value: v.id,
                        label: v.label,
                      }))}
                      value={veilIntensity}
                      onChange={handleChangeVeil}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 6. Observação (Obra) ou Legenda opcional (Multiobra até 140 chars) */}
        {(origin !== 'work' || showNoteBlock) && (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="share-studio-caption"
                className="text-xs font-semibold uppercase tracking-wider text-muted"
              >
                {origin === 'work' ? 'Observação (somente no cartão)' : 'Legenda (opcional)'}
              </label>
              {origin !== 'work' && (
                <span
                  data-testid="share-card-char-counter"
                  className="text-xs font-semibold tabular-nums text-subtle"
                >
                  {charCount}/{SHARE_CARD_MAX_REVIEW_CHARS}
                </span>
              )}
            </div>
            <textarea
              id="share-studio-caption"
              data-testid="share-card-review-textarea"
              rows={origin === 'work' ? 3 : 2}
              value={caption}
              maxLength={origin === 'work' ? 600 : SHARE_CARD_MAX_REVIEW_CHARS}
              onChange={(e) =>
                setCaption(
                  origin === 'work'
                    ? e.target.value
                    : clampShareReviewText(e.target.value, SHARE_CARD_MAX_REVIEW_CHARS)
                )
              }
              placeholder={
                origin === 'work'
                  ? 'Escreva uma observação para este cartão (vazia oculta o bloco)...'
                  : 'Escreva uma frase curta para o cartão...'
              }
              className="w-full rounded-[10px] border border-line bg-app px-3 py-2 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
          </div>
        )}

        {/* 7. Ações: Compartilhar, Salvar PNG, Copiar imagem (quando suportado) e Salvar no Perfil */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="share-card-native-share-btn"
              disabled={isEmpty || exporting || savingToProfile}
              onClick={handleShare}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              <Share2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{exporting ? 'Gerando...' : 'Compartilhar'}</span>
            </button>

            <button
              type="button"
              data-testid="share-card-download-png-btn"
              disabled={isEmpty || exporting || savingToProfile}
              onClick={handleDownloadAll}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] border border-line bg-card px-4 text-xs font-semibold text-ink hover:border-accent disabled:opacity-45"
            >
              <Download className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
              <span>{pages.length > 1 ? `Salvar PNG (${pages.length})` : 'Salvar PNG'}</span>
            </button>
          </div>

          {canCopyImageToClipboard && origin === 'work' && (
            <button
              type="button"
              data-testid="share-card-copy-image-btn"
              disabled={isEmpty || exporting || savingToProfile || copyingImage}
              onClick={handleCopyImage}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-card px-4 text-xs font-semibold text-ink hover:border-accent disabled:opacity-45"
            >
              <Copy className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
              <span>{copyingImage ? 'Copiando imagem...' : 'Copiar imagem'}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="share-studio-save-profile-btn"
            disabled={isEmpty || exporting || savingToProfile}
            onClick={handleSaveToProfile}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-card px-4 text-xs font-semibold text-ink hover:border-accent disabled:opacity-45"
          >
            <BookmarkPlus className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
            <span>{savingToProfile ? 'Salvando no Perfil...' : 'Salvar no Perfil'}</span>
          </button>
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
