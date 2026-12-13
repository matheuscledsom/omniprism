import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  encodeBytesToBase64Chunked,
  handleSendKindleRequest,
  validateAndNormalizeAttachmentFilename,
  validateKindleRecipient,
} from '../functions/api/send-kindle.js';
import {
  AMAZON_SEND_TO_KINDLE_URL,
  DELIVERY_STATES,
  KINDLE_EMAIL_SUCCESS_MESSAGE,
  clearDeliveryLocksForTests,
  createKindleDeliveryMachine,
  executeKindleEmailFallback,
  openAmazonSendToKindlePage,
  sendPreparedEpubByEmail,
  shareOrDownloadPreparedEpub,
} from '../src/lib/kindleDelivery.js';

function makeValidZipBytes(size = 128) {
  const arr = new Uint8Array(Math.max(4, size));
  arr[0] = 0x50;
  arr[1] = 0x4b;
  arr[2] = 0x03;
  arr[3] = 0x04;
  for (let i = 4; i < arr.length; i += 1) arr[i] = i & 0xff;
  return arr;
}

function makeMultipartRequest({
  to = 'leitor_teste@kindle.com',
  filename = 'Frank Herbert - Duna.epub',
  fileBytes = makeValidZipBytes(64),
  token = 'valid-jwt-token',
  method = 'POST',
} = {}) {
  const form = new FormData();
  if (to !== null) form.append('to', to);
  if (filename !== null) form.append('filename', filename);
  if (fileBytes !== null) {
    form.append('file', new Blob([fileBytes], { type: 'application/epub+zip' }), 'upload.epub');
  }
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return new Request('https://cine-codice.pages.dev/api/send-kindle', {
    method,
    headers,
    body: method === 'POST' ? form : undefined,
  });
}

const BASE_ENV = Object.freeze({
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_ANON_KEY: 'anon-test-key',
  MAIL_PROVIDER: 'resend',
  MAIL_API_KEY: 're_super_secret_test_key_999',
  KINDLE_FROM_EMAIL: 'envio@meudominio.com',
  KINDLE_FROM_NAME: 'OmniPrism',
  KINDLE_MAX_MB: '20',
});

