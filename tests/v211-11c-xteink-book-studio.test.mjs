import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import JSZip from 'jszip';
import { isProgressiveJpegBytes } from '../src/lib/einkImagePipeline.js';
import {
  buildSdCardBookPath,
  buildSleepScreen,
  createXteinkBookImageProcessor,
  EINK_STUDIO_PREFS_STORAGE_KEY,
  exportCollectionForXteinkSd,
  loadEinkStudioPrefs,
  optimizeBookForXteinkStudio,
  readImageDimensionsFromBytes,
  saveEinkStudioPrefs,
  verifyEpubForXteink,
  XTEINK_EPUB_CHECKER_DISCLAIMER,
  XTEINK_SLEEP_SCREEN_NOTE,
} from '../src/lib/xteinkBookStudio.js';

function makeFakeJpeg(width = 400, height = 600, { progressive = false, payloadSize = 80 } = {}) {
  const buf = new Uint8Array(24 + payloadSize);
  const sof = progressive ? 0xc2 : 0xc0;
  buf.set(
    [
      0xff, 0xd8,
      0xff, sof, 0x00, 0x11, 0x08,
      (height >> 8) & 0xff, height & 0xff,
      (width >> 8) & 0xff, width & 0xff,
      0x03, 0x01, 0x11, 0x00,
    ],
    0
  );
  buf.fill(0x44, 15, buf.length - 2);
  buf[buf.length - 2] = 0xff;
  buf[buf.length - 1] = 0xd9;
  return buf;
}

