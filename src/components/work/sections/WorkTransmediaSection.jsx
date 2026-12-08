import { Compass, Globe, Link2, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import {
  getStatusConfigForDomain,
  inferDomainFromWork,
} from '../../../config/domainConfig';
import { hapticSuccess, hapticTap } from '../../../lib/haptics';
import {
  buildUniverseLinkPatch,
  fetchWikidataTransmediaSuggestions,
  resolveWorkUniverseGroup,
  suggestLocalTransmediaLinks,
} from '../../../services/transmediaGraph';
import { CoverArt } from '../../CoverArt';
import { NativeSegmentedControl } from '../../native/NativeSegmentedControl';

export const WORK_TRANSMEDIA_SECTION_ID = 'work-transmedia-universe';

const SORT_MODE_OPTIONS = Object.freeze([
  { value: 'release', label: 'Ordem de Lançamento' },
  { value: 'chronological', label: 'Ordem Cronológica' },
]);

/**
 * Seção "Ecos em Outros Mundos" na Ficha da Obra (Akashic II — Fase 7).
 * Estritamente somente leitura (sem campos de formulário abertos):
 * exibe carrossel horizontal cross-domain, progresso consolidado em tabular-nums,
 * alternador Lançamento vs Cronológica com selo Canônico/Filler/Especial,
 * sugestões locais por franquia e consulta opcional pública da Wikidata.
 */
export const WorkTransmediaSection = memo(function WorkTransmediaSection({
  item,
  allItems = [],
  onSelectItem = null,
  onQuickCatalogItem = null,
  onUpdateItem = null,
  onOpenEditDrawer = null,
  showToast = null,
}) {
  const [sortMode, setSortMode] = useState('release');
  const [wikidataLoading, setWikidataLoading] = useState(false);
  const [wikidataSuggestions, setWikidataSuggestions] = useState([]);
  const [wikidataQueried, setWikidataQueried] = useState(false);

  const universe = useMemo(
    () => resolveWorkUniverseGroup(item, allItems, { sortMode }),
    [item, allItems, sortMode]
  );

  const localSuggestions = useMemo(
    () => suggestLocalTransmediaLinks(item, allItems),
    [item, allItems]
  );

  // Obras exibidas no carrossel: prioriza conectadas de outros mundos; se todas estiverem no mesmo universo, exibe todas
  const carouselWorks = useMemo(
    () => (universe.hasUniverse ? universe.allWorks : []),
    [universe.hasUniverse, universe.allWorks]
  );

  if (!item) return null;

  const handleLinkLocalSuggestion = (suggestion) => {
    if (!suggestion?.work || typeof onUpdateItem !== 'function') return;
    hapticSuccess();
    const targetName =
      universe.universeName ||
      suggestion.suggestedUniverseName ||
      item.franchiseName ||
      item.title;
    const patch = buildUniverseLinkPatch({ universeName: targetName });
    if (!universe.hasUniverse) {
      onUpdateItem(item.id, patch);
    }
    onUpdateItem(suggestion.work.id, patch);
    showToast?.({
      message: `“${suggestion.work.title}” conectado ao universo ${patch.universeName}.`,
      type: 'success',
    });
  };

  const handleFetchWikidata = async () => {
    if (wikidataLoading) return;
    hapticTap();
    setWikidataLoading(true);
    try {
      const res = await fetchWikidataTransmediaSuggestions(item, { allItems });
      setWikidataQueried(true);
      if (res.disabled) {
        showToast?.({
          message: 'Wikidata está desativada em Status das APIs.',
          type: 'info',
        });
        setWikidataSuggestions([]);
        return;
      }
      if (res.offline) {
        showToast?.({
          message: 'Sem conexão: os ecos locais continuam disponíveis offline.',
          type: 'info',
        });
        setWikidataSuggestions([]);
        return;
      }
      setWikidataSuggestions(res.suggestions || []);
      if (!res.suggestions || res.suggestions.length === 0) {
        showToast?.({
          message: 'Nenhum eco adicional encontrado na Wikidata para esta obra.',
          type: 'info',
        });
      }
    } finally {
      setWikidataLoading(false);
    }
  };

  const handleCatalogWikidataSuggestion = (sug) => {
    if (!sug || typeof onQuickCatalogItem !== 'function') return;
    hapticSuccess();
    const uPatch = universe.hasUniverse
      ? buildUniverseLinkPatch({
          universeId: universe.universeId,
          universeName: universe.universeName,
        })
      : item.franchiseName
        ? buildUniverseLinkPatch({ universeName: item.franchiseName })
        : {};
    onQuickCatalogItem({
      title: sug.title,
      domain: sug.domain,
      workType: sug.workType,
      status: 'queued',
      isWishlist: true,
      inBacklog: true,
      synopsis: sug.description || '',
      sourceBadge: 'Wikidata',
      ids: sug.wikidataId ? { wikidata: sug.wikidataId } : {},
      ...uPatch,
    });
    setWikidataSuggestions((prev) => prev.filter((x) => x.id !== sug.id));
    showToast?.({
      message: `“${sug.title}” adicionado à fila (${sug.domainLabel}).`,
      type: 'success',
    });
  };

  return (
    <section
      data-work-section-id={WORK_TRANSMEDIA_SECTION_ID}
      data-testid="work-transmedia-section"
      aria-label="Ecos em Outros Mundos"
      className="space-y-3.5 border border-line bg-card p-5"
      style={{ borderRadius: 'var(--native-radius-lg)' }}
    >
      {/* Cabeçalho editorial + progresso consolidado em tabular-nums */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5">
            <Globe className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.6} />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Ecos em Outros Mundos
            </h2>
          </div>
          {universe.hasUniverse ? (
            <div className="space-y-0.5">
              <p className="font-editorial text-sm font-semibold text-ink">
                {universe.universeName}
              </p>
              <p
                data-testid="transmedia-progress-label"
                className="text-xs tabular-nums text-subtle"
              >
                {universe.progress.displayLabel}
              </p>
            </div>
          ) : (
            <p className="text-xs text-subtle">
              Conecte adaptações, livros, animes, games e trilhas do mesmo universo.
            </p>
          )}
        </div>

        <button
          type="button"
          data-testid="transmedia-manage-btn"
          onClick={() => {
            hapticTap();
            onOpenEditDrawer?.({ expandMoreDetails: true });
          }}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent"
        >
          <Compass className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
          <span>{universe.hasUniverse ? 'Editar universo' : 'Vincular universo'}</span>
        </button>
      </div>

      {/* Barra fina de progresso consolidado */}
      {universe.hasUniverse && universe.progress.total > 0 && (
        <div
          role="progressbar"
          aria-label={`Progresso do universo ${universe.universeName}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={universe.progress.pct}
          className="h-1.5 w-full overflow-hidden rounded-full bg-line"
        >
          <div
            className="h-full rounded-full bg-accent transition-all duration-200"
            style={{ width: `${Math.min(100, universe.progress.pct)}%` }}
          />
        </div>
      )}

      {/* Alternador Ordem de Lançamento vs Ordem Cronológica */}
      {carouselWorks.length > 1 && (
        <NativeSegmentedControl
          ariaLabel="Ordenação das obras do universo"
          options={SORT_MODE_OPTIONS}
          value={sortMode}
          onChange={(val) => {
            hapticTap();
            setSortMode(val);
          }}
        />
      )}

      {/* Carrossel horizontal limpo das obras conectadas */}
      {carouselWorks.length > 0 && (
        <div
          data-testid="transmedia-carousel"
          className="flex snap-x gap-3 overflow-x-auto pb-1"
        >
          {carouselWorks.map((entry) => {
            const isCurrent = String(entry.id) === String(item.id);
            const dom = entry._universeDomain || inferDomainFromWork(entry);
            const st = getStatusConfigForDomain(entry.status, dom);

            return (
              <button
                key={entry.id}
                type="button"
                data-testid={`transmedia-card-${entry.id}`}
                onClick={() => {
                  if (isCurrent) return;
                  hapticTap();
                  onSelectItem?.(entry);
                }}
                className={`group flex w-[124px] shrink-0 snap-start flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[10px] ${
                  isCurrent ? 'opacity-90' : 'hover:opacity-95'
                }`}
              >
                <div className="relative overflow-hidden rounded-[8px] border border-line bg-app">
                  <CoverArt
                    item={entry}
                    compact
                    className={`${dom === 'music' ? 'aspect-square' : 'aspect-[2/3]'} w-full rounded-[8px]`}
                  />
                  {/* Selo discreto do mundo */}
                  <span className="absolute left-1.5 top-1.5 rounded-[5px] bg-app/90 px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                    {entry._universeDomainLabel}
                  </span>
                  {sortMode === 'chronological' && entry._universeOrder !== null && (
                    <span className="absolute right-1.5 top-1.5 rounded-[5px] bg-accent px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-accent-ink">
                      #{entry._universeOrder}
                    </span>
                  )}
                </div>

                <p className="font-editorial mt-1.5 line-clamp-2 text-xs font-semibold leading-snug text-ink group-hover:text-accent">
                  {entry.title}
                </p>

                <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] tabular-nums text-subtle">
                  {entry.releaseYear && <span>{entry.releaseYear}</span>}
                  {st?.label && <span>· {st.label}</span>}
                </div>

                {entry._universeCanonLabel && (
                  <span
                    data-testid={`transmedia-canon-badge-${entry.id}`}
                    className="mt-1 inline-flex w-fit rounded-[5px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted"
                  >
                    {entry._universeCanonLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Sugestões locais cruzando franquias em outros mundos */}
      {localSuggestions.length > 0 && (
        <div className="space-y-2 border-t border-line pt-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <Sparkles className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
            <span>Sugestões no seu catálogo</span>
          </div>
          <div className="divide-y divide-line rounded-[10px] border border-line bg-app">
            {localSuggestions.slice(0, 4).map((sug) => (
              <div
                key={sug.work.id}
                className="flex items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-editorial truncate text-xs font-semibold text-ink">
                    {sug.work.title}
                  </p>
                  <p className="truncate text-[11px] text-subtle">
                    {sug.domainLabel} · {sug.reason}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleLinkLocalSuggestion(sug)}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[8px] border border-line bg-card px-2.5 text-xs font-semibold text-ink hover:border-accent hover:text-accent"
                >
                  <Link2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>Vincular</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Descoberta pública na Wikidata (sem chave paga, respeita Status das APIs) */}
      <div className="space-y-2 border-t border-line pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-subtle">
            Relações transmídia públicas (Wikidata)
          </span>
          <button
            type="button"
            disabled={wikidataLoading}
            data-testid="transmedia-wikidata-btn"
            onClick={handleFetchWikidata}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent disabled:opacity-55"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${wikidataLoading ? 'animate-spin' : ''}`}
              strokeWidth={1.6}
            />
            <span>{wikidataLoading ? 'Consultando...' : 'Buscar ecos'}</span>
          </button>
        </div>

        {wikidataQueried && wikidataSuggestions.length > 0 && (
          <div className="divide-y divide-line rounded-[10px] border border-line bg-app">
            {wikidataSuggestions.map((sug) => (
              <div
                key={sug.id}
                className="flex items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-editorial truncate text-xs font-semibold text-ink">
                    {sug.title}
                  </p>
                  <p className="truncate text-[11px] text-subtle">
                    {sug.domainLabel} · {sug.description}
                  </p>
                </div>
                {typeof onQuickCatalogItem === 'function' && (
                  <button
                    type="button"
                    onClick={() => handleCatalogWikidataSuggestion(sug)}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[8px] bg-accent px-2.5 text-xs font-semibold text-accent-ink hover:opacity-90"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
                    <span>Catalogar</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
});

export default WorkTransmediaSection;
