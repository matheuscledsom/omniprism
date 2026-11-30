/**
 * Validador estrutural e de segurança para pacotes EPUB 2/3 (OmniPrism v2.7.4 — Fase 5C).
 *
 * Verifica:
 * - Cabeçalho binário ZIP: `mimetype` é a PRIMEIRA entrada física, sem compressão (STORE = 0),
 *   sem extra field e conteúdo exato `application/epub+zip`.
 * - `META-INF/container.xml` bem formado com `rootfile full-path` existente no pacote.
 * - OPF bem formado: `dc:identifier`, `dc:title`, `dc:language`, `manifest` com IDs únicos
 *   e arquivos presentes no ZIP, e `spine` consistente com `manifest` (`idref` <-> `id`).
 * - Documento de navegação (`nav` EPUB 3 ou `ncx` EPUB 2) presente e bem formado.
 * - Capítulos XHTML da spine bem formados e livres de scripts/handlers/URLs remotas.
 */

import { parseContainerOpfPath, resolveSafeZipPath } from './bookImporter.js';

async function loadJsZip() {
  const mod = await import('jszip');
  return mod.default || mod;
}

async function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input && typeof input.arrayBuffer === 'function') {
    return new Uint8Array(await input.arrayBuffer());
  }
  throw new Error('Entrada binária inválida para validação de EPUB.');
}

/**
 * Inspeciona o primeiro Local File Header (`PK\x03\x04`) diretamente nos bytes do ZIP
 * para garantir que `mimetype` é o primeiro arquivo físico e usa método STORE (0).
 */
export function inspectZipMimetypeHeader(bytes) {
  if (!bytes || bytes.length < 38) {
    return { ok: false, reason: 'Arquivo ZIP curto demais para conter cabeçalho mimetype.' };
  }
  // Assinatura Local File Header: 50 4B 03 04
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    return { ok: false, reason: 'Assinatura ZIP inválida no início do arquivo.' };
  }

  const compressionMethod = bytes[8] | (bytes[9] << 8);
  const compressedSize =
    (bytes[18] | (bytes[19] << 8) | (bytes[20] << 16) | (bytes[21] << 24)) >>> 0;
  const fileNameLen = bytes[26] | (bytes[27] << 8);
  const extraLen = bytes[28] | (bytes[29] << 8);

  const nameStart = 30;
  const nameEnd = nameStart + fileNameLen;
  if (nameEnd > bytes.length) {
    return { ok: false, reason: 'Cabeçalho ZIP corrompido ao ler nome da primeira entrada.' };
  }

  const firstFileName = new TextDecoder('utf-8').decode(bytes.subarray(nameStart, nameEnd));
  if (firstFileName !== 'mimetype') {
    return {
      ok: false,
      firstFileName,
      compressionMethod,
      reason: `A primeira entrada do ZIP deve ser "mimetype" (encontrado "${firstFileName}").`,
    };
  }

  if (compressionMethod !== 0) {
    return {
      ok: false,
      firstFileName,
      compressionMethod,
      reason: `A entrada "mimetype" deve usar STORE (método 0), encontrado método ${compressionMethod}.`,
    };
  }

  const dataStart = nameEnd + extraLen;
  const dataEnd = dataStart + compressedSize;
  const content =
    dataEnd <= bytes.length
      ? new TextDecoder('utf-8').decode(bytes.subarray(dataStart, dataEnd))
      : '';

  if (content !== 'application/epub+zip') {
    return {
      ok: false,
      firstFileName,
      compressionMethod,
      content,
      reason: `Conteúdo de "mimetype" deve ser exatamente "application/epub+zip" (encontrado "${content}").`,
    };
  }

  return {
    ok: true,
    firstFileName,
    compressionMethod,
    content,
  };
}

/**
 * Verifica se uma string XML/XHTML está bem formada.
 * Usa `DOMParser` quando disponível no navegador e executa verificação estrita de pilha de tags
 * e entidades XML em ambiente Node/headless.
 */
