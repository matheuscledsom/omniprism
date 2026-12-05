import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Pin,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { hapticSuccess, hapticTap } from '../lib/haptics';
import {
  MAX_PROFILE_PINS,
  PROFILE_PIN_CATALOG,
  normalizeProfilePins,
  reorderProfilePins,
  resolveProfilePinData,
  toggleProfilePin,
} from '../lib/profilePins';
import { NativeSheet } from './native/NativeSheet';

export function ProfilePinsSheet({
  isOpen,
  onClose,
  selectedPinIds = [],
  items = [],
  activeDomain = 'cinema',
  onSavePins,
}) {
  const [draftPins, setDraftPins] = useState(() => normalizeProfilePins(selectedPinIds));
  const [feedbackError, setFeedbackError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setDraftPins(normalizeProfilePins(selectedPinIds));
    setFeedbackError('');
  }, [isOpen, selectedPinIds]);

  const catalogPreviews = useMemo(
    () =>
      PROFILE_PIN_CATALOG.map((def) =>
        resolveProfilePinData(def.id, items, { activeDomain })
      ).filter(Boolean),
    [items, activeDomain]
  );

  const previewById = useMemo(
    () => new Map(catalogPreviews.map((p) => [p.id, p])),
    [catalogPreviews]
  );

  const handleToggle = (pinId) => {
    const res = toggleProfilePin(draftPins, pinId);
    if (!res.ok) {
      setFeedbackError(res.error || `Máximo de ${MAX_PROFILE_PINS} pins.`);
      return;
    }
    hapticTap();
    setFeedbackError('');
    setDraftPins(res.pins);
  };

  const handleMove = (idx, dir) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= draftPins.length) return;
    hapticTap();
    setDraftPins((prev) => reorderProfilePins(prev, idx, nextIdx));
  };

  const handleSave = () => {
    hapticSuccess();
    onSavePins?.(normalizeProfilePins(draftPins));
    onClose?.();
  };

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Tops fixados"
      cancelLabel="Cancelar"
      saveLabel="Salvar"
      onSave={handleSave}
      ariaLabel="Escolher e reordenar Tops fixados no Perfil"
    >
      <div className="space-y-4" data-testid="profile-pins-sheet">
        <p className="text-xs leading-relaxed text-muted">
          Fixe até {MAX_PROFILE_PINS} Tops no início da grade de Publicações. Ao tocar, cada Top abre em contagem regressiva até o 1º lugar.
        </p>

        {feedbackError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[10px] border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{feedbackError}</span>
          </div>
        )}

        {/* Ordem atual dos pins selecionados */}
        {draftPins.length > 0 && (
          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-subtle">
              Ordem na grade ({draftPins.length}/{MAX_PROFILE_PINS})
            </span>
            <div className="divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-card">
              {draftPins.map((pinId, idx) => {
                const info = previewById.get(pinId);
                if (!info) return null;
                return (
                  <div
                    key={pinId}
                    className="flex min-h-[52px] items-center justify-between gap-2 px-3 py-1.5"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="w-5 text-xs font-semibold tabular-nums text-accent">
                        #{idx + 1}
                      </span>
                      <span className="truncate text-xs font-semibold text-ink">
                        {info.title}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMove(idx, -1)}
                        aria-label={`Subir ${info.title}`}
                        className="flex h-11 w-11 items-center justify-center rounded-[8px] text-muted hover:bg-elevated hover:text-ink disabled:opacity-30"
                      >
                        <ArrowUp className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === draftPins.length - 1}
                        onClick={() => handleMove(idx, 1)}
                        aria-label={`Descer ${info.title}`}
                        className="flex h-11 w-11 items-center justify-center rounded-[8px] text-muted hover:bg-elevated hover:text-ink disabled:opacity-30"
                      >
                        <ArrowDown className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggle(pinId)}
                        aria-label={`Desafixar ${info.title}`}
                        className="flex h-11 w-11 items-center justify-center rounded-[8px] text-muted hover:bg-elevated hover:text-rose-400"
                      >
                        <X className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Catálogo de Tops disponíveis */}
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-subtle">
            Disponíveis
          </span>
          <div className="divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-card">
            {catalogPreviews.map((pin) => {
              const isPinned = draftPins.includes(pin.id);
              const atLimit = !isPinned && draftPins.length >= MAX_PROFILE_PINS;
              return (
                <button
                  key={pin.id}
                  type="button"
                  onClick={() => handleToggle(pin.id)}
                  aria-pressed={isPinned}
                  className={`flex min-h-[52px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors ${
                    isPinned ? 'bg-accent/10' : 'hover:bg-elevated/60'
                  } ${atLimit ? 'opacity-65' : ''}`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ink">
                      {pin.title}
                    </p>
                    <p className="truncate text-[11px] tabular-nums text-subtle">
                      {pin.count > 0
                        ? `${pin.count} ${pin.count === 1 ? 'obra' : 'obras'} · #1 ${pin.coverWork?.title || ''}`
                        : pin.kind === 'favorites'
                          ? 'Sem favoritos fixados ainda'
                          : 'Sem obras avaliadas neste mundo'}
                    </p>
                  </div>

                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
                      isPinned
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-line bg-app text-muted'
                    }`}
                  >
                    {isPinned ? (
                      <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                    ) : (
                      <Pin className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </NativeSheet>
  );
}
