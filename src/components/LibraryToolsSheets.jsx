import {
  AlertCircle,
  BookOpen,
  Check,
  Download,
  FileText,
  FolderArchive,
  Plus,
  Share2,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_XTEINK_OPTIONS,
  EINK_MAX_MB_PRESETS,
  EINK_OPTIMIZER_PROFILE_OPTIONS,
  resolveEinkOptimizerProfile,
  XTEINK_DEVICE_PROFILE,
  XTEINK_UI_LABEL,
} from '../config/xteinkProfile.js';
import { useToast } from '../context/ToastContext.jsx';
import { hapticSuccess, hapticTap, hapticWarning } from '../lib/haptics.js';
import {
  computeBinarySha256Hex,
  getBookFileById,
  saveImportedBookFile,
  updateBookFileMetadata,
} from '../services/bookStorage.js';
import { triggerFileDownload } from '../services/codiceDatabase.js';
import {
  computeKindleProgressPatch,
  mergeKindleClippingsIdempotent,
  parseKindleClippings,
} from '../services/kindleClippings.js';
import {
  KINDLE_USB_PATHS,
  buildAutoCatalogWorkFromKindle,
  classifyKindleSyncFiles,
  findPrimaryKindleDevice,
  matchKindleBookToCatalog,
  prepareEpubForKindle,
  reconcileKindleBookProgress,
  updateKindleDeviceSyncStats,
} from '../lib/kindleSyncHub.js';
import { NativeEmptyState } from './native/NativeEmptyState.jsx';
import { NativeGroupedList } from './native/NativeGroupedList.jsx';
import { NativeSegmentedControl } from './native/NativeSegmentedControl.jsx';
import { NativeSheet } from './native/NativeSheet.jsx';

const SOURCE_MODE_OPTIONS = Object.freeze([
  { value: 'library', label: 'Da Biblioteca' },
  { value: 'device', label: 'Do aparelho' },
]);

const LANG_OPTIONS = Object.freeze([
  { value: 'pt-BR', label: 'PT-BR' },
  { value: 'en', label: 'EN' },
  { value: 'other', label: 'Outro' },
]);

const CHAPTER_MODE_OPTIONS = Object.freeze([
  { value: 'auto', label: 'Automático' },
  { value: 'parts', label: 'Partes fixas' },
]);

const YES_NO_OPTIONS = Object.freeze([
  { value: 'yes', label: 'Ativado' },
  { value: 'no', label: 'Desativado' },
]);