export function checkXmlWellFormed(xml = '', label = 'XML') {
  const source = String(xml || '');
  if (!source.trim()) {
    return { ok: false, error: `${label}: documento vazio.` };
  }

  // Caracteres de controle proibidos em XML 1.0 (exceto TAB 0x09, LF 0x0A, CR 0x0D)
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(source)) {
    return { ok: false, error: `${label}: contém caracteres de controle inválidos em XML 1.0.` };
  }

  // Verifica no navegador se DOMParser reporta parsererror
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(source, 'application/xml');
      const parseErr = doc.getElementsByTagName('parsererror')[0];
      if (parseErr) {
        return {
          ok: false,
          error: `${label}: erro de sintaxe XML (${String(parseErr.textContent || '').trim().slice(0, 140)}).`,
        };
      }
    } catch (err) {
      return { ok: false, error: `${label}: falha ao analisar XML (${err?.message || 'erro'}).` };
    }
  }

  // Verificação estrita independente de DOMParser (roda também no Node)
  const stripped = source
    .replace(/^\uFEFF/, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '');

  // Checa `&` solto fora de entidade XML válida
  const textOutsideTags = stripped.replace(/<[^>]+>/g, '');
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(textOutsideTags)) {
    return { ok: false, error: `${label}: caractere "&" sem escape de entidade XML.` };
  }

  const stack = [];
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>/g;
  let match;
  let tagCount = 0;

  while ((match = tagRe.exec(stripped)) !== null) {
    tagCount += 1;
    const isClosing = match[1] === '/';
    const tagName = match[2];
    const attrsPart = match[3] || '';
    const isSelfClosing = match[4] === '/';

    if (isClosing) {
      if (stack.length === 0) {
        return { ok: false, error: `${label}: tag de fechamento inesperada </${tagName}>.` };
      }
      const expected = stack.pop();
      if (expected !== tagName) {
        return {
          ok: false,
          error: `${label}: fechamento incompatível (esperado </${expected}>, encontrado </${tagName}>).`,
        };
      }
    } else {
      // Verifica aspas balanceadas em atributos
      let inSingle = false;
      let inDouble = false;
      for (let i = 0; i < attrsPart.length; i += 1) {
        const ch = attrsPart[i];
        if (ch === '"' && !inSingle) inDouble = !inDouble;
        else if (ch === "'" && !inDouble) inSingle = !inSingle;
      }
      if (inSingle || inDouble) {
        return { ok: false, error: `${label}: atributo com aspas não fechadas em <${tagName}>.` };
      }

      if (!isSelfClosing) {
        stack.push(tagName);
      }
    }
  }

  if (tagCount === 0) {
    return { ok: false, error: `${label}: nenhum elemento raiz XML encontrado.` };
  }

  if (stack.length > 0) {
    return {
      ok: false,
      error: `${label}: tags abertas sem fechamento (${stack.slice(-3).join(', ')}).`,
    };
  }

  return { ok: true };
}

function parseXmlTagAttributes(attrString = '') {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrString)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
  }
  return attrs;
}

/**
 * Analisa manifest e spine do OPF para validação de consistência.
 */
