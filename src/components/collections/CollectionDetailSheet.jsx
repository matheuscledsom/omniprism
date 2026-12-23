import {
  ArrowDown,
  ArrowUp,
  Check,
  PenLine,
  Plus,
  Share2,
  Star,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { inferDomainFromWork } from '../../config/domainConfig.js';
import { hapticSuccess, hapticTap, hapticWarning } from '../../lib/haptics.js';
import {
  computeCollectionCardMetrics,
  FOLDER_ORDER_MODE_OPTIONS,
  getShortWorkStatusLabel,
  sortWorksForCollection,
} from '../../lib/visualCollectionsModel.js';
import {
  buildFolderSurfaceTokens,
  extractAdaptiveTintFromCover,
} from '../../services/collectionPaletteService.js';
import { CoverImage } from '../CoverImage.jsx';
import { NativeSegmentedControl } from '../native/NativeSegmentedControl.jsx';
import { NativeSheet } from '../native/NativeSheet.jsx';
import { formatShortTargetDate } from './CollectionWorldCard.jsx';

export function CollectionDetailSheet({
  isOpen,
  folder = null,
  items = [],
  isAutoUniverse = false,
  themeMode = 'dark',
  onClose,
  onSelectWork,
  onEditFolder,
  onAddWorks,
  onShareFolder,
  onDeleteFolder,
  onChangeOrderMode,
  onReorderWorks,
}) {
  const [innerFilter, setInnerFilter] = useState('all');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [adaptiveHex, setAdaptiveHex] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setInnerFilter('all');
    setConfirmDeleteOpen(false);
  }, [isOpen, folder?.id]);

  const itemsById = useMemo(() => {
    const map = new Map();
    for (const w of Array.isArray(items) ? items : []) {
      if (w?.id) map.set(String(w.id), w);
    }
    return map;
  }, [items]);

  const metrics = useMemo(
    () => (folder ? computeCollectionCardMetrics(folder, itemsById) : null),
    [folder, itemsById]
  );

  const firstCoverUrl = useMemo(() => {
    const found = (metrics?.orderedWorks || []).find((w) => w?.coverUrl);
    return found?.coverUrl || '';
  }, [metrics?.orderedWorks]);

  useEffect(() => {
    if (!isOpen || !folder || folder.accentOverride || !firstCoverUrl) {
      setAdaptiveHex('');
      return undefined;
    }
    let active = true;
    extractAdaptiveTintFromCover(firstCoverUrl, folder.worldScope || 'all')
      .then((res) => {
        if (active && res?.hex) setAdaptiveHex(res.hex);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, folder, firstCoverUrl]);

  const tokens = useMemo(
    () =>
      buildFolderSurfaceTokens(
        folder?.accentOverride || adaptiveHex,
        themeMode,
        folder?.worldScope || 'all'
      ),
    [folder?.accentOverride, adaptiveHex, themeMode, folder?.worldScope]
  );

  if (!isOpen || !folder || !metrics) return null;

  const orderMode = folder.orderMode || 'manual';
  const sortedWorks = sortWorksForCollection(metrics.orderedWorks, folder);
  const filteredWorks = sortedWorks.filter((w) => {
    const st = String(w.status || 'queued').toLowerCase();
    const isDone = st === 'completed' || st === 'finished';
    if (innerFilter === 'pending') return !isDone;
    if (innerFilter === 'completed') return isDone;
    return true;
  });

  const canManualReorder =
    folder.kind === 'manual' &&
    !isAutoUniverse &&
    orderMode === 'manual' &&
    innerFilter === 'all' &&
    typeof onReorderWorks === 'function';

  const handleMove = (idx, dir) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= filteredWorks.length) return;
    hapticTap();
    const nextIds = filteredWorks.map((w) => String(w.id));
    const [moved] = nextIds.splice(idx, 1);
    nextIds.splice(targetIdx, 0, moved);
    onReorderWorks(folder.id, nextIds);
  };

  const targetLabel = formatShortTargetDate(folder.targetDate);

  if (confirmDeleteOpen) {
    return (
      <NativeSheet
        isOpen
        onClose={() => setConfirmDeleteOpen(false)}
        title={`Excluir "${folder.name}"?`}
        cancelLabel="Cancelar"
        ariaLabel="Confirmar exclusão da pasta"
      >
        <div className="space-y-4" data-testid="collection-delete-confirm">
          <p className="text-xs leading-relaxed text-muted">
            Apenas a pasta será removida. As obras continuam na sua Estante normalmente.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(false)}
              className="min-h-[44px] flex-1 rounded-[12px] border border-line bg-card px-4 text-xs font-semibold text-ink"
            >
              Manter pasta
            </button>
            <button
              type="button"
              data-testid="collection-confirm-delete-btn"
              onClick={() => {
                hapticWarning();
                onDeleteFolder?.(folder.id);
                setConfirmDeleteOpen(false);
                onClose?.();
              }}
              className="min-h-[44px] flex-1 rounded-[12px] bg-rose-600 px-4 text-xs font-semibold text-white"
            >
              Excluir pasta
            </button>
          </div>
        </div>
      </NativeSheet>
    );
  }

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title={folder.name}
      cancelLabel="Fechar"
      ariaLabel={`Detalhes da pasta ${folder.name}`}
    >
      <div className="space-y-4" data-testid="collection-detail-sheet">
        {/* Cabeçalho tintado com métricas */}
        <div
          style={{
            backgroundColor: tokens.solidBackground,
            borderColor: tokens.solidBorder,
            color: tokens.textColor,
          }}
          className="space-y-2.5 rounded-[16px] border p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="text-xs font-semibold tabular-nums"
              style={{ color: tokens.mutedColor }}
            >
              {metrics.completed} / {metrics.effectiveTotal} {metrics.countUnitLabel} ·{' '}
              {metrics.percent}%
            </span>
            {metrics.averageRating !== null && (
              <span
                className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums"
                style={{ color: tokens.accentColor }}
              >
                <Star className="h-3.5 w-3.5" fill="currentColor" strokeWidth={1.5} />
                <span>{String(metrics.averageRating).replace('.', ',')}</span>
              </span>
            )}
          </div>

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
              className="h-full rounded-full"
              style={{
                width: `${metrics.percent}%`,
                backgroundColor: tokens.progressFill,
              }}
            />
          </div>

          {!metrics.isCompleted && (targetLabel || metrics.paceHint) && (
            <div
              className="flex items-center justify-between gap-2 text-[11px] font-medium tabular-nums"
              style={{ color: tokens.mutedColor }}
            >
              <span>{targetLabel || 'Em andamento'}</span>
              {metrics.paceHint && (
                <span style={{ color: tokens.accentColor }}>{metrics.paceHint}</span>
              )}
            </div>
          )}
        </div>

        {/* Ações enxutas da pasta */}
        <div className="flex flex-wrap items-center gap-2">
          {folder.kind === 'manual' && !isAutoUniverse && (
            <>
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onClose?.();
                  onAddWorks?.(folder);
                }}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-accent px-3 text-xs font-semibold text-accent-ink"
              >
                <Plus className="h-4 w-4" strokeWidth={1.75} />
                <span>Adicionar obras</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onClose?.();
                  onEditFolder?.(folder);
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] border border-line bg-card px-3.5 text-xs font-semibold text-ink"
              >
                <PenLine className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Editar</span>
              </button>
            </>
          )}
          <button
            type="button"
            data-testid="collection-detail-share-btn"
            onClick={() => {
              hapticTap();
              onClose?.();
              onShareFolder?.(folder, metrics);
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] border border-line bg-card px-3.5 text-xs font-semibold text-ink"
          >
            <Share2 className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
            <span>Compartilhar</span>
          </button>
        </div>

        {/* Filtro interno + Seletor de ordem */}
        <div className="space-y-2">
          <NativeSegmentedControl
            ariaLabel="Filtrar obras da pasta"
            value={innerFilter}
            onChange={setInnerFilter}
            options={[
              { value: 'all', label: `Todas (${sortedWorks.length})` },
              { value: 'pending', label: 'Faltando' },
              { value: 'completed', label: 'Concluídas' },
            ]}
          />

          {folder.kind === 'manual' && !isAutoUniverse && typeof onChangeOrderMode === 'function' && (
            <div
              className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
              data-horizontal-carousel="true"
            >
              <span className="shrink-0 text-[11px] font-semibold text-muted">Ordem:</span>
              {FOLDER_ORDER_MODE_OPTIONS.map((opt) => {
                const active = orderMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onChangeOrderMode(folder, opt.id);
                    }}
                    className={`min-h-[44px] shrink-0 rounded-full border px-3 text-xs font-medium ${
                      active
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-line bg-card text-muted hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Lista de obras na pasta */}
        <div className="space-y-2">
          {filteredWorks.length === 0 ? (
            <p className="rounded-[12px] border border-dashed border-line bg-card px-4 py-6 text-center text-xs text-muted">
              Nenhuma obra neste filtro.
            </p>
          ) : (
            filteredWorks.map((work, idx) => {
              const dom = inferDomainFromWork(work);
              const isMusic = dom === 'music';
              const shortStatus = getShortWorkStatusLabel(work, dom);
              const isDone =
                work.status === 'completed' || work.status === 'finished';
              return (
                <div
                  key={work.id}
                  data-testid={`collection-detail-work-${work.id}`}
                  className="flex items-center gap-3 rounded-[12px] border border-line bg-card p-2.5"
                >
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onClose?.();
                      onSelectWork?.(work);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <CoverImage
                      work={work}
                      alt={work.title}
                      aspectRatio={isMusic ? '1:1' : '2:3'}
                      className={`${isMusic ? 'w-11' : 'w-10'} shrink-0 rounded-[6px]`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-ink">
                        {work.title}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                        {isDone && (
                          <Check className="h-3 w-3 text-accent" strokeWidth={2} />
                        )}
                        <span>{shortStatus}</span>
                        {work.releaseYear && (
                          <span className="tabular-nums">· {work.releaseYear}</span>
                        )}
                      </p>
                    </div>
                  </button>

                  {canManualReorder && (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        aria-label={`Subir ${work.title}`}
                        data-testid={`collection-move-up-${work.id}`}
                        onClick={() => handleMove(idx, -1)}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-line bg-app text-ink disabled:opacity-30"
                      >
                        <ArrowUp className="h-4 w-4" strokeWidth={1.6} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === filteredWorks.length - 1}
                        aria-label={`Descer ${work.title}`}
                        data-testid={`collection-move-down-${work.id}`}
                        onClick={() => handleMove(idx, 1)}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-line bg-app text-ink disabled:opacity-30"
                      >
                        <ArrowDown className="h-4 w-4" strokeWidth={1.6} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Excluir pasta (apenas manuais) */}
        {folder.kind === 'manual' && !isAutoUniverse && typeof onDeleteFolder === 'function' && (
          <button
            type="button"
            data-testid="collection-detail-delete-btn"
            onClick={() => {
              hapticTap();
              setConfirmDeleteOpen(true);
            }}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[12px] border border-rose-500/35 bg-rose-500/10 px-4 text-xs font-semibold text-rose-400"
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.6} />
            <span>Excluir pasta</span>
          </button>
        )}
      </div>
    </NativeSheet>
  );
}

export default CollectionDetailSheet;
