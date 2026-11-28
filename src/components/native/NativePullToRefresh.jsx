import { RefreshCw } from 'lucide-react';
import { useRef, useState } from 'react';
import { hapticSuccess } from '../../lib/haptics.js';
import {
  computePullRefreshState,
  shouldReduceNativeMotion,
} from './nativeHelpers.js';

export function NativePullToRefresh({
  onRefresh,
  isRefreshing = false,
  threshold = 64,
  showManualButton = false,
  reducedMotion = null,
  className = '',
  children,
}) {
  const [pullDistance, setPullDistance] = useState(0);
  const [internalRefreshing, setInternalRefreshing] = useState(false);
  const startYRef = useRef(null);
  const containerRef = useRef(null);
  const isReduced = shouldReduceNativeMotion(reducedMotion);

  const busy = Boolean(isRefreshing || internalRefreshing);
  const pullState = computePullRefreshState(pullDistance, threshold);

  const triggerRefresh = async () => {
    if (busy || typeof onRefresh !== 'function') return;
    hapticSuccess();
    setInternalRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setInternalRefreshing(false);
      setPullDistance(0);
    }
  };

  const handleTouchStart = (e) => {
    if (busy || e.touches.length !== 1) return;
    const scrollTop = containerRef.current?.scrollTop ?? (typeof window !== 'undefined' ? window.scrollY : 0);
    if (scrollTop <= 0) {
      startYRef.current = e.touches[0].clientY;
    }
  };

  const handleTouchMove = (e) => {
    if (startYRef.current === null || busy || e.touches.length !== 1) return;
    const delta = e.touches[0].clientY - startYRef.current;
    if (delta > 0) {
      // Resistencia suave elastica
      setPullDistance(Math.min(delta * 0.55, threshold * 1.4));
    } else {
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    if (startYRef.current === null) return;
    startYRef.current = null;
    if (pullState.phase === 'ready') {
      triggerRefresh();
    } else {
      setPullDistance(0);
    }
  };

  const statusText = busy
    ? 'Atualizando...'
    : pullState.phase === 'ready'
      ? 'Solte para atualizar'
      : pullState.phase === 'pulling'
        ? 'Puxe para atualizar'
        : '';

  return (
    <div
      ref={containerRef}
      data-native-pull-refresh="true"
      data-phase={busy ? 'refreshing' : pullState.phase}
      data-reduced-motion={isReduced ? 'true' : 'false'}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className={`native-ui relative ${className}`}
    >
      {(statusText || showManualButton) && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-center gap-2 py-2"
          style={{ color: 'var(--native-text-secondary)' }}
        >
          {statusText && (
            <span className="native-footnote inline-flex items-center gap-2">
              <RefreshCw
                aria-hidden="true"
                className={`h-4 w-4 ${busy && !isReduced ? 'animate-spin' : ''}`}
                strokeWidth={1.5}
              />
              <span>{statusText}</span>
            </span>
          )}
          {showManualButton && !busy && (
            <button
              type="button"
              onClick={triggerRefresh}
              aria-label="Atualizar conteúdo"
              className="native-touch-target native-footnote inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-[12px] px-3 font-medium"
              style={{
                backgroundColor: 'var(--native-surface-fill)',
                color: 'var(--native-accent)',
              }}
            >
              <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
              <span>Atualizar</span>
            </button>
          )}
        </div>
      )}

      <div
        style={{
          transform:
            !isReduced && pullDistance > 0 && !busy
              ? `translateY(${Math.round(pullDistance * 0.45)}px)`
              : undefined,
          transition: isReduced
            ? 'none'
            : 'transform var(--native-dur-normal) var(--native-ease-spring)',
        }}
      >
        {children}
      </div>
    </div>
  );
}
