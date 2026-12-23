import { Bookmark, Check, Star } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import {
  getStatusConfig,
  getWorkTypeLabel,
  inferDomainFromWork,
} from '../config/domainConfig';
import { getOneTapCardQuickAction } from '../lib/quickProgressMeta';
import { formatStarsNumber, resolveWorkRatingState } from '../lib/ratingModel';
import {
  calculateWorkProgress,
  getDisplayTitles,
} from '../utils/backlogHelpers';
import { CoverArt } from './CoverArt';

export const WorkCard = memo(function WorkCard({
  item,
  titleMode = 'bilingual',
  priority = false,
  selectionMode = false,
  selected = false,
  onSelectItem,
  onLongPressItem,
  onQuickTapProgress,
}) {
  const domain = inferDomainFromWork(item);
  const status = getStatusConfig(item.status, domain);
  const itemPct = calculateWorkProgress(item);
  const isInProgress = item.status === 'playing' || item.status === 'rewatching';
  const quickAction =
    isInProgress && !selectionMode && typeof onQuickTapProgress === 'function'
      ? getOneTapCardQuickAction(item)
      : null;
  const [justAdvanced, setJustAdvanced] = useState(false);
  const pressTimerRef = useRef(null);
  const feedbackTimerRef = useRef(null);
  const longPressedRef = useRef(false);
  const coverContainerRef = useRef(null);

  const titles = getDisplayTitles(item, titleMode);
  const creatorLabel =
    item.creator || item.director || item.studio || item.author || getWorkTypeLabel(item, domain);
  const ratingState = resolveWorkRatingState(item);
  const ratingBadgeValue =
    ratingState?.hasConfirmedRating && ratingState?.stars !== null
      ? formatStarsNumber(ratingState.stars)
      : null;

  useEffect(() => {
    return () => {
      if (pressTimerRef.current) {
        clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
    };
  }, []);

  const clearPress = () => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handleQuickTapClick = (e) => {
    e.stopPropagation();
    clearPress();
    if (!quickAction || typeof onQuickTapProgress !== 'function') return;
    onQuickTapProgress(item);
    setJustAdvanced(true);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setJustAdvanced(false);
    }, 650);
  };

  return (
    <div className="group relative flex flex-col text-left" style={{ contain: 'layout paint' }}>
      <div className="relative">
        <button
          type="button"
          onClick={() => {
            if (longPressedRef.current) {
              longPressedRef.current = false;
              return;
            }
            onSelectItem?.(item, coverContainerRef.current);
          }}
          onPointerDown={() => {
            if (!onLongPressItem) return;
            longPressedRef.current = false;
            clearPress();
            pressTimerRef.current = setTimeout(() => {
              longPressedRef.current = true;
              onLongPressItem(item);
            }, 520);
          }}
          onPointerUp={clearPress}
          onPointerCancel={clearPress}
          onPointerLeave={clearPress}
          aria-pressed={selectionMode ? selected : undefined}
          className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[6px]"
        >
          <div
            ref={coverContainerRef}
            data-cover-transition-origin="true"
            className="relative overflow-hidden rounded-[6px]"
          >
            <CoverArt
              item={item}
              compact
              priority={priority}
              aspectRatio={domain === 'music' ? '1:1' : '2:3'}
              className={`w-full rounded-[6px] transition-transform duration-150 motion-reduce:transition-none motion-reduce:transform-none group-hover:scale-[1.015] ${
                selected ? 'ring-2 ring-accent' : ''
              }`}
            />

            {ratingBadgeValue && (
              <span
                data-testid="work-card-cover-rating"
                aria-label={`Nota ${ratingBadgeValue} de 5`}
                className="pointer-events-none absolute right-1.5 top-2 inline-flex items-center gap-0.5 rounded-[6px] bg-black/75 px-1.5 py-0.5 text-[11px] font-semibold leading-none tabular-nums text-white"
              >
                <Star className="h-2.5 w-2.5 shrink-0 fill-current text-accent" strokeWidth={1.5} aria-hidden="true" />
                <span>{ratingBadgeValue}</span>
              </span>
            )}

            {/* Indicador fino de status no topo extremo (sem poluir a capa) */}
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-[2px]"
              style={{ backgroundColor: status?.color || 'transparent' }}
            />

            {selectionMode && (
              <span
                className={`absolute left-1.5 top-2 flex h-6 w-6 items-center justify-center rounded-[6px] border ${
                  selected
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-white/75 bg-black/60 text-white'
                }`}
              >
                {selected && <Check className="h-3.5 w-3.5" strokeWidth={2} />}
              </span>
            )}

            {!selectionMode && Boolean(item.isPriority || item.progress_data?.isPriority) && (
              <span
                data-testid="work-card-priority-badge"
                aria-label="Próximo da fila"
                title="Próximo da Fila"
                className="pointer-events-none absolute left-1.5 top-2 flex h-6 w-6 items-center justify-center rounded-[6px] bg-accent text-accent-ink shadow-sm"
              >
                <Bookmark className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
            )}

            {/* Barra de progresso na base somente quando em andamento */}
            {isInProgress && itemPct > 0 && (
              <div
                className="absolute inset-x-0 bottom-0 h-[3px] bg-black/50"
                aria-hidden="true"
              >
                <div
                  className="h-full bg-accent transition-all duration-200"
                  style={{ width: `${Math.min(100, itemPct)}%` }}
                />
              </div>
            )}
          </div>
        </button>

        {quickAction && (
          <button
            type="button"
            data-testid="work-card-quick-progress-btn"
            aria-label={quickAction.ariaLabel}
            onClick={handleQuickTapClick}
            className="absolute bottom-1 right-0.5 z-10 inline-flex min-h-[44px] min-w-[44px] items-end justify-end p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[8px]"
          >
            <span
              className={`inline-flex items-center gap-0.5 rounded-[6px] border px-2 py-0.5 text-[10px] font-semibold tabular-nums shadow-sm transition-colors ${
                justAdvanced
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-white/20 bg-black/75 text-white hover:border-accent'
              }`}
            >
              {justAdvanced ? (
                <Check className="h-3 w-3 shrink-0" strokeWidth={2.2} />
              ) : null}
              <span>{quickAction.label}</span>
            </span>
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={() => onSelectItem?.(item, coverContainerRef.current)}
        className="mt-2 space-y-0.5 px-0.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[6px]"
      >
        <p className="font-editorial line-clamp-2 text-[13px] font-semibold leading-snug text-ink transition-colors group-hover:text-accent">
          {titles.primary}
        </p>
        {titles.secondary && (
          <p className="truncate text-[10px] italic text-subtle">{titles.secondary}</p>
        )}
        <p className="truncate text-[11px] text-muted">{creatorLabel}</p>
      </button>
    </div>
  );
});
