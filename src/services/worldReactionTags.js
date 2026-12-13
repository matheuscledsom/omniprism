/**
 * Catálogo curado de 10 Tags de Sentimento / Experiência por Mundo (OmniPrism v2.13.0).
 *
 * Exatamente 10 tags para cada um dos 4 mundos (4 positivas, 3 neutras/reflexivas e 3 negativas),
 * totalizando 40 tags. Máximo de 3 tags selecionadas por obra (`reactionTags: string[]`),
 * persistido no objeto da obra / backup v2 / sync progress_data JSONB (zero SQL novo).
 */

import { normalizeDomainId } from '../config/domainConfig.js';

export const MAX_REACTION_TAGS = 3;

export const REACTION_TONE_META = Object.freeze({
  positive: Object.freeze({
    id: 'positive',
    label: 'Positivas',
    canvasBg: 'rgba(16, 185, 129, 0.18)',
    canvasBorder: 'rgba(52, 211, 153, 0.42)',
    canvasText: 'rgba(236, 253, 245, 0.96)',
  }),
  neutral: Object.freeze({
    id: 'neutral',
    label: 'Neutras e reflexivas',
    canvasBg: 'rgba(148, 163, 184, 0.18)',
    canvasBorder: 'rgba(203, 213, 225, 0.34)',
    canvasText: 'rgba(241, 245, 249, 0.94)',
  }),
  negative: Object.freeze({
    id: 'negative',
    label: 'Negativas',
    canvasBg: 'rgba(244, 63, 94, 0.18)',
    canvasBorder: 'rgba(251, 113, 133, 0.42)',
    canvasText: 'rgba(255, 241, 242, 0.96)',
  }),
});

export const WORLD_REACTION_TAGS = Object.freeze({
  cinema: Object.freeze([
    Object.freeze({ id: 'cinema-obra-prima', label: 'Obra-prima', tone: 'positive' }),
    Object.freeze({ id: 'cinema-emocionante', label: 'Emocionante', tone: 'positive' }),
    Object.freeze({ id: 'cinema-tenso', label: 'Tenso do início ao fim', tone: 'positive' }),
    Object.freeze({ id: 'cinema-visual-impecavel', label: 'Visual impecável', tone: 'positive' }),
    Object.freeze({ id: 'cinema-reflexivo', label: 'Reflexivo', tone: 'neutral' }),
    Object.freeze({ id: 'cinema-ritmo-lento', label: 'Ritmo lento', tone: 'neutral' }),
    Object.freeze({ id: 'cinema-final-divisivo', label: 'Final divisivo', tone: 'neutral' }),
    Object.freeze({ id: 'cinema-cansativo', label: 'Cansativo', tone: 'negative' }),
    Object.freeze({ id: 'cinema-previsivel', label: 'Previsível', tone: 'negative' }),
    Object.freeze({ id: 'cinema-decepcionante', label: 'Decepcionante', tone: 'negative' }),
  ]),
  reading: Object.freeze([
    Object.freeze({ id: 'reading-imersivo', label: 'Imersivo', tone: 'positive' }),
    Object.freeze({ id: 'reading-transformador', label: 'Transformador', tone: 'positive' }),
    Object.freeze({ id: 'reading-escrita-brilhante', label: 'Escrita brilhante', tone: 'positive' }),
    Object.freeze({ id: 'reading-devorei-rapido', label: 'Devorei rápido', tone: 'positive' }),
    Object.freeze({ id: 'reading-denso', label: 'Denso', tone: 'neutral' }),
    Object.freeze({ id: 'reading-filosofico', label: 'Filosófico', tone: 'neutral' }),
    Object.freeze({ id: 'reading-agridoce', label: 'Agridoce', tone: 'neutral' }),
    Object.freeze({ id: 'reading-arrastado', label: 'Arrastado', tone: 'negative' }),
    Object.freeze({ id: 'reading-confuso', label: 'Confuso', tone: 'negative' }),
    Object.freeze({ id: 'reading-abandonei', label: 'Abandonei no meio', tone: 'negative' }),
  ]),
  games: Object.freeze([
    Object.freeze({ id: 'games-viciante', label: 'Viciante', tone: 'positive' }),
    Object.freeze({ id: 'games-gameplay-perfeito', label: 'Gameplay perfeito', tone: 'positive' }),
    Object.freeze({ id: 'games-historia-marcante', label: 'História marcante', tone: 'positive' }),
    Object.freeze({ id: 'games-atmosfera-unica', label: 'Atmosfera única', tone: 'positive' }),
    Object.freeze({ id: 'games-desafiador', label: 'Desafiador', tone: 'neutral' }),
    Object.freeze({ id: 'games-nostalgico', label: 'Nostálgico', tone: 'neutral' }),
    Object.freeze({ id: 'games-repetitivo-bom', label: 'Repetitivo mas bom', tone: 'neutral' }),
    Object.freeze({ id: 'games-frustrante', label: 'Frustrante', tone: 'negative' }),
    Object.freeze({ id: 'games-mal-otimizado', label: 'Mal otimizado', tone: 'negative' }),
    Object.freeze({ id: 'games-enjoativo', label: 'Enjoativo', tone: 'negative' }),
  ]),
  music: Object.freeze([
    Object.freeze({ id: 'music-arrepiante', label: 'Arrepiante', tone: 'positive' }),
    Object.freeze({ id: 'music-sem-pulos', label: 'Sem pulos', tone: 'positive' }),
    Object.freeze({ id: 'music-energia-pura', label: 'Energia pura', tone: 'positive' }),
    Object.freeze({ id: 'music-classico-eterno', label: 'Clássico eterno', tone: 'positive' }),
    Object.freeze({ id: 'music-melancolico', label: 'Melancólico', tone: 'neutral' }),
    Object.freeze({ id: 'music-experimental', label: 'Experimental', tone: 'neutral' }),
    Object.freeze({ id: 'music-dirigindo', label: 'Para ouvir dirigindo', tone: 'neutral' }),
    Object.freeze({ id: 'music-generico', label: 'Genérico', tone: 'negative' }),
    Object.freeze({ id: 'music-cansativo', label: 'Cansativo', tone: 'negative' }),
    Object.freeze({ id: 'music-esquecivel', label: 'Esquecível', tone: 'negative' }),
  ]),
});

