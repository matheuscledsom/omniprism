/**
 * Gravador de sessões de leitura ativa do leitor (OmniPrism v2.8.0 — Fase 2).
 *
 * Regras:
 * - Constantes centralizadas em `src/lib/readingTime.js` (mín. 10 s, idle 180 s / 3 min, coalescência < 2 min).
 * - Salva periodicamente a cada ~15 s, em `visibilitychange` (hidden), `blur`, `pagehide` e ao fechar.
 * - Pausa automaticamente em segundo plano, perda de foco (`blur`) e após 180 s (3 min) sem interação.
 * - Persiste `activeMs`, `localDate` (fuso LOCAL `YYYY-MM-DD`), `startPosition`, `endPosition`,
 *   `pagesRead` e `wordsRead`.
 * - Divide automaticamente sessões que cruzam a meia-noite local em registros por dia.
 * - Descarta qualquer sessão com tempo ativo menor que 10 s (`MIN_SESSION_DURATION_SECONDS`).
 */

import { createUuid } from '../services/codiceDatabase.js';
import {
  formatLocalDateISO,
  MIN_SESSION_DURATION_SECONDS,
  normalizeSessionPosition,
  SESSION_AUTOSAVE_INTERVAL_MS,
  SESSION_COALESCE_GAP_MS,
  SESSION_IDLE_TIMEOUT_MS,
  splitSessionAtLocalMidnight,
} from './readingTime.js';

export {
  MIN_SESSION_DURATION_SECONDS,
  SESSION_AUTOSAVE_INTERVAL_MS,
  SESSION_COALESCE_GAP_MS,
  SESSION_IDLE_TIMEOUT_MS,
};

