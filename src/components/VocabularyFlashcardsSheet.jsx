import { BookOpen, Check, Eye, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { hapticSuccess, hapticTap } from '../lib/haptics.js';
import {
  applyFlashcardDecision,
  buildFlashcardsQueue,
  summarizeVocabularyMastery,
} from '../lib/vocabularyFlashcards.js';
import { NativeSheet } from './native/NativeSheet.jsx';

export function VocabularyFlashcardsSheet({
  isOpen,
  onClose,
  bookTitle = '',
  vocabulary = [],
  onUpdateVocabulary,
}) {
  const [deck, setDeck] = useState([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [sessionReviewed, setSessionReviewed] = useState(0);
  const [saving, setSaving] = useState(false);

  const summary = useMemo(() => summarizeVocabularyMastery(vocabulary), [vocabulary]);

  useEffect(() => {
    if (!isOpen) return;
    setDeck(buildFlashcardsQueue(vocabulary));
    setIndex(0);
    setRevealed(false);
    setSessionReviewed(0);
  }, [isOpen]);

  if (!isOpen) return null;

  const currentCard = deck[index] || null;
  const totalInDeck = deck.length;
  const isFinished = totalInDeck === 0 || index >= totalInDeck;

  const handleDecision = async (decision) => {
    if (!currentCard || saving) return;
    setSaving(true);
    try {
      if (decision === 'mastered') hapticSuccess();
      else hapticTap();

      const nextVocab = applyFlashcardDecision(vocabulary, currentCard.id, decision);
      await Promise.resolve(onUpdateVocabulary?.(nextVocab));
      setSessionReviewed((n) => n + 1);
      setRevealed(false);
      setIndex((i) => i + 1);
    } finally {
      setSaving(false);
    }
  };

  const handleRestartDeck = () => {
    hapticTap();
    setDeck(buildFlashcardsQueue(vocabulary));
    setIndex(0);
    setRevealed(false);
    setSessionReviewed(0);
  };

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Revisar vocabulário"
      cancelLabel="Fechar"
      ariaLabel={`Revisar vocabulário${bookTitle ? ` de ${bookTitle}` : ''}`}
    >
      <div className="space-y-4" data-testid="vocabulary-flashcards-sheet">
        <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-muted">
          <span className="truncate font-medium text-ink">
            {bookTitle || 'Vocabulário salvo'}
          </span>
          <span className="shrink-0">
            {summary.mastered}/{summary.total} dominadas
          </span>
        </div>

        {isFinished ? (
          <div className="space-y-4 rounded-[14px] border border-line bg-card p-5 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-line bg-app text-accent">
              <Check className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <h3 className="font-editorial text-base font-semibold text-ink">
                {totalInDeck === 0 ? 'Nenhuma palavra para revisar' : 'Revisão concluída'}
              </h3>
              <p className="text-xs leading-relaxed text-muted tabular-nums">
                {totalInDeck === 0
                  ? 'Selecione palavras durante a leitura ou importe o vocabulário do Kindle.'
                  : `${sessionReviewed} palavra(s) revisada(s) · ${summary.pending} pendente(s).`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {totalInDeck > 0 && (
                <button
                  type="button"
                  onClick={handleRestartDeck}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted"
                >
                  <RotateCcw className="h-4 w-4" strokeWidth={1.6} />
                  <span>Revisar novamente</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-[10px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90"
              >
                Concluir
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 text-[11px] font-medium tabular-nums text-subtle">
              <span>
                Cartão {index + 1} de {totalInDeck}
              </span>
              <span>{currentCard.mastered ? 'Dominada' : 'Pendente'}</span>
            </div>

            <div className="h-1 w-full overflow-hidden rounded-full bg-line">
              <div
                className="h-full bg-accent transition-all duration-150"
                style={{ width: `${Math.round(((index + 1) / totalInDeck) * 100)}%` }}
              />
            </div>

            <article className="space-y-3 rounded-[14px] border border-line bg-card p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-editorial text-2xl font-semibold tracking-tight text-ink">
                  {currentCard.word}
                </h3>
                <BookOpen className="h-4 w-4 shrink-0 text-subtle" strokeWidth={1.5} />
              </div>

              {currentCard.context && (
                <blockquote className="border-l-2 border-accent/60 pl-3 text-xs italic leading-relaxed text-muted">
                  “{currentCard.context}”
                </blockquote>
              )}

              {!revealed ? (
                <button
                  type="button"
                  data-testid="flashcard-reveal-btn"
                  onClick={() => {
                    hapticTap();
                    setRevealed(true);
                  }}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-accent"
                >
                  <Eye className="h-4 w-4 text-accent" strokeWidth={1.6} />
                  <span>Tocar para revelar definição</span>
                </button>
              ) : (
                <div
                  data-testid="flashcard-definition-box"
                  className="rounded-[10px] border border-line bg-app p-3.5 text-sm leading-relaxed text-ink"
                >
                  {currentCard.definition || 'Sem definição salva — revise pelo contexto acima.'}
                </div>
              )}
            </article>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="flashcard-review-later-btn"
                disabled={saving}
                onClick={() => handleDecision('review_later')}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] border border-line bg-app px-3 text-xs font-semibold text-ink hover:border-muted disabled:opacity-60"
              >
                <RotateCcw className="h-4 w-4" strokeWidth={1.6} />
                <span>Revisar depois</span>
              </button>
              <button
                type="button"
                data-testid="flashcard-mastered-btn"
                disabled={saving}
                onClick={() => handleDecision('mastered')}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-60"
              >
                <Check className="h-4 w-4" strokeWidth={1.8} />
                <span>Dominei</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </NativeSheet>
  );
}

export default VocabularyFlashcardsSheet;
