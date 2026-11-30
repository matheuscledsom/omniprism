import {
  AlertCircle,
  Check,
  Download,
  Image as ImageIcon,
  Move,
  RotateCcw,
  Type,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../context/ToastContext.jsx';
import {
  COVER_EXPORT_HEIGHT,
  COVER_EXPORT_JPEG_QUALITY,
  COVER_EXPORT_WIDTH,
  COVER_THUMB_HEIGHT,
  COVER_THUMB_JPEG_QUALITY,
  COVER_THUMB_WIDTH,
  EDITORIAL_COVER_FONTS,
  EDITORIAL_COVER_PALETTES,
  injectCoverIntoEpubBytes,
  renderEditorialCoverToCanvas,
  renderUploadedCoverToCanvas,
} from '../lib/bookCoverLayout.js';
import { hapticSuccess, hapticTap } from '../lib/haptics.js';
import {
  compressManualCoverImage,
  saveManualCoverInIdb,
} from '../lib/manualCovers.js';
import {
  computeBinarySha256Hex,
  getBookFileById,
  putBookFileRaw,
  saveImportedBookFile,
  updateBookFileMetadata,
} from '../services/bookStorage.js';
import { triggerFileDownload } from '../services/codiceDatabase.js';
import { NativeEmptyState } from './native/NativeEmptyState.jsx';
import { NativeSegmentedControl } from './native/NativeSegmentedControl.jsx';
import { NativeSheet } from './native/NativeSheet.jsx';

const MODE_OPTIONS = Object.freeze([
  { value: 'editorial', label: 'Editorial' },
  { value: 'upload', label: 'Imagem enviada' },
]);

const FONT_OPTIONS = Object.freeze(
  EDITORIAL_COVER_FONTS.map((f) => ({ value: f.id, label: f.label }))
);

const FILTER_OPTIONS = Object.freeze([
  { value: 'original', label: 'Original' },
  { value: 'eink', label: 'E-ink Alto Contraste' },
]);

const EPUB_SAVE_STRATEGY_OPTIONS = Object.freeze([
  { value: 'replace', label: 'Substituir na Biblioteca' },
  { value: 'copy', label: 'Salvar como cópia' },
]);

async function exportCanvasToJpegBlob(canvas, quality) {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob) return blob;
  }
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const res = await fetch(dataUrl);
  return res.blob();
}

