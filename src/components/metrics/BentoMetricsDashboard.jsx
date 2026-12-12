import {
  BarChart2,
  Calendar,
  Clock,
  Flame,
  Layers,
  Target,
  TrendingUp,
} from 'lucide-react';
import { memo, useEffect, useId, useMemo, useState } from 'react';
import { hapticTap } from '../../lib/haptics.js';
import { computeBentoMetricsSnapshot } from '../../services/metricsSheetsEngine.js';
import { NativeSegmentedControl } from '../native/NativeSegmentedControl.jsx';

const BAR_SERIES_OPTIONS = Object.freeze([
  { value: 'weekly', label: '7 dias' },
  { value: 'monthly', label: '12 meses' },
]);

const HEAT_LEVEL_CLASSES = Object.freeze([
  'bg-app border border-line',
  'bg-accent/25 border border-accent/20',
  'bg-accent/50 border border-accent/30',
  'bg-accent/75 border border-accent/40',
  'bg-accent border border-accent',
]);

/**
 * Bento Dashboard Editorial da aba Métricas (OmniPrism v2.10.0 — Etapa 10C).
 * Carregado via React.lazy (fora do bundle inicial index-*.js).
 * Compatível com temas Claro, Sépia e OLED Escuro (#050505) usando 100% tokens OKLCH.
 */
