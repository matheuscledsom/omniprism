import {
  Award,
  BarChart2,
  BookOpen,
  Calendar,
  Clock,
  Layers,
  Search,
  Share2,
  Target,
  TrendingUp,
  X,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { DomainSwitcherBar } from '../components/DomainSwitcherBar';
import { ReadingHeatmapWidget } from '../components/ReadingHeatmapWidget';
import { VectorIcon } from '../components/VectorIcon';
import { NativeEmptyState } from '../components/native/NativeEmptyState';
import { NativeGroupedList, NativeRow } from '../components/native/NativeGroupedList';
import { NativeSegmentedControl } from '../components/native/NativeSegmentedControl';
import { NativeSkeleton } from '../components/native/NativeSkeleton';
import { NativeStepper } from '../components/native/NativeStepper';
import { getDomainMeta, inferDomainFromWork, normalizeDomainId } from '../config/domainConfig';
import {
  ANNUAL_GOAL_MAX,
  ANNUAL_GOAL_MIN,
  computeAnnualGoalsProgress,
  updateDomainAnnualGoal,
} from '../lib/annualGoals';
import { hapticTap } from '../lib/haptics';
import { loadReaderPreferences, subscribeReaderPreferences } from '../lib/readerThemeTokens';
import { computeReadingMetricsDashboard } from '../lib/readingTime';
import {
  computeDomainStatsMetrics,
  computeGlobalOmniMetrics,
} from '../utils/profileMetrics';

const BentoMetricsDashboard = lazy(() =>
  import('../components/metrics/BentoMetricsDashboard.jsx').then((m) => ({
    default: m.BentoMetricsDashboard,
  }))
);
const MetricsSheetsView = lazy(() =>
  import('../components/metrics/MetricsSheetsView.jsx').then((m) => ({
    default: m.MetricsSheetsView,
  }))
);

const VIEW_MODE_OPTIONS = Object.freeze([
  { value: 'metrics', label: 'Métricas' },
  { value: 'sheets', label: 'Sheets' },
]);

const PERIOD_OPTIONS = Object.freeze([
  { value: 'all', label: 'Tudo' },
  { value: 'year', label: 'Este ano' },
  { value: 'month', label: 'Este mês' },
]);

const STATUS_FILTER_PILLS = Object.freeze([
  { value: 'all', label: 'Todos' },
  { value: 'in_progress', label: 'Em andamento' },
  { value: 'completed', label: 'Concluídos' },
  { value: 'planned', label: 'Planejados' },
  { value: 'paused', label: 'Pausados' },
]);

const DOMAIN_STATS_COPY = {
  cinema: {
    subtitle:
      'Tempo Acumulado em Tela, Episódios Vistos, Obras Concluídas e Média Geral do catálogo audiovisual',
    emptyTitle: 'Sem métricas de Cinema & Séries ainda',
    emptyDescription:
      'Catalogue seu primeiro filme, série ou anime para acompanhar horas, episódios e décadas.',
    distributionAria: 'Distribuição por formato e década',
    rankingAria: 'Top 5 diretores, estúdios e gêneros',
  },
  reading: {
    subtitle: 'Páginas lidas, capítulos, formatos de leitura e autores mais lidos',
    emptyTitle: 'Sem métricas de Leitura & Acadêmico ainda',
    emptyDescription:
      'Catalogue seu primeiro livro, mangá, paper ou obra técnica para acompanhar seu ritmo.',
    distributionAria: 'Distribuição por tipo de leitura e formato',
    rankingAria: 'Top 5 autores e gêneros de leitura',
  },
  games: {
    subtitle: 'Horas jogadas, zerados/100%, plataformas, edições e notas na escala 0–11',
    emptyTitle: 'Sem métricas de Games ainda',
    emptyDescription:
      'Catalogue seu primeiro jogo, remake ou expansão para acompanhar plataformas e campanhas.',
    distributionAria: 'Distribuição por plataforma e tipo de edição',
    rankingAria: 'Top 5 franquias e gêneros de games',
  },
  music: {
    subtitle: 'Álbuns, faixas, escutas acumuladas, subgêneros e artistas mais ouvidos',
    emptyTitle: 'Sem métricas de Música ainda',
    emptyDescription:
      'Catalogue seu primeiro álbum, faixa individual ou show ao vivo para ver sua discografia.',
    distributionAria: 'Distribuição por subgênero e formato musical',
    rankingAria: 'Top 5 artistas, bandas e subgêneros',
  },
  global: {
    subtitle: 'Panorama consolidado dos 4 portais do OmniPrism (Cinema, Leitura, Games e Música)',
    emptyTitle: 'Seu catálogo OmniPrism ainda está vazio',
    emptyDescription:
      'Catalogue obras em qualquer um dos 4 portais para visualizar sua visão global.',
    distributionAria: 'Distribuição global pelos 4 portais e status',
    rankingAria: 'Top 5 criadores e gêneros globais',
  },
};

function normalizeStatsQuery(raw = '') {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function matchesStatsCanonicalStatus(item, statusFilter = 'all') {
  if (statusFilter === 'all') return true;
  const raw = String(item?.status || 'queued').trim().toLowerCase();
  if (statusFilter === 'in_progress') return raw === 'playing' || raw === 'rewatching';
  if (statusFilter === 'completed') return raw === 'completed';
  if (statusFilter === 'planned') return raw === 'queued' || raw === 'wishlist';
  if (statusFilter === 'paused') return raw === 'paused' || raw === 'on_hold';
  if (statusFilter === 'dropped') return raw === 'dropped';
  return true;
}

function filterItemsByPeriodAndCriteria(
  items = [],
  { period = 'all', status = 'all', query = '' } = {}
) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const cutoff30d = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const cleanQuery = normalizeStatsQuery(query);

  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!item || item.inBacklog === false) return false;
    if (!matchesStatsCanonicalStatus(item, status)) return false;

    if (period !== 'all') {
      const rawDate =
        item.completedDate ||
        item.firstCompletedAt ||
        item.completedAt ||
        item.updatedAt ||
        item.createdAt;
      if (!rawDate) return false;
      const ts = Date.parse(rawDate);
      if (!Number.isFinite(ts)) return false;
      const dt = new Date(ts);
      if (period === 'year' && dt.getFullYear() !== currentYear) return false;
      if (
        period === 'month' &&
        (dt.getFullYear() !== currentYear || dt.getMonth() !== currentMonth)
      ) {
        return false;
      }
      if (period === '30d' && ts < cutoff30d) return false;
    }

    if (cleanQuery) {
      const hay = normalizeStatsQuery(
        [
          item.title,
          item.originalTitle,
          item.creator,
          item.director,
          item.studio,
          item.author,
          item.universeName,
          item.franchiseName,
          item.seriesName,
        ]
          .filter(Boolean)
          .join(' ')
      );
      if (!hay.includes(cleanQuery)) return false;
    }

    return true;
  });
}

