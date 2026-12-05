import {
  Award,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Pin,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { hapticSuccess, hapticTap } from '../lib/haptics';
import { CoverArt } from './CoverArt';
import { StarRatingDisplay } from './StarRatingPicker';
import { shouldReduceNativeMotion } from './native/nativeHelpers';

export function ProfilePinCarouselModal({
  pin = null,
  onClose,
  onSelectWork = null,
}) {
  const slides = Array.isArray(pin?.carouselSlides) ? pin.carouselSlides : [];
  const [activeIndex, setActiveIndex] = useState(0);
  const [dragY, setDragY] = useState(0);
  const touchStartRef = useRef(null);
  const reducedMotion = shouldReduceNativeMotion(null);

  useEffect(() => {
    setActiveIndex(0);
    setDragY(0);
  }, [pin?.id]);

  useEffect(() => {
    if (!pin) return undefined;
    const prevOverflow =
      typeof document !== 'undefined' ? document.body.style.overflow : '';
    if (typeof document !== 'undefined') {
      document.body.style.overflow = 'hidden';
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveIndex((prev) => Math.min(Math.max(0, slides.length - 1), prev + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveIndex((prev) => Math.max(0, prev - 1));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (typeof document !== 'undefined') {
        document.body.style.overflow = prevOverflow;
      }
    };
  }, [pin, slides.length, onClose]);

  if (!pin) return null;

  const currentSlide = slides[activeIndex] || null;

  const goTo = (nextIdx) => {
    const clamped = Math.max(0, Math.min(Math.max(0, slides.length - 1), nextIdx));
    if (clamped !== activeIndex) {
      if (slides[clamped]?.isFirstPlace) {
        hapticSuccess();
      } else {
        hapticTap();
      }
      setActiveIndex(clamped);
    }
  };

  const handleTouchStart = (e) => {
    const t = e.touches?.[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchMove = (e) => {
    const t = e.touches?.[0];
    const start = touchStartRef.current;
    if (!t || !start) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (dy > 14 && Math.abs(dy) > Math.abs(dx)) {
      setDragY(Math.min(220, dy));
    }
  };

  const handleTouchEnd = (e) => {
    const t = e.changedTouches?.[0];
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!t || !start) {
      setDragY(0);
      return;
    }
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;

    if (dy > 96 && Math.abs(dy) > Math.abs(dx)) {
      setDragY(0);
      hapticTap();
      onClose?.();
      return;
    }
    setDragY(0);

    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) {
        goTo(activeIndex + 1);
      } else {
        goTo(activeIndex - 1);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={pin.title}
      data-testid="pin-carousel-modal"
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
      style={{
        transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
        transition:
          dragY > 0 || reducedMotion ? 'none' : 'transform 180ms ease-out',
      }}
    >
      {/* Topo: título do Pin + contador + X */}
      <header className="flex items-center justify-between gap-3 px-4 pb-2 pt-[calc(env(safe-area-inset-top,0px)+12px)]">
        <div className="flex min-w-0 items-center gap-2">
          <Pin className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
          <h2 className="truncate text-sm font-semibold text-white">
            {pin.title}
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {slides.length > 0 && (
            <span
              data-testid="pin-carousel-counter"
              className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold tabular-nums text-white/90"
            >
              {activeIndex + 1}/{slides.length}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onClose?.();
            }}
            aria-label="Fechar carrossel do Top"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {/* Conteúdo central: revelação regressiva (#5 → #1 ou #4 → #1) */}
      <main className="relative flex flex-1 flex-col items-center justify-center px-6 py-4">
        {!currentSlide ? (
          <div className="max-w-xs space-y-2 text-center">
            <p className="text-sm font-semibold text-white">
              Nenhuma obra ranqueada ainda
            </p>
            <p className="text-xs text-white/70">
              {pin.kind === 'favorites'
                ? 'Fixe até 4 obras na vitrine Favoritos da Vida na aba Coleção.'
                : 'Avalie obras deste mundo para preencher automaticamente o Top 5.'}
            </p>
          </div>
        ) : (
          <div
            key={`${pin.id}-rank-${currentSlide.rank}`}
            data-testid={`pin-slide-rank-${currentSlide.rank}`}
            className="flex w-full max-w-sm flex-col items-center gap-4 text-center"
          >
            {/* Posição em destaque (#5…#1) + destaque final no 1º lugar */}
            <div className="flex items-center gap-2">
              <span
                data-testid="pin-slide-rank"
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-sm font-bold tabular-nums ${
                  currentSlide.isFirstPlace
                    ? 'bg-accent text-accent-ink'
                    : 'border border-white/20 bg-white/10 text-white'
                }`}
              >
                {currentSlide.isFirstPlace && (
                  <Award className="h-4 w-4" strokeWidth={2} />
                )}
                <span>#{currentSlide.rank}</span>
              </span>
              {currentSlide.isFirstPlace && (
                <span
                  data-testid="pin-slide-first-highlight"
                  className="text-xs font-semibold uppercase tracking-wider text-accent"
                >
                  1º Lugar
                </span>
              )}
            </div>

            {/* Capa grande (2:3; 1:1 em Música) */}
            <div
              className={`w-full overflow-hidden rounded-[14px] bg-card shadow-2xl ${
                currentSlide.aspectRatio === '1:1'
                  ? 'aspect-square max-w-[270px]'
                  : 'aspect-[2/3] max-w-[230px]'
              } ${
                currentSlide.isFirstPlace
                  ? 'ring-2 ring-accent ring-offset-4 ring-offset-black'
                  : 'border border-white/15'
              }`}
            >
              <CoverArt
                item={currentSlide.work}
                showTitle
                className="h-full w-full object-cover"
              />
            </div>

            {/* Título + criador + estrelas vetoriais com nota numérica em pt-BR */}
            <div className="space-y-1.5">
              <h3 className="font-editorial text-xl font-bold leading-snug text-white">
                {currentSlide.work.title}
              </h3>

              {(currentSlide.work.creator ||
                currentSlide.work.director ||
                currentSlide.work.author ||
                currentSlide.work.releaseYear) && (
                <p className="text-xs text-white/70">
                  {[
                    currentSlide.work.creator ||
                      currentSlide.work.director ||
                      currentSlide.work.author,
                    currentSlide.work.releaseYear,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}

              {(currentSlide.stars !== null || currentSlide.numericScoreLabel) && (
                <div
                  data-testid="pin-slide-rating"
                  className="flex items-center justify-center gap-2 pt-1"
                >
                  <StarRatingDisplay
                    work={currentSlide.work}
                    size="md"
                    showNumeric={false}
                    showLifeWork
                  />
                  {currentSlide.numericScoreLabel && (
                    <span className="text-sm font-bold tabular-nums text-white">
                      {currentSlide.numericScoreLabel}
                    </span>
                  )}
                </div>
              )}
            </div>

            {onSelectWork && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onClose?.();
                  onSelectWork(currentSlide.work);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/20"
              >
                <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Abrir ficha</span>
              </button>
            )}
          </div>
        )}

        {/* Setas laterais no desktop / toque */}
        {slides.length > 1 && (
          <>
            <button
              type="button"
              disabled={activeIndex === 0}
              onClick={() => goTo(activeIndex - 1)}
              aria-label="Posição anterior"
              className="absolute left-3 top-1/2 hidden min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-25 sm:flex"
            >
              <ChevronLeft className="h-6 w-6" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              disabled={activeIndex === slides.length - 1}
              onClick={() => goTo(activeIndex + 1)}
              aria-label="Próxima posição"
              className="absolute right-3 top-1/2 hidden min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-25 sm:flex"
            >
              <ChevronRight className="h-6 w-6" strokeWidth={1.75} />
            </button>
          </>
        )}
      </main>

      {/* Indicador de páginas (pontos + navegação por toque) */}
      {slides.length > 1 && (
        <footer className="flex flex-col items-center gap-2 px-4 pb-[calc(env(safe-area-inset-bottom,0px)+20px)] pt-2">
          <div className="flex items-center justify-center gap-2">
            {slides.map((slide, idx) => (
              <button
                key={`${pin.id}-dot-${slide.rank}`}
                type="button"
                onClick={() => goTo(idx)}
                aria-label={`Ir para #${slide.rank}`}
                className={`h-2 rounded-full transition-all ${
                  idx === activeIndex
                    ? 'w-6 bg-accent'
                    : 'w-2 bg-white/30 hover:bg-white/60'
                }`}
              />
            ))}
          </div>
          <span className="text-[11px] text-white/50">
            Deslize para revelar · arraste para baixo para fechar
          </span>
        </footer>
      )}
    </div>
  );
}
