import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import {
  buildCollectionMosaicCoverDataUri,
  filterWorksByCollection,
  sortWorksInCollection,
} from '../../utils/collections';
import { CollectionCreatorBar } from '../CollectionCreatorBar';
import { NativeSheet } from '../native/NativeSheet';

export function CollectionManagerSheet({
  isOpen,
  onClose,
  collections = [],
  backlogItems = [],
  activeCustomCollection = null,
  activeCollectionWorks = [],
  onSelectCollection,
  onCreateCollection,
  onMoveCollection,
  onDeleteCollection,
  onMoveCollectionWork,
}) {
  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Coleções Personalizadas"
      ariaLabel="Gerenciar coleções personalizadas"
    >
      <div className="space-y-4">
        {onCreateCollection && (
          <CollectionCreatorBar
            collections={collections}
            onCreateCollection={onCreateCollection}
          />
        )}

        {collections.length === 0 ? (
          <p className="border-y border-line py-5 text-xs text-muted">
            Crie coleções temáticas reunindo obras de qualquer domínio.
          </p>
        ) : (
          <div className="space-y-2">
            {collections.map((col, idx) => {
              const members = sortWorksInCollection(
                filterWorksByCollection(backlogItems, col.id),
                col
              );
              const mosaicUri = buildCollectionMosaicCoverDataUri(members, col.name);
              return (
                <div
                  key={col.id}
                  className="flex items-center justify-between gap-2.5 rounded-[12px] border border-line bg-app p-2.5"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectCollection?.(col.id);
                      onClose?.();
                    }}
                    className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <img
                      src={mosaicUri}
                      alt={col.name}
                      className="h-11 w-11 shrink-0 rounded-[8px] border border-line object-cover"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-ink">
                        {col.name}
                      </p>
                      <p className="text-[11px] tabular-nums text-subtle">
                        {members.length} {members.length === 1 ? 'obra' : 'obras'}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1">
                    {onMoveCollection && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveCollection(col.id, -1)}
                          aria-label={`Mover coleção ${col.name} para cima`}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-line bg-card text-muted disabled:opacity-35"
                        >
                          <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === collections.length - 1}
                          onClick={() => onMoveCollection(col.id, 1)}
                          aria-label={`Mover coleção ${col.name} para baixo`}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-line bg-card text-muted disabled:opacity-35"
                        >
                          <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </>
                    )}
                    {onDeleteCollection && (
                      <button
                        type="button"
                        onClick={() => onDeleteCollection(col.id)}
                        aria-label={`Excluir coleção ${col.name}`}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-line bg-card text-rose-400 hover:border-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {activeCustomCollection &&
          activeCollectionWorks.length > 1 &&
          onMoveCollectionWork && (
            <div className="space-y-1.5 border-t border-line pt-3">
              <p className="text-xs font-semibold text-ink">
                Ordenar obras em &quot;{activeCustomCollection.name}&quot;
              </p>
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {activeCollectionWorks.map((w, idx) => (
                  <div
                    key={w.id}
                    className="flex items-center justify-between gap-2 rounded-[10px] border border-line bg-app px-2.5 py-1.5 text-xs"
                  >
                    <span className="truncate text-ink">{w.title}</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() =>
                          onMoveCollectionWork(activeCustomCollection.id, w.id, -1)
                        }
                        aria-label={`Subir ${w.title}`}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-line bg-card text-muted disabled:opacity-35"
                      >
                        <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === activeCollectionWorks.length - 1}
                        onClick={() =>
                          onMoveCollectionWork(activeCustomCollection.id, w.id, 1)
                        }
                        aria-label={`Descer ${w.title}`}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-line bg-card text-muted disabled:opacity-35"
                      >
                        <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
      </div>
    </NativeSheet>
  );
}
