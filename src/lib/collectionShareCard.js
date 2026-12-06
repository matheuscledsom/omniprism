/**
 * Renderizador Editorial Canvas 2D do Share Studio (OMNIPRISM v2.8.0 — Fase 5B).
 *
 * - Suporta Origens: Obra (via workShareCard.js), Seleção (lote), Mês/Ano (fuso local) e Coleção.
 * - Dois modelos editoriais sem cara de planilha:
 *   Modelo A (mosaic): grade adaptativa computeGrid(n, format) + pílula escura discreta de nota.
 *   Modelo B (list): capas pequenas à esquerda + estrelas vetoriais + nota + título/autor, ZERO linhas divisórias.
 * - Paginação automática (1/2, 2/2) + opção "somente as 12 melhores notas".
 * - Fundo personalizado com recorte cover, véu automático e contraste seguro.
 */

import { inferDomainFromWork, normalizeDomainId } from '../config/domainConfig.js';
import {
  resolveSessionActiveMs,
  resolveSessionLocalDate,
} from './readingTime.js';
import { drawCoverCroppedBackground } from './shareBackground.js';
import {
  SHARE_CARD_MAX_REVIEW_CHARS,
  SHARE_CARD_RATIOS,
  clampShareReviewText,
  formatShareCardRating,
  normalizeShareCardPalette,
  normalizeShareCardRatio,
  resolveShareCardColors,
  traceStarPath,
  wrapText,
} from './workShareCard.js';

export const MOSAIC_MAX_PER_PAGE = 12;

export const LIST_PAGE_CAPACITY = Object.freeze({
  story: 7,
  post: 5,
});

export const SHARE_STUDIO_MODELS = Object.freeze([
  Object.freeze({ id: 'mosaic', label: 'Mosaico' }),
  Object.freeze({ id: 'list', label: 'Lista editorial' }),
]);

const PT_BR_MONTHS_UPPER = Object.freeze([
  'JANEIRO',
  'FEVEREIRO',
  'MARÇO',
  'ABRIL',
  'MAIO',
  'JUNHO',
  'JULHO',
  'AGOSTO',
  'SETEMBRO',
  'OUTUBRO',
  'NOVEMBRO',
  'DEZEMBRO',
]);

const DOMAIN_PLURAL_UPPER = Object.freeze({
  all: ['OBRA', 'OBRAS'],
  cinema: ['TÍTULO', 'TÍTULOS'],
  reading: ['LIVRO', 'LIVROS'],
  games: ['GAME', 'GAMES'],
  music: ['ÁLBUM', 'ÁLBUNS'],
});

// Apenas 2 literais hex (pílula escura do mosaico), mantendo conformidade estrita com validate-design
const PILL_BG = 'rgba(12, 12, 16, 0.84)';
const PILL_INK = '#F4F3EE';

export function formatMonthYearTitle(year, month) {
  const safeYear = Math.max(1900, Math.min(2100, Math.round(Number(year) || new Date().getFullYear())));
  const safeMonth = Math.max(1, Math.min(12, Math.round(Number(month) || 1)));
  return `${PT_BR_MONTHS_UPPER[safeMonth - 1]} ${safeYear}`;
}

/**
 * Grade adaptativa do Mosaico conforme especificação da Fase 5B:
 * 1→1×1, 2→2×1, 3→3×1, 4→2×2, 5–6→3×2, 7–8→4×2 (Post) ou 2×4 (Story), 9→3×3, 10–12→4×3.
 */
export function computeGrid(n, format = 'story') {
  const count = Math.max(1, Math.min(MOSAIC_MAX_PER_PAGE, Math.round(Number(n) || 1)));
  const ratioId = normalizeShareCardRatio(format);
  if (count === 1) return { cols: 1, rows: 1, capacity: 1 };
  if (count === 2) return { cols: 2, rows: 1, capacity: 2 };
  if (count === 3) return { cols: 3, rows: 1, capacity: 3 };
  if (count === 4) return { cols: 2, rows: 2, capacity: 4 };
  if (count <= 6) return { cols: 3, rows: 2, capacity: 6 };
  if (count <= 8) {
    return ratioId === 'post'
      ? { cols: 4, rows: 2, capacity: 8 }
      : { cols: 2, rows: 4, capacity: 8 };
  }
  if (count === 9) return { cols: 3, rows: 3, capacity: 9 };
  return { cols: 4, rows: 3, capacity: 12 };
}

