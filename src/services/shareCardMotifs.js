/**
 * Motivos Decorativos Determinísticos por Mundo do Cartão Glass (OmniPrism — Parte 2).
 *
 * - PRNG determinístico: FNV-1a (32-bit) + mulberry32 semeado por `id|título`
 * - Caixa fixa padrão: 343 × 43 px, 100% dentro dos limites da caixa
 * - Peso visual uniforme nos 4 mundos: área preenchida garantida entre 30% e 45% da caixa
 *   - Música: onda sonora suave (barras de 3.5px com envelope contínuo)
 *   - Cinema e Séries: fita de filme (perfurações arredondadas + 1 quadro em destaque pela semente)
 *   - Leitura: ~28 lombadas (larguras 5–11px, alturas 60–100%, opacidades 0.30–0.55, base alinhada)
 *   - Games: equalizador 8 bits (blocos 5×5px com espaço 2px, bloco do topo mais claro)
 * - Marca vetorial própria do OmniPrism (ZERO logos de terceiros)
 */

import { normalizeDomainId } from '../config/domainConfig.js';

function traceMotifRoundedRect(ctx, x, y, width, height, radius = 0) {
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

export const MOTIF_DEFAULT_WIDTH = 343;
export const MOTIF_DEFAULT_HEIGHT = 43;

/**
 * Hash FNV-1a 32-bit determinístico.
 */
export function fnv1a32(input = '') {
  const str = String(input ?? '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * PRNG determinístico Mulberry32 retornando floats em [0, 1).
 */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildMusicMotifShapes(rand, width, height) {
  const barW = 3.5;
  const gap = 3.1;
  const step = barW + gap;
  const count = Math.max(12, Math.floor((width + gap) / step));
  const totalW = count * step - gap;
  const startX = (width - totalW) / 2;

  const phase1 = rand() * Math.PI * 2;
  const phase2 = rand() * Math.PI * 2;
  const freq1 = 2.4 + rand() * 1.6;
  const freq2 = 5.2 + rand() * 2.2;

  const minH = Math.max(6, height * 0.16);
  const maxH = height - 2;

  const rawHeights = [];
  for (let i = 0; i < count; i += 1) {
    const t = count > 1 ? i / (count - 1) : 0.5;
    const envelope = 0.28 + 0.72 * Math.sin(Math.PI * t) ** 0.7;
    const wave =
      0.66 +
      0.22 * Math.sin(t * Math.PI * freq1 + phase1) +
      0.12 * Math.cos(t * Math.PI * freq2 + phase2);
    const h = Math.max(minH, Math.min(maxH, height * envelope * wave));
    rawHeights.push(h);
  }

  // Ajusta ganho suave para manter área preenchida consistentemente em ~37% (dentro de 30–45%)
  const targetArea = width * height * 0.37;
  const currentArea = rawHeights.reduce((acc, h) => acc + barW * h, 0);
  const gain = currentArea > 0 ? targetArea / currentArea : 1;

  const shapes = [];
  for (let i = 0; i < count; i += 1) {
    const h = Math.max(minH, Math.min(maxH, rawHeights[i] * gain));
    const x = startX + i * step;
    const y = (height - h) / 2;
    const t = count > 1 ? i / (count - 1) : 0.5;
    const alpha = Number((0.36 + 0.18 * Math.sin(Math.PI * t)).toFixed(3));
    shapes.push({
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      w: barW,
      h: Number(h.toFixed(2)),
      r: barW / 2,
      alpha,
    });
  }
  return shapes;
}

function buildCinemaMotifShapes(rand, width, height) {
  const shapes = [];
  const marginX = 1;
  const stripW = width - marginX * 2;
  const outerRailH = 2.5;
  const holeBandH = 5.0;
  const innerRailH = 2.0;

  const topOuterY = 0;
  const topHoleY = topOuterY + outerRailH;
  const topInnerY = topHoleY + holeBandH;

  const botOuterY = height - outerRailH;
  const botHoleY = botOuterY - holeBandH;
  const botInnerY = botHoleY - innerRailH;

  const frameTopY = topInnerY + innerRailH;
  const frameH = Math.max(8, botInnerY - frameTopY);

  // Trilhos horizontais da fita (sem sobreposição)
  shapes.push({ x: marginX, y: topOuterY, w: stripW, h: outerRailH, r: 1, alpha: 0.44 });
  shapes.push({ x: marginX, y: topInnerY, w: stripW, h: innerRailH, r: 0.5, alpha: 0.42 });
  shapes.push({ x: marginX, y: botInnerY, w: stripW, h: innerRailH, r: 0.5, alpha: 0.42 });
  shapes.push({ x: marginX, y: botOuterY, w: stripW, h: outerRailH, r: 1, alpha: 0.44 });

  // Divisórias entre as perfurações arredondadas (24 pilares superiores + 24 inferiores)
  const toothCount = 24;
  const toothW = 4.8;
  const toothStep = (stripW - toothW) / (toothCount - 1);
  for (let i = 0; i < toothCount; i += 1) {
    const tx = marginX + i * toothStep;
    shapes.push({
      x: Number(tx.toFixed(2)),
      y: topHoleY,
      w: toothW,
      h: holeBandH,
      r: 1.2,
      alpha: 0.44,
    });
    shapes.push({
      x: Number(tx.toFixed(2)),
      y: botHoleY,
      w: toothW,
      h: holeBandH,
      r: 1.2,
      alpha: 0.44,
    });
  }

  // 7 quadros de filme com divisórias verticais + 1 quadro em destaque escolhido pela semente
  const frameCount = 7;
  const mullionW = 3.2;
  const cellSpan = (stripW - mullionW) / frameCount;
  const highlightIndex = Math.floor(rand() * frameCount);

  for (let i = 0; i <= frameCount; i += 1) {
    const mx = marginX + i * cellSpan;
    shapes.push({
      x: Number(mx.toFixed(2)),
      y: frameTopY,
      w: mullionW,
      h: frameH,
      r: 0.6,
      alpha: 0.46,
    });
  }

  // Quadro em destaque (100% interno à célula, sem tocar nas divisórias)
  const insetX = 3;
  const insetY = 2.5;
  const hlX = marginX + highlightIndex * cellSpan + mullionW + insetX;
  const hlW = Math.max(8, cellSpan - mullionW - insetX * 2);
  const hlY = frameTopY + insetY;
  const hlH = Math.max(6, frameH - insetY * 2);
  shapes.push({
    x: Number(hlX.toFixed(2)),
    y: Number(hlY.toFixed(2)),
    w: Number(hlW.toFixed(2)),
    h: Number(hlH.toFixed(2)),
    r: 3,
    alpha: 0.78,
    highlight: true,
    frameIndex: highlightIndex,
  });

  return shapes;
}

function buildReadingMotifShapes(rand, width, height) {
  const count = 28;
  const minW = 5;
  const maxW = 11;
  const minH = height * 0.6;
  const maxH = height;

  const spines = [];
  for (let i = 0; i < count; i += 1) {
    // Distribuição natural de lombadas finas, médias e grossas dentro de 5–11px
    const w = 5 + rand() * 3.4;
    const h = minH + rand() * (maxH - minH);
    const alpha = 0.3 + rand() * 0.25; // 0.30..0.55
    spines.push({ w, h, alpha });
  }

  // Garante largura total cabendo com folga e área preenchida alvo em ~39% (dentro de 30–45%)
  const boxArea = width * height;
  const targetArea = boxArea * 0.39;
  const currentArea = spines.reduce((acc, s) => acc + s.w * s.h, 0);
  const widthScale = currentArea > 0 ? targetArea / currentArea : 1;

  for (const s of spines) {
    s.w = Math.max(minW, Math.min(maxW, s.w * widthScale));
  }

  // Verifica espaçamento mínimo de 2px entre lombadas
  const minGap = 2.4;
  let sumW = spines.reduce((acc, s) => acc + s.w, 0);
  const maxSumW = width - (count - 1) * minGap - 4;
  if (sumW > maxSumW) {
    const shrink = maxSumW / sumW;
    for (const s of spines) {
      s.w = Math.max(minW, s.w * shrink);
    }
    sumW = spines.reduce((acc, s) => acc + s.w, 0);
  }

  const gap = Math.min(5.5, (width - 4 - sumW) / Math.max(1, count - 1));
  const totalSpan = sumW + gap * (count - 1);
  let cursorX = (width - totalSpan) / 2;

  const shapes = [];
  for (const s of spines) {
    const w = Number(s.w.toFixed(2));
    const h = Number(s.h.toFixed(2));
    const y = Number((height - h).toFixed(2));
    shapes.push({
      x: Number(cursorX.toFixed(2)),
      y,
      w,
      h,
      r: 1.5,
      alpha: Number(s.alpha.toFixed(3)),
    });
    cursorX += s.w + gap;
  }

  return shapes;
}

function buildGamesMotifShapes(rand, width, height) {
  const block = 5;
  const gap = 2;
  const step = block + gap;
  const cols = Math.max(10, Math.floor((width + gap) / step));
  const maxRows = Math.max(2, Math.floor((height + gap) / step));
  const totalW = cols * step - gap;
  const startX = (width - totalW) / 2;
  const bottomY = height - 1;

  const phase = rand() * Math.PI * 2;
  const colHeights = [];
  for (let c = 0; c < cols; c += 1) {
    const t = cols > 1 ? c / (cols - 1) : 0.5;
    const baseWave = 3.2 + 1.5 * Math.sin(t * Math.PI * 3.5 + phase) + (rand() - 0.5) * 2.2;
    const rows = Math.max(2, Math.min(maxRows, Math.round(baseWave)));
    colHeights.push(rows);
  }

  // Ajusta contagem total de blocos para garantir área preenchida dentro de [33%, 42%]
  const boxArea = width * height;
  const minBlocks = Math.ceil((boxArea * 0.33) / (block * block));
  const maxBlocks = Math.floor((boxArea * 0.42) / (block * block));
  let totalBlocks = colHeights.reduce((acc, n) => acc + n, 0);

  let guard = 0;
  while (totalBlocks < minBlocks && guard < 200) {
    const idx = Math.floor(rand() * cols);
    if (colHeights[idx] < maxRows) {
      colHeights[idx] += 1;
      totalBlocks += 1;
    }
    guard += 1;
  }
  guard = 0;
  while (totalBlocks > maxBlocks && guard < 200) {
    const idx = Math.floor(rand() * cols);
    if (colHeights[idx] > 2) {
      colHeights[idx] -= 1;
      totalBlocks -= 1;
    }
    guard += 1;
  }

  const shapes = [];
  for (let c = 0; c < cols; c += 1) {
    const rows = colHeights[c];
    const x = Number((startX + c * step).toFixed(2));
    for (let r = 0; r < rows; r += 1) {
      const y = Number((bottomY - (r + 1) * block - r * gap).toFixed(2));
      const isTop = r === rows - 1;
      shapes.push({
        x,
        y,
        w: block,
        h: block,
        r: 1,
        alpha: isTop ? 0.78 : 0.42,
        isTopBlock: isTop,
      });
    }
  }

  return shapes;
}

/**
 * Gera a geometria determinística do motivo de rodapé para o mundo informado.
 * 100% puro, testável sem canvas, com área preenchida garantida em [30%, 45%].
 */
export function generateMotifGeometry(
  domain = 'cinema',
  seedKey = '',
  { width = MOTIF_DEFAULT_WIDTH, height = MOTIF_DEFAULT_HEIGHT } = {}
) {
  const cleanDomain = normalizeDomainId(domain);
  const w = Math.max(40, Number(width) || MOTIF_DEFAULT_WIDTH);
  const h = Math.max(16, Number(height) || MOTIF_DEFAULT_HEIGHT);
  const seed = fnv1a32(`${cleanDomain}|${String(seedKey || 'omniprism')}`);
  const rand = mulberry32(seed);

  let shapes;
  if (cleanDomain === 'music') {
    shapes = buildMusicMotifShapes(rand, w, h);
  } else if (cleanDomain === 'reading') {
    shapes = buildReadingMotifShapes(rand, w, h);
  } else if (cleanDomain === 'games') {
    shapes = buildGamesMotifShapes(rand, w, h);
  } else {
    shapes = buildCinemaMotifShapes(rand, w, h);
  }

  const boxArea = w * h;
  const filledArea = shapes.reduce((acc, s) => acc + Math.max(0, s.w) * Math.max(0, s.h), 0);
  const fillRatio = boxArea > 0 ? filledArea / boxArea : 0;

  return {
    domain: cleanDomain,
    seed,
    width: w,
    height: h,
    shapes,
    boxArea,
    filledArea: Number(filledArea.toFixed(2)),
    fillRatio: Number(fillRatio.toFixed(4)),
  };
}

/**
 * Desenha o motivo determinístico dentro de `rect` (`{ x, y, width, height }`) no Canvas 2D.
 */
export function drawShareCardMotif(ctx, rect, motifSpec = {}) {
  if (!ctx || !rect) return null;
  const geom = generateMotifGeometry(motifSpec.domain || 'cinema', motifSpec.seedKey || '', {
    width: rect.width,
    height: rect.height,
  });

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();

  for (const s of geom.shapes) {
    ctx.fillStyle = `rgba(255, 255, 255, ${s.alpha})`;
    if (s.r && s.r > 0) {
      traceMotifRoundedRect(ctx, rect.x + s.x, rect.y + s.y, s.w, s.h, s.r);
      ctx.fill();
    } else {
      ctx.fillRect(rect.x + s.x, rect.y + s.y, s.w, s.h);
    }
  }

  ctx.restore();
  return geom;
}

/**
 * Desenha a marca vetorial própria do OmniPrism (prisma geométrico minimalista — ZERO logos de terceiros).
 */
export function drawOmniPrismFooterMark(ctx, cx, cy, size = 20) {
  if (!ctx) return;
  const r = size / 2;
  ctx.save();

  // Círculo sutil translúcido
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Triângulo/prisma central
  const pr = r * 0.56;
  ctx.beginPath();
  ctx.moveTo(cx, cy - pr);
  ctx.lineTo(cx + pr * 0.92, cy + pr * 0.72);
  ctx.lineTo(cx - pr * 0.92, cy + pr * 0.72);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.fill();

  ctx.restore();
}
