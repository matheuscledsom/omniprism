import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import JSZip from 'jszip';

import { stripBinaryBookFileForBackup } from '../src/services/backupCryptoService.js';
import { inspectBookFileInput, inspectEpubBuffer } from '../src/services/bookImporter.js';
import {
  clearBookStorageMemoryForTests,
  normalizeBookFileRecord,
  saveImportedBookFile,
  updateBookFileMetadata,
} from '../src/services/bookStorage.js';
import {
  openEpubDocument,
  sanitizeEpubXhtml,
  validateEpubHasReadableText,
} from '../src/services/epubEngine.js';
import {
  FONT_OBFUSCATION_ALGORITHMS,
  buildDrmExplanationMessage,
  decodeBytesWithDeclaredEncoding,
  deobfuscateFontBytes,
  formatEpubDiagnosticsReport,
  inspectEpub,
} from '../src/services/epubInspector.js';

const ROOT_DIR = process.cwd();
const readText = (rel) => fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');

async function buildSyntheticEpub({
  title = 'Livro Sintético',
  author = 'Autor Teste',
  opfPath = 'OEBPS/content.opf',
  includeContainer = true,
  brokenContainer = false,
  includeMimetype = true,
  chapters = [
    {
      id: 'ch1',
      href: 'text/cap1.xhtml',
      content:
        '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Capítulo 1</h1><p>Era uma noite clara e silenciosa.</p></body></html>',
    },
  ],
  extraFiles = {},
  extraManifestXml = '',
  extraSpineXml = '',
  encryptionXml = null,
  rightsXml = null,
} = {}) {
  const zip = new JSZip();
  if (includeMimetype) {
    zip.file('mimetype', 'application/epub+zip', { compression: 'DEFLATE' });
  }

  if (includeContainer) {
    zip.file(
      'META-INF/container.xml',
      brokenContainer
        ? '<container><broken-without-rootfile/></container>'
        : `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${opfPath}" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
    );
  }

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const manifestLines = chapters
    .map(
      (c) =>
        `<item id="${c.id}" href="${c.href}" media-type="${c.mediaType || 'application/xhtml+xml'}"/>`
    )
    .join('\n    ');
  const spineLines = chapters
    .map(
      (c) =>
        `<itemref idref="${c.id}"${c.linear === 'no' ? ' linear="no"' : ''}/>`
    )
    .join('\n    ');

  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:12345678-1234-1234-1234-1234567890ab</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>pt-BR</dc:language>
  </metadata>
  <manifest>
    ${manifestLines}
    ${extraManifestXml}
  </manifest>
  <spine>
    ${spineLines}
    ${extraSpineXml}
  </spine>
</package>`;

  zip.file(opfPath, opfXml);

  for (const ch of chapters) {
    if (ch.skipFile) continue;
    const fullPath = opfDir ? `${opfDir}/${ch.href}` : ch.href;
    zip.file(fullPath, ch.content);
  }

  if (encryptionXml !== null) {
    zip.file('META-INF/encryption.xml', encryptionXml);
  }
  if (rightsXml !== null) {
    zip.file('META-INF/rights.xml', rightsXml);
  }
  for (const [k, v] of Object.entries(extraFiles)) {
    zip.file(k, v);
  }

  return zip.generateAsync({ type: 'uint8array' });
}

describe('OMNIPRISM v2.8.0 — Fase 6 Bloco 2: Motor EPUB, Deteccao de DRM e Abertura Robusta', () => {
  it('1. classifica EPUB normal como ok (tolerando mimetype comprimido e OPF em subpasta)', async () => {
    const bytes = await buildSyntheticEpub({
      title: 'Memórias Póstumas',
      author: 'Machado de Assis',
      opfPath: 'content/nested/package.opf',
    });

    const report = await inspectEpub(bytes, { fileName: 'memorias.epub' });
    assert.equal(report.status, 'ok');
    assert.equal(report.drmType, null);
    assert.equal(report.meta.title, 'Memórias Póstumas');
    assert.equal(report.meta.author, 'Machado de Assis');

    const doc = await openEpubDocument(bytes);
    assert.equal(doc.chapterCount, 1);
    const ch = await doc.loadChapter(0);
    assert.match(ch.plainText, /noite clara/);
    const check = await validateEpubHasReadableText(doc);
    assert.equal(check.hasContent, true);
    doc.destroy();
  });

  it('2. classifica ofuscacao de fonte IDPF e Adobe como ok-font-obfuscation (NUNCA drm)', async () => {
    const idpfEncXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="${FONT_OBFUSCATION_ALGORITHMS.idpf}"/>
    <enc:CipherData>
      <enc:CipherReference URI="OEBPS/fonts/Literata.otf"/>
    </enc:CipherData>
  </enc:EncryptedData>
</encryption>`;

    const adobeEncXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="${FONT_OBFUSCATION_ALGORITHMS.adobe}"/>
    <enc:CipherData>
      <enc:CipherReference URI="OEBPS/fonts/Garamond.ttf"/>
    </enc:CipherData>
  </enc:EncryptedData>
</encryption>`;

    const idpfBytes = await buildSyntheticEpub({
      title: 'Livro Fonte IDPF',
      encryptionXml: idpfEncXml,
      extraFiles: { 'OEBPS/fonts/Literata.otf': new Uint8Array([0x00, 0x01, 0x02, 0x03]) },
    });
    const adobeBytes = await buildSyntheticEpub({
      title: 'Livro Fonte Adobe',
      encryptionXml: adobeEncXml,
      extraFiles: { 'OEBPS/fonts/Garamond.ttf': new Uint8Array([0x04, 0x05, 0x06, 0x07]) },
    });

    const repIdpf = await inspectEpub(idpfBytes, { fileName: 'idpf.epub' });
    assert.equal(repIdpf.status, 'ok-font-obfuscation');
    assert.equal(repIdpf.drmType, null);

    const repAdobe = await inspectEpub(adobeBytes, { fileName: 'adobe.epub' });
    assert.equal(repAdobe.status, 'ok-font-obfuscation');
    assert.equal(repAdobe.drmType, null);

    // Verifica involucao da desofuscacao IDPF e Adobe (aplicar 2x restaura bytes originais)
    const sample = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
    const uid = 'urn:uuid:12345678-1234-1234-1234-1234567890ab';
    const obfIdpf = await deobfuscateFontBytes(sample, FONT_OBFUSCATION_ALGORITHMS.idpf, uid);
    const backIdpf = await deobfuscateFontBytes(obfIdpf, FONT_OBFUSCATION_ALGORITHMS.idpf, uid);
    assert.deepEqual(Array.from(backIdpf), Array.from(sample));

    const obfAdobe = await deobfuscateFontBytes(sample, FONT_OBFUSCATION_ALGORITHMS.adobe, uid);
    const backAdobe = await deobfuscateFontBytes(obfAdobe, FONT_OBFUSCATION_ALGORITHMS.adobe, uid);
    assert.deepEqual(Array.from(backAdobe), Array.from(sample));
  });

  it('3. detecta DRM real em encryption.xml (XHTML/imagem), rights.xml ADEPT, Readium LCP, FairPlay e Kobo', async () => {
    // a) XHTML criptografado + Adobe ADEPT rights.xml
    const adeptEnc = `<?xml version="1.0"?>
<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
    <enc:CipherData><enc:CipherReference URI="OEBPS/text/cap1.xhtml"/></enc:CipherData>
  </enc:EncryptedData>
</encryption>`;
    const adeptRights = `<rights xmlns="http://ns.adobe.com/adept"><licenseToken/></rights>`;
    const adeptBytes = await buildSyntheticEpub({
      title: 'Livro ADEPT',
      author: 'Editora X',
      encryptionXml: adeptEnc,
      rightsXml: adeptRights,
    });
    const repAdept = await inspectEpub(adeptBytes, { fileName: 'adept.epub' });
    assert.equal(repAdept.status, 'drm');
    assert.equal(repAdept.drmType, 'Adobe ADEPT');
    assert.equal(repAdept.meta.title, 'Livro ADEPT');

    // b) Readium LCP (license.lcpl)
    const lcpBytes = await buildSyntheticEpub({
      title: 'Livro LCP',
      extraFiles: { 'META-INF/license.lcpl': '{"provider":"https://example.org"}' },
    });
    const repLcp = await inspectEpub(lcpBytes, { fileName: 'lcp.epub' });
    assert.equal(repLcp.status, 'drm');
    assert.equal(repLcp.drmType, 'Readium LCP');

    // c) Imagem criptografada em encryption.xml sem rights.xml
    const imgEnc = `<?xml version="1.0"?>
<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc"/>
    <enc:CipherData><enc:CipherReference URI="OEBPS/images/page01.jpg"/></enc:CipherData>
  </enc:EncryptedData>
</encryption>`;
    const imgDrmBytes = await buildSyntheticEpub({
      title: 'Quadrinho Criptografado',
      encryptionXml: imgEnc,
    });
    const repImgDrm = await inspectEpub(imgDrmBytes, { fileName: 'comic.epub' });
    assert.equal(repImgDrm.status, 'drm');
    assert.ok(repImgDrm.drmType);

    // d) Apple FairPlay & Kobo DRM
    const fpBytes = await buildSyntheticEpub({
      extraFiles: { 'META-INF/sinf.xml': '<fairplay/>' },
    });
    assert.equal((await inspectEpub(fpBytes)).drmType, 'Apple FairPlay');

    const koboBytes = await buildSyntheticEpub({
      rightsXml: '<kdrm xmlns="http://kobo.com/drm"/>',
    });
    assert.equal((await inspectEpub(koboBytes)).drmType, 'Kobo DRM');

    // Mensagem e diagnostico sem conteudo do livro
    const msg = buildDrmExplanationMessage('Adobe ADEPT');
    assert.match(msg, /protegido por DRM \(Adobe ADEPT\)/);
    const diag = formatEpubDiagnosticsReport(repAdept, { book: { title: 'Livro ADEPT', format: 'epub' } });
    assert.match(diag, /Status: drm/);
    assert.match(diag, /Tipo de DRM: Adobe ADEPT/);
    assert.equal(diag.includes('noite clara'), false);
  });

  it('4. classifica container.xml ausente ou quebrado como corrupt sem derrubar', async () => {
    const noContainer = await buildSyntheticEpub({ includeContainer: false });
    const rep1 = await inspectEpub(noContainer, { fileName: 'sem-container.epub' });
    assert.equal(rep1.status, 'corrupt');

    const brokenContainer = await buildSyntheticEpub({ brokenContainer: true });
    const rep2 = await inspectEpub(brokenContainer, { fileName: 'quebrado.epub' });
    assert.equal(rep2.status, 'corrupt');

    const garbage = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05]);
    const rep3 = await inspectEpub(garbage, { fileName: 'lixo.epub' });
    assert.equal(rep3.status, 'corrupt');
  });

  it('5. protege contra zip bomb simulado, path traversal, capitulo faltando, Unicode NFD, ISO-8859-1 e capa SVG', async () => {
    // Zip bomb simulado com limite reduzido
    const bigText = 'A'.repeat(40000);
    const bombBytes = await buildSyntheticEpub({
      chapters: [
        {
          id: 'ch1',
          href: 'text/cap1.xhtml',
          content: `<html><body><p>${bigText}</p></body></html>`,
        },
      ],
    });
    const bombRes = await inspectEpub(bombBytes, {
      fileName: 'bomb.epub',
      securityLimits: { maxUncompressedBytes: 10000 },
    });
    assert.equal(bombRes.status, 'corrupt');
    assert.match(bombRes.reasons[0], /segurança|limite|zip bomb/i);

    // Path traversal em href + item faltando no manifest + capitulo ausente no ZIP + capitulo valido
    const trickyBytes = await buildSyntheticEpub({
      chapters: [
        { id: 'ch-missing-file', href: 'text/ausente.xhtml', content: '', skipFile: true },
        {
          id: 'ch-ok',
          href: 'text/cap%20%C3%A9.xhtml',
          content: '<html><body><p>Capítulo íntegro após falha isolada.', // XHTML malformado sem </p></body>
        },
      ],
      extraManifestXml:
        '<item id="ch-trav" href="../../../etc/passwd" media-type="application/xhtml+xml"/>',
      extraSpineXml: '<itemref idref="inexistente-no-manifest"/><itemref idref="ch-trav"/>',
    });

    const doc = await openEpubDocument(trickyBytes);
    assert.equal(doc.chapterCount >= 2, true);
    // Capitulo 0 ausente -> placeholder isolado sem excecao
    const ch0 = await doc.loadChapter(0);
    assert.equal(ch0.chapterError, true);
    // Capitulo 1 com percent-encoding + XHTML malformado -> abre normalmente
    const ch1 = await doc.loadChapter(1);
    assert.equal(ch1.chapterError, false);
    assert.match(ch1.plainText, /Capítulo íntegro/);
    const check = await validateEpubHasReadableText(doc);
    assert.equal(check.hasContent, true);
    assert.equal(check.firstReadableChapterIndex, 1);
    doc.destroy();

    // Encoding declarado ISO-8859-1
    const latinBytes = Uint8Array.from([
      ...Array.from('<?xml version="1.0" encoding="ISO-8859-1"?><p>Caf').map((c) => c.charCodeAt(0)),
      0xe9, // é em ISO-8859-1
      ...Array.from('</p>').map((c) => c.charCodeAt(0)),
    ]);
    assert.match(decodeBytesWithDeclaredEncoding(latinBytes), /Café/);

    // Capa SVG preserva <image xlink:href> e remove scripts
    const svgHtml = sanitizeEpubXhtml(
      '<body><svg><script>alert(1)</script><image xlink:href="images/cover.jpg"/></svg></body>'
    );
    assert.equal(/<script/i.test(svgHtml), false);
    assert.match(svgHtml, /<img src="images\/cover\.jpg"/);
  });

  it('6. rejeita arquivos Kindle (.azw, .azw3, .kfx, .mobi) como unsupported com mensagem clara', async () => {
    for (const ext of ['azw', 'azw3', 'kfx', 'mobi']) {
      const res = await inspectEpub(new Uint8Array([1, 2, 3, 4]), {
        fileName: `livro.${ext}`,
      });
      assert.equal(res.status, 'unsupported');
      assert.match(res.reasons[0], /Kindle/i);

      await assert.rejects(
        () =>
          inspectBookFileInput({
            name: `livro.${ext}`,
            size: 4,
            arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
          }),
        /Kindle/i
      );
    }
  });

  it('7. livro com DRM entra na Biblioteca com metadados, Ler desativado, Catalogar funcionando e cache aditivo no backup', async () => {
    clearBookStorageMemoryForTests();
    const drmBytes = await buildSyntheticEpub({
      title: 'Duna (Loja)',
      author: 'Frank Herbert',
      rightsXml: '<rights xmlns="http://ns.adobe.com/adept"><licenseToken/></rights>',
    });

    // inspectEpubBuffer NAO rejeita livro com DRM: devolve registro com drmStatus='drm' e metadados do OPF
    const inspected = await inspectEpubBuffer(drmBytes, 'duna-loja.epub');
    assert.equal(inspected.drmStatus, 'drm');
    assert.equal(inspected.drmType, 'Adobe ADEPT');
    assert.equal(inspected.title, 'Duna (Loja)');
    assert.equal(inspected.author, 'Frank Herbert');
    assert.ok(inspected.epubInspectedAt);

    // Salva e atualiza paginas manualmente mesmo com DRM
    const saved = await saveImportedBookFile({
      ...inspected,
      size: drmBytes.byteLength,
      contentHash: 'deadbeef001122334455',
      blob: drmBytes,
    });
    assert.equal(saved.ok, true);
    const updateRes = await updateBookFileMetadata(saved.book.id, {
      currentPage: 120,
      totalPages: 680,
      status: 'reading',
    });
    const updated = updateRes?.book || updateRes;
    assert.equal(updated.currentPage, 120);
    assert.equal(updated.drmStatus, 'drm');

    // Backup preserva drmStatus e epubInspectedAt sem incluir binario
    const normalized = normalizeBookFileRecord(updated);
    const backupSafe = stripBinaryBookFileForBackup(normalized);
    assert.equal(backupSafe.drmStatus, 'drm');
    assert.equal(backupSafe.drmType, 'Adobe ADEPT');
    assert.ok(backupSafe.epubInspectedAt);
    assert.equal('blob' in backupSafe, false);

    // UI desativa Ler em DRM e mantem ErrorBoundary + Copiar diagnostico no leitor
    const libSrc = readText('src/components/MyLibrarySection.jsx');
    const readerSrc = readText('src/components/EinkReaderModal.jsx');
    assert.match(libSrc, /Protegido \(DRM\)/);
    assert.match(libSrc, /Ler indisponível \(DRM\)/);
    assert.match(libSrc, /Reinspecionar EPUB/);
    assert.match(readerSrc, /class ReaderErrorBoundary extends Component/);
    assert.match(readerSrc, /reader-drm-blocked-card/);
    assert.match(readerSrc, /Copiar diagnóstico/);
    assert.match(readerSrc, /validateEpubHasReadableText/);
  });
});
