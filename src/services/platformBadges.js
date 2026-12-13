/**
 * Resolvedor e Renderizador Canvas 2D de Emblemas Vetoriais Coloridos de Plataforma & Mídia
 * estilo mini-ícone iOS (squircle) para os 4 mundos (OmniPrism v2.13.0).
 *
 * Zero PNG externo (zero risco de tainted canvas) e zero emoji.
 */

import { normalizeDomainId } from '../config/domainConfig.js';

export const WORLD_WHERE_LABELS = Object.freeze({
  cinema: 'Assistido no:',
  reading: 'Lido no:',
  games: 'Jogado no:',
  music: 'Ouvido no:',
});

export function getWhereConsumedLabel(domain = 'cinema') {
  const clean = normalizeDomainId(domain);
  return WORLD_WHERE_LABELS[clean] || WORLD_WHERE_LABELS.cinema;
}

export function formatWhereConsumedPhrase(platformText = '', domain = 'cinema') {
  const clean = String(platformText || '').trim();
  if (!clean) return '';
  return `${getWhereConsumedLabel(domain)} ${clean}`;
}

export const PLATFORM_BADGE_CATALOG = Object.freeze({
  // Cinema / Séries / Anime
  netflix: Object.freeze({
    id: 'netflix',
    domain: 'cinema',
    label: 'Netflix',
    bgColor: 'rgb(20, 20, 20)',
    accentColor: 'rgb(229, 9, 20)',
    fgColor: 'rgb(229, 9, 20)',
    glyph: 'netflix-n',
    aliases: Object.freeze(['netflix']),
  }),
  youtube: Object.freeze({
    id: 'youtube',
    domain: 'cinema',
    label: 'YouTube',
    bgColor: 'rgb(255, 0, 0)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'play-triangle',
    aliases: Object.freeze(['youtube', 'yt']),
  }),
  prime_video: Object.freeze({
    id: 'prime_video',
    domain: 'cinema',
    label: 'Prime Video',
    bgColor: 'rgb(0, 168, 225)',
    accentColor: 'rgb(15, 23, 42)',
    fgColor: 'rgb(15, 23, 42)',
    glyph: 'smile-arc',
    aliases: Object.freeze(['prime video', 'amazon prime', 'prime']),
  }),
  disney_plus: Object.freeze({
    id: 'disney_plus',
    domain: 'cinema',
    label: 'Disney+',
    bgColor: 'rgb(17, 60, 207)',
    accentColor: 'rgb(125, 211, 252)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'luminous-arc',
    aliases: Object.freeze(['disney+', 'disney plus', 'disney']),
  }),
  max_hbo: Object.freeze({
    id: 'max_hbo',
    domain: 'cinema',
    label: 'Max / HBO',
    bgColor: 'rgb(88, 34, 180)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'hbo-orb',
    aliases: Object.freeze(['max', 'hbo max', 'hbo', 'max / hbo']),
  }),
  crunchyroll: Object.freeze({
    id: 'crunchyroll',
    domain: 'cinema',
    label: 'Crunchyroll',
    bgColor: 'rgb(244, 117, 33)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'crunchyroll-eye',
    aliases: Object.freeze(['crunchyroll', 'crunchy']),
  }),
  imax: Object.freeze({
    id: 'imax',
    domain: 'cinema',
    label: 'IMAX',
    bgColor: 'rgb(0, 87, 184)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'screen-ticket',
    aliases: Object.freeze(['imax']),
  }),
  cinema: Object.freeze({
    id: 'cinema',
    domain: 'cinema',
    label: 'Cinema',
    bgColor: 'rgb(217, 119, 6)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'screen-ticket',
    aliases: Object.freeze(['cinema', 'sala de cinema', 'teatral', 'cine']),
  }),

  // Games
  steam: Object.freeze({
    id: 'steam',
    domain: 'games',
    label: 'Steam',
    bgColor: 'rgb(23, 26, 33)',
    accentColor: 'rgb(102, 192, 244)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'steam-piston',
    aliases: Object.freeze(['steam', 'steam deck']),
  }),
  epic_games: Object.freeze({
    id: 'epic_games',
    domain: 'games',
    label: 'Epic Games',
    bgColor: 'rgb(18, 18, 18)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'epic-shield',
    aliases: Object.freeze(['epic games', 'epic']),
  }),
  ps1: Object.freeze({
    id: 'ps1',
    domain: 'games',
    label: 'PS1',
    bgColor: 'rgb(209, 213, 219)',
    accentColor: 'rgb(223, 0, 36)',
    fgColor: 'rgb(223, 0, 36)',
    colors: Object.freeze([
      'rgb(223, 0, 36)',
      'rgb(243, 195, 0)',
      'rgb(0, 172, 159)',
      'rgb(46, 109, 180)',
    ]),
    glyph: 'ps1-retro',
    aliases: Object.freeze(['ps1', 'psx', 'playstation 1', 'duckstation']),
  }),
  ps2: Object.freeze({
    id: 'ps2',
    domain: 'games',
    label: 'PCSX2 / PS2',
    bgColor: 'rgb(10, 17, 40)',
    accentColor: 'rgb(37, 99, 235)',
    fgColor: 'rgb(37, 99, 235)',
    glyph: 'ps2-bars',
    aliases: Object.freeze(['ps2', 'pcsx2', 'playstation 2', 'pcsx2 / ps2']),
  }),
  ps4_ps5: Object.freeze({
    id: 'ps4_ps5',
    domain: 'games',
    label: 'PS5 / PS4',
    bgColor: 'rgb(0, 67, 156)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'ps-modern',
    aliases: Object.freeze(['ps5', 'ps4', 'ps3', 'playstation 5', 'playstation 4', 'playstation']),
  }),
  xbox: Object.freeze({
    id: 'xbox',
    domain: 'games',
    label: 'Xbox',
    bgColor: 'rgb(16, 124, 16)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'xbox-sphere',
    aliases: Object.freeze(['xbox', 'xbox series', 'xbox one', 'game pass', 'xcloud']),
  }),
  switch_emu: Object.freeze({
    id: 'switch_emu',
    domain: 'games',
    label: 'Switch',
    bgColor: 'rgb(230, 0, 18)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'switch-joy',
    aliases: Object.freeze(['switch', 'nintendo switch', 'emulador', 'retroarch', 'dolphin', 'ppsspp', 'yuzu', 'ryujinx']),
  }),

  // Livros
  kindle: Object.freeze({
    id: 'kindle',
    domain: 'reading',
    label: 'Kindle',
    bgColor: 'rgb(26, 143, 227)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'ereader-screen',
    aliases: Object.freeze(['kindle', 'amazon kindle', 'paperwhite']),
  }),
  xteink: Object.freeze({
    id: 'xteink',
    domain: 'reading',
    label: 'Xteink',
    bgColor: 'rgb(17, 24, 39)',
    accentColor: 'rgb(226, 232, 240)',
    fgColor: 'rgb(241, 245, 249)',
    glyph: 'xteink-frame',
    aliases: Object.freeze(['xteink', 'xteink x4', 'xteink x4 pro', 'e-ink', 'eink']),
  }),
  fisico: Object.freeze({
    id: 'fisico',
    domain: 'reading',
    label: 'Físico',
    bgColor: 'rgb(180, 83, 9)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'open-book',
    aliases: Object.freeze(['fisico', 'físico', 'livro fisico', 'livro físico', 'capa dura', 'brochura', 'papel']),
  }),

  // Música
  youtube_music: Object.freeze({
    id: 'youtube_music',
    domain: 'music',
    label: 'YouTube Music',
    bgColor: 'rgb(255, 0, 0)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'yt-music-disc',
    aliases: Object.freeze(['youtube music', 'yt music']),
  }),
  spotify: Object.freeze({
    id: 'spotify',
    domain: 'music',
    label: 'Spotify',
    bgColor: 'rgb(29, 185, 84)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'spotify-waves',
    aliases: Object.freeze(['spotify']),
  }),
  apple_music: Object.freeze({
    id: 'apple_music',
    domain: 'music',
    label: 'Apple Music',
    bgColor: 'rgb(250, 36, 60)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'music-note',
    aliases: Object.freeze(['apple music', 'itunes']),
  }),
  deezer: Object.freeze({
    id: 'deezer',
    domain: 'music',
    label: 'Deezer',
    bgColor: 'rgb(162, 56, 255)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'equalizer-bars',
    aliases: Object.freeze(['deezer']),
  }),
  vinil: Object.freeze({
    id: 'vinil',
    domain: 'music',
    label: 'Vinil',
    bgColor: 'rgb(31, 41, 55)',
    accentColor: 'rgb(245, 158, 11)',
    fgColor: 'rgb(245, 158, 11)',
    glyph: 'vinyl-disc',
    aliases: Object.freeze(['vinil', 'vinyl', 'lp', 'vitrola', 'toca-discos']),
  }),
});

