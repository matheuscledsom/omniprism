/**
 * Registro canônico de grupos de Configurações e localização única de funções (v2.8.0 — Fase 3A/3B).
 * Garante que nenhuma função de configuração apareça duplicada em dois grupos distintos,
 * aceitando aliases explícitos (ex.: gaveta Configurações da Biblioteca espelhando a mesma
 * fonte de estado/componentes de Leitura e Biblioteca) e continuando a reprovar duplicatas reais.
 */

export const SETTINGS_GROUPS = Object.freeze([
  {
    id: 'reading',
    hash: '#settings-reading',
    label: 'Leitura',
    description: 'Tempo de leitura, DNA de curadoria, preferências de sessão e Modo Calmo.',
  },
  {
    id: 'library',
    hash: '#settings-library',
    label: 'Biblioteca',
    description: 'Motor padrão de leitura, gestos, arquivos locais e importação CSV.',
  },
  {
    id: 'apis',
    hash: '#settings-apis',
    label: 'APIs',
    description: 'Status das fontes externas e chaves de API (TMDB, OMDb e IA).',
  },
  {
    id: 'sync-backup',
    hash: '#settings-sync-backup',
    label: 'Sync e Backup',
    description: 'Sincronização Supabase, conta e central de backup/restauração.',
  },
  {
    id: 'appearance',
    hash: '#settings-appearance',
    label: 'Aparência',
    description: 'Modos OKLCH, cor de ambiente, tipografia e preferências do aparelho.',
  },
  {
    id: 'advanced',
    hash: '#settings-advanced',
    label: 'Avançado',
    description: 'Shell clássico, atualização PWA, diagnóstico local e laboratório.',
  },
]);

export const LEGACY_SETTINGS_TAB_ALIASES = Object.freeze({
  dna: 'reading',
  privacy: 'reading',
  data: 'sync-backup',
  diagnostics: 'advanced',
});

