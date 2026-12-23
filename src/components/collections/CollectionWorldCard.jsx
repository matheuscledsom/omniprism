import {
  Bookmark,
  Check,
  ExternalLink,
  FolderMinus,
  PenLine,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Share2,
  Trash2,
} from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { inferDomainFromWork } from '../../config/domainConfig.js';
import { hapticSuccess, hapticTap } from '../../lib/haptics.js';
import { calculateWorkProgress } from '../../utils/backlogHelpers.js';
import { CoverImage } from '../CoverImage.jsx';
import { NativeContextMenu } from '../native/NativeContextMenu.jsx';
import { NativeGroupedList, NativeRow } from '../native/NativeGroupedList.jsx';
import { NativeSheet } from '../native/NativeSheet.jsx';
import {
  FOLDER_ROLE_OPTIONS,
  getShortWorkStatusLabel,
} from '../../lib/visualCollectionsModel.js';
import {
  buildFolderSurfaceTokens,
  extractAdaptiveTintFromCover,
} from '../../services/collectionPaletteService.js';

export const LONG_PRESS_DELAY_MS = 450;
export const LONG_PRESS_MOVE_THRESHOLD_PX = 8;

const ROLE_LABEL_MAP = new Map(FOLDER_ROLE_OPTIONS.map((r) => [r.id, r.label]));

export function formatShortTargetDate(isoDate) {
  if (!isoDate) return '';
  const match = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  const months = [
    'jan', 'fev', 'mar', 'abr', 'mai', 'jun',
    'jul', 'ago', 'set', 'out', 'nov', 'dez',
  ];
  const monthIdx = Math.max(0, Math.min(11, Number(match[2]) - 1));
  return `Até ${Number(match[3])} ${months[monthIdx]}`;
}

export function shouldCancelLongPressOnMove(startPoint, currentPoint) {
  if (!startPoint || !currentPoint) return false;
  const dx = Math.abs(Number(currentPoint.x || 0) - Number(startPoint.x || 0));
  const dy = Math.abs(Number(currentPoint.y || 0) - Number(startPoint.y || 0));
  return Math.hypot(dx, dy) > LONG_PRESS_MOVE_THRESHOLD_PX;
}

export function CoverQuickActionSheet({
  isOpen,
  work = null,
  folder = null,
  onClose,
  onOpenWork,
  onToggleComplete,
  onStartNow,
  onTogglePriority,
  onRemoveFromFolder,
}) {
  if (!isOpen || !work) return null;
  const status = String(work.status || 'queued').toLowerCase();
  const isCompleted = status === 'completed' || status === 'finished';
  const isQueued = !status || status === 'queued' || status === 'planned';
  const isManualFolder = folder?.kind === 'manual';
  const isPriority = Boolean(work.isPriority || work.progress_data?.isPriority);

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title={work.title || 'Ações da capa'}
      cancelLabel="Fechar"
      ariaLabel={`Ações rápidas para ${work.title || 'obra'}`}
    >
      <div data-testid="cover-quick-action-sheet">
        <NativeGroupedList header={folder?.name || 'Ações da obra'}>
          <NativeRow
            icon={isCompleted ? RotateCcw : Check}
            title={isCompleted ? 'Reabrir' : 'Concluir'}
            onClick={() => {
              hapticSuccess();
              onToggleComplete?.(work);
              onClose?.();
            }}
          />
          {isQueued && (
            <NativeRow
              icon={Play}
              title="Começar agora"
              onClick={() => {
                hapticSuccess();
                onStartNow?.(work);
                onClose?.();
              }}
            />
          )}
          <NativeRow
            icon={Bookmark}
            title={isPriority ? 'Remover da Fila Prioritária' : 'Próximo da Fila'}
            accessory={isPriority ? 'Prioritário' : null}
            onClick={() => {
              hapticSuccess();
              onTogglePriority?.(work);
              onClose?.();
            }}
          />
          <NativeRow
            icon={ExternalLink}
            title="Abrir ficha"
            showChevron
            onClick={() => {
              hapticTap();
              onClose?.();
              onOpenWork?.(work);
            }}
          />
          {isManualFolder && typeof onRemoveFromFolder === 'function' && (
            <NativeRow
              icon={FolderMinus}
              title="Tirar desta pasta"
              destructive
              onClick={() => {
                hapticTap();
                onRemoveFromFolder(work, folder);
                onClose?.();
              }}
            />
          )}
        </NativeGroupedList>
      </div>
    </NativeSheet>
  );
}

