/**
 * Lógica Pura e Orquestração da Folha "Enviar para o Leitor" (OmniPrism Parte 6).
 *
 * 100% testável em Node (sem React/DOM):
 * - Fluxo de 3 passos (Conferir -> Destino -> Enviar)
 * - Disponibilidade de destinos por aparelho/navegador com explicação de 1 linha
 * - Persistência do último destino por aparelho
 * - Detecção de duplicata por SHA-256 (com fallback gracioso se crypto.subtle faltar)
 * - Histórico `sendHistory` (limite de 20, falha nunca entra como ok) e resumo para Ficha da Obra
 * - Fila sequencial de lote (concorrência 1, isolamento de erro, botão Parar, limite 25 e-mails + pausa 1,2s,
 *   ignora DRM e livros sem arquivo com motivo explícito)
 * - Empacotador `.zip` organizado com divisão automática em partes quando soma > 200 MB
 */

import {
  MAX_BOOK_SEND_HISTORY,
  normalizeBookMetadataOverrides,
  normalizeBookSendHistory,
} from '../services/bookStorage.js';
import { formatShareCardDatePtBr } from '../services/shareCardModel.js';
import {
  isValidKindleEmailAddress,
  normalizeKindleEmailAddress,
} from './kindleDelivery.js';
import { normalizeXteinkWifiHost } from './einkDevicesMeta.js';
import {
  DEVICE_FOLDER_STATES,
  UNSUPPORTED_BROWSER_MESSAGE,
  validateKindleUsbFormat,
} from './deviceFolders.js';

export const SENDER_STEPS = Object.freeze({
  REVIEW: 1,
  DESTINATION: 2,
  SEND: 3,
});

export const SENDER_DESTINATIONS = Object.freeze({
  EMAIL: 'email',
  USB_KINDLE: 'usb-kindle',
  USB_XTEINK: 'usb-xteink',
  WIFI_XTEINK: 'wifi-xteink',
  SHARE: 'share',
  ZIP: 'zip',
});

export const BATCH_EMAIL_MAX_BOOKS = 25;
export const BATCH_EMAIL_DELAY_MS = 1200;
export const BATCH_ZIP_MAX_PART_BYTES = 200 * 1024 * 1024; // 200 MB

const LAST_DEST_STORAGE_PREFIX = 'omniprism_last_reader_dest_v1:';
const VALID_DEST_IDS = new Set(Object.values(SENDER_DESTINATIONS));

export function getDeviceKeyForDestinationMemory(userAgent = '') {
  const ua = String(userAgent || (typeof navigator !== 'undefined' ? navigator.userAgent : '')).toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'desktop';
}

export function loadLastSenderDestination(
  deviceKey = getDeviceKeyForDestinationMemory(),
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!storage || typeof storage.getItem !== 'function') return '';
  try {
    const val = String(storage.getItem(`${LAST_DEST_STORAGE_PREFIX}${deviceKey}`) || '').trim();
    return VALID_DEST_IDS.has(val) ? val : '';
  } catch {
    return '';
  }
}

