import { shouldReduceNativeMotion } from './nativeHelpers.js';

export function NativeSkeleton({
  variant = 'row',
  count = 3,
  aspect = '2/3',
  ariaLabel = 'Carregando conteúdo',
  reducedMotion = null,
  className = '',
}) {
  const safeCount = Math.max(1, Math.min(12, Number(count) || 1));
  const isReduced = shouldReduceNativeMotion(reducedMotion);
  const blockStyle = isReduced ? { animation: 'none', opacity: 0.65 } : undefined;

  if (variant === 'cover') {
    const aspectClass = aspect === '1/1' ? 'aspect-square' : 'aspect-[2/3]';
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={ariaLabel}
        data-native-skeleton="cover"
        data-reduced-motion={isReduced ? 'true' : 'false'}
        className={`grid grid-cols-3 gap-3 ${className}`}
      >
        {Array.from({ length: safeCount }).map((_, idx) => (
          <div key={idx} className="space-y-2">
            <div
              className={`native-skeleton-block w-full ${aspectClass}`}
              style={{ borderRadius: 'var(--native-radius-md)', ...blockStyle }}
            />
            <div
              className="native-skeleton-block h-3.5 w-4/5"
              style={{ borderRadius: 'var(--native-radius-sm)', ...blockStyle }}
            />
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'card') {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={ariaLabel}
        data-native-skeleton="card"
        data-reduced-motion={isReduced ? 'true' : 'false'}
        className={`space-y-3 ${className}`}
      >
        {Array.from({ length: safeCount }).map((_, idx) => (
          <div
            key={idx}
            className="space-y-2.5 p-4"
            style={{
              backgroundColor: 'var(--native-surface-grouped)',
              borderRadius: 'var(--native-radius-lg)',
              border: 'var(--native-divider-width) solid var(--native-separator)',
            }}
          >
            <div
              className="native-skeleton-block h-4 w-2/5"
              style={{ borderRadius: 'var(--native-radius-sm)', ...blockStyle }}
            />
            <div
              className="native-skeleton-block h-3.5 w-full"
              style={{ borderRadius: 'var(--native-radius-sm)', ...blockStyle }}
            />
            <div
              className="native-skeleton-block h-3.5 w-3/4"
              style={{ borderRadius: 'var(--native-radius-sm)', ...blockStyle }}
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={ariaLabel}
      data-native-skeleton={variant}
      data-reduced-motion={isReduced ? 'true' : 'false'}
      className={`overflow-hidden ${className}`}
      style={{
        backgroundColor: 'var(--native-surface-grouped)',
        borderRadius: 'var(--native-radius-lg)',
        border: 'var(--native-divider-width) solid var(--native-separator)',
      }}
    >
      {Array.from({ length: safeCount }).map((_, idx) => (
        <div key={idx}>
          {idx > 0 && <div aria-hidden="true" className="native-divider ml-4" />}
          <div className="flex min-h-[56px] items-center gap-3 px-4 py-3">
            <div
              className="native-skeleton-block h-8 w-8 shrink-0"
              style={{ borderRadius: 'var(--native-radius-sm)', ...blockStyle }}
            />
            <div className="min-w-0 flex-1 space-y-2">
              <div
                className="native-skeleton-block h-3.5 w-1/2"
                style={{ borderRadius: 'var(--native-radius-sm)', ...blockStyle }}
              />
              <div
                className="native-skeleton-block h-3 w-3/4"
                style={{ borderRadius: 'var(--native-radius-sm)', ...blockStyle }}
              />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
