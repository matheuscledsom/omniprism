import {
  Bookmark,
  Check,
  CheckSquare,
  ExternalLink,
  FolderPlus,
  Trash2,
} from 'lucide-react';
import {
  getStatusListForDomain,
  inferDomainFromWork,
} from '../../config/domainConfig';
import { hapticSuccess, hapticTap, hapticWarning } from '../../lib/haptics';
import { NativeGroupedList, NativeRow } from '../native/NativeGroupedList';
import { NativeSheet } from '../native/NativeSheet';

export function WorkQuickContextSheet({
  item = null,
  collections = [],
  onClose,
  onOpenWork,
  onChangeStatus,
  onTogglePriority,
  onAssignToFolder,
  onAddToCollection,
  onStartSelectionMode,
  onDeleteWork,
}) {
  if (!item) return null;
  const domain = inferDomainFromWork(item);
  const statuses = getStatusListForDomain(domain);
  const currentCols = new Set(
    Array.isArray(item.collectionIds) ? item.collectionIds.map(String) : []
  );

  return (
    <NativeSheet
      isOpen={Boolean(item)}
      onClose={onClose}
      title={item.title || 'Ações da obra'}
      cancelLabel="Fechar"
      ariaLabel={`Ações rápidas para ${item.title || 'obra'}`}
    >
      <div className="space-y-4">
        <NativeGroupedList header="Ações rápidas">
          <NativeRow
            icon={ExternalLink}
            title="Abrir ficha"
            detail="Ver progresso, avaliação e detalhes completos"
            showChevron
            onClick={() => {
              hapticTap();
              onClose?.();
              onOpenWork?.(item);
            }}
          />
          {typeof onTogglePriority === 'function' && (
            <NativeRow
              icon={Bookmark}
              title={item.isPriority ? 'Remover da Fila Prioritária' : 'Próximo da Fila'}
              detail="Destaca esta obra no topo do Quero Ver / Ler / Jogar / Ouvir"
              accessory={item.isPriority ? 'Prioritário' : null}
              onClick={() => {
                hapticSuccess();
                onTogglePriority(item);
                onClose?.();
              }}
            />
          )}
          {typeof onAssignToFolder === 'function' && (
            <NativeRow
              icon={FolderPlus}
              title="Colocar em pasta..."
              detail="Organizar em uma ou mais pastas visuais"
              data-testid="context-assign-folder-row"
              showChevron
              onClick={() => {
                hapticTap();
                onClose?.();
                onAssignToFolder(item);
              }}
            />
          )}
          <NativeRow
            icon={CheckSquare}
            title="Selecionar em lote"
            detail="Entrar no modo seleção com esta obra marcada"
            onClick={() => {
              hapticTap();
              onClose?.();
              onStartSelectionMode?.(item);
            }}
          />
        </NativeGroupedList>

        <NativeGroupedList header="Mudar status">
          {statuses.map((st) => {
            const active = item.status === st.id;
            return (
              <NativeRow
                key={st.id}
                title={st.label}
                accessory={
                  active ? (
                    <Check className="h-4 w-4 text-accent" strokeWidth={1.75} />
                  ) : null
                }
                onClick={() => {
                  hapticSuccess();
                  onChangeStatus?.(item, st.id);
                  onClose?.();
                }}
              />
            );
          })}
        </NativeGroupedList>

        {collections.length > 0 && (
          <NativeGroupedList header="Adicionar à coleção">
            {collections.map((col) => {
              const member = currentCols.has(String(col.id));
              return (
                <NativeRow
                  key={col.id}
                  icon={FolderPlus}
                  title={col.name}
                  accessory={member ? 'Na coleção' : null}
                  onClick={() => {
                    hapticSuccess();
                    onAddToCollection?.(item, col);
                    onClose?.();
                  }}
                />
              );
            })}
          </NativeGroupedList>
        )}

        <NativeGroupedList>
          <NativeRow
            icon={Trash2}
            title="Excluir do catálogo"
            detail="Permite desfazer logo após remover"
            destructive
            onClick={() => {
              hapticWarning();
              onClose?.();
              onDeleteWork?.(item);
            }}
          />
        </NativeGroupedList>
      </div>
    </NativeSheet>
  );
}
