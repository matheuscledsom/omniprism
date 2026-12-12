import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import JSZip from 'jszip';
import {
  buildFallbackTocEntries,
  buildFixedLayoutMangaEpub,
  buildKindlePdf,
  buildMangaOutputFileName,
  buildOptimizedMangaCbz,
  collectLooseImageFiles,
  convertMangaBatchQueue,
  convertMangaForKindle,
  deriveChapterTitleFromFileName,
  detectJpegComponents,
  extractImagesFromCbz,
  extractImagesFromEpub,
  isIgnoredArchiveEntry,
  isRarSignature,
  matchCatalogWorkForManga,
  naturalSort,
  splitPagesIntoParts,
} from '../src/lib/mangaEinkConverter.js';
import { validateEpubArchive } from '../src/services/epubValidator.js';

// Cabeçalho JPEG mínimo 1-canal (Grayscale SOF0, Nf=1) para testar /DeviceGray no PDF
function makeFakeGrayJpeg(payloadSize = 128) {
  const buf = new Uint8Array(24 + payloadSize);
  buf.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x05, 0xa8, 0x04, 0x30, 0x01, 0x01, 0x11, 0x00], 0);
  buf.fill(0x55, 15, buf.length - 2);
  buf[buf.length - 2] = 0xff;
  buf[buf.length - 1] = 0xd9;
  return buf;
}

// Cabeçalho JPEG mínimo 3-canais (RGB/YCbCr SOF0, Nf=3) para testar /DeviceRGB no PDF
function makeFakeRgbJpeg(payloadSize = 128) {
  const buf = new Uint8Array(24 + payloadSize);
  buf.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x05, 0xa8, 0x04, 0x30, 0x03, 0x01, 0x11, 0x00], 0);
  buf.fill(0x66, 15, buf.length - 2);
  buf[buf.length - 2] = 0xff;
  buf[buf.length - 1] = 0xd9;
  return buf;
}

function makeTestLuminance(width, height, fill = 255, boxVal = 40) {
  const lum = new Uint8ClampedArray(width * height);
  lum.fill(fill);
  for (let y = 10; y < height - 10; y += 1) {
    for (let x = 10; x < width - 10; x += 1) {
      lum[y * width + x] = boxVal;
    }
  }
  return lum;
}

const mockEncodeGray = async (lum, width, height) => ({
  bytes: makeFakeGrayJpeg(400),
  mimeType: 'image/jpeg',
  width,
  height,
  colorComponents: 1,
});

