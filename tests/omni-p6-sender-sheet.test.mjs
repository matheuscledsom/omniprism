import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import JSZip from 'jszip';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import {
  BATCH_EMAIL_DELAY_MS,
  BATCH_EMAIL_MAX_BOOKS,
  BATCH_ZIP_MAX_PART_BYTES,
  SENDER_DESTINATIONS,
  SENDER_STEPS,
  appendBookSendHistory,
  buildDestinationAvailability,
  buildNonDestructiveOverridesPatch,
  buildOrganizedZipParts,
  computePreparedEpubSha256,
  findDuplicateSendInHistory,
  formatBookLastSentSummary,
  loadLastSenderDestination,
  partitionFilesForZipParts,
  resolveEditableBookMetadata,
  runSequentialSendBatch,
  saveLastSenderDestination,
  shouldConfirmCloseWhileSending,
  validateDeviceKindleEmail,
} from '../src/lib/omniKindleSenderLogic.js';
import {
  clearBookStorageMemoryForTests,
  getBookFileById,
  normalizeBookFileRecord,
  putBookFileRaw,
  updateBookFileMetadata,
} from '../src/services/bookStorage.js';
import {
  APP_FUNCTION_LOCATIONS,
  SETTINGS_GROUPS,
  validateSettingsRegistry,
} from '../src/lib/settingsRegistry.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

