/**
 * Helpers puros do NativeShell (Fase 3C):
 * - Gesto de voltar pela borda esquerda (edge-swipe back)
 * - Mapeamento de todos os estados de nuvem/sincronizacao sem perder nenhum estado
 * - Metadados dos 5 destinos principais e preservacao dos 6 pontos de entrada
 */

export const EDGE_SWIPE_START_ZONE_PX = 28;
export const EDGE_SWIPE_TRIGGER_PX = 72;

export const NATIVE_SHELL_DESTINATIONS = Object.freeze([
  { id: 'home', label: 'Início', iconName: 'Home' },
  { id: 'list', label: 'Estante', iconName: 'Library' },
  { id: 'library', label: 'Biblioteca', iconName: 'BookOpen' },
  { id: 'stats', label: 'Métricas', iconName: 'BarChart2' },
  { id: 'profile', label: 'Perfil', iconName: 'User' },
]);

export const NATIVE_SHELL_ENTRY_POINTS = Object.freeze([
  'profile',
  'cloud',
  'domainSwitch',
]);

export function evaluateEdgeSwipeBack({
  startX = 0,
  startY = 0,
  currentX = 0,
  currentY = 0,
  canGoBack = false,
} = {}) {
  if (!canGoBack) {
    return { active: false, shouldTrigger: false, progress: 0, offsetX: 0 };
  }
  if (startX < 0 || startX > EDGE_SWIPE_START_ZONE_PX) {
    return { active: false, shouldTrigger: false, progress: 0, offsetX: 0 };
  }
  const dx = currentX - startX;
  const dy = currentY - startY;
  if (dx <= 12 || Math.abs(dx) <= Math.abs(dy) * 1.3) {
    return { active: false, shouldTrigger: false, progress: 0, offsetX: 0 };
  }
  const clamped = Math.min(dx, 140);
  const progress = Math.min(1, clamped / EDGE_SWIPE_TRIGGER_PX);
  return {
    active: true,
    shouldTrigger: dx >= EDGE_SWIPE_TRIGGER_PX,
    progress: Number(progress.toFixed(3)),
    offsetX: Math.round(clamped),
  };
}

export function resolveCloudStatusMeta(cloudSyncState = {}) {
  const pendingCount = Number(cloudSyncState?.pendingCount) || 0;

  if (cloudSyncState?.syncing) {
    return {
      key: 'syncing',
      shortLabel: 'Sincronizando...',
      ariaLabel: 'Status da nuvem: Sincronizando catálogo',
      tone: 'accent',
      badgeCount: pendingCount,
    };
  }
  if (cloudSyncState?.firstSyncPreview) {
    return {
      key: 'first-sync',
      shortLabel: 'Confirmar 1ª sincronização',
      ariaLabel: 'Status da nuvem: Confirmar primeira sincronização',
      tone: 'warning',
      badgeCount: pendingCount || 1,
    };
  }
  if (cloudSyncState?.sessionExpired) {
    return {
      key: 'expired',
      shortLabel: 'Sessão Expirada',
      ariaLabel: 'Status da nuvem: Sessão expirada, toque para reconectar',
      tone: 'warning',
      badgeCount: pendingCount || 1,
    };
  }
  if (cloudSyncState?.authenticated) {
    if (cloudSyncState?.offline) {
      return {
        key: 'offline',
        shortLabel:
          pendingCount > 0 ? `Offline (${pendingCount})` : 'Offline (Salvo local)',
        ariaLabel: `Status da nuvem: Offline, ${pendingCount} pendente(s)`,
        tone: 'muted',
        badgeCount: pendingCount,
      };
    }
    if (cloudSyncState?.error) {
      return {
        key: 'error',
        shortLabel: pendingCount > 0 ? `Pendente (${pendingCount})` : 'Erro no sync',
        ariaLabel: 'Status da nuvem: Erro na sincronização',
        tone: 'danger',
        badgeCount: pendingCount || 1,
      };
    }
    return {
      key: 'synced',
      shortLabel:
        pendingCount > 0 ? `Na fila (${pendingCount})` : 'Sincronizado Supabase',
      ariaLabel:
        pendingCount > 0
          ? `Status da nuvem: ${pendingCount} obra(s) na fila`
          : 'Status da nuvem: Sincronizado Supabase',
      tone: 'success',
      badgeCount: pendingCount,
    };
  }
  return {
    key: 'local',
    shortLabel: 'Local Offline',
    ariaLabel: 'Status da nuvem: Local Offline, toque para conectar',
    tone: 'muted',
    badgeCount: 0,
  };
}

export function resolveNativeShellScreenMeta(activeTab = 'home', activeDomainMeta = null) {
  const worldLabel = activeDomainMeta?.label || activeDomainMeta?.shortLabel || 'OmniPrism';
  switch (activeTab) {
    case 'home':
      return { title: 'Início', subtitle: worldLabel };
    case 'list':
      return { title: 'Estante', subtitle: worldLabel };
    case 'library':
      return { title: 'Biblioteca', subtitle: 'Leitor local & arquivos do aparelho' };
    case 'add':
      return { title: 'Adicionar', subtitle: `Catalogar em ${worldLabel}` };
    case 'stats':
      return { title: 'Métricas', subtitle: worldLabel };
    case 'profile':
      return { title: 'Perfil', subtitle: 'Identidade e configurações' };
    default:
      return { title: 'OmniPrism', subtitle: worldLabel };
  }
}