export function saveLastSenderDestination(
  destinationId,
  deviceKey = getDeviceKeyForDestinationMemory(),
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!VALID_DEST_IDS.has(destinationId)) return false;
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(`${LAST_DEST_STORAGE_PREFIX}${deviceKey}`, destinationId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve metadados iniciais do Passo 1 combinando livro + `metadataOverrides` (tolerante à ausência).
 */
export function resolveEditableBookMetadata(book = {}) {
  const ov = normalizeBookMetadataOverrides(book?.metadataOverrides) || {};
  return {
    title: ov.title || String(book?.title || '').trim(),
    author: ov.author || (Array.isArray(ov.authors) ? ov.authors.join('; ') : '') || String(book?.author || '').trim(),
    series: ov.series || '',
    seriesIndex: ov.seriesIndex !== undefined && ov.seriesIndex !== null ? String(ov.seriesIndex) : '',
    language: ov.language || String(book?.language || 'pt-BR').trim() || 'pt-BR',
    description: ov.description || '',
    coverDataUrl: ov.coverDataUrl || String(book?.coverDataUrl || ''),
  };
}

/**
 * Monta patch não-destrutivo de `metadataOverrides` (NUNCA altera o blob original).
 */
export function buildNonDestructiveOverridesPatch(draft = {}, nowIso = new Date().toISOString()) {
  const normalized = normalizeBookMetadataOverrides({
    title: draft.title,
    author: draft.author,
    series: draft.series,
    seriesIndex: draft.seriesIndex,
    language: draft.language,
    description: draft.description,
    coverDataUrl: draft.coverDataUrl,
    updatedAt: nowIso,
  });
  return {
    metadataOverrides: normalized,
  };
}

/**
 * Calcula destinos disponíveis no Passo 2, com explicação honesta de 1 linha quando indisponível.
 */
export function buildDestinationAvailability({
  format = 'epub',
  isBatch = false,
  batchCount = 1,
  kindleEmail = '',
  xteinkHost = '',
  hasDirectoryPicker = false,
  kindleFolderState = DEVICE_FOLDER_STATES.NEVER_CHOSEN,
  xteinkFolderState = DEVICE_FOLDER_STATES.NEVER_CHOSEN,
  isOnline = true,
  canWebShare = false,
} = {}) {
  const cleanFmt = String(format || 'epub').trim().toLowerCase();
  const hasValidEmail = isValidKindleEmailAddress(kindleEmail);
  const cleanHost = normalizeXteinkWifiHost(xteinkHost);
  const kindleUsbCheck = validateKindleUsbFormat(`livro.${cleanFmt}`);

  const options = [];

  // 1. Kindle por e-mail
  let emailAvailable = true;
  let emailReason = '';
  if (!hasValidEmail) {
    emailAvailable = false;
    emailReason = 'Cadastre seu e-mail @kindle.com em Perfil → Dispositivos E-ink.';
  } else if (isBatch && batchCount > BATCH_EMAIL_MAX_BOOKS) {
    emailAvailable = false;
    emailReason = `Envio por e-mail aceita no máximo ${BATCH_EMAIL_MAX_BOOKS} livros por lote (selecionados: ${batchCount}).`;
  } else if (!isOnline) {
    emailAvailable = true; // Vai direto ao fallback offline!
    emailReason = 'Sem conexão agora: abrirá o fallback para baixar e enviar depois.';
  }

  options.push({
    id: SENDER_DESTINATIONS.EMAIL,
    label: 'Kindle por e-mail',
    detail: hasValidEmail
      ? isOnline
        ? 'Envia o EPUB preparado direto para o seu Kindle.'
        : emailReason
      : emailReason,
    available: emailAvailable,
    unavailableReason: emailAvailable ? '' : emailReason,
    offlineFallback: !isOnline,
  });

  // 2. Kindle por USB (pasta local)
  let usbKindleAvail = hasDirectoryPicker && kindleUsbCheck.ok;
  let usbKindleReason = '';
  if (!hasDirectoryPicker) {
    usbKindleAvail = false;
    usbKindleReason = UNSUPPORTED_BROWSER_MESSAGE;
  } else if (!kindleUsbCheck.ok) {
    usbKindleAvail = false;
    usbKindleReason = kindleUsbCheck.reason;
  }
  options.push({
    id: SENDER_DESTINATIONS.USB_KINDLE,
    label: 'Kindle por cabo USB',
    detail: usbKindleAvail
      ? kindleFolderState === DEVICE_FOLDER_STATES.READY
        ? 'Pasta documents do Kindle pronta para cópia.'
        : 'Escolha ou reconecte a pasta do Kindle no PC.'
      : usbKindleReason,
    available: usbKindleAvail,
    unavailableReason: usbKindleAvail ? '' : usbKindleReason,
  });

  // 3. Xteink por cartão SD (pasta local)
  let usbXteinkAvail = hasDirectoryPicker && cleanFmt === 'epub';
  let usbXteinkReason = '';
  if (!hasDirectoryPicker) {
    usbXteinkAvail = false;
    usbXteinkReason = UNSUPPORTED_BROWSER_MESSAGE;
  } else if (cleanFmt !== 'epub') {
    usbXteinkAvail = false;
    usbXteinkReason = 'O Xteink aceita apenas arquivos EPUB.';
  }
  options.push({
    id: SENDER_DESTINATIONS.USB_XTEINK,
    label: 'Xteink por cartão SD',
    detail: usbXteinkAvail
      ? xteinkFolderState === DEVICE_FOLDER_STATES.READY
        ? 'Cartão SD conectado — otimiza e grava com nome FAT32 seguro.'
        : 'Escolha ou reconecte a pasta do cartão SD no PC.'
      : usbXteinkReason,
    available: usbXteinkAvail,
    unavailableReason: usbXteinkAvail ? '' : usbXteinkReason,
  });

  // 4. Xteink por Wi-Fi (navegação em nova aba + download otimizado)
  let wifiXteinkAvail = cleanFmt === 'epub';
  let wifiXteinkReason = '';
  if (cleanFmt !== 'epub') {
    wifiXteinkAvail = false;
    wifiXteinkReason = 'O Xteink aceita apenas arquivos EPUB.';
  } else if (!cleanHost) {
    wifiXteinkAvail = false;
    wifiXteinkReason = 'Configure o IP ou nome .local do Xteink em Perfil → Dispositivos E-ink.';
  }
  options.push({
    id: SENDER_DESTINATIONS.WIFI_XTEINK,
    label: 'Xteink por Wi-Fi',
    detail: wifiXteinkAvail
      ? `Baixa o EPUB otimizado e abre http://${cleanHost} em nova aba.`
      : wifiXteinkReason,
    available: wifiXteinkAvail,
    unavailableReason: wifiXteinkAvail ? '' : wifiXteinkReason,
  });

  // 5. Compartilhar / Baixar (sempre disponível!)
  options.push({
    id: SENDER_DESTINATIONS.SHARE,
    label: canWebShare ? 'Compartilhar ou Baixar' : 'Baixar EPUB preparado',
    detail: canWebShare
      ? 'Usa o menu nativo do aparelho (ex.: app Kindle) ou baixa o arquivo.'
      : 'Salva o EPUB padronizado no aparelho para envio manual.',
    available: true,
    unavailableReason: '',
  });

  // 6. Em lote: opção .zip organizado (divide se > 200 MB)
  if (isBatch) {
    options.push({
      id: SENDER_DESTINATIONS.ZIP,
      label: 'Baixar pacote .zip organizado',
      detail: 'Agrupa todos os livros preparados com nomes limpos (divide em partes se passar de 200 MB).',
      available: true,
      unavailableReason: '',
    });
  }

  return options;
}

/**
 * Calcula SHA-256 hex de Uint8Array/Blob. Se `crypto.subtle` não existir, retorna `""` sem lançar erro.
 */
export async function computePreparedEpubSha256(
  bytesOrBlob,
  { subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : null } = {}
) {
  if (!bytesOrBlob || !subtle || typeof subtle.digest !== 'function') {
    return '';
  }
  try {
    let bytes;
    if (bytesOrBlob instanceof Uint8Array) {
      bytes = bytesOrBlob;
    } else if (bytesOrBlob instanceof ArrayBuffer) {
      bytes = new Uint8Array(bytesOrBlob);
    } else if (typeof bytesOrBlob.arrayBuffer === 'function') {
      bytes = new Uint8Array(await bytesOrBlob.arrayBuffer());
    } else {
      return '';
    }
    const digest = await subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

/**
 * Procura envio anterior idêntico no `sendHistory` pelo SHA-256 do EPUB preparado.
 */
export function findDuplicateSendInHistory(sendHistory = [], sha256 = '') {
  const cleanHash = String(sha256 || '').trim().toLowerCase();
  if (!cleanHash) return null;
  const list = normalizeBookSendHistory(sendHistory);
  const match = list.find((entry) => entry.ok === true && entry.sha256 === cleanHash);
  if (!match) return null;
  const dateLabel = formatShareCardDatePtBr(match.at) || match.at.slice(0, 10);
  return {
    entry: match,
    dateLabel,
    message: `Este livro já foi enviado em ${dateLabel}`,
  };
}

/**
 * Acrescenta uma entrada de envio ao histórico (máx. 20 entradas).
 * Falhas (`ok !== true`) NUNCA são gravadas como sucesso!
 */
export function appendBookSendHistory(existingHistory = [], incoming = {}) {
  const current = normalizeBookSendHistory(existingHistory);
  if (!incoming || incoming.ok !== true) {
    return current;
  }
  const next = normalizeBookSendHistory([incoming, ...current]);
  return next.slice(0, MAX_BOOK_SEND_HISTORY);
}

const VIA_READER_LABELS = Object.freeze({
  email: 'Kindle',
  'usb-kindle': 'Kindle',
  'usb-xteink': 'Xteink',
  share: 'leitor',
  download: 'arquivo local',
});

/**
 * Formata resumo curto somente leitura para a Ficha da Obra ("Enviado ao Kindle em DD/MM/AAAA").
 * Tolerante à ausência de campos em livros antigos (retorna `""`).
 */
export function formatBookLastSentSummary(book = null) {
  if (!book || typeof book !== 'object') return '';
  const history = normalizeBookSendHistory(book.sendHistory);
  const latest = history[0] || null;
  const rawDate = latest?.at || book.lastSentToKindleAt || '';
  if (!rawDate) return '';
  const dateStr = formatShareCardDatePtBr(rawDate);
  if (!dateStr) return '';
  const via = latest?.via || book.lastSentVia || 'email';
  const target = VIA_READER_LABELS[via] || 'leitor';
  return `Enviado ao ${target} em ${dateStr}`;
}

export function shouldConfirmCloseWhileSending(state = 'idle', batchRunning = false) {
  return Boolean(batchRunning || state === 'preparing' || state === 'sending');
}

/**
 * Valida e normaliza e-mail Kindle sem jamais registrar o valor em log.
 */
export function validateDeviceKindleEmail(raw = '') {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: true, email: '', error: '' };
  const normalized = normalizeKindleEmailAddress(trimmed);
  if (!normalized) {
    return {
      ok: false,
      email: '',
      error: 'Informe um endereço válido terminado em @kindle.com.',
    };
  }
  return { ok: true, email: normalized, error: '' };
}

/**
 * LOTE SEQUENCIAL (concorrência estrita = 1):
 * - Ignora itens com DRM ou sem arquivo vinculado com motivo explícito
 * - Erro em um item NÃO interrompe os demais
 * - Botão "Parar" (`shouldStop()`) interrompe com segurança entre itens
 * - E-mail: máx. 25 livros e pausa de 1,2 s entre envios
 */
export async function runSequentialSendBatch({
  books = [],
  destination = SENDER_DESTINATIONS.EMAIL,
  processItem,
  shouldStop = () => false,
  onItemUpdate = null,
  sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  emailDelayMs = BATCH_EMAIL_DELAY_MS,
  maxEmailBatch = BATCH_EMAIL_MAX_BOOKS,
} = {}) {
  const list = Array.isArray(books) ? books : [];

  if (destination === SENDER_DESTINATIONS.EMAIL && list.length > maxEmailBatch) {
    return {
      ok: false,
      blockedByLimit: true,
      error: `O envio em lote por e-mail permite no máximo ${maxEmailBatch} livros por vez.`,
      items: [],
      summary: { sent: 0, failed: 0, skipped: 0, stopped: false },
    };
  }

  const itemStates = list.map((b, idx) => ({
    id: b?.id || `item-${idx}`,
    title: b?.title || 'Sem título',
    status: 'pending',
    reason: '',
  }));

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let stopped = false;
  let emailSentSoFar = 0;

  for (let i = 0; i < list.length; i += 1) {
    if (shouldStop()) {
      stopped = true;
      break;
    }

    const book = list[i];
    const row = itemStates[i];

    // Ignora itens com DRM
    if (book?.drmStatus === 'drm') {
      row.status = 'skipped';
      row.reason = 'Ignorado: livro protegido por DRM.';
      skipped += 1;
      onItemUpdate?.([...itemStates], i);
      continue;
    }

    // Ignora itens sem arquivo vinculado
    const hasFile = Boolean(book?.blob || book?.hasLocalFile);
    if (!hasFile) {
      row.status = 'skipped';
      row.reason = 'Ignorado: nenhum arquivo vinculado neste aparelho.';
      skipped += 1;
      onItemUpdate?.([...itemStates], i);
      continue;
    }

    // Pausa de 1,2 s entre envios por e-mail (antes do 2º envio em diante)
    if (destination === SENDER_DESTINATIONS.EMAIL && emailSentSoFar > 0 && emailDelayMs > 0) {
      await sleepFn(emailDelayMs);
      if (shouldStop()) {
        stopped = true;
        break;
      }
    }

    row.status = 'sending';
    onItemUpdate?.([...itemStates], i);

    try {
      const res = await processItem(book, i);
      if (res && res.ok) {
        row.status = 'sent';
        row.reason = res.filename || '';
        sent += 1;
        if (destination === SENDER_DESTINATIONS.EMAIL) {
          emailSentSoFar += 1;
        }
      } else if (res && res.skipped) {
        row.status = 'skipped';
        row.reason = res.reason || 'Ignorado.';
        skipped += 1;
      } else {
        row.status = 'failed';
        row.reason = res?.error || res?.message || 'Falha ao enviar este livro.';
        failed += 1;
      }
    } catch (err) {
      row.status = 'failed';
      row.reason = err?.message || 'Erro inesperado ao processar livro.';
      failed += 1;
    }

    onItemUpdate?.([...itemStates], i);
  }

  return {
    ok: failed === 0 && !stopped,
    blockedByLimit: false,
    items: itemStates,
    summary: { sent, failed, skipped, stopped },
  };
}

/**
 * Planeja divisão em partes de pacote `.zip` quando a soma ultrapassa 200 MB.
 */
export function partitionFilesForZipParts(
  entries = [],
  maxPartBytes = BATCH_ZIP_MAX_PART_BYTES
) {
  const limit = Math.max(1, Number(maxPartBytes) || BATCH_ZIP_MAX_PART_BYTES);
  const parts = [];
  let current = [];
  let currentBytes = 0;

  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry) continue;
    const size = Math.max(0, Number(entry.size ?? entry.bytes?.byteLength ?? entry.blob?.size ?? 0));
    if (current.length > 0 && currentBytes + size > limit) {
      parts.push({ entries: current, totalBytes: currentBytes });
      current = [];
      currentBytes = 0;
    }
    current.push(entry);
    currentBytes += size;
  }

  if (current.length > 0) {
    parts.push({ entries: current, totalBytes: currentBytes });
  }

  return parts;
}

