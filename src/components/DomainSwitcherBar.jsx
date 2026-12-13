import { BookOpen, Film, Gamepad2, Layers, Music } from 'lucide-react';
import { useMemo } from 'react';
import {
  OMNIPRISM_DOMAINS,
  inferDomainFromWork,
} from '../config/domainConfig';
import { buildDomainPortalPalette } from '../utils/themeTokens';

const DOMAIN_ICONS = {
  Film,
  BookOpen,
  Gamepad2,
  Music,
};

export function DomainSwitcherBar({
  activeDomain = 'cinema',
  onSelectDomain,
  items = [],
  themeMode = 'dark',
  includeAll = false,
  compact = false,
  ariaLabel = 'Portais de Domínio OmniPrism',
}) {
  const countsByDomain = useMemo(() => {
    const counts = { all: 0, cinema: 0, reading: 0, games: 0, music: 0 };
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || item.inBacklog === false) continue;
      counts.all += 1;
      const d = inferDomainFromWork(item);
      if (d in counts) counts[d] += 1;
    }
    return counts;
  }, [items]);

  const portals = useMemo(
    () =>
      OMNIPRISM_DOMAINS.map((domain) => ({
        ...domain,
        count: countsByDomain[domain.id] || 0,
        palette: buildDomainPortalPalette(domain.tintHex, themeMode),
      })),
    [countsByDomain, themeMode]
  );

  if (compact) {
    return (
      <div
        role="tablist"
        aria-label={ariaLabel}
        data-testid="domain-switcher-tabs"
        data-variant="editorial-tabs"
        data-horizontal-carousel="true"
        className="no-scrollbar flex items-center gap-0.5 overflow-x-auto border-b border-line sm:gap-1"
      >
        {includeAll && (
          <button
            type="button"
            role="tab"
            aria-selected={activeDomain === 'all'}
            onClick={() => onSelectDomain?.('all')}
            className={`relative inline-flex min-h-[44px] shrink-0 items-center gap-1 px-2 pb-2.5 pt-2 text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:gap-1.5 sm:px-2.5 sm:text-[13px] ${
              activeDomain === 'all'
                ? 'font-semibold text-ink'
                : 'font-medium text-muted hover:text-ink'
            }`}
          >
            <Layers
              className={`h-3.5 w-3.5 shrink-0 ${
                activeDomain === 'all' ? 'text-accent' : 'text-subtle'
              }`}
              strokeWidth={activeDomain === 'all' ? 2 : 1.5}
            />
            <span>Todos</span>
            <span
              className={`text-[11px] tabular-nums ${
                activeDomain === 'all'
                  ? 'font-semibold text-muted'
                  : 'font-medium text-subtle'
              }`}
            >
              {countsByDomain.all}
            </span>
            {activeDomain === 'all' && (
              <span
                aria-hidden="true"
                data-active-indicator="true"
                className="pointer-events-none absolute inset-x-1 bottom-0 h-[2px] rounded-full bg-accent sm:inset-x-1.5"
              />
            )}
          </button>
        )}
        {portals.map((portal) => {
          const Icon = DOMAIN_ICONS[portal.icon] || Film;
          const active = activeDomain === portal.id;
          return (
            <button
              key={portal.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectDomain?.(portal.id)}
              className={`relative inline-flex min-h-[44px] shrink-0 items-center gap-1 px-2 pb-2.5 pt-2 text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:gap-1.5 sm:px-2.5 sm:text-[13px] ${
                active
                  ? 'font-semibold text-ink'
                  : 'font-medium text-muted hover:text-ink'
              }`}
            >
              <Icon
                className={`h-3.5 w-3.5 shrink-0 ${active ? '' : 'text-subtle'}`}
                style={active ? { color: portal.palette.accent } : undefined}
                strokeWidth={active ? 2 : 1.5}
              />
              <span>{portal.tabLabel || portal.shortLabel}</span>
              <span
                className={`text-[11px] tabular-nums ${
                  active
                    ? 'font-semibold text-muted'
                    : 'font-medium text-subtle'
                }`}
              >
                {portal.count}
              </span>
              {active && (
                <span
                  aria-hidden="true"
                  data-active-indicator="true"
                  className="pointer-events-none absolute inset-x-1 bottom-0 h-[2px] rounded-full sm:inset-x-1.5"
                  style={{ backgroundColor: portal.palette.accent }}
                />
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <section
      role="tablist"
      aria-label={ariaLabel}
      className={`grid gap-2 ${includeAll ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-4'}`}
    >
      {includeAll && (
        <button
          type="button"
          role="tab"
          aria-selected={activeDomain === 'all'}
          onClick={() => onSelectDomain?.('all')}
          className={`flex min-h-[46px] items-center justify-between gap-2 rounded-[6px] border px-3 py-2 text-left transition-colors ${
            activeDomain === 'all'
              ? 'border-accent bg-accent text-accent-ink'
              : 'border-line bg-card text-muted hover:text-ink'
          }`}
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <Layers className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span className="truncate text-xs font-semibold">Todos</span>
          </span>
          <span className="shrink-0 text-xs font-semibold tabular-nums opacity-80">
            {countsByDomain.all}
          </span>
        </button>
      )}
      {portals.map((portal) => {
        const PortalIcon = DOMAIN_ICONS[portal.icon] || Film;
        const isActive = activeDomain === portal.id;
        return (
          <button
            key={portal.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onSelectDomain?.(portal.id)}
            style={
              isActive
                ? {
                    backgroundColor: portal.palette.accent,
                    borderColor: portal.palette.accent,
                    color: portal.palette.accentContrast,
                  }
                : undefined
            }
            className={`flex min-h-[46px] items-center justify-between gap-2 rounded-[6px] border px-3 py-2 text-left transition-colors ${
              isActive
                ? ''
                : 'border-line bg-card text-muted hover:text-ink'
            }`}
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <PortalIcon className="h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span className="truncate text-xs font-semibold">
                {portal.tabLabel || portal.shortLabel}
              </span>
            </span>

            <span className="shrink-0 text-xs font-semibold tabular-nums opacity-80">
              {portal.count}
            </span>
          </button>
        );
      })}
    </section>
  );
}
