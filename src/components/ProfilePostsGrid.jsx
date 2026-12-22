import {
  Camera,
  EyeOff,
  ImageOff,
  Layers,
  Pin,
  Plus,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { hapticTap } from '../lib/haptics';
import {
  MISSING_LOCAL_MEDIA_LABEL,
  countPostMedia,
  hasLocalPostMediaBlobs,
} from '../lib/profilePostMeta';
import { CoverArt } from './CoverArt';
import { NativeEmptyState } from './native/NativeEmptyState';

const INITIAL_GRID_WINDOW = 18;
const GRID_WINDOW_STEP = 18;

function getFirstCaptionLine(post) {
  const raw = String(post?.caption ?? post?.content ?? post?.title ?? '').trim();
  if (!raw) return '';
  return raw.split(/\r?\n/)[0].trim();
}

function PostGridTile({ post, linkedWork = null, onSelectPost }) {
  const firstMedia = Array.isArray(post?.media) && post.media.length > 0 ? post.media[0] : null;
  const mediaCount = countPostMedia(post);
  const isCarousel = mediaCount > 1;
  const hasLocalMedia = hasLocalPostMediaBlobs(post);
  const isMissingLocal = Boolean(post?.missingLocalMedia) || (mediaCount > 0 && !hasLocalMedia);
  const firstLine = getFirstCaptionLine(post);

  const directThumbUrl =
    typeof firstMedia?.url === 'string' && /^https?:\/\//i.test(firstMedia.url.trim())
      ? firstMedia.url.trim()
      : '';
  const [blobThumbUrl, setBlobThumbUrl] = useState('');

  // Cria ObjectURL sob demanda a partir da miniatura (ou Blob) e revoga no unmount/troca
  useEffect(() => {
    const sourceBlob = firstMedia?.thumb || firstMedia?.blob || null;
    if (
      sourceBlob &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    ) {
      const createdUrl = URL.createObjectURL(sourceBlob);
      setBlobThumbUrl(createdUrl);
      return () => {
        try {
          URL.revokeObjectURL(createdUrl);
        } catch {
          // Já revogado
        }
      };
    }

    setBlobThumbUrl('');
    return undefined;
  }, [firstMedia]);

  const thumbUrl = blobThumbUrl || directThumbUrl;
  const hasSpoiler = Boolean(post?.hasSpoiler);

  const ariaLabel = hasSpoiler
    ? linkedWork?.title
      ? `Abrir publicação com spoiler sobre ${linkedWork.title}`
      : 'Abrir publicação com alerta de spoiler'
    : firstLine
      ? `Abrir publicação: ${firstLine.slice(0, 60)}`
      : linkedWork?.title
        ? `Abrir publicação sobre ${linkedWork.title}`
        : 'Abrir publicação';

  return (
    <button
      type="button"
      data-testid={`profile-post-tile-${post.id}`}
      onClick={() => {
        hapticTap();
        onSelectPost?.(post);
      }}
      aria-label={ariaLabel}
      className="group relative aspect-square w-full overflow-hidden bg-card text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={firstLine || linkedWork?.title || 'Publicação'}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
        />
      ) : hasLocalMedia ? (
        <div
          aria-hidden="true"
          className="h-full w-full bg-elevated"
        />
      ) : isMissingLocal ? (
        <div
          data-testid="post-tile-missing-media"
          className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-elevated p-2.5 text-center"
        >
          <ImageOff className="h-5 w-5 text-subtle" strokeWidth={1.5} />
          <span className="line-clamp-2 text-[10px] leading-snug text-muted">
            {MISSING_LOCAL_MEDIA_LABEL}
          </span>
        </div>
      ) : firstLine ? (
        hasSpoiler ? (
          <div
            data-testid="post-tile-spoiler-mask"
            className="flex h-full w-full flex-col justify-between border border-line/60 bg-elevated p-2.5"
          >
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-accent">
                <EyeOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Spoilers</span>
              </span>
              <p className="text-[11px] font-medium leading-snug text-muted">
                Contém spoilers · Toque para abrir
              </p>
            </div>
            {linkedWork?.title && (
              <span className="truncate text-[10px] font-medium text-muted">
                {linkedWork.title}
              </span>
            )}
          </div>
        ) : (
          <div
            data-testid="post-tile-typographic"
            className="flex h-full w-full flex-col justify-between border border-line/60 bg-elevated p-2.5"
          >
            <p className="font-editorial line-clamp-4 text-xs font-semibold leading-snug text-ink">
              {firstLine}
            </p>
            {linkedWork?.title && (
              <span className="truncate text-[10px] font-medium text-muted">
                {linkedWork.title}
              </span>
            )}
          </div>
        )
      ) : linkedWork ? (
        <CoverArt
          item={linkedWork}
          compact
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          data-testid="post-tile-typographic"
          className="flex h-full w-full items-center justify-center bg-elevated p-2 text-center text-[11px] text-subtle"
        >
          Publicação
        </div>
      )}

      {isCarousel && (
        <span
          data-testid="post-tile-carousel-icon"
          aria-label={`Carrossel com ${mediaCount} imagens`}
          className="pointer-events-none absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white"
        >
          <Layers className="h-3.5 w-3.5" strokeWidth={1.75} />
        </span>
      )}
    </button>
  );
}