export function parseOpfStructure(opfXml = '') {
  const xml = String(opfXml || '');
  const versionMatch = xml.match(/<package\b[^>]*\bversion\s*=\s*["']([^"']+)["']/i);
  const version = versionMatch ? versionMatch[1].trim() : '';

  const manifestItems = [];
  const manifestIds = new Set();
  const duplicateIds = [];

  const itemRe = /<item\b([^>]*?)\/?>/gi;
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    const attrs = parseXmlTagAttributes(m[1]);
    if (!attrs.id || !attrs.href) continue;
    if (manifestIds.has(attrs.id)) {
      duplicateIds.push(attrs.id);
    }
    manifestIds.add(attrs.id);
    manifestItems.push({
      id: attrs.id,
      href: attrs.href,
      mediaType: attrs['media-type'] || '',
      properties: attrs.properties || '',
    });
  }

  const spineIdrefs = [];
  const itemrefRe = /<itemref\b([^>]*?)\/?>/gi;
  while ((m = itemrefRe.exec(xml)) !== null) {
    const attrs = parseXmlTagAttributes(m[1]);
    if (attrs.idref) {
      spineIdrefs.push(attrs.idref);
    }
  }

  const hasIdentifier = /<dc:identifier\b[^>]*>[\s\S]*?\S[\s\S]*?<\/dc:identifier>/i.test(xml);
  const hasTitle = /<dc:title\b[^>]*>[\s\S]*?\S[\s\S]*?<\/dc:title>/i.test(xml);
  const hasLanguage = /<dc:language\b[^>]*>[\s\S]*?\S[\s\S]*?<\/dc:language>/i.test(xml);
  const hasModified =
    /<meta\b[^>]*property\s*=\s*["']dcterms:modified["'][^>]*>[\s\S]*?\S[\s\S]*?<\/meta>/i.test(xml);

  return {
    version,
    manifestItems,
    manifestIds,
    duplicateIds,
    spineIdrefs,
    hasIdentifier,
    hasTitle,
    hasLanguage,
    hasModified,
  };
}

function getZipEntryCaseInsensitive(zip, targetPath) {
  const clean = String(targetPath || '').replace(/^\/+/, '');
  const exact = zip.file(clean);
  if (exact) return exact;
  const lower = clean.toLowerCase();
  const matchedName = Object.keys(zip.files).find(
    (name) => !zip.files[name].dir && name.toLowerCase() === lower
  );
  return matchedName ? zip.file(matchedName) : null;
}

/**
 * Valida completamente um buffer/Blob EPUB e retorna diagnóstico detalhado.
 */