function createMockFetch({
  authOk = true,
  providerStatus = 200,
  providerBody = '{"id":"msg_1"}',
  providerDelayMs = 0,
  onProviderCall = null,
} = {}) {
  return async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) {
      return new Response(authOk ? JSON.stringify({ id: 'user-123' }) : '{"error":"invalid"}', {
        status: authOk ? 200 : 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    onProviderCall?.(u, init);

    if (providerDelayMs > 0) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, providerDelayMs);
        init.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    }

    return new Response(providerBody, {
      status: providerStatus,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

describe('Parte 4 — Pages Function /api/send-kindle: segurança, validações, provedores e Base64 5 MB', () => {
  it('retorna 401 sem sessão válida e 501 listando SOMENTE nomes dos secrets ausentes', async () => {
    // 401 sem token
    const resNoAuth = await handleSendKindleRequest(
      { request: makeMultipartRequest({ token: '' }), env: BASE_ENV },
      { fetchImpl: createMockFetch({ authOk: false }) }
    );
    assert.equal(resNoAuth.status, 401);

    // 401 token expirado
    const resBadAuth = await handleSendKindleRequest(
      { request: makeMultipartRequest({ token: 'expired' }), env: BASE_ENV },
      { fetchImpl: createMockFetch({ authOk: false }) }
    );
    assert.equal(resBadAuth.status, 401);

    // 501 secrets ausentes -> apenas nomes, nunca valores
    const partialEnv = {
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_ANON_KEY: 'anon-test-key',
      MAIL_PROVIDER: '',
      MAIL_API_KEY: '',
      KINDLE_FROM_EMAIL: '',
    };
    const res501 = await handleSendKindleRequest(
      { request: makeMultipartRequest(), env: partialEnv },
      { fetchImpl: createMockFetch({ authOk: true }) }
    );
    assert.equal(res501.status, 501);
    const body501 = await res501.json();
    assert.equal(body501.error, 'not_configured');
    assert.deepEqual(body501.missing, ['MAIL_PROVIDER', 'MAIL_API_KEY', 'KINDLE_FROM_EMAIL']);
  });

  it('rejeita 413 acima do limite, 422 por regex de destinatário, múltiplos destinatários, CR/LF no nome e assinatura não-ZIP', async () => {
    const okFetch = createMockFetch({ authOk: true });

    // 413 too_large (KINDLE_MAX_MB = 1 -> envia 1.2 MB)
    const res413 = await handleSendKindleRequest(
      {
        request: makeMultipartRequest({ fileBytes: makeValidZipBytes(1_200_000) }),
        env: { ...BASE_ENV, KINDLE_MAX_MB: '1' },
      },
      { fetchImpl: okFetch }
    );
    assert.equal(res413.status, 413);
    assert.equal((await res413.json()).error, 'too_large');

    // 422 destinatário não-kindle, múltiplo ou com CR/LF
    for (const badTo of [
      'alguem@gmail.com',
      'a@kindle.com, b@kindle.com',
      'a@kindle.com;b@kindle.com',
      'a@kindle.com\r\nBcc: evil@example.com',
      'user@kindle.com.br',
    ]) {
      assert.equal(validateKindleRecipient(badTo).ok, false);
      const res = await handleSendKindleRequest(
        { request: makeMultipartRequest({ to: badTo }), env: BASE_ENV },
        { fetchImpl: okFetch }
      );
      assert.equal(res.status, 422, `Deveria rejeitar to="${badTo}"`);
      assert.equal((await res.json()).error, 'invalid_recipient');
    }

    // 422 CR/LF no nome do anexo
    assert.equal(validateAndNormalizeAttachmentFilename('livro\r\nX-Injected: 1.epub').ok, false);
    const resBadName = await handleSendKindleRequest(
      {
        request: makeMultipartRequest({ filename: 'livro\r\nBcc:x.epub' }),
        env: BASE_ENV,
      },
      { fetchImpl: okFetch }
    );
    assert.equal(resBadName.status, 422);
    assert.equal((await resBadName.json()).error, 'invalid_filename');

    // 422 assinatura não-ZIP
    const resNotZip = await handleSendKindleRequest(
      {
        request: makeMultipartRequest({ fileBytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]) }),
        env: BASE_ENV,
      },
      { fetchImpl: okFetch }
    );
    assert.equal(resNotZip.status, 422);
    assert.equal((await resNotZip.json()).error, 'invalid_epub');
  });

  it('retorna 200 em Resend e Brevo (contratos oficiais), 502 em rejeição/timeout sem ecoar a chave e codifica 5 MB em Base64 sem estouro', async () => {
    // Base64 de 5 MB em fatias sem estourar a pilha
    const fiveMb = new Uint8Array(5 * 1024 * 1024);
    for (let i = 0; i < fiveMb.length; i += 97) fiveMb[i] = i & 0xff;
    const chunkedB64 = encodeBytesToBase64Chunked(fiveMb);
    const expectedB64 = Buffer.from(fiveMb).toString('base64');
    assert.equal(chunkedB64.length, expectedB64.length);
    assert.equal(chunkedB64.slice(0, 128), expectedB64.slice(0, 128));
    assert.equal(chunkedB64.slice(-128), expectedB64.slice(-128));

    // 200 via Resend
    let resendCall = null;
    const resResend = await handleSendKindleRequest(
      {
        request: makeMultipartRequest({ to: 'Leitor@Kindle.com', filename: 'pasta/Duna' }),
        env: BASE_ENV,
      },
      {
        fetchImpl: createMockFetch({
          onProviderCall: (u, init) => {
            resendCall = { url: u, headers: init.headers, body: JSON.parse(init.body) };
          },
        }),
        nowDate: new Date('2026-12-10T15:00:00.000Z'),
      }
    );
    assert.equal(resResend.status, 200);
    const okResend = await resResend.json();
    assert.deepEqual(okResend, { ok: true, provider: 'resend', at: '2026-12-10T15:00:00.000Z' });
    assert.equal(resendCall.url, 'https://api.resend.com/emails');
    assert.equal(resendCall.headers.Authorization, `Bearer ${BASE_ENV.MAIL_API_KEY}`);
    assert.ok(resendCall.headers['User-Agent']);
    assert.deepEqual(resendCall.body.to, ['leitor@kindle.com']);
    assert.equal(resendCall.body.attachments[0].filename, 'Duna.epub');

    // 200 via Brevo
    let brevoCall = null;
    const resBrevo = await handleSendKindleRequest(
      {
        request: makeMultipartRequest(),
        env: { ...BASE_ENV, MAIL_PROVIDER: 'brevo' },
      },
      {
        fetchImpl: createMockFetch({
          onProviderCall: (u, init) => {
            brevoCall = { url: u, headers: init.headers, body: JSON.parse(init.body) };
          },
        }),
      }
    );
    assert.equal(resBrevo.status, 200);
    assert.equal(brevoCall.url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(brevoCall.headers['api-key'], BASE_ENV.MAIL_API_KEY);
    assert.equal(brevoCall.body.attachment[0].name, 'Frank Herbert - Duna.epub');

    // 502 rejeição do provedor NUNCA ecoa a API key na resposta
    const resRej = await handleSendKindleRequest(
      { request: makeMultipartRequest(), env: BASE_ENV },
      {
        fetchImpl: createMockFetch({
          providerStatus: 403,
          providerBody: `Forbidden for key ${BASE_ENV.MAIL_API_KEY} invalid domain`,
        }),
      }
    );
    assert.equal(resRej.status, 502);
    const rejText = await resRej.text();
    assert.ok(!rejText.includes(BASE_ENV.MAIL_API_KEY), 'Resposta nunca pode conter a chave secreta');
    assert.equal(JSON.parse(rejText).error, 'provider_rejected');

    // 502 timeout do provedor
    const resTimeout = await handleSendKindleRequest(
      { request: makeMultipartRequest(), env: BASE_ENV },
      {
        fetchImpl: createMockFetch({ providerDelayMs: 250 }),
        timeoutMs: 30,
      }
    );
    assert.equal(resTimeout.status, 502);
    assert.equal((await resTimeout.json()).error, 'provider_unavailable');
  });
});

describe('Parte 4 — Cliente kindleDelivery.js: trava de duplo clique, gravação só em 2xx, fallbacks e Web Share', () => {
  beforeEach(() => {
    clearDeliveryLocksForTests();
  });

  it('trava duplo clique, grava lastSent SOMENTE em 2xx (nunca em falha) e ativa fallback em 501 / offline / erro de rede', async () => {
    const epubBlob = new Blob([makeValidZipBytes(32)], { type: 'application/epub+zip' });
    const machine = createKindleDeliveryMachine();

    // 1. Trava anti-duplo-clique
    let releaseFirst;
    const slowFetch = () =>
      new Promise((resolve) => {
        releaseFirst = () =>
          resolve(
            new Response(JSON.stringify({ ok: true, provider: 'resend', at: '2026-12-10T16:00:00.000Z' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          );
      });

    let recordedPatch = null;
    const firstSend = sendPreparedEpubByEmail({
      bookId: 'book-1',
      blob: epubBlob,
      filename: 'Duna.epub',
      toEmail: 'leitor@kindle.com',
      fetchImpl: slowFetch,
      machine,
      onRecordSuccess: async (patch) => {
        recordedPatch = patch;
      },
    });

    const duplicateSend = await sendPreparedEpubByEmail({
      bookId: 'book-1',
      blob: epubBlob,
      filename: 'Duna.epub',
      toEmail: 'leitor@kindle.com',
      fetchImpl: slowFetch,
    });
    assert.equal(duplicateSend.ok, false);
    assert.equal(duplicateSend.locked, true);

    releaseFirst();
    const firstResult = await firstSend;
    assert.equal(firstResult.ok, true);
    assert.equal(firstResult.message, KINDLE_EMAIL_SUCCESS_MESSAGE);
    assert.equal(machine.getState(), DELIVERY_STATES.DONE);
    assert.equal(recordedPatch.lastSentToKindleAt, '2026-12-10T16:00:00.000Z');
    assert.equal(recordedPatch.lastSentFormat, 'epub');
    assert.equal(recordedPatch.lastSentVia, 'email');

    // 2. Falha 501 -> NUNCA grava lastSent e aciona fallback
    let recordedOnFail = false;
    const res501 = await sendPreparedEpubByEmail({
      bookId: 'book-2',
      blob: epubBlob,
      filename: 'Duna.epub',
      toEmail: 'leitor@kindle.com',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: 'not_configured', missing: ['MAIL_API_KEY'] }), {
          status: 501,
        }),
      onRecordSuccess: async () => {
        recordedOnFail = true;
      },
    });
    assert.equal(res501.ok, false);
    assert.equal(res501.fallbackRequired, true);
    assert.equal(recordedOnFail, false, 'Falha nunca pode gravar lastSent');

    // 3. Offline -> fallback imediato sem gravar
    const resOffline = await sendPreparedEpubByEmail({
      bookId: 'book-3',
      blob: epubBlob,
      filename: 'Duna.epub',
      toEmail: 'leitor@kindle.com',
      navigatorObj: { onLine: false },
      onRecordSuccess: async () => {
        recordedOnFail = true;
      },
    });
    assert.equal(resOffline.ok, false);
    assert.equal(resOffline.error, 'offline');
    assert.equal(resOffline.fallbackRequired, true);
    assert.equal(recordedOnFail, false);

    // 4. Erro de rede -> fallback sem gravar
    const resNetErr = await sendPreparedEpubByEmail({
      bookId: 'book-4',
      blob: epubBlob,
      filename: 'Duna.epub',
      toEmail: 'leitor@kindle.com',
      fetchImpl: async () => {
        throw new Error('Failed to fetch');
      },
      onRecordSuccess: async () => {
        recordedOnFail = true;
      },
    });
    assert.equal(resNetErr.ok, false);
    assert.equal(resNetErr.fallbackRequired, true);
    assert.equal(recordedOnFail, false);

    // 5. Fallback helper (download + clipboard com falha segura + openAmazonSendToKindlePage com noopener)
    let downloadedName = '';
    const fb = await executeKindleEmailFallback({
      blob: epubBlob,
      filename: 'Duna.epub',
      kindleEmail: 'leitor@kindle.com',
      downloadFn: (_b, name) => {
        downloadedName = name;
      },
      clipboard: {
        writeText: async () => {
          throw new Error('NotAllowedError');
        },
      },
    });
    assert.equal(downloadedName, 'Duna.epub');
    assert.equal(fb.clipboardCopied, false);
    assert.equal(fb.selectableEmail, 'leitor@kindle.com');
    assert.equal(fb.amazonUrl, AMAZON_SEND_TO_KINDLE_URL);

    let openedArgs = null;
    openAmazonSendToKindlePage((url, target, features) => {
      openedArgs = { url, target, features };
    });
    assert.equal(openedArgs.url, AMAZON_SEND_TO_KINDLE_URL);
    assert.ok(openedArgs.features.includes('noopener'));
  });

  it('trata Web Share indisponível (fallback download) e AbortError como cancelamento sem erro', async () => {
    const epubBlob = new Blob([makeValidZipBytes(32)], { type: 'application/epub+zip' });

    // Share indisponível -> download
    let dlCalled = '';
    const noShare = await shareOrDownloadPreparedEpub({
      blob: epubBlob,
      filename: 'Duna.epub',
      navigatorObj: { canShare: () => false, share: async () => {} },
      downloadFn: (_b, name) => {
        dlCalled = name;
      },
    });
    assert.equal(noShare.ok, true);
    assert.equal(noShare.mode, 'downloaded');
    assert.equal(dlCalled, 'Duna.epub');

    // Usuário cancelou compartilhamento (AbortError) -> NÃO é erro e NÃO faz download forçado
    let dlOnAbort = false;
    const aborted = await shareOrDownloadPreparedEpub({
      blob: epubBlob,
      filename: 'Duna.epub',
      navigatorObj: {
        canShare: () => true,
        share: async () => {
          const err = new Error('User cancelled');
          err.name = 'AbortError';
          throw err;
        },
      },
      downloadFn: () => {
        dlOnAbort = true;
      },
    });
    assert.equal(aborted.ok, true);
    assert.equal(aborted.mode, 'aborted');
    assert.equal(dlOnAbort, false);
  });
});
