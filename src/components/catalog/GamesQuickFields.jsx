import {
  EXTENDED_GAME_PLATFORMS,
  GAME_STORES_LAUNCHERS,
  normalizeGameEditionType,
} from '../../config/domainConfig.js';
import { hapticTap } from '../../lib/haptics.js';
import { registerQuickField } from '../../lib/quickFields.js';
import {
  QUICK_GAME_COMPLETION_OPTIONS,
  QUICK_GAME_EDITION_OPTIONS,
  buildQuickGamePlatformOptions,
} from '../../utils/catalogDraftHelpers.js';

export const GAMES_QUICK_FIELD_ID = 'games-quick-meta-chips';

export function GamesQuickFields({
  draftItem,
  onPatchDraft,
  otherPlatformOpen = false,
  setOtherPlatformOpen,
  customPlatformText = '',
  setCustomPlatformText,
  askGamePlatform = false,
}) {
  if (!draftItem) return null;

  const platformChips = buildQuickGamePlatformOptions(draftItem);
  const editionOptions = QUICK_GAME_EDITION_OPTIONS;

  return (
    <div
      className="space-y-3 pt-1"
      data-testid="quick-sheet-game-chips"
      data-quick-field-id={GAMES_QUICK_FIELD_ID}
    >
      <div className="space-y-1.5">
        <p className="native-footnote font-semibold" style={{ color: 'var(--native-text-primary)' }}>
          {draftItem.status === 'completed'
            ? 'Onde você jogou?'
            : 'Onde você está jogando?'}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {platformChips.map(({ label: plat, isOriginal }) => {
            const active = draftItem.platform === plat && !otherPlatformOpen;
            return (
              <button
                key={plat}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  hapticTap();
                  setOtherPlatformOpen?.(false);
                  setCustomPlatformText?.('');
                  onPatchDraft?.((curr) => ({
                    ...curr,
                    platform: curr.platform === plat ? '' : plat,
                  }));
                }}
                className="native-touch-target native-footnote inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-3 font-medium transition-colors"
                style={{
                  backgroundColor: active
                    ? 'var(--native-accent)'
                    : isOriginal
                      ? 'var(--native-surface-elevated)'
                      : 'var(--native-surface-fill)',
                  color: active
                    ? 'var(--native-accent-contrast)'
                    : 'var(--native-text-primary)',
                  border: active
                    ? 'var(--native-divider-width) solid var(--native-accent)'
                    : isOriginal
                      ? '1px solid var(--native-separator-opaque)'
                      : 'var(--native-divider-width) solid var(--native-separator)',
                }}
              >
                <span>{plat}</span>
                {isOriginal && (
                  <span className="native-caption rounded-[6px] border border-current/30 px-1.5 py-0.5 uppercase tracking-wide">
                    Original
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={otherPlatformOpen}
            onClick={() => {
              hapticTap();
              setOtherPlatformOpen?.((v) => !v);
            }}
            className="native-touch-target native-footnote inline-flex min-h-[44px] items-center rounded-[10px] px-3 font-medium transition-colors"
            style={{
              backgroundColor: otherPlatformOpen
                ? 'var(--native-accent)'
                : 'var(--native-surface-fill)',
              color: otherPlatformOpen
                ? 'var(--native-accent-contrast)'
                : 'var(--native-text-secondary)',
              border: 'var(--native-divider-width) solid var(--native-separator)',
            }}
          >
            Outra plataforma
          </button>
        </div>
      </div>

      {otherPlatformOpen && (
        <div className="space-y-2">
          <input
            type="text"
            value={customPlatformText}
            onChange={(e) => {
              setCustomPlatformText?.(e.target.value);
              onPatchDraft?.((curr) => ({ ...curr, platform: e.target.value.trim() }));
            }}
            placeholder="Digite ou escolha a plataforma..."
            aria-label="Outra plataforma"
            className="min-h-[44px] w-full rounded-[12px] px-3 text-sm focus:outline-none"
            style={{
              backgroundColor: 'var(--native-surface-canvas)',
              color: 'var(--native-text-primary)',
              border: 'var(--native-divider-width) solid var(--native-separator)',
            }}
          />
          <div className="flex flex-wrap gap-1.5">
            {EXTENDED_GAME_PLATFORMS.filter(
              (p) => !platformChips.some((c) => c.label === p)
            ).map((plat) => (
              <button
                key={plat}
                type="button"
                onClick={() => {
                  hapticTap();
                  setCustomPlatformText?.(plat);
                  onPatchDraft?.((curr) => ({ ...curr, platform: plat }));
                }}
                className="native-touch-target native-footnote min-h-[44px] rounded-[10px] px-2.5"
                style={{
                  backgroundColor:
                    draftItem.platform === plat
                      ? 'var(--native-accent)'
                      : 'var(--native-surface-fill)',
                  color:
                    draftItem.platform === plat
                      ? 'var(--native-accent-contrast)'
                      : 'var(--native-text-secondary)',
                }}
              >
                {plat}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="space-y-1.5" data-testid="quick-sheet-game-edition">
          <p className="native-caption font-medium" style={{ color: 'var(--native-text-secondary)' }}>
            Edição
          </p>
          <div className="flex flex-wrap gap-1.5">
            {editionOptions.map((ed) => {
              const isSelected = normalizeGameEditionType(draftItem.editionType) === ed;
              return (
                <button
                  key={ed}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    hapticTap();
                    onPatchDraft?.((curr) => ({ ...curr, editionType: ed }));
                  }}
                  className="native-touch-target native-footnote min-h-[44px] rounded-[10px] px-2.5 font-medium"
                  style={{
                    backgroundColor: isSelected
                      ? 'var(--native-accent)'
                      : 'var(--native-surface-fill)',
                    color: isSelected
                      ? 'var(--native-accent-contrast)'
                      : 'var(--native-text-secondary)',
                  }}
                >
                  {ed}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5" data-testid="quick-sheet-game-completion">
          <p className="native-caption font-medium" style={{ color: 'var(--native-text-secondary)' }}>
            Tipo de conclusão
          </p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_GAME_COMPLETION_OPTIONS.map((opt) => {
              const active = draftItem.completionType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    hapticTap();
                    onPatchDraft?.((curr) => ({
                      ...curr,
                      completionType: curr.completionType === opt.value ? '' : opt.value,
                    }));
                  }}
                  className="native-touch-target native-footnote min-h-[44px] rounded-[10px] px-2.5 font-medium"
                  style={{
                    backgroundColor: active
                      ? 'var(--native-accent)'
                      : 'var(--native-surface-fill)',
                    color: active
                      ? 'var(--native-accent-contrast)'
                      : 'var(--native-text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {askGamePlatform && (
        <label className="block pt-0.5">
          <span
            className="native-caption mb-1 block font-medium"
            style={{ color: 'var(--native-text-secondary)' }}
          >
            Origem / Loja (opcional)
          </span>
          <select
            value={draftItem.storeOrLauncher || ''}
            onChange={(e) =>
              onPatchDraft?.((curr) => ({ ...curr, storeOrLauncher: e.target.value }))
            }
            className="min-h-[44px] w-full rounded-[12px] px-3 text-sm focus:outline-none"
            style={{
              backgroundColor: 'var(--native-surface-canvas)',
              color: 'var(--native-text-primary)',
              border: 'var(--native-divider-width) solid var(--native-separator)',
            }}
          >
            <option value="">Não informar</option>
            {GAME_STORES_LAUNCHERS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export function registerDefaultQuickFields() {
  return registerQuickField('games', {
    id: GAMES_QUICK_FIELD_ID,
    order: 10,
    visibleIf: (status) => status === 'playing' || status === 'completed',
    render: (ctx) => (
      <GamesQuickFields
        key={GAMES_QUICK_FIELD_ID}
        draftItem={ctx.draftItem}
        onPatchDraft={ctx.onPatchDraft}
        otherPlatformOpen={ctx.otherPlatformOpen}
        setOtherPlatformOpen={ctx.setOtherPlatformOpen}
        customPlatformText={ctx.customPlatformText}
        setCustomPlatformText={ctx.setCustomPlatformText}
        askGamePlatform={ctx.askGamePlatform}
      />
    ),
  });
}

// Auto-registro dos chips rapidos de Games como prova do registro extensivel
registerDefaultQuickFields();