export const WORLD_PLATFORM_PRESETS = Object.freeze({
  cinema: Object.freeze([
    { id: 'netflix', value: 'Netflix' },
    { id: 'cinema', value: 'Cinema' },
    { id: 'imax', value: 'IMAX' },
    { id: 'youtube', value: 'YouTube' },
    { id: 'prime_video', value: 'Prime Video' },
    { id: 'disney_plus', value: 'Disney+' },
    { id: 'max_hbo', value: 'Max / HBO' },
    { id: 'crunchyroll', value: 'Crunchyroll' },
  ]),
  games: Object.freeze([
    { id: 'steam', value: 'Steam' },
    { id: 'pcsx2', badgeId: 'ps2', value: 'PCSX2' },
    { id: 'ps1', value: 'PS1' },
    { id: 'ps2', value: 'PS2' },
    { id: 'ps4_ps5', value: 'PS5' },
    { id: 'epic_games', value: 'Epic Games' },
    { id: 'xbox', value: 'Xbox' },
    { id: 'switch_emu', value: 'Switch' },
    { id: 'emulador', badgeId: 'switch_emu', value: 'Emulador' },
  ]),
  reading: Object.freeze([
    { id: 'kindle', value: 'Kindle' },
    { id: 'xteink', value: 'Xteink' },
    { id: 'fisico', value: 'Físico' },
  ]),
  music: Object.freeze([
    { id: 'spotify', value: 'Spotify' },
    { id: 'youtube_music', value: 'YouTube Music' },
    { id: 'apple_music', value: 'Apple Music' },
    { id: 'deezer', value: 'Deezer' },
    { id: 'vinil', value: 'Vinil' },
  ]),
});

