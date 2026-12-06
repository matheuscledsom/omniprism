import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  RELATIONAL_DB_NAME,
  RELATIONAL_DB_VERSION,
  RELATIONAL_STORES,
} from '../src/api/limits.js';
import { domainConfig } from '../src/config/domainConfig.js';
import {
  buildProfilePersonalFeed,
  computeDomainStatsMetrics,
  computeDomainTopRatedWorks,
  computeProfileHeaderStats,
} from '../src/lib/profileMetrics.js';
import {
  MAX_PROFILE_PINS,
  normalizeProfilePins,
  reorderProfilePins,
  resolveActiveProfilePins,
  resolveProfilePinData,
  toggleProfilePin,
} from '../src/lib/profilePins.js';
import {
  MISSING_LOCAL_MEDIA_LABEL,
  POSTS_MIGRATED_FLAG_KEY,
  POST_GIF_MAX_BYTES,
  POST_MAX_IMAGES,
  POST_MAX_IMAGE_EDGE_PX,
  POST_THUMB_MAX_EDGE_PX,
  computeScaledDimensions,
  dataUrlToBlob,
  processPostMediaFile,
  reorderPostMedia,
  sanitizePostForMetadataOnly,
  validateMediaSelectionCount,
  validatePostImageFile,
} from '../src/lib/profilePostMedia.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
  migrateDatabase,
} from '../src/services/codiceDatabase.js';
import {
  clearProfilePostsMemoryForTests,
  createProfilePost,
  deleteProfilePost,
  getProfilePost,
  hydratePostsFromBackupMetadata,
  listProfilePosts,
  migrateLegacyPostsToIndexedDb,
  updateProfilePost,
} from '../src/services/profilePostsStorage.js';
import {
  clearRelationalMemoryForTests,
  openRelationalDb,
} from '../src/services/relationalDb.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';

// PNG 1x1 válido em Base64 para simular imagens legadas reais
const SAMPLE_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const SAMPLE_JPEG_BASE64 =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map.entries()),
  };
}

function createMockIdbFactory({
  initialVersion = 0,
  initialStores = {},
  triggerBlockedOnce = false,
} = {}) {
  let version = initialVersion;
  let blockedPending = triggerBlockedOnce;
  const stores = new Map();
  const indexes = new Map();
  const openConnections = new Set();

  for (const [storeName, recordsObj] of Object.entries(initialStores)) {
    const map = new Map();
    for (const [k, v] of Object.entries(recordsObj || {})) {
      map.set(k, v);
    }
    stores.set(storeName, map);
    indexes.set(storeName, new Set());
  }

  return {
    getVersion: () => version,
    getStoreNames: () => Array.from(stores.keys()),
    getStoreIndexes: (name) => Array.from(indexes.get(name) || []),
    getStoreSnapshot: (name) => Array.from((stores.get(name) || new Map()).values()),
    getOpenConnectionCount: () => openConnections.size,
    simulateExternalVersionChange: () => {
      for (const conn of Array.from(openConnections)) {
        conn.onversionchange?.({ oldVersion: version, newVersion: version + 1 });
      }
    },
    open: (_name, targetVersion) => {
      const req = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };

      queueMicrotask(() => {
        if (blockedPending) {
          blockedPending = false;
          req.onblocked?.({ type: 'blocked' });
          return;
        }

        const db = {
          onversionchange: null,
          objectStoreNames: {
            contains: (storeName) => stores.has(storeName),
          },
          createObjectStore: (storeName) => {
            if (!stores.has(storeName)) {
              stores.set(storeName, new Map());
              indexes.set(storeName, new Set());
            }
            return {
              createIndex: (idxName) => {
                indexes.get(storeName).add(idxName);
              },
            };
          },
          transaction: (storeName) => {
            const storeMap = stores.get(storeName);
            if (!storeMap) {
              throw new Error(`Store "${storeName}" não existe no mock IndexedDB`);
            }
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                put: (record) => {
                  const key =
                    record?.id ??
                    record?.cacheKey ??
                    `${record?.workId}::${record?.seasonNumber}`;
                  storeMap.set(key, record);
                  queueMicrotask(() => tx.oncomplete?.());
                },
                get: (key) => {
                  const getReq = { result: null, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    getReq.result = storeMap.get(key) || undefined;
                    getReq.onsuccess?.();
                  });
                  return getReq;
                },
                getAll: () => {
                  const getAllReq = { result: [], onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    getAllReq.result = Array.from(storeMap.values());
                    getAllReq.onsuccess?.();
                  });
                  return getAllReq;
                },
                delete: (key) => {
                  storeMap.delete(key);
                  queueMicrotask(() => tx.oncomplete?.());
                },
                clear: () => {
                  storeMap.clear();
                },
              }),
            };
            return tx;
          },
          close: () => {
            openConnections.delete(db);
          },
        };

        req.result = db;
        openConnections.add(db);

        if (targetVersion > version) {
          const oldVersion = version;
          version = targetVersion;
          req.onupgradeneeded?.({ oldVersion, newVersion: targetVersion });
        }
        req.onsuccess?.();
      });

      return req;
    },
  };
}

async function bundleComponent(relPath, outName) {
  const outfile = path.join(tmpDir, `${outName}.mjs`);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, relPath)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    packages: 'external',
    logLevel: 'silent',
  });
  return import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
}

