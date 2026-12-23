import { getRegisteredCommands } from '../lib/commandRegistry.js';
import { getDisplayTitles } from '../utils/backlogHelpers.js';

export const GLOBAL_SEARCH_RECENT_KEY = 'omniprism_global_search_recent_v1';
export const MAX_RECENT_GLOBAL_SEARCHES = 5;

/**
 * Normaliza texto para busca global insensível a maiúsculas e acentos.
 */
export function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getSafeStorage(storage) {
  if (storage && typeof storage.getItem === 'function') return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadRecentGlobalSearches(storage = null) {
  const store = getSafeStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(GLOBAL_SEARCH_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => String(entry || '').trim())
      .filter((entry) => entry.length >= 2)
      .slice(0, MAX_RECENT_GLOBAL_SEARCHES);
  } catch {
    return [];
  }
}

export function recordRecentGlobalSearch(query, storage = null) {
  const clean = String(query || '').trim();
  if (clean.length < 2) return loadRecentGlobalSearches(storage);
  const store = getSafeStorage(storage);
  const current = loadRecentGlobalSearches(store);
  const normalizedTarget = normalizeSearchText(clean);
  const next = [
    clean,
    ...current.filter((entry) => normalizeSearchText(entry) !== normalizedTarget),
  ].slice(0, MAX_RECENT_GLOBAL_SEARCHES);
  if (store) {
    try {
      store.setItem(GLOBAL_SEARCH_RECENT_KEY, JSON.stringify(next));
    } catch {
      // Ignora erro de quota/privacidade
    }
  }
  return next;
}

export function clearRecentGlobalSearches(storage = null) {
  const store = getSafeStorage(storage);
  if (store) {
    try {
      store.removeItem(GLOBAL_SEARCH_RECENT_KEY);
    } catch {
      // Ignora erro de storage
    }
  }
  return [];
}

function collectWorkNotesAndQuotes(item) {
  const chunks = [];
  if (item.notes) chunks.push(String(item.notes));
  if (item.personalNotes) chunks.push(String(item.personalNotes));
  if (item.review) chunks.push(String(item.review));
  if (item.favoriteScene) chunks.push(String(item.favoriteScene));
  if (item.favoriteQuote) chunks.push(String(item.favoriteQuote));
  if (item.checkpoint) chunks.push(String(item.checkpoint));
  if (Array.isArray(item.quotes)) {
    for (const q of item.quotes) {
      if (typeof q === 'string' && q.trim()) chunks.push(q);
      else if (q && typeof q.text === 'string' && q.text.trim()) chunks.push(q.text);
    }
  }
  if (Array.isArray(item.highlights)) {
    for (const hl of item.highlights) {
      if (!hl) continue;
      if (hl.text) chunks.push(String(hl.text));
      if (hl.note) chunks.push(String(hl.note));
    }
  }
  if (Array.isArray(item.playSessions)) {
    for (const ps of item.playSessions) {
      if (ps?.note) chunks.push(String(ps.note));
    }
  }
  return chunks;
}

function findMatchingSnippet(chunks, normalizedQuery) {
  if (!normalizedQuery || !Array.isArray(chunks) || chunks.length === 0) return '';
  for (const raw of chunks) {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (normalizeSearchText(clean).includes(normalizedQuery)) {
      return clean.length > 72 ? `${clean.slice(0, 72)}...` : clean;
    }
  }
  return '';
}

