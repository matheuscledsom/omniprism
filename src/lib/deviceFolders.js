/**
 * Acesso a Pastas Locais do Kindle (USB) e Xteink (Cartão SD / Wi-Fi) (OmniPrism Parte 5).
 *
 * Carregado EXCLUSIVAMENTE via `import()` dinâmico (fora do bundle inicial e precache).
 * - Usa File System Access API (`window.showDirectoryPicker`), degradando com aviso claro no Firefox/Safari.
 * - Persiste handles no IndexedDB separado `"omniprism-handles"` (v1, store `"handles"`, chaves `"kindle"` e `"xteink"`).
 *   Nunca toca o banco relacional nem `RELATIONAL_DB_VERSION`.
 * - Permissão (`requestPermission({ mode: 'readwrite' })`) chamada APENAS em clique do usuário ("Reconectar").
 * - Cópia segura: detecta colisão (padrão renomear `" (2)"`), grava com `createWritable`,
 *   verifica tamanho após fechar e apaga SOMENTE o arquivo parcial criado pelo app em caso de falha.
 * - Kindle: aceita pasta raiz com `documents` (e `system` opcional) ou a própria pasta `documents`;
 *   USB aceita PDF, MOBI, AZW3 e TXT (recusa EPUB explicando envio por e-mail/Send to Kindle);
 *   lista até 500 entradas ignorando `.sdr`; lê `documents/My Clippings.txt` em modo somente leitura com dedupe incremental.
 * - Xteink SD: aceita SOMENTE EPUB, passa pelo otimizador Xteink (fallback original com aviso),
 *   nome seguro FAT32 (<= 100 chars, sem acentos ligado por padrão) e nunca toca pastas do firmware.
 * - Xteink Wi-Fi: abre `http://<host>` em nova aba no clique (navegação pura, ZERO fetch/POST).
 */

import { normalizeXteinkWifiHost } from './einkDevicesMeta.js';

export const OMNIPRISM_HANDLES_DB_NAME = 'omniprism-handles';
export const OMNIPRISM_HANDLES_DB_VERSION = 1;
export const OMNIPRISM_HANDLES_STORE = 'handles';
export const DEVICE_FOLDER_SLOTS = Object.freeze({
  KINDLE: 'kindle',
  XTEINK: 'xteink',
});

export const DEVICE_FOLDER_STATES = Object.freeze({
  UNSUPPORTED: 'unsupported',
  NEVER_CHOSEN: 'never_chosen',
  NEEDS_PERMISSION: 'needs_permission',
  READY: 'ready',
  INVALID_STRUCTURE: 'invalid_structure',
  DISCONNECTED: 'disconnected',
});

export const KINDLE_USB_SUPPORTED_FORMATS = Object.freeze(['pdf', 'mobi', 'azw3', 'txt']);
export const KINDLE_LIST_MAX_ENTRIES = 500;
export const XTEINK_FAT32_MAX_FILENAME = 100;

export const UNSUPPORTED_BROWSER_MESSAGE =
  'Seu navegador não suporta acesso direto a pastas locais (ex.: Firefox). Use Chrome, Chromium, Brave ou Edge para copiar direto para o Kindle ou cartão SD.';

export const LINUX_MOUNT_HINT_MESSAGE =
  'Escolha a pasta raiz montada do aparelho (no Linux, geralmente em /media/<seu-usuário>/Kindle ou no cartão SD).';

export const EJECT_DEVICE_REMINDER =
  'Concluído. Lembre-se de ejetar o aparelho pelo sistema antes de desconectar o cabo ou retirar o cartão SD.';

const FIRMWARE_PROTECTED_DIRS = new Set([
  'system',
  '.system',
  '.cache',
  'cache',
  'fonts',
  '.thumbnails',
  'thumbnails',
  '.sdr',
  '.trash-1000',
  'system volume information',
]);

// Fallback em memória para ambientes sem IndexedDB (ex.: node --test)
const memoryHandlesStore = new Map();

export function clearDeviceHandlesMemoryForTests() {
  memoryHandlesStore.clear();
}

export function detectDirectoryPickerSupport(win = typeof window !== 'undefined' ? window : null) {
  const supported = Boolean(win && typeof win.showDirectoryPicker === 'function');
  return {
    supported,
    message: supported ? '' : UNSUPPORTED_BROWSER_MESSAGE,
  };
}

// =============================================================================
// Persistência de handles no IndexedDB isolado "omniprism-handles" (v1)
// =============================================================================

