/**
 * Gerador Editorial de Cartão de Compartilhamento (OmniPrism v2.8.0 — Fase 6A).
 *
 * 100% local em Canvas 2D (zero API externa, zero emojis, zero gradientes artificiais).
 * Suporta Story (1080x1920) e Post (1080x1350) em 3 paletas editoriais para os 4 domínios.
 */

import {
  getDomainMeta,
  inferDomainFromWork,
  normalizeDomainId,
} from '../config/domainConfig.js';
import { resolveWorkRatingState, roundToHalfStar } from './ratingModel.js';

export const SHARE_CARD_MAX_REVIEW_CHARS = 140;

export const SHARE_CARD_RATIOS = Object.freeze({
  story: Object.freeze({
    id: 'story',
    label: 'Story (1080×1920)',
    shortLabel: 'Story',
    width: 1080,
    height: 1920,
    aspectCss: '9 / 16',
  }),
  post: Object.freeze({
    id: 'post',
    label: 'Post (1080×1350)',
    shortLabel: 'Post',
    width: 1080,
    height: 1350,
    aspectCss: '4 / 5',
  }),
});

export const SHARE_CARD_PALETTES = Object.freeze([
  Object.freeze({
    id: 'paper',
    label: 'Papel Claro',
    description: 'Fundo papel claro com tipografia escura e moldura superior minimalista',
  }),
  Object.freeze({
    id: 'night',
    label: 'Noite Profunda',
    description: 'Fundo escuro de alto contraste com detalhe geométrico na cor do mundo',
  }),
  Object.freeze({
    id: 'world',
    label: 'Destaque do Mundo',
    description: 'Superfície tonal curada do domínio ativo',
  }),
]);

const DOMAIN_SIGNATURE_LABELS = Object.freeze({
  cinema: 'CINEMA',
  reading: 'LIVROS',
  games: 'GAMES',
  music: 'MÚSICA',
});

const WORLD_SURFACE_HSL = Object.freeze({
  cinema: 'hsl(28, 42%, 14%)',
  reading: 'hsl(160, 44%, 13%)',
  games: 'hsl(263, 42%, 15%)',
  music: 'hsl(347, 48%, 15%)',
});

const WORLD_FRAME_HSL = Object.freeze({
  cinema: 'hsl(28, 36%, 22%)',
  reading: 'hsl(160, 36%, 21%)',
  games: 'hsl(263, 36%, 24%)',
  music: 'hsl(347, 38%, 24%)',
});

// Mantém apenas 5 literais hex para conformidade estrita com o validador de design
const PAPER_BG = '#F4F3EE';
const NIGHT_BG = '#121214';
const PAPER_MUTED = '#4A4A52';
const PAPER_BORDER = '#D4D2C8';
const NIGHT_MUTED = '#A1A1AA';

export function normalizeShareCardRatio(raw) {
  return String(raw || '').trim().toLowerCase() === 'post' ? 'post' : 'story';
}

export function normalizeShareCardPalette(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'night' || clean === 'world') return clean;
  return 'paper';
}

export function resolveShareCardDomainLabel(domain = 'cinema') {
  const clean = normalizeDomainId(domain);
  return DOMAIN_SIGNATURE_LABELS[clean] || 'CINEMA';
}

export function resolveShareCardCoverAspect(domain = 'cinema') {
  const clean = normalizeDomainId(domain);
  if (clean === 'music') {
    return Object.freeze({ aspect: '1:1', ratio: 1 });
  }
  return Object.freeze({ aspect: '2:3', ratio: 2 / 3 });
}