describe('Etapa 11B — Conversor de Mangá & HQ para Kindle 2024', () => {
  it('ordena naturalmente arquivos (2.jpg antes de 10.jpg), ignora lixo __MACOSX/.DS_Store e trata imagens soltas/pasta', () => {
    const names = ['10.jpg', '2.jpg', '1.jpg', '20.jpg', 'Cap 10.cbz', 'Cap 2.cbz'];
    assert.deepEqual(naturalSort(names), [
      '1.jpg',
      '2.jpg',
      '10.jpg',
      '20.jpg',
      'Cap 2.cbz',
      'Cap 10.cbz',
    ]);

    assert.equal(isIgnoredArchiveEntry('__MACOSX/._01.jpg'), true);
    assert.equal(isIgnoredArchiveEntry('folder/.DS_Store'), true);
    assert.equal(isIgnoredArchiveEntry('.hidden/01.jpg'), true);
    assert.equal(isIgnoredArchiveEntry('cap01/001.jpg'), false);

    const loose = collectLooseImageFiles([
      { name: '10.jpg', webkitRelativePath: 'vol1/10.jpg' },
      { name: '.DS_Store', webkitRelativePath: 'vol1/.DS_Store' },
      { name: '2.jpg', webkitRelativePath: 'vol1/2.jpg' },
      { name: 'notas.txt', webkitRelativePath: 'vol1/notas.txt' },
      { name: '1.png', webkitRelativePath: 'vol1/1.png' },
    ]);
    assert.deepEqual(
      loose.map((f) => f.name),
      ['1.png', '2.jpg', '10.jpg']
    );
  });

  it('gera EPUB 3 Fixed-Layout RTL válido com viewport 1072×1448, toc.ncx, nav.xhtml, cover-image e metadados Amazon', async () => {
    const pages = [0, 1, 2].map(() => ({
      bytes: makeFakeGrayJpeg(256),
      mimeType: 'image/jpeg',
      width: 1072,
      height: 1448,
    }));

    const epub = await buildFixedLayoutMangaEpub(pages, {
      title: 'Vagabond Vol 01',
      author: 'Takehiko Inoue',
      language: 'ja',
      readingDirection: 'rtl',
      tocEntries: [
        { title: 'Capítulo 1', pageIndex: 0 },
        { title: 'Capítulo 2', pageIndex: 2 },
      ],
    });

    // Valida estruturalmente com o validador EPUB 3 oficial do projeto
    const validation = await validateEpubArchive(epub.bytes, { requireEpub3: true });
    assert.equal(validation.ok, true, `EPUB inválido: ${validation.errors.join('; ')}`);

    const zip = await JSZip.loadAsync(epub.bytes);
    const opf = await zip.file('OEBPS/content.opf').async('string');
    const nav = await zip.file('OEBPS/nav.xhtml').async('string');
    const ncx = await zip.file('OEBPS/toc.ncx').async('string');
    const page1 = await zip.file('OEBPS/pages/p0001.xhtml').async('string');

    assert.match(opf, /page-progression-direction="rtl"/);
    assert.match(opf, /<meta property="rendition:layout">pre-paginated<\/meta>/);
    assert.match(opf, /<meta property="rendition:spread">none<\/meta>/);
    assert.match(opf, /<meta property="rendition:orientation">portrait<\/meta>/);
    assert.match(opf, /<meta name="book-type" content="comic" \/>/);
    assert.match(opf, /<meta name="fixed-layout" content="true" \/>/);
    assert.match(opf, /<meta name="original-resolution" content="1072x1448" \/>/);
    assert.match(opf, /<meta name="orientation-lock" content="portrait" \/>/);
    assert.match(opf, /<meta name="primary-writing-mode" content="horizontal-rl" \/>/);
    assert.match(opf, /<meta name="zero-gutter" content="true" \/>/);
    assert.match(opf, /<meta name="zero-margin" content="true" \/>/);
    assert.match(opf, /properties="cover-image"/);
    assert.match(opf, /<meta name="cover" content="cover-img" \/>/);
    assert.match(page1, /content="width=1072, height=1448"/);
    assert.match(nav, /Capítulo 1/);
    assert.match(nav, /Capítulo 2/);
    assert.match(ncx, /Capítulo 2/);
  });

  it('gera PDF mínimo próprio com 1 imagem por página, MediaBox 1072×1448, DeviceGray/DeviceRGB e xref com offsets exatos', () => {
    const grayJpeg = makeFakeGrayJpeg(160);
    const rgbJpeg = makeFakeRgbJpeg(160);
    assert.equal(detectJpegComponents(grayJpeg), 1);
    assert.equal(detectJpegComponents(rgbJpeg), 3);

    const pdf = buildKindlePdf(
      [
        { bytes: grayJpeg, width: 1072, height: 1448 },
        { bytes: rgbJpeg, width: 1072, height: 1448 },
      ],
      { title: 'Berserk Vol 1' }
    );

    const text = new TextDecoder('latin1').decode(pdf.bytes);
    assert.ok(text.startsWith('%PDF-1.4\n'));
    assert.match(text, /\/Count 2/);
    assert.match(text, /\/MediaBox \[0 0 1072 1448\]/);
    assert.match(text, /\/ColorSpace \/DeviceGray/);
    assert.match(text, /\/ColorSpace \/DeviceRGB/);
    assert.match(text, /\/Filter \/DCTDecode/);

    // Verifica que startxref aponta exatamente para 'xref' e cada entrada xref aponta para '<id> 0 obj'
    const startXrefMatch = text.match(/startxref\n(\d+)\n%%EOF/);
    assert.ok(startXrefMatch, 'startxref ausente');
    const xrefPos = Number(startXrefMatch[1]);
    assert.equal(text.slice(xrefPos, xrefPos + 4), 'xref');

    const xrefLines = text
      .slice(xrefPos)
      .split('\n')
      .filter((l) => /^\d{10} 00000 n\s*$/.test(l));
    assert.equal(xrefLines.length, 9, '2 objetos raiz + 2*3 página/img/conteudo + 1 Info = 9 objetos');

    xrefLines.forEach((line, idx) => {
      const objOffset = Number(line.slice(0, 10));
      const objHeader = text.slice(objOffset, objOffset + 12);
      assert.ok(
        objHeader.startsWith(`${idx + 1} 0 obj`),
        `Offset xref do objeto ${idx + 1} incorreto (aponta para "${objHeader}")`
      );
    });
  });

  it('gera CBZ otimizado com nomes 0001.jpg e padrão FAT32 seguro', async () => {
    const cbz = await buildOptimizedMangaCbz([
      { bytes: makeFakeGrayJpeg(64), mimeType: 'image/jpeg' },
      { bytes: makeFakeGrayJpeg(64), mimeType: 'image/jpeg' },
    ]);
    const zip = await JSZip.loadAsync(cbz.bytes);
    assert.ok(zip.file('0001.jpg'));
    assert.ok(zip.file('0002.jpg'));

    const safeName = buildMangaOutputFileName({
      series: 'Oyasumi: Punpun?',
      volume: '1',
      format: 'epub',
      deviceTag: 'Kindle',
    });
    assert.equal(safeName, 'Oyasumi Punpun - Vol 01 [Kindle].epub');
    assert.equal(/[<>:"/\\|?*]/.test(safeName), false);
  });

  it('extrai imagens de .cbz e .epub em ordem e detecta .cbr (RAR) sem travar', async () => {
    // .cbr assinatura Rar!
    const fakeRar = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0x00]);
    assert.equal(isRarSignature(fakeRar), true);
    const cbrRes = await convertMangaForKindle({ name: 'vol01.cbr', bytes: fakeRar });
    assert.equal(cbrRes.ok, false);
    assert.equal(cbrRes.isCbr, true);
    assert.match(cbrRes.error, /\.cbz/i);

    // .cbz com __MACOSX e numeração fora de ordem
    const cbzZip = new JSZip();
    cbzZip.file('__MACOSX/._1.jpg', new Uint8Array([1, 2, 3]));
    cbzZip.file('10.jpg', makeFakeGrayJpeg(32));
    cbzZip.file('2.jpg', makeFakeGrayJpeg(32));
    cbzZip.file('.DS_Store', new Uint8Array([0]));
    const cbzBytes = await cbzZip.generateAsync({ type: 'uint8array' });
    const extractedCbz = await extractImagesFromCbz(cbzBytes, { fileName: 'teste.cbz' });
    assert.equal(extractedCbz.ok, true);
    assert.deepEqual(
      extractedCbz.entries.map((e) => e.name),
      ['2.jpg', '10.jpg']
    );

    // Reextração de imagens da spine de um EPUB gerado
    const epub = await buildFixedLayoutMangaEpub([
      { bytes: makeFakeGrayJpeg(32), mimeType: 'image/jpeg', width: 1072, height: 1448 },
      { bytes: makeFakeGrayJpeg(32), mimeType: 'image/jpeg', width: 1072, height: 1448 },
    ]);
    const extractedEpub = await extractImagesFromEpub(epub.bytes);
    assert.equal(extractedEpub.ok, true);
    assert.equal(extractedEpub.entries.length, 2);
  });

  it('junta capítulos em volume com TOC automático, divide em partes por tamanho e gera relatório exato', async () => {
    assert.equal(deriveChapterTitleFromFileName('001.cbz', 1), 'Capítulo 1');
    assert.equal(deriveChapterTitleFromFileName('[Scan] Arco da Floresta.cbz', 2), 'Arco da Floresta');
    assert.deepEqual(
      buildFallbackTocEntries(25, 10).map((e) => e.title),
      ['Página 1', 'Página 10', 'Página 20']
    );

    // Capítulo 1 com 1 página retrato + 1 página dupla (spread) e Capítulo 2 com 2 páginas
    const portrait = makeTestLuminance(100, 140, 255, 45);
    const spread = makeTestLuminance(240, 140, 255, 60); // width > 1.15 * height
    const blank = new Uint8ClampedArray(100 * 140).fill(254);

    const merged = await convertMangaForKindle(
      [
        {
          name: 'Cap 01 - Chegada.cbz',
          luminancePages: [
            { name: '01.jpg', luminance: portrait, width: 100, height: 140 },
            { name: '02.jpg', luminance: spread, width: 240, height: 140 },
          ],
        },
        {
          name: '002.cbz',
          luminancePages: [
            { name: '03.jpg', luminance: blank, width: 100, height: 140 },
            { name: '04.jpg', luminance: portrait, width: 100, height: 140 },
          ],
        },
      ],
      {
        mergeChapters: true,
        outputFormat: 'epub',
        presetId: 'manga-bw-clean',
        metadata: { series: 'Vinland Saga', volume: '1', author: 'Makoto Yukimura' },
        encodeImage: mockEncodeGray,
        splitLargeParts: true,
        // Força divisão em 2 partes com limite pequeno para teste
        maxPartBytes: 22 * 1024,
      }
    );

    assert.equal(merged.ok, true);
    assert.equal(merged.report.inputPages, 4);
    assert.equal(merged.report.spreadsSplit, 1);
    assert.equal(merged.report.outputPages, 5, '4 páginas de entrada + 1 spread dividido = 5 páginas finais');
    assert.equal(merged.report.blankPagesFound, 1);
    assert.equal(merged.report.removedPagesCount, 0, 'Não apaga páginas em branco por padrão');
    assert.ok(merged.outputs.length >= 2, 'Deve dividir em partes quando ultrapassa maxPartBytes');
    assert.match(merged.outputs[0].fileName, /Parte 1 de \d+/);

    // Verifica TOC com os 2 capítulos quando não dividido
    const singlePart = splitPagesIntoParts(
      [0, 1, 2, 3].map(() => ({ bytes: makeFakeGrayJpeg(100) })),
      {
        tocEntries: [
          { title: 'Cap 01 - Chegada', pageIndex: 0 },
          { title: 'Capítulo 2', pageIndex: 2 },
        ],
        maxPartBytes: 1024 * 1024,
      }
    );
    assert.equal(singlePart.length, 1);
    assert.equal(singlePart[0].tocEntries.length, 2);
  });

  it('executa fila de lote com cancelamento individual, AbortSignal global, relatório .txt e busca no catálogo', async () => {
    const portrait = makeTestLuminance(80, 120, 255, 50);
    const jobs = [
      {
        name: 'Vol 01.cbz',
        luminancePages: [{ name: '1.jpg', luminance: portrait, width: 80, height: 120 }],
        metadata: { series: 'Monster', volume: '1' },
      },
      {
        name: 'Vol 02.cbz',
        luminancePages: [{ name: '1.jpg', luminance: portrait, width: 80, height: 120 }],
        metadata: { series: 'Monster', volume: '2' },
      },
    ];

    // Cancela apenas o 2º item da fila
    const batch = await convertMangaBatchQueue(jobs, {
      zipName: 'Monster Kindle',
      includeReportTxt: true,
      isItemCancelled: (idx) => idx === 1,
      encodeImage: mockEncodeGray,
    });
    assert.equal(batch.ok, true);
    assert.equal(batch.succeededCount, 1);
    assert.equal(batch.cancelled.length, 1);
    const batchZip = await JSZip.loadAsync(batch.bytes);
    assert.ok(batchZip.file('relatorio-conversao.txt'));
    const reportTxt = await batchZip.file('relatorio-conversao.txt').async('string');
    assert.match(reportTxt, /OMNIPRISM — RELATÓRIO DE CONVERSÃO/);

    // AbortSignal global aborta imediatamente com AbortError
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => convertMangaBatchQueue(jobs, { signal: controller.signal, encodeImage: mockEncodeGray }),
      (err) => err?.name === 'AbortError'
    );

    // Preencher metadados pelo catálogo
    const matches = matchCatalogWorkForManga(
      [
        { id: 'w1', title: 'Monster', author: 'Naoki Urasawa', domain: 'reading' },
        { id: 'w2', title: 'Blade Runner', author: 'Ridley Scott', domain: 'cinema' },
      ],
      'Monster Vol 03.cbz'
    );
    assert.equal(matches.length, 1);
    assert.equal(matches[0].workId, 'w1');
    assert.equal(matches[0].author, 'Naoki Urasawa');
  });
});
