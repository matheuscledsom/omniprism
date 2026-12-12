import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderArchive,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Search,
  Share2,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../context/ToastContext.jsx';
import { hapticSuccess, hapticTap, hapticWarning } from '../lib/haptics.js';
import {
  DEFAULT_EINK_STUDIO_PREFS,
  EINK_STUDIO_PREFS_STORAGE_KEY,
  XTEINK_EPUB_CHECKER_DISCLAIMER,
  XTEINK_SLEEP_SCREEN_NOTE,
  XTEINK_SLEEP_STYLES,
  loadEinkStudioPrefs,
  saveEinkStudioPrefs,
} from '../lib/xteinkBookStudio.js';
import {
  computeBinarySha256Hex,
  getBookFileById,
  saveImportedBookFile,
} from '../services/bookStorage.js';
import { triggerFileDownload } from '../services/codiceDatabase.js';
import { NativeGroupedList } from './native/NativeGroupedList.jsx';
import { NativeSegmentedControl } from './native/NativeSegmentedControl.jsx';
import { NativeSheet } from './native/NativeSheet.jsx';

const SEND_TO_KINDLE_URL = 'https://www.amazon.com/sendtokindle';

const DEVICE_TABS = Object.freeze([
  { value: 'kindle-2024', label: 'Kindle 2024' },
  { value: 'xteink-x4-pro', label: 'Xteink X4 Pro' },
]);

const KINDLE_PRESET_OPTIONS = Object.freeze([
  { value: 'manga-bw-clean', label: 'Mangá P&B' },
  { value: 'scan-rough', label: 'Scan ruim' },
  { value: 'color-hq', label: 'Colorido / HQ' },
  { value: 'webtoon', label: 'Webtoon' },
]);

const KINDLE_FORMAT_OPTIONS = Object.freeze([
  { value: 'epub', label: 'EPUB 3 RTL' },
  { value: 'pdf', label: 'PDF reserva' },
  { value: 'cbz', label: 'CBZ' },
]);

const KINDLE_DIRECTION_OPTIONS = Object.freeze([
  { value: 'rtl', label: 'Dir → Esq (RTL)' },
  { value: 'ltr', label: 'Esq → Dir (LTR)' },
]);

const KINDLE_SPREAD_OPTIONS = Object.freeze([
  { value: 'split-rtl', label: 'Dividir RTL' },
  { value: 'split-ltr', label: 'Dividir LTR' },
  { value: 'rotate-90', label: 'Girar 90°' },
  { value: 'keep', label: 'Manter' },
]);

const CROP_MODE_OPTIONS = Object.freeze([
  { value: 'chapter-median', label: 'Mediana do capítulo' },
  { value: 'per-page', label: 'Por página' },
]);

const CROP_MARGIN_OPTIONS = Object.freeze([
  { value: '0', label: '0%' },
  { value: '1', label: '1%' },
  { value: '2', label: '2%' },
]);

const ANOMALY_MODE_OPTIONS = Object.freeze([
  { value: 'warn', label: 'Apenas avisar' },
  { value: 'remove', label: 'Remover' },
]);

const COVER_MODE_OPTIONS = Object.freeze([
  { value: 'first', label: '1ª página' },
  { value: 'catalog', label: 'Capa do catálogo' },
]);

const XTEINK_TOOL_OPTIONS = Object.freeze([
  { value: 'optimize', label: 'Otimizar' },
  { value: 'verify', label: 'Verificar' },
  { value: 'sleep', label: 'Descanso' },
  { value: 'sdcard', label: 'Cartão SD' },
]);

const SLEEP_SOURCE_OPTIONS = Object.freeze([
  { value: 'library-cover', label: 'Capa' },
  { value: 'device-image', label: 'Imagem' },
  { value: 'quote-card', label: 'Citação' },
]);

const SLEEP_STYLE_SEGMENT_OPTIONS = Object.freeze(
  XTEINK_SLEEP_STYLES.map((s) => ({ value: s.id, label: s.label }))
);

const PREVIEW_MODE_OPTIONS = Object.freeze([
  { value: 'before', label: 'Antes' },
  { value: 'after', label: 'Depois' },
]);

const SAMPLE_LABEL_OPTIONS = Object.freeze([
  { value: '0', label: 'Início' },
  { value: '1', label: 'Meio' },
  { value: '2', label: 'Fim' },
]);

function formatMbLabel(bytes = 0) {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024 * 1024) return `${Math.max(1, Math.round(safe / 1024))} KB`;
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