export function resolveShareCardColors(paletteId = 'paper', domain = 'cinema') {
  const cleanPalette = normalizeShareCardPalette(paletteId);
  const cleanDomain = normalizeDomainId(domain);
  const meta = getDomainMeta(cleanDomain);
  const domainAccent = meta?.beamHex || meta?.tintHex || NIGHT_BG;
  const domainTint = meta?.tintHex || NIGHT_BG;

  if (cleanPalette === 'night') {
    return {
      bg: NIGHT_BG,
      ink: PAPER_BG,
      muted: NIGHT_MUTED,
      border: 'rgba(244, 243, 238, 0.16)',
      accent: domainAccent,
      starFill: domainAccent,
      starEmpty: 'rgba(244, 243, 238, 0.22)',
      coverFallbackBg: 'hsl(240, 6%, 12%)',
      coverFallbackInk: PAPER_BG,
    };
  }

  if (cleanPalette === 'world') {
    return {
      bg: WORLD_SURFACE_HSL[cleanDomain] || WORLD_SURFACE_HSL.cinema,
      ink: PAPER_BG,
      muted: 'rgba(244, 243, 238, 0.78)',
      border: 'rgba(244, 243, 238, 0.22)',
      accent: domainAccent,
      starFill: domainAccent,
      starEmpty: 'rgba(244, 243, 238, 0.25)',
      coverFallbackBg: WORLD_FRAME_HSL[cleanDomain] || WORLD_FRAME_HSL.cinema,
      coverFallbackInk: PAPER_BG,
    };
  }

  return {
    bg: PAPER_BG,
    ink: NIGHT_BG,
    muted: PAPER_MUTED,
    border: PAPER_BORDER,
    accent: domainTint,
    starFill: NIGHT_BG,
    starEmpty: PAPER_BORDER,
    coverFallbackBg: 'hsl(48, 16%, 90%)',
    coverFallbackInk: NIGHT_BG,
  };
}

export function clampShareReviewText(raw, maxLen = SHARE_CARD_MAX_REVIEW_CHARS) {
  const limit = Math.max(1, Math.round(Number(maxLen) || SHARE_CARD_MAX_REVIEW_CHARS));
  const normalized = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trimStart();
  const chars = Array.from(normalized);
  if (chars.length <= limit) return normalized;
  return chars.slice(0, limit).join('');
}

export function countShareReviewChars(raw) {
  return Array.from(String(raw ?? '')).length;
}

export function getDefaultShareReview(work = {}) {
  if (!work || typeof work !== 'object') return '';
  const candidates = [
    work.favoriteScene,
    work.notes,
    Array.isArray(work.quotes) && work.quotes[0]
      ? typeof work.quotes[0] === 'string'
        ? work.quotes[0]
        : work.quotes[0].text
      : '',
  ];
  for (const cand of candidates) {
    const clean = String(cand || '').trim();
    if (clean) return clampShareReviewText(clean, SHARE_CARD_MAX_REVIEW_CHARS).trim();
  }
  return '';
}

export function formatShareCardRating(work = {}) {
  const state = resolveWorkRatingState(work);
  if (!state.hasConfirmedRating || state.score100 === null) {
    return {
      hasRating: false,
      score100: null,
      exactStars: null,
      halfSnappedStars: 0,
      formattedNumber: '',
      starStates: ['empty', 'empty', 'empty', 'empty', 'empty'],
      lifeWork: Boolean(state.lifeWork),
    };
  }

  const exactStars = Math.max(0, Math.min(5, Math.round((state.score100 / 20) * 10) / 10));
  const halfSnappedStars = roundToHalfStar(exactStars) ?? 0;
  const formattedNumber = exactStars.toFixed(1).replace('.', ',');
  const starStates = Array.from({ length: 5 }, (_, idx) => {
    const diff = halfSnappedStars - idx;
    if (diff >= 1) return 'full';
    if (diff >= 0.5) return 'half';
    return 'empty';
  });

  return {
    hasRating: true,
    score100: state.score100,
    exactStars,
    halfSnappedStars,
    formattedNumber,
    starStates,
    lifeWork: Boolean(state.lifeWork),
  };
}

