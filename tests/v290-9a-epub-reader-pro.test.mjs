import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import JSZip from 'jszip';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import {
  READER_PRO_FALLBACK_WPM,
  buildInteractiveTocEntries,
  createReaderBookmarkRecord,
  extractBookmarkExcerpt,
  formatChapterProgressBarLine,
  resolveEffectiveReadingWpm,
  splitSearchSnippetParts,
} from '../src/lib/readerProHelpers.js';
import { exportSignedBackupPayload } from '../src/services/backupEngine.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import { openEpubDocument } from '../src/services/epubEngine.js';

async function buildSampleEpubBlob() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:epub-pro-9a</dc:identifier>
    <dc:title>Crônicas de Arrakis</dc:title>
    <dc:creator>Frank Herbert</dc:creator>
    <dc:language>pt-BR</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`
  );
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>
  <nav epub:type="toc">
    <ol>
      <li><a href="ch1.xhtml">Prólogo no Deserto</a></li>
      <li><a href="ch2.xhtml">A Água da Vida</a></li>
      <li><a href="ch3.xhtml">Tempestade de Coriolis</a></li>
    </ol>
  </nav>
</body>
</html>`
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Prólogo no Deserto</h1><p>${'As dunas vermelhas guardavam a especiaria milenar sob o sol implacável. '.repeat(30)}</p></body></html>`
  );
  zip.file(
    'OEBPS/ch2.xhtml',
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>A Água da Vida</h1><p>${'A água sagrada despertava a memória ancestral em cada gota cristalina. '.repeat(35)}</p></body></html>`
  );
  zip.file(
    'OEBPS/ch3.xhtml',
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Tempestade de Coriolis</h1><p>${'O vento cortante atravessava os cânions rochosos durante a madrugada. '.repeat(25)}</p></body></html>`
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('v2.9.0 Etapa 9A — Leitor EPUB Pro (TOC, Busca In-Book, Tempo Restante e Marcadores)', () => {
  it('1. Extrai sumário TOC real e calcula capítulo atual, % concluída e tempo restante (fallback 220 WPM e ritmo real)', async () => {
    const epubBytes = await buildSampleEpubBlob();
    const doc = await openEpubDocument(epubBytes);
    assert.equal(doc.hasNativeToc, true);
    assert.equal(doc.chapterCount, 3);
    assert.deepEqual(
      doc.toc.map((t) => t.label),
      ['Prólogo no Deserto', 'A Água da Vida', 'Tempestade de Coriolis']
    );

    // Sem histórico suficiente (< 3 sessões) usa fallback 220 WPM
    const fallbackSpeed = resolveEffectiveReadingWpm([
      { activeMs: 60_000, wordsRead: 300 },
    ]);
    assert.equal(fallbackSpeed.wpm, READER_PRO_FALLBACK_WPM);
    assert.equal(fallbackSpeed.wpm, 220);
    assert.equal(fallbackSpeed.isFallback, true);

    // Com >= 3 sessões válidas calcula WPM real
    const realSpeed = resolveEffectiveReadingWpm([
      { activeMs: 600_000, wordsRead: 2800 },
      { activeMs: 300_000, wordsRead: 1400 },
      { activeMs: 300_000, wordsRead: 1400 },
    ]);
    assert.equal(realSpeed.isFallback, false);
    assert.equal(realSpeed.wpm, 280);

    const ch1 = await doc.loadChapter(1);
    const tocModel = buildInteractiveTocEntries({
      toc: doc.toc,
      chapterCharLengths: doc.getChapterCharLengths(),
      chapterWordCounts: [440, 660, 440],
      currentChapterIndex: 1,
      currentCharOffset: Math.round(ch1.charLength * 0.5),
      wpm: 220,
    });
    assert.equal(tocModel.currentChapterNumber, 2);
    assert.equal(tocModel.totalChapters, 3);
    assert.equal(tocModel.entries[0].isCompleted, true);
    assert.equal(tocModel.entries[1].isActive, true);
    assert.equal(tocModel.entries[1].chapterPct, 50);
    assert.equal(tocModel.entries[2].isCompleted, false);
    assert.equal(Math.round(tocModel.chapterRemainingMin * 10) / 10, 1.5);
    assert.equal(Math.round(tocModel.bookRemainingMin * 10) / 10, 3.5);

    const footerLine = formatChapterProgressBarLine({
      currentChapterIndex: 1,
      totalChapters: 3,
      chapterRemainingMin: 4,
      progressPct: 50,
    });
    assert.equal(footerLine, 'Cap. 2/3 · ~4 min restantes · 50%');

    doc.destroy();
  });

  it('2. Busca in-book encontra ocorrências por capítulo + contexto e destaca termo ignorando acento/caixa', async () => {
    const epubBytes = await buildSampleEpubBlob();
    const doc = await openEpubDocument(epubBytes);

    const hits = await doc.searchBook('agua sagrada');
    assert.ok(hits.length > 0);
    assert.equal(hits[0].chapterIndex, 1);
    assert.equal(hits[0].chapterTitle, 'A Água da Vida');
    assert.ok(hits[0].charOffset >= 0);

    const parts = splitSearchSnippetParts(hits[0].snippet, 'agua sagrada');
    assert.ok(parts.some((p) => p.matched && /água sagrada/i.test(p.text)));

    // Pré-carregamento em idle do próximo capítulo retorna cancelador seguro
    const cancelPreload = doc.preloadNextChapterIdle(0);
    assert.equal(typeof cancelPreload, 'function');
    cancelPreload();
    doc.destroy();
  });

  it('3. Marcadores rápidos salvam CFI/capítulo, trecho inicial e timestamp com ida e volta no Backup v2 (DB v6)', async () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    const sampleText =
      'No coração do deserto profundo, o vento noturno carregava o aroma adocicado da especiaria por léguas incontáveis.';
    const excerpt = extractBookmarkExcerpt(sampleText, 0, 72);
    assert.ok(excerpt.startsWith('No coração do deserto profundo'));
    assert.ok(excerpt.length <= 75);

    const bm = createReaderBookmarkRecord({
      id: 'bm-arrakis-1',
      locator: { kind: 'epub', chapterIndex: 1, charOffset: 120 },
      cfi: 'epubcfi(/6/4!/4/2/1:120)',
      chapterIndex: 1,
      chapterTitle: 'A Água da Vida',
      page: 42,
      plainText: sampleText,
      charOffset: 0,
      engine: 'omniprism',
      createdAt: '2026-12-06T16:55:00.000Z',
    });
    assert.equal(bm.chapterTitle, 'A Água da Vida');
    assert.equal(bm.cfi, 'epubcfi(/6/4!/4/2/1:120)');
    assert.ok(bm.excerpt.length > 10);

    const db = buildCodiceDatabase({
      items: [],
      bookFiles: [
        {
          id: 'book-9a',
          title: 'Crônicas de Arrakis',
          author: 'Frank Herbert',
          format: 'epub',
          bookmarks: [bm],
        },
      ],
    });
    const signed = await exportSignedBackupPayload(db);
    const hydrated = hydrateAppSnapshotFromDatabase(signed);
    assert.equal(hydrated.bookFiles[0].bookmarks.length, 1);
    assert.equal(hydrated.bookFiles[0].bookmarks[0].id, 'bm-arrakis-1');
    assert.equal(hydrated.bookFiles[0].bookmarks[0].cfi, 'epubcfi(/6/4!/4/2/1:120)');
    assert.equal(hydrated.bookFiles[0].bookmarks[0].excerpt, bm.excerpt);

    const readerSrc = fs.readFileSync(
      path.resolve('src/components/EinkReaderModal.jsx'),
      'utf8'
    );
    assert.match(readerSrc, /reader-toc-summary/);
    assert.match(readerSrc, /reader-search-hit-mark/);
    assert.match(readerSrc, /reader-chapter-footer/);
    assert.match(readerSrc, /NativeGroupedList/);
  });
});
