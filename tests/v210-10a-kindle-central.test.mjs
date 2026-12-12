import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import JSZip from 'jszip';
import {
  KINDLE_USB_PATHS,
  buildAutoCatalogWorkFromKindle,
  buildKindleCleanFileName,
  classifyKindleSyncFiles,
  findPrimaryKindleDevice,
  matchKindleBookToCatalog,
  normalizeKindleFuzzyTitle,
  prepareEpubForKindle,
  reconcileKindleBookProgress,
  updateKindleDeviceSyncStats,
} from '../src/lib/kindleSyncHub.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import {
  mergeKindleClippingsIdempotent,
  parseKindleClippings,
} from '../src/services/kindleClippings.js';
import {
  mergeVocabularyEntries,
  parseKindleVocabInput,
} from '../src/services/kindleVocabImporter.js';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';

const ROOT = process.cwd();

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

async function buildMinimalEpubWithoutToc({ title = 'Duna', author = 'Frank Herbert' } = {}) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:11111111-2222-4333-8444-555555555555</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml" />
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml" />
  </manifest>
  <spine>
    <itemref idref="ch1" />
    <itemref idref="ch2" />
  </spine>
</package>`
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cap 1</title></head><body><h1>Capítulo 1</h1><p>Arrakis é um planeta desértico.</p></body></html>`
  );
  zip.file(
    'OEBPS/ch2.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cap 2</title></head><body><h1>Capítulo 2</h1><p>A especiaria deve fluir.</p></body></html>`
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('OMNIPRISM v2.10.0 — Etapa 10A: Central Kindle (Send-to-Kindle, Pareamento Fuzzy e Sync Unificada)', () => {
  it('1. Prepara EPUB compatível com Send-to-Kindle sintetizando TOC NCX + NAV, dc:language e nome limpo "Autor - Titulo.epub"', async () => {
    const cleanName = buildKindleCleanFileName({
      title: 'Duna: Edição Definitiva?',
      author: 'Frank/Herbert',
    });
    assert.equal(cleanName, 'Frank Herbert - Duna Edição Definitiva.epub');

    const rawEpub = await buildMinimalEpubWithoutToc({ title: 'Duna', author: 'Frank Herbert' });
    const prepared = await prepareEpubForKindle(rawEpub, {
      title: 'Duna',
      author: 'Frank Herbert',
      fileName: 'duna_raw.epub',
    });

    assert.equal(prepared.ok, true);
    assert.equal(prepared.outputFileName, 'Frank Herbert - Duna.epub');
    assert.equal(prepared.sendToKindleReady, true);
    assert.equal(prepared.report.hasNcx, true);
    assert.equal(prepared.report.hasNav, true);
    assert.ok(prepared.sizeMbLabel);

    const outZip = await JSZip.loadAsync(prepared.bytes);
    assert.ok(outZip.file('OEBPS/toc.ncx'), 'Deve gerar toc.ncx válido para Send to Kindle');
    assert.ok(outZip.file('OEBPS/nav.xhtml'), 'Deve gerar nav.xhtml EPUB 3 válido para Send to Kindle');
    const opfOut = await outZip.file('OEBPS/content.opf').async('string');
    assert.match(opfOut, /<dc:language>pt-BR<\/dc:language>/);
    assert.match(opfOut, /properties="nav"/);
    assert.match(opfOut, /application\/x-dtbncx\+xml/);
  });

  it('2. Pareamento fuzzy normaliza subtítulo, edição entre parênteses, acentos e artigos iniciais; auto-catalogação cria obra + registro local', () => {
    assert.equal(
      normalizeKindleFuzzyTitle('O Nome do Vento: A Crônica do Matador do Rei (Edição Especial) (Patrick Rothfuss)'),
      'nome do vento'
    );
    assert.equal(
      normalizeKindleFuzzyTitle('The Way of Kings [Kindle Edition] (Brandon Sanderson)'),
      'way of kings'
    );

    const libraryBooks = [
      { id: 'lib-nv', workId: 'w-nv', title: 'Nome do Vento', author: 'Patrick Rothfuss', progressPct: 35, highlights: [] },
    ];
    const catalogItems = [
      { id: 'w-nv', domain: 'reading', workType: 'book', title: 'Nome do Vento', author: 'Patrick Rothfuss', status: 'playing', progress: 35, inBacklog: true },
    ];

    const matched = matchKindleBookToCatalog(
      {
        title: 'O Nome do Vento: Crônica do Matador do Rei (Edição de Luxo)',
        author: 'Patrick Rothfuss',
      },
      { libraryBooks, catalogItems }
    );
    assert.equal(matched.status, 'matched');
    assert.equal(matched.confidence, 'fuzzy');
    assert.equal(matched.libraryBook?.id, 'lib-nv');
    assert.equal(matched.catalogWork?.id, 'w-nv');

    const unmatched = matchKindleBookToCatalog(
      { title: 'Livro Inédito do Kindle', author: 'Autor Novo' },
      { libraryBooks, catalogItems }
    );
    assert.equal(unmatched.status, 'unmatched');

    const auto = buildAutoCatalogWorkFromKindle(
      { title: 'Neuromancer (William Gibson)' },
      { progressPct: 99, highlights: [{ id: 'h1', text: 'O céu acima do porto tinha a cor de uma televisão.' }] }
    );
    assert.equal(auto.workPayload.title, 'Neuromancer');
    assert.equal(auto.workPayload.author, 'William Gibson');
    assert.equal(auto.workPayload.status, 'completed');
    assert.equal(auto.workPayload.bookFormat, 'Kindle');
    assert.equal(auto.libraryBookRecord.workId, auto.workPayload.id);
    assert.equal(auto.libraryBookRecord.highlights.length, 1);
  });

  it('3. Sincronia USB unificada classifica múltiplos arquivos, importa Clippings + Vocab de forma idempotente e protege progresso contra regressão', async () => {
    const classified = classifyKindleSyncFiles([
      { name: 'My Clippings.txt' },
      { name: 'vocab.db' },
      { name: 'leia-me.pdf' },
    ]);
    assert.equal(classified.clippingsFiles.length, 1);
    assert.equal(classified.vocabFiles.length, 1);
    assert.equal(classified.unsupportedFiles.length, 1);
    assert.equal(KINDLE_USB_PATHS.clippings, 'Kindle/documents/My Clippings.txt');
    assert.equal(KINDLE_USB_PATHS.vocabulary, 'Kindle/system/vocabulary/vocab.db');

    const clippingsRaw = [
      'Duna (Frank Herbert)',
      '- Seu destaque na página 120 | posição 1800-1812 | Adicionado: quinta-feira, 10 de dezembro de 2026 20:15:00',
      '',
      'O medo é o assassino da mente.',
      '==========',
    ].join('\n');

    const parsedClips = parseKindleClippings(clippingsRaw);
    assert.equal(parsedClips.ok, true);
    const group = parsedClips.books[0];

    // Reimportação idempotente: 1ª vez importa 1, 2ª vez ignora duplicata
    const firstMerge = mergeKindleClippingsIdempotent([], group.entries, {
      normalizedTitle: group.normalizedTitle,
    });
    assert.equal(firstMerge.addedCount, 1);
    const secondMerge = mergeKindleClippingsIdempotent(firstMerge.merged, group.entries, {
      normalizedTitle: group.normalizedTitle,
    });
    assert.equal(secondMerge.addedCount, 0);
    assert.equal(secondMerge.skippedDuplicatesCount, 1);

    // Proteção contra regressão: livro local em 80% não regride para página 120/400 (30%)
    const noRegress = reconcileKindleBookProgress(
      group,
      { id: 'b1', totalPages: 400, progressPct: 80, lastReadAt: '2026-12-09T10:00:00Z' },
      { linkedWork: { id: 'w1', totalPages: 400, progress: 80, updatedAt: '2026-12-09T10:00:00Z' } }
    );
    assert.equal(noRegress.canUpdate, false);
    assert.equal(noRegress.adoptedExternal, false);
    assert.equal(noRegress.reason, 'regression-protected');

    // Avanço seguro >= 98% conclui automaticamente
    const nearEndRaw = [
      'Duna (Frank Herbert)',
      '- Seu destaque na página 396 | posição 6100 | Adicionado: quinta-feira, 10 de dezembro de 2026 22:00:00',
      '',
      'As águas da vida.',
      '==========',
    ].join('\n');
    const nearEndGroup = parseKindleClippings(nearEndRaw).books[0];
    const advanceRes = reconcileKindleBookProgress(
      nearEndGroup,
      { id: 'b1', totalPages: 400, progressPct: 40, lastReadAt: '2026-12-01T10:00:00Z' },
      { linkedWork: { id: 'w1', totalPages: 400, progress: 40, updatedAt: '2026-12-01T10:00:00Z' } }
    );
    assert.equal(advanceRes.canUpdate, true);
    assert.equal(advanceRes.adoptedExternal, true);
    assert.equal(advanceRes.isCompleted, true);
    assert.equal(advanceRes.workPatch.status, 'completed');

    // Vocabulário CSV/TSV parseado e mesclado sem duplicatas
    const vocabCsv = 'word,usage,book\nmelange,"The spice melange extends life.",Duna\n';
    const parsedVocab = await parseKindleVocabInput(vocabCsv, 'vocab.csv');
    assert.equal(parsedVocab.ok, true);
    const v1 = mergeVocabularyEntries([], parsedVocab.books[0].entries);
    assert.equal(v1.addedCount, 1);
    const v2 = mergeVocabularyEntries(v1.vocabulary, parsedVocab.books[0].entries);
    assert.equal(v2.addedCount, 0);
  });

  it('4. Perfil do dispositivo Kindle persiste estatísticas no Backup v2 (RELATIONAL_DB_VERSION = 6) e conecta UI da Central Kindle', () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    let devices = updateKindleDeviceSyncStats([], {
      label: 'Kindle Paperwhite 11',
      addedHighlights: 14,
      addedVocab: 9,
      syncedBooks: 3,
      syncedAt: '2026-12-11T22:00:00.000Z',
    });
    devices = updateKindleDeviceSyncStats(devices, {
      addedHighlights: 6,
      addedVocab: 4,
      syncedBooks: 4,
      syncedAt: '2026-12-12T10:00:00.000Z',
    });

    const primary = findPrimaryKindleDevice(devices);
    assert.ok(primary);
    assert.equal(primary.label, 'Kindle Paperwhite 11');
    assert.equal(primary.highlightsImportedCount, 20);
    assert.equal(primary.vocabImportedCount, 13);
    assert.equal(primary.booksSyncedCount, 4);

    // Round-trip completo pelo backup v2
    const db = buildCodiceDatabase({
      items: [],
      profile: {
        displayName: 'Leitor Kindle',
        handle: '@kindle',
        einkDevices: devices,
      },
    });
    const hydrated = hydrateAppSnapshotFromDatabase(JSON.parse(JSON.stringify(db)));
    const restoredKindle = findPrimaryKindleDevice(hydrated.profile.einkDevices);
    assert.equal(restoredKindle.label, 'Kindle Paperwhite 11');
    assert.equal(restoredKindle.highlightsImportedCount, 20);
    assert.equal(restoredKindle.vocabImportedCount, 13);

    // Contratos de UI (Central Kindle + botão na ficha do livro + cartão em Configurações)
    const toolsSrc = readSrc('src/components/LibraryToolsSheets.jsx');
    const libSrc = readSrc('src/components/MyLibrarySection.jsx');
    const drawerSrc = readSrc('src/components/ProfileSettingsDrawer.jsx');
    assert.match(toolsSrc, /data-testid="kindle-prep-panel"/);
    assert.match(toolsSrc, /data-testid="kindle-usb-sync-panel"/);
    assert.match(toolsSrc, /data-testid="kindle-device-card"/);
    assert.match(toolsSrc, /data-testid="kindle-auto-catalog-btn"/);
    assert.match(toolsSrc, /Compartilhar para App Kindle/);
    assert.match(libSrc, /data-testid="library-detail-kindle-prep-btn"/);
    assert.match(drawerSrc, /data-testid="settings-kindle-device-card"/);
  });
});
