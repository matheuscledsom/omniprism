import { GitMerge } from 'lucide-react';
import {
  getStatusConfigForDomain,
  inferDomainFromWork,
} from '../../config/domainConfig';
import { CoverArt } from '../CoverArt';
import { StarRatingDisplay } from '../StarRatingPicker';
import { NativeSheet } from '../native/NativeSheet';

export function DuplicatesComparisonSheet({
  isOpen,
  onClose,
  duplicateReport,
  chosenPrimaryByGroup = {},
  setChosenPrimaryByGroup,
  onMarkAsEdition,
  onManualMerge,
}) {
  const groups = Array.isArray(duplicateReport?.groups)
    ? duplicateReport.groups
    : [];
  const count = Number(duplicateReport?.count) || 0;

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title={`Possíveis duplicatas (${count})`}
      ariaLabel="Comparar e mesclar possíveis duplicatas"
    >
      <div className="space-y-4" data-testid="duplicates-comparison-modal">
        <p className="text-xs text-muted">
          Nada é mesclado automaticamente. Compare os registros e escolha o que
          deseja manter.
        </p>
        {groups.length === 0 ? (
          <p className="text-xs text-muted">
            Nenhuma duplicata pendente neste domínio.
          </p>
        ) : (
          groups.map((group) => {
            const selectedPrimaryId =
              chosenPrimaryByGroup[group.groupId] || group.recommendedPrimaryId;
            const primaryWork =
              group.items.find((w) => w.id === selectedPrimaryId) ||
              group.items[0];
            const secondaryWorks = group.items.filter(
              (w) => w.id !== primaryWork.id
            );

            return (
              <section
                key={group.groupId}
                className="space-y-3 rounded-[12px] border border-line bg-app p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-editorial truncate text-sm font-semibold text-ink">
                      {group.title}
                    </h3>
                    <p className="text-[11px] text-muted">{group.reason}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {group.items.map((rec) => {
                    const isPrimary = rec.id === primaryWork.id;
                    const isRecommended = rec.id === group.recommendedPrimaryId;
                    const recDomain = inferDomainFromWork(rec);
                    const recStatus = getStatusConfigForDomain(
                      rec.status,
                      recDomain
                    );
                    const recCriteriaCount = rec.criteriaScores
                      ? Object.values(rec.criteriaScores).filter(
                          (v) => typeof v === 'number' && v > 0
                        ).length
                      : 0;
                    const recNotesPreview = String(rec.notes || '').trim();

                    return (
                      <div
                        key={rec.id}
                        className={`space-y-2 rounded-[12px] border p-2.5 ${
                          isPrimary
                            ? 'border-accent bg-card'
                            : 'border-line bg-card/70'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <CoverArt
                            item={rec}
                            compact
                            className={`w-10 shrink-0 rounded-[8px] ${
                              recDomain === 'music'
                                ? 'aspect-square'
                                : 'aspect-[2/3]'
                            }`}
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="font-editorial truncate text-xs font-semibold text-ink">
                              {rec.title}
                            </p>
                            <p className="truncate text-[11px] text-muted">
                              {[
                                rec.creator ||
                                  rec.author ||
                                  rec.director ||
                                  null,
                                rec.releaseYear || null,
                                rec.isManual || rec.ids?.source === 'manual'
                                  ? 'Manual'
                                  : rec.sourceBadge || 'API',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] tabular-nums text-subtle">
                              <span>{recStatus?.label || rec.status}</span>
                              {recCriteriaCount > 0 && (
                                <span>· {recCriteriaCount} critérios</span>
                              )}
                              {Number(rec.pagesRead) > 0 && (
                                <span>· {rec.pagesRead} págs</span>
                              )}
                              {Number(rec.hoursPlayed) > 0 && (
                                <span>· {rec.hoursPlayed}h</span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <StarRatingDisplay
                            work={rec}
                            size="sm"
                            showNumeric
                          />
                          {isRecommended && (
                            <span className="rounded-[6px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-ink">
                              Mais completo
                            </span>
                          )}
                        </div>

                        {recNotesPreview && (
                          <p className="line-clamp-2 text-[11px] text-muted">
                            {recNotesPreview}
                          </p>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            setChosenPrimaryByGroup((prev) => ({
                              ...prev,
                              [group.groupId]: rec.id,
                            }))
                          }
                          aria-pressed={isPrimary}
                          className={`inline-flex min-h-[44px] w-full items-center justify-center rounded-[10px] border px-2.5 text-xs font-medium ${
                            isPrimary
                              ? 'border-accent bg-accent/15 text-ink'
                              : 'border-line bg-app text-muted hover:text-ink'
                          }`}
                        >
                          {isPrimary
                            ? 'Registro principal selecionado'
                            : 'Manter como principal'}
                        </button>
                      </div>
                    );
                  })}
                </div>

                {secondaryWorks.map((sec) => (
                  <div
                    key={sec.id}
                    className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-2"
                  >
                    {group.domain === 'reading' && (
                      <button
                        type="button"
                        onClick={() => onMarkAsEdition?.(primaryWork, sec)}
                        className="inline-flex min-h-[44px] items-center rounded-[10px] border border-line bg-card px-3 text-xs font-medium text-ink hover:border-muted"
                      >
                        Manter como edição (editionOf)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onManualMerge?.(primaryWork, sec)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-xs font-semibold text-accent-ink"
                    >
                      <GitMerge className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Mesclar registros</span>
                    </button>
                  </div>
                ))}
              </section>
            );
          })
        )}
      </div>
    </NativeSheet>
  );
}
