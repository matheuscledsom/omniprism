/**
 * Central Kindle (OmniPrism v2.10.0 — Etapa 10A).
 *
 * Módulo 100% lazy (nunca importado no bundle inicial `index-*.js`) que unifica:
 * - Preparo de EPUB compatível com Send-to-Kindle (`Autor - Titulo.epub`, NCX+NAV, Dublin Core, <= 800px);
 * - Classificação de múltiplos arquivos USB (`My Clippings.txt` + `vocab.db` juntos ou separados);
 * - Pareamento fuzzy inteligente (`matchKindleBookToCatalog`) removendo subtítulos, edições, acentos e artigos;
 * - Auto-catalogação de livros descobertos no Kindle (`buildAutoCatalogWorkFromKindle`);
 * - Reconciliação segura de progresso usando `mergeExternalReadingProgress` (sem regressão, >= 98% conclui);
 * - Registro e estatísticas do dispositivo Kindle em `profile.einkDevices` (persistido no backup v2).
 */

import { inferDomainFromWork } from '../config/domainConfig.js';
import { createUuid } from '../services/codiceDatabase.js';
import {
  computeKindleProgressPatch,
  normalizeClippingsBookTitle,
  parseKindleTitleLine,
} from '../services/kindleClippings.js';
import {
  optimizeEpubForXteink,
  sanitizeFat32Filename,
} from '../services/xteinkOptimizer.js';
import {
  mergeExternalReadingProgress,
  normalizeEinkDevicesList,
  upsertEinkDevice,
} from './einkSyncSeeds.js';

export const KINDLE_USB_PATHS = Object.freeze({
  clippings: 'Kindle/documents/My Clippings.txt',
  vocabulary: 'Kindle/system/vocabulary/vocab.db',
  documentsDir: 'Kindle/documents/',
});

const LEADING_ARTICLE_RE = /^(?:o|a|os|as|um|uma|uns|umas|the|an|el|la|los|las|le|les)\s+/i;
const EDITION_PARENS_RE = /\s*(?:\([^)]*\)|\[[^\]]*\])\s*/g;
const SUBTITLE_SPLIT_RE = /\s*(?::|—|–|\s+-\s+)\s*/;