function openHandlesDb(idbFactory = null) {
  const factory =
    idbFactory || (typeof indexedDB !== 'undefined' ? indexedDB : null);
  if (!factory || typeof factory.open !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    try {
      const req = factory.open(OMNIPRISM_HANDLES_DB_NAME, OMNIPRISM_HANDLES_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OMNIPRISM_HANDLES_STORE)) {
          db.createObjectStore(OMNIPRISM_HANDLES_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Falha ao abrir omniprism-handles.'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function savePersistedDeviceHandle(slot, handle, { idbFactory = null } = {}) {
  const key = slot === DEVICE_FOLDER_SLOTS.XTEINK ? 'xteink' : 'kindle';
  const db = await openHandlesDb(idbFactory).catch(() => null);
  if (!db) {
    memoryHandlesStore.set(key, handle);
    return true;
  }
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(OMNIPRISM_HANDLES_STORE, 'readwrite');
      tx.objectStore(OMNIPRISM_HANDLES_STORE).put(handle, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Erro ao salvar handle'));
      tx.onabort = () => reject(tx.error || new Error('Transação abortada'));
    });
    return true;
  } finally {
    db.close?.();
  }
}

export async function loadPersistedDeviceHandle(slot, { idbFactory = null } = {}) {
  const key = slot === DEVICE_FOLDER_SLOTS.XTEINK ? 'xteink' : 'kindle';
  const db = await openHandlesDb(idbFactory).catch(() => null);
  if (!db) {
    return memoryHandlesStore.get(key) || null;
  }
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(OMNIPRISM_HANDLES_STORE, 'readonly');
      const req = tx.objectStore(OMNIPRISM_HANDLES_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('Erro ao ler handle'));
    });
  } finally {
    db.close?.();
  }
}

export async function clearPersistedDeviceHandle(slot, { idbFactory = null } = {}) {
  const key = slot === DEVICE_FOLDER_SLOTS.XTEINK ? 'xteink' : 'kindle';
  const db = await openHandlesDb(idbFactory).catch(() => null);
  if (!db) {
    memoryHandlesStore.delete(key);
    return true;
  }
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(OMNIPRISM_HANDLES_STORE, 'readwrite');
      tx.objectStore(OMNIPRISM_HANDLES_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Erro ao remover handle'));
    });
    return true;
  } finally {
    db.close?.();
  }
}

// =============================================================================
// Detecção de estrutura (Kindle e Xteink) e máquina de estados do handle
// =============================================================================

async function tryGetSubdirectory(dirHandle, name) {
  if (!dirHandle || typeof dirHandle.getDirectoryHandle !== 'function') return null;
  try {
    return await dirHandle.getDirectoryHandle(name, { create: false });
  } catch (err) {
    if (err?.name === 'NotFoundError') return null;
    throw err;
  }
}

/**
 * Inspeciona pasta escolhida para o Kindle:
 * - `documents` + `system` -> "Kindle conectado" (confirmed)
 * - só `documents` -> "Kindle (provável)" (probable)
 * - própria pasta `documents` -> aceita com aviso
 * - NUNCA exige `system` (evita falso negativo)
 */
export async function inspectKindleFolderStructure(dirHandle) {
  if (!dirHandle) {
    return {
      valid: false,
      disconnected: false,
      statusLabel: 'Pasta inválida',
      documentsHandle: null,
      warning: '',
    };
  }

  try {
    // Tenta acessar entradas para confirmar se a unidade continua montada
    if (typeof dirHandle.values === 'function') {
      const iter = dirHandle.values();
      if (iter && typeof iter.next === 'function') {
        await iter.next();
      }
    }

    const docsChild = await tryGetSubdirectory(dirHandle, 'documents');
    if (docsChild) {
      const sysChild = await tryGetSubdirectory(dirHandle, 'system');
      return {
        valid: true,
        disconnected: false,
        confidence: sysChild ? 'confirmed' : 'probable',
        statusLabel: sysChild ? 'Kindle conectado' : 'Kindle (provável)',
        documentsHandle: docsChild,
        hasSystemDir: Boolean(sysChild),
        warning: '',
      };
    }

    // Se o usuário escolheu diretamente a pasta `documents`, aceita com aviso
    if (String(dirHandle.name || '').trim().toLowerCase() === 'documents') {
      return {
        valid: true,
        disconnected: false,
        confidence: 'probable',
        statusLabel: 'Kindle (pasta documents)',
        documentsHandle: dirHandle,
        hasSystemDir: false,
        warning:
          'Você escolheu diretamente a pasta documents. Tudo certo para copiar livros e ler My Clippings.txt.',
      };
    }

    return {
      valid: false,
      disconnected: false,
      confidence: 'invalid',
      statusLabel: 'Estrutura não reconhecida como Kindle',
      documentsHandle: null,
      hasSystemDir: false,
      warning:
        'A pasta escolhida não contém a subpasta "documents". Escolha a raiz do Kindle (ex.: /media/<usuário>/Kindle).',
    };
  } catch (err) {
    if (err?.name === 'NotFoundError') {
      return {
        valid: false,
        disconnected: true,
        confidence: 'disconnected',
        statusLabel: 'Kindle desconectado',
        documentsHandle: null,
        hasSystemDir: false,
        warning: 'Kindle desconectado. Reconecte o cabo USB ou escolha a pasta novamente.',
      };
    }
    throw err;
  }
}

