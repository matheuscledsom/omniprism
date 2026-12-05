import {
  AlertCircle,
  BookOpen,
  Check,
  Copy,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Link2,
  Lock,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { inferDomainFromWork } from '../config/domainConfig.js';
import { useToast } from '../context/ToastContext.jsx';
import { hapticSuccess, hapticTap, hapticWarning } from '../lib/haptics.js';
import {
  computeLibraryMetrics,
  formatBookCardPageSummary,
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
  deleteBookFile,
  formatHighlightsForExport,
  linkBookToCatalogWork,
  listBookFiles,
  listBookReadingSessions,
  mergeBookHighlights,
  resolveLinkedBookCatalogSync,
  unlinkBookFromCatalogWork,
  updateBookFileMetadata,
} from '../services/bookStorage.js';
import { triggerFileDownload } from '../services/codiceDatabase.js';
import {
  isKindleClippingsFile,
  matchKindleBooksToLibrary,
  parseKindleClippings,
} from '../services/kindleClippings.js';
import { NativeEmptyState } from './native/NativeEmptyState.jsx';
import { NativeSheet } from './native/NativeSheet.jsx';
import { NativeSkeleton } from './native/NativeSkeleton.jsx';

const EinkReaderModal = lazy(() =>
  import('./EinkReaderModal.jsx').then((m) => ({ default: m.EinkReaderModal }))
);

const PdfToEpubSheet = lazy(() =>
  import('./LibraryToolsSheets.jsx').then((m) => ({ default: m.PdfToEpubSheet }))
);

const XteinkOptimizerSheet = lazy(() =>
  import('./LibraryToolsSheets.jsx').then((m) => ({ default: m.XteinkOptimizerSheet }))
);

const BookCoverStudioModal = lazy(() =>
  import('./BookCoverStudioModal.jsx').then((m) => ({ default: m.BookCoverStudioModal }))
);

const FORMAT_LABELS = Object.freeze({
  epub: 'EPUB',
  pdf: 'PDF',
  cbz: 'CBZ',
});

const STATUS_LABELS = Object.freeze({
  unread: 'Não iniciado',
  reading: 'Em leitura',
  playing: 'Em leitura',
  rewatching: 'Relendo',
  completed: 'Concluído',
  paused: 'Pausado',
  dropped: 'Abandonado',
});

function formatFileSizeLabel(bytes) {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe === 0) return 'Tamanho não informado';
  if (safe < 1024 * 1024) {
    return `${Math.max(1, Math.round(safe / 1024))} KB`;
  }
  return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
}