export function BookCoverStudioModal({
  isOpen,
  onClose,
  books = [],
  initialBookId = null,
  onUpdateItem = null,
  onLibraryChanged = null,
}) {
  const { showToast } = useToast();
  const previewCanvasRef = useRef(null);
  const imageInputRef = useRef(null);
  const dragStateRef = useRef(null);

  const [selectedBookId, setSelectedBookId] = useState(
    () => initialBookId || books[0]?.id || ''
  );
  const [mode, setMode] = useState('editorial'); // 'editorial' | 'upload'

  // Modo Editorial Tipográfico
  const [coverTitle, setCoverTitle] = useState('');
  const [coverAuthor, setCoverAuthor] = useState('');
  const [coverImprint, setCoverImprint] = useState('');
  const [paletteId, setPaletteId] = useState(EDITORIAL_COVER_PALETTES[0].id);
  const [fontId, setFontId] = useState('serif');

  // Modo Imagem enviada
  const [uploadedImageEl, setUploadedImageEl] = useState(null);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [cropOffset, setCropOffset] = useState({ x: 0, y: 0 });
  const [imageFilter, setImageFilter] = useState('original'); // 'original' | 'eink'

  // Estratégia de salvamento para EPUB
  const [epubSaveMode, setEpubSaveMode] = useState('replace'); // 'replace' | 'copy'

  // Estados de carregamento, erro e cancelamento
  const [busy, setBusy] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [lastExportBytes, setLastExportBytes] = useState(0);

  const selectedBook = useMemo(
    () => books.find((b) => b.id === selectedBookId) || null,
    [books, selectedBookId]
  );

  // Sincroniza livro inicial ao abrir a folha
  useEffect(() => {
    if (!isOpen) return;
    const nextId = initialBookId || books[0]?.id || '';
    setSelectedBookId(nextId);
    setErrorMsg('');
    setStatusLabel('');
  }, [isOpen, initialBookId, books]);

  // Preenche título e autor a partir do livro selecionado
  useEffect(() => {
    if (!selectedBook) return;
    setCoverTitle(selectedBook.title || '');
    setCoverAuthor(selectedBook.author || '');
    setCoverImprint(selectedBook.format ? `EDIÇÃO ${selectedBook.format.toUpperCase()}` : '');
    setErrorMsg('');
  }, [selectedBook?.id]);

  // Pré-visualização ao vivo em Canvas 2:3 (400×600)
  useEffect(() => {
    if (!isOpen) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    canvas.width = COVER_THUMB_WIDTH;
    canvas.height = COVER_THUMB_HEIGHT;

    if (mode === 'editorial') {
      renderEditorialCoverToCanvas(canvas, {
        title: coverTitle,
        author: coverAuthor,
        imprint: coverImprint,
        paletteId,
        fontId,
      });
    } else if (uploadedImageEl) {
      renderUploadedCoverToCanvas(canvas, uploadedImageEl, {
        offsetX: cropOffset.x,
        offsetY: cropOffset.y,
        highContrastEink: imageFilter === 'eink',
      });
    } else {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#EAE4D7';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.strokeStyle = '#8C8578';
        ctx.lineWidth = 2;
        ctx.strokeRect(20, 20, canvas.width - 40, canvas.height - 40);
        ctx.fillStyle = '#4B463E';
        ctx.font = '600 20px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Envie uma imagem para ajustar', canvas.width / 2, canvas.height / 2);
      }
    }
  }, [
    isOpen,
    mode,
    coverTitle,
    coverAuthor,
    coverImprint,
    paletteId,
    fontId,
    uploadedImageEl,
    cropOffset.x,
    cropOffset.y,
    imageFilter,
  ]);

  const handleImageFileSelected = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setErrorMsg('');

    if (file.type && !file.type.startsWith('image/')) {
      setErrorMsg('Selecione um arquivo de imagem válido (JPG, PNG ou WebP).');
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      setUploadedImageEl(img);
      setUploadedFileName(file.name);
      setCropOffset({ x: 0, y: 0 });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setErrorMsg('Não foi possível decodificar a imagem selecionada.');
    };
    img.src = objectUrl;
  };

  // Arrasto direto sobre o preview para ajustar recorte centralizado
  const handlePreviewPointerDown = (e) => {
    if (mode !== 'upload' || !uploadedImageEl) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: cropOffset.x,
      originY: cropOffset.y,
    };
  };

  const handlePreviewPointerMove = (e) => {
    const st = dragStateRef.current;
    if (!st) return;
    const rect = previewCanvasRef.current?.getBoundingClientRect();
    const scaleX = rect && rect.width > 0 ? rect.width * 0.5 : 140;
    const scaleY = rect && rect.height > 0 ? rect.height * 0.5 : 210;
    const nextX = Math.max(-1, Math.min(1, st.originX + (e.clientX - st.startX) / scaleX));
    const nextY = Math.max(-1, Math.min(1, st.originY + (e.clientY - st.startY) / scaleY));
    setCropOffset({ x: Number(nextX.toFixed(3)), y: Number(nextY.toFixed(3)) });
  };

  const handlePreviewPointerUp = () => {
    dragStateRef.current = null;
  };

  const renderFinalCoverArtifacts = useCallback(async () => {
    if (mode === 'upload' && !uploadedImageEl) {
      throw new Error('Envie uma imagem antes de salvar a capa.');
    }

    // 1. Alta resolução 1200×1800 JPEG ~0.85
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = COVER_EXPORT_WIDTH;
    fullCanvas.height = COVER_EXPORT_HEIGHT;

    if (mode === 'editorial') {
      renderEditorialCoverToCanvas(fullCanvas, {
        title: coverTitle,
        author: coverAuthor,
        imprint: coverImprint,
        paletteId,
        fontId,
      });
    } else {
      renderUploadedCoverToCanvas(fullCanvas, uploadedImageEl, {
        offsetX: cropOffset.x,
        offsetY: cropOffset.y,
        highContrastEink: imageFilter === 'eink',
      });
    }

    const fullBlob = await exportCanvasToJpegBlob(fullCanvas, COVER_EXPORT_JPEG_QUALITY);
    const fullBytes = new Uint8Array(await fullBlob.arrayBuffer());

    // 2. Miniatura 400×600 JPEG para a estante
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = COVER_THUMB_WIDTH;
    thumbCanvas.height = COVER_THUMB_HEIGHT;
    const tCtx = thumbCanvas.getContext('2d');
    tCtx.drawImage(fullCanvas, 0, 0, COVER_THUMB_WIDTH, COVER_THUMB_HEIGHT);
    const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', COVER_THUMB_JPEG_QUALITY);

    setLastExportBytes(fullBytes.byteLength);
    return { fullBlob, fullBytes, thumbDataUrl };
  }, [
    mode,
    uploadedImageEl,
    coverTitle,
    coverAuthor,
    coverImprint,
    paletteId,
    fontId,
    cropOffset.x,
    cropOffset.y,
    imageFilter,
  ]);

  const handleDownloadCoverOnly = async () => {
    hapticTap();
    setErrorMsg('');
    try {
      const { fullBlob } = await renderFinalCoverArtifacts();
      const slug = (coverTitle || selectedBook?.title || 'capa-omniprism')
        .toLowerCase()
        .replace(/[^\w\sÀ-ÖØ-öø-ÿ-]/g, '')
        .replace(/\s+/g, '-')
        .slice(0, 60);
      triggerFileDownload(fullBlob, `${slug || 'capa'}-1200x1800.jpg`);
      hapticSuccess();
      showToast({ message: 'Capa 1200×1800 JPEG baixada.', type: 'success' });
    } catch (err) {
      setErrorMsg(err?.message || 'Não foi possível exportar a imagem da capa.');
    }
  };

  const syncLinkedCatalogManualCover = async (book, fullBlob, thumbDataUrl) => {
    if (!book?.workId || typeof onUpdateItem !== 'function') return false;
    try {
      const compressed = await compressManualCoverImage(fullBlob);
      const finalManualDataUrl = compressed?.ok ? compressed.dataUrl : thumbDataUrl;
      await saveManualCoverInIdb(book.workId, finalManualDataUrl, {
        mimeType: compressed?.mimeType || 'image/jpeg',
        bytes: compressed?.bytes || 0,
      });
      await onUpdateItem(book.workId, {
        manualCoverDataUrl: finalManualDataUrl,
        coverUrl: finalManualDataUrl,
      });
      return true;
    } catch {
      return false;
    }
  };

  const handleSaveCover = async () => {
    if (!selectedBook) {
      setErrorMsg('Selecione um livro da Biblioteca para aplicar a capa.');
      return;
    }
    hapticTap();
    setBusy(true);
    setErrorMsg('');

    try {
      setStatusLabel('Renderizando capa 1200×1800...');
      const { fullBlob, fullBytes, thumbDataUrl } = await renderFinalCoverArtifacts();

      const isEpubWithLocalFile =
        selectedBook.format === 'epub' && selectedBook.hasLocalFile;

      if (isEpubWithLocalFile) {
        setStatusLabel('Injetando capa no arquivo EPUB...');
        const fullBookRecord = await getBookFileById(selectedBook.id, { includeBlob: true });
        if (!fullBookRecord?.blob) {
          throw new Error('O arquivo EPUB não está disponível neste aparelho.');
        }

        const injected = await injectCoverIntoEpubBytes(fullBookRecord.blob, fullBytes);
        if (!injected.validation?.ok) {
          throw new Error(
            `Falha ao validar EPUB com nova capa: ${injected.validation?.errors?.[0] || 'erro de estrutura'}`
          );
        }

        const nextHash = await computeBinarySha256Hex(injected.bytes);
        const nowIso = new Date().toISOString();

        if (epubSaveMode === 'copy') {
          setStatusLabel('Salvando cópia na Biblioteca...');
          const copyRes = await saveImportedBookFile({
            title: `${fullBookRecord.title} (Nova capa)`,
            author: fullBookRecord.author,
            language: fullBookRecord.language,
            format: 'epub',
            mimeType: 'application/epub+zip',
            size: injected.bytes.byteLength,
            contentHash: nextHash,
            blob: injected.blob,
            coverDataUrl: thumbDataUrl,
            totalPages: fullBookRecord.totalPages,
            preferredEngine: fullBookRecord.preferredEngine,
          });
          if (!copyRes.ok) {
            throw new Error(copyRes.error || 'Não foi possível salvar a cópia na Biblioteca.');
          }
          hapticSuccess();
          showToast({
            message: 'Cópia do EPUB salva na Biblioteca com a nova capa embutida.',
            type: 'success',
          });
        } else {
          setStatusLabel('Atualizando EPUB na Biblioteca...');
          const putRes = await putBookFileRaw({
            ...fullBookRecord,
            blob: injected.blob,
            hasLocalFile: true,
            size: injected.bytes.byteLength,
            contentHash: nextHash,
            coverDataUrl: thumbDataUrl,
            updatedAt: nowIso,
          });
          if (!putRes.ok) {
            throw new Error(putRes.error || 'Não foi possível substituir o EPUB na Biblioteca.');
          }
          const catalogUpdated = await syncLinkedCatalogManualCover(
            fullBookRecord,
            fullBlob,
            thumbDataUrl
          );
          hapticSuccess();
          showToast({
            message: catalogUpdated
              ? 'Capa embutida no EPUB e sincronizada na ficha manual local do Catálogo.'
              : 'Capa embutida no EPUB e atualizada na Biblioteca.',
            type: 'success',
          });
        }
      } else {
        // PDF, CBZ ou livro sem binário local: atualiza somente capa local (e ficha manual vinculada se existir)
        setStatusLabel('Atualizando capa local...');
        const updRes = await updateBookFileMetadata(selectedBook.id, {
          coverDataUrl: thumbDataUrl,
        });
        if (!updRes.ok) {
          throw new Error(updRes.error || 'Não foi possível salvar a nova capa local.');
        }
        const catalogUpdated = await syncLinkedCatalogManualCover(
          selectedBook,
          fullBlob,
          thumbDataUrl
        );
        hapticSuccess();
        showToast({
          message: catalogUpdated
            ? 'Capa local atualizada na Biblioteca e na ficha vinculada do Catálogo.'
            : 'Capa local atualizada na Biblioteca.',
          type: 'success',
        });
      }

      await onLibraryChanged?.();
      onClose?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Não foi possível aplicar a capa.');
    } finally {
      setBusy(false);
      setStatusLabel('');
    }
  };

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={() => {
        if (!busy) onClose?.();
      }}
      title="Criar / Trocar Capa"
      cancelLabel="Fechar"
      saveLabel={busy ? 'Salvando...' : 'Aplicar capa'}
      onSave={books.length > 0 ? handleSaveCover : null}
      saveDisabled={busy || !selectedBook || (mode === 'upload' && !uploadedImageEl)}
      ariaLabel="Criador local de capas 2:3"
    >
      <div className="space-y-4" data-testid="book-cover-studio-modal">
        {books.length === 0 ? (
          <NativeEmptyState
            icon={ImageIcon}
            title="Nenhum livro na Biblioteca"
            description="Importe primeiro um EPUB, PDF ou CBZ para criar ou trocar sua capa."
          />
        ) : (
          <>
            <p className="text-[11px] leading-relaxed text-subtle">
              Geração 100% local neste aparelho (canvas 2:3 em{' '}
              <span className="tabular-nums">1200×1800</span> JPEG, sem IA externa).
            </p>

            {/* Seletor de livro */}
            <div className="space-y-1.5">
              <label
                htmlFor="cover-studio-book-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-muted"
              >
                Livro da Biblioteca
              </label>
              <select
                id="cover-studio-book-select"
                value={selectedBookId}
                disabled={busy}
                onChange={(e) => setSelectedBookId(e.target.value)}
                className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
              >
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title} ({String(b.format || '').toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            {/* Pré-visualização ao vivo 2:3 */}
            <div className="flex flex-col items-center gap-2 rounded-[12px] border border-line bg-app p-3">
              <div
                className="relative w-44 overflow-hidden rounded-[6px] border border-line bg-card"
                style={{ aspectRatio: '2 / 3' }}
              >
                <canvas
                  ref={previewCanvasRef}
                  data-testid="cover-studio-preview-canvas"
                  onPointerDown={handlePreviewPointerDown}
                  onPointerMove={handlePreviewPointerMove}
                  onPointerUp={handlePreviewPointerUp}
                  onPointerCancel={handlePreviewPointerUp}
                  className={`h-full w-full block ${
                    mode === 'upload' && uploadedImageEl ? 'cursor-grab touch-none' : ''
                  }`}
                />
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="text-[11px] text-subtle tabular-nums">
                  Saída: 1200×1800 JPEG
                  {lastExportBytes > 0
                    ? ` · ${Math.max(1, Math.round(lastExportBytes / 1024))} KB`
                    : ''}
                </span>
                <button
                  type="button"
                  disabled={busy || (mode === 'upload' && !uploadedImageEl)}
                  onClick={handleDownloadCoverOnly}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-card px-3 text-xs font-semibold text-ink hover:border-muted disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Baixar JPG</span>
                </button>
              </div>
            </div>

            {/* Modo: Editorial vs Imagem enviada */}
            <NativeSegmentedControl
              ariaLabel="Modo de criação de capa"
              options={MODE_OPTIONS}
              value={mode}
              onChange={(val) => {
                hapticTap();
                setMode(val);
                setErrorMsg('');
              }}
            />

            {mode === 'editorial' ? (
              <div className="space-y-3 rounded-[12px] border border-line bg-card p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <Type className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Layout Editorial Tipográfico</span>
                </div>

                <div className="space-y-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-muted">Título</span>
                    <input
                      type="text"
                      value={coverTitle}
                      disabled={busy}
                      onChange={(e) => setCoverTitle(e.target.value)}
                      placeholder="Título da obra"
                      className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-muted">Autor</span>
                    <input
                      type="text"
                      value={coverAuthor}
                      disabled={busy}
                      onChange={(e) => setCoverAuthor(e.target.value)}
                      placeholder="Nome do autor"
                      className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-muted">
                      Selo ou série (opcional)
                    </span>
                    <input
                      type="text"
                      value={coverImprint}
                      disabled={busy}
                      onChange={(e) => setCoverImprint(e.target.value)}
                      placeholder="Ex.: Coleção Clássicos · Vol. 1"
                      className="min-h-[44px] w-full rounded-[6px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-muted">
                    Tipografia local
                  </span>
                  <NativeSegmentedControl
                    ariaLabel="Fonte da capa editorial"
                    options={FONT_OPTIONS}
                    value={fontId}
                    onChange={(val) => {
                      hapticTap();
                      setFontId(val);
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-muted">
                    Paleta editorial (cor sólida)
                  </span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {EDITORIAL_COVER_PALETTES.map((pal) => {
                      const active = paletteId === pal.id;
                      return (
                        <button
                          key={pal.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            hapticTap();
                            setPaletteId(pal.id);
                          }}
                          className={`flex min-h-[44px] items-center gap-2 rounded-[6px] border px-2.5 text-left text-[11px] font-semibold transition-colors ${
                            active
                              ? 'border-accent bg-app text-ink'
                              : 'border-line bg-app/60 text-muted hover:text-ink'
                          }`}
                        >
                          <span
                            className="h-4 w-4 shrink-0 rounded-full border border-line"
                            style={{ backgroundColor: pal.background }}
                          />
                          <span className="truncate">{pal.label}</span>
                          {active && <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-accent" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-[12px] border border-line bg-card p-3">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleImageFileSelected}
                  className="hidden"
                  aria-label="Selecionar imagem para capa"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      hapticTap();
                      imageInputRef.current?.click();
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
                  >
                    <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{uploadedImageEl ? 'Trocar imagem' : 'Escolher imagem'}</span>
                  </button>

                  {uploadedImageEl && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        hapticTap();
                        setCropOffset({ x: 0, y: 0 });
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-app px-3 text-xs font-semibold text-muted hover:text-ink"
                    >
                      <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Centralizar</span>
                    </button>
                  )}
                </div>

                {uploadedFileName && (
                  <p className="flex items-center gap-1.5 text-[11px] text-subtle">
                    <Move className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                    <span className="truncate">
                      {uploadedFileName} — arraste a prévia acima para ajustar o recorte 2:3.
                    </span>
                  </p>
                )}

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-muted">
                    Acabamento de imagem
                  </span>
                  <NativeSegmentedControl
                    ariaLabel="Filtro de imagem da capa"
                    options={FILTER_OPTIONS}
                    value={imageFilter}
                    onChange={(val) => {
                      hapticTap();
                      setImageFilter(val);
                    }}
                  />
                </div>
              </div>
            )}

            {/* Opção EPUB: Substituir na Biblioteca ou Salvar como cópia */}
            {selectedBook && (
              <div className="space-y-2 rounded-[12px] border border-line bg-card p-3">
                {selectedBook.format === 'epub' && selectedBook.hasLocalFile ? (
                  <>
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Injetar capa no arquivo EPUB
                    </span>
                    <NativeSegmentedControl
                      ariaLabel="Modo de salvamento do EPUB com nova capa"
                      options={EPUB_SAVE_STRATEGY_OPTIONS}
                      value={epubSaveMode}
                      onChange={(val) => {
                        hapticTap();
                        setEpubSaveMode(val);
                      }}
                    />
                    <p className="text-[11px] leading-relaxed text-subtle">
                      A capa é embutida na pasta real do OPF (EPUB 3 + EPUB 2) sem duplicar o
                      manifest. Progresso, destaques e vocabulário são preservados ao substituir.
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] leading-relaxed text-subtle">
                    Para livros {String(selectedBook.format || '').toUpperCase()} (ou sem arquivo
                    local), a capa é atualizada localmente na Biblioteca sem modificar o arquivo
                    original.
                  </p>
                )}
              </div>
            )}

            {statusLabel && (
              <p className="text-xs font-medium text-ink" role="status">
                {statusLabel}
              </p>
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
          </>
        )}
      </div>
    </NativeSheet>
  );
}
