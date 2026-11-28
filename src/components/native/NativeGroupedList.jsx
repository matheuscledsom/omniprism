import { ChevronRight } from 'lucide-react';
import { Children, isValidElement } from 'react';
import { hapticTap } from '../../lib/haptics.js';

export function NativeGroupedList({
  header = '',
  footer = '',
  ariaLabel = '',
  className = '',
  children,
}) {
  const validChildren = Children.toArray(children).filter(Boolean);

  return (
    <section
      aria-label={ariaLabel || header || undefined}
      data-native-grouped-list="true"
      className={`native-ui ${className}`}
    >
      {header && (
        <h2
          className="native-footnote mb-2 px-4 font-semibold uppercase tracking-wider"
          style={{
            fontFamily: 'var(--native-font-sans)',
            color: 'var(--native-text-secondary)',
          }}
        >
          {header}
        </h2>
      )}

      <div
        role="list"
        className="overflow-hidden"
        style={{
          backgroundColor: 'var(--native-surface-grouped)',
          borderRadius: 'var(--native-radius-lg)',
          border: 'var(--native-divider-width) solid var(--native-separator)',
        }}
      >
        {validChildren.map((child, idx) => (
          <div key={child.key ?? idx} role="listitem" className="relative">
            {child}
            {idx < validChildren.length - 1 && (
              <div
                aria-hidden="true"
                className="native-divider ml-4"
              />
            )}
          </div>
        ))}
      </div>

      {footer && (
        <p
          className="native-footnote mt-2 px-4"
          style={{ color: 'var(--native-text-tertiary)' }}
        >
          {footer}
        </p>
      )}
    </section>
  );
}

export function NativeRow({
  icon: Icon = null,
  iconTone = 'accent',
  title,
  detail = '',
  accessory = null,
  action = null,
  onClick = null,
  showChevron = false,
  destructive = false,
  disabled = false,
  ariaLabel = '',
  className = '',
}) {
  const isInteractive = typeof onClick === 'function' && !disabled;

  const iconColor = destructive
    ? 'var(--native-danger)'
    : iconTone === 'muted'
      ? 'var(--native-text-secondary)'
      : 'var(--native-accent)';

  const content = (
    <>
      {Icon && (
        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]"
          style={{
            backgroundColor: destructive
              ? 'color-mix(in srgb, var(--native-danger) 14%, transparent)'
              : 'var(--native-surface-fill)',
            color: iconColor,
          }}
        >
          {isValidElement(Icon) ? Icon : <Icon className="h-4 w-4" strokeWidth={1.5} />}
        </span>
      )}

      <div className="min-w-0 flex-1 text-left">
        <div
          className="native-callout truncate font-medium"
          style={{
            color: destructive
              ? 'var(--native-danger)'
              : 'var(--native-text-primary)',
          }}
        >
          {title}
        </div>
        {detail && (
          <div
            className="native-footnote mt-0.5 truncate"
            style={{ color: 'var(--native-text-secondary)' }}
          >
            {detail}
          </div>
        )}
      </div>

      {accessory && (
        <div
          className="native-subhead native-tabular flex shrink-0 items-center gap-1.5"
          style={{ color: 'var(--native-text-secondary)' }}
        >
          {accessory}
        </div>
      )}

      {action && <div className="flex shrink-0 items-center">{action}</div>}

      {showChevron && (
        <ChevronRight
          aria-hidden="true"
          className="h-4 w-4 shrink-0"
          style={{ color: 'var(--native-text-tertiary)' }}
          strokeWidth={1.5}
        />
      )}
    </>
  );

  const rowStyle = {
    paddingTop: 'var(--native-row-py)',
    paddingBottom: 'var(--native-row-py)',
    opacity: disabled ? 0.5 : 1,
  };

  if (isInteractive) {
    return (
      <button
        type="button"
        onClick={(e) => {
          hapticTap();
          onClick(e);
        }}
        disabled={disabled}
        aria-label={ariaLabel || (typeof title === 'string' ? title : undefined)}
        data-native-row="interactive"
        className={`native-touch-target flex min-h-[44px] w-full items-center gap-3 px-4 transition-colors active:opacity-80 ${className}`}
        style={rowStyle}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      data-native-row="static"
      className={`flex min-h-[44px] w-full items-center gap-3 px-4 ${className}`}
      style={rowStyle}
    >
      {content}
    </div>
  );
}
