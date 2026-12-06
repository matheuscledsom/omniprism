import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  IMAGE_CACHE_DB_NAME,
  IMAGE_CACHE_DB_VERSION,
  IMAGE_CACHE_STORES,
  openImageCacheDb,
} from '../src/lib/imageCacheSchema.js';
import {
  MANUAL_COVER_DB_NAME,
  MANUAL_COVER_DB_VERSION,
  clearMemoryManualCoversForTests,
  getManualCoverFromIdb,
  saveManualCoverInIdb,
} from '../src/lib/manualCovers.js';
import {
  SHARE_CARD_MAX_REVIEW_CHARS,
  clampShareReviewText,
  resolveWorkShareCoverImage,
  segmentGraphemes,
  wrapText,
} from '../src/lib/workShareCard.js';
import {
  IMAGE_PIPELINE_DB,
  IMAGE_PIPELINE_DB_VERSION,
  getCachedThumbnail,
} from '../src/services/imagePipeline.js';

const ROOT_DIR = process.cwd();

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createVersionStrictMockIdb(initialVersion = 0, initialStores = {}) {
  let version = initialVersion;
  const stores = new Map();
  for (const [name, obj] of Object.entries(initialStores)) {
    stores.set(name, new Map(Object.entries(obj || {})));
  }

  return {
    getVersion: () => version,
    getStoreNames: () => Array.from(stores.keys()),
    getStoreSize: (name) => (stores.get(name) ? stores.get(name).size : 0),
    open: (_name, requestedVersion) => {
      const req = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        if (requestedVersion < version) {
          req.error = Object.assign(new Error('VersionError'), { name: 'VersionError' });
          req.onerror?.({ target: req });
          return;
        }
        const db = {
          onversionchange: null,
          objectStoreNames: { contains: (s) => stores.has(s) },
          createObjectStore: (s) => {
            if (!stores.has(s)) stores.set(s, new Map());
          },
          transaction: (storeName) => {
            const map = stores.get(storeName);
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                put: (rec) => {
                  const key = rec.workId || rec.cacheKey;
                  map.set(key, rec);
                  queueMicrotask(() => tx.oncomplete?.());
                },
                get: (key) => {
                  const g = { result: null, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    g.result = map.get(key);
                    g.onsuccess?.();
                  });
                  return g;
                },
                getAll: () => {
                  const ga = { result: [], onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    ga.result = Array.from(map.values());
                    ga.onsuccess?.();
                  });
                  return ga;
                },
                delete: (key) => map.delete(key),
              }),
            };
            return tx;
          },
          close: () => {},
        };
        req.result = db;
        if (requestedVersion > version) {
          version = requestedVersion;
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
  };
}

