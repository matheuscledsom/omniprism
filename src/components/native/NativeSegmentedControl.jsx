import { useRef } from 'react';
import { hapticTap } from '../../lib/haptics.js';
import {
  resolveSegmentedNextIndex,
  shouldReduceNativeMotion,
} from './nativeHelpers.js';

function resolveSegmentValue(opt) {
  if (!opt || typeof opt !== 'object') return undefined;
  return opt.value !== undefined ? opt.value : opt.id;
}

export function NativeSegmentedControl({
  options = [],
  value,
  onChange,
  ariaLabel = 'Seletor de segmentos',
  reducedMotion = null,
  compact = false,
  className = '',
}) {
  const safeOptions = Array.isArray(options) ? options : [];
  const activeIndex = Math.max(
    0,
    safeOptions.findIndex((opt) => resolveSegmentValue(opt) === value)
  );
  const count = Math.max(1, safeOptions.length);
  const buttonRefs = useRef([]);
  const isReduced = shouldReduceNativeMotion(reducedMotion);

  const handleKeyDown = (e, idx) => {
    const nextIdx = resolveSegmentedNextIndex(idx, e.key, safeOptions.length);
    if (nextIdx !== idx && nextIdx >= 0) {
      e.preventDefault();
      buttonRefs.current[nextIdx]?.focus();
      const opt = safeOptions[nextIdx];
      if (opt && !opt.disabled) {
        hapticTap();
        onChange?.(resolveSegmentValue(opt));
      }
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-native-segmented="true"
      data-reduced-motion={isReduced ? 'true' : 'false'}
      className={`native-ui relative grid p-1 ${className}`}
      style={{
        gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
        backgroundColor: 'var(--native-surface-fill)',
        borderRadius: 'var(--native-radius-md)',
        border: 'var(--native-divider-width) solid var(--native-separator)',
      }}
    >
      {/* Indicador deslizante */}
      {safeOptions.length > 0 && (
        <span
          aria-hidden="true"
          data-native-segmented-indicator="true"
          className="pointer-events-none absolute bottom-1 top-1 left-1"
          style={{
            width: `calc((100% - 8px) / ${count})`,
            transform: `translateX(${activeIndex * 100}%)`,
            backgroundColor: 'var(--native-surface-elevated)',
            borderRadius: 'var(--native-radius-sm)',
            border: 'var(--native-divider-width) solid var(--native-separator)',
            transition: isReduced
              ? 'none'
              : 'transform var(--native-dur-normal) var(--native-ease-spring-snappy)',
          }}
        />
      )}

      {safeOptions.map((opt, idx) => {
        const optValue = resolveSegmentValue(opt);
        const isSelected = idx === activeIndex;
        return (
          <button
            key={String(optValue ?? idx)}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isSelected}
            tabIndex={isSelected ? 0 : -1}
            disabled={Boolean(opt.disabled)}
            onClick={() => {
              if (opt.disabled) return;
              hapticTap();
              onChange?.(optValue);
            }}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`native-touch-target relative z-10 flex min-h-[44px] min-w-[44px] items-center justify-center truncate rounded-[8px] font-medium ${
              compact ? 'px-1.5 text-xs' : 'native-subhead px-2'
            }`}
            style={{
              color: isSelected
                ? 'var(--native-text-primary)'
                : 'var(--native-text-secondary)',
              fontWeight: isSelected ? 600 : 400,
              opacity: opt.disabled ? 0.45 : 1,
              transition: isReduced
                ? 'none'
                : 'color var(--native-dur-fast) var(--native-ease-standard)',
            }}
          >
            <span className="truncate">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