describe('Parte 6 — Fluxo dos 3 passos, metadataOverrides não-destrutivo, destinos e último destino', () => {
  beforeEach(() => {
    clearBookStorageMemoryForTests();
  });

  it('mantém metadataOverrides não-destrutivo no book_files sem alterar o blob original e tolera livro antigo sem campos novos', async () => {
    const rawBlob = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 8, 7, 6]);
    await putBookFileRaw({
      id: 'book-orig',
      title: 'Duna (Z-Library)',
      author: 'Frank Herbert',
      format: 'epub',
      size: rawBlob.byteLength,
      blob: rawBlob,
    });

    const patch = buildNonDestructiveOverridesPatch({
      title: 'Duna',
      author: 'Frank Herbert',
      series: 'Duna',
      seriesIndex: '1',
      language: 'pt-BR',
      description: 'Clássico de ficção científica.',
    });
    await updateBookFileMetadata('book-orig', patch);

    const fetched = await getBookFileById('book-orig', { includeBlob: true });
    assert.equal(fetched.metadataOverrides.title, 'Duna');
    assert.equal(fetched.metadataOverrides.series, 'Duna');
    assert.equal(fetched.metadataOverrides.seriesIndex, 1);
    assert.deepEqual(
      Array.from(new Uint8Array(fetched.blob)),
      Array.from(rawBlob),
      'Blob original nunca pode ser tocado ao salvar metadataOverrides'
    );

    const editable = resolveEditableBookMetadata(fetched);
    assert.equal(editable.title, 'Duna');
    assert.equal(editable.seriesIndex, '1');

    // Livro antigo sem campos novos funciona sem quebrar nada
    const legacyBook = normalizeBookFileRecord({ id: 'legacy-1', title: 'Livro Antigo' });
    assert.equal(resolveEditableBookMetadata(legacyBook).title, 'Livro Antigo');
    assert.equal(formatBookLastSentSummary(legacyBook), '');
    assert.equal(findDuplicateSendInHistory(legacyBook.sendHistory, 'abc123'), null);
  });

  it('mostra apenas destinos suportados, explica indisponível em 1 linha e lembra último destino por aparelho', () => {
    assert.deepEqual(SENDER_STEPS, { REVIEW: 1, DESTINATION: 2, SEND: 3 });

    // Firefox (sem showDirectoryPicker), EPUB, sem e-mail nem host Xteink
    const firefoxOpts = buildDestinationAvailability({
      format: 'epub',
      hasDirectoryPicker: false,
      kindleEmail: '',
      xteinkHost: '',
      isOnline: true,
    });
    const emailOpt = firefoxOpts.find((o) => o.id === SENDER_DESTINATIONS.EMAIL);
    const usbKindleOpt = firefoxOpts.find((o) => o.id === SENDER_DESTINATIONS.USB_KINDLE);
    const usbXteinkOpt = firefoxOpts.find((o) => o.id === SENDER_DESTINATIONS.USB_XTEINK);
    const wifiXteinkOpt = firefoxOpts.find((o) => o.id === SENDER_DESTINATIONS.WIFI_XTEINK);
    const shareOpt = firefoxOpts.find((o) => o.id === SENDER_DESTINATIONS.SHARE);

    assert.equal(emailOpt.available, false);
    assert.ok(emailOpt.unavailableReason.includes('@kindle.com'));
    assert.equal(usbKindleOpt.available, false);
    assert.ok(usbKindleOpt.unavailableReason.includes('Chrome'));
    assert.equal(usbXteinkOpt.available, false);
    assert.equal(wifiXteinkOpt.available, false);
    assert.equal(shareOpt.available, true);

    // Chrome no PC com EPUB: Kindle USB recusa EPUB explicando e-mail; Xteink SD aceita
    const pcEpubOpts = buildDestinationAvailability({
      format: 'epub',
      hasDirectoryPicker: true,
      kindleEmail: 'leitor@kindle.com',
      xteinkHost: '192.168.1.50',
      isOnline: true,
    });
    assert.equal(pcEpubOpts.find((o) => o.id === SENDER_DESTINATIONS.EMAIL).available, true);
    assert.equal(pcEpubOpts.find((o) => o.id === SENDER_DESTINATIONS.USB_KINDLE).available, false);
    assert.equal(pcEpubOpts.find((o) => o.id === SENDER_DESTINATIONS.USB_XTEINK).available, true);
    assert.equal(pcEpubOpts.find((o) => o.id === SENDER_DESTINATIONS.WIFI_XTEINK).available, true);

    // Offline mantém opção e-mail marcada para fallback direto
    const offlineOpts = buildDestinationAvailability({
      format: 'epub',
      kindleEmail: 'leitor@kindle.com',
      isOnline: false,
    });
    assert.equal(offlineOpts.find((o) => o.id === SENDER_DESTINATIONS.EMAIL).offlineFallback, true);

    // Lembrar último destino por aparelho
    const store = new Map();
    const mockStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    };
    saveLastSenderDestination(SENDER_DESTINATIONS.USB_XTEINK, 'desktop', mockStorage);
    saveLastSenderDestination(SENDER_DESTINATIONS.EMAIL, 'android', mockStorage);
    assert.equal(loadLastSenderDestination('desktop', mockStorage), SENDER_DESTINATIONS.USB_XTEINK);
    assert.equal(loadLastSenderDestination('android', mockStorage), SENDER_DESTINATIONS.EMAIL);
  });
});

