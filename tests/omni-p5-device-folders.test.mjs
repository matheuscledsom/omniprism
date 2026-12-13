import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import {
  DEVICE_FOLDER_SLOTS,
  DEVICE_FOLDER_STATES,
  EJECT_DEVICE_REMINDER,
  buildFat32SafeFilename,
  clearDeviceHandlesMemoryForTests,
  copyEpubToXteinkFolder,
  copyFileSafelyToDirectory,
  copyQueueToDeviceFolder,
  detectDirectoryPickerSupport,
  detectKindleDuplicate,
  inspectDeviceFolderStatus,
  inspectKindleFolderStructure,
  listKindleDocuments,
  openXteinkWifiPage,
  pickDeviceFolder,
  readKindleClippingsFromFolder,
  reconnectDeviceFolder,
  savePersistedDeviceHandle,
  validateKindleUsbFormat,
  validateXteinkHost,
} from '../src/lib/deviceFolders.js';
import { normalizeEinkDeviceEntry } from '../src/lib/einkDevicesMeta.js';

/**
 * Mock fiel de FileSystemDirectoryHandle / FileSystemFileHandle em memória.
 */
function createMockDirHandle(
  name = 'Kindle',
  {
    permission = 'granted',
    requestResult = 'granted',
    disconnected = false,
    failOnWrite = false,
    corruptSizeOnRead = false,
    initialFiles = {},
    initialDirs = {},
  } = {}
) {
  const files = new Map();
  const dirs = new Map();
  const removed = [];
  let permState = permission;

  for (const [fname, content] of Object.entries(initialFiles)) {
    const blob = content instanceof Blob ? content : new Blob([content]);
    files.set(fname, blob);
  }
  for (const [dname, dHandle] of Object.entries(initialDirs)) {
    dirs.set(dname, dHandle);
  }

  function throwDisconnected() {
    const err = new Error('Directory not found');
    err.name = 'NotFoundError';
    throw err;
  }

  function makeFileHandle(fname) {
    return {
      kind: 'file',
      name: fname,
      getFile: async () => {
        if (disconnected) throwDisconnected();
        const blob = files.get(fname);
        if (!blob) {
          const err = new Error('File not found');
          err.name = 'NotFoundError';
          throw err;
        }
        return {
          name: fname,
          size: corruptSizeOnRead ? Math.max(0, blob.size - 10) : blob.size,
          text: () => blob.text(),
          arrayBuffer: () => blob.arrayBuffer(),
        };
      },
      createWritable: async () => {
        if (disconnected) throwDisconnected();
        if (permState !== 'granted') {
          const err = new Error('Permission denied');
          err.name = 'NotAllowedError';
          throw err;
        }
        let pending = null;
        return {
          write: async (data) => {
            if (failOnWrite) {
              throw new Error('No space left on device');
            }
            pending = data instanceof Blob ? data : new Blob([data]);
          },
          close: async () => {
            files.set(fname, pending || new Blob([]));
          },
          abort: async () => {},
        };
      },
    };
  }

  const dirHandle = {
    kind: 'directory',
    name,
    queryPermission: async () => permState,
    requestPermission: async () => {
      permState = requestResult;
      return permState;
    },
    getDirectoryHandle: async (subName, { create = false } = {}) => {
      if (disconnected) throwDisconnected();
      if (dirs.has(subName)) return dirs.get(subName);
      if (create) {
        const sub = createMockDirHandle(subName, { permission: permState });
        dirs.set(subName, sub);
        return sub;
      }
      const err = new Error(`Subdir ${subName} not found`);
      err.name = 'NotFoundError';
      throw err;
    },
    getFileHandle: async (fname, { create = false } = {}) => {
      if (disconnected) throwDisconnected();
      if (files.has(fname)) return makeFileHandle(fname);
      if (create) {
        files.set(fname, new Blob([]));
        return makeFileHandle(fname);
      }
      const err = new Error(`File ${fname} not found`);
      err.name = 'NotFoundError';
      throw err;
    },
    removeEntry: async (entryName) => {
      removed.push(entryName);
      files.delete(entryName);
      dirs.delete(entryName);
    },
    values: async function* values() {
      if (disconnected) throwDisconnected();
      for (const d of dirs.values()) yield d;
      for (const fname of files.keys()) yield makeFileHandle(fname);
    },
    _files: files,
    _dirs: dirs,
    _removed: removed,
    _setDisconnected: (v) => {
      disconnected = v;
    },
    _setPermission: (p) => {
      permState = p;
    },
  };

  return dirHandle;
}

