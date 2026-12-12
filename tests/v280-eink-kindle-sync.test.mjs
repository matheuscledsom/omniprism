import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import JSZip from 'jszip';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import {
  EINK_OPTIMIZER_PROFILES,
  XTEINK_DEVICE_PROFILE,
} from '../src/config/xteinkProfile.js';
import {
  buildXteinkOutputFileName,
  cleanEpubCssForEink,
  optimizeCollectionEpubsToZip,
  optimizeEpubForXteink,
  sanitizeFat32Filename,
} from '../src/lib/xteinkOptimizer.js';
import {
  computeKindleClippingHash,
  computeKindleProgressPatch,
  mergeKindleClippingsIdempotent,
  parseKindleClippings,
} from '../src/services/kindleClippings.js';
import {
  matchKindleVocabToBooks,
  mergeVocabularyEntries,
  parseKindleVocabDb,
  parseKindleVocabInput,
  parseKindleVocabTextList,
} from '../src/services/kindleVocabImporter.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

async function buildSampleEpubBytes({ title = 'Grande Sertão: Veredas', includeNcx = false } = {}) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`
  );

  const ncxItem = includeNcx
    ? '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />'
    : '';
  const spineAttr = includeNcx ? ' toc="ncx"' : '';

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:12345678-1234-1234-1234-1234567890ab</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>Guimarães Rosa</dc:creator>
    <dc:language>pt-BR</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
    ${ncxItem}
    <item id="ch1" href="Text/cap1.xhtml" media-type="application/xhtml+xml" />
    <item id="css1" href="Styles/main.css" media-type="text/css" />
    <item id="font1" href="Fonts/heavy.ttf" media-type="font/ttf" />
    <item id="img1" href="Images/Capítulo 1 (capa).png" media-type="image/png" properties="cover-image" />
  </manifest>
  <spine${spineAttr}>
    <itemref idref="ch1" />
  </spine>
</package>`
  );

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>Sumário</title></head>
  <body><nav epub:type="toc"><ol><li><a href="Text/cap1.xhtml">Capítulo 1</a></li></ol></nav></body>
</html>`
  );

  zip.file(
    'OEBPS/Styles/main.css',
    `@font-face { font-family: Heavy; src: url('../Fonts/heavy.ttf'); }
body { -webkit-hyphens: auto; mso-bidi-font-size: 12pt; position: fixed; display: grid; font-weight: 400; }
em { font-style: italic; }
strong { font-weight: 700; }
h1 { font-size: 1.5em; margin-bottom: 1em; }
p { text-align: justify; line-height: 1.6; float: left; }`
  );

  zip.file(
    'OEBPS/Text/cap1.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Capítulo 1</title><link rel="stylesheet" href="../Styles/main.css" /></head>
  <body><h1>Nonada</h1><p><em>Travessia</em> e <strong>sertão</strong>.</p><img src="../Images/Capítulo 1 (capa).png" alt="Capa" /></body>
</html>`
  );

  zip.file('OEBPS/Fonts/heavy.ttf', new Uint8Array(2048));
  zip.file('OEBPS/Images/Capítulo 1 (capa).png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]));

  return zip.generateAsync({ type: 'uint8array' });
}

