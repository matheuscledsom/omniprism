/**
 * Inspecao pre-voo de EPUB (deteccao de DRM vs ofuscacao de fonte, zip bomb,
 * path traversal, encoding e integridade estrutural) — OmniPrism v2.8.0 Fase 6 Bloco 2.
 *
 * Carregado EXCLUSIVAMENTE via `import()` dinamico (fora do bundle inicial e do precache Workbox).
 * Nunca tenta remover, contornar ou quebrar DRM.
 */

import { cleanFileTitle, detectFileExtension, parseOpfMetadata, resolveSafeZipPath } from './bookImporter.js';

export const EPUB_SECURITY_LIMITS = Object.freeze({
  maxEntries: 5000,
  maxUncompressedBytes: 250 * 1024 * 1024, // 250 MB
  maxCompressionRatio: 120,
  minCompressedBytesForRatioCheck: 64 * 1024, // 64 KB
  maxSingleEntryBytes: 32 * 1024 * 1024, // 32 MB
});

export const KINDLE_UNSUPPORTED_EXTENSIONS = Object.freeze([
  'azw',
  'azw3',
  'kfx',
  'mobi',
  'prc',
]);

export const FONT_OBFUSCATION_ALGORITHMS = Object.freeze({
  idpf: 'http://www.idpf.org/2008/embedding',
  adobe: 'http://ns.adobe.com/pdf/enc#RC',
});

const FONT_EXT_RE = /\.(?:ttf|otf|woff2?|eot|pfb|pfa)$/i;
const CONTENT_EXT_RE = /\.(?:x?html?|xml|css|svg|jpe?g|png|gif|webp|avif|bmp|smil)$/i;

let cachedJsZip = null;

async function loadJsZip() {
  if (!cachedJsZip) {
    const mod = await import('jszip');
    cachedJsZip = mod.default || mod;
  }
  return cachedJsZip;
}

export function isKindleUnsupportedExtension(fileName = '') {
  const ext = detectFileExtension(fileName);
  return KINDLE_UNSUPPORTED_EXTENSIONS.includes(ext);
}

function hasMobiPalmMagic(bytes) {
  if (!bytes || bytes.length < 68) return false;
  // Offset 60..67 em arquivos MOBI/AZW: "BOOKMOBI" ou "TEXtREAd"
  const tag = String.fromCharCode(
    bytes[60],
    bytes[61],
    bytes[62],
    bytes[63],
    bytes[64],
    bytes[65],
    bytes[66],
    bytes[67]
  );
  return tag === 'BOOKMOBI' || tag === 'TEXtREAd';
}

function hasKfxMagic(bytes) {
  if (!bytes || bytes.length < 4) return false;
  // KFX container header: 0xEA 0x44 0x52 0x4D ("êDRM") ou "CONT"
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  return tag === 'CONT' || (bytes[0] === 0xea && tag.slice(1) === 'DRM');
}

function hasZipMagic(bytes) {
  return (
    bytes &&
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  );
}

export function normalizeZipLookupKey(raw = '') {
  const withoutFrag = String(raw || '').split('#')[0].split('?')[0].replace(/\\/g, '/').trim();
  let decoded = withoutFrag;
  try {
    decoded = decodeURIComponent(withoutFrag);
  } catch {
    decoded = withoutFrag;
  }
  return decoded.replace(/^\/+/, '').normalize('NFC').toLowerCase();
}

/**
 * Busca uma entrada no ZIP tolerando percent-encoding, case-insensitive e Unicode NFC/NFD,
 * bloqueando path traversal (`..`).
 */
export function findZipEntryRobust(zip, targetPath = '') {
  if (!zip || !targetPath) return null;
  const raw = String(targetPath || '').split('#')[0].split('?')[0].trim();
  if (!raw) return null;

  const safePath = resolveSafeZipPath('', raw);
  if (!safePath) return null;

  const direct = zip.file(safePath);
  if (direct) return direct;

  const targetKey = normalizeZipLookupKey(safePath);
  const targetNfd = safePath.normalize('NFD').toLowerCase();

  for (const [entryPath, entryObj] of Object.entries(zip.files || {})) {
    if (!entryObj || entryObj.dir) continue;
    const normNfc = normalizeZipLookupKey(entryPath);
    if (normNfc === targetKey) return entryObj;
    if (entryPath.replace(/^\/+/, '').normalize('NFD').toLowerCase() === targetNfd) {
      return entryObj;
    }
  }
  return null;
}

