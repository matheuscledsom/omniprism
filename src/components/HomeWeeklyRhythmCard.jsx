import { Activity } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import { computeWeeklyRhythmSummary } from '../lib/weeklyRhythm.js';

/**
 * Cartão discreto "Seu Ritmo" (7 dias) na Home.
 * Carregado via import() dinâmico para manter o bundle inicial enxuto;
 * usa apenas tipografia, tabular-nums e uma barra fina minimalista (sem gráficos pesados).
 */
export const HomeWeeklyRhythmCard = memo(function HomeWeeklyRhythmCard({
  items = [],
  readingSessions = [],
  dailyLogs = {},
  domainFilter = 'all',
  bookReadingSessionsOverride = null,
}) {
  const [loadedBookSessions, setLoadedBookSessions] = useState([]);

  useEffect(() => {
    if (Array.isArray(bookReadingSessionsOverride)) return undefined;
    let cancelled = false;
    import('../services/bookStorage.js')
      .then((mod) => mod.listBookReadingSessions?.())
      .then((sessions) => {
        if (!cancelled && Array.isArray(sessions)) {
          setLoadedBookSessions(sessions);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [bookReadingSessionsOverride]);

  const effectiveBookSessions = Array.isArray(bookReadingSessionsOverride)
    ? bookReadingSessionsOverride
    : loadedBookSessions;

  const summary = useMemo(
    () =>
      computeWeeklyRhythmSummary({
        items,
        bookReadingSessions: effectiveBookSessions,
        readingSessions,
        dailyLogs,
        domainFilter,
      }),
    [items, effectiveBookSessions, readingSessions, dailyLogs, domainFilter]
  );

  return (
    <section
      data-testid="home-weekly-rhythm-card"
      aria-label="Seu Ritmo semanal"
      className="space-y-3 rounded-[12px] border border-line bg-card p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Activity className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.6} />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink">
            Seu Ritmo
          </h2>
          <span className="text-[11px] text-subtle">· {summary.periodLabel}</span>
        </div>
        <span
          data-testid="home-weekly-rhythm-days"
          className="shrink-0 text-xs font-semibold tabular-nums text-ink"
        >
          {summary.activeDaysCount}/7 dias
        </span>
      </div>

      {/* Barra fina minimalista de consistência na semana */}
      <div
        role="progressbar"
        aria-label="Dias ativos nos últimos 7 dias"
        aria-valuemin={0}
        aria-valuemax={7}
        aria-valuenow={summary.activeDaysCount}
        className="h-1 w-full overflow-hidden rounded-full bg-line"
      >
        <div
          className="h-full rounded-full bg-accent transition-all duration-200 motion-reduce:transition-none"
          style={{ width: `${Math.min(100, summary.activeDaysPct)}%` }}
        />
      </div>

      {summary.hasActivity ? (
        <div
          className={`grid gap-2 ${
            summary.pillars.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
          }`}
        >
          {summary.pillars.map((pillar) => (
            <div
              key={pillar.id}
              data-testid={`home-rhythm-pillar-${pillar.id}`}
              className="min-w-0 rounded-[8px] border border-line bg-app px-2.5 py-2"
            >
              <p className="text-[10px] font-medium uppercase tracking-wider text-subtle">
                {pillar.label}
              </p>
              <p
                className={`mt-0.5 truncate text-xs font-semibold tabular-nums ${
                  pillar.active ? 'text-ink' : 'text-muted'
                }`}
              >
                {pillar.value}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted">
          Registre uma leitura, episódio ou sessão de jogo para acompanhar seu ritmo semanal.
        </p>
      )}
    </section>
  );
});

export default HomeWeeklyRhythmCard;