// Helper: constrói um banco SQLite 3 mínimo real em memória (4096 bytes/página)
function encodeVarint(val) {
  const out = [];
  let n = Number(val) >>> 0;
  if (n < 0x80) return [n];
  const stack = [n & 0x7f];
  n >>>= 7;
  while (n > 0) {
    stack.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  while (stack.length) out.push(stack.pop());
  return out;
}

function encodeSqliteRecord(fields) {
  const headerBytes = [];
  const bodyBytes = [];
  const te = new TextEncoder();

  for (const field of fields) {
    if (field === null || field === undefined) {
      headerBytes.push(0);
    } else if (typeof field === 'number') {
      if (field === 0) headerBytes.push(8);
      else if (field === 1) headerBytes.push(9);
      else if (field >= -128 && field <= 127) {
        headerBytes.push(1);
        bodyBytes.push(field & 0xff);
      } else {
        headerBytes.push(4);
        bodyBytes.push((field >>> 24) & 0xff, (field >>> 16) & 0xff, (field >>> 8) & 0xff, field & 0xff);
      }
    } else {
      const encoded = te.encode(String(field));
      headerBytes.push(...encodeVarint(encoded.length * 2 + 13));
      bodyBytes.push(...encoded);
    }
  }

  let hSizeLen = 1;
  if (headerBytes.length + 1 >= 128) hSizeLen = 2;
  const fullHeader = [...encodeVarint(headerBytes.length + hSizeLen), ...headerBytes];
  return new Uint8Array([...fullHeader, ...bodyBytes]);
}

function writeLeafTablePage(pageBuf, rows, isPageOne = false) {
  const pageSize = pageBuf.length;
  const btreeOff = isPageOne ? 100 : 0;
  pageBuf[btreeOff] = 0x0d; // Leaf table b-tree
  pageBuf[btreeOff + 3] = (rows.length >>> 8) & 0xff;
  pageBuf[btreeOff + 4] = rows.length & 0xff;

  let contentCursor = pageSize;
  const ptrs = [];
  rows.forEach((fields, idx) => {
    const rec = encodeSqliteRecord(fields);
    const cell = new Uint8Array([
      ...encodeVarint(rec.length),
      ...encodeVarint(idx + 1),
      ...rec,
    ]);
    contentCursor -= cell.length;
    pageBuf.set(cell, contentCursor);
    ptrs.push(contentCursor);
  });

  pageBuf[btreeOff + 5] = (contentCursor >>> 8) & 0xff;
  pageBuf[btreeOff + 6] = contentCursor & 0xff;
  ptrs.forEach((ptr, idx) => {
    const pos = btreeOff + 8 + idx * 2;
    pageBuf[pos] = (ptr >>> 8) & 0xff;
    pageBuf[pos + 1] = ptr & 0xff;
  });
}

function buildSyntheticKindleVocabDb() {
  const pageSize = 4096;
  const db = new Uint8Array(pageSize * 4);
  const magic = new TextEncoder().encode('SQLite format 3\0');
  db.set(magic, 0);
  db[16] = (pageSize >>> 8) & 0xff;
  db[17] = pageSize & 0xff;
  db[18] = 1;
  db[19] = 1;
  db[21] = 64;
  db[22] = 32;
  db[23] = 32;
  // UTF-8 encoding (1) at offset 56..59
  db[59] = 1;

  // Page 1: sqlite_master
  writeLeafTablePage(
    db.subarray(0, pageSize),
    [
      ['table', 'WORDS', 'WORDS', 2, 'CREATE TABLE WORDS (id TEXT, word TEXT, stem TEXT, lang TEXT, timestamp INTEGER)'],
      ['table', 'BOOK_INFO', 'BOOK_INFO', 3, 'CREATE TABLE BOOK_INFO (id TEXT, title TEXT, authors TEXT)'],
      ['table', 'LOOKUPS', 'LOOKUPS', 4, 'CREATE TABLE LOOKUPS (id TEXT, word_key TEXT, book_key TEXT, usage TEXT, timestamp INTEGER)'],
    ],
    true
  );

  // Page 2: WORDS
  writeLeafTablePage(db.subarray(pageSize, pageSize * 2), [
    ['pt:nonada', 'nonada', 'nonada', 'pt', 1733500000],
    ['en:petrichor', 'petrichor', 'petrichor', 'en', 1733500500],
  ]);

  // Page 3: BOOK_INFO
  writeLeafTablePage(db.subarray(pageSize * 2, pageSize * 3), [
    ['bk1', 'Grande Sertão: Veredas', 'Guimarães Rosa'],
    ['bk2', 'Dune', 'Frank Herbert'],
  ]);

  // Page 4: LOOKUPS
  writeLeafTablePage(db.subarray(pageSize * 3, pageSize * 4), [
    ['lk1', 'pt:nonada', 'bk1', 'Nonada. Tiros que o senhor ouviu foram de briga de homem não.', 1733500000],
    ['lk2', 'en:petrichor', 'bk2', 'The scent of petrichor rose across the desert basin.', 1733500500],
  ]);

  return db;
}

describe('v2.8.0 Parte A — Perfis Xteink X4 Pro, Kindle e Kobo + FAT32 + Lote .zip', () => {
  it('aplica corretamente os 3 perfis (480px cinza/fontes, 800px Kindle NCX+NAV, 1024px Kobo) e alerta de MB', async () => {
    const epubBytes = await buildSampleEpubBytes({ includeNcx: false });

    const seenXteink = [];
    const resXteink = await optimizeEpubForXteink(epubBytes, {
      fileName: 'Grande Sertão: Veredas?.epub',
      profileId: 'xteink',
      fat32Safe: true,
      maxMbThreshold: 0.0001, // força disparo de alerta de teto
      imageProcessor: async (bytes, _mime, opts) => {
        seenXteink.push(opts);
        return { processed: true, bytes: new Uint8Array([255, 216, 255, 217]), mimeType: 'image/jpeg' };
      },
    });

    assert.equal(resXteink.ok, true);
    assert.equal(resXteink.fileName, 'Grande Sertao Veredas.xteink.epub');
    assert.equal(seenXteink[0].maxWidth, 480);
    assert.equal(seenXteink[0].grayscale, true);
    assert.equal(resXteink.report.removedFontsCount, 1);
    assert.equal(resXteink.report.exceedsSizeLimit, true);
    assert.ok(resXteink.report.sizeWarningMessage.includes('ultrapassa'));
    assert.ok(resXteink.report.normalizedPathsCount >= 1);

    const outXteinkZip = await JSZip.loadAsync(resXteink.bytes);
    assert.equal(Boolean(outXteinkZip.file('OEBPS/Fonts/heavy.ttf')), false);
    assert.ok(outXteinkZip.file('OEBPS/Images/capitulo-1-capa.jpg'));
    const xteinkCss = await outXteinkZip.file('OEBPS/Styles/main.css').async('string');
    assert.ok(!xteinkCss.includes('@font-face'));
    assert.ok(!xteinkCss.includes('position: fixed'));
    assert.ok(xteinkCss.includes('font-style: italic'));
    assert.ok(xteinkCss.includes('font-weight: 700'));

    // Perfil Kindle (800px, preserva/sintetiza NCX + NAV, remove CSS proprietário quebrado)
    const seenKindle = [];
    const resKindle = await optimizeEpubForXteink(epubBytes, {
      fileName: 'Grande Sertão.epub',
      profileId: 'kindle',
      imageProcessor: async (_bytes, _mime, opts) => {
        seenKindle.push(opts);
        return { processed: true, bytes: new Uint8Array([255, 216, 255, 217]), mimeType: 'image/jpeg' };
      },
    });
    assert.equal(resKindle.ok, true);
    assert.equal(resKindle.fileName, 'Grande Sertão.kindle.epub');
    assert.equal(seenKindle[0].maxWidth, 800);
    assert.equal(seenKindle[0].grayscale, false);
    assert.equal(resKindle.report.tocPreserved, true);
    const outKindleZip = await JSZip.loadAsync(resKindle.bytes);
    assert.ok(outKindleZip.file('OEBPS/toc.ncx'), 'Perfil Kindle deve garantir toc.ncx compatível');
    const kindleOpf = await outKindleZip.file('OEBPS/content.opf').async('string');
    assert.match(kindleOpf, /toc="ncx"/);
    assert.match(kindleOpf, /properties="[^"]*nav/);
    const kindleCss = await outKindleZip.file('OEBPS/Styles/main.css').async('string');
    assert.ok(!kindleCss.includes('-webkit-hyphens'));
    assert.ok(!kindleCss.includes('mso-bidi'));
    assert.ok(!kindleCss.includes('position: fixed'));
    assert.ok(kindleCss.includes('line-height: 1.6'));

    // Perfil Kobo (1024px)
    const seenKobo = [];
    const resKobo = await optimizeEpubForXteink(epubBytes, {
      fileName: 'Livro.epub',
      profileId: 'kobo',
      imageProcessor: async (_bytes, _mime, opts) => {
        seenKobo.push(opts);
        return { processed: true, bytes: new Uint8Array([255, 216, 255, 217]), mimeType: 'image/jpeg' };
      },
    });
    assert.equal(resKobo.ok, true);
    assert.equal(resKobo.fileName, 'Livro.eink.epub');
    assert.equal(seenKobo[0].maxWidth, 1024);
    assert.equal(seenKobo[0].grayscale, false);
    assert.equal(Object.keys(EINK_OPTIMIZER_PROFILES).length, 3);
  });

  it('sanitiza nomes para cartão SD (FAT32) e exporta coleção em lote num único .zip', async () => {
    assert.equal(
      sanitizeFat32Filename('Ação: O Retorno / Parte * 1? "Final" <2026>...', { asciiOnly: true }),
      'Acao O Retorno Parte 1 Final 2026'
    );
    assert.equal(sanitizeFat32Filename('CON', { asciiOnly: true }), 'CON_book');
    assert.equal(
      buildXteinkOutputFileName('Coração/Sertão: Vol.1.epub', { profileId: 'xteink', fat32Safe: true }),
      'Coracao Sertao Vol.1.xteink.epub'
    );

    const cssClean = cleanEpubCssForEink('p { -webkit-box-flex: 1; position: fixed; line-height: 1.5; }', {
      mode: 'kindle',
    });
    assert.ok(!cssClean.css.includes('-webkit-box-flex'));
    assert.ok(!cssClean.css.includes('position: fixed'));
    assert.ok(cssClean.css.includes('line-height: 1.5'));

    const epubA = await buildSampleEpubBytes({ title: 'Sertão: Livro I' });
    const epubB = await buildSampleEpubBytes({ title: 'Ação/Aventura?' });
    const zipOutcome = await optimizeCollectionEpubsToZip(
      [
        { title: 'Sertão: Livro I', fileName: 'Sertão: Livro I.epub', bytes: epubA },
        { title: 'Ação/Aventura?', fileName: 'Ação/Aventura?.epub', bytes: epubB },
      ],
      {
        collectionName: 'Clássicos: 2026',
        profileId: 'xteink',
        fat32Safe: true,
        imageProcessor: async (bytes) => ({ processed: false, bytes }),
      }
    );

    assert.equal(zipOutcome.ok, true);
    assert.equal(zipOutcome.succeededCount, 2);
    assert.equal(zipOutcome.fileName, 'Classicos 2026-xteink.zip');
    const bundle = await JSZip.loadAsync(zipOutcome.bytes);
    const names = Object.keys(bundle.files);
    assert.ok(names.includes('Sertao Livro I.xteink.epub'));
    assert.ok(names.includes('Acao Aventura.xteink.epub'));
  });
});