describe('Parte 6 — Duplicata SHA-256, histórico (limite 20, falha nunca grava) e confirmação ao fechar', () => {
  it('detecta duplicata por SHA-256, pula graciosamente se crypto.subtle faltar, limita histórico a 20 e ignora falhas', async () => {
    const sampleBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const hash = await computePreparedEpubSha256(sampleBytes);
    assert.equal(hash.length, 64);

    // Sem crypto.subtle -> pula graciosamente sem erro
    const noSubtle = await computePreparedEpubSha256(sampleBytes, { subtle: null });
    assert.equal(noSubtle, '');

    // Falha NUNCA entra no histórico
    let history = [];
    history = appendBookSendHistory(history, {
      at: '2026-12-10T10:00:00.000Z',
      via: 'email',
      format: 'epub',
      ok: false,
      sha256: hash,
    });
    assert.equal(history.length, 0);

    // 25 envios bem-sucedidos -> teto estrito de 20 entradas
    for (let i = 0; i < 25; i += 1) {
      history = appendBookSendHistory(history, {
        at: `2026-12-${String((i % 20) + 1).padStart(2, '0')}`,
        via: 'email',
        format: 'epub',
        ok: true,
        sha256: i === 24 ? hash : `h${i}`,
      });
    }
    assert.equal(history.length, 20);

    // Aviso de duplicata formatado em DD/MM/AAAA
    const dup = findDuplicateSendInHistory(history, hash);
    assert.ok(dup);
    assert.match(dup.message, /^Este livro já foi enviado em \d{2}\/\d{2}\/2026$/);

    // Resumo para a Ficha da Obra
    assert.equal(
      formatBookLastSentSummary({
        sendHistory: [{ at: '2026-12-10', via: 'email', format: 'epub', ok: true }],
      }),
      'Enviado ao Kindle em 10/12/2026'
    );
    assert.equal(
      formatBookLastSentSummary({
        sendHistory: [{ at: '2026-12-10', via: 'usb-xteink', format: 'epub', ok: true }],
      }),
      'Enviado ao Xteink em 10/12/2026'
    );

    // Fechar durante operação ativa exige confirmação
    assert.equal(shouldConfirmCloseWhileSending('preparing', false), true);
    assert.equal(shouldConfirmCloseWhileSending('sending', false), true);
    assert.equal(shouldConfirmCloseWhileSending('idle', true), true);
    assert.equal(shouldConfirmCloseWhileSending('idle', false), false);
    assert.equal(shouldConfirmCloseWhileSending('done', false), false);
    assert.equal(shouldConfirmCloseWhileSending('error', false), false);
  });
});

