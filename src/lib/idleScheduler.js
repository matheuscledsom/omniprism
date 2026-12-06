/**
 * Agendador leve de tarefas ociosas (OmniPrism v2.8.0 — Fase 6).
 * Usa `requestIdleCallback` quando disponível com fallback seguro para `setTimeout`,
 * evitando competir com o first paint sem perder execução garantida.
 */

export function scheduleIdleTask(
  fn,
  { timeout = 1200, fallbackDelayMs = 80, globalObj = null } = {}
) {
  if (typeof fn !== 'function') {
    return () => {};
  }

  const host = globalObj || (typeof window !== 'undefined' ? window : globalThis);
  let cancelled = false;

  if (host && typeof host.requestIdleCallback === 'function') {
    const idleId = host.requestIdleCallback(
      (deadline) => {
        if (!cancelled) fn(deadline);
      },
      { timeout: Math.max(50, Number(timeout) || 1200) }
    );
    return () => {
      cancelled = true;
      if (typeof host.cancelIdleCallback === 'function') {
        host.cancelIdleCallback(idleId);
      }
    };
  }

  const timerId = setTimeout(
    () => {
      if (!cancelled) fn({ didTimeout: true, timeRemaining: () => 0 });
    },
    Math.max(0, Number(fallbackDelayMs) || 80)
  );

  return () => {
    cancelled = true;
    clearTimeout(timerId);
  };
}