export function ProfilePostsGrid({
  pins = [],
  posts = [],
  items = [],
  onOpenPin,
  onOpenPost,
  onManagePins,
  onOpenComposer,
}) {
  const [visibleCount, setVisibleCount] = useState(INITIAL_GRID_WINDOW);
  const sentinelRef = useRef(null);

  const itemsById = useMemo(() => {
    const map = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      if (item?.id) map.set(item.id, item);
    }
    return map;
  }, [items]);

  // Renderização incremental leve por IntersectionObserver
  useEffect(() => {
    if (visibleCount >= posts.length) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setVisibleCount(posts.length);
      return undefined;
    }
    const target = sentinelRef.current;
    if (!target) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(posts.length, prev + GRID_WINDOW_STEP));
        }
      },
      { rootMargin: '240px 0px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [posts.length, visibleCount]);

  const visiblePosts = useMemo(
    () => (Array.isArray(posts) ? posts.slice(0, visibleCount) : []),
    [posts, visibleCount]
  );

  const hasAnyTile = pins.length > 0 || posts.length > 0;

  return (
    <div className="space-y-3" data-testid="profile-posts-tab-panel">
      {/* Barra discreta para gerenciar os Tops fixados (máx. 3) */}
      <div className="flex items-center justify-between gap-2 px-4 sm:px-6">
        <span className="text-xs tabular-nums text-subtle">
          {posts.length}{' '}
          {posts.length === 1 ? 'publicação' : 'publicações'}
          {pins.length > 0 ? ` · ${pins.length}/3 pins` : ''}
        </span>
        {onManagePins && (
          <button
            type="button"
            data-testid="profile-manage-pins-btn"
            onClick={() => {
              hapticTap();
              onManagePins();
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-medium text-accent transition-colors hover:bg-card"
          >
            <Pin className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>{pins.length > 0 ? 'Gerenciar Pins' : 'Fixar Tops'}</span>
          </button>
        )}
      </div>

      {!hasAnyTile ? (
        <div className="px-4 sm:px-6">
          <div className="rounded-[12px] border border-line bg-card">
            <NativeEmptyState
              icon={Camera}
              title="Seu feed pessoal está pronto"
              description="Publique fotos de leituras, sessões ou fixe seus Tops (até 3 pins) no início da grade."
              actionLabel={onOpenComposer ? 'Publicar agora' : undefined}
              onAction={onOpenComposer ? () => onOpenComposer(null) : undefined}
            />
          </div>
        </div>
      ) : (
        <>
          <div
            data-testid="profile-posts-grid"
            className="grid grid-cols-3 gap-0.5 sm:gap-1"
          >
            {/* 1. Tiles de Tops fixados (Pins) sempre no início da grade */}
            {pins.map((pin) => (
              <button
                key={pin.id}
                type="button"
                data-testid={`profile-pin-tile-${pin.id}`}
                onClick={() => {
                  hapticTap();
                  onOpenPin?.(pin);
                }}
                aria-label={`Abrir pin ${pin.title}`}
                className="group relative aspect-square w-full overflow-hidden bg-card text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {pin.coverWork ? (
                  <CoverArt
                    item={pin.coverWork}
                    compact
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-elevated p-2 text-center">
                    <Pin className="h-4 w-4 text-accent" strokeWidth={1.75} />
                    <span className="text-[11px] font-semibold text-ink">
                      {pin.title}
                    </span>
                  </div>
                )}

                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white"
                >
                  <Pin className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>

                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 px-2 pb-1.5 pt-5"
                  style={{
                    background:
                      'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.82) 100%)',
                  }}
                >
                  <p className="truncate text-[11px] font-semibold leading-tight text-white">
                    {pin.title}
                  </p>
                </div>
              </button>
            ))}

            {/* 2. Tiles de publicações */}
            {visiblePosts.map((post) => {
              const workId = post.workId ?? post.itemId ?? null;
              const linkedWork =
                (workId ? itemsById.get(workId) : null) || post.itemSnapshot || null;
              return (
                <PostGridTile
                  key={post.id}
                  post={post}
                  linkedWork={linkedWork}
                  onSelectPost={onOpenPost}
                />
              );
            })}
          </div>

          {visibleCount < posts.length && (
            <div ref={sentinelRef} className="flex justify-center py-3">
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((prev) =>
                    Math.min(posts.length, prev + GRID_WINDOW_STEP)
                  )
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-card px-4 text-xs font-medium text-ink"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Carregar mais publicações</span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