export function MyLibrarySection({
  items = [],
  onUpdateItem = null,
  onSelectItem = null,
}) {
  const { showToast } = useToast();

  const [books, setBooks] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Importação múltipla com progresso por arquivo e cancelamento
  const [importing, setImporting] = useState(false);
  const [importQueue, setImportQueue] = useState([]);
  const [importNotices, setImportNotices] = useState([]);
  const abortControllerRef = useRef(null);
  const fileInputRef = useRef(null);

  // Reimportar arquivo faltante (após restauração de backup em outro aparelho)
  const relinkInputRef = useRef(null);
  const [relinkTargetId, setRelinkTargetId] = useState(null);
  const [relinkingId, setRelinkingId] = useState(null);

  // Folha de detalhes do livro e Leitor Kindle/OLED (5B / 5B.1)
  const [selectedBookId, setSelectedBookId] = useState(null);
  const [readingBookId, setReadingBookId] = useState(null);
  // Ferramentas da Biblioteca (5C — carregadas via import() dinâmico)
  const [activeToolSheet, setActiveToolSheet] = useState(null); // null | 'pdfToEpub' | 'xteink' | 'coverStudio'
  const [coverStudioBookId, setCoverStudioBookId] = useState(null);
  const [linkSearchQuery, setLinkSearchQuery] = useState('');
  const [globalEpubEngine, setGlobalEpubEngine] = useState(
    () => loadReaderPreferences().epubEngine
  );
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
      const [loadedBooks, loadedSessions] = await Promise.all([
        listBookFiles({ includeBlob: false }),
        listBookReadingSessions(),
      ]);
      setBooks(loadedBooks);
      setSessions(loadedSessions);
    } catch {
      setLoadError(
        'Não foi possível carregar sua Biblioteca local. Verifique as permissões de armazenamento do navegador e tente novamente.'
      );
    } finally {
      setLoading(false);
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
              const merged = mergeBookHighlights(item.book.highlights, item.group.entries);
              await updateBookFileMetadata(item.book.id, { highlights: merged });
              clippingsAddedTotal += item.group.entries.length;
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

  const handleSelectGlobalEpubEngine = (engineId) => {
    hapticTap();
    const currentPrefs = loadReaderPreferences();
    const saved = saveReaderPreferences({ ...currentPrefs, epubEngine: engineId });
    setGlobalEpubEngine(saved.epubEngine);
    showToast({
      message: `Motor padrão de EPUB: ${getEpubEngineMeta(saved.epubEngine).name}.`,
      type: 'success',
    });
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
        onUpdateItem(work.id, res.workPatch);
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
    const text = formatHighlightsForExport(selectedBook);
    if (mode === 'download') {
      const slug = String(selectedBook.title || 'destaques')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      triggerFileDownload(
        text,
        `${slug || 'livro'}-destaques.md`,
        'text/markdown;charset=utf-8'
      );
      hapticSuccess();
      showToast({ message: 'Destaques baixados em Markdown (.md).', type: 'success' });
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
      data-testid="my-library-section"
      className="border-t border-line pt-5 space-y-4"
    >
      {/* Inputs ocultos para importação múltipla e religação */}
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
        ref={relinkInputRef}
        type="file"
        accept=".epub,.pdf,.cbz,application/epub+zip,application/pdf"
        onChange={handleRelinkFileChange}
        className="hidden"
        aria-label="Selecionar arquivo local para religar livro"
      />

      {/* Cabeçalho e barra de ferramentas da Biblioteca (5A + 5C) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.5} />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                Minha Biblioteca
              </h2>
            </div>
            <p className="text-[11px] leading-relaxed text-subtle">
              Os arquivos ficam salvos apenas neste aparelho (não sincronizam entre aparelhos).
              Somente o progresso das obras vinculadas ao Catálogo é sincronizado.
            </p>
          </div>

          <button
            type="button"
            data-testid="library-import-button"
            disabled={importing}
            onClick={() => {
              hapticTap();
              fileInputRef.current?.click();
            }}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Upload className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>+ Importar Arquivo</span>
          </button>
        </div>

        {/* Barra de ferramentas 5C: Conversor PDF -> EPUB, Otimizador Xteink e Criador de Capas */}
        <div
          data-testid="library-tools-toolbar"
          className="flex flex-wrap items-center gap-2"
        >
          <button
            type="button"
            data-testid="library-tool-convert-pdf"
            onClick={() => {
              hapticTap();
              setSelectedBookId(null);
              setActiveToolSheet('pdfToEpub');
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-card px-3 text-xs font-semibold text-ink transition-colors hover:border-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <FileText className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.75} />
            <span>Converter PDF → EPUB</span>
          </button>

          <button
            type="button"
            data-testid="library-tool-xteink"
            onClick={() => {
              hapticTap();
              setSelectedBookId(null);
              setActiveToolSheet('xteink');
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-card px-3 text-xs font-semibold text-ink transition-colors hover:border-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.75} />
            <span>Otimizar EPUB para Xteink</span>
          </button>

          <button
            type="button"
            data-testid="library-tool-cover-studio"
            onClick={() => {
              hapticTap();
              setSelectedBookId(null);
              setCoverStudioBookId(books[0]?.id || null);
              setActiveToolSheet('coverStudio');
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-card px-3 text-xs font-semibold text-ink transition-colors hover:border-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.75} />
            <span>Criar / Trocar Capa</span>
          </button>
        </div>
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

      {/* Resumo de métricas da Biblioteca local (tabular-nums) */}
      <div
        data-testid="library-metrics-summary"
        className="grid grid-cols-2 gap-3 border-y border-line py-3 sm:grid-cols-4 tabular-nums"
      >
        <div className="flex min-h-[44px] flex-col justify-center px-1">
          <span className="text-[11px] font-medium uppercase tracking-wider text-subtle">
            Arquivos locais
          </span>
          <span className="text-sm font-semibold text-ink">
            {metrics.totalFiles}{' '}
            <span className="text-xs font-normal text-muted">
              ({metrics.readingCount} em leitura)
            </span>
          </span>
          <span className="text-[11px] text-subtle">
            EPUB {metrics.byFormat.epub} · PDF {metrics.byFormat.pdf} · CBZ {metrics.byFormat.cbz}
          </span>
        </div>

        <div className="flex min-h-[44px] flex-col justify-center px-1">
          <span className="text-[11px] font-medium uppercase tracking-wider text-subtle">
            Páginas
          </span>
          <span className="text-sm font-semibold text-ink">
            {metrics.pagesRead} lidas
          </span>
          <span className="text-[11px] text-subtle">
            Faltam {metrics.pagesRemaining} em leitura
          </span>
        </div>

        <div className="flex min-h-[44px] flex-col justify-center px-1">
          <span className="text-[11px] font-medium uppercase tracking-wider text-subtle">
            Progresso médio
          </span>
          <span className="text-sm font-semibold text-ink">
            {metrics.averageProgressPct}%
          </span>
          <span className="text-[11px] text-subtle">
            {metrics.qualifyingBooksCount > 0
              ? `${metrics.qualifyingBooksCount} com leitura iniciada`
              : 'Nenhum iniciado ainda'}
          </span>
        </div>

        <div className="flex min-h-[44px] flex-col justify-center px-1">
          <span className="text-[11px] font-medium uppercase tracking-wider text-subtle">
            Ritmo (14 dias)
          </span>
          <span className="text-sm font-semibold text-ink">
            {metrics.hasReadingPace ? `${metrics.pacePagesPerDay} pág/dia` : 'Sem ritmo ainda'}
          </span>
          <span className="text-[11px] text-subtle">
            {metrics.hasReadingPace
              ? `Estimativa: ${metrics.estimatedTimeLabel}`
              : 'Sem ritmo ainda'}
          </span>
        </div>
      </div>

      {/* Seleção do motor padrão de EPUB (cards lado a lado, sem select escondido) */}
      <div
        data-testid="library-global-engine-selector"
        className="space-y-2"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            Motor de leitura (EPUB)
          </p>
          <span className="text-[11px] text-subtle">
            Padrão para novos livros · pode trocar por livro
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {EPUB_ENGINE_OPTIONS.map((opt) => {
            const isActive = globalEpubEngine === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`library-engine-card-${opt.id}`}
                aria-pressed={isActive}
                onClick={() => handleSelectGlobalEpubEngine(opt.id)}
                className={`flex min-h-[72px] flex-col justify-between gap-1 rounded-[12px] border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isActive
                    ? 'border-accent bg-elevated'
                    : 'border-line bg-card hover:border-muted'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">{opt.name}</span>
                  {isActive && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-ink">
                      <Check className="h-3 w-3" strokeWidth={2} />
                      <span>Padrão</span>
                    </span>
                  )}
                </div>
                <p className="text-[11px] leading-snug text-muted">{opt.description}</p>
              </button>
            );
          })}
        </div>
      </div>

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
      ) : (
        <div
          data-testid="library-local-shelf"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          {books.map((book) => {
            const pct = Math.round(resolveBookProgressPct(book));
            const linkedWork = book.workId ? catalogWorkById.get(String(book.workId)) : null;
            const isMissingFile = book.hasLocalFile === false;
            const formatLabel = FORMAT_LABELS[book.format] || String(book.format || 'EPUB').toUpperCase();

            return (
              <div
                key={book.id}
                data-testid={`library-book-card-${book.id}`}
                className="flex flex-col justify-between gap-2.5 rounded-[12px] border border-line bg-card p-3"
              >
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setSelectedBookId(book.id);
                    setConfirmDeleteOpen(false);
                    setLinkSearchQuery('');
                  }}
                  className="flex min-h-[44px] w-full items-start gap-3 text-left transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[6px]"
                >
                  {/* Capa 2:3 */}
                  <div className="relative aspect-[2/3] w-16 shrink-0 overflow-hidden rounded-[6px] border border-line bg-elevated">
                    {book.coverDataUrl ? (
                      <img
                        src={book.coverDataUrl}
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
                  </div>

                  {/* Metadados + progresso */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center rounded-[6px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-muted">
                          {formatLabel}
                        </span>
                        {book.drmStatus === 'drm' && (
                          <span
                            data-testid={`library-drm-badge-${book.id}`}
                            className="inline-flex items-center gap-1 rounded-[6px] border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400"
                          >
                            <Lock className="h-2.5 w-2.5" strokeWidth={1.8} />
                            <span>Protegido (DRM)</span>
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-semibold tabular-nums text-ink">
                        {pct}%
                      </span>
                    </div>

                    <p className="font-editorial line-clamp-2 text-sm font-semibold leading-snug text-ink">
                      {book.title}
                    </p>

                    {book.author && (
                      <p className="truncate text-xs text-muted">{book.author}</p>
                    )}

                    <p className="text-[11px] tabular-nums text-subtle">
                      {formatBookCardPageSummary(book)}
                    </p>

                    {/* Barra de progresso plana sem gradiente */}
                    <div
                      role="progressbar"
                      aria-label={`Progresso de leitura de ${book.title}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                      className="h-1 w-full overflow-hidden rounded-full bg-line"
                    >
                      <div
                        className="h-full bg-accent transition-all duration-200"
                        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                      />
                    </div>

                    {linkedWork && (
                      <p className="inline-flex items-center gap-1 truncate text-[11px] text-accent">
                        <Link2 className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                        <span className="truncate">{linkedWork.title}</span>
                      </p>
                    )}
                  </div>
                </button>

                {/* Ação de leitura ou religação de arquivo ausente */}
                {isMissingFile ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
                    <span className="text-[11px] font-medium text-muted">
                      Arquivo não está neste aparelho
                    </span>
                    <button
                      type="button"
                      disabled={relinkingId === book.id}
                      onClick={() => handleTriggerRelink(book.id)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted disabled:opacity-60"
                    >
                      <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>
                        {relinkingId === book.id ? 'Religando...' : 'Reimportar arquivo'}
                      </span>
                    </button>
                  </div>
                ) : book.drmStatus === 'drm' ? (
                  <div
                    data-testid={`library-drm-card-${book.id}`}
                    className="space-y-2 border-t border-line pt-2.5"
                  >
                    <p className="text-[11px] leading-relaxed text-muted">
                      Este EPUB é protegido por DRM ({book.drmType || 'proteção da loja'}). O
                      OmniPrism não abre arquivos protegidos. Abra no app da loja onde comprou ou
                      use uma cópia sem DRM, se a loja oferecer.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled
                        data-testid={`library-read-btn-${book.id}`}
                        className="inline-flex min-h-[44px] flex-1 cursor-not-allowed items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-subtle opacity-60"
                      >
                        <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                        <span>Ler indisponível (DRM)</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-end gap-2 border-t border-line pt-2.5">
                    <button
                      type="button"
                      data-testid={`library-read-btn-${book.id}`}
                      onClick={() => {
                        hapticTap();
                        setSelectedBookId(null);
                        setReadingBookId(book.id);
                      }}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90"
                    >
                      <BookOpen className="h-4 w-4 shrink-0" strokeWidth={1.6} />
                      <span>Ler</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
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
                  {formatBookCardPageSummary(selectedBook)} ·{' '}
                  {Math.round(resolveBookProgressPct(selectedBook))}%
                </p>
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
            </div>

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
              setGlobalEpubEngine(loadReaderPreferences().epubEngine);
              loadLibrary();
            }}
            onSyncLinkedWork={onUpdateItem}
            onBookUpdated={loadLibrary}
          />
        )}
      </Suspense>
    </section>
  );
}