function StripCoverTile({
  work,
  isNextUp,
  isSquare,
  isLightTheme,
  accentColor,
  onShortTap,
  onLongPressOrContext,
}) {
  const pressTimerRef = useRef(null);
  const startPointRef = useRef(null);
  const longPressedRef = useRef(false);
  const movedDuringPressRef = useRef(false);

  const dom = inferDomainFromWork(work);
  const status = String(work.status || 'queued').toLowerCase();
  const isCompleted = status === 'completed' || status === 'finished';
  const isInProgress =
    status === 'playing' || status === 'in-progress' || status === 'rewatching';
  const isQueuedOrPaused = !isCompleted && !isInProgress;
  const shortLabel = getShortWorkStatusLabel(work, dom);
  const pct = isInProgress ? Math.max(8, Math.min(100, calculateWorkProgress(work) || 12)) : 0;

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    startPointRef.current = null;
  };

  useEffect(() => () => clearPressTimer(), []);

  const widthClass = isSquare
    ? 'w-[98px] sm:w-[114px]'
    : 'w-[94px] sm:w-[112px]';
  const aspectRatio = isSquare ? '1:1' : '2:3';

  const queuedDimStyle = isQueuedOrPaused
    ? {
        filter: isLightTheme ? 'saturate(0.72)' : 'saturate(0.65)',
        opacity: isLightTheme ? 0.74 : 0.58,
      }
    : undefined;

  const nextUpOutlineStyle = isNextUp
    ? {
        outline: `1.5px solid ${accentColor}`,
        outlineOffset: '2px',
      }
    : undefined;

  return (
    <button
      type="button"
      data-testid={`collection-cover-tile-${work.id}`}
      data-next-up={isNextUp ? 'true' : undefined}
      onClick={() => {
        if (movedDuringPressRef.current) {
          movedDuringPressRef.current = false;
          return;
        }
        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        hapticTap();
        onShortTap?.(work);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        clearPressTimer();
        longPressedRef.current = true;
        hapticTap();
        onLongPressOrContext?.(work);
      }}
      onPointerDown={(e) => {
        longPressedRef.current = false;
        movedDuringPressRef.current = false;
        clearPressTimer();
        startPointRef.current = { x: e.clientX, y: e.clientY };
        pressTimerRef.current = setTimeout(() => {
          longPressedRef.current = true;
          hapticTap();
          onLongPressOrContext?.(work);
        }, LONG_PRESS_DELAY_MS);
      }}
      onPointerMove={(e) => {
        if (!startPointRef.current) return;
        if (
          shouldCancelLongPressOnMove(startPointRef.current, {
            x: e.clientX,
            y: e.clientY,
          })
        ) {
          movedDuringPressRef.current = true;
          clearPressTimer();
        }
      }}
      onPointerUp={clearPressTimer}
      onPointerCancel={clearPressTimer}
      onPointerLeave={clearPressTimer}
      aria-label={`${work.title} (${shortLabel})`}
      style={nextUpOutlineStyle}
      className={`group relative shrink-0 snap-start rounded-[10px] text-left transition-opacity duration-150 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${widthClass}`}
    >
      <div
        className="relative overflow-hidden rounded-[10px] transition-[filter,opacity] duration-150 group-hover:!opacity-100 group-hover:!filter-none group-focus-visible:!opacity-100 group-focus-visible:!filter-none"
        style={queuedDimStyle}
      >
        <CoverImage
          work={work}
          alt={work.title}
          aspectRatio={aspectRatio}
          className="w-full rounded-[10px]"
        />

        {/* Degradê inferior firme e legível para o rótulo curto sem atropelar a arte */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-10"
          style={{
            background:
              'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.82) 100%)',
          }}
        />

        <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1 text-[10px] font-semibold leading-none text-white">
          <span className="inline-flex items-center gap-1 truncate">
            {isCompleted && <Check className="h-3 w-3 shrink-0" strokeWidth={2.2} />}
            <span className="truncate">{shortLabel}</span>
          </span>
        </div>

        {/* Barra de progresso fina (3px) colada na borda inferior quando em andamento */}
        {isInProgress && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-black/50"
          >
            <div
              className="h-full transition-all duration-200"
              style={{
                width: `${pct}%`,
                backgroundColor: accentColor,
              }}
            />
          </div>
        )}
      </div>
    </button>
  );
}

