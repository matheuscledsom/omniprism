/**
 * Gravador de sessões de leitura do leitor (OmniPrism v2.7.4 — Fase 5B).
 *
 * Regras:
 * - Salva periodicamente a cada ~15 s, em `visibilitychange` (hidden), `pagehide` e ao fechar.
 * - Ignora qualquer sessão com duração ativa menor que 20 segundos (`MIN_SESSION_DURATION_SECONDS`).
 * - Atualiza o mesmo registro de sessão (`id` estável) para não duplicar entradas na mesma leitura.
 */

import { createUuid } from '../services/codiceDatabase.js';

export const MIN_SESSION_DURATION_SECONDS = 20;
export const SESSION_AUTOSAVE_INTERVAL_MS = 15_000;

export function createReadingSessionTracker({
  bookId,
  persistSession,
  nowFn = () => Date.now(),
  minDurationSeconds = MIN_SESSION_DURATION_SECONDS,
} = {}) {
  const sessionId = createUuid();
  const startedMs = nowFn();
  const startedAt = new Date(startedMs).toISOString();

  let activeSinceMs = startedMs;
  let accumulatedActiveMs = 0;
  let pagesRead = 0;
  let wordsRead = 0;
  let stopped = false;
  let savedCount = 0;

  function getActiveDurationMs() {
    if (activeSinceMs !== null) {
      return accumulatedActiveMs + Math.max(0, nowFn() - activeSinceMs);
    }
    return accumulatedActiveMs;
  }

  function getActiveDurationSeconds() {
    return getActiveDurationMs() / 1000;
  }

  function pause() {
    if (activeSinceMs !== null) {
      accumulatedActiveMs += Math.max(0, nowFn() - activeSinceMs);
      activeSinceMs = null;
    }
  }

  function resume() {
    if (stopped) return;
    if (activeSinceMs === null) {
      activeSinceMs = nowFn();
    }
  }

  function recordProgress({ deltaPages = 0, deltaWords = 0 } = {}) {
    if (Number.isFinite(Number(deltaPages)) && Number(deltaPages) > 0) {
      pagesRead += Number(deltaPages);
    }
    if (Number.isFinite(Number(deltaWords)) && Number(deltaWords) > 0) {
      wordsRead += Math.round(Number(deltaWords));
    }
  }

  async function flush({ forceClose = false } = {}) {
    if (!bookId || typeof persistSession !== 'function') {
      return { saved: false, ignoredTooShort: false, durationSeconds: getActiveDurationSeconds() };
    }

    if (forceClose) {
      pause();
      stopped = true;
    }

    const durationSeconds = getActiveDurationSeconds();
    if (durationSeconds < minDurationSeconds) {
      return {
        saved: false,
        ignoredTooShort: true,
        durationSeconds,
      };
    }

    const endedAt = new Date(nowFn()).toISOString();
    const record = {
      id: sessionId,
      bookId: String(bookId),
      startedAt,
      endedAt,
      pagesRead: Math.round(pagesRead * 10) / 10,
      wordsRead: Math.max(0, Math.round(wordsRead)),
    };

    const res = await persistSession(record);
    if (res?.ok !== false) {
      savedCount += 1;
    }
    return {
      saved: res?.ok !== false,
      ignoredTooShort: false,
      durationSeconds,
      record,
      savedCount,
    };
  }

  return {
    id: sessionId,
    startedAt,
    pause,
    resume,
    recordProgress,
    getActiveDurationSeconds,
    flush,
  };
}
