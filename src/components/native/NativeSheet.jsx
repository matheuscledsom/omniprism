import { useEffect, useId, useRef, useState } from 'react';
import { hapticSuccess, hapticTap } from '../../lib/haptics.js';
import {
  acquireNativeSheetLock,
  releaseNativeSheetLock,
  shouldReduceNativeMotion,
} from './nativeHelpers.js';

export function NativeSheet({
  isOpen,
  onClose,
  title = '',
  cancelLabel = 'Cancelar',
  saveLabel = 'Salvar',
  onSave = null,
  saveDisabled = false,
  ariaLabel = '',
  reducedMotion = null,
  children,
}) {
  const sheetId = useId();
  const dialogRef = useRef(null);
  const previousFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const dragStartYRef = useRef(null);
  const dragStartTimeRef = useRef(0);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const isReduced = shouldReduceNativeMotion(reducedMotion);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Politica "nunca modal sobre modal" + bloqueio de scroll + focus trap + teclado virtual
  useEffect(() => {
    if (!isOpen) return undefined;

    acquireNativeSheetLock(sheetId, () => {
      onCloseRef.current?.();
    });

    previousFocusRef.current =
      typeof document !== 'undefined' ? document.activeElement : null;

    const body = typeof document !== 'undefined' ? document.body : null;
    const prevOverflow = body ? body.style.overflow : '';
    if (body) body.style.overflow = 'hidden';

    const focusTimer = setTimeout(() => {
      const firstFocusable = dialogRef.current?.querySelector(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (firstFocusable && typeof firstFocusable.focus === 'function') {
        firstFocusable.focus();
      } else {
        dialogRef.current?.focus();
      }
    }, 10);

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    const updateKeyboardInset = () => {
      if (typeof window === 'undefined' || !window.visualViewport) return;
      const vv = window.visualViewport;
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setKeyboardInset(inset > 80 ? inset : 0);
    };

    window.addEventListener('keydown', handleKeyDown);
    if (typeof window !== 'undefined' && window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateKeyboardInset);
      window.visualViewport.addEventListener('scroll', updateKeyboardInset);
      updateKeyboardInset();
    }

    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      if (typeof window !== 'undefined' && window.visualViewport) {
        window.visualViewport.removeEventListener('resize', updateKeyboardInset);
        window.visualViewport.removeEventListener('scroll', updateKeyboardInset);
      }
      if (body) body.style.overflow = prevOverflow;
      setDragOffsetY(0);
      setKeyboardInset(0);
      releaseNativeSheetLock(sheetId);
      if (
        previousFocusRef.current &&
        typeof previousFocusRef.current.focus === 'function'
      ) {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen, sheetId]);

  if (!isOpen) return null;

  const beginDrag = (clientY) => {
    dragStartYRef.current = clientY;
    dragStartTimeRef.current = Date.now();
  };

  const moveDrag = (clientY) => {
    if (dragStartYRef.current === null) return;
    const delta = clientY - dragStartYRef.current;
    if (delta > 0) {
      setDragOffsetY(Math.min(delta, 320));
    }
  };

  const endDrag = () => {
    if (dragStartYRef.current === null) return;
    const elapsed = Math.max(1, Date.now() - dragStartTimeRef.current);
    const velocity = dragOffsetY / elapsed;
    if (dragOffsetY > 96 || velocity > 0.45) {
      setDragOffsetY(0);
      dragStartYRef.current = null;
      hapticTap();
      onClose?.();
      return;
    }
    setDragOffsetY(0);
    dragStartYRef.current = null;
  };

  return (
    <div
      data-native-sheet-backdrop="true"
      data-reduced-motion={isReduced ? 'true' : 'false'}
      className={`fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4 ${
        isReduced ? '' : 'native-sheet-backdrop-enter'
      }`}
      onClick={() => onClose?.()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel || title || 'Folha de ações'}
        tabIndex={-1}
        data-native-sheet="true"
        data-reduced-motion={isReduced ? 'true' : 'false'}
        onClick={(e) => e.stopPropagation()}
        className={`native-ui flex max-h-[92dvh] w-full flex-col overflow-hidden sm:max-w-lg ${
          isReduced ? '' : 'native-sheet-panel-enter'
        }`}
        style={{
          backgroundColor: 'var(--native-surface-grouped)',
          color: 'var(--native-text-primary)',
          borderTopLeftRadius: 'var(--native-radius-xl)',
          borderTopRightRadius: 'var(--native-radius-xl)',
          borderBottomLeftRadius: '0px',
          borderBottomRightRadius: '0px',
          border: 'var(--native-divider-width) solid var(--native-separator)',
          boxShadow: 'var(--native-shadow-sheet)',
          transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined,
          paddingBottom: keyboardInset > 0 ? `${keyboardInset}px` : undefined,
          transition:
            dragOffsetY > 0 || isReduced
              ? 'none'
              : 'transform var(--native-dur-normal) var(--native-ease-spring)',
        }}
      >
        {/* Alca de arrastar para fechar + barra Cancelar / Titulo / Salvar */}
        <div
          onTouchStart={(e) => {
            if (e.touches.length === 1) beginDrag(e.touches[0].clientY);
          }}
          onTouchMove={(e) => {
            if (e.touches.length === 1) moveDrag(e.touches[0].clientY);
          }}
          onTouchEnd={endDrag}
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse' && e.button === 0) beginDrag(e.clientY);
          }}
          onPointerMove={(e) => {
            if (dragStartYRef.current !== null && e.pointerType === 'mouse') {
              moveDrag(e.clientY);
            }
          }}
          onPointerUp={endDrag}
          className="shrink-0 select-none px-3 pt-2 pb-2"
          style={{
            borderBottom: 'var(--native-divider-width) solid var(--native-separator)',
          }}
        >
          <div
            aria-hidden="true"
            data-native-sheet-handle="true"
            className="mx-auto mb-2 h-1.5 w-10 rounded-full"
            style={{ backgroundColor: 'var(--native-separator-opaque)' }}
          />

          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <div className="flex justify-start">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onClose?.();
                }}
                className="native-touch-target native-callout inline-flex min-h-[44px] min-w-[44px] items-center rounded-[10px] px-2 font-normal"
                style={{ color: 'var(--native-accent)' }}
              >
                {onSave ? cancelLabel : 'Fechar'}
              </button>
            </div>

            <h2
              className="native-headline max-w-[180px] truncate text-center sm:max-w-[260px]"
              style={{
                fontFamily: 'var(--native-font-sans)',
                color: 'var(--native-text-primary)',
              }}
            >
              {title}
            </h2>

            <div className="flex justify-end">
              {onSave ? (
                <button
                  type="button"
                  disabled={saveDisabled}
                  onClick={() => {
                    if (saveDisabled) return;
                    hapticSuccess();
                    onSave();
                  }}
                  className="native-touch-target native-callout inline-flex min-h-[44px] min-w-[44px] items-center justify-end rounded-[10px] px-2 font-semibold"
                  style={{
                    color: 'var(--native-accent)',
                    opacity: saveDisabled ? 0.45 : 1,
                  }}
                >
                  {saveLabel}
                </button>
              ) : (
                <span aria-hidden="true" className="min-w-[44px]" />
              )}
            </div>
          </div>
        </div>

        {/* Corpo com scroll contido e safe area inferior */}
        <div
          className="flex-1 overflow-y-auto overscroll-contain p-4 no-scrollbar"
          style={{
            paddingBottom:
              keyboardInset > 0
                ? 'var(--native-space-4)'
                : 'calc(var(--native-space-4) + var(--native-safe-bottom))',
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
