/**
 * Flashcards silenciosos de vocabulario (Fase 8B):
 * organiza palavras salvas no leitor ou importadas do Kindle `vocab.db`
 * priorizando itens ainda nao dominados, sem gamificacao intrusiva.
 */

export function buildFlashcardsQueue(vocabulary = []) {
  if (!Array.isArray(vocabulary) || vocabulary.length === 0) return [];

  const normalized = vocabulary
    .filter((entry) => entry && typeof entry === 'object' && String(entry.word || '').trim())
    .map((entry, idx) => ({
      ...entry,
      id: String(entry.id || `vocab-${idx}-${String(entry.word).trim().toLowerCase()}`),
      word: String(entry.word).trim(),
      definition: String(entry.definition || '').trim(),
      context: String(entry.context || entry.usage || '').trim(),
      mastered: Boolean(entry.mastered),
      reviewCount: Math.max(0, Number(entry.reviewCount) || 0),
      lastReviewedAt: entry.lastReviewedAt || null,
    }));

  return normalized.sort((a, b) => {
    // Pendentes primeiro; dominadas depois
    if (a.mastered !== b.mastered) return a.mastered ? 1 : -1;
    // Mais antigas (ou nunca revisadas) primeiro
    const ta = Date.parse(a.lastReviewedAt || '') || 0;
    const tb = Date.parse(b.lastReviewedAt || '') || 0;
    if (ta !== tb) return ta - tb;
    return a.word.localeCompare(b.word, 'pt-BR');
  });
}

export function applyFlashcardDecision(
  vocabulary = [],
  entryId,
  decision = 'review_later',
  nowIso = new Date().toISOString()
) {
  if (!Array.isArray(vocabulary)) return [];
  const targetId = String(entryId || '');
  const isMastered = decision === 'mastered';

  return vocabulary.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') return entry;
    const id = String(entry.id || `vocab-${idx}-${String(entry.word || '').trim().toLowerCase()}`);
    if (id !== targetId) return entry;
    return {
      ...entry,
      id,
      mastered: isMastered,
      reviewCount: Math.max(0, Number(entry.reviewCount) || 0) + 1,
      lastReviewedAt: nowIso,
    };
  });
}

export function summarizeVocabularyMastery(vocabulary = []) {
  const list = Array.isArray(vocabulary)
    ? vocabulary.filter((e) => e && String(e.word || '').trim())
    : [];
  const mastered = list.filter((e) => Boolean(e.mastered)).length;
  return {
    total: list.length,
    mastered,
    pending: Math.max(0, list.length - mastered),
  };
}