describe('OMNIPRISM v2.8.0 — Fase 5A: wrapText por grafema, capa real antes do fallback, cache unificado e topo da Ficha', () => {
  it('1. codice_image_cache_v1 usa versão única compartilhada (v2) em imagePipeline e manualCovers sem VersionError nem perda de dados', async () => {
    clearMemoryManualCoversForTests();

    assert.equal(IMAGE_PIPELINE_DB, IMAGE_CACHE_DB_NAME);
    assert.equal(MANUAL_COVER_DB_NAME, IMAGE_CACHE_DB_NAME);
    assert.equal(IMAGE_PIPELINE_DB_VERSION, IMAGE_CACHE_DB_VERSION);
    assert.equal(MANUAL_COVER_DB_VERSION, IMAGE_CACHE_DB_VERSION);
    assert.equal(IMAGE_CACHE_DB_VERSION, 2);

    // Simula banco já existente na v1 com thumbnail salvo
    const strictIdb = createVersionStrictMockIdb(1, {
      [IMAGE_CACHE_STORES.thumbnails]: {
        '240::https://img.example/poster.jpg': {
          cacheKey: '240::https://img.example/poster.jpg',
          dataUrl: 'data:image/webp;base64,AAAA',
          lastUsedAt: 1000,
        },
      },
    });

    // manualCovers abre na v2 (upgrade aditivo) preservando thumbnails
    const saved = await saveManualCoverInIdb('work-1', 'data:image/webp;base64,BBBB', {
      idbFactory: strictIdb,
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.persisted, true);
    assert.equal(strictIdb.getVersion(), 2);

    // imagePipeline abre na MESMA versão v2 (antes falhava com VersionError abrindo v1!)
    const db = await openImageCacheDb(strictIdb);
    assert.ok(db);
    db.close();

    const thumbHit = await getCachedThumbnail('https://img.example/poster.jpg', 'md', {
      idbFactory: strictIdb,
    });
    assert.equal(thumbHit, 'data:image/webp;base64,AAAA');
    assert.equal(
      await getManualCoverFromIdb('work-1', { idbFactory: strictIdb }),
      'data:image/webp;base64,BBBB'
    );
    assert.equal(strictIdb.getStoreSize(IMAGE_CACHE_STORES.thumbnails), 1);
    assert.equal(strictIdb.getStoreSize(IMAGE_CACHE_STORES.manualCovers), 1);
  });

  it('2. wrapText quebra por grafema (palavra gigante, gigante após texto, emoji composto, acento combinante e reticências re-medidas)', () => {
    // Medida simulada proporcional a grafemas (10 px por grafema, reticências = 30 px)
    const measure = (str) => segmentGraphemes(str).length * 10;

    // 2A. Palavra gigante sem espaços: quebra quantas vezes for preciso e nunca excede maxWidth
    const giantWord = 'A'.repeat(27);
    const giantLines = wrapText(measure, giantWord, 100);
    assert.deepEqual(giantLines, ['A'.repeat(10), 'A'.repeat(10), 'A'.repeat(7)]);
    for (const line of giantLines) {
      assert.ok(measure(line) <= 100, `Linha excedeu maxWidth: ${line}`);
    }

    // 2B. Palavra gigante DEPOIS de texto existente (bug (a) + (b) corrigidos)
    const afterText = `Oi ${'X'.repeat(25)}`;
    const afterLines = wrapText(measure, afterText, 100);
    assert.deepEqual(afterLines, ['Oi', 'X'.repeat(10), 'X'.repeat(10), 'X'.repeat(5)]);
    for (const line of afterLines) {
      assert.ok(measure(line) <= 100);
    }

    // 2C. Emoji composto (ZWJ + bandeira) nunca é cortado ao meio
    const familyEmoji = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
    const flagEmoji = '\u{1F1E7}\u{1F1F7}';
    const composedText = `${familyEmoji}${familyEmoji}${flagEmoji}${familyEmoji}`;
    const emojiLines = wrapText(measure, composedText, 20);
    assert.deepEqual(emojiLines, [
      `${familyEmoji}${familyEmoji}`,
      `${flagEmoji}${familyEmoji}`,
    ]);
    // Nenhuma linha tem surrogate ou ZWJ órfão
    for (const line of emojiLines) {
      assert.equal(line.startsWith('\u200D'), false);
      assert.equal(line.endsWith('\u200D'), false);
      assert.ok(measure(line) <= 20);
    }

    // 2D. Acento combinante (e + U+0301) permanece unido à letra base
    const combiningWord = 'cafe\u0301cafe\u0301cafe\u0301';
    const combiningLines = wrapText(measure, combiningWord, 40);
    assert.deepEqual(combiningLines, ['cafe\u0301', 'cafe\u0301', 'cafe\u0301']);
    for (const line of combiningLines) {
      assert.equal(line.startsWith('\u0301'), false);
      assert.ok(measure(line) <= 40);
    }

    // 2E. Truncamento com reticências RE-MEDE e garante <= maxWidth
    const longReview = 'Obra cinematográfica absolutamente inesquecível com fotografia brilhante';
    const truncatedLines = wrapText(measure, longReview, 120, { maxLines: 2 });
    assert.equal(truncatedLines.length, 2);
    assert.ok(truncatedLines[1].endsWith('...'));
    for (const line of truncatedLines) {
      assert.ok(measure(line) <= 120, `Linha truncada excedeu maxWidth: "${line}" (${measure(line)}px)`);
    }

    // 2F. Mini-review limitada a 140 grafemas
    const over140 = 'e\u0301'.repeat(160);
    assert.equal(segmentGraphemes(clampShareReviewText(over140)).length, SHARE_CARD_MAX_REVIEW_CHARS);
  });

  it('3. Ordem estrita de carregamento de capa (manual_covers -> coverDataUrl -> codice_image_cache_v1 -> blob -> CORS -> fallback)', async () => {
    const sampleImg = { width: 400, height: 600 };

    // 3A. 1ª prioridade: manual_covers (IndexedDB) vence tudo
    const stepLog1 = [];
    const res1 = await resolveWorkShareCoverImage(
      {
        id: 'w1',
        manualCoverDataUrl: 'data:image/webp;base64,INLINE',
        coverUrl: 'https://image.tmdb.org/t/p/w500/x.jpg',
      },
      {
        getManualCover: async () => {
          stepLog1.push('manual_covers');
          return 'data:image/webp;base64,IDB_MANUAL';
        },
        getCachedThumb: async () => {
          stepLog1.push('codice_image_cache_v1');
          return 'data:image/webp;base64,THUMB';
        },
        decodeSource: async (input, sourceLabel) => {
          stepLog1.push(`decode:${sourceLabel}`);
          return { image: sampleImg, release: () => {} };
        },
      }
    );
    assert.equal(res1.source, 'manual_covers');
    assert.deepEqual(stepLog1, ['manual_covers', 'decode:manual_covers']);

    // 3B. 2ª prioridade: manualCoverDataUrl / coverDataUrl
    const res2 = await resolveWorkShareCoverImage(
      {
        id: 'w2',
        coverDataUrl: 'data:image/png;base64,DATAURL',
        coverUrl: 'https://image.tmdb.org/t/p/w500/x.jpg',
      },
      {
        getManualCover: async () => null,
        getCachedThumb: async () => 'data:image/webp;base64,THUMB',
        decodeSource: async (_input, label) => ({ image: sampleImg, label }),
      }
    );
    assert.equal(res2.source, 'coverDataUrl');

    // 3C. 3ª prioridade: codice_image_cache_v1
    const res3 = await resolveWorkShareCoverImage(
      { id: 'w3', coverUrl: 'https://image.tmdb.org/t/p/w500/cached.jpg' },
      {
        getManualCover: async () => null,
        getCachedThumb: async () => 'data:image/webp;base64,THUMB_HIT',
        decodeSource: async () => ({ image: sampleImg }),
      }
    );
    assert.equal(res3.source, 'codice_image_cache_v1');

    // 3D. 4ª prioridade: blob / objectURL local
    const res4 = await resolveWorkShareCoverImage(
      {
        id: 'w4',
        coverBlob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
        coverUrl: 'https://image.tmdb.org/t/p/w500/net.jpg',
      },
      {
        getManualCover: async () => null,
        getCachedThumb: async () => null,
        decodeSource: async () => ({ image: sampleImg }),
      }
    );
    assert.equal(res4.source, 'local_blob');

    // 3E. 5ª prioridade: rede CORS
    const res5 = await resolveWorkShareCoverImage(
      { id: 'w5', coverUrl: 'https://image.tmdb.org/t/p/w500/net.jpg' },
      {
        getManualCover: async () => null,
        getCachedThumb: async () => null,
        decodeSource: async (_input, label) =>
          label === 'network_cors' ? { image: sampleImg } : null,
      }
    );
    assert.equal(res5.source, 'network_cors');

    // 3F. 6ª prioridade: fallback tipográfico apenas quando tudo falha
    const res6 = await resolveWorkShareCoverImage(
      { id: 'w6', coverUrl: 'https://image.tmdb.org/t/p/w500/blocked.jpg' },
      {
        getManualCover: async () => null,
        getCachedThumb: async () => null,
        decodeSource: async () => null,
      }
    );
    assert.equal(res6.source, 'fallback');
    assert.equal(res6.image, null);
    assert.equal(res6.corsBlocked, true);
  });

  it('4. Service Worker isola requisições CORS (status 200) antes da regra opaca e Ficha tem Compartilhar nota só no topo', () => {
    const viteSrc = readSrc('vite.config.js');
    const corsIdx = viteSrc.indexOf("cacheName: 'cine-codice-posters-cors-lru-40mb'");
    const opaqueIdx = viteSrc.indexOf("cacheName: 'cine-codice-posters-lru-80mb'");
    assert.ok(corsIdx > 0 && opaqueIdx > corsIdx, 'Regra CORS deve vir antes da regra opaca no Workbox');
    assert.match(viteSrc, /request\.mode === 'cors'/);
    assert.match(viteSrc, /statuses:\s*\[200\]/);

    const detailSrc = readSrc('src/components/WorkDetailPage.jsx');
    // Presente diretamente no topo (junto à ação primária)
    assert.match(detailSrc, /data-testid="work-top-share-btn"/);
    const primaryIdx = detailSrc.indexOf('data-testid="work-primary-action"');
    const topShareIdx = detailSrc.indexOf('data-testid="work-top-share-btn"');
    assert.ok(primaryIdx > 0 && topShareIdx > primaryIdx && topShareIdx - primaryIdx < 700);

    // Removido do menu ⋯ e da lista ao fim da aba Overview (apenas UMA ocorrência de "Compartilhar nota")
    assert.equal(detailSrc.includes('ctx-share-card'), false);
    const matches = detailSrc.match(/Compartilhar nota/g) || [];
    assert.equal(matches.length, 1, 'Deve existir exatamente uma entrada de "Compartilhar nota" na Ficha');
  });
});
