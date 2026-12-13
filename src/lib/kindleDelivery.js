/**
 * Entrega pela Nuvem, Compartilhamento Nativo e Fallback para Kindle (OmniPrism Parte 4).
 *
 * Carregado EXCLUSIVAMENTE via `import()` dinâmico (fora do bundle inicial e precache).
 * - Máquina de estados: `idle -> preparing -> ready -> sending -> done | error`
 * - Trava anti-duplo-clique por `bookId + format`
 * - Timeout de 45 s com AbortController e cancelamento explícito
 * - Só grava `lastSentToKindleAt` / `lastSentFormat` / `lastSentVia` / `sendHistory` em 2xx (falha nunca grava)
 * - Fallback honesto em 501 / offline / erro de rede / 413: download + cópia do @kindle.com + página Send to Kindle
 * - Anti-armadilha de gesto: preparar o arquivo ANTES; `navigator.share` / `window.open` no clique direto final
 * - Nenhum segredo no front, log ou teste.
 */

import {
  MAX_BOOK_SEND_HISTORY,
  normalizeBookSendHistory,
} from '../services/bookStorage.js';

export const KINDLE_SEND_ENDPOINT = '/api/send-kindle';
export const KINDLE_CLIENT_TIMEOUT_MS = 45_000;
export const KINDLE_RECIPIENT_REGEX = /^[^\s@<>",;]+@kindle\.com$/;

// URL oficial unificada da Amazon (contas Amazon Brasil fazem login diretamente e redirecionam;
// link de navegação em nova aba, nunca chamado via fetch)
const AMAZON_SEND_TO_KINDLE_NAV = Object.freeze({
  linkUrl: 'https://www.amazon.com/sendtokindle',
});
export const AMAZON_SEND_TO_KINDLE_URL = AMAZON_SEND_TO_KINDLE_NAV.linkUrl;

export const KINDLE_EMAIL_SUCCESS_MESSAGE =
  'Enviado ao servidor de e-mail. Pode levar alguns minutos para aparecer no Kindle. Se não chegar, confira se o remetente está aprovado na Amazon.';

export const KINDLE_APPROVED_SENDER_NOTICE =
  'Aprove o e-mail remetente em Gerenciar seu conteúdo e dispositivos na Amazon.';

export const DELIVERY_STATES = Object.freeze({
  IDLE: 'idle',
  PREPARING: 'preparing',
  READY: 'ready',
  SENDING: 'sending',
  DONE: 'done',
  ERROR: 'error',
});

const activeSendLocks = new Set();

export function normalizeKindleEmailAddress(raw = '') {
  const clean = String(raw || '').trim().toLowerCase();
  return KINDLE_RECIPIENT_REGEX.test(clean) ? clean : '';
}

export function isValidKindleEmailAddress(raw = '') {
  return Boolean(normalizeKindleEmailAddress(raw));
}

export function getDeliveryLockKey(bookId = '', format = 'epub') {
  return `${String(bookId || 'anon').trim()}:${String(format || 'epub').trim().toLowerCase()}`;
}

export function isDeliveryLocked(bookId, format = 'epub') {
  return activeSendLocks.has(getDeliveryLockKey(bookId, format));
}

export function clearDeliveryLocksForTests() {
  activeSendLocks.clear();
}

/**
 * Monta o patch não-destrutivo de sucesso no registro do livro.
 * Deve ser aplicado APENAS quando a entrega realmente retornou sucesso (2xx / concluído).
 */
export function buildBookSendSuccessPatch(
  book = {},
  { via = 'email', format = 'epub', at = new Date().toISOString(), sha256 = '', filename = '' } = {}
) {
  const existing = normalizeBookSendHistory(book?.sendHistory);
  const newEntry = {
    at,
    via,
    format: String(format || 'epub').trim().toLowerCase(),
    ok: true,
    ...(sha256 ? { sha256: String(sha256).trim().toLowerCase() } : {}),
    ...(filename ? { filename: String(filename).trim().slice(0, 140) } : {}),
  };
  const nextHistory = [newEntry, ...existing].slice(0, MAX_BOOK_SEND_HISTORY);

  return {
    lastSentToKindleAt: at,
    lastSentFormat: newEntry.format,
    lastSentVia: via,
    sendHistory: nextHistory,
  };
}

/**
 * Cria uma máquina de estados controlada para o fluxo de entrega com cancelamento.
 */
export function createKindleDeliveryMachine(initialState = DELIVERY_STATES.IDLE) {
  let state = initialState;
  let controller = null;
  const listeners = new Set();

  const emit = (meta = {}) => {
    for (const fn of listeners) {
      try {
        fn({ state, ...meta });
      } catch {
        // Ignora erro de listener
      }
    }
  };

  return {
    getState: () => state,
    subscribe(fn) {
      if (typeof fn === 'function') listeners.add(fn);
      return () => listeners.delete(fn);
    },
    transition(nextState, meta = {}) {
      state = nextState;
      emit(meta);
      return state;
    },
    attachAbortController(ctrl) {
      controller = ctrl;
    },
    cancel() {
      if (controller) {
        try {
          controller.abort();
        } catch {
          // Já abortado
        }
        controller = null;
      }
      if (state === DELIVERY_STATES.PREPARING || state === DELIVERY_STATES.SENDING) {
        state = DELIVERY_STATES.IDLE;
        emit({ cancelled: true });
      }
    },
  };
}

/**
 * Envia EPUB já preparado para `/api/send-kindle` com:
 * - Trava anti-duplo-clique por `bookId + format`
 * - Timeout de 45 s com AbortController
 * - Gravação condicional em `onRecordSuccess` SOMENTE em HTTP 2xx
 * - Detecção limpa de fallback (501, 413, offline ou erro de rede) sem 404
 */
export async function sendPreparedEpubByEmail({
  bookId = '',
  book = null,
  blob,
  filename,
  toEmail,
  format = 'epub',
  sha256 = '',
  accessToken = '',
  endpoint = KINDLE_SEND_ENDPOINT,
  timeoutMs = KINDLE_CLIENT_TIMEOUT_MS,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  machine = null,
  onRecordSuccess = null,
} = {}) {
  const lockKey = getDeliveryLockKey(bookId || book?.id || filename, format);
  if (activeSendLocks.has(lockKey)) {
    return {
      ok: false,
      locked: true,
      error: 'already_in_progress',
      message: 'Já existe um envio em andamento para este livro.',
      fallbackRequired: false,
    };
  }

  const normalizedTo = normalizeKindleEmailAddress(toEmail);
  if (!normalizedTo) {
    machine?.transition(DELIVERY_STATES.ERROR, { error: 'invalid_recipient' });
    return {
      ok: false,
      error: 'invalid_recipient',
      message: 'Informe um e-mail @kindle.com válido antes de enviar.',
      fallbackRequired: false,
    };
  }

  if (!blob) {
    machine?.transition(DELIVERY_STATES.ERROR, { error: 'missing_file' });
    return {
      ok: false,
      error: 'missing_file',
      message: 'Prepare o arquivo EPUB antes de enviar.',
      fallbackRequired: false,
    };
  }

  // Offline -> cai direto no fallback sem disparar requisição condenada
  if (navigatorObj && navigatorObj.onLine === false) {
    machine?.transition(DELIVERY_STATES.ERROR, { error: 'offline', fallbackRequired: true });
    return {
      ok: false,
      error: 'offline',
      message: 'Sem conexão com a internet. Use o fallback abaixo para baixar e enviar depois.',
      fallbackRequired: true,
      status: 0,
    };
  }

  if (typeof fetchImpl !== 'function') {
    machine?.transition(DELIVERY_STATES.ERROR, { error: 'network_error', fallbackRequired: true });
    return {
      ok: false,
      error: 'network_error',
      message: 'Cliente de rede indisponível neste ambiente.',
      fallbackRequired: true,
      status: 0,
    };
  }

  activeSendLocks.add(lockKey);
  machine?.transition(DELIVERY_STATES.SENDING, { lockKey });

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  machine?.attachAbortController?.(controller);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller?.abort();
  }, timeoutMs);

  try {
    const formData = new FormData();
    formData.append('to', normalizedTo);
    formData.append('filename', String(filename || 'livro.epub'));
    formData.append('file', blob, String(filename || 'livro.epub'));

    const headers = {};
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }

    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: formData,
      signal: controller?.signal,
    });

    const data =
      res && typeof res.json === 'function' ? await res.json().catch(() => ({})) : {};

    if (res && res.ok) {
      const sentAt = data?.at || new Date().toISOString();
      const patch = buildBookSendSuccessPatch(book || {}, {
        via: 'email',
        format,
        at: sentAt,
        sha256,
        filename,
      });

      if (typeof onRecordSuccess === 'function') {
        await onRecordSuccess(patch, { provider: data?.provider || '', at: sentAt });
      }

      machine?.transition(DELIVERY_STATES.DONE, { at: sentAt, provider: data?.provider || '' });
      return {
        ok: true,
        status: res.status,
        provider: data?.provider || '',
        at: sentAt,
        message: KINDLE_EMAIL_SUCCESS_MESSAGE,
        bookPatch: patch,
        fallbackRequired: false,
      };
    }

    const status = res?.status || 502;
    const errorCode = data?.error || `http_${status}`;

    if (status === 501) {
      machine?.transition(DELIVERY_STATES.ERROR, { error: 'not_configured', fallbackRequired: true });
      return {
        ok: false,
        status: 501,
        error: 'not_configured',
        missing: Array.isArray(data?.missing) ? data.missing : [],
        message:
          'Envio direto por e-mail ainda não está configurado no servidor. Use o fallback pronto abaixo.',
        fallbackRequired: true,
      };
    }

    if (status === 413) {
      machine?.transition(DELIVERY_STATES.ERROR, { error: 'too_large', fallbackRequired: true });
      return {
        ok: false,
        status: 413,
        error: 'too_large',
        message:
          data?.message ||
          'O arquivo excede o limite de e-mail. Baixe o EPUB e envie pela página Send to Kindle da Amazon.',
        fallbackRequired: true,
      };
    }

    if (status === 401) {
      machine?.transition(DELIVERY_STATES.ERROR, { error: 'unauthorized', fallbackRequired: false });
      return {
        ok: false,
        status: 401,
        error: 'unauthorized',
        message: 'Faça login na sua conta para usar o envio direto por e-mail.',
        fallbackRequired: false,
      };
    }

    machine?.transition(DELIVERY_STATES.ERROR, { error: errorCode, fallbackRequired: status >= 500 });
    return {
      ok: false,
      status,
      error: errorCode,
      message:
        data?.message ||
        'O servidor de e-mail não conseguiu completar o envio. Você pode usar o fallback manual abaixo.',
      fallbackRequired: status >= 500,
    };
  } catch (err) {
    if (err?.name === 'AbortError' && !timedOut) {
      machine?.transition(DELIVERY_STATES.IDLE, { cancelled: true });
      return {
        ok: false,
        cancelled: true,
        error: 'cancelled',
        message: 'Envio cancelado.',
        fallbackRequired: false,
      };
    }
    machine?.transition(DELIVERY_STATES.ERROR, {
      error: timedOut ? 'timeout' : 'network_error',
      fallbackRequired: true,
    });
    return {
      ok: false,
      status: 0,
      error: timedOut ? 'timeout' : 'network_error',
      message: timedOut
        ? 'O envio demorou mais de 45 segundos e foi interrompido. Tente o fallback abaixo.'
        : 'Falha de rede ao enviar por e-mail. Use o fallback abaixo para baixar o EPUB.',
      fallbackRequired: true,
    };
  } finally {
    clearTimeout(timer);
    machine?.attachAbortController?.(null);
    activeSendLocks.delete(lockKey);
  }
}