const mockImageProcessor = async (file, { isGif, maxEdge, thumbMaxEdge }) => {
  const scaled = computeScaledDimensions(2400, 1600, maxEdge);
  const thumbScaled = computeScaledDimensions(2400, 1600, thumbMaxEdge);
  const mainBlob = isGif
    ? file
    : new Blob([new Uint8Array([1, 2, 3, 4, 5, 6])], { type: 'image/webp' });
  const thumbBlob = new Blob([new Uint8Array([9, 8, 7])], { type: 'image/webp' });
  return {
    blob: mainBlob,
    thumb: thumbBlob,
    w: scaled.w,
    h: scaled.h,
    thumbW: thumbScaled.w,
    thumbH: thumbScaled.h,
  };
};

describe('OMNIPRISM v2.8.0 — Fase 4: Perfil Estilo Instagram (Grade, Carrossel, IndexedDB v6 e Tops como Pins)', () => {
  let profileScreenMod = null;
  let postsGridMod = null;
  let postDetailMod = null;
  let pinCarouselMod = null;
  let composerMod = null;

  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-f4-'));
    [profileScreenMod, postsGridMod, postDetailMod, pinCarouselMod, composerMod] =
      await Promise.all([
        bundleComponent('src/screens/ProfileScreen.jsx', 'profile-screen'),
        bundleComponent('src/components/ProfilePostsGrid.jsx', 'profile-posts-grid'),
        bundleComponent('src/components/PostDetailModal.jsx', 'post-detail-modal'),
        bundleComponent('src/components/ProfilePinCarouselModal.jsx', 'pin-carousel-modal'),
        bundleComponent('src/components/JournalComposerModal.jsx', 'journal-composer'),
      ]);
  });

  after(() => {
    clearProfilePostsMemoryForTests();
    clearRelationalMemoryForTests();
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. Upgrade IndexedDB v5 -> v6 adiciona profile_posts preservando todas as 9 stores antigas e trata versionchange/onblocked', async () => {
    assert.equal(RELATIONAL_DB_NAME, 'cine_codice_relational_v2');
    assert.equal(RELATIONAL_DB_VERSION, 6);

    const mockIdb = createMockIdbFactory({
      initialVersion: 5,
      initialStores: {
        [RELATIONAL_STORES.works]: { 'w-1': { id: 'w-1', title: 'Duna', domain: 'reading' } },
        [RELATIONAL_STORES.seasonProgress]: { 'sp-1': { workId: 'w-2', seasonNumber: 1 } },
        [RELATIONAL_STORES.episodeReviews]: { 'er-1': { workId: 'w-2', seasonNumber: 1, episodeNumber: 1 } },
        [RELATIONAL_STORES.sessionsLog]: { 'sl-1': { id: 'sl-1', workId: 'w-1' } },
        [RELATIONAL_STORES.apiCache]: { 'ac-1': { cacheKey: 'ac-1', expiresAt: 9999999999 } },
        [RELATIONAL_STORES.bookFiles]: { 'bf-1': { id: 'bf-1', title: 'Duna.epub' } },
        [RELATIONAL_STORES.readingSessions]: { 'rs-1': { id: 'rs-1', bookId: 'bf-1' } },
        [RELATIONAL_STORES.dictionaryCache]: { 'dc-1': { cacheKey: 'pt:duna' } },
        [RELATIONAL_STORES.libraryCollections]: { 'lc-1': { id: 'lc-1', name: 'Ficção' } },
      },
    });

    const db = await openRelationalDb(mockIdb);
    assert.ok(db);
    assert.equal(mockIdb.getVersion(), 6);
    assert.equal(mockIdb.getStoreNames().length, 10);
    assert.ok(mockIdb.getStoreNames().includes(RELATIONAL_STORES.profilePosts));
    assert.deepEqual(
      mockIdb.getStoreIndexes(RELATIONAL_STORES.profilePosts).sort(),
      ['by_createdAt', 'by_workId']
    );

    // Todas as 9 stores anteriores permanecem intactas com seus dados
    assert.equal(mockIdb.getStoreSnapshot(RELATIONAL_STORES.works).length, 1);
    assert.equal(mockIdb.getStoreSnapshot(RELATIONAL_STORES.bookFiles).length, 1);
    assert.equal(mockIdb.getStoreSnapshot(RELATIONAL_STORES.libraryCollections).length, 1);

    // versionchange fecha conexões antigas cooperativamente
    assert.equal(mockIdb.getOpenConnectionCount(), 1);
    mockIdb.simulateExternalVersionChange();
    assert.equal(mockIdb.getOpenConnectionCount(), 0);

    // onblocked não trava e aciona callback
    let blockedCalled = false;
    const blockedIdb = createMockIdbFactory({
      initialVersion: 5,
      triggerBlockedOnce: true,
    });
    const blockedRes = await openRelationalDb(blockedIdb, {
      onBlocked: () => {
        blockedCalled = true;
      },
    });
    assert.equal(blockedRes, null);
    assert.equal(blockedCalled, true);
  });

  it('2. CRUD de publicações (criar/editar/excluir), função reutilizável createProfilePost e confirmação obrigatória ao excluir', async () => {
    const mockIdb = createMockIdbFactory({ initialVersion: 5 });
    const imgBlob = new Blob([new Uint8Array([10, 20, 30, 40])], { type: 'image/jpeg' });

    // Assinatura reutilizável pelo Share Studio (Fase 5): createProfilePost({ media: [blob], caption, workId })
    const created = await createProfilePost(
      {
        media: [imgBlob],
        caption: 'Sessão noturna de leitura em papel e-ink',
        workId: 'work-duna',
      },
      { idbFactory: mockIdb, imageProcessor: mockImageProcessor }
    );

    assert.ok(created.id);
    assert.equal(created.caption, 'Sessão noturna de leitura em papel e-ink');
    assert.equal(created.title, ''); // título NÃO é obrigatório
    assert.equal(created.workId, 'work-duna');
    assert.equal(created.media.length, 1);
    assert.equal(created.media[0].w, POST_MAX_IMAGE_EDGE_PX);
    assert.ok(created.media[0].blob.size > 0);
    assert.ok(created.media[0].thumb.size > 0);

    // Edição de post (legenda, obra vinculada e adicionar 2ª imagem)
    const imgBlob2 = new Blob([new Uint8Array([50, 60, 70])], { type: 'image/png' });
    const updated = await updateProfilePost(
      created.id,
      {
        caption: 'Legenda editada com 2 fotos',
        workId: 'work-fundacao',
        media: [...created.media, imgBlob2],
      },
      { idbFactory: mockIdb, imageProcessor: mockImageProcessor }
    );
    assert.equal(updated.caption, 'Legenda editada com 2 fotos');
    assert.equal(updated.workId, 'work-fundacao');
    assert.equal(updated.media.length, 2);
    assert.equal(updated.media[0].order, 0);
    assert.equal(updated.media[1].order, 1);

    // Verifica que PostDetailModal NÃO chama onDeletePost direto sem abrir confirmação em sheet
    const detailSrc = readSrc('src/components/PostDetailModal.jsx');
    assert.match(detailSrc, /setConfirmDeleteOpen\(true\)/);
    assert.match(detailSrc, /data-testid="post-delete-confirm-sheet"/);
    assert.match(detailSrc, /data-testid="post-confirm-delete-btn"/);
    assert.match(detailSrc, /Excluir definitivamente/);

    // Exclusão efetiva no repositório após confirmação
    const delRes = await deleteProfilePost(created.id, { idbFactory: mockIdb });
    assert.equal(delRes.ok, true);
    const afterDelete = await getProfilePost(created.id, { idbFactory: mockIdb });
    assert.equal(afterDelete, null);
  });

  it('3. Limite de 1–10 imagens, GIF <= 5 MB sem recompressão (> 5 MB avisa), redução <= 1440 px / thumb <= 360 px e reordenação', async () => {
    assert.equal(POST_MAX_IMAGES, 10);
    assert.equal(validateMediaSelectionCount(8, 2).ok, true);
    const overLimit = validateMediaSelectionCount(8, 3);
    assert.equal(overLimit.ok, false);
    assert.match(overLimit.error, /10 imagens/);

    // Redimensionamento preserva proporção limitando o maior lado
    assert.deepEqual(computeScaledDimensions(2880, 1440, POST_MAX_IMAGE_EDGE_PX), {
      w: 1440,
      h: 720,
    });
    assert.deepEqual(computeScaledDimensions(1000, 2000, POST_THUMB_MAX_EDGE_PX), {
      w: 180,
      h: 360,
    });

    // GIF <= 5 MB aceito sem recompressão
    const smallGif = new Blob([new Uint8Array(1024)], { type: 'image/gif' });
    assert.equal(validatePostImageFile(smallGif).ok, true);
    const processedGif = await processPostMediaFile(smallGif, {
      order: 0,
      imageProcessor: mockImageProcessor,
    });
    assert.equal(processedGif.type, 'gif');
    assert.equal(processedGif.blob, smallGif); // mesma instância sem recompressão

    // GIF > 5 MB gera erro visível
    const hugeGif = {
      name: 'cena-gigante.gif',
      type: 'image/gif',
      size: POST_GIF_MAX_BYTES + 1024,
    };
    const hugeGifCheck = validatePostImageFile(hugeGif);
    assert.equal(hugeGifCheck.ok, false);
    assert.match(hugeGifCheck.error, /5 MB/);

    // Criar post com 11 imagens falha com erro visível
    const elevenBlobs = Array.from({ length: 11 }, (_, idx) =>
      new Blob([new Uint8Array([idx + 1])], { type: 'image/jpeg' })
    );
    await assert.rejects(
      () =>
        createProfilePost(
          { media: elevenBlobs, caption: 'Muitas fotos' },
          { imageProcessor: mockImageProcessor }
        ),
      /10 imagens/
    );

    // Reordenação atualiza `order` corretamente
    const reordered = reorderPostMedia(
      [
        { id: 'a', order: 0 },
        { id: 'b', order: 1 },
        { id: 'c', order: 2 },
      ],
      2,
      0
    );
    assert.deepEqual(
      reordered.map((x) => [x.id, x.order]),
      [
        ['c', 0],
        ['a', 1],
        ['b', 2],
      ]
    );
  });

  it('4. Bug caption/content corrigido no feed e detalhe do post + feed renderiza imagens do post e não a capa da obra', () => {
    const items = [
      {
        id: 'work-1',
        title: 'Solaris',
        coverUrl: 'https://example.com/solaris-cover.jpg',
        inBacklog: true,
      },
    ];
    const posts = [
      {
        id: 'post-caption-bug',
        workId: 'work-1',
        caption: 'Fotografia analógica da edição especial de Solaris',
        title: '',
        media: [
          {
            id: 'm1',
            type: 'image',
            url: 'https://example.com/minha-foto-real.jpg',
            order: 0,
          },
          {
            id: 'm2',
            type: 'image',
            url: 'https://example.com/minha-foto-2.jpg',
            order: 1,
          },
        ],
        createdAt: '2026-12-05T10:00:00.000Z',
      },
    ];

    const feed = buildProfilePersonalFeed(items, posts);
    const postEntry = feed.find((e) => e.id === 'feed-post-post-caption-bug');
    assert.ok(postEntry);
    assert.equal(postEntry.reviewText, 'Fotografia analógica da edição especial de Solaris');
    assert.equal(postEntry.caption, 'Fotografia analógica da edição especial de Solaris');
    assert.equal(postEntry.mediaCount, 2);

    // PostDetailModal exibe a legenda salva em `caption` e as imagens próprias no carrossel
    const detailHtml = renderToStaticMarkup(
      React.createElement(postDetailMod.PostDetailModal, {
        post: posts[0],
        profile: { handle: '@leitor' },
        linkedItem: items[0],
        onClose: () => {},
        onDeletePost: () => {},
      })
    );
    assert.match(detailHtml, /Fotografia analógica da edição especial de Solaris/);
    assert.match(detailHtml, /https:\/\/example\.com\/minha-foto-real\.jpg/);
    assert.match(detailHtml, /data-testid="post-carousel-counter"[^>]*>1\/2</);
  });

  it('5. Migração legada idempotente e verificada converte Base64 em Blob no IndexedDB e só então limpa localStorage e cine_codice_db_v1', async () => {
    const mockIdb = createMockIdbFactory({ initialVersion: 5 });
    const legacyPosts = [
      {
        id: 'legacy-post-1',
        itemId: 'work-1',
        title: 'Diário antigo',
        caption: 'Foto antiga salva em Base64',
        createdAt: '2026-11-10T12:00:00.000Z',
        media: [
          { id: 'img-1', type: 'image', url: SAMPLE_PNG_BASE64 },
          { id: 'img-2', type: 'image', url: SAMPLE_JPEG_BASE64 },
        ],
      },
      {
        id: 'legacy-text-only',
        title: 'Nota só de texto',
        caption: 'Sem fotos, apenas reflexão pessoal',
        createdAt: '2026-11-09T12:00:00.000Z',
        media: [],
      },
    ];

    const storage = createMemoryStorage({
      [domainConfig.postsStorageKey]: JSON.stringify(legacyPosts),
      cine_codice_db_v1: JSON.stringify({
        tables: { journal_entries: legacyPosts },
      }),
      cine_codice_relational_db_v1: JSON.stringify({
        tables: { journal_entries: legacyPosts },
      }),
    });

    const firstRun = await migrateLegacyPostsToIndexedDb({
      storage,
      idbFactory: mockIdb,
      imageProcessor: mockImageProcessor,
    });
    assert.equal(firstRun.ok, true);
    assert.equal(firstRun.verified, true);
    assert.equal(firstRun.migratedCount, 2);
    assert.equal(storage.getItem(POSTS_MIGRATED_FLAG_KEY), 'true');

    // IndexedDB agora guarda os Blobs + miniaturas convertidos
    const stored = await listProfilePosts({ idbFactory: mockIdb });
    assert.equal(stored.length, 2);
    const migratedImgPost = stored.find((p) => p.id === 'legacy-post-1');
    assert.equal(migratedImgPost.media.length, 2);
    assert.ok(migratedImgPost.media[0].blob.size > 0);
    assert.ok(migratedImgPost.media[0].thumb.size > 0);
    assert.equal(migratedImgPost.caption, 'Foto antiga salva em Base64');

    // localStorage e snapshots de DB não contêm mais NENHUM Base64 data:image/
    assert.equal(storage.getItem(domainConfig.postsStorageKey).includes('data:image/'), false);
    assert.equal(storage.getItem('cine_codice_db_v1').includes('data:image/'), false);
    assert.equal(storage.getItem('cine_codice_relational_db_v1').includes('data:image/'), false);

    // Metadados permaneceram no snapshot leve
    const cleanedPostsMeta = JSON.parse(storage.getItem(domainConfig.postsStorageKey));
    assert.equal(cleanedPostsMeta.length, 2);
    assert.equal(
      cleanedPostsMeta.find((p) => p.id === 'legacy-post-1').mediaCount,
      2
    );

    // Idempotência: segunda chamada é ignorada com sucesso
    const secondRun = await migrateLegacyPostsToIndexedDb({
      storage,
      idbFactory: mockIdb,
      imageProcessor: mockImageProcessor,
    });
    assert.equal(secondRun.ok, true);
    assert.equal(secondRun.skipped, true);
    assert.equal(secondRun.migratedCount, 0);
  });

  it('6. Migração com falha na verificação mantém originais Base64 intactos e não ativa a flag', async () => {
    const mockIdb = createMockIdbFactory({ initialVersion: 5 });
    const legacyPosts = [
      {
        id: 'legacy-fail-1',
        caption: 'Post protegido contra perda',
        createdAt: '2026-11-11T12:00:00.000Z',
        media: [{ id: 'img-1', type: 'image', url: SAMPLE_PNG_BASE64 }],
      },
    ];
    const originalPostsJson = JSON.stringify(legacyPosts);
    const originalDbJson = JSON.stringify({ tables: { journal_entries: legacyPosts } });

    const storage = createMemoryStorage({
      [domainConfig.postsStorageKey]: originalPostsJson,
      cine_codice_db_v1: originalDbJson,
    });

    const failedRun = await migrateLegacyPostsToIndexedDb({
      storage,
      idbFactory: mockIdb,
      imageProcessor: mockImageProcessor,
      // Simula falha de integridade na leitura de volta (imagem vazia / faltando)
      verifyOverride: async () => [
        {
          id: 'legacy-fail-1',
          caption: 'Post protegido contra perda',
          title: '',
          media: [],
        },
      ],
    });

    assert.equal(failedRun.ok, false);
    assert.equal(failedRun.verified, false);
    assert.match(failedRun.error, /mantidos intactos/i);
    assert.equal(storage.getItem(POSTS_MIGRATED_FLAG_KEY), null);
    assert.equal(storage.getItem(domainConfig.postsStorageKey), originalPostsJson);
    assert.equal(storage.getItem('cine_codice_db_v1'), originalDbJson);
  });

  it('7. Grade de Publicações: tile de carrossel, tile só de texto (tipográfico) e placeholder de imagem ausente no aparelho', () => {
    const blobImg = dataUrlToBlob(SAMPLE_PNG_BASE64);
    const posts = [
      {
        id: 'p-carousel',
        caption: 'Carrossel com 3 imagens',
        media: [
          { id: 'm1', blob: blobImg, thumb: blobImg, url: 'https://example.com/1.jpg', order: 0 },
          { id: 'm2', blob: blobImg, thumb: blobImg, url: 'https://example.com/2.jpg', order: 1 },
          { id: 'm3', blob: blobImg, thumb: blobImg, url: 'https://example.com/3.jpg', order: 2 },
        ],
        mediaCount: 3,
      },
      {
        id: 'p-text-only',
        caption: 'Primeira linha da reflexão literária\nSegunda linha detalhada',
        media: [],
        mediaCount: 0,
      },
      {
        id: 'p-restored-remote',
        caption: 'Post restaurado de outro celular',
        media: [],
        mediaCount: 2,
        missingLocalMedia: true,
      },
    ];

    const gridHtml = renderToStaticMarkup(
      React.createElement(postsGridMod.ProfilePostsGrid, {
        pins: [],
        posts,
        items: [],
        onOpenPin: () => {},
        onOpenPost: () => {},
        onManagePins: () => {},
      })
    );

    assert.match(gridHtml, /data-testid="profile-posts-grid"/);
    assert.match(gridHtml, /grid-cols-3/);
    assert.match(gridHtml, /data-testid="post-tile-carousel-icon"/);
    assert.match(gridHtml, /data-testid="post-tile-typographic"/);
    assert.match(gridHtml, /Primeira linha da reflexão literária/);
    assert.match(gridHtml, /data-testid="post-tile-missing-media"/);
    assert.ok(gridHtml.includes(MISSING_LOCAL_MEDIA_LABEL));

    // Confirma uso de loading="lazy", decoding="async", IntersectionObserver e URL.revokeObjectURL
    const gridSrc = readSrc('src/components/ProfilePostsGrid.jsx');
    assert.match(gridSrc, /loading="lazy"/);
    assert.match(gridSrc, /decoding="async"/);
    assert.match(gridSrc, /IntersectionObserver/);
    assert.match(gridSrc, /URL\.revokeObjectURL/);
  });

  it('8. Pins: máximo de 3 pins, reordenação, ordem regressiva 5->1 (Top 5) e 4->1 (Favoritos), Top 5 determinístico com empate', () => {
    // Limite máximo de 3 pins
    assert.equal(MAX_PROFILE_PINS, 3);
    let pins = [];
    pins = toggleProfilePin(pins, 'top5:reading').pins;
    pins = toggleProfilePin(pins, 'top5:cinema').pins;
    pins = toggleProfilePin(pins, 'favorites:life').pins;
    const fourthAttempt = toggleProfilePin(pins, 'top5:games');
    assert.equal(fourthAttempt.ok, false);
    assert.equal(fourthAttempt.pins.length, 3);
    assert.match(fourthAttempt.error, /máximo 3/i);

    // Reordenação e normalização
    const reorderedPins = reorderProfilePins(pins, 2, 0);
    assert.deepEqual(reorderedPins, ['favorites:life', 'top5:reading', 'top5:cinema']);
    assert.equal(
      normalizeProfilePins([
        'top5:reading',
        'top5:cinema',
        'top5:games',
        'top5:music',
        'favorites:life',
      ]).length,
      3
    );

    // Top 5 determinístico com empate (mesma nota 90 em 3 livros)
    const books = [
      { id: 'b-z', domain: 'reading', title: 'Zeta', rating: 90, ratingSource: 'manual', updatedAt: '2026-10-01T00:00:00Z' },
      { id: 'b-a', domain: 'reading', title: 'Alfa', rating: 90, ratingSource: 'manual', updatedAt: '2026-10-01T00:00:00Z' },
      { id: 'b-life', domain: 'reading', title: 'Obra Vida', rating: 90, ratingSource: 'manual', lifeWork: true, updatedAt: '2026-09-01T00:00:00Z' },
      { id: 'b-top', domain: 'reading', title: 'Obra Suprema', rating: 100, ratingSource: 'manual', favoriteRank: 1, updatedAt: '2026-11-01T00:00:00Z' },
      { id: 'b-mid', domain: 'reading', title: 'Meio', rating: 80, ratingSource: 'manual', favoriteRank: 2, updatedAt: '2026-11-02T00:00:00Z' },
      { id: 'b-low', domain: 'reading', title: 'Fora do Top 5', rating: 70, ratingSource: 'manual', updatedAt: '2026-11-03T00:00:00Z' },
    ];

    const forwardTop5 = computeDomainTopRatedWorks(books, 'reading', 5);
    const reversedTop5 = computeDomainTopRatedWorks([...books].reverse(), 'reading', 5);
    assert.deepEqual(
      forwardTop5.map((w) => w.id),
      reversedTop5.map((w) => w.id)
    );
    assert.deepEqual(
      forwardTop5.map((w) => w.id),
      ['b-top', 'b-life', 'b-a', 'b-z', 'b-mid']
    );

    // Reaproveita EXATAMENTE a mesma função de Métricas
    const metricsTop5 = computeDomainStatsMetrics(books, 'reading').topRatedWorks;
    assert.deepEqual(
      metricsTop5.map((w) => w.id),
      forwardTop5.map((w) => w.id)
    );

    // Pin Top 5 -> carrossel SEMPRE 5 -> 1 e capa do #1
    const top5Pin = resolveProfilePinData('top5:reading', books);
    assert.equal(top5Pin.title, 'Top 5 · Livros');
    assert.equal(top5Pin.coverWork.id, 'b-top');
    assert.deepEqual(
      top5Pin.carouselSlides.map((s) => s.rank),
      [5, 4, 3, 2, 1]
    );
    assert.equal(top5Pin.carouselSlides[0].work.id, 'b-mid');
    assert.equal(top5Pin.carouselSlides[4].work.id, 'b-top');
    assert.equal(top5Pin.carouselSlides[4].isFirstPlace, true);

    // Pin Favoritos da Vida -> carrossel SEMPRE 4 -> 1 (favoriteRank 1..4)
    const favItems = [
      { id: 'f1', domain: 'cinema', title: 'Fav 1', favoriteRank: 1, rating: 100, ratingSource: 'manual' },
      { id: 'f2', domain: 'reading', title: 'Fav 2', favoriteRank: 2, rating: 95, ratingSource: 'manual' },
      { id: 'f3', domain: 'games', title: 'Fav 3', favoriteRank: 3, rating: 92, ratingSource: 'manual' },
      { id: 'f4', domain: 'music', title: 'Fav 4', favoriteRank: 4, rating: 90, ratingSource: 'manual' },
    ];
    const favPin = resolveProfilePinData('favorites:life', favItems);
    assert.equal(favPin.coverWork.id, 'f1');
    assert.deepEqual(
      favPin.carouselSlides.map((s) => s.rank),
      [4, 3, 2, 1]
    );
    assert.equal(favPin.carouselSlides[0].aspectRatio, '1:1'); // Música usa 1:1
    assert.equal(favPin.carouselSlides[3].aspectRatio, '2:3'); // Cinema usa 2:3

    // Renderização do carrossel fullscreen mostra posição inicial #5 (ou #4) e usa StarRatingDisplay (sem literal de estrela)
    const carouselHtml = renderToStaticMarkup(
      React.createElement(pinCarouselMod.ProfilePinCarouselModal, {
        pin: top5Pin,
        onClose: () => {},
      })
    );
    assert.match(carouselHtml, /data-testid="pin-carousel-modal"/);
    assert.match(carouselHtml, /data-testid="pin-slide-rank-5"/);
    assert.match(carouselHtml, /#5/);
    assert.match(carouselHtml, /1\/5/);
    assert.equal(carouselHtml.includes('\u2605'), false);

    // Pin com 1 obra já destaca 1º Lugar
    const singlePin = resolveProfilePinData('top5:music', [
      { id: 'm-1', domain: 'music', title: 'Kind of Blue', rating: 100, ratingSource: 'manual' },
    ]);
    const singleHtml = renderToStaticMarkup(
      React.createElement(pinCarouselMod.ProfilePinCarouselModal, {
        pin: singlePin,
        onClose: () => {},
      })
    );
    assert.match(singleHtml, /data-testid="pin-slide-first-highlight"/);
    assert.match(singleHtml, /aspect-square/);
  });

  it('9. Perfil: cabeçalho com Obras / Publicações / Média (pt-BR), 3 abas por ícone (uma por vez) e Pins no início da grade', () => {
    const items = [
      { id: 'c1', domain: 'cinema', title: 'Stalker', status: 'completed', rating: 95, ratingSource: 'manual', favoriteRank: 1 },
      { id: 'c2', domain: 'cinema', title: 'Mirror', status: 'completed', rating: 85, ratingSource: 'manual' },
      { id: 'r1', domain: 'reading', title: 'Ficções', status: 'playing' },
    ];
    const posts = [
      { id: 'p1', caption: 'Post 1', media: [], mediaCount: 0, createdAt: '2026-12-01T00:00:00Z' },
      { id: 'p2', caption: 'Post 2', media: [], mediaCount: 0, createdAt: '2026-12-02T00:00:00Z' },
    ];

    // Média: (95+85)/2 = 90 -> 90/20 = 4,5 em pt-BR
    const headerStats = computeProfileHeaderStats(items, posts);
    assert.equal(headerStats.worksCount, 3);
    assert.equal(headerStats.postsCount, 2);
    assert.equal(headerStats.averageLabel, '4,5');

    const baseProps = {
      items,
      posts,
      profile: {
        displayName: 'Curador Akashic',
        handle: '@akashic',
        bio: 'Cinema, literatura e discos',
        profilePins: ['top5:cinema'],
      },
      storedReaderBooksCount: 2,
      onOpenJournalComposer: () => {},
      onOpenDedicatedLibrary: () => {},
    };

    // Aba 1: Publicações (apenas Publicações visível; pin aparece ANTES dos posts na grade)
    const htmlPosts = renderToStaticMarkup(
      React.createElement(profileScreenMod.ProfileScreen, {
        ...baseProps,
        initialTab: 'posts',
      })
    );
    assert.match(htmlPosts, /data-testid="profile-stat-works"[^>]*>3</);
    assert.match(htmlPosts, /data-testid="profile-stat-posts"[^>]*>2</);
    assert.match(htmlPosts, /data-testid="profile-stat-average"[^>]*>4,5</);
    assert.match(htmlPosts, /data-testid="profile-pin-tile-top5:cinema"/);
    assert.match(htmlPosts, /data-testid="profile-post-tile-p1"/);
    assert.ok(
      htmlPosts.indexOf('profile-pin-tile-top5:cinema') <
        htmlPosts.indexOf('profile-post-tile-p1')
    );
    assert.equal(htmlPosts.includes('data-testid="profile-collection-tab-panel"'), false);
    assert.equal(htmlPosts.includes('data-testid="profile-achievements-tab-panel"'), false);

    // Aba 2: Coleção (apenas Coleção visível)
    const htmlCollection = renderToStaticMarkup(
      React.createElement(profileScreenMod.ProfileScreen, {
        ...baseProps,
        initialTab: 'collection',
      })
    );
    assert.match(htmlCollection, /data-testid="profile-collection-tab-panel"/);
    assert.match(htmlCollection, /data-testid="profile-library-summary-row"/);
    assert.match(htmlCollection, /data-testid="collector-top4-showcase"/);
    assert.equal(htmlCollection.includes('data-testid="profile-posts-tab-panel"'), false);
    assert.equal(htmlCollection.includes('data-testid="profile-achievements-tab-panel"'), false);

    // Aba 3: Conquistas (apenas Conquistas visível)
    const htmlAchievements = renderToStaticMarkup(
      React.createElement(profileScreenMod.ProfileScreen, {
        ...baseProps,
        initialTab: 'achievements',
      })
    );
    assert.match(htmlAchievements, /data-testid="profile-achievements-tab-panel"/);
    assert.match(htmlAchievements, /data-testid="profile-achievements-section"/);
    assert.equal(htmlAchievements.includes('data-testid="profile-posts-tab-panel"'), false);
    assert.equal(htmlAchievements.includes('data-testid="profile-collection-tab-panel"'), false);
  });

  it('10. Backup v2 leva só metadados (zero Blobs/Base64) + profilePins aditivo, aceita backups antigos e restaura placeholder em outro aparelho', async () => {
    const localBlob = dataUrlToBlob(SAMPLE_PNG_BASE64);
    const db = buildCodiceDatabase({
      items: [{ id: 'w1', title: 'Duna', domain: 'reading' }],
      profile: {
        displayName: 'Leitor',
        handle: '@leitor',
        profilePins: ['top5:reading', 'favorites:life'],
      },
      posts: [
        {
          id: 'post-with-blobs',
          createdAt: '2026-12-05T09:00:00.000Z',
          updatedAt: '2026-12-05T09:05:00.000Z',
          caption: 'Edição capa dura',
          workId: 'w1',
          media: [
            { id: 'm1', type: 'image', blob: localBlob, thumb: localBlob, w: 1200, h: 900, order: 0 },
            { id: 'm2', type: 'image', blob: localBlob, thumb: localBlob, w: 1200, h: 900, order: 1 },
          ],
          mediaCount: 2,
        },
      ],
    });

    // Serialização JSON nunca inclui Base64 nem Blobs
    const serialized = JSON.stringify(db);
    assert.equal(serialized.includes('data:image/'), false);
    assert.deepEqual(db.tables.user_profile.profilePins, ['top5:reading', 'favorites:life']);
    assert.equal(db.tables.journal_entries.length, 1);
    assert.equal(db.tables.journal_entries[0].mediaCount, 2);
    assert.equal(db.tables.journal_entries[0].media.length, 0);
    assert.equal(db.tables.journal_entries[0].mediaOrder.length, 2);

    // Backup antigo (sem profilePins, sem mediaCount) continua 100% aceito
    const legacyBackup = migrateDatabase({
      schemaVersion: '1.1-cine-codice',
      tables: {
        works: [{ id: 'w-old', title: 'Antigo', domain: 'cinema' }],
        user_profile: { displayName: 'Antigo', handle: '@antigo', annualGoal: 18 },
        journal_entries: [{ id: 'old-j', title: 'Nota', caption: 'Texto antigo' }],
      },
    });
    const hydratedLegacy = hydrateAppSnapshotFromDatabase(legacyBackup);
    assert.deepEqual(hydratedLegacy.profile.profilePins, []);
    assert.equal(hydratedLegacy.posts.length, 1);
    assert.equal(hydratedLegacy.posts[0].caption, 'Texto antigo');
    assert.equal(hydratedLegacy.posts[0].missingLocalMedia, false);

    // Restauração em OUTRO aparelho (IndexedDB vazio) -> exibe placeholder discreto
    const otherDeviceIdb = createMockIdbFactory({ initialVersion: 5 });
    const hydratedNew = hydrateAppSnapshotFromDatabase(db);
    const restoredOtherDevice = await hydratePostsFromBackupMetadata(
      hydratedNew.posts,
      { idbFactory: otherDeviceIdb }
    );
    assert.equal(restoredOtherDevice.length, 1);
    assert.equal(restoredOtherDevice[0].missingLocalMedia, true);
    assert.equal(restoredOtherDevice[0].mediaCount, 2);

    const detailPlaceholderHtml = renderToStaticMarkup(
      React.createElement(postDetailMod.PostDetailModal, {
        post: restoredOtherDevice[0],
        profile: { handle: '@leitor' },
        onClose: () => {},
        onDeletePost: () => {},
      })
    );
    assert.match(detailPlaceholderHtml, /data-testid="post-detail-missing-media"/);
    assert.ok(detailPlaceholderHtml.includes(MISSING_LOCAL_MEDIA_LABEL));

    // Restauração no MESMO aparelho (que já tem os Blobs no IndexedDB) preserva os Blobs locais
    const sameDeviceIdb = createMockIdbFactory({ initialVersion: 5 });
    await createProfilePost(
      {
        id: 'post-with-blobs',
        media: [localBlob, localBlob],
        caption: 'Edição capa dura',
        workId: 'w1',
      },
      { idbFactory: sameDeviceIdb, imageProcessor: mockImageProcessor }
    );
    const restoredSameDevice = await hydratePostsFromBackupMetadata(
      hydratedNew.posts,
      { idbFactory: sameDeviceIdb }
    );
    assert.equal(restoredSameDevice[0].missingLocalMedia, false);
    assert.equal(restoredSameDevice[0].media.length, 2);
    assert.ok(restoredSameDevice[0].media[0].blob.size > 0);
  });

  it('11. Composer em NativeSheet não zera com atualização de items em segundo plano e WorkDetailPage expõe Publicar sobre esta obra', () => {
    const composerSrc = readSrc('src/components/JournalComposerModal.jsx');
    assert.match(composerSrc, /<NativeSheet/);
    assert.match(composerSrc, /initializedSessionRef/);
    // Garante que o useEffect de inicialização NÃO depende de `items` nem de `backlogItems`
    const initEffectMatch = composerSrc.match(
      /initializedSessionRef\.current = sessionKey;[\s\S]*?\}, \[([^\]]+)\]\);/
    );
    assert.ok(initEffectMatch, 'useEffect de inicialização do composer deve existir');
    assert.equal(initEffectMatch[1].includes('items'), false);
    assert.equal(initEffectMatch[1].includes('backlogItems'), false);
    // Sem título obrigatório
    assert.equal(/required\s+value=\{title\}/.test(composerSrc), false);

    // Renderiza composer aberto via SSR sem exigir título
    const composerHtml = renderToStaticMarkup(
      React.createElement(composerMod.JournalComposerModal, {
        isOpen: true,
        onClose: () => {},
        items: [{ id: 'w1', title: 'Duna', inBacklog: true }],
        initialItemId: 'w1',
        onPublish: () => {},
      })
    );
    assert.match(composerHtml, /data-testid="post-composer-sheet"/);
    assert.match(composerHtml, /Legenda \(opcional\)/);
    assert.match(composerHtml, /Vincular a uma obra \(opcional\)/);

    // WorkDetailPage aproveitou a prop `onOpenJournal` no menu ⋯
    const detailPageSrc = readSrc('src/components/WorkDetailPage.jsx');
    assert.match(detailPageSrc, /onOpenJournal = null/);
    assert.match(detailPageSrc, /Publicar sobre esta obra/);
    assert.match(detailPageSrc, /onOpenJournal\(item\.id\)/);

    // Nada sobre posts/blobs é enviado para o Supabase
    const syncSrc = readSrc('src/services/omniSyncService.js');
    assert.equal(syncSrc.includes('profile_posts'), false);

    // sanitizePostForMetadataOnly remove qualquer data: Base64 até do itemSnapshot
    const clean = sanitizePostForMetadataOnly({
      id: 'p-clean',
      caption: 'ok',
      itemSnapshot: { title: 'Duna', coverUrl: SAMPLE_PNG_BASE64 },
      media: [{ id: 'm1', url: SAMPLE_PNG_BASE64 }],
    });
    assert.equal(clean.itemSnapshot.coverUrl, null);
    assert.equal(clean.media.length, 0);
    assert.equal(clean.mediaCount, 1);
  });
});
