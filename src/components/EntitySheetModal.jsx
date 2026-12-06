import { Check, Plus, RefreshCw, Search, User } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getStatusConfigForDomain,
  inferDomainFromWork,
  normalizeDomainId,
} from '../config/domainConfig';
import {
  buildEntityCompletenessPanelModel,
  computeEntityCompleteness,
  ENTITY_ROLE_LABELS,
  findCatalogWorksForEntity,
  getManualEntityMeta,
  saveManualEntityMeta,
} from '../lib/entityHelpers';
import { buildManualExternalIds } from '../lib/manualWorkLink';
import { formatStarsNumber } from '../lib/ratingModel';
import { searchCinemaMedia } from '../services/cinemaApi';
import { createUuid } from '../services/codiceDatabase';
import { fetchIgdbFranchiseGames } from '../services/gameDepthService';
import { searchWorksByDomain } from '../services/multiDomainSearchService';
import { fetchMusicBrainzArtistFullDiscography } from '../services/musicDepthService';
import { findCatalogDuplicate } from '../utils/catalogDraftHelpers';
import { CoverArt } from './CoverArt';
import { ResponsiveSheet } from './ResponsiveSheet';
import { StarRatingDisplay } from './StarRatingPicker';
import { NativeGroupedList } from './native/NativeGroupedList';
import { NativeStepper } from './native/NativeStepper';
import {
  computeEntityPersonalMetrics,
  discoverEntityCatalogWorks,
} from '../services/entityDiscoveryService';

const ENTITY_DEFAULT_WORK_TYPE = {
  reading: 'book',
  games: 'game',
  music: 'album',
  cinema: 'movie',
  animes: 'anime',
};

