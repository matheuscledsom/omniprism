import { CalendarClock, Plus, RotateCcw, Star, Trash2 } from 'lucide-react';
import {
  buildRatingEvolutionEntries,
  buildRemoveReexperiencePatch,
  formatStarsPtBr,
  getReexperienceVocab,
  normalizeReexperiencesList,
} from '../../../lib/akashicFields.js';
import { hapticTap, hapticWarning } from '../../../lib/haptics.js';
import { score100ToStars } from '../../../lib/ratingModel.js';

/**
 * Secao registrada da Ficha da Obra: Log de Re-experiencia (Rewatch / Reread / Replay / Re-listen).
 * Modo leitura estrito: zero campos editaveis no DOM.
 */
export function WorkReexperienceSection({
  item,
  workDomain = 'cinema',
  onOpenReexperienceSheet,
  onUpdateItem,
  showToast,
}) {
  if (!item) return null;

  const vocab = getReexperienceVocab(workDomain);
  const reexperiences = normalizeReexperiencesList(item.reexperiences);
  const legacyCount = Math.max(0, Math.round(Number(item.rewatchCount) || 0));
  const totalCount = Math.max(legacyCount, reexperiences.length);
  const evolution = buildRatingEvolutionEntries(item);

  const handleRemoveEntry = (entryId) => {
    const built = buildRemoveReexperiencePatch(item, entryId);
    if (!built || !onUpdateItem) return;
    hapticWarning();
    onUpdateItem(item.id, built.patch);
    showToast?.({
      message: 'Registro de experiência removido.',
      type: 'info',
      duration: 7000,
      action: {
        label: 'Desfazer',
        onClick: () => {
          hapticTap();
          onUpdateItem(item.id, built.undoSnapshot);
        },
      },
    });
  };

  return (
    <section
      aria-label={vocab.sectionTitle}
      data-testid="work-reexperience-section"
      className="space-y-3 rounded-[12px] border border-line bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <RotateCcw className="h-4 w-4 text-accent" strokeWidth={1.5} />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
            {vocab.sectionTitle}
          </h3>
          {totalCount > 0 && (
            <span className="rounded-[8px] border border-line bg-app px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ink">
              {totalCount} {totalCount === 1 ? vocab.singular : vocab.plural}
            </span>
          )}
        </div>

        {onOpenReexperienceSheet && (
          <button
            type="button"
            data-testid="open-reexperience-sheet-btn"
            onClick={() => {
              hapticTap();
              onOpenReexperienceSheet();
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-accent/50 bg-accent/10 px-3 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{vocab.ctaLabel}</span>
          </button>
        )}
      </div>

      {evolution.summaryText && (
        <div
          data-testid="reexperience-rating-evolution"
          className="flex flex-wrap items-center gap-1.5 rounded-[10px] border border-line bg-app px-3 py-2 text-xs tabular-nums text-ink"
        >
          <Star className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.5} />
          <span className="font-medium text-muted">Evolução da nota:</span>
          <span className="font-semibold text-ink">{evolution.summaryText}</span>
        </div>
      )}

      {reexperiences.length === 0 ? (
        <p className="text-xs leading-relaxed text-muted">
          {legacyCount > 0
            ? `${legacyCount} ${legacyCount === 1 ? vocab.singular : vocab.plural} registrada(s) no contador anterior. Adicione novos registros com data e nota para acompanhar sua evolução.`
            : vocab.emptyHint}
        </p>
      ) : (
        <div className="divide-y divide-line rounded-[12px] border border-line bg-app">
          {reexperiences.map((entry, idx) => {
            const visitNum = idx + 2;
            const stars = entry.rating !== null ? score100ToStars(entry.rating) : null;
            return (
              <div
                key={entry.id}
                className="flex items-start justify-between gap-3 px-3.5 py-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                    <span className="font-semibold text-ink">{visitNum}ª vez</span>
                    {entry.date && (
                      <span className="inline-flex items-center gap-1 text-muted">
                        <CalendarClock className="h-3 w-3 text-subtle" strokeWidth={1.5} />
                        <span>{entry.date}</span>
                      </span>
                    )}
                    {stars !== null && (
                      <span className="inline-flex items-center gap-1 rounded-[8px] border border-line bg-card px-2 py-0.5 font-semibold text-ink">
                        <Star
                          className="h-3 w-3 text-accent"
                          strokeWidth={1.5}
                          fill="currentColor"
                        />
                        <span>{formatStarsPtBr(stars)}</span>
                      </span>
                    )}
                    {entry.formatSnapshot && (
                      <span className="rounded-[8px] border border-line bg-card px-2 py-0.5 text-[11px] text-muted">
                        {entry.formatSnapshot}
                      </span>
                    )}
                  </div>
                  {entry.note && (
                    <p className="text-xs leading-relaxed text-muted">{entry.note}</p>
                  )}
                </div>

                {onUpdateItem && (
                  <button
                    type="button"
                    aria-label={`Remover registro da ${visitNum}ª vez`}
                    onClick={() => handleRemoveEntry(entry.id)}
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] text-subtle hover:bg-card hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
