/**
 * Registro extensivel de secoes da ficha da obra (v2.8.0 — Fase 3D.3).
 * Permite adicionar recursos futuros (Ecos em Outros Mundos, Formato e Versao,
 * Re-experiencia) sem editar o nucleo de WorkDetailPage.jsx.
 */

const VALID_DOMAINS = new Set(['cinema', 'reading', 'games', 'music', '*']);

/** @type {Map<string, Map<string, object>>} */
const registryByDomain = new Map();

function normalizeDomainList(domain) {
  const raw = Array.isArray(domain) ? domain : [domain];
  return raw
    .map((d) => String(d || '').trim().toLowerCase())
    .filter((d) => VALID_DOMAINS.has(d));
}

export function registerWorkSection(domain, section) {
  const domains = normalizeDomainList(domain);
  if (domains.length === 0) {
    throw new Error(`Domínio inválido para registerWorkSection: ${String(domain)}`);
  }
  if (!section || typeof section.id !== 'string' || !section.id.trim()) {
    throw new Error('registerWorkSection exige um id textual não vazio.');
  }
  if (typeof section.render !== 'function') {
    throw new Error(`Seção "${section.id}" exige função render(context).`);
  }

  const normalized = {
    id: section.id.trim(),
    slot: typeof section.slot === 'string' && section.slot.trim() ? section.slot.trim() : 'overview',
    order: Number.isFinite(Number(section.order)) ? Number(section.order) : 100,
    visibleIf: typeof section.visibleIf === 'function' ? section.visibleIf : () => true,
    render: section.render,
  };

  for (const dom of domains) {
    if (!registryByDomain.has(dom)) {
      registryByDomain.set(dom, new Map());
    }
    registryByDomain.get(dom).set(normalized.id, normalized);
  }

  return () => {
    for (const dom of domains) {
      unregisterWorkSection(dom, normalized.id);
    }
  };
}

export function unregisterWorkSection(domain, id) {
  const key = String(domain || '').trim().toLowerCase();
  const bucket = registryByDomain.get(key);
  if (!bucket) return false;
  return bucket.delete(String(id || '').trim());
}

export function getWorkSectionsForDomain(domain, context = {}, { slot = null } = {}) {
  const key = String(domain || '').trim().toLowerCase();
  const merged = new Map();

  for (const sourceKey of ['*', key]) {
    const bucket = registryByDomain.get(sourceKey);
    if (!bucket) continue;
    for (const [id, entry] of bucket.entries()) {
      merged.set(id, entry);
    }
  }

  const list = Array.from(merged.values()).filter((entry) => {
    if (slot && entry.slot !== slot) return false;
    try {
      return Boolean(entry.visibleIf(context));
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

export function listRegisteredWorkSections() {
  const out = [];
  for (const [domain, bucket] of registryByDomain.entries()) {
    for (const entry of bucket.values()) {
      out.push({ domain, id: entry.id, slot: entry.slot, order: entry.order });
    }
  }
  return out;
}

export function resetWorkSectionsForTests() {
  registryByDomain.clear();
}
