import { Play, Plus } from 'lucide-react';
import { Suspense, lazy } from 'react';
import { hapticSuccess, hapticTap } from '../../../lib/haptics';
import {
  ANIME_WATCH_MODE_OPTIONS,
  advanceSmartEpisodeWithSeasonRollover,
  formatSeriesSeasonEpisodePill,
  getAnimeWatchModeLabel,
} from '../../../lib/worldExperienceHelpers';
import { createExpandedSeasonPatch } from '../../../utils/backlogHelpers';
import { playTactileSound } from '../../../utils/soundEffects';

const EpisodeListTab = lazy(() =>
  import('../../EpisodeListTab').then((m) => ({ default: m.EpisodeListTab }))
);

export const WORK_CINEMA_EPISODES_SECTION_ID = 'cinema-episodic-progress';

export function WorkCinemaEpisodesSection({
  item,
  curSeason = 1,
  curEp = 0,
  tmdbKey = '',
  omdbKey = '',
  onUpdateItem,
  showToast,
}) {
  if (!item) return null;

  const isAnime = String(item.workType || '').toLowerCase() === 'anime';
  const seasonPill = formatSeriesSeasonEpisodePill({
    ...item,
    currentSeason: curSeason,
    currentEpisode: curEp,
  });
  const animeModeLabel = getAnimeWatchModeLabel(item.animeWatchMode);
  const skippedFillers = Math.max(0, Math.round(Number(item.skippedFillersCount) || 0));

  const handleNextEpisode = () => {
    const plan = advanceSmartEpisodeWithSeasonRollover({
      ...item,
      currentSeason: curSeason,
      currentEpisode: curEp,
    });
    if (!plan) return;
    if (plan.completedWork || plan.rolledOverSeason) hapticSuccess();
    else hapticTap();
    playTactileSound(plan.completedWork ? 'complete' : 'page');
    onUpdateItem(item.id, plan.patch);
    showToast?.({
      message: plan.toastMessage,
      type: 'success',
      duration: 6000,
      action: {
        label: 'Desfazer',
        onClick: () => onUpdateItem(item.id, plan.undoSnapshot),
      },
    });
  };

  return (
    <div
      data-work-section-id={WORK_CINEMA_EPISODES_SECTION_ID}
      className="space-y-4"
    >
      <section
        aria-label="Controle unificado de progresso da série"
        className="space-y-4 border border-line bg-card p-5"
        style={{ borderRadius: 'var(--native-radius-lg)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="series-season-ep-pill"
                className="inline-flex items-center rounded-[8px] border border-accent/40 bg-accent/15 px-2.5 py-1 text-xs font-semibold tabular-nums text-accent"
              >
                {seasonPill}
              </span>
              {item.currentArc && (
                <span
                  data-testid="series-current-arc-pill"
                  className="inline-flex items-center rounded-[8px] border border-line bg-app px-2.5 py-1 text-xs font-medium text-ink"
                >
                  Arco: {item.currentArc}
                </span>
              )}
              {isAnime && animeModeLabel && (
                <span
                  data-testid="anime-watch-mode-pill"
                  className="inline-flex items-center rounded-[8px] border border-line bg-app px-2.5 py-1 text-[11px] font-medium text-muted"
                >
                  {animeModeLabel}
                </span>
              )}
            </div>
            <p className="text-xs tabular-nums text-muted">
              {Math.max(1, Number(item.totalSeasons) || 1)}{' '}
              {Number(item.totalSeasons) === 1
                ? 'temporada registrada'
                : 'temporadas registradas'}
              {isAnime && skippedFillers > 0 ? ` · ${skippedFillers} filler(s) pulado(s)` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="series-next-episode-btn"
              onClick={handleNextEpisode}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] bg-accent px-4 py-2 text-xs font-semibold tabular-nums text-accent-ink hover:opacity-90"
            >
              <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
              <span>Próximo episódio</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const patch = createExpandedSeasonPatch(item, {
                  defaultEpisodes: 12,
                  switchToNewSeason: true,
                });
                hapticSuccess();
                playTactileSound('page');
                onUpdateItem(item.id, patch);
                showToast?.({
                  message: `Temporada ${patch.totalSeasons} adicionada e liberada.`,
                  type: 'success',
                });
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-app px-3.5 py-2 text-xs font-semibold tabular-nums text-ink hover:border-accent"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Nova Temporada</span>
            </button>
          </div>
        </div>

        {/* Estado de acompanhamento rápido para Anime (modo leitura tátil, sem campos de formulário) */}
        {isAnime && (
          <div className="space-y-1.5 border-t border-line pt-3">
            <span className="block text-[11px] font-medium text-muted">
              Acompanhamento de Anime
            </span>
            <div className="flex flex-wrap gap-1.5">
              {ANIME_WATCH_MODE_OPTIONS.filter((o) => o.id).map((opt) => {
                const active = item.animeWatchMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      hapticTap();
                      onUpdateItem(item.id, {
                        animeWatchMode: active ? '' : opt.id,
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
        )}
      </section>

      <Suspense
        fallback={<div className="h-32 animate-pulse rounded-[12px] bg-card" />}
      >
        <EpisodeListTab
          item={item}
          tmdbKey={tmdbKey}
          omdbKey={omdbKey}
          onUpdateItem={onUpdateItem}
        />
      </Suspense>
    </div>
  );
}
