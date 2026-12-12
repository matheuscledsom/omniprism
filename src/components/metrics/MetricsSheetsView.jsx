import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  ExternalLink,
  Plus,
  Table2,
  X,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext.jsx';
import { hapticSuccess, hapticTap } from '../../lib/haptics.js';
import { triggerFileDownload } from '../../services/codiceDatabase.js';
import {
  buildNextSheetStatusPatch,
  buildSheetProgressPatch,
  buildSheetRatingPatch,
  computeSheetSummaryRow,
  exportFilteredWorksToCsv,
  sortWorksForSheet,
} from '../../services/metricsSheetsEngine.js';
import { NativeEmptyState } from '../native/NativeEmptyState.jsx';
import { NativeStepper } from '../native/NativeStepper.jsx';

export const SHEETS_ROW_BATCH = 40;

const RATING_PRESETS = Object.freeze([1, 2, 3, 3.5, 4, 4.5, 5]);

const SHEET_COLUMNS = Object.freeze([
  { key: 'index', label: '#', align: 'right', sortable: false },
  { key: 'title', label: 'Obra', align: 'left', sortable: true },
  { key: 'world', label: 'Mundo', align: 'left', sortable: true },
  { key: 'status', label: 'Status', align: 'left', sortable: true },
  { key: 'rating', label: 'Nota', align: 'right', sortable: true },
  { key: 'progressPercent', label: 'Progresso', align: 'right', sortable: true },
  { key: 'timeOrVolume', label: 'Tempo / Vol.', align: 'right', sortable: true },
  { key: 'completedAt', label: 'Concluído', align: 'right', sortable: true },
  { key: 'universeName', label: 'Universo', align: 'left', sortable: true },
]);

const GRID_TEMPLATE =
  '44px minmax(190px,2fr) 92px 124px 82px 112px 104px 104px minmax(130px,1.1fr)';

/**
 * Modo Sheets Interativo (OmniPrism v2.10.0 — Etapa 10D).
 * Planilha moderna local-first com ordenação multi-coluna, edição inline de Status/Nota/Progresso,
 * barra de fórmulas `fx` ao vivo, janela incremental de 40 linhas e exportação CSV UTF-8 com BOM.
 * Carregado sob demanda via React.lazy (zero impacto em index-*.js).
 */
