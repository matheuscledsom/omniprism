/**
 * Deep links por hash (#/add, #/search, #/doing) e Web Share Target GET (Fase 3D.5).
 * REGRA DE SEGURANCA: sanitiza tudo e NUNCA salva nenhuma obra automaticamente —
 * apenas navega ou pre-preenche a caixa de busca em Catalogar.
 */

export const MAX_SHARED_QUERY_LENGTH = 140;

export const PWA_PLATFORM_LIMITATIONS = Object.freeze([
  {
    platform: 'Android (Chrome / Edge PWA instalado)',
    shortcuts: 'Suportado ao pressionar e segurar o ícone na tela inicial.',
    shareTarget: 'Suportado no menu Compartilhar do sistema (GET preenche busca em Catalogar).',
  },
  {
    platform: 'iOS / iPadOS (Safari Adicionar à Tela de Início)',
    shortcuts: 'Suporte limitado/indisponível dependendo da versão do iOS.',
    shareTarget: 'Web Share Target não é suportado pelo Safari/WebKit; deep links por hash (#/add, #/search, #/doing) funcionam normalmente.',
  },
  {
    platform: 'Desktop (Chrome / Edge / Brave PWA)',
    shortcuts: 'Suportado no menu de contexto do ícone na barra de tarefas/dock.',
    shareTarget: 'Limitado ao Windows/ChromeOS; no Linux/macOS o share_target depende do integrador do sistema.',
  },
]);

export function sanitizeSharedQuery(raw = '') {
  if (typeof raw !== 'string') return '';
  // Remove tags HTML/scripts, caracteres de controle e esquemas perigosos
  let cleaned = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\b(?:javascript|data|vbscript)\s*:/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length > MAX_SHARED_QUERY_LENGTH) {
    cleaned = cleaned.slice(0, MAX_SHARED_QUERY_LENGTH).trim();
  }
  return cleaned;
}

function extractReadableHintFromUrl(rawUrl = '') {
  const clean = sanitizeSharedQuery(rawUrl);
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    // Extrai ultimo segmento legivel do caminho (ex.: slug de filme/livro/jogo)
    const segments = parsed.pathname
      .split('/')
      .map((s) => decodeURIComponent(s || '').trim())
      .filter((s) => s && !/^(title|movie|tv|book|game|album|dp|gp|watch|item)$/i.test(s));
    const candidate = segments[segments.length - 1] || '';
    const human = candidate.replace(/[-_]+/g, ' ').replace(/\.[a-z0-9]{2,5}$/i, '').trim();
    return sanitizeSharedQuery(human);
  } catch {
    return '';
  }
}

export function extractShareTargetQuery(search = '') {
  const params =
    search instanceof URLSearchParams
      ? search
      : new URLSearchParams(String(search || '').replace(/^\?/, ''));

  const rawTitle = params.get('title') || '';
  const rawText = params.get('text') || '';
  const rawUrl = params.get('url') || '';

  const hasShareParam =
    params.has('title') || params.has('text') || params.has('url');
  if (!hasShareParam) {
    return { isShare: false, query: '' };
  }

  const cleanTitle = sanitizeSharedQuery(rawTitle);
  // Remove URLs embutidas no texto compartilhado se ja houver titulo/texto legivel
  const textWithoutUrls = sanitizeSharedQuery(
    String(rawText || '').replace(/https?:\/\/\S+/gi, ' ')
  );
  const urlHint = extractReadableHintFromUrl(rawUrl);

  const chosen = cleanTitle || textWithoutUrls || urlHint;
  return {
    isShare: true,
    query: sanitizeSharedQuery(chosen),
  };
}

export function parseAppDeepLink({ hash = '', search = '' } = {}) {
  const searchStr = String(search || '');
  const hashStr = String(hash || '');

  // 1. Share target GET (?title=...&text=...&url=...) -> SOMENTE pre-preenche busca em Catalogar
  const share = extractShareTargetQuery(searchStr);
  if (share.isShare) {
    return {
      kind: 'share',
      tab: 'add',
      query: share.query,
      openCommandPalette: false,
      focusDoing: false,
      autoSave: false,
      shouldCleanUrl: true,
    };
  }

  // 2. Hash deep links simples (#/add, #/search, #/doing)
  const cleanHash = hashStr.replace(/^#/, '').trim();
  const [rawPath, hashQuery = ''] = cleanHash.split('?');
  const normalizedPath = String(rawPath || '').toLowerCase();

  if (normalizedPath === '/add') {
    const hashParams = new URLSearchParams(hashQuery);
    const q = sanitizeSharedQuery(hashParams.get('q') || hashParams.get('title') || '');
    return {
      kind: 'route',
      route: '#/add',
      tab: 'add',
      query: q,
      openCommandPalette: false,
      focusDoing: false,
      autoSave: false,
      shouldCleanUrl: Boolean(q),
    };
  }

  if (normalizedPath === '/search') {
    const hashParams = new URLSearchParams(hashQuery);
    const q = sanitizeSharedQuery(hashParams.get('q') || '');
    return {
      kind: 'route',
      route: '#/search',
      tab: 'list',
      query: q,
      openCommandPalette: true,
      focusDoing: false,
      autoSave: false,
      shouldCleanUrl: false,
    };
  }

  if (normalizedPath === '/doing') {
    return {
      kind: 'route',
      route: '#/doing',
      tab: 'home',
      query: '',
      openCommandPalette: false,
      focusDoing: true,
      autoSave: false,
      shouldCleanUrl: false,
    };
  }

  // 3. Compatibilidade com ?tab=add / ?tab=home legado
  const params = new URLSearchParams(searchStr.replace(/^\?/, ''));
  const legacyTab = String(params.get('tab') || '').toLowerCase();
  if (['home', 'list', 'add', 'stats', 'profile'].includes(legacyTab)) {
    return {
      kind: 'legacy-tab',
      tab: legacyTab,
      query: sanitizeSharedQuery(params.get('q') || ''),
      openCommandPalette: false,
      focusDoing: false,
      autoSave: false,
      shouldCleanUrl: false,
    };
  }

  return null;
}
