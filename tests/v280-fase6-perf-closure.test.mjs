import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import { scheduleIdleTask } from '../src/lib/idleScheduler.js';
import {
  buildReaderLayoutCacheKey,
  createDebouncedHandler,
  createReaderLayoutCache,
  READER_RESIZE_DEBOUNCE_MS,
  resolveViewportOrientation,
} from '../src/lib/readerLayoutCache.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('v2.8.0 Fase 6 — Cache de layout do leitor E-Ink e debounce de redimensionamento', () => {
  it('reutiliza layout em hits idênticos e NUNCA devolve paginação obsoleta ao girar tela, mudar fonte, margem ou modo', () => {
    const cache = createReaderLayoutCache({ maxEntries: 8 });
    const baseParams = {
      bookId: 'book-1',
      chapterIndex: 3,
      fontSize: 18,
      fontFamily: 'serif',
      lineHeight: 1.65,
      marginPreset: 'medium',
      paddingX: 24,
      viewportWidth: 390,
      viewportHeight: 640,
      readingMode: 'swipe',
      twoPageSpread: false,
    };

    const baseKey = buildReaderLayoutCacheKey(baseParams);
    cache.set(baseKey, { pageCount: 14, pageStride: 390, scrollWidth: 5460 });

    // Hit idêntico
    const hit = cache.get(baseKey);
    assert.equal(hit?.pageCount, 14);
    assert.equal(resolveViewportOrientation(390, 640), 'portrait');

    // Rotação de tela (troca largura x altura -> landscape) DEVE errar cache
    const rotatedKey = buildReaderLayoutCacheKey({
      ...baseParams,
      viewportWidth: 640,
      viewportHeight: 390,
    });
    assert.notEqual(rotatedKey, baseKey);
    assert.equal(cache.get(rotatedKey), null);
    assert.equal(resolveViewportOrientation(640, 390), 'landscape');

    // Alteração de tamanho de fonte, família, entrelinha, margem, modo ou spread -> todos DEVEM gerar chave distinta
    const mutations = [
      { fontSize: 20 },
      { fontFamily: 'sans' },
      { lineHeight: 1.85 },
      { marginPreset: 'wide', paddingX: 40 },
      { readingMode: 'scroll' },
      { twoPageSpread: true },
      { chapterIndex: 4 },
      { bookId: 'book-2' },
    ];
    for (const patch of mutations) {
      const k = buildReaderLayoutCacheKey({ ...baseParams, ...patch });
      assert.notEqual(k, baseKey, `Mutação ${JSON.stringify(patch)} deve invalidar a chave do cache`);
      assert.equal(cache.get(k), null);
    }

    // Invalidação por livro preserva outros livros
    const otherBookKey = buildReaderLayoutCacheKey({ ...baseParams, bookId: 'book-2' });
    cache.set(otherBookKey, { pageCount: 9, pageStride: 390, scrollWidth: 3510 });
    assert.equal(cache.invalidateBook('book-1'), 1);
    assert.equal(cache.get(baseKey), null);
    assert.equal(cache.get(otherBookKey)?.pageCount, 9);
  });

  it('respeita limite LRU e faz debounce seguro em eventos consecutivos de resize', async () => {
    const cache = createReaderLayoutCache({ maxEntries: 4 });
    for (let i = 0; i < 6; i += 1) {
      cache.set(`b|ch:${i}`, { pageCount: i + 1 });
    }
    assert.equal(cache.size(), 4);
    assert.equal(cache.get('b|ch:0'), null);
    assert.equal(cache.get('b|ch:1'), null);
    assert.equal(cache.get('b|ch:5')?.pageCount, 6);

    assert.equal(READER_RESIZE_DEBOUNCE_MS, 120);
    let count = 0;
    let lastArg = null;
    const debounced = createDebouncedHandler((val) => {
      count += 1;
      lastArg = val;
    }, 25);

    debounced('a');
    debounced('b');
    debounced('c');
    assert.equal(count, 0);
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(count, 1);
    assert.equal(lastArg, 'c');

    debounced('d');
    debounced.cancel();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(count, 1);

    debounced('e');
    debounced.flush();
    assert.equal(count, 2);
    assert.equal(lastArg, 'e');
  });
});

describe('v2.8.0 Fase 6 — Agendamento ocioso, code-splitting, virtualização e fechamento', () => {
  it('scheduleIdleTask usa requestIdleCallback quando presente e cai para setTimeout com cancelamento limpo', async () => {
    let ricCalled = false;
    let cicId = null;
    const cancelRic = scheduleIdleTask(
      () => {
        ricCalled = true;
      },
      {
        globalObj: {
          requestIdleCallback: () => 42,
          cancelIdleCallback: (id) => {
            cicId = id;
          },
        },
      }
    );
    cancelRic();
    assert.equal(ricCalled, false);
    assert.equal(cicId, 42);

    let fallbackRan = false;
    scheduleIdleTask(
      () => {
        fallbackRan = true;
      },
      { fallbackDelayMs: 15, globalObj: {} }
    );
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(fallbackRan, true);
  });

  it('remove ThemeModal órfão, faz code-splitting em App.jsx, adiciona janela incremental na Biblioteca e mantém v2.7.4 / DB v6', () => {
    assert.equal(
      fs.existsSync(path.join(ROOT, 'src/components/ThemeModal.jsx')),
      false,
      'ThemeModal.jsx órfão deve ter sido removido'
    );

    const appSrc = readText('src/App.jsx');
    // Zero import estático de omniSyncService, supabaseClient e readerTitlesEngine em App.jsx
    assert.ok(
      !/^import\s+[\s\S]*?from\s+['"]\.\/services\/omniSyncService['"]/m.test(appSrc),
      'omniSyncService deve ser carregado via import() dinâmico em App.jsx'
    );
    assert.ok(
      !/^import\s+[\s\S]*?from\s+['"]\.\/services\/supabaseClient['"]/m.test(appSrc),
      'supabaseClient deve ser carregado via import() dinâmico em App.jsx'
    );
    assert.ok(
      !/^import\s+[\s\S]*?from\s+['"]\.\/services\/readerTitlesEngine['"]/m.test(appSrc),
      'readerTitlesEngine deve ser carregado via import() dinâmico em App.jsx'
    );
    assert.ok(appSrc.includes("import('./services/omniSyncService')"));
    assert.ok(appSrc.includes("import('./services/supabaseClient')"));
    assert.ok(appSrc.includes("import('./services/readerTitlesEngine')"));
    assert.ok(appSrc.includes('scheduleIdleTask'));
    assert.ok(appSrc.includes('migrateLegacyPostsToIndexedDb'));

    const libSrc = readText('src/components/MyLibrarySection.jsx');
    assert.ok(libSrc.includes('LIBRARY_WINDOW_BATCH'));
    assert.ok(libSrc.includes('library-window-sentinel'));
    assert.ok(libSrc.includes('IntersectionObserver'));
    assert.ok(libSrc.includes('loading="lazy"'));
    assert.ok(libSrc.includes('decoding="async"'));
    assert.ok(libSrc.includes("contain: 'layout paint'"));

    const readerSrc = readText('src/components/EinkReaderModal.jsx');
    assert.ok(readerSrc.includes('buildReaderLayoutCacheKey'));
    assert.ok(readerSrc.includes('createReaderLayoutCache'));
    assert.ok(readerSrc.includes('createDebouncedHandler'));

    const pkg = JSON.parse(readText('package.json'));
    assert.equal(pkg.version, '2.10.0');
    assert.equal(RELATIONAL_DB_VERSION, 6);
  });
});