async function inspectXteinkFolderStructure(dirHandle) {
  if (!dirHandle) {
    return { valid: false, disconnected: false, statusLabel: 'Pasta inválida', warning: '' };
  }
  try {
    if (typeof dirHandle.values === 'function') {
      const iter = dirHandle.values();
      if (iter && typeof iter.next === 'function') {
        await iter.next();
      }
    }
    const nameLow = String(dirHandle.name || '').trim().toLowerCase();
    if (FIRMWARE_PROTECTED_DIRS.has(nameLow)) {
      return {
        valid: false,
        disconnected: false,
        statusLabel: 'Pasta reservada do sistema',
        warning:
          'Escolha a pasta principal de livros do cartão SD, nunca uma pasta interna do firmware.',
      };
    }
    return {
      valid: true,
      disconnected: false,
      statusLabel: `Cartão Xteink (${dirHandle.name || 'SD'})`,
      warning: '',
    };
  } catch (err) {
    if (err?.name === 'NotFoundError') {
      return {
        valid: false,
        disconnected: true,
        statusLabel: 'Cartão Xteink desconectado',
        warning: 'Cartão SD desconectado. Insira o cartão novamente ou escolha outra pasta.',
      };
    }
    throw err;
  }
}

/**
 * Consulta passivamente o estado da pasta salva (SEM chamar `requestPermission`, seguro no carregamento da tela).
 */
export async function inspectDeviceFolderStatus(
  slot = DEVICE_FOLDER_SLOTS.KINDLE,
  { win = typeof window !== 'undefined' ? window : null, idbFactory = null } = {}
) {
  const support = detectDirectoryPickerSupport(win);
  if (!support.supported) {
    return {
      slot,
      state: DEVICE_FOLDER_STATES.UNSUPPORTED,
      label: 'Navegador sem suporte a pastas',
      message: support.message,
      handle: null,
      documentsHandle: null,
      warning: '',
    };
  }

  const handle = await loadPersistedDeviceHandle(slot, { idbFactory });
  if (!handle) {
    return {
      slot,
      state: DEVICE_FOLDER_STATES.NEVER_CHOSEN,
      label: 'Nenhuma pasta escolhida',
      message: LINUX_MOUNT_HINT_MESSAGE,
      handle: null,
      documentsHandle: null,
      warning: '',
    };
  }

  let perm = 'prompt';
  try {
    if (typeof handle.queryPermission === 'function') {
      perm = await handle.queryPermission({ mode: 'readwrite' });
    } else {
      perm = 'granted';
    }
  } catch (err) {
    if (err?.name === 'NotFoundError') {
      return {
        slot,
        state: DEVICE_FOLDER_STATES.DISCONNECTED,
        label: slot === DEVICE_FOLDER_SLOTS.KINDLE ? 'Kindle desconectado' : 'Cartão Xteink desconectado',
        message: 'A pasta salva não está acessível agora. Reconecte o aparelho ou escolha a pasta novamente.',
        handle,
        documentsHandle: null,
        warning: '',
      };
    }
    perm = 'prompt';
  }

  if (perm !== 'granted') {
    return {
      slot,
      state: DEVICE_FOLDER_STATES.NEEDS_PERMISSION,
      label: `Pasta salva (${handle.name || slot}) — clique em Reconectar`,
      message: 'Clique em Reconectar para autorizar leitura e gravação nesta sessão.',
      handle,
      documentsHandle: null,
      warning: '',
    };
  }

  if (slot === DEVICE_FOLDER_SLOTS.KINDLE) {
    const info = await inspectKindleFolderStructure(handle);
    if (info.disconnected) {
      return {
        slot,
        state: DEVICE_FOLDER_STATES.DISCONNECTED,
        label: info.statusLabel,
        message: info.warning,
        handle,
        documentsHandle: null,
        warning: info.warning,
      };
    }
    if (!info.valid) {
      return {
        slot,
        state: DEVICE_FOLDER_STATES.INVALID_STRUCTURE,
        label: info.statusLabel,
        message: info.warning,
        handle,
        documentsHandle: null,
        warning: info.warning,
      };
    }
    return {
      slot,
      state: DEVICE_FOLDER_STATES.READY,
      label: info.statusLabel,
      confidence: info.confidence,
      message: '',
      handle,
      documentsHandle: info.documentsHandle,
      warning: info.warning,
    };
  }

  const xInfo = await inspectXteinkFolderStructure(handle);
  if (xInfo.disconnected) {
    return {
      slot,
      state: DEVICE_FOLDER_STATES.DISCONNECTED,
      label: xInfo.statusLabel,
      message: xInfo.warning,
      handle,
      documentsHandle: null,
      warning: xInfo.warning,
    };
  }
  if (!xInfo.valid) {
    return {
      slot,
      state: DEVICE_FOLDER_STATES.INVALID_STRUCTURE,
      label: xInfo.statusLabel,
      message: xInfo.warning,
      handle,
      documentsHandle: null,
      warning: xInfo.warning,
    };
  }
  return {
    slot,
    state: DEVICE_FOLDER_STATES.READY,
    label: xInfo.statusLabel,
    message: '',
    handle,
    documentsHandle: handle,
    warning: xInfo.warning,
  };
}