/**
 * Proporção das capas no cartão:
 * 1:1 SOMENTE quando todas as obras forem Música; caso contrário 2:3 (recorta 1:1 em 2:3 quando misto).
 */
export function resolveCollectionCoverAspect(works = []) {
  const list = Array.isArray(works) ? works.filter(Boolean) : [];
  if (list.length > 0 && list.every((w) => inferDomainFromWork(w) === 'music')) {
    return Object.freeze({ aspect: '1:1', ratio: 1 });
  }
  return Object.freeze({ aspect: '2:3', ratio: 2 / 3 });
}

/**
 * Extrai `{ year, month }` no fuso horário LOCAL (nunca UTC).
 * Strings somente-data (`YYYY-MM-DD`) são interpretadas diretamente sem conversão UTC.
 */
export function parseLocalYearMonth(rawDate) {
  if (!rawDate) return null;
  if (rawDate instanceof Date) {
    if (Number.isNaN(rawDate.getTime())) return null;
    return { year: rawDate.getFullYear(), month: rawDate.getMonth() + 1 };
  }
  const str = String(rawDate).trim();
  if (!str) return null;

  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    return {
      year: Number(dateOnlyMatch[1]),
      month: Number(dateOnlyMatch[2]),
    };
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return {
    year: parsed.getFullYear(),
    month: parsed.getMonth() + 1,
  };
}

export function resolveWorkCompletionLocalYearMonth(work = {}, booksByWorkId = null) {
  if (!work || typeof work !== 'object') return null;
  const domain = inferDomainFromWork(work);
  const linkedBook = booksByWorkId && work.id ? booksByWorkId.get(work.id) : null;

  const candidates =
    domain === 'reading'
      ? [
          work.firstCompletedAt,
          linkedBook?.firstCompletedAt,
          work.completedDate,
          work.completedAt,
          work.concludedAt,
          work.status === 'completed' ? work.updatedAt : null,
          work.createdAt,
        ]
      : [
          work.completedDate,
          work.completedAt,
          work.concludedAt,
          work.firstCompletedAt,
          work.status === 'completed' ? work.updatedAt : null,
          work.createdAt,
        ];

  for (const cand of candidates) {
    const ym = parseLocalYearMonth(cand);
    if (ym) return ym;
  }
  return null;
}

export function filterWorksByMonthYear(
  items = [],
  { year, month, domain = 'all', books = [] } = {}
) {
  const targetYear = Math.round(Number(year) || new Date().getFullYear());
  const targetMonth = Math.max(1, Math.min(12, Math.round(Number(month) || 1)));
  const cleanDomain =
    !domain || domain === 'all' ? 'all' : normalizeDomainId(domain);

  const booksByWorkId = new Map();
  for (const b of Array.isArray(books) ? books : []) {
    if (b?.workId) booksByWorkId.set(b.workId, b);
  }

  return (Array.isArray(items) ? items : []).filter((work) => {
    if (!work || work.inBacklog === false) return false;
    if (cleanDomain !== 'all' && inferDomainFromWork(work) !== cleanDomain) {
      return false;
    }
    const isCompleted =
      work.status === 'completed' ||
      Boolean(work.firstCompletedAt || work.completedDate || work.completedAt || work.concludedAt);
    if (!isCompleted) return false;

    const ym = resolveWorkCompletionLocalYearMonth(work, booksByWorkId);
    return Boolean(ym && ym.year === targetYear && ym.month === targetMonth);
  });
}

