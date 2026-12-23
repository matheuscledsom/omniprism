import { ArrowRight } from 'lucide-react';
import { memo } from 'react';
import { getDisplayTitles } from '../../utils/backlogHelpers.js';
import { CoverArt } from '../CoverArt.jsx';

/**
 * Carrossel horizontal editorial de capas para o Início:
 * - "Outras em andamento" (até 10, com barra fina de progresso na base e "Ver todos")
 * - "Próximos da fila"
 * Largura calibrada para deixar um pedaço da próxima capa visível (efeito peek) no mobile.
 */
export const HomeCoverCarousel = memo(function HomeCoverCarousel({
  title,
  entries = [],
  testId = 'home-cover-carousel',
  showProgress = false,
  seeAllLabel = 'Ver todos',
  seeAllTestId = null,
  onSeeAll = null,
  onSelectWork,
}) {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  return (
    <section aria-label={title} data-testid={testId} className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="font-editorial truncate text-base font-semibold tracking-tight text-ink">
            {title}
          </h2>
          <span className="shrink-0 text-xs font-medium tabular-nums text-subtle">
            {entries.length}
          </span>
        </div>

        {typeof onSeeAll === 'function' && (
          <button
            type="button"
            data-testid={seeAllTestId || undefined}
            onClick={onSeeAll}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[8px] px-2 text-xs font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span>{seeAllLabel}</span>
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
          </button>
        )}
      </div>

      <div
        data-horizontal-carousel="true"
        className="no-scrollbar -mx-1 flex snap-x snap-proximity gap-3 overflow-x-auto px-1 pb-1"
      >
        {entries.map((entry) => {
          const work = entry.work || entry;
          if (!work?.id) return null;
          const isMusic = entry.domain === 'music' || work.domain === 'music';
          const titles = getDisplayTitles(work, 'bilingual');
          const pct =
            showProgress && typeof entry.progressPct === 'number'
              ? Math.min(100, Math.max(0, entry.progressPct))
              : null;

          return (
            <button
              key={work.id}
              type="button"
              onClick={(e) => onSelectWork?.(work, e.currentTarget)}
              aria-label={`Abrir ficha de ${work.title}`}
              className="group flex w-[104px] shrink-0 snap-start flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-[10px] sm:w-[118px]"
            >
              <div className="relative w-full overflow-hidden rounded-[10px]">
                <CoverArt
                  item={work}
                  compact
                  aspectRatio={isMusic ? '1:1' : '2:3'}
                  className="w-full rounded-[10px]"
                />
                {pct !== null && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-black/45"
                  >
                    <div
                      className="h-full bg-accent"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>

              <p className="mt-1.5 line-clamp-2 text-xs font-semibold leading-snug text-ink group-hover:text-accent">
                {titles.primary}
              </p>
              {showProgress && entry.metricLabel ? (
                <p className="mt-0.5 truncate text-[11px] tabular-nums text-muted">
                  {entry.metricLabel}
                </p>
              ) : (
                (work.creator || work.director || work.author) && (
                  <p className="mt-0.5 truncate text-[11px] text-muted">
                    {work.creator || work.director || work.author}
                  </p>
                )
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
});
