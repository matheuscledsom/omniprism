import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Film,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {
  GAME_ATTRIBUTION_LINKS,
  formatGameCampaignTime,
  formatGameCompletion100Time,
  suggestGameFranchiseLink,
} from '../../../lib/gameDepth';
import { hapticSuccess, hapticTap } from '../../../lib/haptics';
import {
  MOVIE_WATCH_VENUE_OPTIONS,
  formatMovieDurationHm,
  getMovieWatchVenueLabel,
} from '../../../lib/worldExperienceHelpers';
import { fetchGameDepthWithFallback } from '../../../services/gameDepthService';
import { isEpisodicWork, isLoanOverdue } from '../../../utils/backlogHelpers';

export const WORK_DETAILS_SECTION_ID = 'work-atmosphere-details-attribution';

export function WorkDetailsAndAttributionSection({
  item,
  allItems = [],
  workDomain,
  genres = [],
  moods = [],
  tags = [],
  moreDetailsOpen,
  setMoreDetailsOpen,
  rawgLoading,
  setRawgLoading,
  onOpenEditDrawer,
  onOpenReexperienceSheet,
  onSelectEntity,
  onUpdateItem,
  showToast,
}) {
  if (!item) return null;

  const isMovie = workDomain === 'cinema' && !isEpisodicWork(item);
  const movieDurationLabel = isMovie ? formatMovieDurationHm(item) : '';
  const movieVenueLabel = isMovie
    ? getMovieWatchVenueLabel(item.watchVenue || item.medium || '')
    : '';
  const movieDirector = isMovie ? String(item.director || item.creator || '').trim() : '';

  return (
    <div data-work-section-id={WORK_DETAILS_SECTION_ID} className="space-y-4">
      {/* Ficha Cinematográfica Enxuta para Filmes (Duração, Ano, Diretor clicável, Onde assistiu e Reassistida) */}
      {isMovie && (
        <section
          aria-label="Contexto de sessão e ficha cinematográfica"
          data-testid="movie-cinematic-summary"
          className="space-y-3 border border-line bg-card p-5"
          style={{ borderRadius: 'var(--native-radius-lg)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Film className="h-4 w-4 text-accent" strokeWidth={1.5} />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                Sessão &amp; Ficha Cinematográfica
              </h2>
            </div>
            {typeof onOpenReexperienceSheet === 'function' && (
              <button
                type="button"
                data-testid="movie-quick-rewatch-btn"
                onClick={() => {
                  hapticTap();
                  onOpenReexperienceSheet();
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-accent/40 bg-accent/10 px-3 text-xs font-semibold text-ink transition-colors hover:bg-accent hover:text-accent-ink"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>Registrar reassistida</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
            {movieDurationLabel && (
              <span className="inline-flex items-center gap-1 rounded-[8px] border border-line bg-app px-2.5 py-1 font-semibold text-ink">
                <Clock className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                <span>{movieDurationLabel}</span>
              </span>
            )}
            {item.releaseYear && (
              <span className="inline-flex items-center rounded-[8px] border border-line bg-app px-2.5 py-1 font-medium text-muted">
                {item.releaseYear}
              </span>
            )}
            {movieDirector && (
              <button
                type="button"
                data-testid="movie-summary-director-link"
                onClick={() => {
                  hapticTap();
                  onSelectEntity?.({
                    name: movieDirector,
                    role: 'director',
                    domain: 'cinema',
                  });
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent"
              >
                <span className="text-[10px] uppercase tracking-wider text-subtle">Dir.</span>
                <span className="font-semibold">{movieDirector}</span>
              </button>
            )}
          </div>

          <div className="space-y-1.5 border-t border-line pt-3">
            <span className="block text-[11px] font-medium text-muted">
              Onde / Como assistiu{movieVenueLabel ? ` · ${movieVenueLabel}` : ''}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {MOVIE_WATCH_VENUE_OPTIONS.map((opt) => {
                const active =
                  (item.watchVenue || '').toLowerCase() === opt.id ||
                  (!item.watchVenue && movieVenueLabel === opt.label);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      hapticTap();
                      onUpdateItem?.(item.id, {
                        watchVenue: active ? '' : opt.id,
                        medium: active ? '' : opt.label,
                      });
                    }}
                    className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-line bg-app text-muted hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Atmosfera, Gêneros, Tags & Especificações (Modo Leitura Limpo) */}
      <section
        aria-label="Atmosfera, gêneros e ficha técnica"
        className="space-y-4 border border-line bg-card p-5"
        style={{ borderRadius: 'var(--native-radius-lg)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-accent" strokeWidth={1.5} />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Atmosfera, Gêneros &amp; Ficha Técnica
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onOpenEditDrawer?.({ expandMoreDetails: false });
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-app px-3 py-1.5 text-[11px] font-medium text-muted hover:border-accent hover:text-ink"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
            <span>Personalizar tags</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {genres.map((g) => (
            <span
              key={`genre-${g}`}
              className="rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-xs font-medium text-ink"
            >
              {g}
            </span>
          ))}
          {moods.map((m) => (
            <span
              key={`mood-${m}`}
              className="rounded-full border border-line bg-app px-3 py-1 text-xs font-medium text-muted"
            >
              {m}
            </span>
          ))}
          {tags.map((t) => (
            <span
              key={`tag-${t}`}
              className="rounded-full border border-line bg-app px-2.5 py-1 text-xs text-subtle"
            >
              #{t}
            </span>
          ))}
          {item.mediaFormat && (
            <span className="rounded-full border border-line bg-app px-3 py-1 text-xs text-muted">
              Mídia: {item.mediaFormat}
            </span>
          )}
          {item.audioFormat && (
            <span className="rounded-full border border-line bg-app px-3 py-1 text-xs text-muted">
              {item.audioFormat}
            </span>
          )}
          {genres.length === 0 && moods.length === 0 && tags.length === 0 && (
            <p className="text-xs text-muted">
              Nenhum gênero ou marcador de atmosfera associado ainda.
            </p>
          )}
        </div>

        {/* Direção e Estúdio clicáveis (Akashic II — Fase 7: abre Página de Entidade) */}
        {(() => {
          const directorName =
            workDomain === 'cinema'
              ? String(item.director || item.creator || '').trim()
              : '';
          const studioName = String(item.studio || '').trim();
          const showDirector = Boolean(directorName);
          const showStudio = Boolean(studioName);
          if (!showDirector && !showStudio) return null;
          return (
            <div
              data-testid="work-entity-chips"
              className="flex flex-wrap items-center gap-2 border-t border-line pt-3"
            >
              {showDirector && (
                <button
                  type="button"
                  data-testid="entity-link-director"
                  onClick={() => {
                    hapticTap();
                    onSelectEntity?.({
                      name: directorName,
                      role: 'director',
                      domain: workDomain,
                    });
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent"
                >
                  <span className="text-[10px] uppercase tracking-wider text-subtle">Direção</span>
                  <span className="font-semibold">{directorName}</span>
                </button>
              )}
              {showStudio && (
                <button
                  type="button"
                  data-testid="entity-link-studio"
                  onClick={() => {
                    hapticTap();
                    onSelectEntity?.({
                      name: studioName,
                      role: 'studio',
                      domain: workDomain,
                    });
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent"
                >
                  <span className="text-[10px] uppercase tracking-wider text-subtle">
                    {workDomain === 'reading'
                      ? 'Editora'
                      : workDomain === 'music'
                        ? 'Selo'
                        : 'Estúdio'}
                  </span>
                  <span className="font-semibold">{studioName}</span>
                </button>
              )}
            </div>
          );
        })()}

        {item.loanedTo && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3.5 py-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 text-ink">
              <UserCheck className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
              <span>
                Emprestado para <strong>{item.loanedTo}</strong>
              </span>
            </span>
            {isLoanOverdue(item) && (
              <span className="inline-flex items-center gap-1 rounded-[8px] border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-500">
                <AlertCircle className="h-3 w-3" strokeWidth={1.5} />
                <span>Emprestado há +30 dias</span>
              </span>
            )}
          </div>
        )}
      </section>

      {/* Seção recolhida "Mais detalhes" + Fontes e Atribuição */}
      <section
        aria-label="Mais detalhes da obra"
        className="border border-line bg-card p-4"
        style={{ borderRadius: 'var(--native-radius-lg)' }}
      >
        <button
          type="button"
          aria-expanded={moreDetailsOpen}
          onClick={() => {
            hapticTap();
            setMoreDetailsOpen((v) => !v);
          }}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left"
        >
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">
              Mais detalhes &amp; Fontes
            </span>
            <p className="text-[11px] text-subtle">
              {workDomain === 'reading'
                ? 'ISBN/DOI, citação marcante, editora e título original'
                : workDomain === 'games'
                  ? 'Loja/launcher, build/personagem, horas detalhadas e atribuição IGDB/RAWG'
                  : workDomain === 'music'
                    ? 'Subgênero, selo, álbum vinculado e título original'
                    : 'Título original, estúdio, franquia e data de conclusão'}
            </p>
          </div>
          {moreDetailsOpen ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.5} />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.5} />
          )}
        </button>

        {moreDetailsOpen && (
          <div className="mt-3 space-y-3 border-t border-line pt-3">
            <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div className="rounded-[12px] border border-line bg-app p-2.5">
                <dt className="text-[10px] text-subtle">Título original</dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {item.originalTitle || '—'}
                </dd>
              </div>
              <div className="rounded-[12px] border border-line bg-app p-2.5">
                <dt className="text-[10px] text-subtle">
                  {workDomain === 'cinema'
                    ? 'Estúdio / Rede'
                    : 'Selo / Editora / Publicadora'}
                </dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {item.studio ? (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onSelectEntity?.({
                          name: item.studio,
                          role: 'studio',
                          domain: workDomain,
                        });
                      }}
                      className="min-h-[44px] text-left underline-offset-2 hover:text-accent hover:underline"
                    >
                      {item.studio}
                    </button>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              {workDomain === 'cinema' && (item.director || item.creator) && (
                <div className="rounded-[12px] border border-line bg-app p-2.5 sm:col-span-2">
                  <dt className="text-[10px] text-subtle">Direção</dt>
                  <dd className="mt-0.5 font-semibold text-ink">
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onSelectEntity?.({
                          name: item.director || item.creator,
                          role: 'director',
                          domain: workDomain,
                        });
                      }}
                      className="min-h-[44px] text-left underline-offset-2 hover:text-accent hover:underline"
                    >
                      {item.director || item.creator}
                    </button>
                  </dd>
                </div>
              )}

              {workDomain === 'reading' && (
                <>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">ISBN / DOI</dt>
                    <dd className="mt-0.5 truncate font-semibold tabular-nums text-ink">
                      {item.isbnOrDoi || '—'}
                    </dd>
                  </div>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Volume / Data de término</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                      {[
                        item.seriesVolume && `Vol. ${item.seriesVolume}`,
                        item.completedDate || item.completedAt,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </dd>
                  </div>
                  {item.workUrl && (
                    <div className="rounded-[12px] border border-line bg-app p-2.5 sm:col-span-2">
                      <dt className="text-[10px] text-subtle">Link da obra</dt>
                      <dd className="mt-0.5 truncate text-xs">
                        <a
                          href={item.workUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-accent underline underline-offset-2 hover:opacity-85"
                        >
                          {item.workUrl}
                        </a>
                      </dd>
                    </div>
                  )}
                  <div className="rounded-[12px] border border-line bg-app p-2.5 sm:col-span-2">
                    <dt className="text-[10px] text-subtle">Citação marcante</dt>
                    <dd className="mt-0.5 text-xs text-ink">
                      {item.favoriteScene || '—'}
                    </dd>
                  </div>
                </>
              )}

              {workDomain === 'games' && (
                <>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Loja / Launcher</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {item.storeOrLauncher || '—'}
                    </dd>
                  </div>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Build / Personagem / Time</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {item.buildOrCharacter || '—'}
                    </dd>
                  </div>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Horas jogadas</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                      {Number(item.hoursPlayed || 0)}h
                    </dd>
                  </div>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Data de término</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                      {item.completedDate || item.completedAt || '—'}
                    </dd>
                  </div>
                  {(() => {
                    const campaignInfo = formatGameCampaignTime(item);
                    const comp100Info = formatGameCompletion100Time(item);
                    const franchiseSug = suggestGameFranchiseLink(item, allItems);
                    return (
                      <div
                        data-testid="games-more-details-depth"
                        className="grid grid-cols-1 gap-2 border-t border-line pt-2 sm:col-span-2 sm:grid-cols-2"
                      >
                        <div className="space-y-1 rounded-[12px] border border-line bg-app p-2.5">
                          <dt className="text-[10px] text-subtle">
                            Tempo médio de campanha vs Seu tempo
                          </dt>
                          <dd className="font-semibold tabular-nums text-ink">
                            {campaignInfo ? campaignInfo.label : 'Não informado'}
                            <span className="ml-2 text-xs font-normal text-muted">
                              (Seu: {Number(item.hoursPlayed || 0)}h)
                            </span>
                          </dd>
                          <p className="text-[10px] text-subtle">
                            {campaignInfo
                              ? `Fonte: ${campaignInfo.sourceLabel}`
                              : 'Consulte IGDB/RAWG ou informe manualmente em Editar'}
                          </p>
                          <button
                            type="button"
                            disabled={rawgLoading}
                            data-testid="games-fetch-rawg-btn"
                            onClick={async () => {
                              setRawgLoading(true);
                              try {
                                const res = await fetchGameDepthWithFallback(item);
                                if (res.notConfigured && !res.ok) {
                                  showToast?.({
                                    message:
                                      'IGDB e RAWG não configurados no servidor. Você pode editar o tempo manualmente em Mais detalhes.',
                                    type: 'info',
                                  });
                                } else if (res.ok && res.data) {
                                  const d = res.data;
                                  const nextPlatforms = Array.from(
                                    new Set([
                                      ...(Array.isArray(item.platforms)
                                        ? item.platforms
                                        : []),
                                      ...(Array.isArray(d.platforms) ? d.platforms : []),
                                    ])
                                  );
                                  const patch = {
                                    ...(d.igdbId ? { igdbId: d.igdbId } : {}),
                                    ...(d.rawgId ? { rawgId: d.rawgId } : {}),
                                    ...(d.campaignTimeHours !== undefined &&
                                    d.campaignTimeHours !== null
                                      ? {
                                          campaignTimeHours: d.campaignTimeHours,
                                          campaignTimeSource: d.campaignTimeSource,
                                        }
                                      : {}),
                                    ...(d.rawgPlaytimeHours !== undefined &&
                                    d.rawgPlaytimeHours !== null
                                      ? {
                                          rawgPlaytimeHours: d.rawgPlaytimeHours,
                                          rawgPlaytimeSource: d.rawgPlaytimeSource,
                                        }
                                      : {}),
                                    ...(d.completion100Hours !== undefined &&
                                    d.completion100Hours !== null
                                      ? {
                                          completion100Hours: d.completion100Hours,
                                          completion100Source: d.completion100Source,
                                        }
                                      : {}),
                                    ...(Array.isArray(d.originalPlatforms) &&
                                    d.originalPlatforms.length > 0
                                      ? { originalPlatforms: d.originalPlatforms }
                                      : {}),
                                    ...(nextPlatforms.length > 0
                                      ? { platforms: nextPlatforms }
                                      : {}),
                                    ...(d.parentGame ? { parentGame: d.parentGame } : {}),
                                    ...(d.versionParent
                                      ? { versionParent: d.versionParent }
                                      : {}),
                                    ...(!item.franchiseName && d.franchiseName
                                      ? { franchiseName: d.franchiseName }
                                      : {}),
                                  };
                                  onUpdateItem(item.id, patch);
                                  hapticSuccess();
                                  const hoursMsg =
                                    d.campaignTimeHours ?? d.rawgPlaytimeHours ?? null;
                                  showToast?.({
                                    message:
                                      hoursMsg !== null
                                        ? `Metadados atualizados via ${res.source?.toUpperCase() || 'API'} (${hoursMsg}h).`
                                        : `Jogo encontrado via ${res.source?.toUpperCase() || 'API'}, sem tempo médio informado.`,
                                    type: 'success',
                                  });
                                } else {
                                  showToast?.({
                                    message:
                                      'Não foi possível consultar IGDB ou RAWG agora.',
                                    type: 'info',
                                  });
                                }
                              } finally {
                                setRawgLoading(false);
                              }
                            }}
                            className="mt-1 inline-flex min-h-[44px] items-center rounded-[10px] border border-line bg-card px-2.5 text-[11px] font-medium text-ink hover:border-accent disabled:opacity-55"
                          >
                            {rawgLoading ? 'Consultando fontes...' : 'Atualizar IGDB / RAWG'}
                          </button>
                        </div>

                        <div className="space-y-1 rounded-[12px] border border-line bg-app p-2.5">
                          <dt className="text-[10px] text-subtle">Tempo 100%</dt>
                          <dd className="font-semibold tabular-nums text-ink">
                            {comp100Info.label}
                          </dd>
                          <p className="text-[10px] text-subtle">
                            {comp100Info.sourceLabel}
                          </p>
                        </div>

                        <p className="text-right text-[10px] text-subtle sm:col-span-2">
                          Atribuição:{' '}
                          <a
                            href={GAME_ATTRIBUTION_LINKS.igdb.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-2 hover:text-ink"
                          >
                            {GAME_ATTRIBUTION_LINKS.igdb.label}
                          </a>{' '}
                          ·{' '}
                          <a
                            href={GAME_ATTRIBUTION_LINKS.rawg.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-2 hover:text-ink"
                          >
                            {GAME_ATTRIBUTION_LINKS.rawg.label}
                          </a>
                        </p>

                        {franchiseSug.suggestedFranchiseName &&
                          franchiseSug.suggestedFranchiseName !==
                            (item.franchiseName || '') && (
                            <div
                              data-testid="games-franchise-suggestion"
                              className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line bg-app p-2.5 sm:col-span-2"
                            >
                              <div className="min-w-0">
                                <p className="text-[10px] text-subtle">
                                  Sugestão de vínculo de franquia (confirmação manual)
                                </p>
                                <p className="truncate text-xs font-semibold text-ink">
                                  {franchiseSug.suggestedFranchiseName}
                                  {franchiseSug.relatedGames.length > 0
                                    ? ` (${franchiseSug.relatedGames.length} relacionado(s) no catálogo)`
                                    : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  hapticSuccess();
                                  onUpdateItem(item.id, {
                                    franchiseName: franchiseSug.suggestedFranchiseName,
                                  });
                                  showToast?.({
                                    message: `Franquia vinculada manualmente: ${franchiseSug.suggestedFranchiseName}`,
                                    type: 'success',
                                  });
                                }}
                                className="inline-flex min-h-[44px] shrink-0 items-center rounded-[10px] border border-accent bg-accent/15 px-3 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
                              >
                                Confirmar franquia
                              </button>
                            </div>
                          )}
                      </div>
                    );
                  })()}
                </>
              )}

              {workDomain === 'music' && (
                <>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Subgênero</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {item.subgenre || '—'}
                    </dd>
                  </div>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Álbum vinculado</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {item.albumName || '—'}
                    </dd>
                  </div>
                </>
              )}

              {workDomain === 'cinema' && (
                <>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Franquia / Universo</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {item.franchiseName || item.seriesName || '—'}
                    </dd>
                  </div>
                  <div className="rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Data de conclusão</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                      {item.completedDate || item.completedAt || '—'}
                    </dd>
                  </div>
                </>
              )}
            </dl>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onOpenEditDrawer?.({ expandMoreDetails: true });
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent hover:text-accent"
              >
                <Edit3 className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                <span>Editar mais detalhes</span>
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