export function computeShareMonthReadingHours({
  sessions = [],
  year,
  month,
  prefs = {},
} = {}) {
  const targetYear = Math.round(Number(year) || new Date().getFullYear());
  const targetMonth = Math.max(1, Math.min(12, Math.round(Number(month) || 1)));
  const prefix = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;

  let totalMs = 0;
  let hasEstimated = false;

  for (const sess of Array.isArray(sessions) ? sessions : []) {
    if (!sess) continue;
    const localDate = resolveSessionLocalDate(sess);
    if (!localDate || !localDate.startsWith(prefix)) continue;

    const eff = resolveSessionActiveMs(sess, {
      includeLegacy: prefs.includeLegacyReadingHistory !== false,
    });
    if (eff.activeMs > 0) {
      totalMs += eff.activeMs;
      if (eff.isEstimated) hasEstimated = true;
    }
  }

  const hours = Math.round((totalMs / 3_600_000) * 10) / 10;
  return {
    totalMs,
    hours,
    estimated: hasEstimated,
    formattedHours:
      hours > 0
        ? `${hasEstimated ? '~' : ''}${new Intl.NumberFormat('pt-BR', {
            minimumFractionDigits: hours % 1 === 0 ? 0 : 1,
            maximumFractionDigits: 1,
          }).format(hours)} h`
        : '',
  };
}

