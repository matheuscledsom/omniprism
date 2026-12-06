import { Clock, Gamepad2 } from 'lucide-react';
import { useState } from 'react';
import { hapticSuccess, hapticTap } from '../../lib/haptics';
import {
  GAME_ACTIVE_PLATFORMS,
  appendGamePlaySession,
} from '../../lib/worldExperienceHelpers';
import { getTodayLocalISO } from '../../utils/backlogHelpers';
import { NativeSheet } from '../native/NativeSheet';
import { NativeStepper } from '../native/NativeStepper';

const QUICK_DURATION_PRESETS = Object.freeze([
  { minutes: 30, label: '+30 min' },
  { minutes: 60, label: '+1h' },
  { minutes: 120, label: '+2h' },
]);

export function GameSessionSheet({
  isOpen = false,
  onClose,
  item,
  onUpdateItem,
  showToast,
}) {
  const [minutes, setMinutes] = useState(60);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(() => getTodayLocalISO());
  const [platform, setPlatform] = useState(() => item?.gamePlatform || item?.platform || '');

  if (!isOpen || !item) return null;

  const handleSave = () => {
    const result = appendGamePlaySession(item, {
      minutes,
      note,
      date,
      platform: platform || item.gamePlatform || item.platform || '',
    });
    if (!result) return;
    onUpdateItem?.(item.id, result.patch);
    hapticSuccess();
    showToast?.({
      message: result.toastMessage,
      type: 'success',
      duration: 6000,
      action: {
        label: 'Desfazer',
        onClick: () => onUpdateItem?.(item.id, result.undoSnapshot),
      },
    });
    setNote('');
    onClose?.();
  };

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Registrar sessão de jogatina"
      cancelLabel="Cancelar"
      saveLabel="Salvar sessão"
      onSave={handleSave}
      ariaLabel={`Registrar sessão de jogatina em ${item.title}`}
    >
      <div className="space-y-4" data-testid="game-session-sheet">
        <div className="flex items-center gap-2 text-xs text-muted">
          <Gamepad2 className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.6} />
          <span className="truncate font-medium text-ink">{item.title}</span>
          <span className="ml-auto shrink-0 tabular-nums">
            {Number(item.hoursPlayed || 0)}h atuais
          </span>
        </div>

        {/* Atalhos rápidos + duração livre */}
        <div className="space-y-2.5">
          <span className="block text-xs font-medium text-muted">Duração da sessão</span>
          <div className="grid grid-cols-3 gap-2">
            {QUICK_DURATION_PRESETS.map((preset) => {
              const active = minutes === preset.minutes;
              return (
                <button
                  key={preset.minutes}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setMinutes(preset.minutes);
                  }}
                  className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-semibold tabular-nums transition-colors ${
                    active
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line bg-card text-ink hover:border-muted'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-card px-3.5 py-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              <Clock className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
              <span>Tempo livre</span>
            </span>
            <NativeStepper
              label="Minutos jogados na sessão"
              value={minutes}
              min={5}
              max={720}
              step={15}
              largeStep={60}
              formatValue={(v) =>
                v >= 60
                  ? `${Math.floor(v / 60)}h${v % 60 > 0 ? ` ${v % 60}m` : ''}`
                  : `${v} min`
              }
              onChange={(val) => setMinutes(val)}
            />
          </div>
        </div>

        {/* Nota curta opcional */}
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">
            Nota curta da sessão (opcional)
          </span>
          <textarea
            rows={2}
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex.: Derrotei o chefe da área norte, liberei a nova área..."
            data-testid="game-session-note-input"
            className="w-full resize-none rounded-[10px] border border-line bg-app px-3 py-2.5 text-xs leading-relaxed text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
          />
        </label>

        {/* Data + Plataforma */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Data</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value || getTodayLocalISO())}
              className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Plataforma</span>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
            >
              <option value="">Padrão da obra ({item.gamePlatform || item.platform || 'A definir'})</option>
              {GAME_ACTIVE_PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </NativeSheet>
  );
}

export default GameSessionSheet;
