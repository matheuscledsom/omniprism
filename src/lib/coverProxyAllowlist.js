/**
 * Allowlist estrita de domínios públicos de capas e backdrops para fetch seguro / proxy same-origin.
 * Impede SSRF e bloqueia qualquer host de terceiros arbitrário (ex.: URLs desconhecidas).
 */

export const ALLOWED_COVER_HOSTS = Object.freeze([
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

export const ALLOWED_COVER_HOST_SUFFIXES = Object.freeze([
  '.archive.org',
  '.mzstatic.com',
  '.googleusercontent.com',
  '.steamstatic.com',
]);

const ALLOWED_HOST_SET = new Set(ALLOWED_COVER_HOSTS);
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function isAllowedCoverImageUrl(rawUrl = '') {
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
  return ALLOWED_COVER_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

export function buildSameOriginImageProxyUrl(rawUrl = '', proxyBase = '/api/image-proxy') {
  const clean = String(rawUrl || '').trim();
  if (!isAllowedCoverImageUrl(clean)) return '';
  return `${proxyBase}?url=${encodeURIComponent(clean)}`;
}
