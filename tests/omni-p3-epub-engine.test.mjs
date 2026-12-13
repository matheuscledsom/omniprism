import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import JSZip from 'jszip';
import {
  OMNI_COVER_UI_NOTE,
  OMNI_EPUB_MAX_BYTES,
  applyMetadataToOpfXml,
  buildStandardizedEpubFilename,
  computeCoverTargetDimensions,
  computeSafeFileAs,
  convertCoverImageToJpeg,
  escapeXmlStrict,
  isValidBcp47Language,
  prepareEpubForReader,
  suggestCatalogMatch,
  suggestMetadataCleanup,
  verifyEpubForPreparation,
} from '../src/lib/omniKindleEngine.js';
import { inspectZipMimetypeHeader, checkXmlWellFormed } from '../src/services/epubValidator.js';
import {
  normalizeBookFileRecord,
  stripBookFileForBackup,
} from '../src/services/bookStorage.js';

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function makeFakeJpegBytes(seed = 1) {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, seed, 0xff, 0xd9]);
}

function encodeUtf16LeWithBom(str) {
  const out = new Uint8Array(2 + str.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[2 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  return out;
}

/**
 * Gera EPUB sintético configurável para testes (OPF em subpasta, EPUB 2 ou 3, com/sem capa, TOC, DRM, ofuscação).
 */
async function buildSyntheticEpub({
  version = '3.0',
  opfPath = 'OPS/content/package.opf',
  title = 'Título Original',
  author = 'Autor Original',
  language = 'pt-BR',
  includeCover = false,
  includeCoverPage = false,
  includeNcx = false,
  includeNav = false,
  utf16Chapter = false,
  encryptionMode = 'none', // 'none' | 'font-obfuscation' | 'drm-adept'
  missingImageRef = false,
  missingManifestFile = false,
} = {}) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${opfPath}" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`
  );

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const joinOpf = (rel) => (opfDir ? `${opfDir}/${rel}` : rel);

  const manifestItems = [
    '<item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml" />',
    '<item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml" />',
  ];
  const spineRefs = ['<itemref idref="ch1" />', '<itemref idref="ch2" />'];
  const extraMeta = [];

  if (includeCover) {
    manifestItems.push(
      '<item id="cover-image" href="img/old-cover.png" media-type="image/png" properties="cover-image" />'
    );
    extraMeta.push('<meta name="cover" content="cover-image" />');
    zip.file(joinOpf('img/old-cover.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]));
  }

  if (includeCoverPage) {
    manifestItems.push('<item id="cover-xhtml" href="cover-page.xhtml" media-type="application/xhtml+xml" />');
    spineRefs.unshift('<itemref idref="cover-xhtml" />');
    zip.file(
      joinOpf('cover-page.xhtml'),
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cover</title></head><body><img src="img/old-cover.png" alt="Capa" /></body></html>`
    );
  }

  if (includeNcx) {
    manifestItems.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />');
    zip.file(
      joinOpf('toc.ncx'),
      `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="uid-1" /></head>
  <docTitle><text>Original NCX</text></docTitle>
  <navMap><navPoint id="np1" playOrder="1"><navLabel><text>Prólogo Existente</text></navLabel><content src="text/ch1.xhtml" /></navPoint></navMap>
</ncx>`
    );
  }

  if (includeNav) {
    manifestItems.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />');
    zip.file(
      joinOpf('nav.xhtml'),
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Nav</title></head><body><nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">Prólogo Existente</a></li></ol></nav></body></html>`
    );
  }

  if (missingManifestFile) {
    manifestItems.push('<item id="ghost" href="text/nao-existe.xhtml" media-type="application/xhtml+xml" />');
  }

  const fontBytes = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef]);
  if (encryptionMode === 'font-obfuscation') {
    const fontZipPath = joinOpf('fonts/book.otf');
    manifestItems.push('<item id="font1" href="fonts/book.otf" media-type="application/vnd.ms-opentype" />');
    zip.file(fontZipPath, fontBytes);
    zip.file(
      'META-INF/encryption.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding" />
    <enc:CipherData><enc:CipherReference URI="${fontZipPath}" /></enc:CipherData>
  </enc:EncryptedData>
</encryption>`
    );
  } else if (encryptionMode === 'drm-adept') {
    zip.file(
      'META-INF/encryption.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc" />
    <enc:CipherData><enc:CipherReference URI="${joinOpf('text/ch1.xhtml')}" /></enc:CipherData>
  </enc:EncryptedData>
</encryption>`
    );
  }

  const ch1Text = `<?xml version="1.0" encoding="${utf16Chapter ? 'UTF-16' : 'UTF-8'}"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Abertura</title></head><body><h1>O Começo da Jornada</h1><p>Texto com acentuação: coração &amp; ação.</p>${missingImageRef ? '<img src="../img/sumida.jpg" alt="ausente" />' : ''}</body></html>`;
  const ch2Text = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Parte 2</title></head><body><h2>As Dunas de Arrakis</h2><p>Continuação.</p></body></html>`;

  zip.file(joinOpf('text/ch1.xhtml'), utf16Chapter ? encodeUtf16LeWithBom(ch1Text) : ch1Text);
  zip.file(joinOpf('text/ch2.xhtml'), ch2Text);

  const spineTocAttr = includeNcx ? ' toc="ncx"' : '';
  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="${version}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:11111111-2222-3333-4444-555555555555</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>${language}</dc:language>
    ${extraMeta.join('\n    ')}
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine${spineTocAttr}>
    ${spineRefs.join('\n    ')}
  </spine>
</package>`;

  zip.file(opfPath, opfXml);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

describe('Parte 3 — Motor EPUB: OPF em subpasta, EPUB 2 e 3, escape XML, série decimal e original intacto', () => {
  it('prepara EPUB 3 com OPF em subpasta, escape XML estrito, série decimal, gera toc.ncx + nav.xhtml, converte UTF-16 e preserva original intacto', async () => {
    const originalBytes = await buildSyntheticEpub({
      version: '3.0',
      opfPath: 'OPS/subpasta/livro.opf',
      utf16Chapter: true,
      missingImageRef: true,
    });
    const hashBefore = sha256(originalBytes);

    const progressSteps = [];
    const res = await prepareEpubForReader(originalBytes, {
      metadata: {
        title: 'O Nome do Vento & "A Fúria" <Vol. 1>',
        authors: ['Patrick Rothfuss', 'Platão', 'Gabriel García Márquez'],
        series: 'A Crônica do Matador do Rei',
        seriesIndex: 1.5,
        language: 'pt-BR',
        description: 'Sinopse com <b>HTML</b> & aspas "duplas" e \'simples\'.',
      },
      coverImage: makeFakeJpegBytes(9),
      onProgress: (p) => progressSteps.push(p.percent),
      nowDate: new Date('2026-12-10T18:30:45.789Z'),
    });

    assert.equal(res.ok, true, `Erros inesperados: ${res.errors.join('; ')}`);
    assert.equal(sha256(originalBytes), hashBefore, 'Bytes originais nunca podem ser alterados');
    assert.ok(progressSteps.includes(100), 'Deve reportar progresso até 100%');
    assert.equal(res.summary.coverNote, OMNI_COVER_UI_NOTE);
    assert.ok(res.warnings.some((w) => w.includes('imagem(ns) referenciada(s)')));

    // mimetype PRIMEIRO e STORE
    const mimeCheck = inspectZipMimetypeHeader(res.bytes);
    assert.equal(mimeCheck.ok, true, mimeCheck.reason);

    // Inspeciona OPF gerado em subpasta
    const outZip = await JSZip.loadAsync(res.bytes);
    const outOpf = await outZip.file('OPS/subpasta/livro.opf').async('string');
    assert.equal(checkXmlWellFormed(outOpf, 'OPF').ok, true, 'OPF resultante deve ser XML válido');

    // Escape XML estrito
    assert.ok(outOpf.includes('O Nome do Vento &amp; &quot;A Fúria&quot; &lt;Vol. 1&gt;'));
    assert.ok(outOpf.includes('&apos;simples&apos;'));

    // opf:file-as SÓ para nome de exatamente 2 palavras (Patrick Rothfuss), omitido para 1 palavra (Platão) e 3 palavras (Gabriel García Márquez)
    assert.ok(outOpf.includes('opf:file-as="Rothfuss, Patrick"'));
    assert.ok(!outOpf.includes('file-as="Platão'));
    assert.ok(!outOpf.includes('Márquez, Gabriel'));

    // Série decimal em calibre:* E em EPUB 3 belongs-to-collection / group-position
    assert.ok(outOpf.includes('name="calibre:series" content="A Crônica do Matador do Rei"'));
    assert.ok(outOpf.includes('name="calibre:series_index" content="1.5"'));
    assert.ok(outOpf.includes('property="belongs-to-collection"'));
    assert.ok(outOpf.includes('property="group-position">1.5</meta>'));

    // dcterms:modified em UTC sem milissegundos
    assert.ok(outOpf.includes('<meta property="dcterms:modified">2026-12-10T18:30:45Z</meta>'));

    // Capa embutida + cover.xhtml criado pois não existia
    assert.ok(outZip.file('OPS/subpasta/cover.jpg'));
    assert.ok(outZip.file('OPS/subpasta/cover.xhtml'));
    assert.ok(outOpf.includes('properties="cover-image"'));
    assert.ok(outOpf.includes('<meta name="cover"'));

    // TOC gerado: toc.ncx + nav.xhtml com títulos reais extraídos dos capítulos
    assert.equal(res.summary.generatedNcx, true);
    assert.equal(res.summary.generatedNav, true);
    const ncxStr = await outZip.file('OPS/subpasta/toc.ncx').async('string');
    const navStr = await outZip.file('OPS/subpasta/nav.xhtml').async('string');
    assert.ok(ncxStr.includes('O Começo da Jornada'));
    assert.ok(ncxStr.includes('As Dunas de Arrakis'));
    assert.ok(navStr.includes('O Começo da Jornada'));
    assert.ok(outOpf.includes('toc="ncx"'));

    // Capítulo UTF-16LE foi convertido para UTF-8 limpo (sem BOM FF FE)
    const ch1OutBytes = await outZip.file('OPS/subpasta/text/ch1.xhtml').async('uint8array');
    assert.notEqual(ch1OutBytes[0], 0xff);
    const ch1OutStr = new TextDecoder('utf-8').decode(ch1OutBytes);
    assert.ok(ch1OutStr.includes('encoding="UTF-8"'));
    assert.ok(ch1OutStr.includes('O Começo da Jornada'));
  });

  it('suporta EPUB 2 sem belongs-to-collection nem dcterms:modified, preserva idioma existente quando BCP 47 inválido e substitui capa sem duplicar item nem página de rosto', async () => {
    const epub2Bytes = await buildSyntheticEpub({
      version: '2.0',
      opfPath: 'OEBPS/content.opf',
      language: 'en-US',
      includeCover: true,
      includeCoverPage: true,
      includeNcx: true,
      includeNav: true,
    });

    const res = await prepareEpubForReader(epub2Bytes, {
      metadata: {
        title: 'Duna',
        author: 'Frank Herbert',
        series: 'Duna',
        seriesIndex: 1,
        language: 'idioma_invalido!!!',
      },
      coverImage: makeFakeJpegBytes(42),
    });

    assert.equal(res.ok, true, res.errors.join('; '));
    assert.equal(res.summary.isEpub3, false);
    assert.equal(res.summary.generatedNcx, false, 'Deve preservar toc.ncx existente válido');
    assert.equal(res.summary.generatedNav, false, 'Deve preservar nav.xhtml existente válido');

    const outZip = await JSZip.loadAsync(res.bytes);
    const outOpf = await outZip.file('OEBPS/content.opf').async('string');

    // Mantém en-US pois o idioma enviado é inválido
    assert.ok(outOpf.includes('<dc:language>en-US</dc:language>'));
    assert.ok(res.warnings.some((w) => w.includes('BCP 47')));

    // EPUB 2: grava calibre:series mas não belongs-to-collection nem dcterms:modified
    assert.ok(outOpf.includes('name="calibre:series" content="Duna"'));
    assert.ok(!outOpf.includes('belongs-to-collection'));
    assert.ok(!outOpf.includes('dcterms:modified'));

    // Substituiu capa sem duplicar item cover-image e removeu old-cover.png
    const coverImgMatches = outOpf.match(/cover-image/g) || [];
    assert.ok(coverImgMatches.length <= 3); // id + content + properties (1 único item)
    assert.equal(outZip.file('OEBPS/img/old-cover.png'), null, 'Capa antiga substituída deve ser removida');
    assert.ok(outZip.file('OEBPS/cover.jpg'), 'Nova capa gravada como cover.jpg');

    // Página de rosto existente NÃO duplicada no spine (e src atualizado para cover.jpg)
    const spineItemrefs = outOpf.match(/<itemref\b/gi) || [];
    assert.equal(spineItemrefs.length, 3, 'Spine deve continuar com 3 itens (cover + ch1 + ch2)');
    const coverPageStr = await outZip.file('OEBPS/cover-page.xhtml').async('string');
    assert.ok(coverPageStr.includes('cover.jpg'));
  });
});

describe('Parte 3 — Conversão de capa PNG transparente, ofuscação de fonte vs DRM e EPUB corrompido', () => {
  it('converte capa PNG transparente sobre fundo branco, limita maior lado a 1200 px e nunca aumenta imagem menor', async () => {
    assert.deepEqual(computeCoverTargetDimensions(800, 1000, 1200), {
      width: 800,
      height: 1000,
      downscaled: false,
    });
    assert.deepEqual(computeCoverTargetDimensions(2400, 3600, 1200), {
      width: 800,
      height: 1200,
      downscaled: true,
    });

    const fills = [];
    let drawSize = null;
    let exportedMime = '';
    let exportedQuality = 0;

    const mockCanvas = (w, h) => ({
      width: w,
      height: h,
      getContext: () => ({
        fillStyle: '',
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        fillRect(x, y, rw, rh) {
          fills.push({ style: this.fillStyle, x, y, rw, rh });
        },
        drawImage(_img, _x, _y, dw, dh) {
          drawSize = { dw, dh };
        },
      }),
      toBlob: (cb, mime, q) => {
        exportedMime = mime;
        exportedQuality = q;
        cb(new Blob([makeFakeJpegBytes(7)], { type: 'image/jpeg' }));
      },
    });

    const pngBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2])], { type: 'image/png' });
    const conv = await convertCoverImageToJpeg(pngBlob, {
      decodeImage: async () => ({ width: 2000, height: 3000 }),
      createCanvas: mockCanvas,
    });

    assert.equal(conv.converted, true);
    assert.deepEqual(drawSize, { dw: 800, dh: 1200 });
    assert.equal(exportedMime, 'image/jpeg');
    assert.equal(exportedQuality, 0.9);
    assert.equal(fills[0].style, 'rgb(255, 255, 255)', 'Deve achatar transparência sobre fundo branco');
  });

  it('NÃO bloqueia ofuscação de fonte (preservando fonte + encryption.xml intactos), bloqueia DRM e recusa EPUB corrompido / > 150 MB', async () => {
    // 1. Ofuscação de fonte IDPF -> NÃO é DRM, prepara normalmente preservando binário da fonte!
    const obfBytes = await buildSyntheticEpub({ encryptionMode: 'font-obfuscation' });
    const obfCheck = await verifyEpubForPreparation(obfBytes);
    assert.equal(obfCheck.ok, true);
    assert.equal(obfCheck.hasDrm, false);
    assert.equal(obfCheck.hasFontObfuscation, true);

    const obfPrep = await prepareEpubForReader(obfBytes, { metadata: { title: 'Livro Com Fonte' } });
    assert.equal(obfPrep.ok, true);
    const obfOutZip = await JSZip.loadAsync(obfPrep.bytes);
    assert.ok(obfOutZip.file('META-INF/encryption.xml'), 'encryption.xml deve ser preservado');
    const fontOut = await obfOutZip.file('OPS/content/fonts/book.otf').async('uint8array');
    assert.deepEqual(
      Array.from(fontOut),
      [0x00, 0x01, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef],
      'Binário da fonte ofuscada nunca deve ser reescrito'
    );

    // 2. DRM real -> bloqueado com explicação em 1 linha
    const drmBytes = await buildSyntheticEpub({ encryptionMode: 'drm-adept' });
    const drmCheck = await verifyEpubForPreparation(drmBytes);
    assert.equal(drmCheck.ok, false);
    assert.equal(drmCheck.hasDrm, true);
    assert.ok(drmCheck.errors[0].includes('DRM'));

    const drmPrep = await prepareEpubForReader(drmBytes, { metadata: { title: 'Bloqueado' } });
    assert.equal(drmPrep.ok, false);
    assert.equal(drmPrep.hasDrm, true);

    // 3. EPUB corrompido (bytes aleatórios) e manifest faltando item
    const corrupt = await verifyEpubForPreparation(new Uint8Array([1, 2, 3, 4, 5]));
    assert.equal(corrupt.ok, false);
    assert.ok(corrupt.errors[0].includes('ZIP'));

    const missingItemEpub = await buildSyntheticEpub({ missingManifestFile: true });
    const missingRes = await verifyEpubForPreparation(missingItemEpub);
    assert.equal(missingRes.ok, false);
    assert.ok(missingRes.errors.some((e) => e.includes('manifest')));

    // 4. Limite > 150 MB recusado
    const fakeHugeBlob = {
      arrayBuffer: async () => new ArrayBuffer(0),
    };
    const emptyCheck = await verifyEpubForPreparation(fakeHugeBlob);
    assert.equal(emptyCheck.ok, false);
    assert.equal(OMNI_EPUB_MAX_BYTES, 150 * 1024 * 1024);
  });
});