/**
 * Decodifica bytes XML/XHTML respeitando BOM e encoding declarado (UTF-8, UTF-16, ISO-8859-1).
 */
export function decodeBytesWithDeclaredEncoding(rawBytes) {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes || 0);
  if (bytes.length === 0) return '';

  // BOM UTF-16LE / UTF-16BE / UTF-8
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    } catch {
      // fallback abaixo
    }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    } catch {
      // fallback abaixo
    }
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }

  // Inspeciona prologo ASCII (primeiros 512 bytes) para descobrir encoding declarado
  const probeLen = Math.min(bytes.length, 512);
  let asciiProbe = '';
  for (let i = 0; i < probeLen; i += 1) {
    asciiProbe += String.fromCharCode(bytes[i]);
  }
  const xmlEncMatch = asciiProbe.match(/<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i);
  const metaCharsetMatch = asciiProbe.match(
    /<meta[^>]*\bcharset\s*=\s*["']?\s*([a-z0-9._-]+)/i
  );
  const declared = String(xmlEncMatch?.[1] || metaCharsetMatch?.[1] || '')
    .trim()
    .toLowerCase();

  if (declared && declared !== 'utf-8' && declared !== 'utf8') {
    const mapped =
      declared === 'latin1' || declared === 'iso-8859-1' || declared === 'iso_8859-1'
        ? 'iso-8859-1'
        : declared === 'windows-1252' || declared === 'cp1252'
          ? 'windows-1252'
          : declared.startsWith('utf-16')
            ? declared
            : null;
    if (mapped) {
      try {
        return new TextDecoder(mapped).decode(bytes);
      } catch {
        // fallback para UTF-8 abaixo
      }
    }
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * Valida limites de seguranca do ZIP (protecao contra zip bomb e path traversal em entradas).
 */
export function validateZipSafety(zip, limitsOverride = null) {
  const limits = { ...EPUB_SECURITY_LIMITS, ...(limitsOverride || {}) };
  const entries = Object.values(zip?.files || {});
  const fileEntries = entries.filter((e) => e && !e.dir);

  const reasons = [];
  const warnings = [];
  let totalUncompressed = 0;
  let totalCompressed = 0;
  let traversalEntries = 0;

  if (fileEntries.length > limits.maxEntries) {
    reasons.push(
      `Pacote rejeitado por segurança: excesso de arquivos internos (${fileEntries.length} > ${limits.maxEntries}).`
    );
  }

  for (const entry of fileEntries) {
    const name = String(entry.name || '');
    const segments = name.replace(/\\/g, '/').split('/');
    if (segments.includes('..') || name.startsWith('/')) {
      traversalEntries += 1;
    }

    const uncompressed = Math.max(0, Number(entry._data?.uncompressedSize) || 0);
    const compressed = Math.max(0, Number(entry._data?.compressedSize) || 0);
    totalUncompressed += uncompressed;
    totalCompressed += compressed;

    if (uncompressed > limits.maxSingleEntryBytes) {
      reasons.push(
        `Pacote rejeitado por segurança: entrada "${name}" excede o limite de tamanho descompactado (${Math.round(uncompressed / (1024 * 1024))} MB).`
      );
      break;
    }

    if (
      uncompressed > limits.maxUncompressedBytes ||
      (uncompressed > 10 * 1024 * 1024 &&
        compressed > 0 &&
        uncompressed / compressed > limits.maxCompressionRatio)
    ) {
      reasons.push(
        'Pacote rejeitado por segurança: suspeita de zip bomb (razão ou volume de descompactação anormal).'
      );
      break;
    }
  }

  if (
    reasons.length === 0 &&
    totalUncompressed > limits.maxUncompressedBytes
  ) {
    reasons.push(
      `Pacote rejeitado por segurança: tamanho total descompactado (${Math.round(totalUncompressed / (1024 * 1024))} MB) acima do limite.`
    );
  }

  if (
    reasons.length === 0 &&
    totalCompressed >= limits.minCompressedBytesForRatioCheck &&
    totalUncompressed / totalCompressed > limits.maxCompressionRatio
  ) {
    reasons.push(
      'Pacote rejeitado por segurança: taxa de compressão anormal (proteção contra zip bomb).'
    );
  }

  if (traversalEntries > 0) {
    warnings.push(
      `${traversalEntries} entrada(s) com caminho relativo inseguro ("..") foram ignoradas.`
    );
  }

  return {
    ok: reasons.length === 0,
    reasons,
    warnings,
    stats: {
      entryCount: fileEntries.length,
      totalCompressed,
      totalUncompressed,
      traversalEntries,
    },
  };
}

function parseContainerRootfiles(containerXml = '') {
  const paths = [];
  const rootRe = /<(?:[a-z0-9_-]+:)?rootfile\b([^>]*)\/?>/gi;
  let m;
  while ((m = rootRe.exec(String(containerXml || ''))) !== null) {
    const attrs = m[1] || '';
    const pathMatch = attrs.match(/full-path\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const rawPath = pathMatch ? pathMatch[1] || pathMatch[2] : '';
    const safe = resolveSafeZipPath('', rawPath);
    if (safe) paths.push(safe);
  }
  return Array.from(new Set(paths));
}

function isFontObfuscationAlgorithm(alg = '') {
  const clean = String(alg || '').trim().toLowerCase();
  return (
    clean === FONT_OBFUSCATION_ALGORITHMS.idpf.toLowerCase() ||
    clean === FONT_OBFUSCATION_ALGORITHMS.adobe.toLowerCase()
  );
}

/**
 * Classifica as entradas de `META-INF/encryption.xml` separando ofuscacao de fonte
 * (IDPF/Adobe, que NAO e DRM) de criptografia real de conteudo (DRM).
 */
export function parseEncryptionXml(encryptionXml = '') {
  const xml = String(encryptionXml || '');
  const encryptedBlocks = [];
  const blockRe =
    /<(?:[a-z0-9_-]+:)?EncryptedData\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?EncryptedData>/gi;
  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    const block = m[1] || '';
    const algMatch = block.match(
      /<(?:[a-z0-9_-]+:)?EncryptionMethod\b[^>]*\bAlgorithm\s*=\s*(?:"([^"]+)"|'([^']+)')/i
    );
    const uriMatch = block.match(
      /<(?:[a-z0-9_-]+:)?CipherReference\b[^>]*\bURI\s*=\s*(?:"([^"]+)"|'([^']+)')/i
    );
    const keyInfoMatch = block.match(
      /<(?:[a-z0-9_-]+:)?RetrievalMethod\b[^>]*\bURI\s*=\s*(?:"([^"]+)"|'([^']+)')/i
    );
    const algorithm = String(algMatch?.[1] || algMatch?.[2] || '').trim();
    const uri = String(uriMatch?.[1] || uriMatch?.[2] || '').trim();
    const retrievalUri = String(keyInfoMatch?.[1] || keyInfoMatch?.[2] || '').trim();
    encryptedBlocks.push({ algorithm, uri, retrievalUri });
  }
  return encryptedBlocks;
}

