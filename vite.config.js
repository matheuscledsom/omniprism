import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { OMNIPRISM_VERSION } from './src/config/appVersion.js';

export const PWA_IMAGE_CACHE_BUDGET_MB = 80;
export const PWA_IMAGE_CACHE_MAX_ENTRIES = 320;
export const APP_BUILD_VERSION = OMNIPRISM_VERSION;

// Somente hosts de capas externas (todos presentes também em connect-src no CSP para o Service Worker)
export const PWA_EXTERNAL_COVER_URL_PATTERN =
  /^https:\/\/(image\.tmdb\.org|s4\.anilist\.co|img\.anili\.st|cdn\.myanimelist\.net|static\.tvmaze\.com|m\.media-amazon\.com|img\.omdbapi\.com|commons\.wikimedia\.org|upload\.wikimedia\.org|books\.google\.com|books\.googleusercontent\.com|covers\.openlibrary\.org|images\.igdb\.com|media\.rawg\.io|shared\.fastly\.steamstatic\.com|cdn\.akamai\.steamstatic\.com|cdn\.cloudflare\.steamstatic\.com|coverartarchive\.org|(?:[a-z0-9-]+\.)*archive\.org|(?:[a-z0-9-]+\.)*mzstatic\.com)\/.*/i;

// Somente objetos públicos do bucket `covers` no Supabase Storage — NUNCA /rest/v1 ou /auth/v1
export const PWA_SUPABASE_COVER_URL_PATTERN =
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/covers\/.*/i;

function resolveGitCommitShort() {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .trim();
  } catch {
    return 'dev';
  }
}

export function buildVersionManifestInfo() {
  return {
    version: APP_BUILD_VERSION,
    buildTime: new Date().toISOString(),
    commit: resolveGitCommitShort(),
  };
}

function omniprismVersionJsonPlugin(versionInfo) {
  return {
    name: 'omniprism-version-json',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: `${JSON.stringify(versionInfo, null, 2)}\n`,
      });
    },
  };
}

const buildVersionInfo = buildVersionManifestInfo();

export default defineConfig({
  define: {
    __OMNIPRISM_VERSION_INFO__: JSON.stringify(buildVersionInfo),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }
          if (id.includes('node_modules/dompurify')) {
            return 'vendor-sanitize';
          }
          if (id.includes('node_modules/@supabase')) {
            return 'vendor-supabase';
          }
          if (id.includes('node_modules/foliate-js')) {
            return 'vendor-foliate';
          }
        },
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    omniprismVersionJsonPlugin(buildVersionInfo),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      workbox: {
        cleanupOutdatedCaches: true,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/version\.json$/],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,webmanifest}'],
        globIgnores: [
          '**/version.json',
          '**/pdf.worker.min-*.mjs',
          '**/pdf-*.js',
          '**/jszip.min-*.js',
          '**/opendyslexic-*',
          '**/vendor-foliate-*.js',
          '**/epubFoliateEngine-*.js',
          '**/pdfToEpubConverter-*.js',
          '**/xteinkOptimizer-*.js',
          '**/epubValidator-*.js',
          '**/epubInspector-*.js',
          '**/kindleVocabImporter-*.js',
          '**/bookCoverLayout-*.js',
          '**/BookCoverStudioModal-*.js',
          '**/LibraryToolsSheets-*.js',
          '**/MyLibraryScreen-*.js',
          '**/WorkShareCardModal-*.js',
          '**/workShareCard-*.js',
          '**/ShareStudioModal-*.js',
          '**/collectionShareCard-*.js',
          '**/shareBackground-*.js',
          '**/shareCardLayout-*.js',
          '**/shareCardModel-*.js',
          '**/shareCardMotifs-*.js',
          '**/shareCardGlassRenderer-*.js',
          '**/worldReactionTags-*.js',
          '**/platformBadges-*.js',
          '**/shareStudioSelection-*.js',
          '**/NativeGalleryDev-*.js',
          '**/DiagnosticsPanel-*.js',
          '**/OracleWidget-*.js',
          '**/ImportCatalogModal-*.js',
          '**/WorkTransmediaSection-*.js',
          '**/transmediaGraph-*.js',
          '**/entityDiscoveryService-*.js',
          '**/VocabularyFlashcardsSheet-*.js',
          '**/GameSessionSheet-*.js',
          '**/einkImagePipeline-*.js',
          '**/mangaEinkConverter-*.js',
          '**/xteinkBookStudio-*.js',
          '**/EinkStudioSheet-*.js',
          '**/omniKindleEngine-*.js',
          '**/kindleDelivery-*.js',
          '**/deviceFolders-*.js',
          '**/omniKindleSenderLogic-*.js',
          '**/OmniKindleSenderSheet-*.js',
        ],
        runtimeCaching: [
          {
            // Isola requisições CORS (ex.: Canvas 2D do Share Studio) para NUNCA servir respostas
            // opacas (status 0) guardadas por <img> sem CORS em cine-codice-posters-lru-80mb.
            urlPattern: ({ request, url }) =>
              request.mode === 'cors' &&
              (/^https:\/\/(image\.tmdb\.org|s4\.anilist\.co|img\.anili\.st|cdn\.myanimelist\.net|static\.tvmaze\.com|m\.media-amazon\.com|img\.omdbapi\.com|commons\.wikimedia\.org|upload\.wikimedia\.org|books\.google\.com|books\.googleusercontent\.com|covers\.openlibrary\.org|images\.igdb\.com|media\.rawg\.io|shared\.fastly\.steamstatic\.com|cdn\.akamai\.steamstatic\.com|cdn\.cloudflare\.steamstatic\.com|coverartarchive\.org|(?:[a-z0-9-]+\.)*archive\.org|(?:[a-z0-9-]+\.)*mzstatic\.com)\/.*/i.test(
                url.href
              ) ||
                /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/covers\/.*/i.test(
                  url.href
                )),
            handler: 'CacheFirst',
            options: {
              cacheName: 'cine-codice-posters-cors-lru-40mb',
              expiration: {
                maxEntries: 160,
                maxAgeSeconds: 60 * 60 * 24 * 30,
                purgeOnQuotaError: true,
              },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
          {
            urlPattern: PWA_EXTERNAL_COVER_URL_PATTERN,
            handler: 'CacheFirst',
            options: {
              cacheName: 'cine-codice-posters-lru-80mb',
              expiration: {
                maxEntries: PWA_IMAGE_CACHE_MAX_ENTRIES,
                maxAgeSeconds: 60 * 60 * 24 * 30,
                purgeOnQuotaError: true,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: PWA_SUPABASE_COVER_URL_PATTERN,
            handler: 'CacheFirst',
            options: {
              cacheName: 'omniprism-supabase-covers-lru-40mb',
              expiration: {
                maxEntries: 160,
                maxAgeSeconds: 60 * 60 * 24 * 30,
                purgeOnQuotaError: true,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
});
