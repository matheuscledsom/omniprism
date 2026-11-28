import { Check, Pencil, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { hapticSuccess, hapticTap, hapticWarning } from '../../lib/haptics.js';
import {
  resolveSwipeActionOutcome,
  shouldReduceNativeMotion,
} from './nativeHelpers.js';

export function NativeSwipeActions({
  children,
  itemLabel = 'item',
  onComplete = null,
  onEdit = null,
  onDelete = null,
  onUndoDelete = null,
  showInlineAccessibleActions = false,
  reducedMotion = null,
  className = '',
}) {
  const [offsetX, setOffsetX] = useState(0);
  const [revealedSide, setRevealedSide] = useState('none');
  const [pendingUndo, setPendingUndo] = useState(false);
  const startXRef = useRef(null);
  const isReduced = shouldReduceNativeMotion(reducedMotion);

  const hasLeading = typeof onComplete === 'function';
  const hasTrailing = typeof onEdit === 'function' || typeof onDelete === 'function';
  const trailingWidth =
    (typeof onEdit === 'function' ? 76 : 0) + (typeof onDelete === 'function' ? 76 : 0);

  const closeSwipe = () => {
    setOffsetX(0);
    setRevealedSide('none');
  };

  const handleTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    startXRef.current = e.touches[0].clientX;
  };

  const handleTouchMove = (e) => {
    if (startXRef.current === null || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startXRef.current;
    if (dx > 0 && hasLeading) {
      setOffsetX(Math.min(dx, 92));
    } else if (dx < 0 && hasTrailing) {
      setOffsetX(Math.max(dx, -Math.max(84, trailingWidth)));
    }
  };

  const handleTouchEnd = () => {
    if (startXRef.current === null) return;
    const outcome = resolveSwipeActionOutcome(offsetX, 56);
    startXRef.current = null;

    if (outcome === 'leading' && hasLeading) {
      setOffsetX(80);
      setRevealedSide('leading');
      hapticTap();
      return;
    }
    if (outcome === 'trailing' && hasTrailing) {
      setOffsetX(-Math.max(76, trailingWidth));
      setRevealedSide('trailing');
      hapticTap();
      return;
    }
    closeSwipe();
  };

  const handleComplete = () => {
    hapticSuccess();
    closeSwipe();
    onComplete?.();
  };

  const handleEdit = () => {
    hapticTap();
    closeSwipe();
    onEdit?.();
  };

  const handleDelete = () => {
    hapticWarning();
    closeSwipe();
    if (typeof onUndoDelete === 'function') {
      setPendingUndo(true);
    }
    onDelete?.();
  };

  const handleUndo = () => {
    hapticTap();
    setPendingUndo(false);
    onUndoDelete?.();
  };

  if (pendingUndo && typeof onUndoDelete === 'function') {
    return (
      <div
        role="status"
        aria-live="polite"
        data-native-swipe-undo="true"
        className={`native-ui flex min-h-[52px] items-center justify-between gap-3 px-4 py-2 ${className}`}
        style={{
          backgroundColor: 'var(--native-surface-elevated)',
          borderRadius: 'var(--native-radius-md)',
          border: 'var(--native-divider-width) solid var(--native-separator)',
        }}
      >
        <span className="native-subhead truncate" style={{ color: 'var(--native-text-secondary)' }}>
          {itemLabel} removido
        </span>
        <button
          type="button"
          onClick={handleUndo}
          className="native-touch-target native-subhead inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] px-3 font-semibold"
          style={{ color: 'var(--native-accent)' }}
        >
          Desfazer
        </button>
      </div>
    );
  }

  return (
    <div
      data-native-swipe-actions="true"
      data-revealed={revealedSide}
      data-reduced-motion={isReduced ? 'true' : 'false'}
      className={`native-ui relative overflow-hidden ${className}`}
      style={{ borderRadius: 'var(--native-radius-md)' }}
    >
      {/* Acao esquerda: Concluir */}
      {hasLeading && (
        <div
          aria-hidden={revealedSide !== 'leading'}
          className="absolute inset-y-0 left-0 flex items-stretch"
        >
          <button
            type="button"
            onClick={handleComplete}
            tabIndex={revealedSide === 'leading' ? 0 : -1}
            aria-label={`Concluir ${itemLabel}`}
            className="native-touch-target native-footnote flex min-h-[44px] min-w-[76px] flex-col items-center justify-center gap-0.5 px-3 font-semibold"
            style={{
              backgroundColor: 'var(--native-success)',
              color: 'var(--native-success-contrast)',
            }}
          >
            <Check className="h-4 w-4" strokeWidth={1.75} />
            <span>Concluir</span>
          </button>
        </div>
      )}

      {/* Acoes direita: Editar e Excluir */}
      {hasTrailing && (
        <div
          aria-hidden={revealedSide !== 'trailing'}
          className="absolute inset-y-0 right-0 flex items-stretch"
        >
          {typeof onEdit === 'function' && (
            <button
              type="button"
              onClick={handleEdit}
              tabIndex={revealedSide === 'trailing' ? 0 : -1}
              aria-label={`Editar ${itemLabel}`}
              className="native-touch-target native-footnote flex min-h-[44px] min-w-[76px] flex-col items-center justify-center gap-0.5 px-3 font-semibold"
              style={{
                backgroundColor: 'var(--native-accent)',
                color: 'var(--native-accent-contrast)',
              }}
            >
              <Pencil className="h-4 w-4" strokeWidth={1.75} />
              <span>Editar</span>
            </button>
          )}
          {typeof onDelete === 'function' && (
            <button
              type="button"
              onClick={handleDelete}
              tabIndex={revealedSide === 'trailing' ? 0 : -1}
              aria-label={`Excluir ${itemLabel}`}
              className="native-touch-target native-footnote flex min-h-[44px] min-w-[76px] flex-col items-center justify-center gap-0.5 px-3 font-semibold"
              style={{
                backgroundColor: 'var(--native-danger)',
                color: 'var(--native-danger-contrast)',
              }}
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.75} />
              <span>Excluir</span>
            </button>
          )}
        </div>
      )}

      {/* Conteudo deslizavel */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="relative z-10 flex items-center justify-between"
        style={{
          backgroundColor: 'var(--native-surface-grouped)',
          transform: offsetX !== 0 ? `translateX(${offsetX}px)` : undefined,
          transition: isReduced
            ? 'none'
            : 'transform var(--native-dur-normal) var(--native-ease-spring)',
        }}
      >
        <div className="min-w-0 flex-1">{children}</div>

        {/* Fallback acessivel por teclado / desktop sem exigir gesto de arraste */}
        {showInlineAccessibleActions && (
          <div className="flex shrink-0 items-center gap-1 pr-2">
            {hasLeading && (
              <button
                type="button"
                onClick={handleComplete}
                aria-label={`Concluir ${itemLabel}`}
                className="native-touch-target flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px]"
                style={{ color: 'var(--native-success)' }}
              >
                <Check className="h-4 w-4" strokeWidth={1.5} />
              </button>
            )}
            {typeof onEdit === 'function' && (
              <button
                type="button"
                onClick={handleEdit}
                aria-label={`Editar ${itemLabel}`}
                className="native-touch-target flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px]"
                style={{ color: 'var(--native-accent)' }}
              >
                <Pencil className="h-4 w-4" strokeWidth={1.5} />
              </button>
            )}
            {typeof onDelete === 'function' && (
              <button
                type="button"
                onClick={handleDelete}
                aria-label={`Excluir ${itemLabel}`}
                className="native-touch-target flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px]"
                style={{ color: 'var(--native-danger)' }}
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.5} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