async function buildSampleEpub({
  withNav = true,
  withNcx = true,
  withCover = true,
  withFont = false,
  withWideTable = false,
  withComplexCss = false,
  withDrm = false,
  imgBytes = null,
  imgHref = 'images/fig1.png',
  imgMime = 'image/png',
} = {}) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" /></rootfiles></container>`
  );
  if (withDrm) {
    zip.file(
      'META-INF/encryption.xml',
      `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><CipherData><CipherReference URI="OEBPS/ch1.xhtml"/></CipherData></EncryptedData></encryption>`
    );
  }

  const manifest = ['<item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml" />'];
  if (withNav) {
    manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />');
    zip.file(
      'OEBPS/nav.xhtml',
      `<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Sumário</title></head><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Cap 1</a></li></ol></nav></body></html>`
    );
  }
  if (withNcx) {
    manifest.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />');
    zip.file(
      'OEBPS/toc.ncx',
      `<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="u1"/></head><docTitle><text>Livro</text></docTitle><navMap><navPoint id="n1" playOrder="1"><navLabel><text>Cap 1</text></navLabel><content src="ch1.xhtml"/></navPoint></navMap></ncx>`
    );
  }
  if (withCover) {
    const coverImg = makeFakeJpeg(320, 480);
    zip.file('OEBPS/images/cover.jpg', coverImg);
    manifest.push('<item id="cover-img" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image" />');
  }
  if (imgBytes) {
    zip.file(`OEBPS/${imgHref}`, imgBytes);
    manifest.push(`<item id="fig1" href="${imgHref}" media-type="${imgMime}" />`);
  }
  if (withFont) {
    zip.file('OEBPS/fonts/custom.ttf', new Uint8Array(256));
    manifest.push('<item id="f1" href="fonts/custom.ttf" media-type="font/ttf" />');
  }
  if (withComplexCss) {
    zip.file(
      'OEBPS/style.css',
      '@font-face { font-family: X; src: url(fonts/custom.ttf); }\n.box { display: grid; float: left; display: flex; font-weight: bold; }\nh1 { font-size: 1.4em; }\n'
    );
    manifest.push('<item id="css1" href="style.css" media-type="text/css" />');
  }

  const tableMarkup = withWideTable
    ? '<table width="900"><tr><td>A</td><td>B</td><td>C</td><td>D</td><td>E</td></tr></table>'
    : '';
  const imgMarkup = imgBytes ? `<p><img src="${imgHref}" alt="figura" /></p>` : '';
  zip.file(
    'OEBPS/ch1.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cap 1</title></head><body><h1>Capítulo 1</h1><p>Texto limpo.</p>${imgMarkup}${tableMarkup}</body></html>`
  );

  const metaCover = withCover ? '<meta name="cover" content="cover-img" />' : '';
  const spineToc = withNcx ? ' toc="ncx"' : '';
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:test:1</dc:identifier><dc:title>Duna</dc:title><dc:creator>Frank Herbert</dc:creator><dc:language>pt-BR</dc:language><meta property="dcterms:modified">2026-12-01T00:00:00Z</meta>${metaCover}</metadata><manifest>${manifest.join('\n')}</manifest><spine${spineToc}><itemref idref="ch1" /></spine></package>`
  );

  return zip.generateAsync({ type: 'uint8array' });
}

describe('Etapa 11C — Estúdio de Livros Xteink X4 Pro', () => {
  it('otimiza EPUB reprocessando imagens (<= 480 px, JPEG baseline, 4 tons), sanitizando CSS e garantindo TOC NAV + NCX', async () => {
    const rawOversizedPng = new Uint8Array(64).fill(9);
    const epubBytes = await buildSampleEpub({
      withNav: false,
      withNcx: false,
      withCover: true,
      withFont: true,
      withComplexCss: true,
      imgBytes: rawOversizedPng,
      imgHref: 'images/mapa.png',
      imgMime: 'image/png',
    });

    const recordedOutputs = [];
    const customProcessor = createXteinkBookImageProcessor({
      fourToneImages: true,
      decodeImage: async () => ({
        luminance: new Uint8ClampedArray(960 * 1200).fill(140),
        width: 960,
        height: 1200,
      }),
      encodeImage: async (lum, width, height) => {
        recordedOutputs.push({ width, height, uniqueLevels: new Set(lum).size });
        const bytes = makeFakeJpeg(width, height, { progressive: false, payloadSize: 200 });
        return { bytes, mimeType: 'image/jpeg', width, height };
      },
    });

    const res = await optimizeBookForXteinkStudio(epubBytes, {
      fileName: 'Duna.epub',
      removeEmbeddedFonts: true,
      fourToneImages: true,
      imageProcessor: customProcessor,
    });

    assert.equal(res.ok, true);
    assert.equal(res.report.removedFontsCount, 1);
    assert.equal(res.report.hasNav, true, 'Deve garantir nav.xhtml');
    assert.equal(res.report.hasNcx, true, 'Deve garantir toc.ncx');
    assert.ok(recordedOutputs.length >= 1);
    assert.ok(recordedOutputs.every((o) => o.width <= 480), 'Nenhuma imagem pode exceder 480 px');
    assert.ok(recordedOutputs.every((o) => o.uniqueLevels <= 4), 'Modo 4 tons deve quantizar em <= 4 níveis');

    const outZip = await JSZip.loadAsync(res.bytes);
    const outCss = await outZip.file('OEBPS/style.css').async('string');
    assert.doesNotMatch(outCss, /display\s*:\s*(?:grid|flex)/i);
    assert.doesNotMatch(outCss, /float\s*:/i);
    assert.doesNotMatch(outCss, /@font-face/i);
    assert.match(outCss, /font-weight\s*:\s*bold/i);

    const jpgEntry = Object.keys(outZip.files).find((k) => k.endsWith('mapa.jpg'));
    assert.ok(jpgEntry, 'PNG deve ser convertido para .jpg');
    const jpgBytes = await outZip.file(jpgEntry).async('uint8array');
    assert.equal(isProgressiveJpegBytes(jpgBytes), false);
    assert.equal(readImageDimensionsFromBytes(jpgBytes)?.width, 480);
  });

  it('verificador local devolve Pronto, Atenção e Não recomendado nos casos certos com disclaimer', async () => {
    const cleanEpub = await buildSampleEpub({
      withNav: true,
      withNcx: true,
      withCover: true,
      imgBytes: makeFakeJpeg(420, 600, { progressive: false }),
      imgHref: 'images/ok.jpg',
      imgMime: 'image/jpeg',
    });
    const cleanReport = await verifyEpubForXteink(cleanEpub);
    assert.equal(cleanReport.status, 'pronto');
    assert.equal(cleanReport.disclaimer, XTEINK_EPUB_CHECKER_DISCLAIMER);

    const warnEpub = await buildSampleEpub({
      withNav: true,
      withNcx: false,
      withCover: true,
      withWideTable: true,
      imgBytes: makeFakeJpeg(900, 1200, { progressive: false }),
      imgHref: 'images/grande.jpg',
      imgMime: 'image/jpeg',
    });
    const warnReport = await verifyEpubForXteink(warnEpub);
    assert.equal(warnReport.status, 'atencao');
    assert.equal(warnReport.checks.oversizedImageCount, 1);
    assert.equal(warnReport.checks.wideTableCount, 1);

    const progEpub = await buildSampleEpub({
      withNav: true,
      withNcx: true,
      withCover: true,
      imgBytes: makeFakeJpeg(400, 600, { progressive: true }),
      imgHref: 'images/prog.jpg',
      imgMime: 'image/jpeg',
    });
    const progReport = await verifyEpubForXteink(progEpub);
    assert.equal(progReport.status, 'nao-recomendado');
    assert.equal(progReport.checks.progressiveJpegCount, 1);

    const drmEpub = await buildSampleEpub({ withDrm: true });
    const drmReport = await verifyEpubForXteink(drmEpub);
    assert.equal(drmReport.status, 'nao-recomendado');
    assert.equal(drmReport.checks.drmFree, false);
  });

  it('gera tela de descanso 480×800 em 4 tons (nanquim, tons-limpos, ruido-fino) com BMP 24-bit e JPG baseline válidos', async () => {
    const srcLum = new Uint8ClampedArray(600 * 900);
    for (let i = 0; i < srcLum.length; i += 1) srcLum[i] = i % 256;

    const fakeJpgEncoder = async (lum, w, h) => ({
      bytes: makeFakeJpeg(w, h, { progressive: false }),
      blob: null,
      mimeType: 'image/jpeg',
      width: w,
      height: h,
    });

    for (const style of ['nanquim', 'tons-limpos', 'ruido-fino']) {
      const screen = await buildSleepScreen({
        sourceType: 'library-cover',
        luminance: srcLum,
        srcWidth: 600,
        srcHeight: 900,
        style,
        baseName: 'Duna: Edição Especial',
        encodeImage: fakeJpgEncoder,
      });

      assert.equal(screen.width, 480);
      assert.equal(screen.height, 800);
      assert.equal(screen.grayLevels, 4);
      assert.ok(new Set(screen.luminance).size <= 4);
      assert.equal(screen.bmpBytes[0], 0x42);
      assert.equal(screen.bmpBytes[1], 0x4d);
      assert.equal(readImageDimensionsFromBytes(screen.bmpBytes)?.width, 480);
      assert.equal(readImageDimensionsFromBytes(screen.bmpBytes)?.height, 800);
      assert.equal(isProgressiveJpegBytes(screen.jpegBytes), false);
      assert.equal(screen.hardwareNote, XTEINK_SLEEP_SCREEN_NOTE);
      assert.doesNotMatch(screen.bmpFileName, /[:*?"<>|]/);
    }

    // Cartão de citação
    const quoteScreen = await buildSleepScreen({
      sourceType: 'quote-card',
      quoteText: 'O medo é o assassino da mente.',
      bookTitle: 'Duna',
      author: 'Frank Herbert',
      style: 'tons-limpos',
      encodeImage: fakeJpgEncoder,
    });
    assert.equal(quoteScreen.width, 480);
    assert.equal(quoteScreen.height, 800);
    assert.ok(new Set(quoteScreen.luminance).size <= 4);
  });

  it('exporta coleção para cartão SD com pastas Autor/Série, nomes FAT32 únicos, índice .txt e suporte a cancelamento', async () => {
    const used = new Set();
    const p1 = buildSdCardBookPath(
      { author: 'J. R. R. Tolkien', series: 'O Senhor dos Anéis', fileName: 'A Sociedade?.epub' },
      used
    );
    const p2 = buildSdCardBookPath(
      { author: 'J. R. R. Tolkien', series: 'O Senhor dos Anéis', fileName: 'A Sociedade?.epub' },
      used
    );
    assert.notEqual(p1, p2, 'Colisões devem receber sufixo único');
    assert.match(p1, /^J\. R\. R\. Tolkien\/O Senhor dos Aneis\//);
    assert.ok(p1.length <= 120);

    const epubA = await buildSampleEpub({ withNav: true, withNcx: true, withCover: true });
    const sd = await exportCollectionForXteinkSd(
      [
        { title: 'Duna', author: 'Frank Herbert', series: 'Crônicas de Duna', fileName: 'Duna.epub', bytes: epubA },
        { title: 'Duna', author: 'Frank Herbert', series: 'Crônicas de Duna', fileName: 'Duna.epub', bytes: epubA },
      ],
      {
        collectionName: 'Ficção Científica',
        optimizeBooks: true,
        includeIndexTxt: true,
        imageProcessor: async (bytes, mime) => ({ processed: false, bytes, mimeType: mime }),
      }
    );

    assert.equal(sd.ok, true);
    assert.equal(sd.exportedEntries.length, 2);
    assert.notEqual(sd.exportedEntries[0].sdPath, sd.exportedEntries[1].sdPath);
    const zip = await JSZip.loadAsync(sd.bytes);
    assert.ok(zip.file('indice-cartao-sd.txt'));
    assert.ok(zip.file(sd.exportedEntries[0].sdPath));
    assert.ok(zip.file(sd.exportedEntries[1].sdPath));

    // Lote cancelável via AbortSignal
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => exportCollectionForXteinkSd([{ title: 'X', bytes: epubA }], { signal: controller.signal }),
      (err) => err?.name === 'AbortError'
    );
  });

  it('persiste somente preferências de configuração em omniprism_eink_studio_prefs_v1 (nunca arquivos)', () => {
    const map = new Map();
    const mockStorage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
    };

    const saved = saveEinkStudioPrefs(
      { activeDevice: 'xteink-x4-pro', xteinkSleepStyle: 'ruido-fino', rawBlobLeak: 'SHOULD_NOT_SAVE' },
      mockStorage
    );
    assert.equal(saved.activeDevice, 'xteink-x4-pro');
    assert.equal(saved.xteinkSleepStyle, 'ruido-fino');
    assert.equal('rawBlobLeak' in saved, false);

    const rawStored = map.get(EINK_STUDIO_PREFS_STORAGE_KEY);
    assert.ok(rawStored);
    assert.doesNotMatch(rawStored, /SHOULD_NOT_SAVE/);

    const reloaded = loadEinkStudioPrefs(mockStorage);
    assert.equal(reloaded.activeDevice, 'xteink-x4-pro');
    assert.equal(reloaded.xteinkSleepStyle, 'ruido-fino');
  });
});
