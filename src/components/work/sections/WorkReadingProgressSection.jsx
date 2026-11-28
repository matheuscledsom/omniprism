import { Check, Edit3, Plus } from 'lucide-react';
import { BOOK_FORMATS } from '../../../config/domainConfig';
import { hapticSuccess, hapticTap } from '../../../lib/haptics';
import { playTactileSound } from '../../../utils/soundEffects';

export const WORK_READING_PROGRESS_SECTION_ID = 'reading-progress-and-format';

export function WorkReadingProgressSection({
  item,
  workVocab,
  runDomainQuickAction,
  handleStatusSelect,
  setPendingPagesFillPrompt,
  onUpdateItem,
  onOpenEditDrawer,
  showToast,
}) {
  if (!item) return null;

  return (
    <section
      data-work-section-id={WORK_READING_PROGRESS_SECTION_ID}
      aria-label="Controle de progresso de leitura"
      className="space-y-4 border border-line bg-card p-5"
      style={{ borderRadius: 'var(--native-radius-lg)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">
            Progresso de Leitura ·{' '}
            <span className="tabular-nums text-accent">
              Pág. {Number(item.pagesRead || 0)}
              {Number(item.totalPages) > 0 ? ` / ${item.totalPages}` : ''}
            </span>
          </h2>
          <p className="mt-0.5 text-xs tabular-nums text-muted">
            {[
              item.bookFormat || 'Físico',
              Number(item.chaptersRead) > 0
                ? `${item.chaptersRead} capítulos`
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => runDomainQuickAction('reading_pages')}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-[12px] border border-line bg-app px-3.5 py-2 text-xs font-semibold tabular-nums text-ink hover:border-accent"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>10 págs</span>
          </button>
          <button
            type="button"
            onClick={() => runDomainQuickAction('reading_chapter')}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-[12px] border border-line bg-app px-3.5 py-2 text-xs font-semibold tabular-nums text-ink hover:border-accent"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>1 cap ({Number(item.chaptersRead || 0)})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const prevStatus = item.status;
              const prevCompletedDate = item.completedDate || null;
              handleStatusSelect('completed');
              hapticSuccess();
              playTactileSound('complete');
              showToast?.({
                message: `"${item.title}" marcado como ${workVocab.statuses.completed}.`,
                type: 'success',
                duration: 6000,
                action: {
                  label: 'Desfazer',
                  onClick: () => {
                    setPendingPagesFillPrompt?.(false);
                    onUpdateItem(item.id, {
                      status: prevStatus,
                      completedDate: prevCompletedDate,
                    });
                  },
                },
              });
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90"
          >
            <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Marcar como Lido</span>
          </button>
        </div>
      </div>

      <div className="space-y-3 border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-muted">
              Formato:
            </span>
            {BOOK_FORMATS.map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => {
                  hapticTap();
                  onUpdateItem(item.id, { bookFormat: fmt });
                }}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                  (item.bookFormat || BOOK_FORMATS[0]) === fmt
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              hapticTap();
              onOpenEditDrawer?.({ expandMoreDetails: false });
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-app px-3 text-xs font-medium text-muted hover:border-accent hover:text-ink"
          >
            <Edit3 className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
            <span>Editar páginas e detalhes</span>
          </button>
        </div>
      </div>
    </section>
  );
}
