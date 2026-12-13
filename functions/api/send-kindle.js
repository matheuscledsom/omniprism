/**
 * Cloudflare Pages Function — Envio seguro de EPUB para @kindle.com (OmniPrism Parte 4).
 *
 * Rota: POST /api/send-kindle (multipart/form-data com `file`, `filename`, `to`).
 * Segurança:
 * - Valida sessão Supabase pelo mesmo `verifySupabaseAuth` dos proxies atuais.
 * - Restrito a mesma origem (`isAllowedSameOriginRequest`).
 * - NÃO é relay aberto: aceita apenas 1 destinatário `@kindle.com` válido, rejeita CR/LF.
 * - Verifica assinatura ZIP (`PK\x03\x04`) e limite `KINDLE_MAX_MB` (padrão 20 MB cru).
 * - Codificação Base64 em fatias (sem estouro de pilha em arquivos grandes).
 * - Provedores oficiais: Resend (`POST https://api.resend.com/emails`) e Brevo (`POST https://api.brevo.com/v3/smtp/email`).
 * - Timeout de 20 s com AbortController; erros sanitizados/truncados sem ecoar segredos.
 */

import {
  isAllowedSameOriginRequest,
  jsonResponse,
  maskSensitiveValues,
  verifySupabaseAuth,
} from '../_lib/proxyCore.js';