describe('Parte 5 — Estados do File System Access, suporte de navegador e detecção do Kindle', () => {
  beforeEach(() => {
    clearDeviceHandlesMemoryForTests();
  });

  it('cobre navegador sem suporte (Firefox), nunca escolhido, precisa permissão, permissão negada, estrutura inválida e desconectado', async () => {
    // 1. Sem suporte (Firefox)
    const firefoxWin = {};
    assert.equal(detectDirectoryPickerSupport(firefoxWin).supported, false);
    const unsup = await inspectDeviceFolderStatus(DEVICE_FOLDER_SLOTS.KINDLE, { win: firefoxWin });
    assert.equal(unsup.state, DEVICE_FOLDER_STATES.UNSUPPORTED);
    assert.ok(unsup.message.includes('Chrome') && unsup.message.includes('Brave'));

    // 2. Nunca escolhido
    const chromeWin = { showDirectoryPicker: async () => null };
    const never = await inspectDeviceFolderStatus(DEVICE_FOLDER_SLOTS.KINDLE, { win: chromeWin });
    assert.equal(never.state, DEVICE_FOLDER_STATES.NEVER_CHOSEN);

    // 3. Escolhido sem permissão -> precisa reconectar -> permissão negada
    const kindleHandle = createMockDirHandle('Kindle', {
      permission: 'prompt',
      requestResult: 'denied',
      initialDirs: { documents: createMockDirHandle('documents') },
    });
    await savePersistedDeviceHandle(DEVICE_FOLDER_SLOTS.KINDLE, kindleHandle);

    const needsPerm = await inspectDeviceFolderStatus(DEVICE_FOLDER_SLOTS.KINDLE, { win: chromeWin });
    assert.equal(needsPerm.state, DEVICE_FOLDER_STATES.NEEDS_PERMISSION);

    const denied = await reconnectDeviceFolder(DEVICE_FOLDER_SLOTS.KINDLE, { win: chromeWin });
    assert.equal(denied.ok, false);
    assert.equal(denied.state, DEVICE_FOLDER_STATES.NEEDS_PERMISSION);

    // 4. Estrutura inválida (pasta aleatória sem documents)
    const randomFolder = createMockDirHandle('Downloads', { permission: 'granted' });
    chromeWin.showDirectoryPicker = async () => randomFolder;
    const inv = await pickDeviceFolder(DEVICE_FOLDER_SLOTS.KINDLE, { win: chromeWin });
    assert.equal(inv.ok, false);
    assert.equal(inv.state, DEVICE_FOLDER_STATES.INVALID_STRUCTURE);

    // 5. Desconectado (NotFoundError)
    const disconnectedKindle = createMockDirHandle('Kindle', {
      permission: 'granted',
      disconnected: true,
    });
    await savePersistedDeviceHandle(DEVICE_FOLDER_SLOTS.KINDLE, disconnectedKindle);
    const disc = await inspectDeviceFolderStatus(DEVICE_FOLDER_SLOTS.KINDLE, { win: chromeWin });
    assert.equal(disc.state, DEVICE_FOLDER_STATES.DISCONNECTED);
    assert.ok(disc.label.includes('desconectado'));
  });

  it('reconhece só documents ("Kindle (provável)"), documents + system ("Kindle conectado") e própria pasta documents com aviso', async () => {
    const onlyDocs = createMockDirHandle('Kindle', {
      initialDirs: { documents: createMockDirHandle('documents') },
    });
    const resProbable = await inspectKindleFolderStructure(onlyDocs);
    assert.equal(resProbable.valid, true);
    assert.equal(resProbable.confidence, 'probable');
    assert.equal(resProbable.statusLabel, 'Kindle (provável)');

    const docsAndSystem = createMockDirHandle('Kindle', {
      initialDirs: {
        documents: createMockDirHandle('documents'),
        system: createMockDirHandle('system'),
      },
    });
    const resConfirmed = await inspectKindleFolderStructure(docsAndSystem);
    assert.equal(resConfirmed.valid, true);
    assert.equal(resConfirmed.confidence, 'confirmed');
    assert.equal(resConfirmed.statusLabel, 'Kindle conectado');

    const directDocs = createMockDirHandle('documents');
    const resDirect = await inspectKindleFolderStructure(directDocs);
    assert.equal(resDirect.valid, true);
    assert.ok(resDirect.warning.includes('documents'));
  });
});

