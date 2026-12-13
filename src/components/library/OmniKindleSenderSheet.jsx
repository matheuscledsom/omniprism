import {
  AlertTriangle,
  Archive,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  History,
  Mail,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
  Square,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeEinkDevicesList } from '../../lib/einkDevicesMeta.js';
import { hapticSuccess, hapticTap, hapticWarning } from '../../lib/haptics.js';
import {
  BATCH_EMAIL_MAX_BOOKS,
  SENDER_DESTINATIONS,
  SENDER_STEPS,
  buildDestinationAvailability,
  buildNonDestructiveOverridesPatch,
  buildOrganizedZipParts,
  computePreparedEpubSha256,
  findDuplicateSendInHistory,
  formatBookLastSentSummary,
  loadLastSenderDestination,
  resolveEditableBookMetadata,
  runSequentialSendBatch,
  saveLastSenderDestination,
  shouldConfirmCloseWhileSending,
} from '../../lib/omniKindleSenderLogic.js';
import {
  DELIVERY_STATES,
  KINDLE_APPROVED_SENDER_NOTICE,
  buildBookSendSuccessPatch,
  createKindleDeliveryMachine,
  downloadPreparedFile,
  executeKindleEmailFallback,
  openAmazonSendToKindlePage,
  sendPreparedEpubByEmail,
  shareOrDownloadPreparedEpub,
} from '../../lib/kindleDelivery.js';
import {
  DEVICE_FOLDER_SLOTS,
  DEVICE_FOLDER_STATES,
  EJECT_DEVICE_REMINDER,
  copyEpubToXteinkFolder,
  copyFileSafelyToDirectory,
  detectDirectoryPickerSupport,
  inspectDeviceFolderStatus,
  openXteinkWifiPage,
  pickDeviceFolder,
  reconnectDeviceFolder,
} from '../../lib/deviceFolders.js';
import {
  OMNI_COVER_UI_NOTE,
  prepareEpubForReader,
  suggestCatalogMatch,
  suggestMetadataCleanup,
} from '../../lib/omniKindleEngine.js';
import { getSupabaseAccessToken } from '../../services/apiProxyClient.js';
import { getBookFileById, updateBookFileMetadata } from '../../services/bookStorage.js';
import { NativeGroupedList, NativeRow } from '../native/NativeGroupedList.jsx';
import { NativeSegmentedControl } from '../native/NativeSegmentedControl.jsx';
import { NativeSheet } from '../native/NativeSheet.jsx';

const STEP_LABELS = Object.freeze([
  { value: '1', label: '1. Conferir' },
  { value: '2', label: '2. Destino' },
  { value: '3', label: '3. Enviar' },
]);

