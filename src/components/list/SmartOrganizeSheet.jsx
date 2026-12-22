import {
  Archive,
  Bookmark,
  Check,
  CheckSquare,
  Clock,
  FolderOpen,
  Quote,
  RotateCcw,
  Star,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { hapticTap } from '../../lib/haptics';
import { NativeGroupedList, NativeRow } from '../native/NativeGroupedList';
import { NativeSheet } from '../native/NativeSheet';
import { NativeSkeleton } from '../native/NativeSkeleton';

const ICON_MAP = {
  bookmark: Bookmark,
  clock: Clock,
  star: Star,
  quote: Quote,
  archive: Archive,
};

export function SmartOrganizeSheet({
  isOpen,
  onClose,
  items = [],
  activeSmartCollectionId = null,
  onSelectSmartCollection,
  onStartSelectionMode,
  onOpenCustomCollections,
}) {
  const [engineMod, setEngineMod] = useState(null);

  useEffect(() => {
    if (!isOpen || engineMod) return undefined;
    let active = true;
    import('../../services/smartCollectionsEngine.js')
      .then((mod) => {
        if (active) setEngineMod(mod);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, engineMod]);

  const counts = useMemo(() => {
    if (!engineMod) return {};
    return engineMod.computeSmartCollectionCounts(items);
  }, [engineMod, items]);

  if (!isOpen) return null;

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Organizar Estante"
      cancelLabel="Fechar"
      ariaLabel="Organizar estante com coleções inteligentes"
    >
      <div className="space-y-4" data-testid="smart-organize-sheet">
        <NativeGroupedList header="Coleções Inteligentes">
          {!engineMod ? (
            <div className="p-3">
              <NativeSkeleton variant="row" count={3} />
            </div>
          ) : (
            engineMod.SMART_COLLECTIONS.map((col) => {
              const Icon = ICON_MAP[col.icon] || Bookmark;
              const isActive = activeSmartCollectionId === col.id;
              const count = counts[col.id] ?? 0;
              return (
                <NativeRow
                  key={col.id}
                  icon={Icon}
                  title={col.label}
                  detail={col.description}
                  accessory={
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums">
                      <span>{count}</span>
                      {isActive && (
                        <Check className="h-4 w-4 text-accent" strokeWidth={1.75} />
                      )}
                    </span>
                  }
                  onClick={() => {
                    hapticTap();
                    onSelectSmartCollection?.(isActive ? null : col.id);
                    onClose?.();
                  }}
                />
              );
            })
          )}

          {activeSmartCollectionId && (
            <NativeRow
              icon={RotateCcw}
              title="Mostrar toda a estante"
              detail="Remover coleção inteligente ativa"
              onClick={() => {
                hapticTap();
                onSelectSmartCollection?.(null);
                onClose?.();
              }}
            />
          )}
        </NativeGroupedList>

        <NativeGroupedList header="Triagem e Listas">
          {typeof onStartSelectionMode === 'function' && (
            <NativeRow
              icon={CheckSquare}
              title="Triagem em lote"
              detail="Marcar prioridades, mudar status ou organizar várias obras"
              showChevron
              onClick={() => {
                hapticTap();
                onClose?.();
                onStartSelectionMode();
              }}
            />
          )}
          {typeof onOpenCustomCollections === 'function' && (
            <NativeRow
              icon={FolderOpen}
              title="Coleções personalizadas"
              detail="Criar e ordenar mostras manuais"
              showChevron
              onClick={() => {
                hapticTap();
                onClose?.();
                onOpenCustomCollections();
              }}
            />
          )}
        </NativeGroupedList>
      </div>
    </NativeSheet>
  );
}

export default SmartOrganizeSheet;
