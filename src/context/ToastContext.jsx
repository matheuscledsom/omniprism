import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { NativeToast } from '../components/native/NativeToast';
import { hapticSuccess, hapticTap, hapticWarning } from '../lib/haptics';
import { playTactileSound } from '../utils/soundEffects';

const ToastContext = createContext({
  showToast: () => {},
});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timerId) => clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    ({
      message,
      type = 'success',
      sound = true,
      duration = 3200,
      action = null,
      secondaryAction = null,
      tertiaryAction = null,
    } = {}) => {
      if (!message) return;
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      if (type === 'error') {
        hapticWarning();
      } else if (type === 'success') {
        hapticSuccess();
      } else {
        hapticTap();
      }

      if (sound) {
        playTactileSound(
          type === 'error' ? 'error' : type === 'info' ? 'page' : 'success'
        );
      }

      setToasts((prev) => [
        ...prev.slice(-2),
        { id, message, type, action, secondaryAction, tertiaryAction },
      ]);

      if (duration > 0) {
        const timer = setTimeout(() => {
          dismissToast(id);
        }, duration);
        timersRef.current.set(id, timer);
      }
    },
    [dismissToast]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}

      {toasts.length > 0 && (
        <div
          aria-live="polite"
          data-unified-toast-stack="true"
          className="pointer-events-none fixed inset-x-0 z-[70] mx-auto flex max-w-md flex-col gap-2 px-4"
          style={{ bottom: 'calc(84px + var(--native-safe-bottom, 0px))' }}
        >
          {toasts.map((toast) => (
            <div key={toast.id} className="pointer-events-auto">
              <NativeToast
                open
                inline
                message={toast.message}
                tone={toast.type}
                undoLabel={toast.action?.label || 'Desfazer'}
                onUndo={toast.action?.onClick || null}
                secondaryLabel={toast.secondaryAction?.label || ''}
                onSecondary={toast.secondaryAction?.onClick || null}
                tertiaryLabel={toast.tertiaryAction?.label || ''}
                onTertiary={toast.tertiaryAction?.onClick || null}
                onDismiss={() => dismissToast(toast.id)}
                durationMs={0}
              />
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
