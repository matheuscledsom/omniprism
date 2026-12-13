import { useEffect, useState } from 'react';
import {
  computeLargeTitleProgress,
  shouldReduceNativeMotion,
} from './nativeHelpers.js';

export function NativeLargeTitleHeader({
  title,
  subtitle = '',
  leading = null,
  trailing = null,
  editorial = false,
  sticky = true,
  hideLargeTitle = false,
  collapseDistance = 56,
  scrollContainerRef = null,
  forceCollapsed = null,
  reducedMotion = null,
  className = '',
  children = null,
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const isReduced = shouldReduceNativeMotion(reducedMotion);

  useEffect(() => {
    if (typeof forceCollapsed === 'boolean') return undefined;
    const target = scrollContainerRef?.current || (typeof window !== 'undefined' ? window : null);
    if (!target) return undefined;

    const readScroll = () => {
      if (scrollContainerRef?.current) {
        setScrollTop(scrollContainerRef.current.scrollTop || 0);
      } else if (typeof window !== 'undefined') {
        setScrollTop(window.scrollY || document.documentElement?.scrollTop || 0);
      }
    };

    readScroll();
    target.addEventListener('scroll', readScroll, { passive: true });
    return () => target.removeEventListener('scroll', readScroll);
  }, [scrollContainerRef, forceCollapsed]);

  const metrics =
    typeof forceCollapsed === 'boolean'
      ? {
          collapsed: forceCollapsed,
          largeOpacity: forceCollapsed ? 0 : 1,
          compactOpacity: forceCollapsed ? 1 : 0,
          progress: forceCollapsed ? 1 : 0,
        }
      : computeLargeTitleProgress(scrollTop, collapseDistance);

  const transitionStyle = isReduced
    ? undefined
    : {
        transition:
          'opacity var(--native-dur-fast) var(--native-ease-standard), transform var(--native-dur-normal) var(--native-ease-spring)',
      };

  return (
    <header
      data-native-header="large-title"
      data-collapsed={metrics.collapsed ? 'true' : 'false'}
      data-hide-large-title={hideLargeTitle ? 'true' : 'false'}
      data-reduced-motion={isReduced ? 'true' : 'false'}
      className={`native-ui native-chrome-header ${
        sticky ? 'sticky top-0 z-30' : 'relative'
      } ${className}`}
      style={{
        paddingTop: 'max(var(--native-space-2), var(--native-safe-top))',
        borderBottom: metrics.collapsed
          ? 'var(--native-divider-width) solid var(--native-separator)'
          : 'var(--native-divider-width) solid transparent',
      }}
    >
      {/* Barra superior compacta (sempre presente para leading/trailing e titulo encolhido) */}
      <div
        className="mx-auto flex min-h-[44px] max-w-5xl items-center justify-between gap-2 px-4"
        style={{
          paddingLeft: 'max(var(--native-space-4), var(--native-safe-left))',
          paddingRight: 'max(var(--native-space-4), var(--native-safe-right))',
        }}
      >
        <div className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-start">
          {leading}
        </div>

        <div
          aria-hidden={!metrics.collapsed}
          className="min-w-0 flex-1 text-center"
          style={{
            opacity: isReduced ? (metrics.collapsed ? 1 : 0) : metrics.compactOpacity,
            transform: isReduced
              ? 'none'
              : `translateY(${metrics.collapsed ? '0px' : '4px'})`,
            ...transitionStyle,
          }}
        >
          <span
            className={`block truncate native-headline ${
              editorial ? 'native-work-title' : ''
            }`}
            style={{ color: 'var(--native-text-primary)' }}
          >
            {title}
          </span>
        </div>

        <div className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end gap-1">
          {trailing}
        </div>
      </div>

      {/* Titulo grande que encolhe ao rolar (suprimido quando a tela exibe cabecalho editorial proprio) */}
      {!hideLargeTitle && !metrics.collapsed && (
        <div
          className="mx-auto max-w-5xl px-4 pb-3 pt-1"
          style={{
            paddingLeft: 'max(var(--native-space-4), var(--native-safe-left))',
            paddingRight: 'max(var(--native-space-4), var(--native-safe-right))',
            opacity: isReduced ? 1 : metrics.largeOpacity,
            transform: isReduced
              ? 'none'
              : `translateY(${-Math.round(metrics.progress * 8)}px)`,
            ...transitionStyle,
          }}
        >
          <h1
            className={`native-large-title truncate ${
              editorial ? 'native-work-title' : ''
            }`}
            style={{ color: 'var(--native-text-primary)' }}
          >
            {title}
          </h1>
          {subtitle && (
            <p
              className="mt-0.5 truncate native-footnote"
              style={{ color: 'var(--native-text-secondary)' }}
            >
              {subtitle}
            </p>
          )}
        </div>
      )}

      {children && (
        <div
          className="mx-auto max-w-5xl px-4 pb-2.5"
          style={{
            paddingLeft: 'max(var(--native-space-4), var(--native-safe-left))',
            paddingRight: 'max(var(--native-space-4), var(--native-safe-right))',
          }}
        >
          {children}
        </div>
      )}
    </header>
  );
}
