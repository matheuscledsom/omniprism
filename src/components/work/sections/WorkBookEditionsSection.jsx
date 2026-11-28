import { BookOpen, Layers } from 'lucide-react';
import { NativeGroupedList, NativeRow } from '../../native/NativeGroupedList';

export const WORK_BOOK_EDITIONS_SECTION_ID = 'reading-book-editions';

export function WorkBookEditionsSection({
  editionBaseWork = null,
  linkedBookEditions = [],
  onSelectItem,
}) {
  if (!editionBaseWork && linkedBookEditions.length === 0) return null;

  return (
    <div
      data-work-section-id={WORK_BOOK_EDITIONS_SECTION_ID}
      data-testid="book-editions-relation"
      className="space-y-3"
    >
      {editionBaseWork && (
        <NativeGroupedList
          header="Edição vinculada"
          footer="Conta nas estatísticas do autor sem alterar o progresso da obra base."
        >
          <NativeRow
            icon={BookOpen}
            title={`Edição de: ${editionBaseWork.title}`}
            detail={
              [editionBaseWork.bookFormat, editionBaseWork.releaseYear]
                .filter(Boolean)
                .join(' · ') || 'Obra base'
            }
            showChevron
            onClick={() => onSelectItem?.(editionBaseWork)}
          />
        </NativeGroupedList>
      )}

      {linkedBookEditions.length > 0 && (
        <NativeGroupedList
          header={`Outras edições catalogadas (${linkedBookEditions.length})`}
        >
          {linkedBookEditions.map((ed) => (
            <NativeRow
              key={ed.id}
              icon={Layers}
              title={ed.title}
              accessory={
                [ed.bookFormat, ed.releaseYear].filter(Boolean).join(' · ') ||
                'Edição'
              }
              showChevron
              onClick={() => onSelectItem?.(ed)}
            />
          ))}
        </NativeGroupedList>
      )}
    </div>
  );
}