const WORLD_FALLBACK_BADGES = Object.freeze({
  cinema: Object.freeze({
    id: 'custom-cinema',
    domain: 'cinema',
    label: 'Cinema',
    bgColor: 'rgb(217, 119, 6)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'world-cinema',
    isFallback: true,
  }),
  reading: Object.freeze({
    id: 'custom-reading',
    domain: 'reading',
    label: 'Leitura',
    bgColor: 'rgb(16, 185, 129)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'open-book',
    isFallback: true,
  }),
  games: Object.freeze({
    id: 'custom-games',
    domain: 'games',
    label: 'Games',
    bgColor: 'rgb(139, 92, 246)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'world-games',
    isFallback: true,
  }),
  music: Object.freeze({
    id: 'custom-music',
    domain: 'music',
    label: 'Música',
    bgColor: 'rgb(244, 63, 94)',
    accentColor: 'rgb(255, 255, 255)',
    fgColor: 'rgb(255, 255, 255)',
    glyph: 'music-note',
    isFallback: true,
  }),
});

function normalizeSearchText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function getWorldPlatformPresets(domain = 'cinema') {
  const clean = normalizeDomainId(domain);
  const presets = WORLD_PLATFORM_PRESETS[clean] || WORLD_PLATFORM_PRESETS.cinema;
  return presets.map((p) => {
    const badge = PLATFORM_BADGE_CATALOG[p.badgeId || p.id] || WORLD_FALLBACK_BADGES[clean];
    return {
      id: p.id,
      value: p.value,
      badge,
    };
  });
}

