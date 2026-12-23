import { ChevronDown, ChevronUp, FolderPlus, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { inferDomainFromWork } from '../../config/domainConfig.js';
import { hapticTap } from '../../lib/haptics.js';
import {
  buildUnifiedCollectionCards,
  detectUnlinkedSeriesCandidates,
} from '../../lib/visualCollectionsModel.js';
import { NativeEmptyState } from '../native/NativeEmptyState.jsx';
import { CollectionWorldCard } from './CollectionWorldCard.jsx';

export const COLLECTION_FILTER_CHIPS = Object.freeze([
  { id: 'all', label: 'Todas' },
  { id: 'books', label: 'Livros' },
  { id: 'cinema', label: 'Cinema & Séries' },
  { id: 'games', label: 'Games' },
  { id: 'music', label: 'Música' },
  { id: 'in_progress', label: 'Em andamento' },
  { id: 'completed', label: 'Completas' },
]);

const FOLDER_WINDOW_BATCH = 12;

function matchesFolderFilter(card, filterId) {
  if (!card?.folder || !card?.metrics) return false;
  const { folder, metrics } = card;
  if (filterId === 'all') return true;
  if (filterId === 'completed') return Boolean(metrics.isCompleted);
  if (filterId === 'in_progress') {
    return !metrics.isCompleted && (metrics.inProgress > 0 || metrics.completed > 0);
  }
  const works = metrics.orderedWorks || [];
  if (works.length === 0) {
    return folder.worldScope === filterId;
  }
  const targetDomain = filterId === 'books' ? 'reading' : filterId;
  return works.some((w) => inferDomainFromWork(w) === targetDomain);
}

export function CollectionsShelfView({
  visualFolders = [],
  legacyCollections = [],
  items = [],
  layoutVariant = 'strip',
  themeMode = 'dark',
  initialFilter = 'all',
  onOpenCreateFolder,
  onCreateFromSeriesCandidates,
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
  onSelectSmartCollection,
}) {
  const [activeFilter, setActiveFilter] = useState(initialFilter || 'all');
  const [completedOpen, setCompletedOpen] = useState(false);
  const [openLimit, setOpenLimit] = useState(FOLDER_WINDOW_BATCH);
  const [smartEngine, setSmartEngine] = useState(null);

  useEffect(() => {
    setActiveFilter(initialFilter || 'all');
    setOpenLimit(FOLDER_WINDOW_BATCH);
  }, [initialFilter]);

  useEffect(() => {
    let active = true;
    import('../../services/smartCollectionsEngine.js')
      .then((mod) => {
        if (active) setSmartEngine(mod);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const allCards = useMemo(
    () =>
      buildUnifiedCollectionCards(visualFolders, items, {
        includeLegacyCollections: legacyCollections,
      }),
    [visualFolders, items, legacyCollections]
  );

  const seriesCandidates = useMemo(
    () => detectUnlinkedSeriesCandidates(items, visualFolders),
    [items, visualFolders]
  );

  const smartCounts = useMemo(() => {
    if (!smartEngine) return {};
    return smartEngine.computeSmartCollectionCounts(items);
  }, [smartEngine, items]);

  const filterCounts = useMemo(() => {
    const counts = {};
    for (const chip of COLLECTION_FILTER_CHIPS) {
      counts[chip.id] = allCards.filter((c) => matchesFolderFilter(c, chip.id)).length;
    }
    return counts;
  }, [allCards]);

  const filteredCards = useMemo(
    () => allCards.filter((c) => matchesFolderFilter(c, activeFilter)),
    [allCards, activeFilter]
  );

  const pinnedCards = useMemo(
    () => filteredCards.filter((c) => Boolean(c.folder.pinned) && !c.metrics.isCompleted).slice(0, 3),
    [filteredCards]
  );

  const openCards = useMemo(() => {
    const pinnedIds = new Set(pinnedCards.map((c) => c.folder.id));
    return filteredCards
      .filter((c) => !c.metrics.isCompleted && !pinnedIds.has(c.folder.id))
      .sort((a, b) => {
        const tA = Date.parse(a.folder.updatedAt || a.folder.createdAt || '') || 0;
        const tB = Date.parse(b.folder.updatedAt || b.folder.createdAt || '') || 0;
        return tB - tA;
      });
  }, [filteredCards, pinnedCards]);

  const completedCards = useMemo(
    () => filteredCards.filter((c) => Boolean(c.metrics.isCompleted)),
    [filteredCards]
  );

  const completedOverallAverage = useMemo(() => {
    const ratings = completedCards
      .map((c) => c.metrics.averageRating)
      .filter((r) => typeof r === 'number' && Number.isFinite(r));
    if (ratings.length === 0) return null;
    return Math.round((ratings.reduce((s, n) => s + n, 0) / ratings.length) * 10) / 10;
  }, [completedCards]);

  useEffect(() => {
    setOpenLimit(FOLDER_WINDOW_BATCH);
  }, [activeFilter, layoutVariant]);

  const visibleOpenCards = openCards.slice(0, openLimit);
  const gridContainerClass =
    layoutVariant === 'mosaic'
      ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4'
      : 'space-y-4';

  const renderCard = (card) => (
    <div
      key={card.folder.id}
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: layoutVariant === 'mosaic' ? 'auto 220px' : 'auto 240px',
      }}
    >
      <CollectionWorldCard
        folder={card.folder}
        metrics={card.metrics}
        isAutoUniverse={card.isAutoUniverse}
        variant={layoutVariant}
        themeMode={themeMode}
        onOpenFolder={onOpenFolder}
        onEditFolder={onEditFolder}
        onTogglePin={onTogglePin}
        onShareFolder={onShareFolder}
        onDeleteFolder={onDeleteFolder}
        onAddWorksToFolder={onAddWorksToFolder}
        onSelectWork={onSelectWork}
        onToggleWorkComplete={onToggleWorkComplete}
        onStartWorkNow={onStartWorkNow}
        onToggleWorkPriority={onToggleWorkPriority}
        onRemoveWorkFromFolder={onRemoveWorkFromFolder}
      />
    </div>
  );

  return (
    <div className="space-y-4" data-testid="collections-shelf-view">
      {/* Categorização leve: filtros em 1 linha, zero dropdowns */}
      <div
        data-testid="collections-filter-chips"
        data-horizontal-carousel="true"
        className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5"
        role="tablist"
        aria-label="Filtrar pastas"
      >
        {COLLECTION_FILTER_CHIPS.map((chip) => {
          const active = activeFilter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                hapticTap();
                setActiveFilter(chip.id);
              }}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium tabular-nums transition-colors ${
                active
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-line bg-card text-muted hover:text-ink'
              }`}
            >
              <span>{chip.label}</span>
              <span className={`text-[11px] ${active ? 'opacity-90' : 'text-subtle'}`}>
                {filterCounts[chip.id] ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {/* Faixa compacta: 5 coleções inteligentes automáticas da v2.14.0 */}
      {smartEngine && typeof onSelectSmartCollection === 'function' && (
        <div className="space-y-1.5" data-testid="collections-smart-strip">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
            Automáticas
          </p>
          <div
            className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5"
            data-horizontal-carousel="true"
          >
            {smartEngine.SMART_COLLECTIONS.map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => {
                  hapticTap();
                  onSelectSmartCollection(sc.id);
                }}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[12px] border border-line bg-card px-3 text-xs font-medium tabular-nums text-ink transition-colors hover:border-accent"
              >
                <span>{sc.label}</span>
                <span className="text-[11px] text-subtle">{smartCounts[sc.id] ?? 0}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Estado vazio editorial */}
      {allCards.length === 0 ? (
        <div data-testid="collections-empty-state" className="space-y-3">
          <NativeEmptyState
            icon={FolderPlus}
            title="Crie sua primeira pasta"
            message="Agrupe sagas, trilhas temáticas, discografias ou metas por prazo com capas visuais."
            actionLabel="Criar primeira pasta"
            onAction={onOpenCreateFolder}
          />
          {seriesCandidates.length > 0 && typeof onCreateFromSeriesCandidates === 'function' && (
            <div className="flex justify-center">
              <button
                type="button"
                data-testid="collections-create-from-sagas-btn"
                onClick={() => {
                  hapticTap();
                  onCreateFromSeriesCandidates(seriesCandidates);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-card px-4 text-xs font-semibold text-accent hover:border-accent"
              >
                <Sparkles className="h-4 w-4" strokeWidth={1.6} />
                <span>Criar das suas sagas ({seriesCandidates.length})</span>
              </button>
            </div>
          )}
        </div>
      ) : filteredCards.length === 0 ? (
        <NativeEmptyState
          icon={FolderPlus}
          title="Nenhuma pasta neste filtro"
          message="Altere o filtro acima ou crie uma nova pasta."
          actionLabel="Ver todas"
          onAction={() => setActiveFilter('all')}
        />
      ) : (
        <div className="space-y-5">
          {/* Seção Fixadas (máx. 3) */}
          {pinnedCards.length > 0 && (
            <section className="space-y-2.5" data-testid="collections-pinned-section">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                Fixadas
              </h2>
              <div className={gridContainerClass}>{pinnedCards.map(renderCard)}</div>
            </section>
          )}

          {/* Seção Em aberto */}
          {openCards.length > 0 && (
            <section className="space-y-2.5" data-testid="collections-open-section">
              {pinnedCards.length > 0 && (
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                  Em aberto
                </h2>
              )}
              <div className={gridContainerClass}>{visibleOpenCards.map(renderCard)}</div>
              {openCards.length > visibleOpenCards.length && (
                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => setOpenLimit((prev) => prev + FOLDER_WINDOW_BATCH)}
                    className="min-h-[44px] rounded-[12px] border border-line bg-card px-4 text-xs font-semibold text-ink hover:border-accent"
                  >
                    Mostrar mais pastas ({openCards.length - visibleOpenCards.length} restantes)
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Seção recolhida Concluídas */}
          {completedCards.length > 0 && (
            <section
              data-testid="collections-completed-section"
              className="overflow-hidden rounded-[14px] border border-line bg-card"
            >
              <button
                type="button"
                aria-expanded={completedOpen}
                data-testid="collections-completed-toggle"
                onClick={() => {
                  hapticTap();
                  setCompletedOpen((v) => !v);
                }}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 text-xs font-semibold text-ink"
              >
                <span className="tabular-nums">
                  Concluídas ({completedCards.length}{' '}
                  {completedCards.length === 1 ? 'pasta' : 'pastas'}
                  {completedOverallAverage !== null
                    ? ` · média ${String(completedOverallAverage).replace('.', ',')}`
                    : ''}
                  )
                </span>
                {completedOpen ? (
                  <ChevronUp className="h-4 w-4 text-muted" strokeWidth={1.6} />
                ) : (
                  <ChevronDown className="h-4 w-4 text-muted" strokeWidth={1.6} />
                )}
              </button>

              {completedOpen && (
                <div className={`border-t border-line p-3 ${gridContainerClass}`}>
                  {completedCards.map(renderCard)}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export default CollectionsShelfView;
