import { ShareStudioModal } from '../ShareStudioModal.jsx';

/**
 * Wrapper de compatibilidade da Ficha da Obra para o Share Studio unificado (Fase 5B).
 * Abre diretamente na origem "Obra" usando o renderizador corrigido `workShareCard.js`,
 * com 4 paletas (incluindo Imagem Personalizada) e ação "Salvar no Perfil".
 */
export function WorkShareCardModal({
  isOpen = false,
  onClose,
  item,
  itemOverride = null,
  allItems = [],
  collections = [],
  workDomain = 'cinema',
  initialCaption = '',
  onSavedProfilePost = null,
  onUpdateItem = null,
  showToast,
}) {
  const effectiveItem = itemOverride || item;
  if (!effectiveItem) return null;
  const baseList = Array.isArray(allItems) && allItems.length > 0 ? allItems : [effectiveItem];
  const itemsList = itemOverride
    ? baseList.some((w) => w && String(w.id) === String(effectiveItem.id))
      ? baseList.map((w) =>
          w && String(w.id) === String(effectiveItem.id) ? { ...w, ...effectiveItem } : w
        )
      : [effectiveItem, ...baseList]
    : baseList;

  return (
    <ShareStudioModal
      isOpen={isOpen}
      onClose={onClose}
      items={itemsList}
      collections={collections}
      initialOrigin="work"
      initialDomain={workDomain}
      initialWorkId={effectiveItem.id}
      initialCaption={initialCaption}
      onSavedProfilePost={onSavedProfilePost}
      onUpdateWork={onUpdateItem}
      showToast={showToast}
    />
  );
}

export default WorkShareCardModal;
