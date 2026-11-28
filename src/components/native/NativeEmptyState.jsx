import { hapticTap } from '../../lib/haptics.js';

export function NativeEmptyState({
  icon: Icon = null,
  title,
  description = '',
  actionLabel = '',
  onAction = null,
  children = null,
  className = '',
}) {
  return (
    <div
      data-native-empty-state="true"
      className={`native-ui mx-auto flex max-w-sm flex-col items-center px-4 py-8 text-center ${className}`}
    >
      {Icon && (
        <span
          aria-hidden="true"
          className="mb-3 flex h-11 w-11 items-center justify-center rounded-[12px]"
          style={{
            backgroundColor: 'var(--native-surface-fill)',
            color: 'var(--native-text-secondary)',
          }}
        >
          <Icon className="h-5 w-5" strokeWidth={1.5} />
        </span>
      )}

      {title && (
        <h3
          className="native-headline"
          style={{
            fontFamily: 'var(--native-font-sans)',
            color: 'var(--native-text-primary)',
          }}
        >
          {title}
        </h3>
      )}

      {description && (
        <p
          className="native-subhead mt-1.5"
          style={{ color: 'var(--native-text-secondary)' }}
        >
          {description}
        </p>
      )}

      {actionLabel && typeof onAction === 'function' && (
        <button
          type="button"
          onClick={() => {
            hapticTap();
            onAction();
          }}
          className="native-touch-target native-callout mt-4 inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-5 font-semibold transition-opacity active:opacity-80"
          style={{
            backgroundColor: 'var(--native-accent)',
            color: 'var(--native-accent-contrast)',
            borderRadius: 'var(--native-radius-md)',
          }}
        >
          {actionLabel}
        </button>
      )}

      {children && <div className="mt-4 w-full">{children}</div>}
    </div>
  );
}