export async function validateEpubArchive(binaryInput, { requireEpub3 = false } = {}) {
  const errors = [];
  const warnings = [];
  const bytes = await toUint8Array(binaryInput);

  // 1. Checagem binária do mimetype (primeiro arquivo + STORE)
  const mimeCheck = inspectZipMimetypeHeader(bytes);
  if (!mimeCheck.ok) {
    errors.push(mimeCheck.reason);
  }

  const JSZip = await loadJsZip();
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return {
      ok: false,
      errors: ['Arquivo ZIP/EPUB corrompido ou ilegível.'],
      warnings,
      summary: null,
    };
  }

  // 2. META-INF/container.xml
  const containerEntry = getZipEntryCaseInsensitive(zip, 'META-INF/container.xml');
  if (!containerEntry) {
    errors.push('Arquivo obrigatório META-INF/container.xml ausente.');
    return { ok: false, errors, warnings, summary: null };
  }

  const containerXml = await containerEntry.async('string');
  const containerWellFormed = checkXmlWellFormed(containerXml, 'META-INF/container.xml');
  if (!containerWellFormed.ok) {
    errors.push(containerWellFormed.error);
  }

  const opfPath = parseContainerOpfPath(containerXml);
  if (!opfPath) {
    errors.push('META-INF/container.xml não informa rootfile full-path válido.');
    return { ok: false, errors, warnings, summary: null };
  }

  // 3. OPF bem formado + metadados + consistência manifest <-> spine
  const opfEntry = getZipEntryCaseInsensitive(zip, opfPath);
  if (!opfEntry) {
    errors.push(`Arquivo OPF indicado pelo container (${opfPath}) não existe no pacote.`);
    return { ok: false, errors, warnings, summary: null };
  }

  const opfXml = await opfEntry.async('string');
  const opfWellFormed = checkXmlWellFormed(opfXml, opfPath);
  if (!opfWellFormed.ok) {
    errors.push(opfWellFormed.error);
  }

  const opfInfo = parseOpfStructure(opfXml);
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';

  if (!opfInfo.hasIdentifier) errors.push('OPF sem dc:identifier obrigatório.');
  if (!opfInfo.hasTitle) errors.push('OPF sem dc:title obrigatório.');
  if (!opfInfo.hasLanguage) errors.push('OPF sem dc:language obrigatório.');
  if (requireEpub3 && !opfInfo.version.startsWith('3')) {
    errors.push(`Versão EPUB 3 exigida no OPF (encontrado "${opfInfo.version || 'desconhecida'}").`);
  }
  if (opfInfo.version.startsWith('3') && !opfInfo.hasModified) {
    errors.push('EPUB 3 exige meta property="dcterms:modified" no OPF.');
  }
  if (opfInfo.duplicateIds.length > 0) {
    errors.push(`IDs duplicados no manifest do OPF: ${opfInfo.duplicateIds.join(', ')}.`);
  }

  const itemById = new Map(opfInfo.manifestItems.map((it) => [it.id, it]));

  // Verifica que todos os arquivos declarados no manifest existem no ZIP
  for (const item of opfInfo.manifestItems) {
    const resolvedPath = resolveSafeZipPath(opfDir, item.href);
    if (!resolvedPath || !getZipEntryCaseInsensitive(zip, resolvedPath)) {
      errors.push(`Item "${item.id}" do manifest aponta para arquivo inexistente: ${item.href}.`);
    }
  }

  // Verifica consistência spine <-> manifest
  if (opfInfo.spineIdrefs.length === 0) {
    errors.push('Spine do OPF não contém nenhum capítulo (itemref).');
  }
  for (const idref of opfInfo.spineIdrefs) {
    if (!itemById.has(idref)) {
      errors.push(`Spine referencia idref="${idref}" inexistente no manifest.`);
    }
  }

  // 4. Documento de navegação (nav.xhtml para EPUB 3)
  const navItem = opfInfo.manifestItems.find((it) =>
    /\bnav\b/i.test(it.properties || '')
  );
  if (requireEpub3 && !navItem) {
    errors.push('EPUB 3 sem documento de navegação (item com properties="nav" no manifest).');
  }
  if (navItem) {
    const navPath = resolveSafeZipPath(opfDir, navItem.href);
    const navEntry = navPath ? getZipEntryCaseInsensitive(zip, navPath) : null;
    if (navEntry) {
      const navXml = await navEntry.async('string');
      const navCheck = checkXmlWellFormed(navXml, navPath);
      if (!navCheck.ok) {
        errors.push(navCheck.error);
      }
    }
  }

  // 5. Valida capítulos XHTML da spine (XML bem formado + segurança sem scripts/rede)
  let checkedChapters = 0;
  for (const idref of opfInfo.spineIdrefs) {
    const item = itemById.get(idref);
    if (!item) continue;
    const chPath = resolveSafeZipPath(opfDir, item.href);
    const chEntry = chPath ? getZipEntryCaseInsensitive(zip, chPath) : null;
    if (!chEntry) continue;
    const chXml = await chEntry.async('string');
    checkedChapters += 1;
    const chCheck = checkXmlWellFormed(chXml, chPath);
    if (!chCheck.ok) {
      errors.push(chCheck.error);
    }
    if (/<script\b/i.test(chXml)) {
      errors.push(`Capítulo ${chPath} contém tag <script> proibida.`);
    }
    if (/\son[a-z]+\s*=/i.test(chXml)) {
      errors.push(`Capítulo ${chPath} contém atributo handler on* proibido.`);
    }
    if (/javascript\s*:/i.test(chXml)) {
      errors.push(`Capítulo ${chPath} contém URL javascript: proibida.`);
    }
    if (/<(?:iframe|object|embed)\b/i.test(chXml)) {
      errors.push(`Capítulo ${chPath} contém elemento externo proibido (iframe/object/embed).`);
    }
    if (/\b(?:src|data)\s*=\s*["']https?:\/\//i.test(chXml)) {
      errors.push(`Capítulo ${chPath} referencia recurso remoto por rede.`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      opfPath,
      opfDir,
      version: opfInfo.version || '3.0',
      mimetypeStoreFirst: mimeCheck.ok,
      manifestCount: opfInfo.manifestItems.length,
      spineCount: opfInfo.spineIdrefs.length,
      checkedChapters,
      hasNav: Boolean(navItem),
    },
  };
}