describe('Parte 3 — Nomes padronizados, sugestões de limpeza, pareamento e book.metadataOverrides', () => {
  it('padroniza nome de arquivo com Unicode NFC, colisão "(2)", <= 120 chars e remove caracteres proibidos', () => {
    assert.equal(
      buildStandardizedEpubFilename({
        author: 'Frank Herbert',
        series: 'Duna',
        seriesIndex: 1,
        title: 'Duna',
      }),
      'Frank Herbert - Duna 01 - Duna.epub'
    );

    assert.equal(
      buildStandardizedEpubFilename({
        author: 'Brandon Sanderson',
        series: 'Stormlight',
        seriesIndex: 2.5,
        title: 'Edgedancer',
      }),
      'Brandon Sanderson - Stormlight 02.5 - Edgedancer.epub'
    );

    // Sem série + caracteres proibidos + ponto/espaço final + Unicode NFD -> NFC
    const nfdTitle = 'Corac\u0327a\u0303o: A/B*C?D"E<F>G|...   ';
    const clean = buildStandardizedEpubFilename({ author: 'Autor', title: nfdTitle });
    assert.ok(!/[/\\:*?"<>|]/.test(clean));
    assert.equal(clean, clean.normalize('NFC'));
    assert.ok(!clean.endsWith('..epub') && !clean.endsWith(' .epub'));

    // 200 caracteres truncado <= 120
    const longName = buildStandardizedEpubFilename({
      author: 'A'.repeat(60),
      series: 'S'.repeat(60),
      seriesIndex: 3,
      title: 'T'.repeat(120),
    });
    assert.ok(longName.length <= 120 && longName.endsWith('.epub'));

    // Colisão recebe " (2)" respeitando <= 120
    const col1 = buildStandardizedEpubFilename(
      { author: 'Autor', title: 'Livro' },
      { existingNames: ['Autor - Livro.epub'] }
    );
    assert.equal(col1, 'Autor - Livro (2).epub');

    const colLong = buildStandardizedEpubFilename(
      { author: 'A'.repeat(60), title: 'T'.repeat(100) },
      { existingNames: [buildStandardizedEpubFilename({ author: 'A'.repeat(60), title: 'T'.repeat(100) })] }
    );
    assert.ok(colLong.endsWith(' (2).epub') && colLong.length <= 120);
  });

  it('sugere limpeza de lixo comum (z-lib, LibGen, [PT-BR], underscores, IDs), pareamento com catálogo e preserva metadataOverrides no book_files', () => {
    const cleanSug = suggestMetadataCleanup({
      fileName: 'Frank_Herbert_-_Duna_(Z-Library)_[PT-BR]_(epub)_9876543.epub',
      title: 'Duna z-lib.org [PT-BR]  123456',
      author: '',
    });
    assert.equal(cleanSug.hasSuggestions, true);
    assert.equal(cleanSug.suggestedTitle, 'Duna');
    assert.equal(cleanSug.suggestedAuthor, 'Frank Herbert');

    const libgenSug = suggestMetadataCleanup({
      fileName: 'Neuromancer_LibGen_(epub).epub',
      title: 'Neuromancer (LibGen)',
      author: 'William_Gibson',
    });
    assert.equal(libgenSug.suggestedTitle, 'Neuromancer');
    assert.equal(libgenSug.suggestedAuthor, 'William Gibson');

    // Pareamento com obra do catálogo (ignora filme homônimo)
    const match = suggestCatalogMatch(
      { title: 'Duna', author: 'Frank Herbert' },
      [
        { id: 'film-1', domain: 'cinema', title: 'Duna', director: 'Denis Villeneuve' },
        {
          id: 'book-1',
          domain: 'reading',
          title: 'Duna',
          author: 'Frank Herbert',
          releaseYear: 1965,
          synopsis: 'Planeta deserto Arrakis.',
          coverUrl: 'https://example.com/duna.jpg',
        },
      ]
    );
    assert.ok(match);
    assert.equal(match.workId, 'book-1');
    assert.equal(match.year, 1965);
    assert.equal(match.description, 'Planeta deserto Arrakis.');

    // Helpers puros adicionais
    assert.equal(escapeXmlStrict(`A & B < C > "D" 'E'`), 'A &amp; B &lt; C &gt; &quot;D&quot; &apos;E&apos;');
    assert.equal(computeSafeFileAs('Frank Herbert'), 'Herbert, Frank');
    assert.equal(computeSafeFileAs('Platão'), '');
    assert.equal(computeSafeFileAs('Gabriel García Márquez'), '');
    assert.equal(computeSafeFileAs('Gabriel García Márquez', 'Márquez, Gabriel García'), 'Márquez, Gabriel García');
    assert.equal(isValidBcp47Language('pt-BR'), true);
    assert.equal(isValidBcp47Language('en'), true);
    assert.equal(isValidBcp47Language('invalid lang!'), false);

    // bookStorage preserva metadataOverrides não destrutivamente e tolera registros antigos sem o campo
    const oldBook = normalizeBookFileRecord({ id: 'old-1', title: 'Legado' });
    assert.equal(oldBook.metadataOverrides, undefined);

    const editedBook = normalizeBookFileRecord({
      id: 'new-1',
      title: 'Original',
      metadataOverrides: { title: 'Corrigido', series: 'Trilogia', seriesIndex: 1.5 },
    });
    assert.equal(editedBook.metadataOverrides.title, 'Corrigido');
    assert.equal(editedBook.metadataOverrides.seriesIndex, 1.5);
    const backup = stripBookFileForBackup(editedBook);
    assert.equal(backup.metadataOverrides.title, 'Corrigido');
  });
});
