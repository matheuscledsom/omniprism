/**
 * Prioridade estrita de banners no Início (máximo 1 banner por vez):
 * 1. backup
 * 2. check-in
 * 3. instalar
 */
export function resolveActiveHomeBanner({
  hasBackupReminder = false,
  hasCheckInReminder = false,
  canShowInstall = false,
} = {}) {
  if (hasBackupReminder) return 'backup';
  if (hasCheckInReminder) return 'checkin';
  if (canShowInstall) return 'install';
  return null;
}