export const APP_FUNCTION_LOCATIONS = Object.freeze([
  // Grupo 1: Leitura
  {
    id: 'settings.reading_time_switches',
    label: 'Interruptores de Tempo de Leitura (6 interruptores)',
    area: 'settings',
    groupId: 'reading',
    tapsFromBar: 3,
  },
  {
    id: 'settings.viewer_dna',
    label: 'DNA do Espectador e Preferências de Sessão',
    area: 'settings',
    groupId: 'reading',
    tapsFromBar: 3,
  },
  {
    id: 'settings.calm_mode_gamification',
    label: 'Modo Calmo e Gamificação',
    area: 'settings',
    groupId: 'reading',
    tapsFromBar: 3,
  },
  {
    id: 'settings.social_privacy',
    label: 'Privacidade Social (quando habilitado)',
    area: 'settings',
    groupId: 'reading',
    tapsFromBar: 3,
  },

  // Grupo 2: Biblioteca
  {
    id: 'settings.reader_engine_and_navigation',
    label: 'Motor de Leitura Padrão (EPUB), Modo de Toque, Modo e Animação de Página',
    area: 'settings',
    groupId: 'library',
    tapsFromBar: 3,
  },
  {
    id: 'settings.local_library_info',
    label: 'Armazenamento Local da Biblioteca',
    area: 'settings',
    groupId: 'library',
    tapsFromBar: 3,
  },
  {
    id: 'settings.eink_devices',
    label: 'Dispositivos E-ink (Kindle @kindle.com, Xteink Wi-Fi, pastas e formato preferido)',
    area: 'settings',
    groupId: 'library',
    tapsFromBar: 3,
  },
  {
    id: 'settings.import_catalog_csv',
    label: 'Importar Catálogo (CSV — Letterboxd / IMDb / MAL)',
    area: 'settings',
    groupId: 'library',
    tapsFromBar: 3,
  },

  // Grupo 3: APIs
  {
    id: 'settings.api_status_panel',
    label: 'Status das Fontes e Proxies (ApiStatusPanel)',
    area: 'settings',
    groupId: 'apis',
    tapsFromBar: 3,
  },
  {
    id: 'settings.api_keys',
    label: 'Chaves de API (TMDB, OMDb e IA)',
    area: 'settings',
    groupId: 'apis',
    tapsFromBar: 3,
  },

  // Grupo 4: Sync e Backup
  {
    id: 'settings.supabase_sync',
    label: 'Sincronização Supabase e Conta',
    area: 'settings',
    groupId: 'sync-backup',
    tapsFromBar: 3,
  },
  {
    id: 'settings.backup_restore',
    label: 'Backup e Restauração (.ccodex, .json, .csv, .md, Google Drive)',
    area: 'settings',
    groupId: 'sync-backup',
    tapsFromBar: 3,
  },

  // Grupo 5: Aparência
  {
    id: 'settings.oklch_studio',
    label: 'Modos OKLCH, Cor de Ambiente, Tipografia e Acabamento',
    area: 'settings',
    groupId: 'appearance',
    tapsFromBar: 3,
  },
  {
    id: 'settings.device_appearance',
    label: 'Preferências do Aparelho (Texto, Movimento, Densidade, Háptica e Som)',
    area: 'settings',
    groupId: 'appearance',
    tapsFromBar: 3,
  },

  // Grupo 6: Avançado
  {
    id: 'settings.classic_shell_fallback',
    label: 'Shell Clássico (fallback)',
    area: 'settings',
    groupId: 'advanced',
    tapsFromBar: 3,
  },
  {
    id: 'settings.pwa_update',
    label: 'Atualização do App (PWA)',
    area: 'settings',
    groupId: 'advanced',
    tapsFromBar: 3,
  },
  {
    id: 'settings.diagnostics',
    label: 'Diagnóstico Local (storage e log de erros)',
    area: 'settings',
    groupId: 'advanced',
    tapsFromBar: 3,
  },
  {
    id: 'settings.laboratory_flags',
    label: 'Laboratório de Interruptores',
    area: 'settings',
    groupId: 'advanced',
    tapsFromBar: 3,
  },
  {
    id: 'settings.help_and_about',
    label: 'Atalhos de Teclado, Tutorial, Novidades e Sobre',
    area: 'settings',
    groupId: 'advanced',
    tapsFromBar: 3,
  },

  // Aliases explícitos da gaveta "Configurações da Biblioteca" (mesmo componente e estado; SEM Importar CSV)
  {
    id: 'alias.library_sheet.reader_engine_and_navigation',
    label: 'Gaveta Configurações da Biblioteca → Motor e Navegação (alias)',
    area: 'alias',
    aliasOf: 'settings.reader_engine_and_navigation',
    surface: 'library-settings-sheet',
    groupId: null,
    tapsFromBar: 2,
  },
  {
    id: 'alias.library_sheet.reading_time_switches',
    label: 'Gaveta Configurações da Biblioteca → Tempo de Leitura (alias)',
    area: 'alias',
    aliasOf: 'settings.reading_time_switches',
    surface: 'library-settings-sheet',
    groupId: null,
    tapsFromBar: 2,
  },
  {
    id: 'alias.library_sheet.backup_restore',
    label: 'Gaveta Configurações da Biblioteca → Backup (alias)',
    area: 'alias',
    aliasOf: 'settings.backup_restore',
    surface: 'library-settings-sheet',
    groupId: null,
    tapsFromBar: 2,
  },

  // Navegação principal (barra inferior)
  {
    id: 'nav.home',
    label: 'Início (Em andamento e sugestão rápida)',
    area: 'tab',
    groupId: null,
    tapsFromBar: 1,
  },
  {
    id: 'nav.shelf',
    label: 'Estante (obras, + Adicionar, Filtrar e menu de ações)',
    area: 'tab',
    groupId: null,
    tapsFromBar: 1,
  },
  {
    id: 'nav.library',
    label: 'Biblioteca (leitor local EPUB/PDF/CBZ)',
    area: 'tab',
    groupId: null,
    tapsFromBar: 1,
  },
  {
    id: 'nav.stats',
    label: 'Métricas (KPIs, Compartilhar e seções recolhidas com Metas Anuais)',
    area: 'tab',
    groupId: null,
    tapsFromBar: 1,
  },
  {
    id: 'nav.profile',
    label: 'Perfil e engrenagem de Configurações',
    area: 'tab',
    groupId: null,
    tapsFromBar: 1,
  },
]);

