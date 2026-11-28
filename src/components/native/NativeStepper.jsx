import { Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { hapticTap } from '../../lib/haptics.js';
import {
  clampStepperValue,
  computeHoldRepeatTiming,
  parseStepperTypedInput,
  stepStepperValue,
} from './nativeHelpers.js';

export function NativeStepper({
  value = 0,
  min = 0,
  max = 9999,
  step = 1,
  largeStep = null,
  onChange,
  label = 'Contador',
  unit = '',
  formatValue = null,
  allowDirectInput = true,
  disabled = false,
  className = '',
}) {
  const safeVal = clampStepperValue(value, { min, max, step });
  const canDecrement = !disabled && safeVal > min;
  const canIncrement = !disabled && safeVal < max;
  const isDecimal = String(step).includes('.');
  const resolvedLargeStep =
    Number.isFinite(Number(largeStep)) && Number(largeStep) > step
      ? Number(largeStep)
      : null;

  const [isEditing, setIsEditing] = useState(false);
  const [typedDraft, setTypedDraft] = useState(String(safeVal));
  const inputRef = useRef(null);
  const latestValRef = useRef(safeVal);
  latestValRef.current = safeVal;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const holdTimerRef = useRef(null);
  const holdActiveRef = useRef(false);
  const holdDidRepeatRef = useRef(false);

  const stopHoldRepeat = () => {
    holdActiveRef.current = false;
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  useEffect(() => () => stopHoldRepeat(), []);

  useEffect(() => {
    if (!isEditing) return undefined;
    const t = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 10);
    return () => clearTimeout(t);
  }, [isEditing]);

  const commitValue = (nextVal) => {
    if (disabled || nextVal === latestValRef.current) return;
    latestValRef.current = nextVal;
    hapticTap();
    onChangeRef.current?.(nextVal);
  };

  const applyDelta = (direction, customStep = step) => {
    const nextVal = stepStepperValue(latestValRef.current, direction, {
      min,
      max,
      step: customStep,
    });
    if (nextVal !== latestValRef.current) {
      commitValue(nextVal);
      return true;
    }
    return false;
  };

  const handleDecrement = () => {
    if (!canDecrement) return;
    applyDelta(-1, step);
  };

  const handleIncrement = () => {
    if (!canIncrement) return;
    applyDelta(1, step);
  };

  const startHoldRepeat = (direction) => {
    if (disabled) return;
    stopHoldRepeat();
    holdActiveRef.current = true;
    holdDidRepeatRef.current = false;

    const scheduleTick = (tickIndex) => {
      const { delayMs, deltaStep } = computeHoldRepeatTiming(tickIndex, {
        step,
        largeStep: resolvedLargeStep,
      });
      holdTimerRef.current = setTimeout(() => {
        if (!holdActiveRef.current) return;
        holdDidRepeatRef.current = true;
        const changed = applyDelta(direction, deltaStep);
        if (changed) {
          scheduleTick(tickIndex + 1);
        } else {
          stopHoldRepeat();
        }
      }, delayMs);
    };

    scheduleTick(0);
  };

  const openDirectInput = () => {
    if (disabled || !allowDirectInput) return;
    stopHoldRepeat();
    hapticTap();
    setTypedDraft(String(safeVal));
    setIsEditing(true);
  };

  const commitTypedInput = () => {
    const parsed = parseStepperTypedInput(typedDraft, { min, max, step });
    setIsEditing(false);
    if (parsed !== null && parsed !== safeVal) {
      commitValue(parsed);
    }
  };

  const cancelTypedInput = () => {
    setIsEditing(false);
    setTypedDraft(String(safeVal));
  };

  const handleSpinKeyDown = (e) => {
    if (disabled) return;
    const big = e.shiftKey && resolvedLargeStep ? resolvedLargeStep : step;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      applyDelta(1, big);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      applyDelta(-1, big);
    } else if (e.key === 'PageUp' && resolvedLargeStep) {
      e.preventDefault();
      applyDelta(1, resolvedLargeStep);
    } else if (e.key === 'PageDown' && resolvedLargeStep) {
      e.preventDefault();
      applyDelta(-1, resolvedLargeStep);
    } else if (e.key === 'Home') {
      e.preventDefault();
      commitValue(clampStepperValue(min, { min, max, step }));
    } else if (e.key === 'End') {
      e.preventDefault();
      commitValue(clampStepperValue(max, { min, max, step }));
    } else if ((e.key === 'Enter' || e.key === ' ') && allowDirectInput) {
      e.preventDefault();
      openDirectInput();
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
      data-large-step={resolvedLargeStep ? String(resolvedLargeStep) : undefined}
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
        onClick={() => {
          if (holdDidRepeatRef.current) {
            holdDidRepeatRef.current = false;
            return;
          }
          handleDecrement();
        }}
        onPointerDown={(e) => {
          if (e.button === 0 && canDecrement) startHoldRepeat(-1);
        }}
        onPointerUp={stopHoldRepeat}
        onPointerCancel={stopHoldRepeat}
        onPointerLeave={stopHoldRepeat}
        disabled={!canDecrement}
        aria-label={`Diminuir ${label}`}
        className="native-touch-target flex min-h-[44px] min-w-[44px] select-none items-center justify-center transition-opacity active:opacity-70 disabled:opacity-35"
        style={{ color: 'var(--native-text-primary)' }}
      >
        <Minus className="h-4 w-4" strokeWidth={1.5} />
      </button>

      {isEditing ? (
        <input
          ref={inputRef}
          type="text"
          inputMode={isDecimal ? 'decimal' : 'numeric'}
          aria-label={`Digitar ${label}`}
          data-native-stepper-input="true"
          value={typedDraft}
          onChange={(e) => setTypedDraft(e.target.value)}
          onBlur={commitTypedInput}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitTypedInput();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              cancelTypedInput();
            }
          }}
          className="native-headline native-tabular min-h-[44px] w-[76px] bg-transparent px-2 text-center focus:outline-none"
          style={{
            color: 'var(--native-text-primary)',
            borderLeft: 'var(--native-divider-width) solid var(--native-separator)',
            borderRight: 'var(--native-divider-width) solid var(--native-separator)',
          }}
        />
      ) : (
        <button
          type="button"
          role="spinbutton"
          tabIndex={disabled ? -1 : 0}
          aria-label={
            allowDirectInput
              ? `${label}: ${displayText}. Toque para digitar`
              : label
          }
          aria-valuenow={safeVal}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuetext={displayText}
          data-native-stepper-value="true"
          onClick={openDirectInput}
          onKeyDown={handleSpinKeyDown}
          disabled={disabled}
          title={allowDirectInput ? 'Toque para digitar o valor' : undefined}
          className="native-touch-target native-headline native-tabular flex min-h-[44px] min-w-[58px] items-center justify-center px-2 text-center select-none"
          style={{
            color: 'var(--native-text-primary)',
            borderLeft: 'var(--native-divider-width) solid var(--native-separator)',
            borderRight: 'var(--native-divider-width) solid var(--native-separator)',
          }}
        >
          {displayText}
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          if (holdDidRepeatRef.current) {
            holdDidRepeatRef.current = false;
            return;
          }
          handleIncrement();
        }}
        onPointerDown={(e) => {
          if (e.button === 0 && canIncrement) startHoldRepeat(1);
        }}
        onPointerUp={stopHoldRepeat}
        onPointerCancel={stopHoldRepeat}
        onPointerLeave={stopHoldRepeat}
        disabled={!canIncrement}
        aria-label={`Aumentar ${label}`}
        className="native-touch-target flex min-h-[44px] min-w-[44px] select-none items-center justify-center transition-opacity active:opacity-70 disabled:opacity-35"
        style={{ color: 'var(--native-accent)' }}
      >
        <Plus className="h-4 w-4" strokeWidth={1.5} />
      </button>
    </div>
  );
}
