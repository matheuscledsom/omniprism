import { Suspense, lazy } from 'react';

const QuotesVaultTab = lazy(() =>
  import('../../QuotesVaultTab').then((m) => ({ default: m.QuotesVaultTab }))
);

export const WORK_DIARY_SECTION_ID = 'work-diary-and-quotes';

export function WorkDiarySection({
  item,
  onUpdateItem,
  onOpenJournal = null,
  onOpenShareReview = null,
  onOpenRichReview = null,
}) {
  if (!item) return null;

  return (
    <div data-work-section-id={WORK_DIARY_SECTION_ID}>
      <Suspense
        fallback={<div className="h-32 animate-pulse rounded-[12px] bg-card" />}
      >
        <QuotesVaultTab
          item={item}
          onUpdate={(updates) => onUpdateItem?.(item.id, updates)}
          onOpenJournal={onOpenJournal}
          onOpenShareReview={onOpenShareReview}
          onOpenRichReview={onOpenRichReview}
        />
      </Suspense>
    </div>
  );
}