export const KINDLE_RECIPIENT_RE = /^[^\s@<>",;]+@kindle\.com$/;
export const KINDLE_DEFAULT_MAX_MB = 20;
export const KINDLE_PROVIDER_TIMEOUT_MS = 20_000;
export const KINDLE_FILENAME_MAX_LEN = 120;

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const VALID_PROVIDERS = new Set(['resend', 'brevo']);
const SIMPLE_EMAIL_RE = /^[^\s@<>",;\r\n]+@[^\s@<>",;\r\n]+\.[^\s@<>",;\r\n]+$/;

function hasCrLf(val = '') {
  return /[\r\n]/.test(String(val ?? ''));
}

function hasControlChars(val = '') {
  // eslint-disable-next-line no-control-regex
  return /[\x00-\x1F\x7F]/.test(String(val ?? ''));
}

/**
 * Converte Uint8Array / ArrayBuffer para Base64 em fatias múltiplas de 3 bytes (30.720 B < 0x8000).
 * NUNCA usa `String.fromCharCode(...array)` inteiro (evita RangeError de pilha em arquivos grandes).
 */
export function encodeBytesToBase64Chunked(input) {
  const bytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : new Uint8Array(0);

  if (bytes.byteLength === 0) return '';

  // 30.720 bytes é múltiplo exato de 3 e menor que 0x8000 (32.768) -> btoa por fatia sem padding intermediário
  const CHUNK_SIZE = 30_720;
  const parts = [];

  for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_SIZE) {
    const end = Math.min(bytes.byteLength, offset + CHUNK_SIZE);
    let binary = '';
    for (let i = offset; i < end; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    parts.push(
      typeof btoa === 'function'
        ? btoa(binary)
        : Buffer.from(bytes.subarray(offset, end)).toString('base64')
    );
  }

  return parts.join('');
}

export function validateKindleRecipient(rawTo = '') {
  const raw = String(rawTo ?? '');
  if (!raw || hasCrLf(raw) || hasControlChars(raw)) {
    return { ok: false, email: '' };
  }
  const normalized = raw.trim().toLowerCase();
  if (!KINDLE_RECIPIENT_RE.test(normalized)) {
    return { ok: false, email: '' };
  }
  return { ok: true, email: normalized };
}

export function validateAndNormalizeAttachmentFilename(rawName = '') {
  const raw = String(rawName ?? '');
  if (!raw || hasCrLf(raw) || hasControlChars(raw)) {
    return { ok: false, filename: '' };
  }

  // Remove qualquer prefixo de caminho caso enviado e limpa caracteres inválidos
  const leaf = raw
    .trim()
    .split(/[/\\]/)
    .pop()
    .normalize('NFC')
    .replace(/[:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!leaf || leaf === '.' || leaf === '..') {
    return { ok: false, filename: '' };
  }

  const ext = '.epub';
  let base = leaf.replace(/\.epub$/i, '').replace(/[.\s]+$/g, '').trim();
  if (!base) {
    return { ok: false, filename: '' };
  }

  const maxBase = KINDLE_FILENAME_MAX_LEN - ext.length;
  if (base.length > maxBase) {
    base = base.slice(0, maxBase).replace(/[.\s-]+$/g, '').trim();
  }
  if (!base) {
    return { ok: false, filename: '' };
  }

  return { ok: true, filename: `${base}${ext}` };
}

export function hasZipLocalHeaderSignature(bytes) {
  return (
    bytes instanceof Uint8Array &&
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

export function readKindleMailEnv(env = {}) {
  const providerRaw = String(env?.MAIL_PROVIDER || '').trim().toLowerCase();
  const apiKey = String(env?.MAIL_API_KEY || '').trim();
  const fromEmail = String(env?.KINDLE_FROM_EMAIL || '').trim();
  const fromName = String(env?.KINDLE_FROM_NAME || 'OmniPrism').trim();

  const missing = [];
  if (!providerRaw || !VALID_PROVIDERS.has(providerRaw)) {
    missing.push('MAIL_PROVIDER');
  }
  if (!apiKey) {
    missing.push('MAIL_API_KEY');
  }
  if (!fromEmail || !SIMPLE_EMAIL_RE.test(fromEmail) || hasCrLf(fromEmail)) {
    missing.push('KINDLE_FROM_EMAIL');
  }

  const rawMaxMb = Number(env?.KINDLE_MAX_MB);
  const maxMb =
    Number.isFinite(rawMaxMb) && rawMaxMb >= 1 && rawMaxMb <= 50
      ? Math.floor(rawMaxMb)
      : KINDLE_DEFAULT_MAX_MB;

  const safeFromName = hasCrLf(fromName) || hasControlChars(fromName) ? 'OmniPrism' : fromName;

  return {
    configured: missing.length === 0,
    missing,
    provider: providerRaw,
    apiKey,
    fromEmail,
    fromName: safeFromName || 'OmniPrism',
    maxMb,
    maxBytes: maxMb * 1024 * 1024,
  };
}

function sanitizeProviderErrorDetail(rawText = '', secrets = []) {
  const masked = maskSensitiveValues(String(rawText || ''), secrets)
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return masked.slice(0, 180) || 'Erro retornado pelo provedor de e-mail.';
}

async function dispatchViaMailProvider({
  provider,
  apiKey,
  fromEmail,
  fromName,
  toEmail,
  filename,
  base64Content,
  fetchImpl = fetch,
  timeoutMs = KINDLE_PROVIDER_TIMEOUT_MS,
}) {
  const subject = filename.replace(/\.epub$/i, '').slice(0, 120) || 'Livro EPUB';
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), timeoutMs);

  let endpoint = '';
  let headers = {};
  let payload = {};

  if (provider === 'resend') {
    // Documentação oficial Resend REST: POST https://api.resend.com/emails
    // User-Agent explícito evita HTTP 403; attachments: [{ filename, content, content_type }]
    endpoint = RESEND_ENDPOINT;
    headers = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'User-Agent': 'OmniPrism/2.11',
    };
    payload = {
      from: fromName ? `${fromName} <${fromEmail}>` : fromEmail,
      to: [toEmail],
      subject,
      text: 'Livro EPUB preparado e enviado via OmniPrism.',
      attachments: [
        {
          filename,
          content: base64Content,
          content_type: 'application/epub+zip',
        },
      ],
    };
  } else {
    // Documentação oficial Brevo v3: POST https://api.brevo.com/v3/smtp/email
    // Header `api-key`; campo `attachment` (singular) com `{ name, content }`
    endpoint = BREVO_ENDPOINT;
    headers = {
      'api-key': apiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    };
    payload = {
      sender: {
        name: fromName || 'OmniPrism',
        email: fromEmail,
      },
      to: [{ email: toEmail }],
      subject,
      textContent: 'Livro EPUB preparado e enviado via OmniPrism.',
      attachment: [
        {
          name: filename,
          content: base64Content,
        },
      ],
    };
  }

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller?.signal,
    });

    if (res && res.ok) {
      return { ok: true, status: res.status };
    }

    const rawErr = res && typeof res.text === 'function' ? await res.text().catch(() => '') : '';
    return {
      ok: false,
      errorCode: 'provider_rejected',
      providerStatus: res?.status || 502,
      detail: sanitizeProviderErrorDetail(rawErr, [apiKey]),
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    return {
      ok: false,
      errorCode: 'provider_unavailable',
      providerStatus: 502,
      detail: isAbort
        ? 'Tempo limite esgotado ao contactar o provedor de e-mail.'
        : sanitizeProviderErrorDetail(err?.message || 'Provedor indisponível.', [apiKey]),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleSendKindleRequest(
  context,
  { fetchImpl = fetch, timeoutMs = KINDLE_PROVIDER_TIMEOUT_MS, nowDate = null } = {}
) {
  const { request, env } = context || {};

  if (!request || request.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed', message: 'Use POST.' }, 405, {
      Allow: 'POST',
    });
  }

  if (!isAllowedSameOriginRequest(request)) {
    return jsonResponse({ error: 'forbidden_origin' }, 403);
  }

  // 1. Sessão Supabase obrigatória (mesmo helper dos proxies atuais)
  const auth = await verifySupabaseAuth(request, env, { fetchImpl });
  if (!auth.ok) {
    return jsonResponse({ error: 'unauthorized', message: auth.error }, 401);
  }

  // 2. Verifica configuração dos secrets no servidor (retorna SOMENTE nomes ausentes)
  const mailEnv = readKindleMailEnv(env);
  if (!mailEnv.configured) {
    return jsonResponse(
      {
        error: 'not_configured',
        missing: mailEnv.missing,
      },
      501
    );
  }

  // 3. Parse multipart/form-data
  let form;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: 'invalid_epub', message: 'Envie multipart/form-data válido.' }, 422);
  }

  const rawTo = form.get('to');
  const rawFilename = form.get('filename');
  const rawFile = form.get('file');

  const recipientCheck = validateKindleRecipient(typeof rawTo === 'string' ? rawTo : '');
  if (!recipientCheck.ok) {
    return jsonResponse(
      {
        error: 'invalid_recipient',
        message: 'Informe um único destinatário válido terminado em @kindle.com.',
      },
      422
    );
  }

  const rawNameStr =
    typeof rawFilename === 'string' && rawFilename.length > 0
      ? rawFilename
      : rawFile && typeof rawFile === 'object' && typeof rawFile.name === 'string'
        ? rawFile.name
        : '';

  const nameCheck = validateAndNormalizeAttachmentFilename(rawNameStr);
  if (!nameCheck.ok) {
    return jsonResponse(
      {
        error: 'invalid_filename',
        message: 'Nome do anexo inválido.',
      },
      422
    );
  }

  if (!rawFile || typeof rawFile !== 'object' || typeof rawFile.arrayBuffer !== 'function') {
    return jsonResponse(
      {
        error: 'invalid_epub',
        message: 'Arquivo EPUB ausente na requisição.',
      },
      422
    );
  }

  let fileBytes;
  try {
    const ab = await rawFile.arrayBuffer();
    fileBytes = new Uint8Array(ab);
  } catch {
    return jsonResponse({ error: 'invalid_epub', message: 'Não foi possível ler o arquivo EPUB.' }, 422);
  }

  if (fileBytes.byteLength === 0) {
    return jsonResponse({ error: 'invalid_epub', message: 'Arquivo EPUB vazio.' }, 422);
  }

  if (fileBytes.byteLength > mailEnv.maxBytes) {
    return jsonResponse(
      {
        error: 'too_large',
        maxMb: mailEnv.maxMb,
        message: `O arquivo excede o limite de ${mailEnv.maxMb} MB para envio por e-mail.`,
      },
      413
    );
  }

  if (!hasZipLocalHeaderSignature(fileBytes)) {
    return jsonResponse(
      {
        error: 'invalid_epub',
        message: 'O arquivo enviado não possui assinatura ZIP/EPUB válida.',
      },
      422
    );
  }

  const base64Content = encodeBytesToBase64Chunked(fileBytes);
  const dispatch = await dispatchViaMailProvider({
    provider: mailEnv.provider,
    apiKey: mailEnv.apiKey,
    fromEmail: mailEnv.fromEmail,
    fromName: mailEnv.fromName,
    toEmail: recipientCheck.email,
    filename: nameCheck.filename,
    base64Content,
    fetchImpl,
    timeoutMs,
  });

  if (!dispatch.ok) {
    return jsonResponse(
      {
        error: dispatch.errorCode,
        provider: mailEnv.provider,
        detail: dispatch.detail,
      },
      502
    );
  }

  const at = (nowDate instanceof Date ? nowDate : new Date()).toISOString();
  return jsonResponse(
    {
      ok: true,
      provider: mailEnv.provider,
      at,
    },
    200
  );
}

export async function onRequestPost(context) {
  return handleSendKindleRequest(context);
}

export async function onRequest(context) {
  return handleSendKindleRequest(context);
}