function canShareFile(file) {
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

function isLikelyMobileDevice() {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 768;
}

/**
 * Estúdio E-ink Unificado (OmniPrism v2.11.0 — Etapa 11D).
 *
 * - Kindle Basic 2024 (6" · 300 PPI · 1072 × 1448):
 *   1. Converter Mangá & HQ (EPUB 3 Fixed-Layout RTL, PDF reserva, CBZ)
 *   2. Preparar livro EPUB para Send to Kindle (reutiliza KindleSyncSheet sem duplicar)
 * - Xteink X4 Pro (4,3" · 219 PPI · 480 × 800):
 *   Somente livros e tela de descanso — NENHUMA opção de mangá/HQ na interface.
 *   1. Otimizar Livro (EPUB), 2. Verificar EPUB, 3. Tela de descanso, 4. Exportar Cartão SD.
 */
export function EinkStudioSheet({
  isOpen,
  onClose,
  books = [],
  collections = [],
  catalogItems = [],
  initialDevice = null,
  onOpenKindleBookPrep = null,
  onLibraryChanged = null,
}) {
  const { showToast } = useToast();
  const initialPrefs = useMemo(() => loadEinkStudioPrefs(), []);

  const [activeDevice, setActiveDevice] = useState(
    () => initialDevice || initialPrefs.activeDevice || DEFAULT_EINK_STUDIO_PREFS.activeDevice
  );

  // Refs para gestão estrita de memória (ObjectURLs + AbortController + sequência de prévia)
  const abortRef = useRef(null);
  const previewSeqRef = useRef(0);
  const activeObjectUrlsRef = useRef(new Set());
  const mangaFileInputRef = useRef(null);
  const mangaFolderInputRef = useRef(null);
  const xteinkDeviceEpubInputRef = useRef(null);
  const xteinkVerifyInputRef = useRef(null);
  const sleepImageInputRef = useRef(null);

  const registerObjectUrl = useCallback((blob) => {
    if (!blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return '';
    }
    const url = URL.createObjectURL(blob);
    activeObjectUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeAllPreviewUrls = useCallback(() => {
    previewSeqRef.current += 1;
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      for (const url of activeObjectUrlsRef.current) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // URL já revogada
        }
      }
    }
    activeObjectUrlsRef.current.clear();
  }, []);

  const abortActiveWork = useCallback(() => {
    if (abortRef.current) {
      try {
        abortRef.current.abort();
      } catch {
        // já abortado
      }
      abortRef.current = null;
    }
  }, []);

  // =========================================================================
  // Estado — Kindle 2024 (Mangá & HQ)
  // =========================================================================
  const [kindlePreset, setKindlePreset] = useState(initialPrefs.kindlePreset);
  const [kindleMoreOpen, setKindleMoreOpen] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [mangaRamNotice, setMangaRamNotice] = useState('');
  const [mangaError, setMangaError] = useState('');

  // Opções avançadas recolhidas em "Mais opções"
  const [outputFormat, setOutputFormat] = useState(initialPrefs.kindleOutputFormat);
  const [readingDirection, setReadingDirection] = useState(initialPrefs.kindleReadingDirection);
  const [cropEnabled, setCropEnabled] = useState(true);
  const [cropMode, setCropMode] = useState(initialPrefs.kindleCropMode);
  const [cropMarginPct, setCropMarginPct] = useState(String(initialPrefs.kindleCropMarginPct));
  const [spreadMode, setSpreadMode] = useState(initialPrefs.kindleSpreadMode);
  const [skipFirstPage, setSkipFirstPage] = useState(initialPrefs.kindleSkipFirstPage);
  const [autoLevels, setAutoLevels] = useState(false);
  const [whitenPaper, setWhitenPaper] = useState(true);
  const [despeckle, setDespeckle] = useState(false);
  const [webtoonSlice, setWebtoonSlice] = useState(false);
  const [anomalyAction, setAnomalyAction] = useState('warn');
  const [splitLargeParts, setSplitLargeParts] = useState(initialPrefs.kindleSplitLargeParts);
  const [mergeChapters, setMergeChapters] = useState(false);
  const [saveCopyToLibrary, setSaveCopyToLibrary] = useState(false);
  const [linkToCatalogWorkId, setLinkToCatalogWorkId] = useState('');
  const [coverMode, setCoverMode] = useState('first');

  // Metadados opcionais + Preencher pelo catálogo
  const [metaSeries, setMetaSeries] = useState('');
  const [metaVolume, setMetaVolume] = useState('');
  const [metaTitle, setMetaTitle] = useState('');
  const [metaAuthor, setMetaAuthor] = useState('');
  const [metaLanguage, setMetaLanguage] = useState('ja');
  const [catalogMatches, setCatalogMatches] = useState([]);
  const [selectedCatalogCoverUrl, setSelectedCatalogCoverUrl] = useState('');

  // Prévia (Antes | Depois + 3 amostras + simulador RTL)
  const [previewSamples, setPreviewSamples] = useState([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewMode, setPreviewMode] = useState('after');
  const [previewSampleIdx, setPreviewSampleIdx] = useState(0);
  const [simulatorOpen, setSimulatorOpen] = useState(false);

  // Fila / conversão
  const [converting, setConverting] = useState(false);
  const [convertProgress, setConvertProgress] = useState(null);
  const [conversionResult, setConversionResult] = useState(null);

  // =========================================================================
  // Estado — Xteink X4 Pro (Livros & Tela de Descanso — ZERO mangá)
  // =========================================================================
  const epubBooks = useMemo(
    () => books.filter((b) => b.format === 'epub' && b.hasLocalFile),
    [books]
  );
  const [xteinkTool, setXteinkTool] = useState('optimize');
  const [xteinkMoreOpen, setXteinkMoreOpen] = useState(false);
  const [xteinkRemoveFonts, setXteinkRemoveFonts] = useState(initialPrefs.xteinkRemoveFonts);
  const [xteinkFourTone, setXteinkFourTone] = useState(initialPrefs.xteinkFourToneImages);
  const [xteinkFat32Safe, setXteinkFat32Safe] = useState(initialPrefs.xteinkFat32Safe);
  const [xteinkIncludeIndex, setXteinkIncludeIndex] = useState(initialPrefs.xteinkIncludeSdIndex);

  // Xteink 1: Otimizar livro
  const [xteinkTargetBookId, setXteinkTargetBookId] = useState(() => epubBooks[0]?.id || '');
  const [xteinkPickedFile, setXteinkPickedFile] = useState(null);
  const [xteinkBusy, setXteinkBusy] = useState(false);
  const [xteinkProgress, setXteinkProgress] = useState(null);
  const [xteinkOptResult, setXteinkOptResult] = useState(null);
  const [xteinkError, setXteinkError] = useState('');

  // Xteink 2: Verificador
  const [verifyBookId, setVerifyBookId] = useState(() => epubBooks[0]?.id || '');
  const [verifyReport, setVerifyReport] = useState(null);

  // Xteink 3: Tela de descanso
  const [sleepSource, setSleepSource] = useState('library-cover');
  const [sleepStyle, setSleepStyle] = useState(initialPrefs.xteinkSleepStyle);
  const [sleepBookId, setSleepBookId] = useState(() => books[0]?.id || '');
  const [sleepPickedImage, setSleepPickedImage] = useState(null);
  const [sleepQuoteText, setSleepQuoteText] = useState('');
  const [sleepResult, setSleepResult] = useState(null);
  const [sleepPreviewMode, setSleepPreviewMode] = useState('after');

  // Xteink 4: Cartão SD
  const [sdCollectionId, setSdCollectionId] = useState('all');
  const [sdOptimizeBeforeZip, setSdOptimizeBeforeZip] = useState(true);
  const [sdResult, setSdResult] = useState(null);

  // Atualiza preferências em localStorage (somente configurações)
  useEffect(() => {
    saveEinkStudioPrefs({
      activeDevice,
      kindlePreset,
      kindleOutputFormat: outputFormat,
      kindleReadingDirection: readingDirection,
      kindleCropMode: cropMode,
      kindleCropMarginPct: Number(cropMarginPct) || 1,
      kindleSpreadMode: spreadMode,
      kindleSkipFirstPage: skipFirstPage,
      kindleSplitLargeParts: splitLargeParts,
      xteinkRemoveFonts,
      xteinkFourToneImages: xteinkFourTone,
      xteinkFat32Safe,
      xteinkSleepStyle: sleepStyle,
      xteinkIncludeSdIndex: xteinkIncludeIndex,
    });
  }, [
    activeDevice,
    kindlePreset,
    outputFormat,
    readingDirection,
    cropMode,
    cropMarginPct,
    spreadMode,
    skipFirstPage,
    splitLargeParts,
    xteinkRemoveFonts,
    xteinkFourTone,
    xteinkFat32Safe,
    sleepStyle,
    xteinkIncludeIndex,
  ]);

  // Sincroniza aparelho inicial ao abrir folha
  useEffect(() => {
    if (isOpen && initialDevice) {
      setActiveDevice(initialDevice);
    }
  }, [isOpen, initialDevice]);

  // Limpa abort + ObjectURLs ao fechar folha, desmontar, trocar perfil ou trocar ferramenta
  useEffect(() => {
    if (!isOpen) {
      abortActiveWork();
      revokeAllPreviewUrls();
      setPreviewSamples([]);
      setSleepResult(null);
    }
  }, [isOpen, abortActiveWork, revokeAllPreviewUrls]);

  useEffect(() => {
    return () => {
      abortActiveWork();
      revokeAllPreviewUrls();
    };
  }, [abortActiveWork, revokeAllPreviewUrls]);

  // Revoga ObjectURLs ao alternar perfil ou ferramenta do Xteink
  const handleSwitchDevice = useCallback(
    (nextDevice) => {
      hapticTap();
      abortActiveWork();
      revokeAllPreviewUrls();
      setPreviewSamples([]);
      setSleepResult(null);
      setActiveDevice(nextDevice);
    },
    [abortActiveWork, revokeAllPreviewUrls]
  );

  const handleSwitchXteinkTool = useCallback(
    (nextTool) => {
      hapticTap();
      revokeAllPreviewUrls();
      setSleepResult(null);
      setXteinkError('');
      setXteinkTool(nextTool);
    },
    [revokeAllPreviewUrls]
  );

  // Aplica preset do Kindle
  const handleSelectKindlePreset = useCallback(async (nextPreset) => {
    hapticTap();
    setKindlePreset(nextPreset);
    const { resolveMangaPreset } = await import('../lib/einkImagePipeline.js');
    const p = resolveMangaPreset(nextPreset);
    setReadingDirection(p.readingDirection);
    setSpreadMode(p.spreadMode);
    setCropMode(p.cropMode);
    setCropMarginPct(String(p.cropMarginPct));
    setAutoLevels(Boolean(p.autoLevels));
    setWhitenPaper(Boolean(p.whitenPaper));
    setDespeckle(Boolean(p.despeckle));
    setWebtoonSlice(Boolean(p.webtoonSlice));
    setMetaLanguage(p.readingDirection === 'rtl' ? 'ja' : 'pt-BR');
  }, []);

  // Gera prévia de até 3 amostras (início, meio, fim) com Antes | Depois
  const buildKindlePreviewSamples = useCallback(
    async (filesList) => {
      if (!filesList || filesList.length === 0) {
        revokeAllPreviewUrls();
        setPreviewSamples([]);
        return;
      }

      setPreviewLoading(true);
      setMangaError('');
      revokeAllPreviewUrls();
      const mySeq = previewSeqRef.current;

      try {
        const [{ decodeImageBytesToLuminance, encodeLuminanceToImage, processPageLuminancePipeline, detectContentBoundingBox }, converter] =
          await Promise.all([
            import('../lib/einkImagePipeline.js'),
            import('../lib/mangaEinkConverter.js'),
          ]);

        const first = filesList[0];
        const lower = String(first.name || '').toLowerCase();
        let rawEntries = [];
        let estimatedTotalPages = 0;

        if (filesList.every((f) => converter.isSupportedImageName(f.name))) {
          const sorted = converter.collectLooseImageFiles(filesList);
          estimatedTotalPages = sorted.length;
          const picks =
            sorted.length <= 3
              ? sorted.map((f, idx) => ({ file: f, idx }))
              : [
                  { file: sorted[0], idx: 0 },
                  { file: sorted[Math.floor(sorted.length / 2)], idx: Math.floor(sorted.length / 2) },
                  { file: sorted[sorted.length - 1], idx: sorted.length - 1 },
                ];
          for (const item of picks) {
            const u8 = new Uint8Array(await item.file.arrayBuffer());
            rawEntries.push({ bytes: u8, mimeType: item.file.type || 'image/jpeg', pageNum: item.idx + 1 });
          }
        } else if (lower.endsWith('.cbr')) {
          setMangaError(converter.buildCbrGuidanceMessage(first.name));
          setPreviewLoading(false);
          return;
        } else if (lower.endsWith('.cbz') || lower.endsWith('.zip')) {
          const extracted = await converter.extractImagesFromCbz(first, { fileName: first.name });
          if (!extracted.ok) {
            setMangaError(extracted.error);
            setPreviewLoading(false);
            return;
          }
          estimatedTotalPages = extracted.entries.length;
          const e = extracted.entries;
          const idxs =
            e.length <= 3
              ? e.map((_, i) => i)
              : [0, Math.floor(e.length / 2), e.length - 1];
          rawEntries = idxs.map((idx) => ({ ...e[idx], pageNum: idx + 1 }));
        } else if (lower.endsWith('.epub')) {
          const extracted = await converter.extractImagesFromEpub(first, { fileName: first.name });
          if (extracted.ok && extracted.entries.length > 0) {
            estimatedTotalPages = extracted.entries.length;
            const e = extracted.entries;
            const idxs =
              e.length <= 3
                ? e.map((_, i) => i)
                : [0, Math.floor(e.length / 2), e.length - 1];
            rawEntries = idxs.map((idx) => ({ ...e[idx], pageNum: idx + 1 }));
          }
        }

        const ramCheck = converter.estimateBrowserRamWarning({
          pageCount: estimatedTotalPages,
          isMobile: isLikelyMobileDevice(),
        });
        setMangaRamNotice(ramCheck.highRisk ? ramCheck.message : '');

        const builtSamples = [];
        for (let i = 0; i < rawEntries.length; i += 1) {
          if (previewSeqRef.current !== mySeq) return;
          const entry = rawEntries[i];
          const decoded = await decodeImageBytesToLuminance(entry.bytes, entry.mimeType);
          if (previewSeqRef.current !== mySeq) return;
          const cropBox = detectContentBoundingBox(decoded.luminance, decoded.width, decoded.height, {
            marginPct: Number(cropMarginPct) || 1,
          });
          const beforeEncoded = await encodeLuminanceToImage(decoded.luminance, decoded.width, decoded.height, {
            format: 'image/jpeg',
            quality: 0.78,
          });
          if (previewSeqRef.current !== mySeq) return;
          const pipe = processPageLuminancePipeline(decoded.luminance, decoded.width, decoded.height, {
            profileId: 'kindle-2024',
            presetId: kindlePreset,
            pageIndex: entry.pageNum - 1,
            cropEnabled,
            cropMode,
            cropMarginPct: Number(cropMarginPct) || 1,
            spreadMode,
            skipFirstPage,
            autoLevels,
            whitenPaper,
            despeckle,
            webtoonSlice,
          });
          const afterFrame = pipe.pages[0];
          const afterEncoded = await encodeLuminanceToImage(
            afterFrame.luminance,
            afterFrame.width,
            afterFrame.height,
            { format: 'image/jpeg', quality: 0.88 }
          );
          if (previewSeqRef.current !== mySeq) return;

          const beforeUrl = registerObjectUrl(beforeEncoded.blob);
          const afterUrl = registerObjectUrl(afterEncoded.blob);
          builtSamples.push({
            label: i === 0 ? 'Início' : i === 1 && rawEntries.length === 3 ? 'Meio' : 'Fim',
            pageNum: entry.pageNum,
            beforeUrl,
            afterUrl,
            cropBox,
            srcWidth: decoded.width,
            srcHeight: decoded.height,
            outWidth: afterFrame.width,
            outHeight: afterFrame.height,
            estimatedTotalBytes: (afterEncoded.bytes?.byteLength || 120 * 1024) * Math.max(1, estimatedTotalPages),
            totalPages: estimatedTotalPages,
          });
        }

        setPreviewSamples(builtSamples);
        setPreviewSampleIdx(0);
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setMangaError(err?.message || 'Não foi possível gerar a prévia deste arquivo.');
        }
      } finally {
        setPreviewLoading(false);
      }
    },
    [
      revokeAllPreviewUrls,
      registerObjectUrl,
      kindlePreset,
      cropEnabled,
      cropMode,
      cropMarginPct,
      spreadMode,
      skipFirstPage,
      autoLevels,
      whitenPaper,
      despeckle,
      webtoonSlice,
    ]
  );

  const handleMangaFilesSelected = useCallback(
    async (fileList) => {
      const files = Array.from(fileList || []);
      if (files.length === 0) return;
      hapticTap();
      setSelectedFiles(files);
      setConversionResult(null);
      setMangaError('');

      const converter = await import('../lib/mangaEinkConverter.js');
      const firstName = files[0].name || '';
      if (firstName.toLowerCase().endsWith('.cbr')) {
        setMangaError(converter.buildCbrGuidanceMessage(firstName));
        return;
      }

      if (!metaTitle) {
        setMetaTitle(converter.deriveChapterTitleFromFileName(firstName, 1));
      }
      const matches = converter.matchCatalogWorkForManga(catalogItems, firstName);
      setCatalogMatches(matches);
      buildKindlePreviewSamples(files);
    },
    [catalogItems, metaTitle, buildKindlePreviewSamples]
  );

  const handleFillFromCatalog = useCallback((match) => {
    if (!match) return;
    hapticSuccess();
    setMetaSeries(match.series || match.title || '');
    setMetaTitle(match.title || '');
    setMetaAuthor(match.author || '');
    setLinkToCatalogWorkId(String(match.workId || ''));
    setSelectedCatalogCoverUrl(match.coverUrl || '');
    showToast({ message: `Metadados preenchidos com "${match.title}".`, type: 'success' });
  }, [showToast]);

  const handleConvertManga = useCallback(async () => {
    if (selectedFiles.length === 0 || converting) return;
    hapticTap();
    setConverting(true);
    setMangaError('');
    setConversionResult(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const converter = await import('../lib/mangaEinkConverter.js');

      let customCoverBytes = null;
      if (coverMode === 'catalog' && selectedCatalogCoverUrl) {
        try {
          const studio = await import('../lib/xteinkBookStudio.js');
          const loaded = await studio.loadImageSourceBytes(selectedCatalogCoverUrl);
          if (loaded?.bytes) customCoverBytes = loaded.bytes;
        } catch {
          customCoverBytes = null;
        }
      }

      const opts = {
        presetId: kindlePreset,
        outputFormat,
        readingDirection,
        spreadMode,
        skipFirstPage,
        cropEnabled,
        cropMode,
        cropMarginPct: Number(cropMarginPct) || 1,
        autoLevels,
        whitenPaper,
        despeckle,
        webtoonSlice,
        removeBlankPages: anomalyAction === 'remove',
        removeDuplicatePages: anomalyAction === 'remove',
        splitLargeParts,
        mergeChapters,
        coverBytes: customCoverBytes,
        metadata: {
          series: metaSeries,
          volume: metaVolume,
          title: metaTitle,
          author: metaAuthor,
          language: metaLanguage,
        },
        signal: controller.signal,
        onProgress: (p) => setConvertProgress(p),
      };

      const allLooseImages = selectedFiles.every((f) => converter.isSupportedImageName(f.name));
      let outcome;

      if (allLooseImages) {
        outcome = await converter.convertMangaForKindle(
          { name: metaTitle || 'Pasta de imagens', files: selectedFiles },
          opts
        );
      } else if (selectedFiles.length > 1 && !mergeChapters) {
        const jobs = selectedFiles.map((file) => ({
          name: file.name,
          sources: { name: file.name, blob: file },
          metadata: {
            title: converter.deriveChapterTitleFromFileName(file.name, 1),
            series: metaSeries,
            author: metaAuthor,
          },
        }));
        const batch = await converter.convertMangaBatchQueue(jobs, {
          ...opts,
          zipName: metaSeries || metaTitle || 'manga-kindle-lote',
          includeReportTxt: true,
        });
        if (!batch.ok) {
          throw new Error(batch.error || 'Falha na conversão em lote.');
        }
        outcome = {
          ok: true,
          isBatchZip: true,
          outputs: [
            {
              fileName: batch.fileName,
              bytes: batch.bytes,
              blob: batch.blob,
              mimeType: 'application/zip',
              pageCount: batch.reports.reduce((acc, r) => acc + (r.outputPages || 0), 0),
            },
          ],
          primaryOutput: {
            fileName: batch.fileName,
            bytes: batch.bytes,
            blob: batch.blob,
            mimeType: 'application/zip',
          },
          report: {
            inputPages: batch.reports.reduce((acc, r) => acc + (r.inputPages || 0), 0),
            outputPages: batch.reports.reduce((acc, r) => acc + (r.outputPages || 0), 0),
            croppedPages: batch.reports.reduce((acc, r) => acc + (r.croppedPages || 0), 0),
            spreadsSplit: batch.reports.reduce((acc, r) => acc + (r.spreadsSplit || 0), 0),
            webtoonSlices: batch.reports.reduce((acc, r) => acc + (r.webtoonSlices || 0), 0),
            totalBytes: batch.bytes.byteLength,
            partsCount: batch.succeededCount,
            warnings: [],
          },
        };
      } else {
        const sources = selectedFiles.map((file) => ({ name: file.name, blob: file }));
        outcome = await converter.convertMangaForKindle(sources, opts);
      }

      if (!outcome.ok) {
        throw new Error(outcome.error || 'Falha ao converter mangá.');
      }

      setConversionResult(outcome);
      hapticSuccess();

      // Opcional: salvar cópia na Minha Biblioteca
      if (saveCopyToLibrary && outcome.primaryOutput && !outcome.isBatchZip) {
        const out = outcome.primaryOutput;
        const sha256 = await computeBinarySha256Hex(out.bytes);
        await saveImportedBookFile({
          fileName: out.fileName,
          title: metaTitle || metaSeries || out.fileName.replace(/\.[^.]+$/, ''),
          author: metaAuthor || 'Autor desconhecido',
          format: outputFormat,
          blob: out.blob || new Blob([out.bytes], { type: out.mimeType }),
          fileSize: out.bytes.byteLength,
          sha256,
          workId: linkToCatalogWorkId || null,
        });
        onLibraryChanged?.();
      }

      showToast({ message: 'Conversão para Kindle 2024 concluída.', type: 'success' });
    } catch (err) {
      if (err?.name === 'AbortError') {
        showToast({ message: 'Conversão cancelada.', type: 'info' });
      } else {
        hapticWarning();
        setMangaError(err?.message || 'Erro ao converter arquivo.');
      }
    } finally {
      abortRef.current = null;
      setConverting(false);
    }
  }, [
    selectedFiles,
    converting,
    coverMode,
    selectedCatalogCoverUrl,
    kindlePreset,
    outputFormat,
    readingDirection,
    spreadMode,
    skipFirstPage,
    cropEnabled,
    cropMode,
    cropMarginPct,
    autoLevels,
    whitenPaper,
    despeckle,
    webtoonSlice,
    anomalyAction,
    splitLargeParts,
    mergeChapters,
    metaSeries,
    metaVolume,
    metaTitle,
    metaAuthor,
    metaLanguage,
    saveCopyToLibrary,
    linkToCatalogWorkId,
    onLibraryChanged,
    showToast,
  ]);

  const handleDownloadMangaOutputs = useCallback(() => {
    if (!conversionResult?.outputs?.length) return;
    hapticSuccess();
    for (const out of conversionResult.outputs) {
      const blob = out.blob || new Blob([out.bytes], { type: out.mimeType });
      triggerFileDownload(blob, out.fileName);
    }
  }, [conversionResult]);

  const handleShareMangaToKindleApp = useCallback(async () => {
    const out = conversionResult?.primaryOutput;
    if (!out) return;
    const file = new File([out.bytes], out.fileName, { type: out.mimeType });
    if (canShareFile(file)) {
      try {
        await navigator.share({
          files: [file],
          title: metaTitle || out.fileName,
          text: 'Arquivo otimizado no OmniPrism para Kindle 2024',
        });
        hapticSuccess();
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    triggerFileDownload(out.blob || new Blob([out.bytes], { type: out.mimeType }), out.fileName);
    showToast({
      message: 'Compartilhamento direto indisponível neste navegador — arquivo baixado.',
      type: 'info',
    });
  }, [conversionResult, metaTitle, showToast]);

  // =========================================================================
  // Handlers — Xteink X4 Pro (Livros, Verificador, Tela de descanso, Cartão SD)
  // =========================================================================
  const handleOptimizeXteinkBook = useCallback(async () => {
    if (xteinkBusy) return;
    setXteinkBusy(true);
    setXteinkError('');
    setXteinkOptResult(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const studio = await import('../lib/xteinkBookStudio.js');
      let sourceBlob = xteinkPickedFile;
      let sourceName = xteinkPickedFile?.name || 'livro.epub';

      if (!sourceBlob && xteinkTargetBookId) {
        const record = await getBookFileById(xteinkTargetBookId);
        if (!record?.blob) throw new Error('Arquivo EPUB local não encontrado neste aparelho.');
        sourceBlob = record.blob;
        sourceName = record.fileName || `${record.title}.epub`;
      }
      if (!sourceBlob) {
        throw new Error('Escolha um livro EPUB da Biblioteca ou do aparelho.');
      }

      const res = await studio.optimizeBookForXteinkStudio(sourceBlob, {
        fileName: sourceName,
        removeEmbeddedFonts: xteinkRemoveFonts,
        fourToneImages: xteinkFourTone,
        fat32Safe: xteinkFat32Safe,
        signal: controller.signal,
        onProgress: (p) => setXteinkProgress(p),
      });
      if (!res.ok) throw new Error(res.error || 'Falha ao otimizar EPUB.');
      setXteinkOptResult(res);
      hapticSuccess();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setXteinkError(err?.message || 'Erro ao otimizar livro para Xteink.');
      }
    } finally {
      abortRef.current = null;
      setXteinkBusy(false);
    }
  }, [xteinkBusy, xteinkPickedFile, xteinkTargetBookId, xteinkRemoveFonts, xteinkFourTone, xteinkFat32Safe]);

  const handleVerifyXteinkEpub = useCallback(async (fileOverride = null) => {
    setXteinkBusy(true);
    setXteinkError('');
    setVerifyReport(null);
    try {
      const studio = await import('../lib/xteinkBookStudio.js');
      let input = fileOverride;
      if (!input && verifyBookId) {
        const record = await getBookFileById(verifyBookId);
        if (!record?.blob) throw new Error('Arquivo EPUB local indisponível.');
        input = record.blob;
      }
      if (!input) throw new Error('Selecione um EPUB para verificar.');
      const report = await studio.verifyEpubForXteink(input);
      setVerifyReport(report);
      hapticTap();
    } catch (err) {
      setXteinkError(err?.message || 'Não foi possível verificar este EPUB.');
    } finally {
      setXteinkBusy(false);
    }
  }, [verifyBookId]);

  const handleBuildSleepScreen = useCallback(async () => {
      setXteinkBusy(true);
      setXteinkError('');
      revokeAllPreviewUrls();
      setSleepResult(null);
      const mySeq = previewSeqRef.current;

    try {
      const studio = await import('../lib/xteinkBookStudio.js');
      const selectedBook = books.find((b) => b.id === sleepBookId) || null;
      let imageBytes = null;
      let imageMimeType = 'image/jpeg';
      let beforeUrl = '';

      if (sleepSource === 'device-image') {
        if (!sleepPickedImage) throw new Error('Escolha uma imagem do aparelho.');
        imageBytes = new Uint8Array(await sleepPickedImage.arrayBuffer());
        imageMimeType = sleepPickedImage.type || 'image/jpeg';
        beforeUrl = registerObjectUrl(sleepPickedImage);
      } else if (sleepSource === 'library-cover') {
        const coverSrc = selectedBook?.coverDataUrl || selectedBook?.coverUrl || '';
        if (!coverSrc) {
          throw new Error('O livro escolhido não possui capa local; escolha outro livro ou use Citação.');
        }
        const loaded = await studio.loadImageSourceBytes(coverSrc);
        if (!loaded?.bytes) {
          throw new Error('Não foi possível ler a capa deste livro.');
        }
        imageBytes = loaded.bytes;
        imageMimeType = loaded.mimeType || 'image/jpeg';
        beforeUrl = registerObjectUrl(loaded.blob || new Blob([loaded.bytes], { type: imageMimeType }));
      }

      const firstHighlight = selectedBook?.highlights?.[0]?.text || '';
      const built = await studio.buildSleepScreen({
        sourceType: sleepSource,
        imageBytes,
        imageMimeType,
        quoteText: sleepQuoteText || firstHighlight || selectedBook?.title || 'OmniPrism',
        bookTitle: selectedBook?.title || '',
        author: selectedBook?.author || '',
        style: sleepStyle,
        baseName: selectedBook?.title || 'tela-descanso',
      });

      const previewBlob = built.jpegBlob || built.bmpBlob;
      if (previewSeqRef.current !== mySeq) return;
      const afterUrl = registerObjectUrl(previewBlob);
      setSleepResult({ ...built, beforeUrl, afterUrl });
      hapticSuccess();
    } catch (err) {
      setXteinkError(err?.message || 'Falha ao gerar tela de descanso.');
    } finally {
      setXteinkBusy(false);
    }
  }, [
    books,
    sleepBookId,
    sleepSource,
    sleepPickedImage,
    sleepQuoteText,
    sleepStyle,
    revokeAllPreviewUrls,
    registerObjectUrl,
  ]);

  const handleExportSdCard = useCallback(async () => {
    if (xteinkBusy) return;
    setXteinkBusy(true);
    setXteinkError('');
    setSdResult(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const studio = await import('../lib/xteinkBookStudio.js');
      const filteredBooks =
        sdCollectionId === 'all'
          ? epubBooks
          : epubBooks.filter((b) => (b.collectionIds || []).includes(sdCollectionId));
      if (filteredBooks.length === 0) {
        throw new Error('Nenhum EPUB local encontrado nesta coleção.');
      }

      const entries = [];
      for (const b of filteredBooks) {
        const rec = await getBookFileById(b.id);
        if (rec?.blob) {
          entries.push({
            title: b.title,
            author: b.author,
            series: b.series || '',
            fileName: b.fileName || `${b.title}.epub`,
            blob: rec.blob,
          });
        }
      }

      const colObj = collections.find((c) => c.id === sdCollectionId);
      const res = await studio.exportCollectionForXteinkSd(entries, {
        collectionName: colObj?.name || 'biblioteca-xteink',
        optimizeBooks: sdOptimizeBeforeZip,
        removeEmbeddedFonts: xteinkRemoveFonts,
        fourToneImages: xteinkFourTone,
        fat32Safe: xteinkFat32Safe,
        includeIndexTxt: xteinkIncludeIndex,
        signal: controller.signal,
        onProgress: (p) => setXteinkProgress(p),
      });
      if (!res.ok) throw new Error(res.error || 'Falha ao montar pacote para o cartão SD.');
      setSdResult(res);
      hapticSuccess();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setXteinkError(err?.message || 'Erro ao exportar coleção para o cartão SD.');
      }
    } finally {
      abortRef.current = null;
      setXteinkBusy(false);
    }
  }, [
    xteinkBusy,
    sdCollectionId,
    epubBooks,
    collections,
    sdOptimizeBeforeZip,
    xteinkRemoveFonts,
    xteinkFourTone,
    xteinkFat32Safe,
    xteinkIncludeIndex,
  ]);

  const activeSample = previewSamples[previewSampleIdx] || previewSamples[0] || null;

  const handleSimulatorTap = useCallback(
    (side) => {
      if (previewSamples.length <= 1) return;
      hapticTap();
      const advance = readingDirection === 'rtl' ? side === 'left' : side === 'right';
      setPreviewSampleIdx((prev) =>
        advance
          ? Math.min(previewSamples.length - 1, prev + 1)
          : Math.max(0, prev - 1)
      );
    },
    [previewSamples.length, readingDirection]
  );

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={() => {
        abortActiveWork();
        revokeAllPreviewUrls();
        onClose?.();
      }}
      title="Estúdio E-ink"
      cancelLabel="Fechar"
    >
      <div className="space-y-4" data-testid="eink-studio-sheet" data-prefs-key={EINK_STUDIO_PREFS_STORAGE_KEY}>
        {/* Alternador principal de aparelho */}
        <div className="space-y-1.5">
          <NativeSegmentedControl
            ariaLabel="Escolher aparelho E-ink"
            options={DEVICE_TABS}
            value={activeDevice}
            onChange={handleSwitchDevice}
          />
          <p className="text-center text-[11px] text-subtle tabular-nums">
            {activeDevice === 'kindle-2024'
              ? 'Kindle Basic 2024 · 6" · 300 PPI · 1072 × 1448 · Mangá, HQ e Livros'
              : 'Xteink X4 Pro · 4,3" · 219 PPI · 480 × 800 · Livros EPUB e Tela de descanso'}
          </p>
        </div>

        {/* ================================================================= */}
        {/* PAINEL KINDLE 2024                                                */}
        {/* ================================================================= */}
        {activeDevice === 'kindle-2024' && (
          <div className="space-y-4" data-testid="eink-studio-kindle-manga">
            {/* Cartão principal: 1 escolha de preset + seleção de arquivo + 1 botão principal */}
            <div className="space-y-3 rounded-[14px] border border-line bg-card p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Converter Mangá &amp; HQ</h3>
                  <p className="text-[11px] text-subtle">
                    CBZ, PDF, EPUB ou imagens → EPUB 3 RTL (1072 × 1448 · 16 tons)
                  </p>
                </div>
              </div>

              <NativeSegmentedControl
                ariaLabel="Preset de processamento de mangá"
                options={KINDLE_PRESET_OPTIONS}
                value={kindlePreset}
                onChange={handleSelectKindlePreset}
              />

              <input
                ref={mangaFileInputRef}
                type="file"
                multiple
                accept=".cbz,.zip,.pdf,.epub,.cbr,image/*"
                className="hidden"
                onChange={(e) => handleMangaFilesSelected(e.target.files)}
              />
              <input
                ref={mangaFolderInputRef}
                type="file"
                multiple
                webkitdirectory=""
                className="hidden"
                onChange={(e) => handleMangaFilesSelected(e.target.files)}
              />

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => mangaFileInputRef.current?.click()}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-xs font-medium text-ink transition hover:border-accent"
                  data-testid="kindle-manga-pick-files-btn"
                >
                  <Upload className="h-4 w-4 shrink-0" />
                  <span>
                    {selectedFiles.length === 0
                      ? 'Escolher CBZ / PDF / Imagens'
                      : `${selectedFiles.length} arquivo(s) selecionado(s)`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => mangaFolderInputRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface px-3 text-xs font-medium text-subtle transition hover:border-accent hover:text-ink"
                  aria-label="Escolher pasta de imagens"
                >
                  <FolderArchive className="h-4 w-4 shrink-0" />
                  <span>Pasta</span>
                </button>
              </div>

              {mangaRamNotice && (
                <div className="flex items-start gap-2 rounded-[10px] border border-line bg-surface p-2.5 text-[11px] text-subtle">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>{mangaRamNotice}</span>
                </div>
              )}

              {mangaError && (
                <div
                  className="flex items-start gap-2 rounded-[10px] border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-ink"
                  role="alert"
                  data-testid="kindle-manga-error"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                  <span>{mangaError}</span>
                </div>
              )}

              {/* Prévia Antes | Depois + 3 amostras + simulador RTL */}
              {(previewLoading || activeSample) && (
                <div
                  className="space-y-2.5 rounded-[12px] border border-line bg-surface p-3"
                  data-testid="eink-studio-preview-card"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">
                      Prévia · 1072 × 1448 · 16 tons
                    </span>
                    {activeSample && (
                      <span className="text-[11px] text-subtle tabular-nums">
                        Est. {formatMbLabel(activeSample.estimatedTotalBytes)}
                      </span>
                    )}
                  </div>

                  <NativeSegmentedControl
                    ariaLabel="Comparar antes e depois"
                    options={PREVIEW_MODE_OPTIONS}
                    value={previewMode}
                    onChange={(v) => {
                      hapticTap();
                      setPreviewMode(v);
                    }}
                  />

                  {previewSamples.length > 1 && (
                    <NativeSegmentedControl
                      ariaLabel="Escolher amostra da prévia"
                      options={SAMPLE_LABEL_OPTIONS.slice(0, previewSamples.length)}
                      value={String(previewSampleIdx)}
                      onChange={(v) => {
                        hapticTap();
                        setPreviewSampleIdx(Number(v) || 0);
                      }}
                    />
                  )}

                  {activeSample && (
                    <div className="relative mx-auto w-full max-w-[210px] overflow-hidden rounded-[8px] border border-line bg-canvas">
                      <img
                        src={previewMode === 'before' ? activeSample.beforeUrl : activeSample.afterUrl}
                        alt={`Prévia ${previewMode === 'before' ? 'original' : 'processada'} da página ${activeSample.pageNum}`}
                        className="block w-full object-contain"
                        loading="lazy"
                        decoding="async"
                      />
                      {previewMode === 'before' && activeSample.cropBox?.cropped && (
                        <div
                          className="pointer-events-none absolute border-2 border-accent"
                          style={{
                            left: `${(activeSample.cropBox.x / activeSample.srcWidth) * 100}%`,
                            top: `${(activeSample.cropBox.y / activeSample.srcHeight) * 100}%`,
                            width: `${(activeSample.cropBox.width / activeSample.srcWidth) * 100}%`,
                            height: `${(activeSample.cropBox.height / activeSample.srcHeight) * 100}%`,
                          }}
                        />
                      )}
                    </div>
                  )}

                  {activeSample && (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-subtle tabular-nums">
                      <span>
                        Pág. {activeSample.pageNum}/{activeSample.totalPages || 1} ·{' '}
                        {activeSample.cropBox?.reason || 'sem corte'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSimulatorOpen((v) => !v)}
                        className="inline-flex min-h-[44px] items-center gap-1 font-medium text-accent"
                        data-testid="kindle-simulator-toggle"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>{simulatorOpen ? 'Fechar simulador' : 'Simular Kindle'}</span>
                      </button>
                    </div>
                  )}

                  {simulatorOpen && activeSample && (
                    <div
                      className="space-y-2 rounded-[14px] border-2 border-line bg-canvas p-3"
                      data-testid="kindle-reader-simulator"
                    >
                      <div className="flex items-center justify-between text-[11px] text-subtle">
                        <span>Moldura Kindle 6&quot; ({readingDirection.toUpperCase()})</span>
                        <span className="tabular-nums">
                          Amostra {previewSampleIdx + 1}/{previewSamples.length}
                        </span>
                      </div>
                      <div className="relative mx-auto max-w-[220px] overflow-hidden rounded-[6px] border border-line">
                        <img
                          src={activeSample.afterUrl}
                          alt="Simulador de leitura Kindle"
                          className="block w-full object-contain"
                        />
                        <div className="absolute inset-0 grid grid-cols-2">
                          <button
                            type="button"
                            onClick={() => handleSimulatorTap('left')}
                            aria-label={readingDirection === 'rtl' ? 'Próxima página (RTL)' : 'Página anterior'}
                            className="flex min-h-[44px] items-center justify-start pl-1 text-subtle/60 hover:bg-black/5"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSimulatorTap('right')}
                            aria-label={readingDirection === 'rtl' ? 'Página anterior (RTL)' : 'Próxima página'}
                            className="flex min-h-[44px] items-center justify-end pr-1 text-subtle/60 hover:bg-black/5"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Progresso e botão Cancelar sempre visível durante a fila */}
              {converting && (
                <div className="space-y-2 rounded-[10px] border border-line bg-surface p-3">
                  <div className="flex items-center justify-between text-xs text-ink tabular-nums">
                    <span className="truncate">{convertProgress?.stage || 'Processando...'}</span>
                    <span>{convertProgress?.percent ?? 0}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full bg-accent transition-all"
                      style={{ width: `${Math.min(100, convertProgress?.percent ?? 0)}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={abortActiveWork}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-line bg-card text-xs font-semibold text-ink"
                    data-testid="eink-studio-cancel-btn"
                  >
                    <X className="h-4 w-4" />
                    <span>Cancelar conversão</span>
                  </button>
                </div>
              )}

              {/* 1 botão principal */}
              <button
                type="button"
                disabled={selectedFiles.length === 0 || converting}
                onClick={handleConvertManga}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent px-4 text-sm font-semibold text-accent-ink transition disabled:opacity-45"
                data-testid="kindle-manga-convert-btn"
              >
                <Layers className="h-4 w-4" />
                <span>{converting ? 'Convertendo...' : 'Converter para Kindle 2024'}</span>
              </button>
            </div>

            {/* Resultado final + ações + cartão curto "Como enviar" */}
            {conversionResult && (
              <div
                className="space-y-3 rounded-[14px] border border-accent/40 bg-card p-3.5"
                data-testid="kindle-manga-result-card"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                  <CheckCircle2 className="h-4 w-4 text-accent" />
                  <span>Pronto para o Kindle 2024</span>
                </div>
                <p className="text-[11px] text-subtle tabular-nums">
                  {conversionResult.report.inputPages} → {conversionResult.report.outputPages} págs ·{' '}
                  {conversionResult.report.croppedPages} recortes ·{' '}
                  {conversionResult.report.spreadsSplit} spreads ·{' '}
                  {formatMbLabel(conversionResult.report.totalBytes)}
                </p>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleDownloadMangaOutputs}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] bg-accent px-3 text-xs font-semibold text-accent-ink"
                    data-testid="kindle-manga-download-btn"
                  >
                    <Download className="h-4 w-4" />
                    <span>Baixar arquivo pronto</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleShareMangaToKindleApp}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-xs font-semibold text-ink"
                    data-testid="kindle-manga-share-btn"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>Compartilhar para App Kindle</span>
                  </button>
                </div>

                <a
                  href={SEND_TO_KINDLE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface px-3 text-xs font-medium text-accent"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Abrir Send to Kindle (Amazon)</span>
                </a>

                <div className="space-y-1 rounded-[10px] border border-line bg-surface p-2.5 text-[11px] text-subtle">
                  <span className="block font-semibold text-ink">Como enviar (3 passos)</span>
                  <p>1. Baixe ou compartilhe o arquivo gerado acima.</p>
                  <p>2. Envie pelo Send to Kindle (não copie EPUB direto por cabo USB).</p>
                  <p>3. Se o EPUB RTL não ficar perfeito no aparelho, converta novamente em PDF reserva.</p>
                </div>
              </div>
            )}

            {/* Mais opções (recolhido por padrão) */}
            <div className="rounded-[14px] border border-line bg-card">
              <button
                type="button"
                aria-expanded={kindleMoreOpen}
                onClick={() => {
                  hapticTap();
                  setKindleMoreOpen((v) => !v);
                }}
                className="flex min-h-[44px] w-full items-center justify-between px-3.5 text-xs font-semibold text-ink"
                data-testid="kindle-manga-more-options-toggle"
              >
                <span className="inline-flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-subtle" />
                  <span>Mais opções</span>
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-subtle transition-transform ${kindleMoreOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {kindleMoreOpen && (
                <div className="space-y-3 border-t border-line p-3.5" data-testid="kindle-manga-more-options">
                  <NativeGroupedList header="Formato & Direção">
                    <div className="space-y-2 p-3">
                      <span className="block text-[11px] font-medium text-subtle">Formato de saída</span>
                      <NativeSegmentedControl
                        ariaLabel="Formato de saída"
                        options={KINDLE_FORMAT_OPTIONS}
                        value={outputFormat}
                        onChange={setOutputFormat}
                      />
                      <span className="block pt-1 text-[11px] font-medium text-subtle">Direção de leitura</span>
                      <NativeSegmentedControl
                        ariaLabel="Direção de leitura"
                        options={KINDLE_DIRECTION_OPTIONS}
                        value={readingDirection}
                        onChange={setReadingDirection}
                      />
                    </div>
                  </NativeGroupedList>

                  <NativeGroupedList header="Bordas & Páginas duplas">
                    <div className="space-y-2.5 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-ink">Remover bordas (máx. 8%/lado)</span>
                        <button
                          type="button"
                          onClick={() => setCropEnabled((v) => !v)}
                          className="min-h-[44px] rounded-[8px] border border-line px-3 text-xs font-medium text-ink"
                        >
                          {cropEnabled ? 'Ligado' : 'Desligado'}
                        </button>
                      </div>
                      {cropEnabled && (
                        <>
                          <NativeSegmentedControl
                            ariaLabel="Modo de consistência de recorte"
                            options={CROP_MODE_OPTIONS}
                            value={cropMode}
                            onChange={setCropMode}
                          />
                          <NativeSegmentedControl
                            ariaLabel="Margem de respiro"
                            options={CROP_MARGIN_OPTIONS}
                            value={cropMarginPct}
                            onChange={setCropMarginPct}
                          />
                        </>
                      )}

                      <span className="block pt-1 text-[11px] font-medium text-subtle">Páginas duplas (spreads)</span>
                      <NativeSegmentedControl
                        ariaLabel="Tratamento de páginas duplas"
                        options={KINDLE_SPREAD_OPTIONS}
                        value={spreadMode}
                        onChange={setSpreadMode}
                      />

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-ink">Pular capa (1ª página)</span>
                        <button
                          type="button"
                          onClick={() => setSkipFirstPage((v) => !v)}
                          className="min-h-[44px] rounded-[8px] border border-line px-3 text-xs font-medium text-ink"
                        >
                          {skipFirstPage ? 'Sim' : 'Não'}
                        </button>
                      </div>
                    </div>
                  </NativeGroupedList>

                  <NativeGroupedList header="Limpeza, Webtoon & Partes">
                    <div className="space-y-2 p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-ink">Auto-níveis (0,5% nas pontas)</span>
                        <button
                          type="button"
                          onClick={() => setAutoLevels((v) => !v)}
                          className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                        >
                          {autoLevels ? 'Ligado' : 'Desligado'}
                        </button>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-ink">Clarear papel amarelado</span>
                        <button
                          type="button"
                          onClick={() => setWhitenPaper((v) => !v)}
                          className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                        >
                          {whitenPaper ? 'Ligado' : 'Desligado'}
                        </button>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-ink">Cortar tira vertical (Webtoon)</span>
                        <button
                          type="button"
                          onClick={() => setWebtoonSlice((v) => !v)}
                          className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                        >
                          {webtoonSlice ? 'Ligado' : 'Desligado'}
                        </button>
                      </div>
                      <div className="space-y-1 pt-1">
                        <span className="block text-[11px] text-subtle">Páginas em branco / duplicadas</span>
                        <NativeSegmentedControl
                          ariaLabel="Ação para páginas em branco ou duplicadas"
                          options={ANOMALY_MODE_OPTIONS}
                          value={anomalyAction}
                          onChange={setAnomalyAction}
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-ink">Dividir em partes acima de 190 MB</span>
                        <button
                          type="button"
                          onClick={() => setSplitLargeParts((v) => !v)}
                          className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                        >
                          {splitLargeParts ? 'Ligado' : 'Desligado'}
                        </button>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-ink">Juntar capítulos em 1 volume</span>
                        <button
                          type="button"
                          onClick={() => setMergeChapters((v) => !v)}
                          className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                        >
                          {mergeChapters ? 'Sim' : 'Não'}
                        </button>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-ink">Salvar cópia na Minha Biblioteca</span>
                        <button
                          type="button"
                          onClick={() => setSaveCopyToLibrary((v) => !v)}
                          className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                        >
                          {saveCopyToLibrary ? 'Sim' : 'Não'}
                        </button>
                      </div>
                    </div>
                  </NativeGroupedList>

                  <NativeGroupedList header="Metadados & Capa">
                    <div className="space-y-2 p-3">
                      <input
                        type="text"
                        value={metaSeries}
                        onChange={(e) => setMetaSeries(e.target.value)}
                        placeholder="Série (ex.: Vagabond)"
                        className="min-h-[44px] w-full rounded-[8px] border border-line bg-surface px-3 text-xs text-ink"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={metaVolume}
                          onChange={(e) => setMetaVolume(e.target.value)}
                          placeholder="Volume (ex.: 01)"
                          className="min-h-[44px] rounded-[8px] border border-line bg-surface px-3 text-xs text-ink"
                        />
                        <input
                          type="text"
                          value={metaAuthor}
                          onChange={(e) => setMetaAuthor(e.target.value)}
                          placeholder="Autor"
                          className="min-h-[44px] rounded-[8px] border border-line bg-surface px-3 text-xs text-ink"
                        />
                      </div>
                      <input
                        type="text"
                        value={metaTitle}
                        onChange={(e) => setMetaTitle(e.target.value)}
                        placeholder="Título do arquivo"
                        className="min-h-[44px] w-full rounded-[8px] border border-line bg-surface px-3 text-xs text-ink"
                      />

                      <NativeSegmentedControl
                        ariaLabel="Origem da capa"
                        options={COVER_MODE_OPTIONS}
                        value={coverMode}
                        onChange={setCoverMode}
                      />

                      {catalogMatches.length > 0 && (
                        <div className="space-y-1 pt-1">
                          <span className="flex items-center gap-1 text-[11px] font-medium text-subtle">
                            <Search className="h-3.5 w-3.5" />
                            <span>Preencher pelo catálogo</span>
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {catalogMatches.slice(0, 4).map((m) => (
                              <button
                                key={m.workId}
                                type="button"
                                onClick={() => handleFillFromCatalog(m)}
                                className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] border border-line bg-surface px-2.5 text-xs text-ink hover:border-accent"
                              >
                                <Check className="h-3.5 w-3.5 text-accent" />
                                <span>{m.title}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </NativeGroupedList>
                </div>
              )}
            </div>

            {/* Reutilização da Central Kindle (Etapa 10A) sem duplicar */}
            {typeof onOpenKindleBookPrep === 'function' && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onClose?.();
                  onOpenKindleBookPrep();
                }}
                className="flex min-h-[44px] w-full items-center justify-between rounded-[12px] border border-line bg-card px-3.5 text-left text-xs font-medium text-ink transition hover:border-accent"
                data-testid="kindle-open-book-prep-btn"
              >
                <span className="inline-flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-accent" />
                  <span>Preparar livro (EPUB) para Send to Kindle</span>
                </span>
                <ChevronRight className="h-4 w-4 text-subtle" />
              </button>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* PAINEL XTEINK X4 PRO (SOMENTE LIVROS & TELA DE DESCANSO)          */}
        {/* Nenhuma opção de mangá/HQ aparece aqui                            */}
        {/* ================================================================= */}
        {activeDevice === 'xteink-x4-pro' && (
          <div className="space-y-4" data-testid="eink-studio-xteink-panel">
            <NativeSegmentedControl
              ariaLabel="Ferramentas do Xteink X4 Pro"
              options={XTEINK_TOOL_OPTIONS}
              value={xteinkTool}
              onChange={handleSwitchXteinkTool}
            />

            {xteinkError && (
              <div
                className="flex items-start gap-2 rounded-[10px] border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-ink"
                role="alert"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                <span>{xteinkError}</span>
              </div>
            )}

            {/* 1. Otimizar Livro (EPUB) */}
            {xteinkTool === 'optimize' && (
              <div className="space-y-3 rounded-[14px] border border-line bg-card p-3.5" data-testid="xteink-tool-optimize">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Otimizar Livro (EPUB)</h3>
                  <p className="text-[11px] text-subtle">
                    Imagens até 480 px (JPEG baseline), limpa CSS/fontes pesadas e garante TOC NCX+NAV.
                  </p>
                </div>

                {epubBooks.length > 0 && (
                  <select
                    aria-label="Escolher livro EPUB da Biblioteca"
                    value={xteinkTargetBookId}
                    onChange={(e) => {
                      setXteinkTargetBookId(e.target.value);
                      setXteinkPickedFile(null);
                    }}
                    className="min-h-[44px] w-full rounded-[10px] border border-line bg-surface px-3 text-xs text-ink"
                  >
                    {epubBooks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))}
                  </select>
                )}

                <input
                  ref={xteinkDeviceEpubInputRef}
                  type="file"
                  accept=".epub"
                  className="hidden"
                  onChange={(e) => setXteinkPickedFile(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  onClick={() => xteinkDeviceEpubInputRef.current?.click()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-xs font-medium text-ink"
                >
                  <Upload className="h-4 w-4" />
                  <span>{xteinkPickedFile ? xteinkPickedFile.name : 'Ou escolher EPUB do aparelho'}</span>
                </button>

                <button
                  type="button"
                  aria-expanded={xteinkMoreOpen}
                  onClick={() => setXteinkMoreOpen((v) => !v)}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-[10px] border border-line px-3 text-xs font-medium text-subtle"
                >
                  <span>Mais opções</span>
                  <ChevronDown className={`h-4 w-4 transition-transform ${xteinkMoreOpen ? 'rotate-180' : ''}`} />
                </button>
                {xteinkMoreOpen && (
                  <div className="space-y-2 rounded-[10px] border border-line bg-surface p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-ink">Imagens em 4 tons</span>
                      <button
                        type="button"
                        onClick={() => setXteinkFourTone((v) => !v)}
                        className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                      >
                        {xteinkFourTone ? 'Ligado' : 'Desligado'}
                      </button>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-ink">Remover fontes embutidas</span>
                      <button
                        type="button"
                        onClick={() => setXteinkRemoveFonts((v) => !v)}
                        className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                      >
                        {xteinkRemoveFonts ? 'Ligado' : 'Desligado'}
                      </button>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-ink">Nome seguro FAT32 (cartão SD)</span>
                      <button
                        type="button"
                        onClick={() => setXteinkFat32Safe((v) => !v)}
                        className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                      >
                        {xteinkFat32Safe ? 'Ligado' : 'Desligado'}
                      </button>
                    </div>
                  </div>
                )}

                {xteinkBusy && (
                  <button
                    type="button"
                    onClick={abortActiveWork}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface text-xs font-semibold text-ink"
                    data-testid="eink-studio-cancel-btn"
                  >
                    <X className="h-4 w-4" />
                    <span>Cancelar ({xteinkProgress?.pct ?? xteinkProgress?.percent ?? 0}%)</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={xteinkBusy || (!xteinkPickedFile && !xteinkTargetBookId)}
                  onClick={handleOptimizeXteinkBook}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-45"
                  data-testid="xteink-optimize-run-btn"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  <span>{xteinkBusy ? 'Otimizando...' : 'Otimizar para Xteink'}</span>
                </button>

                {xteinkOptResult && (
                  <div className="space-y-2 rounded-[10px] border border-accent/40 bg-surface p-3 text-xs">
                    <p className="font-semibold text-ink tabular-nums">
                      {formatMbLabel(xteinkOptResult.report.originalBytes)} →{' '}
                      {formatMbLabel(xteinkOptResult.report.optimizedBytes)} (-
                      {xteinkOptResult.report.savedPct}%)
                    </p>
                    <p className="text-[11px] text-subtle tabular-nums">
                      {xteinkOptResult.report.processedImagesCount} imagens reprocessadas ·{' '}
                      {xteinkOptResult.report.removedFontsCount} fontes removidas
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(
                          xteinkOptResult.blob || new Blob([xteinkOptResult.bytes], { type: 'application/epub+zip' }),
                          xteinkOptResult.fileName
                        )
                      }
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent px-3 font-semibold text-accent-ink"
                    >
                      <Download className="h-4 w-4" />
                      <span>Baixar EPUB otimizado</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 2. Verificar EPUB */}
            {xteinkTool === 'verify' && (
              <div className="space-y-3 rounded-[14px] border border-line bg-card p-3.5" data-testid="xteink-tool-verify">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Verificar EPUB</h3>
                  <p className="text-[11px] text-subtle">{XTEINK_EPUB_CHECKER_DISCLAIMER}</p>
                </div>

                {epubBooks.length > 0 && (
                  <select
                    aria-label="Selecionar EPUB para verificar"
                    value={verifyBookId}
                    onChange={(e) => setVerifyBookId(e.target.value)}
                    className="min-h-[44px] w-full rounded-[10px] border border-line bg-surface px-3 text-xs text-ink"
                  >
                    {epubBooks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))}
                  </select>
                )}

                <input
                  ref={xteinkVerifyInputRef}
                  type="file"
                  accept=".epub"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleVerifyXteinkEpub(f);
                  }}
                />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={xteinkBusy || !verifyBookId}
                    onClick={() => handleVerifyXteinkEpub(null)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] bg-accent px-3 text-xs font-semibold text-accent-ink disabled:opacity-45"
                  >
                    <FileCheck2 className="h-4 w-4" />
                    <span>Verificar livro</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => xteinkVerifyInputRef.current?.click()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] border border-line bg-surface px-3 text-xs font-medium text-ink"
                  >
                    <Upload className="h-4 w-4" />
                    <span>EPUB do aparelho</span>
                  </button>
                </div>

                {verifyReport && (
                  <div className="space-y-2 rounded-[10px] border border-line bg-surface p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-ink">Resultado: {verifyReport.statusLabel}</span>
                      <span className="text-[11px] text-subtle tabular-nums">{verifyReport.stats.totalMb} MB</span>
                    </div>
                    {verifyReport.issues.length === 0 ? (
                      <p className="text-[11px] text-subtle">
                        Spine coerente, TOC NAV+NCX, capa e imagens compatíveis com o Xteink X4 Pro.
                      </p>
                    ) : (
                      <ul className="space-y-1 text-[11px] text-subtle">
                        {verifyReport.issues.map((iss, idx) => (
                          <li key={idx}>• {iss.message}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 3. Tela de descanso (480 × 800 · 4 tons) */}
            {xteinkTool === 'sleep' && (
              <div className="space-y-3 rounded-[14px] border border-line bg-card p-3.5" data-testid="xteink-tool-sleep">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Tela de descanso (480 × 800 · 4 tons)</h3>
                  <p className="text-[11px] text-subtle">{XTEINK_SLEEP_SCREEN_NOTE}</p>
                </div>

                <NativeSegmentedControl
                  ariaLabel="Origem da tela de descanso"
                  options={SLEEP_SOURCE_OPTIONS}
                  value={sleepSource}
                  onChange={setSleepSource}
                />

                <NativeSegmentedControl
                  ariaLabel="Estilo em 4 tons"
                  options={SLEEP_STYLE_SEGMENT_OPTIONS}
                  value={sleepStyle}
                  onChange={setSleepStyle}
                />

                {(sleepSource === 'library-cover' || sleepSource === 'quote-card') && books.length > 0 && (
                  <select
                    aria-label="Escolher livro da Biblioteca"
                    value={sleepBookId}
                    onChange={(e) => setSleepBookId(e.target.value)}
                    className="min-h-[44px] w-full rounded-[10px] border border-line bg-surface px-3 text-xs text-ink"
                  >
                    {books.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))}
                  </select>
                )}

                {sleepSource === 'device-image' && (
                  <>
                    <input
                      ref={sleepImageInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => setSleepPickedImage(e.target.files?.[0] || null)}
                    />
                    <button
                      type="button"
                      onClick={() => sleepImageInputRef.current?.click()}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-xs font-medium text-ink"
                    >
                      <ImageIcon className="h-4 w-4" />
                      <span>{sleepPickedImage ? sleepPickedImage.name : 'Escolher imagem'}</span>
                    </button>
                  </>
                )}

                {sleepSource === 'quote-card' && (
                  <textarea
                    rows={3}
                    value={sleepQuoteText}
                    onChange={(e) => setSleepQuoteText(e.target.value)}
                    placeholder="Cole ou escreva a citação (opcional: usa 1º destaque do livro)"
                    className="w-full rounded-[10px] border border-line bg-surface p-2.5 text-xs text-ink"
                  />
                )}

                <button
                  type="button"
                  disabled={xteinkBusy}
                  onClick={handleBuildSleepScreen}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-45"
                  data-testid="xteink-sleep-generate-btn"
                >
                  <ImageIcon className="h-4 w-4" />
                  <span>{xteinkBusy ? 'Gerando...' : 'Gerar tela de descanso'}</span>
                </button>

                {sleepResult && (
                  <div className="space-y-2.5 rounded-[12px] border border-line bg-surface p-3">
                    {sleepResult.beforeUrl && (
                      <NativeSegmentedControl
                        ariaLabel="Comparar tela de descanso antes e depois"
                        options={PREVIEW_MODE_OPTIONS}
                        value={sleepPreviewMode}
                        onChange={setSleepPreviewMode}
                      />
                    )}
                    <div className="mx-auto w-full max-w-[180px] overflow-hidden rounded-[8px] border border-line bg-canvas">
                      <img
                        src={
                          sleepPreviewMode === 'before' && sleepResult.beforeUrl
                            ? sleepResult.beforeUrl
                            : sleepResult.afterUrl
                        }
                        alt="Prévia da tela de descanso 480×800"
                        className="block w-full object-contain"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {sleepResult.jpegBlob && (
                        <button
                          type="button"
                          onClick={() => triggerFileDownload(sleepResult.jpegBlob, sleepResult.jpegFileName)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] bg-accent px-3 text-xs font-semibold text-accent-ink"
                        >
                          <Download className="h-4 w-4" />
                          <span>Baixar JPG</span>
                        </button>
                      )}
                      {sleepResult.bmpBlob && (
                        <button
                          type="button"
                          onClick={() => triggerFileDownload(sleepResult.bmpBlob, sleepResult.bmpFileName)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] border border-line bg-card px-3 text-xs font-semibold text-ink"
                        >
                          <Download className="h-4 w-4" />
                          <span>Baixar BMP</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 4. Exportar para o cartão SD */}
            {xteinkTool === 'sdcard' && (
              <div className="space-y-3 rounded-[14px] border border-line bg-card p-3.5" data-testid="xteink-tool-sdcard">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Exportar para o cartão SD</h3>
                  <p className="text-[11px] text-subtle">
                    Gera .zip com pastas Autor/Série/ e nomes FAT32 prontos para extrair na raiz do cartão.
                  </p>
                </div>

                <select
                  aria-label="Escolher coleção para exportar ao cartão SD"
                  value={sdCollectionId}
                  onChange={(e) => setSdCollectionId(e.target.value)}
                  className="min-h-[44px] w-full rounded-[10px] border border-line bg-surface px-3 text-xs text-ink"
                >
                  <option value="all">Todos os EPUBs locais ({epubBooks.length})</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>

                <div className="space-y-2 rounded-[10px] border border-line bg-surface p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-ink">Otimizar EPUBs ao exportar</span>
                    <button
                      type="button"
                      onClick={() => setSdOptimizeBeforeZip((v) => !v)}
                      className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                    >
                      {sdOptimizeBeforeZip ? 'Sim' : 'Não'}
                    </button>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-ink">Incluir índice .txt no pacote</span>
                    <button
                      type="button"
                      onClick={() => setXteinkIncludeIndex((v) => !v)}
                      className="min-h-[44px] rounded-[8px] border border-line px-3 font-medium text-ink"
                    >
                      {xteinkIncludeIndex ? 'Sim' : 'Não'}
                    </button>
                  </div>
                </div>

                {xteinkBusy && (
                  <button
                    type="button"
                    onClick={abortActiveWork}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface text-xs font-semibold text-ink"
                    data-testid="eink-studio-cancel-btn"
                  >
                    <X className="h-4 w-4" />
                    <span>Cancelar ({xteinkProgress?.percent ?? 0}%)</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={xteinkBusy || epubBooks.length === 0}
                  onClick={handleExportSdCard}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-45"
                  data-testid="xteink-sdcard-export-btn"
                >
                  <HardDrive className="h-4 w-4" />
                  <span>{xteinkBusy ? 'Montando .zip...' : 'Exportar .zip para Cartão SD'}</span>
                </button>

                {sdResult && (
                  <div className="space-y-2 rounded-[10px] border border-accent/40 bg-surface p-3 text-xs">
                    <p className="font-semibold text-ink tabular-nums">
                      {sdResult.exportedEntries.length} livro(s) prontos ·{' '}
                      {formatMbLabel(sdResult.totalFinalBytes)}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(
                          sdResult.blob || new Blob([sdResult.bytes], { type: 'application/zip' }),
                          sdResult.fileName
                        )
                      }
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent px-3 font-semibold text-accent-ink"
                    >
                      <FileText className="h-4 w-4" />
                      <span>Baixar {sdResult.fileName}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </NativeSheet>
  );
}
