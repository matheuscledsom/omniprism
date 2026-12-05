/**
 * Interruptores de recursos do OMNIPRISM (v2.8.0 — Fase 3C/3D).
 * - Padroes definidos no codigo; sobrescritas salvas apenas localmente neste aparelho.
 * - NUNCA escondem, apagam ou alteram dados do catalogo/IndexedDB/nuvem.
 */

export const FEATURE_FLAGS_STORAGE_KEY = 'omniprism_feature_flags_v1';
export const NATIVE_SHELL_DEFAULT_MIGRATION_KEY = 'omniprism_native_shell_default_v280';
export const FEATURE_FLAGS_EVENT = 'omniprism:feature-flags-changed';

export const FEATURE_FLAG_DEFINITIONS = Object.freeze([
  {
    id: 'nativeShell',
    label: 'Shell Nativo',
    description:
      'Ativa a navegação com títulos grandes que encolhem ao rolar, barra inferior nativa, gesto de voltar pela borda e barra lateral em telas largas. Desligue para voltar ao Shell clássico.',
    defaultValue: true,
    category: 'interface',
  },
  {
    id: 'nativeCoverTransition',
    label: 'Transição Capa -> Ficha',
    description:
      'Usa a View Transitions API como melhoria progressiva ao abrir a ficha a partir de uma capa (respeita movimento reduzido).',
    defaultValue: false,
    category: 'motion',
  },
  {
    id: 'commandPalette',
    label: 'Paleta de Comandos',
    description:
      'Habilita busca rápida e comandos globais por Ctrl/Cmd+K e ícone de lupa.',
    defaultValue: true,
    category: 'navigation',
  },
  {
    id: 'workSectionRegistry',
    label: 'Registro Extensível da Ficha',
    description:
      'Permite carregar seções modulares registradas dinamicamente na ficha da obra sem alterar o núcleo da tela.',
    defaultValue: true,
    category: 'architecture',
  },
  {
    id: 'swipeActions',
    label: 'Ações por Deslize na Estante',
    description:
      'Habilita gestos de deslizar para concluir, editar ou excluir (com Desfazer) nas linhas da Estante, respeitando a borda esquerda de voltar.',
    defaultValue: true,
    category: 'gestures',
  },
  {
    id: 'contextMenu',
    label: 'Menu de Contexto (Pressionar e Segurar)',
    description:
      'Habilita menu rápido ao pressionar e segurar cartões ou linhas da Estante para mudar status, adicionar à coleção, abrir ou excluir.',
    defaultValue: true,
    category: 'gestures',
  },
  {
    id: 'savedViews',
    label: 'Visões Salvas na Estante',
    description:
      'Permite salvar combinações de domínio, filtros, ordenação e modo de exibição como atalhos locais (omniprism_saved_views_v1).',
    defaultValue: true,
    category: 'navigation',
  },
  {
    id: 'nativeGallery',
    label: 'Galeria de Primitivos (Dev)',
    description:
      'Libera o acesso interno à galeria dos componentes nativos nos 3 modos de superfície e 4 mundos.',
    defaultValue: false,
    category: 'developer',
  },
]);

export const DEFAULT_FEATURE_FLAGS = Object.freeze(
  FEATURE_FLAG_DEFINITIONS.reduce((acc, def) => {
    acc[def.id] = def.defaultValue;
    return acc;
  }, {})
);

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Migração única (v2.8.0 Fase 3A):
 * Se o aparelho tinha uma sobrescrita antiga `nativeShell: false` gravada antes
 * de o Shell Nativo virar padrão, limpa apenas essa sobrescrita uma única vez
 * e grava o marcador `NATIVE_SHELL_DEFAULT_MIGRATION_KEY`.
 * Escolhas futuras do usuário pelo "Shell clássico" são preservadas permanentemente.
 */