/**
 * Abre o seletor de pasta (DEVE ser chamado dentro de um clique do usuário) e persiste o handle.
 */
export async function pickDeviceFolder(
  slot = DEVICE_FOLDER_SLOTS.KINDLE,
  { win = typeof window !== 'undefined' ? window : null, idbFactory = null } = {}
) {
  const support = detectDirectoryPickerSupport(win);
  if (!support.supported) {
    return {
      ok: false,
      state: DEVICE_FOLDER_STATES.UNSUPPORTED,
      error: support.message,
    };
  }

  try {
    const picked = await win.showDirectoryPicker({
      id: `omniprism-${slot}`,
      mode: 'readwrite',
    });
    await savePersistedDeviceHandle(slot, picked, { idbFactory });
    const status = await inspectDeviceFolderStatus(slot, { win, idbFactory });
    return {
      ok: status.state === DEVICE_FOLDER_STATES.READY,
      ...status,
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, cancelled: true, error: 'Seleção de pasta cancelada.' };
    }
    if (err?.name === 'SecurityError' || err?.name === 'NotAllowedError') {
      return {
        ok: false,
        state: DEVICE_FOLDER_STATES.NEEDS_PERMISSION,
        error: `O navegador recusou esta pasta. ${LINUX_MOUNT_HINT_MESSAGE}`,
      };
    }
    return {
      ok: false,
      state: DEVICE_FOLDER_STATES.INVALID_STRUCTURE,
      error: `Não foi possível abrir a pasta escolhida. ${LINUX_MOUNT_HINT_MESSAGE}`,
    };
  }
}

/**
 * Reconecta com 1 clique solicitando permissão `readwrite` (DEVE ser chamado em clique do usuário).
 */
export async function reconnectDeviceFolder(
  slot = DEVICE_FOLDER_SLOTS.KINDLE,
  { win = typeof window !== 'undefined' ? window : null, idbFactory = null } = {}
) {
  const support = detectDirectoryPickerSupport(win);
  if (!support.supported) {
    return {
      ok: false,
      state: DEVICE_FOLDER_STATES.UNSUPPORTED,
      error: support.message,
    };
  }

  const handle = await loadPersistedDeviceHandle(slot, { idbFactory });
  if (!handle) {
    return pickDeviceFolder(slot, { win, idbFactory });
  }

  try {
    let perm = 'granted';
    if (typeof handle.requestPermission === 'function') {
      perm = await handle.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') {
      return {
        ok: false,
        state: DEVICE_FOLDER_STATES.NEEDS_PERMISSION,
        error: 'Permissão negada pelo navegador. Autorize leitura e gravação para continuar.',
      };
    }
    const status = await inspectDeviceFolderStatus(slot, { win, idbFactory });
    return {
      ok: status.state === DEVICE_FOLDER_STATES.READY,
      ...status,
    };
  } catch (err) {
    if (err?.name === 'NotFoundError') {
      return {
        ok: false,
        state: DEVICE_FOLDER_STATES.DISCONNECTED,
        error:
          slot === DEVICE_FOLDER_SLOTS.KINDLE
            ? 'Kindle desconectado. Conecte o aparelho e escolha a pasta novamente.'
            : 'Cartão Xteink desconectado. Insira o cartão e escolha a pasta novamente.',
      };
    }
    return {
      ok: false,
      state: DEVICE_FOLDER_STATES.NEEDS_PERMISSION,
      error: 'Não foi possível reconectar a pasta salva.',
    };
  }
}

// =============================================================================
// Validação de formatos (Kindle USB e Xteink SD) e nomes FAT32
// =============================================================================

function extractExt(filenameOrExt = '') {
  const clean = String(filenameOrExt || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('.')) return clean.split('.').pop();
  return clean;
}

/**
 * Valida formato aceito pelo Kindle via cabo USB (PDF, MOBI, AZW3, TXT).
 * EPUB é recusado por USB com explicação em 1 linha sugerindo envio por e-mail/Send to Kindle.
 * Não oferece conversão MOBI (inexistente na v2.11.0).
 */