describe('v2.8.0 Parte A — Sincronia Inteligente Kindle (Hash Idempotente, Progresso e Vocabulário)', () => {
  it('deduplica reimportações futuras de My Clippings.txt por hash determinístico sem duplicar antigos', () => {
    const firstExport = `Dom Casmurro (Machado de Assis)
- Seu destaque ou posição 120-124 | Adicionado: sexta-feira, 10 de janeiro de 2026 20:10:00

Olhos de cigana oblíqua e dissimulada.
==========
Dom Casmurro (Machado de Assis)
- Sua nota na posição 250 | Adicionado: sábado, 11 de janeiro de 2026 09:00:00

Relação com o narrador não confiável.
==========`;

    const monthsLaterExport = `${firstExport}
Dom Casmurro (Machado de Assis)
- Seu destaque ou posição 980-990 | Adicionado: domingo, 15 de março de 2026 22:15:00

O resto é saber se a Capitu da praia da Glória já estava dentro da de Matacavalos.
==========`;

    const parsed1 = parseKindleClippings(firstExport);
    assert.equal(parsed1.ok, true);
    assert.equal(parsed1.books[0].entries.length, 2);
    assert.ok(parsed1.books[0].entries.every((e) => e.clippingHash?.startsWith('kc_')));
    // Posição do Kindle continua sem virar número de página
    assert.ok(parsed1.books[0].entries.every((e) => e.page === null));

    // Simula destaques antigos salvos sem clippingHash (migração natural)
    const legacyStored = parsed1.books[0].entries.map((e) => ({ ...e, clippingHash: '' }));
    const parsed2 = parseKindleClippings(monthsLaterExport);
    const merged = mergeKindleClippingsIdempotent(legacyStored, parsed2.books[0].entries, {
      normalizedTitle: parsed2.books[0].normalizedTitle,
    });

    assert.equal(merged.addedCount, 1, 'Deve importar APENAS o 1 destaque novo');
    assert.equal(merged.skippedDuplicatesCount, 2, 'Deve ignorar os 2 itens antigos');
    assert.equal(merged.merged.length, 3);

    // Determinismo do hash
    const h1 = computeKindleClippingHash({
      normalizedTitle: 'dom casmurro',
      location: '120-124',
      text: 'Olhos de cigana oblíqua e dissimulada.',
    });
    const h2 = computeKindleClippingHash({
      normalizedTitle: 'dom casmurro',
      location: '120-124',
      text: '  Olhos de cigana obliqua e dissimulada. ',
    });
    assert.equal(h1, h2);
  });

  it('extrai última localização (Loc.) e atualiza progresso/status (Lendo ou Concluído >= 98%)', () => {
    const midFixture = `Duna (Frank Herbert)
- Your Highlight on Location 400-410 | Added on Monday, February 10, 2026 10:00:00 AM

Fear is the mind-killer.
==========
Duna (Frank Herbert)
- Your Highlight on Location 2390-2400 | Added on Tuesday, February 11, 2026 11:00:00 AM

The spice must flow.
==========`;

    const parsedMid = parseKindleClippings(midFixture);
    assert.equal(parsedMid.books[0].progressSignal.maxLocation, 2400);

    const midPatch = computeKindleProgressPatch(
      parsedMid.books[0],
      { id: 'b1', progressPct: 10, totalLocations: 4000, totalPages: 500, status: 'reading' },
      { linkedWork: { id: 'w1', totalPages: 500 } }
    );
    assert.equal(midPatch.canUpdate, true);
    assert.equal(midPatch.progressPct, 60);
    assert.equal(midPatch.isCompleted, false);
    assert.equal(midPatch.bookPatch.status, 'reading');
    assert.equal(midPatch.workPatch.status, 'playing');

    // >= 98% marca como concluído na Biblioteca e no Catálogo
    const endFixture = `Duna (Frank Herbert)
- Your Highlight on Location 3940-3950 | Added on Sunday, February 20, 2026 11:00:00 PM

History will call us wives.
==========`;
    const parsedEnd = parseKindleClippings(endFixture);
    const endPatch = computeKindleProgressPatch(
      parsedEnd.books[0],
      { id: 'b1', progressPct: 60, totalLocations: 4000, totalPages: 500, status: 'reading' },
      { linkedWork: { id: 'w1', totalPages: 500 } }
    );
    assert.equal(endPatch.canUpdate, true);
    assert.equal(endPatch.progressPct, 100);
    assert.equal(endPatch.isCompleted, true);
    assert.equal(endPatch.bookPatch.status, 'completed');
    assert.equal(endPatch.workPatch.status, 'completed');
    assert.ok(endPatch.bookPatch.firstCompletedAt);
    assert.ok(endPatch.workPatch.firstCompletedAt);

    // Fallback via totalPages (~16 locs/pág)
    const fallbackPatch = computeKindleProgressPatch(
      parsedMid.books[0],
      { id: 'b1', progressPct: 0, totalPages: 300, status: 'unread' }
    );
    assert.equal(fallbackPatch.canUpdate, true);
    assert.equal(fallbackPatch.estimatedFromPages, true);
    assert.equal(fallbackPatch.progressPct, 50);
  });

  it('lê vocab.db SQLite 3 binário em JS puro e listas CSV/TSV, salvando palavras + contexto no Vocabulário do livro', async () => {
    const sqliteBytes = buildSyntheticKindleVocabDb();
    const parsedDb = parseKindleVocabDb(sqliteBytes);
    assert.equal(parsedDb.ok, true);
    assert.equal(parsedDb.entries.length, 2);

    const nonada = parsedDb.entries.find((e) => e.word === 'nonada');
    assert.ok(nonada);
    assert.ok(nonada.context.includes('Tiros que o senhor ouviu'));
    assert.equal(nonada.bookTitle, 'Grande Sertão: Veredas');

    const viaUnified = await parseKindleVocabInput(sqliteBytes, 'vocab.db');
    assert.equal(viaUnified.ok, true);
    assert.equal(viaUnified.entries.length, 2);

    const csvParsed = parseKindleVocabTextList(
      `word,context,book,definition\n"efêmero","Tudo era efêmero naquela tarde.","Grande Sertão: Veredas","Passageiro, breve"`
    );
    assert.equal(csvParsed.ok, true);
    assert.equal(csvParsed.entries[0].word, 'efêmero');
    assert.equal(csvParsed.entries[0].definition, 'Passageiro, breve');

    // Vincula e deduplica no vocabulário da obra correspondente
    const libraryBooks = [
      { id: 'book-gs', title: 'Grande Sertão: Veredas', vocabulary: [] },
      {
        id: 'book-dune',
        title: 'Dune',
        vocabulary: [{ id: 'existing-1', word: 'petrichor', definition: 'Cheiro de chuva' }],
      },
    ];
    const matched = matchKindleVocabToBooks(parsedDb.books, libraryBooks);
    assert.equal(matched.matched.length, 2);

    const gsMatch = matched.matched.find((m) => m.book.id === 'book-gs');
    assert.equal(gsMatch.addedCount, 1);
    assert.equal(gsMatch.vocabulary[0].word, 'nonada');
    assert.ok(gsMatch.vocabulary[0].context.includes('Nonada'));

    const duneMatch = matched.matched.find((m) => m.book.id === 'book-dune');
    assert.equal(duneMatch.addedCount, 0);
    assert.equal(duneMatch.skippedDuplicatesCount, 1);

    const extraMerge = mergeVocabularyEntries(gsMatch.vocabulary, csvParsed.entries);
    assert.equal(extraMerge.addedCount, 1);
    assert.equal(extraMerge.vocabulary.length, 2);
  });

  it('respeita invariantes de lazy-load, zero nome de modelo hardcoded na UI, v2.7.4 e DB v6', () => {
    const toolsSrc = fs.readFileSync(path.join(ROOT, 'src/components/LibraryToolsSheets.jsx'), 'utf8');
    const libSrc = fs.readFileSync(path.join(ROOT, 'src/components/MyLibrarySection.jsx'), 'utf8');
    assert.equal(toolsSrc.includes(XTEINK_DEVICE_PROFILE.modelName), false);
    assert.equal(libSrc.includes(XTEINK_DEVICE_PROFILE.modelName), false);
    assert.ok(toolsSrc.includes('EINK_OPTIMIZER_PROFILE_OPTIONS'));
    assert.ok(toolsSrc.includes('KindleSyncSheet'));
    assert.ok(libSrc.includes('AUTO_OPTIMIZE_IMPORT_STORAGE_KEY'));

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.10.0');
    assert.equal(RELATIONAL_DB_VERSION, 6);
  });
});