function formatBytesPtBr(bytes = 0) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1024 * 1024) {
    return `${(n / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
  }
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function OmniKindleSenderSheet({
  isOpen = false,
  onClose,
  book = null,
  books = [],
  initialSelectedBookIds = [],
  catalogItems = [],
  profile = null,
  onLibraryChanged = null,
  showToast = null,
}) {
  const isBatchMode = !book && Array.isArray(books) && books.length > 0;
  const [step, setStep] = useState(SENDER_STEPS.REVIEW);

  // Passo 1 (Individual: metadados não-destrutivos; Lote: seleção de livros)
  const [draft, setDraft] = useState(() => resolveEditableBookMetadata(book || {}));
  const [saveOverrides, setSaveOverrides] = useState(true);
  const [selectedBatchIds, setSelectedBatchIds] = useState(() => new Set(initialSelectedBookIds));
  const [coverFileBlob, setCoverFileBlob] = useState(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState('');

  // Passo 2 (Destino + estado das pastas locais)
  const [destination, setDestination] = useState(SENDER_DESTINATIONS.EMAIL);
  const [kindleFolderStatus, setKindleFolderStatus] = useState(null);
  const [xteinkFolderStatus, setXteinkFolderStatus] = useState(null);
  const [asciiSimpleFat32, setAsciiSimpleFat32] = useState(true);

  // Passo 3 (Máquina de estados, preparo, duplicata, envio, fallback e lote)
  const [deliveryState, setDeliveryState] = useState(DELIVERY_STATES.IDLE);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [preparedPackage, setPreparedPackage] = useState(null);
  const [duplicateWarning, setDuplicateWarning] = useState(null);
  const [fallbackState, setFallbackState] = useState(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchItems, setBatchItems] = useState([]);
  const [batchSummary, setBatchSummary] = useState(null);
  const [confirmClosePrompt, setConfirmClosePrompt] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  const machineRef = useRef(null);
  const stopBatchRef = useRef(false);
  const coverInputRef = useRef(null);
  const prevCoverUrlRef = useRef('');

  const devices = useMemo(
    () => normalizeEinkDevicesList(profile?.einkDevices || []),
    [profile?.einkDevices]
  );
  const kindleDevice = useMemo(() => devices.find((d) => d.type === 'kindle') || null, [devices]);
  const xteinkDevice = useMemo(
    () => devices.find((d) => d.type === 'xteink-x4-pro') || devices.find((d) => d.xteinkHost) || null,
    [devices]
  );
  const kindleEmail = kindleDevice?.kindleEmail || '';
  const xteinkHost = xteinkDevice?.xteinkHost || kindleDevice?.xteinkHost || '';

  const pickerSupport = useMemo(() => detectDirectoryPickerSupport(), []);
  const canWebShare = useMemo(
    () =>
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function',
    []
  );

  // Monitora conectividade online/offline
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onUp = () => setIsOnline(true);
    const onDown = () => setIsOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  // Revoga ObjectURLs de capa local ao trocar ou desmontar
  useEffect(() => {
    if (prevCoverUrlRef.current && prevCoverUrlRef.current !== coverPreviewUrl) {
      try {
        URL.revokeObjectURL(prevCoverUrlRef.current);
      } catch {
        // Ignora
      }
    }
    prevCoverUrlRef.current = coverPreviewUrl;
  }, [coverPreviewUrl]);

  useEffect(() => {
    return () => {
      if (prevCoverUrlRef.current) {
        try {
          URL.revokeObjectURL(prevCoverUrlRef.current);
        } catch {
          // Ignora
        }
      }
      machineRef.current?.cancel?.();
    };
  }, []);

  const refreshFolders = useCallback(async () => {
    const [kStat, xStat] = await Promise.all([
      inspectDeviceFolderStatus(DEVICE_FOLDER_SLOTS.KINDLE),
      inspectDeviceFolderStatus(DEVICE_FOLDER_SLOTS.XTEINK),
    ]);
    setKindleFolderStatus(kStat);
    setXteinkFolderStatus(xStat);
  }, []);

  // Inicializa ao abrir
  useEffect(() => {
    if (!isOpen) return;
    if (!machineRef.current) {
      machineRef.current = createKindleDeliveryMachine();
    }
    setStep(SENDER_STEPS.REVIEW);
    setDraft(resolveEditableBookMetadata(book || {}));
    setSaveOverrides(true);
    setCoverFileBlob(null);
    setCoverPreviewUrl('');
    setDeliveryState(DELIVERY_STATES.IDLE);
    setProgressPct(0);
    setProgressLabel('');
    setStatusMessage('');
    setErrorMessage('');
    setPreparedPackage(null);
    setDuplicateWarning(null);
    setFallbackState(null);
    setBatchRunning(false);
    setBatchItems([]);
    setBatchSummary(null);
    setConfirmClosePrompt(false);
    stopBatchRef.current = false;

    if (isBatchMode) {
      const pre =
        Array.isArray(initialSelectedBookIds) && initialSelectedBookIds.length > 0
          ? initialSelectedBookIds
          : books.filter((b) => b?.hasLocalFile && b?.drmStatus !== 'drm').map((b) => b.id);
      setSelectedBatchIds(new Set(pre));
    }

    const remembered = loadLastSenderDestination();
    if (remembered) {
      setDestination(remembered);
    } else if (kindleEmail) {
      setDestination(SENDER_DESTINATIONS.EMAIL);
    } else {
      setDestination(SENDER_DESTINATIONS.SHARE);
    }

    refreshFolders().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, book?.id]);

  // Sugestões da Parte 3 (limpeza e pareamento com catálogo) — nunca aplicadas automaticamente
  const cleanupSuggestion = useMemo(() => {
    if (!book) return { hasSuggestions: false, suggestions: [] };
    return suggestMetadataCleanup({
      fileName: `${book.title || ''}.${book.format || 'epub'}`,
      title: draft.title,
      author: draft.author,
    });
  }, [book, draft.title, draft.author]);

  const catalogMatch = useMemo(() => {
    if (!book || !Array.isArray(catalogItems) || catalogItems.length === 0) return null;
    return suggestCatalogMatch({ title: draft.title, author: draft.author }, catalogItems);
  }, [book, draft.title, draft.author, catalogItems]);

  const selectedBatchBooks = useMemo(() => {
    if (!isBatchMode) return [];
    return books.filter((b) => selectedBatchIds.has(b.id));
  }, [isBatchMode, books, selectedBatchIds]);

  const destinationOptions = useMemo(
    () =>
      buildDestinationAvailability({
        format: book?.format || 'epub',
        isBatch: isBatchMode,
        batchCount: selectedBatchBooks.length,
        kindleEmail,
        xteinkHost,
        hasDirectoryPicker: pickerSupport.supported,
        kindleFolderState: kindleFolderStatus?.state || DEVICE_FOLDER_STATES.NEVER_CHOSEN,
        xteinkFolderState: xteinkFolderStatus?.state || DEVICE_FOLDER_STATES.NEVER_CHOSEN,
        isOnline,
        canWebShare,
      }),
    [
      book?.format,
      isBatchMode,
      selectedBatchBooks.length,
      kindleEmail,
      xteinkHost,
      pickerSupport.supported,
      kindleFolderStatus?.state,
      xteinkFolderStatus?.state,
      isOnline,
      canWebShare,
    ]
  );

  // Garante destino selecionado válido se o anterior ficou indisponível
  useEffect(() => {
    const currentOpt = destinationOptions.find((o) => o.id === destination);
    if (!currentOpt || !currentOpt.available) {
      const firstAvail = destinationOptions.find((o) => o.available);
      if (firstAvail) setDestination(firstAvail.id);
    }
  }, [destination, destinationOptions]);

  const handleRequestClose = () => {
    if (shouldConfirmCloseWhileSending(deliveryState, batchRunning)) {
      setConfirmClosePrompt(true);
      return;
    }
    onClose?.();
  };

  const handleConfirmForceClose = () => {
    stopBatchRef.current = true;
    machineRef.current?.cancel?.();
    setBatchRunning(false);
    setConfirmClosePrompt(false);
    onClose?.();
  };

  const handleSelectCoverFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setCoverFileBlob(file);
    try {
      const objUrl = URL.createObjectURL(file);
      setCoverPreviewUrl(objUrl);
    } catch {
      setCoverPreviewUrl('');
    }
    hapticTap();
  };

  // Prepara EPUB individual (não destrutivo) + checa duplicata por SHA-256
  const handlePrepareSingleBook = async () => {
    if (!book) return;
    setErrorMessage('');
    setStatusMessage('');
    setDuplicateWarning(null);
    setFallbackState(null);
    setDeliveryState(DELIVERY_STATES.PREPARING);
    setProgressPct(10);
    setProgressLabel('Carregando cópia segura do arquivo...');

    try {
      // Salva correções não-destrutivamente em metadataOverrides se ligado
      if (saveOverrides) {
        const patch = buildNonDestructiveOverridesPatch(draft);
        await updateBookFileMetadata(book.id, patch);
      }

      const fullBook = await getBookFileById(book.id, { includeBlob: true });
      if (!fullBook?.blob) {
        setDeliveryState(DELIVERY_STATES.ERROR);
        setErrorMessage('Arquivo local não encontrado neste aparelho.');
        return;
      }

      // Formatos não-EPUB (PDF, etc.) seguem direto para entrega sem reempacotar EPUB
      if (fullBook.format !== 'epub') {
        const sha256 = await computePreparedEpubSha256(fullBook.blob);
        const dup = findDuplicateSendInHistory(fullBook.sendHistory, sha256);
        setPreparedPackage({
          blob: fullBook.blob,
          filename: `${draft.title || fullBook.title || 'livro'}.${fullBook.format}`,
          format: fullBook.format,
          sha256,
          warnings: [],
        });
        setDuplicateWarning(dup);
        setProgressPct(100);
        setProgressLabel('Arquivo pronto para entrega.');
        setDeliveryState(DELIVERY_STATES.READY);
        return;
      }

      const prepared = await prepareEpubForReader(fullBook.blob, {
        metadata: {
          title: draft.title,
          author: draft.author,
          series: draft.series,
          seriesIndex: draft.seriesIndex,
          language: draft.language,
          description: draft.description,
        },
        coverImage: coverFileBlob || (draft.coverDataUrl ? draft.coverDataUrl : null),
        onProgress: ({ percent, label }) => {
          setProgressPct(percent);
          setProgressLabel(label);
        },
      });

      if (!prepared.ok || !prepared.blob) {
        setDeliveryState(DELIVERY_STATES.ERROR);
        setErrorMessage(prepared.errors?.[0] || 'Não foi possível preparar o EPUB.');
        return;
      }

      const sha256 = await computePreparedEpubSha256(prepared.bytes || prepared.blob);
      const dup = findDuplicateSendInHistory(fullBook.sendHistory, sha256);

      setPreparedPackage({
        blob: prepared.blob,
        bytes: prepared.bytes,
        filename: prepared.filename,
        format: 'epub',
        sha256,
        warnings: prepared.warnings || [],
      });
      setDuplicateWarning(dup);
      setProgressPct(100);
      setProgressLabel('EPUB pronto. Confira e conclua o envio abaixo.');
      setDeliveryState(DELIVERY_STATES.READY);
      hapticSuccess();
    } catch (err) {
      setDeliveryState(DELIVERY_STATES.ERROR);
      setErrorMessage(err?.message || 'Erro ao preparar o livro.');
    }
  };

  // Dispara ação final no clique direto do usuário (evita armadilha de expiração de gesto!)
  const handleExecutePreparedDelivery = async () => {
    if (!book || !preparedPackage?.blob) return;
    setErrorMessage('');
    setStatusMessage('');
    saveLastSenderDestination(destination);

    // 1. Kindle por e-mail
    if (destination === SENDER_DESTINATIONS.EMAIL) {
      if (!isOnline) {
        const fb = await executeKindleEmailFallback({
          blob: preparedPackage.blob,
          filename: preparedPackage.filename,
          kindleEmail,
        });
        setFallbackState(fb);
        setDeliveryState(DELIVERY_STATES.READY);
        setStatusMessage('Você está offline: o EPUB foi baixado para envio pela página da Amazon.');
        return;
      }

      setDeliveryState(DELIVERY_STATES.SENDING);
      setProgressLabel('Enviando ao servidor de e-mail...');
      const accessToken = await getSupabaseAccessToken();
      const res = await sendPreparedEpubByEmail({
        bookId: book.id,
        book,
        blob: preparedPackage.blob,
        filename: preparedPackage.filename,
        toEmail: kindleEmail,
        format: preparedPackage.format,
        sha256: preparedPackage.sha256,
        accessToken,
        machine: machineRef.current,
        onRecordSuccess: async (patch) => {
          await updateBookFileMetadata(book.id, patch);
          onLibraryChanged?.();
        },
      });

      if (res.ok) {
        setDeliveryState(DELIVERY_STATES.DONE);
        setStatusMessage(res.message);
        hapticSuccess();
        return;
      }

      if (res.cancelled) {
        setDeliveryState(DELIVERY_STATES.READY);
        setStatusMessage('Envio cancelado.');
        return;
      }

      if (res.fallbackRequired) {
        const fb = await executeKindleEmailFallback({
          blob: preparedPackage.blob,
          filename: preparedPackage.filename,
          kindleEmail,
        });
        setFallbackState(fb);
        setDeliveryState(DELIVERY_STATES.ERROR);
        setErrorMessage(res.message);
        hapticWarning();
        return;
      }

      setDeliveryState(DELIVERY_STATES.ERROR);
      setErrorMessage(res.message);
      hapticWarning();
      return;
    }

    // 2. Kindle por cabo USB
    if (destination === SENDER_DESTINATIONS.USB_KINDLE) {
      setDeliveryState(DELIVERY_STATES.SENDING);
      let folderStat = kindleFolderStatus;
      if (!folderStat || folderStat.state !== DEVICE_FOLDER_STATES.READY) {
        const rec = await reconnectDeviceFolder(DEVICE_FOLDER_SLOTS.KINDLE);
        setKindleFolderStatus(rec);
        folderStat = rec;
      }
      if (!folderStat?.documentsHandle) {
        setDeliveryState(DELIVERY_STATES.ERROR);
        setErrorMessage(folderStat?.error || 'Conecte a pasta do Kindle antes de copiar.');
        return;
      }
      const copyRes = await copyFileSafelyToDirectory(
        folderStat.documentsHandle,
        preparedPackage.blob,
        preparedPackage.filename
      );
      if (copyRes.ok) {
        const patch = buildBookSendSuccessPatch(book, {
          via: 'usb-kindle',
          format: preparedPackage.format,
          sha256: preparedPackage.sha256,
          filename: copyRes.filename,
        });
        await updateBookFileMetadata(book.id, patch);
        onLibraryChanged?.();
        setDeliveryState(DELIVERY_STATES.DONE);
        setStatusMessage(`Copiado como "${copyRes.filename}". ${EJECT_DEVICE_REMINDER}`);
        hapticSuccess();
      } else {
        setDeliveryState(DELIVERY_STATES.ERROR);
        setErrorMessage(copyRes.error || 'Falha ao copiar para o Kindle.');
        hapticWarning();
      }
      return;
    }

    // 3. Xteink por cartão SD
    if (destination === SENDER_DESTINATIONS.USB_XTEINK) {
      setDeliveryState(DELIVERY_STATES.SENDING);
      let folderStat = xteinkFolderStatus;
      if (!folderStat || folderStat.state !== DEVICE_FOLDER_STATES.READY) {
        const rec = await reconnectDeviceFolder(DEVICE_FOLDER_SLOTS.XTEINK);
        setXteinkFolderStatus(rec);
        folderStat = rec;
      }
      if (!folderStat?.handle) {
        setDeliveryState(DELIVERY_STATES.ERROR);
        setErrorMessage(folderStat?.error || 'Conecte a pasta do cartão SD do Xteink.');
        return;
      }
      const xRes = await copyEpubToXteinkFolder(
        folderStat.handle,
        preparedPackage.blob,
        preparedPackage.filename,
        { asciiSimple: asciiSimpleFat32 }
      );
      if (xRes.ok) {
        const patch = buildBookSendSuccessPatch(book, {
          via: 'usb-xteink',
          format: 'epub',
          sha256: preparedPackage.sha256,
          filename: xRes.filename,
        });
        await updateBookFileMetadata(book.id, patch);
        onLibraryChanged?.();
        setDeliveryState(DELIVERY_STATES.DONE);
        setStatusMessage(
          `Gravado como "${xRes.filename}" (${formatBytesPtBr(xRes.originalBytes)} → ${formatBytesPtBr(xRes.finalBytes)}). ${EJECT_DEVICE_REMINDER}`
        );
        hapticSuccess();
      } else {
        setDeliveryState(DELIVERY_STATES.ERROR);
        setErrorMessage(xRes.error || 'Falha ao copiar para o Xteink.');
        hapticWarning();
      }
      return;
    }

    // 4. Xteink por Wi-Fi (baixa + abre http://host em nova aba no clique direto)
    if (destination === SENDER_DESTINATIONS.WIFI_XTEINK) {
      downloadPreparedFile(preparedPackage.blob, preparedPackage.filename);
      openXteinkWifiPage(xteinkHost);
      const patch = buildBookSendSuccessPatch(book, {
        via: 'download',
        format: preparedPackage.format,
        sha256: preparedPackage.sha256,
        filename: preparedPackage.filename,
      });
      await updateBookFileMetadata(book.id, patch);
      onLibraryChanged?.();
      setDeliveryState(DELIVERY_STATES.DONE);
      setStatusMessage('EPUB baixado e página do Xteink aberta em nova aba.');
      hapticSuccess();
      return;
    }

    // 5. Compartilhar / Baixar (clique direto -> zero expiração de gesto)
    const shareRes = await shareOrDownloadPreparedEpub({
      blob: preparedPackage.blob,
      filename: preparedPackage.filename,
      title: draft.title || book.title || 'Enviar livro',
    });
    if (shareRes.mode === 'aborted') {
      setStatusMessage('Compartilhamento cancelado.');
      return;
    }
    if (shareRes.ok) {
      const via = shareRes.mode === 'shared' ? 'share' : 'download';
      const patch = buildBookSendSuccessPatch(book, {
        via,
        format: preparedPackage.format,
        sha256: preparedPackage.sha256,
        filename: shareRes.filename,
      });
      await updateBookFileMetadata(book.id, patch);
      onLibraryChanged?.();
      setDeliveryState(DELIVERY_STATES.DONE);
      setStatusMessage(
        shareRes.mode === 'shared'
          ? 'Arquivo entregue ao menu de compartilhamento.'
          : `EPUB salvo como "${shareRes.filename}".`
      );
      hapticSuccess();
    }
  };

  // Execução de LOTE sequencial (concorrência 1) ou pacote .zip dividido em 200 MB
  const handleRunBatch = async () => {
    if (selectedBatchBooks.length === 0 || batchRunning) return;
    stopBatchRef.current = false;
    setBatchRunning(true);
    setBatchSummary(null);
    setErrorMessage('');
    setStatusMessage('');
    saveLastSenderDestination(destination);

    try {
      const accessToken =
        destination === SENDER_DESTINATIONS.EMAIL ? await getSupabaseAccessToken() : '';

      let targetFolderHandle = null;
      if (destination === SENDER_DESTINATIONS.USB_KINDLE) {
        const st =
          kindleFolderStatus?.state === DEVICE_FOLDER_STATES.READY
            ? kindleFolderStatus
            : await reconnectDeviceFolder(DEVICE_FOLDER_SLOTS.KINDLE);
        setKindleFolderStatus(st);
        targetFolderHandle = st?.documentsHandle || null;
        if (!targetFolderHandle) {
          setErrorMessage(st?.error || 'Conecte a pasta do Kindle para copiar em lote.');
          setBatchRunning(false);
          return;
        }
      } else if (destination === SENDER_DESTINATIONS.USB_XTEINK) {
        const st =
          xteinkFolderStatus?.state === DEVICE_FOLDER_STATES.READY
            ? xteinkFolderStatus
            : await reconnectDeviceFolder(DEVICE_FOLDER_SLOTS.XTEINK);
        setXteinkFolderStatus(st);
        targetFolderHandle = st?.handle || null;
        if (!targetFolderHandle) {
          setErrorMessage(st?.error || 'Conecte a pasta do cartão SD do Xteink.');
          setBatchRunning(false);
          return;
        }
      }

      const zipEntries = [];

      const batchResult = await runSequentialSendBatch({
        books: selectedBatchBooks,
        destination,
        shouldStop: () => stopBatchRef.current,
        onItemUpdate: (rows, idx) => {
          setBatchItems(rows);
          setProgressPct(Math.round(((idx + 1) / Math.max(1, rows.length)) * 100));
        },
        processItem: async (item) => {
          const full = await getBookFileById(item.id, { includeBlob: true });
          if (!full?.blob) {
            return { ok: false, skipped: true, reason: 'Arquivo ausente neste aparelho.' };
          }
          const meta = resolveEditableBookMetadata(full);
          let outBlob = full.blob;
          let outBytes = null;
          let outName = `${meta.title || full.title}.${full.format || 'epub'}`;

          if (full.format === 'epub') {
            const prep = await prepareEpubForReader(full.blob, { metadata: meta });
            if (!prep.ok || !prep.blob) {
              return { ok: false, error: prep.errors?.[0] || 'EPUB inválido.' };
            }
            outBlob = prep.blob;
            outBytes = prep.bytes;
            outName = prep.filename;
          }

          const sha256 = await computePreparedEpubSha256(outBytes || outBlob);

          if (destination === SENDER_DESTINATIONS.ZIP) {
            zipEntries.push({
              filename: outName,
              bytes: outBytes,
              blob: outBlob,
              size: outBytes?.byteLength || outBlob.size,
            });
            return { ok: true, filename: outName };
          }

          if (destination === SENDER_DESTINATIONS.EMAIL) {
            const sendRes = await sendPreparedEpubByEmail({
              bookId: full.id,
              book: full,
              blob: outBlob,
              filename: outName,
              toEmail: kindleEmail,
              format: full.format,
              sha256,
              accessToken,
              onRecordSuccess: async (patch) => {
                await updateBookFileMetadata(full.id, patch);
              },
            });
            return sendRes;
          }

          if (destination === SENDER_DESTINATIONS.USB_KINDLE) {
            const cRes = await copyFileSafelyToDirectory(targetFolderHandle, outBlob, outName);
            if (cRes.ok) {
              await updateBookFileMetadata(
                full.id,
                buildBookSendSuccessPatch(full, {
                  via: 'usb-kindle',
                  format: full.format,
                  sha256,
                  filename: cRes.filename,
                })
              );
            }
            return cRes;
          }

          if (destination === SENDER_DESTINATIONS.USB_XTEINK) {
            const xRes = await copyEpubToXteinkFolder(targetFolderHandle, outBlob, outName, {
              asciiSimple: asciiSimpleFat32,
            });
            if (xRes.ok) {
              await updateBookFileMetadata(
                full.id,
                buildBookSendSuccessPatch(full, {
                  via: 'usb-xteink',
                  format: 'epub',
                  sha256,
                  filename: xRes.filename,
                })
              );
            }
            return xRes;
          }

          // Download individual sequencial
          downloadPreparedFile(outBlob, outName);
          await updateBookFileMetadata(
            full.id,
            buildBookSendSuccessPatch(full, {
              via: 'download',
              format: full.format,
              sha256,
              filename: outName,
            })
          );
          return { ok: true, filename: outName };
        },
      });

      if (batchResult.blockedByLimit) {
        setErrorMessage(batchResult.error);
        setBatchRunning(false);
        return;
      }

      if (destination === SENDER_DESTINATIONS.ZIP && zipEntries.length > 0) {
        setProgressLabel('Compactando pacote .zip organizado...');
        const parts = await buildOrganizedZipParts(zipEntries, {
          onProgress: ({ percent }) => setProgressPct(percent),
        });
        for (const p of parts) {
          if (p.blob) downloadPreparedFile(p.blob, p.filename);
        }
        setStatusMessage(
          parts.length > 1
            ? `${parts.length} pacotes .zip gerados (divididos no limite de 200 MB).`
            : `Pacote "${parts[0]?.filename}" baixado com ${zipEntries.length} livro(s).`
        );
      }

      setBatchSummary(batchResult.summary);
      onLibraryChanged?.();
      if (batchResult.summary.sent > 0) {
        hapticSuccess();
        if (
          destination === SENDER_DESTINATIONS.USB_KINDLE ||
          destination === SENDER_DESTINATIONS.USB_XTEINK
        ) {
          setStatusMessage(EJECT_DEVICE_REMINDER);
        }
      }
    } catch (err) {
      setErrorMessage(err?.message || 'Erro durante o envio em lote.');
    } finally {
      setBatchRunning(false);
    }
  };

  const recentHistory = useMemo(
    () => (Array.isArray(book?.sendHistory) ? book.sendHistory.slice(0, 5) : []),
    [book?.sendHistory]
  );

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={handleRequestClose}
      title={isBatchMode ? 'Enviar livros para o leitor' : 'Enviar para o leitor'}
      cancelLabel="Fechar"
      ariaLabel="Folha unificada Enviar para o Leitor"
    >
      <div data-testid="omni-kindle-sender-sheet" className="space-y-4">
        {/* Confirmação de fechamento durante operação ativa */}
        {confirmClosePrompt && (
          <div
            role="alert"
            data-testid="sender-close-confirm-banner"
            className="space-y-2 rounded-[12px] border border-amber-500/40 bg-card p-3"
          >
            <p className="text-xs font-medium text-ink">
              Há um preparo ou envio em andamento. Deseja cancelar e fechar?
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmClosePrompt(false)}
                className="min-h-[44px] flex-1 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-ink"
              >
                Continuar aguardando
              </button>
              <button
                type="button"
                data-testid="sender-confirm-abort-close-btn"
                onClick={handleConfirmForceClose}
                className="min-h-[44px] flex-1 rounded-[10px] bg-rose-600 px-3 text-xs font-semibold text-white"
              >
                Cancelar e fechar
              </button>
            </div>
          </div>
        )}

        {/* Indicador dos 3 passos */}
        <NativeSegmentedControl
          ariaLabel="Etapas do envio para o leitor"
          options={STEP_LABELS}
          value={String(step)}
          onChange={(val) => {
            if (batchRunning || deliveryState === DELIVERY_STATES.SENDING) return;
            hapticTap();
            setStep(Number(val));
          }}
        />

        {/* PASSO 1: CONFERIR */}
        {step === SENDER_STEPS.REVIEW && (
          <div data-testid="sender-step-1" className="space-y-4">
            {isBatchMode ? (
              <NativeGroupedList
                header={`Livros selecionados (${selectedBatchBooks.length}/${books.length})`}
                footer={`Envio por e-mail suporta até ${BATCH_EMAIL_MAX_BOOKS} livros por lote. Livros com DRM ou sem arquivo local são ignorados automaticamente.`}
              >
                {books.map((b) => {
                  const checked = selectedBatchIds.has(b.id);
                  const blockedReason =
                    b.drmStatus === 'drm'
                      ? 'Protegido por DRM'
                      : !b.hasLocalFile
                        ? 'Sem arquivo neste aparelho'
                        : '';
                  return (
                    <NativeRow
                      key={b.id}
                      icon={BookOpen}
                      title={b.title || 'Sem título'}
                      detail={blockedReason || `${b.author || 'Autor desconhecido'} · ${(b.format || 'epub').toUpperCase()}`}
                      disabled={Boolean(blockedReason)}
                      accessory={
                        !blockedReason ? (
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                              checked
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-line bg-app'
                            }`}
                          >
                            {checked && <Check className="h-3.5 w-3.5" strokeWidth={2.2} />}
                          </span>
                        ) : null
                      }
                      onClick={
                        blockedReason
                          ? null
                          : () => {
                              setSelectedBatchIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(b.id)) next.delete(b.id);
                                else next.add(b.id);
                                return next;
                              });
                            }
                      }
                    />
                  );
                })}
              </NativeGroupedList>
            ) : (
              <>
                {/* Capa embutida + Sugestões de limpeza e pareamento */}
                <div className="flex items-start gap-3 rounded-[12px] border border-line bg-card p-3">
                  <div className="h-24 w-16 shrink-0 overflow-hidden rounded-[8px] border border-line bg-app">
                    {coverPreviewUrl || draft.coverDataUrl ? (
                      <img
                        src={coverPreviewUrl || draft.coverDataUrl}
                        alt={draft.title || 'Capa'}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-muted">
                        <BookOpen className="h-5 w-5" strokeWidth={1.5} />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    <p className="text-xs font-semibold text-ink">{draft.title || book?.title}</p>
                    <p className="text-[11px] text-muted">{OMNI_COVER_UI_NOTE}</p>
                    <button
                      type="button"
                      onClick={() => coverInputRef.current?.click()}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent"
                    >
                      <span>Trocar imagem de capa</span>
                    </button>
                    <input
                      ref={coverInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleSelectCoverFile}
                      className="hidden"
                    />
                  </div>
                </div>

                {/* Chips de sugestões (limpeza e pareamento com catálogo) */}
                {(cleanupSuggestion.hasSuggestions || catalogMatch) && (
                  <div data-testid="sender-suggestions-chips" className="space-y-2 rounded-[12px] border border-accent/30 bg-card p-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <Sparkles className="h-4 w-4 text-accent" strokeWidth={1.75} />
                      <span>Sugestões de metadados</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {cleanupSuggestion.suggestions.map((sug) => (
                        <button
                          key={sug.id}
                          type="button"
                          data-testid={`sender-apply-suggestion-${sug.id}`}
                          onClick={() => {
                            hapticTap();
                            setDraft((prev) => ({ ...prev, [sug.field]: sug.value }));
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
                        >
                          <span>Aplicar · {sug.label}</span>
                        </button>
                      ))}
                      {catalogMatch && (
                        <button
                          type="button"
                          data-testid="sender-apply-catalog-match"
                          onClick={() => {
                            hapticTap();
                            setDraft((prev) => ({
                              ...prev,
                              title: catalogMatch.title || prev.title,
                              author: catalogMatch.author || prev.author,
                              description: catalogMatch.description || prev.description,
                              coverDataUrl: catalogMatch.coverDataUrl || prev.coverDataUrl,
                            }));
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
                        >
                          <span>Aplicar dados do catálogo ({catalogMatch.title})</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Metadados editáveis em lista agrupada limpa */}
                <NativeGroupedList
                  header="Metadados da cópia preparada"
                  footer="O arquivo original guardado na Biblioteca nunca é alterado."
                >
                  <div className="space-y-3 p-3.5">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">Título</span>
                      <input
                        type="text"
                        aria-label="Título do livro"
                        value={draft.title}
                        onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                        className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-sm text-ink focus:border-accent focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">Autor</span>
                      <input
                        type="text"
                        aria-label="Autor do livro"
                        value={draft.author}
                        onChange={(e) => setDraft((p) => ({ ...p, author: e.target.value }))}
                        className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-sm text-ink focus:border-accent focus:outline-none"
                      />
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      <label className="col-span-2 block">
                        <span className="mb-1 block text-[11px] font-medium text-muted">Série (opcional)</span>
                        <input
                          type="text"
                          aria-label="Série do livro"
                          value={draft.series}
                          onChange={(e) => setDraft((p) => ({ ...p, series: e.target.value }))}
                          placeholder="Ex.: Duna"
                          className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-sm text-ink focus:border-accent focus:outline-none"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-medium text-muted">Volume</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label="Volume da série"
                          value={draft.seriesIndex}
                          onChange={(e) => setDraft((p) => ({ ...p, seriesIndex: e.target.value }))}
                          placeholder="1 ou 1.5"
                          className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-sm tabular-nums text-ink focus:border-accent focus:outline-none"
                        />
                      </label>
                    </div>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">Idioma (BCP 47)</span>
                      <input
                        type="text"
                        aria-label="Idioma do livro"
                        value={draft.language}
                        onChange={(e) => setDraft((p) => ({ ...p, language: e.target.value }))}
                        placeholder="pt-BR"
                        className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-sm text-ink focus:border-accent focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">Sinopse</span>
                      <textarea
                        rows={3}
                        aria-label="Sinopse do livro"
                        value={draft.description}
                        onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
                        className="w-full rounded-[10px] border border-line bg-app px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                      />
                    </label>
                  </div>
                  <NativeRow
                    title="Salvar correções no livro"
                    detail="Guarda os ajustes sem modificar o arquivo original"
                    action={
                      <button
                        type="button"
                        role="switch"
                        aria-checked={saveOverrides}
                        aria-label="Salvar correções no livro"
                        onClick={() => {
                          hapticTap();
                          setSaveOverrides((v) => !v);
                        }}
                        className={`flex min-h-[44px] min-w-[44px] items-center justify-center`}
                      >
                        <span
                          className={`inline-flex h-6 w-11 items-center rounded-full p-0.5 transition-colors ${
                            saveOverrides ? 'bg-accent justify-end' : 'bg-line justify-start'
                          }`}
                        >
                          <span className="h-5 w-5 rounded-full bg-white" />
                        </span>
                      </button>
                    }
                  />
                </NativeGroupedList>
              </>
            )}

            <button
              type="button"
              data-testid="sender-next-to-dest-btn"
              disabled={isBatchMode && selectedBatchBooks.length === 0}
              onClick={() => {
                hapticTap();
                setStep(SENDER_STEPS.DESTINATION);
              }}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[12px] bg-accent px-4 text-xs font-semibold text-accent-ink disabled:opacity-45"
            >
              Escolher destino
            </button>
          </div>
        )}

        {/* PASSO 2: DESTINO */}
        {step === SENDER_STEPS.DESTINATION && (
          <div data-testid="sender-step-2" className="space-y-4">
            <NativeGroupedList
              header="Para onde enviar"
              footer={KINDLE_APPROVED_SENDER_NOTICE}
            >
              {destinationOptions.map((opt) => {
                const isSelected = destination === opt.id;
                const IconComp =
                  opt.id === SENDER_DESTINATIONS.EMAIL
                    ? Mail
                    : opt.id === SENDER_DESTINATIONS.USB_KINDLE
                      ? HardDrive
                      : opt.id === SENDER_DESTINATIONS.USB_XTEINK
                        ? FolderOpen
                        : opt.id === SENDER_DESTINATIONS.WIFI_XTEINK
                          ? Wifi
                          : opt.id === SENDER_DESTINATIONS.ZIP
                            ? Archive
                            : Share2;
                return (
                  <NativeRow
                    key={opt.id}
                    icon={IconComp}
                    title={opt.label}
                    detail={opt.available ? opt.detail : opt.unavailableReason}
                    disabled={!opt.available}
                    accessory={
                      opt.available ? (
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                            isSelected
                              ? 'border-accent bg-accent text-accent-ink'
                              : 'border-line bg-app'
                          }`}
                        >
                          {isSelected && <Check className="h-3.5 w-3.5" strokeWidth={2.2} />}
                        </span>
                      ) : null
                    }
                    onClick={
                      opt.available
                        ? () => {
                            setDestination(opt.id);
                            saveLastSenderDestination(opt.id);
                          }
                        : null
                    }
                  />
                );
              })}
            </NativeGroupedList>

            {/* Ações rápidas de pasta para destinos USB/SD */}
            {(destination === SENDER_DESTINATIONS.USB_KINDLE ||
              destination === SENDER_DESTINATIONS.USB_XTEINK) && (
              <div className="space-y-2 rounded-[12px] border border-line bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink">
                    {destination === SENDER_DESTINATIONS.USB_KINDLE
                      ? kindleFolderStatus?.label || 'Pasta do Kindle'
                      : xteinkFolderStatus?.label || 'Pasta do cartão SD Xteink'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const slot =
                        destination === SENDER_DESTINATIONS.USB_KINDLE
                          ? DEVICE_FOLDER_SLOTS.KINDLE
                          : DEVICE_FOLDER_SLOTS.XTEINK;
                      const picked = await pickDeviceFolder(slot);
                      if (slot === DEVICE_FOLDER_SLOTS.KINDLE) setKindleFolderStatus(picked);
                      else setXteinkFolderStatus(picked);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-accent" />
                    <span>Escolher pasta</span>
                  </button>
                </div>

                {destination === SENDER_DESTINATIONS.USB_XTEINK && (
                  <label className="flex min-h-[44px] items-center justify-between gap-2 text-xs text-muted">
                    <span>Nome simples FAT32 (sem acentos)</span>
                    <input
                      type="checkbox"
                      checked={asciiSimpleFat32}
                      onChange={(e) => setAsciiSimpleFat32(e.target.checked)}
                      className="h-5 w-5 accent-accent"
                    />
                  </label>
                )}
              </div>
            )}

            <button
              type="button"
              data-testid="sender-next-to-send-btn"
              onClick={() => {
                hapticTap();
                setStep(SENDER_STEPS.SEND);
                if (!isBatchMode) {
                  handlePrepareSingleBook();
                }
              }}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent px-4 text-xs font-semibold text-accent-ink"
            >
              <Send className="h-4 w-4" strokeWidth={1.75} />
              <span>{isBatchMode ? 'Avançar para envio em lote' : 'Preparar arquivo'}</span>
            </button>
          </div>
        )}

        {/* PASSO 3: ENVIAR */}
        {step === SENDER_STEPS.SEND && (
          <div data-testid="sender-step-3" className="space-y-4">
            {!isOnline && (
              <div className="flex items-center gap-2 rounded-[12px] border border-amber-500/40 bg-card px-3 py-2.5 text-xs text-ink">
                <WifiOff className="h-4 w-4 shrink-0 text-amber-400" strokeWidth={1.75} />
                <span>Sem conexão. O envio por e-mail abrirá o fallback local automaticamente.</span>
              </div>
            )}

            {/* Barra de progresso tabular-nums */}
            {(deliveryState === DELIVERY_STATES.PREPARING ||
              deliveryState === DELIVERY_STATES.SENDING ||
              batchRunning) && (
              <div className="space-y-2 rounded-[12px] border border-line bg-card p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate font-medium text-ink">
                    {progressLabel || 'Processando...'}
                  </span>
                  <span className="font-semibold tabular-nums text-accent">{progressPct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                  <div
                    className="h-full rounded-full bg-accent transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
                  />
                </div>
                <button
                  type="button"
                  data-testid="sender-cancel-op-btn"
                  onClick={() => {
                    if (batchRunning) {
                      stopBatchRef.current = true;
                    } else {
                      machineRef.current?.cancel?.();
                      setDeliveryState(DELIVERY_STATES.IDLE);
                    }
                  }}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-ink"
                >
                  <Square className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>{batchRunning ? 'Parar lote' : 'Cancelar'}</span>
                </button>
              </div>
            )}

            {/* Aviso de duplicata SHA-256 */}
            {duplicateWarning && !isBatchMode && (
              <div
                data-testid="sender-duplicate-warning"
                className="flex items-start gap-2 rounded-[12px] border border-amber-500/40 bg-card p-3 text-xs text-ink"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" strokeWidth={1.75} />
                <span>{duplicateWarning.message}</span>
              </div>
            )}

            {/* Feedback de sucesso */}
            {statusMessage && (
              <div
                data-testid="sender-success-banner"
                className="flex items-start gap-2 rounded-[12px] border border-emerald-500/40 bg-card p-3 text-xs text-ink"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" strokeWidth={1.75} />
                <span>{statusMessage}</span>
              </div>
            )}

            {/* Feedback de erro */}
            {errorMessage && (
              <div
                role="alert"
                data-testid="sender-error-banner"
                className="flex items-start gap-2 rounded-[12px] border border-rose-500/40 bg-card p-3 text-xs text-ink"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" strokeWidth={1.75} />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Painel de fallback (501 / offline / rede / 413) */}
            {fallbackState && (
              <div
                data-testid="sender-fallback-panel"
                className="space-y-2.5 rounded-[12px] border border-line bg-card p-3"
              >
                <p className="text-xs font-semibold text-ink">Envio alternativo pronto</p>
                {fallbackState.selectableEmail && (
                  <div className="flex items-center justify-between gap-2 rounded-[8px] border border-line bg-app px-3 py-2 text-xs">
                    <span className="select-all truncate text-ink">
                      {fallbackState.selectableEmail}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText?.(fallbackState.selectableEmail).catch(() => {});
                        showToast?.({ message: 'Endereço @kindle.com copiado.', type: 'success' });
                      }}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1 text-xs font-semibold text-accent"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>{fallbackState.clipboardCopied ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  data-testid="sender-open-amazon-fallback-btn"
                  onClick={() => openAmazonSendToKindlePage()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-xs font-semibold text-accent-ink"
                >
                  <ExternalLink className="h-4 w-4" strokeWidth={1.75} />
                  <span>Abrir Send to Kindle da Amazon</span>
                </button>
              </div>
            )}

            {/* Botão final de entrega (clique direto do usuário após preparo) */}
            {!isBatchMode &&
              preparedPackage &&
              deliveryState !== DELIVERY_STATES.PREPARING &&
              deliveryState !== DELIVERY_STATES.SENDING && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between rounded-[10px] border border-line bg-card px-3 py-2 text-xs">
                    <span className="truncate font-medium text-ink">{preparedPackage.filename}</span>
                    <span className="shrink-0 tabular-nums text-muted">
                      {formatBytesPtBr(preparedPackage.blob?.size || 0)}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="sender-confirm-send-btn"
                    onClick={handleExecutePreparedDelivery}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent px-4 text-xs font-semibold text-accent-ink"
                  >
                    <Send className="h-4 w-4" strokeWidth={1.75} />
                    <span>
                      {duplicateWarning
                        ? 'Enviar mesmo assim'
                        : destination === SENDER_DESTINATIONS.SHARE
                          ? 'Compartilhar / Baixar agora'
                          : 'Enviar agora'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadPreparedFile(preparedPackage.blob, preparedPackage.filename)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] border border-line bg-card px-4 text-xs font-semibold text-ink hover:border-accent"
                  >
                    <Download className="h-4 w-4 text-accent" strokeWidth={1.75} />
                    <span>Baixar cópia preparada</span>
                  </button>
                </div>
              )}

            {/* Controle de Lote */}
            {isBatchMode && (
              <div className="space-y-3">
                {!batchRunning && (
                  <button
                    type="button"
                    data-testid="sender-run-batch-btn"
                    disabled={selectedBatchBooks.length === 0}
                    onClick={handleRunBatch}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent px-4 text-xs font-semibold text-accent-ink disabled:opacity-45"
                  >
                    <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
                    <span>
                      Iniciar lote ({selectedBatchBooks.length}{' '}
                      {selectedBatchBooks.length === 1 ? 'livro' : 'livros'})
                    </span>
                  </button>
                )}

                {batchSummary && (
                  <div
                    data-testid="sender-batch-summary"
                    className="grid grid-cols-3 gap-2 rounded-[12px] border border-line bg-card p-3 text-center text-xs tabular-nums"
                  >
                    <div>
                      <p className="text-base font-bold text-emerald-400">{batchSummary.sent}</p>
                      <p className="text-[11px] text-muted">Enviados</p>
                    </div>
                    <div>
                      <p className="text-base font-bold text-rose-400">{batchSummary.failed}</p>
                      <p className="text-[11px] text-muted">Falhas</p>
                    </div>
                    <div>
                      <p className="text-base font-bold text-muted">{batchSummary.skipped}</p>
                      <p className="text-[11px] text-muted">Ignorados</p>
                    </div>
                  </div>
                )}

                {batchItems.length > 0 && (
                  <NativeGroupedList header="Fila sequencial">
                    {batchItems.map((row) => (
                      <NativeRow
                        key={row.id}
                        title={row.title}
                        detail={row.reason || row.status}
                        accessory={<span className="text-[11px] uppercase">{row.status}</span>}
                      />
                    ))}
                  </NativeGroupedList>
                )}
              </div>
            )}

            {/* Histórico de envios do livro */}
            {!isBatchMode && recentHistory.length > 0 && (
              <NativeGroupedList header="Histórico de envios">
                {recentHistory.map((h, idx) => (
                  <NativeRow
                    key={`${h.at}-${idx}`}
                    icon={History}
                    iconTone="muted"
                    title={formatBookLastSentSummary({ sendHistory: [h] }) || 'Enviado'}
                    detail={`${(h.format || 'epub').toUpperCase()} · ${h.via}`}
                  />
                ))}
              </NativeGroupedList>
            )}
          </div>
        )}
      </div>
    </NativeSheet>
  );
}

export default OmniKindleSenderSheet;