export function createReadingSessionTracker({
  bookId,
  persistSession,
  nowFn = () => Date.now(),
  minDurationSeconds = MIN_SESSION_DURATION_SECONDS,
  idleTimeoutMs = SESSION_IDLE_TIMEOUT_MS,
  initialPosition = null,
  enabled = true,
} = {}) {
  const sessionId = createUuid();
  const startedMs = nowFn();
  const startedAt = new Date(startedMs).toISOString();
  const safeIdleMs = Math.max(5_000, Math.round(Number(idleTimeoutMs) || SESSION_IDLE_TIMEOUT_MS));

  let activeSinceMs = enabled ? startedMs : null;
  let lastInteractionMs = startedMs;
  let accumulatedActiveMs = 0;
  let idlePaused = false;
  let manualPaused = !enabled;
  let pagesRead = 0;
  let wordsRead = 0;
  let startPosition = normalizeSessionPosition(initialPosition);
  let endPosition = normalizeSessionPosition(initialPosition);
  let stopped = false;
  let savedCount = 0;

  function settleActiveWindowUpTo(nowMs) {
    if (activeSinceMs === null) return;
    const effectiveEndMs = Math.min(nowMs, lastInteractionMs + safeIdleMs);
    if (effectiveEndMs > activeSinceMs) {
      accumulatedActiveMs += effectiveEndMs - activeSinceMs;
    }
    if (nowMs >= lastInteractionMs + safeIdleMs) {
      activeSinceMs = null;
      idlePaused = true;
    } else {
      activeSinceMs = nowMs;
    }
  }

  function getActiveDurationMs() {
    if (!enabled) return 0;
    const nowMs = nowFn();
    if (activeSinceMs !== null) {
      const effectiveEndMs = Math.min(nowMs, lastInteractionMs + safeIdleMs);
      return accumulatedActiveMs + Math.max(0, effectiveEndMs - activeSinceMs);
    }
    return accumulatedActiveMs;
  }

  function getActiveDurationSeconds() {
    return getActiveDurationMs() / 1000;
  }

  function pause() {
    const nowMs = nowFn();
    if (activeSinceMs !== null) {
      const effectiveEndMs = Math.min(nowMs, lastInteractionMs + safeIdleMs);
      if (effectiveEndMs > activeSinceMs) {
        accumulatedActiveMs += effectiveEndMs - activeSinceMs;
      }
      activeSinceMs = null;
    }
    manualPaused = true;
    idlePaused = false;
  }

  function resume() {
    if (stopped || !enabled) return;
    const nowMs = nowFn();
    manualPaused = false;
    idlePaused = false;
    lastInteractionMs = nowMs;
    if (activeSinceMs === null) {
      activeSinceMs = nowMs;
    }
  }

  function checkIdle() {
    if (!enabled || stopped || activeSinceMs === null) return idlePaused;
    const nowMs = nowFn();
    if (nowMs >= lastInteractionMs + safeIdleMs) {
      settleActiveWindowUpTo(nowMs);
      return true;
    }
    return false;
  }

  function recordInteraction({ position = null } = {}) {
    if (!enabled || stopped) return;
    const nowMs = nowFn();
    const normPos = normalizeSessionPosition(position);
    if (normPos) {
      if (!startPosition) startPosition = normPos;
      endPosition = normPos;
    }

    if (activeSinceMs !== null) {
      // Congela tempo até o limite de ociosidade antes de atualizar última interação
      settleActiveWindowUpTo(nowMs);
    }

    lastInteractionMs = nowMs;

    if (!manualPaused && activeSinceMs === null) {
      // Retoma automaticamente após pausa por ociosidade
      idlePaused = false;
      activeSinceMs = nowMs;
    }
  }

  function recordProgress({ deltaPages = 0, deltaWords = 0, position = null } = {}) {
    if (!enabled || stopped) return;
    recordInteraction({ position });
    if (Number.isFinite(Number(deltaPages)) && Number(deltaPages) > 0) {
      pagesRead += Number(deltaPages);
    }
    if (Number.isFinite(Number(deltaWords)) && Number(deltaWords) > 0) {
      wordsRead += Math.round(Number(deltaWords));
    }
  }

  async function flush({ forceClose = false } = {}) {
    if (!enabled) {
      if (forceClose) stopped = true;
      return {
        saved: false,
        ignoredTooShort: false,
        disabled: true,
        durationSeconds: 0,
        activeMs: 0,
      };
    }

    if (!bookId || typeof persistSession !== 'function') {
      return {
        saved: false,
        ignoredTooShort: false,
        durationSeconds: getActiveDurationSeconds(),
        activeMs: Math.round(getActiveDurationMs()),
      };
    }

    const nowMs = nowFn();
    if (forceClose) {
      pause();
      stopped = true;
    } else if (activeSinceMs !== null) {
      settleActiveWindowUpTo(nowMs);
    }

    const activeMs = Math.round(getActiveDurationMs());
    const durationSeconds = activeMs / 1000;
    if (durationSeconds < minDurationSeconds) {
      return {
        saved: false,
        ignoredTooShort: true,
        durationSeconds,
        activeMs,
      };
    }

    const effectiveEndedMs = Math.max(startedMs, Math.min(nowMs, lastInteractionMs + safeIdleMs));
    const baseRecord = {
      id: sessionId,
      bookId: String(bookId),
      startedAt,
      endedAt: new Date(effectiveEndedMs).toISOString(),
      localDate: formatLocalDateISO(startedMs),
      activeMs,
      startPosition,
      endPosition,
      pagesRead: Math.round(pagesRead * 10) / 10,
      wordsRead: Math.max(0, Math.round(wordsRead)),
    };

    const rawSegments = splitSessionAtLocalMidnight(baseRecord);
    const nonEmptySegments = rawSegments.filter((seg) => Number(seg.activeMs || 0) >= 1000);
    const recordsToPersist = nonEmptySegments.length > 0 ? nonEmptySegments : [baseRecord];

    let allOk = true;
    const savedRecords = [];
    for (const seg of recordsToPersist) {
      const res = await persistSession(seg);
      if (res?.ok === false) {
        allOk = false;
      } else {
        savedRecords.push(res?.session || seg);
      }
    }

    if (allOk && savedRecords.length > 0) {
      savedCount += 1;
    }

    return {
      saved: allOk && savedRecords.length > 0,
      ignoredTooShort: false,
      durationSeconds,
      activeMs,
      record: savedRecords[0] || baseRecord,
      records: savedRecords,
      savedCount,
    };
  }

  return {
    id: sessionId,
    startedAt,
    isIdlePaused: () => idlePaused,
    pause,
    resume,
    checkIdle,
    recordInteraction,
    recordProgress,
    getActiveDurationMs,
    getActiveDurationSeconds,
    flush,
  };
}