describe('Parte 5 — Formatos Kindle USB, cópia segura, colisão, verificação de tamanho e limpeza parcial', () => {
  it('recusa EPUB no Kindle USB sugerindo e-mail, aceita PDF/MOBI/AZW3/TXT e não oferece conversor MOBI', () => {
    const epubRes = validateKindleUsbFormat('Duna.epub');
    assert.equal(epubRes.ok, false);
    assert.equal(epubRes.suggestEmail, true);
    assert.equal(epubRes.offersMobiConversion, false);
    assert.ok(epubRes.reason.toLowerCase().includes('e-mail') || epubRes.reason.toLowerCase().includes('send to kindle'));

    for (const fmt of ['livro.pdf', 'livro.mobi', 'livro.azw3', 'notas.txt']) {
      assert.equal(validateKindleUsbFormat(fmt).ok, true, `${fmt} deve ser aceito no Kindle USB`);
    }
  });

  it('resolve colisão renomeando com " (2)", verifica tamanho gravado e remove SOMENTE arquivo parcial em falha', async () => {
    const dir = createMockDirHandle('documents', {
      initialFiles: { 'Duna.pdf': new Blob(['existente']) },
    });

    const newBlob = new Blob(['conteudo completo do livro pdf com 42 bytes']);

    // Modo ask avisa antes de sobrescrever
    const askRes = await copyFileSafelyToDirectory(dir, newBlob, 'Duna.pdf', {
      collisionPolicy: 'ask',
    });
    assert.equal(askRes.ok, false);
    assert.equal(askRes.needsCollisionResolution, true);
    assert.equal(askRes.suggestedRename, 'Duna (2).pdf');

    // Padrão rename cria "Duna (2).pdf" preservando original e devolvendo lembrete de ejeção
    const copyOk = await copyFileSafelyToDirectory(dir, newBlob, 'Duna.pdf');
    assert.equal(copyOk.ok, true);
    assert.equal(copyOk.filename, 'Duna (2).pdf');
    assert.equal(copyOk.bytesWritten, newBlob.size);
    assert.equal(copyOk.reminder, EJECT_DEVICE_REMINDER);
    assert.ok(dir._files.has('Duna.pdf') && dir._files.has('Duna (2).pdf'));

    // Falha de gravação no meio -> limpa o arquivo parcial criado e traduz erro de espaço
    const fullDiskDir = createMockDirHandle('documents', {
      failOnWrite: true,
      initialFiles: { 'Antigo.pdf': new Blob(['intacto']) },
    });
    const failWrite = await copyFileSafelyToDirectory(fullDiskDir, newBlob, 'Novo.pdf');
    assert.equal(failWrite.ok, false);
    assert.equal(failWrite.cleanedPartial, true);
    assert.ok(fullDiskDir._removed.includes('Novo.pdf'), 'Deve remover o parcial criado');
    assert.ok(fullDiskDir._files.has('Antigo.pdf'), 'Nunca pode remover arquivo existente do usuário');
    assert.ok(failWrite.error.includes('falta de espaço'));

    // Tamanho divergente na releitura -> falha e limpa o arquivo parcial
    const badSizeDir = createMockDirHandle('documents', { corruptSizeOnRead: true });
    const badSizeRes = await copyFileSafelyToDirectory(badSizeDir, newBlob, 'Verif.pdf');
    assert.equal(badSizeRes.ok, false);
    assert.ok(badSizeDir._removed.includes('Verif.pdf'));

    // Fila sequencial com progresso
    const queueDir = createMockDirHandle('documents');
    const pcts = [];
    const qRes = await copyQueueToDeviceFolder(
      queueDir,
      [
        { id: '1', filename: 'A.pdf', blob: new Blob(['111']) },
        { id: '2', filename: 'B.txt', blob: new Blob(['222']) },
      ],
      { onProgress: (p) => pcts.push(p.percent) }
    );
    assert.equal(qRes.ok, true);
    assert.equal(qRes.succeeded, 2);
    assert.ok(pcts.includes(100));
  });
});

