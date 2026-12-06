import {
  getStatusLabelForDomain,
  inferDomainFromWork,
  normalizeDomainId,
} from '../config/domainConfig.js';

function humanizeUrlSlug(rawSlug) {
  const decoded = (() => {
    try {
      return decodeURIComponent(String(rawSlug || ''));
    } catch {
      return String(rawSlug || '');
    }
  })();
  return decoded
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitleKey(rawTitle) {
  return String(rawTitle || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isValidIsbn10(digits) {
  if (!/^\d{9}[\dX]$/i.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    const ch = digits[i].toUpperCase();
    const val = ch === 'X' ? 10 : Number(ch);
    sum += val * (10 - i);
  }
  return sum % 11 === 0;
}

function isValidIsbn13(digits) {
  if (!/^(?:978|979)\d{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 13; i += 1) {
    const val = Number(digits[i]);
    sum += val * (i % 2 === 0 ? 1 : 3);
  }
  return sum % 10 === 0;
}

/**
 * Reconhece URLs coladas de Steam, IMDb, Letterboxd, Goodreads, Spotify ou ISBN-10/ISBN-13
 * e extrai o identificador, dominio sugerido e termo limpo de busca.
 */
export function parsePastedWorkLinkOrIsbn(rawInput) {
  const input = String(rawInput || '').trim();
  if (!input) return { matched: false };

  // 1. Steam: https://store.steampowered.com/app/1245620/ELDEN_RING/
  const steamMatch = input.match(
    /(?:https?:\/\/)?(?:www\.)?store\.steampowered\.com\/app\/(\d+)(?:\/([^/?#]+))?/i
  );
  if (steamMatch) {
    const appId = steamMatch[1];
    const slugTitle = humanizeUrlSlug(steamMatch[2] || '');
    return {
      matched: true,
      provider: 'steam',
      providerLabel: 'Steam',
      suggestedDomain: 'games',
      externalId: appId,
      cleanQuery: slugTitle || appId,
      originalUrl: input,
    };
  }

  // 2. IMDb: https://www.imdb.com/title/tt0133093/
  const imdbMatch = input.match(
    /(?:https?:\/\/)?(?:(?:www|m)\.)?imdb\.com\/title\/(tt\d{5,12})/i
  );
  if (imdbMatch) {
    const ttId = imdbMatch[1].toLowerCase();
    return {
      matched: true,
      provider: 'imdb',
      providerLabel: 'IMDb',
      suggestedDomain: 'cinema',
      externalId: ttId,
      cleanQuery: ttId,
      originalUrl: input,
    };
  }

  // 3. Letterboxd: https://letterboxd.com/film/dune-part-two/
  const letterboxdMatch = input.match(
    /(?:https?:\/\/)?(?:www\.)?letterboxd\.com\/film\/([^/?#]+)/i
  );
  if (letterboxdMatch) {
    const slug = letterboxdMatch[1];
    const slugTitle = humanizeUrlSlug(slug);
    return {
      matched: true,
      provider: 'letterboxd',
      providerLabel: 'Letterboxd',
      suggestedDomain: 'cinema',
      externalId: slug.toLowerCase(),
      cleanQuery: slugTitle || slug,
      originalUrl: input,
    };
  }

  // 4. Goodreads: https://www.goodreads.com/book/show/44767458-dune
  const goodreadsMatch = input.match(
    /(?:https?:\/\/)?(?:www\.)?goodreads\.com\/book\/show\/(\d+)(?:[.-]([^/?#]+))?/i
  );
  if (goodreadsMatch) {
    const grId = goodreadsMatch[1];
    const slugTitle = humanizeUrlSlug(goodreadsMatch[2] || '');
    return {
      matched: true,
      provider: 'goodreads',
      providerLabel: 'Goodreads',
      suggestedDomain: 'reading',
      externalId: grId,
      cleanQuery: slugTitle || grId,
      originalUrl: input,
    };
  }

  // 5. Spotify: https://open.spotify.com/album/4LH4d3cOWNNsVw41Gqt2kv ou /track/...
  const spotifyMatch = input.match(
    /(?:https?:\/\/)?open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(album|track|artist)\/([A-Za-z0-9]{10,32})/i
  );
  if (spotifyMatch) {
    const kind = spotifyMatch[1].toLowerCase();
    const spotifyId = spotifyMatch[2];
    return {
      matched: true,
      provider: 'spotify',
      providerLabel: 'Spotify',
      suggestedDomain: 'music',
      spotifyKind: kind,
      externalId: spotifyId,
      cleanQuery: spotifyId,
      originalUrl: input,
    };
  }

  // 6. ISBN-10 ou ISBN-13 (com ou sem prefixo "ISBN")
  const isbnCandidate = input.replace(/^isbn(?:-?(?:10|13))?[:\s-]*/i, '').trim();
  const compactIsbn = isbnCandidate.replace(/[-\s]/g, '').toUpperCase();
  if (
    /^[\dX]+$/.test(compactIsbn) &&
    (compactIsbn.length === 10 || compactIsbn.length === 13) &&
    (isValidIsbn13(compactIsbn) || isValidIsbn10(compactIsbn))
  ) {
    return {
      matched: true,
      provider: 'isbn',
      providerLabel: 'ISBN',
      suggestedDomain: 'reading',
      externalId: compactIsbn,
      isbn: compactIsbn,
      cleanQuery: compactIsbn,
      originalUrl: '',
    };
  }

  return { matched: false };
}

/**
 * Detecta duplicata inline antes de salvar (titulo normalizado + mesmo mundo, ou ID externo).
 * Nunca bloqueia o salvamento: apenas retorna aviso + referencia para abrir a ficha existente.
 */
export function findInlineDuplicateInCatalog(candidate, items = []) {
  if (!candidate || typeof candidate !== 'object' || !Array.isArray(items) || items.length === 0) {
    return null;
  }

  const targetDomain = normalizeDomainId(
    candidate.domain || inferDomainFromWork(candidate)
  );
  const targetTitleKey = normalizeTitleKey(candidate.title || candidate.name || '');
  const targetImdb = String(candidate.ids?.imdb || candidate.imdbId || '').trim().toLowerCase();
  const targetIsbn = String(
    candidate.ids?.isbn || candidate.isbnOrDoi || candidate.isbn || ''
  )
    .replace(/[^0-9X]/gi, '')
    .toUpperCase();

  for (const item of items) {
    if (!item || item.inBacklog === false) continue;
    if (candidate.id && item.id && String(candidate.id) === String(item.id)) continue;

    const itemDomain = inferDomainFromWork(item);
    if (itemDomain !== targetDomain) continue;

    const itemImdb = String(item.ids?.imdb || item.imdbId || '').trim().toLowerCase();
    const itemIsbn = String(item.ids?.isbn || item.isbnOrDoi || item.isbn || '')
      .replace(/[^0-9X]/gi, '')
      .toUpperCase();

    const matchesId =
      (targetImdb && itemImdb && targetImdb === itemImdb) ||
      (targetIsbn && targetIsbn.length >= 10 && itemIsbn && targetIsbn === itemIsbn);

    const itemTitleKey = normalizeTitleKey(item.title || '');
    const itemOrigKey = normalizeTitleKey(item.originalTitle || '');
    const matchesTitle =
      targetTitleKey.length >= 2 &&
      (targetTitleKey === itemTitleKey || (itemOrigKey && targetTitleKey === itemOrigKey));

    if (matchesId || matchesTitle) {
      const statusLabel = getStatusLabelForDomain(item.status || 'queued', itemDomain);
      return {
        item,
        match: item,
        status: item.status || 'queued',
        statusLabel,
        message: `Já está na sua Estante (${statusLabel})`,
        label: `Já está na sua Estante (${statusLabel})`,
      };
    }
  }

  return null;
}