function detectDrmTypeFromContext({
  hasLcp,
  hasFairPlay,
  rightsXml = '',
  encryptedEntries = [],
}) {
  if (hasLcp) return 'Readium LCP';
  if (hasFairPlay) return 'Apple FairPlay';

  const rightsLow = String(rightsXml || '').toLowerCase();
  if (rightsLow.includes('adept') || rightsLow.includes('ns.adobe.com/adept')) {
    return 'Adobe ADEPT';
  }
  if (rightsLow.includes('kobo') || rightsLow.includes('kdrm')) {
    return 'Kobo DRM';
  }
  if (rightsLow.includes('lcp') || rightsLow.includes('readium')) {
    return 'Readium LCP';
  }

  for (const item of encryptedEntries) {
    const ret = String(item.retrievalUri || '').toLowerCase();
    const alg = String(item.algorithm || '').toLowerCase();
    if (ret.includes('license.lcpl') || alg.includes('readium')) return 'Readium LCP';
    if (ret.includes('rights.xml') || alg.includes('adept')) return 'Adobe ADEPT';
    if (ret.includes('sinf') || alg.includes('fairplay')) return 'Apple FairPlay';
    if (ret.includes('kdrm') || alg.includes('kobo')) return 'Kobo DRM';
  }

  return 'EPUB DRM (conteúdo criptografado)';
}