/**
 * Resolve o emblema colorido correspondente ao texto digitado/escolhido pelo usuário.
 * Verifica primeiro correspondências mais específicas (ex.: "YouTube Music" antes de "YouTube",
 * "IMAX" antes de "Cinema") e cai no emblema vetorial colorido do mundo para locais personalizados.
 */
export function resolvePlatformBadge(rawText = '', domain = 'cinema') {
  const cleanDomain = normalizeDomainId(domain);
  const norm = normalizeSearchText(rawText);
  const whereLabel = getWhereConsumedLabel(cleanDomain);

  if (!norm) {
    return { ...WORLD_FALLBACK_BADGES[cleanDomain], whereLabel };
  }

  // Ordem determinística: mais específicos primeiro (ex.: youtube_music antes de youtube; imax antes de cinema)
  const orderedIds = [
    'youtube_music',
    'imax',
    'netflix',
    'prime_video',
    'disney_plus',
    'max_hbo',
    'crunchyroll',
    'youtube',
    'cinema',
    'steam',
    'epic_games',
    'ps1',
    'ps2',
    'ps4_ps5',
    'xbox',
    'switch_emu',
    'kindle',
    'xteink',
    'fisico',
    'spotify',
    'apple_music',
    'deezer',
    'vinil',
  ];

  for (const id of orderedIds) {
    const spec = PLATFORM_BADGE_CATALOG[id];
    if (!spec) continue;
    for (const alias of spec.aliases) {
      const cleanAlias = normalizeSearchText(alias);
      if (!cleanAlias) continue;
      if (norm === cleanAlias) {
        return { ...spec, isFallback: false, whereLabel };
      }
      // Palavra/token completo para evitar falsos positivos (ex.: "max" em "imax")
      const escaped = cleanAlias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const tokenRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
      if (tokenRe.test(norm)) {
        return { ...spec, isFallback: false, whereLabel };
      }
    }
  }

  return {
    ...(WORLD_FALLBACK_BADGES[cleanDomain] || WORLD_FALLBACK_BADGES.cinema),
    isFallback: true,
    whereLabel,
  };
}

