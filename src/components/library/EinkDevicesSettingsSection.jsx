import { useEffect, useMemo, useState } from 'react';
import {
  EINK_PREFERRED_FORMATS,
  normalizeEinkDevicesList,
  normalizeKindleDeviceEmail,
  normalizeXteinkWifiHost,
} from '../../lib/einkDevicesMeta.js';
import { upsertEinkDevice } from '../../lib/einkSyncSeeds.js';

/**
 * Seção canônica "Dispositivos E-ink" (Perfil -> Configurações -> Biblioteca),
 * registrada em `settingsRegistry.js` (`settings.eink_devices`) sem duplicação.
 */
export function EinkDevicesSettingsSection({
  profile = null,
  onUpdateProfile = null,
  isActive = true,
}) {
  const primaryKindleDevice = useMemo(
    () => normalizeEinkDevicesList(profile?.einkDevices || []).find((d) => d.type === 'kindle') || null,
    [profile?.einkDevices]
  );
  const primaryXteinkDevice = useMemo(
    () =>
      normalizeEinkDevicesList(profile?.einkDevices || []).find((d) => d.type === 'xteink-x4-pro') ||
      null,
    [profile?.einkDevices]
  );

  const [kindleLabelDraft, setKindleLabelDraft] = useState(
    () => primaryKindleDevice?.label || 'Kindle Paperwhite'
  );
  const [kindleEmailDraft, setKindleEmailDraft] = useState(
    () => primaryKindleDevice?.kindleEmail || ''
  );
  const [xteinkHostDraft, setXteinkHostDraft] = useState(
    () => primaryXteinkDevice?.xteinkHost || primaryKindleDevice?.xteinkHost || ''
  );
  const [einkPreferredFmtDraft, setEinkPreferredFmtDraft] = useState(
    () => primaryKindleDevice?.preferredFormat || 'epub'
  );
  const [einkConfigError, setEinkConfigError] = useState('');
  const [editing, setEditing] = useState(false);
  const [folderStatuses, setFolderStatuses] = useState({ kindle: null, xteink: null });

  useEffect(() => {
    setKindleLabelDraft(primaryKindleDevice?.label || 'Kindle Paperwhite');
    setKindleEmailDraft(primaryKindleDevice?.kindleEmail || '');
    setEinkPreferredFmtDraft(primaryKindleDevice?.preferredFormat || 'epub');
  }, [
    primaryKindleDevice?.label,
    primaryKindleDevice?.kindleEmail,
    primaryKindleDevice?.preferredFormat,
  ]);

  useEffect(() => {
    setXteinkHostDraft(primaryXteinkDevice?.xteinkHost || primaryKindleDevice?.xteinkHost || '');
  }, [primaryXteinkDevice?.xteinkHost, primaryKindleDevice?.xteinkHost]);

  useEffect(() => {
    if (!isActive) return undefined;
    let cancelled = false;
    import('../../lib/deviceFolders.js')
      .then(async (mod) => {
        const [kStat, xStat] = await Promise.all([
          mod.inspectDeviceFolderStatus(mod.DEVICE_FOLDER_SLOTS.KINDLE),
          mod.inspectDeviceFolderStatus(mod.DEVICE_FOLDER_SLOTS.XTEINK),
        ]);
        if (!cancelled) {
          setFolderStatuses({ kindle: kStat, xteink: xStat });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isActive]);

  const handleSave = () => {
    if (typeof onUpdateProfile !== 'function') return;
    const rawEmail = kindleEmailDraft.trim();
    const cleanEmail = rawEmail ? normalizeKindleDeviceEmail(rawEmail) : '';
    if (rawEmail && !cleanEmail) {
      setEinkConfigError('Informe um e-mail válido terminado em @kindle.com.');
      return;
    }
    const rawHost = xteinkHostDraft.trim();
    const cleanHost = rawHost ? normalizeXteinkWifiHost(rawHost) : '';
    if (rawHost && !cleanHost) {
      setEinkConfigError('Informe um IPv4 local (ex.: 192.168.1.50) ou nome .local.');
      return;
    }
    setEinkConfigError('');

    let nextDevices = upsertEinkDevice(profile?.einkDevices || [], {
      id: primaryKindleDevice?.id || 'kindle-primary',
      type: 'kindle',
      label: kindleLabelDraft.trim() || 'Meu Kindle',
      preferredFormat: einkPreferredFmtDraft,
      kindleEmail: cleanEmail,
      xteinkHost: cleanHost,
      lastSyncedAt: primaryKindleDevice?.lastSyncedAt || null,
      highlightsImportedCount: primaryKindleDevice?.highlightsImportedCount || 0,
      vocabImportedCount: primaryKindleDevice?.vocabImportedCount || 0,
      booksSyncedCount: primaryKindleDevice?.booksSyncedCount || 0,
    });
    if (cleanHost) {
      nextDevices = upsertEinkDevice(nextDevices, {
        id: primaryXteinkDevice?.id || 'xteink-primary',
        type: 'xteink-x4-pro',
        label: primaryXteinkDevice?.label || 'Xteink X4 Pro',
        preferredFormat: 'epub',
        xteinkHost: cleanHost,
        lastSyncedAt: primaryXteinkDevice?.lastSyncedAt || null,
      });
    }
    onUpdateProfile({ einkDevices: nextDevices });
    setEditing(false);
  };

  return (
    <section className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
            Dispositivos E-ink
          </h3>
          <p className="mt-0.5 text-[11px] tabular-nums text-muted">
            {primaryKindleDevice
              ? `${primaryKindleDevice.label} · Formato: ${(primaryKindleDevice.preferredFormat || 'epub').toUpperCase()} · Última sincronia: ${
                  primaryKindleDevice.lastSyncedAt
                    ? String(primaryKindleDevice.lastSyncedAt).slice(0, 10)
                    : 'Pendente'
                }`
              : 'Configure Kindle (@kindle.com), Xteink (Wi-Fi e cartão SD) e formato preferido.'}
          </p>
        </div>
        {typeof onUpdateProfile === 'function' && (
          <button
            type="button"
            data-testid="settings-eink-edit-btn"
            onClick={() => {
              setEinkConfigError('');
              setEditing((prev) => !prev);
            }}
            className="inline-flex min-h-[44px] shrink-0 items-center rounded-[8px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent"
          >
            {editing ? 'Fechar' : primaryKindleDevice ? 'Configurar' : 'Registrar'}
          </button>
        )}
      </div>

      {primaryKindleDevice && (
        <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
          <div className="rounded-[8px] border border-line bg-app px-2.5 py-1.5">
            <span className="text-subtle">Destaques importados</span>
            <p className="text-sm font-semibold text-ink">
              {primaryKindleDevice.highlightsImportedCount || 0}
            </p>
          </div>
          <div className="rounded-[8px] border border-line bg-app px-2.5 py-1.5">
            <span className="text-subtle">Palavras importadas</span>
            <p className="text-sm font-semibold text-ink">
              {primaryKindleDevice.vocabImportedCount || 0}
            </p>
          </div>
        </div>
      )}

      {/* Status das pastas locais Kindle USB & Xteink SD (Parte 5) */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {[
          { slot: 'kindle', title: 'Pasta Kindle (USB)', stat: folderStatuses.kindle },
          { slot: 'xteink', title: 'Cartão SD Xteink', stat: folderStatuses.xteink },
        ].map((item) => (
          <div
            key={item.slot}
            className="flex items-center justify-between gap-2 rounded-[8px] border border-line bg-app px-3 py-2"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink">{item.title}</p>
              <p className="truncate text-[11px] text-muted">
                {item.stat?.label || 'Não verificado'}
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const mod = await import('../../lib/deviceFolders.js');
                const fn =
                  item.stat?.state === mod.DEVICE_FOLDER_STATES.NEEDS_PERMISSION
                    ? mod.reconnectDeviceFolder
                    : mod.pickDeviceFolder;
                const res = await fn(item.slot);
                setFolderStatuses((prev) => ({ ...prev, [item.slot]: res }));
              }}
              className="inline-flex min-h-[44px] shrink-0 items-center rounded-[8px] border border-line bg-card px-2.5 text-[11px] font-semibold text-ink hover:border-accent"
            >
              {item.stat?.state === 'needs_permission' ? 'Reconectar' : 'Pasta'}
            </button>
          </div>
        ))}
      </div>

      {editing && typeof onUpdateProfile === 'function' && (
        <div className="space-y-2.5 rounded-[10px] border border-line bg-app p-3">
          {einkConfigError && (
            <p role="alert" className="text-xs text-rose-400">
              {einkConfigError}
            </p>
          )}
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted">
              Nome do Kindle
            </span>
            <input
              type="text"
              value={kindleLabelDraft}
              onChange={(e) => setKindleLabelDraft(e.target.value)}
              placeholder="Ex.: Kindle Paperwhite"
              aria-label="Nome do seu Kindle"
              className="min-h-[44px] w-full rounded-[8px] border border-line bg-card px-3 text-xs text-ink"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted">
              E-mail Send to Kindle (@kindle.com)
            </span>
            <input
              type="email"
              data-testid="settings-eink-kindle-email"
              value={kindleEmailDraft}
              onChange={(e) => setKindleEmailDraft(e.target.value)}
              placeholder="seu_nome@kindle.com"
              aria-label="E-mail Send to Kindle"
              className="min-h-[44px] w-full rounded-[8px] border border-line bg-card px-3 text-xs text-ink"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted">
              Endereço Wi-Fi do Xteink (IPv4 ou .local)
            </span>
            <input
              type="text"
              data-testid="settings-eink-xteink-host"
              value={xteinkHostDraft}
              onChange={(e) => setXteinkHostDraft(e.target.value)}
              placeholder="Ex.: 192.168.1.50 ou xteink.local"
              aria-label="Endereço Wi-Fi do Xteink"
              className="min-h-[44px] w-full rounded-[8px] border border-line bg-card px-3 text-xs tabular-nums text-ink"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted">
              Formato preferido
            </span>
            <select
              aria-label="Formato preferido para E-ink"
              value={einkPreferredFmtDraft}
              onChange={(e) => setEinkPreferredFmtDraft(e.target.value)}
              className="min-h-[44px] w-full rounded-[8px] border border-line bg-card px-3 text-xs text-ink"
            >
              {EINK_PREFERRED_FORMATS.map((fmt) => (
                <option key={fmt} value={fmt}>
                  {fmt.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            data-testid="settings-eink-save-btn"
            onClick={handleSave}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink"
          >
            Salvar dispositivos E-ink
          </button>
        </div>
      )}
    </section>
  );
}

export default EinkDevicesSettingsSection;
