import { Check } from 'lucide-react';
import { registerWorkSection } from '../../lib/workSections.js';

export const MOVIE_RUNTIME_SECTION_ID = 'cinema-movie-runtime-session';

export function MovieRuntimeSessionSection({
  item,
  onUpdateItem,
  onMarkCompleted,
}) {
  if (!item) return null;
  const runtime = Number(item.runtimeMinutes) || 0;
  const watched = Number(item.watchedMinutes) || 0;

  return (
    <section
      data-work-section-id={MOVIE_RUNTIME_SECTION_ID}
      className="rounded-2xl border border-line bg-card p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">
            Sessão &amp; Duração do Filme
          </h2>
          <p className="mt-0.5 text-xs tabular-nums text-muted">
            Duração total: {runtime > 0 ? `${runtime} min` : 'Não informada'}
            {watched > 0 ? ` · Assistido até ${watched} min` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const total = runtime || 120;
              const nextMin = Math.min(total, watched + 15);
              onUpdateItem?.(item.id, {
                watchedMinutes: nextMin,
                status: nextMin >= total ? 'completed' : 'in-progress',
                inBacklog: true,
              });
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line bg-app px-3.5 py-2 text-xs font-semibold tabular-nums text-ink hover:border-accent"
          >
            <span>+15 min</span>
          </button>
          <button
            type="button"
            onClick={() => onMarkCompleted?.()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90"
          >
            <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Marcar Filme Concluído</span>
          </button>
        </div>
      </div>
    </section>
  );
}

export function registerDefaultWorkSections() {
  return registerWorkSection('cinema', {
    id: MOVIE_RUNTIME_SECTION_ID,
    slot: 'episodes',
    order: 10,
    visibleIf: (ctx) => ctx?.workDomain === 'cinema' && !ctx?.isEpisodic,
    render: (ctx) => (
      <MovieRuntimeSessionSection
        key={MOVIE_RUNTIME_SECTION_ID}
        item={ctx.item}
        onUpdateItem={ctx.onUpdateItem}
        onMarkCompleted={ctx.onMarkCompleted}
      />
    ),
  });
}

// Auto-registro da secao migrada como prova de conceito do registro extensivel
registerDefaultWorkSections();