export const CollectionWorldCard = memo(function CollectionWorldCard({
  folder,
  metrics,
  isAutoUniverse = false,
  variant = 'strip',
  themeMode = 'dark',
  onOpenFolder,
  onEditFolder,
  onTogglePin,
  onShareFolder,
  onDeleteFolder,
  onAddWorksToFolder,
  onSelectWork,
  onToggleWorkComplete,
  onStartWorkNow,
  onToggleWorkPriority,
  onRemoveWorkFromFolder,
}) {
  const firstCoverUrl = useMemo(() => {
    const firstWithCover = (metrics?.orderedWorks || []).find((w) => w?.coverUrl);
    return firstWithCover?.coverUrl || '';
  }, [metrics?.orderedWorks]);

  const [adaptiveHex, setAdaptiveHex] = useState('');
  const [quickWork, setQuickWork] = useState(null);
  const stripRef = useRef(null);

  useEffect(() => {
    if (folder?.accentOverride) {
      setAdaptiveHex('');
      return undefined;
    }
    if (!firstCoverUrl) {
      setAdaptiveHex('');
      return undefined;
    }
    let active = true;
    extractAdaptiveTintFromCover(firstCoverUrl, folder?.worldScope || 'all')
      .then((res) => {
        if (active && res?.hex) setAdaptiveHex(res.hex);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [firstCoverUrl, folder?.accentOverride, folder?.worldScope]);

  const tokens = useMemo(
    () =>
      buildFolderSurfaceTokens(
        folder?.accentOverride || adaptiveHex,
        themeMode,
        folder?.worldScope || 'all'
      ),
    [folder?.accentOverride, adaptiveHex, themeMode, folder?.worldScope]
  );

  if (!folder || !metrics) return null;

  const isSquare = metrics.aspectVariant === 'square';
  const roleLabel = folder.role ? ROLE_LABEL_MAP.get(folder.role) || '' : '';
  const targetLabel = formatShortTargetDate(folder.targetDate);
  const showConditionalFooter = Boolean(
    !metrics.isCompleted && (targetLabel || metrics.inProgress > 0 || metrics.paceHint)
  );

  const menuItems = [
    {
      id: 'open',
      label: 'Abrir pasta',
      icon: ExternalLink,
      onSelect: () => onOpenFolder?.(folder, metrics),
    },
    ...(folder.kind === 'manual' && !isAutoUniverse
      ? [
          {
            id: 'edit',
            label: 'Editar',
            icon: PenLine,
            onSelect: () => onEditFolder?.(folder),
          },
          {
            id: 'pin',
            label: folder.pinned ? 'Desafixar' : 'Fixar no topo',
            icon: Pin,
            onSelect: () => onTogglePin?.(folder),
          },
        ]
      : []),
    {
      id: 'share',
      label: 'Compartilhar no Share Studio',
      icon: Share2,
      onSelect: () => onShareFolder?.(folder, metrics),
    },
    ...(folder.kind === 'manual' && !isAutoUniverse
      ? [
          {
            id: 'delete',
            label: 'Excluir pasta',
            icon: Trash2,
            destructive: true,
            onSelect: () => onDeleteFolder?.(folder),
          },
        ]
      : []),
  ];

  // Modo Alternativo: Mosaico 2x2 compacto
  if (variant === 'mosaic') {
    const mosaicWorks = metrics.orderedWorks.slice(0, 4);
    const gridClass =
      mosaicWorks.length <= 1
        ? 'grid-cols-1 grid-rows-1'
        : mosaicWorks.length === 2
          ? 'grid-cols-2 grid-rows-1'
          : 'grid-cols-2 grid-rows-2';

    return (
      <article
        data-testid={`collection-mosaic-card-${folder.id}`}
        style={{
          backgroundColor: tokens.solidBackground,
          borderColor: tokens.solidBorder,
          color: tokens.textColor,
        }}
        className="flex flex-col overflow-hidden rounded-[16px] border p-2.5 transition-transform duration-150"
      >
        <button
          type="button"
          onClick={() => {
            hapticTap();
            onOpenFolder?.(folder, metrics);
          }}
          className="group text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[10px]"
        >
          <div
            data-testid={`collection-mosaic-grid-${mosaicWorks.length}`}
            className={`grid gap-1 overflow-hidden rounded-[10px] bg-black/15 ${gridClass} ${
              isSquare ? 'aspect-square' : 'aspect-[4/5]'
            }`}
          >
            {mosaicWorks.length === 0 ? (
              <div
                className="flex h-full w-full items-center justify-center text-xs font-medium"
                style={{ color: tokens.mutedColor }}
              >
                Vazia
              </div>
            ) : (
              mosaicWorks.map((w) => (
                <div key={w.id} className="relative h-full w-full overflow-hidden">
                  <CoverImage
                    work={w}
                    alt={w.title}
                    aspectRatio={isSquare ? '1:1' : '2:3'}
                    className="h-full w-full object-cover"
                  />
                </div>
              ))
            )}
          </div>

          <div className="mt-2.5 space-y-1">
            <div className="flex items-start justify-between gap-1">
              <h3 className="line-clamp-2 min-w-0 flex-1 text-xs font-semibold leading-snug">
                {folder.name}
              </h3>
              {folder.pinned && (
                <Pin
                  className="mt-0.5 h-3 w-3 shrink-0"
                  style={{ color: tokens.accentColor }}
                  strokeWidth={1.75}
                />
              )}
            </div>
            <p
              className="text-[11px] font-medium tabular-nums"
              style={{ color: tokens.mutedColor }}
            >
              {metrics.completed} / {metrics.effectiveTotal} {metrics.countUnitLabel}
            </p>
            <div
              role="progressbar"
              aria-label={`Progresso de ${folder.name}`}
              aria-valuenow={metrics.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-[3px] w-full overflow-hidden rounded-full"
              style={{ backgroundColor: tokens.progressTrack }}
            >
              <div
                className="h-full rounded-full transition-all duration-200"
                style={{
                  width: `${metrics.percent}%`,
                  backgroundColor: tokens.progressFill,
                }}
              />
            </div>
          </div>
        </button>
      </article>
    );
  }

  // Modo Padrão: Cartão "Faixa de Capas" com efeito Peek
  const handleStripKeyDown = (e) => {
    const el = stripRef.current;
    if (!el) return;
    if (e.key === 'ArrowRight') {
      el.scrollBy({ left: 120, behavior: 'smooth' });
    } else if (e.key === 'ArrowLeft') {
      el.scrollBy({ left: -120, behavior: 'smooth' });
    }
  };

  return (
    <article
      data-testid={`collection-world-card-${folder.id}`}
      style={{
        backgroundColor: tokens.solidBackground,
        borderColor: tokens.solidBorder,
        color: tokens.textColor,
      }}
      className="space-y-3 rounded-[18px] border p-3.5 sm:p-4"
    >
      {/* Cabeçalho enxuto (sem emojis/ícones decorativos no título) */}
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            hapticTap();
            onOpenFolder?.(folder, metrics);
          }}
          className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[8px]"
        >
          <h3 className="truncate text-[15px] font-semibold leading-tight">
            {folder.name}
          </h3>
          <div
            className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums"
            style={{ color: tokens.mutedColor }}
          >
            <span>
              {metrics.completed} / {metrics.effectiveTotal} {metrics.countUnitLabel}
            </span>
            {roleLabel && (
              <span
                className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                style={{
                  borderColor: tokens.solidBorder,
                  color: tokens.accentColor,
                }}
              >
                {roleLabel}
              </span>
            )}
            {folder.pinned && (
              <span
                className="inline-flex items-center"
                aria-label="Pasta fixada"
                title="Fixada"
              >
                <Pin className="h-3 w-3" strokeWidth={1.75} style={{ color: tokens.accentColor }} />
              </span>
            )}
            {targetLabel && <span>{targetLabel}</span>}
          </div>
        </button>

        <NativeContextMenu
          triggerLabel={`Mais ações da pasta ${folder.name}`}
          items={menuItems}
        />
      </div>

      {/* Faixa Horizontal de Capas com efeito Peek */}
      <div
        ref={stripRef}
        data-testid={`collection-cover-strip-${folder.id}`}
        data-horizontal-carousel="true"
        onKeyDown={handleStripKeyDown}
        className="no-scrollbar -mx-1 flex items-stretch gap-2.5 overflow-x-auto px-1 pb-0.5 snap-x snap-proximity"
      >
        {metrics.orderedWorks.map((work) => (
          <StripCoverTile
            key={work.id}
            work={work}
            isNextUp={String(work.id) === metrics.nextUpWorkId}
            isSquare={isSquare}
            isLightTheme={tokens.isLight}
            accentColor={tokens.accentColor}
            onShortTap={onSelectWork}
            onLongPressOrContext={(w) => setQuickWork(w)}
          />
        ))}

        {folder.kind === 'manual' && !isAutoUniverse && typeof onAddWorksToFolder === 'function' && (
          <button
            type="button"
            data-testid={`collection-add-tile-${folder.id}`}
            onClick={() => {
              hapticTap();
              onAddWorksToFolder(folder);
            }}
            aria-label={`Adicionar obras em ${folder.name}`}
            style={{
              borderColor: tokens.solidBorder,
              color: tokens.mutedColor,
            }}
            className={`flex shrink-0 snap-start flex-col items-center justify-center gap-1 rounded-[10px] border border-dashed text-[11px] font-medium transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              isSquare
                ? 'aspect-square w-[98px] sm:w-[114px]'
                : 'aspect-[2/3] w-[94px] sm:w-[112px]'
            }`}
          >
            <Plus className="h-5 w-5" strokeWidth={1.75} style={{ color: tokens.accentColor }} />
            <span>Adicionar</span>
          </button>
        )}
      </div>

      {/* Barra Fina de Progresso */}
      <div
        role="progressbar"
        aria-label={`Progresso de ${folder.name}`}
        aria-valuenow={metrics.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-[4px] w-full overflow-hidden rounded-full"
        style={{ backgroundColor: tokens.progressTrack }}
      >
        <div
          className="h-full rounded-full transition-all duration-200"
          style={{
            width: `${metrics.percent}%`,
            backgroundColor: tokens.progressFill,
          }}
        />
      </div>

      {/* Rodapé estritamente condicional (zero "sem prazo" / "ainda não iniciada" / "0 pág. por dia") */}
      {showConditionalFooter && (
        <div
          data-testid={`collection-conditional-footer-${folder.id}`}
          className="flex items-center justify-between gap-2 text-[11px] font-medium tabular-nums"
          style={{ color: tokens.mutedColor }}
        >
          <span>{targetLabel || 'Em andamento'}</span>
          {metrics.paceHint && (
            <span style={{ color: tokens.accentColor }}>{metrics.paceHint}</span>
          )}
        </div>
      )}

      <CoverQuickActionSheet
        isOpen={Boolean(quickWork)}
        work={quickWork}
        folder={folder}
        onClose={() => setQuickWork(null)}
        onOpenWork={onSelectWork}
        onToggleComplete={onToggleWorkComplete}
        onStartNow={onStartWorkNow}
        onTogglePriority={onToggleWorkPriority}
        onRemoveFromFolder={onRemoveWorkFromFolder}
      />
    </article>
  );
});

export default CollectionWorldCard;