export function resolveSettingsTabId(rawTabOrHash = '') {
  const clean = String(rawTabOrHash || '')
    .trim()
    .toLowerCase()
    .replace(/^#settings-/, '');
  if (!clean) return SETTINGS_GROUPS[0].id;
  if (SETTINGS_GROUPS.some((g) => g.id === clean)) {
    return clean;
  }
  if (clean in LEGACY_SETTINGS_TAB_ALIASES) {
    return LEGACY_SETTINGS_TAB_ALIASES[clean];
  }
  return SETTINGS_GROUPS[0].id;
}

export function getSettingsFunctionsByGroup(groupId) {
  return APP_FUNCTION_LOCATIONS.filter(
    (entry) => entry.area === 'settings' && entry.groupId === groupId
  );
}

export function getAliasesForFunction(canonicalId) {
  return APP_FUNCTION_LOCATIONS.filter(
    (entry) => entry.area === 'alias' && entry.aliasOf === canonicalId
  );
}

/**
 * Valida o registro de configurações:
 * - Nenhum `id` pode aparecer mais de uma vez (duplicata real reprovada);
 * - Nenhuma função canônica (`area: 'settings'`) pode existir em dois grupos distintos;
 * - Aliases explícitos (`area: 'alias'`) são aceitos SOMENTE quando `aliasOf` aponta para uma
 *   função canônica existente em `area: 'settings'` e nunca têm `groupId` de configurações;
 * - Toda função de `area: 'settings'` deve apontar para um grupo válido de SETTINGS_GROUPS.
 */
export function validateSettingsRegistry(entries = APP_FUNCTION_LOCATIONS) {
  const safeEntries = Array.isArray(entries) ? entries : [];
  const validGroups = new Set(SETTINGS_GROUPS.map((g) => g.id));
  const canonicalIds = new Set(
    safeEntries
      .filter((e) => e && e.area === 'settings' && e.id)
      .map((e) => e.id)
  );
  const seenIds = new Map();
  const duplicateIds = [];
  const invalidGroupIds = [];
  const invalidAliases = [];
  const groupsCovered = new Set();

  for (const entry of safeEntries) {
    if (!entry || !entry.id) continue;
    if (seenIds.has(entry.id)) {
      duplicateIds.push(entry.id);
    } else {
      seenIds.set(entry.id, entry.groupId || null);
    }

    if (entry.area === 'settings') {
      if (!validGroups.has(entry.groupId)) {
        invalidGroupIds.push({ id: entry.id, groupId: entry.groupId });
      } else {
        groupsCovered.add(entry.groupId);
      }
    } else if (entry.area === 'alias') {
      if (!entry.aliasOf || !canonicalIds.has(entry.aliasOf)) {
        invalidAliases.push({ id: entry.id, aliasOf: entry.aliasOf || null });
      }
      if (entry.groupId && validGroups.has(entry.groupId)) {
        // Alias explícito não pode ocupar um segundo grupo de Configurações (seria duplicata real)
        duplicateIds.push(entry.aliasOf || entry.id);
      }
    }
  }

  const emptyGroups = SETTINGS_GROUPS.map((g) => g.id).filter(
    (id) => !groupsCovered.has(id)
  );

  return {
    ok:
      duplicateIds.length === 0 &&
      invalidGroupIds.length === 0 &&
      invalidAliases.length === 0 &&
      emptyGroups.length === 0,
    duplicateIds,
    invalidGroupIds,
    invalidAliases,
    emptyGroups,
  };
}