export function StatsScreen({
  items = [],
  profile = null,
  onUpdateProfile = null,
  onUpdateItem = null,
  onSelectItem = null,
  activeDomain = 'cinema',
  onSelectDomain,
  themeMode = 'dark',
  readingSessions = [],
  streakHistory = [],
  dailyLogs = {},
  onOpenWrapped,
  initialViewMode = 'metrics',
}) {
  const cleanDomain = normalizeDomainId(activeDomain);
  const domainMeta = useMemo(() => getDomainMeta(cleanDomain), [cleanDomain]);
  const [viewMode, setViewMode] = useState(initialViewMode === 'sheets' ? 'sheets' : 'metrics');
  const [viewScope, setViewScope] = useState('domain');
  const [periodFilter, setPeriodFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [rankingMode, setRankingMode] = useState('primary');
  const [breakdownTab, setBreakdownTab] = useState('primary');
  // Todas as 5 seções recolhidas por padrão (Leitura, Metas, Distribuição, Top 5, Mapa de Sessões)
  const [openSections, setOpenSections] = useState({});
  const [libraryBooks, setLibraryBooks] = useState([]);
  const [bookReadingSessions, setBookReadingSessions] = useState([]);
  const [readerPrefs, setReaderPrefs] = useState(() => loadReaderPreferences());

  useEffect(() => subscribeReaderPreferences(setReaderPrefs), []);

  useEffect(() => {
    setRankingMode('primary');
    setBreakdownTab('primary');
  }, [cleanDomain, viewScope]);

  const toggleSection = useCallback((sectionId) => {
    hapticTap();
    setOpenSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  }, []);

  // Carrega sessões reais de leitura do IndexedDB (`reading_sessions` da Biblioteca)
  useEffect(() => {
    let cancelled = false;
    import('../services/bookStorage.js')
      .then(async (mod) => {
        const [loadedBooks, loadedSessions] = await Promise.all([
          mod.listBookFiles({ includeBlob: false }),
          mod.listBookReadingSessions(),
        ]);
        if (!cancelled) {
          setLibraryBooks(loadedBooks);
          setBookReadingSessions(loadedSessions);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cleanDomain, viewScope]);

  const scopedItems = useMemo(
    () =>
      filterItemsByPeriodAndCriteria(items, {
        period: periodFilter,
        status: statusFilter,
        query: deferredSearchQuery,
      }),
    [items, periodFilter, statusFilter, deferredSearchQuery]
  );

  const activeWorldFilter = viewScope === 'global' ? 'all' : cleanDomain;

  const filteredItemsForViews = useMemo(() => {
    if (activeWorldFilter === 'all') return scopedItems;
    return scopedItems.filter((item) => inferDomainFromWork(item) === activeWorldFilter);
  }, [scopedItems, activeWorldFilter]);

  const readingTimeDashboard = useMemo(
    () =>
      computeReadingMetricsDashboard({
        books: libraryBooks,
        works: items,
        sessions: bookReadingSessions,
        prefs: readerPrefs,
      }),
    [libraryBooks, items, bookReadingSessions, readerPrefs]
  );

  const goalsProgress = useMemo(
    () => computeAnnualGoalsProgress(items, profile?.annualGoal),
    [items, profile?.annualGoal]
  );

  const effectiveScopeKey = viewScope === 'global' ? 'global' : cleanDomain;
  const copy = DOMAIN_STATS_COPY[effectiveScopeKey] || DOMAIN_STATS_COPY.cinema;

  const analytics = useMemo(
    () =>
      viewScope === 'global'
        ? computeGlobalOmniMetrics(scopedItems)
        : computeDomainStatsMetrics(scopedItems, cleanDomain),
    [scopedItems, viewScope, cleanDomain]
  );

  const activeDistributionRows = useMemo(
    () =>
      breakdownTab === 'primary'
        ? analytics.distribution.primaryRows
        : analytics.distribution.secondaryRows,
    [breakdownTab, analytics.distribution.primaryRows, analytics.distribution.secondaryRows]
  );

  const activeDistributionTitle =
    breakdownTab === 'primary'
      ? analytics.distribution.primaryTitle
      : analytics.distribution.secondaryTitle;

  const activeDistributionEmpty =
    breakdownTab === 'primary'
      ? analytics.distribution.primaryEmptyMessage
      : analytics.distribution.secondaryEmptyMessage;

  const activeRankingRows = useMemo(
    () =>
      (rankingMode === 'primary'
        ? analytics.ranking.primaryRows
        : analytics.ranking.secondaryRows
      ).slice(0, 5),
    [rankingMode, analytics.ranking.primaryRows, analytics.ranking.secondaryRows]
  );

  const activeRankingHeading =
    rankingMode === 'primary'
      ? analytics.ranking.primaryTabLabel
      : analytics.ranking.secondaryTabLabel;

  const handleOpenShare = useCallback(() => {
    hapticTap();
    onOpenWrapped?.(viewScope === 'global' ? 'global' : 'domain');
  }, [onOpenWrapped, viewScope]);

  const handleGoalChange = useCallback(
    (domainId, nextTarget) => {
      if (typeof onUpdateProfile !== 'function') return;
      const nextAnnualGoal = updateDomainAnnualGoal(
        profile?.annualGoal,
        domainId,
        nextTarget
      );
      onUpdateProfile({ annualGoal: nextAnnualGoal });
    },
    [onUpdateProfile, profile?.annualGoal]
  );

  return (
    <div className="space-y-3.5 pb-20">
      {/* Cabeçalho enxuto com UMA ação visível: Compartilhar (abre WrappedModal; Share Studio na Fase 5) */}
      <header className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="min-w-0 flex-1">
          <h1
            className="text-xl font-bold text-ink sm:text-2xl"
            style={{ letterSpacing: '-0.02em', lineHeight: 1.15 }}
          >
            Métricas · {viewScope === 'global' ? 'Visão Global OmniPrism' : domainMeta.label}
          </h1>
          <p className="mt-0.5 text-xs text-subtle">{copy.subtitle}</p>
        </div>

        {onOpenWrapped && (
          <button
            type="button"
            data-testid="stats-share-btn"
            onClick={handleOpenShare}
            aria-label="Compartilhar resumo de métricas (Omni Wrapped)"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Share2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Compartilhar</span>
          </button>
        )}
      </header>

      {/* Alternador de Visão no Topo: Métricas (Bento) | Sheets (Planilha Interativa) */}
      <div className="w-full max-w-xs" data-testid="stats-view-mode-switcher">
        <NativeSegmentedControl
          ariaLabel="Alternar modo da aba Métricas entre Bento Dashboard e Sheets"
          value={viewMode}
          onChange={(nextMode) => {
            hapticTap();
            setViewMode(nextMode);
          }}
          options={VIEW_MODE_OPTIONS}
        />
      </div>

      {/* Barra compartilhada de filtros rápidos: Mundos · Período · Status · Busca */}
      <div className="space-y-2.5" data-testid="stats-shared-filters">
        <DomainSwitcherBar
          compact
          includeAll
          activeDomain={activeWorldFilter}
          onSelectDomain={(nextDom) => {
            hapticTap();
            if (nextDom === 'all') {
              setViewScope('global');
            } else {
              setViewScope('domain');
              onSelectDomain?.(nextDom);
            }
          }}
          items={items}
          themeMode={themeMode}
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-auto sm:min-w-[230px]" data-testid="stats-period-selector">
            <NativeSegmentedControl
              ariaLabel="Período das métricas"
              value={periodFilter}
              onChange={(val) => {
                hapticTap();
                setPeriodFilter(val);
              }}
              options={PERIOD_OPTIONS}
            />
          </div>

          <div className="relative min-w-[180px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
              strokeWidth={1.6}
            />
            <input
              type="search"
              data-testid="stats-shared-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar título, criador ou universo..."
              aria-label="Filtrar obras em Métricas e Sheets"
              className="min-h-[44px] w-full rounded-[10px] border border-line bg-card pl-9 pr-9 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Limpar busca de métricas"
                className="absolute right-0.5 top-1/2 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-[8px] text-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>

        <div
          role="group"
          aria-label="Filtrar por status"
          className="flex gap-1.5 overflow-x-auto pb-0.5 no-scrollbar"
        >
          {STATUS_FILTER_PILLS.map((pill) => {
            const active = statusFilter === pill.value;
            return (
              <button
                key={pill.value}
                type="button"
                aria-pressed={active}
                data-testid={`stats-status-pill-${pill.value}`}
                onClick={() => {
                  hapticTap();
                  setStatusFilter(pill.value);
                }}
                className={`inline-flex min-h-[44px] shrink-0 items-center rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                  active
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-card text-muted hover:border-muted hover:text-ink'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {viewMode === 'sheets' ? (
        <div data-testid="stats-sheets-container">
          <Suspense fallback={<NativeSkeleton variant="card" count={2} />}>
            <MetricsSheetsView
              filteredItems={filteredItemsForViews}
              bookReadingSessions={bookReadingSessions}
              libraryBooks={libraryBooks}
              onUpdateItem={onUpdateItem}
              onSelectItem={onSelectItem}
            />
          </Suspense>
        </div>
      ) : (
        <>
          {filteredItemsForViews.length === 0 && (
            <div className="rounded-[12px] border border-line bg-card">
              <NativeEmptyState
                icon={BarChart2}
                title={copy.emptyTitle}
                description={copy.emptyDescription}
                actionLabel={
                  viewScope !== 'global' || statusFilter !== 'all' || searchQuery
                    ? 'Limpar filtros'
                    : undefined
                }
                onAction={
                  viewScope !== 'global' || statusFilter !== 'all' || searchQuery
                    ? () => {
                        hapticTap();
                        setViewScope('global');
                        setStatusFilter('all');
                        setPeriodFilter('all');
                        setSearchQuery('');
                      }
                    : undefined
                }
              />
            </div>
          )}

          {/* Bento Dashboard Editorial (lazy-load: KPIs 2x2, Heatmap, Barras Hachuradas, Arco Semicircular) */}
          <Suspense fallback={<NativeSkeleton variant="card" count={2} />}>
            <BentoMetricsDashboard
              items={items}
              filteredItems={filteredItemsForViews}
              profile={profile}
              bookReadingSessions={bookReadingSessions}
              readingSessions={readingSessions}
              dailyLogs={dailyLogs}
              streakHistory={streakHistory}
              libraryBooks={libraryBooks}
              period={periodFilter}
              world={activeWorldFilter}
              onSelectWorld={(nextWorld) => {
                if (nextWorld === 'all') {
                  setViewScope('global');
                } else {
                  setViewScope('domain');
                  onSelectDomain?.(nextWorld);
                }
              }}
            />
          </Suspense>

          {/* 5 SEÇÕES RECOLHIDAS POR PADRÃO EM NativeGroupedList: Leitura · Metas · Distribuição · Top 5 · Mapa de Sessões */}
          <div data-testid="stats-collapsible-sections" className="space-y-3">
        <NativeGroupedList header="Análises detalhadas">
          {/* 1. LEITURA */}
          <div data-testid="stats-section-reading">
            <NativeRow
              icon={BookOpen}
              title="Leitura"
              detail={`${readingTimeDashboard.totalLabel} · mês ${readingTimeDashboard.monthLabel}`}
              accessory={openSections.reading ? 'Ocultar' : 'Abrir'}
              chevron
              onClick={() => toggleSection('reading')}
            />
            {openSections.reading && (
              <div
                data-testid="metrics-reading-time-section"
                className="space-y-3 border-t border-line bg-app/50 p-3.5"
              >
                <NativeGroupedList
                  header="Tempo ativo de leitura"
                  footer={
                    readingTimeDashboard.hasEstimatedLegacy
                      ? 'Inclui histórico antigo sem tempo ativo (limitado a 30 min por sessão, marcado como estimado).'
                      : undefined
                  }
                >
                  <NativeRow
                    icon={Clock}
                    title="Horas totais"
                    accessory={
                      <span className="inline-flex items-center gap-1.5 font-semibold text-ink tabular-nums">
                        <span>{readingTimeDashboard.totalLabel}</span>
                        {readingTimeDashboard.hasEstimatedLegacy && (
                          <span className="rounded-[5px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted">
                            estimado
                          </span>
                        )}
                      </span>
                    }
                  />
                  <NativeRow
                    icon={Calendar}
                    iconTone="muted"
                    title="Horas no mês"
                    detail={`Mês local ${readingTimeDashboard.currentMonth}`}
                    accessory={
                      <span className="font-semibold text-ink tabular-nums">
                        {readingTimeDashboard.monthLabel}
                      </span>
                    }
                  />
                  <NativeRow
                    icon={TrendingUp}
                    iconTone="muted"
                    title="Ritmo por dia"
                    detail={
                      readingTimeDashboard.activeDaysInMonth > 0
                        ? `${readingTimeDashboard.activeDaysInMonth} ${
                            readingTimeDashboard.activeDaysInMonth === 1 ? 'dia ativo' : 'dias ativos'
                          } no mês`
                        : 'Sem dias registrados neste mês'
                    }
                    accessory={
                      <span className="font-medium text-ink tabular-nums">
                        {readingTimeDashboard.dailyPaceLabel}
                      </span>
                    }
                  />
                  <NativeRow
                    icon={BookOpen}
                    iconTone="muted"
                    title="Livros lidos no mês"
                    accessory={
                      <span className="font-semibold text-ink tabular-nums">
                        {readingTimeDashboard.booksInMonthCount}
                      </span>
                    }
                  />
                </NativeGroupedList>

                {readingTimeDashboard.booksInMonth.length > 0 && (
                  <NativeGroupedList header="Livros do mês">
                    {readingTimeDashboard.booksInMonth.slice(0, 6).map((entry) => (
                      <NativeRow
                        key={`month-${entry.bookId}`}
                        title={entry.title}
                        detail={entry.author || undefined}
                        accessory={
                          <span className="inline-flex items-center gap-1.5 font-semibold text-ink tabular-nums">
                            <span>{entry.durationLabel}</span>
                            {entry.hasEstimated && (
                              <span className="rounded-[5px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted">
                                estimado
                              </span>
                            )}
                          </span>
                        }
                      />
                    ))}
                  </NativeGroupedList>
                )}

                {readingTimeDashboard.topBooksByHours.length > 0 && (
                  <NativeGroupedList header="Livros mais lidos (em horas)">
                    {readingTimeDashboard.topBooksByHours.slice(0, 5).map((entry, idx) => (
                      <NativeRow
                        key={`top-${entry.bookId}`}
                        title={`#${idx + 1} · ${entry.title}`}
                        detail={entry.author || undefined}
                        accessory={
                          <span className="inline-flex items-center gap-1.5 font-semibold text-accent tabular-nums">
                            <span>{entry.durationLabel}</span>
                            {entry.hasEstimated && (
                              <span className="rounded-[5px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted">
                                estimado
                              </span>
                            )}
                          </span>
                        }
                      />
                    ))}
                  </NativeGroupedList>
                )}
              </div>
            )}
          </div>

          {/* 2. METAS ANUAIS (Editor por mundo persistido em profile.annualGoal) */}
          <div data-testid="stats-section-goals">
            <NativeRow
              icon={Target}
              title="Metas"
              detail={`${goalsProgress.year} · ${goalsProgress.totalCompleted}/${goalsProgress.totalTarget} concluídas (${goalsProgress.totalPct}%)`}
              accessory={openSections.goals ? 'Ocultar' : 'Abrir'}
              chevron
              onClick={() => toggleSection('goals')}
            />
            {openSections.goals && (
              <div
                data-testid="annual-goals-editor"
                className="space-y-3 border-t border-line bg-app/50 p-3.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                  <span className="font-semibold text-ink">
                    Metas anuais ({goalsProgress.year})
                  </span>
                  <span className="text-muted">
                    {goalsProgress.totalCompleted}/{goalsProgress.totalTarget} ·{' '}
                    <strong className="text-accent">{goalsProgress.totalPct}%</strong>
                  </span>
                </div>

                <div className="space-y-2.5">
                  {goalsProgress.domains.map((row) => (
                    <div
                      key={row.domainId}
                      data-testid={`annual-goal-row-${row.domainId}`}
                      className="rounded-[12px] border border-line bg-card p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-ink">{row.label}</p>
                          <p className="text-[11px] tabular-nums text-muted">
                            {row.completed} de {row.target} concluídas · {row.pct}%
                          </p>
                        </div>
                        <NativeStepper
                          value={row.target}
                          min={ANNUAL_GOAL_MIN}
                          max={ANNUAL_GOAL_MAX}
                          step={1}
                          label={`Meta anual de ${row.label}`}
                          disabled={typeof onUpdateProfile !== 'function'}
                          onChange={(nextVal) => handleGoalChange(row.domainId, nextVal)}
                        />
                      </div>

                      <div
                        role="progressbar"
                        aria-label={`Progresso da meta anual de ${row.label}`}
                        aria-valuemin={0}
                        aria-valuemax={Math.max(1, row.target)}
                        aria-valuenow={Math.min(row.completed, row.target)}
                        className="h-1.5 w-full overflow-hidden rounded-full bg-line"
                      >
                        <div
                          className="h-full rounded-full bg-accent transition-all duration-300"
                          style={{ width: `${row.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3. DISTRIBUIÇÃO */}
          <div data-testid="stats-section-distribution">
            <NativeRow
              icon={Layers}
              iconTone="muted"
              title="Distribuição"
              detail={analytics.distribution.primaryTitle}
              accessory={openSections.distribution ? 'Ocultar' : 'Abrir'}
              chevron
              onClick={() => toggleSection('distribution')}
            />
            {openSections.distribution && (
              <section
                aria-label={copy.distributionAria}
                className="space-y-3 border-t border-line bg-app/50 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-ink">
                      {activeDistributionTitle}
                    </h2>
                    {effectiveScopeKey === 'cinema' && (
                      <span className="sr-only">
                        Distribuição por Formato (Horas &amp; Títulos) · Linha do Tempo por Década
                      </span>
                    )}
                  </div>

                  <div className="w-full sm:w-auto sm:min-w-[200px]">
                    <NativeSegmentedControl
                      ariaLabel="Alternar distribuição"
                      value={breakdownTab}
                      onChange={setBreakdownTab}
                      options={[
                        { value: 'primary', label: analytics.distribution.primaryTabLabel },
                        { value: 'secondary', label: analytics.distribution.secondaryTabLabel },
                      ]}
                    />
                  </div>
                </div>

                {activeDistributionRows.length === 0 ? (
                  <p className="py-4 text-center text-xs text-subtle">
                    {activeDistributionEmpty}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {activeDistributionRows.map((row) => (
                      <div
                        key={row.key}
                        className="rounded-[10px] border border-line bg-card px-3 py-2 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                          <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-ink">
                            <VectorIcon
                              name={row.icon || 'Layers'}
                              className="h-3.5 w-3.5 shrink-0 text-accent"
                            />
                            <span className="truncate">{row.label}</span>
                          </span>
                          <span className="shrink-0 text-muted">
                            <strong className="text-accent">{row.primaryMetric}</strong> ·{' '}
                            <span className="text-ink">{row.secondaryMetric}</span>
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                          <div
                            className="h-full rounded-full bg-accent transition-all duration-300"
                            style={{ width: `${row.barPct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>

          {/* 4. TOP 5 (Diretores / Estúdios / Autores / Franquias / Artistas & Gêneros) */}
          <div data-testid="stats-section-top5">
            <NativeRow
              icon={Award}
              iconTone="muted"
              title="Top 5"
              detail={`${analytics.ranking.primaryTabLabel} & ${analytics.ranking.secondaryTabLabel}`}
              accessory={openSections.top5 ? 'Ocultar' : 'Abrir'}
              chevron
              onClick={() => toggleSection('top5')}
            />
            {openSections.top5 && (
              <section
                aria-label={copy.rankingAria}
                className="space-y-3 border-t border-line bg-app/50 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Award className="h-4 w-4 text-accent" strokeWidth={1.5} />
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-ink">
                      Top 5 · {activeRankingHeading}
                    </h2>
                  </div>

                  <div className="w-full sm:w-auto sm:min-w-[220px]">
                    <NativeSegmentedControl
                      ariaLabel="Alternar ranking Top 5"
                      value={rankingMode}
                      onChange={setRankingMode}
                      options={[
                        { value: 'primary', label: analytics.ranking.primaryTabLabel },
                        { value: 'secondary', label: analytics.ranking.secondaryTabLabel },
                      ]}
                    />
                  </div>
                </div>

                {activeRankingRows.length === 0 ? (
                  <p className="py-4 text-center text-xs text-subtle">
                    Sem dados suficientes ainda.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {activeRankingRows.map((entry, index) => (
                      <div key={entry.label} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                          <span className="flex min-w-0 items-center gap-1.5 font-medium text-ink">
                            <span className="w-5 shrink-0 text-[11px] font-semibold text-accent">
                              #{index + 1}
                            </span>
                            <span className="truncate">{entry.label}</span>
                          </span>
                          <span className="shrink-0 text-muted">
                            <strong className="font-semibold text-accent">
                              {entry.metricText}
                            </strong>{' '}
                            ·{' '}
                            <strong className="font-semibold text-ink">
                              {entry.count}
                            </strong>{' '}
                            {entry.countLabel}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                          <div
                            className="h-full rounded-full bg-accent transition-all duration-300"
                            style={{ width: `${entry.pct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>

          {/* 5. MAPA DE SESSÕES */}
          <div data-testid="stats-section-heatmap">
            <NativeRow
              icon={Calendar}
              iconTone="muted"
              title="Mapa de Sessões"
              detail="Histórico diário de atividade"
              accessory={openSections.heatmap ? 'Ocultar' : 'Abrir'}
              chevron
              onClick={() => toggleSection('heatmap')}
            />
            {openSections.heatmap && (
              <div className="border-t border-line bg-app/50 p-3.5">
                <ReadingHeatmapWidget
                  readingSessions={readingSessions}
                  streakHistory={streakHistory}
                  dailyLogs={dailyLogs}
                />
              </div>
            )}
          </div>
        </NativeGroupedList>
      </div>
        </>
      )}
    </div>
  );
}
