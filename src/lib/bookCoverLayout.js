/**
 * Lógica pura do Criador de Capas Editorial e injeção de capa em EPUB (OmniPrism v2.7.4 — Fase 5C).
 *
 * - 100% local e procedural (zero API de IA, zero gradientes, zero fontes externas).
 * - Canvas alvo 2:3 em 1200×1800 (JPEG 0.85) + miniatura 400×600 (JPEG 0.82).
 * - Quebra de linha e autoajuste de fonte testáveis sem Canvas/DOM.
 * - Injeção de capa em EPUB resolvendo a pasta do OPF pelo `META-INF/container.xml`
 *   (`<pastaOpf>/images/cover.jpg`), substituindo a capa existente sem duplicar o manifest
 *   e garantindo metadados EPUB 3 (`cover-image`) + EPUB 2 (`meta name="cover"`).
 */

import { parseContainerOpfPath, resolveSafeZipPath } from '../services/bookImporter.js';
import { validateEpubArchive } from '../services/epubValidator.js';
import { escapeXmlText } from '../services/pdfToEpubConverter.js';
import { applyEinkGrayscaleContrastToRgba } from '../services/xteinkOptimizer.js';

export const COVER_EXPORT_WIDTH = 1200;
export const COVER_EXPORT_HEIGHT = 1800;
export const COVER_EXPORT_JPEG_QUALITY = 0.85;
export const COVER_THUMB_WIDTH = 400;
export const COVER_THUMB_HEIGHT = 600;
export const COVER_THUMB_JPEG_QUALITY = 0.82;

export const EDITORIAL_COVER_PALETTES = Object.freeze([
  {
    id: 'linho',
    label: 'Papel Linho',
    background: '#F4F1EA',
    surface: '#EAE4D7',
    ink: '#1C1B18',
    muted: '#5A554A',
    rule: '#8C3B2B',
  },
  {
    id: 'grafite',
    label: 'Grafite',
    background: '#1E2124',
    surface: '#282C30',
    ink: '#F2EFE9',
    muted: '#B4B0A6',
    rule: '#D4A359',
  },
  {
    id: 'sepia',
    label: 'Sépia Arquivo',
    background: '#E8DCC6',
    surface: '#DECFAF',
    ink: '#2E2216',
    muted: '#66503B',
    rule: '#7D4B28',
  },
  {
    id: 'marinho',
    label: 'Azul Marinho',
    background: '#162538',
    surface: '#1E314A',
    ink: '#F1F3F6',
    muted: '#A8B8CB',
    rule: '#C9A86A',
  },
  {
    id: 'musgo',
    label: 'Verde Musgo',
    background: '#1F3128',
    surface: '#283E33',
    ink: '#F0EFEA',
    muted: '#AEC0B5',
    rule: '#C79B58',
  },
  {
    id: 'terracota',
    label: 'Terracota',
    background: '#6D3225',
    surface: '#7C3B2D',
    ink: '#FAF4EC',
    muted: '#E4C7BC',
    rule: '#E6C287',
  },
  {
    id: 'borgonha',
    label: 'Borgonha',
    background: '#4A1D27',
    surface: '#5A2430',
    ink: '#F8F2F0',
    muted: '#D9B9C0',
    rule: '#D8B173',
  },
  {
    id: 'oled',
    label: 'Preto Puro',
    background: '#000000',
    surface: '#121212',
    ink: '#F5F5F5',
    muted: '#A8A8A8',
    rule: '#D8D8D8',
  },
]);

export const EDITORIAL_COVER_FONTS = Object.freeze([
  {
    id: 'serif',
    label: 'Editorial Serif',
    cssStack: 'Georgia, "Times New Roman", "Liberation Serif", serif',
    charWidthFactor: 0.54,
  },
  {
    id: 'sans',
    label: 'Suíça Sans',
    cssStack: '"Inter", "Helvetica Neue", Arial, sans-serif',
    charWidthFactor: 0.52,
  },
  {
    id: 'mono',
    label: 'Catálogo Mono',
    cssStack: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace',
    charWidthFactor: 0.61,
  },
]);