export function EntitySheetModal({
  entity = null,
  allItems = [],
  tmdbKey = '',
  onClose,
  onSelectWork,
  onQuickCatalogCandidate,
}) {
  const isOpen = Boolean(entity && entity.name);
  const entityName = String(entity?.name || '').trim();
  const entityRole = entity?.role || 'director';
  const entityDomain = normalizeDomainId(entity?.domain || 'cinema');
  const roleLabel = ENTITY_ROLE_LABELS[entityRole] || 'Entidade';

  const [externalResults, setExternalResults] = useState([]);
  const [externalSourceMeta, setExternalSourceMeta] = useState({
    label: null,
    isComplete: false,
  });
  const [loadingExternal, setLoadingExternal] = useState(false);
  const [externalError, setExternalError] = useState(false);
  const [entityMeta, setEntityMeta] = useState(null);
  const [editingTotal, setEditingTotal] = useState(false);
  const [totalInput, setTotalInput] = useState('');
  const [universeTotalInput, setUniverseTotalInput] = useState('');
  const [seriesInput, setSeriesInput] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showManualAddForm, setShowManualAddForm] = useState(false);
  const [manualTitle, setManualTitle] = useState('');
  const [manualYear, setManualYear] = useState('');
  const [manualVolume, setManualVolume] = useState('');
  const [manualSeries, setManualSeries] = useState('');
  const abortRef = useRef(null);

  const localData = useMemo(
    () =>
      isOpen
        ? findCatalogWorksForEntity(allItems, {
            name: entityName,
            role: entityRole,
            domain: 'all',
          })
        : { works: [], stats: { total: 0, completed: 0, averageStars: null } },
    [isOpen, allItems, entityName, entityRole]
  );

  useEffect(() => {
    if (!isOpen || !entityName) {
      setEntityMeta(null);
      setEditingTotal(false);
      setShowManualAddForm(false);
      return;
    }
    const stored = getManualEntityMeta({
      name: entityName,
      domain: entityDomain,
      role: entityRole,
    });
    setEntityMeta(stored);
    setTotalInput(stored?.mainSeriesTotal ? String(stored.mainSeriesTotal) : '');
    setUniverseTotalInput(stored?.universeTotal ? String(stored.universeTotal) : '');
    setSeriesInput(stored?.seriesName || '');
    setManualSeries(stored?.seriesName || '');
    setStatusFilter('all');
    setEditingTotal(false);
    setShowManualAddForm(false);
    setManualTitle('');
    setManualYear('');
    setManualVolume('');
  }, [isOpen, entityName, entityDomain, entityRole]);

  const panelModel = useMemo(
    () =>
      buildEntityCompletenessPanelModel({
        entity: { name: entityName, domain: entityDomain, role: entityRole },
        localWorks: localData.works,
        externalWorks: externalResults,
        manualMeta: entityMeta,
        sourceLabel: externalSourceMeta.label,
        sourceIsComplete: externalSourceMeta.isComplete,
      }),
    [entityName, entityDomain, entityRole, localData.works, externalResults, entityMeta, externalSourceMeta]
  );

  const completeness = panelModel.completeness || computeEntityCompleteness({
    works: localData.works,
    mainSeriesTotal: entityMeta?.mainSeriesTotal ?? null,
    universeTotal: entityMeta?.universeTotal ?? null,
  });

  const queueActionLabel = entityDomain === 'reading' ? 'Quero ler' : 'Na fila';

  const handleSaveEntityTotal = (event) => {
    event?.preventDefault();
    const parsed = Number(String(totalInput || '').trim());
    const validTotal = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
    const parsedUni = Number(String(universeTotalInput || '').trim());
    const validUni = Number.isFinite(parsedUni) && parsedUni > 0 ? Math.round(parsedUni) : null;
    const saved = saveManualEntityMeta(
      { name: entityName, domain: entityDomain, role: entityRole },
      {
        mainSeriesTotal: validTotal,
        universeTotal: validUni,
        seriesName: seriesInput.trim(),
      }
    );
    setEntityMeta(saved);
    setTotalInput(saved?.mainSeriesTotal ? String(saved.mainSeriesTotal) : '');
    setUniverseTotalInput(saved?.universeTotal ? String(saved.universeTotal) : '');
    setEditingTotal(false);
  };

  const handleClearEntityTotal = () => {
    const saved = saveManualEntityMeta(
      { name: entityName, domain: entityDomain, role: entityRole },
      { mainSeriesTotal: null, universeTotal: null, seriesName: seriesInput.trim() }
    );
    setEntityMeta(saved);
    setTotalInput('');
    setUniverseTotalInput('');
    setEditingTotal(false);
  };

  const handleCreateManualMissingWork = (event) => {
    event?.preventDefault();
    const cleanTitle = manualTitle.trim();
    if (!cleanTitle || !onQuickCatalogCandidate) return;
    const parsedYear = Number(String(manualYear || '').trim());
    const cleanYear =
      Number.isFinite(parsedYear) && parsedYear >= 1000 && parsedYear <= 2100
        ? Math.round(parsedYear)
        : null;
    const manualId = createUuid();
    const cleanSeries = manualSeries.trim() || entityMeta?.seriesName || '';
    const cleanVolume = manualVolume.trim();

    onQuickCatalogCandidate({
      id: manualId,
      domain: entityDomain,
      workType: ENTITY_DEFAULT_WORK_TYPE[entityDomain] || 'book',
      title: cleanTitle,
      creator: entityName,
      director: entityName,
      author: entityDomain === 'reading' ? entityName : undefined,
      releaseYear: cleanYear,
      franchiseName: cleanSeries || undefined,
      seriesVolume: cleanVolume || undefined,
      status: 'queued',
      isWishlist: true,
      inBacklog: true,
      isManual: true,
      ids: buildManualExternalIds(manualId),
      sourceBadge: 'Cadastro manual',
    });

    setManualTitle('');
    setManualYear('');
    setManualVolume('');
    setShowManualAddForm(false);
  };

  useEffect(() => {
    if (!isOpen || entityName.length < 2) {
      setExternalResults([]);
      setLoadingExternal(false);
      setExternalError(false);
      return undefined;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setExternalResults([]);
      setLoadingExternal(false);
      setExternalError(false);
      setExternalSourceMeta({ label: 'Modo offline', isComplete: false });
      return undefined;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingExternal(true);
    setExternalError(false);
    setExternalResults([]);
    setExternalSourceMeta({ label: null, isComplete: false });

    const run = async () => {
      try {
        if (entityDomain === 'music') {
          const mbDiscog = await fetchMusicBrainzArtistFullDiscography(entityName, {
            signal: controller.signal,
          }).catch(() => null);
          if (!controller.signal.aborted && mbDiscog?.available && mbDiscog.allReleases.length > 0) {
            setExternalResults(mbDiscog.allReleases);
            setExternalSourceMeta({ label: 'MusicBrainz', isComplete: true });
            return;
          }
          const res = await searchWorksByDomain('music', entityName, {
            signal: controller.signal,
            mediaTypeFilter: 'all',
          });
          if (!controller.signal.aborted) {
            setExternalResults((res.results || []).slice(0, 18));
            setExternalSourceMeta({
              label: (res.usedSources || [])[0] || null,
              isComplete: false,
            });
          }
        } else if (entityDomain === 'games') {
          const igdbFran = await fetchIgdbFranchiseGames(entityName, {
            signal: controller.signal,
          }).catch(() => null);
          if (!controller.signal.aborted && igdbFran?.available && igdbFran.games.length > 0) {
            setExternalResults(igdbFran.games);
            setExternalSourceMeta({ label: igdbFran.source || 'IGDB', isComplete: true });
            return;
          }
          const res = await searchWorksByDomain('games', entityName, {
            signal: controller.signal,
            mediaTypeFilter: 'all',
          });
          if (!controller.signal.aborted) {
            setExternalResults((res.results || []).slice(0, 18));
            setExternalSourceMeta({
              label: (res.usedSources || [])[0] || null,
              isComplete: false,
            });
          }
        } else if (entityDomain === 'cinema') {
          if (entityRole === 'director' || entityRole === 'studio') {
            const discovered = await discoverEntityCatalogWorks({
              name: entityName,
              role: entityRole,
              domain: entityDomain,
              tmdbKey,
              signal: controller.signal,
            });
            if (!controller.signal.aborted && discovered.ok && discovered.results.length > 0) {
              setExternalResults(discovered.results.slice(0, 24));
              setExternalSourceMeta({
                label: discovered.sourceLabel || 'TMDB / AniList',
                isComplete: Boolean(discovered.isComplete),
              });
              return;
            }
            if (!controller.signal.aborted && discovered.disabled) {
              setExternalResults([]);
              setExternalSourceMeta({
                label: discovered.sourceLabel ? `${discovered.sourceLabel} (desativada)` : null,
                isComplete: false,
              });
              return;
            }
          }
          const res = await searchCinemaMedia(entityName, {
            filter: 'all',
            tmdbApiKey: tmdbKey,
            signal: controller.signal,
            onPartialResults: (p) => {
              if (!controller.signal.aborted && Array.isArray(p?.results)) {
                setExternalResults(p.results.slice(0, 18));
                setLoadingExternal(false);
              }
            },
          });
          if (!controller.signal.aborted) {
            setExternalResults((res.results || []).slice(0, 18));
            setExternalSourceMeta({ label: 'TMDB / Wikidata', isComplete: false });
          }
        } else {
          const res = await searchWorksByDomain(entityDomain, entityName, {
            signal: controller.signal,
            mediaTypeFilter: 'all',
            onPartialResults: (p) => {
              if (!controller.signal.aborted && Array.isArray(p?.results)) {
                setExternalResults(p.results.slice(0, 18));
                setLoadingExternal(false);
              }
            },
          });
          if (!controller.signal.aborted) {
            setExternalResults((res.results || []).slice(0, 18));
            setExternalSourceMeta({
              label: (res.usedSources || []).join(' · ') || 'Google Books / Open Library',
              isComplete: false,
            });
          }
        }
      } catch (err) {
        if (err?.name !== 'AbortError' && !controller.signal.aborted) {
          setExternalError(true);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingExternal(false);
        }
      }
    };

    run();
    return () => {
      controller.abort();
    };
  }, [isOpen, entityName, entityDomain, tmdbKey]);

  const uncatalogedExternal = useMemo(
    () =>
      externalResults.filter(
        (cand) => !findCatalogDuplicate(cand, allItems)
      ),
    [externalResults, allItems]
  );

  const personalMetrics = useMemo(
    () =>
      computeEntityPersonalMetrics(localData.works, {
        totalKnown:
          completeness.mainline.total ??
          (externalSourceMeta.isComplete
            ? localData.works.length + uncatalogedExternal.length
            : null),
      }),
    [localData.works, completeness.mainline.total, externalSourceMeta.isComplete, uncatalogedExternal.length]
  );

  return (
    <ResponsiveSheet
      isOpen={isOpen}
      onClose={onClose}
      title={entityName}
      subtitle={`${roleLabel} · ${localData.stats.total} no catálogo · ${localData.stats.completed} concluída(s)${
        personalMetrics.averageStarsPtBr
          ? ` · média ${personalMetrics.averageStarsPtBr}`
          : ''
      }`}
      icon={User}
      ariaLabel={`Página da entidade ${entityName}`}
    >
      <div className="space-y-5 p-1" data-testid="entity-sheet-modal">
        {/* Métricas pessoais da Entidade (Diretor / Estúdio / Autor) em tabular-nums */}
        <section
          data-testid="entity-personal-metrics"
          aria-label={`Métricas pessoais para ${entityName}`}
          className="grid grid-cols-2 gap-2 text-xs tabular-nums sm:grid-cols-4"
        >
          <div className="rounded-[10px] border border-line bg-card p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-subtle">No catálogo</p>
            <p className="mt-0.5 text-base font-semibold text-ink">
              {personalMetrics.totalCataloged}
            </p>
          </div>
          <div className="rounded-[10px] border border-line bg-card p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-subtle">Concluídos</p>
            <p className="mt-0.5 text-base font-semibold text-ink">
              {personalMetrics.completedCount}
            </p>
          </div>
          <div className="rounded-[10px] border border-line bg-card p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-subtle">Completude</p>
            <p className="mt-0.5 text-base font-semibold text-accent">
              {personalMetrics.completenessPct}%
            </p>
          </div>
          <div className="rounded-[10px] border border-line bg-card p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-subtle">Nota média</p>
            <p className="mt-0.5 text-base font-semibold text-ink">
              {personalMetrics.averageStarsPtBr || '—'}
            </p>
          </div>
        </section>

        {/* Obras já catalogadas no acervo local (NativeGroupedList) */}
        <NativeGroupedList header={`No seu catálogo (${localData.works.length})`}>
          {localData.works.length === 0 ? (
            <p className="px-3.5 py-3 text-xs text-muted">
              Nenhuma obra associada a {entityName} no seu catálogo ainda.
            </p>
          ) : (
            localData.works.map((work) => {
              const wDomain = inferDomainFromWork(work);
              const st = getStatusConfigForDomain(work.status, wDomain);
              return (
                <button
                  key={work.id}
                  type="button"
                  onClick={() => {
                    onClose?.();
                    onSelectWork?.(work);
                  }}
                  className="flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-left hover:opacity-90"
                >
                  <CoverArt
                    item={work}
                    compact
                    className={`w-10 shrink-0 rounded-[6px] ${
                      wDomain === 'music' ? 'aspect-square' : 'aspect-[2/3]'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-editorial truncate text-sm font-semibold text-ink">
                      {work.title}
                    </p>
                    <p className="text-xs tabular-nums text-muted">
                      {[work.releaseYear || null, st?.label || null].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <StarRatingDisplay work={work} size="sm" showNumeric />
                </button>
              );
            })
          )}
        </NativeGroupedList>

        {/* Painel de Completude unificado (Linha Principal + Universo Completo somente quando o total é conhecido) */}
        <section
          className="rounded-[8px] border border-line bg-surface p-3 space-y-2.5"
          data-testid="entity-completeness-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                Completude{entityMeta?.seriesName ? ` · ${entityMeta.seriesName}` : ''}
                {panelModel.sourceLabel ? ` · ${panelModel.sourceLabel}` : ''}
              </h3>
              <p className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                {completeness.mainline.displayLabel}
              </p>
              {(!completeness.universe.isOpenEnded || panelModel.groups.length > 1) && (
                <p className="text-xs tabular-nums text-muted">
                  {completeness.universe.displayLabel}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setEditingTotal((prev) => !prev)}
              className="inline-flex min-h-[44px] items-center rounded-[6px] border border-line bg-card px-3 text-xs font-semibold text-ink hover:border-muted"
            >
              {editingTotal
                ? 'Fechar'
                : completeness.mainline.isOpenEnded
                  ? 'Definir total'
                  : 'Editar total'}
            </button>
          </div>

          {!completeness.mainline.isOpenEnded && typeof completeness.mainline.pct === 'number' && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-void">
              <div
                className="h-full rounded-full bg-accent transition-all"
                style={{ width: `${Math.min(100, completeness.mainline.pct)}%` }}
              />
            </div>
          )}

          {editingTotal && (
            <form onSubmit={handleSaveEntityTotal} className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3">
              <div className="flex items-center justify-between gap-2 rounded-[10px] border border-line bg-void px-3 py-2">
                <span className="text-xs text-muted">Total Linha Principal</span>
                <NativeStepper
                  label="Total Linha Principal"
                  value={Number(totalInput) || 0}
                  min={0}
                  max={999}
                  step={1}
                  largeStep={5}
                  formatValue={(v) => (v > 0 ? String(v) : '—')}
                  onChange={(val) => setTotalInput(val > 0 ? String(val) : '')}
                />
              </div>
              <div className="flex items-center justify-between gap-2 rounded-[10px] border border-line bg-void px-3 py-2">
                <span className="text-xs text-muted">Total Universo</span>
                <NativeStepper
                  label="Total Universo"
                  value={Number(universeTotalInput) || 0}
                  min={0}
                  max={9999}
                  step={1}
                  largeStep={5}
                  formatValue={(v) => (v > 0 ? String(v) : '—')}
                  onChange={(val) => setUniverseTotalInput(val > 0 ? String(val) : '')}
                />
              </div>
              <label className="block space-y-1">
                <span className="text-xs text-muted">Nome da saga (opcional)</span>
                <input
                  type="text"
                  value={seriesInput}
                  onChange={(e) => setSeriesInput(e.target.value)}
                  placeholder="Ex.: Linha principal"
                  className="min-h-[44px] w-full rounded-[6px] border border-line bg-void px-3 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                />
              </label>
              <div className="flex items-center gap-2 sm:col-span-3">
                <button
                  type="submit"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-accent px-3.5 text-xs font-semibold text-on-accent"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Salvar total</span>
                </button>
                {(!completeness.mainline.isOpenEnded || !completeness.universe.isOpenEnded) && (
                  <button
                    type="button"
                    onClick={handleClearEntityTotal}
                    className="inline-flex min-h-[44px] items-center rounded-[6px] border border-line bg-card px-3 text-xs font-semibold text-muted hover:text-ink"
                  >
                    Manter total aberto
                  </button>
                )}
              </div>
            </form>
          )}

          {/* Filtros Concluídas · No catálogo · Faltantes + agrupamento por Saga/Cronologia/Tipo */}
          {panelModel.groups.length > 0 && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filtrar obras da entidade">
                {[
                  { id: 'all', label: `Todas (${panelModel.allItems.length})` },
                  { id: 'completed', label: `Concluídas (${panelModel.completedItems.length})` },
                  { id: 'in_catalog', label: `No catálogo (${panelModel.inCatalogItems.length})` },
                  { id: 'missing', label: `Faltantes (${panelModel.missingItems.length})` },
                ].map((tab) => {
                  const active = statusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStatusFilter(tab.id)}
                      className={`min-h-[44px] rounded-[6px] border px-2.5 text-xs font-medium tabular-nums ${
                        active
                          ? 'border-accent bg-accent text-on-accent'
                          : 'border-line bg-card text-muted hover:text-ink'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3">
                {panelModel.groups.map((grp) => {
                  const filtered =
                    statusFilter === 'all'
                      ? grp.items
                      : grp.items.filter((entry) => entry.statusKind === statusFilter);
                  if (filtered.length === 0) return null;
                  return (
                    <div key={grp.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-ink">{grp.label}</h4>
                        <span className="text-[11px] tabular-nums text-muted">
                          {grp.completedCount} concluída(s) · {grp.missingCount} faltante(s)
                        </span>
                      </div>
                      <div className="divide-y divide-line rounded-[6px] border border-line bg-card">
                        {filtered.map((entry) => (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between gap-2 px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              {entry.inCatalog && entry.work ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose?.();
                                    onSelectWork?.(entry.work);
                                  }}
                                  className="min-h-[44px] w-full truncate text-left text-xs font-semibold text-ink hover:text-accent"
                                >
                                  {entry.title}
                                </button>
                              ) : (
                                <p className="truncate text-xs font-medium text-ink">
                                  {entry.title}
                                </p>
                              )}
                              <p className="truncate text-[11px] tabular-nums text-muted">
                                {[
                                  entry.seriesVolume || null,
                                  entry.releaseYear || null,
                                  entry.editionType || null,
                                  entry.statusKind === 'completed'
                                    ? 'Concluída'
                                    : entry.statusKind === 'in_catalog'
                                      ? 'No catálogo'
                                      : 'Faltante',
                                  entry.editions?.length > 0
                                    ? `+${entry.editions.length} edição(ões)`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            </div>
                            {entry.statusKind === 'missing' && onQuickCatalogCandidate && (
                              <button
                                type="button"
                                onClick={() =>
                                  onQuickCatalogCandidate({
                                    ...(entry.candidate || {}),
                                    domain: entry.domain || entityDomain,
                                    workType:
                                      entry.workType ||
                                      ENTITY_DEFAULT_WORK_TYPE[entityDomain] ||
                                      'book',
                                    title: entry.title,
                                    creator: entry.creator || entityName,
                                    director: entry.creator || entityName,
                                    author: entityDomain === 'reading' ? entityName : undefined,
                                    releaseYear: entry.releaseYear || null,
                                    coverUrl: entry.coverUrl || null,
                                    franchiseName: entry.franchiseName || undefined,
                                    status: 'queued',
                                    isWishlist: true,
                                    inBacklog: true,
                                  })
                                }
                                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[6px] border border-accent bg-accent/15 px-2.5 text-xs font-semibold text-accent hover:bg-accent hover:text-on-accent"
                              >
                                <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                                <span>+ Catalogar</span>
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Adicionar obra faltante manualmente em Quero ler / Na fila */}
        {onQuickCatalogCandidate && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowManualAddForm((prev) => !prev)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-line bg-card px-3 text-xs font-semibold text-ink hover:border-muted"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Adicionar obra faltante ({queueActionLabel})</span>
              </button>
            </div>

            {showManualAddForm && (
              <form
                onSubmit={handleCreateManualMissingWork}
                className="grid grid-cols-1 gap-2 rounded-[8px] border border-line bg-surface p-3 sm:grid-cols-3"
              >
                <label className="block space-y-1 sm:col-span-3">
                  <span className="text-xs text-muted">Título da obra *</span>
                  <input
                    type="text"
                    required
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder={`Nova obra de ${entityName}`}
                    className="min-h-[44px] w-full rounded-[6px] border border-line bg-void px-3 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-muted">Ano (opcional)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={manualYear}
                    onChange={(e) => setManualYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="2025"
                    className="min-h-[44px] w-full rounded-[10px] border border-line bg-void px-3 text-sm tabular-nums text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-muted">Volume (opcional)</span>
                  <input
                    type="text"
                    value={manualVolume}
                    onChange={(e) => setManualVolume(e.target.value)}
                    placeholder="Vol. 2"
                    className="min-h-[44px] w-full rounded-[6px] border border-line bg-void px-3 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-muted">Saga (opcional)</span>
                  <input
                    type="text"
                    value={manualSeries}
                    onChange={(e) => setManualSeries(e.target.value)}
                    placeholder="Nome da saga"
                    className="min-h-[44px] w-full rounded-[6px] border border-line bg-void px-3 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </label>
                <div className="flex items-center gap-2 sm:col-span-3">
                  <button
                    type="submit"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-accent px-3.5 text-xs font-semibold text-on-accent"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Salvar como {queueActionLabel}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowManualAddForm(false)}
                    className="inline-flex min-h-[44px] items-center rounded-[6px] border border-line bg-card px-3 text-xs font-semibold text-muted hover:text-ink"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        {/* Busca filtrada nas APIs externas */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
              <Search className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Explorar nas fontes externas</span>
            </h3>
            {loadingExternal && (
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-accent" strokeWidth={1.5} />
            )}
          </div>

          {externalError ? (
            <p className="text-xs text-muted">
              Não foi possível consultar fontes externas agora. Os dados locais continuam disponíveis acima.
            </p>
          ) : !loadingExternal && uncatalogedExternal.length === 0 ? (
            <p className="text-xs text-muted">
              Ficha alimentada pelo seu catálogo local — nenhum título adicional encontrado nas fontes externas para {entityName}.
            </p>
          ) : (
            <NativeGroupedList header={`Obras faltantes (${uncatalogedExternal.length})`}>
              {uncatalogedExternal.map((cand) => {
                const cDomain = normalizeDomainId(cand.domain || entityDomain);
                return (
                  <div
                    key={cand.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <CoverArt
                        item={cand}
                        compact
                        className={`w-10 shrink-0 rounded-[6px] ${
                          cDomain === 'music' ? 'aspect-square' : 'aspect-[2/3]'
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="font-editorial truncate text-sm font-semibold text-ink">
                          {cand.title}
                        </p>
                        <p className="truncate text-xs tabular-nums text-muted">
                          {[cand.creator || cand.director || cand.studio, cand.releaseYear, cand.sourceBadge]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>
                    {onQuickCatalogCandidate && (
                      <button
                        type="button"
                        data-testid={`entity-quick-catalog-${cand.id}`}
                        onClick={() =>
                          onQuickCatalogCandidate({
                            ...cand,
                            domain: cDomain,
                            director:
                              entityRole === 'director' ? cand.director || entityName : cand.director,
                            studio:
                              entityRole === 'studio' ? cand.studio || entityName : cand.studio,
                            creator: cand.creator || entityName,
                            status: 'queued',
                            isWishlist: true,
                            inBacklog: true,
                          })
                        }
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[8px] border border-accent bg-accent/15 px-3 text-xs font-semibold text-accent hover:bg-accent hover:text-on-accent"
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={1.6} />
                        <span>+ Catalogar</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </NativeGroupedList>
          )}
        </section>
      </div>
    </ResponsiveSheet>
  );
}
