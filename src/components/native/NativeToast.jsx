import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useEffect } from 'react';
import { hapticTap } from '../../lib/haptics.js';
import { shouldReduceNativeMotion } from './nativeHelpers.js';

export function NativeToast({
  open = false,
  message = '',
  tone = 'info',
  undoLabel = 'Desfazer',
  onUndo = null,
  secondaryLabel = '',
  onSecondary = null,
  tertiaryLabel = '',
  onTertiary = null,
  onDismiss = null,
  durationMs = 4000,
  inline = false,
  reducedMotion = null,
  className = '',
}) {
  const isReduced = shouldReduceNativeMotion(reducedMotion);

  useEffect(() => {
    if (!open || !durationMs || durationMs <= 0 || typeof onDismiss !== 'function') {
      return undefined;
    }
    const timer = setTimeout(() => {
      onDismiss();
    }, durationMs);
    return () => clearTimeout(timer);
  }, [open, durationMs, onDismiss]);

  useEffect(() => {
    if (!open || typeof onDismiss !== 'function') return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onDismiss]);

  if (!open || !message) return null;

  const isError = tone === 'error' || tone === 'danger';
  const isSuccess = tone === 'success';
  const Icon = isError ? AlertCircle : isSuccess ? CheckCircle2 : Info;
  const iconColor = isError
    ? 'var(--native-danger)'
    : isSuccess
      ? 'var(--native-success)'
      : 'var(--native-accent)';

  const toastNode = (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      data-native-toast="true"
      data-tone={tone}
      data-reduced-motion={isReduced ? 'true' : 'false'}
      className={`native-ui flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 ${className}`}
      style={{
        backgroundColor: 'var(--native-surface-elevated)',
        color: 'var(--native-text-primary)',
        borderRadius: 'var(--native-radius-lg)',
        border: 'var(--native-divider-width) solid var(--native-separator)',
        boxShadow: 'var(--native-shadow-popover)',
      }}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Icon
          aria-hidden="true"
          className="h-4 w-4 shrink-0"
          style={{ color: iconColor }}
          strokeWidth={1.75}
        />
        <span className="native-subhead truncate font-medium">{message}</span>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {typeof onSecondary === 'function' && secondaryLabel && (
          <button
            type="button"
            data-testid="toast-secondary-action"
            onClick={() => {
              hapticTap();
              onSecondary();
              onDismiss?.();
            }}
            className="native-touch-target native-subhead inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] px-2.5 font-semibold"
            style={{
              backgroundColor: 'var(--native-surface-fill)',
              color: 'var(--native-text-primary)',
            }}
          >
            {secondaryLabel}
          </button>
        )}

        {typeof onTertiary === 'function' && tertiaryLabel && (
          <button
            type="button"
            data-testid="toast-tertiary-action"
            onClick={() => {
              hapticTap();
              onTertiary();
              onDismiss?.();
            }}
            className="native-touch-target native-subhead inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] px-2.5 font-semibold"
            style={{
              backgroundColor: 'var(--native-surface-fill)',
              color: 'var(--native-text-primary)',
            }}
          >
            {tertiaryLabel}
          </button>
        )}

        {typeof onUndo === 'function' && (
          <button
            type="button"
            data-testid="toast-primary-action"
            onClick={() => {
              hapticTap();
              onUndo();
              onDismiss?.();
            }}
            className="native-touch-target native-subhead inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] px-2.5 font-semibold"
            style={{ color: 'var(--native-accent)' }}
          >
            {undoLabel}
          </button>
        )}

        {typeof onDismiss === 'function' && (
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onDismiss();
            }}
            aria-label="Fechar aviso"
            className="native-touch-target flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px]"
            style={{ color: 'var(--native-text-secondary)' }}
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        )}
      </div>
    </div>
  );

  if (inline) {
    return toastNode;
  }

  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[70] mx-auto max-w-md px-4"
      style={{ bottom: 'calc(84px + var(--native-safe-bottom, 0px))' }}
    >
      <div className="pointer-events-auto">{toastNode}</div>
    </div>
  );
}