/**
 * Baixa o arquivo preparado de forma segura revogando a ObjectURL criada.
 */
export function downloadPreparedFile(
  blob,
  filename = 'livro.epub',
  { doc = typeof document !== 'undefined' ? document : null, urlApi = typeof URL !== 'undefined' ? URL : null } = {}
) {
  if (!blob || !doc || !urlApi || typeof urlApi.createObjectURL !== 'function') {
    return false;
  }
  const url = urlApi.createObjectURL(blob);
  try {
    const link = doc.createElement('a');
    link.href = url;
    link.download = filename;
    doc.body?.appendChild?.(link);
    link.click();
    link.remove?.();
    return true;
  } finally {
    setTimeout(() => {
      try {
        urlApi.revokeObjectURL?.(url);
      } catch {
        // Já revogada
      }
    }, 1000);
  }
}

/**
 * Copia endereço @kindle.com em try/catch. Se falhar, retorna `copied: false` para UI exibir texto selecionável.
 */
export async function copyKindleEmailSafe(
  kindleEmail = '',
  { clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null } = {}
) {
  const clean = normalizeKindleEmailAddress(kindleEmail) || String(kindleEmail || '').trim();
  if (!clean) return { copied: false, selectableEmail: '' };
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    return { copied: false, selectableEmail: clean };
  }
  try {
    await clipboard.writeText(clean);
    return { copied: true, selectableEmail: clean };
  } catch {
    return { copied: false, selectableEmail: clean };
  }
}

