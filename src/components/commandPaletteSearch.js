import { getRegisteredCommands } from '../lib/commandRegistry.js';
import { getDisplayTitles } from '../utils/backlogHelpers.js';

export function buildCommandPaletteEntries({
  query = '',
  items = [],
  collections = [],
  onNavigateTab,
  onSelectItem,
  onSelectCollection,
  onOpenThemeStudio,
  onOpenRoulette,
  onExportBackup,
  onToggleFocusTheme,
  onSyncNow,
  onCheckPwaUpdate,
  onOpenDiagnostics,
  onCycleTheme,
}) {
  const q = String(query || '').trim().toLowerCase();

  const actions = [
    {
      id: 'act-home',
      kind: 'Aba',
      label: 'Ir para Início',
      hint: 'Obras em andamento e check-in de sessão',
      iconKey: 'home',
      run: () => onNavigateTab?.('home'),
    },
    {
      id: 'act-list',
      kind: 'Aba',
      label: 'Ir para Catálogo',
      hint: 'Parede de capas e filtros dos 4 mundos',
      iconKey: 'library',
      run: () => onNavigateTab?.('list'),
    },
    {
      id: 'act-add',
      kind: 'Ação',
      label: 'Abrir Catalogar',
      hint: 'Buscar e catalogar filmes, séries, livros, games e música',
      iconKey: 'plus',
      run: () => onNavigateTab?.('add'),
    },
    {
      id: 'act-stats',
      kind: 'Aba',
      label: 'Ir para Métricas',
      hint: 'Panorama dos 4 mundos e Omni Wrapped',
      iconKey: 'stats',
      run: () => onNavigateTab?.('stats'),
    },
    {
      id: 'act-profile',
      kind: 'Aba',
      label: 'Ir para Perfil',
      hint: 'Identidade, Favoritos da Vida, backup e ajustes',
      iconKey: 'user',
      run: () => onNavigateTab?.('profile'),
    },
    {
      id: 'act-sync-now',
      kind: 'Nuvem',
      label: 'Sincronizar agora',
      hint: 'Executar sincronização manual com o Supabase',
      iconKey: 'cloud',
      run: () => onSyncNow?.(),
    },
    {
      id: 'act-check-update',
      kind: 'Sistema',
      label: 'Verificar atualização',
      hint: 'Conferir nova versão do app instalado (PWA)',
      iconKey: 'refresh',
      run: () => onCheckPwaUpdate?.(),
    },
    {
      id: 'act-diagnostics',
      kind: 'Sistema',
      label: 'Abrir Diagnóstico',
      hint: 'Versão, storage, fontes de API e log local de erros',
      iconKey: 'activity',
      run: () => onOpenDiagnostics?.(),
    },
    {
      id: 'act-cycle-theme',
      kind: 'Aparência',
      label: 'Alternar tema',
      hint: 'Alternar entre Dark, White, Sépia e Automático (sistema)',
      iconKey: 'palette',
      run: () => (onCycleTheme ? onCycleTheme() : onToggleFocusTheme?.()),
    },
    {
      id: 'act-themes',
      kind: 'Aparência',
      label: 'Abrir Temas & Aparência',
      hint: 'Motor OKLCH, cor de ambiente e preferências deste aparelho',
      iconKey: 'palette',
      run: () => onOpenThemeStudio?.(),
    },
    {
      id: 'act-roulette',
      kind: 'Curadoria',
      label: 'Sortear da fila',
      hint: 'Escolhe aleatoriamente a próxima obra da fila do mundo ativo',
      iconKey: 'film',
      run: () => onOpenRoulette?.(),
    },
    {
      id: 'act-backup',
      kind: 'Dados',
      label: 'Exportar Cópia de Segurança (.json SHA-256)',
      hint: 'Baixar ou compartilhar backup',
      iconKey: 'download',
      run: () => onExportBackup?.(),
    },
  ];

  // Comandos dinamicos registrados por modulos/telas via registerCommand(...)
  const dynamicCommands = getRegisteredCommands({ items, collections, query }).map(
    (cmd) => ({
      id: `ext-${cmd.id}`,
      kind: cmd.kind || 'Comando',
      label: cmd.label,
      hint: cmd.hint || '',
      iconKey: cmd.iconKey || 'command',
      order: cmd.order ?? 100,
      searchBlob: `${cmd.label} ${cmd.hint} ${cmd.kind} ${(cmd.keywords || []).join(' ')}`.toLowerCase(),
      run: () => cmd.run?.({ items, collections, query }),
    })
  );

  const prioritizedDynamic = dynamicCommands.filter((c) => c.order < 50);
  const regularDynamic = dynamicCommands.filter((c) => c.order >= 50);
  const staticActions = actions.map((a) => ({
    ...a,
    searchBlob: `${a.label} ${a.hint} ${a.kind}`.toLowerCase(),
  }));

  const allActions = [
    ...prioritizedDynamic,
    ...staticActions,
    ...regularDynamic,
  ];

  const workEntries = (Array.isArray(items) ? items : [])
    .filter((i) => i && i.inBacklog !== false)
    .map((item) => {
      const titles = getDisplayTitles(item, 'bilingual');
      const creator = item.director || item.studio || item.author || '';
      const franchiseLabel = item.franchiseName || item.seriesName || '';
      return {
        id: `work-${item.id}`,
        kind: 'Catálogo',
        label: titles.primary || item.title,
        hint:
          [creator, item.releaseYear, franchiseLabel].filter(Boolean).join(' · ') ||
          'Obra catalogada',
        searchBlob: `${item.title || ''} ${item.originalTitle || ''} ${creator} ${item.imdbId || ''} ${franchiseLabel} ${(item.genres || []).join(' ')}`.toLowerCase(),
        iconKey: 'film',
        run: () => onSelectItem?.(item),
      };
    });

  const collectionEntries = (Array.isArray(collections) ? collections : []).map((col) => ({
    id: `col-${col.id}`,
    kind: 'Coleção',
    label: col.name,
    hint: 'Abrir coleção no Catálogo',
    searchBlob: String(col.name || '').toLowerCase(),
    iconKey: 'folder',
    run: () => {
      onSelectCollection?.(col.id);
      onNavigateTab?.('list');
    },
  }));

  if (!q) {
    return [
      ...prioritizedDynamic.slice(0, 6),
      ...staticActions.slice(0, 10),
      ...regularDynamic.slice(0, 3),
      ...collectionEntries.slice(0, 3),
      ...workEntries.slice(0, 4),
    ];
  }

  const matchedActions = allActions.filter((a) => a.searchBlob.includes(q));
  const matchedCollections = collectionEntries.filter((c) => c.searchBlob.includes(q));
  const matchedWorks = workEntries.filter((b) => b.searchBlob.includes(q));

  return [
    ...matchedWorks.slice(0, 8),
    ...matchedCollections.slice(0, 4),
    ...matchedActions.slice(0, 8),
  ];
}