function stripAccents(raw = '') {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Gera nome limpo padrão para Send-to-Kindle / USB: `Autor - Titulo.epub` (ou `Titulo.epub`).
 */
export function buildKindleCleanFileName({
  title = '',
  author = '',
  fallbackName = 'livro.epub',
  asciiOnly = false,
} = {}) {
  const cleanTitle = String(title || '')
    .replace(/\.(?:kindle|xteink|eink)\.epub$/i, '')
    .replace(/\.epub$/i, '')
    .trim();
  const cleanAuthor = String(author || '').trim();

  let combined = '';
  if (cleanAuthor && cleanTitle) {
    combined = `${cleanAuthor} - ${cleanTitle}`;
  } else if (cleanTitle) {
    combined = cleanTitle;
  } else {
    combined = String(fallbackName || 'livro.epub')
      .replace(/\.(?:kindle|xteink|eink)\.epub$/i, '')
      .replace(/\.epub$/i, '')
      .trim();
  }

  const safeBase = sanitizeFat32Filename(combined || 'livro', {
    asciiOnly: Boolean(asciiOnly),
    maxLength: 92,
  });
  return `${safeBase}.epub`;
}

/**
 * Prepara um EPUB no perfil Kindle (Send-to-Kindle / USB):
 * - Dublin Core limpo (`dc:title`, `dc:creator`, `dc:language`)
 * - Sumário TOC NCX + NAV válido garantido
 * - CSS proprietário limpo e imagens reduzidas para <= 800 px
 * - Nome limpo `Autor - Titulo.epub` e tamanho final formatado em MB
 */
export async function prepareEpubForKindle(
  epubInput,
  {
    title = '',
    author = '',
    fileName = 'livro.epub',
    signal = null,
    onProgress = null,
    imageProcessor = undefined,
    asciiOnly = false,
  } = {}
) {
  const res = await optimizeEpubForXteink(epubInput, {
    profileId: 'kindle',
    fileName,
    signal,
    onProgress,
    ...(typeof imageProcessor === 'function' ? { imageProcessor } : {}),
    fat32Safe: asciiOnly,
  });

  if (!res?.ok) {
    return res;
  }

  const outputFileName = buildKindleCleanFileName({
    title: title || res.report?.title || '',
    author: author || res.report?.author || '',
    fallbackName: fileName,
    asciiOnly,
  });
  const bytes = Number(res.report?.optimizedBytes) || res.blob?.size || 0;
  const sizeMb = Math.round((bytes / (1024 * 1024)) * 100) / 100;
  const sizeMbLabel =
    bytes < 1024 * 1024
      ? `${Math.max(1, Math.round(bytes / 1024))} KB`
      : `${sizeMb.toFixed(2)} MB`;

  return {
    ...res,
    outputFileName,
    sizeMb,
    sizeMbLabel,
    sendToKindleReady: Boolean(res.report?.tocPreserved),
    report: {
      ...(res.report || {}),
      outputFileName,
      sizeMb,
      sizeMbLabel,
    },
  };
}

/**
 * Normalização fuzzy para pareamento entre títulos do Kindle e do catálogo OmniPrism:
 * remove "(Autor)", subtítulos após `:`, edições entre parênteses/colchetes, acentos e artigos iniciais.
 */
export function normalizeKindleFuzzyTitle(rawTitle = '') {
  const parsed = parseKindleTitleLine(rawTitle);
  let base = parsed.title || String(rawTitle || '').trim();
  base = base.replace(EDITION_PARENS_RE, ' ').trim();
  const [beforeSubtitle] = base.split(SUBTITLE_SPLIT_RE);
  if (beforeSubtitle && beforeSubtitle.trim().length >= 3) {
    base = beforeSubtitle.trim();
  }
  base = stripAccents(base)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove artigo inicial (ex.: "O ", "A ", "The ") mantendo títulos de 1 palavra intactos
  const withoutArticle = base.replace(LEADING_ARTICLE_RE, '').trim();
  return withoutArticle.length >= 2 ? withoutArticle : base;
}

function normalizeAuthorKey(rawAuthor = '') {
  return stripAccents(String(rawAuthor || ''))
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeWords(normalizedText = '') {
  return String(normalizedText || '')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

function computeTitleSimilarityScore(normA, normB, authorA = '', authorB = '') {
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  if (normA.length >= 4 && normB.length >= 4) {
    if (normA.includes(normB) || normB.includes(normA)) {
      const ratio = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
      if (ratio >= 0.55) {
        return Math.min(0.95, 0.78 + ratio * 0.17);
      }
    }
  }

  const tokensA = new Set(tokenizeWords(normA));
  const tokensB = new Set(tokenizeWords(normB));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  let score = union > 0 ? overlap / union : 0;

  // Bônus se o sobrenome/nome do autor também coincide
  const aKey = normalizeAuthorKey(authorA);
  const bKey = normalizeAuthorKey(authorB);
  if (aKey && bKey) {
    const aParts = tokenizeWords(aKey);
    const bParts = tokenizeWords(bKey);
    const authorOverlap = aParts.some((p) => p.length >= 3 && bParts.includes(p));
    if (authorOverlap) {
      score = Math.min(0.98, score + 0.18);
    }
  }

  return score;
}

/**
 * Pareia um livro detectado no Kindle (`My Clippings.txt` ou `vocab.db`) contra:
 * 1) Livros locais da Biblioteca (`libraryBooks`)
 * 2) Obras de Leitura na Estante (`catalogItems`)
 *
 * Usa correspondência exata primeiro, depois fuzzy (sem subtítulo, edição, acentos e artigos iniciais).
 */
export function matchKindleBookToCatalog(
  kindleBook = {},
  { libraryBooks = [], catalogItems = [] } = {}
) {
  const rawTitle = String(kindleBook?.title || '').trim();
  const parsedTitle = parseKindleTitleLine(rawTitle);
  const targetAuthor = String(kindleBook?.author || parsedTitle.author || '').trim();
  const exactKey = kindleBook?.normalizedTitle || normalizeClippingsBookTitle(rawTitle);
  const fuzzyKey = normalizeKindleFuzzyTitle(rawTitle);

  const safeLibBooks = (Array.isArray(libraryBooks) ? libraryBooks : []).filter(Boolean);
  const readingCatalog = (Array.isArray(catalogItems) ? catalogItems : []).filter(
    (item) => item && item.inBacklog !== false && inferDomainFromWork(item) === 'reading'
  );

  const scoreCandidate = (candTitle, candOriginalTitle, candAuthor) => {
    const candExact = normalizeClippingsBookTitle(candTitle || '');
    const candOrigExact = candOriginalTitle ? normalizeClippingsBookTitle(candOriginalTitle) : '';
    if (exactKey && (candExact === exactKey || (candOrigExact && candOrigExact === exactKey))) {
      return { score: 1, confidence: 'exact' };
    }
    const candFuzzy = normalizeKindleFuzzyTitle(candTitle || '');
    const candOrigFuzzy = candOriginalTitle ? normalizeKindleFuzzyTitle(candOriginalTitle) : '';
    const bestScore = Math.max(
      computeTitleSimilarityScore(fuzzyKey, candFuzzy, targetAuthor, candAuthor),
      candOrigFuzzy
        ? computeTitleSimilarityScore(fuzzyKey, candOrigFuzzy, targetAuthor, candAuthor)
        : 0
    );
    return {
      score: bestScore,
      confidence: bestScore >= 0.72 ? 'fuzzy' : 'none',
    };
  };

  let bestLib = null;
  let bestLibScore = 0;
  let bestLibConf = 'none';
  for (const book of safeLibBooks) {
    const { score, confidence } = scoreCandidate(book.title, '', book.author || '');
    if (score > bestLibScore) {
      bestLibScore = score;
      bestLib = book;
      bestLibConf = confidence;
    }
  }

  let bestWork = null;
  let bestWorkScore = 0;
  let bestWorkConf = 'none';
  for (const work of readingCatalog) {
    const { score, confidence } = scoreCandidate(
      work.title,
      work.originalTitle || '',
      work.author || work.creator || ''
    );
    if (score > bestWorkScore) {
      bestWorkScore = score;
      bestWork = work;
      bestWorkConf = confidence;
    }
  }

  const matchedLib = bestLibScore >= 0.72 ? bestLib : null;
  let matchedWork = bestWorkScore >= 0.72 ? bestWork : null;

  // Se o livro da biblioteca já tem vínculo com uma obra do catálogo, prioriza essa obra
  if (matchedLib?.workId) {
    const directLinked = readingCatalog.find((w) => String(w.id) === String(matchedLib.workId));
    if (directLinked) {
      matchedWork = directLinked;
    }
  }

  if (matchedLib || matchedWork) {
    const topScore = Math.max(matchedLib ? bestLibScore : 0, matchedWork ? bestWorkScore : 0);
    const confidence =
      bestLibConf === 'exact' || bestWorkConf === 'exact' ? 'exact' : 'fuzzy';
    return {
      status: 'matched',
      confidence,
      score: Math.round(topScore * 100) / 100,
      libraryBook: matchedLib,
      catalogWork: matchedWork,
      fuzzyTitle: fuzzyKey,
      reason:
        confidence === 'exact'
          ? 'Correspondência exata por título'
          : 'Pareamento inteligente (título/autor normalizado)',
    };
  }

  return {
    status: 'unmatched',
    confidence: 'none',
    score: Math.round(Math.max(bestLibScore, bestWorkScore) * 100) / 100,
    libraryBook: null,
    catalogWork: null,
    fuzzyTitle: fuzzyKey,
    reason: 'Título ainda não catalogado no OmniPrism',
  };
}

/**
 * Classifica múltiplos arquivos selecionados da pasta USB do Kindle
 * (`My Clippings.txt` + `vocab.db` juntos ou separados).
 */
export function classifyKindleSyncFiles(fileList = []) {
  const files = Array.from(fileList || []).filter(Boolean);
  const clippingsFiles = [];
  const vocabFiles = [];
  const unsupportedFiles = [];

  for (const file of files) {
    const name = String(file?.name || '').trim().toLowerCase();
    if (!name) continue;
    if (
      name.includes('clipping') ||
      (name.endsWith('.txt') && !name.includes('vocab'))
    ) {
      clippingsFiles.push(file);
    } else if (
      name.endsWith('.db') ||
      name.endsWith('.sqlite') ||
      name.endsWith('.csv') ||
      name.endsWith('.tsv') ||
      name.endsWith('.json') ||
      name.includes('vocab')
    ) {
      vocabFiles.push(file);
    } else {
      unsupportedFiles.push(file);
    }
  }

  return { clippingsFiles, vocabFiles, unsupportedFiles };
}

/**
 * Reconcilia o progresso do Kindle com o progresso local do OmniPrism usando
 * `mergeExternalReadingProgress` (`einkSyncSeeds.js`), protegendo contra regressão
 * acidental e marcando como Concluído quando atingir >= 98%.
 */
export function reconcileKindleBookProgress(
  kindleGroup = {},
  libraryBook = null,
  { linkedWork = null, nowIso = new Date().toISOString() } = {}
) {
  const basePatch = computeKindleProgressPatch(kindleGroup, libraryBook || {}, {
    linkedWork,
    nowIso,
  });

  const hasExternalSignal =
    typeof basePatch.progressPct === 'number' && Number.isFinite(basePatch.progressPct);

  if (!hasExternalSignal) {
    return {
      ...basePatch,
      canUpdate: false,
      adoptedExternal: false,
      reason: 'no-signal',
    };
  }

  const localPct = Math.max(
    Number(libraryBook?.progressPct ?? libraryBook?.progress) || 0,
    Number(linkedWork?.progress) || 0
  );
  const localUpdatedAt =
    libraryBook?.lastReadAt ||
    libraryBook?.updatedAt ||
    linkedWork?.updatedAt ||
    null;

  const merged = mergeExternalReadingProgress(
    {
      pct: localPct,
      location: libraryBook?.locator?.location || '',
      updatedAt: localUpdatedAt,
      source: 'internal',
    },
    {
      pct: basePatch.progressPct,
      location: basePatch.maxLocation ? String(basePatch.maxLocation) : '',
      updatedAt: kindleGroup?.progressSignal?.latestAddedAt || nowIso,
      source: 'kindle',
    },
    { completionThresholdPct: 98 }
  );

  if (!merged.adoptedExternal) {
    return {
      ...basePatch,
      canUpdate: false,
      adoptedExternal: false,
      progressPct: merged.pct,
      isCompleted: merged.status === 'completed',
      reason: merged.reason,
      bookPatch: null,
      workPatch: null,
    };
  }

  const isCompleted = merged.status === 'completed';
  const nextBookPatch = {
    ...(basePatch.bookPatch || {}),
    progressPct: merged.pct,
    status: isCompleted ? 'completed' : 'reading',
    lastReadAt: merged.updatedAt || nowIso,
    updatedAt: nowIso,
  };
  const nextWorkPatch = {
    ...(basePatch.workPatch || {}),
    progress: merged.pct,
    status: isCompleted ? 'completed' : 'playing',
    updatedAt: nowIso,
    ...(isCompleted
      ? {
          completedDate: linkedWork?.completedDate || String(nowIso).slice(0, 10),
          firstCompletedAt: linkedWork?.firstCompletedAt || nowIso,
        }
      : {}),
  };

  return {
    ...basePatch,
    canUpdate: true,
    adoptedExternal: true,
    progressPct: merged.pct,
    isCompleted,
    reason: merged.reason,
    bookPatch: nextBookPatch,
    workPatch: nextWorkPatch,
  };
}

/**
 * Monta payload completo para "+ Catalogar automaticamente" um livro descoberto no Kindle
 * já com progresso e destaques vinculados (zero SQL novo).
 */
export function buildAutoCatalogWorkFromKindle(
  kindleBook = {},
  {
    progressPct = 0,
    highlights = [],
    vocabulary = [],
    nowIso = new Date().toISOString(),
  } = {}
) {
  const parsed = parseKindleTitleLine(kindleBook?.title || '');
  const title = parsed.title || String(kindleBook?.title || 'Livro do Kindle').trim();
  const author = String(kindleBook?.author || parsed.author || '').trim();
  const safePct = Math.max(0, Math.min(100, Math.round(Number(progressPct) || 0)));
  const isCompleted = safePct >= 98;
  const workId = createUuid();
  const todayIso = String(nowIso).slice(0, 10);

  const workPayload = {
    id: workId,
    domain: 'reading',
    workType: 'book',
    title,
    author,
    creator: author || 'Autor desconhecido',
    bookFormat: 'Kindle',
    status: isCompleted ? 'completed' : 'playing',
    progress: safePct,
    inBacklog: true,
    isManual: true,
    sourceBadge: 'Kindle',
    startDate: todayIso,
    startedReadingAt: nowIso,
    ...(isCompleted
      ? {
          completedDate: todayIso,
          firstCompletedAt: nowIso,
        }
      : {}),
    updatedAt: nowIso,
    createdAt: nowIso,
  };

  const libraryBookRecord = {
    id: createUuid(),
    workId,
    title,
    author,
    format: 'epub',
    size: 0,
    hasLocalFile: false,
    blob: null,
    status: isCompleted ? 'completed' : 'reading',
    progressPct: safePct,
    highlights: Array.isArray(highlights) ? highlights : [],
    vocabulary: Array.isArray(vocabulary) ? vocabulary : [],
    bookmarks: [],
    lastReadAt: nowIso,
    startedReadingAt: nowIso,
    ...(isCompleted ? { firstCompletedAt: nowIso } : {}),
    updatedAt: nowIso,
    importedAt: nowIso,
  };

  return { workPayload, libraryBookRecord };
}

/**
 * Atualiza ou registra o perfil do dispositivo Kindle em `profile.einkDevices`
 * somando contadores cumulativos de destaques, vocabulário e livros sincronizados.
 */
export function updateKindleDeviceSyncStats(
  existingDevices = [],
  {
    deviceId = 'kindle-primary',
    label = '',
    addedHighlights = 0,
    addedVocab = 0,
    syncedBooks = 0,
    syncedAt = new Date().toISOString(),
  } = {}
) {
  const list = normalizeEinkDevicesList(existingDevices);
  const existing =
    list.find((d) => d.id === deviceId) ||
    list.find((d) => d.type === 'kindle') ||
    null;

  const targetId = existing?.id || deviceId;
  const targetLabel = String(label || existing?.label || 'Meu Kindle').trim() || 'Meu Kindle';
  const nextHighlights =
    (Number(existing?.highlightsImportedCount) || 0) + Math.max(0, Number(addedHighlights) || 0);
  const nextVocab =
    (Number(existing?.vocabImportedCount) || 0) + Math.max(0, Number(addedVocab) || 0);
  const nextBooks = Math.max(
    Number(existing?.booksSyncedCount) || 0,
    Math.max(0, Number(syncedBooks) || 0)
  );

  return upsertEinkDevice(list, {
    id: targetId,
    type: 'kindle',
    label: targetLabel,
    preferredFormat: existing?.preferredFormat || 'epub',
    lastSyncedAt: syncedAt,
    highlightsImportedCount: nextHighlights,
    vocabImportedCount: nextVocab,
    booksSyncedCount: nextBooks,
  });
}

/**
 * Localiza o primeiro dispositivo Kindle registrado em `profile.einkDevices`.
 */
export function findPrimaryKindleDevice(einkDevices = []) {
  const list = normalizeEinkDevicesList(einkDevices);
  return list.find((d) => d.type === 'kindle') || null;
}
