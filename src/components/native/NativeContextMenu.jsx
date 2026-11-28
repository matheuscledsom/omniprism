import { MoreHorizontal } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { hapticTap } from '../../lib/haptics.js';
import {
  resolveMenuKeyboardIndex,
  shouldReduceNativeMotion,
} from './nativeHelpers.js';

export const CONTEXT_MENU_LONG_PRESS_MS = 450;

export function NativeContextMenu({
  items = [],
  triggerLabel = 'Mais ações',
  showTriggerButton = true,
  initialOpen = false,
  reducedMotion = null,
  className = '',
  children,
}) {
  const [isOpen, setIsOpen] = useState(Boolean(initialOpen));
  const [focusIdx, setFocusIdx] = useState(0);
  const menuId = useId();
  const containerRef = useRef(null);
  const itemRefs = useRef([]);
  const pressTimerRef = useRef(null);
  const isReduced = shouldReduceNativeMotion(reducedMotion);

  const safeItems = Array.isArray(items) ? items : [];

  const openMenu = () => {
    hapticTap();
    setIsOpen(true);
    setFocusIdx(0);
  };

  const closeMenu = () => {
    setIsOpen(false);
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        closeMenu();
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeMenu();
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    const t = setTimeout(() => {
      itemRefs.current[0]?.focus();
    }, 10);

    return () => {
      clearTimeout(t);
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
    };
  }, []);

  const clearLongPress = () => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handleTouchStart = () => {
    clearLongPress();
    pressTimerRef.current = setTimeout(() => {
      openMenu();
    }, CONTEXT_MENU_LONG_PRESS_MS);
  };

  const handleContextMenu = (e) => {
    e.preventDefault();
    openMenu();
  };

  const handleMenuKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
      return;
    }
    const next = resolveMenuKeyboardIndex(focusIdx, e.key, safeItems.length);
    if (next !== focusIdx && next >= 0) {
      e.preventDefault();
      setFocusIdx(next);
      itemRefs.current[next]?.focus();
    }
  };

  return (
    <div
      ref={containerRef}
      data-native-context-menu="true"
      data-open={isOpen ? 'true' : 'false'}
      data-reduced-motion={isReduced ? 'true' : 'false'}
      onTouchStart={handleTouchStart}
      onTouchEnd={clearLongPress}
      onTouchMove={clearLongPress}
      onTouchCancel={clearLongPress}
      onContextMenu={handleContextMenu}
      className={`native-ui relative ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">{children}</div>
        {showTriggerButton && (
          <button
            type="button"
            aria-label={triggerLabel}
            aria-haspopup="menu"
            aria-expanded={isOpen}
            aria-controls={isOpen ? menuId : undefined}
            onClick={() => (isOpen ? closeMenu() : openMenu())}
            className="native-touch-target flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[12px]"
            style={{ color: 'var(--native-text-secondary)' }}
          >
            <MoreHorizontal className="h-5 w-5" strokeWidth={1.5} />
          </button>
        )}
      </div>

      {isOpen && (
        <div
          id={menuId}
          role="menu"
          aria-label={triggerLabel}
          onKeyDown={handleMenuKeyDown}
          className="absolute right-0 top-full z-40 mt-1.5 min-w-[220px] overflow-hidden py-1"
          style={{
            backgroundColor: 'var(--native-surface-elevated)',
            borderRadius: 'var(--native-radius-lg)',
            border: 'var(--native-divider-width) solid var(--native-separator)',
            boxShadow: 'var(--native-shadow-popover)',
          }}
        >
          {safeItems.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div key={item.id || item.label || idx}>
                {idx > 0 && <div aria-hidden="true" className="native-divider" />}
                <button
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="menuitem"
                  disabled={Boolean(item.disabled)}
                  onClick={() => {
                    if (item.disabled) return;
                    hapticTap();
                    closeMenu();
                    item.onSelect?.();
                  }}
                  className="native-touch-target native-callout flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2 text-left transition-opacity active:opacity-75 disabled:opacity-40"
                  style={{
                    color: item.destructive
                      ? 'var(--native-danger)'
                      : 'var(--native-text-primary)',
                  }}
                >
                  <span className="truncate">{item.label}</span>
                  {Icon && (
                    <Icon
                      className="h-4 w-4 shrink-0"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
