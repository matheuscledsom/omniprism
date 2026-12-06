/**
 * Sementes arquiteturais para expansao futura Kindle & Xteink (Fase 8B):
 * contratos puros, aditivos e opcionais — zero alteracao de SQL e sem subir RELATIONAL_DB_VERSION.
 *
 * Contratos incluidos:
 * 1. `einkDevices`: registro leve de dispositivos e-ink do usuario (persistido em profile.einkDevices e backup v2)
 * 2. `exportBookHighlightsToMarkdown` / `exportBookClippingsFormat`: exportacao limpa de citacoes, notas e vocabulario
 * 3. `mergeExternalReadingProgress`: normalizador cross-device last-write-wins com protecao contra regressao acidental
 * 4. `pickContinueReadingBook`: seletor deterministico para o chip unico "Continuar Leitura" na Biblioteca
 */

import {
  EINK_DEVICE_TYPES,
  EINK_DEVICE_TYPE_LABELS,
  EINK_PREFERRED_FORMATS,
  normalizeEinkDeviceEntry,
  normalizeEinkDevicesList,
} from './einkDevicesMeta.js';

export {
  EINK_DEVICE_TYPES,
  EINK_DEVICE_TYPE_LABELS,
  EINK_PREFERRED_FORMATS,
  normalizeEinkDeviceEntry,
  normalizeEinkDevicesList,
};

function sanitizeShortText(value, maxLen = 80) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function parseTimestampMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

export function upsertEinkDevice(existingList = [], nextRaw) {
  const normalized = normalizeEinkDeviceEntry(nextRaw);
  if (!normalized) return normalizeEinkDevicesList(existingList);
  const base = normalizeEinkDevicesList(existingList);
  const idx = base.findIndex((d) => d.id === normalized.id);
  if (idx >= 0) {
    const updated = [...base];
    updated[idx] = { ...base[idx], ...normalized };
    return updated;
  }
  return [...base, normalized].slice(0, 12);
}

export function removeEinkDevice(existingList = [], deviceId) {
  const target = String(deviceId || '').trim();
  return normalizeEinkDevicesList(existingList).filter((d) => d.id !== target);
}

/**
 * Exporta destaques, notas e vocabulario de um livro da Biblioteca em Markdown limpo (.md).
 */
export function exportBookHighlightsToMarkdown(book, { exportedAt = new Date().toISOString() } = {}) {
  if (!book || typeof book !== 'object') return '';
  const title = sanitizeShortText(book.title || 'Livro sem título', 160);
  const author = sanitizeShortText(book.author || '', 120);
  const dateStr = String(exportedAt || '').slice(0, 10);
  const highlights = Array.isArray(book.highlights) ? book.highlights : [];
  const vocabulary = Array.isArray(book.vocabulary) ? book.vocabulary : [];

  const lines = [`# ${title}`];
  if (author) lines.push(`*${author}*`);
  const metaParts = [];
  if (dateStr) metaParts.push(`Exportado em ${dateStr}`);
  if (Number(book.progress) > 0) metaParts.push(`Progresso: ${Math.round(Number(book.progress))}%`);
  if (metaParts.length > 0) lines.push(metaParts.join(' · '));
  lines.push('');

  if (highlights.length > 0) {
    lines.push(`## Destaques e notas (${highlights.length})`);
    lines.push('');
    for (const hl of highlights) {
      if (!hl) continue;
      const locParts = [];
      if (hl.chapter) locParts.push(sanitizeShortText(hl.chapter, 80));
      if (hl.location) locParts.push(`Pos. ${hl.location}`);
      else if (Number(hl.page) > 0) locParts.push(`Pág. ${hl.page}`);
      const header = locParts.length > 0 ? `### ${locParts.join(' · ')}` : '### Destaque';
      lines.push(header);
      if (hl.text) {
        const quoted = String(hl.text)
          .trim()
          .split(/\r?\n/)
          .map((l) => `> ${l}`)
          .join('\n');
        lines.push(quoted);
      }
      if (hl.note) {
        lines.push('');
        lines.push(`**Nota:** ${String(hl.note).trim()}`);
      }
      lines.push('');
    }
  }

  if (vocabulary.length > 0) {
    lines.push(`## Vocabulário (${vocabulary.length})`);
    lines.push('');
    for (const entry of vocabulary) {
      if (!entry || !String(entry.word || '').trim()) continue;
      const word = String(entry.word).trim();
      const statusSuffix = entry.mastered ? ' _(dominada)_' : '';
      const def = String(entry.definition || '').trim();
      lines.push(`- **${word}**${statusSuffix}${def ? `: ${def}` : ''}`);
      const ctx = String(entry.context || entry.usage || '').trim();
      if (ctx) {
        lines.push(`  > "${ctx}"`);
      }
    }
    lines.push('');
  }

  if (highlights.length === 0 && vocabulary.length === 0) {
    lines.push('_Nenhum destaque ou palavra salva ainda._');
    lines.push('');
  }

  return `${lines.join('\n').trim()}\n`;
}

/**
 * Exporta destaques e notas de um livro no formato compativel com Kindle `My Clippings.txt`.
 */
