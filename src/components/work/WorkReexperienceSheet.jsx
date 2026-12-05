import { useEffect, useState } from 'react';
import {
  buildAddReexperiencePatch,
  buildCurrentFormatSnapshot,
  getReexperienceVocab,
} from '../../lib/akashicFields.js';
import { hapticSuccess, hapticTap } from '../../lib/haptics.js';
import { getTodayLocalISO } from '../../utils/backlogHelpers.js';
import { StarRatingPicker } from '../StarRatingPicker';
import { NativeSheet } from '../native/NativeSheet';

/**
 * Folha nativa sob demanda para registrar uma nova re-experiencia (Rewatch / Releitura / Rejogada / Revisita).
 */
export function WorkReexperienceSheet({
  isOpen,
  onClose,
  item,
  workDomain = 'cinema',
  onUpdateItem,
  showToast,
}) {
  const vocab = getReexperienceVocab(workDomain);
  const [date, setDate] = useState(() => getTodayLocalISO());
  const [rating, setRating] = useState(null);
  const [note, setNote] = useState('');
  const [formatSnapshot, setFormatSnapshot] = useState('');

  useEffect(() => {
    if (!isOpen || !item) return;
    setDate(getTodayLocalISO());
    setRating(null);
    setNote('');
    setFormatSnapshot(buildCurrentFormatSnapshot(item));
  }, [isOpen, item]);

  if (!item) return null;

  const handleSave = () => {
    const built = buildAddReexperiencePatch(item, {
      date: date || getTodayLocalISO(),
      rating,
      note,
      formatSnapshot,
    });
    if (!built) {
      onClose?.();
      return;
    }
    hapticSuccess();
    onUpdateItem?.(item.id, built.patch);
    showToast?.({
      message: `${vocab.verbPast} registrada em "${item.title}".`,
      type: 'success',
      duration: 7000,
      action: {
        label: 'Desfazer',
        onClick: () => {
          hapticTap();
          onUpdateItem?.(item.id, built.undoSnapshot);
        },
      },
    });
    onClose?.();
  };

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title={vocab.ctaLabel}
      cancelLabel="Cancelar"
      saveLabel="Registrar"
      onSave={handleSave}
      ariaLabel={`Registrar nova experiência de ${item.title}`}
    >
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-muted">
          Salve data, nova nota e impressões desta revisita sem sobrescrever sua avaliação original.
        </p>

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">Data</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Data da nova experiência"
            className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
          />
        </label>

        <div className="space-y-1.5 rounded-[12px] border border-line bg-app p-3">
          <span className="block text-[11px] font-medium text-muted">
            Nota desta visita (opcional · meia estrela)
          </span>
          <StarRatingPicker
            domain={workDomain}
            rating={rating}
            ratingSource={rating !== null ? 'manual' : null}
            compact
            showClear
            onChange={(patch) => {
              setRating(patch?.rating ?? null);
            }}
          />
        </div>

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">
            Formato / contexto desta visita (opcional)
          </span>
          <input
            type="text"
            value={formatSnapshot}
            onChange={(e) => setFormatSnapshot(e.target.value.slice(0, 140))}
            placeholder="Ex.: Blu-ray · Director's Cut, E-book, Hardware Original..."
            className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
          />
        </label>

        <label className="block">
          <span className="mb-1 flex items-center justify-between text-[11px] font-medium text-muted">
            <span>Nota curta / impressão (opcional)</span>
            <span className="tabular-nums text-subtle">{note.length}/400</span>
          </span>
          <textarea
            rows={3}
            maxLength={400}
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 400))}
            placeholder="O que mudou nessa experiência em relação à primeira vez?"
            className="w-full resize-none rounded-[12px] border border-line bg-app px-3 py-2.5 text-xs leading-relaxed text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
          />
        </label>
      </div>
    </NativeSheet>
  );
}
