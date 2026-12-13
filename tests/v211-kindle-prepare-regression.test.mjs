import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import JSZip from 'jszip';
import { prepareEpubForKindle } from '../src/lib/kindleSyncHub.js';
import { optimizeCollectionEpubsToZip } from '../src/services/xteinkOptimizer.js';

async function buildEpubWithRasterCover({
  title = 'O Herói Perdido',
  author = 'Rick Riordan',
} = {}) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    '<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" /></rootfiles></container>'
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:heroi-perdido-test</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>pt-BR</dc:language>
    <meta property="dcterms:modified">2026-12-12T00:00:00Z</meta>
    <meta name="cover" content="cover-img" />
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml" />
    <item id="cover-img" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image" />
  </manifest>
  <spine>
    <itemref idref="ch1" />
  </spine>
</package>`
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cap 1</title></head><body><h1>Capítulo 1</h1><p><img src="images/cover.jpg" alt="Capa" /></p></body></html>'
  );
  // JPEG mínimo válido (SOF0 baseline 1x1)
  zip.file(
    'OEBPS/images/cover.jpg',
    new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9])
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('Regressão — Central Kindle > Preparar EPUB (Do aparelho e Da Biblioteca)', () => {
  it('reproduz e valida preparo "Do aparelho" com nome contendo chaves, parênteses, vírgulas e imagem raster sem imageProcessor customizado', async () => {
    const rawEpub = await buildEpubWithRasterCover();
    const deviceFile = new Blob([rawEpub], { type: 'application/epub+zip' });
    const specialFileName = 'O Heroi Perdido{Riordan, Rick}(2011){4860198} libgen.li.epub';
    const progressEvents = [];
    const controller = new AbortController();

    const res = await prepareEpubForKindle(deviceFile, {
      fileName: specialFileName,
      signal: controller.signal,
      onProgress: (p) => progressEvents.push(p),
    });

    assert.equal(res.ok, true);
    assert.ok(res.bytes && res.bytes.byteLength > 0);
    assert.ok(res.blob instanceof Blob);
    assert.match(res.outputFileName, /\.epub$/);
    assert.equal(/[<>:"/\\|?*]/.test(res.outputFileName), false);
    assert.ok(progressEvents.length > 0);
  });

  it('valida preparo "Da Biblioteca" com título/autor explícitos, nome com caracteres especiais e sem callback onProgress', async () => {
    const rawEpub = await buildEpubWithRasterCover({
      title: 'O Herói Perdido (Os Heróis do Olimpo #1)',
      author: 'Riordan, Rick',
    });
    const libraryBlob = new Blob([rawEpub], { type: 'application/epub+zip' });
    const controller = new AbortController();

    const res = await prepareEpubForKindle(libraryBlob, {
      title: 'O Herói Perdido {Edição Especial}: Vol. 1',
      author: 'Riordan, Rick',
      fileName: 'O Heroi Perdido{Riordan, Rick}(2011){4860198} libgen.li.epub',
      signal: controller.signal,
    });

    assert.equal(res.ok, true);
    assert.equal(res.sendToKindleReady, true);
    assert.equal(res.report.hasNcx, true);
    assert.equal(res.report.hasNav, true);
    assert.equal(res.outputFileName, 'Riordan, Rick - O Herói Perdido {Edição Especial} Vol. 1.epub');
  });

  it('tolera imageProcessor explicitamente null ou undefined sem lançar TypeError', async () => {
    const rawEpub = await buildEpubWithRasterCover();

    const resNull = await prepareEpubForKindle(rawEpub, {
      fileName: 'Livro [Teste] (2026) {A, B}.epub',
      imageProcessor: null,
    });
    assert.equal(resNull.ok, true);

    const resUndef = await prepareEpubForKindle(rawEpub, {
      fileName: 'Livro [Teste] (2026) {A, B}.epub',
      imageProcessor: undefined,
    });
    assert.equal(resUndef.ok, true);

    const batchRes = await optimizeCollectionEpubsToZip(
      [{ title: 'O Herói Perdido', fileName: 'O Heroi Perdido{Riordan, Rick}(2011).epub', bytes: rawEpub }],
      { profileId: 'kindle', imageProcessor: null }
    );
    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.succeededCount, 1);

    const toolsSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/LibraryToolsSheets.jsx'),
      'utf8'
    );
    assert.match(toolsSrc, /console\.error\([^)]*err,\s*err\?\.stack\)/);
  });
});
