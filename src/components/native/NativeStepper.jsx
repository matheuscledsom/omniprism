import { Minus, Plus } from 'lucide-react';
import { hapticTap } from '../../lib/haptics.js';
import {
  clampStepperValue,
  stepStepperValue,
} from './nativeHelpers.js';

export function NativeStepper({
  value = 0,
  min = 0,
  max = 9999,
  step = 1,
  onChange,
  label = 'Contador',
  unit = '',
  formatValue = null,
  disabled = false,
  className = '',
}) {
  const safeVal = clampStepperValue(value, { min, max, step });
  const canDecrement = !disabled && safeVal > min;
  const canIncrement = !disabled && safeVal < max;

  const commitValue = (nextVal) => {
    if (disabled || nextVal === safeVal) return;
    hapticTap();
    onChange?.(nextVal);
  };

  const handleDecrement = () => {
    if (!canDecrement) return;
    commitValue(stepStepperValue(safeVal, -1, { min, max, step }));
  };

  const handleIncrement = () => {
    if (!canIncrement) return;
    commitValue(stepStepperValue(safeVal, 1, { min, max, step }));
  };

  const handleSpinKeyDown = (e) => {
    if (disabled) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      handleIncrement();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      handleDecrement();
    } else if (e.key === 'Home') {
      e.preventDefault();
      commitValue(clampStepperValue(min, { min, max, step }));
    } else if (e.key === 'End') {
      e.preventDefault();
      commitValue(clampStepperValue(max, { min, max, step }));
    }
  };

  const displayText =
    typeof formatValue === 'function'
      ? formatValue(safeVal)
      : unit
        ? `${safeVal} ${unit}`
        : String(safeVal);

  return (
    <div
      role="group"
      aria-label={label}
      data-native-stepper="true"
      className={`native-ui inline-flex items-center overflow-hidden ${className}`}
      style={{
        backgroundColor: 'var(--native-surface-fill)',
        borderRadius: 'var(--native-radius-md)',
        border: 'var(--native-divider-width) solid var(--native-separator)',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <button
        type="button"
        onClick={handleDecrement}
        disabled={!canDecrement}
        aria-label={`Diminuir ${label}`}
        className="native-touch-target flex min-h-[44px] min-w-[44px] items-center justify-center transition-opacity active:opacity-70 disabled:opacity-35"
        style={{ color: 'var(--native-text-primary)' }}
      >
        <Minus className="h-4 w-4" strokeWidth={1.5} />
      </button>

      <div
        role="spinbutton"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuenow={safeVal}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={displayText}
        onKeyDown={handleSpinKeyDown}
        className="native-headline native-tabular flex min-h-[44px] min-w-[52px] items-center justify-center px-2 text-center select-none"
        style={{
          color: 'var(--native-text-primary)',
          borderLeft: 'var(--native-divider-width) solid var(--native-separator)',
          borderRight: 'var(--native-divider-width) solid var(--native-separator)',
        }}
      >
        {displayText}
      </div>

      <button
        type="button"
        onClick={handleIncrement}
        disabled={!canIncrement}
        aria-label={`Aumentar ${label}`}
        className="native-touch-target flex min-h-[44px] min-w-[44px] items-center justify-center transition-opacity active:opacity-70 disabled:opacity-35"
        style={{ color: 'var(--native-accent)' }}
      >
        <Plus className="h-4 w-4" strokeWidth={1.5} />
      </button>
    </div>
  );
}