export function getEditorialPaletteById(paletteId = 'linho') {
  return (
    EDITORIAL_COVER_PALETTES.find((p) => p.id === paletteId) || EDITORIAL_COVER_PALETTES[0]
  );
}

export function getEditorialFontById(fontId = 'serif') {
  return EDITORIAL_COVER_FONTS.find((f) => f.id === fontId) || EDITORIAL_COVER_FONTS[0];
}

/**
 * Quebra texto em linhas respeitando `maxWidthPx`.
 * Aceita `measureTextFn` real (Canvas) ou usa estimativa determinística pura por largura média de glifo.
 */
export function wrapCoverTextLines(
  rawText = '',
  {
    maxWidthPx = 920,
    fontSizePx = 96,
    charWidthFactor = 0.54,
    maxLines = 6,
    measureTextFn = null,
  } = {}
) {
  const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const measure =
    typeof measureTextFn === 'function'
      ? (str) => measureTextFn(str, fontSizePx)
      : (str) => str.length * fontSizePx * charWidthFactor;

  const words = clean.split(' ');
  const lines = [];
  let current = '';

  const breakLongWord = (word) => {
    const chunks = [];
    let part = '';
    for (const ch of word) {
      const candidate = part + ch;
      if (part && measure(candidate) > maxWidthPx) {
        chunks.push(part);
        part = ch;
      } else {
        part = candidate;
      }
    }
    if (part) chunks.push(part);
    return chunks;
  };

  for (const word of words) {
    if (measure(word) > maxWidthPx) {
      if (current) {
        lines.push(current);
        current = '';
      }
      const chunks = breakLongWord(word);
      for (let i = 0; i < chunks.length; i += 1) {
        if (i < chunks.length - 1) {
          lines.push(chunks[i]);
        } else {
          current = chunks[i];
        }
      }
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (!current || measure(candidate) <= maxWidthPx) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  if (lines.length <= maxLines) {
    return lines;
  }

  const trimmed = lines.slice(0, maxLines);
  const lastIdx = trimmed.length - 1;
  let lastLine = trimmed[lastIdx];
  while (lastLine.length > 3 && measure(`${lastLine}…`) > maxWidthPx) {
    lastLine = lastLine.slice(0, -1).trimEnd();
  }
  trimmed[lastIdx] = `${lastLine}…`;
  return trimmed;
}

/**
 * Calcula automaticamente o maior tamanho de fonte que encaixa o título dentro da caixa editorial
 * sem estourar o limite de linhas nem a altura máxima.
 */
export function computeEditorialCoverTypography({
  title = '',
  author = '',
  imprint = '',
  fontId = 'serif',
  canvasWidth = COVER_EXPORT_WIDTH,
  canvasHeight = COVER_EXPORT_HEIGHT,
  measureTextFn = null,
} = {}) {
  const font = getEditorialFontById(fontId);
  const marginX = Math.round(canvasWidth * 0.11);
  const maxWidthPx = canvasWidth - marginX * 2;
  const maxTitleHeight = Math.round(canvasHeight * 0.44);

  const safeTitle = String(title || '').trim() || 'Título da Obra';
  const safeAuthor = String(author || '').trim();
  const safeImprint = String(imprint || '').trim().toUpperCase();

  let chosenSize = Math.round(canvasWidth * 0.095); // 114 px em 1200w
  const minSize = Math.round(canvasWidth * 0.044); // 53 px em 1200w
  let titleLines = [];

  for (let size = chosenSize; size >= minSize; size -= 4) {
    const rawWrapped = wrapCoverTextLines(safeTitle, {
      maxWidthPx,
      fontSizePx: size,
      charWidthFactor: font.charWidthFactor,
      maxLines: 99,
      measureTextFn,
    });
    const lineHeight = Math.round(size * 1.16);
    const totalHeight = rawWrapped.length * lineHeight;
    if (rawWrapped.length <= 5 && totalHeight <= maxTitleHeight) {
      chosenSize = size;
      titleLines = rawWrapped;
      break;
    }
  }

  if (titleLines.length === 0) {
    chosenSize = minSize;
    titleLines = wrapCoverTextLines(safeTitle, {
      maxWidthPx,
      fontSizePx: minSize,
      charWidthFactor: font.charWidthFactor,
      maxLines: 6,
      measureTextFn,
    });
  }

  const authorFontSize = Math.round(canvasWidth * 0.036); // ~43 px em 1200w
  const authorLines = safeAuthor
    ? wrapCoverTextLines(safeAuthor, {
        maxWidthPx,
        fontSizePx: authorFontSize,
        charWidthFactor: font.charWidthFactor,
        maxLines: 2,
        measureTextFn,
      })
    : [];

  const imprintFontSize = Math.round(canvasWidth * 0.022); // ~26 px em 1200w
  const imprintLines = safeImprint
    ? wrapCoverTextLines(safeImprint, {
        maxWidthPx,
        fontSizePx: imprintFontSize,
        charWidthFactor: font.charWidthFactor * 1.08,
        maxLines: 1,
        measureTextFn,
      })
    : [];

  return {
    font,
    marginX,
    maxWidthPx,
    titleFontSize: chosenSize,
    titleLineHeight: Math.round(chosenSize * 1.16),
    titleLines,
    authorFontSize,
    authorLineHeight: Math.round(authorFontSize * 1.28),
    authorLines,
    imprintFontSize,
    imprintLines,
  };
}

/**
 * Calcula retângulo de recorte centralizado (aspect cover) com deslocamento normalizado
 * por arrasto (`offsetX`, `offsetY` em `[-1, 1]`).
 */
export function computeCenteredCoverCropRect({
  imgWidth,
  imgHeight,
  targetWidth = COVER_EXPORT_WIDTH,
  targetHeight = COVER_EXPORT_HEIGHT,
  offsetX = 0,
  offsetY = 0,
}) {
  const sw = Math.max(1, Number(imgWidth) || 1);
  const sh = Math.max(1, Number(imgHeight) || 1);
  const targetRatio = targetWidth / targetHeight;
  const srcRatio = sw / sh;

  let cropW = sw;
  let cropH = sh;
  if (srcRatio > targetRatio) {
    cropH = sh;
    cropW = sh * targetRatio;
  } else {
    cropW = sw;
    cropH = sw / targetRatio;
  }

  const clampedX = Math.max(-1, Math.min(1, Number(offsetX) || 0));
  const clampedY = Math.max(-1, Math.min(1, Number(offsetY) || 0));

  const maxShiftX = (sw - cropW) / 2;
  const maxShiftY = (sh - cropH) / 2;

  const sx = Math.max(0, Math.min(sw - cropW, maxShiftX - clampedX * maxShiftX));
  const sy = Math.max(0, Math.min(sh - cropH, maxShiftY - clampedY * maxShiftY));

  return {
    sx: Math.round(sx),
    sy: Math.round(sy),
    sw: Math.round(cropW),
    sh: Math.round(cropH),
  };
}

/**
 * Renderiza a capa editorial tipográfica em um Canvas 2D (apenas sólido + fios + tipografia).
 */
export function renderEditorialCoverToCanvas(
  canvas,
  { title = '', author = '', imprint = '', paletteId = 'linho', fontId = 'serif' } = {}
) {
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const width = canvas.width || COVER_EXPORT_WIDTH;
  const height = canvas.height || COVER_EXPORT_HEIGHT;
  const palette = getEditorialPaletteById(paletteId);
  const font = getEditorialFontById(fontId);

  const measureTextFn = (str, sizePx) => {
    ctx.font = `700 ${sizePx}px ${font.cssStack}`;
    return ctx.measureText(str).width;
  };

  const layout = computeEditorialCoverTypography({
    title,
    author,
    imprint,
    fontId,
    canvasWidth: width,
    canvasHeight: height,
    measureTextFn,
  });

  // Fundo sólido editorial
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  // Moldura geométrica limpa + faixa inferior discreta
  const frameInset = Math.round(width * 0.055);
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = Math.max(2, Math.round(width * 0.0025));
  ctx.strokeRect(
    frameInset,
    frameInset,
    width - frameInset * 2,
    height - frameInset * 2
  );

  // Faixa superior sólida sutil
  const topBandH = Math.round(height * 0.012);
  ctx.fillStyle = palette.rule;
  ctx.fillRect(layout.marginX, Math.round(height * 0.095), width - layout.marginX * 2, topBandH);

  // Selo / série no topo
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  if (layout.imprintLines.length > 0) {
    ctx.fillStyle = palette.muted;
    ctx.font = `600 ${layout.imprintFontSize}px ${font.cssStack}`;
    ctx.fillText(layout.imprintLines[0], layout.marginX, Math.round(height * 0.135));
  }

  // Bloco do título centralizado verticalmente na metade superior-média
  const titleStartY = Math.round(height * 0.24);
  ctx.fillStyle = palette.ink;
  ctx.font = `700 ${layout.titleFontSize}px ${font.cssStack}`;
  layout.titleLines.forEach((line, idx) => {
    ctx.fillText(line, layout.marginX, titleStartY + idx * layout.titleLineHeight);
  });

  // Fio tipográfico divisor sólido abaixo do título
  const ruleY = Math.min(
    Math.round(height * 0.72),
    titleStartY + layout.titleLines.length * layout.titleLineHeight + Math.round(height * 0.045)
  );
  ctx.fillStyle = palette.rule;
  ctx.fillRect(
    layout.marginX,
    ruleY,
    Math.round(layout.maxWidthPx * 0.28),
    Math.max(3, Math.round(height * 0.0035))
  );

  // Rodapé editorial sólido com autor
  const footerTop = Math.round(height * 0.78);
  ctx.fillStyle = palette.surface;
  ctx.fillRect(
    frameInset + Math.round(width * 0.01),
    footerTop,
    width - (frameInset + Math.round(width * 0.01)) * 2,
    height - footerTop - frameInset - Math.round(width * 0.01)
  );

  if (layout.authorLines.length > 0) {
    ctx.fillStyle = palette.ink;
    ctx.font = `500 ${layout.authorFontSize}px ${font.cssStack}`;
    layout.authorLines.forEach((line, idx) => {
      ctx.fillText(line, layout.marginX, footerTop + Math.round(height * 0.048) + idx * layout.authorLineHeight);
    });
  }

  return layout;
}

/**
 * Renderiza imagem enviada em Canvas 2D com recorte centralizado por arrasto
 * e filtro opcional E-ink Alto Contraste.
 */
export function renderUploadedCoverToCanvas(
  canvas,
  imageEl,
  { offsetX = 0, offsetY = 0, highContrastEink = false } = {}
) {
  if (!canvas || !imageEl) return false;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;

  const width = canvas.width || COVER_EXPORT_WIDTH;
  const height = canvas.height || COVER_EXPORT_HEIGHT;
  const imgW = imageEl.naturalWidth || imageEl.width || 0;
  const imgH = imageEl.naturalHeight || imageEl.height || 0;
  if (imgW <= 0 || imgH <= 0) return false;

  const crop = computeCenteredCoverCropRect({
    imgWidth: imgW,
    imgHeight: imgH,
    targetWidth: width,
    targetHeight: height,
    offsetX,
    offsetY,
  });

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(imageEl, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, width, height);

  if (highContrastEink) {
    const imgData = ctx.getImageData(0, 0, width, height);
    applyEinkGrayscaleContrastToRgba(imgData.data, { contrastFactor: 1.42, midpoint: 128 });
    ctx.putImageData(imgData, 0, 0);
  }

  return true;
}

// =============================================================================
// Injeção de capa em EPUB resolvendo pasta do OPF pelo `container.xml`
// =============================================================================

async function loadJsZip() {
  const mod = await import('jszip');
  return mod.default || mod;
}

function parseTagAttrs(raw = '') {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1]] = m[2] ?? m[3] ?? '';
  }
  return attrs;
}

