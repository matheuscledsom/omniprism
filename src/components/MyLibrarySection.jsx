import {
  AlertCircle,
  ArrowLeft,
  BookmarkPlus,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileText,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List,
  Lock,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Share2,
  SlidersHorizontal,
  Trash2,
  Unlink,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { inferDomainFromWork } from '../config/domainConfig.js';
const LazyCollectionWorldCard = lazy(() =>
  import('./collections/CollectionWorldCard.jsx').then((m) => ({
    default: m.CollectionWorldCard,
  }))
);
import { useToast } from '../context/ToastContext.jsx';
import { hapticSuccess, hapticTap, hapticWarning } from '../lib/haptics.js';
import {
  applyDefaultEbookFormatToWorkPatch,
  buildCatalogWorkPayloadFromBook,
  computeBookRemainingMetrics,
  computeLibraryMetrics,
  computeReadingTimeByBookMap,
  filterLibraryBooks,
  findExistingCatalogWorkForBook,
  formatBookCardPageSummary,
  formatFileSizePtBr,
  formatReadingDurationLabel,
  normalizeLibraryViewMode,
  resolveBookProgressPct,
} from '../lib/libraryMetrics.js';
import {
  EPUB_ENGINE_OPTIONS,
  formatHighlightEngineLabel,
  getEpubEngineMeta,
  resolveEffectiveEpubEngine,
} from '../lib/readerEngineRegistry.js';
import {
  loadReaderPreferences,
  saveReaderPreferences,
} from '../lib/readerThemeTokens.js';
import {
  computeBookReadingSummary,
  computeReadingDatesPatch,
} from '../lib/readingTime.js';
import {
  exportBookClippingsFormat,
  exportBookHighlightsToMarkdown,
  pickContinueReadingBook,
} from '../lib/einkSyncSeeds.js';
import {
  createLibraryCollection,
  deleteBookFile,
  deleteLibraryCollection,
  formatHighlightsForExport,
  linkBookToCatalogWork,
  listBookFiles,
  listBookReadingSessions,
  listLibraryCollections,
  mergeBookHighlights,
  renameLibraryCollection,
  resolveLinkedBookCatalogSync,
  toggleBookInLibraryCollection,
  unlinkBookFromCatalogWork,
  updateBookFileMetadata,
} from '../services/bookStorage.js';
import { createUuid, triggerFileDownload } from '../services/codiceDatabase.js';
import {
  isKindleClippingsFile,
  matchKindleBooksToLibrary,
  mergeKindleClippingsIdempotent,
  parseKindleClippings,
} from '../services/kindleClippings.js';
import { XTEINK_UI_LABEL } from '../config/xteinkProfile.js';
import {
  LibrarySettingsSheetContent,
  useSharedReaderPreferences,
} from './LibraryReadingSettingsContent.jsx';
import { NativeEmptyState } from './native/NativeEmptyState.jsx';
import { NativeGroupedList, NativeRow } from './native/NativeGroupedList.jsx';
import { NativeSegmentedControl } from './native/NativeSegmentedControl.jsx';
import { ReadingDetailsSheet } from './ReadingDetailsSheet.jsx';
import { NativeSheet } from './native/NativeSheet.jsx';
import { NativeSkeleton } from './native/NativeSkeleton.jsx';
import { NativeStepper } from './native/NativeStepper.jsx';

const EinkReaderModal = lazy(() =>
  import('./EinkReaderModal.jsx').then((m) => ({ default: m.EinkReaderModal }))
);

const PdfToEpubSheet = lazy(() =>
  import('./LibraryToolsSheets.jsx').then((m) => ({ default: m.PdfToEpubSheet }))
);

const XteinkOptimizerSheet = lazy(() =>
  import('./LibraryToolsSheets.jsx').then((m) => ({ default: m.XteinkOptimizerSheet }))
);

const KindleSyncSheet = lazy(() =>
  import('./LibraryToolsSheets.jsx').then((m) => ({ default: m.KindleSyncSheet }))
);

const EinkStudioSheet = lazy(() =>
  import('./EinkStudioSheet.jsx').then((m) => ({ default: m.EinkStudioSheet }))
);

const OmniKindleSenderSheet = lazy(() =>
  import('./library/OmniKindleSenderSheet.jsx').then((m) => ({
    default: m.OmniKindleSenderSheet,
  }))
);

const AUTO_OPTIMIZE_IMPORT_STORAGE_KEY = 'omniprism_auto_optimize_eink_v1';

function loadAutoOptimizeOnImportPref() {
  try {
    return typeof localStorage !== 'undefined' &&
      localStorage.getItem(AUTO_OPTIMIZE_IMPORT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

const BookCoverStudioModal = lazy(() =>
  import('./BookCoverStudioModal.jsx').then((m) => ({ default: m.BookCoverStudioModal }))
);

const VocabularyFlashcardsSheet = lazy(() =>
  import('./VocabularyFlashcardsSheet.jsx').then((m) => ({
    default: m.VocabularyFlashcardsSheet,
  }))
);

const FORMAT_LABELS = Object.freeze({
  epub: 'EPUB',
  pdf: 'PDF',
  cbz: 'CBZ',
});

const STATUS_LABELS = Object.freeze({
  unread: 'Na fila',
  reading: 'Lendo',
  playing: 'Lendo',
  rewatching: 'Relendo',
  completed: 'Concluído',
  paused: 'Pausado',
  dropped: 'Abandonado',
});

const LIBRARY_VIEW_MODE_KEY = 'omniprism_library_view_mode_v1';

const LIBRARY_STATUS_OPTIONS = Object.freeze([
  { value: 'all', label: 'Todos' },
  { value: 'reading', label: 'Lendo' },
  { value: 'completed', label: 'Concluídos' },
  { value: 'unread', label: 'Não iniciados' },
]);

const SUGGESTED_LIBRARY_COLLECTIONS = Object.freeze([
  'Cosmere',
  'Estudos ENEM',
  'Para ler no Xteink',
]);

function formatFileSizeLabel(bytes) {
  return formatFileSizePtBr(bytes);
}

function loadSavedLibraryViewMode() {
  try {
    if (typeof localStorage === 'undefined') return 'list';
    return normalizeLibraryViewMode(localStorage.getItem(LIBRARY_VIEW_MODE_KEY));
  } catch {
    return 'list';
  }
}

export function MyLibrarySection({
  items = [],
  profile = null,
  onUpdateProfile = null,
  onAddItem = null,
  onUpdateItem = null,
  onSelectItem = null,
  onOpenBackupModal = null,
  onOpenShareStudio = null,
  mode = 'compact',
  onOpenDedicatedLibrary = null,
  onCloseDedicated = null,
}) {
  const { showToast } = useToast();
  const isDedicated = mode === 'dedicated';

  const [books, setBooks] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [libraryCollections, setLibraryCollections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Filtros, busca interna e alternância Lista/Grade (Fase 6A) + janela incremental (Fase 6)
  const LIBRARY_WINDOW_BATCH = 24;
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedCollectionId, setSelectedCollectionId] = useState('all');
  const [viewMode, setViewMode] = useState(loadSavedLibraryViewMode);
  const [bookRenderLimit, setBookRenderLimit] = useState(LIBRARY_WINDOW_BATCH);
  const libraryLoadMoreSentinelRef = useRef(null);

  // Coleções locais (`library_collections`)
  const [collectionsStripOpen, setCollectionsStripOpen] = useState(false);
  const [collectionManagerOpen, setCollectionManagerOpen] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [editingCollectionId, setEditingCollectionId] = useState(null);
  const [editingCollectionName, setEditingCollectionName] = useState('');
  const [collectionPickerBookId, setCollectionPickerBookId] = useState(null);
  const [inlineCollectionDraft, setInlineCollectionDraft] = useState('');
  const [busyBookActionId, setBusyBookActionId] = useState(null);

  // Importação múltipla com progresso por arquivo e cancelamento
  const [importing, setImporting] = useState(false);
  const [importQueue, setImportQueue] = useState([]);
  const [importNotices, setImportNotices] = useState([]);
  const [autoOptimizeOnImport, setAutoOptimizeOnImport] = useState(loadAutoOptimizeOnImportPref);
  const [autoOptimizedCopies, setAutoOptimizedCopies] = useState([]);
  const abortControllerRef = useRef(null);
  const fileInputRef = useRef(null);
  const clippingsInputRef = useRef(null);

  // Reimportar arquivo faltante (após restauração de backup em outro aparelho)
  const relinkInputRef = useRef(null);
  const [relinkTargetId, setRelinkTargetId] = useState(null);
  const [relinkingId, setRelinkingId] = useState(null);
  const [kindleHubLaunch, setKindleHubLaunch] = useState({ tab: 'sync', bookId: null });
  const [einkStudioDevice, setEinkStudioDevice] = useState(null);
  const [senderLaunch, setSenderLaunch] = useState({ book: null, batchIds: [] });

  // Folha de detalhes do livro e Leitor Kindle/OLED (5B / 5B.1)
  const [selectedBookId, setSelectedBookId] = useState(null);
  const [readingBookId, setReadingBookId] = useState(null);
  // Gavetas enxutas (Fase 3B): Ferramentas & Configurações da Biblioteca (alias único)
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [librarySettingsOpen, setLibrarySettingsOpen] = useState(false);
  // Ferramentas da Biblioteca (5C — carregadas via import() dinâmico)
  const [activeToolSheet, setActiveToolSheet] = useState(null); // null | 'pdfToEpub' | 'xteink' | 'coverStudio'
  const [coverStudioBookId, setCoverStudioBookId] = useState(null);
  const [linkSearchQuery, setLinkSearchQuery] = useState('');
  const [readerPrefs, handleUpdateReaderPrefs] = useSharedReaderPreferences();
  const globalEpubEngine = readerPrefs.epubEngine;
  const [readingDetailsBookId, setReadingDetailsBookId] = useState(null);
  const [flashcardsBookId, setFlashcardsBookId] = useState(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [busyDetailAction, setBusyDetailAction] = useState(false);

  // Folha de resolução de clippings do Kindle sem correspondência única
  const [pendingClippings, setPendingClippings] = useState([]);
  const [clippingsChoices, setClippingsChoices] = useState({});
  const [applyingClippings, setApplyingClippings] = useState(false);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [loadedBooks, loadedSessions, loadedCollections] = await Promise.all([
        listBookFiles({ includeBlob: false }),
        listBookReadingSessions(),
        listLibraryCollections(),
      ]);
      setBooks(loadedBooks);
      setSessions(loadedSessions);
      setLibraryCollections(loadedCollections);
    } catch {
      setLoadError(
        'Não foi possível carregar sua Biblioteca local. Verifique as permissões de armazenamento do navegador e tente novamente.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const handleChangeViewMode = useCallback((nextMode) => {
    const clean = normalizeLibraryViewMode(nextMode);
    setViewMode(clean);
    hapticTap();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LIBRARY_VIEW_MODE_KEY, clean);
      }
    } catch {
      // Ignora erro de cota
    }
  }, []);

  useEffect(() => {
    loadLibrary();
  }, [loadLibrary]);

  // Escuta restaurações de backup para atualizar a Biblioteca imediatamente
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleRefresh = () => {
      loadLibrary();
    };
    window.addEventListener('omniprism:library-updated', handleRefresh);
    return () => window.removeEventListener('omniprism:library-updated', handleRefresh);
  }, [loadLibrary]);

  // Reconcilia livros vinculados quando obras do Catálogo forem atualizadas (ex.: pós-sync)
  useEffect(() => {
    if (loading || books.length === 0 || !Array.isArray(items) || items.length === 0) return;
    let cancelled = false;
    const workById = new Map(items.filter((w) => w?.id).map((w) => [String(w.id), w]));

    const reconcile = async () => {
      let localChanged = false;
      for (const book of books) {
        if (!book.workId) continue;
        const work = workById.get(String(book.workId));
        if (!work) continue;
        const res = resolveLinkedBookCatalogSync(book, work);
        if (res.winner === 'catalog' && res.bookPatch) {
          const samePages =
            res.bookPatch.currentPage === book.currentPage &&
            res.bookPatch.totalPages === book.totalPages &&
            res.bookPatch.status === book.status;
          if (!samePages) {
            await updateBookFileMetadata(book.id, res.bookPatch);
            localChanged = true;
          }
        }
      }
      if (!cancelled && localChanged) {
        const refreshed = await listBookFiles({ includeBlob: false });
        if (!cancelled) setBooks(refreshed);
      }
    };

    reconcile().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [items, books, loading]);

  const metrics = useMemo(
    () => computeLibraryMetrics(books, sessions),
    [books, sessions]
  );

  const readingTimeByBook = useMemo(
    () => computeReadingTimeByBookMap(sessions),
    [sessions]
  );

  const readingSummaryByBookId = useMemo(() => {
    const map = new Map();
    const worksById = new Map(
      (Array.isArray(items) ? items : [])
        .filter((it) => it && it.id)
        .map((it) => [String(it.id), it])
    );
    for (const b of books) {
      if (!b?.id) continue;
      const linked = b.workId ? worksById.get(String(b.workId)) || null : null;
      map.set(
        b.id,
        computeBookReadingSummary({
          bookId: b.id,
          book: b,
          work: linked,
          sessions,
          prefs: readerPrefs,
        })
      );
    }
    return map;
  }, [books, items, sessions, readerPrefs]);

  const collectionsByBookId = useMemo(() => {
    const map = new Map();
    for (const col of libraryCollections) {
      for (const bid of col.bookIds || []) {
        if (!map.has(bid)) map.set(bid, []);
        map.get(bid).push(col);
      }
    }
    return map;
  }, [libraryCollections]);

  const filteredBooks = useMemo(
    () =>
      filterLibraryBooks(books, {
        query: searchQuery,
        statusFilter,
        collectionId: selectedCollectionId,
        collections: libraryCollections,
      }),
    [books, searchQuery, statusFilter, selectedCollectionId, libraryCollections]
  );

  const visibleBooks = useMemo(() => {
    if (!isDedicated && onOpenDedicatedLibrary) {
      return filteredBooks.slice(0, 4);
    }
    return filteredBooks.slice(0, bookRenderLimit);
  }, [isDedicated, onOpenDedicatedLibrary, filteredBooks, bookRenderLimit]);

  const hasMoreWindowedBooks =
    (isDedicated || !onOpenDedicatedLibrary) && filteredBooks.length > visibleBooks.length;

  // Reinicia janela incremental quando filtros/busca mudam
  useEffect(() => {
    setBookRenderLimit(LIBRARY_WINDOW_BATCH);
  }, [searchQuery, statusFilter, selectedCollectionId]);

  // Expansão automática leve por IntersectionObserver para bibliotecas grandes
  useEffect(() => {
    if (!hasMoreWindowedBooks) return undefined;
    const sentinel = libraryLoadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setBookRenderLimit((prev) =>
            Math.min(filteredBooks.length, prev + LIBRARY_WINDOW_BATCH)
          );
        }
      },
      { rootMargin: '280px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreWindowedBooks, filteredBooks.length]);

  const collectionPickerBook = useMemo(
    () => books.find((b) => b.id === collectionPickerBookId) || null,
    [books, collectionPickerBookId]
  );

  const readingCatalogWorks = useMemo(
    () =>
      (Array.isArray(items) ? items : []).filter(
        (w) => w && w.inBacklog !== false && inferDomainFromWork(w) === 'reading'
      ),
    [items]
  );

  const catalogWorkById = useMemo(
    () => new Map((Array.isArray(items) ? items : []).filter((w) => w?.id).map((w) => [String(w.id), w])),
    [items]
  );

  const selectedBook = useMemo(
    () => books.find((b) => b.id === selectedBookId) || null,
    [books, selectedBookId]
  );

  const continueReadingTarget = useMemo(
    () => pickContinueReadingBook(books),
    [books]
  );

  const flashcardsBook = useMemo(
    () => books.find((b) => b.id === flashcardsBookId) || null,
    [books, flashcardsBookId]
  );

  const selectedLinkedWork = useMemo(
    () => (selectedBook?.workId ? catalogWorkById.get(String(selectedBook.workId)) || null : null),
    [selectedBook, catalogWorkById]
  );

  const filteredReadingWorks = useMemo(() => {
    const q = linkSearchQuery.trim().toLowerCase();
    if (!q) return readingCatalogWorks.slice(0, 20);
    return readingCatalogWorks
      .filter((w) => {
        const hay = `${w.title || ''} ${w.originalTitle || ''} ${w.creator || ''} ${w.author || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 20);
  }, [readingCatalogWorks, linkSearchQuery]);

  const handleCancelImport = () => {
    hapticTap();
    abortControllerRef.current?.abort();
  };

  const handleImportFilesSelected = async (event) => {
    const fileList = Array.from(event.target.files || []);
    event.target.value = '';
    if (fileList.length === 0) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setImporting(true);
    setImportNotices([]);

    const initialQueue = fileList.map((file, idx) => ({
      id: `${idx}-${file.name}`,
      name: file.name,
      stage: 'Na fila...',
      pct: 0,
      status: 'pending',
      message: '',
    }));
    setImportQueue(initialQueue);

    const notices = [];
    let importedCount = 0;
    let relinkedCount = 0;
    let clippingsAddedTotal = 0;
    const unresolvedClippings = [];

    const updateQueueItem = (idx, patch) => {
      setImportQueue((prev) =>
        prev.map((row, i) => (i === idx ? { ...row, ...patch } : row))
      );
    };

    try {
      let importerMod = null;

      for (let i = 0; i < fileList.length; i += 1) {
        if (controller.signal.aborted) {
          updateQueueItem(i, {
            status: 'cancelled',
            stage: 'Cancelado',
            message: 'Importação cancelada.',
          });
          continue;
        }

        const file = fileList[i];
        const lowerName = String(file.name || '').toLowerCase();

        // Fluxo dedicado para My Clippings.txt do Kindle
        if (lowerName.endsWith('.txt')) {
          updateQueueItem(i, { status: 'running', stage: 'Lendo clippings do Kindle...', pct: 30 });
          try {
            const rawText = await file.text();
            if (controller.signal.aborted) {
              updateQueueItem(i, { status: 'cancelled', stage: 'Cancelado' });
              continue;
            }
            if (!isKindleClippingsFile(file.name, rawText)) {
              const msg =
                'Este arquivo .txt não segue o formato My Clippings.txt do Kindle (separador ==========).';
              updateQueueItem(i, { status: 'error', stage: 'Formato inválido', pct: 0, message: msg });
              notices.push({ type: 'error', text: `${file.name}: ${msg}` });
              continue;
            }

            const parsed = parseKindleClippings(rawText);
            if (!parsed.ok) {
              updateQueueItem(i, {
                status: 'error',
                stage: 'Erro na leitura',
                pct: 0,
                message: parsed.error,
              });
              notices.push({ type: 'error', text: `${file.name}: ${parsed.error}` });
              continue;
            }

            const currentBooks = await listBookFiles({ includeBlob: false });
            const { matched, needsResolution } = matchKindleBooksToLibrary(
              parsed.books,
              currentBooks
            );

            for (const item of matched) {
              const dedup = mergeKindleClippingsIdempotent(
                item.book.highlights,
                item.group.entries,
                { normalizedTitle: item.group.normalizedTitle }
              );
              if (dedup.addedCount > 0) {
                await updateBookFileMetadata(item.book.id, { highlights: dedup.merged });
                clippingsAddedTotal += dedup.addedCount;
              }
            }

            if (needsResolution.length > 0) {
              unresolvedClippings.push(...needsResolution);
            }

            const summary = `${parsed.stats.parsedEntries} itens lidos (${matched.length} livro(s) vinculado(s)${
              needsResolution.length > 0
                ? `, ${needsResolution.length} aguardando vínculo`
                : ''
            }).`;
            updateQueueItem(i, { status: 'done', stage: 'Concluído', pct: 100, message: summary });
            notices.push({ type: 'success', text: `${file.name}: ${summary}` });
          } catch {
            const msg = 'Não foi possível ler este arquivo de clippings.';
            updateQueueItem(i, { status: 'error', stage: 'Erro', pct: 0, message: msg });
            notices.push({ type: 'error', text: `${file.name}: ${msg}` });
          }
          continue;
        }

        // Carrega motor de importação (jszip / pdfjs-dist) sob demanda
        if (!importerMod) {
          updateQueueItem(i, { status: 'running', stage: 'Carregando importador...', pct: 5 });
          importerMod = await import('../services/bookImporter.js');
        }

        updateQueueItem(i, { status: 'running', stage: 'Processando...', pct: 10 });
        try {
          const result = await importerMod.importSingleBookFile(file, {
            signal: controller.signal,
            onStage: (stage, pct) => {
              updateQueueItem(i, { status: 'running', stage, pct });
            },
          });

          if (result.ok) {
            if (result.status === 'relinked') {
              relinkedCount += 1;
              updateQueueItem(i, {
                status: 'done',
                stage: 'Arquivo religado',
                pct: 100,
                message: 'Progresso e destaques preservados.',
              });
            } else {
              importedCount += 1;
              updateQueueItem(i, {
                status: 'done',
                stage: 'Importado',
                pct: 100,
                message: result.book?.title || file.name,
              });
            }
            if (result.largeFileWarning) {
              notices.push({
                type: 'warning',
                text: `${file.name}: ${result.largeFileWarning}`,
              });
            }

            // Cópia otimizada automática opcional (opt-in, desligada por padrão)
            if (
              autoOptimizeOnImport &&
              lowerName.endsWith('.epub') &&
              result.book?.drmStatus !== 'drm' &&
              !controller.signal.aborted
            ) {
              try {
                updateQueueItem(i, {
                  status: 'running',
                  stage: `Gerando cópia ${XTEINK_UI_LABEL}/Kindle...`,
                  pct: 92,
                });
                const { optimizeEpubForXteink } = await import('../services/xteinkOptimizer.js');
                const optOutcome = await optimizeEpubForXteink(file, {
                  fileName: file.name,
                  profileId: 'xteink',
                  fat32Safe: true,
                  signal: controller.signal,
                });
                if (optOutcome.ok && optOutcome.blob) {
                  setAutoOptimizedCopies((prev) => [
                    {
                      id: `${Date.now()}-${i}`,
                      title: result.book?.title || file.name,
                      fileName: optOutcome.fileName,
                      blob: optOutcome.blob,
                      savedPct: optOutcome.report.savedPct,
                    },
                    ...prev.slice(0, 7),
                  ]);
                  updateQueueItem(i, {
                    status: 'done',
                    stage: 'Importado + cópia pronta',
                    pct: 100,
                    message: `${optOutcome.fileName} pronto para baixar.`,
                  });
                }
              } catch {
                // Otimização automática é opcional e nunca falha a importação original
              }
            }
          } else if (result.duplicate) {
            updateQueueItem(i, {
              status: 'warning',
              stage: 'Já existe na Biblioteca',
              pct: 100,
              message: result.error,
            });
            notices.push({ type: 'warning', text: result.error });
          } else {
            updateQueueItem(i, {
              status: 'error',
              stage: 'Falha na importação',
              pct: 0,
              message: result.error,
            });
            notices.push({ type: 'error', text: `${file.name}: ${result.error}` });
          }
        } catch (err) {
          if (err?.name === 'AbortError' || controller.signal.aborted) {
            updateQueueItem(i, {
              status: 'cancelled',
              stage: 'Cancelado',
              message: 'Importação cancelada pelo usuário.',
            });
          } else {
            const msg = err?.message || 'Arquivo inválido ou corrompido. Nada foi gravado.';
            updateQueueItem(i, { status: 'error', stage: 'Erro', pct: 0, message: msg });
            notices.push({ type: 'error', text: `${file.name}: ${msg}` });
          }
        }
      }
    } finally {
      abortControllerRef.current = null;
      setImporting(false);
    }

    await loadLibrary();
    setImportNotices(notices);

    if (unresolvedClippings.length > 0) {
      const defaults = {};
      unresolvedClippings.forEach((item, idx) => {
        defaults[`${idx}:${item.group.normalizedTitle}`] = 'ignore';
      });
      setClippingsChoices(defaults);
      setPendingClippings(unresolvedClippings);
    }

    if (controller.signal.aborted) {
      hapticWarning();
      showToast({ message: 'Importação cancelada.', type: 'info' });
    } else if (importedCount > 0 || relinkedCount > 0 || clippingsAddedTotal > 0) {
      hapticSuccess();
      const parts = [];
      if (importedCount > 0) parts.push(`${importedCount} arquivo(s) importado(s)`);
      if (relinkedCount > 0) parts.push(`${relinkedCount} religado(s)`);
      if (clippingsAddedTotal > 0) parts.push(`${clippingsAddedTotal} destaque(s) do Kindle`);
      showToast({ message: parts.join(' · '), type: 'success' });
    } else if (notices.some((n) => n.type === 'error')) {
      hapticWarning();
      showToast({
        message: 'Nenhum arquivo novo importado. Confira os avisos na Biblioteca.',
        type: 'error',
      });
    }
  };

  const handleTriggerRelink = (bookId) => {
    hapticTap();
    setRelinkTargetId(bookId);
    relinkInputRef.current?.click();
  };

  const handleRelinkFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    const targetId = relinkTargetId;
    setRelinkTargetId(null);
    if (!file || !targetId) return;

    setRelinkingId(targetId);
    try {
      const importerMod = await import('../services/bookImporter.js');
      const result = await importerMod.importSingleBookFile(file, {
        relinkBookId: targetId,
      });
      if (result.ok) {
        await loadLibrary();
        hapticSuccess();
        showToast({
          message: 'Arquivo religado com sucesso (progresso e destaques preservados).',
          type: 'success',
        });
        if (result.largeFileWarning) {
          setImportNotices([{ type: 'warning', text: result.largeFileWarning }]);
        }
      } else {
        hapticWarning();
        showToast({
          message: result.error || 'Não foi possível religar o arquivo.',
          type: 'error',
        });
      }
    } catch (err) {
      hapticWarning();
      showToast({
        message: err?.message || 'Arquivo inválido ou corrompido.',
        type: 'error',
      });
    } finally {
      setRelinkingId(null);
    }
  };

  const handleSetBookPreferredEngine = async (bookIdToUpdate, nextEngineId) => {
    setBusyDetailAction(true);
    try {
      hapticTap();
      const res = await updateBookFileMetadata(bookIdToUpdate, {
        preferredEngine: nextEngineId,
      });
      if (res.ok) {
        await loadLibrary();
        showToast({
          message: nextEngineId
            ? `Este livro usará ${getEpubEngineMeta(nextEngineId).name}.`
            : 'Este livro agora segue o motor padrão global.',
          type: 'success',
        });
      }
    } finally {
      setBusyDetailAction(false);
    }
  };

  const handleLinkToWork = async (work) => {
    if (!selectedBook || !work?.id) return;
    setBusyDetailAction(true);
    try {
      const res = await linkBookToCatalogWork(selectedBook.id, work);
      if (!res.ok) {
        showToast({ message: res.error || 'Não foi possível vincular.', type: 'error' });
        return;
      }
      if (res.workPatch && typeof onUpdateItem === 'function') {
        onUpdateItem(
          work.id,
          applyDefaultEbookFormatToWorkPatch(res.workPatch, work)
        );
      }
      await loadLibrary();
      setLinkSearchQuery('');
      hapticSuccess();
      showToast({
        message: `Vinculado a “${work.title}” (progresso sincronizado).`,
        type: 'success',
      });
    } finally {
      setBusyDetailAction(false);
    }
  };

  // Anti-duplicata ao catalogar arquivo local no catálogo de Leitura (Fase 6A)
  const handleCatalogLocalBook = async (book) => {
    if (!book?.id) return;
    setBusyBookActionId(book.id);
    try {
      const match = findExistingCatalogWorkForBook(book, items);
      if (match.matched && match.work) {
        const res = await linkBookToCatalogWork(book.id, match.work);
        if (!res.ok) {
          showToast({ message: res.error || 'Não foi possível vincular.', type: 'error' });
          return;
        }
        if (res.workPatch && typeof onUpdateItem === 'function') {
          onUpdateItem(
            match.work.id,
            applyDefaultEbookFormatToWorkPatch(res.workPatch, match.work)
          );
        }
        await loadLibrary();
        hapticSuccess();
        showToast({
          message: 'Já está no seu catálogo — progresso vinculado sem duplicar',
          type: 'info',
        });
        return;
      }

      if (typeof onAddItem !== 'function') {
        setSelectedBookId(book.id);
        return;
      }

      const nowIso = new Date().toISOString();
      const workId = createUuid();
      const payload = {
        id: workId,
        ...buildCatalogWorkPayloadFromBook(book, { nowIso }),
      };
      onAddItem(payload);
      await updateBookFileMetadata(book.id, {
        workId,
        updatedAt: nowIso,
      });
      await loadLibrary();
      hapticSuccess();
      showToast({
        message: `“${book.title}” catalogado em Leitura (E-book) e vinculado.`,
        type: 'success',
      });
    } finally {
      setBusyBookActionId(null);
    }
  };

  const handleToggleBookStatus = async (book) => {
    if (!book?.id) return;
    const prevSnapshot = {
      status: book.status,
      currentPage: book.currentPage,
      progressPct: book.progressPct,
    };
    const isAlreadyDone = String(book.status || '').toLowerCase() === 'completed';
    const nextStatus = isAlreadyDone ? 'reading' : 'completed';
    const nextPage =
      nextStatus === 'completed' && Number(book.totalPages) > 0
        ? Math.round(Number(book.totalPages))
        : book.currentPage;
    const nextPct =
      nextStatus === 'completed'
        ? 100
        : Number(book.totalPages) > 0
          ? Math.min(99, Math.round((nextPage / Number(book.totalPages)) * 100))
          : Math.min(99, Math.max(1, Math.round(Number(book.progressPct) || 0)));
    const nowIso = new Date().toISOString();

    setBusyBookActionId(book.id);
    try {
      await updateBookFileMetadata(book.id, {
        status: nextStatus,
        currentPage: nextPage,
        progressPct: nextPct,
        updatedAt: nowIso,
      });
      if (book.workId && typeof onUpdateItem === 'function') {
        onUpdateItem(book.workId, {
          status: nextStatus === 'completed' ? 'completed' : 'playing',
          pagesRead: nextPage,
          currentPage: nextPage,
          totalPages: book.totalPages ?? null,
          updatedAt: nowIso,
          updated_at: nowIso,
        });
      }
      await loadLibrary();
      hapticSuccess();
      showToast({
        message:
          nextStatus === 'completed'
            ? `“${book.title}” marcado como concluído.`
            : `“${book.title}” voltou para Lendo.`,
        type: 'success',
        duration: 5000,
        action: {
          label: 'Desfazer',
          onClick: async () => {
            await updateBookFileMetadata(book.id, {
              ...prevSnapshot,
              updatedAt: new Date().toISOString(),
            });
            await loadLibrary();
          },
        },
      });
    } finally {
      setBusyBookActionId(null);
    }
  };

  const handleUpdateManualPages = async (book, { currentPage, totalPages }) => {
    if (!book?.id) return;
    const safeTotal =
      totalPages !== null && totalPages !== undefined && Number(totalPages) > 0
        ? Math.round(Number(totalPages))
        : null;
    const safeCurrent = Math.max(
      0,
      safeTotal !== null
        ? Math.min(safeTotal, Math.round(Number(currentPage) || 0))
        : Math.round(Number(currentPage) || 0)
    );
    const nextPct =
      safeTotal !== null
        ? Math.max(0, Math.min(100, Math.round((safeCurrent / safeTotal) * 100)))
        : book.progressPct || 0;
    const nextStatus =
      safeTotal !== null && safeCurrent >= safeTotal
        ? 'completed'
        : safeCurrent > 0
          ? 'reading'
          : 'unread';
    const nowIso = new Date().toISOString();
    const datesPatch = computeReadingDatesPatch(book, {
      nextStatus,
      progressPct: nextPct,
    });

    await updateBookFileMetadata(book.id, {
      currentPage: safeCurrent,
      totalPages: safeTotal,
      progressPct: nextPct,
      status: nextStatus,
      ...datesPatch,
      updatedAt: nowIso,
    });
    if (book.workId && typeof onUpdateItem === 'function') {
      onUpdateItem(book.workId, {
        pagesRead: safeCurrent,
        currentPage: safeCurrent,
        totalPages: safeTotal,
        status: nextStatus === 'completed' ? 'completed' : nextStatus === 'reading' ? 'playing' : 'queued',
        ...(datesPatch.startedReadingAt ? { startedReadingAt: datesPatch.startedReadingAt } : {}),
        ...(datesPatch.firstCompletedAt ? { firstCompletedAt: datesPatch.firstCompletedAt } : {}),
        ...(datesPatch.rereads ? { rereads: datesPatch.rereads } : {}),
        updatedAt: nowIso,
        updated_at: nowIso,
      });
    }
    await loadLibrary();
  };

  const handleCreateCollection = async (rawName, { attachBookId = null } = {}) => {
    const clean = String(rawName || '').trim();
    if (!clean) return;
    const res = await createLibraryCollection(clean, {
      bookIds: attachBookId ? [attachBookId] : [],
    });
    if (!res.ok) {
      showToast({ message: res.error || 'Não foi possível criar a coleção.', type: 'info' });
      return;
    }
    setNewCollectionName('');
    setInlineCollectionDraft('');
    await loadLibrary();
    hapticSuccess();
    showToast({
      message: `Coleção “${res.collection.name}” criada.`,
      type: 'success',
    });
  };

  const handleSaveRenameCollection = async (collectionId) => {
    const clean = String(editingCollectionName || '').trim();
    if (!clean) return;
    const res = await renameLibraryCollection(collectionId, clean);
    if (res.ok) {
      setEditingCollectionId(null);
      setEditingCollectionName('');
      await loadLibrary();
      hapticSuccess();
      showToast({ message: `Coleção renomeada para “${res.collection.name}”.`, type: 'success' });
    }
  };

  const handleDeleteCollection = async (col) => {
    if (!col?.id) return;
    await deleteLibraryCollection(col.id);
    if (selectedCollectionId === col.id) {
      setSelectedCollectionId('all');
    }
    await loadLibrary();
    hapticWarning();
    showToast({
      message: `Coleção “${col.name}” removida (os arquivos dos livros foram preservados).`,
      type: 'info',
    });
  };

  const handleToggleBookInCollection = async (collectionId, bookId) => {
    const res = await toggleBookInLibraryCollection(collectionId, bookId);
    if (res.ok) {
      await loadLibrary();
      hapticTap();
    }
  };

  const handleUnlinkWork = async () => {
    if (!selectedBook) return;
    setBusyDetailAction(true);
    try {
      const res = await unlinkBookFromCatalogWork(selectedBook.id);
      if (res.ok) {
        await loadLibrary();
        hapticTap();
        showToast({ message: 'Vínculo com o Catálogo removido.', type: 'info' });
      }
    } finally {
      setBusyDetailAction(false);
    }
  };

  const handleConfirmDeleteBook = async () => {
    if (!selectedBook) return;
    setBusyDetailAction(true);
    try {
      const title = selectedBook.title;
      await deleteBookFile(selectedBook.id);
      setSelectedBookId(null);
      setConfirmDeleteOpen(false);
      await loadLibrary();
      hapticWarning();
      showToast({ message: `“${title}” removido da Biblioteca local.`, type: 'info' });
    } finally {
      setBusyDetailAction(false);
    }
  };

  const handleExportHighlights = async (mode = 'copy') => {
    if (!selectedBook) return;
    const slug = String(selectedBook.title || 'destaques')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    if (mode === 'clippings') {
      const clippingsText = exportBookClippingsFormat(selectedBook);
      if (!clippingsText) return;
      triggerFileDownload(
        clippingsText,
        `${slug || 'livro'}-clippings.txt`,
        'text/plain;charset=utf-8'
      );
      hapticSuccess();
      showToast({ message: 'Destaques baixados no formato Clippings (.txt).', type: 'success' });
      return;
    }

    const text = exportBookHighlightsToMarkdown(selectedBook) || formatHighlightsForExport(selectedBook);
    if (mode === 'download') {
      triggerFileDownload(
        text,
        `${slug || 'livro'}-destaques.md`,
        'text/markdown;charset=utf-8'
      );
      hapticSuccess();
      showToast({ message: 'Destaques e vocabulário baixados em Markdown (.md).', type: 'success' });
      return;
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        hapticSuccess();
        showToast({ message: 'Destaques copiados para a área de transferência.', type: 'success' });
        return;
      }
    } catch {
      // Fallback para download
    }
    triggerFileDownload(text, 'destaques-biblioteca.md', 'text/markdown;charset=utf-8');
    showToast({ message: 'Destaques exportados em arquivo .md.', type: 'success' });
  };

  const handleApplyPendingClippings = async () => {
    setApplyingClippings(true);
    let savedEntries = 0;
    let linkedBooks = 0;
    try {
      for (let i = 0; i < pendingClippings.length; i += 1) {
        const item = pendingClippings[i];
        const key = `${i}:${item.group.normalizedTitle}`;
        const chosenBookId = clippingsChoices[key];
        if (!chosenBookId || chosenBookId === 'ignore') continue;
        const target = books.find((b) => b.id === chosenBookId);
        if (!target) continue;
        const merged = mergeBookHighlights(target.highlights, item.group.entries);
        await updateBookFileMetadata(target.id, { highlights: merged });
        savedEntries += item.group.entries.length;
        linkedBooks += 1;
      }
      await loadLibrary();
      setPendingClippings([]);
      setClippingsChoices({});
      if (savedEntries > 0) {
        hapticSuccess();
        showToast({
          message: `${savedEntries} destaque(s) vinculados a ${linkedBooks} livro(s).`,
          type: 'success',
        });
      } else {
        showToast({ message: 'Clippings pendentes ignorados.', type: 'info' });
      }
    } finally {
      setApplyingClippings(false);
    }
  };

  return (
    <section
      aria-label="Minha Biblioteca local"
      data-testid={isDedicated ? 'my-library-dedicated-view' : 'my-library-section'}
      className={isDedicated ? 'space-y-4 pb-10' : 'border-t border-line pt-5 space-y-4'}
    >
      {/* Inputs ocultos para importação múltipla, My Clippings.txt e religação */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".epub,.pdf,.cbz,.cbr,.txt,application/epub+zip,application/pdf,text/plain"
        onChange={handleImportFilesSelected}
        className="hidden"
        aria-label="Selecionar arquivos EPUB, PDF, CBZ ou My Clippings.txt"
      />
      <input
        ref={clippingsInputRef}
        type="file"
        accept=".txt,text/plain"
        onChange={handleImportFilesSelected}
        className="hidden"
        aria-label="Importar arquivo My Clippings.txt do Kindle"
      />
      <input
        ref={relinkInputRef}
        type="file"
        accept=".epub,.pdf,.cbz,application/epub+zip,application/pdf"
        onChange={handleRelinkFileChange}
        className="hidden"
        aria-label="Selecionar arquivo local para religar livro"
      />

      {/* Topo enxuto da Biblioteca: Título + 3 ícones (+ Adicionar, Ferramentas, Configurações) + Busca + Lista/Grade + Chips */}
      <div className="space-y-3" data-testid="library-clean-header">
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 items-center gap-1.5">
            {isDedicated && typeof onCloseDedicated === 'function' && (
              <button
                type="button"
                data-testid="library-dedicated-back-btn"
                onClick={() => {
                  hapticTap();
                  onCloseDedicated();
                }}
                aria-label="Voltar"
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[12px] text-ink hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
              </button>
            )}
            <div className="min-w-0">
              <h1 className="font-editorial truncate text-xl font-semibold leading-tight text-ink">
                Biblioteca
              </h1>
              <p className="text-[11px] tabular-nums text-subtle">
                {books.length} {books.length === 1 ? 'livro local' : 'livros locais'} ·{' '}
                {metrics.readingCount} lendo
              </p>
            </div>
          </div>

          {/* Exatamente 3 ícones de ação: + Adicionar, Ferramentas, Configurações da Biblioteca */}
          <div
            role="toolbar"
            aria-label="Ações da Biblioteca"
            data-testid="library-top-icon-actions"
            className="flex shrink-0 items-center gap-1.5"
          >
            <button
              type="button"
              data-testid="library-import-button"
              disabled={importing}
              onClick={() => {
                hapticTap();
                fileInputRef.current?.click();
              }}
              aria-label="Adicionar arquivo (EPUB, PDF, CBZ)"
              title="Adicionar arquivo"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] bg-accent text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Plus className="h-5 w-5" strokeWidth={2} />
            </button>

            <button
              type="button"
              data-testid="library-tools-sheet-btn"
              onClick={() => {
                hapticTap();
                setSelectedBookId(null);
                setToolsDrawerOpen(true);
              }}
              aria-label="Ferramentas da Biblioteca"
              title="Ferramentas"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-line bg-card text-ink transition-colors hover:border-accent hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Wrench className="h-4 w-4" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              data-testid="library-settings-sheet-btn"
              onClick={() => {
                hapticTap();
                setSelectedBookId(null);
                setLibrarySettingsOpen(true);
              }}
              aria-label="Configurações da Biblioteca"
              title="Configurações da Biblioteca"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-line bg-card text-ink transition-colors hover:border-accent hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Settings className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Busca compacta + Alternador Lista/Grade */}
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
              strokeWidth={1.5}
            />
            <input
              type="search"
              data-testid="library-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar título ou autor..."
              aria-label="Buscar livros na Biblioteca por título ou autor"
              className="min-h-[44px] w-full rounded-[12px] border border-line bg-card pl-9 pr-10 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Limpar busca"
                onClick={() => setSearchQuery('')}
                className="absolute right-1 top-1/2 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-[10px] text-muted hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Modo de visualização da Biblioteca"
            className="inline-flex shrink-0 items-center rounded-[10px] border border-line bg-card p-0.5"
          >
            <button
              type="button"
              data-testid="library-view-list"
              aria-label="Visualização em Lista"
              aria-pressed={viewMode === 'list'}
              onClick={() => handleChangeViewMode('list')}
              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                viewMode === 'list'
                  ? 'bg-accent text-accent-ink'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <List className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              data-testid="library-view-grid"
              aria-label="Visualização em Grade"
              aria-pressed={viewMode === 'grid'}
              onClick={() => handleChangeViewMode('grid')}
              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                viewMode === 'grid'
                  ? 'bg-accent text-accent-ink'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <LayoutGrid className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Chips horizontais enxutos: Todos · Lendo · Concluídos · Coleções */}
        <div
          data-testid="library-status-filter"
          role="tablist"
          aria-label="Filtrar Biblioteca"
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
        >
          {[
            { id: 'all', label: 'Todos' },
            { id: 'reading', label: 'Lendo' },
            { id: 'completed', label: 'Concluídos' },
          ].map((chip) => {
            const active =
              statusFilter === chip.id &&
              (chip.id !== 'all' || selectedCollectionId === 'all');
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  hapticTap();
                  setStatusFilter(chip.id);
                  if (chip.id === 'all') setSelectedCollectionId('all');
                }}
                className={`inline-flex min-h-[44px] shrink-0 items-center rounded-[10px] border px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-card text-muted hover:text-ink'
                }`}
              >
                {chip.label}
              </button>
            );
          })}

          <button
            type="button"
            data-testid="library-collections-chip"
            aria-expanded={collectionsStripOpen || selectedCollectionId !== 'all'}
            onClick={() => {
              hapticTap();
              if (libraryCollections.length === 0) {
                setCollectionManagerOpen(true);
              } else {
                setCollectionsStripOpen((prev) => !prev);
              }
            }}
            className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[10px] border px-3 text-xs font-semibold transition-colors ${
              selectedCollectionId !== 'all' || collectionsStripOpen
                ? 'border-accent bg-accent/15 text-ink'
                : 'border-line bg-card text-muted hover:text-ink'
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} />
            <span>
              {selectedCollectionId !== 'all'
                ? libraryCollections.find((c) => c.id === selectedCollectionId)?.name || 'Coleções'
                : 'Coleções'}
            </span>
          </button>
        </div>

        {/* Faixa secundária de Coleções exibida sob demanda ao tocar no chip Coleções */}
        {(collectionsStripOpen || selectedCollectionId !== 'all') && (
          <div
            data-testid="library-collections-strip"
            className="flex flex-wrap items-center gap-1.5"
          >
            {libraryCollections.map((col) => {
              const isSelected = selectedCollectionId === col.id;
              const activeCount = (col.bookIds || []).filter((id) =>
                books.some((b) => b.id === id)
              ).length;
              return (
                <button
                  key={col.id}
                  type="button"
                  data-testid={`library-collection-chip-${col.id}`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    hapticTap();
                    setSelectedCollectionId(isSelected ? 'all' : col.id);
                  }}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3 text-xs font-medium tabular-nums transition-colors ${
                    isSelected
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line bg-card text-ink hover:border-muted'
                  }`}
                >
                  <span>{col.name}</span>
                  <span className="opacity-80">{activeCount}</span>
                </button>
              );
            })}
            <button
              type="button"
              data-testid="library-manage-collections-btn"
              onClick={() => {
                hapticTap();
                setSelectedBookId(null);
                setCollectionPickerBookId(null);
                setCollectionManagerOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-accent hover:border-accent"
            >
              <FolderPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Gerenciar</span>
            </button>
          </div>
        )}
        {/* Chip único "Continuar Leitura" abrindo direto na posição exata em 1 toque */}
        {continueReadingTarget && (
          <div>
            <button
              type="button"
              data-testid="library-continue-reading-chip"
              onClick={() => {
                hapticTap();
                setReadingBookId(continueReadingTarget.book.id);
              }}
              className="inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-[10px] border border-accent/40 bg-accent/15 px-3.5 text-xs font-semibold tabular-nums text-ink transition-colors hover:border-accent hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Play className="h-3.5 w-3.5 shrink-0 fill-current text-accent" strokeWidth={1.6} />
              <span className="truncate">{continueReadingTarget.label}</span>
            </button>
          </div>
        )}
      </div>

      {/* Progresso da importação múltipla com botão de cancelamento */}
      {importQueue.length > 0 && (
        <div
          data-testid="library-import-progress"
          className="rounded-[12px] border border-line bg-card p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-ink tabular-nums">
              {importing
                ? `Importando ${importQueue.filter((q) => q.status === 'done').length}/${importQueue.length} arquivo(s)...`
                : 'Resumo da importação'}
            </p>
            {importing ? (
              <button
                type="button"
                onClick={handleCancelImport}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Cancelar</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setImportQueue([])}
                aria-label="Fechar resumo da importação"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-muted hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            )}
          </div>

          <div className="divide-y divide-line border-t border-line">
            {importQueue.map((item) => (
              <div key={item.id} className="py-2 space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate font-medium text-ink">
                    {item.name}
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted">
                    {item.stage} {item.status === 'running' ? `· ${item.pct}%` : ''}
                  </span>
                </div>
                {item.status === 'running' && (
                  <div className="h-1 w-full overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full bg-accent transition-all duration-150"
                      style={{ width: `${Math.max(5, item.pct)}%` }}
                    />
                  </div>
                )}
                {item.message && (
                  <p
                    className="text-[11px] leading-snug text-subtle"
                    style={item.status === 'error' ? { color: 'var(--native-danger)' } : undefined}
                  >
                    {item.message}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Avisos persistentes (CBR, cota cheia, arquivo > 200 MB, duplicatas) */}
      {importNotices.length > 0 && !importing && (
        <div className="rounded-[12px] border border-line bg-card p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
              <AlertCircle className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
              <span>Avisos da importação</span>
            </span>
            <button
              type="button"
              onClick={() => setImportNotices([])}
              aria-label="Dispensar avisos da importação"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-muted hover:text-ink"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
          <ul className="space-y-1 text-xs leading-relaxed text-muted">
            {importNotices.map((notice, idx) => (
              <li key={`notice-${idx}`} className="border-t border-line pt-1.5 first:border-t-0 first:pt-0">
                {notice.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Cópias otimizadas automaticamente prontas para baixar/enviar */}
      {autoOptimizedCopies.length > 0 && !importing && (
        <div
          data-testid="library-auto-optimized-ready"
          className="rounded-[12px] border border-accent bg-card p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
              <Check className="h-4 w-4 shrink-0 text-accent" strokeWidth={2} />
              <span>Cópias {XTEINK_UI_LABEL}/Kindle prontas</span>
            </span>
            <button
              type="button"
              onClick={() => setAutoOptimizedCopies([])}
              aria-label="Limpar cópias otimizadas prontas"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-muted hover:text-ink"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
          <div className="divide-y divide-line">
            {autoOptimizedCopies.map((copy) => (
              <div
                key={copy.id}
                className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-ink">{copy.fileName}</p>
                  {copy.savedPct > 0 && (
                    <p className="text-[11px] tabular-nums text-subtle">
                      −{copy.savedPct}% menor que o original
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    triggerFileDownload(copy.blob, copy.fileName);
                    showToast({ message: `Arquivo ${copy.fileName} baixado.`, type: 'success' });
                  }}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Baixar</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Estados: Carregando / Erro / Vazio / Estante local */}
      {loading ? (
        <div aria-busy="true" className="py-2">
          <NativeSkeleton variant="row" count={3} />
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="rounded-[12px] border border-line bg-card p-4 space-y-3"
        >
          <p className="text-xs leading-relaxed text-ink">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              hapticTap();
              loadLibrary();
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3.5 text-xs font-semibold text-ink hover:border-muted"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Tentar novamente</span>
          </button>
        </div>
      ) : books.length === 0 ? (
        <div className="rounded-[12px] border border-line bg-card">
          <NativeEmptyState
            icon={HardDrive}
            title="Nenhum arquivo na Biblioteca local"
            description="Importe livros .epub, documentos .pdf, quadrinhos .cbz ou seus destaques do Kindle (My Clippings.txt)."
            actionLabel="+ Importar Arquivo"
            onAction={() => fileInputRef.current?.click()}
          />
        </div>
      ) : visibleBooks.length === 0 ? (
        <div className="rounded-[12px] border border-line bg-card">
          <NativeEmptyState
            icon={Search}
            title="Nenhum livro corresponde aos filtros"
            description="Limpe a busca, o filtro de status ou a coleção selecionada para ver todos os livros locais."
            actionLabel="Limpar filtros"
            onAction={() => {
              setSearchQuery('');
              setStatusFilter('all');
              setSelectedCollectionId('all');
            }}
          />
        </div>
      ) : isDedicated && viewMode === 'grid' ? (
        <div
          data-testid="library-local-shelf"
          data-view-mode="grid"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4"
        >
          {visibleBooks.map((book) => {
            const pct = Math.round(resolveBookProgressPct(book));
            const linkedWork = book.workId ? catalogWorkById.get(String(book.workId)) : null;
            const coverSrc = book.coverDataUrl || linkedWork?.coverUrl || '';
            const formatLabel = FORMAT_LABELS[book.format] || String(book.format || 'EPUB').toUpperCase();
            const isDrm = book.drmStatus === 'drm';

            return (
              <div
                key={book.id}
                data-testid={`library-book-card-${book.id}`}
                data-library-virtual-item="true"
                style={{
                  contain: 'layout paint',
                  contentVisibility: 'auto',
                  containIntrinsicSize: 'auto 310px',
                }}
                className="flex flex-col overflow-hidden rounded-[12px] border border-line bg-card"
              >
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    if (!isDrm && book.hasLocalFile !== false) {
                      setSelectedBookId(null);
                      setReadingBookId(book.id);
                    } else {
                      setSelectedBookId(book.id);
                      setConfirmDeleteOpen(false);
                      setLinkSearchQuery('');
                    }
                  }}
                  className="group relative aspect-[2/3] w-full overflow-hidden bg-elevated text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {coverSrc ? (
                    <img
                      src={coverSrc}
                      alt={`Capa de ${book.title}`}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-3 text-center">
                      <FileText className="h-6 w-6 text-muted" strokeWidth={1.5} />
                      <span className="font-editorial line-clamp-3 text-xs font-semibold text-ink">
                        {book.title}
                      </span>
                      <span className="text-[10px] font-semibold tracking-wider text-subtle">
                        {formatLabel}
                      </span>
                    </div>
                  )}

                  <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-1">
                    <span className="rounded-[6px] bg-app/90 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-ink">
                      {isDrm ? 'DRM' : formatLabel}
                    </span>
                    <span className="rounded-[6px] bg-app/90 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-ink">
                      {pct}%
                    </span>
                  </div>
                </button>

                <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-editorial line-clamp-2 text-xs font-semibold leading-snug text-ink">
                      {book.title}
                    </p>
                    {book.author && (
                      <p className="truncate text-[11px] text-muted">{book.author}</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-medium text-subtle">
                      {STATUS_LABELS[book.status] || book.status}
                    </span>
                    <button
                      type="button"
                      aria-label={`Mais opções para ${book.title}`}
                      onClick={() => {
                        hapticTap();
                        setSelectedBookId(book.id);
                        setConfirmDeleteOpen(false);
                        setLinkSearchQuery('');
                      }}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-muted hover:bg-app hover:text-ink"
                    >
                      <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                {/* Barra fina de progresso na base do card */}
                <div
                  role="progressbar"
                  aria-label={`Progresso de leitura de ${book.title}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  className="h-1 w-full bg-line"
                >
                  <div
                    className="h-full bg-accent transition-all duration-200"
                    style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div
          data-testid="library-local-shelf"
          data-view-mode="list"
          className="space-y-3"
        >
          {visibleBooks.map((book) => {
            const pct = Math.round(resolveBookProgressPct(book));
            const remainingMetrics = computeBookRemainingMetrics(book);
            const readingSummary = readingSummaryByBookId.get(book.id) || null;
            const readingSeconds = readingTimeByBook.get(book.id) || 0;
            const readingDurationLabel =
              readingSummary?.summaryLine || formatReadingDurationLabel(readingSeconds);
            const linkedWork = book.workId ? catalogWorkById.get(String(book.workId)) : null;
            const coverSrc = book.coverDataUrl || linkedWork?.coverUrl || '';
            const isMissingFile = book.hasLocalFile === false;
            const isDrm = book.drmStatus === 'drm';
            const isCompleted = String(book.status || '').toLowerCase() === 'completed';
            const isBusyBook = busyBookActionId === book.id;
            const formatLabel = FORMAT_LABELS[book.format] || String(book.format || 'EPUB').toUpperCase();
            const bookCollections = collectionsByBookId.get(book.id) || [];

            return (
              <article
                key={book.id}
                data-testid={`library-book-card-${book.id}`}
                data-library-virtual-item="true"
                style={{
                  contain: 'layout paint',
                  contentVisibility: 'auto',
                  containIntrinsicSize: 'auto 190px',
                }}
                className="overflow-hidden rounded-[12px] border border-line bg-card"
              >
                <div className="space-y-3 p-3.5">
                  <div className="flex items-start gap-3.5">
                    {/* Capa 2:3 à esquerda */}
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        setSelectedBookId(book.id);
                        setConfirmDeleteOpen(false);
                        setLinkSearchQuery('');
                      }}
                      aria-label={`Abrir detalhes de ${book.title}`}
                      className="relative aspect-[2/3] w-[72px] shrink-0 overflow-hidden rounded-[8px] border border-line bg-elevated sm:w-[84px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {coverSrc ? (
                        <img
                          src={coverSrc}
                          alt={`Capa de ${book.title}`}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-1.5 text-center">
                          <FileText className="h-4 w-4 text-muted" strokeWidth={1.5} />
                          <span className="text-[10px] font-semibold tracking-wider text-subtle">
                            {formatLabel}
                          </span>
                        </div>
                      )}
                    </button>

                    {/* Metadados estilo leitor + métricas em tabular-nums */}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center rounded-[6px] border border-line bg-app px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted">
                            {formatLabel} · {formatFileSizeLabel(book.size)}
                          </span>
                          <span className="inline-flex items-center rounded-[6px] border border-line bg-elevated px-2 py-0.5 text-[11px] font-semibold text-ink">
                            {STATUS_LABELS[book.status] || book.status}
                          </span>
                          {isDrm && (
                            <span
                              data-testid={`library-drm-badge-${book.id}`}
                              className="inline-flex items-center gap-1 rounded-[6px] border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-400"
                            >
                              <Lock className="h-3 w-3" strokeWidth={1.8} />
                              <span>Protegido (DRM)</span>
                            </span>
                          )}
                        </div>

                        <span className="text-xs font-semibold tabular-nums text-ink">
                          {pct}%
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          hapticTap();
                          setSelectedBookId(book.id);
                          setConfirmDeleteOpen(false);
                          setLinkSearchQuery('');
                        }}
                        className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[4px]"
                      >
                        <p className="font-editorial line-clamp-2 text-base font-semibold leading-snug text-ink">
                          {book.title}
                        </p>
                        {book.author && (
                          <p className="mt-0.5 truncate text-xs text-muted">{book.author}</p>
                        )}
                      </button>

                      {/* Métricas detalhadas em tabular-nums */}
                      <div className="space-y-0.5 pt-0.5 text-xs tabular-nums text-subtle">
                        <p data-testid={`library-book-remaining-${book.id}`}>
                          {remainingMetrics.summaryLine}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          {readingDurationLabel && (
                            <button
                              type="button"
                              data-testid={`library-book-time-${book.id}`}
                              onClick={() => {
                                hapticTap();
                                setReadingDetailsBookId(book.id);
                              }}
                              className="inline-flex min-h-[44px] items-center gap-1.5 text-left font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[6px]"
                            >
                              <Clock className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} />
                              <span className="truncate">{readingDurationLabel}</span>
                              {readingSummary?.hasEstimatedLegacy && (
                                <span className="shrink-0 rounded-[5px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-subtle">
                                  estimado
                                </span>
                              )}
                            </button>
                          )}
                          {linkedWork && (
                            <span className="inline-flex items-center gap-1 truncate text-accent">
                              <Link2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                              <span className="truncate">No catálogo: {linkedWork.title}</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {bookCollections.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {bookCollections.map((col) => (
                            <span
                              key={col.id}
                              className="inline-flex items-center gap-1 rounded-[6px] border border-line bg-app px-2 py-0.5 text-[10px] font-medium text-muted"
                            >
                              <FolderOpen className="h-2.5 w-2.5 text-accent" strokeWidth={1.6} />
                              <span>{col.name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Aviso DRM inline quando aplicável */}
                  {isDrm && !isMissingFile && (
                    <div
                      data-testid={`library-drm-card-${book.id}`}
                      className="rounded-[10px] border border-line bg-app p-3"
                    >
                      <p className="text-xs leading-relaxed text-muted">
                        Este EPUB é protegido por DRM ({book.drmType || 'proteção da loja'}). O
                        OmniPrism não abre arquivos protegidos. Abra no app da loja onde comprou ou
                        use uma cópia sem DRM, se a loja oferecer.
                      </p>
                    </div>
                  )}

                  {/* Ações rápidas (>= 44x44 px) */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
                    {isMissingFile ? (
                      <>
                        <span className="text-[11px] font-medium text-muted">
                          Arquivo não está neste aparelho
                        </span>
                        <button
                          type="button"
                          disabled={relinkingId === book.id}
                          onClick={() => handleTriggerRelink(book.id)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted disabled:opacity-60"
                        >
                          <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>
                            {relinkingId === book.id ? 'Religando...' : 'Reimportar arquivo'}
                          </span>
                        </button>
                      </>
                    ) : isDrm ? (
                      <button
                        type="button"
                        disabled
                        data-testid={`library-read-btn-${book.id}`}
                        className="inline-flex min-h-[44px] cursor-not-allowed items-center justify-center gap-1.5 rounded-[8px] border border-line bg-app px-3.5 text-xs font-semibold text-subtle opacity-60"
                      >
                        <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                        <span>Ler indisponível (DRM)</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid={`library-read-btn-${book.id}`}
                        onClick={() => {
                          hapticTap();
                          setSelectedBookId(null);
                          setReadingBookId(book.id);
                        }}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[8px] bg-accent px-4 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90"
                      >
                        <BookOpen className="h-4 w-4 shrink-0" strokeWidth={1.6} />
                        <span>Ler</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusyBook}
                      data-testid={`library-status-btn-${book.id}`}
                      onClick={() => handleToggleBookStatus(book)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} />
                      <span>{isCompleted ? 'Reabrir' : 'Concluir'}</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`library-collection-btn-${book.id}`}
                      onClick={() => {
                        hapticTap();
                        setSelectedBookId(null);
                        setCollectionManagerOpen(false);
                        setCollectionPickerBookId(book.id);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent"
                    >
                      <FolderPlus className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} />
                      <span>Coleção</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusyBook}
                      data-testid={`library-catalog-btn-${book.id}`}
                      onClick={() => {
                        if (linkedWork && onSelectItem) {
                          hapticTap();
                          onSelectItem(linkedWork);
                        } else {
                          handleCatalogLocalBook(book);
                        }
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent disabled:opacity-60"
                    >
                      {linkedWork ? (
                        <Link2 className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} />
                      ) : (
                        <BookmarkPlus className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} />
                      )}
                      <span>{linkedWork ? 'Ver ficha' : 'Catalogar'}</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`library-more-btn-${book.id}`}
                      aria-label={`Mais opções para ${book.title}`}
                      onClick={() => {
                        hapticTap();
                        setSelectedBookId(book.id);
                        setConfirmDeleteOpen(false);
                        setLinkSearchQuery('');
                      }}
                      className="ml-auto inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-line bg-app px-2.5 text-xs font-semibold text-muted hover:border-muted hover:text-ink"
                    >
                      <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                {/* Barra fina plana de progresso na base do card */}
                <div
                  role="progressbar"
                  aria-label={`Progresso de leitura de ${book.title}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  className="h-1 w-full bg-line"
                >
                  <div
                    className="h-full bg-accent transition-all duration-200"
                    style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                  />
                </div>
              </article>
            );
          })}

          {!isDedicated && typeof onOpenDedicatedLibrary === 'function' && filteredBooks.length > visibleBooks.length && (
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onOpenDedicatedLibrary();
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-card px-4 text-xs font-semibold text-accent hover:border-accent"
            >
              <span>Ver todos os {filteredBooks.length} livros na Minha Biblioteca</span>
            </button>
          )}
        </div>
      )}

      {hasMoreWindowedBooks && (
        <div
          ref={libraryLoadMoreSentinelRef}
          data-testid="library-window-sentinel"
          className="flex justify-center pt-1"
        >
          <button
            type="button"
            onClick={() => {
              hapticTap();
              setBookRenderLimit((prev) =>
                Math.min(filteredBooks.length, prev + LIBRARY_WINDOW_BATCH)
              );
            }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] border border-line bg-card px-4 text-xs font-semibold tabular-nums text-ink hover:border-accent"
          >
            Mostrar mais ({visibleBooks.length} de {filteredBooks.length})
          </button>
        </div>
      )}

      {/* Folha de detalhes do livro (vincular, desvincular, destaques, remover) */}
      <NativeSheet
        isOpen={Boolean(selectedBook)}
        onClose={() => {
          setSelectedBookId(null);
          setConfirmDeleteOpen(false);
        }}
        title={selectedBook?.title || 'Detalhes do livro'}
        cancelLabel="Fechar"
      >
        {selectedBook && (
          <div className="space-y-5">
            {/* Cabeçalho do livro */}
            <div className="flex items-start gap-3.5">
              <div className="aspect-[2/3] w-20 shrink-0 overflow-hidden rounded-[6px] border border-line bg-elevated">
                {selectedBook.coverDataUrl ? (
                  <img
                    src={selectedBook.coverDataUrl}
                    alt={`Capa de ${selectedBook.title}`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center">
                    <FileText className="h-5 w-5 text-muted" strokeWidth={1.5} />
                    <span className="text-[10px] font-semibold text-subtle">
                      {FORMAT_LABELS[selectedBook.format] || 'ARQ'}
                    </span>
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-editorial text-base font-semibold leading-snug text-ink">
                  {selectedBook.title}
                </p>
                {selectedBook.author && (
                  <p className="text-xs text-muted">{selectedBook.author}</p>
                )}
                <p className="text-xs tabular-nums text-subtle">
                  {[
                    FORMAT_LABELS[selectedBook.format] || selectedBook.format,
                    formatFileSizeLabel(selectedBook.size),
                    STATUS_LABELS[selectedBook.status] || selectedBook.status,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <p className="text-xs font-medium tabular-nums text-ink">
                  {computeBookRemainingMetrics(selectedBook).summaryLine}
                </p>
                {(() => {
                  const selSummary = readingSummaryByBookId.get(selectedBook.id);
                  const line =
                    selSummary?.summaryLine ||
                    formatReadingDurationLabel(readingTimeByBook.get(selectedBook.id));
                  if (!line) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        setReadingDetailsBookId(selectedBook.id);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 text-left text-xs tabular-nums text-accent hover:underline"
                    >
                      <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                      <span>{line}</span>
                      {selSummary?.hasEstimatedLegacy && (
                        <span className="rounded-[5px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted">
                          estimado
                        </span>
                      )}
                    </button>
                  );
                })()}
              </div>
            </div>

            {/* Progresso manual via NativeStepper (útil inclusive para livros com DRM) */}
            <div className="rounded-[12px] border border-line bg-card p-3 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                Progresso manual
              </p>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-ink">Página atual</span>
                  <NativeStepper
                    value={Math.max(0, Number(selectedBook.currentPage) || 0)}
                    min={0}
                    max={Number(selectedBook.totalPages) > 0 ? Number(selectedBook.totalPages) : 99999}
                    step={1}
                    bigStep={10}
                    ariaLabel="Página atual do livro"
                    onChange={(nextVal) =>
                      handleUpdateManualPages(selectedBook, {
                        currentPage: nextVal,
                        totalPages: selectedBook.totalPages,
                      })
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-ink">Total de páginas</span>
                  <NativeStepper
                    value={Math.max(0, Number(selectedBook.totalPages) || 0)}
                    min={0}
                    max={99999}
                    step={1}
                    bigStep={25}
                    ariaLabel="Total de páginas do livro"
                    onChange={(nextVal) =>
                      handleUpdateManualPages(selectedBook, {
                        currentPage: selectedBook.currentPage,
                        totalPages: nextVal > 0 ? nextVal : null,
                      })
                    }
                  />
                </div>
              </div>
            </div>

            {selectedBook.hasLocalFile !== false && (
              <div className="space-y-2.5">
                {selectedBook.drmStatus === 'drm' && (
                  <div
                    data-testid="library-detail-drm-notice"
                    className="rounded-[12px] border border-amber-500/40 bg-card p-3.5 space-y-2"
                  >
                    <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                      <Lock className="h-3.5 w-3.5" strokeWidth={1.7} />
                      <span>Protegido (DRM · {selectedBook.drmType || 'proteção da loja'})</span>
                    </p>
                    <p className="text-xs leading-relaxed text-muted">
                      Este EPUB é protegido por DRM ({selectedBook.drmType || 'proteção da loja'}).
                      O OmniPrism não abre arquivos protegidos. Abra no app da loja onde comprou ou
                      use uma cópia sem DRM, se a loja oferecer. Você ainda pode catalogar e
                      atualizar páginas manualmente.
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={selectedBook.drmStatus === 'drm'}
                    onClick={() => {
                      if (selectedBook.drmStatus === 'drm') return;
                      const targetId = selectedBook.id;
                      hapticTap();
                      setSelectedBookId(null);
                      setReadingBookId(targetId);
                    }}
                    className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[6px] px-4 text-xs font-semibold ${
                      selectedBook.drmStatus === 'drm'
                        ? 'cursor-not-allowed border border-line bg-app text-subtle opacity-60'
                        : 'bg-accent text-accent-ink hover:opacity-90'
                    }`}
                  >
                    {selectedBook.drmStatus === 'drm' ? (
                      <Lock className="h-4 w-4" strokeWidth={1.6} />
                    ) : (
                      <BookOpen className="h-4 w-4" strokeWidth={1.6} />
                    )}
                    <span>{selectedBook.drmStatus === 'drm' ? 'Ler indisponível (DRM)' : 'Ler agora'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = selectedBook.id;
                      hapticTap();
                      setSelectedBookId(null);
                      setCoverStudioBookId(targetId);
                      setActiveToolSheet('coverStudio');
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-line bg-card px-3.5 text-xs font-semibold text-ink hover:border-muted"
                  >
                    <ImageIcon className="h-4 w-4 text-accent" strokeWidth={1.6} />
                    <span>Trocar capa</span>
                  </button>
                </div>

                {selectedBook.format === 'epub' && (
                  <div className="flex flex-wrap gap-2">
                    {selectedBook.drmStatus !== 'drm' && (
                      <button
                        type="button"
                        data-testid="library-detail-send-reader-btn"
                        onClick={() => {
                          const targetBook = selectedBook;
                          hapticTap();
                          setSelectedBookId(null);
                          setSenderLaunch({ book: targetBook, batchIds: [] });
                          setActiveToolSheet('readerSender');
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
                      >
                        <Send className="h-3.5 w-3.5" strokeWidth={1.7} />
                        <span>Enviar para o leitor</span>
                      </button>
                    )}
                    {selectedBook.drmStatus !== 'drm' && (
                      <button
                        type="button"
                        data-testid="library-detail-kindle-prep-btn"
                        onClick={() => {
                          const targetId = selectedBook.id;
                          hapticTap();
                          setSelectedBookId(null);
                          setKindleHubLaunch({ tab: 'prep', bookId: targetId });
                          setActiveToolSheet('kindleSync');
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-accent/50 bg-accent/10 px-3 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
                      >
                        <Upload className="h-3.5 w-3.5" strokeWidth={1.7} />
                        <span>Preparar para Kindle</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="library-reinspect-epub-btn"
                      disabled={busyDetailAction}
                      onClick={async () => {
                        setBusyDetailAction(true);
                        hapticTap();
                        try {
                          const { getBookFileById } = await import('../services/bookStorage.js');
                          const fullBook = await getBookFileById(selectedBook.id, { includeBlob: true });
                          if (!fullBook?.blob) {
                            showToast({ message: 'Arquivo binário ausente neste aparelho.', type: 'info' });
                            return;
                          }
                          const { inspectEpub } = await import('../services/epubInspector.js');
                          const res = await inspectEpub(fullBook.blob, {
                            fileName: `${fullBook.title || 'livro'}.epub`,
                          });
                          await updateBookFileMetadata(selectedBook.id, {
                            drmStatus: res.status,
                            drmType: res.drmType || null,
                            epubInspectedAt: res.inspectedAt,
                            epubDiagnostics: {
                              status: res.status,
                              drmType: res.drmType || null,
                              reasons: res.reasons || [],
                              warnings: res.warnings || [],
                            },
                          });
                          await loadLibrary();
                          showToast({
                            message:
                              res.status === 'drm'
                                ? `Reinspeção concluída: DRM detectado (${res.drmType}).`
                                : `Reinspeção concluída: EPUB válido (${res.status}).`,
                            type: res.status === 'drm' ? 'info' : 'success',
                          });
                        } catch {
                          showToast({ message: 'Falha ao reinspecionar o EPUB.', type: 'error' });
                        } finally {
                          setBusyDetailAction(false);
                        }
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent disabled:opacity-60"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                      <span>Reinspecionar EPUB</span>
                    </button>
                    <button
                      type="button"
                      data-testid="library-copy-epub-diagnostics-btn"
                      onClick={async () => {
                        hapticTap();
                        const { formatEpubDiagnosticsReport } = await import('../services/epubInspector.js');
                        const report = formatEpubDiagnosticsReport(
                          selectedBook.epubDiagnostics || {
                            status: selectedBook.drmStatus || 'não inspecionado',
                            drmType: selectedBook.drmType || null,
                            reasons: [],
                            warnings: [],
                          },
                          { book: selectedBook }
                        );
                        await navigator?.clipboard?.writeText?.(report).catch(() => {});
                        showToast({
                          message: 'Diagnóstico copiado (sem conteúdo do livro).',
                          type: 'success',
                        });
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent"
                    >
                      <Copy className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                      <span>Copiar diagnóstico</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {selectedBook.hasLocalFile === false && (
              <div className="rounded-[12px] border border-line bg-card p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-ink">
                  Arquivo não está neste aparelho
                </p>
                <p className="text-xs leading-relaxed text-muted">
                  Este livro veio de um backup de metadados. Reimporte o arquivo original para
                  religar sem perder seu progresso, destaques nem vocabulário.
                </p>
                <button
                  type="button"
                  disabled={relinkingId === selectedBook.id}
                  onClick={() => handleTriggerRelink(selectedBook.id)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-90"
                >
                  <Upload className="h-4 w-4" strokeWidth={1.5} />
                  <span>
                    {relinkingId === selectedBook.id ? 'Religando...' : 'Reimportar arquivo'}
                  </span>
                </button>
              </div>
            )}

            {/* Vínculo com obra catalogada de Leitura */}
            <div className="border-t border-line pt-4 space-y-3">
              <div className="space-y-0.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Vínculo com o Catálogo de Leitura
                </h3>
                <p className="text-[11px] text-subtle">
                  Sincroniza página atual, total de páginas e status pela data mais recente.
                  O arquivo em si permanece apenas neste aparelho.
                </p>
              </div>

              {selectedLinkedWork ? (
                <div className="rounded-[12px] border border-line bg-card p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-editorial truncate text-sm font-semibold text-ink">
                        {selectedLinkedWork.title}
                      </p>
                      <p className="truncate text-xs text-muted">
                        {selectedLinkedWork.creator || selectedLinkedWork.author || 'Obra vinculada'}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-[6px] border border-line bg-app px-2 py-1 text-[11px] font-medium text-accent">
                      <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Vinculado</span>
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {onSelectItem && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBookId(null);
                          onSelectItem(selectedLinkedWork);
                        }}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
                      >
                        <BookOpen className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Abrir ficha</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyDetailAction}
                      onClick={handleUnlinkWork}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-muted hover:text-ink disabled:opacity-60"
                    >
                      <Unlink className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Desvincular</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    data-testid="library-detail-catalog-btn"
                    disabled={busyBookActionId === selectedBook.id}
                    onClick={() => handleCatalogLocalBook(selectedBook)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[8px] bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-60"
                  >
                    <BookmarkPlus className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span>Catalogar em Leitura (sem duplicar)</span>
                  </button>

                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
                      strokeWidth={1.5}
                    />
                    <input
                      type="search"
                      value={linkSearchQuery}
                      onChange={(e) => setLinkSearchQuery(e.target.value)}
                      placeholder="Buscar obra de Leitura no Catálogo..."
                      aria-label="Buscar obra de Leitura para vincular"
                      className="min-h-[44px] w-full rounded-[6px] border border-line bg-app pl-9 pr-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                    />
                  </div>

                  {filteredReadingWorks.length === 0 ? (
                    <p className="py-2 text-xs text-muted">
                      {readingCatalogWorks.length === 0
                        ? 'Catalogue uma obra na aba Leitura para poder vincular aqui.'
                        : 'Nenhuma obra de Leitura encontrada com esse filtro.'}
                    </p>
                  ) : (
                    <div className="max-h-52 divide-y divide-line overflow-y-auto rounded-[12px] border border-line bg-card">
                      {filteredReadingWorks.map((work) => (
                        <button
                          key={work.id}
                          type="button"
                          disabled={busyDetailAction}
                          onClick={() => handleLinkToWork(work)}
                          className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-app disabled:opacity-60"
                        >
                          <div className="min-w-0">
                            <p className="font-editorial truncate text-xs font-semibold text-ink">
                              {work.title}
                            </p>
                            <p className="truncate text-[11px] text-muted">
                              {work.creator || work.author || 'Autor não informado'}
                            </p>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-accent">
                            <Link2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                            <span>Vincular</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Motor de leitura deste livro (apenas EPUB) */}
            {selectedBook.format === 'epub' && (
              <div className="border-t border-line pt-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Motor de leitura deste livro
                  </h3>
                  <span className="text-[11px] text-subtle">
                    {selectedBook.preferredEngine ? 'Escolha exclusiva' : 'Segue o padrão global'}
                  </span>
                </div>

                {(() => {
                  const effective = resolveEffectiveEpubEngine(selectedBook, {
                    epubEngine: globalEpubEngine,
                  });
                  return (
                    <>
                      <div className="grid grid-cols-2 gap-2.5">
                        {EPUB_ENGINE_OPTIONS.map((opt) => {
                          const isActive = effective.engineId === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={busyDetailAction}
                              aria-pressed={isActive}
                              onClick={() =>
                                handleSetBookPreferredEngine(selectedBook.id, opt.id)
                              }
                              className={`flex min-h-[80px] flex-col justify-between gap-1 rounded-[12px] border p-3 text-left transition-colors disabled:opacity-60 ${
                                isActive
                                  ? 'border-accent bg-elevated'
                                  : 'border-line bg-card hover:border-muted'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-xs font-semibold text-ink">{opt.name}</span>
                                {isActive && (
                                  <span className="inline-flex shrink-0 items-center rounded-[6px] bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-ink">
                                    Ativo
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] leading-snug text-muted">
                                {opt.description}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                      {selectedBook.preferredEngine && (
                        <button
                          type="button"
                          disabled={busyDetailAction}
                          onClick={() => handleSetBookPreferredEngine(selectedBook.id, null)}
                          className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs font-medium text-muted hover:text-ink"
                        >
                          Voltar a seguir o padrão global ({getEpubEngineMeta(globalEpubEngine).shortLabel})
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            {/* Destaques e notas */}
            <div className="border-t border-line pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted tabular-nums">
                  Destaques e notas ({selectedBook.highlights?.length || 0})
                </h3>
                {(selectedBook.highlights?.length || 0) > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportHighlights('copy')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
                    >
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Copiar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportHighlights('download')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
                    >
                      <FileText className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Exportar .md</span>
                    </button>
                  </div>
                )}
              </div>

              {!selectedBook.highlights || selectedBook.highlights.length === 0 ? (
                <p className="text-xs text-muted">
                  Nenhum destaque ainda. Importe um arquivo My Clippings.txt do Kindle ou destaque
                  trechos durante a leitura.
                </p>
              ) : (
                <div className="max-h-60 divide-y divide-line overflow-y-auto rounded-[12px] border border-line bg-card">
                  {selectedBook.highlights.map((hl) => {
                    const originLabel = formatHighlightEngineLabel(hl);
                    return (
                      <article key={hl.id} className="space-y-1 p-3">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums text-subtle">
                          <span className="font-semibold text-muted">
                            {hl.type === 'note'
                              ? 'Nota'
                              : hl.type === 'bookmark'
                                ? 'Marcador'
                                : 'Destaque'}
                          </span>
                          {hl.location && <span>Pos. {hl.location}</span>}
                          {!hl.location && Number(hl.page) > 0 && <span>Pág. {hl.page}</span>}
                          {originLabel && <span>{originLabel}</span>}
                        </div>
                        {hl.text && (
                          <blockquote className="border-l-2 border-accent/60 pl-2.5 text-xs leading-relaxed text-ink">
                            {hl.text}
                          </blockquote>
                        )}
                        {hl.note && (
                          <p className="text-xs leading-relaxed text-muted">{hl.note}</p>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}

              {(selectedBook.highlights?.length || 0) > 0 && (
                <button
                  type="button"
                  data-testid="library-export-clippings-btn"
                  onClick={() => handleExportHighlights('clippings')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] px-2 text-xs font-medium text-muted hover:text-ink"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Exportar no formato Clippings (.txt)</span>
                </button>
              )}
            </div>

            {/* Vocabulário salvo & revisão silenciosa (flashcards) */}
            {(selectedBook.vocabulary?.length || 0) > 0 && (
              <div className="border-t border-line pt-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted tabular-nums">
                    Vocabulário ({selectedBook.vocabulary.length})
                  </h3>
                  <button
                    type="button"
                    data-testid="library-vocab-review-btn"
                    onClick={() => {
                      hapticTap();
                      setFlashcardsBookId(selectedBook.id);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-accent/40 bg-accent/15 px-3 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
                  >
                    <BookOpen className="h-3.5 w-3.5" strokeWidth={1.6} />
                    <span>Revisar palavras</span>
                  </button>
                </div>
                <p className="text-xs text-muted tabular-nums">
                  {selectedBook.vocabulary.filter((w) => w?.mastered).length} de{' '}
                  {selectedBook.vocabulary.length} dominadas.
                </p>
              </div>
            )}

            {/* Remoção com confirmação explícita */}
            <div className="border-t border-line pt-4">
              {!confirmDeleteOpen ? (
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setConfirmDeleteOpen(true);
                  }}
                  style={{ color: 'var(--native-danger)' }}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3.5 text-xs font-semibold hover:border-muted"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                  <span>Remover da Biblioteca</span>
                </button>
              ) : (
                <div className="rounded-[12px] border border-line bg-card p-3.5 space-y-3">
                  <p className="text-xs leading-relaxed text-ink">
                    Remover “{selectedBook.title}” apagará o arquivo local e os destaques salvos
                    neste aparelho. A obra no Catálogo (se vinculada) não será apagada.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busyDetailAction}
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="min-h-[44px] flex-1 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={busyDetailAction}
                      onClick={handleConfirmDeleteBook}
                      style={{
                        backgroundColor: 'var(--native-danger)',
                        color: 'var(--native-danger-contrast)',
                      }}
                      className="min-h-[44px] flex-1 rounded-[6px] px-3 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                    >
                      Confirmar remoção
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </NativeSheet>

      {/* Folha de gerenciamento das Coleções da Biblioteca (`library_collections`) */}
      <NativeSheet
        isOpen={collectionManagerOpen}
        onClose={() => {
          setCollectionManagerOpen(false);
          setEditingCollectionId(null);
        }}
        title="Coleções da Biblioteca"
        cancelLabel="Fechar"
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-muted">
            Organize seus arquivos locais em coleções personalizadas. Incluir ou remover um livro
            de uma coleção nunca altera nem apaga o arquivo original.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreateCollection(newCollectionName);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              data-testid="library-new-collection-input"
              value={newCollectionName}
              onChange={(e) => setNewCollectionName(e.target.value)}
              maxLength={80}
              placeholder="Ex.: Cosmere, Estudos ENEM, Para ler no Xteink"
              aria-label="Nome da nova coleção da Biblioteca"
              className="min-h-[44px] flex-1 rounded-[10px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
            <button
              type="submit"
              data-testid="library-create-collection-submit"
              disabled={!newCollectionName.trim()}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-xs font-semibold text-accent-ink disabled:opacity-50"
            >
              <Plus className="h-4 w-4" strokeWidth={2} />
              <span>Criar</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-subtle">Sugestões:</span>
            {SUGGESTED_LIBRARY_COLLECTIONS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleCreateCollection(preset)}
                className="inline-flex min-h-[44px] items-center rounded-[8px] border border-line bg-card px-2.5 text-xs font-medium text-ink hover:border-accent"
              >
                + {preset}
              </button>
            ))}
          </div>

          {libraryCollections.length === 0 ? (
            <p className="rounded-[10px] border border-line bg-card p-3 text-xs text-muted">
              Nenhuma coleção criada ainda.
            </p>
          ) : (
            <div className="divide-y divide-line rounded-[12px] border border-line bg-card">
              {libraryCollections.map((col) => {
                const isEditing = editingCollectionId === col.id;
                const count = (col.bookIds || []).filter((id) =>
                  books.some((b) => b.id === id)
                ).length;
                return (
                  <div key={col.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                    {isEditing ? (
                      <div className="flex flex-1 items-center gap-2">
                        <input
                          type="text"
                          value={editingCollectionName}
                          onChange={(e) => setEditingCollectionName(e.target.value)}
                          maxLength={80}
                          aria-label={`Renomear coleção ${col.name}`}
                          className="min-h-[44px] flex-1 rounded-[8px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveRenameCollection(col.id)}
                          className="min-h-[44px] rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink"
                        >
                          Salvar
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="w-full space-y-2">
                          <Suspense fallback={null}>
                            {(() => {
                              const colBooks = (Array.isArray(col.bookIds) ? col.bookIds : [])
                                .map((id) => books.find((b) => b.id === id))
                                .filter(Boolean)
                                .map((b) => ({
                                  id: b.id,
                                  title: b.title || 'Sem título',
                                  author: b.author || '',
                                  domain: 'reading',
                                  workType: 'book',
                                  status: b.status === 'completed' ? 'completed' : b.progressPct > 0 ? 'playing' : 'queued',
                                  progress: Number(b.progressPct || 0),
                                  coverUrl: b.coverDataUrl || b.coverUrl || '',
                                }));
                              const doneCount = colBooks.filter((b) => b.status === 'completed').length;
                              return (
                                <LazyCollectionWorldCard
                                  folder={{
                                    id: col.id,
                                    name: col.name,
                                    kind: 'manual',
                                    worldScope: 'books',
                                    orderedWorkIds: colBooks.map((b) => b.id),
                                  }}
                                  metrics={{
                                    orderedWorks: colBooks,
                                    total: colBooks.length,
                                    effectiveTotal: colBooks.length,
                                    completed: doneCount,
                                    inProgress: colBooks.filter((b) => b.status === 'playing').length,
                                    percent: colBooks.length > 0 ? Math.round((doneCount / colBooks.length) * 100) : 0,
                                    countUnitLabel: 'livros',
                                    aspectVariant: 'portrait',
                                    nextUpWorkId: colBooks.find((b) => b.status !== 'completed')?.id || null,
                                    averageRating: null,
                                    paceHint: null,
                                    isCompleted: colBooks.length > 0 && doneCount === colBooks.length,
                                  }}
                                  variant="strip"
                                  themeMode={themeMode}
                                  onOpenFolder={() => {
                                    setSelectedCollectionId(col.id);
                                    setCollectionsSheetOpen(false);
                                  }}
                                  onSelectWork={(w) => {
                                    const targetBook = books.find((b) => b.id === w.id);
                                    if (targetBook) {
                                      setCollectionsSheetOpen(false);
                                      handleOpenBook(targetBook);
                                    }
                                  }}
                                />
                              );
                            })()}
                          </Suspense>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid={`library-collection-send-${col.id}`}
                            onClick={() => {
                              hapticTap();
                              setCollectionsSheetOpen(false);
                              setSenderLaunch({
                                book: null,
                                batchIds: Array.isArray(col.bookIds) ? col.bookIds : [],
                              });
                              setActiveToolSheet('readerSender');
                            }}
                            aria-label={`Enviar coleção ${col.name} para o leitor`}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent"
                          >
                            <Send className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />
                            <span>Enviar</span>
                          </button>
                          {typeof onOpenShareStudio === 'function' && (
                            <button
                              type="button"
                              data-testid={`library-collection-share-${col.id}`}
                              onClick={() => {
                                hapticTap();
                                setCollectionsSheetOpen(false);
                                onOpenShareStudio({
                                  origin: 'collection',
                                  collectionId: col.id,
                                  collectionKind: 'library',
                                  domain: 'reading',
                                });
                              }}
                              aria-label={`Compartilhar coleção ${col.name}`}
                              className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] border border-accent/40 bg-accent/10 px-3 text-xs font-semibold text-accent hover:bg-accent/20"
                            >
                              <Share2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span>Compartilhar coleção</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCollectionId(col.id);
                              setEditingCollectionName(col.name);
                            }}
                            className="min-h-[44px] rounded-[8px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent"
                          >
                            Renomear
                          </button>
                          <button
                            type="button"
                            aria-label={`Remover coleção ${col.name}`}
                            onClick={() => handleDeleteCollection(col)}
                            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-line bg-app text-muted hover:border-red-500 hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.6} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </NativeSheet>

      {/* Folha para atribuir um livro às Coleções da Biblioteca */}
      <NativeSheet
        isOpen={Boolean(collectionPickerBook)}
        onClose={() => {
          setCollectionPickerBookId(null);
          setInlineCollectionDraft('');
        }}
        title={collectionPickerBook ? `Coleções · ${collectionPickerBook.title}` : 'Coleções'}
        cancelLabel="Concluir"
      >
        {collectionPickerBook && (
          <div className="space-y-4">
            <p className="text-xs text-muted">
              Toque nas coleções abaixo para incluir ou remover este livro. O arquivo original
              permanece intacto.
            </p>

            {libraryCollections.length > 0 && (
              <div className="divide-y divide-line rounded-[12px] border border-line bg-card">
                {libraryCollections.map((col) => {
                  const isIn = (col.bookIds || []).includes(collectionPickerBook.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      aria-pressed={isIn}
                      onClick={() =>
                        handleToggleBookInCollection(col.id, collectionPickerBook.id)
                      }
                      className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left hover:bg-app"
                    >
                      <span className="truncate text-xs font-semibold text-ink">
                        {col.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 text-[11px] font-semibold ${
                          isIn
                            ? 'border-accent bg-accent text-accent-ink'
                            : 'border-line bg-app text-muted'
                        }`}
                      >
                        {isIn && <Check className="h-3 w-3" strokeWidth={2} />}
                        <span>{isIn ? 'Na coleção' : 'Adicionar'}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCreateCollection(inlineCollectionDraft, {
                  attachBookId: collectionPickerBook.id,
                });
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={inlineCollectionDraft}
                onChange={(e) => setInlineCollectionDraft(e.target.value)}
                maxLength={80}
                placeholder="Nova coleção para este livro..."
                aria-label="Criar nova coleção e adicionar este livro"
                className="min-h-[44px] flex-1 rounded-[10px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                disabled={!inlineCollectionDraft.trim()}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[10px] bg-accent px-3.5 text-xs font-semibold text-accent-ink disabled:opacity-50"
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                <span>Criar</span>
              </button>
            </form>
          </div>
        )}
      </NativeSheet>

      {/* Folha de vínculo manual para títulos ambíguos/sem correspondência de My Clippings.txt */}
      <NativeSheet
        isOpen={pendingClippings.length > 0}
        onClose={() => {
          setPendingClippings([]);
          setClippingsChoices({});
        }}
        title="Vincular destaques do Kindle"
        cancelLabel="Ignorar todos"
        saveLabel={applyingClippings ? 'Salvando...' : 'Aplicar vínculos'}
        onSave={handleApplyPendingClippings}
        saveDisabled={applyingClippings}
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-muted">
            {books.length === 0
              ? 'Ainda não há livros importados na sua Biblioteca local. Importe primeiro seus arquivos (.epub, .pdf ou .cbz) e depois importe o My Clippings.txt novamente para vincular os destaques.'
              : 'Alguns livros do seu arquivo My Clippings.txt não tiveram correspondência única na Biblioteca local. Escolha o livro correspondente ou deixe como Ignorar.'}
          </p>

          <div className="divide-y divide-line rounded-[12px] border border-line bg-card">
            {pendingClippings.map((item, idx) => {
              const key = `${idx}:${item.group.normalizedTitle}`;
              const currentValue = clippingsChoices[key] || 'ignore';
              return (
                <div key={key} className="space-y-2 p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-editorial text-xs font-semibold text-ink">
                      {item.group.title}
                    </p>
                    <span className="shrink-0 text-[11px] tabular-nums text-subtle">
                      {item.group.entries.length} item(ns) ·{' '}
                      {item.status === 'ambiguous' ? 'Ambíguo' : 'Sem correspondência'}
                    </span>
                  </div>
                  {item.group.author && (
                    <p className="text-[11px] text-muted">{item.group.author}</p>
                  )}

                  <label className="block">
                    <span className="sr-only">Escolher livro para {item.group.title}</span>
                    <select
                      value={currentValue}
                      onChange={(e) =>
                        setClippingsChoices((prev) => ({
                          ...prev,
                          [key]: e.target.value,
                        }))
                      }
                      className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="ignore">Ignorar estes destaques</option>
                      {item.candidates.map((cand) => (
                        <option key={cand.id} value={cand.id}>
                          {cand.title} ({FORMAT_LABELS[cand.format] || cand.format})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              );
            })}
          </div>
        </div>
      </NativeSheet>

      {/* Ferramentas 5C sob demanda (carregadas via import() dinâmico) */}
      <Suspense fallback={null}>
        {activeToolSheet === 'pdfToEpub' && (
          <PdfToEpubSheet
            isOpen
            onClose={() => setActiveToolSheet(null)}
            books={books}
            onLibraryChanged={loadLibrary}
          />
        )}
        {activeToolSheet === 'xteink' && (
          <XteinkOptimizerSheet
            isOpen
            onClose={() => setActiveToolSheet(null)}
            books={books}
            collections={libraryCollections}
            onLibraryChanged={loadLibrary}
          />
        )}
        {activeToolSheet === 'kindleSync' && (
          <KindleSyncSheet
            isOpen
            onClose={() => {
              setActiveToolSheet(null);
              setKindleHubLaunch({ tab: 'sync', bookId: null });
            }}
            books={books}
            catalogItems={items}
            profile={profile}
            initialTab={kindleHubLaunch.tab}
            initialBookId={kindleHubLaunch.bookId}
            onAddItem={onAddItem}
            onUpdateItem={onUpdateItem}
            onUpdateProfile={onUpdateProfile}
            onOpenFlashcards={(targetBookId) => setFlashcardsBookId(targetBookId)}
            onOpenEinkStudio={(deviceId) => {
              setEinkStudioDevice(deviceId || 'kindle-2024');
              setActiveToolSheet('einkStudio');
            }}
            onLibraryChanged={loadLibrary}
          />
        )}
        {activeToolSheet === 'readerSender' && (
          <OmniKindleSenderSheet
            isOpen
            onClose={() => {
              setActiveToolSheet(null);
              setSenderLaunch({ book: null, batchIds: [] });
            }}
            book={senderLaunch.book}
            books={senderLaunch.book ? [] : books}
            initialSelectedBookIds={senderLaunch.batchIds}
            catalogItems={items}
            profile={profile}
            onLibraryChanged={loadLibrary}
            showToast={showToast}
          />
        )}
        {activeToolSheet === 'einkStudio' && (
          <EinkStudioSheet
            isOpen
            onClose={() => {
              setActiveToolSheet(null);
              setEinkStudioDevice(null);
            }}
            books={books}
            collections={libraryCollections}
            catalogItems={items}
            initialDevice={einkStudioDevice}
            onOpenKindleBookPrep={() => {
              setKindleHubLaunch({ tab: 'prep', bookId: null });
              setActiveToolSheet('kindleSync');
            }}
            onLibraryChanged={loadLibrary}
          />
        )}
        {activeToolSheet === 'coverStudio' && (
          <BookCoverStudioModal
            isOpen
            onClose={() => {
              setActiveToolSheet(null);
              setCoverStudioBookId(null);
            }}
            books={books}
            initialBookId={coverStudioBookId}
            onUpdateItem={onUpdateItem}
            onLibraryChanged={loadLibrary}
          />
        )}
      </Suspense>

      {/* Leitor estilo Kindle / OLED (5B — carregado sob demanda via import()) */}
      <Suspense fallback={null}>
        {readingBookId && (
          <EinkReaderModal
            bookId={readingBookId}
            catalogWork={
              (() => {
                const readingBook = books.find((b) => b.id === readingBookId);
                return readingBook?.workId
                  ? catalogWorkById.get(String(readingBook.workId)) || null
                  : null;
              })()
            }
            onClose={() => {
              setReadingBookId(null);
              loadLibrary();
            }}
            onOpenLibrarySettings={() => {
              setReadingBookId(null);
              setLibrarySettingsOpen(true);
            }}
            onSyncLinkedWork={onUpdateItem}
            onBookUpdated={loadLibrary}
            onShareExcerpt={({ text, formatted, book: excerptBook, catalogWork: linked }) => {
              setReadingBookId(null);
              loadLibrary();
              if (typeof onOpenShareStudio === 'function') {
                onOpenShareStudio({
                  origin: linked?.id || excerptBook?.workId ? 'work' : 'library',
                  domain: 'reading',
                  workId: linked?.id || excerptBook?.workId || null,
                  initialCaption: text || formatted || '',
                });
              }
            }}
          />
        )}
      </Suspense>

      {/* Flashcards silenciosos de vocabulário (lazy-load) */}
      <Suspense fallback={null}>
        {flashcardsBook && (
          <VocabularyFlashcardsSheet
            isOpen={Boolean(flashcardsBook)}
            onClose={() => setFlashcardsBookId(null)}
            bookTitle={flashcardsBook.title}
            vocabulary={flashcardsBook.vocabulary || []}
            onUpdateVocabulary={async (nextVocab) => {
              const res = await updateBookFileMetadata(flashcardsBook.id, {
                vocabulary: nextVocab,
              });
              if (res?.ok) {
                setBooks((prev) =>
                  prev.map((b) =>
                    b.id === flashcardsBook.id ? { ...b, vocabulary: nextVocab } : b
                  )
                );
              }
            }}
          />
        )}
      </Suspense>

      {/* Detalhes de leitura (Fase 2 — NativeSheet) */}
      <ReadingDetailsSheet
        isOpen={Boolean(readingDetailsBookId)}
        onClose={() => setReadingDetailsBookId(null)}
        title={books.find((b) => b.id === readingDetailsBookId)?.title || ''}
        summary={readingDetailsBookId ? readingSummaryByBookId.get(readingDetailsBookId) : null}
        prefs={readerPrefs}
      />

      {/* Gaveta Ferramentas da Biblioteca (NativeSheet — Fase 3B) */}
      <NativeSheet
        isOpen={toolsDrawerOpen}
        onClose={() => setToolsDrawerOpen(false)}
        title="Ferramentas da Biblioteca"
        cancelLabel="Fechar"
      >
        <div data-testid="library-tools-sheet">
          <NativeGroupedList footer="Arquivos locais não sincronizam entre aparelhos; as ferramentas processam tudo localmente.">
            <NativeRow
              icon={Send}
              title="Enviar para o leitor (Kindle · Xteink · Lote)"
              detail="Prepara metadados, capa e sumário e envia por e-mail, USB, SD, Wi-Fi ou pacote .zip"
              chevron
              data-testid="library-open-reader-sender-btn"
              onClick={() => {
                setToolsDrawerOpen(false);
                setSelectedBookId(null);
                setSenderLaunch({ book: null, batchIds: [] });
                setActiveToolSheet('readerSender');
              }}
            />
            <NativeRow
              icon={Wrench}
              title={`Estúdio E-ink (Kindle · ${XTEINK_UI_LABEL})`}
              detail={`Mangá & HQ no Kindle · Livros, verificador, tela de descanso e Cartão SD (${XTEINK_UI_LABEL})`}
              chevron
              data-testid="library-open-eink-studio-btn"
              onClick={() => {
                setToolsDrawerOpen(false);
                setSelectedBookId(null);
                setEinkStudioDevice(null);
                setActiveToolSheet('einkStudio');
              }}
            />
            <NativeRow
              icon={FileText}
              title="Converter PDF → EPUB"
              detail="Extrai texto e capítulos de PDFs para leitura fluida"
              chevron
              onClick={() => {
                setToolsDrawerOpen(false);
                setSelectedBookId(null);
                setActiveToolSheet('pdfToEpub');
              }}
            />
            <NativeRow
              icon={SlidersHorizontal}
              title="Otimizar EPUB para Xteink"
              detail="Reduz peso e ajusta layout para leitores e-ink compactos"
              chevron
              onClick={() => {
                setToolsDrawerOpen(false);
                setSelectedBookId(null);
                setActiveToolSheet('xteink');
              }}
            />
            <NativeRow
              icon={ImageIcon}
              title="Criar / Trocar Capa"
              detail="Escolha ou gere uma capa personalizada para seus livros"
              chevron
              onClick={() => {
                setToolsDrawerOpen(false);
                setSelectedBookId(null);
                setCoverStudioBookId(books[0]?.id || null);
                setActiveToolSheet('coverStudio');
              }}
            />
            <NativeRow
              icon={Upload}
              title="Importar My Clippings.txt"
              detail="Central Kindle: enviar EPUB, My Clippings.txt, progresso e vocab.db"
              chevron
              onClick={() => {
                setToolsDrawerOpen(false);
                setSelectedBookId(null);
                setKindleHubLaunch({ tab: 'sync', bookId: null });
                setActiveToolSheet('kindleSync');
              }}
            />
          </NativeGroupedList>

          <div className="mt-4 space-y-2 rounded-[12px] border border-line bg-card p-3">
            <span className="block text-xs font-semibold text-ink">
              Gerar cópia otimizada para {XTEINK_UI_LABEL}/Kindle automaticamente
            </span>
            <p className="text-[11px] leading-relaxed text-subtle">
              Quando ativado, cada EPUB sem DRM importado gera também uma cópia pronta para baixar
              e copiar no cartão SD ou enviar ao Kindle.
            </p>
            <NativeSegmentedControl
              ariaLabel="Gerar cópia otimizada automaticamente ao importar EPUB"
              options={[
                { value: 'off', label: 'Desativado' },
                { value: 'on', label: 'Ativado' },
              ]}
              value={autoOptimizeOnImport ? 'on' : 'off'}
              onChange={(val) => {
                hapticTap();
                const enabled = val === 'on';
                setAutoOptimizeOnImport(enabled);
                try {
                  if (typeof localStorage !== 'undefined') {
                    localStorage.setItem(AUTO_OPTIMIZE_IMPORT_STORAGE_KEY, enabled ? '1' : '0');
                  }
                } catch {
                  // Storage indisponível
                }
              }}
            />
          </div>
        </div>
      </NativeSheet>

      {/* Gaveta Configurações da Biblioteca (NativeSheet — alias explícito dos grupos Leitura e Biblioteca) */}
      <NativeSheet
        isOpen={librarySettingsOpen}
        onClose={() => setLibrarySettingsOpen(false)}
        title="Configurações da Biblioteca"
        cancelLabel="Fechar"
      >
        <div data-testid="library-settings-sheet">
          <LibrarySettingsSheetContent
            prefs={readerPrefs}
            onUpdatePrefs={handleUpdateReaderPrefs}
            metrics={metrics}
            onEngineSelected={(opt) => {
              showToast({
                message: `Motor padrão de EPUB: ${opt.name}.`,
                type: 'success',
              });
            }}
            onOpenBackupModal={
              typeof onOpenBackupModal === 'function'
                ? () => {
                    setLibrarySettingsOpen(false);
                    onOpenBackupModal();
                  }
                : null
            }
          />
        </div>
      </NativeSheet>
    </section>
  );
}
