import { Plus } from 'lucide-react';
import { Suspense, lazy } from 'react';
import { hapticSuccess, hapticTap } from '../../../lib/haptics';
import {
  advanceEpisodeProgress,
  createExpandedSeasonPatch,
} from '../../../utils/backlogHelpers';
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
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Progresso Geral ·{' '}
              <span className="tabular-nums text-accent">
                T{curSeason} · Ep. {curEp}
                {Number(item.totalEpisodes) > 0
                  ? ` / ${item.totalEpisodes} eps`
                  : ' assistidos'}
              </span>
            </h2>
            <p className="mt-0.5 text-xs tabular-nums text-muted">
              {Math.max(1, Number(item.totalSeasons) || 1)}{' '}
              {Number(item.totalSeasons) === 1
                ? 'temporada registrada'
                : 'temporadas registradas'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const patch = advanceEpisodeProgress(item, 1, {
                  allowExpandSeasons: true,
                });
                hapticTap();
                playTactileSound('page');
                onUpdateItem(item.id, patch);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] bg-accent px-4 py-2 text-xs font-semibold tabular-nums text-accent-ink hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>+1 Ep</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const patch = advanceEpisodeProgress(item, 3, {
                  allowExpandSeasons: true,
                });
                hapticTap();
                playTactileSound('page');
                onUpdateItem(item.id, patch);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-app px-3.5 py-2 text-xs font-semibold tabular-nums text-ink hover:border-accent"
            >
              <span>+3 Eps</span>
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
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-dashed border-line bg-app px-3.5 py-2 text-xs font-semibold tabular-nums text-accent hover:border-accent"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>+ Nova Temporada</span>
            </button>
          </div>
        </div>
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
