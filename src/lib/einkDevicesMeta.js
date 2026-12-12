/**
 * Esquema leve de dispositivos e-ink (`einkDevices`), separado para manter
 * o bundle inicial enxuto (codiceDatabase / backupEngine) sem puxar o exportador completo.
 */

export const EINK_DEVICE_TYPES = Object.freeze(['xteink-x4-pro', 'kindle', 'kobo']);

export const EINK_DEVICE_TYPE_LABELS = Object.freeze({
  'xteink-x4-pro': 'E-ink compacto (X4 Pro)',
  kindle: 'Kindle',
  kobo: 'Kobo',
});

export const EINK_PREFERRED_FORMATS = Object.freeze(['epub', 'kepub', 'azw3', 'pdf', 'cbz']);

function cleanShort(value, maxLen = 80) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function parseMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

export function normalizeEinkDeviceEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = EINK_DEVICE_TYPES.includes(raw.type) ? raw.type : 'kindle';
  const label = cleanShort(raw.label || EINK_DEVICE_TYPE_LABELS[type], 60);
  const id = cleanShort(raw.id || `${type}:${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, 80);
  if (!id) return null;

  const fmt = String(raw.preferredFormat || '').toLowerCase();
  const preferredFormat = EINK_PREFERRED_FORMATS.includes(fmt)
    ? fmt
    : type === 'kobo'
      ? 'kepub'
      : 'epub';

  const syncedMs = parseMs(raw.lastSyncedAt);
  const safeCount = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  return {
    id,
    type,
    label,
    lastSyncedAt: syncedMs > 0 ? new Date(syncedMs).toISOString() : null,
    preferredFormat,
    highlightsImportedCount: safeCount(raw.highlightsImportedCount),
    vocabImportedCount: safeCount(raw.vocabImportedCount),
    booksSyncedCount: safeCount(raw.booksSyncedCount),
  };
}

export function normalizeEinkDevicesList(rawList) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const entry = normalizeEinkDeviceEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.push(entry);
    if (out.length >= 12) break;
  }
  return out;
}
