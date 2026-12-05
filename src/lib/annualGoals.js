/**
 * Metas anuais multi-domínio persistidas no campo `profile.annualGoal` já existente (v2.8.0 — Fase 3B).
 *
 * Compatibilidade total sem duplicar campos:
 * - Perfis antigos com `annualGoal` numérico (ex: 24, 36, 40) continuam válidos e preservados.
 * - Ao editar metas por mundo em Métricas → Metas, `profile.annualGoal` armazena
 *   `{ cinema, reading, games, music }` (inteiros 0..365).
 * - Backup v2, espelho de emergência e sync preservam ambos os formatos sem perda.
 */

import { OMNIPRISM_DOMAINS, inferDomainFromWork } from '../config/domainConfig.js';

export const ANNUAL_GOAL_MIN = 0;
export const ANNUAL_GOAL_MAX = 365;

export const DEFAULT_DOMAIN_ANNUAL_GOALS = Object.freeze({
  cinema: 24,
  reading: 12,
  games: 12,
  music: 12,
});

function clampGoalInt(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(ANNUAL_GOAL_MIN, Math.min(ANNUAL_GOAL_MAX, Math.round(num)));
}

/**
 * Normaliza o valor persistido em `profile.annualGoal` preservando:
 * - número inteiro >= 1 para perfis legados numéricos;
 * - objeto `{ cinema, reading, games, music }` para metas por mundo.
 */
export function normalizeAnnualGoalValue(raw, fallback = 24) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return {
      cinema: clampGoalInt(raw.cinema, DEFAULT_DOMAIN_ANNUAL_GOALS.cinema),
      reading: clampGoalInt(raw.reading, DEFAULT_DOMAIN_ANNUAL_GOALS.reading),
      games: clampGoalInt(raw.games, DEFAULT_DOMAIN_ANNUAL_GOALS.games),
      music: clampGoalInt(raw.music, DEFAULT_DOMAIN_ANNUAL_GOALS.music),
    };
  }
  const num = Number(raw);
  if (Number.isFinite(num) && num >= 1) {
    return Math.min(ANNUAL_GOAL_MAX * 4, Math.round(num));
  }
  return fallback;
}

/**
 * Resolve o mapa por domínio `{ cinema, reading, games, music }` a partir de `profile.annualGoal`
 * (aceitando tanto número legado quanto objeto por mundo).
 */
export function resolveAnnualGoalsByDomain(rawAnnualGoal) {
  if (rawAnnualGoal && typeof rawAnnualGoal === 'object' && !Array.isArray(rawAnnualGoal)) {
    return normalizeAnnualGoalValue(rawAnnualGoal);
  }
  const legacyNum = Number(rawAnnualGoal);
  const cinemaGoal =
    Number.isFinite(legacyNum) && legacyNum > 0
      ? clampGoalInt(legacyNum, DEFAULT_DOMAIN_ANNUAL_GOALS.cinema)
      : DEFAULT_DOMAIN_ANNUAL_GOALS.cinema;
  return {
    cinema: cinemaGoal,
    reading: DEFAULT_DOMAIN_ANNUAL_GOALS.reading,
    games: DEFAULT_DOMAIN_ANNUAL_GOALS.games,
    music: DEFAULT_DOMAIN_ANNUAL_GOALS.music,
  };
}

/**
 * Atualiza a meta de um único mundo retornando o novo valor estruturado para `profile.annualGoal`.
 */
export function updateDomainAnnualGoal(currentAnnualGoal, domainId, nextTarget) {
  const base = resolveAnnualGoalsByDomain(currentAnnualGoal);
  if (!(domainId in base)) return base;
  return {
    ...base,
    [domainId]: clampGoalInt(nextTarget, base[domainId]),
  };
}

function extractLocalCompletionYear(work) {
  const candidates = [
    work?.completedDate,
    work?.firstCompletedAt,
    work?.completedAt,
    work?.updatedAt,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const str = String(raw).trim();
    const isoDateMatch = str.match(/^(\d{4})-\d{2}-\d{2}/);
    if (isoDateMatch) return Number(isoDateMatch[1]);
    const ts = Date.parse(str);
    if (Number.isFinite(ts)) return new Date(ts).getFullYear();
  }
  return null;
}

/**
 * Calcula o progresso das metas anuais por mundo e consolidado para o ano local.
 */
export function computeAnnualGoalsProgress(
  items = [],
  rawAnnualGoal = null,
  year = new Date().getFullYear()
) {
  const targetYear = Number(year) || new Date().getFullYear();
  const targets = resolveAnnualGoalsByDomain(rawAnnualGoal);
  const completedByDomain = { cinema: 0, reading: 0, games: 0, music: 0 };

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.inBacklog === false || item.status !== 'completed') continue;
    const completedYear = extractLocalCompletionYear(item);
    if (completedYear !== targetYear) continue;
    const dom = inferDomainFromWork(item);
    if (dom in completedByDomain) {
      completedByDomain[dom] += 1;
    }
  }

  const domains = OMNIPRISM_DOMAINS.map((dom) => {
    const completed = completedByDomain[dom.id] || 0;
    const target = targets[dom.id] ?? 0;
    const pct = target > 0 ? Math.min(100, Math.round((completed / target) * 100)) : 0;
    return {
      domainId: dom.id,
      label: dom.tabLabel || dom.shortLabel,
      fullLabel: dom.label,
      completed,
      target,
      pct,
    };
  });

  const totalCompleted = domains.reduce((sum, d) => sum + d.completed, 0);
  const totalTarget = domains.reduce((sum, d) => sum + d.target, 0);
  const totalPct =
    totalTarget > 0 ? Math.min(100, Math.round((totalCompleted / totalTarget) * 100)) : 0;

  return {
    year: targetYear,
    domains,
    totalCompleted,
    totalTarget,
    totalPct,
  };
}