/**
 * Desofusca fontes embutidas pelos algoritmos publicos IDPF/Adobe (NAO e DRM).
 */
export async function deobfuscateFontBytes(rawBytes, algorithm = '', uniqueIdentifier = '') {
  const bytes = rawBytes instanceof Uint8Array ? new Uint8Array(rawBytes) : new Uint8Array(rawBytes || 0);
  const cleanAlg = String(algorithm || '').trim().toLowerCase();
  const cleanId = String(uniqueIdentifier || '').replace(/\s+/g, '');
  if (!cleanId || bytes.length === 0) return bytes;

  if (cleanAlg === FONT_OBFUSCATION_ALGORITHMS.idpf.toLowerCase()) {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle?.digest) {
      const encoded = new TextEncoder().encode(cleanId);
      const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', encoded));
      const limit = Math.min(1040, bytes.length);
      for (let i = 0; i < limit; i += 1) {
        bytes[i] ^= digest[i % digest.length];
      }
    }
    return bytes;
  }

  if (cleanAlg === FONT_OBFUSCATION_ALGORITHMS.adobe.toLowerCase()) {
    const hex = cleanId.replace(/^urn:uuid:/i, '').replace(/[^0-9a-f]/gi, '');
    if (hex.length >= 32) {
      const key = new Uint8Array(16);
      for (let i = 0; i < 16; i += 1) {
        key[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
      }
      const limit = Math.min(1024, bytes.length);
      for (let i = 0; i < limit; i += 1) {
        bytes[i] ^= key[i % 16];
      }
    }
    return bytes;
  }

  return bytes;
}

export function buildDrmExplanationMessage(drmType = '') {
  const label = drmType ? ` (${drmType})` : '';
  return `Este EPUB é protegido por DRM${label}. O OmniPrism não abre arquivos protegidos. Abra no app da loja onde comprou ou use uma cópia sem DRM, se a loja oferecer.`;
}

export function formatEpubDiagnosticsReport(
  inspection = null,
  { book = null, engineId = '', errorMessage = '' } = {}
) {
  const lines = [
    'OmniPrism — Diagnóstico de EPUB (sem conteúdo do livro)',
    `Data: ${new Date().toISOString()}`,
  ];
  if (book?.title) lines.push(`Livro: ${book.title}`);
  if (book?.format) lines.push(`Formato: ${String(book.format).toUpperCase()}`);
  if (book?.size) lines.push(`Tamanho: ${book.size} bytes`);
  if (engineId) lines.push(`Motor ativo: ${engineId}`);
  if (errorMessage) lines.push(`Erro exibido: ${errorMessage}`);

  if (inspection) {
    lines.push(`Status: ${inspection.status || 'desconhecido'}`);
    if (inspection.drmType) lines.push(`Tipo de DRM: ${inspection.drmType}`);
    if (inspection.meta) {
      lines.push(
        `Metadados OPF: titulo=${Boolean(inspection.meta.title)} | autor=${Boolean(inspection.meta.author)} | spine=${inspection.meta.spineCount ?? 0} | manifest=${inspection.meta.manifestCount ?? 0}`
      );
    }
    if (Array.isArray(inspection.reasons) && inspection.reasons.length > 0) {
      lines.push(`Motivos: ${inspection.reasons.join(' ; ')}`);
    }
    if (Array.isArray(inspection.warnings) && inspection.warnings.length > 0) {
      lines.push(`Avisos: ${inspection.warnings.join(' ; ')}`);
    }
  }
  return lines.join('\n');
}

