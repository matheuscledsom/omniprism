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
        data-variant="editorial-pill-dock"
        className="flex items-center justify-between gap-1.5"
      >
        {includeAll && (() => {
          const isAllActive = activeDomain === 'all';
          return (
            <button
              type="button"
              role="tab"
              aria-selected={isAllActive}
              aria-label={`Todos (${countsByDomain.all})`}
              title="Todos"
              onClick={() => onSelectDomain?.('all')}
              className={`inline-flex min-h-[44px] items-center justify-center rounded-full text-xs tabular-nums transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                isAllActive
                  ? 'min-w-0 flex-1 gap-1.5 bg-accent px-3.5 font-semibold text-accent-ink sm:flex-none'
                  : 'min-w-[44px] shrink-0 border border-line bg-card text-muted hover:text-ink'
              }`}
            >
              <Layers
                className="h-4 w-4 shrink-0"
                strokeWidth={isAllActive ? 2 : 1.6}
                aria-hidden="true"
              />
              {isAllActive && (
                <>
                  <span className="truncate">Todos</span>
                  <span className="shrink-0 text-[11px] font-semibold tabular-nums opacity-90">
                    {countsByDomain.all}
                  </span>
                </>
              )}
            </button>
          );
        })()}
        {portals.map((portal) => {
          const Icon = DOMAIN_ICONS[portal.icon] || Film;
          const active = activeDomain === portal.id;
          const portalLabel = portal.tabLabel || portal.shortLabel;
          return (
            <button
              key={portal.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={`${portalLabel} (${portal.count})`}
              title={portalLabel}
              onClick={() => onSelectDomain?.(portal.id)}
              style={
                active
                  ? {
                      backgroundColor: portal.palette.accent,
                      color: portal.palette.accentInk,
                    }
                  : undefined
              }
              className={`inline-flex min-h-[44px] items-center justify-center rounded-full text-xs tabular-nums transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                active
                  ? 'min-w-0 flex-1 gap-1.5 px-3.5 font-semibold sm:flex-none'
                  : 'min-w-[44px] shrink-0 border border-line bg-card text-muted hover:text-ink'
              }`}
            >
              <Icon
                className="h-4 w-4 shrink-0"
                strokeWidth={active ? 2 : 1.6}
                aria-hidden="true"
              />
              {active && (
                <>
                  <span className="truncate">{portalLabel}</span>
                  <span className="shrink-0 text-[11px] font-semibold tabular-nums opacity-90">
                    {portal.count}
                  </span>
                </>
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