export function computeWorksAveragePtBr(works = []) {
  const ratings = (Array.isArray(works) ? works : [])
    .map((w) => formatShareCardRating(w))
    .filter((r) => r.hasRating && r.exactStars !== null);

  if (ratings.length === 0) {
    return { count: 0, averageStars: null, formattedPtBr: '' };
  }
  const avg =
    Math.round(
      (ratings.reduce((acc, r) => acc + r.exactStars, 0) / ratings.length) * 10
    ) / 10;
  return {
    count: ratings.length,
    averageStars: avg,
    formattedPtBr: new Intl.NumberFormat('pt-BR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(avg),
  };
}

export function paginateShareWorks(
  works = [],
  { model = 'mosaic', ratio = 'story', onlyTop12 = false } = {}
) {
  const ratioId = normalizeShareCardRatio(ratio);
  const cleanModel = model === 'list' ? 'list' : 'mosaic';
  let list = (Array.isArray(works) ? works : []).filter(Boolean);

  if (onlyTop12 && list.length > MOSAIC_MAX_PER_PAGE) {
    list = [...list]
      .sort((a, b) => {
        const ra = formatShareCardRating(a);
        const rb = formatShareCardRating(b);
        const scoreDiff = (rb.score100 ?? -1) - (ra.score100 ?? -1);
        if (scoreDiff !== 0) return scoreDiff;
        return String(a?.title || '').localeCompare(String(b?.title || ''), 'pt-BR');
      })
      .slice(0, MOSAIC_MAX_PER_PAGE);
  }

  const pageSize =
    cleanModel === 'list'
      ? LIST_PAGE_CAPACITY[ratioId] || LIST_PAGE_CAPACITY.story
      : MOSAIC_MAX_PER_PAGE;

  if (list.length === 0) {
    return [{ pageIndex: 0, totalPages: 1, pageLabel: '', items: [] }];
  }

  const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
  const pages = [];
  for (let i = 0; i < totalPages; i += 1) {
    pages.push({
      pageIndex: i,
      totalPages,
      pageLabel: totalPages > 1 ? `${i + 1}/${totalPages}` : '',
      items: list.slice(i * pageSize, (i + 1) * pageSize),
    });
  }
  return pages;
}

export function buildCollectionShareHeader({
  title = '',
  works = [],
  domain = 'all',
  readingHours = null,
} = {}) {
  const list = Array.isArray(works) ? works.filter(Boolean) : [];
  const cleanDomain =
    !domain || domain === 'all' ? 'all' : normalizeDomainId(domain);
  const [singular, plural] =
    DOMAIN_PLURAL_UPPER[cleanDomain] || DOMAIN_PLURAL_UPPER.all;
  const countLabel = `${list.length} ${list.length === 1 ? singular : plural}`;
  const avg = computeWorksAveragePtBr(list);

  const parts = [countLabel];
  if (avg.formattedPtBr) {
    parts.push(`MÉDIA ${avg.formattedPtBr}`);
  }
  if (readingHours?.formattedHours) {
    parts.push(`${readingHours.formattedHours.toUpperCase()} LIDAS`);
  }

  return {
    title: String(title || 'COLEÇÃO OMNIPRISM').trim() || 'COLEÇÃO OMNIPRISM',
    subtitle: parts.join(' · '),
    count: list.length,
    averagePtBr: avg.formattedPtBr,
  };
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

function drawCroppedCoverInBox(ctx, img, box) {
  const imgW = img?.naturalWidth || img?.width || 0;
  const imgH = img?.naturalHeight || img?.height || 0;
  if (imgW <= 0 || imgH <= 0) return false;

  const targetRatio = box.width / box.height;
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
  drawRoundedRectPath(ctx, box.x, box.y, box.width, box.height, box.radius);
  ctx.clip();
  ctx.drawImage(img, sx, sy, sw, sh, box.x, box.y, box.width, box.height);
  ctx.restore();
  return true;
}

function drawMiniTypographicCover(ctx, work, box, colors) {
  ctx.save();
  drawRoundedRectPath(ctx, box.x, box.y, box.width, box.height, box.radius);
  ctx.fillStyle = colors.coverFallbackBg;
  ctx.fill();

  const pad = Math.max(10, Math.round(box.width * 0.1));
  const fontSize = Math.max(15, Math.min(30, Math.round(box.width * 0.13)));
  ctx.fillStyle = colors.coverFallbackInk;
  ctx.font = `700 ${fontSize}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapText(
    (s) => ctx.measureText(s).width,
    String(work?.title || 'Sem título'),
    Math.max(40, box.width - pad * 2),
    { maxLines: 3 }
  );
  const lineH = Math.round(fontSize * 1.25);
  const startY = box.y + box.height / 2 - ((lines.length - 1) * lineH) / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, box.x + box.width / 2, startY + idx * lineH);
  });
  ctx.restore();
}

function drawRatingPillOnCover(ctx, rating, box) {
  if (!rating?.hasRating || !rating.formattedNumber) return;
  const fontSize = Math.max(16, Math.min(24, Math.round(box.width * 0.11)));
  const starR = Math.round(fontSize * 0.42);
  ctx.save();
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
  const textW = ctx.measureText(rating.formattedNumber).width;
  const padX = Math.round(fontSize * 0.55);
  const gap = Math.round(fontSize * 0.35);
  const pillW = Math.round(padX * 2 + starR * 2 + gap + textW);
  const pillH = Math.round(fontSize * 1.7);
  const margin = Math.max(8, Math.round(box.width * 0.045));
  const pillX = box.x + box.width - pillW - margin;
  const pillY = box.y + box.height - pillH - margin;

  drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, Math.round(pillH / 2));
  ctx.fillStyle = PILL_BG;
  ctx.fill();

  const starCx = pillX + padX + starR;
  const centerY = pillY + pillH / 2;
  traceStarPath(ctx, starCx, centerY, starR);
  ctx.fillStyle = PILL_INK;
  ctx.fill();

  ctx.fillStyle = PILL_INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(rating.formattedNumber, starCx + starR + gap, centerY + 1);
  ctx.restore();
}

function drawInlineVectorStars(ctx, rating, startX, centerY, outerR, colors) {
  const gap = Math.round(outerR * 0.45);
  const step = outerR * 2 + gap;
  rating.starStates.forEach((starState, idx) => {
    const cx = startX + outerR + idx * step;
    ctx.save();
    traceStarPath(ctx, cx, centerY, outerR);
    ctx.fillStyle = colors.starEmpty;
    ctx.fill();
    ctx.restore();

    if (starState === 'full') {
      ctx.save();
      traceStarPath(ctx, cx, centerY, outerR);
      ctx.fillStyle = colors.starFill;
      ctx.fill();
      ctx.restore();
    } else if (starState === 'half') {
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx - outerR - 1, centerY - outerR - 1, outerR + 1, outerR * 2 + 2);
      ctx.clip();
      traceStarPath(ctx, cx, centerY, outerR);
      ctx.fillStyle = colors.starFill;
      ctx.fill();
      ctx.restore();
    }
  });
  return step * 5 - gap;
}

/**
 * Renderiza uma página do Share Studio (Modelo A: Mosaico ou Modelo B: Lista editorial) no Canvas 2D.
 * Modelo B NÃO desenha linhas divisórias nem grades de tabela.
 */
export function renderCollectionShareCardToCanvas(
  canvas,
  {
    works = [],
    allWorksForStats = null,
    title = 'COLEÇÃO',
    domain = 'all',
    ratio = 'story',
    palette = 'paper',
    model = 'mosaic',
    caption = '',
    pageLabel = '',
    readingHours = null,
    coverImagesById = null,
    customBackground = null,
  } = {}
) {
  const ratioId = normalizeShareCardRatio(ratio);
  const ratioDef = SHARE_CARD_RATIOS[ratioId];
  const paletteId = normalizeShareCardPalette(palette);
  const cleanModel = model === 'list' ? 'list' : 'mosaic';
  const cleanDomain =
    !domain || domain === 'all' ? 'all' : normalizeDomainId(domain);
  const themeDomain = cleanDomain === 'all' ? 'cinema' : cleanDomain;
  const colors = resolveShareCardColors(paletteId, themeDomain, {
    customInkMode: customBackground?.inkMode || 'light',
  });
  const statsPool = Array.isArray(allWorksForStats) ? allWorksForStats : works;
  const header = buildCollectionShareHeader({
    title,
    works: statsPool,
    domain: cleanDomain,
    readingHours,
  });
  const coverAspect = resolveCollectionCoverAspect(works);
  const cleanCaption = clampShareReviewText(caption, SHARE_CARD_MAX_REVIEW_CHARS).trim();

  if (!canvas) {
    return {
      width: ratioDef.width,
      height: ratioDef.height,
      header,
      model: cleanModel,
      coverAspect,
      grid: cleanModel === 'mosaic' ? computeGrid(works.length || 1, ratioId) : null,
    };
  }

  canvas.width = ratioDef.width;
  canvas.height = ratioDef.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const { width, height } = ratioDef;
  const isStory = ratioId === 'story';
  const padX = 76;
  const contentW = width - padX * 2;

  // 1. Fundo sólido ou imagem personalizada com véu
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, width, height);
  if (paletteId === 'custom' && customBackground?.image) {
    try {
      drawCoverCroppedBackground(
        ctx,
        customBackground.image,
        width,
        height,
        customBackground.veilColor || 'rgba(12, 12, 16, 0.56)'
      );
    } catch {
      // Fallback para fundo sólido
    }
  }

  // 2. Cabeçalho editorial forte (título grande + subtítulo tabular)
  let cursorY = isStory ? 132 : 96;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = colors.ink;
  const titleSize = isStory ? 62 : 52;
  ctx.font = `700 ${titleSize}px Georgia, "Times New Roman", serif`;
  const titleLines = wrapText(
    (s) => ctx.measureText(s).width,
    header.title,
    contentW,
    { maxLines: 2 }
  );
  const titleLineH = Math.round(titleSize * 1.15);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, padX, cursorY + idx * titleLineH);
  });
  cursorY += Math.max(1, titleLines.length) * titleLineH + 14;

  ctx.fillStyle = colors.muted;
  ctx.font = `600 ${isStory ? 24 : 22}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
  const subLines = wrapText(
    (s) => ctx.measureText(s).width,
    header.subtitle,
    contentW,
    { maxLines: 1 }
  );
  if (subLines[0]) {
    ctx.fillText(subLines[0], padX, cursorY);
  }
  cursorY += isStory ? 44 : 34;
  ctx.restore();

  // Espaço reservado para legenda opcional e rodapé OMNIPRISM
  const footerHeight = isStory ? 96 : 78;
  const captionBlockHeight = cleanCaption ? (isStory ? 138 : 112) : 0;
  const bodyTop = cursorY;
  const bodyBottom = height - footerHeight - captionBlockHeight;
  const bodyHeight = Math.max(240, bodyBottom - bodyTop);

  // 3. Corpo: Modelo A (Mosaico) ou Modelo B (Lista Editorial sem linhas divisórias)
  let grid = null;
  if (cleanModel === 'mosaic' && works.length > 0) {
    grid = computeGrid(works.length, ratioId);
    const gap = grid.cols >= 4 ? 18 : 24;
    const maxCellW = (contentW - gap * (grid.cols - 1)) / grid.cols;
    const maxCellH = (bodyHeight - gap * (grid.rows - 1)) / grid.rows;
    let tileW = maxCellW;
    let tileH = tileW / coverAspect.ratio;
    if (tileH > maxCellH) {
      tileH = maxCellH;
      tileW = tileH * coverAspect.ratio;
    }
    tileW = Math.floor(tileW);
    tileH = Math.floor(tileH);

    const totalGridW = tileW * grid.cols + gap * (grid.cols - 1);
    const totalGridH = tileH * grid.rows + gap * (grid.rows - 1);
    const startX = Math.round(padX + (contentW - totalGridW) / 2);
    const startY = Math.round(bodyTop + (bodyHeight - totalGridH) / 2);

    works.slice(0, MOSAIC_MAX_PER_PAGE).forEach((work, idx) => {
      const col = idx % grid.cols;
      const row = Math.floor(idx / grid.cols);
      const box = {
        x: startX + col * (tileW + gap),
        y: startY + row * (tileH + gap),
        width: tileW,
        height: tileH,
        radius: 14,
      };
      const loadedImg = coverImagesById?.get?.(work.id) || null;
      let drew = false;
      if (loadedImg) {
        try {
          drew = drawCroppedCoverInBox(ctx, loadedImg, box);
        } catch {
          drew = false;
        }
      }
      if (!drew) {
        drawMiniTypographicCover(ctx, work, box, colors);
      }
      const rating = formatShareCardRating(work);
      drawRatingPillOnCover(ctx, rating, box);
    });
  } else if (cleanModel === 'list' && works.length > 0) {
    const cap = LIST_PAGE_CAPACITY[ratioId] || LIST_PAGE_CAPACITY.story;
    const rows = works.slice(0, cap);
    const rowGap = isStory ? 28 : 22;
    const maxRowH = Math.floor((bodyHeight - rowGap * Math.max(0, rows.length - 1)) / Math.max(1, rows.length));
    const thumbH = Math.max(96, Math.min(isStory ? 176 : 154, maxRowH));
    const thumbW = Math.round(thumbH * coverAspect.ratio);
    const totalListH = rows.length * thumbH + Math.max(0, rows.length - 1) * rowGap;
    const startY = Math.round(bodyTop + (bodyHeight - totalListH) / 2);

    rows.forEach((work, idx) => {
      const rowY = startY + idx * (thumbH + rowGap);
      const box = {
        x: padX,
        y: rowY,
        width: thumbW,
        height: thumbH,
        radius: 12,
      };
      const loadedImg = coverImagesById?.get?.(work.id) || null;
      let drew = false;
      if (loadedImg) {
        try {
          drew = drawCroppedCoverInBox(ctx, loadedImg, box);
        } catch {
          drew = false;
        }
      }
      if (!drew) {
        drawMiniTypographicCover(ctx, work, box, colors);
      }

      const textX = padX + thumbW + 28;
      const textMaxW = Math.max(180, width - padX - textX);
      const rating = formatShareCardRating(work);
      const creator = String(
        work.creator || work.author || work.director || work.studio || ''
      ).trim();

      let innerY = rowY + Math.round(thumbH * 0.24);
      ctx.save();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';

      // Título em tipografia editorial forte
      ctx.fillStyle = colors.ink;
      const itemTitleSize = isStory ? 34 : 30;
      ctx.font = `700 ${itemTitleSize}px Georgia, "Times New Roman", serif`;
      const itemTitleLines = wrapText(
        (s) => ctx.measureText(s).width,
        String(work.title || 'Sem título'),
        textMaxW,
        { maxLines: 1 }
      );
      ctx.fillText(itemTitleLines[0] || '', textX, innerY);
      innerY += Math.round(itemTitleSize * 1.08);

      // Autor / artista / diretor discreto
      if (creator) {
        ctx.fillStyle = colors.muted;
        const creatorSize = isStory ? 23 : 21;
        ctx.font = `500 ${creatorSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
        const creatorLines = wrapText(
          (s) => ctx.measureText(s).width,
          creator,
          textMaxW,
          { maxLines: 1 }
        );
        ctx.fillText(creatorLines[0] || '', textX, innerY);
        innerY += Math.round(creatorSize * 1.25);
      }

      // Estrelas vetoriais + nota numérica pt-BR ao lado (sem divisórias!)
      if (rating.hasRating) {
        const starR = isStory ? 13 : 12;
        const starsW = drawInlineVectorStars(ctx, rating, textX, innerY, starR, colors);
        ctx.fillStyle = colors.ink;
        ctx.textBaseline = 'middle';
        ctx.font = `700 ${isStory ? 25 : 23}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
        ctx.fillText(rating.formattedNumber, textX + starsW + 14, innerY + 1);
      }
      ctx.restore();
    });
  }

  // 4. Legenda opcional (até 140 caracteres, quebra estrita por grafema)
  if (cleanCaption) {
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colors.ink;
    const capFontSize = isStory ? 28 : 24;
    const capLineH = isStory ? 38 : 32;
    ctx.font = `400 ${capFontSize}px Georgia, "Times New Roman", serif`;
    const capLines = wrapText(
      (s) => ctx.measureText(s).width,
      cleanCaption,
      contentW,
      { maxLines: 3 }
    );
    const capStartY = bodyBottom + (isStory ? 38 : 30);
    capLines.forEach((line, idx) => {
      ctx.fillText(line, padX, capStartY + idx * capLineH);
    });
    ctx.restore();
  }

  // 5. Rodapé discreto OMNIPRISM + paginação (1/2, 2/2)
  ctx.save();
  ctx.fillStyle = colors.muted;
  ctx.font = `600 ${isStory ? 22 : 20}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
  ctx.textBaseline = 'middle';
  const footerY = height - (isStory ? 48 : 40);
  ctx.textAlign = 'left';
  ctx.fillText('OMNIPRISM', padX, footerY);
  if (pageLabel) {
    ctx.textAlign = 'right';
    ctx.fillText(pageLabel, width - padX, footerY);
  }
  ctx.restore();

  return {
    width,
    height,
    header,
    model: cleanModel,
    coverAspect,
    grid,
  };
}

export function buildCollectionShareFilename(title = 'colecao', ratio = 'story', pageIndex = 0, totalPages = 1) {
  const slug = String(title || 'colecao')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42);
  const ratioId = normalizeShareCardRatio(ratio);
  const pageSuffix = totalPages > 1 ? `-${pageIndex + 1}de${totalPages}` : '';
  return `omniprism-${slug || 'colecao'}-${ratioId}${pageSuffix}.png`;
}

/**
 * Compartilha arquivos PNG via Web Share API checando `navigator.canShare({ files })` ANTES de `navigator.share`.
 * Caso indisponível ou recusado pelo navegador, cai automaticamente para download de todos os PNGs.
 */
export async function shareOrDownloadPngFiles(
  entries = [],
  { title = 'OmniPrism', navigatorImpl = null, downloadFn = null } = {}
) {
  const list = (Array.isArray(entries) ? entries : []).filter((e) => e?.blob && e?.filename);
  if (list.length === 0) return { mode: 'empty', count: 0 };

  const nav = navigatorImpl || (typeof navigator !== 'undefined' ? navigator : null);
  const canConstructFile = typeof File === 'function';

  if (nav && typeof nav.share === 'function' && canConstructFile) {
    const files = list.map(
      (entry) => new File([entry.blob], entry.filename, { type: 'image/png' })
    );
    const canShareFiles =
      typeof nav.canShare === 'function' && nav.canShare({ files });
    if (canShareFiles) {
      try {
        await nav.share({ files, title });
        return { mode: 'shared', count: files.length };
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { mode: 'aborted', count: 0 };
        }
        // Fallback para download
      }
    }
  }

  const doDownload =
    typeof downloadFn === 'function'
      ? downloadFn
      : (blob, filename) => {
          if (typeof document === 'undefined' || typeof URL === 'undefined') return;
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        };

  for (const entry of list) {
    doDownload(entry.blob, entry.filename);
  }
  return { mode: 'downloaded', count: list.length };
}