/**
 * Pre-voo puro e testavel de EPUB.
 * Devolve `{ status, drmType, reasons, warnings, meta, inspectedAt }`.
 */
export async function inspectEpub(fileOrBytes, options = {}) {
  const inspectedAt = new Date().toISOString();
  const fileName = String(
    options.fileName || (typeof fileOrBytes?.name === 'string' ? fileOrBytes.name : '') || 'livro.epub'
  );
  const fallbackTitle = cleanFileTitle(fileName);

  // 1. Rejeicao limpa de formatos Kindle fora do escopo
  if (isKindleUnsupportedExtension(fileName)) {
    const ext = detectFileExtension(fileName);
    return {
      status: 'unsupported',
      drmType: null,
      reasons: [
        `Formato Kindle (.${ext}) não é suportado. O OmniPrism lê arquivos .epub (sem DRM), .pdf e .cbz.`,
      ],
      warnings: [],
      meta: { title: fallbackTitle, author: '', language: '', spineCount: 0, manifestCount: 0 },
      inspectedAt,
    };
  }

  let bytes;
  try {
    if (fileOrBytes instanceof Uint8Array) {
      bytes = fileOrBytes;
    } else if (fileOrBytes instanceof ArrayBuffer) {
      bytes = new Uint8Array(fileOrBytes);
    } else if (fileOrBytes && typeof fileOrBytes.arrayBuffer === 'function') {
      bytes = new Uint8Array(await fileOrBytes.arrayBuffer());
    } else {
      return {
        status: 'corrupt',
        drmType: null,
        reasons: ['Conteúdo do arquivo EPUB ausente ou ilegível.'],
        warnings: [],
        meta: { title: fallbackTitle, author: '', language: '', spineCount: 0, manifestCount: 0 },
        inspectedAt,
      };
    }
  } catch {
    return {
      status: 'corrupt',
      drmType: null,
      reasons: ['Não foi possível ler os bytes do arquivo EPUB.'],
      warnings: [],
      meta: { title: fallbackTitle, author: '', language: '', spineCount: 0, manifestCount: 0 },
      inspectedAt,
    };
  }

  if (bytes.byteLength === 0) {
    return {
      status: 'corrupt',
      drmType: null,
      reasons: ['O arquivo EPUB está vazio.'],
      warnings: [],
      meta: { title: fallbackTitle, author: '', language: '', spineCount: 0, manifestCount: 0 },
      inspectedAt,
    };
  }

  if (hasMobiPalmMagic(bytes) || hasKfxMagic(bytes)) {
    return {
      status: 'unsupported',
      drmType: null,
      reasons: [
        'Formato proprietário Kindle (MOBI/AZW/KFX) detectado. O OmniPrism suporta apenas .epub sem DRM, .pdf e .cbz.',
      ],
      warnings: [],
      meta: { title: fallbackTitle, author: '', language: '', spineCount: 0, manifestCount: 0 },
      inspectedAt,
    };
  }

  if (!hasZipMagic(bytes)) {
    return {
      status: 'corrupt',
      drmType: null,
      reasons: ['Arquivo EPUB inválido ou corrompido (assinatura ZIP ausente).'],
      warnings: [],
      meta: { title: fallbackTitle, author: '', language: '', spineCount: 0, manifestCount: 0 },
      inspectedAt,
    };
  }

  const JSZip = await loadJsZip();
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return {
      status: 'corrupt',
      drmType: null,
      reasons: ['Pacote ZIP do EPUB está corrompido ou truncado.'],
      warnings: [],
      meta: { title: fallbackTitle, author: '', language: '', spineCount: 0, manifestCount: 0 },
      inspectedAt,
    };
  }

  const warnings = [];
  const reasons = [];

  // 2. Seguranca contra zip bomb e path traversal
  const safety = validateZipSafety(zip, options.securityLimits);
  warnings.push(...safety.warnings);
  if (!safety.ok) {
    return {
      status: 'corrupt',
      drmType: null,
      reasons: safety.reasons,
      warnings,
      meta: { title: fallbackTitle, author: '', language: '', spineCount: 0, manifestCount: 0 },
      inspectedAt,
    };
  }

  // 3. Mimetype tolerante (ausente ou comprimido vira apenas aviso)
  const mimetypeEntry = findZipEntryRobust(zip, 'mimetype');
  if (!mimetypeEntry) {
    warnings.push('Entrada "mimetype" ausente no pacote (tolerado).');
  } else {
    try {
      const mt = decodeBytesWithDeclaredEncoding(await mimetypeEntry.async('uint8array')).trim();
      if (mt && mt !== 'application/epub+zip') {
        warnings.push(`Entrada "mimetype" incomum (${mt}), tolerada.`);
      }
    } catch {
      warnings.push('Não foi possível ler a entrada "mimetype" (tolerado).');
    }
  }

  // 4. Sinais de DRM e ofuscacao de fontes (META-INF)
  const lcpEntry = findZipEntryRobust(zip, 'META-INF/license.lcpl');
  const sinfEntry =
    findZipEntryRobust(zip, 'META-INF/sinf.xml') || findZipEntryRobust(zip, 'sinf.xml');
  const itunesEntry = findZipEntryRobust(zip, 'iTunesMetadata.plist');
  const rightsEntry = findZipEntryRobust(zip, 'META-INF/rights.xml');
  const encryptionEntry = findZipEntryRobust(zip, 'META-INF/encryption.xml');

  let hasFairPlay = Boolean(sinfEntry);
  if (!hasFairPlay && itunesEntry) {
    try {
      const plistText = decodeBytesWithDeclaredEncoding(await itunesEntry.async('uint8array'));
      if (/fairplay|<key>sinf<\/key>/i.test(plistText)) {
        hasFairPlay = true;
      }
    } catch {
      // Ignora erro de leitura do plist opcional
    }
  }

  let rightsXml = '';
  let hasRightsDrm = false;
  if (rightsEntry) {
    try {
      rightsXml = decodeBytesWithDeclaredEncoding(await rightsEntry.async('uint8array'));
      if (/adept|kdrm|kobo|<rights\b|<license\b|encryptedkey/i.test(rightsXml)) {
        hasRightsDrm = true;
      }
    } catch {
      hasRightsDrm = true;
    }
  }

  const encryptedBlocks = [];
  if (encryptionEntry) {
    try {
      const encXml = decodeBytesWithDeclaredEncoding(await encryptionEntry.async('uint8array'));
      encryptedBlocks.push(...parseEncryptionXml(encXml));
    } catch {
      warnings.push('Não foi possível analisar META-INF/encryption.xml.');
    }
  }

  // 5. container.xml e OPF (lidos mesmo quando ha DRM para preservar titulo/autor/capa)
  const containerEntry = findZipEntryRobust(zip, 'META-INF/container.xml');
  let opfPath = '';
  let opfXml = '';
  let opfMeta = null;

  if (containerEntry) {
    try {
      const containerXml = decodeBytesWithDeclaredEncoding(await containerEntry.async('uint8array'));
      const rootfiles = parseContainerRootfiles(containerXml);
      for (const candidatePath of rootfiles) {
        const candidateEntry = findZipEntryRobust(zip, candidatePath);
        if (candidateEntry) {
          opfPath = candidatePath;
          opfXml = decodeBytesWithDeclaredEncoding(await candidateEntry.async('uint8array'));
          break;
        }
      }
      if (opfXml) {
        opfMeta = parseOpfMetadata(opfXml, opfPath);
      }
    } catch {
      warnings.push('Falha ao ler container.xml ou OPF.');
    }
  }

  const meta = {
    title: opfMeta?.title || fallbackTitle,
    author: opfMeta?.author || '',
    language: opfMeta?.language || '',
    opfPath,
    coverZipPath: opfMeta?.coverZipPath || '',
    coverMediaType: opfMeta?.coverMediaType || '',
    manifestCount: opfMeta?.manifestCount || 0,
    spineCount: opfMeta?.spineCount || 0,
  };

  // Classifica cada bloco de encryption.xml pelo Algorithm e recurso alvo
  const obfuscatedFonts = [];
  const realEncryptedResources = [];

  for (const block of encryptedBlocks) {
    const uri = block.uri || '';
    const isFontAlg = isFontObfuscationAlgorithm(block.algorithm);
    const isFontPath = FONT_EXT_RE.test(uri);
    const isContentPath = CONTENT_EXT_RE.test(uri);

    if (isFontAlg && (isFontPath || !isContentPath)) {
      obfuscatedFonts.push({ uri, algorithm: block.algorithm });
    } else if (isFontAlg && isContentPath) {
      // Algoritmo de fonte aplicado incorretamente em conteudo -> trata como DRM real
      realEncryptedResources.push(block);
    } else {
      // Qualquer outro algoritmo (AES, ADEPT, LCP, FairPlay, Kobo) em recurso -> DRM real
      realEncryptedResources.push(block);
    }
  }

  const hasDrm = Boolean(
    lcpEntry || hasFairPlay || hasRightsDrm || realEncryptedResources.length > 0
  );

  if (hasDrm) {
    const drmType = detectDrmTypeFromContext({
      hasLcp: Boolean(lcpEntry),
      hasFairPlay,
      rightsXml,
      encryptedEntries: realEncryptedResources,
    });
    reasons.push(buildDrmExplanationMessage(drmType));
    if (realEncryptedResources.length > 0) {
      warnings.push(
        `${realEncryptedResources.length} recurso(s) de conteúdo criptografado(s) detectado(s) em META-INF/encryption.xml.`
      );
    }
    return {
      status: 'drm',
      drmType,
      reasons,
      warnings,
      meta,
      obfuscatedFonts,
      inspectedAt,
    };
  }

  // Sem DRM: agora valida integridade obrigatoria do container/OPF/spine
  if (!containerEntry) {
    reasons.push('META-INF/container.xml ausente no pacote EPUB.');
    return {
      status: 'corrupt',
      drmType: null,
      reasons,
      warnings,
      meta,
      inspectedAt,
    };
  }

  if (!opfPath || !opfXml) {
    reasons.push('Arquivo OPF referenciado em container.xml não foi encontrado ou está ilegível.');
    return {
      status: 'corrupt',
      drmType: null,
      reasons,
      warnings,
      meta,
      inspectedAt,
    };
  }

  if ((opfMeta?.spineCount || 0) === 0) {
    reasons.push('O spine do EPUB está vazio: nenhum capítulo legível encontrado.');
    return {
      status: 'corrupt',
      drmType: null,
      reasons,
      warnings,
      meta,
      inspectedAt,
    };
  }

  // Verifica consistencia basica de manifest/spine para registrar avisos sem reprovar livros recuperaveis
  if ((opfMeta?.manifestCount || 0) === 0) {
    reasons.push('Manifesto OPF vazio ou corrompido.');
    return {
      status: 'corrupt',
      drmType: null,
      reasons,
      warnings,
      meta,
      inspectedAt,
    };
  }

  if (obfuscatedFonts.length > 0) {
    warnings.push(
      `${obfuscatedFonts.length} fonte(s) embutida(s) com ofuscação padrão (IDPF/Adobe) — não é DRM.`
    );
    return {
      status: 'ok-font-obfuscation',
      drmType: null,
      reasons: [],
      warnings,
      meta,
      obfuscatedFonts,
      inspectedAt,
    };
  }

  return {
    status: 'ok',
    drmType: null,
    reasons: [],
    warnings,
    meta,
    obfuscatedFonts: [],
    inspectedAt,
  };
}
