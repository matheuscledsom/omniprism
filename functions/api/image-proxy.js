/**
 * Cloudflare Pages Function — Proxy seguro de capas e backdrops para Canvas 2D sem taint (OmniPrism v2.13.0).
 *
 * Rota: GET /api/image-proxy?url=<https-url-codificada>
 * Segurança anti-SSRF:
 * - Restrito a GET e mesma origem (`isAllowedSameOriginRequest`).
 * - Allowlist explícita de domínios públicos de capas (TMDB, RAWG, IGDB, AniList, MAL, OpenLibrary,
 *   Google Books, CoverArtArchive, Steam, Apple/iTunes, OMDb/Amazon, Wikimedia).
 * - Bloqueia protocolos não-HTTPS, credenciais na URL, portas não padrão, IPs e hosts privados.
 * - Redirecionamentos tratados manualmente (máx. 2 saltos), revalidando o destino na mesma allowlist.
 * - Valida Content-Type `image/*` (bloqueando `image/svg+xml`), teto de 8 MB e timeout de 8 s.
 */

import { isAllowedSameOriginRequest, jsonResponse } from '../_lib/proxyCore.js';

export const IMAGE_PROXY_TIMEOUT_MS = 8_000;
export const IMAGE_PROXY_MAX_BYTES = 8 * 1024 * 1024;
export const IMAGE_PROXY_MAX_REDIRECTS = 2;

export const IMAGE_PROXY_ALLOWED_HOSTS = Object.freeze([
  'image.tmdb.org',
  'media.rawg.io',
  'images.igdb.com',
  's4.anilist.co',
  'img.anili.st',
  'cdn.myanimelist.net',
  'static.tvmaze.com',
  'm.media-amazon.com',
  'img.omdbapi.com',
  'covers.openlibrary.org',
  'books.google.com',
  'books.googleusercontent.com',
  'coverartarchive.org',
  'archive.org',
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'shared.fastly.steamstatic.com',
  'cdn.akamai.steamstatic.com',
  'cdn.cloudflare.steamstatic.com',
  'store.steampowered.com',
  'www.freetogame.com',
  'www.cheapshark.com',
]);

export const IMAGE_PROXY_ALLOWED_SUFFIXES = Object.freeze([
  '.archive.org',
  '.mzstatic.com',
  '.googleusercontent.com',
  '.steamstatic.com',
]);

const ALLOWED_HOST_SET = new Set(IMAGE_PROXY_ALLOWED_HOSTS);
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function isAllowedProxyTargetUrl(rawUrl = '') {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const host = String(parsed.hostname || '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  if (IPV4_RE.test(host) || host.includes(':')) return false;

  if (ALLOWED_HOST_SET.has(host)) return true;
  return IMAGE_PROXY_ALLOWED_SUFFIXES.some(
    (suffix) => host.endsWith(suffix) && host.length > suffix.length
  );
}

function isAllowedImageContentType(rawType = '') {
  const mime = String(rawType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!mime.startsWith('image/')) return false;
  if (mime === 'image/svg+xml' || mime.includes('svg')) return false;
  return true;
}

export async function handleImageProxyRequest(
  context,
  { fetchImpl = fetch, cacheOverride = null, timeoutMs = IMAGE_PROXY_TIMEOUT_MS } = {}
) {
  const { request, waitUntil } = context || {};
  if (!request) {
    return jsonResponse({ error: 'invalid_request' }, 400);
  }
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'method_not_allowed' }, 405, { Allow: 'GET' });
  }
  if (!isAllowedSameOriginRequest(request)) {
    return jsonResponse({ error: 'forbidden_origin' }, 403);
  }

  let incomingUrl;
  try {
    incomingUrl = new URL(request.url);
  } catch {
    return jsonResponse({ error: 'invalid_url' }, 400);
  }

  const targetRaw = String(incomingUrl.searchParams.get('url') || '').trim();
  if (!targetRaw) {
    return jsonResponse({ error: 'missing_url' }, 400);
  }
  if (!isAllowedProxyTargetUrl(targetRaw)) {
    return jsonResponse({ error: 'forbidden_host' }, 403);
  }

  const edgeCache =
    cacheOverride || (typeof caches !== 'undefined' && caches?.default ? caches.default : null);
  const cacheKey = new Request(incomingUrl.toString(), { method: 'GET' });
  if (edgeCache && typeof edgeCache.match === 'function') {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) return hit;
    } catch {
      // Segue para busca upstream
    }
  }

  let currentUrl = targetRaw;
  let upstreamRes = null;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), timeoutMs);

  try {
    for (let hop = 0; hop <= IMAGE_PROXY_MAX_REDIRECTS; hop += 1) {
      upstreamRes = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
          'User-Agent': 'OmniPrismImageProxy/2.13',
        },
        signal: controller?.signal,
      });

      const status = Number(upstreamRes?.status || 0);
      if (status >= 300 && status < 400) {
        const loc = upstreamRes.headers?.get?.('location') || '';
        if (!loc || hop >= IMAGE_PROXY_MAX_REDIRECTS) {
          return jsonResponse({ error: 'redirect_blocked' }, 502);
        }
        let nextUrl;
        try {
          nextUrl = new URL(loc, currentUrl).toString();
        } catch {
          return jsonResponse({ error: 'redirect_invalid' }, 403);
        }
        if (!isAllowedProxyTargetUrl(nextUrl)) {
          return jsonResponse({ error: 'forbidden_redirect_host' }, 403);
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }
  } catch (err) {
    clearTimeout(timer);
    if (err?.name === 'AbortError') {
      return jsonResponse({ error: 'upstream_timeout' }, 504);
    }
    return jsonResponse({ error: 'upstream_unreachable' }, 502);
  } finally {
    clearTimeout(timer);
  }

  if (!upstreamRes || !upstreamRes.ok) {
    return jsonResponse(
      { error: 'upstream_error', upstreamStatus: Number(upstreamRes?.status || 502) },
      502
    );
  }

  const contentType = upstreamRes.headers?.get?.('content-type') || '';
  if (!isAllowedImageContentType(contentType)) {
    return jsonResponse({ error: 'unsupported_media_type' }, 415);
  }

  const contentLengthHeader = Number(upstreamRes.headers?.get?.('content-length') || 0);
  if (Number.isFinite(contentLengthHeader) && contentLengthHeader > IMAGE_PROXY_MAX_BYTES) {
    return jsonResponse({ error: 'image_too_large' }, 413);
  }

  let bytes;
  try {
    bytes = await upstreamRes.arrayBuffer();
  } catch {
    return jsonResponse({ error: 'upstream_read_failed' }, 502);
  }

  if (!bytes || bytes.byteLength === 0) {
    return jsonResponse({ error: 'empty_image' }, 502);
  }
  if (bytes.byteLength > IMAGE_PROXY_MAX_BYTES) {
    return jsonResponse({ error: 'image_too_large' }, 413);
  }

  const outResponse = new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': contentType.split(';')[0].trim(),
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });

  if (edgeCache && typeof edgeCache.put === 'function') {
    const putPromise = edgeCache.put(cacheKey, outResponse.clone()).catch(() => {});
    if (typeof waitUntil === 'function') {
      waitUntil(putPromise);
    }
  }

  return outResponse;
}

export async function onRequestGet(context) {
  return handleImageProxyRequest(context);
}

export async function onRequest(context) {
  return handleImageProxyRequest(context);
}
