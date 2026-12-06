import { ShareStudioModal } from './ShareStudioModal.jsx';

/**
 * Omni Wrapped unificado ao Share Studio editorial (v2.8.0 — Fase 5B).
 * Abandona o visual de planilha de 6 linhas horizontais e reutiliza integralmente
 * o Share Studio (Mês/Ano por padrão, Mosaico ou Lista editorial sem divisórias).
 */
export function WrappedModal({
  isOpen = false,
  onClose,
  items = [],
  collections = [],
  activeDomain = 'cinema',
  scope = 'domain',
  onSavedProfilePost = null,
  showToast = null,
}) {
  return (
    <ShareStudioModal
      isOpen={isOpen}
      onClose={onClose}
      items={items}
      collections={collections}
      initialOrigin="month"
      initialDomain={scope === 'global' ? 'all' : activeDomain}
      onSavedProfilePost={onSavedProfilePost}
      showToast={showToast}
    />
  );
}

export default WrappedModal;
