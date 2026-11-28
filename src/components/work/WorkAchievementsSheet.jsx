import { Check, RefreshCw } from 'lucide-react';
import {
  ACHIEVEMENT_SOURCE_OPTIONS,
  buildAchievementsSyncPatch,
  formatGameAchievementsSummary,
} from '../../lib/gameDepth';
import { hapticSuccess } from '../../lib/haptics';
import { NativeSegmentedControl } from '../native/NativeSegmentedControl';
import { NativeSheet } from '../native/NativeSheet';
import { NativeStepper } from '../native/NativeStepper';

export function WorkAchievementsSheet({
  isOpen,
  onClose,
  item,
  achSourceTab,
  setAchSourceTab,
  achManualUnlockedDraft,
  setAchManualUnlockedDraft,
  achManualTotalDraft,
  setAchManualTotalDraft,
  steamIdDraft,
  setSteamIdDraft,
  steamAppIdDraft,
  setSteamAppIdDraft,
  raUsernameDraft,
  setRaUsernameDraft,
  raGameIdDraft,
  setRaGameIdDraft,
  achSyncLoading,
  achSyncFeedback,
  setAchSyncFeedback,
  handleSyncSteamAchievements,
  handleSyncRetroAchievements,
  onUpdateItem,
  showToast,
}) {
  if (!item) return null;

  const unlockedNum = Math.max(0, Number(achManualUnlockedDraft) || 0);
  const totalNum = Math.max(0, Number(achManualTotalDraft) || 0);

  const handleSaveManual = () => {
    const nextUnlocked = Math.max(0, Number(achManualUnlockedDraft) || 0);
    const nextTotal =
      achManualTotalDraft === '' || Number(achManualTotalDraft) <= 0
        ? null
        : Math.max(0, Number(achManualTotalDraft) || 0);
    const patch = buildAchievementsSyncPatch(item, {
      source: 'manual',
      unlocked: nextUnlocked,
      total: nextTotal,
      updated_at: new Date().toISOString(),
    });
    if (patch) {
      onUpdateItem(item.id, patch);
      const summary = formatGameAchievementsSummary(patch.achievements);
      setAchSyncFeedback({
        type: 'success',
        message: `Conquistas atualizadas (${summary?.label || `${nextUnlocked} obtidos`}).`,
      });
      hapticSuccess();
      showToast?.({
        message: `Conquistas salvas (${summary?.label || `${nextUnlocked} obtidos`}).`,
        type: 'success',
      });
    }
    onClose?.();
  };

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Troféus & Conquistas"
      cancelLabel="Cancelar"
      saveLabel={achSourceTab === 'manual' ? 'Salvar' : undefined}
      onSave={achSourceTab === 'manual' ? handleSaveManual : null}
      ariaLabel="Troféus e conquistas do jogo"
    >
      <div className="space-y-4">
        <p className="text-xs text-muted">
          Atualiza somente a contagem de conquistas, preservando notas e comentários.
        </p>

        <NativeSegmentedControl
          ariaLabel="Origem das conquistas"
          value={achSourceTab}
          options={ACHIEVEMENT_SOURCE_OPTIONS.map((opt) => ({
            value: opt.id,
            label: opt.id === 'manual' ? 'Manual' : opt.shortLabel,
          }))}
          onChange={(nextSource) => {
            setAchSourceTab(nextSource);
            setAchSyncFeedback({ type: 'idle', message: '' });
          }}
        />

        {achSourceTab === 'manual' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3.5 py-2.5">
              <div>
                <p className="text-xs font-medium text-ink">Obtidos</p>
                <p className="text-[11px] text-subtle">Troféus já conquistados</p>
              </div>
              <NativeStepper
                label="Troféus obtidos"
                value={unlockedNum}
                min={0}
                max={9999}
                step={1}
                onChange={(val) => setAchManualUnlockedDraft(String(val))}
              />
            </div>

            <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3.5 py-2.5">
              <div>
                <p className="text-xs font-medium text-ink">Total</p>
                <p className="text-[11px] text-subtle">Deixe 0 para total aberto</p>
              </div>
              <NativeStepper
                label="Total de troféus"
                value={totalNum}
                min={0}
                max={9999}
                step={1}
                formatValue={(v) => (v > 0 ? String(v) : '—')}
                onChange={(val) => setAchManualTotalDraft(val > 0 ? String(val) : '')}
              />
            </div>

            <p className="text-[11px] text-subtle">
              Ideal para consoles offline (PS2, Switch, 3DS, mídia física) ou
              acompanhamento manual.
            </p>

            <button
              type="button"
              onClick={handleSaveManual}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[12px] bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-90"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Salvar contagem offline</span>
            </button>
          </div>
        )}

        {achSourceTab === 'steam' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSyncSteamAchievements({
                overrideSteamId: steamIdDraft,
                overrideAppId: steamAppIdDraft,
              });
            }}
            className="space-y-3"
          >
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">
                SteamID64 do jogador
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={steamIdDraft}
                onChange={(e) => setSteamIdDraft(e.target.value.replace(/\D/g, ''))}
                placeholder="Ex.: 76561198000000000"
                className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs tabular-nums text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">
                AppID Steam do jogo (opcional — busca automática na biblioteca)
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={steamAppIdDraft}
                onChange={(e) =>
                  setSteamAppIdDraft(e.target.value.replace(/\D/g, ''))
                }
                placeholder="Ex.: 620 (Portal 2)"
                className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs tabular-nums text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            </label>
            <p className="text-[11px] leading-relaxed text-subtle">
              A chave STEAM_WEB_API_KEY permanece apenas no servidor Cloudflare. Seu
              perfil Steam precisa ter detalhes de jogos públicos.
            </p>
            {achSyncFeedback?.message && (
              <p className="text-xs text-muted">{achSyncFeedback.message}</p>
            )}
            <button
              type="submit"
              disabled={achSyncLoading || !steamIdDraft.trim()}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[12px] bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-55"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${achSyncLoading ? 'animate-spin' : ''}`}
                strokeWidth={1.5}
              />
              <span>
                {achSyncLoading ? 'Sincronizando...' : 'Sincronizar conquistas'}
              </span>
            </button>
          </form>
        )}

        {achSourceTab === 'retroachievements' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSyncRetroAchievements({
                overrideUsername: raUsernameDraft,
                overrideGameId: raGameIdDraft,
              });
            }}
            className="space-y-3"
          >
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">
                Usuário RetroAchievements
              </span>
              <input
                type="text"
                value={raUsernameDraft}
                onChange={(e) => setRaUsernameDraft(e.target.value.trim())}
                placeholder="Ex.: seu_usuario"
                className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">
                Game ID RetroAchievements
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={raGameIdDraft}
                onChange={(e) => setRaGameIdDraft(e.target.value.replace(/\D/g, ''))}
                placeholder="Ex.: 14402"
                className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs tabular-nums text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            </label>
            <p className="text-[11px] leading-relaxed text-subtle">
              Para jogos em emuladores (RetroArch, PCSX2, DuckStation, PPSSPP,
              Dolphin). A chave RETROACHIEVEMENTS_API_KEY fica somente no servidor.
            </p>
            {achSyncFeedback?.message && (
              <p className="text-xs text-muted">{achSyncFeedback.message}</p>
            )}
            <button
              type="submit"
              disabled={
                achSyncLoading || !raUsernameDraft.trim() || !raGameIdDraft.trim()
              }
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[12px] bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-55"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${achSyncLoading ? 'animate-spin' : ''}`}
                strokeWidth={1.5}
              />
              <span>
                {achSyncLoading ? 'Sincronizando...' : 'Sincronizar conquistas'}
              </span>
            </button>
          </form>
        )}
      </div>
    </NativeSheet>
  );
}
