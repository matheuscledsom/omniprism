import {
  AlertCircle,
  Camera,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  ImagePlus,
  Search,
  Share2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { domainConfig, inferDomainFromWork } from '../config/domainConfig';
import { hapticSuccess, hapticTap } from '../lib/haptics';
import {
  POST_MAX_IMAGES,
  processPostMediaFile,
  reorderPostMedia,
  validateMediaSelectionCount,
} from '../lib/profilePostMedia';
import { CoverArt } from './CoverArt';
import { NativeSheet } from './native/NativeSheet';
import { StarRatingDisplay } from './StarRatingPicker';

function buildDraftMediaPreview(entry) {
  if (!entry) return null;
  if (entry.previewUrl) return entry;
  const sourceBlob = entry.thumb || entry.blob || null;
  if (
    sourceBlob &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    return {
      ...entry,
      previewUrl: URL.createObjectURL(sourceBlob),
      ownsPreviewUrl: true,
    };
  }
  if (typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url.trim())) {
    return {
      ...entry,
      previewUrl: entry.url.trim(),
      ownsPreviewUrl: false,
    };
  }
  return {
    ...entry,
    previewUrl: '',
    ownsPreviewUrl: false,
  };
}

function revokeOwnedPreviews(list = []) {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  for (const entry of list) {
    if (entry?.ownsPreviewUrl && entry?.previewUrl) {
      try {
        URL.revokeObjectURL(entry.previewUrl);
      } catch {
        // URL já revogada
      }
    }
  }
}

