import { Download, Share2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hapticSuccess, hapticTap, hapticWarning } from '../../lib/haptics.js';
import {
  SHARE_CARD_MAX_REVIEW_CHARS,
  SHARE_CARD_PALETTES,
  SHARE_CARD_RATIOS,
  buildShareCardFilename,
  clampShareReviewText,
  countShareReviewChars,
  exportShareCardPngBlob,
  getDefaultShareReview,
  loadSafeCorsCoverImage,
  renderWorkShareCardToCanvas,
  resolveShareCardColors,
} from '../../lib/workShareCard.js';
import { NativeSegmentedControl } from '../native/NativeSegmentedControl.jsx';
import { NativeSheet } from '../native/NativeSheet.jsx';

const RATIO_OPTIONS = Object.freeze([
  { value: 'story', label: 'Story (1080×1920)' },
  { value: 'post', label: 'Post (1080×1350)' },
]);

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function WorkShareCardModal({
  isOpen = false,
  onClose,
  item,
  workDomain = 'cinema',
  showToast,
}) {
  const [ratio, setRatio] = useState('story');
  const [palette, setPalette] = useState('paper');
  const [reviewText, setReviewText] = useState(() => getDefaultShareReview(item));
  const [coverImage, setCoverImage] = useState(null);
  const [corsFallbackActive, setCorsFallbackActive] = useState(false);
  const [exporting, setExporting] = useState(false);

  const canvasRef = useRef(null);

  useEffect(() => {
    if (!isOpen || !item) return;
    setReviewText(getDefaultShareReview(item));
  }, [isOpen, item?.id]);

  // Carrega capa com crossOrigin="anonymous" e fallback editorial seguro sem CORS taint
  useEffect(() => {
    if (!isOpen || !item) return undefined;
    let cancelled = false;
    const coverSource = item.manualCoverDataUrl || item.coverUrl || '';
    if (!coverSource) {
      setCoverImage(null);
      setCorsFallbackActive(false);
      return undefined;
    }

    loadSafeCorsCoverImage(coverSource).then((res) => {
      if (cancelled) return;
      setCoverImage(res.image);
      setCorsFallbackActive(Boolean(res.corsBlocked));
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, item?.id, item?.coverUrl, item?.manualCoverDataUrl]);

  // Pré-visualização ao vivo no Canvas 2D
  useEffect(() => {
    if (!isOpen || !item || !canvasRef.current) return;
    renderWorkShareCardToCanvas(canvasRef.current, item, {
      ratio,
      palette,
      reviewText,
      coverImage,
    });
  }, [isOpen, item, ratio, palette, reviewText, coverImage]);

  const charCount = useMemo(() => countShareReviewChars(reviewText), [reviewText]);
  const ratioMeta = SHARE_CARD_RATIOS[ratio] || SHARE_CARD_RATIOS.story;

  const generatePngBlob = useCallback(async () => {
    if (!canvasRef.current || !item) return null;
    return exportShareCardPngBlob(canvasRef.current, {
      onTaintedFallbackRender: () => {
        setCoverImage(null);
        setCorsFallbackActive(true);
        renderWorkShareCardToCanvas(canvasRef.current, item, {
          ratio,
          palette,
          reviewText,
          coverImage: null,
        });
      },
    });
  }, [item, ratio, palette, reviewText]);

  const handleDownloadPng = async () => {
    if (!item || exporting) return;
    setExporting(true);
    try {
      const blob = await generatePngBlob();
      if (!blob) {
        hapticWarning();
        showToast?.({ message: 'Não foi possível gerar a imagem PNG.', type: 'error' });
        return;
      }
      const filename = buildShareCardFilename(item, ratio);
      triggerBlobDownload(blob, filename);
      hapticSuccess();
      showToast?.({
        message: `Cartão salvo em PNG (${ratioMeta.width}×${ratioMeta.height}).`,
        type: 'success',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleNativeShare = async () => {
    if (!item || exporting) return;
    setExporting(true);
    try {
      const blob = await generatePngBlob();
      if (!blob) {
        hapticWarning();
        showToast?.({ message: 'Não foi possível gerar a imagem PNG.', type: 'error' });
        return;
      }
      const filename = buildShareCardFilename(item, ratio);
      const canUseShareFile =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof File === 'function';

      if (canUseShareFile) {
        const pngFile = new File([blob], filename, { type: 'image/png' });
        const canShareFiles =
          typeof navigator.canShare !== 'function' ||
          navigator.canShare({ files: [pngFile] });
        if (canShareFiles) {
          try {
            await navigator.share({
              files: [pngFile],
              title: `${item.title} · OmniPrism`,
            });
            hapticSuccess();
            return;
          } catch (err) {
            if (err?.name === 'AbortError') return;
            // Fallback imediato para download caso o compartilhamento do navegador recuse
          }
        }
      }

      triggerBlobDownload(blob, filename);
      hapticSuccess();
      showToast?.({
        message: 'Compartilhamento direto indisponível neste navegador — imagem PNG baixada.',
        type: 'info',
      });
    } finally {
      setExporting(false);
    }
  };

  if (!item) return null;

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Compartilhar nota"
      cancelLabel="Fechar"
    >
      <div data-testid="work-share-card-modal" className="space-y-4">
        {/* Pré-visualização ao vivo do Canvas 2D */}
        <div className="flex flex-col items-center gap-2 rounded-[12px] border border-line bg-app p-3">
          <div
            className="w-full overflow-hidden rounded-[10px] border border-line"
            style={{
              maxWidth: ratio === 'story' ? '240px' : '280px',
              aspectRatio: ratioMeta.aspectCss,
            }}
          >
            <canvas
              ref={canvasRef}
              data-testid="share-card-canvas"
              aria-label={`Pré-visualização do cartão editorial de ${item.title}`}
              className="h-full w-full block"
            />
          </div>
          <p className="text-[11px] tabular-nums text-subtle">
            Resolução real: {ratioMeta.width}×{ratioMeta.height} px · 100% local
            {corsFallbackActive ? ' · Capa editorial aplicada (CORS externo)' : ''}
          </p>
        </div>

        {/* Proporção: Story vs Post */}
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            Proporção
          </p>
          <NativeSegmentedControl
            ariaLabel="Escolher proporção do cartão"
            options={RATIO_OPTIONS}
            value={ratio}
            onChange={(val) => {
              hapticTap();
              setRatio(val);
            }}
          />
        </div>

        {/* 3 Paletas Editoriais */}
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            Paleta editorial
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {SHARE_CARD_PALETTES.map((pal) => {
              const active = palette === pal.id;
              const previewColors = resolveShareCardColors(pal.id, workDomain);
              return (
                <button
                  key={pal.id}
                  type="button"
                  data-testid={`share-card-palette-${pal.id}`}
                  aria-pressed={active}
                  onClick={() => {
                    hapticTap();
                    setPalette(pal.id);
                  }}
                  className={`flex min-h-[48px] items-center gap-2.5 rounded-[10px] border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    active
                      ? 'border-accent bg-elevated text-ink'
                      : 'border-line bg-card text-muted hover:border-muted hover:text-ink'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="h-5 w-5 shrink-0 rounded-full border"
                    style={{
                      backgroundColor: previewColors.bg,
                      borderColor: previewColors.accent,
                    }}
                  />
                  <span className="text-xs font-semibold">{pal.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Mini-review editável com limite estrito de 140 caracteres */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="share-card-review-input"
              className="text-xs font-semibold uppercase tracking-wider text-muted"
            >
              Mini-review (opcional)
            </label>
            <span
              data-testid="share-card-char-counter"
              className="text-xs font-semibold tabular-nums text-subtle"
            >
              {charCount}/{SHARE_CARD_MAX_REVIEW_CHARS}
            </span>
          </div>
          <textarea
            id="share-card-review-input"
            data-testid="share-card-review-textarea"
            rows={3}
            value={reviewText}
            maxLength={SHARE_CARD_MAX_REVIEW_CHARS}
            onChange={(e) =>
              setReviewText(
                clampShareReviewText(e.target.value, SHARE_CARD_MAX_REVIEW_CHARS)
              )
            }
            placeholder="Escreva uma frase curta sobre esta obra..."
            className="w-full rounded-[10px] border border-line bg-app px-3 py-2.5 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
          />
        </div>

        {/* Botões de exportação: Compartilhar + Baixar imagem (PNG) */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            data-testid="share-card-native-share-btn"
            disabled={exporting}
            onClick={handleNativeShare}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <Share2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{exporting ? 'Gerando...' : 'Compartilhar'}</span>
          </button>

          <button
            type="button"
            data-testid="share-card-download-png-btn"
            disabled={exporting}
            onClick={handleDownloadPng}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] border border-line bg-card px-4 text-xs font-semibold text-ink transition-colors hover:border-accent disabled:opacity-60"
          >
            <Download className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
            <span>Baixar imagem (PNG)</span>
          </button>
        </div>
      </div>
    </NativeSheet>
  );
}

export default WorkShareCardModal;
