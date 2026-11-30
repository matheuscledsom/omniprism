/**
 * Serviço de dicionário offline-first do leitor (OmniPrism v2.7.4 — Fase 5B).
 *
 * Fontes verificadas ao vivo com CORS aberto (`access-control-allow-origin: *`):
 * - Inglês (`en`): DictionaryAPI.dev (`https://api.dictionaryapi.dev/api/v2/entries/en/{word}`)
 * - Português (`pt`): MediaWiki REST API v1 do Wikcionário PT
 *   (`https://pt.wiktionary.org/w/rest.php/v1/page/{word}` — a rota legada
 *   `/api/rest_v1/page/definition/` retorna HTTP 501 no `pt.wiktionary.org`).
 *
 * Cache persistido na store IndexedDB `dictionary_cache` (v4), timeout estrito de 5 s
 * e mensagem dedicada para palavra não encontrada.
 */

import { RELATIONAL_STORES } from '../api/limits.js';
import { createUuid } from './codiceDatabase.js';
import { openRelationalDb } from './relationalDb.js';

export const DICTIONARY_TIMEOUT_MS = 5000;

const memoryDictCache = new Map();

export function clearDictionaryCacheMemoryForTests() {
  memoryDictCache.clear();
}

export function resolveDictionaryLanguage(dcLanguage = '') {
  const clean = String(dcLanguage || '').trim().toLowerCase();
  if (clean.startsWith('en')) return 'en';
  if (clean.startsWith('pt')) return 'pt';
  return 'pt';
}

export function normalizeLookupWord(rawWord = '') {
  return String(rawWord || '')
    .trim()
    .replace(/^[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+|[^A-Za-zÀ-ÖØ-öø-ÿ0-9-]+$/g, '')
    .split(/\s+/)[0]
    ?.toLowerCase() || '';
}

function makeCacheKey(lang, normalizedWord) {
  return `${lang}:${normalizedWord}`;
}

async function openDictDb(idbFactory = null) {
  const db = await openRelationalDb(idbFactory);
  if (!db) return null;
  if (!db.objectStoreNames?.contains?.(RELATIONAL_STORES.dictionaryCache)) {
    db.close?.();
    return null;
  }
  return db;
}

export async function getCachedDictionaryEntry(lang, rawWord, { idbFactory = null } = {}) {
  const word = normalizeLookupWord(rawWord);
  if (!word) return null;
  const cacheKey = makeCacheKey(lang, word);

  const db = await openDictDb(idbFactory);
  if (db) {
    try {
      const entry = await new Promise((resolve) => {
        try {
          const tx = db.transaction(RELATIONAL_STORES.dictionaryCache, 'readonly');
          const req = tx.objectStore(RELATIONAL_STORES.dictionaryCache).get(cacheKey);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
      if (entry) {
        memoryDictCache.set(cacheKey, entry);
        return entry;
      }
    } finally {
      db.close?.();
    }
  }

  return memoryDictCache.get(cacheKey) || null;
}

export async function putCachedDictionaryEntry(entry, { idbFactory = null } = {}) {
  if (!entry?.cacheKey) return false;
  memoryDictCache.set(entry.cacheKey, entry);

  const db = await openDictDb(idbFactory);
  if (!db) return false;

  try {
    await new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(RELATIONAL_STORES.dictionaryCache, 'readwrite');
        tx.objectStore(RELATIONAL_STORES.dictionaryCache).put(entry);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error('dict cache put failed'));
        tx.onabort = () => reject(tx.error || new Error('dict cache put aborted'));
      } catch (err) {
        reject(err);
      }
    });
    return true;
  } catch {
    return false;
  } finally {
    db.close?.();
  }
}

export function buildWiktionaryFallbackUrl(rawWord = '', language = 'pt') {
  const cleanWord = normalizeLookupWord(rawWord) || String(rawWord || '').trim();
  if (!cleanWord) return '';
  const lang = resolveDictionaryLanguage(language);
  const host = lang === 'en' ? 'en.wiktionary.org' : 'pt.wiktionary.org';
  return `https://${host}/wiki/${encodeURIComponent(cleanWord)}`;
}

function stripNestedTemplates(text = '') {
  let out = String(text || '');
  for (let i = 0; i < 6 && /\{\{[^{}]*\}\}/.test(out); i += 1) {
    out = out.replace(/\{\{[^{}]*\}\}/g, '');
  }
  return out;
}