export function buildCommandPaletteEntries({
  query = '',
  items = [],
  collections = [],
  visualFolders = [],
  libraryBooks = [],
  onNavigateTab,
  onSelectItem,
  onSelectCollection,
  onSelectVisualFolder,
  onSelectLibraryBook,
  onOpenThemeStudio,
  onOpenRoulette,
  onExportBackup,
  onToggleFocusTheme,
  onSyncNow,
  onCheckPwaUpdate,
  onOpenDiagnostics,
  onCycleTheme,
}) {
  const q = normalizeSearchText(query);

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
      label: 'Ir para Estante',
      hint: 'Parede de capas e filtros dos 4 mundos',
      iconKey: 'library',
      run: () => onNavigateTab?.('list'),
    },
    {
      id: 'act-library',
      kind: 'Aba',
      label: 'Ir para Biblioteca',
      hint: 'Leitor local EPUB, PDF e CBZ no aparelho',
      iconKey: 'library',
      run: () => onNavigateTab?.('library'),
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
      searchBlob: normalizeSearchText(
        `${cmd.label} ${cmd.hint} ${cmd.kind} ${(cmd.keywords || []).join(' ')}`
      ),
      run: () => cmd.run?.({ items, collections, query }),
    })
  );

  const prioritizedDynamic = dynamicCommands.filter((c) => c.order < 50);
  const regularDynamic = dynamicCommands.filter((c) => c.order >= 50);
  const staticActions = actions.map((a) => ({
    ...a,
    searchBlob: normalizeSearchText(`${a.label} ${a.hint} ${a.kind}`),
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
      const creators = [item.creator, item.director, item.studio, item.author]
        .filter(Boolean)
        .filter((v, idx, arr) => arr.indexOf(v) === idx);
      const creatorLabel = creators[0] || '';
      const universeLabel = item.universeName || item.franchiseName || item.seriesName || '';
      const notesChunks = collectWorkNotesAndQuotes(item);
      const baseBlob = normalizeSearchText(
        [
          item.title,
          item.originalTitle,
          ...creators,
          item.imdbId,
          item.universeName,
          item.franchiseName,
          item.seriesName,
          item.currentArc,
          item.gamePlatform,
          item.gameStore,
          ...(Array.isArray(item.genres) ? item.genres : []),
          ...(Array.isArray(item.tags) ? item.tags : []),
        ]
          .filter(Boolean)
          .join(' ')
      );
      const notesBlob = notesChunks.length > 0 ? normalizeSearchText(notesChunks.join(' ')) : '';

      let hint =
        [creatorLabel, item.releaseYear, universeLabel].filter(Boolean).join(' · ') ||
        'Obra catalogada';

      if (q && !baseBlob.includes(q) && notesBlob.includes(q)) {
        const snippet = findMatchingSnippet(notesChunks, q);
        if (snippet) {
          hint = `Nota/Destaque: "${snippet}"`;
        }
      }

      return {
        id: `work-${item.id}`,
        kind: 'Catálogo',
        label: titles.primary || item.title,
        hint,
        searchBlob: notesBlob ? `${baseBlob} ${notesBlob}` : baseBlob,
        iconKey: 'film',
        recordSearch: true,
        run: () => onSelectItem?.(item),
      };
    });

  const libraryBookEntries = (Array.isArray(libraryBooks) ? libraryBooks : [])
    .filter((book) => book && book.id)
    .map((book) => {
      const noteChunks = [];
      if (Array.isArray(book.highlights)) {
        for (const hl of book.highlights) {
          if (hl?.text) noteChunks.push(String(hl.text));
          if (hl?.note) noteChunks.push(String(hl.note));
        }
      }
      if (Array.isArray(book.bookmarks)) {
        for (const bm of book.bookmarks) {
          if (bm?.excerpt) noteChunks.push(String(bm.excerpt));
          if (bm?.chapterTitle) noteChunks.push(String(bm.chapterTitle));
          if (bm?.label) noteChunks.push(String(bm.label));
        }
      }
      const baseBlob = normalizeSearchText(
        [book.title, book.author, book.series, book.format].filter(Boolean).join(' ')
      );
      const notesBlob = noteChunks.length > 0 ? normalizeSearchText(noteChunks.join(' ')) : '';
      let hint =
        [book.author, String(book.format || 'EPUB').toUpperCase()]
          .filter(Boolean)
          .join(' · ') || 'Livro na Biblioteca local';

      if (q && !baseBlob.includes(q) && notesBlob.includes(q)) {
        const snippet = findMatchingSnippet(noteChunks, q);
        if (snippet) {
          hint = `Trecho no leitor: "${snippet}"`;
        }
      }

      return {
        id: `libbook-${book.id}`,
        kind: 'Biblioteca',
        label: book.title || 'Livro sem título',
        hint,
        searchBlob: notesBlob ? `${baseBlob} ${notesBlob}` : baseBlob,
        iconKey: 'book',
        recordSearch: true,
        run: () => {
          if (typeof onSelectLibraryBook === 'function') {
            onSelectLibraryBook(book);
          } else {
            onNavigateTab?.('library');
          }
        },
      };
    });

  const visualFolderEntries = (Array.isArray(visualFolders) ? visualFolders : [])
    .filter((f) => f && f.id && !f.archived)
    .map((folder) => {
      const count = Array.isArray(folder.orderedWorkIds) ? folder.orderedWorkIds.length : 0;
      return {
        id: `vfolder-${folder.id}`,
        kind: 'Pasta',
        label: folder.name,
        hint: `Abrir pasta (${count} ${count === 1 ? 'obra' : 'obras'})`,
        searchBlob: normalizeSearchText(`${folder.name || ''} ${folder.role || ''}`),
        iconKey: 'folder',
        recordSearch: true,
        run: () => {
          if (typeof onSelectVisualFolder === 'function') {
            onSelectVisualFolder(folder);
          } else {
            onNavigateTab?.('list');
          }
        },
      };
    });

  // Sagas/universos automáticos sem pasta vinculada
  const linkedUnivs = new Set(
    (Array.isArray(visualFolders) ? visualFolders : [])
      .map((f) => String(f?.linkedUniverseId || '').trim())
      .filter(Boolean)
  );
  const univBuckets = new Map();
  for (const w of Array.isArray(items) ? items : []) {
    const uId = String(w?.universeId || w?.progress_data?.universeId || '').trim();
    if (!uId || linkedUnivs.has(uId)) continue;
    if (!univBuckets.has(uId)) {
      univBuckets.set(uId, {
        id: `auto-universe:${uId}`,
        name:
          String(w?.universeName || w?.progress_data?.universeName || w?.franchiseName || '').trim() ||
          uId.replace(/^univ:/, ''),
        linkedUniverseId: uId,
        workIds: [],
      });
    }
    univBuckets.get(uId).workIds.push(String(w.id));
  }
  const autoSagaEntries = Array.from(univBuckets.values())
    .filter((u) => u.workIds.length >= 2)
    .map((u) => ({
      id: `saga-${u.linkedUniverseId}`,
      kind: 'Saga',
      label: u.name,
      hint: `Saga automática (${u.workIds.length} obras)`,
      searchBlob: normalizeSearchText(u.name),
      iconKey: 'folder',
      recordSearch: true,
      run: () => {
        if (typeof onSelectVisualFolder === 'function') {
          onSelectVisualFolder({
            id: u.id,
            name: u.name,
            kind: 'universe',
            role: 'saga',
            worldScope: 'all',
            linkedUniverseId: u.linkedUniverseId,
            orderedWorkIds: u.workIds,
            orderMode: 'chronological',
          });
        } else {
          onNavigateTab?.('list');
        }
      },
    }));

  const collectionEntries = (Array.isArray(collections) ? collections : [])
    .filter((col) => !visualFolderEntries.some((vf) => vf.id === `vfolder-${col.id}`))
    .map((col) => ({
      id: `col-${col.id}`,
      kind: 'Coleção',
      label: col.name,
      hint: 'Abrir coleção no Catálogo',
      searchBlob: normalizeSearchText(col.name || ''),
      iconKey: 'folder',
      recordSearch: true,
      run: () => {
        onSelectCollection?.(col.id);
        onNavigateTab?.('list');
      },
    }));

  const allFolderEntries = [...visualFolderEntries, ...autoSagaEntries, ...collectionEntries];

  if (!q) {
    return [
      ...prioritizedDynamic.slice(0, 6),
      ...staticActions.slice(0, 10),
      ...regularDynamic.slice(0, 3),
      ...allFolderEntries.slice(0, 3),
      ...workEntries.slice(0, 4),
    ];
  }

  const matchedActions = allActions.filter((a) => a.searchBlob.includes(q));
  const matchedCollections = allFolderEntries.filter((c) => c.searchBlob.includes(q));
  const matchedWorks = workEntries.filter((b) => b.searchBlob.includes(q));
  const matchedLibraryBooks = libraryBookEntries.filter((b) => b.searchBlob.includes(q));

  return [
    ...matchedWorks.slice(0, 8),
    ...matchedLibraryBooks.slice(0, 5),
    ...matchedCollections.slice(0, 4),
    ...matchedActions.slice(0, 8),
  ];
}