function traceSquirclePath(ctx, x, y, size) {
  const r = size * 0.26;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + size - r, y);
  ctx.quadraticCurveTo(x + size, y, x + size, y + r);
  ctx.lineTo(x + size, y + size - r);
  ctx.quadraticCurveTo(x + size, y + size, x + size - r, y + size);
  ctx.lineTo(x + r, y + size);
  ctx.quadraticCurveTo(x, y + size, x, y + size - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Desenha o emblema colorido estilo mini-ícone iOS (squircle) no Canvas 2D.
 * 100% vetorial, zero PNG externo, zero emoji.
 */
export function drawPlatformSquircleBadge(ctx, badge, x, y, size = 26) {
  if (!ctx || !badge) return;
  const s = Math.max(12, Number(size) || 26);
  const cx = x + s / 2;
  const cy = y + s / 2;

  ctx.save();
  traceSquirclePath(ctx, x, y, s);
  ctx.fillStyle = badge.bgColor || 'rgb(30, 41, 59)';
  ctx.fill();

  // Contorno sutil estilo iOS squircle
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = Math.max(0.8, s * 0.035);
  ctx.stroke();

  const glyph = badge.glyph || 'world-cinema';
  ctx.fillStyle = badge.fgColor || 'rgb(255, 255, 255)';
  ctx.strokeStyle = badge.fgColor || 'rgb(255, 255, 255)';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (glyph === 'netflix-n') {
    const pad = s * 0.26;
    const barW = s * 0.14;
    const h = s - pad * 2;
    ctx.fillStyle = badge.accentColor || 'rgb(229, 9, 20)';
    ctx.fillRect(x + pad, y + pad, barW, h);
    ctx.fillRect(x + s - pad - barW, y + pad, barW, h);
    ctx.beginPath();
    ctx.moveTo(x + pad, y + pad);
    ctx.lineTo(x + pad + barW, y + pad);
    ctx.lineTo(x + s - pad, y + s - pad);
    ctx.lineTo(x + s - pad - barW, y + s - pad);
    ctx.closePath();
    ctx.fill();
  } else if (glyph === 'play-triangle') {
    ctx.beginPath();
    ctx.moveTo(x + s * 0.38, y + s * 0.28);
    ctx.lineTo(x + s * 0.72, cy);
    ctx.lineTo(x + s * 0.38, y + s * 0.72);
    ctx.closePath();
    ctx.fill();
  } else if (glyph === 'smile-arc') {
    ctx.lineWidth = s * 0.11;
    ctx.beginPath();
    ctx.arc(cx, y + s * 0.38, s * 0.32, 0.22 * Math.PI, 0.78 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + s * 0.68, y + s * 0.56);
    ctx.lineTo(x + s * 0.78, y + s * 0.62);
    ctx.lineTo(x + s * 0.70, y + s * 0.72);
    ctx.stroke();
  } else if (glyph === 'luminous-arc') {
    ctx.strokeStyle = badge.accentColor || 'rgb(125, 211, 252)';
    ctx.lineWidth = s * 0.09;
    ctx.beginPath();
    ctx.arc(cx, y + s * 0.68, s * 0.34, 1.12 * Math.PI, 1.88 * Math.PI);
    ctx.stroke();
    // "+" minimalista
    ctx.strokeStyle = 'rgb(255, 255, 255)';
    ctx.lineWidth = s * 0.09;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.14, y + s * 0.62);
    ctx.lineTo(cx + s * 0.14, y + s * 0.62);
    ctx.moveTo(cx, y + s * 0.48);
    ctx.lineTo(cx, y + s * 0.76);
    ctx.stroke();
  } else if (glyph === 'hbo-orb') {
    ctx.lineWidth = s * 0.11;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.09, 0, Math.PI * 2);
    ctx.fill();
  } else if (glyph === 'crunchyroll-eye') {
    ctx.lineWidth = s * 0.11;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.27, 0.18 * Math.PI, 1.82 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + s * 0.04, cy, s * 0.13, 0, Math.PI * 2);
    ctx.fill();
  } else if (glyph === 'screen-ticket' || glyph === 'world-cinema') {
    const px = x + s * 0.2;
    const py = y + s * 0.26;
    const w = s * 0.6;
    const h = s * 0.48;
    ctx.lineWidth = s * 0.08;
    ctx.strokeRect(px, py, w, h);
    ctx.beginPath();
    ctx.moveTo(px + w * 0.36, py + h * 0.26);
    ctx.lineTo(px + w * 0.68, py + h * 0.5);
    ctx.lineTo(px + w * 0.36, py + h * 0.74);
    ctx.closePath();
    ctx.fill();
  } else if (glyph === 'steam-piston') {
    ctx.lineWidth = s * 0.1;
    ctx.beginPath();
    ctx.arc(x + s * 0.62, y + s * 0.38, s * 0.16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + s * 0.35, y + s * 0.66, s * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + s * 0.41, y + s * 0.6);
    ctx.lineTo(x + s * 0.54, y + s * 0.46);
    ctx.stroke();
  } else if (glyph === 'epic-shield') {
    ctx.lineWidth = s * 0.09;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.26, y + s * 0.2);
    ctx.lineTo(x + s * 0.74, y + s * 0.2);
    ctx.lineTo(x + s * 0.74, y + s * 0.64);
    ctx.lineTo(cx, y + s * 0.82);
    ctx.lineTo(x + s * 0.26, y + s * 0.64);
    ctx.closePath();
    ctx.stroke();
    // Barra "E"
    ctx.beginPath();
    ctx.moveTo(x + s * 0.4, y + s * 0.34);
    ctx.lineTo(x + s * 0.62, y + s * 0.34);
    ctx.moveTo(x + s * 0.4, y + s * 0.48);
    ctx.lineTo(x + s * 0.58, y + s * 0.48);
    ctx.moveTo(x + s * 0.4, y + s * 0.62);
    ctx.lineTo(x + s * 0.62, y + s * 0.62);
    ctx.moveTo(x + s * 0.4, y + s * 0.34);
    ctx.lineTo(x + s * 0.4, y + s * 0.62);
    ctx.stroke();
  } else if (glyph === 'ps1-retro') {
    // 4 barras/facetas retrô nas 4 cores clássicas do PS1
    const cols = badge.colors || [
      'rgb(223, 0, 36)',
      'rgb(243, 195, 0)',
      'rgb(0, 172, 159)',
      'rgb(46, 109, 180)',
    ];
    // Haste vertical vermelha (P)
    ctx.fillStyle = cols[0];
    ctx.fillRect(x + s * 0.42, y + s * 0.2, s * 0.14, s * 0.6);
    ctx.fillRect(x + s * 0.54, y + s * 0.22, s * 0.16, s * 0.2);
    // Faixas inferiores amarelo, turquesa e azul
    ctx.fillStyle = cols[1];
    ctx.fillRect(x + s * 0.2, y + s * 0.56, s * 0.2, s * 0.12);
    ctx.fillStyle = cols[2];
    ctx.fillRect(x + s * 0.58, y + s * 0.54, s * 0.22, s * 0.11);
    ctx.fillStyle = cols[3];
    ctx.fillRect(x + s * 0.24, y + s * 0.68, s * 0.52, s * 0.11);
  } else if (glyph === 'ps2-bars') {
    // Barras geométricas azul cobalto estilo PS2
    ctx.fillStyle = badge.accentColor || 'rgb(37, 99, 235)';
    ctx.fillRect(x + s * 0.22, y + s * 0.24, s * 0.56, s * 0.11);
    ctx.fillRect(x + s * 0.66, y + s * 0.24, s * 0.12, s * 0.28);
    ctx.fillRect(x + s * 0.22, y + s * 0.44, s * 0.56, s * 0.11);
    ctx.fillRect(x + s * 0.22, y + s * 0.44, s * 0.12, s * 0.32);
    ctx.fillRect(x + s * 0.22, y + s * 0.66, s * 0.56, s * 0.11);
  } else if (glyph === 'ps-modern') {
    // Símbolo geométrico minimalista (triângulo + círculo + X + quadrado)
    ctx.lineWidth = s * 0.085;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.44, y + s * 0.22);
    ctx.lineTo(x + s * 0.44, y + s * 0.78);
    ctx.moveTo(x + s * 0.44, y + s * 0.24);
    ctx.quadraticCurveTo(x + s * 0.74, y + s * 0.24, x + s * 0.68, y + s * 0.46);
    ctx.quadraticCurveTo(x + s * 0.62, y + s * 0.54, x + s * 0.44, y + s * 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + s * 0.24, y + s * 0.66);
    ctx.lineTo(x + s * 0.76, y + s * 0.66);
    ctx.stroke();
  } else if (glyph === 'xbox-sphere') {
    ctx.lineWidth = s * 0.1;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.28, y + s * 0.28);
    ctx.quadraticCurveTo(cx, cy, x + s * 0.72, y + s * 0.72);
    ctx.moveTo(x + s * 0.72, y + s * 0.28);
    ctx.quadraticCurveTo(cx, cy, x + s * 0.28, y + s * 0.72);
    ctx.stroke();
  } else if (glyph === 'switch-joy') {
    ctx.lineWidth = s * 0.09;
    ctx.strokeRect(x + s * 0.22, y + s * 0.24, s * 0.22, s * 0.52);
    ctx.fillRect(x + s * 0.54, y + s * 0.24, s * 0.22, s * 0.52);
    ctx.beginPath();
    ctx.arc(x + s * 0.33, y + s * 0.4, s * 0.05, 0, Math.PI * 2);
    ctx.fill();
  } else if (glyph === 'ereader-screen') {
    ctx.lineWidth = s * 0.085;
    ctx.strokeRect(x + s * 0.24, y + s * 0.18, s * 0.52, s * 0.64);
    ctx.beginPath();
    ctx.moveTo(x + s * 0.34, y + s * 0.34);
    ctx.lineTo(x + s * 0.66, y + s * 0.34);
    ctx.moveTo(x + s * 0.34, y + s * 0.48);
    ctx.lineTo(x + s * 0.66, y + s * 0.48);
    ctx.moveTo(x + s * 0.34, y + s * 0.62);
    ctx.lineTo(x + s * 0.56, y + s * 0.62);
    ctx.stroke();
  } else if (glyph === 'xteink-frame') {
    ctx.strokeStyle = badge.accentColor || 'rgb(226, 232, 240)';
    ctx.lineWidth = s * 0.09;
    ctx.strokeRect(x + s * 0.22, y + s * 0.18, s * 0.56, s * 0.64);
    ctx.beginPath();
    ctx.moveTo(x + s * 0.36, y + s * 0.34);
    ctx.lineTo(x + s * 0.64, y + s * 0.66);
    ctx.moveTo(x + s * 0.64, y + s * 0.34);
    ctx.lineTo(x + s * 0.36, y + s * 0.66);
    ctx.stroke();
  } else if (glyph === 'open-book') {
    ctx.lineWidth = s * 0.085;
    ctx.beginPath();
    ctx.moveTo(cx, y + s * 0.3);
    ctx.quadraticCurveTo(x + s * 0.32, y + s * 0.22, x + s * 0.2, y + s * 0.28);
    ctx.lineTo(x + s * 0.2, y + s * 0.72);
    ctx.quadraticCurveTo(x + s * 0.32, y + s * 0.66, cx, y + s * 0.74);
    ctx.quadraticCurveTo(x + s * 0.68, y + s * 0.66, x + s * 0.8, y + s * 0.72);
    ctx.lineTo(x + s * 0.8, y + s * 0.28);
    ctx.quadraticCurveTo(x + s * 0.68, y + s * 0.22, cx, y + s * 0.3);
    ctx.moveTo(cx, y + s * 0.3);
    ctx.lineTo(cx, y + s * 0.74);
    ctx.stroke();
  } else if (glyph === 'spotify-waves') {
    ctx.lineWidth = s * 0.09;
    for (let i = 0; i < 3; i += 1) {
      const r = s * (0.32 - i * 0.08);
      const oy = y + s * (0.64 + i * 0.06);
      ctx.beginPath();
      ctx.arc(cx, oy, r, 1.2 * Math.PI, 1.8 * Math.PI);
      ctx.stroke();
    }
  } else if (glyph === 'yt-music-disc') {
    ctx.lineWidth = s * 0.08;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + s * 0.42, y + s * 0.36);
    ctx.lineTo(x + s * 0.66, cy);
    ctx.lineTo(x + s * 0.42, y + s * 0.64);
    ctx.closePath();
    ctx.fill();
  } else if (glyph === 'music-note') {
    ctx.lineWidth = s * 0.09;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.42, y + s * 0.64);
    ctx.lineTo(x + s * 0.42, y + s * 0.28);
    ctx.lineTo(x + s * 0.68, y + s * 0.22);
    ctx.lineTo(x + s * 0.68, y + s * 0.56);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + s * 0.36, y + s * 0.66, s * 0.085, 0, Math.PI * 2);
    ctx.arc(x + s * 0.62, y + s * 0.58, s * 0.085, 0, Math.PI * 2);
    ctx.fill();
  } else if (glyph === 'equalizer-bars') {
    const bw = s * 0.12;
    const heights = [0.28, 0.46, 0.36, 0.56];
    heights.forEach((hf, idx) => {
      const bx = x + s * 0.18 + idx * s * 0.17;
      const bh = s * hf;
      ctx.fillRect(bx, y + s * 0.78 - bh, bw, bh);
    });
  } else if (glyph === 'vinyl-disc') {
    ctx.strokeStyle = badge.accentColor || 'rgb(245, 158, 11)';
    ctx.fillStyle = badge.accentColor || 'rgb(245, 158, 11)';
    ctx.lineWidth = s * 0.085;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.11, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Fallback controle (world-games)
    ctx.lineWidth = s * 0.085;
    ctx.strokeRect(x + s * 0.2, y + s * 0.34, s * 0.6, s * 0.34);
    ctx.beginPath();
    ctx.arc(x + s * 0.64, y + s * 0.5, s * 0.06, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}