/**
 * Abre a página Send to Kindle da Amazon em nova aba com `noopener,noreferrer`.
 * Deve ser chamado DIRETAMENTE no handler de clique do usuário (evita bloqueio de pop-up/expiração de gesto).
 */
export function openAmazonSendToKindlePage(
  openFn = typeof window !== 'undefined' ? window.open.bind(window) : null
) {
  if (typeof openFn !== 'function') return false;
  try {
    openFn(AMAZON_SEND_TO_KINDLE_URL, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}

/**
 * Executa o fallback (baixar EPUB padronizado + copiar @kindle.com).
 * A abertura da página Amazon fica em um botão dedicado para preservar ativação do gesto do usuário.
 */
export async function executeKindleEmailFallback({
  blob,
  filename = 'livro.epub',
  kindleEmail = '',
  downloadFn = null,
  clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null,
} = {}) {
  const downloaded =
    typeof downloadFn === 'function'
      ? Boolean(downloadFn(blob, filename) !== false)
      : downloadPreparedFile(blob, filename);
  const clip = await copyKindleEmailSafe(kindleEmail, { clipboard });
  return {
    downloaded,
    clipboardCopied: clip.copied,
    selectableEmail: clip.selectableEmail,
    amazonUrl: AMAZON_SEND_TO_KINDLE_URL,
  };
}

/**
 * Compartilha EPUB já preparado via Web Share API (`application/epub+zip`), com fallback para download.
 * DEVE ser chamado diretamente no clique final após o EPUB já estar pronto (sem espera longa antes).
 * `AbortError` do usuário NÃO é tratado como erro.
 */
export async function shareOrDownloadPreparedEpub({
  blob,
  filename = 'livro.epub',
  title = 'Enviar livro',
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  downloadFn = null,
} = {}) {
  if (!blob) {
    return { ok: false, mode: 'empty', error: 'Arquivo EPUB ausente.' };
  }

  const cleanName = String(filename || 'livro.epub').endsWith('.epub')
    ? String(filename)
    : `${filename}.epub`;

  const epubBlob =
    blob.type === 'application/epub+zip'
      ? blob
      : typeof Blob !== 'undefined'
        ? new Blob([blob], { type: 'application/epub+zip' })
        : blob;

  if (navigatorObj && typeof navigatorObj.share === 'function' && typeof File === 'function') {
    const file = new File([epubBlob], cleanName, { type: 'application/epub+zip' });
    let canShareFiles = false;
    try {
      canShareFiles =
        typeof navigatorObj.canShare === 'function' &&
        Boolean(navigatorObj.canShare({ files: [file] }));
    } catch {
      canShareFiles = false;
    }

    if (canShareFiles) {
      try {
        await navigatorObj.share({ files: [file], title });
        return { ok: true, mode: 'shared', filename: cleanName };
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { ok: true, mode: 'aborted', cancelled: true, filename: cleanName };
        }
        // Recusa ou erro de plataforma -> cai no download
      }
    }
  }

  if (typeof downloadFn === 'function') {
    downloadFn(epubBlob, cleanName);
  } else {
    downloadPreparedFile(epubBlob, cleanName);
  }
  return { ok: true, mode: 'downloaded', filename: cleanName };
}