export function exportBookClippingsFormat(book, { exportedAt = new Date().toISOString() } = {}) {
  if (!book || typeof book !== 'object') return '';
  const title = sanitizeShortText(book.title || 'Livro sem título', 160);
  const author = sanitizeShortText(book.author || '', 120);
  const titleLine = author ? `${title} (${author})` : title;
  const highlights = Array.isArray(book.highlights) ? book.highlights : [];
  if (highlights.length === 0) return '';

  const blocks = [];
  for (const hl of highlights) {
    if (!hl || (!hl.text && !hl.note)) continue;
    const isNote = hl.type === 'note' || (!hl.text && hl.note);
    const kindLabel = isNote ? 'Your Note' : 'Your Highlight';
    const meta = [];
    if (Number(hl.page) > 0) meta.push(`on page ${Number(hl.page)}`);
    if (hl.location) meta.push(`Location ${hl.location}`);
    else if (meta.length === 0) meta.push('Location 1');
    const addedDate = String(hl.addedAt || hl.createdAt || exportedAt).slice(0, 19).replace('T', ' ');
    const body = String(hl.text || hl.note || '').trim();

    blocks.push(
      `${titleLine}\n- ${kindLabel} ${meta.join(' | ')} | Added on ${addedDate}\n\n${body}\n==========`
    );
  }

  return blocks.length > 0 ? `${blocks.join('\n')}\n` : '';
}

function clampPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

/**
 * Reconcilia progresso de leitura cross-device (leitor interno, Kindle, Xteink, Kobo)
 * usando `last-write-wins` seguro com protecao contra regressao acidental.
 *
 * Entrada (localProgress e externalProgress):
 *   { pct, location, updatedAt, source }
 *
 * Saida:
 *   {
 *     pct, location, updatedAt, source, status,
 *     adoptedExternal: boolean,
 *     reason: 'external-newer-advance' | 'external-further-no-timestamp' | 'regression-protected' | 'local-newer' | 'external-forced' | 'equal'
 *   }
 */
export function mergeExternalReadingProgress(
  localProgress = null,
  externalProgress = null,
  { forceAllowRegression = false, completionThresholdPct = 98 } = {}
) {
  const local = localProgress && typeof localProgress === 'object' ? localProgress : null;
  const ext = externalProgress && typeof externalProgress === 'object' ? externalProgress : null;

  const normalizeSide = (side, fallbackSource) => ({
    pct: clampPct(side?.pct ?? side?.progress ?? 0),
    location: side?.location != null ? String(side.location).trim() : '',
    updatedAt: parseTimestampMs(side?.updatedAt) > 0
      ? new Date(parseTimestampMs(side?.updatedAt)).toISOString()
      : null,
    updatedAtMs: parseTimestampMs(side?.updatedAt),
    source: sanitizeShortText(side?.source || fallbackSource, 32) || fallbackSource,
  });

  const L = normalizeSide(local, 'internal');
  const E = normalizeSide(ext, 'external');

  const finalize = (chosen, adoptedExternal, reason) => ({
    pct: chosen.pct,
    location: chosen.location || (adoptedExternal ? L.location : E.location) || '',
    updatedAt: chosen.updatedAt || L.updatedAt || E.updatedAt || null,
    source: chosen.source,
    status: chosen.pct >= completionThresholdPct ? 'completed' : chosen.pct > 0 ? 'reading' : 'unread',
    adoptedExternal,
    reason,
  });

  if (!local && ext) {
    return finalize(E, true, 'external-newer-advance');
  }
  if (local && !ext) {
    return finalize(L, false, 'local-newer');
  }
  if (!local && !ext) {
    return finalize(L, false, 'equal');
  }

  // Caso 1: timestamps presentes em ambos os lados
  if (E.updatedAtMs > 0 && L.updatedAtMs > 0) {
    if (E.updatedAtMs > L.updatedAtMs) {
      if (E.pct >= L.pct) {
        return finalize(E, true, 'external-newer-advance');
      }
      if (forceAllowRegression) {
        return finalize(E, true, 'external-forced');
      }
      // Protecao contra regressao acidental (ex.: abrir copia limpa em 0% no outro aparelho)
      return finalize(L, false, 'regression-protected');
    }
    if (L.updatedAtMs > E.updatedAtMs) {
      return finalize(L, false, 'local-newer');
    }
    // Empate de timestamp: favorece o progresso mais avancado
    if (E.pct > L.pct) {
      return finalize(E, true, 'external-newer-advance');
    }
    return finalize(L, false, 'equal');
  }

  // Caso 2: timestamp ausente em pelo menos um lado -> nunca regride
  if (E.pct > L.pct) {
    return finalize(E, true, 'external-further-no-timestamp');
  }
  if (E.pct < L.pct) {
    if (forceAllowRegression) {
      return finalize(E, true, 'external-forced');
    }
    return finalize(L, false, 'regression-protected');
  }
  return finalize(L, false, 'equal');
}

/**
 * Seleciona o livro mais recente em andamento com arquivo local legivel
 * para o chip unico "Continuar Leitura" no topo da Biblioteca.
 */
export function pickContinueReadingBook(books = []) {
  if (!Array.isArray(books) || books.length === 0) return null;

  const candidates = books.filter((book) => {
    if (!book || typeof book !== 'object') return false;
    if (book.hasLocalFile === false) return false;
    if (book.drmProtected || book.isDrm) return false;
    const pct = Math.max(0, Math.min(100, Math.round(Number(book.progress) || 0)));
    const status = String(book.status || '').toLowerCase();
    if (status === 'completed') return false;
    return status === 'reading' || (pct > 0 && pct < 100);
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const ta = parseTimestampMs(a.lastReadAt || a.updatedAt || a.importedAt || a.createdAt);
    const tb = parseTimestampMs(b.lastReadAt || b.updatedAt || b.importedAt || b.createdAt);
    if (tb !== ta) return tb - ta;
    return (Number(b.progress) || 0) - (Number(a.progress) || 0);
  });

  const top = candidates[0];
  const progressPct = Math.max(0, Math.min(100, Math.round(Number(top.progress) || 0)));
  const cleanTitle = sanitizeShortText(top.title || 'Sem título', 44);
  return {
    book: top,
    progressPct,
    label: `Continuar: ${cleanTitle} · ${progressPct}%`,
  };
}
