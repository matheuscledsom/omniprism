import { Play, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { resolveHeroNextEpisodeTitle } from '../../lib/homeEngine.js';
import { getOneTapCardQuickAction } from '../../lib/quickProgressMeta.js';
import { getDisplayTitles } from '../../utils/backlogHelpers.js';
import { CoverArt } from '../CoverArt.jsx';

function pickWorkCoverUrl(work) {
  if (!work) return '';
  return (
    work.manualCoverDataUrl ||
    work.coverUrl ||
    work.thumbnailUrl ||
    (Array.isArray(work.coverCandidates) ? work.coverCandidates[0] : '') ||
    ''
  );
}

export function HomeHeroSpotlight({
  spotlightEntry = null,
  fallbackQueueEntry = null,
  advancingWorkId = null,
  onOpenWork,
  onAdvanceWork,
  onStartQueueWork,
  onAddFirstWork,
  emptyCtaLabel = 'Adicionar obra',
}) {
  const activeEntry = spotlightEntry || fallbackQueueEntry;
  const isQueueFallback = !spotlightEntry && Boolean(fallbackQueueEntry);
  const work = activeEntry?.work || null;
  const domain = activeEntry?.domain || 'cinema';
  const domainMeta = activeEntry?.domainMeta || null;
  const fallbackTint = domainMeta?.tintHex || 'var(--accent-primary)';
  const coverUrl = pickWorkCoverUrl(work);

  const [adaptiveTint, setAdaptiveTint] = useState(null);

  useEffect(() => {
    setAdaptiveTint(null);
    if (!coverUrl) return undefined;
    let cancelled = false;
    import('../../services/collectionPaletteService.js')
      .then((mod) => mod.extractAdaptiveTintFromCover?.(coverUrl, fallbackTint))
      .then((hex) => {
        if (!cancelled && typeof hex === 'string' && hex.trim()) {
          setAdaptiveTint(hex.trim());
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [coverUrl, fallbackTint]);

  // Estado vazio total (sem obras em andamento nem na fila)
  if (!work) {
    return (
      <section
        data-testid="home-hero-empty"
        aria-label="Comece sua estante"
        className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-line bg-card px-5 py-9 text-center"
      >
        <p className="font-editorial text-xl font-semibold tracking-tight text-ink">
          O que você vai começar hoje?
        </p>
        <p className="max-w-xs text-xs leading-relaxed text-muted">
          Adicione um livro, filme, série, jogo ou álbum para acompanhar seu progresso por aqui.
        </p>
        <button
          type="button"
          data-testid="home-hero-add-btn"
          onClick={() => onAddFirstWork?.()}
          className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-accent px-5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Plus className="h-4 w-4 shrink-0" strokeWidth={1.8} />
          <span>{emptyCtaLabel}</span>
        </button>
      </section>
    );
  }

  const isMusic = domain === 'music';
  const titles = getDisplayTitles(work, 'bilingual');
  const creator = work.creator || work.director || work.author || '';
  const nextEpTitle = domain === 'cinema' ? resolveHeroNextEpisodeTitle(work) : '';
  const progressPct =
    typeof activeEntry.progressPct === 'number' ? Math.min(100, Math.max(0, activeEntry.progressPct)) : null;
  const hasKnownTotal = Boolean(activeEntry.hasKnownTotal && progressPct !== null);
  const oneTapAction = !isQueueFallback ? getOneTapCardQuickAction(work) : null;
  const fallbackPrimaryAction = !isQueueFallback ? activeEntry.quickActions?.[0] || null : null;
  const primaryAction = oneTapAction || fallbackPrimaryAction;
  const isBusy = advancingWorkId === work.id;
  const resolvedTint = adaptiveTint || fallbackTint;

  return (
    <section
      data-testid="home-hero-spotlight"
      data-spotlight-mode={isQueueFallback ? 'queue-suggestion' : 'in-progress'}
      aria-label={isQueueFallback ? 'Sugestão da fila' : 'Em destaque'}
      className="relative overflow-hidden rounded-[20px] border border-line/70 px-4 pb-5 pt-5 sm:px-6 sm:py-6"
      style={{
        background: `linear-gradient(180deg, color-mix(in srgb, ${resolvedTint} 22%, var(--bg-canvas, var(--bg-app))) 0%, var(--bg-canvas, var(--bg-app)) 100%)`,
      }}
    >
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-end sm:gap-6">
        <button
          type="button"
          onClick={(e) => onOpenWork?.(work, e.currentTarget)}
          aria-label={`Abrir ficha de ${work.title}`}
          className={`group shrink-0 overflow-hidden rounded-[14px] shadow-md transition-transform duration-200 hover:scale-[1.01] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none ${
            isMusic ? 'w-40 sm:w-44' : 'w-36 sm:w-40'
          }`}
        >
          <CoverArt
            item={work}
            priority
            aspectRatio={isMusic ? '1:1' : '2:3'}
            className="w-full rounded-[14px]"
          />
        </button>

        <div className="flex w-full min-w-0 flex-1 flex-col items-center text-center sm:items-start sm:text-left">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            {isQueueFallback
              ? `Próximo da fila · ${domainMeta?.tabLabel || domainMeta?.shortLabel || ''}`
              : `${domainMeta?.tabLabel || domainMeta?.shortLabel || ''} · ${activeEntry.statusLabel || 'Em andamento'}`}
          </p>

          <button
            type="button"
            onClick={(e) => onOpenWork?.(work, e.currentTarget)}
            className="mt-1 max-w-full rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <h1 className="font-editorial line-clamp-2 text-2xl font-bold leading-tight tracking-tight text-ink hover:text-accent sm:text-[26px]">
              {titles.primary}
            </h1>
          </button>

          {creator && (
            <p className="mt-0.5 max-w-full truncate text-xs text-muted">{creator}</p>
          )}

          {!isQueueFallback && (activeEntry.metricLabel || hasKnownTotal) && (
            <div className="mt-3 w-full max-w-sm space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-muted">
                <span className="truncate">
                  {activeEntry.metricLabel}
                  {nextEpTitle ? ` · ${nextEpTitle}` : ''}
                </span>
                {hasKnownTotal && (
                  <span className="shrink-0 font-semibold text-ink">{progressPct}%</span>
                )}
              </div>
              {hasKnownTotal && (
                <div
                  role="progressbar"
                  aria-label={`Progresso de ${work.title}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPct}
                  className="h-1 w-full overflow-hidden rounded-full bg-line/80"
                >
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-200 motion-reduce:transition-none"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}
            </div>
          )}

          <div className="mt-4 flex w-full max-w-sm items-center justify-center sm:justify-start">
            {isQueueFallback ? (
              <button
                type="button"
                data-testid="home-hero-start-btn"
                onClick={() => onStartQueueWork?.(work)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-accent px-5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Play className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                <span>Começar agora</span>
              </button>
            ) : primaryAction ? (
              <button
                type="button"
                data-testid="home-hero-advance-btn"
                disabled={isBusy}
                aria-label={primaryAction.ariaLabel || primaryAction.label}
                onClick={() => onAdvanceWork?.(work, primaryAction.actionType)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-accent px-5 text-xs font-semibold tabular-nums text-accent-ink transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
              >
                <Plus className="h-4 w-4 shrink-0" strokeWidth={1.9} />
                <span>{String(primaryAction.label || '').replace(/^\+/, '')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => onOpenWork?.(work, e.currentTarget)}
                className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-line bg-card px-5 text-xs font-semibold text-ink hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Abrir ficha
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