export function migrateLegacyNativeShellDefault(storage = getDefaultStorage()) {
  try {
    if (
      !storage ||
      typeof storage.getItem !== 'function' ||
      typeof storage.setItem !== 'function'
    ) {
      return { migrated: false, hadLegacyFalse: false };
    }
    if (storage.getItem(NATIVE_SHELL_DEFAULT_MIGRATION_KEY) === '1') {
      return { migrated: false, hadLegacyFalse: false };
    }

    let hadLegacyFalse = false;
    const raw = storage.getItem(FEATURE_FLAGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.nativeShell === false) {
        hadLegacyFalse = true;
        delete parsed.nativeShell;
        if (Object.keys(parsed).length === 0) {
          if (typeof storage.removeItem === 'function') {
            storage.removeItem(FEATURE_FLAGS_STORAGE_KEY);
          } else {
            storage.setItem(FEATURE_FLAGS_STORAGE_KEY, '{}');
          }
        } else {
          storage.setItem(FEATURE_FLAGS_STORAGE_KEY, JSON.stringify(parsed));
        }
      }
    }

    storage.setItem(NATIVE_SHELL_DEFAULT_MIGRATION_KEY, '1');
    return { migrated: hadLegacyFalse, hadLegacyFalse };
  } catch {
    return { migrated: false, hadLegacyFalse: false };
  }
}

export function loadFeatureFlagOverrides(storage = getDefaultStorage()) {
  const overrides = {};
  try {
    if (!storage || typeof storage.getItem !== 'function') return overrides;
    migrateLegacyNativeShellDefault(storage);
    const raw = storage.getItem(FEATURE_FLAGS_STORAGE_KEY);
    if (!raw) return overrides;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return overrides;
    for (const def of FEATURE_FLAG_DEFINITIONS) {
      if (typeof parsed[def.id] === 'boolean') {
        overrides[def.id] = parsed[def.id];
      }
    }
  } catch {
    // Fallback silencioso para padroes no codigo
  }
  return overrides;
}

export function getFeatureFlags(storage = getDefaultStorage()) {
  return {
    ...DEFAULT_FEATURE_FLAGS,
    ...loadFeatureFlagOverrides(storage),
  };
}

export function isFeatureEnabled(flagId, storage = getDefaultStorage()) {
  if (!(flagId in DEFAULT_FEATURE_FLAGS)) return false;
  const flags = getFeatureFlags(storage);
  return Boolean(flags[flagId]);
}

export function setFeatureFlagOverride(
  flagId,
  enabled,
  { storage = getDefaultStorage(), emitEvent = true } = {}
) {
  if (!(flagId in DEFAULT_FEATURE_FLAGS)) {
    return getFeatureFlags(storage);
  }
  const overrides = {
    ...loadFeatureFlagOverrides(storage),
    [flagId]: Boolean(enabled),
  };
  try {
    if (storage && typeof storage.setItem === 'function') {
      if (flagId === 'nativeShell') {
        storage.setItem(NATIVE_SHELL_DEFAULT_MIGRATION_KEY, '1');
      }
      storage.setItem(FEATURE_FLAGS_STORAGE_KEY, JSON.stringify(overrides));
    }
  } catch {
    // Silencioso em quota restrita
  }
  const nextFlags = {
    ...DEFAULT_FEATURE_FLAGS,
    ...overrides,
  };
  if (emitEvent && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(FEATURE_FLAGS_EVENT, { detail: nextFlags }));
  }
  return nextFlags;
}

export function resetFeatureFlagOverrides({
  storage = getDefaultStorage(),
  emitEvent = true,
} = {}) {
  try {
    if (storage && typeof storage.removeItem === 'function') {
      storage.removeItem(FEATURE_FLAGS_STORAGE_KEY);
    }
  } catch {
    // Silencioso
  }
  const defaults = { ...DEFAULT_FEATURE_FLAGS };
  if (emitEvent && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(FEATURE_FLAGS_EVENT, { detail: defaults }));
  }
  return defaults;
}

export function subscribeFeatureFlags(listener) {
  if (typeof window === 'undefined' || typeof listener !== 'function') {
    return () => {};
  }
  const handleCustom = (e) => {
    listener(e?.detail || getFeatureFlags());
  };
  const handleStorage = (e) => {
    if (!e || e.key === FEATURE_FLAGS_STORAGE_KEY) {
      listener(getFeatureFlags());
    }
  };
  window.addEventListener(FEATURE_FLAGS_EVENT, handleCustom);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(FEATURE_FLAGS_EVENT, handleCustom);
    window.removeEventListener('storage', handleStorage);
  };
}