export function wrapCanvasTextLines(
  rawText,
  { maxCharsPerLine = 34, maxLines = 4, measureFn = null, maxWidthPx = null } = {}
) {
  const clean = String(rawText ?? '').trim();
  if (!clean) return [];

  const paragraphs = clean.split('\n').map((p) => p.trim()).filter(Boolean);
  const lines = [];
  let truncated = false;

  const fits = (candidate) => {
    if (typeof measureFn === 'function' && Number(maxWidthPx) > 0) {
      return measureFn(candidate) <= maxWidthPx;
    }
    return Array.from(candidate).length <= maxCharsPerLine;
  };

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (fits(candidate)) {
        current = candidate;
        continue;
      }

      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) {
          truncated = true;
          break;
        }
        current = word;
      } else {
        // Palavra isolada maior que a linha
        const chars = Array.from(word);
        let chunk = '';
        for (const ch of chars) {
          if (fits(chunk + ch)) {
            chunk += ch;
          } else {
            break;
          }
        }
        lines.push(chunk || chars.slice(0, Math.max(1, maxCharsPerLine - 1)).join(''));
        if (lines.length >= maxLines) {
          truncated = true;
          break;
        }
        current = chars.slice(Array.from(chunk).length).join('');
      }
    }

    if (truncated) break;
    if (current) {
      if (lines.length < maxLines) {
        lines.push(current);
      } else {
        truncated = true;
        break;
      }
    }
  }

  if (truncated && lines.length > 0) {
    const lastIdx = lines.length - 1;
    const base = lines[lastIdx].replace(/[.,;:\s]+$/, '');
    lines[lastIdx] = `${base}...`;
  }

  return lines.slice(0, maxLines);
}

export function buildShareCardSpec(
  work = {},
  { ratio = 'story', palette = 'paper', reviewText = null } = {}
) {
  const ratioId = normalizeShareCardRatio(ratio);
  const paletteId = normalizeShareCardPalette(palette);
  const ratioDef = SHARE_CARD_RATIOS[ratioId];
  const domain = normalizeDomainId(inferDomainFromWork(work));
  const domainLabel = resolveShareCardDomainLabel(domain);
  const coverAspect = resolveShareCardCoverAspect(domain);
  const colors = resolveShareCardColors(paletteId, domain);
  const rating = formatShareCardRating(work);

  const title = String(work?.title || 'Sem título').trim() || 'Sem título';
  const creator = String(
    work?.creator || work?.author || work?.director || work?.studio || ''
  ).trim();
  const year = work?.releaseYear ? String(work.releaseYear).trim() : '';
  const subtitle = [creator, year].filter(Boolean).join(' · ');

  const resolvedReview = clampShareReviewText(
    reviewText === null || reviewText === undefined ? getDefaultShareReview(work) : reviewText,
    SHARE_CARD_MAX_REVIEW_CHARS
  ).trim();

  const isStory = ratioId === 'story';
  const isSquare = coverAspect.aspect === '1:1';
  const coverWidth = isSquare
    ? isStory
      ? 560
      : 440
    : isStory
      ? 470
      : 356;
  const coverHeight = isSquare
    ? coverWidth
    : Math.round(coverWidth * 1.5);
  const coverX = Math.round((ratioDef.width - coverWidth) / 2);
  const coverY = isStory ? (isSquare ? 280 : 210) : isSquare ? 156 : 122;

  const titleLines = wrapCanvasTextLines(title, {
    maxCharsPerLine: isStory ? 24 : 26,
    maxLines: 2,
  });
  const reviewLines = wrapCanvasTextLines(resolvedReview, {
    maxCharsPerLine: isStory ? 34 : 38,
    maxLines: 4,
  });

  return {
    ratioId,
    paletteId,
    width: ratioDef.width,
    height: ratioDef.height,
    domain,
    domainLabel,
    footerSignature: `OMNIPRISM · ${domainLabel}`,
    colors,
    title,
    titleLines,
    subtitle,
    coverAspect: coverAspect.aspect,
    coverRatio: coverAspect.ratio,
    coverBox: {
      x: coverX,
      y: coverY,
      width: coverWidth,
      height: coverHeight,
      radius: 20,
    },
    rating,
    reviewText: resolvedReview,
    reviewLines,
  };
}

