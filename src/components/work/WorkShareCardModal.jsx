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
  allItems = [],
  collections = [],
  workDomain = 'cinema',
  initialCaption = '',
  onSavedProfilePost = null,
  onUpdateItem = null,
  showToast,
}) {
  if (!item) return null;
  const itemsList = Array.isArray(allItems) && allItems.length > 0 ? allItems : [item];

  return (
    <ShareStudioModal
      isOpen={isOpen}
      onClose={onClose}
      items={itemsList}
      collections={collections}
      initialOrigin="work"
      initialDomain={workDomain}
      initialWorkId={item.id}
      initialCaption={initialCaption}
      onSavedProfilePost={onSavedProfilePost}
      onUpdateWork={onUpdateItem}
      showToast={showToast}
    />
  );
}

export default WorkShareCardModal;