export function JournalComposerModal({
  isOpen,
  onClose,
  items = [],
  initialItemId = null,
  initialCaption = '',
  initialHasSpoiler = false,
  editingPost = null,
  onPublish,
  onOpenShareStudio = null,
}) {
  const backlogItems = useMemo(() => {
    const active = (Array.isArray(items) ? items : []).filter(
      (item) => item && item.inBacklog !== false
    );
    return [...active].sort((a, b) => {
      if (a.status === 'playing' && b.status !== 'playing') return -1;
      if (b.status === 'playing' && a.status !== 'playing') return 1;
      return String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR');
    });
  }, [items]);

  const [selectedItemId, setSelectedItemId] = useState('');
  const [workSearchQuery, setWorkSearchQuery] = useState('');
  const [caption, setCaption] = useState('');
  const [title, setTitle] = useState('');
  const [hasSpoiler, setHasSpoiler] = useState(false);
  const [media, setMedia] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const mediaRef = useRef([]);
  const initializedSessionRef = useRef(null);
  mediaRef.current = media;

  // IMPORTANTE (Fase 4 B1): inicializa o rascunho APENAS quando o sheet abre ou muda de alvo
  // (novo post vs edição de post). NÃO depende de `items` / `backlogItems`, impedindo que
  // atualizações em segundo plano (sync, enriquecimento) zerem o texto ou as fotos escolhidas!
  const sessionKey = isOpen
    ? editingPost?.id
      ? `edit:${editingPost.id}`
      : `new:${initialItemId || ''}:${initialCaption || ''}:${initialHasSpoiler ? '1' : '0'}`
    : null;

  useEffect(() => {
    if (!isOpen) {
      initializedSessionRef.current = null;
      if (mediaRef.current.length > 0) {
        revokeOwnedPreviews(mediaRef.current);
        setMedia([]);
      }
      setErrorMessage('');
      setWorkSearchQuery('');
      setIsProcessing(false);
      setIsSaving(false);
      return;
    }

    if (initializedSessionRef.current === sessionKey) {
      return;
    }
    initializedSessionRef.current = sessionKey;

    revokeOwnedPreviews(mediaRef.current);

    if (editingPost) {
      setSelectedItemId(editingPost.workId || editingPost.itemId || '');
      setCaption(String(editingPost.caption ?? editingPost.content ?? ''));
      setTitle(String(editingPost.title || ''));
      setHasSpoiler(Boolean(editingPost.hasSpoiler));
      setWorkSearchQuery('');
      const existingMedia = Array.isArray(editingPost.media)
        ? editingPost.media.map(buildDraftMediaPreview).filter(Boolean)
        : [];
      setMedia(existingMedia);
      setErrorMessage('');
    } else {
      setSelectedItemId(initialItemId || '');
      setCaption(String(initialCaption || ''));
      setTitle('');
      setHasSpoiler(Boolean(initialHasSpoiler));
      setWorkSearchQuery('');
      setMedia([]);
      setErrorMessage('');
    }
  }, [isOpen, sessionKey, editingPost, initialItemId, initialCaption, initialHasSpoiler]);

  useEffect(() => {
    return () => {
      revokeOwnedPreviews(mediaRef.current);
    };
  }, []);

  const selectedItem =
    backlogItems.find((item) => item.id === selectedItemId) ?? null;

  const filteredBacklogItems = useMemo(() => {
    const q = String(workSearchQuery || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!q) return backlogItems;
    return backlogItems.filter((item) => {
      const hay = `${item.title || ''} ${item.originalTitle || ''} ${item.creator || item.author || item.director || ''}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [backlogItems, workSearchQuery]);

  const handleFilesSelected = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;

    setErrorMessage('');
    const countCheck = validateMediaSelectionCount(mediaRef.current.length, files.length);
    if (!countCheck.ok) {
      setErrorMessage(countCheck.error);
      return;
    }

    setIsProcessing(true);
    const errors = [];
    const added = [];

    try {
      const startOrder = mediaRef.current.length;
      for (let i = 0; i < files.length; i += 1) {
        try {
          const processed = await processPostMediaFile(files[i], {
            order: startOrder + added.length,
          });
          added.push(buildDraftMediaPreview(processed));
        } catch (err) {
          errors.push(
            err?.message || `Não foi possível processar "${files[i]?.name || 'imagem'}".`
          );
        }
      }

      if (added.length > 0) {
        hapticTap();
        setMedia((prev) =>
          [...prev, ...added].map((entry, idx) => ({ ...entry, order: idx }))
        );
      }
      if (errors.length > 0) {
        setErrorMessage(errors.join(' '));
      }
    } catch (err) {
      setErrorMessage(
        err?.message || 'Erro ao preparar as imagens selecionadas. Tente novamente.'
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleMoveSlide = (index, direction) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= media.length) return;
    hapticTap();
    setMedia((prev) => reorderPostMedia(prev, index, targetIndex));
  };

  const handleRemoveSlide = (slideId) => {
    hapticTap();
    setMedia((prev) => {
      const removed = prev.filter((slide) => slide.id === slideId);
      revokeOwnedPreviews(removed);
      return prev
        .filter((slide) => slide.id !== slideId)
        .map((entry, idx) => ({ ...entry, order: idx }));
    });
    setErrorMessage('');
  };

  const canPublish =
    !isProcessing &&
    !isSaving &&
    (media.length > 0 || caption.trim().length > 0 || title.trim().length > 0);

  const handleSubmit = async () => {
    if (!canPublish) {
      setErrorMessage('Adicione ao menos uma imagem ou escreva uma legenda para publicar.');
      return;
    }

    setErrorMessage('');
    setIsSaving(true);

    try {
      const cleanMedia = media.map((entry, idx) => ({
        id: entry.id,
        type: entry.type || 'image',
        mimeType: entry.mimeType || entry.blob?.type || 'image/jpeg',
        blob: entry.blob || null,
        thumb: entry.thumb || entry.blob || null,
        url: entry.url || null,
        w: entry.w || 0,
        h: entry.h || 0,
        order: idx,
      }));

      const payload = {
        id: editingPost?.id || null,
        workId: selectedItem?.id || null,
        itemId: selectedItem?.id || null,
        itemTitle: selectedItem?.title || '',
        itemSnapshot: selectedItem
          ? {
              id: selectedItem.id,
              title: selectedItem.title,
              author: selectedItem.author || selectedItem.creator || selectedItem.director || '',
              workType: selectedItem.workType || 'book',
              domain: selectedItem.domain || null,
              coverUrl: selectedItem.coverUrl || null,
              coverSources: Array.isArray(selectedItem.coverSources)
                ? selectedItem.coverSources
                : [],
              palette: selectedItem.palette,
              monogram: selectedItem.monogram,
              format: selectedItem[domainConfig.cardFields.primary],
            }
          : null,
        title: title.trim(),
        caption: caption.trim(),
        hasSpoiler: Boolean(hasSpoiler),
        media: cleanMedia,
      };

      const result = await onPublish?.(payload, { isEdit: Boolean(editingPost?.id) });
      if (result && result.ok === false) {
        setErrorMessage(result.error || 'Não foi possível salvar a publicação.');
        return;
      }

      hapticSuccess();
      onClose?.();
    } catch (err) {
      setErrorMessage(
        err?.message || 'Não foi possível salvar a publicação no aparelho.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const remainingSlots = Math.max(0, POST_MAX_IMAGES - media.length);

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title={editingPost ? 'Editar publicação' : 'Nova publicação'}
      cancelLabel="Cancelar"
      saveLabel={isSaving ? 'Salvando...' : editingPost ? 'Salvar' : 'Publicar'}
      onSave={handleSubmit}
      saveDisabled={!canPublish}
      ariaLabel={editingPost ? 'Editar publicação do perfil' : 'Criar nova publicação no perfil'}
    >
      <div className="space-y-4" data-testid="post-composer-sheet">
        {errorMessage && (
          <div
            role="alert"
            data-testid="post-composer-error"
            className="flex items-start gap-2 rounded-[10px] border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="leading-relaxed">{errorMessage}</span>
          </div>
        )}

        {/* Mídia (1–10 imagens) + reordenação */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">
              Imagens ({media.length}/{POST_MAX_IMAGES})
            </span>
            <span className="text-[11px] text-subtle">
              Até 10 fotos · GIF até 5 MB
            </span>
          </div>

          {media.length > 0 && (
            <div
              data-testid="composer-media-list"
              className="grid grid-cols-3 gap-2"
            >
              {media.map((slide, idx) => (
                <div
                  key={slide.id}
                  data-testid={`composer-media-item-${idx}`}
                  className="relative overflow-hidden rounded-[10px] border border-line bg-app"
                >
                  <div className="aspect-square w-full overflow-hidden bg-elevated">
                    {slide.previewUrl ? (
                      <img
                        src={slide.previewUrl}
                        alt={`Imagem ${idx + 1}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[11px] text-subtle">
                        Imagem {idx + 1}
                      </div>
                    )}
                  </div>

                  <span className="absolute left-1.5 top-1.5 rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                    {idx + 1}
                  </span>

                  <button
                    type="button"
                    onClick={() => handleRemoveSlide(slide.id)}
                    aria-label={`Remover imagem ${idx + 1}`}
                    className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>

                  {media.length > 1 && (
                    <div className="flex items-center justify-between border-t border-line bg-card px-1 py-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveSlide(idx, -1)}
                        aria-label={`Mover imagem ${idx + 1} para a esquerda`}
                        className="flex h-9 w-9 items-center justify-center rounded-[6px] text-muted hover:text-ink disabled:opacity-30"
                      >
                        <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === media.length - 1}
                        onClick={() => handleMoveSlide(idx, 1)}
                        aria-label={`Mover imagem ${idx + 1} para a direita`}
                        className="flex h-9 w-9 items-center justify-center rounded-[6px] text-muted hover:text-ink disabled:opacity-30"
                      >
                        <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isProcessing || remainingSlots === 0}
              onClick={() => fileInputRef.current?.click()}
              data-testid="composer-add-photos-btn"
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-accent/40 bg-accent/10 px-3 text-xs font-semibold text-accent transition-colors hover:bg-accent/20 disabled:opacity-45"
            >
              <ImagePlus className="h-4 w-4" strokeWidth={1.75} />
              <span>
                {isProcessing
                  ? 'Processando...'
                  : media.length > 0
                    ? 'Adicionar fotos'
                    : 'Escolher fotos'}
              </span>
            </button>

            <button
              type="button"
              disabled={isProcessing || remainingSlots === 0}
              onClick={() => cameraInputRef.current?.click()}
              aria-label="Tirar foto com a câmera"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-card px-3.5 text-xs font-medium text-ink transition-colors hover:border-muted disabled:opacity-45"
            >
              <Camera className="h-4 w-4" strokeWidth={1.75} />
              <span>Câmera</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleFilesSelected}
              className="hidden"
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFilesSelected}
              className="hidden"
            />
          </div>
        </div>

        {/* Prévia fiel na grade do Perfil antes de publicar */}
        {(media.length > 0 || selectedItem || caption.trim().length > 0) && (
          <div
            data-testid="journal-composer-preview"
            className="flex items-start gap-3 rounded-[12px] border border-line bg-card p-3"
          >
            <div className="relative h-20 w-16 shrink-0 overflow-hidden rounded-[8px] border border-line bg-elevated">
              {media[0]?.previewUrl ? (
                <img
                  src={media[0].previewUrl}
                  alt="Prévia da capa da publicação"
                  className="h-full w-full object-cover"
                />
              ) : selectedItem ? (
                <CoverArt item={selectedItem} compact className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center px-1 text-center text-[10px] font-medium text-subtle">
                  Nota
                </div>
              )}
              {media.length > 1 && (
                <span className="absolute bottom-1 right-1 rounded-full bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-white">
                  1/{media.length}
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-subtle">
                  Prévia na grade do Perfil
                </span>
                {selectedItem && (
                  <StarRatingDisplay work={selectedItem} size="sm" showNumeric />
                )}
              </div>
              {selectedItem && (
                <p className="font-editorial truncate text-xs font-semibold text-ink">
                  {selectedItem.title}
                </p>
              )}
              <p className="line-clamp-2 text-xs leading-relaxed text-muted">
                {caption.trim() || 'Sua legenda aparecerá aqui no feed do Perfil.'}
              </p>
            </div>
          </div>
        )}

        {/* Legenda opcional + contador discreto */}
        <label className="block">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">
              Legenda (opcional)
            </span>
            <span
              data-testid="composer-caption-counter"
              className="text-[11px] tabular-nums text-subtle"
            >
              {caption.length} / 1200
            </span>
          </div>
          <textarea
            rows={3}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            maxLength={1200}
            placeholder="Escreva uma legenda, mini-review ou destaque desta publicação..."
            data-testid="composer-caption-input"
            className="w-full resize-none rounded-[10px] border border-line bg-app px-3 py-2.5 text-sm leading-relaxed text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
          />
        </label>

        {/* Toggle opcional Contém Spoilers */}
        <div className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-card px-3.5 py-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <EyeOff className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
              <span>Contém spoilers</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-muted">
              Oculta o texto na grade e nos detalhes até tocar para revelar.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={hasSpoiler}
            aria-label="Contém spoilers"
            data-testid="composer-spoiler-toggle"
            onClick={() => {
              hapticTap();
              setHasSpoiler((prev) => !prev);
            }}
            className="inline-flex min-h-[44px] min-w-[56px] shrink-0 items-center justify-end"
          >
            <span
              className="relative inline-flex h-[31px] w-[51px] items-center rounded-full p-[2px] transition-colors"
              style={{
                backgroundColor: hasSpoiler
                  ? 'var(--native-accent)'
                  : 'var(--native-surface-fill)',
              }}
            >
              <span
                className="h-[27px] w-[27px] rounded-full bg-white shadow transition-transform"
                style={{
                  transform: hasSpoiler ? 'translateX(20px)' : 'translateX(0px)',
                }}
              />
            </span>
          </button>
        </div>

        {/* Vincular a uma obra com busca rápida instantânea */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-muted">
            Vincular a uma obra (opcional)
          </span>
          {backlogItems.length > 6 && (
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle"
                strokeWidth={1.6}
              />
              <input
                type="search"
                value={workSearchQuery}
                onChange={(e) => setWorkSearchQuery(e.target.value)}
                placeholder="Filtrar obra por título ou autor..."
                aria-label="Filtrar obra para vincular"
                data-testid="composer-work-search"
                className="min-h-[44px] w-full rounded-[10px] border border-line bg-app pl-8 pr-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            </div>
          )}
          <select
            value={selectedItemId}
            onChange={(e) => setSelectedItemId(e.target.value)}
            data-testid="composer-work-select"
            aria-label="Selecionar obra vinculada"
            className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
          >
            <option value="">Nenhuma obra vinculada</option>
            {selectedItem &&
              !filteredBacklogItems.some((item) => item.id === selectedItem.id) && (
                <option value={selectedItem.id}>{selectedItem.title}</option>
              )}
            {filteredBacklogItems.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </div>

        {/* Atalho unificado: transformar review em Cartão Editorial sem redigitar */}
        {selectedItem && typeof onOpenShareStudio === 'function' && (
          <button
            type="button"
            data-testid="composer-open-share-card-btn"
            onClick={() => {
              hapticTap();
              const reviewSeed = caption.trim() || String(selectedItem.notes || selectedItem.fichamento || '').trim();
              onClose?.();
              onOpenShareStudio({
                origin: 'work',
                domain: inferDomainFromWork(selectedItem),
                workId: selectedItem.id,
                initialCaption: reviewSeed,
              });
            }}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-line bg-card px-3 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
          >
            <Share2 className="h-4 w-4 text-accent" strokeWidth={1.6} />
            <span>Compartilhar Cartão de Review</span>
          </button>
        )}

        <p className="text-[11px] leading-relaxed text-subtle">
          As imagens ficam salvas localmente neste aparelho (IndexedDB). O backup v2 leva apenas os metadados.
        </p>
      </div>
    </NativeSheet>
  );
}