function isReadableDefinitionText(text = '') {
  const clean = String(text || '').trim();
  if (clean.length < 3) return false;
  if (/\{\{|\}\}|\[\[|\]\]|'''|==|^#/.test(clean)) return false;
  if (/<\/?[a-z][^>]*>/i.test(clean)) return false;
  return /[A-Za-zÀ-ÖØ-öø-ÿ0-9]/.test(clean);
}

function cleanWikitextLine(raw = '') {
  let text = String(raw || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/\{\{escopo\|[^|}]+\|([^}|]+)[^}]*\}\}/gi, '($1)')
    .replace(/\{\{(?:l|link|m|mention)\|[^|}]+\|([^}|]+)[^}]*\}\}/gi, '$1');

  text = stripNestedTemplates(text);

  text = text
    .replace(/\[\[(?:Ficheiro|Arquivo|File|Image|Categoria|Category):[^\]]+\]\]/gi, '')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/'''([^']+)'''/g, '$1')
    .replace(/''([^']+)''/g, '$1')
    .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&ldquo;|&rdquo;|&quot;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\(\s*\)/g, '')
    .replace(/^[\s,;:.—–-]+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return text;
}

/**
 * Extrai definições em português do wikitext retornado por
 * `https://pt.wiktionary.org/w/rest.php/v1/page/{palavra}`.
 */
export function parsePtWiktionaryRestPayload(payload = {}, fallbackWord = '') {
  const source = String(payload?.source || '');
  if (!source.trim()) return null;

  // Isola a seção de português `={{-pt-}}=`. Se a página tiver seções de outros idiomas
  // mas NÃO tiver `={{-pt-}}=`, descarta para não devolver definição de outra língua.
  let ptBlock = source;
  const hasAnyLangHeading = /^=\s*\{\{-[a-z-]+-\}\}\s*=/im.test(source);
  const ptIdx = source.search(/^=\s*\{\{-pt-\}\}\s*=/im);
  if (hasAnyLangHeading && ptIdx === -1) {
    return null;
  }
  if (ptIdx !== -1) {
    const afterPt = source.slice(ptIdx + 1);
    const nextLangRel = afterPt.search(/^=\s*\{\{-[a-z-]+-\}\}\s*=/im);
    ptBlock = nextLangRel !== -1 ? source.slice(ptIdx, ptIdx + 1 + nextLangRel) : source.slice(ptIdx);
  }

  const lines = ptBlock.split(/\r?\n/);
  let currentPos = '';
  const definitions = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const headingMatch = trimmed.match(/^==\s*([^=]+?)\s*==$/);
    if (headingMatch) {
      const heading = stripNestedTemplates(headingMatch[1])
        .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (/^(?:substantivo|verbo|adjetivo|advérbio|pronome|preposição|conjunção|interjeição|expressão|locução|numeral)/i.test(heading)) {
        currentPos = heading;
      } else if (/^(?:tradução|traduções|etimologia|sinônimos|antônimos|ver também|ligações externas)/i.test(heading)) {
        if (definitions.length > 0) break;
      }
      continue;
    }

    // Linha de definição `# ...` (ignora citações `#*` e sub-notas `#:`)
    if (/^#\s+[^*:#]/.test(trimmed)) {
      const cleaned = cleanWikitextLine(trimmed.replace(/^#\s+/, ''));
      if (isReadableDefinitionText(cleaned)) {
        definitions.push({
          partOfSpeech: currentPos || 'Português',
          definition: cleaned,
        });
      }
      if (definitions.length >= 4) break;
    }
  }

  if (definitions.length === 0) return null;

  const resolvedWord = String(payload?.title || fallbackWord).trim();
  return {
    word: resolvedWord,
    language: 'pt',
    phonetic: '',
    sourceLabel: 'Wikcionário (PT)',
    wiktionaryUrl: buildWiktionaryFallbackUrl(resolvedWord, 'pt'),
    definitions,
  };
}

/**
 * Extrai definições em inglês da resposta JSON da DictionaryAPI.dev.
 */
export function parseEnglishDictionaryApiPayload(payload, fallbackWord = '') {
  const first = Array.isArray(payload) ? payload[0] : null;
  if (!first || typeof first !== 'object') return null;

  const definitions = [];
  const meanings = Array.isArray(first.meanings) ? first.meanings : [];
  for (const m of meanings) {
    const pos = String(m?.partOfSpeech || '').trim();
    for (const def of Array.isArray(m?.definitions) ? m.definitions : []) {
      const text = String(def?.definition || '').trim();
      if (text) {
        definitions.push({
          partOfSpeech: pos,
          definition: text,
          example: String(def?.example || '').trim(),
        });
      }
      if (definitions.length >= 4) break;
    }
    if (definitions.length >= 4) break;
  }

  if (definitions.length === 0) return null;

  const phonetic =
    String(first.phonetic || '').trim() ||
    String((first.phonetics || []).find((p) => p?.text)?.text || '').trim();

  const resolvedWord = String(first.word || fallbackWord).trim();
  return {
    word: resolvedWord,
    language: 'en',
    phonetic,
    sourceLabel: 'DictionaryAPI.dev (EN)',
    wiktionaryUrl: buildWiktionaryFallbackUrl(resolvedWord, 'en'),
    definitions,
  };
}

/**
 * Consulta definição de uma palavra (cache IndexedDB `dictionary_cache` -> rede com timeout de 5 s).
 */
export async function lookupDictionaryWord(
  rawWord,
  {
    language = 'pt',
    fetchImpl = typeof fetch === 'function' ? fetch : null,
    idbFactory = null,
    timeoutMs = DICTIONARY_TIMEOUT_MS,
  } = {}
) {
  const word = normalizeLookupWord(rawWord);
  if (!word) {
    return {
      ok: false,
      notFound: true,
      error: 'Selecione uma palavra válida para consultar no dicionário.',
    };
  }

  const lang = resolveDictionaryLanguage(language);
  const cacheKey = makeCacheKey(lang, word);
  const wiktionaryUrl = buildWiktionaryFallbackUrl(word, lang);

  // 1. Cache local offline-first (`dictionary_cache`)
  const cached = await getCachedDictionaryEntry(lang, word, { idbFactory });
  if (cached && Array.isArray(cached.definitions) && cached.definitions.length > 0) {
    return {
      ok: true,
      fromCache: true,
      word: cached.word,
      language: cached.language,
      phonetic: cached.phonetic || '',
      sourceLabel: cached.sourceLabel || '',
      wiktionaryUrl: cached.wiktionaryUrl || wiktionaryUrl,
      definitions: cached.definitions,
    };
  }

  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      offline: true,
      word,
      language: lang,
      wiktionaryUrl,
      error: 'Sem conexão para consultar esta palavra (não encontrada no cache offline).',
    };
  }

  const encoded = encodeURIComponent(word);
  const endpoint =
    lang === 'en'
      ? `https://api.dictionaryapi.dev/api/v2/entries/en/${encoded}`
      : `https://pt.wiktionary.org/w/rest.php/v1/page/${encoded}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, Number(timeoutMs) || DICTIONARY_TIMEOUT_MS));

  try {
    const response = await fetchImpl(endpoint, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    });

    if (response.status === 404) {
      return {
        ok: false,
        notFound: true,
        word,
        language: lang,
        wiktionaryUrl,
        error: `Palavra “${word}” não encontrada no dicionário.`,
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        word,
        language: lang,
        wiktionaryUrl,
        error: 'O dicionário está temporariamente indisponível. Tente novamente em instantes.',
      };
    }

    const json = await response.json();
    const parsed =
      lang === 'en'
        ? parseEnglishDictionaryApiPayload(json, word)
        : parsePtWiktionaryRestPayload(json, word);

    if (!parsed || parsed.definitions.length === 0) {
      return {
        ok: false,
        notFound: true,
        word,
        language: lang,
        wiktionaryUrl,
        error: `Não foi encontrada uma definição legível para “${word}”.`,
      };
    }

    const cacheRecord = {
      cacheKey,
      ...parsed,
      wiktionaryUrl: parsed.wiktionaryUrl || wiktionaryUrl,
      cachedAt: new Date().toISOString(),
    };
    await putCachedDictionaryEntry(cacheRecord, { idbFactory });

    return {
      ok: true,
      fromCache: false,
      ...parsed,
      wiktionaryUrl: parsed.wiktionaryUrl || wiktionaryUrl,
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return {
        ok: false,
        timedOut: true,
        word,
        language: lang,
        wiktionaryUrl,
        error: 'O dicionário demorou mais de 5 segundos para responder. Tente novamente.',
      };
    }
    return {
      ok: false,
      offline: true,
      word,
      language: lang,
      wiktionaryUrl,
      error: 'Sem conexão para consultar esta palavra (não está salva no cache offline).',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Adiciona palavra ao vocabulário pessoal do livro evitando duplicatas por palavra normalizada.
 */
export function addWordToVocabularyList(existingVocab = [], { word, definition, context = '' } = {}) {
  const cleanWord = String(word || '').trim();
  const cleanDef = String(definition || '').trim();
  const normKey = normalizeLookupWord(cleanWord);
  const current = Array.isArray(existingVocab) ? existingVocab.filter(Boolean) : [];

  if (!normKey || !cleanDef) {
    return { added: false, duplicate: false, vocabulary: current };
  }

  const alreadyExists = current.some(
    (entry) => normalizeLookupWord(entry?.word || '') === normKey
  );
  if (alreadyExists) {
    return { added: false, duplicate: true, vocabulary: current };
  }

  const nextEntry = {
    id: createUuid(),
    word: cleanWord,
    definition: cleanDef,
    context: String(context || '').trim().slice(0, 280),
    createdAt: new Date().toISOString(),
  };

  return {
    added: true,
    duplicate: false,
    entry: nextEntry,
    vocabulary: [nextEntry, ...current],
  };
}
