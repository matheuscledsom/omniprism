import { Suspense, lazy } from 'react';

const FranchiseRadarPanel = lazy(() =>
  import('../../FranchiseRadarPanel').then((m) => ({
    default: m.FranchiseRadarPanel,
  }))
);

export const WORK_FRANCHISE_SECTION_ID = 'work-franchise-universe';

export function WorkFranchiseSection({
  item,
  allItems = [],
  franchise = null,
  tmdbKey = '',
  onSelectItem,
  onQuickCatalogItem,
  onUpdateItem,
  showToast,
}) {
  if (!item) return null;

  return (
    <div data-work-section-id={WORK_FRANCHISE_SECTION_ID}>
      <Suspense fallback={null}>
        <FranchiseRadarPanel
          item={item}
          allItems={allItems}
          franchise={franchise}
          tmdbKey={tmdbKey}
          onSelectItem={onSelectItem}
          onQuickCatalogItem={onQuickCatalogItem}
          onUpdateItem={onUpdateItem}
          onShowToast={showToast}
        />
      </Suspense>
    </div>
  );
}