export const MetricsSheetsView = memo(function MetricsSheetsView({
  filteredItems = [],
  bookReadingSessions = [],
  libraryBooks = [],
  onUpdateItem = null,
  onSelectItem = null,
  initialSortKey = 'completedAt',
  initialSortDir = 'desc',
}) {
  const { showToast } = useToast();
  const [sortKey, setSortKey] = useState(initialSortKey);
  const [sortDir, setSortDir] = useState(initialSortDir);
  const [visibleCount, setVisibleCount] = useState(SHEETS_ROW_BATCH);
  const [activeEditor, setActiveEditor] = useState(null); // { workId, field: 'rating' | 'progress' }
  const loadMoreRef = useRef(null);

  const sortedRows = useMemo(
    () =>
      sortWorksForSheet(filteredItems, {
        sortKey,
        sortDir,
        bookReadingSessions,
        libraryBooks,
      }),
    [filteredItems, sortKey, sortDir, bookReadingSessions, libraryBooks]
  );

  const summary = useMemo(
    () =>
      computeSheetSummaryRow(sortedRows, {
        bookReadingSessions,
        libraryBooks,
      }),
    [sortedRows, bookReadingSessions, libraryBooks]
  );

  // Reinicia janela incremental quando o recorte ou ordenação muda
  useEffect(() => {
    setVisibleCount(SHEETS_ROW_BATCH);
  }, [filteredItems.length, sortKey, sortDir]);

  // Janela incremental automática por IntersectionObserver (40 linhas por lote)
  useEffect(() => {
    const hasMore = visibleCount < sortedRows.length;
    if (!hasMore || !loadMoreRef.current || typeof IntersectionObserver === 'undefined') {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(sortedRows.length, prev + SHEETS_ROW_BATCH));
        }
      },
      { rootMargin: '180px' }
    );
    observer.observe(loadMoreRef.current);
    return () => observer.disconnect();
  }, [visibleCount, sortedRows.length]);

  // Fecha popover com Escape
  useEffect(() => {
    if (!activeEditor || typeof window === 'undefined') return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setActiveEditor(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeEditor]);

  const handleSortColumn = useCallback((colKey) => {
    hapticTap();
    setSortKey((prevKey) => {
      if (prevKey === colKey) {
        setSortDir((prevDir) => (prevDir === 'asc' ? 'desc' : 'asc'));
        return prevKey;
      }
      setSortDir(colKey === 'title' || colKey === 'world' || colKey === 'universeName' ? 'asc' : 'desc');
      return colKey;
    });
  }, []);

  const handleCycleStatus = useCallback(
    (row) => {
      if (typeof onUpdateItem !== 'function' || !row?.work?.id) return;
      hapticTap();
      const patch = buildNextSheetStatusPatch(row.work);
      onUpdateItem(row.work.id, patch);
    },
    [onUpdateItem]
  );

  const handleExportCsv = useCallback(() => {
    hapticSuccess();
    const csv = exportFilteredWorksToCsv(sortedRows, {
      bookReadingSessions,
      libraryBooks,
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const today = new Date().toISOString().slice(0, 10);
    triggerFileDownload(blob, `omniprism-sheets-${today}.csv`);
    showToast?.({
      message: `CSV exportado (${sortedRows.length} linha${sortedRows.length === 1 ? '' : 's'}) pronto para Google Sheets.`,
      type: 'success',
    });
  }, [sortedRows, bookReadingSessions, libraryBooks, showToast]);

  const activeEditingRow = useMemo(() => {
    if (!activeEditor?.workId) return null;
    return sortedRows.find((r) => r.id === activeEditor.workId) || null;
  }, [activeEditor, sortedRows]);

  const visibleRows = useMemo(
    () => sortedRows.slice(0, visibleCount),
    [sortedRows, visibleCount]
  );
  const hasMoreRows = visibleCount < sortedRows.length;

  return (
    <div data-testid="metrics-sheets-view" className="space-y-3">
      {/* Barra de Fórmulas / Resumo estilo Google Sheets (`fx`) + Exportar CSV */}
      <div
        data-testid="sheets-formula-bar"
        className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line bg-card px-3 py-2"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
          <span
            aria-hidden="true"
            className="inline-flex h-6 items-center rounded-[5px] border border-accent/40 bg-accent/15 px-1.5 font-mono text-[11px] font-bold italic text-accent"
          >
            fx
          </span>
          <span data-testid="sheets-fx-count" className="text-muted">
            CONT: <strong className="font-semibold text-ink">{summary.totalRows}</strong>
          </span>
          <span data-testid="sheets-fx-avg" className="text-muted">
            MÉDIA: <strong className="font-semibold text-ink">{summary.averageRatingPtBr}</strong>
          </span>
          <span data-testid="sheets-fx-sum" className="text-muted">
            SOMA: <strong className="font-semibold text-ink">{summary.totalHoursPtBr}</strong>
          </span>
          <span data-testid="sheets-fx-completed" className="text-muted">
            CONCLUÍDO: <strong className="font-semibold text-accent">{summary.completionRate}%</strong>
          </span>
        </div>

        <button
          type="button"
          data-testid="sheets-export-csv-btn"
          disabled={sortedRows.length === 0}
          onClick={handleExportCsv}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-app px-3 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent disabled:opacity-45"
        >
          <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Exportar CSV</span>
        </button>
      </div>

      {/* Popover Compacto de Edição Inline (Nota ou Progresso) — alvos >= 44px */}
      {activeEditingRow && activeEditor && typeof onUpdateItem === 'function' && (
        <div
          role="dialog"
          aria-label={`Editar ${activeEditor.field === 'rating' ? 'nota' : 'progresso'} de ${activeEditingRow.title}`}
          data-testid="sheets-cell-editor-popover"
          className="space-y-3 rounded-[12px] border border-accent/50 bg-card p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                {activeEditor.field === 'rating' ? 'Ajustar Nota' : 'Ajustar Progresso'}
              </p>
              <p className="font-editorial truncate text-sm font-semibold text-ink">
                {activeEditingRow.title}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveEditor(null)}
              aria-label="Fechar editor da célula"
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] border border-line bg-app text-muted hover:text-ink"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          {activeEditor.field === 'rating' ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {RATING_PRESETS.map((stars) => {
                  const isActive = activeEditingRow.ratingStars === stars;
                  return (
                    <button
                      key={stars}
                      type="button"
                      data-testid={`sheets-rating-preset-${stars}`}
                      onClick={() => {
                        hapticSuccess();
                        onUpdateItem(activeEditingRow.id, buildSheetRatingPatch(stars));
                        setActiveEditor(null);
                      }}
                      className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border px-2.5 text-xs font-semibold tabular-nums ${
                        isActive
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line bg-app text-ink hover:border-accent'
                      }`}
                    >
                      {stars.toFixed(1).replace('.', ',')}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onUpdateItem(activeEditingRow.id, buildSheetRatingPatch(null));
                    setActiveEditor(null);
                  }}
                  className="inline-flex min-h-[44px] items-center rounded-[8px] border border-line bg-app px-3 text-xs font-medium text-muted hover:text-ink"
                >
                  Sem nota
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                data-testid="sheets-progress-quick-step-btn"
                onClick={() => {
                  hapticSuccess();
                  onUpdateItem(
                    activeEditingRow.id,
                    buildSheetProgressPatch(activeEditingRow.work, { quickStep: true })
                  );
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
                <span>Avançar (+1)</span>
              </button>

              <div className="flex items-center gap-2">
                <span className="text-xs text-muted">Exato (%)</span>
                <NativeStepper
                  value={activeEditingRow.progressPercent}
                  min={0}
                  max={100}
                  step={5}
                  bigStep={10}
                  ariaLabel={`Progresso percentual de ${activeEditingRow.title}`}
                  onChange={(nextVal) => {
                    hapticTap();
                    onUpdateItem(
                      activeEditingRow.id,
                      buildSheetProgressPatch(activeEditingRow.work, { nextPct: nextVal })
                    );
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Planilha Interativa Moderna (CSS Grid com ARIA grid + sticky header + zebra sutil) */}
      {sortedRows.length === 0 ? (
        <div className="rounded-[12px] border border-line bg-card">
          <NativeEmptyState
            icon={Table2}
            title="Nenhuma obra neste recorte"
            description="Ajuste o mundo, status, período ou termo de busca para visualizar linhas na planilha."
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-[12px] border border-line bg-card">
          <div className="max-h-[65dvh] overflow-auto">
            <div
              role="grid"
              aria-label="Planilha interativa de obras OmniPrism"
              aria-rowcount={sortedRows.length}
              className="min-w-[920px]"
            >
              {/* Cabeçalho Fixo (sticky top-0) */}
              <div
                role="row"
                className="sticky top-0 z-10 grid border-b border-line bg-elevated text-[11px] font-semibold uppercase tracking-wider text-muted"
                style={{ gridTemplateColumns: GRID_TEMPLATE }}
              >
                {SHEET_COLUMNS.map((col) => {
                  const isSorted = col.sortable && sortKey === col.key;
                  const ariaSort = !col.sortable
                    ? undefined
                    : isSorted
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none';
                  return (
                    <div
                      key={col.key}
                      role="columnheader"
                      aria-sort={ariaSort}
                      className={`flex items-center border-r border-line/60 last:border-r-0 ${
                        col.align === 'right' ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {col.sortable ? (
                        <button
                          type="button"
                          data-testid={`sheets-col-${col.key}`}
                          onClick={() => handleSortColumn(col.key)}
                          className={`flex min-h-[44px] w-full items-center gap-1 px-2.5 text-[11px] font-semibold uppercase tracking-wider transition-colors hover:bg-app/60 hover:text-ink ${
                            col.align === 'right' ? 'justify-end' : 'justify-start'
                          } ${isSorted ? 'text-accent' : 'text-muted'}`}
                        >
                          <span className="truncate">{col.label}</span>
                          {isSorted ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="h-3 w-3 shrink-0" strokeWidth={2} />
                            ) : (
                              <ArrowDown className="h-3 w-3 shrink-0" strokeWidth={2} />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 shrink-0 opacity-45" strokeWidth={1.75} />
                          )}
                        </button>
                      ) : (
                        <span className="px-2.5 py-2 tabular-nums">{col.label}</span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Linhas da Planilha (janela incremental de 40 linhas + zebra striping sutil) */}
              <div role="rowgroup" className="divide-y divide-line/70">
                {visibleRows.map((row, idx) => {
                  const isEditingThis = activeEditor?.workId === row.id;
                  return (
                    <div
                      key={row.id || idx}
                      role="row"
                      data-testid={`sheets-row-${row.id}`}
                      style={{
                        gridTemplateColumns: GRID_TEMPLATE,
                        contentVisibility: 'auto',
                        containIntrinsicSize: 'auto 48px',
                      }}
                      className={`grid items-center text-xs transition-colors ${
                        isEditingThis
                          ? 'bg-accent/10'
                          : idx % 2 === 1
                            ? 'bg-app/45 hover:bg-app/80'
                            : 'bg-card hover:bg-app/70'
                      }`}
                    >
                      {/* # */}
                      <div
                        role="gridcell"
                        className="flex min-h-[46px] items-center justify-end border-r border-line/50 px-2.5 text-[11px] tabular-nums text-subtle"
                      >
                        {idx + 1}
                      </div>

                      {/* Obra (tocar abre a Ficha da Obra) */}
                      <div role="gridcell" className="min-w-0 border-r border-line/50">
                        <button
                          type="button"
                          data-testid={`sheets-cell-title-${row.id}`}
                          onClick={() => {
                            hapticTap();
                            onSelectItem?.(row.work);
                          }}
                          className="group flex min-h-[46px] w-full items-center justify-between gap-2 px-2.5 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="font-editorial block truncate text-xs font-semibold text-ink group-hover:text-accent">
                              {row.title}
                            </span>
                            {row.creator && (
                              <span className="block truncate text-[10px] text-subtle">
                                {row.creator}
                              </span>
                            )}
                          </span>
                          <ExternalLink
                            className="h-3 w-3 shrink-0 text-subtle opacity-0 transition-opacity group-hover:opacity-100"
                            strokeWidth={1.6}
                          />
                        </button>
                      </div>

                      {/* Mundo */}
                      <div
                        role="gridcell"
                        className="flex min-h-[46px] items-center border-r border-line/50 px-2.5"
                      >
                        <span className="truncate rounded-[5px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted">
                          {row.worldLabel}
                        </span>
                      </div>

                      {/* Status (1 toque alterna inline) */}
                      <div role="gridcell" className="border-r border-line/50">
                        <button
                          type="button"
                          data-testid={`sheets-cell-status-${row.id}`}
                          disabled={typeof onUpdateItem !== 'function'}
                          onClick={() => handleCycleStatus(row)}
                          title="Toque para alternar status"
                          className="flex min-h-[46px] w-full items-center px-2.5 text-left transition-colors hover:bg-accent/10 disabled:cursor-default"
                        >
                          <span
                            className={`truncate rounded-[6px] border px-2 py-0.5 text-[11px] font-medium ${
                              row.canonicalStatus === 'completed'
                                ? 'border-accent/40 bg-accent/15 text-accent'
                                : row.canonicalStatus === 'in_progress'
                                  ? 'border-line bg-app text-ink'
                                  : 'border-line bg-app/60 text-muted'
                            }`}
                          >
                            {row.statusLabel}
                          </span>
                        </button>
                      </div>

                      {/* Nota (tocar abre popover inline) */}
                      <div role="gridcell" className="border-r border-line/50">
                        <button
                          type="button"
                          data-testid={`sheets-cell-rating-${row.id}`}
                          disabled={typeof onUpdateItem !== 'function'}
                          onClick={() => {
                            hapticTap();
                            setActiveEditor({ workId: row.id, field: 'rating' });
                          }}
                          className="flex min-h-[46px] w-full items-center justify-end px-2.5 font-semibold tabular-nums text-ink transition-colors hover:bg-accent/10 hover:text-accent disabled:cursor-default"
                        >
                          {row.ratingLabel}
                        </button>
                      </div>

                      {/* Progresso (tocar abre popover inline +1 / exato) */}
                      <div role="gridcell" className="border-r border-line/50">
                        <button
                          type="button"
                          data-testid={`sheets-cell-progress-${row.id}`}
                          disabled={typeof onUpdateItem !== 'function'}
                          onClick={() => {
                            hapticTap();
                            setActiveEditor({ workId: row.id, field: 'progress' });
                          }}
                          className="flex min-h-[46px] w-full flex-col justify-center gap-1 px-2.5 text-right tabular-nums transition-colors hover:bg-accent/10 disabled:cursor-default"
                        >
                          <span className="text-xs font-medium text-ink">{row.progressPercent}%</span>
                          <span className="block h-1 w-full overflow-hidden rounded-full bg-line">
                            <span
                              className="block h-full rounded-full bg-accent"
                              style={{ width: `${row.progressPercent}%` }}
                            />
                          </span>
                        </button>
                      </div>

                      {/* Tempo / Vol. */}
                      <div
                        role="gridcell"
                        className="flex min-h-[46px] items-center justify-end border-r border-line/50 px-2.5 tabular-nums text-muted"
                      >
                        <span className="truncate">{row.timeOrVolumeLabel}</span>
                      </div>

                      {/* Concluído */}
                      <div
                        role="gridcell"
                        className="flex min-h-[46px] items-center justify-end border-r border-line/50 px-2.5 text-[11px] tabular-nums text-muted"
                      >
                        {row.completedAtLabel}
                      </div>

                      {/* Universo */}
                      <div
                        role="gridcell"
                        className="flex min-h-[46px] items-center px-2.5 text-[11px] text-subtle"
                      >
                        <span className="truncate">{row.universeName || '—'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {hasMoreRows && (
            <div ref={loadMoreRef} className="border-t border-line bg-app/50 p-2 text-center">
              <button
                type="button"
                data-testid="sheets-load-more-btn"
                onClick={() =>
                  setVisibleCount((prev) => Math.min(sortedRows.length, prev + SHEETS_ROW_BATCH))
                }
                className="inline-flex min-h-[44px] items-center rounded-[8px] border border-line bg-card px-4 text-xs font-semibold text-ink hover:border-accent"
              >
                Carregar mais ({sortedRows.length - visibleRows.length} restante
                {sortedRows.length - visibleRows.length === 1 ? '' : 's'})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

export default MetricsSheetsView;