function formatTagAttrs(attrs = {}) {
  return Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}="${escapeXmlText(v)}"`)
    .join(' ');
}

function findZipEntryKeyCaseInsensitive(zip, targetPath) {
  const clean = String(targetPath || '').replace(/^\/+/, '');
  if (zip.file(clean)) return clean;
  const lower = clean.toLowerCase();
  return (
    Object.keys(zip.files).find((name) => !zip.files[name].dir && name.toLowerCase() === lower) ||
    null
  );
}

function pickUniqueManifestId(existingIds, baseId = 'cover-image') {
  if (!existingIds.has(baseId)) return baseId;
  let idx = 2;
  while (existingIds.has(`${baseId}-${idx}`)) {
    idx += 1;
  }
  return `${baseId}-${idx}`;
}

async function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input && typeof input.arrayBuffer === 'function') {
    return new Uint8Array(await input.arrayBuffer());
  }
  throw new Error('Dados binários inválidos.');
}

/**
 * Injeta capa JPEG (`coverJpegBytes`) em um EPUB resolvendo a pasta do OPF pelo `container.xml`:
 * - Salva em `<pastaOpf>/images/cover.jpg` (nunca assume `OEBPS`).
 * - Substitui o item de capa existente no manifest sem duplicar entradas.
 * - Mantém IDs únicos no manifest.
 * - Garante EPUB 3 (`properties="cover-image"`) e EPUB 2 (`<meta name="cover" content="..." />`).
 * - Reempacota com `mimetype` primeiro em STORE e valida com `validateEpubArchive`.
 */
export async function injectCoverIntoEpubBytes(epubInput, coverJpegInput) {
  const epubBytes = await toUint8Array(epubInput);
  const coverBytes = await toUint8Array(coverJpegInput);
  if (coverBytes.byteLength === 0) {
    throw new Error('Imagem de capa vazia.');
  }

  const JSZip = await loadJsZip();
  const sourceZip = await JSZip.loadAsync(epubBytes);

  const containerKey = findZipEntryKeyCaseInsensitive(sourceZip, 'META-INF/container.xml');
  if (!containerKey) {
    throw new Error('EPUB inválido: META-INF/container.xml ausente.');
  }
  const containerXml = await sourceZip.file(containerKey).async('string');
  const opfRelPath = parseContainerOpfPath(containerXml);
  const opfKey = opfRelPath ? findZipEntryKeyCaseInsensitive(sourceZip, opfRelPath) : null;
  if (!opfKey) {
    throw new Error('EPUB inválido: arquivo OPF indicado pelo container não foi encontrado.');
  }

  const opfDir = opfKey.includes('/') ? opfKey.slice(0, opfKey.lastIndexOf('/')) : '';
  const targetCoverHref = 'images/cover.jpg';
  const targetCoverZipPath = opfDir ? `${opfDir}/${targetCoverHref}` : targetCoverHref;

  let opfXml = await sourceZip.file(opfKey).async('string');

  // Coleta todos os IDs do manifest e localiza capa existente (EPUB 3 ou EPUB 2)
  const existingIds = new Set();
  let epub3CoverItemId = '';
  let hrefCoverItemId = '';
  const manifestItemById = new Map();

  const itemRe = /<item\b([^>]*?)\/?>/gi;
  let m;
  while ((m = itemRe.exec(opfXml)) !== null) {
    const attrs = parseTagAttrs(m[1]);
    if (!attrs.id) continue;
    existingIds.add(attrs.id);
    manifestItemById.set(attrs.id, attrs);
    if (/\bcover-image\b/i.test(attrs.properties || '')) {
      epub3CoverItemId = attrs.id;
    }
    const resolved = resolveSafeZipPath(opfDir, attrs.href || '');
    if (resolved && resolved.toLowerCase() === targetCoverZipPath.toLowerCase()) {
      hrefCoverItemId = attrs.id;
    }
  }

  const metaCoverMatch =
    opfXml.match(/<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\/?>/i) ||
    opfXml.match(/<meta\b[^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\bname\s*=\s*["']cover["'][^>]*\/?>/i);
  const epub2CoverItemId =
    metaCoverMatch && manifestItemById.has(metaCoverMatch[1].trim())
      ? metaCoverMatch[1].trim()
      : '';

  const existingCoverId = epub3CoverItemId || epub2CoverItemId || hrefCoverItemId || '';
  const oldCoverPathsToRemove = new Set();

  // Descobre se havia um arquivo de capa antigo em outro caminho (ex.: `cover.png`) para limpar
  if (existingCoverId) {
    const oldAttrs = manifestItemById.get(existingCoverId);
    if (oldAttrs?.href) {
      const oldFull = resolveSafeZipPath(opfDir, oldAttrs.href);
      const oldActual = oldFull ? findZipEntryKeyCaseInsensitive(sourceZip, oldFull) : null;
      if (oldActual && oldActual.toLowerCase() !== targetCoverZipPath.toLowerCase()) {
        // Só remove o arquivo antigo se nenhum outro item do manifest depender dele
        const referencedElsewhere = Array.from(manifestItemById.entries()).some(
          ([id, a]) =>
            id !== existingCoverId &&
            resolveSafeZipPath(opfDir, a.href || '').toLowerCase() === oldActual.toLowerCase()
        );
        if (!referencedElsewhere) {
          oldCoverPathsToRemove.add(oldActual);
        }
      }
    }
  }

  let finalCoverId = existingCoverId;
  if (existingCoverId) {
    // Substitui o <item> existente sem duplicar no manifest; remove cover-image de eventuais outros itens
    opfXml = opfXml.replace(/<item\b([^>]*?)\/?>/gi, (full, attrsRaw) => {
      const attrs = parseTagAttrs(attrsRaw);
      if (attrs.id === existingCoverId) {
        const props = String(attrs.properties || '')
          .split(/\s+/)
          .filter(Boolean);
        if (!props.includes('cover-image')) props.push('cover-image');
        return `<item ${formatTagAttrs({
          ...attrs,
          href: targetCoverHref,
          'media-type': 'image/jpeg',
          properties: props.join(' '),
        })} />`;
      }
      // Se outro item também apontava para o mesmo `images/cover.jpg`, remove duplicata
      const resolved = resolveSafeZipPath(opfDir, attrs.href || '');
      if (resolved && resolved.toLowerCase() === targetCoverZipPath.toLowerCase()) {
        return '';
      }
      return full;
    });
  } else {
    finalCoverId = pickUniqueManifestId(existingIds, 'cover-image');
    const newItemTag = `    <item id="${escapeXmlText(finalCoverId)}" href="${targetCoverHref}" media-type="image/jpeg" properties="cover-image" />`;
    opfXml = opfXml.replace(/<\/manifest>/i, `${newItemTag}\n  </manifest>`);
  }

  // Garante exatamente um `<meta name="cover" content="<finalCoverId>" />` (EPUB 2)
  const metaCoverGlobalRe = /<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*\/?>/gi;
  if (metaCoverGlobalRe.test(opfXml)) {
    let firstDone = false;
    opfXml = opfXml.replace(metaCoverGlobalRe, () => {
      if (firstDone) return '';
      firstDone = true;
      return `<meta name="cover" content="${escapeXmlText(finalCoverId)}" />`;
    });
  } else {
    opfXml = opfXml.replace(
      /<\/metadata>/i,
      `    <meta name="cover" content="${escapeXmlText(finalCoverId)}" />\n  </metadata>`
    );
  }

  // Monta novo ZIP com `mimetype` primeiro em STORE
  const outZip = new JSZip();
  outZip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  for (const entryName of Object.keys(sourceZip.files)) {
    const entry = sourceZip.files[entryName];
    if (entry.dir) continue;
    if (entryName.toLowerCase() === 'mimetype') continue;
    if (oldCoverPathsToRemove.has(entryName)) continue;
    if (entryName.toLowerCase() === targetCoverZipPath.toLowerCase()) continue;

    if (entryName === opfKey) {
      outZip.file(opfKey, opfXml, { compression: 'DEFLATE' });
    } else {
      const data = await entry.async('uint8array');
      outZip.file(entryName, data, { compression: 'DEFLATE' });
    }
  }

  outZip.file(targetCoverZipPath, coverBytes, { compression: 'DEFLATE' });

  const outBytes = await outZip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
  });

  const validation = await validateEpubArchive(outBytes, { requireEpub3: false });
  const blob =
    typeof Blob !== 'undefined'
      ? new Blob([outBytes], { type: 'application/epub+zip' })
      : null;

  return {
    bytes: outBytes,
    blob,
    opfPath: opfKey,
    coverPath: targetCoverZipPath,
    coverItemId: finalCoverId,
    replacedExistingCover: Boolean(existingCoverId),
    validation,
  };
}
