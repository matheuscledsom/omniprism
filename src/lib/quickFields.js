/**
 * Registro extensivel de campos rapidos da folha de catalogacao (v2.8.0 — Fase 4A.4).
 * Permite adicionar campos por dominio/status (ex.: Formato e Versao, Onde assisti)
 * sem editar AddScreen.jsx ou QuickCatalogSheet.jsx.
 */

const VALID_DOMAINS = new Set(['cinema', 'reading', 'games', 'music', '*']);

/** @type {Map<string, Map<string, object>>} */
const quickFieldsByDomain = new Map();

function normalizeDomains(domain) {
  const arr = Array.isArray(domain) ? domain : [domain];
  return arr
    .map((d) => String(d || '').trim().toLowerCase())
    .filter((d) => VALID_DOMAINS.has(d));
}

export function registerQuickField(domain, field) {
  const domains = normalizeDomains(domain);
  if (domains.length === 0) {
    throw new Error(`Domínio inválido para registerQuickField: ${String(domain)}`);
  }
  if (!field || typeof field.id !== 'string' || !field.id.trim()) {
    throw new Error('registerQuickField exige um id textual não vazio.');
  }
  if (typeof field.render !== 'function') {
    throw new Error(`Campo rápido "${field.id}" exige função render(context).`);
  }

  const normalized = {
    id: field.id.trim(),
    order: Number.isFinite(Number(field.order)) ? Number(field.order) : 100,
    visibleIf: typeof field.visibleIf === 'function' ? field.visibleIf : () => true,
    render: field.render,
  };

  for (const dom of domains) {
    if (!quickFieldsByDomain.has(dom)) {
      quickFieldsByDomain.set(dom, new Map());
    }
    quickFieldsByDomain.get(dom).set(normalized.id, normalized);
  }

  return () => {
    for (const dom of domains) {
      unregisterQuickField(dom, normalized.id);
    }
  };
}

export function unregisterQuickField(domain, id) {
  const key = String(domain || '').trim().toLowerCase();
  const bucket = quickFieldsByDomain.get(key);
  if (!bucket) return false;
  return bucket.delete(String(id || '').trim());
}

export function getQuickFieldsForDomain(domain, status = '', context = {}) {
  const key = String(domain || '').trim().toLowerCase();
  const merged = new Map();

  for (const sourceKey of ['*', key]) {
    const bucket = quickFieldsByDomain.get(sourceKey);
    if (!bucket) continue;
    for (const [id, entry] of bucket.entries()) {
      merged.set(id, entry);
    }
  }

  const list = Array.from(merged.values()).filter((entry) => {
    try {
      return Boolean(entry.visibleIf(status, context));
    } catch {
      return false;
    }
  });

  list.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.id.localeCompare(b.id);
  });

  return list;
}

export function listRegisteredQuickFields() {
  const out = [];
  for (const [domain, bucket] of quickFieldsByDomain.entries()) {
    for (const entry of bucket.values()) {
      out.push({ domain, id: entry.id, order: entry.order });
    }
  }
  return out;
}

export function resetQuickFieldsForTests() {
  quickFieldsByDomain.clear();
}
