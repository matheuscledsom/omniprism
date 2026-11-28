import { useRef } from 'react';
import { hapticTap } from '../../lib/haptics.js';
import {
  resolveSegmentedNextIndex,
  shouldReduceNativeMotion,
} from './nativeHelpers.js';

export const NATIVE_TABBAR_MAX_ITEMS = 5;

export function NativeTabBar({
  items = [],
  activeId,
  onSelect,
  ariaLabel = 'Navegação principal',
  fixed = true,
  reducedMotion = null,
  className = '',
}) {
  const safeItems = Array.isArray(items)
    ? items.slice(0, NATIVE_TABBAR_MAX_ITEMS)
    : [];
  const btnRefs = useRef([]);
  const isReduced = shouldReduceNativeMotion(reducedMotion);

  const handleKeyDown = (e, idx) => {
    const nextIdx = resolveSegmentedNextIndex(idx, e.key, safeItems.length);
    if (nextIdx !== idx && nextIdx >= 0) {
      e.preventDefault();
      btnRefs.current[nextIdx]?.focus();
      const target = safeItems[nextIdx];
      if (target) {
        hapticTap();
        onSelect?.(target.id);
      }
    }
  };

  return (
    <nav
      aria-label={ariaLabel}
      data-native-tabbar="true"
      data-reduced-motion={isReduced ? 'true' : 'false'}
      className={`native-ui native-chrome-tabbar ${
        fixed ? 'fixed bottom-0 left-0 right-0 z-40' : 'relative w-full'
      } ${className}`}
      style={{
        borderTop: 'var(--native-divider-width) solid var(--native-separator)',
        paddingBottom: fixed ? 'var(--native-safe-bottom)' : undefined,
      }}
    >
      <div
        className="mx-auto grid max-w-2xl items-center px-2 py-1"
        style={{
          gridTemplateColumns: `repeat(${Math.max(1, safeItems.length)}, minmax(0, 1fr))`,
          paddingLeft: 'max(var(--native-space-2), var(--native-safe-left))',
          paddingRight: 'max(var(--native-space-2), var(--native-safe-right))',
        }}
      >
        {safeItems.map((item, idx) => {
          const Icon = item.icon;
          const isActive = activeId === item.id;
          return (
            <button
              key={item.id}
              ref={(el) => {
                btnRefs.current[idx] = el;
              }}
              type="button"
              onClick={() => {
                hapticTap();
                onSelect?.(item.id);
              }}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              aria-label={item.ariaLabel || item.label}
              aria-current={isActive ? 'page' : undefined}
              className="native-touch-target relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 py-1.5"
              style={{
                color: isActive
                  ? 'var(--native-accent)'
                  : 'var(--native-text-secondary)',
                transition: isReduced
                  ? 'none'
                  : 'color var(--native-dur-fast) var(--native-ease-standard)',
              }}
            >
              <span className="relative inline-flex items-center justify-center">
                {Icon && <Icon className="h-5 w-5" strokeWidth={isActive ? 2 : 1.5} />}
                {item.badge != null && item.badge !== '' && Number(item.badge) !== 0 && (
                  <span
                    className="native-caption native-tabular absolute -right-2.5 -top-1.5 flex min-w-[16px] items-center justify-center rounded-full px-1 font-semibold leading-4"
                    style={{
                      backgroundColor: 'var(--native-accent)',
                      color: 'var(--native-accent-contrast)',
                    }}
                  >
                    {item.badge}
                  </span>
                )}
              </span>
              <span
                className="native-caption truncate font-medium"
                style={{
                  color: isActive
                    ? 'var(--native-accent)'
                    : 'var(--native-text-secondary)',
                }}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