export const BentoMetricsDashboard = memo(function BentoMetricsDashboard({
  items = [],
  filteredItems = null,
  profile = null,
  bookReadingSessions = [],
  readingSessions = [],
  dailyLogs = {},
  streakHistory = [],
  libraryBooks = [],
  period = 'all',
  world = 'all',
  onSelectWorld = null,
}) {
  const hatchPatternId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : false
  );
  const [barMode, setBarMode] = useState('weekly');
  const [selectedCell, setSelectedCell] = useState(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e) => setIsDesktop(Boolean(e.matches));
    setIsDesktop(Boolean(mq.matches));
    mq.addEventListener?.('change', onChange);
    return () => {
      mq.removeEventListener?.('change', onChange);
    };
  }, []);

  const heatmapWeeks = isDesktop ? 24 : 16;

  const snapshot = useMemo(
    () =>
      computeBentoMetricsSnapshot({
        items,
        filteredItems,
        profile,
        bookReadingSessions,
        readingSessions,
        dailyLogs,
        streakHistory,
        libraryBooks,
        period,
        world,
        weeks: heatmapWeeks,
      }),
    [
      items,
      filteredItems,
      profile,
      bookReadingSessions,
      readingSessions,
      dailyLogs,
      streakHistory,
      libraryBooks,
      period,
      world,
      heatmapWeeks,
    ]
  );

  const activeSeries =
    barMode === 'monthly' ? snapshot.barSeries.monthly : snapshot.barSeries.weekly;

  // Geometria do arco semicircular (Progresso Geral)
  const arcRadius = 52;
  const arcCircumference = Math.PI * arcRadius;
  const completionPct = Math.max(0, Math.min(100, snapshot.overallProgress.completionPct));
  const arcDashOffset = arcCircumference * (1 - completionPct / 100);

  return (
    <div data-testid="bento-metrics-dashboard" className="space-y-3.5">
      {/* 1. Grade 2x2 de KPIs Bento */}
      <section
        data-testid="bento-kpi-grid"
        aria-label="Indicadores principais Bento"
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
      >
        {/* Card 1: Protagonista sólido com token de destaque (contraste AA/AAA garantido) */}
        <article
          data-testid="bento-kpi-total"
          className="flex flex-col justify-between rounded-[16px] border border-accent bg-accent p-3.5 text-accent-ink"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider opacity-90">
              Total no recorte
            </span>
            <TrendingUp className="h-4 w-4 shrink-0 opacity-90" strokeWidth={1.8} />
          </div>
          <div className="mt-2.5">
            <p className="font-editorial text-3xl font-bold leading-none tabular-nums">
              {snapshot.kpis.total}
            </p>
            <p className="mt-1.5 inline-flex items-center rounded-[6px] bg-black/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums">
              {snapshot.kpis.deltaLabel}
            </p>
          </div>
        </article>

        {/* Card 2: Sequência (Streak) */}
        <article
          data-testid="bento-kpi-streak"
          className="flex flex-col justify-between rounded-[16px] border border-line bg-card p-3.5 text-ink"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
              Sequência
            </span>
            <Flame className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.8} />
          </div>
          <div className="mt-2.5">
            <p className="font-editorial text-3xl font-bold leading-none tabular-nums text-ink">
              {snapshot.kpis.currentStreak}
              <span className="ml-0.5 text-sm font-semibold text-muted">d</span>
            </p>
            <p className="mt-1.5 text-[11px] tabular-nums text-muted">
              Recorde: {snapshot.kpis.longestStreak}d
            </p>
          </div>
        </article>

        {/* Card 3: Tempo / Ritmo */}
        <article
          data-testid="bento-kpi-pace"
          className="flex flex-col justify-between rounded-[16px] border border-line bg-card p-3.5 text-ink"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
              Tempo &amp; Ritmo
            </span>
            <Clock className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.8} />
          </div>
          <div className="mt-2.5">
            <p className="font-editorial text-2xl font-bold leading-tight tabular-nums text-ink sm:text-3xl">
              {snapshot.kpis.paceLabel}
            </p>
            <p className="mt-1.5 truncate text-[11px] tabular-nums text-muted">
              {snapshot.kpis.paceSubLabel}
            </p>
          </div>
        </article>

        {/* Card 4: Meta Anual */}
        <article
          data-testid="bento-kpi-goal"
          className="flex flex-col justify-between rounded-[16px] border border-line bg-card p-3.5 text-ink"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
              Meta {snapshot.kpis.goalYear}
            </span>
            <Target className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.8} />
          </div>
          <div className="mt-2 space-y-1.5">
            <div className="flex items-baseline justify-between gap-1 tabular-nums">
              <p className="font-editorial text-2xl font-bold leading-none text-ink sm:text-3xl">
                {snapshot.kpis.goalPct}%
              </p>
              <span className="text-[11px] text-muted">
                {snapshot.kpis.goalCompleted}/{snapshot.kpis.goalTarget}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={`Progresso da meta anual ${snapshot.kpis.goalYear}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={snapshot.kpis.goalPct}
              className="h-1.5 w-full overflow-hidden rounded-full bg-line"
            >
              <div
                className="h-full rounded-full bg-accent transition-all duration-300 motion-reduce:transition-none"
                style={{ width: `${Math.min(100, snapshot.kpis.goalPct)}%` }}
              />
            </div>
          </div>
        </article>
      </section>

      {/* 2. Grade Principal Bento (Heatmap + Analytics de Barras + Arco Geral) */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {/* Heatmap de Consistência */}
        <section
          data-testid="bento-heatmap-card"
          aria-label="Heatmap de consistência diária"
          className="space-y-3 rounded-[16px] border border-line bg-card p-4 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-accent" strokeWidth={1.7} />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink">
                Consistência ({snapshot.heatmap.weeks} semanas)
              </h2>
            </div>
            <span className="text-[11px] font-medium tabular-nums text-muted">
              {snapshot.heatmap.totalActiveDays} dias ativos
            </span>
          </div>

          <div className="overflow-x-auto pb-1 no-scrollbar">
            <div
              className="inline-flex gap-1"
              role="grid"
              aria-label="Grade de atividade diária"
            >
              {snapshot.heatmap.columns.map((col, colIdx) => (
                <div key={`w-${colIdx}`} className="flex flex-col gap-1" role="row">
                  {col.map((cell) => {
                    const isSelected = selectedCell?.dateKey === cell.dateKey;
                    const levelClass = HEAT_LEVEL_CLASSES[cell.level] || HEAT_LEVEL_CLASSES[0];
                    return (
                      <button
                        key={cell.dateKey}
                        type="button"
                        disabled={cell.isFuture}
                        onMouseEnter={() => {
                          if (!cell.isFuture) setSelectedCell(cell);
                        }}
                        onFocus={() => {
                          if (!cell.isFuture) setSelectedCell(cell);
                        }}
                        onClick={() => {
                          if (cell.isFuture) return;
                          hapticTap();
                          setSelectedCell(cell);
                        }}
                        aria-label={`${cell.labelPtBr}: ${cell.count} registro${cell.count === 1 ? '' : 's'}`}
                        className={`h-3.5 w-3.5 rounded-[4px] transition-transform motion-reduce:transition-none ${levelClass} ${
                          cell.isFuture ? 'opacity-25' : 'hover:scale-110'
                        } ${isSelected ? 'ring-2 ring-ink ring-offset-1 ring-offset-card' : ''}`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-subtle">
            <span data-testid="bento-heatmap-tooltip" className="tabular-nums text-muted">
              {selectedCell
                ? `${selectedCell.labelPtBr} (${selectedCell.weekdayShort}) · ${selectedCell.count} ${
                    selectedCell.count === 1 ? 'atividade' : 'atividades'
                  }`
                : 'Toque ou passe o mouse em um dia para inspecionar.'}
            </span>
            <div
              data-testid="bento-heatmap-legend"
              className="inline-flex items-center gap-1 text-[10px]"
            >
              <span>Menos</span>
              {HEAT_LEVEL_CLASSES.map((cls, lvl) => (
                <span
                  key={`lg-${lvl}`}
                  aria-hidden="true"
                  className={`inline-block h-2.5 w-2.5 rounded-[3px] ${cls}`}
                />
              ))}
              <span>Mais</span>
            </div>
          </div>
        </section>

        {/* Progresso Geral (Arco Semicircular) & Distribuição por Mundo */}
        <section
          data-testid="bento-progress-arc-card"
          aria-label="Progresso geral e distribuição por mundo"
          className="flex flex-col justify-between gap-3 rounded-[16px] border border-line bg-card p-4 lg:col-span-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-accent" strokeWidth={1.7} />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink">
                Progresso Geral
              </h2>
            </div>
            <span className="text-[11px] tabular-nums text-muted">
              {snapshot.overallProgress.completedCount}/{snapshot.overallProgress.totalCount} concluídas
            </span>
          </div>

          <div className="flex flex-col items-center gap-3 sm:flex-row">
            {/* Arco Semicircular SVG */}
            <div className="relative flex w-36 shrink-0 flex-col items-center">
              <svg
                data-testid="bento-progress-arc-svg"
                viewBox="0 0 132 76"
                className="h-[76px] w-[132px]"
                role="img"
                aria-label={`${completionPct}% das obras concluídas`}
              >
                <path
                  d="M 14 66 A 52 52 0 0 1 118 66"
                  fill="none"
                  stroke="var(--border-subtle)"
                  strokeWidth="12"
                  strokeLinecap="round"
                />
                <path
                  d="M 14 66 A 52 52 0 0 1 118 66"
                  fill="none"
                  stroke="var(--accent-color)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={arcCircumference}
                  strokeDashoffset={arcDashOffset}
                />
              </svg>
              <div className="-mt-7 text-center">
                <p className="font-editorial text-2xl font-bold leading-none tabular-nums text-ink">
                  {completionPct}%
                </p>
                <p className="mt-0.5 text-[10px] text-subtle">Concluído</p>
              </div>
            </div>

            {/* Distribuição compacta pelos 4 Mundos */}
            <div className="w-full min-w-0 flex-1 space-y-2">
              {snapshot.worldDistribution.map((dom) => (
                <button
                  key={dom.domainId}
                  type="button"
                  onClick={() => {
                    if (typeof onSelectWorld !== 'function') return;
                    hapticTap();
                    onSelectWorld(world === dom.domainId ? 'all' : dom.domainId);
                  }}
                  className="block w-full space-y-1 rounded-[8px] px-1.5 py-1 text-left hover:bg-app/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                    <span className="font-semibold text-ink">{dom.label}</span>
                    <span className="text-muted">
                      {dom.completed}/{dom.total} · {dom.pct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-200 motion-reduce:transition-none"
                      style={{ width: `${dom.pct}%` }}
                    />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* 3. Cartão Analytics: Barras Arredondadas em Pílula com Padrão Diagonal Hachurado */}
      <section
        data-testid="bento-analytics-bars-card"
        aria-label="Analytics de ritmo semanal e mensal"
        className="space-y-3 rounded-[16px] border border-line bg-card p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart2 className="h-4 w-4 text-accent" strokeWidth={1.7} />
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink">
                Ritmo &amp; Meta
              </h2>
              <p className="text-[11px] text-subtle">
                Preenchimento sólido = concluído · hachurado = restante da meta
              </p>
            </div>
          </div>
          <div className="w-full max-w-[200px]" data-testid="bento-bars-mode-toggle">
            <NativeSegmentedControl
              ariaLabel="Alternar gráfico de barras entre 7 dias e 12 meses"
              options={BAR_SERIES_OPTIONS}
              value={barMode}
              onChange={(val) => {
                hapticTap();
                setBarMode(val);
              }}
            />
          </div>
        </div>

        <div className="w-full overflow-x-auto no-scrollbar">
          <svg
            data-testid="bento-bars-svg"
            viewBox={`0 0 ${Math.max(280, activeSeries.bars.length * 44)} 148`}
            className="h-[150px] w-full min-w-[280px]"
            role="img"
            aria-label={
              barMode === 'monthly'
                ? 'Gráfico de conclusões mensais com meta hachurada'
                : 'Gráfico de atividade nos últimos 7 dias com meta hachurada'
            }
          >
            <defs>
              <pattern
                id={hatchPatternId}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="6"
                  stroke="var(--text-subtle)"
                  strokeOpacity="0.45"
                  strokeWidth="2"
                />
              </pattern>
            </defs>

            {activeSeries.bars.map((bar, idx) => {
              const slotW = 44;
              const barW = barMode === 'monthly' ? 20 : 26;
              const x = idx * slotW + (slotW - barW) / 2;
              const maxH = 98;
              const baseY = 118;

              const targetH = Math.max(12, Math.round((bar.targetPct / 100) * maxH));
              const fillH =
                bar.completed > 0
                  ? Math.max(10, Math.round((bar.fillPct / 100) * maxH))
                  : 0;
              const trackH = Math.max(targetH, fillH);
              const rx = Math.min(10, barW / 2);

              return (
                <g key={bar.key}>
                  {/* Barra hachurada da meta/pendente */}
                  <rect
                    x={x}
                    y={baseY - trackH}
                    width={barW}
                    height={trackH}
                    rx={rx}
                    fill={`url(#${hatchPatternId})`}
                    stroke="var(--border-subtle)"
                    strokeWidth="1"
                  />
                  {/* Barra sólida do realizado */}
                  {fillH > 0 && (
                    <rect
                      x={x}
                      y={baseY - fillH}
                      width={barW}
                      height={fillH}
                      rx={rx}
                      fill="var(--accent-color)"
                    />
                  )}
                  {/* Valor numérico no topo */}
                  <text
                    x={x + barW / 2}
                    y={Math.max(12, baseY - trackH - 5)}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="600"
                    fill="var(--text-secondary)"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {bar.completed}
                  </text>
                  {/* Rótulo no eixo X */}
                  <text
                    x={x + barW / 2}
                    y={138}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight={bar.isToday || bar.isCurrentMonth ? '700' : '500'}
                    fill={
                      bar.isToday || bar.isCurrentMonth
                        ? 'var(--accent-color)'
                        : 'var(--text-subtle)'
                    }
                  >
                    {bar.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </section>
    </div>
  );
});

export default BentoMetricsDashboard;