function normalizeKey(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function getWorldReactionTags(domain = 'cinema') {
  const clean = normalizeDomainId(domain);
  return WORLD_REACTION_TAGS[clean] || WORLD_REACTION_TAGS.cinema;
}

export function getGroupedWorldReactionTags(domain = 'cinema') {
  const tags = getWorldReactionTags(domain);
  return [
    { tone: 'positive', label: REACTION_TONE_META.positive.label, tags: tags.filter((t) => t.tone === 'positive') },
    { tone: 'neutral', label: REACTION_TONE_META.neutral.label, tags: tags.filter((t) => t.tone === 'neutral') },
    { tone: 'negative', label: REACTION_TONE_META.negative.label, tags: tags.filter((t) => t.tone === 'negative') },
  ];
}

export function findReactionTag(domain = 'cinema', idOrLabel = '') {
  const key = normalizeKey(idOrLabel);
  if (!key) return null;
  const list = getWorldReactionTags(domain);
  for (const item of list) {
    if (normalizeKey(item.id) === key || normalizeKey(item.label) === key) {
      return item;
    }
  }
  return null;
}

/**
 * Normaliza lista de tags (IDs ou rótulos) para o mundo informado, sem duplicatas e limitada a 3.
 */
export function normalizeReactionTags(rawTags = [], domain = 'cinema', maxCount = MAX_REACTION_TAGS) {
  if (!Array.isArray(rawTags)) return [];
  const cap = Math.max(1, Math.min(MAX_REACTION_TAGS, Number(maxCount) || MAX_REACTION_TAGS));
  const out = [];
  const seen = new Set();

  for (const entry of rawTags) {
    const rawKey = typeof entry === 'object' && entry !== null ? entry.id || entry.label : entry;
    const found = findReactionTag(domain, rawKey);
    if (!found || seen.has(found.id)) continue;
    seen.add(found.id);
    out.push(found.id);
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * Resolve IDs/rótulos salvos na obra em objetos completos `{ id, label, tone }` (máx. 3).
 */
export function resolveReactionTagObjects(rawTags = [], domain = 'cinema', maxCount = MAX_REACTION_TAGS) {
  const ids = normalizeReactionTags(rawTags, domain, maxCount);
  const list = getWorldReactionTags(domain);
  const byId = new Map(list.map((t) => [t.id, t]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

/**
 * Alterna uma tag na seleção respeitando o limite de 3 tags.
 */
export function toggleReactionTag(currentTags = [], tagId = '', domain = 'cinema') {
  const target = findReactionTag(domain, tagId);
  const normalized = normalizeReactionTags(currentTags, domain);
  if (!target) return normalized;

  if (normalized.includes(target.id)) {
    return normalized.filter((id) => id !== target.id);
  }
  if (normalized.length >= MAX_REACTION_TAGS) {
    return normalized;
  }
  return [...normalized, target.id];
}