describe('Parte 6 — Lote sequencial, DRM, falha isolada, Parar, limite de 25, divisão ZIP > 200 MB e validação de e-mail', () => {
  it('processa lote sequencialmente (concorrência 1), isola erro, ignora DRM/sem arquivo, respeita pausa 1,2s e botão Parar', async () => {
    const books = [
      { id: 'b1', title: 'Ok 1', hasLocalFile: true, drmStatus: 'ok' },
      { id: 'b2', title: 'Com DRM', hasLocalFile: true, drmStatus: 'drm' },
      { id: 'b3', title: 'Sem Arquivo', hasLocalFile: false },
      { id: 'b4', title: 'Falha Rede', hasLocalFile: true, drmStatus: 'ok' },
      { id: 'b5', title: 'Ok 2', hasLocalFile: true, drmStatus: 'ok' },
    ];

    let inFlight = 0;
    let maxConcurrency = 0;
    const sleeps = [];

    const res = await runSequentialSendBatch({
      books,
      destination: SENDER_DESTINATIONS.EMAIL,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      processItem: async (b) => {
        inFlight += 1;
        maxConcurrency = Math.max(maxConcurrency, inFlight);
        await new Promise((r) => setTimeout(r, 2));
        inFlight -= 1;
        if (b.id === 'b4') return { ok: false, error: 'Erro temporário' };
        return { ok: true, filename: `${b.title}.epub` };
      },
    });

    assert.equal(maxConcurrency, 1, 'Concorrência do lote deve ser estritamente 1');
    assert.deepEqual(res.summary, { sent: 2, failed: 1, skipped: 2, stopped: false });
    assert.ok(res.items.find((r) => r.id === 'b2').reason.includes('DRM'));
    assert.ok(res.items.find((r) => r.id === 'b3').reason.includes('arquivo'));
    assert.ok(sleeps.includes(BATCH_EMAIL_DELAY_MS), 'Deve aplicar pausa de 1,2 s entre e-mails');

    // Botão Parar interrompe após o 1º item
    let processedCount = 0;
    const stoppedRes = await runSequentialSendBatch({
      books: [
        { id: 's1', title: 'Um', hasLocalFile: true },
        { id: 's2', title: 'Dois', hasLocalFile: true },
        { id: 's3', title: 'Três', hasLocalFile: true },
      ],
      destination: SENDER_DESTINATIONS.SHARE,
      shouldStop: () => processedCount >= 1,
      processItem: async () => {
        processedCount += 1;
        return { ok: true };
      },
    });
    assert.equal(stoppedRes.summary.stopped, true);
    assert.equal(stoppedRes.summary.sent, 1);

    // Limite de 25 livros para e-mail
    const tooMany = Array.from({ length: BATCH_EMAIL_MAX_BOOKS + 1 }, (_, i) => ({
      id: `m-${i}`,
      title: `Livro ${i}`,
      hasLocalFile: true,
    }));
    const blocked = await runSequentialSendBatch({
      books: tooMany,
      destination: SENDER_DESTINATIONS.EMAIL,
      processItem: async () => ({ ok: true }),
    });
    assert.equal(blocked.blockedByLimit, true);
    assert.equal(blocked.ok, false);
  });

  it('divide pacote .zip automaticamente quando a soma passa de 200 MB, valida @kindle.com e preserva contratos de UI/settingsRegistry', async () => {
    // Divisão em partes quando soma > 200 MB
    assert.equal(BATCH_ZIP_MAX_PART_BYTES, 200 * 1024 * 1024);
    const partsPlan = partitionFilesForZipParts([
      { filename: 'a.epub', size: 120 * 1024 * 1024 },
      { filename: 'b.epub', size: 90 * 1024 * 1024 },
      { filename: 'c.epub', size: 80 * 1024 * 1024 },
    ]);
    assert.equal(partsPlan.length, 2, '120+90 > 200 MB deve dividir em 2 partes');
    assert.equal(partsPlan[0].entries.length, 1);
    assert.equal(partsPlan[1].entries.length, 2);

    // Gera 2 arquivos ZIP reais quando teto sintético é excedido
    const zipOutputs = await buildOrganizedZipParts(
      [
        { filename: 'Livro A.epub', bytes: new Uint8Array(60), size: 60 },
        { filename: 'Livro B.epub', bytes: new Uint8Array(60), size: 60 },
      ],
      { maxPartBytes: 100 }
    );
    assert.equal(zipOutputs.length, 2);
    assert.equal(zipOutputs[0].filename, 'omniprism-livros-parte-1-de-2.zip');
    assert.equal(zipOutputs[1].filename, 'omniprism-livros-parte-2-de-2.zip');
    const loadedPart1 = await JSZip.loadAsync(zipOutputs[0].bytes);
    assert.ok(loadedPart1.file('Livro A.epub'));

    // Validação do e-mail @kindle.com (salvo em minúsculas)
    assert.deepEqual(validateDeviceKindleEmail('MeuLeitor@Kindle.com'), {
      ok: true,
      email: 'meuleitor@kindle.com',
      error: '',
    });
    assert.equal(validateDeviceKindleEmail('teste@gmail.com').ok, false);
    assert.equal(validateDeviceKindleEmail('').ok, true);

    // settingsRegistry válido, 6 grupos preservados, sem duplicação
    assert.equal(SETTINGS_GROUPS.length, 6);
    assert.equal(validateSettingsRegistry(APP_FUNCTION_LOCATIONS).ok, true);
    assert.ok(APP_FUNCTION_LOCATIONS.some((e) => e.id === 'settings.eink_devices'));

    // Integridade de entradas e invariante da Ficha da Obra (zero <input>/<textarea>/<select>)
    const detailSrc = fs.readFileSync(path.join(ROOT, 'src/components/WorkDetailPage.jsx'), 'utf8');
    const libSrc = fs.readFileSync(path.join(ROOT, 'src/components/MyLibrarySection.jsx'), 'utf8');
    const sheetSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/library/OmniKindleSenderSheet.jsx'),
      'utf8'
    );

    assert.equal(/<(input|textarea|select)\b/i.test(detailSrc), false);
    assert.ok(detailSrc.includes('ctx-send-to-reader'));
    assert.ok(detailSrc.includes('OmniKindleSenderSheet'));
    assert.ok(libSrc.includes('library-detail-send-reader-btn'));
    assert.ok(libSrc.includes('library-open-reader-sender-btn'));
    assert.ok(sheetSrc.includes('NativeSheet') && sheetSrc.includes('NativeGroupedList'));
    assert.equal(RELATIONAL_DB_VERSION, 6);
  });
});
