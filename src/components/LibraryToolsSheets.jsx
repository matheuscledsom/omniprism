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
  matchKindleBooksToLibrary,
  mergeKindleClippingsIdempotent,
  parseKindleClippings,
} from '../services/kindleClippings.js';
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
// 3. Folha: Sincronia Inteligente com Kindle (My Clippings.txt + vocab.db)
// =============================================================================

export function KindleSyncSheet({
  isOpen,
  onClose,
  books = [],
  catalogItems = [],
  onUpdateItem = null,
  onLibraryChanged = null,
}) {
  const { showToast } = useToast();
  const clippingsInputRef = useRef(null);
  const vocabInputRef = useRef(null);

  const [clippingsFileName, setClippingsFileName] = useState('');
  const [parsedClippings, setParsedClippings] = useState(null);
  const [vocabFileName, setVocabFileName] = useState('');
  const [parsedVocab, setParsedVocab] = useState(null);
  const [syncProgress, setSyncProgress] = useState('yes');
  const [manualLinks, setManualLinks] = useState({});
  const [applying, setApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const catalogById = useMemo(() => {
    const map = new Map();
    for (const item of Array.isArray(catalogItems) ? catalogItems : []) {
      if (item?.id) map.set(String(item.id), item);
    }
    return map;
  }, [catalogItems]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setClippingsFileName('');
    setParsedClippings(null);
    setVocabFileName('');
    setParsedVocab(null);
    setManualLinks({});
  }, [isOpen]);

  const clippingsPreview = useMemo(() => {
    if (!parsedClippings?.ok) return null;
    const { matched, needsResolution } = matchKindleBooksToLibrary(parsedClippings.books, books);
    const items = matched.map((m) => {
      const dedup = mergeKindleClippingsIdempotent(m.book.highlights, m.group.entries, {
        normalizedTitle: m.group.normalizedTitle,
      });
      const linkedWork = m.book.workId ? catalogById.get(String(m.book.workId)) || null : null;
      const progress = computeKindleProgressPatch(m.group, m.book, { linkedWork });
      return {
        ...m,
        dedup,
        linkedWork,
        progress,
      };
    });
    const totalNew = items.reduce((acc, it) => acc + it.dedup.addedCount, 0);
    const totalSkipped = items.reduce((acc, it) => acc + it.dedup.skippedDuplicatesCount, 0);
    const progressUpdates = items.filter((it) => it.progress.canUpdate).length;
    return {
      items,
      needsResolution,
      totalNew,
      totalSkipped,
      progressUpdates,
    };
  }, [parsedClippings, books, catalogById]);

  const [vocabPreview, setVocabPreview] = useState(null);

  useEffect(() => {
    let active = true;
    if (!parsedVocab?.ok) {
      setVocabPreview(null);
      return undefined;
    }
    import('../services/kindleVocabImporter.js')
      .then(({ matchKindleVocabToBooks }) => {
        if (!active) return;
        setVocabPreview(matchKindleVocabToBooks(parsedVocab.books, books));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [parsedVocab, books]);

  const handlePickClippings = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setErrorMsg('');
    try {
      const rawText = await file.text();
      const parsed = parseKindleClippings(rawText);
      if (!parsed.ok) {
        hapticWarning();
        setErrorMsg(parsed.error || 'Não foi possível ler este My Clippings.txt.');
        return;
      }
      setClippingsFileName(file.name);
      setParsedClippings(parsed);
      hapticSuccess();
    } catch {
      setErrorMsg('Falha ao ler o arquivo My Clippings.txt.');
    }
  };

  const handlePickVocab = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setErrorMsg('');
    try {
      const { parseKindleVocabInput } = await import('../services/kindleVocabImporter.js');
      const parsed = await parseKindleVocabInput(file, file.name);
      if (!parsed.ok) {
        hapticWarning();
        setErrorMsg(parsed.error || 'Não foi possível ler este arquivo de vocabulário.');
        return;
      }
      setVocabFileName(file.name);
      setParsedVocab(parsed);
      hapticSuccess();
    } catch {
      setErrorMsg('Falha ao processar vocab.db / lista de palavras.');
    }
  };

  const handleApplySync = async () => {
    if (applying) return;
    setApplying(true);
    setErrorMsg('');

    let addedHighlightsTotal = 0;
    let skippedHighlightsTotal = 0;
    let progressUpdatedCount = 0;
    let vocabAddedTotal = 0;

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

          if (syncProgress === 'yes' && item.progress.canUpdate) {
            Object.assign(patch, item.progress.bookPatch);
            progressUpdatedCount += 1;
            if (item.book.workId && typeof onUpdateItem === 'function') {
              onUpdateItem(item.book.workId, item.progress.workPatch);
            }
          }

          if (Object.keys(patch).length > 0) {
            await updateBookFileMetadata(item.book.id, patch);
          }
        }

        for (let i = 0; i < clippingsPreview.needsResolution.length; i += 1) {
          const unresolved = clippingsPreview.needsResolution[i];
          const chosenId = manualLinks[`clip:${i}:${unresolved.group.normalizedTitle}`];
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
            const prog = computeKindleProgressPatch(unresolved.group, target, { linkedWork, nowIso });
            if (prog.canUpdate) {
              Object.assign(patch, prog.bookPatch);
              progressUpdatedCount += 1;
              if (target.workId && typeof onUpdateItem === 'function') {
                onUpdateItem(target.workId, prog.workPatch);
              }
            }
          }

          if (Object.keys(patch).length > 0) {
            await updateBookFileMetadata(target.id, patch);
          }
        }
      }

      if (vocabPreview) {
        const { mergeVocabularyEntries } = await import('../services/kindleVocabImporter.js');
        for (const m of vocabPreview.matched) {
          if (m.addedCount > 0) {
            await updateBookFileMetadata(m.book.id, { vocabulary: m.vocabulary });
            vocabAddedTotal += m.addedCount;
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
          }
        }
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
      onClose?.();
    } catch (err) {
      hapticWarning();
      setErrorMsg(err?.message || 'Erro ao aplicar sincronização com o Kindle.');
    } finally {
      setApplying(false);
    }
  };

  const hasLoadedFiles = Boolean(parsedClippings?.ok || parsedVocab?.ok);

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Sincronizar Kindle"
      cancelLabel="Fechar"
      saveLabel={applying ? 'Sincronizando...' : 'Aplicar sincronização'}
      onSave={hasLoadedFiles ? handleApplySync : null}
      saveDisabled={applying || !hasLoadedFiles}
      ariaLabel="Sincronia avançada com Kindle (My Clippings.txt e vocab.db)"
    >
      <div className="space-y-4" data-testid="kindle-sync-sheet">
        <p className="text-[11px] leading-relaxed text-subtle">
          Reimporte seu <span className="font-mono text-ink">My Clippings.txt</span> a qualquer
          momento sem duplicar destaques antigos, sincronize a última posição lida e importe
          palavras consultadas do <span className="font-mono text-ink">vocab.db</span> (ou CSV/TSV).
        </p>

        <NativeGroupedList header="Arquivos do Kindle">
          <div className="space-y-3 p-3">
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

          <div className="space-y-3 p-3">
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
                  {vocabFileName || 'Palavras consultadas no Kindle com frase de contexto'}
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
              Atualizar progresso dos livros na Estante/Biblioteca (marca Concluído se &ge; 98%)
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
                  {item.dedup.skippedDuplicatesCount > 0
                    ? `${item.dedup.skippedDuplicatesCount} duplicata(s) ignorada(s)`
                    : 'Sem duplicatas'}
                  {item.progress.canUpdate && syncProgress === 'yes'
                    ? ` · Progresso ${item.progress.progressPct}%${item.progress.isCompleted ? ' (Concluído)' : ''}`
                    : item.group.progressSignal?.maxLocation
                      ? ` · Última Loc. ${item.group.progressSignal.maxLocation}`
                      : ''}
                </p>
              </div>
            ))}

            {clippingsPreview.needsResolution.map((u, idx) => {
              const key = `clip:${idx}:${u.group.normalizedTitle}`;
              return (
                <div key={key} className="space-y-1.5 px-3 py-2.5 text-xs">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-editorial font-semibold text-ink">{u.group.title}</p>
                    <span className="text-[11px] tabular-nums text-subtle">
                      {u.group.entries.length} item(ns)
                    </span>
                  </div>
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
              );
            })}
          </NativeGroupedList>
        )}

        {vocabPreview && (
          <NativeGroupedList header="Prévia — Vocabulário do Kindle">
            {vocabPreview.matched.map((m) => (
              <div key={m.book.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                <p className="font-editorial truncate font-semibold text-ink">{m.book.title}</p>
                <span className="shrink-0 text-[11px] tabular-nums text-accent">
                  +{m.addedCount} palavra{m.addedCount === 1 ? '' : 's'}
                </span>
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
    </NativeSheet>
  );
}