/**
 * Gera um ou mais arquivos `.zip` organizados (divididos quando > 200 MB), reportando progresso.
 */
export async function buildOrganizedZipParts(
  entries = [],
  {
    baseName = 'omniprism-livros',
    maxPartBytes = BATCH_ZIP_MAX_PART_BYTES,
    onProgress = null,
  } = {}
) {
  const partitions = partitionFilesForZipParts(entries, maxPartBytes);
  if (partitions.length === 0) return [];

  const mod = await import('jszip');
  const JSZip = mod.default || mod;
  const outputs = [];

  for (let pIdx = 0; pIdx < partitions.length; pIdx += 1) {
    const part = partitions[pIdx];
    const zip = new JSZip();
    const usedNames = new Set();

    for (const item of part.entries) {
      let name = String(item.filename || 'livro.epub').trim() || 'livro.epub';
      let counter = 2;
      while (usedNames.has(name.toLowerCase())) {
        const dot = name.lastIndexOf('.');
        const ext = dot > 0 ? name.slice(dot) : '';
        const stem = dot > 0 ? name.slice(0, dot) : name;
        name = `${stem} (${counter})${ext}`;
        counter += 1;
      }
      usedNames.add(name.toLowerCase());
      const data = item.bytes || item.blob;
      if (data) {
        zip.file(name, data, { compression: 'DEFLATE' });
      }
    }

    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const blob =
      typeof Blob !== 'undefined' ? new Blob([bytes], { type: 'application/zip' }) : null;
    const partSuffix = partitions.length > 1 ? `-parte-${pIdx + 1}-de-${partitions.length}` : '';
    const filename = `${baseName}${partSuffix}.zip`;

    outputs.push({
      partIndex: pIdx + 1,
      totalParts: partitions.length,
      filename,
      bytes,
      blob,
      itemCount: part.entries.length,
    });

    onProgress?.({
      partIndex: pIdx + 1,
      totalParts: partitions.length,
      percent: Math.round(((pIdx + 1) / partitions.length) * 100),
    });
  }

  return outputs;
}
