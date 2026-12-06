/**
 * Esquema compartilhado do banco IndexedDB de cache visual (`codice_image_cache_v1`).
 *
 * Unifica a versão aberta por `imagePipeline.js` (store `thumbnails`) e `manualCovers.js`
 * (store `manual_covers`), eliminando o `VersionError` silencioso entre v1 e v2 sem apagar dados.
 */

export const IMAGE_CACHE_DB_NAME = 'codice_image_cache_v1';
export const IMAGE_CACHE_DB_VERSION = 2;

export const IMAGE_CACHE_STORES = Object.freeze({
  thumbnails: 'thumbnails',
  manualCovers: 'manual_covers',
});

export function openImageCacheDb(idbFactory = null) {
  const factory =
    idbFactory || (typeof indexedDB !== 'undefined' ? indexedDB : null);
  if (!factory || typeof factory.open !== 'function') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const req = factory.open(IMAGE_CACHE_DB_NAME, IMAGE_CACHE_DB_VERSION);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(IMAGE_CACHE_STORES.thumbnails)) {
            db.createObjectStore(IMAGE_CACHE_STORES.thumbnails, {
              keyPath: 'cacheKey',
            });
          }
          if (!db.objectStoreNames.contains(IMAGE_CACHE_STORES.manualCovers)) {
            db.createObjectStore(IMAGE_CACHE_STORES.manualCovers, {
              keyPath: 'workId',
            });
          }
        } catch {
          // Modo privado pode restringir schema
        }
      };
      req.onsuccess = () => {
        const db = req.result || null;
        if (db) {
          db.onversionchange = () => {
            try {
              db.close?.();
            } catch {
              // Conexão já fechada
            }
          };
        }
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}
