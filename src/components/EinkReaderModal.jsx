import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Highlighter,
  List,
  Lock,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../context/ToastContext.jsx';
import {
  exportBookClippingsFormat,
  exportBookHighlightsToMarkdown,
} from '../lib/einkSyncSeeds.js';
import { hapticSuccess, hapticTap } from '../lib/haptics.js';
import {
  EPUB_ENGINE_FOLIATE,
  EPUB_ENGINE_OMNIPRISM,
  EPUB_ENGINE_OPTIONS,
  formatHighlightEngineLabel,
  getAlternateEpubEngineId,
  getEpubEngineMeta,
  resolveEffectiveEpubEngine,
} from '../lib/readerEngineRegistry.js';
import { createReaderGestureMachine } from '../lib/readerGestures.js';
import {
  computeAlignedScrollLeft,
  computeCharOffsetFromPageIndex,
  computeColumnLayout,
  computeColumnPageCount,
  resolveAnchorPageOnResize,
  resolveMarginPxForViewport,
} from '../lib/readerLayout.js';
import {
  computeScrubPreview,
  computeScrollTopAfterPrepend,
  createJumpReturnPoint,
  createScreenWakeLockController,
  formatReaderProgressStatus,
  formatReturnChipLabel,
  isMeaningfulJump,
  resolveActiveContinuousChapter,
  resolveEffectivePageAnimation,
  resolveNextContinuousLoad,
  resolveReaderKeyboardAction,
} from '../lib/readerNavigation.js';
import {
  buildEpubEngineLocator,
  computeIdealFontSizeForWidth,
  computeReadingSpeedWpm,
  computeRemainingReadingTime,
  convertEpubLocatorBetweenEngines,
  ESTIMATED_WORDS_PER_PAGE,
  estimateCharsPerVirtualPage,
  recalculateEpubPositionFromLocator,
  resolveDisplayedPageNumbers,
} from '../lib/readerPosition.js';
import {
  createReadingSessionTracker,
  SESSION_AUTOSAVE_INTERVAL_MS,
} from '../lib/readerSessionTracker.js';
import {
  buildReaderLayoutCacheKey,
  createDebouncedHandler,
  createReaderLayoutCache,
  READER_RESIZE_DEBOUNCE_MS,
} from '../lib/readerLayoutCache.js';
import {
  computeReadingDatesPatch,
  SESSION_IDLE_TIMEOUT_MS,
} from '../lib/readingTime.js';
import {
  buildReaderThemeTokens,
  HIGHLIGHT_STYLE_OPTIONS,
  loadReaderPreferences,
  READER_FONT_FAMILIES,
  READER_FONT_SIZE_STEPS,
  READER_GESTURE_MODES,
  READER_LINE_HEIGHTS,
  READER_MARGIN_PRESETS,
  READER_PAGE_ANIMATIONS,
  READER_TEXT_ALIGNS,
  saveReaderPreferences,
} from '../lib/readerThemeTokens.js';
import { filterAndSortCbzImageEntries } from '../services/bookImporter.js';
import {
  bookStatusToCatalogStatus,
  formatHighlightsForExport,
  getBookFileById,
  listBookReadingSessions,
  mergeBookHighlights,
  saveBookReadingSession,
  updateBookFileMetadata,
} from '../services/bookStorage.js';
import { createUuid, triggerFileDownload } from '../services/codiceDatabase.js';
import {
  addWordToVocabularyList,
  buildWiktionaryFallbackUrl,
  lookupDictionaryWord,
  normalizeLookupWord,
  resolveDictionaryLanguage,
} from '../services/dictionaryService.js';
import {
  buildContinuousChapterSectionMarkup,
  buildSandboxedChapterSrcDoc,
  openEpubDocument,
  validateEpubHasReadableText,
} from '../services/epubEngine.js';
import {
  buildInteractiveTocEntries,
  createReaderBookmarkRecord,
  formatChapterProgressBarLine,
  READER_PRO_FALLBACK_WPM,
  splitSearchSnippetParts,
} from '../lib/readerProHelpers.js';
import { NativeGroupedList } from './native/NativeGroupedList.jsx';
import { NativeSegmentedControl } from './native/NativeSegmentedControl.jsx';
import { NativeSheet } from './native/NativeSheet.jsx';

const VocabularyFlashcardsSheet = lazy(() =>
  import('./VocabularyFlashcardsSheet.jsx').then((m) => ({
    default: m.VocabularyFlashcardsSheet,
  }))
);
import { NativeSkeleton } from './native/NativeSkeleton.jsx';

const THEME_OPTIONS = Object.freeze([
  { value: 'white', label: 'White' },
  { value: 'sepia', label: 'Sépia' },
  { value: 'dark', label: 'Dark' },
  { value: 'oled', label: 'OLED' },
]);

let cachedPdfWorkerUrl = null;

async function loadPdfJsForReader() {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (
    typeof window !== 'undefined' &&
    pdfjs?.GlobalWorkerOptions &&
    !pdfjs.GlobalWorkerOptions.workerSrc
  ) {
    if (!cachedPdfWorkerUrl) {
      cachedPdfWorkerUrl = new URL(
        'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
    }
    pdfjs.GlobalWorkerOptions.workerSrc = cachedPdfWorkerUrl;
  }
  return pdfjs;
}

function triggerOptionalVibrate(ms = 8) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // Nunca quebra no iOS Safari ou navegadores restritos
  }
}

function prefersReducedMotionNow() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isSingleWordSelection(rawText = '') {
  const clean = String(rawText || '').trim();
  if (!clean || clean.length > 42) return false;
  return clean.split(/\s+/).length === 1;
}

function findDomAnchorXForCharOffset(doc, flow, targetCharOffset) {
  if (!doc || !flow || typeof doc.createTreeWalker !== 'function' || typeof doc.createRange !== 'function') {
    return null;
  }
  const target = Math.max(0, Math.round(Number(targetCharOffset) || 0));
  if (target <= 0) return 0;

  try {
    const flowRect = flow.getBoundingClientRect();
    if (!flowRect || !Number.isFinite(flowRect.left)) return null;

    const filterShowText =
      typeof NodeFilter !== 'undefined' && NodeFilter.SHOW_TEXT ? NodeFilter.SHOW_TEXT : 4;
    const walker = doc.createTreeWalker(flow, filterShowText);
    let accumulated = 0;
    let node = walker.nextNode();
    let lastValidNode = null;

    while (node) {
      const text = String(node.nodeValue || '');
      const len = text.length;
      if (len > 0 && /\S/.test(text)) {
        lastValidNode = node;
        if (accumulated + len >= target) {
          const localOffset = Math.max(0, Math.min(len - 1, target - accumulated));
          const range = doc.createRange();
          range.setStart(node, localOffset);
          range.setEnd(node, Math.min(len, localOffset + 1));
          const rect = range.getBoundingClientRect();
          if (rect && (rect.width > 0 || rect.height > 0)) {
            return Math.max(0, rect.left - flowRect.left);
          }
        }
        accumulated += len;
      }
      node = walker.nextNode();
    }

    if (lastValidNode && String(lastValidNode.nodeValue || '').length > 0) {
      const len = String(lastValidNode.nodeValue).length;
      const range = doc.createRange();
      range.setStart(lastValidNode, Math.max(0, len - 1));
      range.setEnd(lastValidNode, len);
      const rect = range.getBoundingClientRect();
      if (rect && (rect.width > 0 || rect.height > 0)) {
        return Math.max(0, rect.left - flowRect.left);
      }
    }
  } catch {
    return null;
  }
  return null;
}

function findDomAnchorYForCharOffset(doc, container, targetCharOffset) {
  if (
    !doc ||
    !container ||
    typeof doc.createTreeWalker !== 'function' ||
    typeof doc.createRange !== 'function'
  ) {
    return null;
  }
  const target = Math.max(0, Math.round(Number(targetCharOffset) || 0));
  if (target <= 0) return 0;

  try {
    const containerRect = container.getBoundingClientRect();
    if (!containerRect || !Number.isFinite(containerRect.top)) return null;
    const filterShowText =
      typeof NodeFilter !== 'undefined' && NodeFilter.SHOW_TEXT ? NodeFilter.SHOW_TEXT : 4;
    const walker = doc.createTreeWalker(container, filterShowText);
    let accumulated = 0;
    let node = walker.nextNode();
    let lastValidNode = null;

    while (node) {
      const text = String(node.nodeValue || '');
      const len = text.length;
      if (len > 0 && /\S/.test(text)) {
        lastValidNode = node;
        if (accumulated + len >= target) {
          const localOffset = Math.max(0, Math.min(len - 1, target - accumulated));
          const range = doc.createRange();
          range.setStart(node, localOffset);
          range.setEnd(node, Math.min(len, localOffset + 1));
          const rect = range.getBoundingClientRect();
          if (rect && (rect.width > 0 || rect.height > 0)) {
            return Math.max(0, rect.top - containerRect.top);
          }
        }
        accumulated += len;
      }
      node = walker.nextNode();
    }

    if (lastValidNode && String(lastValidNode.nodeValue || '').length > 0) {
      const len = String(lastValidNode.nodeValue).length;
      const range = doc.createRange();
      range.setStart(lastValidNode, Math.max(0, len - 1));
      range.setEnd(lastValidNode, len);
      const rect = range.getBoundingClientRect();
      if (rect && (rect.width > 0 || rect.height > 0)) {
        return Math.max(0, rect.top - containerRect.top);
      }
    }
  } catch {
    return null;
  }
  return null;
}

function findFirstVisibleCharOffsetOnPage(doc, flow, pageIndex, pageStride) {
  if (
    !doc ||
    !flow ||
    !pageStride ||
    typeof doc.createTreeWalker !== 'function' ||
    typeof doc.createRange !== 'function'
  ) {
    return null;
  }
  if (pageIndex <= 0) return 0;

  try {
    const flowRect = flow.getBoundingClientRect();
    if (!flowRect || !Number.isFinite(flowRect.left)) return null;
    const pageStart = pageIndex * pageStride - 2;
    const pageEnd = (pageIndex + 1) * pageStride + 2;

    const filterShowText =
      typeof NodeFilter !== 'undefined' && NodeFilter.SHOW_TEXT ? NodeFilter.SHOW_TEXT : 4;
    const walker = doc.createTreeWalker(flow, filterShowText);
    let accumulated = 0;
    let node = walker.nextNode();

    while (node) {
      const text = String(node.nodeValue || '');
      const len = text.length;
      if (len > 0 && /\S/.test(text)) {
        const range = doc.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        if (rect && (rect.width > 0 || rect.height > 0)) {
          const absLeft = rect.left - flowRect.left;
          const absRight = rect.right - flowRect.left;
          if (absRight >= pageStart && absLeft < pageEnd) {
            // Se o nó começa antes desta página, busca aproximadamente o primeiro caractere visível na página
            if (absLeft < pageStart && len > 1) {
              let lo = 0;
              let hi = len - 1;
              while (lo < hi) {
                const mid = Math.floor((lo + hi) / 2);
                const r = doc.createRange();
                r.setStart(node, mid);
                r.setEnd(node, Math.min(len, mid + 1));
                const rRect = r.getBoundingClientRect();
                if (rRect && rRect.left - flowRect.left < pageStart) {
                  lo = mid + 1;
                } else {
                  hi = mid;
                }
              }
              return accumulated + lo;
            }
            return accumulated;
          }
          if (absLeft >= pageEnd) {
            break;
          }
        }
        accumulated += len;
      }
      node = walker.nextNode();
    }
  } catch {
    return null;
  }
  return null;
}

class ReaderErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: String(error?.message || 'Erro inesperado ao renderizar o leitor.'),
    };
  }

  componentDidCatch() {
    // Isola falhas do leitor sem derrubar o app nem recarregar a pagina
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Erro isolado no leitor"
          data-testid="reader-error-boundary-fallback"
          className="fixed inset-0 z-50 flex items-center justify-center bg-app p-6 text-ink"
        >
          <div className="w-full max-w-md space-y-4 rounded-[16px] border border-line bg-card p-5">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 shrink-0 text-accent" strokeWidth={1.6} />
              <h2 className="text-sm font-semibold text-ink">
                O leitor encontrou um problema neste livro
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-muted">
              O erro foi isolado para proteger seu catálogo. Você pode tentar novamente, copiar o
              diagnóstico ou voltar à Biblioteca.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, errorMessage: '' })}
                className="min-h-[44px] flex-1 rounded-[10px] bg-accent px-4 text-xs font-semibold text-accent-ink"
              >
                Tentar novamente
              </button>
              <button
                type="button"
                onClick={() => {
                  const report = `OmniPrism — Diagnóstico de erro no leitor\nData: ${new Date().toISOString()}\nErro: ${this.state.errorMessage}`;
                  navigator?.clipboard?.writeText?.(report).catch(() => {});
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-app px-3.5 text-xs font-semibold text-ink"
              >
                <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Copiar diagnóstico</span>
              </button>
              <button
                type="button"
                onClick={() => this.props.onClose?.()}
                className="min-h-[44px] rounded-[10px] border border-line bg-app px-3.5 text-xs font-medium text-muted"
              >
                Voltar
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function EinkReaderModalInner({
  bookId,
  catalogWork = null,
  onClose,
  onSyncLinkedWork = null,
  onBookUpdated = null,
  onOpenLibrarySettings = null,
  onShareExcerpt = null,
}) {
  const { showToast } = useToast();

  // Preferências persistidas globalmente no aparelho
  const [prefs, setPrefs] = useState(() => loadReaderPreferences());
  const updatePrefs = useCallback((patch) => {
    const affectsSrcDoc =
      patch &&
      (patch.readingMode !== undefined ||
        patch.theme !== undefined ||
        patch.warmth !== undefined ||
        patch.dimmer !== undefined ||
        patch.fontSize !== undefined ||
        patch.lineHeight !== undefined ||
        patch.marginPreset !== undefined ||
        patch.fontFamily !== undefined ||
        patch.textAlign !== undefined ||
        patch.hyphenation !== undefined);

    if (
      affectsSrcDoc &&
      epubDocRef.current &&
      chapterDataRef.current &&
      currentChapterIndexRef.current !== chapterDataRef.current.chapterIndex
    ) {
      const targetIdx = currentChapterIndexRef.current;
      epubDocRef.current
        .loadChapter(targetIdx)
        .then((syncedData) => {
          chapterDataRef.current = syncedData;
          setChapterData(syncedData);
          setPrefs((prev) => saveReaderPreferences({ ...prev, ...patch }));
        })
        .catch(() => {
          setPrefs((prev) => saveReaderPreferences({ ...prev, ...patch }));
        });
      return;
    }

    setPrefs((prev) => {
      const next = saveReaderPreferences({ ...prev, ...patch });
      return next;
    });
  }, []);

  const themeTokens = useMemo(
    () =>
      buildReaderThemeTokens({
        theme: prefs.theme,
        warmth: prefs.warmth,
        dimmer: prefs.dimmer,
      }),
    [prefs.theme, prefs.warmth, prefs.dimmer]
  );

  // Estado do livro e ciclo de vida
  const [book, setBook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [drmBlocked, setDrmBlocked] = useState(null); // { drmType, message }
  const [epubInspection, setEpubInspection] = useState(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [activeEpubEngine, setActiveEpubEngine] = useState(() => prefs.epubEngine || EPUB_ENGINE_OMNIPRISM);
  const [engineSource, setEngineSource] = useState('global'); // 'global' | 'book'
  const [engineWarning, setEngineWarning] = useState(null); // { kind: 'empty_chapter' | 'missing_toc', message }
  const [approximateNotice, setApproximateNotice] = useState('');
  const [currentCfi, setCurrentCfi] = useState(null);
  const pendingEngineOverrideRef = useRef(null);

  // Motores por formato
  const epubDocRef = useRef(null);
  const pdfDocRef = useRef(null);
  const cbzZipRef = useRef(null);
  const cbzPathsRef = useRef([]);
  const cbzUrlsRef = useRef(new Map());

  // Estado de navegação
  const [toc, setToc] = useState([]);
  const [currentChapterIndex, setCurrentChapterIndex] = useState(0);
  const [currentCharOffset, setCurrentCharOffset] = useState(0);
  const [chapterData, setChapterData] = useState(null);
  const [chapterPageIndex, setChapterPageIndex] = useState(0);
  const [chapterPageCount, setChapterPageCount] = useState(1);
  const [chapterCharLengths, setChapterCharLengths] = useState([]);
  const [chapterWordCounts, setChapterWordCounts] = useState([]);

  // PDF / CBZ página atual (0-based)
  const [fixedPageIndex, setFixedPageIndex] = useState(0);
  const [fixedTotalPages, setFixedTotalPages] = useState(1);
  const [pdfPageDataUrls, setPdfPageDataUrls] = useState({});
  const pdfRenderedCanvasesRef = useRef(new Map());
  const pdfTextCacheRef = useRef(new Map());
  const [cbzCurrentUrl, setCbzCurrentUrl] = useState('');

  // Dimensões do viewport de leitura
  const stageRef = useRef(null);
  const iframeRef = useRef(null);
  const [stageSize, setStageSize] = useState({ width: 390, height: 640 });

  // OpenDyslexic carregada sob demanda
  const [openDyslexicCss, setOpenDyslexicCss] = useState('');

  // HUD e folhas auxiliares
  const [hudOpen, setHudOpen] = useState(false);
  const [activeSheet, setActiveSheet] = useState(null); // null | 'appearance' | 'toc' | 'search' | 'notes'
  const [notesTab, setNotesTab] = useState('highlights'); // 'highlights' | 'bookmarks' | 'vocabulary'
  const [flashcardsOpen, setFlashcardsOpen] = useState(false);

  // Busca interna com debounce
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const searchAbortRef = useRef(null);
  const chapterLoadTokenRef = useRef(0);
  const isMountedRef = useRef(true);

  // Seleção de texto (destaque + dicionário)
  const [selectionState, setSelectionState] = useState(null); // { text, context }
  const [highlightStyle, setHighlightStyle] = useState('amber');
  const [highlightNote, setHighlightNote] = useState('');
  const [pdfQuickNoteText, setPdfQuickNoteText] = useState('');
  const [dictState, setDictState] = useState(null); // { loading, result, lang }

  // Swipe sem rebote (< 180 ms) e máquina de gestos (tap, double-tap, long-press, swipe)
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [bookmarkFeedback, setBookmarkFeedback] = useState('');
  const [jumpReturnPoint, setJumpReturnPoint] = useState(null);
  const [scrubPreviewPct, setScrubPreviewPct] = useState(null);
  const [continuousSeedNonce, setContinuousSeedNonce] = useState(0);
  const [fixedPageFading, setFixedPageFading] = useState(false);
  const bookmarkFeedbackTimerRef = useRef(null);
  const gestureMachineRef = useRef(null);
  const tapFlushTimerRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const iframeCleanupRef = useRef(null);
  const prevPageIndexRef = useRef(0);
  const realignPaginatedIframeRef = useRef(null);
  const goForwardPageRef = useRef(null);
  const goBackwardPageRef = useRef(null);
  const toggleBookmarkRef = useRef(null);
  const captureSelectionFromIframeRef = useRef(null);
  const loadedContinuousChaptersRef = useRef([]);
  const continuousLoadingRef = useRef(false);
  const continuousCfiTimerRef = useRef(null);
  const isScrubDraggingRef = useRef(false);
  const scrubOriginRef = useRef(null);
  const activeTocItemRef = useRef(null);
  const wakeLockControllerRef = useRef(null);
  const prevFixedPageRef = useRef(0);
  const stageSizeRef = useRef(stageSize);
  stageSizeRef.current = stageSize;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const themeTokensRef = useRef(themeTokens);
  themeTokensRef.current = themeTokens;
  const bookHighlightsRef = useRef(book?.highlights || []);
  bookHighlightsRef.current = book?.highlights || [];
  const bookRef = useRef(book);
  bookRef.current = book;
  const latestPositionRef = useRef(null);
  const currentCharOffsetRef = useRef(currentCharOffset);
  currentCharOffsetRef.current = currentCharOffset;
  const currentChapterIndexRef = useRef(currentChapterIndex);
  currentChapterIndexRef.current = currentChapterIndex;
  const chapterDataRef = useRef(chapterData);
  chapterDataRef.current = chapterData;
  const chapterPageIndexRef = useRef(chapterPageIndex);
  chapterPageIndexRef.current = chapterPageIndex;
  const chapterPageCountRef = useRef(chapterPageCount);
  chapterPageCountRef.current = chapterPageCount;
  const activeEpubEngineRef = useRef(activeEpubEngine);
  activeEpubEngineRef.current = activeEpubEngine;
  const reducedMotion = prefersReducedMotionNow();
  const effectivePageAnimation = resolveEffectivePageAnimation(prefs.pageAnimation, reducedMotion);

  if (!wakeLockControllerRef.current) {
    wakeLockControllerRef.current = createScreenWakeLockController();
  }

  if (!gestureMachineRef.current) {
    gestureMachineRef.current = createReaderGestureMachine({
      mode: prefs.gestureMode,
      readingMode: prefs.readingMode,
      rtl: false,
      viewportWidth: stageSize.width,
      viewportHeight: stageSize.height,
    });
  }

  // Sessões e velocidade WPM
  const [wpmInfo, setWpmInfo] = useState({ wpm: 230, isDefault: true, validSessionsCount: 0 });
  const sessionTrackerRef = useRef(null);
  const lastSavedProgressRef = useRef(0);
  const progressThrottleRef = useRef(null);
  const latestProgressPayloadRef = useRef(null);

  // Cache de layout de paginação do capítulo (chave estrita: livro, capítulo, tipografia, margens, viewport, orientação, modo)
  const layoutCacheRef = useRef(null);
  if (!layoutCacheRef.current) {
    layoutCacheRef.current = createReaderLayoutCache();
  }

  useEffect(() => {
    const cache = layoutCacheRef.current;
    return () => {
      cache?.invalidateBook?.(bookId);
    };
  }, [bookId]);

  // Mede viewport responsivo com ResizeObserver + orientationchange + visualViewport (debounce em resize)
  useEffect(() => {
    let orientationTimer = null;
    let rafId = null;

    const measureAndSync = () => {
      const rect = stageRef.current?.getBoundingClientRect();
      let nextW;
      let nextH;
      if (rect && rect.width > 100 && rect.height > 150) {
        nextW = Math.floor(rect.width);
        nextH = Math.floor(rect.height);
      } else if (typeof window !== 'undefined') {
        const vv = window.visualViewport;
        nextW = Math.max(200, Math.floor(vv?.width || window.innerWidth || 390));
        nextH = Math.max(260, Math.floor((vv?.height || window.innerHeight || 640) - 34));
      } else {
        return;
      }

      const prev = stageSizeRef.current;
      if (prev.width !== nextW || prev.height !== nextH) {
        stageSizeRef.current = { width: nextW, height: nextH };
        setStageSize({ width: nextW, height: nextH });
      }
      realignPaginatedIframeRef.current?.(nextW, nextH);
    };

    const debouncedMeasure = createDebouncedHandler(measureAndSync, READER_RESIZE_DEBOUNCE_MS);

    const scheduleOrientationResync = () => {
      debouncedMeasure.cancel();
      measureAndSync();
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          measureAndSync();
        });
      }
      if (orientationTimer) clearTimeout(orientationTimer);
      orientationTimer = setTimeout(() => {
        orientationTimer = null;
        measureAndSync();
      }, 140);
    };

    measureAndSync();

    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined' && stageRef.current) {
      resizeObserver = new ResizeObserver(() => {
        debouncedMeasure();
      });
      resizeObserver.observe(stageRef.current);
    }

    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', debouncedMeasure);
      window.addEventListener('orientationchange', scheduleOrientationResync);
      vv?.addEventListener?.('resize', debouncedMeasure);
    }

    return () => {
      debouncedMeasure.cancel();
      resizeObserver?.disconnect?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', debouncedMeasure);
        window.removeEventListener('orientationchange', scheduleOrientationResync);
        vv?.removeEventListener?.('resize', debouncedMeasure);
      }
      if (orientationTimer) clearTimeout(orientationTimer);
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, []);

  // Limpa timers de gestos, feedback, buscas, progresso, Wake Lock e listeners do iframe ao desmontar
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      chapterLoadTokenRef.current += 1;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      if (progressThrottleRef.current) {
        clearTimeout(progressThrottleRef.current);
        progressThrottleRef.current = null;
      }
      if (tapFlushTimerRef.current) clearTimeout(tapFlushTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (bookmarkFeedbackTimerRef.current) clearTimeout(bookmarkFeedbackTimerRef.current);
      if (continuousCfiTimerRef.current) clearTimeout(continuousCfiTimerRef.current);
      iframeCleanupRef.current?.();
      iframeCleanupRef.current = null;
      wakeLockControllerRef.current?.release?.().catch(() => {});
    };
  }, []);

  // Screen Wake Lock (mantém tela acesa durante a leitura com fallback silencioso)
  useEffect(() => {
    const controller = wakeLockControllerRef.current;
    if (!controller) return undefined;
    if (loading || loadError || !prefs.keepScreenAwake) {
      controller.release().catch(() => {});
      return undefined;
    }

    controller.acquire().catch(() => {});
    const onVisibility = () => {
      controller.handleVisibilityChange().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      controller.release().catch(() => {});
    };
  }, [prefs.keepScreenAwake, loading, loadError]);

  // Rola o item ativo do Sumário para o centro ao abrir a folha de TOC
  useEffect(() => {
    if (activeSheet !== 'toc') return undefined;
    const timer = setTimeout(() => {
      activeTocItemRef.current?.scrollIntoView?.({ block: 'center', behavior: 'auto' });
    }, 60);
    return () => clearTimeout(timer);
  }, [activeSheet]);

  // Transição suave de esmaecer para PDF / CBZ quando pageAnimation === 'fade'
  useEffect(() => {
    if (book?.format !== 'pdf' && book?.format !== 'cbz') return undefined;
    const prev = prevFixedPageRef.current;
    prevFixedPageRef.current = fixedPageIndex;
    if (prev === fixedPageIndex || effectivePageAnimation !== 'fade') return undefined;
    setFixedPageFading(true);
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => setFixedPageFading(false))
        : setTimeout(() => setFixedPageFading(false), 16);
    return () => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      else clearTimeout(raf);
    };
  }, [book?.format, fixedPageIndex, effectivePageAnimation]);

  // Carrega OpenDyslexic somente quando escolhida
  useEffect(() => {
    if (prefs.fontFamily !== 'opendyslexic' || openDyslexicCss) return;
    let cancelled = false;
    import('../lib/loadOpenDyslexicFont.js')
      .then((m) => m.loadOpenDyslexicFontCss())
      .then((css) => {
        if (!cancelled && css) setOpenDyslexicCss(css);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [prefs.fontFamily, openDyslexicCss]);

  // Limpeza geral de recursos (PDF bitmaps + CBZ objectURLs) ao fechar
  const cleanupFormatResources = useCallback(() => {
    for (const url of cbzUrlsRef.current.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Silencioso
      }
    }
    cbzUrlsRef.current.clear();
    for (const canvas of pdfRenderedCanvasesRef.current.values()) {
      canvas.width = 0;
      canvas.height = 0;
    }
    pdfRenderedCanvasesRef.current.clear();
    pdfTextCacheRef.current.clear();
    if (pdfDocRef.current) {
      try {
        pdfDocRef.current.destroy();
      } catch {
        // Silencioso
      }
      pdfDocRef.current = null;
    }
    if (epubDocRef.current) {
      try {
        epubDocRef.current.destroy?.();
      } catch {
        // Silencioso
      }
      epubDocRef.current = null;
    }
    cbzZipRef.current = null;
    cbzPathsRef.current = [];
    loadedContinuousChaptersRef.current = [];
    continuousLoadingRef.current = false;
  }, []);

  // Carrega livro e inicializa motor do formato
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      setLoading(true);
      setLoadError('');
      setJumpReturnPoint(null);
      setScrubPreviewPct(null);
      cleanupFormatResources();

      try {
        const [loadedBook, allSessions] = await Promise.all([
          getBookFileById(bookId, { includeBlob: true }),
          listBookReadingSessions(),
        ]);
        if (cancelled) return;

        if (!loadedBook) {
          setLoadError('Livro não encontrado na Biblioteca local.');
          setLoading(false);
          return;
        }
        if (!loadedBook.blob || loadedBook.hasLocalFile === false) {
          setBook(loadedBook);
          setLoadError(
            'Este arquivo não está salvo neste aparelho. Volte à Biblioteca e use “Reimportar arquivo” para ler.'
          );
          setLoading(false);
          return;
        }

        setBook(loadedBook);
        setWpmInfo(computeReadingSpeedWpm(allSessions));

        if (loadedBook.format === 'epub') {
          setDrmBlocked(null);
          const effective = resolveEffectiveEpubEngine(loadedBook, loadReaderPreferences());
          const initialChosenEngine = pendingEngineOverrideRef.current || effective.engineId;
          const chosenSource = pendingEngineOverrideRef.current ? 'book' : effective.source;
          pendingEngineOverrideRef.current = null;

          // Pre-voo obrigatorio (deteccao de DRM vs ofuscacao de fonte, zip bomb e integridade)
          const inspectorMod = await import('../services/epubInspector.js');
          if (cancelled) return;
          const preflight = await inspectorMod.inspectEpub(loadedBook.blob, {
            fileName: `${loadedBook.title || 'livro'}.epub`,
          });
          if (cancelled) return;
          setEpubInspection(preflight);

          // Persiste cache aditivo de inspecao (apenas metadados pequenos)
          const inspectionMetaPatch = {
            drmStatus: preflight.status,
            drmType: preflight.drmType || null,
            epubInspectedAt: preflight.inspectedAt,
            epubDiagnostics: {
              status: preflight.status,
              drmType: preflight.drmType || null,
              reasons: preflight.reasons || [],
              warnings: preflight.warnings || [],
            },
          };
          updateBookFileMetadata(loadedBook.id, inspectionMetaPatch)
            .then((res) => {
              const updatedBook = res?.book || (res?.id ? res : null);
              if (!cancelled && updatedBook) {
                setBook((prev) => (prev ? { ...prev, ...inspectionMetaPatch } : prev));
                onBookUpdated?.(updatedBook);
              }
            })
            .catch(() => {});

          if (preflight.status === 'drm') {
            setDrmBlocked({
              drmType: preflight.drmType || 'EPUB DRM',
              message:
                preflight.reasons?.[0] ||
                inspectorMod.buildDrmExplanationMessage(preflight.drmType),
            });
            setLoading(false);
            return;
          }

          if (preflight.status === 'corrupt' || preflight.status === 'unsupported') {
            setLoadError(
              preflight.reasons?.[0] ||
                'Não foi possível abrir este EPUB. O arquivo está corrompido ou em formato incompatível.'
            );
            setLoading(false);
            return;
          }

          const openWithEngine = async (engineId) => {
            if (engineId === EPUB_ENGINE_FOLIATE) {
              const foliateMod = await import('../services/epubFoliateEngine.js');
              return foliateMod.openFoliateEpubDocument(loadedBook.blob);
            }
            return openEpubDocument(loadedBook.blob);
          };

          let chosenEngine = initialChosenEngine;
          let epubDoc = null;
          let fallbackReason = '';
          let primaryError = null;

          try {
            const candidateDoc = await openWithEngine(chosenEngine);
            const readability = await validateEpubHasReadableText(candidateDoc, {
              startChapterIndex: loadedBook.locator?.chapterIndex || 0,
            });
            if (!readability.hasContent) {
              candidateDoc?.destroy?.();
              throw new Error(
                'Nenhum capítulo do livro renderizou texto legível neste motor.'
              );
            }
            epubDoc = candidateDoc;
          } catch (err) {
            primaryError = err;
            const alternateEngine = getAlternateEpubEngineId(chosenEngine);
            try {
              const altDoc = await openWithEngine(alternateEngine);
              const altReadability = await validateEpubHasReadableText(altDoc, {
                startChapterIndex: loadedBook.locator?.chapterIndex || 0,
              });
              if (!altReadability.hasContent) {
                altDoc?.destroy?.();
                throw new Error('O motor alternativo também não encontrou texto legível.');
              }
              epubDoc = altDoc;
              chosenEngine = alternateEngine;
              fallbackReason = `Alternado automaticamente para ${getEpubEngineMeta(alternateEngine).shortLabel} (${String(err?.message || 'falha no motor principal')}).`;
            } catch (altErr) {
              const primaryMsg = String(primaryError?.message || 'falha no motor principal');
              const altMsg = String(altErr?.message || 'falha no motor alternativo');
              throw new Error(
                `Não foi possível renderizar texto legível em nenhum dos dois motores. Principal: ${primaryMsg} · Alternativo: ${altMsg}`
              );
            }
          }

          if (cancelled) {
            epubDoc?.destroy?.();
            return;
          }

          setActiveEpubEngine(chosenEngine);
          setEngineSource(fallbackReason ? 'fallback' : chosenSource);
          setEngineWarning(
            fallbackReason ? { kind: 'auto_fallback', message: fallbackReason } : null
          );
          setApproximateNotice('');

          epubDocRef.current = epubDoc;
          setToc(epubDoc.toc);
          const charLens = epubDoc.getChapterCharLengths();
          setChapterCharLengths(charLens);
          setChapterWordCounts(epubDoc.getChapterWordCounts());

          // Se veio de um CFI salvo no foliate, resolve primeiro se disponível
          let baseLocator = loadedBook.locator;
          if (
            chosenEngine === EPUB_ENGINE_FOLIATE &&
            baseLocator?.cfi &&
            typeof epubDoc.resolveCfi === 'function'
          ) {
            const parsedCfi = await epubDoc.resolveCfi(baseLocator.cfi);
            if (parsedCfi) {
              baseLocator = {
                ...baseLocator,
                chapterIndex: parsedCfi.chapterIndex,
                charOffset: parsedCfi.charOffset,
              };
            }
          }

          const converted = convertEpubLocatorBetweenEngines({
            locator: baseLocator,
            targetEngine: chosenEngine,
            chapterCharLengths: charLens,
            bookProgressPct: loadedBook.progressPct,
          });
          if (converted.approximate && converted.notice) {
            setApproximateNotice(converted.notice);
          }

          const initCh = Math.max(
            0,
            Math.min(epubDoc.chapterCount - 1, converted.locator.chapterIndex)
          );
          const initOffset = Math.max(0, converted.locator.charOffset);
          currentChapterIndexRef.current = initCh;
          currentCharOffsetRef.current = initOffset;
          setCurrentChapterIndex(initCh);
          setCurrentCharOffset(initOffset);

          const chData = await epubDoc.loadChapter(initCh);
          if (cancelled) return;
          chapterDataRef.current = chData;
          setChapterData(chData);
          setChapterCharLengths(epubDoc.getChapterCharLengths());
          setChapterWordCounts(epubDoc.getChapterWordCounts());

          if (chosenEngine === EPUB_ENGINE_FOLIATE && typeof epubDoc.buildCfi === 'function') {
            epubDoc
              .buildCfi(initCh, initOffset)
              .then((cfi) => {
                if (!cancelled) setCurrentCfi(cfi);
              })
              .catch(() => {});
          } else {
            setCurrentCfi(null);
          }

          const isChapterEmpty =
            (!chData?.plainText || chData.plainText.trim().length === 0) &&
            !/<img\b/i.test(chData?.sanitizedHtml || '');
          if (!fallbackReason && isChapterEmpty) {
            setEngineWarning({
              kind: 'empty_chapter',
              message: 'Este capítulo abriu sem texto visível neste motor.',
            });
          } else if (!fallbackReason && epubDoc.hasNativeToc === false) {
            setEngineWarning({
              kind: 'missing_toc',
              message: 'Sumário original ausente neste motor.',
            });
          }
        } else if (loadedBook.format === 'pdf') {
          const pdfjs = await loadPdfJsForReader();
          const buf =
            loadedBook.blob instanceof Uint8Array
              ? new Uint8Array(loadedBook.blob)
              : new Uint8Array(await loadedBook.blob.arrayBuffer());
          const loadingTask = pdfjs.getDocument({
            data: buf,
            disableAutoFetch: true,
            disableStream: true,
            isEvalSupported: false,
            useSystemFonts: false,
          });
          const pdfDoc = await loadingTask.promise;
          if (cancelled) {
            pdfDoc.destroy();
            return;
          }
          pdfDocRef.current = pdfDoc;
          const total = Math.max(1, Number(pdfDoc.numPages) || 1);
          setFixedTotalPages(total);
          const initPage = Math.max(
            0,
            Math.min(
              total - 1,
              Math.round(
                Number(
                  loadedBook.locator?.pageIndex ??
                    (loadedBook.currentPage > 0 ? loadedBook.currentPage - 1 : 0)
                ) || 0
              )
            )
          );
          setFixedPageIndex(initPage);

          // Extrai outline do PDF para o Sumário (TOC)
          try {
            const outline = await pdfDoc.getOutline();
            if (!cancelled && Array.isArray(outline) && outline.length > 0) {
              const items = [];
              for (const entry of outline.slice(0, 80)) {
                let targetPage = 0;
                try {
                  const dest =
                    typeof entry.dest === 'string'
                      ? await pdfDoc.getDestination(entry.dest)
                      : entry.dest;
                  if (Array.isArray(dest) && dest[0]) {
                    targetPage = await pdfDoc.getPageIndex(dest[0]);
                  }
                } catch {
                  targetPage = 0;
                }
                items.push({
                  id: `pdf-toc-${items.length}`,
                  label: String(entry.title || `Seção ${items.length + 1}`).trim(),
                  pageIndex: Math.max(0, Math.min(total - 1, targetPage)),
                });
              }
              setToc(items);
            } else {
              setToc([]);
            }
          } catch {
            setToc([]);
          }
        } else if (loadedBook.format === 'cbz') {
          const JSZip = (await import('jszip')).default;
          const buf =
            loadedBook.blob instanceof Uint8Array
              ? loadedBook.blob
              : new Uint8Array(await loadedBook.blob.arrayBuffer());
          const zip = await JSZip.loadAsync(buf);
          if (cancelled) return;
          const allPaths = Object.keys(zip.files).filter((p) => !zip.files[p].dir);
          const imgPaths = filterAndSortCbzImageEntries(allPaths);
          if (imgPaths.length === 0) {
            throw new Error('Este CBZ não contém páginas de imagem válidas.');
          }
          cbzZipRef.current = zip;
          cbzPathsRef.current = imgPaths;
          setFixedTotalPages(imgPaths.length);
          const initPage = Math.max(
            0,
            Math.min(
              imgPaths.length - 1,
              Math.round(
                Number(
                  loadedBook.locator?.pageIndex ??
                    (loadedBook.currentPage > 0 ? loadedBook.currentPage - 1 : 0)
                ) || 0
              )
            )
          );
          setFixedPageIndex(initPage);
          setToc([]);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err?.message || 'Não foi possível abrir este arquivo no leitor. Tente novamente.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    init();
    return () => {
      cancelled = true;
      cleanupFormatResources();
    };
  }, [bookId, reloadNonce, cleanupFormatResources]);

  // Gravador de sessões ativas (salva a cada ~15 s, pausa em visibilitychange/blur/idle 180 s,
  // ignora < 10 s, divide na meia-noite local e unifica < 2 min; posição/locator persiste independente)
  useEffect(() => {
    if (!book?.id || loading || loadError) return undefined;

    const trackingEnabled = prefs.trackReadingTime !== false;
    const tracker = createReadingSessionTracker({
      bookId: book.id,
      enabled: trackingEnabled,
      idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
      initialPosition: latestPositionRef.current,
      persistSession: async (record) => {
        const res = await saveBookReadingSession(record);
        if (res?.ok && bookRef.current && !bookRef.current.startedReadingAt && record?.localDate) {
          updateBookFileMetadata(book.id, { startedReadingAt: record.localDate })
            .then((upd) => {
              if (upd?.ok) {
                setBook((prev) =>
                  prev && !prev.startedReadingAt
                    ? { ...prev, startedReadingAt: record.localDate }
                    : prev
                );
              }
            })
            .catch(() => {});
        }
        return res;
      },
    });
    sessionTrackerRef.current = tracker;

    const interval = setInterval(() => {
      tracker.checkIdle();
      tracker.flush().catch(() => {});
    }, SESSION_AUTOSAVE_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        tracker.pause();
        tracker.flush().catch(() => {});
        flushProgressNow();
      } else {
        tracker.resume();
      }
    };

    const handleBlur = () => {
      tracker.pause();
      tracker.flush().catch(() => {});
    };

    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        tracker.resume();
      }
    };

    const handleUserActivity = () => {
      tracker.recordInteraction({ position: latestPositionRef.current });
    };

    const handlePageHide = () => {
      tracker.flush({ forceClose: true }).catch(() => {});
      flushProgressNow();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('pointerdown', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('wheel', handleUserActivity, { passive: true });
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pointerdown', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('wheel', handleUserActivity);
      window.removeEventListener('pagehide', handlePageHide);
      tracker.flush({ forceClose: true }).catch(() => {});
      sessionTrackerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id, loading, loadError, prefs.trackReadingTime]);

  // Helpers de rolagem contínua real entre capítulos (EPUB OmniPrism e foliate-js)
  const scrollIframeToContinuousPosition = useCallback((doc, win, chIndex, charOffset, charLength) => {
    if (!doc || !win) return false;
    const section = doc.querySelector(`section.omniprism-chapter[data-chapter-index="${chIndex}"]`);
    if (!section) return false;
    const safeOffset = Math.max(0, Number(charOffset) || 0);
    const safeLen = Math.max(1, Number(charLength) || Number(section.dataset.charLength) || 1);
    const anchorY = findDomAnchorYForCharOffset(doc, section, safeOffset);
    let targetY;
    if (anchorY !== null && Number.isFinite(anchorY)) {
      targetY = Math.max(0, Math.round(section.offsetTop + anchorY - 24));
    } else {
      const ratio = Math.max(0, Math.min(1, safeOffset / safeLen));
      const span = Math.max(0, section.offsetHeight - stageSizeRef.current.height * 0.4);
      targetY = Math.max(0, Math.round(section.offsetTop + ratio * span));
    }
    win.scrollTo(0, targetY);
    return true;
  }, []);

  const maybeLoadAdjacentContinuousChapter = useCallback(async (doc, win) => {
    const epubDoc = epubDocRef.current;
    if (
      !epubDoc ||
      !doc ||
      !win ||
      prefsRef.current.readingMode !== 'scroll' ||
      continuousLoadingRef.current ||
      iframeRef.current?.contentDocument !== doc
    ) {
      return;
    }

    const flow = doc.getElementById('omniprism-reader-flow');
    if (!flow) return;

    const decision = resolveNextContinuousLoad({
      loadedIndices: loadedContinuousChaptersRef.current,
      totalChapters: epubDoc.chapterCount,
      scrollTop: win.scrollY,
      scrollHeight: doc.documentElement.scrollHeight,
      clientHeight: win.innerHeight || stageSizeRef.current.height,
    });

    if (!decision.direction || decision.chapterIndex === null) return;
    if (loadedContinuousChaptersRef.current.includes(decision.chapterIndex)) return;

    continuousLoadingRef.current = true;
    try {
      const adjacentData = await epubDoc.loadChapter(decision.chapterIndex);
      if (
        !adjacentData ||
        iframeRef.current?.contentDocument !== doc ||
        prefsRef.current.readingMode !== 'scroll' ||
        loadedContinuousChaptersRef.current.includes(decision.chapterIndex)
      ) {
        return;
      }

      const markup = buildContinuousChapterSectionMarkup({
        chapterIndex: decision.chapterIndex,
        title: adjacentData.title || epubDoc.getChapterTitle(decision.chapterIndex),
        sanitizedHtml: adjacentData.sanitizedHtml,
        charLength: adjacentData.charLength,
        themeTokens: themeTokensRef.current,
        highlights: bookHighlightsRef.current,
      });

      const parser = new DOMParser();
      const parsed = parser.parseFromString(markup, 'text/html');
      const sectionEl = parsed.body?.firstElementChild;
      if (!sectionEl) return;

      const importedNode = doc.importNode(sectionEl, true);
      if (decision.direction === 'prev') {
        const beforeScrollTop = win.scrollY;
        const beforeScrollHeight = doc.documentElement.scrollHeight;
        flow.insertBefore(importedNode, flow.firstElementChild);
        const afterScrollHeight = doc.documentElement.scrollHeight;
        const compensatedTop = computeScrollTopAfterPrepend({
          previousScrollTop: beforeScrollTop,
          previousScrollHeight: beforeScrollHeight,
          nextScrollHeight: afterScrollHeight,
        });
        win.scrollTo(0, compensatedTop);
      } else {
        flow.appendChild(importedNode);
      }

      loadedContinuousChaptersRef.current = [
        ...loadedContinuousChaptersRef.current,
        decision.chapterIndex,
      ].sort((a, b) => a - b);
      setChapterCharLengths(epubDoc.getChapterCharLengths());
      setChapterWordCounts(epubDoc.getChapterWordCounts());
    } catch {
      // Falha silenciosa em capítulo adjacente para não travar a rolagem
    } finally {
      continuousLoadingRef.current = false;
    }
  }, []);

  // EPUB: troca de capítulo + pré-carga ociosa do próximo capítulo (protegido contra corrida em trocas rápidas)
  const loadEpubChapter = useCallback(async (chIndex, targetCharOffset = 0) => {
    const epubDoc = epubDocRef.current;
    if (!epubDoc) return;
    const loadToken = ++chapterLoadTokenRef.current;
    const safeIdx = Math.max(0, Math.min(epubDoc.chapterCount - 1, chIndex));
    const prevChapterData = chapterDataRef.current;
    const data = await epubDoc.loadChapter(safeIdx);
    if (
      !isMountedRef.current ||
      chapterLoadTokenRef.current !== loadToken ||
      epubDocRef.current !== epubDoc
    ) {
      return;
    }
    const safeOffset = Math.max(0, Math.min(data.charLength, targetCharOffset));
    currentChapterIndexRef.current = safeIdx;
    currentCharOffsetRef.current = safeOffset;
    setCurrentChapterIndex(safeIdx);
    setCurrentCharOffset(safeOffset);
    setChapterCharLengths(epubDoc.getChapterCharLengths());
    setChapterWordCounts(epubDoc.getChapterWordCounts());
    if (typeof epubDoc.buildCfi === 'function') {
      epubDoc
        .buildCfi(safeIdx, safeOffset)
        .then((cfi) => {
          if (isMountedRef.current && chapterLoadTokenRef.current === loadToken) {
            setCurrentCfi(cfi);
          }
        })
        .catch(() => {});
    } else {
      setCurrentCfi(null);
    }

    // Em rolagem contínua, se o capítulo já está montado no iframe, rola direto sem recarregar
    if (prefsRef.current.readingMode === 'scroll') {
      const doc = iframeRef.current?.contentDocument;
      const win = iframeRef.current?.contentWindow;
      if (
        doc &&
        win &&
        loadedContinuousChaptersRef.current.includes(safeIdx) &&
        scrollIframeToContinuousPosition(doc, win, safeIdx, safeOffset, data.charLength)
      ) {
        maybeLoadAdjacentContinuousChapter(doc, win);
        return;
      }
      chapterDataRef.current = data;
      setChapterData(data);
      if (prevChapterData === data) {
        setContinuousSeedNonce((n) => n + 1);
      }
      return;
    }

    chapterDataRef.current = data;
    setChapterData(data);

    // Se permaneceu no mesmo capítulo em cache no modo paginado, o iframe não dispara onLoad: realinha já
    if (prevChapterData === data) {
      realignPaginatedIframeRef.current?.(
        stageSizeRef.current.width,
        stageSizeRef.current.height
      );
    }
  }, [scrollIframeToContinuousPosition, maybeLoadAdjacentContinuousChapter]);

  useEffect(() => {
    if (book?.format !== 'epub' || !epubDocRef.current || loading) return undefined;
    return epubDocRef.current.preloadNextChapterIdle(currentChapterIndex);
  }, [book?.format, currentChapterIndex, loading]);

  // PDF: renderiza somente página atual ±1 e libera bitmaps fora da janela
  useEffect(() => {
    if (book?.format !== 'pdf' || !pdfDocRef.current || loading) return undefined;
    let cancelled = false;
    const pdfDoc = pdfDocRef.current;
    const total = Math.max(1, Number(pdfDoc.numPages) || 1);
    const desiredPages = new Set(
      [fixedPageIndex - 1, fixedPageIndex, fixedPageIndex + 1].filter(
        (p) => p >= 0 && p < total
      )
    );

    // Libera bitmaps fora da janela atual ±1
    for (const [pageIdx, canvas] of Array.from(pdfRenderedCanvasesRef.current.entries())) {
      if (!desiredPages.has(pageIdx)) {
        canvas.width = 0;
        canvas.height = 0;
        pdfRenderedCanvasesRef.current.delete(pageIdx);
      }
    }

    const renderWindow = async () => {
      const ordered = [fixedPageIndex, fixedPageIndex + 1, fixedPageIndex - 1].filter((p) =>
        desiredPages.has(p)
      );
      for (const pIdx of ordered) {
        if (cancelled) return;
        if (pdfRenderedCanvasesRef.current.has(pIdx)) continue;
        let page = null;
        try {
          page = await pdfDoc.getPage(pIdx + 1);
          if (cancelled) return;
          const baseVp = page.getViewport({ scale: 1 });
          const maxW = Math.min(960, Math.max(320, stageSize.width * (window.devicePixelRatio || 1)));
          const scale = baseVp.width > 0 ? Math.min(2.2, Math.max(0.75, maxW / baseVp.width)) : 1.2;
          const vp = page.getViewport({ scale });

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vp.width));
          canvas.height = Math.max(1, Math.round(vp.height));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            if (!cancelled) {
              const dataUrl = canvas.toDataURL('image/png');
              pdfRenderedCanvasesRef.current.set(pIdx, canvas);
              setPdfPageDataUrls((prev) => {
                const next = {};
                for (const keepIdx of desiredPages) {
                  if (prev[keepIdx]) next[keepIdx] = prev[keepIdx];
                }
                next[pIdx] = dataUrl;
                return next;
              });
            }
          }
        } catch {
          // Isola erro de renderização individual
        } finally {
          page?.cleanup?.();
        }
      }
    };

    renderWindow();
    return () => {
      cancelled = true;
    };
  }, [book?.format, fixedPageIndex, stageSize.width, loading]);

  // CBZ: carrega página atual e pré-carrega a próxima, liberando URLs antigas
  useEffect(() => {
    if (book?.format !== 'cbz' || !cbzZipRef.current || loading) return undefined;
    let cancelled = false;
    const zip = cbzZipRef.current;
    const paths = cbzPathsRef.current;
    const keep = new Set([fixedPageIndex, fixedPageIndex + 1, fixedPageIndex - 1]);

    for (const [idx, url] of Array.from(cbzUrlsRef.current.entries())) {
      if (!keep.has(idx)) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Silencioso
        }
        cbzUrlsRef.current.delete(idx);
      }
    }

    const loadImgUrl = async (idx) => {
      if (cancelled || idx < 0 || idx >= paths.length) return '';
      if (cbzUrlsRef.current.has(idx)) return cbzUrlsRef.current.get(idx);
      const entry = zip.file(paths[idx]);
      if (!entry) return '';
      const blob = await entry.async('blob');
      if (cancelled) return '';
      const url = URL.createObjectURL(blob);
      if (cancelled) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Silencioso
        }
        return '';
      }
      cbzUrlsRef.current.set(idx, url);
      return url;
    };

    loadImgUrl(fixedPageIndex)
      .then((url) => {
        if (!cancelled) setCbzCurrentUrl(url);
        // Pré-carga ociosa da próxima página
        if (!cancelled && fixedPageIndex + 1 < paths.length) {
          loadImgUrl(fixedPageIndex + 1).catch(() => {});
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [book?.format, fixedPageIndex, loading]);

  // Cálculo de paginação virtual EPUB fiel ao locator
  const charsPerPage = useMemo(
    () =>
      estimateCharsPerVirtualPage({
        viewportWidthPx: stageSize.width,
        viewportHeightPx: stageSize.height,
        fontSize: prefs.fontSize,
        lineHeight: prefs.lineHeight,
        marginPreset: prefs.marginPreset,
        fontFamily: prefs.fontFamily,
      }),
    [stageSize.width, stageSize.height, prefs.fontSize, prefs.lineHeight, prefs.marginPreset, prefs.fontFamily]
  );

  const epubPosition = useMemo(
    () =>
      recalculateEpubPositionFromLocator({
        chapterCharLengths,
        locator: {
          kind: 'epub',
          chapterIndex: currentChapterIndex,
          charOffset: currentCharOffset,
        },
        charsPerVirtualPage: charsPerPage,
      }),
    [chapterCharLengths, currentChapterIndex, currentCharOffset, charsPerPage]
  );

  // Calcula progresso, páginas exibidas (respeitando catálogo vinculado) e tempo restante
  const progressSnapshot = useMemo(() => {
    const isEpub = book?.format === 'epub';
    const rawPct = isEpub
      ? epubPosition.progressPct
      : fixedTotalPages > 0
        ? Math.round(((fixedPageIndex + 1) / fixedTotalPages) * 1000) / 10
        : 0;

    const displayed = resolveDisplayedPageNumbers({
      progressPct: rawPct,
      currentPage: isEpub ? epubPosition.currentVirtualPage : fixedPageIndex + 1,
      totalPages: isEpub ? epubPosition.totalVirtualPages : fixedTotalPages,
      catalogTotalPages: catalogWork?.totalPages || null,
    });

    let remainingChapterWords = 0;
    let remainingBookWords = 0;
    if (isEpub && chapterWordCounts.length > 0) {
      const chWords = chapterWordCounts[currentChapterIndex] || 0;
      const chLen = Math.max(1, chapterCharLengths[currentChapterIndex] || 1);
      const chRatioDone = Math.max(0, Math.min(1, currentCharOffset / chLen));
      remainingChapterWords = Math.round(chWords * (1 - chRatioDone));
      remainingBookWords = remainingChapterWords;
      for (let i = currentChapterIndex + 1; i < chapterWordCounts.length; i += 1) {
        remainingBookWords += chapterWordCounts[i] || 0;
      }
    } else {
      const remPages = Math.max(0, fixedTotalPages - (fixedPageIndex + 1));
      remainingChapterWords = remPages > 0 ? ESTIMATED_WORDS_PER_PAGE : 0;
      remainingBookWords = remPages * ESTIMATED_WORDS_PER_PAGE;
    }

    const timeRemaining = computeRemainingReadingTime({
      remainingChapterWords,
      remainingBookWords,
      wpm: wpmInfo.wpm,
    });

    const activeLocator = isEpub
      ? buildEpubEngineLocator({
          engine: activeEpubEngine,
          chapterIndex: currentChapterIndex,
          charOffset: currentCharOffset,
          chapterCharLengths,
          cfi: activeEpubEngine === EPUB_ENGINE_FOLIATE ? currentCfi : null,
          explicitProgressPct: rawPct,
        })
      : {
          kind: book?.format || 'pdf',
          pageIndex: fixedPageIndex,
          ...(book?.format === 'cbz' ? { direction: prefs.mangaDirection } : {}),
        };

    return {
      ...displayed,
      rawProgressPct: rawPct,
      locator: activeLocator,
      chapterTitle: isEpub
        ? epubDocRef.current?.getChapterTitle(currentChapterIndex) || `Capítulo ${currentChapterIndex + 1}`
        : toc.findLast?.((t) => t.pageIndex <= fixedPageIndex)?.label ||
          `Página ${fixedPageIndex + 1}`,
      timeRemaining,
    };
  }, [
    book?.format,
    activeEpubEngine,
    currentCfi,
    epubPosition,
    fixedPageIndex,
    fixedTotalPages,
    catalogWork?.totalPages,
    chapterWordCounts,
    chapterCharLengths,
    currentChapterIndex,
    currentCharOffset,
    wpmInfo.wpm,
    prefs.mangaDirection,
    toc,
  ]);

  const tocProModel = useMemo(
    () =>
      buildInteractiveTocEntries({
        toc,
        chapterCharLengths,
        chapterWordCounts,
        currentChapterIndex,
        currentCharOffset,
        wpm: wpmInfo?.isDefault ? READER_PRO_FALLBACK_WPM : wpmInfo?.wpm || READER_PRO_FALLBACK_WPM,
      }),
    [toc, chapterCharLengths, chapterWordCounts, currentChapterIndex, currentCharOffset, wpmInfo]
  );

  const chapterFooterLine = useMemo(() => {
    if (book?.format !== 'epub') return '';
    return formatChapterProgressBarLine({
      currentChapterIndex,
      totalChapters: tocProModel.totalChapters,
      chapterRemainingMin: tocProModel.chapterRemainingMin,
      progressPct: progressSnapshot.progressPct,
    });
  }, [
    book?.format,
    currentChapterIndex,
    tocProModel.totalChapters,
    tocProModel.chapterRemainingMin,
    progressSnapshot.progressPct,
  ]);

  // Troca de motor de leitura EPUB (por livro ou padrão global) preservando progresso e destaques
  const handleSwitchEpubEngine = useCallback(
    async (targetEngineId, { saveAsGlobal = false, clearPerBook = false } = {}) => {
      if (!book?.id || book.format !== 'epub') return;
      hapticTap();

      if (saveAsGlobal) {
        updatePrefs({ epubEngine: targetEngineId });
      }

      const nextPreferred = clearPerBook ? null : targetEngineId;
      const converted = convertEpubLocatorBetweenEngines({
        locator: progressSnapshot.locator,
        targetEngine: targetEngineId,
        chapterCharLengths,
        bookProgressPct: progressSnapshot.progressPct,
      });

      const nowIso = new Date().toISOString();
      await updateBookFileMetadata(book.id, {
        preferredEngine: nextPreferred,
        locator: converted.locator,
        progressPct: progressSnapshot.progressPct,
        updatedAt: nowIso,
      });

      setBook((prev) =>
        prev
          ? {
              ...prev,
              preferredEngine: nextPreferred,
              locator: converted.locator,
            }
          : prev
      );
      onBookUpdated?.();

      const targetMeta = getEpubEngineMeta(targetEngineId);
      if (targetEngineId !== activeEpubEngine) {
        pendingEngineOverrideRef.current = targetEngineId;
        setActiveSheet(null);
        setReloadNonce((n) => n + 1);
        showToast({
          message: converted.approximate
            ? `Motor alterado para ${targetMeta.name} · Posição aproximada.`
            : `Motor alterado para ${targetMeta.name}.`,
          type: 'info',
        });
      } else {
        setEngineSource(clearPerBook ? 'global' : 'book');
        showToast({
          message: saveAsGlobal
            ? `${targetMeta.name} definido como motor padrão global.`
            : clearPerBook
              ? 'Este livro agora segue o motor padrão global.'
              : `${targetMeta.name} salvo para este livro.`,
          type: 'success',
        });
      }
    },
    [
      book?.id,
      book?.format,
      activeEpubEngine,
      chapterCharLengths,
      progressSnapshot.locator,
      progressSnapshot.progressPct,
      updatePrefs,
      onBookUpdated,
      showToast,
    ]
  );

  // Persistência de progresso com throttle + flush imediato ao sair/ocultar
  const flushProgressNow = useCallback(async () => {
    const payload = latestProgressPayloadRef.current;
    if (!payload || !payload.bookId) return;
    if (progressThrottleRef.current) {
      clearTimeout(progressThrottleRef.current);
      progressThrottleRef.current = null;
    }

    const nowIso = new Date().toISOString();
    const nextStatus =
      payload.progressPct >= 99.5 ||
      (payload.totalPages > 0 && payload.currentPage >= payload.totalPages)
        ? 'completed'
        : payload.currentPage > 0 || payload.progressPct > 0
          ? 'reading'
          : 'unread';

    const datesPatch = computeReadingDatesPatch(bookRef.current || {}, {
      nextStatus,
      progressPct: payload.progressPct,
      hasReadingSession: true,
    });

    const saved = await updateBookFileMetadata(payload.bookId, {
      locator: payload.locator,
      currentPage: payload.currentPage,
      totalPages: payload.totalPages,
      progressPct: payload.progressPct,
      status: nextStatus,
      ...datesPatch,
      lastReadAt: nowIso,
      updatedAt: nowIso,
    });

    if (saved.ok && saved.book) {
      bookRef.current = { ...(bookRef.current || {}), ...datesPatch, status: nextStatus };
    }

    if (saved.ok && payload.workId && typeof onSyncLinkedWork === 'function') {
      onSyncLinkedWork(payload.workId, {
        pagesRead: payload.currentPage,
        currentPage: payload.currentPage,
        totalPages: catalogWork?.totalPages || payload.totalPages,
        status: bookStatusToCatalogStatus(nextStatus),
        ...(datesPatch.startedReadingAt
          ? {
              startedReadingAt: datesPatch.startedReadingAt,
              startDate: catalogWork?.startDate || datesPatch.startedReadingAt,
            }
          : {}),
        ...(datesPatch.firstCompletedAt
          ? { firstCompletedAt: datesPatch.firstCompletedAt }
          : {}),
        ...(datesPatch.rereads ? { rereads: datesPatch.rereads } : {}),
        updatedAt: nowIso,
        updated_at: nowIso,
      });
    }
    onBookUpdated?.();
  }, [catalogWork?.totalPages, catalogWork?.startDate, onSyncLinkedWork, onBookUpdated]);

  useEffect(() => {
    if (!book?.id || loading || loadError) return;
    const positionSnapshot =
      book.format === 'epub'
        ? {
            chapterIndex: currentChapterIndex,
            charOffset: currentCharOffset,
            page: progressSnapshot.currentPage,
            progressPct: progressSnapshot.progressPct,
          }
        : {
            pageIndex: fixedPageIndex,
            page: progressSnapshot.currentPage,
            progressPct: progressSnapshot.progressPct,
          };
    latestPositionRef.current = positionSnapshot;

    const prevPage = lastSavedProgressRef.current;
    const nextPage = progressSnapshot.currentPage;
    if (prevPage > 0 && nextPage > prevPage) {
      const delta = nextPage - prevPage;
      sessionTrackerRef.current?.recordProgress({
        deltaPages: delta,
        deltaWords: delta * ESTIMATED_WORDS_PER_PAGE,
        position: positionSnapshot,
      });
    } else {
      sessionTrackerRef.current?.recordInteraction({ position: positionSnapshot });
    }
    lastSavedProgressRef.current = nextPage;

    latestProgressPayloadRef.current = {
      bookId: book.id,
      workId: book.workId,
      locator: progressSnapshot.locator,
      currentPage: progressSnapshot.currentPage,
      totalPages: progressSnapshot.totalPages,
      progressPct: progressSnapshot.progressPct,
    };

    if (progressThrottleRef.current) {
      clearTimeout(progressThrottleRef.current);
    }
    progressThrottleRef.current = setTimeout(() => {
      flushProgressNow().catch(() => {});
    }, 1500);
  }, [
    book?.id,
    book?.workId,
    loading,
    loadError,
    progressSnapshot.currentPage,
    progressSnapshot.totalPages,
    progressSnapshot.progressPct,
    progressSnapshot.locator,
    flushProgressNow,
  ]);

  const updateCharOffsetForPage = useCallback((targetPageIdx, pageCountVal) => {
    const chLen = Math.max(1, chapterDataRef.current?.charLength || 1);
    const doc = iframeRef.current?.contentDocument;
    const flow = doc?.getElementById('omniprism-reader-flow');
    const layout = computeColumnLayout({
      viewportWidth: stageSizeRef.current.width,
      paddingX: resolveMarginPxForViewport(stageSizeRef.current.width, prefsRef.current.marginPreset),
    });
    const domOffset =
      doc && flow
        ? findFirstVisibleCharOffsetOnPage(doc, flow, targetPageIdx, layout.pageStride)
        : null;
    const nextOffset =
      domOffset !== null && Number.isFinite(domOffset)
        ? Math.max(0, Math.min(chLen, domOffset))
        : computeCharOffsetFromPageIndex({
            pageIndex: targetPageIdx,
            pageCount: pageCountVal,
            chapterCharLength: chLen,
          });
    currentCharOffsetRef.current = nextOffset;
    setCurrentCharOffset(nextOffset);

    if (
      activeEpubEngineRef.current === EPUB_ENGINE_FOLIATE &&
      typeof epubDocRef.current?.buildCfi === 'function'
    ) {
      epubDocRef.current
        .buildCfi(currentChapterIndexRef.current, nextOffset)
        .then((cfi) => setCurrentCfi(cfi))
        .catch(() => {});
    }
  }, []);

  // Navegação de página (EPUB colunas CSS, PDF, CBZ) — auto-oculta HUD para leitura sem obstrução
  const goForwardPage = useCallback(() => {
    setHudOpen(false);
    triggerOptionalVibrate(8);
    if (book?.format === 'epub') {
      if (prefsRef.current.readingMode === 'scroll') {
        const epubDoc = epubDocRef.current;
        if (epubDoc && currentChapterIndexRef.current + 1 < epubDoc.chapterCount) {
          loadEpubChapter(currentChapterIndexRef.current + 1, 0);
        }
        return;
      }

      const curPage = chapterPageIndexRef.current;
      const totalPagesInCh = chapterPageCountRef.current;
      if (curPage + 1 < totalPagesInCh) {
        const nextPageIdx = curPage + 1;
        chapterPageIndexRef.current = nextPageIdx;
        setChapterPageIndex(nextPageIdx);
        updateCharOffsetForPage(nextPageIdx, totalPagesInCh);
      } else {
        const epubDoc = epubDocRef.current;
        if (epubDoc && currentChapterIndexRef.current + 1 < epubDoc.chapterCount) {
          chapterPageIndexRef.current = 0;
          prevPageIndexRef.current = 0;
          setChapterPageIndex(0);
          loadEpubChapter(currentChapterIndexRef.current + 1, 0);
        }
      }
      return;
    }

    setFixedPageIndex((curr) => Math.min(fixedTotalPages - 1, curr + 1));
  }, [book?.format, loadEpubChapter, fixedTotalPages, updateCharOffsetForPage]);

  const goBackwardPage = useCallback(() => {
    setHudOpen(false);
    triggerOptionalVibrate(8);
    if (book?.format === 'epub') {
      if (prefsRef.current.readingMode === 'scroll') {
        if (currentChapterIndexRef.current > 0) {
          loadEpubChapter(currentChapterIndexRef.current - 1, 0);
        }
        return;
      }

      const curPage = chapterPageIndexRef.current;
      const totalPagesInCh = chapterPageCountRef.current;
      if (curPage > 0) {
        const prevPageIdx = curPage - 1;
        chapterPageIndexRef.current = prevPageIdx;
        setChapterPageIndex(prevPageIdx);
        updateCharOffsetForPage(prevPageIdx, totalPagesInCh);
      } else if (currentChapterIndexRef.current > 0) {
        const prevChIdx = currentChapterIndexRef.current - 1;
        const prevLen = chapterCharLengths[prevChIdx] || 1;
        loadEpubChapter(prevChIdx, Math.max(0, prevLen));
      }
      return;
    }

    setFixedPageIndex((curr) => Math.max(0, curr - 1));
  }, [book?.format, chapterCharLengths, loadEpubChapter, updateCharOffsetForPage]);

  goForwardPageRef.current = goForwardPage;
  goBackwardPageRef.current = goBackwardPage;

  // Captura posição atual e registra ponto de retorno para o chip "Voltar onde estava"
  const captureCurrentReadingPosition = useCallback(
    (reason = 'jump') =>
      createJumpReturnPoint({
        format: book?.format || 'epub',
        chapterIndex: currentChapterIndexRef.current,
        charOffset: currentCharOffsetRef.current,
        pageIndex: fixedPageIndex,
        currentPage: progressSnapshot.currentPage,
        progressPct: progressSnapshot.progressPct,
        chapterTitle: progressSnapshot.chapterTitle,
        reason,
      }),
    [book?.format, fixedPageIndex, progressSnapshot.currentPage, progressSnapshot.progressPct, progressSnapshot.chapterTitle]
  );

  const jumpToBookPosition = useCallback(
    ({
      chapterIndex = null,
      charOffset = 0,
      pageIndex = null,
      reason = 'jump',
      recordReturn = true,
      explicitOrigin = null,
      targetPct = null,
    } = {}) => {
      const origin = explicitOrigin || captureCurrentReadingPosition(reason);
      if (book?.format === 'epub' && chapterIndex !== null && chapterIndex !== undefined) {
        const target = {
          format: 'epub',
          chapterIndex,
          charOffset: Math.max(0, Number(charOffset) || 0),
          progressPct: targetPct ?? origin.progressPct,
        };
        if (recordReturn && isMeaningfulJump(origin, target)) {
          setJumpReturnPoint(origin);
        }
        chapterPageIndexRef.current = 0;
        prevPageIndexRef.current = 0;
        setChapterPageIndex(0);
        loadEpubChapter(chapterIndex, charOffset);
      } else if (pageIndex !== null && pageIndex !== undefined) {
        const clamped = Math.max(0, Math.min(fixedTotalPages - 1, Math.round(Number(pageIndex) || 0)));
        const target = { format: book?.format || 'pdf', pageIndex: clamped };
        if (recordReturn && isMeaningfulJump(origin, target)) {
          setJumpReturnPoint(origin);
        }
        setFixedPageIndex(clamped);
      }
    },
    [book?.format, captureCurrentReadingPosition, fixedTotalPages, loadEpubChapter]
  );

  const handleReturnToJumpOrigin = useCallback(() => {
    if (!jumpReturnPoint) return;
    hapticTap();
    const target = jumpReturnPoint;
    setJumpReturnPoint(null);
    if (target.format === 'epub') {
      loadEpubChapter(target.chapterIndex, target.charOffset);
    } else {
      setFixedPageIndex(Math.max(0, Math.min(fixedTotalPages - 1, target.pageIndex)));
    }
  }, [jumpReturnPoint, fixedTotalPages, loadEpubChapter]);

  // Atalhos de teclado no desktop (setas, Espaço, PageUp/PageDown, Home/End, Ctrl/Cmd+F, Esc)
  useEffect(() => {
    const handleKeyDown = (e) => {
      const isInputFocused = Boolean(
        e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)
      );
      const action = resolveReaderKeyboardAction({
        key: e.key,
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        isInputFocused,
        activeSheet,
        hasSelection: Boolean(selectionState),
        readingMode: book?.format === 'epub' ? prefs.readingMode : 'swipe',
        rtl: book?.format === 'cbz' && prefs.mangaDirection === 'rtl',
        allowSearch: book?.format !== 'cbz',
      });
      if (action === 'none') return;

      e.preventDefault();
      if (action === 'close-sheet') {
        setActiveSheet(null);
        return;
      }
      if (action === 'close-selection') {
        setSelectionState(null);
        setDictState(null);
        return;
      }
      if (action === 'close-reader') {
        flushProgressNow().finally(() => onClose?.());
        return;
      }
      if (action === 'open-search') {
        setHudOpen(true);
        setActiveSheet('search');
        return;
      }
      if (action === 'next-page' || action === 'next-chapter') {
        goForwardPage();
        return;
      }
      if (action === 'prev-page' || action === 'prev-chapter') {
        goBackwardPage();
        return;
      }
      if (
        action === 'scroll-page-down' ||
        action === 'scroll-page-up' ||
        action === 'scroll-line-down' ||
        action === 'scroll-line-up'
      ) {
        const win = iframeRef.current?.contentWindow;
        if (win) {
          const step =
            action === 'scroll-page-down'
              ? Math.round(stageSizeRef.current.height * 0.85)
              : action === 'scroll-page-up'
                ? -Math.round(stageSizeRef.current.height * 0.85)
                : action === 'scroll-line-down'
                  ? 72
                  : -72;
          win.scrollBy({ top: step, behavior: reducedMotion ? 'auto' : 'smooth' });
        }
        return;
      }
      if (action === 'go-start') {
        if (book?.format === 'epub') {
          jumpToBookPosition({ chapterIndex: 0, charOffset: 0, reason: 'keyboard', targetPct: 0 });
        } else {
          jumpToBookPosition({ pageIndex: 0, reason: 'keyboard', targetPct: 0 });
        }
        return;
      }
      if (action === 'go-end') {
        if (book?.format === 'epub' && epubDocRef.current) {
          const lastCh = Math.max(0, epubDocRef.current.chapterCount - 1);
          const lastLen = chapterCharLengths[lastCh] || 0;
          jumpToBookPosition({
            chapterIndex: lastCh,
            charOffset: lastLen,
            reason: 'keyboard',
            targetPct: 100,
          });
        } else {
          jumpToBookPosition({ pageIndex: fixedTotalPages - 1, reason: 'keyboard', targetPct: 100 });
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeSheet,
    selectionState,
    book?.format,
    prefs.readingMode,
    prefs.mangaDirection,
    reducedMotion,
    chapterCharLengths,
    fixedTotalPages,
    goForwardPage,
    goBackwardPage,
    jumpToBookPosition,
    flushProgressNow,
    onClose,
  ]);

  // Calcula srcDoc do iframe sandboxed (EPUB — compartilhado pelos motores OmniPrism e foliate-js)
  const activeFontMeta = useMemo(
    () =>
      READER_FONT_FAMILIES.find((f) => f.id === prefs.fontFamily) || READER_FONT_FAMILIES[0],
    [prefs.fontFamily]
  );

  const epubSrcDoc = useMemo(() => {
    if (book?.format !== 'epub' || !chapterData) return '';
    const initW = stageSizeRef.current.width;
    const initH = stageSizeRef.current.height;
    const initMargin = resolveMarginPxForViewport(initW, prefs.marginPreset);
    const seedIdx =
      chapterData.chapterIndex !== undefined
        ? chapterData.chapterIndex
        : currentChapterIndexRef.current;
    return buildSandboxedChapterSrcDoc({
      sanitizedHtml: chapterData.sanitizedHtml,
      themeTokens,
      fontCssStack: activeFontMeta.cssStack,
      fontSize: prefs.fontSize,
      lineHeight: prefs.lineHeight,
      marginPx: initMargin,
      textAlign: prefs.textAlign,
      hyphenation: prefs.hyphenation,
      readingMode: prefs.readingMode,
      viewportWidth: initW,
      viewportHeight: initH,
      extraFontFaceCss: prefs.fontFamily === 'opendyslexic' ? openDyslexicCss : '',
      highlights: book?.highlights || [],
      chapterIndex: seedIdx,
      chapterTitle:
        chapterData.title ||
        epubDocRef.current?.getChapterTitle(seedIdx) ||
        `Capítulo ${seedIdx + 1}`,
      chapterCharLength: chapterData.charLength || 1,
    });
  }, [
    book?.format,
    book?.highlights,
    chapterData,
    continuousSeedNonce,
    themeTokens,
    activeFontMeta.cssStack,
    prefs.fontSize,
    prefs.lineHeight,
    prefs.textAlign,
    prefs.hyphenation,
    prefs.readingMode,
    prefs.fontFamily,
    prefs.marginPreset,
    openDyslexicCss,
  ]);

  // Recalcula colunas exatas e realinha `scrollLeft` ancorado por offset textual (sem buraco preto na rotação)
  const realignPaginatedIframe = useCallback((nextWidth, nextHeight) => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc || prefsRef.current.readingMode !== 'swipe') return;

    const viewport = doc.getElementById('omniprism-reader-viewport');
    const track = doc.getElementById('omniprism-reader-track');
    const flow = doc.getElementById('omniprism-reader-flow');
    if (!viewport || !flow) return;

    const measuredVpW = viewport.clientWidth >= 200 ? viewport.clientWidth : 0;
    const measuredVpH = viewport.clientHeight >= 200 ? viewport.clientHeight : 0;
    const exactW = Math.max(
      200,
      Math.floor(measuredVpW || Number(nextWidth) || stageSizeRef.current.width || 390)
    );
    const exactH = Math.max(
      260,
      Math.floor(measuredVpH || Number(nextHeight) || stageSizeRef.current.height || 640)
    );
    const padX = resolveMarginPxForViewport(exactW, prefsRef.current.marginPreset);
    const layout = computeColumnLayout({ viewportWidth: exactW, paddingX: padX });

    const rootStyle = doc.documentElement?.style;
    if (rootStyle) {
      rootStyle.setProperty('--reader-vp-w', `${layout.viewportWidth}px`);
      rootStyle.setProperty('--reader-vp-h', `${exactH}px`);
      rootStyle.setProperty('--reader-pad-x', `${layout.paddingX}px`);
      rootStyle.setProperty('--reader-col-w', `${layout.columnWidth}px`);
      rootStyle.setProperty('--reader-col-gap', `${layout.columnGap}px`);
      rootStyle.setProperty('--reader-img-max-h', `${Math.max(220, exactH - 80)}px`);
    }

    flow.style.transition = 'none';
    flow.style.transform = '';
    if (track) {
      track.style.width = `${layout.pageStride}px`;
    }

    const cacheKey = buildReaderLayoutCacheKey({
      bookId,
      chapterIndex: currentChapterIndexRef.current,
      fontSize: prefsRef.current.fontSize,
      fontFamily: prefsRef.current.fontFamily,
      lineHeight: prefsRef.current.lineHeight,
      marginPreset: prefsRef.current.marginPreset,
      paddingX: padX,
      viewportWidth: exactW,
      viewportHeight: exactH,
      readingMode: prefsRef.current.readingMode,
      twoPageSpread: Boolean(prefsRef.current.twoPageSpread),
    });
    const cachedLayout = layoutCacheRef.current?.get?.(cacheKey) || null;
    let computedPages = cachedLayout?.pageCount || 0;
    if (!computedPages) {
      const measuredScrollW = Math.max(layout.pageStride, flow.scrollWidth || layout.pageStride);
      computedPages = computeColumnPageCount({
        scrollWidth: measuredScrollW,
        pageStride: layout.pageStride,
      });
      layoutCacheRef.current?.set?.(cacheKey, {
        pageCount: computedPages,
        pageStride: layout.pageStride,
        scrollWidth: measuredScrollW,
      });
    }
    const domAnchorX = findDomAnchorXForCharOffset(doc, flow, currentCharOffsetRef.current);
    const anchored = resolveAnchorPageOnResize({
      charOffset: currentCharOffsetRef.current,
      chapterCharLength: chapterDataRef.current?.charLength || 1,
      newPageCount: computedPages,
      pageStride: layout.pageStride,
      domAnchorX,
    });

    if (track) {
      track.style.width = `${anchored.trackWidth}px`;
    }
    viewport.scrollLeft = anchored.scrollLeft;
    if (doc.documentElement) doc.documentElement.scrollLeft = 0;
    if (doc.body) doc.body.scrollLeft = 0;

    prevPageIndexRef.current = anchored.pageIndex;
    chapterPageCountRef.current = anchored.pageCount;
    chapterPageIndexRef.current = anchored.pageIndex;
    setChapterPageCount(anchored.pageCount);
    setChapterPageIndex(anchored.pageIndex);
  }, []);

  realignPaginatedIframeRef.current = realignPaginatedIframe;

  // Alinha página exata via `viewport.scrollLeft = pageIdx * pageStride` + deslize tátil durante drag
  const applyIframeColumnAlignment = useCallback(
    (pageIdx, extraDx = 0, animate = true) => {
      const doc = iframeRef.current?.contentDocument;
      const viewport = doc?.getElementById('omniprism-reader-viewport');
      const track = doc?.getElementById('omniprism-reader-track');
      const flow = doc?.getElementById('omniprism-reader-flow');
      if (!viewport || !flow || prefs.readingMode !== 'swipe') return;

      const exactW = Math.max(
        200,
        Math.floor((viewport.clientWidth >= 200 ? viewport.clientWidth : stageSize.width) || 390)
      );
      const padX = resolveMarginPxForViewport(exactW, prefs.marginPreset);
      const layout = computeColumnLayout({ viewportWidth: exactW, paddingX: padX });
      const aligned = computeAlignedScrollLeft({
        pageIndex: pageIdx,
        pageCount: chapterPageCountRef.current,
        pageStride: layout.pageStride,
      });

      if (track) {
        track.style.width = `${aligned.trackWidth}px`;
      }

      if (extraDx !== 0) {
        flow.style.transition = 'none';
        flow.style.transform = `translate3d(${extraDx}px, 0, 0)`;
        return;
      }

      const prevIdx = prevPageIndexRef.current;
      const pageDelta = aligned.pageIndex - prevIdx;
      prevPageIndexRef.current = aligned.pageIndex;

      viewport.scrollLeft = aligned.scrollLeft;
      if (doc.documentElement) doc.documentElement.scrollLeft = 0;
      if (doc.body) doc.body.scrollLeft = 0;

      if (animate && effectivePageAnimation !== 'none' && pageDelta !== 0 && Math.abs(pageDelta) === 1) {
        if (effectivePageAnimation === 'fade') {
          flow.style.transition = 'none';
          flow.style.transform = '';
          flow.style.opacity = '0.24';
          void flow.offsetWidth;
          flow.style.transition = 'opacity 160ms ease-out';
          flow.style.opacity = '1';
        } else {
          const startOffset = pageDelta * Math.min(layout.pageStride, 180);
          flow.style.transition = 'none';
          flow.style.opacity = '1';
          flow.style.transform = `translate3d(${startOffset}px, 0, 0)`;
          // Força frame para animar suavemente até 0 sem rebote
          void flow.offsetWidth;
          flow.style.transition = 'transform 150ms cubic-bezier(0.2, 0.9, 0.3, 1)';
          flow.style.transform = 'translate3d(0, 0, 0)';
        }
      } else {
        flow.style.transition = 'none';
        flow.style.opacity = '1';
        flow.style.transform = '';
      }
    },
    [prefs.readingMode, prefs.marginPreset, stageSize.width, effectivePageAnimation]
  );

  useEffect(() => {
    applyIframeColumnAlignment(chapterPageIndex, dragOffsetX, !isDragging);
  }, [chapterPageIndex, dragOffsetX, isDragging, applyIframeColumnAlignment]);

  // Mantém configuração da máquina de gestos sincronizada
  useEffect(() => {
    gestureMachineRef.current?.updateConfig({
      mode: prefs.gestureMode,
      readingMode: prefs.readingMode,
      rtl: book?.format === 'cbz' && prefs.mangaDirection === 'rtl',
      viewportWidth: stageSize.width,
      viewportHeight: stageSize.height,
    });
  }, [prefs.gestureMode, prefs.readingMode, prefs.mangaDirection, book?.format, stageSize.width, stageSize.height]);

  const clearGestureTimers = useCallback(() => {
    if (tapFlushTimerRef.current) {
      clearTimeout(tapFlushTimerRef.current);
      tapFlushTimerRef.current = null;
    }
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const dispatchGestureAction = useCallback((action) => {
    if (action === 'next') {
      goForwardPageRef.current?.();
    } else if (action === 'prev') {
      goBackwardPageRef.current?.();
    } else if (action === 'hud') {
      setHudOpen((open) => !open);
    } else if (action === 'bookmark') {
      toggleBookmarkRef.current?.({ fromDoubleTap: true });
    }
  }, []);

  const handleGesturePointerDown = useCallback(
    (relX, relY, { isInteractiveTarget = false, hasSelection = false } = {}) => {
      const machine = gestureMachineRef.current;
      if (!machine) return;
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }

      const res = machine.onPointerDown({
        x: relX,
        y: relY,
        time: Date.now(),
        isInteractiveTarget,
        hasSelection,
      });

      if (res.shouldStartLongPressTimer) {
        longPressTimerRef.current = setTimeout(() => {
          longPressTimerRef.current = null;
          const iframeWin = iframeRef.current?.contentWindow;
          const activeSel = String(iframeWin?.getSelection?.()?.toString() || '').trim().length >= 2;
          const lpRes = machine.onLongPressTimer({
            time: Date.now(),
            hasSelection: activeSel,
          });
          if (lpRes.type === 'long-press') {
            if (tapFlushTimerRef.current) {
              clearTimeout(tapFlushTimerRef.current);
              tapFlushTimerRef.current = null;
            }
            if (activeSel) {
              captureSelectionFromIframeRef.current?.();
            }
          }
        }, res.longPressMs);
      }
    },
    []
  );

  const handleGesturePointerMove = useCallback((relX, relY, { hasSelection = false } = {}) => {
    const machine = gestureMachineRef.current;
    if (!machine) return;
    const res = machine.onPointerMove({
      x: relX,
      y: relY,
      hasSelection,
    });
    if (res.cancelLongPressTimer && longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (res.type === 'drag') {
      setIsDragging(true);
      setDragOffsetX(res.dragOffsetX);
    } else if (res.type === 'selection-active' || res.type === 'scroll') {
      setIsDragging(false);
      setDragOffsetX(0);
    }
  }, []);

  const handleGesturePointerCancel = useCallback(() => {
    clearGestureTimers();
    gestureMachineRef.current?.onPointerCancel();
    setIsDragging(false);
    setDragOffsetX(0);
  }, [clearGestureTimers]);

  const handleGesturePointerUp = useCallback(
    (relX, relY, { hasSelection = false } = {}) => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      const machine = gestureMachineRef.current;
      if (!machine) return;

      setIsDragging(false);
      setDragOffsetX(0);

      const res = machine.onPointerUp({
        x: relX,
        y: relY,
        time: Date.now(),
        hasSelection,
      });

      if (res.cancelPendingTapTimer && tapFlushTimerRef.current) {
        clearTimeout(tapFlushTimerRef.current);
        tapFlushTimerRef.current = null;
      }

      if (res.type === 'double-tap') {
        dispatchGestureAction(res.action);
        return;
      }

      if (res.type === 'swipe') {
        dispatchGestureAction(res.action);
        return;
      }

      if (res.type === 'long-press' || res.type === 'selection') {
        if (hasSelection) {
          captureSelectionFromIframeRef.current?.();
        }
        return;
      }

      if (res.type === 'tap-pending') {
        if (tapFlushTimerRef.current) {
          clearTimeout(tapFlushTimerRef.current);
        }
        tapFlushTimerRef.current = setTimeout(() => {
          tapFlushTimerRef.current = null;
          const flushed = machine.flushPendingTap();
          if (flushed.type === 'tap' && flushed.action !== 'none') {
            dispatchGestureAction(flushed.action);
          }
        }, res.delayMs);
      }
    },
    [dispatchGestureAction]
  );

  const handleIframeLoad = useCallback(() => {
    iframeCleanupRef.current?.();
    iframeCleanupRef.current = null;

    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    const win = iframe?.contentWindow;
    if (!doc || !win) return;

    const flow = doc.getElementById('omniprism-reader-flow');
    if (flow && prefsRef.current.readingMode === 'swipe') {
      realignPaginatedIframe(stageSizeRef.current.width, stageSizeRef.current.height);
      if (doc.fonts?.ready && typeof doc.fonts.ready.then === 'function') {
        doc.fonts.ready
          .then(() => {
            if (iframeRef.current?.contentDocument === doc) {
              realignPaginatedIframe(stageSizeRef.current.width, stageSizeRef.current.height);
            }
          })
          .catch(() => {});
      }
    } else if (flow && prefsRef.current.readingMode === 'scroll') {
      const firstSection = flow.querySelector('section.omniprism-chapter');
      const seedIdx = firstSection
        ? Math.max(0, Number(firstSection.dataset.chapterIndex) || 0)
        : currentChapterIndexRef.current;
      loadedContinuousChaptersRef.current = [seedIdx];
      continuousLoadingRef.current = false;

      const chLen = Math.max(1, chapterDataRef.current?.charLength || 1);
      if (
        !scrollIframeToContinuousPosition(
          doc,
          win,
          seedIdx,
          currentCharOffsetRef.current,
          chLen
        )
      ) {
        const ratio = Math.max(0, Math.min(1, currentCharOffsetRef.current / chLen));
        const maxScroll = Math.max(
          0,
          doc.documentElement.scrollHeight - stageSizeRef.current.height
        );
        win.scrollTo(0, Math.round(ratio * maxScroll));
      }

      maybeLoadAdjacentContinuousChapter(doc, win);
      if (doc.fonts?.ready && typeof doc.fonts.ready.then === 'function') {
        doc.fonts.ready
          .then(() => {
            if (
              iframeRef.current?.contentDocument === doc &&
              prefsRef.current.readingMode === 'scroll'
            ) {
              maybeLoadAdjacentContinuousChapter(doc, win);
            }
          })
          .catch(() => {});
      }
    }

    let lastHudScrollY = Number(win.scrollY) || 0;
    const onScroll = () => {
      sessionTrackerRef.current?.recordInteraction({ position: latestPositionRef.current });
      if (prefsRef.current.readingMode !== 'scroll') return;
      const curScrollY = Number(win.scrollY) || 0;
      if (Math.abs(curScrollY - lastHudScrollY) > 12) {
        lastHudScrollY = curScrollY;
        setHudOpen(false);
      }
      const sectionNodes = Array.from(doc.querySelectorAll('section.omniprism-chapter'));
      if (sectionNodes.length > 0) {
        const sectionsMeta = sectionNodes.map((sec) => ({
          chapterIndex: Math.max(0, Number(sec.dataset.chapterIndex) || 0),
          top: sec.offsetTop || 0,
          height: sec.offsetHeight || 1,
          charLength: Math.max(1, Number(sec.dataset.charLength) || 1),
        }));
        const active = resolveActiveContinuousChapter({
          sections: sectionsMeta,
          scrollTop: win.scrollY,
          viewportHeight: win.innerHeight || stageSizeRef.current.height,
        });

        if (active.chapterIndex !== currentChapterIndexRef.current) {
          currentChapterIndexRef.current = active.chapterIndex;
          setCurrentChapterIndex(active.chapterIndex);
        }
        currentCharOffsetRef.current = active.charOffset;
        setCurrentCharOffset(active.charOffset);

        if (
          activeEpubEngineRef.current === EPUB_ENGINE_FOLIATE &&
          typeof epubDocRef.current?.buildCfi === 'function'
        ) {
          if (continuousCfiTimerRef.current) clearTimeout(continuousCfiTimerRef.current);
          continuousCfiTimerRef.current = setTimeout(() => {
            continuousCfiTimerRef.current = null;
            epubDocRef.current
              ?.buildCfi(currentChapterIndexRef.current, currentCharOffsetRef.current)
              .then((cfi) => setCurrentCfi(cfi))
              .catch(() => {});
          }, 350);
        }
      } else {
        const maxScroll = Math.max(1, doc.documentElement.scrollHeight - stageSizeRef.current.height);
        const ratio = Math.max(0, Math.min(1, win.scrollY / maxScroll));
        const chLen = Math.max(1, chapterDataRef.current?.charLength || 1);
        const nextOff = Math.round(ratio * chLen);
        currentCharOffsetRef.current = nextOff;
        setCurrentCharOffset(nextOff);
      }

      maybeLoadAdjacentContinuousChapter(doc, win);
    };

    const captureSelection = () => {
      const sel = win.getSelection?.();
      const rawText = String(sel?.toString() || '').trim();
      if (rawText.length >= 2) {
        const anchorText = String(sel?.anchorNode?.textContent || '').trim();
        setSelectionState({
          text: rawText.slice(0, 1200),
          context: anchorText.slice(0, 260) || rawText.slice(0, 260),
        });
        setHighlightNote('');
        if (isSingleWordSelection(rawText)) {
          const lang = resolveDictionaryLanguage(book?.language || '');
          setDictState({ loading: true, result: null, lang });
          lookupDictionaryWord(rawText, { language: lang }).then((res) => {
            setDictState({ loading: false, result: res, lang });
          });
        } else {
          setDictState(null);
        }
      }
    };
    captureSelectionFromIframeRef.current = captureSelection;

    let selectionTimer = null;
    const onSelectionChange = () => {
      if (selectionTimer) clearTimeout(selectionTimer);
      selectionTimer = setTimeout(() => {
        selectionTimer = null;
        const rawText = String(win.getSelection?.()?.toString() || '').trim();
        if (rawText.length >= 2) {
          gestureMachineRef.current?.cancelPendingTap();
          if (tapFlushTimerRef.current) {
            clearTimeout(tapFlushTimerRef.current);
            tapFlushTimerRef.current = null;
          }
          captureSelection();
        }
      }, 240);
    };

    const onPointerDown = (e) => {
      sessionTrackerRef.current?.recordInteraction({ position: latestPositionRef.current });
      const isInteractive = Boolean(e.target?.closest?.('a, button, input, select, textarea'));
      const hasSel = String(win.getSelection?.()?.toString() || '').trim().length >= 2;
      handleGesturePointerDown(e.clientX, e.clientY, {
        isInteractiveTarget: isInteractive,
        hasSelection: hasSel,
      });
    };
    const onPointerMove = (e) => {
      const hasSel = String(win.getSelection?.()?.toString() || '').trim().length >= 2;
      handleGesturePointerMove(e.clientX, e.clientY, { hasSelection: hasSel });
    };
    const onPointerCancel = () => {
      handleGesturePointerCancel();
    };
    const onPointerUp = (e) => {
      const hasSel = String(win.getSelection?.()?.toString() || '').trim().length >= 2;
      if (hasSel) {
        captureSelection();
      }
      handleGesturePointerUp(e.clientX, e.clientY, { hasSelection: hasSel });
    };

    doc.addEventListener('pointerdown', onPointerDown, { passive: true });
    doc.addEventListener('pointermove', onPointerMove, { passive: true });
    doc.addEventListener('pointercancel', onPointerCancel, { passive: true });
    doc.addEventListener('pointerup', onPointerUp, { passive: true });
    doc.addEventListener('selectionchange', onSelectionChange, { passive: true });
    win.addEventListener('scroll', onScroll, { passive: true });

    iframeCleanupRef.current = () => {
      if (selectionTimer) clearTimeout(selectionTimer);
      doc.removeEventListener('pointerdown', onPointerDown);
      doc.removeEventListener('pointermove', onPointerMove);
      doc.removeEventListener('pointercancel', onPointerCancel);
      doc.removeEventListener('pointerup', onPointerUp);
      doc.removeEventListener('selectionchange', onSelectionChange);
      win.removeEventListener('scroll', onScroll);
    };
  }, [
    book?.language,
    realignPaginatedIframe,
    scrollIframeToContinuousPosition,
    maybeLoadAdjacentContinuousChapter,
    handleGesturePointerDown,
    handleGesturePointerMove,
    handleGesturePointerCancel,
    handleGesturePointerUp,
  ]);

  // Busca interna com debounce (EPUB e PDF; oculta no CBZ)
  useEffect(() => {
    if (activeSheet !== 'search' || book?.format === 'cbz') return undefined;
    const clean = searchQuery.trim();
    if (clean.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return undefined;
    }

    const controller = new AbortController();
    searchAbortRef.current?.abort();
    searchAbortRef.current = controller;

    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        if (book?.format === 'epub' && epubDocRef.current) {
          const hits = await epubDocRef.current.searchBook(clean, {
            signal: controller.signal,
            maxResults: 60,
          });
          if (!controller.signal.aborted) setSearchResults(hits);
        } else if (book?.format === 'pdf' && pdfDocRef.current) {
          const pdfDoc = pdfDocRef.current;
          const normQ = clean
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
          const hits = [];
          for (let p = 0; p < pdfDoc.numPages && hits.length < 60; p += 1) {
            if (controller.signal.aborted) break;
            let pageText = pdfTextCacheRef.current.get(p);
            if (pageText === undefined) {
              const page = await pdfDoc.getPage(p + 1);
              const content = await page.getTextContent();
              pageText = (content.items || []).map((it) => it.str || '').join(' ');
              page.cleanup?.();
              pdfTextCacheRef.current.set(p, pageText);
            }
            const normText = pageText
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .toLowerCase();
            const idx = normText.indexOf(normQ);
            if (idx !== -1) {
              const start = Math.max(0, idx - 45);
              const end = Math.min(pageText.length, idx + clean.length + 75);
              hits.push({
                id: `pdf-sr-${p}-${idx}`,
                pageIndex: p,
                chapterTitle: `Página ${p + 1}`,
                snippet: `${start > 0 ? '…' : ''}${pageText.slice(start, end).trim()}${end < pageText.length ? '…' : ''}`,
              });
            }
          }
          if (!controller.signal.aborted) setSearchResults(hits);
        }
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeSheet, searchQuery, book?.format]);

  // Marcadores de página
  const isCurrentBookmarked = useMemo(() => {
    const list = Array.isArray(book?.bookmarks) ? book.bookmarks : [];
    return list.some((bm) => {
      if (book?.format === 'epub') {
        const bmCh = bm.locator?.chapterIndex ?? bm.chapterIndex;
        const bmOff = bm.locator?.charOffset ?? bm.charOffset ?? 0;
        return (
          bmCh === currentChapterIndex &&
          Math.abs(bmOff - currentCharOffset) < 250
        );
      }
      return bm.page === progressSnapshot.currentPage;
    });
  }, [book?.bookmarks, book?.format, currentChapterIndex, currentCharOffset, progressSnapshot.currentPage]);

  const handleToggleBookmark = async ({ fromDoubleTap = false } = {}) => {
    if (!book?.id) return;
    hapticTap();
    const list = Array.isArray(book.bookmarks) ? book.bookmarks : [];
    const wasBookmarked = isCurrentBookmarked;
    let nextBookmarks;
    if (wasBookmarked) {
      nextBookmarks = list.filter((bm) => {
        if (book.format === 'epub') {
          const bmCh = bm.locator?.chapterIndex ?? bm.chapterIndex;
          const bmOff = bm.locator?.charOffset ?? bm.charOffset ?? 0;
          return !(
            bmCh === currentChapterIndex &&
            Math.abs(bmOff - currentCharOffset) < 250
          );
        }
        return bm.page !== progressSnapshot.currentPage;
      });
    } else {
      const bmRecord = createReaderBookmarkRecord({
        id: createUuid(),
        locator: progressSnapshot.locator,
        cfi: currentCfi || progressSnapshot.locator?.cfi || null,
        chapterIndex: currentChapterIndex,
        chapterTitle: progressSnapshot.chapterTitle,
        page: progressSnapshot.currentPage,
        plainText: chapterDataRef.current?.plainText || '',
        charOffset: currentCharOffset,
        engine: book.format === 'epub' ? activeEpubEngine : '',
      });
      nextBookmarks = [bmRecord, ...list];
    }

    const res = await updateBookFileMetadata(book.id, { bookmarks: nextBookmarks });
    if (res.ok && isMountedRef.current) {
      setBook((prev) => (prev ? { ...prev, bookmarks: nextBookmarks } : prev));
      setBookmarkFeedback(wasBookmarked ? 'Marcador removido' : 'Marcador salvo');
      if (bookmarkFeedbackTimerRef.current) {
        clearTimeout(bookmarkFeedbackTimerRef.current);
      }
      bookmarkFeedbackTimerRef.current = setTimeout(() => {
        bookmarkFeedbackTimerRef.current = null;
        setBookmarkFeedback('');
      }, 1400);
      if (!fromDoubleTap) {
        showToast({
          message: wasBookmarked ? 'Marcador removido.' : 'Página marcada.',
          type: 'success',
        });
      }
    }
  };
  toggleBookmarkRef.current = handleToggleBookmark;

  // Salvar destaque + nota (3 estilos sólidos)
  const handleSaveHighlight = async () => {
    if (!book?.id || !selectionState?.text) return;
    const entry = {
      id: createUuid(),
      type: 'highlight',
      text: selectionState.text,
      note: highlightNote.trim(),
      location: '',
      page: progressSnapshot.currentPage,
      locator: progressSnapshot.locator,
      style: highlightStyle,
      source: 'reader',
      engine: book.format === 'epub' ? activeEpubEngine : '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const merged = mergeBookHighlights(book.highlights, [entry]);
    const res = await updateBookFileMetadata(book.id, { highlights: merged });
    if (res.ok) {
      if (
        book.format === 'epub' &&
        prefsRef.current.readingMode === 'scroll' &&
        epubDocRef.current &&
        chapterDataRef.current &&
        currentChapterIndexRef.current !== chapterDataRef.current.chapterIndex
      ) {
        const synced = await epubDocRef.current
          .loadChapter(currentChapterIndexRef.current)
          .catch(() => null);
        if (synced) {
          chapterDataRef.current = synced;
          setChapterData(synced);
        }
      }
      setBook((prev) => (prev ? { ...prev, highlights: merged } : prev));
      setSelectionState(null);
      setDictState(null);
      setHighlightNote('');
      hapticSuccess();
      showToast({ message: 'Destaque salvo no livro.', type: 'success' });
      onBookUpdated?.();
    }
  };

  const handleSavePdfQuickNote = async () => {
    if (!book?.id || !pdfQuickNoteText.trim()) return;
    const entry = {
      id: createUuid(),
      type: 'note',
      text: '',
      note: pdfQuickNoteText.trim(),
      location: '',
      page: progressSnapshot.currentPage,
      locator: progressSnapshot.locator,
      style: highlightStyle,
      source: 'reader',
      engine: book.format === 'epub' ? activeEpubEngine : '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const merged = mergeBookHighlights(book.highlights, [entry]);
    const res = await updateBookFileMetadata(book.id, { highlights: merged });
    if (res.ok) {
      setBook((prev) => (prev ? { ...prev, highlights: merged } : prev));
      setPdfQuickNoteText('');
      hapticSuccess();
      showToast({ message: 'Nota salva na página atual.', type: 'success' });
      onBookUpdated?.();
    }
  };

  const handleSaveVocabularyWord = async () => {
    if (!book?.id || !dictState?.result?.ok) return;
    const primaryDef = dictState.result.definitions?.[0]?.definition || '';
    const outcome = addWordToVocabularyList(book.vocabulary, {
      word: dictState.result.word || normalizeLookupWord(selectionState?.text || ''),
      definition: primaryDef,
      context: selectionState?.context || '',
    });

    if (outcome.duplicate) {
      showToast({ message: 'Esta palavra já está no seu vocabulário.', type: 'info' });
      return;
    }
    if (!outcome.added) return;

    const res = await updateBookFileMetadata(book.id, { vocabulary: outcome.vocabulary });
    if (res.ok) {
      setBook((prev) => (prev ? { ...prev, vocabulary: outcome.vocabulary } : prev));
      hapticSuccess();
      showToast({ message: 'Palavra salva no vocabulário.', type: 'success' });
      onBookUpdated?.();
    }
  };

  const handleRetryDictionaryInLang = async (nextLang) => {
    const word = selectionState?.text || '';
    if (!word) return;
    setDictState({ loading: true, result: null, lang: nextLang });
    const res = await lookupDictionaryWord(word, { language: nextLang });
    setDictState({ loading: false, result: res, lang: nextLang });
  };

  const handleExportBookHighlights = async (mode = 'copy') => {
    if (!book) return;
    if (mode === 'clippings') {
      const clippingsText = exportBookClippingsFormat(book);
      if (!clippingsText) return;
      triggerFileDownload(
        clippingsText,
        `${book.title || 'livro'}-clippings.txt`,
        'text/plain;charset=utf-8'
      );
      hapticSuccess();
      showToast({ message: 'Destaques exportados em Clippings (.txt).', type: 'success' });
      return;
    }

    const text = exportBookHighlightsToMarkdown(book) || formatHighlightsForExport(book);
    if (mode === 'copy') {
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          hapticSuccess();
          showToast({ message: 'Destaques copiados para a ficha do livro.', type: 'success' });
          return;
        }
      } catch {
        // Fallback download
      }
    }
    triggerFileDownload(text, `${book.title || 'livro'}-destaques.md`, 'text/markdown;charset=utf-8');
    hapticSuccess();
    showToast({ message: 'Destaques e vocabulário exportados em .md.', type: 'success' });
  };

  const commitScrubProgress = (pctVal, explicitOrigin = null) => {
    const preview = computeScrubPreview({
      pct: pctVal,
      format: book?.format || 'epub',
      chapterCharLengths,
      getChapterTitle: (idx) => epubDocRef.current?.getChapterTitle(idx) || '',
      fixedTotalPages,
      totalPages: progressSnapshot.totalPages,
      toc,
    });
    if (book?.format === 'epub' && preview.targetChapterIndex !== null) {
      jumpToBookPosition({
        chapterIndex: preview.targetChapterIndex,
        charOffset: preview.targetCharOffset,
        reason: 'scrubber',
        explicitOrigin,
        targetPct: preview.progressPct,
      });
    } else if (preview.targetPageIndex !== null) {
      jumpToBookPosition({
        pageIndex: preview.targetPageIndex,
        reason: 'scrubber',
        explicitOrigin,
        targetPct: preview.progressPct,
      });
    }
  };

  const handleScrubPointerStart = () => {
    isScrubDraggingRef.current = true;
    scrubOriginRef.current = captureCurrentReadingPosition('scrubber');
    setScrubPreviewPct(Math.round(progressSnapshot.progressPct));
  };

  const handleScrubChange = (pctVal) => {
    const pct = Math.max(0, Math.min(100, Number(pctVal) || 0));
    if (isScrubDraggingRef.current) {
      setScrubPreviewPct(pct);
      return;
    }
    commitScrubProgress(pct);
  };

  const handleScrubPointerEnd = (pctVal) => {
    if (!isScrubDraggingRef.current) return;
    isScrubDraggingRef.current = false;
    const origin = scrubOriginRef.current;
    scrubOriginRef.current = null;
    const targetPct = pctVal !== undefined ? Number(pctVal) : scrubPreviewPct;
    setScrubPreviewPct(null);
    if (targetPct !== null && Number.isFinite(targetPct)) {
      commitScrubProgress(targetPct, origin);
    }
  };

  const activeScrubPreview = useMemo(() => {
    if (scrubPreviewPct === null) return null;
    return computeScrubPreview({
      pct: scrubPreviewPct,
      format: book?.format || 'epub',
      chapterCharLengths,
      getChapterTitle: (idx) => epubDocRef.current?.getChapterTitle(idx) || '',
      fixedTotalPages,
      totalPages: progressSnapshot.totalPages,
      toc,
    });
  }, [
    scrubPreviewPct,
    book?.format,
    chapterCharLengths,
    fixedTotalPages,
    progressSnapshot.totalPages,
    toc,
  ]);

  const formattedProgressLine = formatReaderProgressStatus({
    readingMode: prefs.readingMode,
    format: book?.format || 'epub',
    currentPage: progressSnapshot.currentPage,
    totalPages: progressSnapshot.totalPages,
    remainingPages: progressSnapshot.remainingPages,
    progressPct: progressSnapshot.progressPct,
    chapterTitle: progressSnapshot.chapterTitle,
  });

  const isFixedLayout = book?.format === 'pdf' || book?.format === 'cbz';
  const currentFontIdx = READER_FONT_SIZE_STEPS.indexOf(prefs.fontSize);
  const wakeLockSupported = wakeLockControllerRef.current?.isSupported ?? false;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Leitor: ${book?.title || 'Livro'}`}
      data-testid="eink-reader-modal"
      data-reader-theme={themeTokens.theme}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden select-none"
      style={{
        backgroundColor: themeTokens.background,
        color: themeTokens.text,
      }}
    >
      {/* HUD Superior (aparece apenas no toque dos 40% centrais) */}
      {hudOpen && (
        <header
          data-testid="reader-top-hud"
          className="fixed left-0 right-0 top-0 z-30 flex items-center justify-between gap-2 border-b px-2.5 py-2 transition-opacity duration-150 motion-reduce:transition-none"
          style={{
            backgroundColor: themeTokens.surface,
            borderColor: themeTokens.border,
            color: themeTokens.text,
          }}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              aria-label="Fechar leitor"
              onClick={() => {
                hapticTap();
                flushProgressNow().finally(() => onClose?.());
              }}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px]"
              style={{ color: themeTokens.text }}
            >
              <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
            </button>
            <div className="min-w-0">
              <p className="font-editorial truncate text-sm font-semibold leading-tight">
                {book?.title || 'Leitor'}
              </p>
              <p className="truncate text-[11px]" style={{ color: themeTokens.muted }}>
                {progressSnapshot.chapterTitle}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {toc.length > 0 && (
              <button
                type="button"
                aria-label="Abrir sumário"
                onClick={() => {
                  hapticTap();
                  setActiveSheet('toc');
                }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px]"
                style={{ color: themeTokens.text }}
              >
                <List className="h-5 w-5" strokeWidth={1.6} />
              </button>
            )}

            {book?.format !== 'cbz' && (
              <button
                type="button"
                aria-label="Buscar dentro do livro"
                data-testid="reader-search-btn"
                onClick={() => {
                  hapticTap();
                  setActiveSheet('search');
                }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px]"
                style={{ color: themeTokens.text }}
              >
                <Search className="h-5 w-5" strokeWidth={1.6} />
              </button>
            )}

            <button
              type="button"
              aria-label={isCurrentBookmarked ? 'Remover marcador desta página' : 'Marcar esta página'}
              onClick={() => handleToggleBookmark()}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px]"
              style={{ color: isCurrentBookmarked ? themeTokens.accent : themeTokens.text }}
            >
              <Bookmark
                className="h-5 w-5"
                strokeWidth={1.6}
                fill={isCurrentBookmarked ? 'currentColor' : 'none'}
              />
            </button>

            <button
              type="button"
              aria-label="Destaques, marcadores e vocabulário"
              onClick={() => {
                hapticTap();
                setActiveSheet('notes');
              }}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px]"
              style={{ color: themeTokens.text }}
            >
              <Highlighter className="h-5 w-5" strokeWidth={1.6} />
            </button>

            <button
              type="button"
              aria-label="Aparência, luz e tipografia"
              data-testid="reader-appearance-btn"
              onClick={() => {
                hapticTap();
                setActiveSheet('appearance');
              }}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px]"
              style={{ color: themeTokens.text }}
            >
              <SlidersHorizontal className="h-5 w-5" strokeWidth={1.6} />
            </button>
          </div>
        </header>
      )}

      {/* Palco 100% dedicado à leitura */}
      <main
        ref={stageRef}
        className="relative flex-1 overflow-hidden"
        style={{ backgroundColor: themeTokens.background }}
        onPointerDown={(e) => {
          if (book?.format !== 'epub') {
            const rect = stageRef.current?.getBoundingClientRect();
            const relX = rect ? e.clientX - rect.left : e.clientX;
            const relY = rect ? e.clientY - rect.top : e.clientY;
            const isInteractive = Boolean(
              e.target?.closest?.('a, button, input, select, textarea')
            );
            handleGesturePointerDown(relX, relY, { isInteractiveTarget: isInteractive });
          }
        }}
        onPointerMove={(e) => {
          if (book?.format !== 'epub') {
            const rect = stageRef.current?.getBoundingClientRect();
            const relX = rect ? e.clientX - rect.left : e.clientX;
            const relY = rect ? e.clientY - rect.top : e.clientY;
            handleGesturePointerMove(relX, relY);
          }
        }}
        onPointerCancel={() => {
          if (book?.format !== 'epub') {
            handleGesturePointerCancel();
          }
        }}
        onPointerUp={(e) => {
          if (book?.format !== 'epub') {
            const rect = stageRef.current?.getBoundingClientRect();
            const relX = rect ? e.clientX - rect.left : e.clientX;
            const relY = rect ? e.clientY - rect.top : e.clientY;
            handleGesturePointerUp(relX, relY);
          }
        }}
      >
        {bookmarkFeedback && (
          <div
            role="status"
            aria-live="polite"
            data-testid="reader-bookmark-feedback"
            className="pointer-events-none absolute right-3 top-3 z-20 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-sm"
            style={{
              backgroundColor: themeTokens.surface,
              borderColor: themeTokens.border,
              color: themeTokens.text,
            }}
          >
            <Bookmark
              className="h-3.5 w-3.5 shrink-0"
              strokeWidth={1.75}
              style={{ color: themeTokens.accent }}
              fill={bookmarkFeedback === 'Marcador salvo' ? themeTokens.accent : 'none'}
            />
            <span>{bookmarkFeedback}</span>
          </div>
        )}
        {jumpReturnPoint && !loading && !loadError && (
          <div
            data-testid="reader-return-jump-chip"
            className={`absolute left-3 z-20 inline-flex items-center overflow-hidden rounded-full border shadow-sm ${
              hudOpen ? 'bottom-28' : 'bottom-3'
            }`}
            style={{
              backgroundColor: themeTokens.surface,
              borderColor: themeTokens.border,
              color: themeTokens.text,
            }}
          >
            <button
              type="button"
              onClick={handleReturnToJumpOrigin}
              className="inline-flex min-h-[44px] items-center gap-1.5 pl-3.5 pr-2.5 text-xs font-medium tabular-nums"
              style={{ color: themeTokens.text }}
            >
              <Undo2
                className="h-3.5 w-3.5 shrink-0"
                strokeWidth={1.75}
                style={{ color: themeTokens.accent }}
              />
              <span>{formatReturnChipLabel(jumpReturnPoint, prefs.readingMode)}</span>
            </button>
            <button
              type="button"
              aria-label="Dispensar voltar onde estava"
              onClick={() => setJumpReturnPoint(null)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center border-l"
              style={{ borderColor: themeTokens.border, color: themeTokens.muted }}
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>
        )}
        {loading ? (
          <div
            aria-busy="true"
            className="mx-auto flex h-full max-w-md flex-col justify-center gap-4 px-6"
          >
            <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: themeTokens.muted }}>
              Abrindo livro...
            </p>
            <NativeSkeleton variant="row" count={4} />
            <button
              type="button"
              aria-label="Cancelar abertura do livro"
              onClick={() => onClose?.()}
              className="inline-flex min-h-[44px] self-start items-center gap-1.5 rounded-[6px] border px-4 text-xs font-semibold"
              style={{ borderColor: themeTokens.border, color: themeTokens.text }}
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
              <span>Cancelar</span>
            </button>
          </div>
        ) : drmBlocked ? (
          <div className="mx-auto flex h-full max-w-md flex-col items-start justify-center gap-4 px-6">
            <div
              data-testid="reader-drm-blocked-card"
              className="w-full rounded-[12px] border p-4 space-y-3"
              style={{
                backgroundColor: themeTokens.surface,
                borderColor: themeTokens.border,
              }}
            >
              <div className="flex items-center gap-2">
                <Lock className="h-5 w-5 shrink-0" strokeWidth={1.6} style={{ color: themeTokens.accent }} />
                <p className="text-sm font-semibold">
                  Protegido (DRM · {drmBlocked.drmType})
                </p>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: themeTokens.muted }}>
                {drmBlocked.message}
              </p>
              <p className="text-[11px] leading-relaxed" style={{ color: themeTokens.muted }}>
                O livro continua na sua Biblioteca: você ainda pode catalogar no Catálogo e atualizar páginas manualmente.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  data-testid="reader-copy-diagnostics-btn"
                  onClick={async () => {
                    hapticTap();
                    const { formatEpubDiagnosticsReport } = await import('../services/epubInspector.js');
                    const report = formatEpubDiagnosticsReport(epubInspection, {
                      book,
                      engineId: activeEpubEngine,
                      errorMessage: drmBlocked.message,
                    });
                    await navigator?.clipboard?.writeText?.(report).catch(() => {});
                    showToast({ message: 'Diagnóstico copiado (sem conteúdo do livro).', type: 'success' });
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border px-3.5 text-xs font-semibold"
                  style={{ borderColor: themeTokens.border, color: themeTokens.text }}
                >
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Copiar diagnóstico</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border px-3.5 text-xs font-semibold"
                  style={{ borderColor: themeTokens.border, color: themeTokens.text }}
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Reinspecionar</span>
                </button>
                <button
                  type="button"
                  onClick={() => onClose?.()}
                  className="min-h-[44px] rounded-[6px] px-4 text-xs font-semibold"
                  style={{
                    backgroundColor: themeTokens.accent,
                    color: themeTokens.background,
                  }}
                >
                  Voltar à Biblioteca
                </button>
              </div>
            </div>
          </div>
        ) : loadError ? (
          <div className="mx-auto flex h-full max-w-md flex-col items-start justify-center gap-4 px-6">
            <div
              data-testid="reader-error-fallback-card"
              className="w-full rounded-[12px] border p-4 space-y-3"
              style={{
                backgroundColor: themeTokens.surface,
                borderColor: themeTokens.border,
              }}
            >
              <div className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 shrink-0" strokeWidth={1.5} style={{ color: themeTokens.accent }} />
                <p className="text-sm font-semibold">
                  {book?.format === 'epub'
                    ? 'Este livro não abriu bem.'
                    : 'Não foi possível abrir este livro.'}
                </p>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: themeTokens.muted }}>
                {loadError}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                {book?.format === 'epub' && book?.hasLocalFile !== false && (
                  <button
                    type="button"
                    data-testid="reader-fallback-engine-btn"
                    onClick={() =>
                      handleSwitchEpubEngine(getAlternateEpubEngineId(activeEpubEngine))
                    }
                    className="min-h-[44px] flex-1 rounded-[6px] px-4 text-xs font-semibold"
                    style={{
                      backgroundColor: themeTokens.accent,
                      color: themeTokens.background,
                    }}
                  >
                    Tentar com o outro motor ({getEpubEngineMeta(getAlternateEpubEngineId(activeEpubEngine)).shortLabel})
                  </button>
                )}
                {book?.format === 'epub' && (
                  <button
                    type="button"
                    data-testid="reader-copy-diagnostics-btn"
                    onClick={async () => {
                      hapticTap();
                      const { formatEpubDiagnosticsReport } = await import('../services/epubInspector.js');
                      const report = formatEpubDiagnosticsReport(epubInspection, {
                        book,
                        engineId: activeEpubEngine,
                        errorMessage: loadError,
                      });
                      await navigator?.clipboard?.writeText?.(report).catch(() => {});
                      showToast({ message: 'Diagnóstico copiado (sem conteúdo do livro).', type: 'success' });
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border px-3.5 text-xs font-semibold"
                    style={{ borderColor: themeTokens.border, color: themeTokens.text }}
                  >
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Copiar diagnóstico</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="min-h-[44px] rounded-[6px] border px-4 text-xs font-semibold"
                  style={{ borderColor: themeTokens.border, color: themeTokens.text }}
                >
                  Tentar novamente
                </button>
                <button
                  type="button"
                  onClick={() => onClose?.()}
                  className="min-h-[44px] rounded-[6px] border px-4 text-xs font-semibold"
                  style={{ borderColor: themeTokens.border, color: themeTokens.muted }}
                >
                  Voltar à Biblioteca
                </button>
              </div>
            </div>
          </div>
        ) : book?.format === 'epub' ? (
          <div className="relative h-full w-full">
            {(engineWarning || approximateNotice) && (
              <div
                data-testid="reader-engine-status-banner"
                className="absolute left-3 right-3 top-2 z-20 mx-auto flex max-w-lg flex-wrap items-center justify-between gap-2 rounded-[12px] border px-3 py-2 text-xs"
                style={{
                  backgroundColor: themeTokens.surface,
                  borderColor: themeTokens.border,
                  color: themeTokens.text,
                }}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  {engineWarning && (
                    <p className="font-semibold">
                      Este livro não abriu bem. {engineWarning.message}
                    </p>
                  )}
                  {approximateNotice && (
                    <p style={{ color: themeTokens.muted }}>{approximateNotice}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {engineWarning && (
                    <button
                      type="button"
                      data-testid="reader-banner-fallback-btn"
                      onClick={() =>
                        handleSwitchEpubEngine(getAlternateEpubEngineId(activeEpubEngine))
                      }
                      className="min-h-[44px] rounded-[6px] px-3 text-xs font-semibold"
                      style={{
                        backgroundColor: themeTokens.accent,
                        color: themeTokens.background,
                      }}
                    >
                      Tentar com o outro motor
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Dispensar aviso do motor"
                    onClick={() => {
                      setEngineWarning(null);
                      setApproximateNotice('');
                    }}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px]"
                    style={{ color: themeTokens.muted }}
                  >
                    <X className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            )}

            <iframe
              ref={iframeRef}
              title={`Conteúdo de ${book.title}`}
              sandbox="allow-same-origin"
              srcDoc={epubSrcDoc}
              onLoad={handleIframeLoad}
              className="block h-full w-full border-0"
              style={{ backgroundColor: themeTokens.background }}
            />
          </div>
        ) : book?.format === 'pdf' ? (
          <div
            className="flex h-full w-full items-center justify-center overflow-auto p-2"
            style={{
              transform: `translate3d(${dragOffsetX}px, 0, 0)`,
              opacity: fixedPageFading ? 0.28 : 1,
              transition:
                !isDragging && effectivePageAnimation === 'slide'
                  ? 'transform 150ms cubic-bezier(0.2, 0.9, 0.3, 1)'
                  : !isDragging && effectivePageAnimation === 'fade'
                    ? 'opacity 160ms ease-out'
                    : 'none',
            }}
          >
            {pdfPageDataUrls[fixedPageIndex] ? (
              <img
                src={pdfPageDataUrls[fixedPageIndex]}
                alt={`Página ${fixedPageIndex + 1} de ${book.title}`}
                draggable={false}
                className="max-h-full max-w-full object-contain"
                style={{ filter: themeTokens.pdfCanvasFilter }}
              />
            ) : (
              <p className="text-xs tabular-nums" style={{ color: themeTokens.muted }}>
                Renderizando página {fixedPageIndex + 1}...
              </p>
            )}
          </div>
        ) : book?.format === 'cbz' ? (
          <div
            className="flex h-full w-full items-center justify-center overflow-hidden p-1"
            style={{
              transform: `translate3d(${dragOffsetX}px, 0, 0)`,
              opacity: fixedPageFading ? 0.28 : 1,
              transition:
                !isDragging && effectivePageAnimation === 'slide'
                  ? 'transform 150ms cubic-bezier(0.2, 0.9, 0.3, 1)'
                  : !isDragging && effectivePageAnimation === 'fade'
                    ? 'opacity 160ms ease-out'
                    : 'none',
            }}
          >
            {cbzCurrentUrl ? (
              <img
                src={cbzCurrentUrl}
                alt={`Página ${fixedPageIndex + 1} de ${book.title}`}
                draggable={false}
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <p className="text-xs tabular-nums" style={{ color: themeTokens.muted }}>
                Carregando página {fixedPageIndex + 1}...
              </p>
            )}
          </div>
        ) : null}
      </main>

      {/* Popover de Seleção (Destaque em 3 estilos + Dicionário / Vocabulário) */}
      {selectionState && (
        <aside
          data-testid="reader-selection-popover"
          className="fixed bottom-12 left-3 right-3 z-40 mx-auto max-w-lg rounded-[12px] border p-3.5 space-y-3"
          style={{
            backgroundColor: themeTokens.surface,
            borderColor: themeTokens.border,
            color: themeTokens.text,
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <p className="line-clamp-2 text-xs italic" style={{ color: themeTokens.muted }}>
              “{selectionState.text}”
            </p>
            <button
              type="button"
              aria-label="Fechar seleção"
              onClick={() => {
                setSelectionState(null);
                setDictState(null);
              }}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px]"
              style={{ color: themeTokens.muted }}
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          {/* Dicionário para seleção de 1 palavra */}
          {dictState && (
            <div
              className="rounded-[6px] border p-2.5 space-y-2"
              style={{ borderColor: themeTokens.border, backgroundColor: themeTokens.background }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: themeTokens.muted }}>
                  Dicionário ({dictState.lang.toUpperCase()})
                  {dictState.result?.fromCache ? ' · Offline' : ''}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Consultar em Português"
                    onClick={() => handleRetryDictionaryInLang('pt')}
                    className="min-h-[44px] min-w-[44px] rounded-[6px] border px-2 text-[11px] font-semibold"
                    style={{
                      borderColor: dictState.lang === 'pt' ? themeTokens.accent : themeTokens.border,
                      color: dictState.lang === 'pt' ? themeTokens.accent : themeTokens.muted,
                    }}
                  >
                    PT
                  </button>
                  <button
                    type="button"
                    aria-label="Consultar em Inglês"
                    onClick={() => handleRetryDictionaryInLang('en')}
                    className="min-h-[44px] min-w-[44px] rounded-[6px] border px-2 text-[11px] font-semibold"
                    style={{
                      borderColor: dictState.lang === 'en' ? themeTokens.accent : themeTokens.border,
                      color: dictState.lang === 'en' ? themeTokens.accent : themeTokens.muted,
                    }}
                  >
                    EN
                  </button>
                </div>
              </div>

              {dictState.loading ? (
                <p className="text-xs" style={{ color: themeTokens.muted }}>
                  Consultando dicionário...
                </p>
              ) : dictState.result?.ok ? (
                <div className="space-y-2">
                  <p className="text-xs font-semibold">
                    {dictState.result.word}
                    {dictState.result.phonetic ? ` · ${dictState.result.phonetic}` : ''}
                  </p>
                  <p className="text-xs leading-relaxed">
                    {dictState.result.definitions[0]?.partOfSpeech
                      ? `(${dictState.result.definitions[0].partOfSpeech}) `
                      : ''}
                    {dictState.result.definitions[0]?.definition}
                  </p>
                  <button
                    type="button"
                    onClick={handleSaveVocabularyWord}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border px-3 text-xs font-semibold"
                    style={{ borderColor: themeTokens.accent, color: themeTokens.accent }}
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Salvar palavra no vocabulário</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs" style={{ color: themeTokens.muted }}>
                    {dictState.result?.error || 'Palavra não encontrada no dicionário.'}
                  </p>
                  {(() => {
                    const fallbackUrl =
                      dictState.result?.wiktionaryUrl ||
                      buildWiktionaryFallbackUrl(selectionState?.text || '', dictState.lang);
                    if (!fallbackUrl) return null;
                    return (
                      <a
                        href={fallbackUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border px-3 text-xs font-semibold"
                        style={{ borderColor: themeTokens.border, color: themeTokens.text }}
                      >
                        <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Abrir no Wiktionary</span>
                      </a>
                    );
                  })()}
                </div>
              )}
            </div>
          )}

          {/* 3 estilos sólidos de destaque + nota opcional */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              {HIGHLIGHT_STYLE_OPTIONS.map((opt) => {
                const isSelected = highlightStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-label={`Estilo de destaque ${opt.label}`}
                    aria-pressed={isSelected}
                    onClick={() => setHighlightStyle(opt.id)}
                    className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border text-xs font-semibold"
                    style={{
                      backgroundColor: themeTokens.highlights[opt.id],
                      borderColor: isSelected ? themeTokens.accent : themeTokens.border,
                      color: themeTokens.text,
                    }}
                  >
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={highlightNote}
                onChange={(e) => setHighlightNote(e.target.value)}
                placeholder="Adicionar nota opcional..."
                aria-label="Nota opcional do destaque"
                className="min-h-[44px] flex-1 rounded-[6px] border px-3 text-xs focus:outline-none"
                style={{
                  backgroundColor: themeTokens.background,
                  borderColor: themeTokens.border,
                  color: themeTokens.text,
                }}
              />
              <button
                type="button"
                onClick={handleSaveHighlight}
                className="min-h-[44px] shrink-0 rounded-[6px] px-4 text-xs font-semibold"
                style={{
                  backgroundColor: themeTokens.accent,
                  color: themeTokens.background,
                }}
              >
                Destacar
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                data-testid="reader-selection-vocab-btn"
                onClick={async () => {
                  if (dictState?.result?.ok) {
                    await handleSaveVocabularyWord();
                    return;
                  }
                  if (!book || !selectionState?.text) return;
                  const cleanTerm = String(selectionState.text).trim().slice(0, 80);
                  const outcome = addWordToVocabularyList(book.vocabulary, {
                    word: cleanTerm,
                    definition: '',
                    context: selectionState.context || selectionState.text,
                    lang: resolveDictionaryLanguage(book),
                  });
                  const res = await updateBookFileMetadata(book.id, {
                    vocabulary: outcome.vocabulary,
                  });
                  if (res?.ok) {
                    setBook((prev) =>
                      prev ? { ...prev, vocabulary: outcome.vocabulary } : prev
                    );
                    hapticSuccess();
                    showToast({
                      message: outcome.added
                        ? `“${cleanTerm}” salva no vocabulário.`
                        : `“${cleanTerm}” já estava no vocabulário.`,
                      type: 'success',
                    });
                    onBookUpdated?.();
                  }
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border px-3 text-xs font-semibold"
                style={{ borderColor: themeTokens.border, color: themeTokens.text }}
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                <span>Vocabulário</span>
              </button>

              <button
                type="button"
                data-testid="reader-selection-share-btn"
                onClick={async () => {
                  if (!selectionState?.text) return;
                  hapticTap();
                  const excerpt = String(selectionState.text).trim();
                  const attribution = [book?.title, book?.author].filter(Boolean).join(' · ');
                  const formatted = attribution ? `“${excerpt}” — ${attribution}` : `“${excerpt}”`;
                  setSelectionState(null);
                  setDictState(null);
                  if (typeof onShareExcerpt === 'function') {
                    await flushProgressNow().catch(() => {});
                    onShareExcerpt({
                      text: excerpt,
                      formatted,
                      book,
                      catalogWork,
                    });
                    return;
                  }
                  try {
                    await navigator?.clipboard?.writeText?.(formatted);
                    showToast({ message: 'Citação copiada para compartilhar.', type: 'success' });
                  } catch {
                    showToast({ message: 'Não foi possível copiar a citação.', type: 'info' });
                  }
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border px-3 text-xs font-semibold"
                style={{ borderColor: themeTokens.border, color: themeTokens.text }}
              >
                <Share2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                <span>Compartilhar</span>
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* HUD Inferior (aparece apenas quando HUD está aberto) */}
      {hudOpen && !loading && !loadError && (
        <div
          data-testid="reader-bottom-hud"
          className="fixed bottom-9 left-0 right-0 z-30 border-t px-4 py-2.5 space-y-2 transition-opacity duration-150 motion-reduce:transition-none"
          style={{
            backgroundColor: themeTokens.surface,
            borderColor: themeTokens.border,
            color: themeTokens.text,
          }}
        >
          {/* Barra de progresso fina + resumo em tabular-nums (ou prévia durante o arraste do scrubber) */}
          <div className="space-y-1.5">
            {activeScrubPreview ? (
              <div
                data-testid="reader-scrubber-preview"
                className="flex items-center justify-between gap-2 text-[11px] font-semibold tabular-nums"
                style={{ color: themeTokens.accent }}
              >
                <span className="truncate">{activeScrubPreview.chapterTitle}</span>
                <span className="shrink-0">
                  {book?.format === 'epub' && prefs.readingMode === 'scroll'
                    ? `${Math.round(activeScrubPreview.progressPct)}%`
                    : `Pág. ${activeScrubPreview.estimatedPage} · ${Math.round(activeScrubPreview.progressPct)}%`}
                </span>
              </div>
            ) : (
              <div
                data-testid="reader-hud-progress-label"
                className="flex items-center justify-between gap-2 text-[11px] tabular-nums"
                style={{ color: themeTokens.muted }}
              >
                <span className="truncate">{formattedProgressLine}</span>
                <span className="shrink-0">
                  Cap. {progressSnapshot.timeRemaining.chapterLabel} · Livro{' '}
                  {progressSnapshot.timeRemaining.bookLabel}
                </span>
              </div>
            )}
            <div
              data-testid="reader-thin-progress-bar"
              className="h-1 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: themeTokens.border }}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.max(
                    0,
                    Math.min(
                      100,
                      scrubPreviewPct !== null ? scrubPreviewPct : progressSnapshot.progressPct
                    )
                  )}%`,
                  backgroundColor: themeTokens.accent,
                }}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Página anterior"
              onClick={goBackwardPage}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] border"
              style={{ borderColor: themeTokens.border, color: themeTokens.text }}
            >
              <ChevronLeft className="h-5 w-5" strokeWidth={1.6} />
            </button>

            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={
                scrubPreviewPct !== null
                  ? scrubPreviewPct
                  : Math.round(progressSnapshot.progressPct)
              }
              onPointerDown={handleScrubPointerStart}
              onChange={(e) => handleScrubChange(e.target.value)}
              onPointerUp={(e) => handleScrubPointerEnd(e.currentTarget.value)}
              onPointerCancel={() => handleScrubPointerEnd()}
              onKeyUp={(e) => handleScrubPointerEnd(e.currentTarget.value)}
              aria-label="Posição de leitura no livro"
              className="min-h-[44px] flex-1 cursor-pointer accent-current"
              style={{ color: themeTokens.accent }}
            />

            <button
              type="button"
              aria-label="Próxima página"
              onClick={goForwardPage}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] border"
              style={{ borderColor: themeTokens.border, color: themeTokens.text }}
            >
              <ChevronRight className="h-5 w-5" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      )}

      {/* Rodapé discreto de capítulo (acompanha auto-ocultação do HUD em tabular-nums) */}
      <footer
        data-testid="reader-footer-status"
        data-hud-visible={hudOpen ? 'true' : 'false'}
        className={`flex h-9 shrink-0 items-center justify-between gap-2 border-t px-3 text-[11px] tabular-nums transition-opacity duration-150 motion-reduce:transition-none ${
          hudOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        style={{
          backgroundColor: themeTokens.background,
          borderColor: themeTokens.border,
          color: themeTokens.muted,
        }}
      >
        <span data-testid="reader-chapter-footer" className="truncate">
          {chapterFooterLine || formattedProgressLine}
        </span>
        <span className="shrink-0">
          Livro {tocProModel.bookRemainingLabel}
        </span>
      </footer>

      {/* Folha 1: Aparência, Luz e Tipografia */}
      <NativeSheet
        isOpen={activeSheet === 'appearance'}
        onClose={() => setActiveSheet(null)}
        title="Aparência e leitura"
        cancelLabel="Fechar"
      >
        <div className="space-y-5">
          {/* 4 Temas */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">Tema</p>
            <NativeSegmentedControl
              ariaLabel="Tema de leitura"
              value={prefs.theme}
              onChange={(val) => updatePrefs({ theme: val })}
              options={THEME_OPTIONS}
            />
          </div>

          {/* Filtro de luz quente (0%..60%) e brilho interno (0%..65%) */}
          <div className="space-y-3 border-t border-line pt-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="reader-warmth-slider" className="font-medium text-ink">
                  Luz quente
                </label>
                <span className="font-semibold tabular-nums text-muted">{prefs.warmth}%</span>
              </div>
              <input
                id="reader-warmth-slider"
                type="range"
                min={0}
                max={60}
                step={1}
                value={prefs.warmth}
                onChange={(e) => updatePrefs({ warmth: Number(e.target.value) })}
                className="min-h-[44px] w-full cursor-pointer accent-accent"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="reader-dimmer-slider" className="font-medium text-ink">
                  Brilho interno (escurecer)
                </label>
                <span className="font-semibold tabular-nums text-muted">{prefs.dimmer}%</span>
              </div>
              <input
                id="reader-dimmer-slider"
                type="range"
                min={0}
                max={65}
                step={1}
                value={prefs.dimmer}
                onChange={(e) => updatePrefs({ dimmer: Number(e.target.value) })}
                className="min-h-[44px] w-full cursor-pointer accent-accent"
              />
            </div>
          </div>

          {/* Modo de navegação */}
          <div className="space-y-3 border-t border-line pt-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Navegação
            </p>
            <NativeSegmentedControl
              ariaLabel="Modo de navegação"
              value={prefs.readingMode}
              onChange={(val) => updatePrefs({ readingMode: val })}
              options={[
                { value: 'swipe', label: 'Paginado' },
                { value: 'scroll', label: 'Rolagem Contínua' },
              ]}
            />
            {prefs.readingMode === 'swipe' && (
              <>
                <div data-testid="reader-gesture-mode-control" className="space-y-1.5">
                  <p className="text-xs font-medium text-muted">Gestos de virada</p>
                  <NativeSegmentedControl
                    ariaLabel="Gestos de virada de página"
                    value={prefs.gestureMode}
                    onChange={(val) => updatePrefs({ gestureMode: val })}
                    options={READER_GESTURE_MODES.map((g) => ({
                      value: g.id,
                      label: g.label,
                    }))}
                  />
                </div>
                <div data-testid="reader-page-animation-control" className="space-y-1.5">
                  <p className="text-xs font-medium text-muted">Animação de virada</p>
                  <NativeSegmentedControl
                    ariaLabel="Animação de virada de página"
                    value={prefs.pageAnimation}
                    onChange={(val) => updatePrefs({ pageAnimation: val })}
                    options={READER_PAGE_ANIMATIONS.map((a) => ({
                      value: a.id,
                      label: a.label,
                    }))}
                  />
                </div>
              </>
            )}
            <div data-testid="reader-wakelock-control" className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted">Manter tela acesa</p>
                {!wakeLockSupported && (
                  <span className="text-[11px] text-subtle">Indisponível neste navegador</span>
                )}
              </div>
              <NativeSegmentedControl
                ariaLabel="Manter tela acesa durante a leitura"
                value={prefs.keepScreenAwake ? 'on' : 'off'}
                onChange={(val) => updatePrefs({ keepScreenAwake: val === 'on' })}
                options={[
                  { value: 'on', label: 'Ativa' },
                  { value: 'off', label: 'Desligada' },
                ]}
              />
            </div>
            {book?.format === 'cbz' && (
              <div className="pt-2 space-y-1.5">
                <p className="text-xs font-medium text-muted">Direção Mangá / HQ</p>
                <NativeSegmentedControl
                  ariaLabel="Direção de leitura do CBZ"
                  value={prefs.mangaDirection}
                  onChange={(val) => updatePrefs({ mangaDirection: val })}
                  options={[
                    { value: 'rtl', label: 'Mangá (Dir → Esq)' },
                    { value: 'ltr', label: 'HQ (Esq → Dir)' },
                  ]}
                />
              </div>
            )}
          </div>

          {/* Linha informativa enxuta do motor atual (escolha por livro nos detalhes; padrão global em Configurações da Biblioteca) */}
          {book?.format === 'epub' && (
            <div
              data-testid="reader-current-engine-line"
              className="flex items-center justify-between gap-2 border-t border-line pt-3 text-xs"
            >
              <span className="text-muted">Motor atual</span>
              <span className="font-medium text-ink">
                {getEpubEngineMeta(activeEpubEngine).name}
                {' · '}
                <span className="text-subtle">
                  {engineSource === 'book' ? 'este livro' : 'padrão'}
                </span>
              </span>
            </div>
          )}

          {/* Tipografia (EPUB; desabilitada com rótulo claro em PDF/CBZ) */}
          <div className="space-y-3 border-t border-line pt-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                Tipografia
              </p>
              {isFixedLayout && (
                <span className="text-[11px] text-subtle">
                  {book?.format === 'pdf'
                    ? 'Não se aplica a PDF (layout fixo)'
                    : 'Não se aplica a imagens CBZ'}
                </span>
              )}
            </div>

            <div className={isFixedLayout ? 'pointer-events-none opacity-45 space-y-3' : 'space-y-3'}>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isFixedLayout || currentFontIdx <= 0}
                  aria-label="Diminuir tamanho da fonte"
                  onClick={() =>
                    updatePrefs({
                      fontSize: READER_FONT_SIZE_STEPS[Math.max(0, currentFontIdx - 1)],
                    })
                  }
                  className="min-h-[44px] min-w-[44px] rounded-[6px] border border-line bg-app px-3 text-sm font-semibold text-ink disabled:opacity-40"
                >
                  A-
                </button>
                <span className="flex-1 text-center text-xs font-semibold tabular-nums text-ink">
                  {prefs.fontSize} px
                </span>
                <button
                  type="button"
                  disabled={
                    isFixedLayout || currentFontIdx >= READER_FONT_SIZE_STEPS.length - 1
                  }
                  aria-label="Aumentar tamanho da fonte"
                  onClick={() =>
                    updatePrefs({
                      fontSize:
                        READER_FONT_SIZE_STEPS[
                          Math.min(READER_FONT_SIZE_STEPS.length - 1, currentFontIdx + 1)
                        ],
                    })
                  }
                  className="min-h-[44px] min-w-[44px] rounded-[6px] border border-line bg-app px-3 text-sm font-semibold text-ink disabled:opacity-40"
                >
                  A+
                </button>
                <button
                  type="button"
                  disabled={isFixedLayout}
                  onClick={() => {
                    const ideal = computeIdealFontSizeForWidth({
                      viewportWidthPx: stageSize.width,
                      marginPreset: prefs.marginPreset,
                      fontFamily: prefs.fontFamily,
                    });
                    updatePrefs({ fontSize: ideal.fontSize });
                    showToast({
                      message: `Ajustado para ${ideal.fontSize} px (~${Math.round(ideal.estimatedWordsPerLine)} palavras/linha).`,
                      type: 'info',
                    });
                  }}
                  className="min-h-[44px] rounded-[6px] border border-line bg-app px-2.5 text-[11px] font-semibold text-ink"
                >
                  8–12 palavras
                </button>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted">Entrelinha</p>
                <NativeSegmentedControl
                  ariaLabel="Entrelinha"
                  value={String(prefs.lineHeight)}
                  onChange={(val) => updatePrefs({ lineHeight: Number(val) })}
                  options={READER_LINE_HEIGHTS.map((lh) => ({
                    value: String(lh),
                    label: lh.toFixed(1),
                  }))}
                />
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted">Margem lateral</p>
                <NativeSegmentedControl
                  ariaLabel="Margem lateral"
                  value={prefs.marginPreset}
                  onChange={(val) => updatePrefs({ marginPreset: val })}
                  options={READER_MARGIN_PRESETS.map((m) => ({
                    value: m.id,
                    label: m.label,
                  }))}
                />
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted">Família tipográfica</p>
                <NativeSegmentedControl
                  ariaLabel="Família de fonte"
                  value={prefs.fontFamily}
                  onChange={(val) => updatePrefs({ fontFamily: val })}
                  options={READER_FONT_FAMILIES.map((f) => ({
                    value: f.id,
                    label: f.label,
                  }))}
                />
              </div>

              <div data-testid="reader-text-align-control" className="space-y-1.5">
                <p className="text-xs font-medium text-muted">Alinhamento</p>
                <NativeSegmentedControl
                  ariaLabel="Alinhamento do texto"
                  value={prefs.textAlign}
                  onChange={(val) => updatePrefs({ textAlign: val })}
                  options={READER_TEXT_ALIGNS.map((a) => ({
                    value: a.id,
                    label: a.label,
                  }))}
                />
              </div>

              <div data-testid="reader-hyphenation-control" className="space-y-1.5">
                <p className="text-xs font-medium text-muted">Hifenização</p>
                <NativeSegmentedControl
                  ariaLabel="Hifenização automática"
                  value={prefs.hyphenation ? 'on' : 'off'}
                  onChange={(val) => updatePrefs({ hyphenation: val === 'on' })}
                  options={[
                    { value: 'on', label: 'Ativa' },
                    { value: 'off', label: 'Desligada' },
                  ]}
                />
              </div>
            </div>
          </div>

          {/* Link enxuto para demais ajustes (tempo de leitura e motor padrão vivem em Configurações da Biblioteca) */}
          <div className="border-t border-line pt-3">
            {typeof onOpenLibrarySettings === 'function' ? (
              <button
                type="button"
                data-testid="reader-more-library-settings-link"
                onClick={() => {
                  setActiveSheet(null);
                  onOpenLibrarySettings();
                }}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[8px] border border-line bg-app px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent"
              >
                <span>Mais em Configurações da Biblioteca</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.5} />
              </button>
            ) : (
              <p
                data-testid="reader-more-library-settings-link"
                className="text-center text-[11px] text-subtle"
              >
                Mais em Configurações da Biblioteca
              </p>
            )}
          </div>
        </div>
      </NativeSheet>

      {/* Folha 2: Sumário Interativo (TOC + Progresso e Tempo Restante) */}
      <NativeSheet
        isOpen={activeSheet === 'toc'}
        onClose={() => setActiveSheet(null)}
        title="Sumário"
        cancelLabel="Fechar"
      >
        {toc.length === 0 ? (
          <p className="py-4 text-xs text-muted">Este livro não possui sumário embutido.</p>
        ) : (
          <div className="space-y-4">
            {book?.format === 'epub' && (
              <div
                data-testid="reader-toc-summary"
                className="space-y-2 rounded-[12px] border border-line bg-card p-3.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                  <span className="font-semibold text-ink">
                    Cap. {tocProModel.currentChapterNumber}/{tocProModel.totalChapters} ·{' '}
                    {Math.round(progressSnapshot.progressPct)}% concluído
                  </span>
                  <span className="text-[11px] text-muted">
                    {tocProModel.wpm} pal/min
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-150 motion-reduce:transition-none"
                    style={{
                      width: `${Math.max(0, Math.min(100, Math.round(progressSnapshot.progressPct)))}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted">
                  <span>Capítulo: {tocProModel.chapterRemainingLabel}</span>
                  <span>Livro restante: {tocProModel.bookRemainingLabel}</span>
                </div>
              </div>
            )}

            <NativeGroupedList header={`Capítulos (${toc.length})`}>
              {(book?.format === 'epub' ? tocProModel.entries : toc).map((entry) => {
                const isActive =
                  book?.format === 'epub'
                    ? entry.isActive
                    : entry.pageIndex === fixedPageIndex;
                return (
                  <button
                    key={entry.id}
                    ref={isActive ? activeTocItemRef : null}
                    type="button"
                    aria-current={isActive ? 'true' : undefined}
                    data-testid={isActive ? 'reader-toc-active-item' : undefined}
                    onClick={() => {
                      hapticTap();
                      if (book?.format === 'epub') {
                        jumpToBookPosition({
                          chapterIndex: entry.chapterIndex,
                          charOffset: 0,
                          reason: 'toc',
                        });
                      } else if (entry.pageIndex !== undefined) {
                        jumpToBookPosition({
                          pageIndex: entry.pageIndex,
                          reason: 'toc',
                        });
                      }
                      setActiveSheet(null);
                      setHudOpen(false);
                    }}
                    className={`flex min-h-[48px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs ${
                      isActive ? 'bg-elevated font-semibold text-accent' : 'text-ink hover:bg-app'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {book?.format === 'epub' && entry.isCompleted && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} />
                      )}
                      <span className="truncate">{entry.label}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                      {isActive && (
                        <span className="rounded-[6px] bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-ink">
                          Atual{book?.format === 'epub' ? ` · ${entry.chapterPct}%` : ''}
                        </span>
                      )}
                      {book?.format === 'epub' ? (
                        <span className="text-[11px] text-subtle">
                          {entry.chapterRemainingLabel}
                        </span>
                      ) : (
                        entry.pageIndex !== undefined && (
                          <span className="text-[11px] text-subtle">
                            Pág. {entry.pageIndex + 1}
                          </span>
                        )
                      )}
                    </span>
                  </button>
                );
              })}
            </NativeGroupedList>
          </div>
        )}
      </NativeSheet>

      {/* Folha 3: Busca dentro do livro (EPUB e PDF) */}
      <NativeSheet
        isOpen={activeSheet === 'search' && book?.format !== 'cbz'}
        onClose={() => setActiveSheet(null)}
        title="Buscar no livro"
        cancelLabel="Fechar"
      >
        <div className="space-y-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
              strokeWidth={1.5}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Digite pelo menos 2 letras..."
              aria-label="Termo de busca no livro"
              className="min-h-[44px] w-full rounded-[6px] border border-line bg-app pl-9 pr-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
          </div>

          {searching ? (
            <p className="py-3 text-xs text-muted">Buscando nos capítulos...</p>
          ) : searchQuery.trim().length < 2 ? (
            <p className="py-3 text-xs text-muted">
              A busca indexa os capítulos sob demanda e leva você direto ao trecho escolhido.
            </p>
          ) : searchResults.length === 0 ? (
            <p className="py-3 text-xs text-muted">
              Nenhuma ocorrência encontrada para “{searchQuery.trim()}”.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] tabular-nums text-subtle">
                {searchResults.length} resultado(s)
              </p>
              <div className="max-h-80 divide-y divide-line overflow-y-auto rounded-[12px] border border-line bg-card">
                {searchResults.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    onClick={() => {
                      hapticTap();
                      if (book?.format === 'epub') {
                        jumpToBookPosition({
                          chapterIndex: hit.chapterIndex,
                          charOffset: hit.charOffset || 0,
                          reason: 'search',
                        });
                      } else if (hit.pageIndex !== undefined) {
                        jumpToBookPosition({
                          pageIndex: hit.pageIndex,
                          reason: 'search',
                        });
                      }
                      setActiveSheet(null);
                      setHudOpen(false);
                    }}
                    className="block min-h-[52px] w-full space-y-1 px-3.5 py-2.5 text-left hover:bg-app"
                  >
                    <p className="text-[11px] font-semibold text-accent">{hit.chapterTitle}</p>
                    <p className="text-xs leading-relaxed text-ink">
                      {splitSearchSnippetParts(hit.snippet, searchQuery).map((part, pIdx) =>
                        part.matched ? (
                          <mark
                            key={`${hit.id}-m-${pIdx}`}
                            data-testid="reader-search-hit-mark"
                            className="rounded-[3px] bg-accent/25 px-0.5 font-semibold text-ink"
                          >
                            {part.text}
                          </mark>
                        ) : (
                          <span key={`${hit.id}-t-${pIdx}`}>{part.text}</span>
                        )
                      )}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </NativeSheet>

      {/* Folha 4: Destaques, Marcadores e Vocabulário */}
      <NativeSheet
        isOpen={activeSheet === 'notes'}
        onClose={() => setActiveSheet(null)}
        title="Anotações do livro"
        cancelLabel="Fechar"
      >
        <div className="space-y-4">
          <NativeSegmentedControl
            ariaLabel="Seções de anotações"
            value={notesTab}
            onChange={setNotesTab}
            options={[
              { value: 'highlights', label: `Destaques (${book?.highlights?.length || 0})` },
              { value: 'bookmarks', label: `Marcadores (${book?.bookmarks?.length || 0})` },
              { value: 'vocabulary', label: `Vocabulário (${book?.vocabulary?.length || 0})` },
            ]}
          />

          {notesTab === 'highlights' && (
            <div className="space-y-3">
              {book?.format === 'pdf' && (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={pdfQuickNoteText}
                    onChange={(e) => setPdfQuickNoteText(e.target.value)}
                    placeholder={`Nota rápida na página ${progressSnapshot.currentPage}...`}
                    aria-label="Adicionar nota rápida nesta página"
                    className="min-h-[44px] flex-1 rounded-[6px] border border-line bg-app px-3 text-xs text-ink"
                  />
                  <button
                    type="button"
                    onClick={handleSavePdfQuickNote}
                    className="min-h-[44px] rounded-[6px] bg-accent px-3.5 text-xs font-semibold text-accent-ink"
                  >
                    Salvar
                  </button>
                </div>
              )}

              {(book?.highlights?.length || 0) > 0 && (
                <div className="space-y-1.5">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportBookHighlights('copy')}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink"
                    >
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Copiar para ficha</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportBookHighlights('download')}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink"
                    >
                      <FileText className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Exportar .md</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    data-testid="reader-export-clippings-btn"
                    onClick={() => handleExportBookHighlights('clippings')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] px-2 text-xs font-medium text-muted hover:text-ink"
                  >
                    <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Exportar Clippings (.txt)</span>
                  </button>
                </div>
              )}

              {!book?.highlights || book.highlights.length === 0 ? (
                <p className="py-3 text-xs text-muted">
                  Selecione qualquer trecho durante a leitura para destacar e anotar.
                </p>
              ) : (
                <div className="max-h-72 divide-y divide-line overflow-y-auto rounded-[12px] border border-line bg-card">
                  {book.highlights.map((hl) => {
                    const originLabel = formatHighlightEngineLabel(hl);
                    const fromOtherEngine =
                      book.format === 'epub' &&
                      hl.engine &&
                      hl.engine !== activeEpubEngine;
                    const canJumpHighlight =
                      (book.format === 'epub' && hl.locator?.chapterIndex !== undefined) ||
                      hl.locator?.pageIndex !== undefined;
                    return (
                      <article key={hl.id} className="space-y-1 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums text-subtle">
                          {canJumpHighlight ? (
                            <button
                              type="button"
                              onClick={() => {
                                hapticTap();
                                if (book.format === 'epub' && hl.locator?.chapterIndex !== undefined) {
                                  jumpToBookPosition({
                                    chapterIndex: hl.locator.chapterIndex,
                                    charOffset: hl.locator.charOffset || 0,
                                    reason: 'highlight',
                                  });
                                } else if (hl.locator?.pageIndex !== undefined) {
                                  jumpToBookPosition({
                                    pageIndex: hl.locator.pageIndex,
                                    reason: 'highlight',
                                  });
                                }
                                setActiveSheet(null);
                                setHudOpen(false);
                              }}
                              className="inline-flex min-h-[44px] items-center font-semibold text-accent hover:underline"
                            >
                              {hl.location
                                ? `Ir para Pos. ${hl.location}`
                                : hl.page
                                  ? `Ir para Pág. ${hl.page}`
                                  : 'Ir ao trecho'}
                            </button>
                          ) : (
                            <span>
                              {hl.location
                                ? `Pos. ${hl.location}`
                                : hl.page
                                  ? `Pág. ${hl.page}`
                                  : 'Destaque'}
                            </span>
                          )}
                          {originLabel && (
                            <span className="rounded-[6px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted">
                              {originLabel}
                            </span>
                          )}
                        </div>
                        {hl.text && (
                          <blockquote className="border-l-2 border-accent pl-2.5 text-xs leading-relaxed text-ink">
                            {hl.text}
                          </blockquote>
                        )}
                        {hl.note && <p className="text-xs text-muted">{hl.note}</p>}
                        {fromOtherEngine && (
                          <p className="text-[10px] text-subtle">
                            Criado em {originLabel} · preservado na lista e na exportação .md
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {notesTab === 'bookmarks' && (
            <div className="space-y-2">
              {!book?.bookmarks || book.bookmarks.length === 0 ? (
                <p className="py-3 text-xs text-muted">
                  Nenhum marcador salvo ainda. Toque no ícone de marcador no topo para salvar sua
                  página atual.
                </p>
              ) : (
                <div className="divide-y divide-line rounded-[12px] border border-line bg-card">
                  {book.bookmarks.map((bm) => (
                    <div key={bm.id} className="flex items-center justify-between gap-2 px-3 py-2">
                        <button
                          type="button"
                          onClick={() => {
                            hapticTap();
                            if (book.format === 'epub' && bm.locator?.chapterIndex !== undefined) {
                              jumpToBookPosition({
                                chapterIndex: bm.locator.chapterIndex,
                                charOffset: bm.locator.charOffset || 0,
                                reason: 'bookmark',
                              });
                            } else if (bm.locator?.pageIndex !== undefined) {
                              jumpToBookPosition({
                                pageIndex: bm.locator.pageIndex,
                                reason: 'bookmark',
                              });
                            }
                            setActiveSheet(null);
                            setHudOpen(false);
                          }}
                          className="min-h-[44px] flex-1 space-y-0.5 text-left text-xs font-medium text-ink hover:text-accent"
                        >
                          <span className="block tabular-nums">
                            {bm.label || `Página ${bm.page || 1}`}
                          </span>
                          {bm.excerpt && (
                            <span className="line-clamp-2 block text-[11px] font-normal italic text-muted">
                              “{bm.excerpt}”
                            </span>
                          )}
                          <span className="block text-[10px] tabular-nums text-subtle">
                            {bm.createdAt ? String(bm.createdAt).slice(0, 10) : ''}
                            {bm.engine
                              ? `${bm.createdAt ? ' · ' : ''}Motor: ${getEpubEngineMeta(bm.engine).shortLabel}`
                              : ''}
                          </span>
                        </button>
                      <button
                        type="button"
                        aria-label="Remover marcador"
                        onClick={async () => {
                          const next = (book.bookmarks || []).filter((x) => x.id !== bm.id);
                          await updateBookFileMetadata(book.id, { bookmarks: next });
                          setBook((prev) => (prev ? { ...prev, bookmarks: next } : prev));
                        }}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-muted hover:text-ink"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {notesTab === 'vocabulary' && (
            <div className="space-y-3">
              {!book?.vocabulary || book.vocabulary.length === 0 ? (
                <p className="py-3 text-xs text-muted">
                  Selecione uma palavra durante a leitura para abrir o dicionário e salvar no seu
                  vocabulário.
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted tabular-nums">
                      {book.vocabulary.filter((w) => w?.mastered).length}/{book.vocabulary.length}{' '}
                      dominadas
                    </span>
                    <button
                      type="button"
                      data-testid="reader-vocab-review-btn"
                      onClick={() => {
                        hapticTap();
                        setFlashcardsOpen(true);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-90"
                    >
                      <BookOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
                      <span>Revisar palavras</span>
                    </button>
                  </div>
                  <div className="max-h-72 divide-y divide-line overflow-y-auto rounded-[12px] border border-line bg-card">
                    {book.vocabulary.map((entry) => (
                      <article key={entry.id || entry.word} className="space-y-1 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-ink">{entry.word}</p>
                          {entry.mastered && (
                            <span className="rounded-[6px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-accent">
                              Dominada
                            </span>
                          )}
                        </div>
                        <p className="text-xs leading-relaxed text-muted">{entry.definition}</p>
                        {entry.context && (
                          <p className="text-[11px] italic text-subtle">“{entry.context}”</p>
                        )}
                      </article>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </NativeSheet>

      <Suspense fallback={null}>
        {flashcardsOpen && book && (
          <VocabularyFlashcardsSheet
            isOpen={flashcardsOpen}
            onClose={() => setFlashcardsOpen(false)}
            bookTitle={book.title}
            vocabulary={book.vocabulary || []}
            onUpdateVocabulary={async (nextVocab) => {
              const res = await updateBookFileMetadata(book.id, { vocabulary: nextVocab });
              if (res?.ok) {
                setBook((prev) => (prev ? { ...prev, vocabulary: nextVocab } : prev));
                onBookUpdated?.();
              }
            }}
          />
        )}
      </Suspense>
    </div>
  );
}

export function EinkReaderModal(props) {
  return (
    <ReaderErrorBoundary onClose={props?.onClose}>
      <EinkReaderModalInner {...props} />
    </ReaderErrorBoundary>
  );
}
