import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  ImageOff,
  PenLine,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { hapticSuccess, hapticTap } from '../lib/haptics';
import {
  MISSING_LOCAL_MEDIA_LABEL,
  countPostMedia,
  hasLocalPostMediaBlobs,
} from '../lib/profilePostMeta';
import { CoverArt } from './CoverArt';
import { NativeSheet } from './native/NativeSheet';
import { shouldReduceNativeMotion } from './native/nativeHelpers';

function formatShortDateTime(isoString) {
  if (!isoString) return '';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(isoString));
  } catch {
    return '';
  }
}

export function PostDetailModal({
  post,
  profile,
  linkedItem = null,
  onClose,
  onSelectItem,
  onEditPost = null,
  onDeletePost,
  onAddComment = null,
  onDeleteComment = null,
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [spoilerRevealed, setSpoilerRevealed] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [blobUrlMap, setBlobUrlMap] = useState(() => new Map());
  const trackRef = useRef(null);
  const reducedMotion = shouldReduceNativeMotion(null);

  const rawMedia = useMemo(
    () => (Array.isArray(post?.media) ? post.media : []),
    [post?.media]
  );

  // Cria ObjectURLs sob demanda a partir dos Blobs no IndexedDB e revoga ao fechar/trocar
  useEffect(() => {
    setActiveIndex(0);
    setConfirmDeleteOpen(false);
    setSpoilerRevealed(false);
    if (!post) {
      setBlobUrlMap(new Map());
      return undefined;
    }

    const ownedUrls = [];
    const nextMap = new Map();
    rawMedia.forEach((entry, idx) => {
      const sourceBlob = entry?.blob || entry?.thumb || null;
      if (
        sourceBlob &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        const url = URL.createObjectURL(sourceBlob);
        ownedUrls.push(url);
        nextMap.set(entry.id || `slide-${idx}`, url);
      }
    });
    setBlobUrlMap(nextMap);

    return () => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        for (const u of ownedUrls) {
          try {
            URL.revokeObjectURL(u);
          } catch {
            // URL já revogada
          }
        }
      }
    };
  }, [post, rawMedia]);

  const slideUrls = useMemo(() => {
    return rawMedia
      .map((entry, idx) => {
        const key = entry?.id || `slide-${idx}`;
        const blobUrl = blobUrlMap.get(key) || '';
        const directUrl =
          typeof entry?.url === 'string' && /^https?:\/\//i.test(entry.url.trim())
            ? entry.url.trim()
            : '';
        const resolvedUrl = blobUrl || directUrl;
        if (!resolvedUrl) return null;
        return {
          id: key,
          type: entry?.type || 'image',
          url: resolvedUrl,
        };
      })
      .filter(Boolean);
  }, [rawMedia, blobUrlMap]);

  const scrollToSlide = (nextIdx) => {
    const clamped = Math.max(0, Math.min(Math.max(0, slideUrls.length - 1), nextIdx));
    setActiveIndex(clamped);
    const el = trackRef.current;
    if (el && el.clientWidth) {
      el.scrollTo({
        left: clamped * el.clientWidth,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    }
  };

  useEffect(() => {
    if (!post || slideUrls.length <= 1 || confirmDeleteOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        scrollToSlide(activeIndex + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        scrollToSlide(activeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post, slideUrls.length, activeIndex, confirmDeleteOpen]);

  if (!post) return null;

  const fallbackItem = linkedItem || post.itemSnapshot || null;
  const totalMediaCount = countPostMedia(post);
  const isMissingLocalMedia =
    Boolean(post.missingLocalMedia) ||
    (totalMediaCount > 0 && slideUrls.length === 0 && !hasLocalPostMediaBlobs(post));
  const captionText = String(post.caption ?? post.content ?? '').trim();

  const handleTrackScroll = () => {
    const el = trackRef.current;
    if (!el || !el.clientWidth) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    if (idx !== activeIndex) {
      setActiveIndex(Math.max(0, Math.min(slideUrls.length - 1, idx)));
    }
  };

  const handleConfirmDelete = async () => {
    hapticSuccess();
    await onDeletePost?.(post.id);
    setConfirmDeleteOpen(false);
    onClose?.();
  };

  const handleSubmitComment = (e) => {
    e.preventDefault();
    if (!commentText.trim() || !onAddComment) return;
    onAddComment(post.id, commentText);
    setCommentText('');
  };

  if (confirmDeleteOpen) {
    return (
      <NativeSheet
        isOpen
        onClose={() => setConfirmDeleteOpen(false)}
        title="Excluir publicação?"
        cancelLabel="Cancelar"
        ariaLabel="Confirmar exclusão da publicação"
      >
        <div className="space-y-4" data-testid="post-delete-confirm-sheet">
          <p className="text-xs leading-relaxed text-muted">
            Esta publicação e as imagens salvas neste aparelho serão removidas permanentemente.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(false)}
              className="min-h-[44px] flex-1 rounded-[10px] border border-line bg-card px-4 text-xs font-medium text-ink"
            >
              Manter
            </button>
            <button
              type="button"
              data-testid="post-confirm-delete-btn"
              onClick={handleConfirmDelete}
              className="min-h-[44px] flex-1 rounded-[10px] bg-rose-600 px-4 text-xs font-semibold text-white hover:opacity-90"
            >
              Excluir definitivamente
            </button>
          </div>
        </div>
      </NativeSheet>
    );
  }

  return (
    <NativeSheet
      isOpen
      onClose={onClose}
      title={profile?.handle || 'Publicação'}
      cancelLabel="Fechar"
      ariaLabel="Detalhes da publicação"
    >
      <div className="space-y-4" data-testid="post-detail-sheet">
        {/* Mídia / Carrossel com swipe horizontal */}
        {isMissingLocalMedia ? (
          <div
            data-testid="post-detail-missing-media"
            className="flex aspect-square w-full flex-col items-center justify-center gap-2.5 rounded-[12px] border border-dashed border-line bg-app p-6 text-center"
          >
            <ImageOff className="h-7 w-7 text-subtle" strokeWidth={1.5} />
            <p className="text-xs font-medium text-muted">
              {MISSING_LOCAL_MEDIA_LABEL}
            </p>
            <span className="text-[11px] tabular-nums text-subtle">
              {totalMediaCount}{' '}
              {totalMediaCount === 1 ? 'imagem registrada' : 'imagens registradas'} no backup
            </span>
          </div>
        ) : slideUrls.length > 0 ? (
          <div className="space-y-2" data-testid="post-detail-carousel">
            <div className="relative overflow-hidden rounded-[12px] border border-line bg-black">
              <div
                ref={trackRef}
                onScroll={handleTrackScroll}
                data-horizontal-carousel="true"
                className="flex snap-x snap-mandatory overflow-x-auto no-scrollbar"
              >
                {slideUrls.map((slide, idx) => (
                  <div
                    key={slide.id}
                    className="relative aspect-square w-full shrink-0 snap-center bg-black"
                  >
                    <img
                      src={slide.url}
                      alt={`Imagem ${idx + 1} de ${slideUrls.length}`}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-contain"
                    />
                    {slide.type === 'gif' && (
                      <span className="absolute left-2.5 top-2.5 rounded-[6px] bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-white">
                        GIF
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {slideUrls.length > 1 && (
                <>
                  {activeIndex > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        scrollToSlide(activeIndex - 1);
                      }}
                      aria-label="Imagem anterior"
                      className="absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                    >
                      <ChevronLeft className="h-5 w-5" strokeWidth={1.75} />
                    </button>
                  )}
                  {activeIndex < slideUrls.length - 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        scrollToSlide(activeIndex + 1);
                      }}
                      aria-label="Próxima imagem"
                      className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                    >
                      <ChevronRight className="h-5 w-5" strokeWidth={1.75} />
                    </button>
                  )}
                  <span
                    data-testid="post-carousel-counter"
                    className="absolute bottom-2.5 right-2.5 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-white"
                  >
                    {activeIndex + 1}/{slideUrls.length}
                  </span>
                </>
              )}
            </div>

            {slideUrls.length > 1 && (
              <div
                className="flex items-center justify-center gap-1.5"
                data-testid="post-carousel-dots"
              >
                {slideUrls.map((slide, idx) => (
                  <button
                    key={slide.id}
                    type="button"
                    onClick={() => scrollToSlide(idx)}
                    aria-label={`Ir para imagem ${idx + 1}`}
                    className={`h-2 rounded-full transition-all ${
                      activeIndex === idx ? 'w-5 bg-accent' : 'w-2 bg-line hover:bg-muted'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        ) : totalMediaCount === 0 && fallbackItem ? (
          <div className="mx-auto aspect-[2/3] w-40 overflow-hidden rounded-[10px] border border-line bg-app">
            <CoverArt item={fallbackItem} showTitle className="h-full w-full object-cover" />
          </div>
        ) : null}

        {/* Legenda, título opcional, obra vinculada e data */}
        <div className="space-y-2">
          {post.title && (
            <h3 className="font-editorial text-base font-semibold text-ink">
              {post.title}
            </h3>
          )}

          {captionText && (
            Boolean(post.hasSpoiler) && !spoilerRevealed ? (
              <button
                type="button"
                data-testid="post-spoiler-reveal-btn"
                onClick={() => {
                  hapticTap();
                  setSpoilerRevealed(true);
                }}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] border border-dashed border-accent/45 bg-app px-3.5 py-2.5 text-left text-xs font-semibold text-ink transition-colors hover:border-accent"
              >
                <span className="inline-flex items-center gap-2">
                  <EyeOff className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.6} />
                  <span>Contém spoilers — texto oculto por padrão</span>
                </span>
                <span className="text-accent">Toque para revelar</span>
              </button>
            ) : (
              <div className="space-y-1.5">
                {Boolean(post.hasSpoiler) && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-accent">
                      Alerta de spoiler
                    </span>
                    <button
                      type="button"
                      data-testid="post-spoiler-hide-btn"
                      onClick={() => {
                        hapticTap();
                        setSpoilerRevealed(false);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] px-2 text-[11px] font-medium text-muted hover:text-ink"
                    >
                      <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Ocultar spoiler</span>
                    </button>
                  </div>
                )}
                <p
                  data-testid="post-detail-caption"
                  className="whitespace-pre-wrap text-sm leading-relaxed text-ink"
                >
                  {captionText}
                </p>
              </div>
            )
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-subtle">
            {(linkedItem || post.itemTitle) ? (
              <button
                type="button"
                disabled={!linkedItem}
                data-testid="post-detail-linked-work"
                onClick={() => {
                  if (!linkedItem) return;
                  hapticTap();
                  onClose?.();
                  onSelectItem?.(linkedItem);
                }}
                className="inline-flex min-h-[44px] max-w-full items-center gap-1.5 rounded-[8px] border border-line bg-card px-2.5 text-xs font-medium text-accent hover:border-accent disabled:text-muted"
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">{linkedItem?.title || post.itemTitle}</span>
              </button>
            ) : (
              <span />
            )}

            <span className="text-[11px] tabular-nums text-subtle">
              {formatShortDateTime(post.createdAt)}
            </span>
          </div>
        </div>

        {/* Ações: Editar e Excluir (com confirmação) */}
        <div className="flex items-center gap-2 border-t border-line pt-3">
          {onEditPost && (
            <button
              type="button"
              data-testid="post-detail-edit-btn"
              onClick={() => {
                hapticTap();
                onEditPost(post);
              }}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-card px-3 text-xs font-semibold text-ink hover:border-muted"
            >
              <PenLine className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Editar</span>
            </button>
          )}
          {onDeletePost && (
            <button
              type="button"
              data-testid="post-detail-delete-btn"
              onClick={() => {
                hapticTap();
                setConfirmDeleteOpen(true);
              }}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-400 hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Excluir</span>
            </button>
          )}
        </div>

        {/* Notas privadas / atualizações (compatibilidade preservada) */}
        {onAddComment && (
          <div className="border-t border-line pt-3 space-y-2.5">
            {(post.comments || []).length > 0 && (
              <div className="space-y-2">
                {post.comments.map((comment) => (
                  <div
                    key={comment.id}
                    className="flex items-start justify-between gap-2 rounded-[10px] border border-line bg-app px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs leading-relaxed text-ink">{comment.text}</p>
                      <span className="mt-0.5 block text-[10px] text-subtle">
                        {formatShortDateTime(comment.createdAt)}
                      </span>
                    </div>
                    {onDeleteComment && (
                      <button
                        type="button"
                        onClick={() => onDeleteComment(post.id, comment.id)}
                        aria-label="Remover nota"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-subtle hover:text-rose-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleSubmitComment} className="flex gap-2">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Adicionar nota privada..."
                className="min-h-[44px] flex-1 rounded-[10px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                disabled={!commentText.trim()}
                aria-label="Salvar nota privada"
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] bg-accent text-accent-ink disabled:opacity-40"
              >
                <Send className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </form>
          </div>
        )}
      </div>
    </NativeSheet>
  );
}
