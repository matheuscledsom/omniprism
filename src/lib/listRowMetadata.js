/**
 * Helper puro para montar a linha única de detalhes do modo Lista na Estante,
 * impedindo repetições como "Metal · Metal", "Físico · Físico" ou páginas duas vezes.
 */

function normalizeToken(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const PAGE_METRIC_RE = /(?:^|\b)(?:p\.?\s*\d+|pag(?:s|ina|inas)?\.?\s*\d+|\d+\s*(?:\/\s*\d+\s*)?p[aá]g(?:s|ina|inas)?\.?)(?:\b|$)/i;

export function buildDeduplicatedListDetailLine(rawParts = [], { maxParts = 4 } = {}) {
  if (!Array.isArray(rawParts)) return '';

  const seen = new Set();
  let hasPageMetric = false;
  const result = [];

  for (const raw of rawParts) {
    if (raw === null || raw === undefined || raw === false) continue;
    const chunks = String(raw)
      .split(/\s*[·|•]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const chunk of chunks) {
      const norm = normalizeToken(chunk);
      if (!norm) continue;
      if (seen.has(norm)) continue;

      const isPage = PAGE_METRIC_RE.test(norm);
      if (isPage) {
        if (hasPageMetric) continue;
        hasPageMetric = true;
      }

      seen.add(norm);
      result.push(chunk);
      if (result.length >= maxParts) {
        return result.join(' · ');
      }
    }
  }

  return result.join(' · ');
}
