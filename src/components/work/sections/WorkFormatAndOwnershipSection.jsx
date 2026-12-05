import { Disc3, Edit3, Link2, Package } from 'lucide-react';
import {
  buildFormatVersionBadges,
  buildOwnershipSummary,
} from '../../../lib/akashicFields.js';
import { hapticTap } from '../../../lib/haptics.js';

/**
 * Secao registrada da Ficha da Obra: Formato & Versao + Midia Fisica & Posse.
 * Modo leitura estrito: zero campos editaveis no DOM.
 */
export function WorkFormatAndOwnershipSection({
  item,
  allItems = [],
  onSelectItem,
  onOpenEditDrawer,
}) {
  if (!item) return null;

  const formatBadges = buildFormatVersionBadges(item, allItems);
  const ownership = buildOwnershipSummary(item);

  if (formatBadges.length === 0 && !ownership.hasOwnership) {
    return null;
  }

  return (
    <section
      aria-label="Formato, versão e mídia física"
      data-testid="work-format-ownership-section"
      className="space-y-3 rounded-[12px] border border-line bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
          {ownership.hasOwnership ? (
            <Package className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
          ) : (
            <Disc3 className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
          )}
          <span>
            {formatBadges.length > 0 && ownership.hasOwnership
              ? 'Formato, Versão & Posse'
              : ownership.hasOwnership
                ? 'Mídia Física & Posse'
                : 'Formato & Versão'}
          </span>
        </span>
        {onOpenEditDrawer && (
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onOpenEditDrawer({ expandMoreDetails: true });
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-app px-3 text-xs font-medium text-muted hover:border-accent hover:text-ink"
          >
            <Edit3 className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
            <span>Editar</span>
          </button>
        )}
      </div>

      {formatBadges.length > 0 && (
        <div
          data-testid="format-version-badges"
          className="flex flex-wrap items-center gap-2"
        >
          {formatBadges.map((badge) =>
            badge.linkedWork && onSelectItem ? (
              <button
                key={badge.id}
                type="button"
                onClick={() => {
                  hapticTap();
                  onSelectItem(badge.linkedWork);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-accent/40 bg-app px-3 text-xs font-medium text-ink hover:border-accent"
              >
                <Link2 className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
                <span className="text-subtle">{badge.label}:</span>
                <span className="font-semibold text-ink">{badge.value}</span>
              </button>
            ) : (
              <span
                key={badge.id}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 py-1.5 text-xs text-ink"
              >
                <span className="text-subtle">{badge.label}:</span>
                <span className="font-medium text-ink">{badge.value}</span>
              </span>
            )
          )}
        </div>
      )}

      {ownership.hasOwnership && (
        <div
          data-testid="physical-ownership-summary"
          className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 rounded-[10px] border border-accent/40 bg-accent/10 px-3 py-1.5 font-semibold text-ink">
            <Package className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
            <span>{ownership.statusLabel}</span>
          </span>
          {ownership.conditionLabel && (
            <span className="inline-flex items-center rounded-[10px] border border-line bg-app px-3 py-1.5 text-muted">
              Estado: <strong className="ml-1 font-medium text-ink">{ownership.conditionLabel}</strong>
            </span>
          )}
          {ownership.locationOrBorrower && (
            <span className="inline-flex items-center rounded-[10px] border border-line bg-app px-3 py-1.5 text-muted">
              Local: <strong className="ml-1 font-medium text-ink">{ownership.locationOrBorrower}</strong>
            </span>
          )}
          {ownership.lentDate && (
            <span className="inline-flex items-center rounded-[10px] border border-line bg-app px-3 py-1.5 tabular-nums text-muted">
              Desde {ownership.lentDate}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