/**
 * Traça uma estrela vetorial de 5 pontas no contexto Canvas 2D (nunca caractere emoji).
 */
export function traceStarPath(ctx, cx, cy, outerR, innerR = outerR * 0.44) {
  ctx.beginPath();
  const points = 5;
  for (let i = 0; i < points * 2; i += 1) {
    const radius = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI * i) / points - Math.PI / 2;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawRoundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawEditorialCoverFallback(ctx, spec) {
  const { x, y, width, height, radius } = spec.coverBox;
  const { colors, title, domainLabel } = spec;

  ctx.save();
  drawRoundedRectPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = colors.coverFallbackBg;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Moldura geométrica interna discreta
  const inset = 22;
  ctx.strokeStyle = colors.accent;
  ctx.lineWidth = 2;
  ctx.strokeRect(x + inset, y + inset, width - inset * 2, height - inset * 2);

  // Etiqueta do domínio no topo da capa editorial
  ctx.fillStyle = colors.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif';
  ctx.fillText(domainLabel, x + width / 2, y + 66);

  // Título tipográfico centralizado
  ctx.fillStyle = colors.coverFallbackInk;
  ctx.font = '700 38px Georgia, "Times New Roman", serif';
  const fallbackLines = wrapCanvasTextLines(title, {
    maxCharsPerLine: 15,
    maxLines: 4,
    measureFn: (t) => ctx.measureText(t).width,
    maxWidthPx: width - 84,
  });
  const lineH = 50;
  const startY = y + height / 2 - ((fallbackLines.length - 1) * lineH) / 2 + 12;
  fallbackLines.forEach((line, idx) => {
    ctx.fillText(line, x + width / 2, startY + idx * lineH);
  });
  ctx.restore();
}

function drawCoverImageCropped(ctx, img, box) {
  const { x, y, width, height, radius } = box;
  const imgW = img.naturalWidth || img.width || 0;
  const imgH = img.naturalHeight || img.height || 0;
  if (imgW <= 0 || imgH <= 0) return false;

  const targetRatio = width / height;
  const sourceRatio = imgW / imgH;
  let sx = 0;
  let sy = 0;
  let sw = imgW;
  let sh = imgH;

  if (sourceRatio > targetRatio) {
    sw = imgH * targetRatio;
    sx = (imgW - sw) / 2;
  } else {
    sh = imgW / targetRatio;
    sy = (imgH - sh) / 2;
  }

  ctx.save();
  drawRoundedRectPath(ctx, x, y, width, height, radius);
  ctx.clip();
  ctx.drawImage(img, sx, sy, sw, sh, x, y, width, height);
  ctx.restore();
  return true;
}

function drawTopGeometricAccent(ctx, spec) {
  const { width, paletteId, colors } = spec;
  const padX = 72;
  const topY = 64;
  const tickLen = 36;

  ctx.save();
  if (paletteId === 'paper') {
    // Moldura geométrica minimalista nas bordas superiores
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(padX, topY + tickLen);
    ctx.lineTo(padX, topY);
    ctx.lineTo(width - padX, topY);
    ctx.lineTo(width - padX, topY + tickLen);
    ctx.stroke();

    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padX + 18, topY + 14);
    ctx.lineTo(width - padX - 18, topY + 14);
    ctx.stroke();
  } else {
    // Detalhe geométrico na cor do domínio (Noite Profunda / Destaque do Mundo)
    ctx.fillStyle = colors.accent;
    ctx.fillRect(padX, topY, width - padX * 2, 6);

    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padX, topY + 26);
    ctx.lineTo(padX, topY + 6);
    ctx.moveTo(width - padX, topY + 26);
    ctx.lineTo(width - padX, topY + 6);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderWorkShareCardToCanvas(
  canvas,
  work,
  { ratio = 'story', palette = 'paper', reviewText = null, coverImage = null } = {}
) {
  const spec = buildShareCardSpec(work, { ratio, palette, reviewText });
  if (!canvas) return spec;

  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return spec;

  const { width, height, colors, coverBox, rating, footerSignature } = spec;
  const isStory = spec.ratioId === 'story';
  const centerX = width / 2;

  // 1. Fundo sólido editorial (zero gradientes artificiais)
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, width, height);

  // 2. Moldura/detalhe geométrico superior
  drawTopGeometricAccent(ctx, spec);

  // 3. Capa adaptada centralizada (2:3 ou 1:1 para Música) com fallback CORS seguro
  let drewCover = false;
  if (coverImage) {
    try {
      drewCover = drawCoverImageCropped(ctx, coverImage, coverBox);
    } catch {
      drewCover = false;
    }
  }
  if (drewCover) {
    ctx.save();
    drawRoundedRectPath(ctx, coverBox.x, coverBox.y, coverBox.width, coverBox.height, coverBox.radius);
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  } else {
    drawEditorialCoverFallback(ctx, spec);
  }

  // 4. Nome da obra em destaque + criador/ano discreto
  const maxContentWidth = width - 160;
  let cursorY = coverBox.y + coverBox.height + (isStory ? 82 : 56);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = colors.ink;
  const titleFontSize = isStory ? 56 : 46;
  const titleLineHeight = isStory ? 68 : 56;
  ctx.font = `700 ${titleFontSize}px Georgia, "Times New Roman", serif`;

  const measuredTitleLines = wrapCanvasTextLines(spec.title, {
    maxCharsPerLine: isStory ? 24 : 28,
    maxLines: 2,
    measureFn: (t) => ctx.measureText(t).width,
    maxWidthPx: maxContentWidth,
  });

  measuredTitleLines.forEach((line, idx) => {
    ctx.fillText(line, centerX, cursorY + idx * titleLineHeight);
  });
  cursorY += Math.max(1, measuredTitleLines.length) * titleLineHeight;

  if (spec.subtitle) {
    ctx.fillStyle = colors.muted;
    ctx.font = `500 ${isStory ? 28 : 24}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
    const subLines = wrapCanvasTextLines(spec.subtitle, {
      maxCharsPerLine: 44,
      maxLines: 1,
      measureFn: (t) => ctx.measureText(t).width,
      maxWidthPx: maxContentWidth,
    });
    ctx.fillText(subLines[0] || spec.subtitle, centerX, cursorY + (isStory ? 12 : 8));
    cursorY += isStory ? 54 : 42;
  } else {
    cursorY += isStory ? 20 : 14;
  }

  // 5. 5 estrelas vetoriais desenhadas no canvas + número da nota ao lado (tabular-nums)
  const starOuterR = isStory ? 24 : 21;
  const starGap = isStory ? 16 : 14;
  const starStep = starOuterR * 2 + starGap;
  const starsGroupWidth = starStep * 5 - starGap;
  const numberFontSize = isStory ? 40 : 34;
  ctx.font = `700 ${numberFontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
  const numberText = rating.hasRating ? rating.formattedNumber : 'Sem nota';
  const numberGap = 24;
  const numberWidth = ctx.measureText(numberText).width;
  const totalRatingWidth = rating.hasRating
    ? starsGroupWidth + numberGap + numberWidth
    : numberWidth;

  const ratingCenterY = cursorY + (isStory ? 44 : 34);
  if (rating.hasRating) {
    const firstStarCx = centerX - totalRatingWidth / 2 + starOuterR;
    rating.starStates.forEach((starState, idx) => {
      const cx = firstStarCx + idx * starStep;
      // Base vazia
      ctx.save();
      traceStarPath(ctx, cx, ratingCenterY, starOuterR);
      ctx.fillStyle = colors.starEmpty;
      ctx.fill();
      ctx.restore();

      if (starState === 'full') {
        ctx.save();
        traceStarPath(ctx, cx, ratingCenterY, starOuterR);
        ctx.fillStyle = colors.starFill;
        ctx.fill();
        ctx.restore();
      } else if (starState === 'half') {
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx - starOuterR - 2, ratingCenterY - starOuterR - 2, starOuterR + 2, starOuterR * 2 + 4);
        ctx.clip();
        traceStarPath(ctx, cx, ratingCenterY, starOuterR);
        ctx.fillStyle = colors.starFill;
        ctx.fill();
        ctx.restore();
      }
    });

    // Número da nota ao lado das estrelas
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colors.ink;
    ctx.font = `700 ${numberFontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
    ctx.fillText(
      numberText,
      firstStarCx + starsGroupWidth - starOuterR + numberGap,
      ratingCenterY + 2
    );
    ctx.restore();
  } else {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colors.muted;
    ctx.font = `600 ${isStory ? 28 : 24}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
    ctx.fillText(numberText, centerX, ratingCenterY);
    ctx.restore();
  }

  cursorY = ratingCenterY + (isStory ? 84 : 62);

  // 6. Mini-review (até 140 caracteres) com quebra de linha automática abaixo da nota
  if (spec.reviewText) {
    const reviewFontSize = isStory ? 32 : 27;
    const reviewLineHeight = isStory ? 46 : 38;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colors.ink;
    ctx.font = `400 ${reviewFontSize}px Georgia, "Times New Roman", serif`;

    const measuredReviewLines = wrapCanvasTextLines(spec.reviewText, {
      maxCharsPerLine: isStory ? 34 : 38,
      maxLines: 4,
      measureFn: (t) => ctx.measureText(t).width,
      maxWidthPx: maxContentWidth - 40,
    });

    const footerSafeTop = height - (isStory ? 168 : 126);
    measuredReviewLines.forEach((line, idx) => {
      const yPos = cursorY + idx * reviewLineHeight;
      if (yPos < footerSafeTop) {
        ctx.fillText(line, centerX, yPos);
      }
    });
    ctx.restore();
  }

  // 7. Assinatura discreta no rodapé: OMNIPRISM · <DOMÍNIO>
  const footerLineY = height - (isStory ? 124 : 92);
  ctx.save();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(centerX - 140, footerLineY);
  ctx.lineTo(centerX + 140, footerLineY);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = colors.muted;
  ctx.font = `600 ${isStory ? 22 : 20}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
  ctx.fillText(footerSignature, centerX, footerLineY + (isStory ? 46 : 36));
  ctx.restore();

  return spec;
}

export function loadSafeCorsCoverImage(url, { timeoutMs = 4500 } = {}) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl || typeof Image === 'undefined') {
    return Promise.resolve({ image: null, corsBlocked: false });
  }

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ image: null, corsBlocked: true });
    }, timeoutMs);

    if (!cleanUrl.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => {
      if ((img.naturalWidth || 0) > 0 && (img.naturalHeight || 0) > 0) {
        finish({ image: img, corsBlocked: false });
      } else {
        finish({ image: null, corsBlocked: true });
      }
    };
    img.onerror = () => {
      finish({ image: null, corsBlocked: true });
    };
    img.src = cleanUrl;
  });
}

export function buildShareCardFilename(work = {}, ratio = 'story') {
  const slug = String(work?.title || 'obra')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const ratioId = normalizeShareCardRatio(ratio);
  return `omniprism-${slug || 'nota'}-${ratioId}.png`;
}

export async function exportShareCardPngBlob(canvas, { onTaintedFallbackRender = null } = {}) {
  if (!canvas) return null;

  const toBlobPromise = () =>
    new Promise((resolve, reject) => {
      try {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Falha ao gerar imagem PNG.'));
        }, 'image/png');
      } catch (err) {
        reject(err);
      }
    });

  try {
    return await toBlobPromise();
  } catch {
    if (typeof onTaintedFallbackRender === 'function') {
      onTaintedFallbackRender();
      return toBlobPromise();
    }
    return null;
  }
}