describe('Parte 5 — Listagem do Kindle, My Clippings dedupe, FAT32, Xteink SD e Xteink Wi-Fi', () => {
  it('lista documents ignorando .sdr, detecta duplicata e importa My Clippings com dedupe incremental', async () => {
    const clippingsTxt = [
      'Dom Casmurro (Machado de Assis)',
      '- Seu destaque na posição 120-125 | Adicionado: quinta-feira, 10 de dezembro de 2026 20:15:00',
      '',
      'Capitu era uma criatura particular.',
      '==========',
      'Dom Casmurro (Machado de Assis)',
      '- Seu destaque na posição 210-214 | Adicionado: quinta-feira, 10 de dezembro de 2026 20:30:00',
      '',
      'Olhos de ressaca.',
      '==========',
    ].join('\n');

    const docsDir = createMockDirHandle('documents', {
      initialFiles: {
        'Dom Casmurro.azw3': new Blob(['123456']),
        'My Clippings.txt': new Blob([clippingsTxt]),
      },
      initialDirs: {
        'Dom Casmurro.sdr': createMockDirHandle('Dom Casmurro.sdr', {
          initialFiles: { 'meta.apnx': new Blob(['ignored']) },
        }),
      },
    });
    const kindleRoot = createMockDirHandle('Kindle', {
      initialDirs: { documents: docsDir, system: createMockDirHandle('system') },
    });

    const listed = await listKindleDocuments(kindleRoot);
    assert.equal(listed.ok, true);
    assert.equal(listed.entries.length, 1, 'Deve ignorar pastas .sdr e My Clippings.txt');
    assert.equal(listed.entries[0].name, 'Dom Casmurro.azw3');

    const dup = detectKindleDuplicate('Dom Casmurro.pdf', 'Dom Casmurro', listed.entries);
    assert.equal(dup.isDuplicate, true);

    // 1ª leitura de My Clippings importa 2 destaques
    const firstImport = await readKindleClippingsFromFolder(kindleRoot);
    assert.equal(firstImport.ok, true);
    assert.equal(firstImport.importedCount, 2);
    assert.equal(firstImport.duplicatesSkipped, 0);

    // 2ª leitura do mesmo arquivo com highlights existentes importa 0 duplicatas!
    const secondImport = await readKindleClippingsFromFolder(kindleRoot, {
      existingHighlights: firstImport.mergedHighlights,
    });
    assert.equal(secondImport.ok, true);
    assert.equal(secondImport.importedCount, 0);
    assert.equal(secondImport.duplicatesSkipped, 2);
  });

  it('gera nomes FAT32 seguros (<= 100 chars, ASCII simples ligado por padrão), recusa não-EPUB no Xteink, valida Wi-Fi e preserva DB v6', async () => {
    // FAT32: caracteres proibidos, Unicode e 200 chars -> <= 100 chars
    const fatSimple = buildFat32SafeFilename('Coração: A/B*C?D"E<F>G| — Edição Especial.epub');
    assert.ok(!/[/\\:*?"<>|]/.test(fatSimple));
    assert.ok(!/[çãáéíóú]/i.test(fatSimple), 'Nome simples sem acentos deve estar ligado por padrão');
    assert.ok(fatSimple.endsWith('.epub'));

    const fatUnicode = buildFat32SafeFilename('Coração das Trevas.epub', { asciiSimple: false });
    assert.equal(fatUnicode, 'Coração das Trevas.epub'.normalize('NFC'));

    const fatLong = buildFat32SafeFilename(`${'Livro Muito Longo '.repeat(15)}.epub`);
    assert.ok(fatLong.length <= 100 && fatLong.endsWith('.epub'));

    // Xteink recusa PDF (somente EPUB)
    const sdRoot = createMockDirHandle('XTEINK_SD');
    const pdfReject = await copyEpubToXteinkFolder(sdRoot, new Blob(['%PDF']), 'manga.pdf');
    assert.equal(pdfReject.ok, false);
    assert.ok(pdfReject.error.includes('EPUB'));

    // Xteink bloqueia pasta reservada de firmware
    const fwReject = await copyEpubToXteinkFolder(sdRoot, new Blob(['PK']), 'livro.epub', {
      subfolder: '.cache',
    });
    assert.equal(fwReject.ok, false);
    assert.ok(fwReject.error.includes('firmware'));

    // Xteink copia EPUB com otimizador e reporta tamanho antes/depois
    const epubInput = new Blob([new Uint8Array(400)], { type: 'application/epub+zip' });
    const xOk = await copyEpubToXteinkFolder(sdRoot, epubInput, 'Ação & Coração.epub', {
      optimizeEpubFn: async () => ({ blob: new Blob([new Uint8Array(250)], { type: 'application/epub+zip' }) }),
    });
    assert.equal(xOk.ok, true);
    assert.equal(xOk.optimized, true);
    assert.equal(xOk.originalBytes, 400);
    assert.equal(xOk.finalBytes, 250);
    assert.equal(xOk.filename, 'Acao & Coracao.epub');

    // Xteink Wi-Fi: valida IPv4 e .local; abre http:// em nova aba no clique
    assert.equal(validateXteinkHost('192.168.1.42').ok, true);
    assert.equal(validateXteinkHost('xteink.local:8080').ok, true);
    assert.equal(validateXteinkHost('http://evil.com/path').ok, false);
    assert.equal(validateXteinkHost('999.999.1.1').ok, false);

    let opened = null;
    const wifiRes = openXteinkWifiPage('192.168.1.42', (url, target, features) => {
      opened = { url, target, features };
    });
    assert.equal(wifiRes.ok, true);
    assert.equal(opened.url, 'http://192.168.1.42');
    assert.ok(opened.features.includes('noopener'));

    // einkDevicesMeta preserva kindleEmail e xteinkHost aditivamente sem tocar DB v6
    const dev = normalizeEinkDeviceEntry({
      id: 'k1',
      type: 'kindle',
      label: 'Meu Kindle',
      kindleEmail: 'MeuLeitor@Kindle.com',
      xteinkHost: 'xteink.local',
    });
    assert.equal(dev.kindleEmail, 'meuleitor@kindle.com');
    assert.equal(dev.xteinkHost, 'xteink.local');
    assert.equal(RELATIONAL_DB_VERSION, 6);
  });
});