function formatBytesLabel(bytes) {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${Math.max(1, Math.round(safe / 1024))} KB`;
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

function canShareFilesInBrowser(file) {
  try {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      Boolean(file) &&
      navigator.canShare({ files: [file] })
    );
  } catch {
    return false;
  }
}

// =============================================================================
// 1. Folha: Converter PDF -> EPUB 3
// =============================================================================

export function PdfToEpubSheet({
  isOpen,
  onClose,
  books = [],
  onLibraryChanged = null,
}) {
  const { showToast } = useToast();
  const pdfInputRef = useRef(null);
  const abortRef = useRef(null);

  const libraryPdfs = useMemo(
    () => books.filter((b) => b.format === 'pdf' && b.hasLocalFile),
    [books]
  );

  const [sourceMode, setSourceMode] = useState(
    () => (libraryPdfs.length > 0 ? 'library' : 'device')
  );
  const [selectedBookId, setSelectedBookId] = useState(() => libraryPdfs[0]?.id || '');
  const [pickedFile, setPickedFile] = useState(null);

  const [titleInput, setTitleInput] = useState('');
  const [authorInput, setAuthorInput] = useState('');
  const [langPreset, setLangPreset] = useState('pt-BR');
  const [customLang, setCustomLang] = useState('es');
  const [chapterMode, setChapterMode] = useState('auto');
  const [removeHeaders, setRemoveHeaders] = useState('yes');

  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState({ stage: '', processedPages: 0, totalPages: 0, pct: 0 });
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState(null);
  const [savingToLibrary, setSavingToLibrary] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setResult(null);
    setProgress({ stage: '', processedPages: 0, totalPages: 0, pct: 0 });
    if (libraryPdfs.length > 0) {
      setSourceMode('library');
      setSelectedBookId((prev) =>
        libraryPdfs.some((b) => b.id === prev) ? prev : libraryPdfs[0].id
      );
    } else {
      setSourceMode('device');
      setSelectedBookId('');
    }
  }, [isOpen, libraryPdfs]);

  useEffect(() => {
    if (sourceMode === 'library') {
      const book = libraryPdfs.find((b) => b.id === selectedBookId);
      if (book) {
        setTitleInput(book.title || '');
        setAuthorInput(book.author || '');
      }
    }
  }, [sourceMode, selectedBookId, libraryPdfs]);

  const handlePickDevicePdf = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setErrorMsg('');
    setResult(null);
    setPickedFile(file);
    setTitleInput(file.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim());
  };

  const handleCancelConversion = () => {
    hapticTap();
    abortRef.current?.abort();
  };

  const handleStartConversion = async () => {
    hapticTap();
    setErrorMsg('');
    setResult(null);

    let inputBinary = null;
    let sourceFileName = 'documento.pdf';
    let sourceCover = '';

    if (sourceMode === 'library') {
      const target = libraryPdfs.find((b) => b.id === selectedBookId);
      if (!target) {
        setErrorMsg('Escolha um arquivo PDF da Biblioteca ou do aparelho.');
        return;
      }
      const fullRecord = await getBookFileById(target.id, { includeBlob: true });
      if (!fullRecord?.blob) {
        setErrorMsg('O arquivo PDF não está disponível neste aparelho.');
        return;
      }
      inputBinary = fullRecord.blob;
      sourceFileName = `${target.title || 'documento'}.pdf`;
      sourceCover = fullRecord.coverDataUrl || '';
    } else {
      if (!pickedFile) {
        setErrorMsg('Selecione um arquivo PDF do seu aparelho para converter.');
        return;
      }
      inputBinary = pickedFile;
      sourceFileName = pickedFile.name;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setConverting(true);
    setProgress({ stage: 'Carregando conversor...', processedPages: 0, totalPages: 0, pct: 2 });

    try {
      const { convertPdfToEpub } = await import('../services/pdfToEpubConverter.js');
      const resolvedLang =
        langPreset === 'other' ? String(customLang || 'pt-BR').trim() || 'pt-BR' : langPreset;

      const outcome = await convertPdfToEpub(inputBinary, {
        fileName: sourceFileName,
        title: titleInput,
        author: authorInput,
        language: resolvedLang,
        chapterMode,
        removeHeadersFooters: removeHeaders === 'yes',
        signal: controller.signal,
        onProgress: (info) => setProgress(info),
      });

      if (!outcome.ok) {
        hapticWarning();
        setErrorMsg(outcome.error || 'Não foi possível converter este PDF.');
        return;
      }

      hapticSuccess();
      setResult({ ...outcome, coverDataUrl: sourceCover });
    } catch (err) {
      if (err?.name === 'AbortError') {
        setErrorMsg('Conversão cancelada.');
      } else {
        setErrorMsg(err?.message || 'Erro ao converter o PDF para EPUB.');
      }
    } finally {
      setConverting(false);
      abortRef.current = null;
    }
  };

  const handleDownloadResult = () => {
    if (!result?.blob) return;
    hapticTap();
    triggerFileDownload(result.blob, result.fileName);
    showToast({ message: `Arquivo ${result.fileName} baixado.`, type: 'success' });
  };

  const handleSaveResultToLibrary = async () => {
    if (!result?.blob || !result?.bytes) return;
    hapticTap();
    setSavingToLibrary(true);
    setErrorMsg('');
    try {
      const contentHash = await computeBinarySha256Hex(result.bytes);
      const saved = await saveImportedBookFile({
        title: result.title,
        author: result.author,
        language: result.language,
        format: 'epub',
        mimeType: 'application/epub+zip',
        size: result.bytes.byteLength,
        contentHash,
        blob: result.blob,
        coverDataUrl: result.coverDataUrl || '',
        totalPages: result.pageCount || null,
      });

      if (!saved.ok) {
        setErrorMsg(saved.error || 'Não foi possível salvar o EPUB na Biblioteca.');
        return;
      }
      hapticSuccess();
      showToast({
        message: `“${result.title}” salvo como novo EPUB na Biblioteca.`,
        type: 'success',
      });
      await onLibraryChanged?.();
      onClose?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Erro ao salvar o EPUB na Biblioteca.');
    } finally {
      setSavingToLibrary(false);
    }
  };

  const hasSourceSelected =
    sourceMode === 'library' ? Boolean(selectedBookId) : Boolean(pickedFile);

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={() => {
        if (converting) {
          handleCancelConversion();
        }
        onClose?.();
      }}
      title="Converter PDF → EPUB"
      cancelLabel="Fechar"
      saveLabel={converting ? 'Convertendo...' : 'Converter agora'}
      onSave={!result ? handleStartConversion : null}
      saveDisabled={converting || !hasSourceSelected}
      ariaLabel="Conversor local de PDF para EPUB 3"
    >
      <div className="space-y-4" data-testid="pdf-to-epub-sheet">
        <p className="text-[11px] leading-relaxed text-subtle">
          Extrai texto página a página neste aparelho, une parágrafos hifenizados, remove
          cabeçalhos/rodapés repetidos e gera um EPUB 3 validado sem alterar o PDF original.
        </p>

        {/* Origem do PDF */}
        {libraryPdfs.length > 0 && (
          <NativeSegmentedControl
            ariaLabel="Origem do arquivo PDF"
            options={SOURCE_MODE_OPTIONS}
            value={sourceMode}
            onChange={(val) => {
              hapticTap();
              setSourceMode(val);
              setErrorMsg('');
              setResult(null);
            }}
          />
        )}

        {sourceMode === 'library' && libraryPdfs.length > 0 ? (
          <div className="space-y-1.5">
            <label
              htmlFor="pdf-converter-book-select"
              className="block text-[11px] font-semibold uppercase tracking-wider text-muted"
            >
              PDF na Biblioteca
            </label>
            <select
              id="pdf-converter-book-select"
              value={selectedBookId}
              disabled={converting}
              onChange={(e) => {
                setSelectedBookId(e.target.value);
                setResult(null);
                setErrorMsg('');
              }}
              className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
            >
              {libraryPdfs.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="space-y-2 rounded-[12px] border border-line bg-card p-3">
            <input
              ref={pdfInputRef}
              type="file"
              accept=".pdf,application/pdf"
              onChange={handlePickDevicePdf}
              className="hidden"
              aria-label="Escolher arquivo PDF para converter"
            />
            <button
              type="button"
              disabled={converting}
              onClick={() => {
                hapticTap();
                pdfInputRef.current?.click();
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
            >
              <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{pickedFile ? 'Trocar PDF' : 'Escolher arquivo PDF'}</span>
            </button>
            {pickedFile ? (
              <p className="text-[11px] text-subtle tabular-nums">
                {pickedFile.name} · {formatBytesLabel(pickedFile.size)}
              </p>
            ) : (
              <p className="text-[11px] text-subtle">
                Nenhum PDF selecionado ainda. PDFs escaneados sem camada de texto serão avisados
                sem gerar arquivo vazio.
              </p>
            )}
          </div>
        )}

        {/* Metadados e opções */}
        <div className="space-y-3 rounded-[12px] border border-line bg-card p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-muted">Título do EPUB</span>
              <input
                type="text"
                value={titleInput}
                disabled={converting}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="Título do livro"
                className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-muted">Autor</span>
              <input
                type="text"
                value={authorInput}
                disabled={converting}
                onChange={(e) => setAuthorInput(e.target.value)}
                placeholder="Autor (opcional)"
                className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted">Idioma (dc:language)</span>
            <NativeSegmentedControl
              ariaLabel="Idioma do EPUB convertido"
              options={LANG_OPTIONS}
              value={langPreset}
              onChange={(val) => {
                hapticTap();
                setLangPreset(val);
              }}
            />
            {langPreset === 'other' && (
              <input
                type="text"
                value={customLang}
                disabled={converting}
                onChange={(e) => setCustomLang(e.target.value)}
                placeholder="Código BCP-47 (ex.: es, fr, de, ja)"
                className="mt-1.5 min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
              />
            )}
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted">Divisão de capítulos</span>
            <NativeSegmentedControl
              ariaLabel="Divisão de capítulos"
              options={CHAPTER_MODE_OPTIONS}
              value={chapterMode}
              onChange={(val) => {
                hapticTap();
                setChapterMode(val);
              }}
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted">
              Remover cabeçalhos, rodapés e números de página
            </span>
            <NativeSegmentedControl
              ariaLabel="Remover cabeçalhos e rodapés repetidos"
              options={YES_NO_OPTIONS}
              value={removeHeaders}
              onChange={(val) => {
                hapticTap();
                setRemoveHeaders(val);
              }}
            />
          </div>
        </div>

        {/* Progresso real + botão de cancelamento */}
        {converting && (
          <div
            role="status"
            className="space-y-2 rounded-[12px] border border-line bg-card p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">{progress.stage}</span>
              <span className="text-xs font-semibold text-accent tabular-nums">
                {progress.totalPages > 0
                  ? `${progress.processedPages}/${progress.totalPages} (${progress.pct}%)`
                  : `${progress.pct}%`}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
              <div
                className="h-full bg-accent transition-all duration-150"
                style={{ width: `${Math.max(4, progress.pct)}%` }}
              />
            </div>
            <button
              type="button"
              onClick={handleCancelConversion}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Cancelar conversão</span>
            </button>
          </div>
        )}

        {/* Erro claro (ex.: PDF escaneado) */}
        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[8px] border border-line bg-app p-3 text-xs"
            style={{ color: 'var(--native-danger)' }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Resultado pronto para salvar na Biblioteca ou baixar */}
        {result && (
          <div className="space-y-3 rounded-[12px] border border-accent bg-card p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <Check className="h-4 w-4 shrink-0 text-accent" strokeWidth={2} />
              <span>EPUB 3 gerado e validado</span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">Páginas processadas</p>
                <p className="text-sm font-semibold text-ink">{result.pageCount}</p>
              </div>
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">Capítulos</p>
                <p className="text-sm font-semibold text-ink">{result.chapterCount}</p>
              </div>
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">Cabeçalhos/rodapés limpos</p>
                <p className="text-sm font-semibold text-ink">
                  {result.removedHeadersFootersCount}
                </p>
              </div>
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">Tamanho final</p>
                <p className="text-sm font-semibold text-ink">
                  {formatBytesLabel(result.bytes?.byteLength)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={savingToLibrary}
                onClick={handleSaveResultToLibrary}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-60"
              >
                <Plus className="h-4 w-4" strokeWidth={1.75} />
                <span>{savingToLibrary ? 'Salvando...' : 'Salvar na Biblioteca'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadResult}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
              >
                <Download className="h-4 w-4" strokeWidth={1.75} />
                <span>Baixar EPUB</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </NativeSheet>
  );
}

// =============================================================================
// 2. Folha: Otimizar EPUB por Perfil (E-ink / Kindle / Kobo) + Lote (.zip)
// =============================================================================

export function XteinkOptimizerSheet({
  isOpen,
  onClose,
  books = [],
  collections = [],
  onLibraryChanged = null,
}) {
  const { showToast } = useToast();
  const epubInputRef = useRef(null);
  const abortRef = useRef(null);

  const libraryEpubs = useMemo(
    () => books.filter((b) => b.format === 'epub' && b.hasLocalFile && b.drmStatus !== 'drm'),
    [books]
  );

  const exportableCollections = useMemo(() => {
    const epubIds = new Set(libraryEpubs.map((b) => b.id));
    return (Array.isArray(collections) ? collections : [])
      .map((col) => {
        const ids = Array.isArray(col.bookIds) ? col.bookIds.filter((id) => epubIds.has(id)) : [];
        return { ...col, epubIds: ids };
      })
      .filter((col) => col.epubIds.length > 0);
  }, [collections, libraryEpubs]);

  const optimizerSourceOptions = useMemo(() => {
    const opts = [];
    if (libraryEpubs.length > 0) opts.push({ value: 'library', label: 'Da Biblioteca' });
    if (exportableCollections.length > 0) opts.push({ value: 'collection', label: 'Coleção (.zip)' });
    opts.push({ value: 'device', label: 'Do aparelho' });
    return opts;
  }, [libraryEpubs.length, exportableCollections.length]);

  const [deviceProfileId, setDeviceProfileId] = useState('xteink');
  const activeProfile = useMemo(
    () => resolveEinkOptimizerProfile(deviceProfileId),
    [deviceProfileId]
  );

  const [sourceMode, setSourceMode] = useState(
    () => (libraryEpubs.length > 0 ? 'library' : 'device')
  );
  const [selectedBookId, setSelectedBookId] = useState(() => libraryEpubs[0]?.id || '');
  const [selectedCollectionId, setSelectedCollectionId] = useState(
    () => exportableCollections[0]?.id || ''
  );
  const [pickedFile, setPickedFile] = useState(null);

  // Opções em controles segmentados (ajustadas ao trocar perfil)
  const [cleanCss, setCleanCss] = useState(DEFAULT_XTEINK_OPTIONS.cleanCss ? 'yes' : 'no');
  const [removeFonts, setRemoveFonts] = useState(
    DEFAULT_XTEINK_OPTIONS.removeEmbeddedFonts ? 'yes' : 'no'
  );
  const [resizeImages, setResizeImages] = useState(
    DEFAULT_XTEINK_OPTIONS.resizeImages ? 'yes' : 'no'
  );
  const [grayscaleImages, setGrayscaleImages] = useState(
    DEFAULT_XTEINK_OPTIONS.grayscaleImages ? 'yes' : 'no'
  );
  const [fat32Safe, setFat32Safe] = useState('yes');
  const [maxMbPreset, setMaxMbPreset] = useState('10');

  const [optimizing, setOptimizing] = useState(false);
  const [progress, setProgress] = useState({ stage: '', pct: 0 });
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState(null);
  const [batchResult, setBatchResult] = useState(null);
  const [savingCopy, setSavingCopy] = useState(false);

  const handleSelectProfile = (nextId) => {
    hapticTap();
    const prof = resolveEinkOptimizerProfile(nextId);
    setDeviceProfileId(prof.id);
    setCleanCss(prof.cleanCss ? 'yes' : 'no');
    setRemoveFonts(prof.removeEmbeddedFonts ? 'yes' : 'no');
    setResizeImages(prof.resizeImages ? 'yes' : 'no');
    setGrayscaleImages(prof.grayscale ? 'yes' : 'no');
    setMaxMbPreset(String(prof.defaultMaxMb <= 10 ? 10 : prof.defaultMaxMb >= 50 ? 50 : 25));
    setResult(null);
    setBatchResult(null);
    setErrorMsg('');
  };

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setResult(null);
    setBatchResult(null);
    setProgress({ stage: '', pct: 0 });
    if (libraryEpubs.length > 0) {
      setSourceMode('library');
      setSelectedBookId((prev) =>
        libraryEpubs.some((b) => b.id === prev) ? prev : libraryEpubs[0].id
      );
    } else {
      setSourceMode('device');
      setSelectedBookId('');
    }
    if (exportableCollections.length > 0) {
      setSelectedCollectionId((prev) =>
        exportableCollections.some((c) => c.id === prev) ? prev : exportableCollections[0].id
      );
    }
  }, [isOpen, libraryEpubs, exportableCollections]);

  const handlePickDeviceEpub = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setErrorMsg('');
    setResult(null);
    setBatchResult(null);
    setPickedFile(file);
  };

  const handleCancelOptimization = () => {
    hapticTap();
    abortRef.current?.abort();
  };

  const handleRunOptimization = async () => {
    hapticTap();
    setErrorMsg('');
    setResult(null);
    setBatchResult(null);

    const controller = new AbortController();
    abortRef.current = controller;
    setOptimizing(true);
    setProgress({ stage: 'Carregando otimizador...', pct: 4 });

    const commonOpts = {
      cleanCss: cleanCss === 'yes',
      removeEmbeddedFonts: removeFonts === 'yes',
      resizeImages: resizeImages === 'yes',
      grayscaleImages: grayscaleImages === 'yes',
    };
    const maxMbThreshold = Number(maxMbPreset) || activeProfile.defaultMaxMb;

    try {
      const optimizerMod = await import('../services/xteinkOptimizer.js');

      if (sourceMode === 'collection') {
        const col = exportableCollections.find((c) => c.id === selectedCollectionId);
        if (!col || col.epubIds.length === 0) {
          setErrorMsg('Escolha uma coleção com ao menos um EPUB local disponível.');
          return;
        }
        const entries = [];
        for (const id of col.epubIds) {
          const rec = await getBookFileById(id, { includeBlob: true });
          if (rec?.blob) {
            entries.push({
              title: rec.title || 'Livro',
              fileName: `${rec.title || 'livro'}.epub`,
              blob: rec.blob,
            });
          }
        }
        const zipOutcome = await optimizerMod.optimizeCollectionEpubsToZip(entries, {
          collectionName: col.name || 'colecao',
          profileId: activeProfile.id,
          options: commonOpts,
          maxMbThreshold,
          fat32Safe: fat32Safe === 'yes',
          signal: controller.signal,
          onProgress: (info) => setProgress(info),
        });
        if (!zipOutcome.ok) {
          hapticWarning();
          setErrorMsg(zipOutcome.error || 'Não foi possível gerar o pacote .zip da coleção.');
          return;
        }
        hapticSuccess();
        setBatchResult(zipOutcome);
        return;
      }

      let inputBinary = null;
      let sourceFileName = 'livro.epub';
      let sourceTitle = '';
      let sourceAuthor = '';
      let sourceCover = '';

      if (sourceMode === 'library') {
        const target = libraryEpubs.find((b) => b.id === selectedBookId);
        if (!target) {
          setErrorMsg('Escolha um arquivo EPUB da Biblioteca ou do aparelho.');
          return;
        }
        const fullRecord = await getBookFileById(target.id, { includeBlob: true });
        if (!fullRecord?.blob) {
          setErrorMsg('O arquivo EPUB não está disponível neste aparelho.');
          return;
        }
        inputBinary = fullRecord.blob;
        sourceFileName = `${target.title || 'livro'}.epub`;
        sourceTitle = target.title || '';
        sourceAuthor = target.author || '';
        sourceCover = fullRecord.coverDataUrl || '';
      } else {
        if (!pickedFile) {
          setErrorMsg('Selecione um arquivo EPUB do seu aparelho para otimizar.');
          return;
        }
        inputBinary = pickedFile;
        sourceFileName = pickedFile.name;
        sourceTitle = pickedFile.name.replace(/\.epub$/i, '');
      }

      const outcome = await optimizerMod.optimizeEpubForXteink(inputBinary, {
        fileName: sourceFileName,
        profileId: activeProfile.id,
        options: commonOpts,
        maxMbThreshold,
        fat32Safe: fat32Safe === 'yes',
        signal: controller.signal,
        onProgress: (info) => setProgress(info),
      });

      if (!outcome.ok) {
        hapticWarning();
        setErrorMsg(outcome.error || 'Não foi possível otimizar este EPUB.');
        return;
      }

      hapticSuccess();
      setResult({
        ...outcome,
        sourceTitle,
        sourceAuthor,
        coverDataUrl: sourceCover,
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        setErrorMsg('Otimização cancelada.');
      } else {
        setErrorMsg(err?.message || 'Erro ao otimizar o arquivo EPUB.');
      }
    } finally {
      setOptimizing(false);
      abortRef.current = null;
    }
  };

  const shareableFile = useMemo(() => {
    const activeBlob = batchResult?.blob || result?.blob;
    const activeName = batchResult?.fileName || result?.fileName;
    const activeType = batchResult ? 'application/zip' : 'application/epub+zip';
    if (!activeBlob || !activeName || typeof File === 'undefined') return null;
    try {
      return new File([activeBlob], activeName, { type: activeType });
    } catch {
      return null;
    }
  }, [result, batchResult]);

  const webShareSupported = useMemo(
    () => canShareFilesInBrowser(shareableFile),
    [shareableFile]
  );

  const handleDownloadOptimized = () => {
    if (batchResult?.blob) {
      hapticTap();
      triggerFileDownload(batchResult.blob, batchResult.fileName);
      showToast({ message: `Pacote ${batchResult.fileName} baixado.`, type: 'success' });
      return;
    }
    if (!result?.blob) return;
    hapticTap();
    triggerFileDownload(result.blob, result.fileName);
    showToast({ message: `Arquivo ${result.fileName} baixado.`, type: 'success' });
  };

  const handleShareOptimized = async () => {
    if (!shareableFile || !webShareSupported) return;
    hapticTap();
    try {
      await navigator.share({
        title: shareableFile.name,
        text: `EPUB otimizado (${activeProfile.label})`,
        files: [shareableFile],
      });
      hapticSuccess();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast({ message: 'Não foi possível compartilhar o arquivo.', type: 'warning' });
      }
    }
  };

  const handleSaveOptimizedCopyToLibrary = async () => {
    if (!result?.blob || !result?.bytes) return;
    hapticTap();
    setSavingCopy(true);
    setErrorMsg('');
    try {
      const contentHash = await computeBinarySha256Hex(result.bytes);
      const saved = await saveImportedBookFile({
        title: `${result.sourceTitle || 'Livro'} (${activeProfile.label})`,
        author: result.sourceAuthor || 'Autor desconhecido',
        format: 'epub',
        mimeType: 'application/epub+zip',
        size: result.bytes.byteLength,
        contentHash,
        blob: result.blob,
        coverDataUrl: result.coverDataUrl || '',
      });
      if (!saved.ok) {
        setErrorMsg(saved.error || 'Não foi possível salvar a cópia otimizada na Biblioteca.');
        return;
      }
      hapticSuccess();
      showToast({
        message: `Cópia (${activeProfile.label}) salva na Biblioteca sem alterar o original.`,
        type: 'success',
      });
      await onLibraryChanged?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Erro ao salvar a cópia otimizada.');
    } finally {
      setSavingCopy(false);
    }
  };

  const hasSourceSelected =
    sourceMode === 'library'
      ? Boolean(selectedBookId)
      : sourceMode === 'collection'
        ? Boolean(selectedCollectionId)
        : Boolean(pickedFile);

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={() => {
        if (optimizing) {
          handleCancelOptimization();
        }
        onClose?.();
      }}
      title={`Otimizar EPUB (${XTEINK_UI_LABEL} / Kindle)`}
      cancelLabel="Fechar"
      saveLabel={
        optimizing
          ? 'Otimizando...'
          : sourceMode === 'collection'
            ? 'Gerar pacote .zip'
            : 'Gerar EPUB otimizado'
      }
      onSave={!result && !batchResult ? handleRunOptimization : null}
      saveDisabled={optimizing || !hasSourceSelected}
      ariaLabel={`Otimizador de EPUB para ${XTEINK_UI_LABEL}, Kindle e Kobo`}
    >
      <div className="space-y-4" data-testid="xteink-optimizer-sheet">
        {/* Perfil de dispositivo E-ink */}
        <div className="space-y-1.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted">
            Perfil do dispositivo
          </span>
          <NativeSegmentedControl
            ariaLabel="Perfil do dispositivo E-ink"
            options={EINK_OPTIMIZER_PROFILE_OPTIONS}
            value={deviceProfileId}
            onChange={handleSelectProfile}
          />
          <p className="text-[11px] leading-relaxed text-subtle tabular-nums">
            {activeProfile.description} · saída{' '}
            <span className="font-mono text-ink">{activeProfile.outputSuffix}</span>
          </p>
        </div>

        {optimizerSourceOptions.length > 1 && (
          <NativeSegmentedControl
            ariaLabel="Origem do arquivo EPUB"
            options={optimizerSourceOptions}
            value={sourceMode}
            onChange={(val) => {
              hapticTap();
              setSourceMode(val);
              setErrorMsg('');
              setResult(null);
              setBatchResult(null);
            }}
          />
        )}

        {sourceMode === 'library' && libraryEpubs.length > 0 ? (
          <div className="space-y-1.5">
            <label
              htmlFor="xteink-book-select"
              className="block text-[11px] font-semibold uppercase tracking-wider text-muted"
            >
              EPUB na Biblioteca
            </label>
            <select
              id="xteink-book-select"
              value={selectedBookId}
              disabled={optimizing}
              onChange={(e) => {
                setSelectedBookId(e.target.value);
                setResult(null);
                setErrorMsg('');
              }}
              className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
            >
              {libraryEpubs.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          </div>
        ) : sourceMode === 'collection' && exportableCollections.length > 0 ? (
          <div className="space-y-1.5">
            <label
              htmlFor="xteink-collection-select"
              className="block text-[11px] font-semibold uppercase tracking-wider text-muted"
            >
              Coleção para exportar em lote (.zip)
            </label>
            <select
              id="xteink-collection-select"
              value={selectedCollectionId}
              disabled={optimizing}
              onChange={(e) => {
                setSelectedCollectionId(e.target.value);
                setBatchResult(null);
                setErrorMsg('');
              }}
              className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
            >
              {exportableCollections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.epubIds.length} EPUB{c.epubIds.length === 1 ? '' : 's'})
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="space-y-2 rounded-[12px] border border-line bg-card p-3">
            <input
              ref={epubInputRef}
              type="file"
              accept=".epub,application/epub+zip"
              onChange={handlePickDeviceEpub}
              className="hidden"
              aria-label="Selecionar arquivo EPUB para otimizar"
            />
            <button
              type="button"
              disabled={optimizing}
              onClick={() => {
                hapticTap();
                epubInputRef.current?.click();
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
            >
              <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{pickedFile ? 'Trocar EPUB' : 'Escolher arquivo EPUB'}</span>
            </button>
            {pickedFile ? (
              <p className="text-[11px] text-subtle tabular-nums">
                {pickedFile.name} · {formatBytesLabel(pickedFile.size)}
              </p>
            ) : (
              <NativeEmptyState
                icon={FileText}
                title="Selecione um EPUB"
                description="Escolha um arquivo EPUB sem DRM para gerar a versão leve de leitura."
              />
            )}
          </div>
        )}

        {/* Opções em controle segmentado */}
        <div className="space-y-3 rounded-[12px] border border-line bg-card p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Opções ({activeProfile.label})</span>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted">
              Limpar CSS (mantém ênfase, títulos e leitura limpa)
            </span>
            <NativeSegmentedControl
              ariaLabel="Limpar CSS"
              options={YES_NO_OPTIONS}
              value={cleanCss}
              onChange={(val) => {
                hapticTap();
                setCleanCss(val);
              }}
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted">
              Remover fontes embutidas (@font-face e manifest)
            </span>
            <NativeSegmentedControl
              ariaLabel="Remover fontes embutidas"
              options={YES_NO_OPTIONS}
              value={removeFonts}
              onChange={(val) => {
                hapticTap();
                setRemoveFonts(val);
              }}
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted tabular-nums">
              Reduzir imagens para {activeProfile.width} px em JPEG (mantém SVG intacto)
            </span>
            <NativeSegmentedControl
              ariaLabel="Reduzir imagens para o perfil selecionado"
              options={YES_NO_OPTIONS}
              value={resizeImages}
              onChange={(val) => {
                hapticTap();
                setResizeImages(val);
              }}
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted">
              Converter imagens e capa para escala de cinza com contraste nítido
            </span>
            <NativeSegmentedControl
              ariaLabel="Escala de cinza com contraste nítido"
              options={YES_NO_OPTIONS}
              value={grayscaleImages}
              onChange={(val) => {
                hapticTap();
                setGrayscaleImages(val);
              }}
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted">
              Nomes seguros para cartão SD (FAT32 sem acentos/símbolos)
            </span>
            <NativeSegmentedControl
              ariaLabel="Nomes seguros para cartão SD FAT32"
              options={YES_NO_OPTIONS}
              value={fat32Safe}
              onChange={(val) => {
                hapticTap();
                setFat32Safe(val);
              }}
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted">
              Alertar se o arquivo ultrapassar
            </span>
            <NativeSegmentedControl
              ariaLabel="Teto de alerta em megabytes"
              options={EINK_MAX_MB_PRESETS}
              value={maxMbPreset}
              onChange={(val) => {
                hapticTap();
                setMaxMbPreset(val);
              }}
            />
          </div>
        </div>

        {/* Progresso e cancelamento */}
        {optimizing && (
          <div role="status" className="space-y-2 rounded-[12px] border border-line bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">{progress.stage}</span>
              <span className="text-xs font-semibold text-accent tabular-nums">
                {progress.pct}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
              <div
                className="h-full bg-accent transition-all duration-150"
                style={{ width: `${Math.max(4, progress.pct)}%` }}
              />
            </div>
            <button
              type="button"
              onClick={handleCancelOptimization}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Cancelar otimização</span>
            </button>
          </div>
        )}

        {/* Erro claro (ex.: DRM) */}
        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[8px] border border-line bg-app p-3 text-xs"
            style={{ color: 'var(--native-danger)' }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Resultado de coleção em lote (.zip) */}
        {batchResult && (
          <div className="space-y-3 rounded-[12px] border border-accent bg-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                <FolderArchive className="h-4 w-4 text-accent" strokeWidth={1.75} />
                <span>{batchResult.fileName}</span>
              </span>
              <span className="text-xs font-semibold text-accent tabular-nums">
                {batchResult.succeededCount} EPUB{batchResult.succeededCount === 1 ? '' : 's'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">Total antes</p>
                <p className="text-sm font-semibold text-ink">
                  {formatBytesLabel(batchResult.totalOriginalBytes)}
                </p>
              </div>
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">Total depois</p>
                <p className="text-sm font-semibold text-ink">
                  {formatBytesLabel(batchResult.totalOptimizedBytes)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDownloadOptimized}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
              >
                <Download className="h-4 w-4" strokeWidth={1.75} />
                <span>Baixar pacote .zip</span>
              </button>
              {webShareSupported && (
                <button
                  type="button"
                  onClick={handleShareOptimized}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
                >
                  <Share2 className="h-4 w-4" strokeWidth={1.75} />
                  <span>Compartilhar</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Relatório final em tabular-nums + Entrega */}
        {result && (
          <div className="space-y-3 rounded-[12px] border border-accent bg-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Check className="h-4 w-4 text-accent" strokeWidth={2} />
                <span>Pronto: {result.fileName}</span>
              </span>
              <span className="text-xs font-semibold text-accent tabular-nums">
                {result.report.savedPct > 0
                  ? `−${result.report.savedPct}%`
                  : 'Otimizado'}
              </span>
            </div>

            {result.report.exceedsSizeLimit && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[8px] border border-line bg-app p-2.5 text-[11px]"
                style={{ color: 'var(--native-danger)' }}
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>{result.report.sizeWarningMessage}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">Tamanho antes</p>
                <p className="text-sm font-semibold text-ink">
                  {formatBytesLabel(result.report.originalBytes)}
                </p>
              </div>
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">Tamanho depois</p>
                <p className="text-sm font-semibold text-ink">
                  {formatBytesLabel(result.report.optimizedBytes)}
                </p>
              </div>
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">Fontes removidas</p>
                <p className="text-sm font-semibold text-ink">
                  {result.report.removedFontsCount}
                </p>
              </div>
              <div className="rounded-[8px] border border-line bg-app p-2">
                <p className="text-subtle">CSS / Imagens tratadas</p>
                <p className="text-sm font-semibold text-ink">
                  {result.report.cleanedCssFilesCount} CSS · {result.report.processedImagesCount} img
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDownloadOptimized}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
              >
                <Download className="h-4 w-4" strokeWidth={1.75} />
                <span>Baixar {activeProfile.outputSuffix}</span>
              </button>

              {webShareSupported && (
                <button
                  type="button"
                  onClick={handleShareOptimized}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
                >
                  <Share2 className="h-4 w-4" strokeWidth={1.75} />
                  <span>Compartilhar</span>
                </button>
              )}

              <button
                type="button"
                disabled={savingCopy}
                onClick={handleSaveOptimizedCopyToLibrary}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted disabled:opacity-60"
              >
                <Plus className="h-4 w-4" strokeWidth={1.75} />
                <span>{savingCopy ? 'Salvando...' : 'Salvar cópia na Biblioteca'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Orientação honesta sobre Send to Kindle */}
        <div className="rounded-[8px] border border-line bg-app p-3 text-[11px] leading-relaxed text-subtle">
          O navegador não consegue enviar arquivos diretamente para o Kindle. Para ler no Kindle,
          baixe o arquivo otimizado e envie pelo app Send to Kindle ou pelo seu e-mail Send to
          Kindle. Para leitores {XTEINK_UI_LABEL}, copie o arquivo{' '}
          <span className="font-mono text-ink">{XTEINK_DEVICE_PROFILE.outputSuffix}</span> para o
          cartão SD.
        </div>
      </div>
    </NativeSheet>
  );
}

// =============================================================================
// 3. Folha: Central Kindle (Preparo Send-to-Kindle + Sincronia USB Unificada)
// =============================================================================

const KINDLE_HUB_TABS = Object.freeze([
  { value: 'sync', label: 'Sincronia USB' },
  { value: 'prep', label: 'Enviar para Kindle' },
]);

function formatKindleSyncDate(iso) {
  if (!iso) return 'Ainda não sincronizado';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Ainda não sincronizado';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return String(iso).slice(0, 10);
  }
}

export function KindleSyncSheet({
  isOpen,
  onClose,
  books = [],
  catalogItems = [],
  profile = null,
  initialTab = 'sync',
  initialBookId = null,
  onAddItem = null,
  onUpdateItem = null,
  onUpdateProfile = null,
  onOpenFlashcards = null,
  onOpenEinkStudio = null,
  onLibraryChanged = null,
}) {
  const { showToast } = useToast();
  const unifiedInputRef = useRef(null);
  const clippingsInputRef = useRef(null);
  const vocabInputRef = useRef(null);
  const prepDeviceInputRef = useRef(null);
  const prepAbortRef = useRef(null);

  const [hubTab, setHubTab] = useState(initialTab === 'prep' ? 'prep' : 'sync');
  const [clippingsFileName, setClippingsFileName] = useState('');
  const [parsedClippings, setParsedClippings] = useState(null);
  const [vocabFileName, setVocabFileName] = useState('');
  const [parsedVocab, setParsedVocab] = useState(null);
  const [syncProgress, setSyncProgress] = useState('yes');
  const [manualLinks, setManualLinks] = useState({});
  const [autoCatalogedKeys, setAutoCatalogedKeys] = useState({});
  const [applying, setApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [syncedVocabBooks, setSyncedVocabBooks] = useState([]);

  // Estado da aba "Enviar para Kindle" (1 toque ou lote)
  const libraryEpubs = useMemo(
    () => books.filter((b) => b.format === 'epub' && b.hasLocalFile !== false && b.drmStatus !== 'drm'),
    [books]
  );
  const [prepSourceMode, setPrepSourceMode] = useState(() =>
    libraryEpubs.length > 0 ? 'library' : 'device'
  );
  const [prepSelectedIds, setPrepSelectedIds] = useState([]);
  const [prepPickedFile, setPrepPickedFile] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const [prepProgress, setPrepProgress] = useState({ stage: '', pct: 0 });
  const [prepResult, setPrepResult] = useState(null);

  // Cartão do dispositivo Kindle (einkDevices no backup v2)
  const primaryKindle = useMemo(
    () => findPrimaryKindleDevice(profile?.einkDevices || []),
    [profile?.einkDevices]
  );
  const [deviceLabelDraft, setDeviceLabelDraft] = useState(() => primaryKindle?.label || 'Meu Kindle');
  const [editingDevice, setEditingDevice] = useState(false);

  const catalogById = useMemo(() => {
    const map = new Map();
    for (const item of Array.isArray(catalogItems) ? catalogItems : []) {
      if (item?.id) map.set(String(item.id), item);
    }
    return map;
  }, [catalogItems]);

  useEffect(() => {
    if (!isOpen) return;
    setHubTab(initialTab === 'prep' ? 'prep' : 'sync');
    setErrorMsg('');
    setClippingsFileName('');
    setParsedClippings(null);
    setVocabFileName('');
    setParsedVocab(null);
    setManualLinks({});
    setAutoCatalogedKeys({});
    setSyncedVocabBooks([]);
    setPrepResult(null);
    setPrepProgress({ stage: '', pct: 0 });
    setDeviceLabelDraft(primaryKindle?.label || 'Meu Kindle');
    setEditingDevice(false);

    if (initialBookId && libraryEpubs.some((b) => b.id === initialBookId)) {
      setPrepSourceMode('library');
      setPrepSelectedIds([initialBookId]);
    } else if (libraryEpubs.length > 0) {
      setPrepSourceMode('library');
      setPrepSelectedIds([libraryEpubs[0].id]);
    } else {
      setPrepSourceMode('device');
      setPrepSelectedIds([]);
    }
  }, [isOpen, initialTab, initialBookId, libraryEpubs, primaryKindle?.label]);

  useEffect(() => {
    return () => {
      prepAbortRef.current?.abort();
    };
  }, []);

  // Pareamento inteligente (exato + fuzzy) entre My Clippings.txt e Biblioteca/Estante
  const clippingsPreview = useMemo(() => {
    if (!parsedClippings?.ok) return null;
    const matched = [];
    const needsResolution = [];

    for (const group of parsedClippings.books || []) {
      const match = matchKindleBookToCatalog(group, {
        libraryBooks: books,
        catalogItems,
      });
      if (match.status === 'matched' && match.libraryBook) {
        const dedup = mergeKindleClippingsIdempotent(match.libraryBook.highlights, group.entries, {
          normalizedTitle: group.normalizedTitle,
        });
        const linkedWork =
          match.catalogWork ||
          (match.libraryBook.workId ? catalogById.get(String(match.libraryBook.workId)) || null : null);
        const progress = reconcileKindleBookProgress(group, match.libraryBook, { linkedWork });
        matched.push({
          book: match.libraryBook,
          group,
          match,
          dedup,
          linkedWork,
          progress,
        });
      } else {
        needsResolution.push({
          group,
          match,
          catalogWork: match.catalogWork || null,
          candidates: books,
        });
      }
    }

    const totalNew = matched.reduce((acc, it) => acc + it.dedup.addedCount, 0);
    const totalSkipped = matched.reduce((acc, it) => acc + it.dedup.skippedDuplicatesCount, 0);
    const progressUpdates = matched.filter((it) => it.progress.canUpdate).length;
    return {
      items: matched,
      needsResolution,
      totalNew,
      totalSkipped,
      progressUpdates,
    };
  }, [parsedClippings, books, catalogItems, catalogById]);

  const [vocabPreview, setVocabPreview] = useState(null);

  useEffect(() => {
    let active = true;
    if (!parsedVocab?.ok) {
      setVocabPreview(null);
      return undefined;
    }
    import('../services/kindleVocabImporter.js')
      .then(({ mergeVocabularyEntries }) => {
        if (!active) return;
        const matched = [];
        const unmatched = [];
        for (const group of parsedVocab.books || []) {
          const m = matchKindleBookToCatalog(group, { libraryBooks: books, catalogItems });
          if (m.status === 'matched' && m.libraryBook) {
            const merged = mergeVocabularyEntries(m.libraryBook.vocabulary, group.entries);
            matched.push({
              book: m.libraryBook,
              group,
              match: m,
              vocabulary: merged.vocabulary,
              addedCount: merged.addedCount,
            });
          } else {
            unmatched.push({
              group,
              match: m,
              candidates: books,
            });
          }
        }
        setVocabPreview({ matched, unmatched });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [parsedVocab, books, catalogItems]);

  const ingestClippingsFile = async (file) => {
    const rawText = await file.text();
    const parsed = parseKindleClippings(rawText);
    if (!parsed.ok) {
      throw new Error(parsed.error || 'Não foi possível ler este My Clippings.txt.');
    }
    setClippingsFileName(file.name);
    setParsedClippings(parsed);
  };

  const ingestVocabFile = async (file) => {
    const { parseKindleVocabInput } = await import('../services/kindleVocabImporter.js');
    const parsed = await parseKindleVocabInput(file, file.name);
    if (!parsed.ok) {
      throw new Error(parsed.error || 'Não foi possível ler este arquivo de vocabulário.');
    }
    setVocabFileName(file.name);
    setParsedVocab(parsed);
  };

  const handlePickUnifiedFiles = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;
    setErrorMsg('');
    const { clippingsFiles, vocabFiles, unsupportedFiles } = classifyKindleSyncFiles(files);
    if (clippingsFiles.length === 0 && vocabFiles.length === 0) {
      hapticWarning();
      setErrorMsg('Selecione My Clippings.txt e/ou vocab.db (ou CSV/TSV de vocabulário).');
      return;
    }
    try {
      if (clippingsFiles[0]) await ingestClippingsFile(clippingsFiles[0]);
      if (vocabFiles[0]) await ingestVocabFile(vocabFiles[0]);
      if (unsupportedFiles.length > 0) {
        showToast({
          message: `${unsupportedFiles.length} arquivo(s) ignorado(s) por formato não suportado.`,
          type: 'info',
        });
      }
      hapticSuccess();
    } catch (err) {
      hapticWarning();
      setErrorMsg(err?.message || 'Falha ao ler arquivos do Kindle.');
    }
  };

  const handlePickClippings = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setErrorMsg('');
    try {
      await ingestClippingsFile(file);
      hapticSuccess();
    } catch (err) {
      hapticWarning();
      setErrorMsg(err?.message || 'Falha ao ler o arquivo My Clippings.txt.');
    }
  };

  const handlePickVocab = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setErrorMsg('');
    try {
      await ingestVocabFile(file);
      hapticSuccess();
    } catch (err) {
      hapticWarning();
      setErrorMsg(err?.message || 'Falha ao processar vocab.db / lista de palavras.');
    }
  };

  const handleAutoCatalogFromKindle = async (group, key) => {
    if (typeof onAddItem !== 'function') return;
    hapticTap();
    const prog = computeKindleProgressPatch(group, {}, {});
    const dedup = mergeKindleClippingsIdempotent([], group.entries || [], {
      normalizedTitle: group.normalizedTitle,
    });
    const { workPayload, libraryBookRecord } = buildAutoCatalogWorkFromKindle(group, {
      progressPct: prog.progressPct || 0,
      highlights: dedup.merged,
    });

    try {
      onAddItem(workPayload);
      await saveImportedBookFile(libraryBookRecord);
      setAutoCatalogedKeys((prev) => ({ ...prev, [key]: workPayload.id }));
      await onLibraryChanged?.();
      hapticSuccess();
      showToast({
        message: `“${workPayload.title}” catalogado com ${dedup.merged.length} destaque(s) do Kindle.`,
        type: 'success',
      });
    } catch (err) {
      hapticWarning();
      setErrorMsg(err?.message || 'Falha ao catalogar livro do Kindle.');
    }
  };

  const handleSaveKindleDevice = () => {
    if (typeof onUpdateProfile !== 'function') {
      setEditingDevice(false);
      return;
    }
    const nextDevices = updateKindleDeviceSyncStats(profile?.einkDevices || [], {
      deviceId: primaryKindle?.id || 'kindle-primary',
      label: deviceLabelDraft.trim() || 'Meu Kindle',
      syncedAt: primaryKindle?.lastSyncedAt || new Date().toISOString(),
    });
    onUpdateProfile({ einkDevices: nextDevices });
    setEditingDevice(false);
    hapticSuccess();
    showToast({ message: 'Perfil do dispositivo Kindle salvo.', type: 'success' });
  };

  const handleApplySync = async () => {
    if (applying) return;
    setApplying(true);
    setErrorMsg('');

    let addedHighlightsTotal = 0;
    let skippedHighlightsTotal = 0;
    let progressUpdatedCount = 0;
    let vocabAddedTotal = 0;
    const touchedBookIds = new Set();
    const updatedVocabList = [];

    try {
      const booksById = new Map(books.map((b) => [b.id, b]));
      const nowIso = new Date().toISOString();

      if (clippingsPreview) {
        for (const item of clippingsPreview.items) {
          const patch = {};
          if (item.dedup.addedCount > 0) {
            patch.highlights = item.dedup.merged;
            addedHighlightsTotal += item.dedup.addedCount;
          }
          skippedHighlightsTotal += item.dedup.skippedDuplicatesCount;

          if (syncProgress === 'yes' && item.progress.canUpdate && item.progress.bookPatch) {
            Object.assign(patch, item.progress.bookPatch);
            progressUpdatedCount += 1;
            const targetWorkId = item.book.workId || item.linkedWork?.id;
            if (targetWorkId && typeof onUpdateItem === 'function' && item.progress.workPatch) {
              onUpdateItem(targetWorkId, item.progress.workPatch);
            }
          }

          if (Object.keys(patch).length > 0) {
            await updateBookFileMetadata(item.book.id, patch);
            touchedBookIds.add(item.book.id);
          }
        }

        for (let i = 0; i < clippingsPreview.needsResolution.length; i += 1) {
          const unresolved = clippingsPreview.needsResolution[i];
          const key = `clip:${i}:${unresolved.group.normalizedTitle}`;
          if (autoCatalogedKeys[key]) continue;
          const chosenId = manualLinks[key];
          if (!chosenId || chosenId === 'ignore') continue;
          const target = booksById.get(chosenId);
          if (!target) continue;

          const dedup = mergeKindleClippingsIdempotent(target.highlights, unresolved.group.entries, {
            normalizedTitle: unresolved.group.normalizedTitle,
          });
          const patch = {};
          if (dedup.addedCount > 0) {
            patch.highlights = dedup.merged;
            addedHighlightsTotal += dedup.addedCount;
          }
          skippedHighlightsTotal += dedup.skippedDuplicatesCount;

          if (syncProgress === 'yes') {
            const linkedWork = target.workId ? catalogById.get(String(target.workId)) || null : null;
            const prog = reconcileKindleBookProgress(unresolved.group, target, { linkedWork, nowIso });
            if (prog.canUpdate && prog.bookPatch) {
              Object.assign(patch, prog.bookPatch);
              progressUpdatedCount += 1;
              if (target.workId && typeof onUpdateItem === 'function' && prog.workPatch) {
                onUpdateItem(target.workId, prog.workPatch);
              }
            }
          }

          if (Object.keys(patch).length > 0) {
            await updateBookFileMetadata(target.id, patch);
            touchedBookIds.add(target.id);
          }
        }
      }

      if (vocabPreview) {
        const { mergeVocabularyEntries } = await import('../services/kindleVocabImporter.js');
        for (const m of vocabPreview.matched) {
          if (m.addedCount > 0) {
            await updateBookFileMetadata(m.book.id, { vocabulary: m.vocabulary });
            vocabAddedTotal += m.addedCount;
            touchedBookIds.add(m.book.id);
            updatedVocabList.push({
              bookId: m.book.id,
              title: m.book.title,
              addedCount: m.addedCount,
              totalCount: m.vocabulary.length,
            });
          }
        }
        for (let i = 0; i < vocabPreview.unmatched.length; i += 1) {
          const u = vocabPreview.unmatched[i];
          const chosenId = manualLinks[`vocab:${i}:${u.group.normalizedTitle || 'none'}`];
          if (!chosenId || chosenId === 'ignore') continue;
          const target = booksById.get(chosenId);
          if (!target) continue;
          const merged = mergeVocabularyEntries(target.vocabulary, u.group.entries);
          if (merged.addedCount > 0) {
            await updateBookFileMetadata(target.id, { vocabulary: merged.vocabulary });
            vocabAddedTotal += merged.addedCount;
            touchedBookIds.add(target.id);
            updatedVocabList.push({
              bookId: target.id,
              title: target.title,
              addedCount: merged.addedCount,
              totalCount: merged.vocabulary.length,
            });
          }
        }
      }

      // Atualiza estatísticas do dispositivo Kindle em profile.einkDevices (backup v2)
      if (typeof onUpdateProfile === 'function') {
        const nextDevices = updateKindleDeviceSyncStats(profile?.einkDevices || [], {
          deviceId: primaryKindle?.id || 'kindle-primary',
          label: deviceLabelDraft.trim() || primaryKindle?.label || 'Meu Kindle',
          addedHighlights: addedHighlightsTotal,
          addedVocab: vocabAddedTotal,
          syncedBooks: touchedBookIds.size,
          syncedAt: nowIso,
        });
        onUpdateProfile({ einkDevices: nextDevices });
      }

      await onLibraryChanged?.();
      hapticSuccess();

      const parts = [];
      if (addedHighlightsTotal > 0) parts.push(`${addedHighlightsTotal} destaque(s) novo(s)`);
      if (skippedHighlightsTotal > 0) parts.push(`${skippedHighlightsTotal} duplicata(s) ignorada(s)`);
      if (progressUpdatedCount > 0) parts.push(`${progressUpdatedCount} progresso(s) atualizado(s)`);
      if (vocabAddedTotal > 0) parts.push(`${vocabAddedTotal} palavra(s) no vocabulário`);

      showToast({
        message:
          parts.length > 0
            ? `Kindle sincronizado: ${parts.join(' · ')}.`
            : 'Nenhum item novo para importar — tudo já estava sincronizado.',
        type: 'success',
      });

      if (updatedVocabList.length > 0 && typeof onOpenFlashcards === 'function') {
        setSyncedVocabBooks(updatedVocabList);
      } else {
        onClose?.();
      }
    } catch (err) {
      hapticWarning();
      setErrorMsg(err?.message || 'Erro ao aplicar sincronização com o Kindle.');
    } finally {
      setApplying(false);
    }
  };

  // Fluxo "Preparar & Enviar para o Kindle" (1 livro ou lote)
  const togglePrepSelection = (bookId) => {
    hapticTap();
    setPrepResult(null);
    setPrepSelectedIds((prev) =>
      prev.includes(bookId) ? prev.filter((id) => id !== bookId) : [...prev, bookId]
    );
  };

  const handlePrepareForKindle = async () => {
    if (preparing) return;
    setErrorMsg('');
    setPrepResult(null);
    const controller = new AbortController();
    prepAbortRef.current = controller;
    setPreparing(true);
    setPrepProgress({ stage: 'Preparando EPUB para Kindle...', pct: 8 });

    try {
      if (prepSourceMode === 'device') {
        if (!prepPickedFile) {
          setErrorMsg('Escolha um arquivo .epub do seu aparelho.');
          return;
        }
        const res = await prepareEpubForKindle(prepPickedFile, {
          fileName: prepPickedFile.name,
          signal: controller.signal,
          onProgress: (p) => setPrepProgress({ stage: p.stage || 'Otimizando...', pct: p.pct || 50 }),
        });
        if (!res.ok) {
          hapticWarning();
          setErrorMsg(res.error || 'Não foi possível preparar este EPUB para o Kindle.');
          return;
        }
        setPrepResult({ mode: 'single', item: res });
        hapticSuccess();
        return;
      }

      const selectedBooks = libraryEpubs.filter((b) => prepSelectedIds.includes(b.id));
      if (selectedBooks.length === 0) {
        setErrorMsg('Selecione ao menos 1 EPUB da Biblioteca.');
        return;
      }

      if (selectedBooks.length === 1) {
        const book = selectedBooks[0];
        const full = await getBookFileById(book.id, { includeBlob: true });
        if (!full?.blob) {
          setErrorMsg('O arquivo EPUB não está disponível neste aparelho.');
          return;
        }
        const res = await prepareEpubForKindle(full.blob, {
          title: book.title,
          author: book.author,
          fileName: `${book.title || 'livro'}.epub`,
          signal: controller.signal,
          onProgress: (p) => setPrepProgress({ stage: p.stage || 'Otimizando...', pct: p.pct || 50 }),
        });
        if (!res.ok) {
          hapticWarning();
          setErrorMsg(res.error || 'Falha ao preparar EPUB para o Kindle.');
          return;
        }
        setPrepResult({ mode: 'single', item: res });
        hapticSuccess();
        return;
      }

      // Lote de múltiplos EPUBs -> empacota em um único .zip pronto para Kindle/documents/
      const JSZipMod = await import('jszip');
      const JSZip = JSZipMod.default || JSZipMod;
      const zip = new JSZip();
      const preparedItems = [];
      let totalBytes = 0;

      for (let i = 0; i < selectedBooks.length; i += 1) {
        const book = selectedBooks[i];
        setPrepProgress({
          stage: `Preparando ${i + 1}/${selectedBooks.length}: ${book.title}`,
          pct: Math.round(((i + 0.3) / selectedBooks.length) * 90),
        });
        const full = await getBookFileById(book.id, { includeBlob: true });
        if (!full?.blob) continue;
        const res = await prepareEpubForKindle(full.blob, {
          title: book.title,
          author: book.author,
          fileName: `${book.title || 'livro'}.epub`,
          signal: controller.signal,
        });
        if (res.ok && res.bytes) {
          zip.file(res.outputFileName, res.bytes, { compression: 'DEFLATE' });
          totalBytes += res.bytes.byteLength;
          preparedItems.push(res);
        }
      }

      if (preparedItems.length === 0) {
        setErrorMsg('Nenhum dos livros selecionados pôde ser preparado.');
        return;
      }

      const zipBytes = await zip.generateAsync({ type: 'uint8array' });
      const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
      const sizeMbLabel =
        zipBlob.size < 1024 * 1024
          ? `${Math.max(1, Math.round(zipBlob.size / 1024))} KB`
          : `${(zipBlob.size / (1024 * 1024)).toFixed(2)} MB`;

      setPrepResult({
        mode: 'batch',
        count: preparedItems.length,
        outputFileName: `Kindle-Lote-${preparedItems.length}-livros.zip`,
        blob: zipBlob,
        sizeMbLabel,
        totalBytes,
        items: preparedItems,
      });
      hapticSuccess();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error('[OmniPrism][Central Kindle] Erro ao preparar EPUB para Kindle:', err, err?.stack);
        hapticWarning();
        setErrorMsg(err?.message || 'Erro ao preparar EPUB para o Kindle.');
      }
    } finally {
      setPreparing(false);
    }
  };

  const prepOutputFile = useMemo(() => {
    if (!prepResult) return null;
    try {
      if (prepResult.mode === 'single' && prepResult.item?.blob) {
        return new File([prepResult.item.blob], prepResult.item.outputFileName, {
          type: 'application/epub+zip',
        });
      }
      if (prepResult.mode === 'batch' && prepResult.blob) {
        return new File([prepResult.blob], prepResult.outputFileName, {
          type: 'application/zip',
        });
      }
    } catch {
      return null;
    }
    return null;
  }, [prepResult]);

  const canShareKindleFile = useMemo(
    () => canShareFilesInBrowser(prepOutputFile),
    [prepOutputFile]
  );

  const handleDownloadKindlePrepared = () => {
    if (!prepResult) return;
    hapticTap();
    if (prepResult.mode === 'single' && prepResult.item?.blob) {
      triggerFileDownload(prepResult.item.blob, prepResult.item.outputFileName);
    } else if (prepResult.mode === 'batch' && prepResult.blob) {
      triggerFileDownload(prepResult.blob, prepResult.outputFileName);
    }
    showToast({
      message: 'EPUB pronto baixado — envie pelo Send to Kindle (web ou app Kindle; não copie EPUB direto por cabo USB).',
      type: 'success',
    });
  };

  const handleShareToKindleApp = async () => {
    if (!prepOutputFile || !canShareKindleFile) return;
    hapticTap();
    try {
      await navigator.share({
        files: [prepOutputFile],
        title: prepOutputFile.name,
        text: 'Enviar EPUB preparado para o app Kindle',
      });
    } catch {
      // Cancelado pelo usuário
    }
  };

  const hasLoadedFiles = Boolean(parsedClippings?.ok || parsedVocab?.ok);

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Central Kindle"
      cancelLabel="Fechar"
      saveLabel={hubTab === 'sync' ? (applying ? 'Sincronizando...' : 'Aplicar sincronização') : undefined}
      onSave={hubTab === 'sync' && hasLoadedFiles ? handleApplySync : null}
      saveDisabled={applying || !hasLoadedFiles}
      ariaLabel="Central Kindle: preparo Send-to-Kindle e sincronia USB"
    >
      <div className="space-y-4" data-testid="kindle-sync-sheet">
        <NativeSegmentedControl
          ariaLabel="Modo da Central Kindle"
          options={KINDLE_HUB_TABS}
          value={hubTab}
          onChange={(val) => {
            hapticTap();
            setErrorMsg('');
            setHubTab(val);
          }}
        />

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[8px] border border-line bg-app p-3 text-xs"
            style={{ color: 'var(--native-danger)' }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{errorMsg}</span>
          </div>
        )}

        {typeof onOpenEinkStudio === 'function' && (
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onClose?.();
              onOpenEinkStudio('kindle-2024');
            }}
            className="flex min-h-[44px] w-full items-center justify-between rounded-[10px] border border-line bg-app px-3 text-left text-xs font-medium text-ink transition hover:border-accent"
            data-testid="kindle-sync-open-eink-studio-btn"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-accent" strokeWidth={1.75} />
              <span>Converter Mangá &amp; HQ no Estúdio E-ink (Kindle 2024)</span>
            </span>
          </button>
        )}

        {/* ABA 1: PREPARAR & ENVIAR PARA O KINDLE */}
        {hubTab === 'prep' && (
          <div className="space-y-4" data-testid="kindle-prep-panel">
            <p className="text-[11px] leading-relaxed text-subtle">
              Prepara EPUBs com metadados Dublin Core limpos, sumário NCX + NAV válido para{' '}
              <span className="font-semibold text-ink">Send to Kindle</span>, CSS limpo e imagens até{' '}
              <span className="tabular-nums text-ink">800 px</span>.
            </p>

            <NativeSegmentedControl
              ariaLabel="Origem do EPUB para Kindle"
              options={SOURCE_MODE_OPTIONS}
              value={prepSourceMode}
              onChange={(val) => {
                hapticTap();
                setPrepSourceMode(val);
                setPrepResult(null);
              }}
            />

            {prepSourceMode === 'library' ? (
              libraryEpubs.length === 0 ? (
                <NativeEmptyState
                  icon={BookOpen}
                  title="Nenhum EPUB sem DRM na Biblioteca"
                  description="Importe um EPUB na Biblioteca ou escolha um arquivo diretamente do aparelho."
                />
              ) : (
                <NativeGroupedList header={`Selecionar EPUBs (${prepSelectedIds.length} selecionado${prepSelectedIds.length === 1 ? '' : 's'})`}>
                  <div className="max-h-56 divide-y divide-line overflow-y-auto">
                    {libraryEpubs.map((book) => {
                      const checked = prepSelectedIds.includes(book.id);
                      return (
                        <button
                          key={book.id}
                          type="button"
                          onClick={() => togglePrepSelection(book.id)}
                          aria-pressed={checked}
                          className="flex min-h-[46px] w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-app/60"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-editorial truncate text-xs font-semibold text-ink">
                              {book.title}
                            </p>
                            <p className="truncate text-[11px] tabular-nums text-subtle">
                              {[book.author, formatBytesLabel(book.size)].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border ${
                              checked
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-line bg-app text-transparent'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </NativeGroupedList>
              )
            ) : (
              <div className="rounded-[12px] border border-line bg-card p-3">
                <input
                  ref={prepDeviceInputRef}
                  type="file"
                  accept=".epub,application/epub+zip"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) {
                      setPrepPickedFile(f);
                      setPrepResult(null);
                    }
                  }}
                  className="hidden"
                  aria-label="Escolher EPUB do aparelho para preparar para o Kindle"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-ink">Arquivo EPUB local</p>
                    <p className="truncate text-[11px] text-subtle">
                      {prepPickedFile ? `${prepPickedFile.name} · ${formatBytesLabel(prepPickedFile.size)}` : 'Nenhum arquivo escolhido'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      prepDeviceInputRef.current?.click();
                    }}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent"
                  >
                    <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{prepPickedFile ? 'Trocar' : 'Escolher'}</span>
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              data-testid="kindle-prepare-run-btn"
              disabled={preparing || (prepSourceMode === 'library' ? prepSelectedIds.length === 0 : !prepPickedFile)}
              onClick={handlePrepareForKindle}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
            >
              <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
              <span>
                {preparing
                  ? prepProgress.stage || 'Preparando...'
                  : prepSelectedIds.length > 1 && prepSourceMode === 'library'
                    ? `Preparar ${prepSelectedIds.length} EPUBs em lote (.zip)`
                    : 'Preparar EPUB para Kindle'}
              </span>
            </button>

            {prepResult && (
              <div
                data-testid="kindle-prep-result"
                className="space-y-3 rounded-[12px] border border-accent/40 bg-card p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ink">
                      {prepResult.mode === 'single'
                        ? prepResult.item.outputFileName
                        : prepResult.outputFileName}
                    </p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-subtle">
                      {prepResult.mode === 'single'
                        ? `Tamanho final: ${prepResult.item.sizeMbLabel} · TOC NCX+NAV válido`
                        : `${prepResult.count} livro(s) prontos · ${prepResult.sizeMbLabel}`}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-[5px] border border-accent/40 bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent">
                    Pronto
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    data-testid="kindle-download-ready-btn"
                    onClick={handleDownloadKindlePrepared}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
                  >
                    <Download className="h-4 w-4" strokeWidth={1.75} />
                    <span>Baixar EPUB pronto</span>
                  </button>
                  <button
                    type="button"
                    data-testid="kindle-share-app-btn"
                    disabled={!canShareKindleFile}
                    onClick={handleShareToKindleApp}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent disabled:opacity-50"
                  >
                    <Share2 className="h-4 w-4" strokeWidth={1.75} />
                    <span>Compartilhar para App Kindle</span>
                  </button>
                </div>

                <p className="text-[11px] leading-relaxed text-subtle">
                  Via USB: copie o arquivo para <span className="font-mono text-ink">{KINDLE_USB_PATHS.documentsDir}</span>.
                  No celular, use <span className="font-semibold text-ink">Compartilhar para App Kindle</span>.
                </p>
              </div>
            )}
          </div>
        )}

        {/* ABA 2: SINCRONIA USB UNIFICADA (My Clippings.txt + vocab.db) */}
        {hubTab === 'sync' && (
          <div className="space-y-4" data-testid="kindle-usb-sync-panel">
            {/* Cartão do Dispositivo Kindle */}
            <div
              data-testid="kindle-device-card"
              className="space-y-2.5 rounded-[12px] border border-line bg-card p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-ink">
                    {primaryKindle?.label || 'Kindle ainda não registrado'}
                  </p>
                  <p className="text-[11px] tabular-nums text-subtle">
                    Última sincronia: {formatKindleSyncDate(primaryKindle?.lastSyncedAt)}
                  </p>
                </div>
                {typeof onUpdateProfile === 'function' && (
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      setEditingDevice((prev) => !prev);
                    }}
                    className="inline-flex min-h-[44px] shrink-0 items-center rounded-[8px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent"
                  >
                    {editingDevice ? 'Cancelar' : primaryKindle ? 'Editar' : 'Registrar'}
                  </button>
                )}
              </div>

              {primaryKindle && (
                <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                  <div className="rounded-[8px] border border-line bg-app px-2.5 py-1.5">
                    <span className="text-subtle">Destaques importados</span>
                    <p className="text-sm font-semibold text-ink">
                      {primaryKindle.highlightsImportedCount || 0}
                    </p>
                  </div>
                  <div className="rounded-[8px] border border-line bg-app px-2.5 py-1.5">
                    <span className="text-subtle">Palavras importadas</span>
                    <p className="text-sm font-semibold text-ink">
                      {primaryKindle.vocabImportedCount || 0}
                    </p>
                  </div>
                </div>
              )}

              {editingDevice && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={deviceLabelDraft}
                    onChange={(e) => setDeviceLabelDraft(e.target.value)}
                    placeholder="Ex.: Kindle Paperwhite 11ª ger."
                    aria-label="Nome do dispositivo Kindle"
                    className="min-h-[44px] min-w-0 flex-1 rounded-[8px] border border-line bg-app px-3 text-xs text-ink"
                  />
                  <button
                    type="button"
                    onClick={handleSaveKindleDevice}
                    className="inline-flex min-h-[44px] shrink-0 items-center rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink"
                  >
                    Salvar
                  </button>
                </div>
              )}
            </div>

            {/* Guia compacto dos caminhos reais no USB + seleção múltipla unificada */}
            <NativeGroupedList header="Arquivos USB do Kindle">
              <div className="space-y-2.5 p-3">
                <input
                  ref={unifiedInputRef}
                  type="file"
                  multiple
                  accept=".txt,.db,.sqlite,.csv,.tsv,.json,text/plain"
                  onChange={handlePickUnifiedFiles}
                  className="hidden"
                  aria-label="Selecionar My Clippings.txt e vocab.db juntos"
                />
                <button
                  type="button"
                  data-testid="kindle-unified-upload-btn"
                  onClick={() => {
                    hapticTap();
                    unifiedInputRef.current?.click();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
                >
                  <Upload className="h-4 w-4" strokeWidth={1.75} />
                  <span>Selecionar arquivos juntos (Clippings + vocab.db)</span>
                </button>
                <div className="space-y-1 rounded-[8px] border border-line bg-app p-2.5 text-[11px] text-subtle">
                  <p>
                    Destaques: <span className="font-mono text-ink">{KINDLE_USB_PATHS.clippings}</span>
                  </p>
                  <p>
                    Vocabulário: <span className="font-mono text-ink">{KINDLE_USB_PATHS.vocabulary}</span>
                  </p>
                </div>
              </div>

              <div className="space-y-2 p-3">
                <input
                  ref={clippingsInputRef}
                  type="file"
                  accept=".txt,text/plain"
                  onChange={handlePickClippings}
                  className="hidden"
                  aria-label="Escolher My Clippings.txt do Kindle"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-ink">My Clippings.txt</p>
                    <p className="truncate text-[11px] text-subtle">
                      {clippingsFileName || 'Destaques, notas, marcadores e última posição'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      clippingsInputRef.current?.click();
                    }}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent"
                  >
                    <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{clippingsFileName ? 'Trocar' : 'Escolher'}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2 p-3">
                <input
                  ref={vocabInputRef}
                  type="file"
                  accept=".db,.sqlite,.csv,.tsv,.txt,.json"
                  onChange={handlePickVocab}
                  className="hidden"
                  aria-label="Escolher vocab.db ou lista de vocabulário do Kindle"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-ink">Vocabulário (vocab.db / CSV)</p>
                    <p className="truncate text-[11px] text-subtle">
                      {vocabFileName || 'Palavras consultadas com frase de contexto'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      vocabInputRef.current?.click();
                    }}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent"
                  >
                    <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{vocabFileName ? 'Trocar' : 'Escolher'}</span>
                  </button>
                </div>
              </div>
            </NativeGroupedList>

            {parsedClippings?.ok && (
              <div className="space-y-2 rounded-[12px] border border-line bg-card p-3">
                <span className="block text-[11px] font-medium text-muted">
                  Atualizar progresso sem regredir (marca Concluído se &ge; 98%)
                </span>
                <NativeSegmentedControl
                  ariaLabel="Atualizar progresso dos livros na Estante e Biblioteca"
                  options={YES_NO_OPTIONS}
                  value={syncProgress}
                  onChange={(val) => {
                    hapticTap();
                    setSyncProgress(val);
                  }}
                />
              </div>
            )}

            {/* Atalho pós-sync direto para Flashcards quando novas palavras foram importadas */}
            {syncedVocabBooks.length > 0 && typeof onOpenFlashcards === 'function' && (
              <NativeGroupedList header="Vocabulário pronto para revisar">
                {syncedVocabBooks.map((vb) => (
                  <div
                    key={vb.bookId}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-editorial truncate font-semibold text-ink">{vb.title}</p>
                      <p className="text-[11px] tabular-nums text-subtle">
                        +{vb.addedCount} nova(s) · {vb.totalCount} palavra(s) prontas
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="kindle-open-flashcards-btn"
                      onClick={() => {
                        hapticTap();
                        onClose?.();
                        onOpenFlashcards(vb.bookId);
                      }}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink"
                    >
                      <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Flashcards</span>
                    </button>
                  </div>
                ))}
              </NativeGroupedList>
            )}

            {clippingsPreview && (
              <NativeGroupedList header="Prévia — Clippings (deduplicação por hash)">
                <div className="grid grid-cols-3 gap-2 p-3 text-[11px] tabular-nums">
                  <div className="rounded-[8px] border border-line bg-app p-2">
                    <p className="text-subtle">Novos</p>
                    <p className="text-sm font-semibold text-accent">{clippingsPreview.totalNew}</p>
                  </div>
                  <div className="rounded-[8px] border border-line bg-app p-2">
                    <p className="text-subtle">Já salvos</p>
                    <p className="text-sm font-semibold text-ink">{clippingsPreview.totalSkipped}</p>
                  </div>
                  <div className="rounded-[8px] border border-line bg-app p-2">
                    <p className="text-subtle">Progressos</p>
                    <p className="text-sm font-semibold text-ink">{clippingsPreview.progressUpdates}</p>
                  </div>
                </div>

                {clippingsPreview.items.map((item) => (
                  <div key={item.book.id} className="space-y-0.5 px-3 py-2.5 text-xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="font-editorial truncate font-semibold text-ink">{item.book.title}</p>
                      <span className="shrink-0 text-[11px] tabular-nums text-accent">
                        +{item.dedup.addedCount} novo{item.dedup.addedCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    <p className="text-[11px] tabular-nums text-subtle">
                      {item.match.confidence === 'fuzzy' ? 'Pareado (fuzzy) · ' : ''}
                      {item.dedup.skippedDuplicatesCount > 0
                        ? `${item.dedup.skippedDuplicatesCount} duplicata(s) ignorada(s)`
                        : 'Sem duplicatas'}
                      {item.progress.canUpdate && syncProgress === 'yes'
                        ? ` · Progresso ${item.progress.progressPct}%${item.progress.isCompleted ? ' (Concluído)' : ''}`
                        : item.progress.reason === 'regression-protected'
                          ? ' · Progresso local mais avançado preservado'
                          : item.group.progressSignal?.maxLocation
                            ? ` · Última Loc. ${item.group.progressSignal.maxLocation}`
                            : ''}
                    </p>
                  </div>
                ))}

                {clippingsPreview.needsResolution.map((u, idx) => {
                  const key = `clip:${idx}:${u.group.normalizedTitle}`;
                  const alreadyCataloged = Boolean(autoCatalogedKeys[key]);
                  return (
                    <div key={key} className="space-y-2 px-3 py-2.5 text-xs">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="font-editorial font-semibold text-ink">{u.group.title}</p>
                        <span className="text-[11px] tabular-nums text-subtle">
                          {u.group.entries.length} item(ns)
                        </span>
                      </div>
                      {alreadyCataloged ? (
                        <p className="text-[11px] font-semibold text-accent">
                          Catalogado automaticamente com destaques vinculados.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {typeof onAddItem === 'function' && (
                            <button
                              type="button"
                              data-testid="kindle-auto-catalog-btn"
                              onClick={() => handleAutoCatalogFromKindle(u.group, key)}
                              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[8px] border border-accent bg-accent/10 px-3 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
                            >
                              <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
                              <span>+ Catalogar automaticamente</span>
                            </button>
                          )}
                          <select
                            aria-label={`Vincular clippings de ${u.group.title}`}
                            value={manualLinks[key] || 'ignore'}
                            onChange={(e) =>
                              setManualLinks((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink"
                          >
                            <option value="ignore">Ignorar este título</option>
                            {u.candidates.map((cand) => (
                              <option key={cand.id} value={cand.id}>
                                {cand.title}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })}
              </NativeGroupedList>
            )}

            {vocabPreview && (
              <NativeGroupedList header="Prévia — Vocabulário do Kindle">
                {vocabPreview.matched.map((m) => (
                  <div
                    key={m.book.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-editorial truncate font-semibold text-ink">{m.book.title}</p>
                      <p className="text-[11px] tabular-nums text-subtle">
                        +{m.addedCount} palavra{m.addedCount === 1 ? '' : 's'} pronta(s) para Flashcards
                      </p>
                    </div>
                    {typeof onOpenFlashcards === 'function' && (m.book.vocabulary?.length || 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          hapticTap();
                          onClose?.();
                          onOpenFlashcards(m.book.id);
                        }}
                        className="inline-flex min-h-[44px] shrink-0 items-center rounded-[8px] border border-line bg-app px-2.5 text-[11px] font-semibold text-ink hover:border-accent"
                      >
                        Flashcards
                      </button>
                    )}
                  </div>
                ))}
                {vocabPreview.unmatched.map((u, idx) => {
                  const key = `vocab:${idx}:${u.group.normalizedTitle || 'none'}`;
                  return (
                    <div key={key} className="space-y-1.5 px-3 py-2.5 text-xs">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="font-editorial font-semibold text-ink">{u.group.title}</p>
                        <span className="text-[11px] tabular-nums text-subtle">
                          {u.group.entries.length} palavra(s)
                        </span>
                      </div>
                      <select
                        aria-label={`Vincular vocabulário de ${u.group.title}`}
                        value={manualLinks[key] || 'ignore'}
                        onChange={(e) =>
                          setManualLinks((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                        className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink"
                      >
                        <option value="ignore">Ignorar estas palavras</option>
                        {u.candidates.map((cand) => (
                          <option key={cand.id} value={cand.id}>
                            {cand.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </NativeGroupedList>
            )}
          </div>
        )}
      </div>
    </NativeSheet>
  );
}