export function validateKindleUsbFormat(filenameOrExt = '') {
  const ext = extractExt(filenameOrExt);
  if (ext === 'epub') {
    return {
      ok: false,
      format: 'epub',
      suggestEmail: true,
      offersMobiConversion: false,
      reason:
        'O Kindle não lê EPUB copiado por USB. Use o envio por e-mail ou a página Send to Kindle.',
    };
  }
  if (KINDLE_USB_SUPPORTED_FORMATS.includes(ext)) {
    return {
      ok: true,
      format: ext,
      suggestEmail: false,
      offersMobiConversion: false,
      reason: '',
    };
  }
  return {
    ok: false,
    format: ext,
    suggestEmail: false,
    offersMobiConversion: false,
    reason: `Formato "${ext || 'desconhecido'}" não suportado no Kindle por USB (aceitos: PDF, MOBI, AZW3 e TXT).`,
  };
}

/**
 * Gera nome seguro para FAT32 (Xteink SD e USB):
 * - Sem `/ \ : * ? " < > |` nem caracteres de controle
 * - Unicode NFC; opção `asciiSimple` (sem acentos) LIGADA por padrão
 * - Máx. 100 caracteres (incluindo extensão)
 * - Resolve colisões com `" (2)"`
 */
export function buildFat32SafeFilename(
  rawName = 'livro.epub',
  {
    asciiSimple = true,
    forceExtension = '',
    maxLength = XTEINK_FAT32_MAX_FILENAME,
    existingNames = [],
  } = {}
) {
  const safeMax = Math.max(16, Math.min(200, Number(maxLength) || XTEINK_FAT32_MAX_FILENAME));
  const raw = String(rawName || 'livro').trim();

  let ext = '';
  let base = raw;
  if (forceExtension) {
    ext = forceExtension.startsWith('.') ? forceExtension.toLowerCase() : `.${forceExtension.toLowerCase()}`;
    base = raw.replace(/\.[a-z0-9]{1,8}$/i, '');
  } else {
    const dotIdx = raw.lastIndexOf('.');
    if (dotIdx > 0 && raw.length - dotIdx <= 8) {
      ext = raw.slice(dotIdx).toLowerCase();
      base = raw.slice(0, dotIdx);
    }
  }

  let cleanBase = base.normalize('NFC');
  if (asciiSimple) {
    cleanBase = cleanBase
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]/g, ' ');
  }
  cleanBase = cleanBase
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();

  if (!cleanBase) cleanBase = 'livro';

  const maxBaseLen = Math.max(1, safeMax - ext.length);
  if (cleanBase.length > maxBaseLen) {
    cleanBase = cleanBase.slice(0, maxBaseLen).replace(/[.\s-]+$/g, '').trim() || 'livro';
  }

  const taken = new Set(
    (Array.isArray(existingNames) ? existingNames : []).map((n) =>
      String(n || '').normalize('NFC').toLowerCase()
    )
  );

  let candidate = `${cleanBase}${ext}`;
  if (!taken.has(candidate.toLowerCase())) {
    return candidate;
  }

  for (let i = 2; i < 1000; i += 1) {
    const suffix = ` (${i})`;
    const allowed = Math.max(1, safeMax - ext.length - suffix.length);
    const trimmed = cleanBase.slice(0, allowed).replace(/[.\s-]+$/g, '').trim() || 'livro';
    candidate = `${trimmed}${suffix}${ext}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return candidate;
}

// =============================================================================
// Cópia segura com detecção de colisão, verificação de tamanho e limpeza parcial
// =============================================================================

async function fileExistsInDirectory(dirHandle, filename) {
  try {
    await dirHandle.getFileHandle(filename, { create: false });
    return true;
  } catch (err) {
    if (err?.name === 'NotFoundError') return false;
    throw err;
  }
}

async function resolveCollisionFilename(dirHandle, requestedName) {
  const exists = await fileExistsInDirectory(dirHandle, requestedName);
  if (!exists) return { finalName: requestedName, collided: false };

  const dotIdx = requestedName.lastIndexOf('.');
  const ext = dotIdx > 0 ? requestedName.slice(dotIdx) : '';
  const base = dotIdx > 0 ? requestedName.slice(0, dotIdx) : requestedName;

  for (let i = 2; i < 500; i += 1) {
    const candidate = `${base} (${i})${ext}`;
    const taken = await fileExistsInDirectory(dirHandle, candidate);
    if (!taken) return { finalName: candidate, collided: true };
  }
  return { finalName: `${base} (${Date.now()})${ext}`, collided: true };
}

export function translateDeviceWriteError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Permissão negada para gravar na pasta do aparelho. Clique em Reconectar e tente novamente.';
  }
  if (name === 'NotFoundError') {
    return 'O aparelho foi desconectado durante a gravação.';
  }
  return 'Não foi possível concluir a gravação — pode ser falta de espaço no aparelho.';
}

/**
 * Grava Blob com segurança em `dirHandle`:
 * - Nunca sobrescreve sem avisar (`collisionPolicy`: `'rename'` padrão | `'ask'` | `'overwrite'`)
 * - `createWritable()` -> `write` -> `close`
 * - Relê o tamanho do arquivo gravado (`written.size === blob.size`)
 * - Em falha no meio, remove SOMENTE o arquivo parcial criado pelo app
 */
export async function copyFileSafelyToDirectory(
  dirHandle,
  blob,
  filename,
  { collisionPolicy = 'rename' } = {}
) {
  if (!dirHandle || typeof dirHandle.getFileHandle !== 'function') {
    return { ok: false, error: 'Pasta de destino inválida.' };
  }
  if (!blob) {
    return { ok: false, error: 'Arquivo de origem vazio.' };
  }

  const expectedSize = Number(blob.size ?? blob.byteLength ?? 0);
  let targetName = String(filename || 'livro.epub').trim();
  let existedBefore = false;

  try {
    existedBefore = await fileExistsInDirectory(dirHandle, targetName);
    if (existedBefore) {
      if (collisionPolicy === 'ask') {
        const { finalName: suggestedRename } = await resolveCollisionFilename(dirHandle, targetName);
        return {
          ok: false,
          needsCollisionResolution: true,
          existingName: targetName,
          suggestedRename,
          message: `O arquivo "${targetName}" já existe no aparelho. Deseja renomear para "${suggestedRename}" ou sobrescrever?`,
        };
      }
      if (collisionPolicy !== 'overwrite') {
        const resolved = await resolveCollisionFilename(dirHandle, targetName);
        targetName = resolved.finalName;
        existedBefore = false;
      }
    }
  } catch (err) {
    return { ok: false, error: translateDeviceWriteError(err), errorCode: err?.name || 'Error' };
  }

  let createdNewFile = false;
  let writable = null;

  try {
    const fileHandle = await dirHandle.getFileHandle(targetName, { create: true });
    createdNewFile = !existedBefore;
    writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    writable = null;

    // Verificação pós-gravação: relê o arquivo e confirma tamanho idêntico ao Blob
    const verifiedFile = await fileHandle.getFile();
    const actualSize = Number(verifiedFile?.size ?? -1);
    if (actualSize !== expectedSize) {
      throw new Error(`Tamanho divergente após gravação (${actualSize} != ${expectedSize}).`);
    }

    return {
      ok: true,
      filename: targetName,
      bytesWritten: actualSize,
      renamedFromCollision: targetName !== filename,
      reminder: EJECT_DEVICE_REMINDER,
    };
  } catch (err) {
    if (writable && typeof writable.abort === 'function') {
      try {
        await writable.abort();
      } catch {
        // Ignora erro ao abortar stream
      }
    }
    // Remove SOMENTE o arquivo parcial criado pelo app (nunca arquivo pré-existente do usuário!)
    if (createdNewFile && typeof dirHandle.removeEntry === 'function') {
      try {
        await dirHandle.removeEntry(targetName);
      } catch {
        // Aparelho desconectado ou sem permissão
      }
    }
    return {
      ok: false,
      filename: targetName,
      cleanedPartial: createdNewFile,
      error: translateDeviceWriteError(err),
      errorCode: err?.name || 'WriteError',
    };
  }
}

/**
 * Copia fila sequencial de arquivos com progresso e aviso de ejeção ao final.
 */
export async function copyQueueToDeviceFolder(
  dirHandle,
  items = [],
  { collisionPolicy = 'rename', onProgress = null } = {}
) {
  const list = Array.isArray(items) ? items : [];
  const results = [];

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    onProgress?.({
      index: i,
      total: list.length,
      percent: Math.round((i / Math.max(1, list.length)) * 100),
      filename: item?.filename || '',
    });
    const res = await copyFileSafelyToDirectory(dirHandle, item.blob, item.filename, {
      collisionPolicy,
    });
    results.push({ ...res, id: item?.id || String(i) });
  }

  onProgress?.({ index: list.length, total: list.length, percent: 100, filename: '' });

  const succeeded = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  return {
    ok: failed === 0,
    succeeded,
    failed,
    results,
    reminder: succeeded > 0 ? EJECT_DEVICE_REMINDER : '',
  };
}

// =============================================================================
// Listagem somente leitura do Kindle (até 500 entradas, ignorando .sdr) e My Clippings
// =============================================================================

function normalizeMatchName(raw = '') {
  return String(raw || '')
    .replace(/\.[a-z0-9]{1,6}$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export async function listKindleDocuments(
  kindleHandle,
  { maxEntries = KINDLE_LIST_MAX_ENTRIES } = {}
) {
  const struct = await inspectKindleFolderStructure(kindleHandle);
  if (!struct.valid || !struct.documentsHandle) {
    return { ok: false, entries: [], truncated: false, error: struct.warning };
  }

  const limit = Math.max(1, Math.min(500, Number(maxEntries) || KINDLE_LIST_MAX_ENTRIES));
  const entries = [];
  let truncated = false;

  async function walk(dir, prefix = '') {
    if (entries.length >= limit) {
      truncated = true;
      return;
    }
    const iter = typeof dir.values === 'function' ? dir.values() : null;
    if (!iter) return;

    for await (const handle of iter) {
      if (entries.length >= limit) {
        truncated = true;
        return;
      }
      const name = String(handle?.name || '');
      if (!name) continue;
      if (handle.kind === 'directory') {
        // Ignora pastas .sdr de metadados do Kindle
        if (name.toLowerCase().endsWith('.sdr')) continue;
        await walk(handle, prefix ? `${prefix}/${name}` : name);
      } else if (handle.kind === 'file') {
        if (name.toLowerCase() === 'my clippings.txt') continue;
        let size = 0;
        try {
          const f = await handle.getFile();
          size = Number(f?.size || 0);
        } catch {
          size = 0;
        }
        entries.push({
          name,
          path: prefix ? `${prefix}/${name}` : name,
          size,
          normalizedName: normalizeMatchName(name),
        });
      }
    }
  }

  await walk(struct.documentsHandle);
  return { ok: true, entries, truncated };
}

export function detectKindleDuplicate(candidateName = '', candidateTitle = '', existingEntries = []) {
  const normFile = normalizeMatchName(candidateName);
  const normTitle = normalizeMatchName(candidateTitle);
  for (const entry of Array.isArray(existingEntries) ? existingEntries : []) {
    const eNorm = entry?.normalizedName || normalizeMatchName(entry?.name || '');
    if (!eNorm) continue;
    if ((normFile && eNorm === normFile) || (normTitle && (eNorm === normTitle || eNorm.includes(normTitle)))) {
      return { isDuplicate: true, match: entry };
    }
  }
  return { isDuplicate: false, match: null };
}

function fnv1aHex(str = '') {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Hash incremental de recorte (livro + posição + data + texto) para dedupe garantido de My Clippings.
 */
export function computeIncrementalClippingHash({
  bookTitle = '',
  location = '',
  addedAt = '',
  text = '',
  note = '',
} = {}) {
  const payload = [
    normalizeMatchName(bookTitle),
    String(location || '').replace(/\s+/g, '').toLowerCase(),
    String(addedAt || '').trim().toLowerCase(),
    normalizeMatchName(text || note),
  ].join('|');
  return `kci_${fnv1aHex(payload)}${fnv1aHex(payload.split('').reverse().join(''))}`;
}

/**
 * Lê `documents/My Clippings.txt` em modo SOMENTE LEITURA (nunca grava no arquivo)
 * e entrega ao importador existente (`kindleClippings.js`) com dedupe incremental.
 */
export async function readKindleClippingsFromFolder(
  kindleHandle,
  { existingHashes = [], existingHighlights = [] } = {}
) {
  const struct = await inspectKindleFolderStructure(kindleHandle);
  if (!struct.valid || !struct.documentsHandle) {
    return { ok: false, error: struct.warning || 'Pasta do Kindle indisponível.' };
  }

  let rawText = '';
  try {
    const fileHandle = await struct.documentsHandle.getFileHandle('My Clippings.txt', {
      create: false,
    });
    const file = await fileHandle.getFile();
    rawText = await file.text();
  } catch (err) {
    if (err?.name === 'NotFoundError') {
      return {
        ok: false,
        notFound: true,
        error: 'Arquivo "My Clippings.txt" não encontrado dentro de documents.',
      };
    }
    return { ok: false, error: translateDeviceWriteError(err) };
  }

  const clippingsMod = await import('../services/kindleClippings.js');
  const parsed = clippingsMod.parseKindleClippings(rawText);

  // Dedupe incremental por hash (livro + posição + data + texto) além do hash canônico do importador
  const seen = new Set(Array.isArray(existingHashes) ? existingHashes : []);
  for (const h of Array.isArray(existingHighlights) ? existingHighlights : []) {
    if (h?.clippingHash) seen.add(h.clippingHash);
    if (h?.incrementalHash) seen.add(h.incrementalHash);
  }

  const allIncoming = [];
  const newItems = [];
  let duplicatesSkipped = 0;

  for (const bookGroup of parsed.books || []) {
    const groupEntries = Array.isArray(bookGroup.entries) ? bookGroup.entries : [];
    for (const item of groupEntries) {
      const incHash = computeIncrementalClippingHash({
        bookTitle: bookGroup.title,
        location: item.location,
        addedAt: item.createdAt || '',
        text: item.text,
        note: item.note,
      });
      const enriched = {
        ...item,
        bookTitle: bookGroup.title,
        bookAuthor: bookGroup.author,
        incrementalHash: incHash,
      };
      allIncoming.push(enriched);

      if (seen.has(item.clippingHash) || seen.has(incHash)) {
        duplicatesSkipped += 1;
      } else {
        seen.add(item.clippingHash);
        seen.add(incHash);
        newItems.push(enriched);
      }
    }
  }

  const merged = clippingsMod.mergeKindleClippingsIdempotent(existingHighlights, newItems);

  return {
    ok: true,
    books: parsed.books || [],
    totalParsed: allIncoming.length,
    importedCount: newItems.length,
    duplicatesSkipped,
    newItems,
    mergedHighlights: merged.merged || [],
  };
}

// =============================================================================
// Xteink: cópia EPUB para Cartão SD (otimizador + FAT32 + proteção firmware) e Wi-Fi
// =============================================================================

export async function copyEpubToXteinkFolder(
  xteinkRootHandle,
  epubBlob,
  filename = 'livro.epub',
  {
    asciiSimple = true,
    subfolder = '',
    collisionPolicy = 'rename',
    optimizeEpubFn = null,
  } = {}
) {
  const ext = extractExt(filename);
  if (ext !== 'epub') {
    return {
      ok: false,
      error: 'O Xteink aceita apenas arquivos EPUB.',
    };
  }

  if (!xteinkRootHandle || typeof xteinkRootHandle.getFileHandle !== 'function') {
    return { ok: false, error: 'Pasta do cartão SD do Xteink indisponível.' };
  }

  // Resolve subpasta opcional protegendo pastas de firmware
  let destDir = xteinkRootHandle;
  const cleanSub = String(subfolder || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..');

  for (const seg of cleanSub) {
    if (FIRMWARE_PROTECTED_DIRS.has(seg.toLowerCase()) || seg.toLowerCase().endsWith('.sdr')) {
      return {
        ok: false,
        error: `A subpasta "${seg}" é reservada pelo firmware do leitor e não pode ser alterada.`,
      };
    }
    try {
      destDir = await destDir.getDirectoryHandle(seg, { create: true });
    } catch (err) {
      return { ok: false, error: translateDeviceWriteError(err) };
    }
  }

  const originalBytes = Number(epubBlob?.size ?? epubBlob?.byteLength ?? 0);
  let blobToWrite = epubBlob;
  let optimized = false;
  let warning = '';

  // Passa pelo otimizador Xteink existente (mostra tamanho antes/depois; fallback original com aviso)
  try {
    const runOptimizer =
      typeof optimizeEpubFn === 'function'
        ? optimizeEpubFn
        : async (blob, name) => {
            const mod = await import('../services/xteinkOptimizer.js');
            return mod.optimizeEpubForXteink(blob, { fileName: name, deviceProfile: 'xteink' });
          };
    const optRes = await runOptimizer(epubBlob, filename);
    const outBlob =
      optRes?.blob ||
      (optRes?.bytes ? new Blob([optRes.bytes], { type: 'application/epub+zip' }) : null);
    if (outBlob && outBlob.size > 0) {
      blobToWrite = outBlob;
      optimized = true;
    } else {
      warning = 'Otimizador Xteink indisponível para este arquivo; copiado o EPUB original.';
    }
  } catch {
    warning = 'Otimizador Xteink indisponível; copiado o EPUB original sem alterações.';
  }

  const safeFat32Name = buildFat32SafeFilename(filename, {
    asciiSimple,
    forceExtension: '.epub',
    maxLength: XTEINK_FAT32_MAX_FILENAME,
  });

  const copyRes = await copyFileSafelyToDirectory(destDir, blobToWrite, safeFat32Name, {
    collisionPolicy,
  });

  return {
    ...copyRes,
    originalBytes,
    finalBytes: Number(blobToWrite?.size ?? originalBytes),
    optimized,
    warning,
  };
}

/**
 * Valida host do Xteink por Wi-Fi (IPv4 ou nome `.local`) e abre `http://<host>` em NOVA ABA no clique.
 * NUNCA faz fetch/POST para o aparelho (conteúdo misto HTTPS->HTTP bloqueado pelo navegador).
 */
export function validateXteinkHost(raw = '') {
  const clean = normalizeXteinkWifiHost(raw);
  return {
    ok: Boolean(clean),
    host: clean,
    pageUrl: clean ? `http://${clean}` : '',
    error: clean ? '' : 'Informe um IPv4 local (ex.: 192.168.1.50) ou endereço .local (ex.: xteink.local).',
  };
}

export function openXteinkWifiPage(
  rawHost = '',
  openFn = typeof window !== 'undefined' ? window.open.bind(window) : null
) {
  const check = validateXteinkHost(rawHost);
  if (!check.ok || typeof openFn !== 'function') {
    return { ok: false, error: check.error || 'Não foi possível abrir a página do aparelho.' };
  }
  try {
    openFn(check.pageUrl, '_blank', 'noopener,noreferrer');
    return { ok: true, url: check.pageUrl };
  } catch {
    return { ok: false, error: 'O navegador bloqueou a abertura da nova aba.' };
  }
}
