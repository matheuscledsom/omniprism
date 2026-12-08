/**
 * Utilitarios puros do Leitor EPUB Pro (OmniPrism v2.9.0 — Etapa 9A):
 * - Enriquecimento do Sumario Interativo (TOC) com progresso e tempo restante real (fallback 220 WPM)
 * - Destaque de ocorrencias na busca in-book (insensivel a acentos e caixa)
 * - Extracao de trecho inicial e registro estruturado de marcadores rapidos (bookmarks)
 * - Formatacao tabular da barra inferior de capitulo (`Cap. X/Y · ~Z min restantes · P%`)
 */

export const READER_PRO_FALLBACK_WPM = 220;
const MIN_VALID_SESSIONS_FOR_REAL_WPM = 3;
const ESTIMATED_WORDS_PER_CHAR = 1 / 5.5;
const ESTIMATED_WORDS_PER_PAGE = 260;

function stripDiacriticsLower(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Calcula o ritmo real de leitura (palavras/min) a partir das sessoes validas
 * (`activeMs` ou `endedAt - startedAt` >= 20 s). Usa fallback de 220 WPM quando
 * ainda nao ha historico suficiente (< 3 sessoes validas).
 */
export function resolveEffectiveReadingWpm(
  sessions = [],
  { fallbackWpm = READER_PRO_FALLBACK_WPM, minSessions = MIN_VALID_SESSIONS_FOR_REAL_WPM } = {}
) {
  const list = Array.isArray(sessions) ? sessions : [];
  let validSessions = 0;
  let totalWords = 0;
  let totalMinutes = 0;

  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    let durationMs = Number(s.activeMs);
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      const startMs = Date.parse(String(s.startedAt || ''));
      const endMs = Date.parse(String(s.endedAt || ''));
      durationMs = Number.isFinite(startMs) && Number.isFinite(endMs) ? endMs - startMs : 0;
    }
    if (durationMs < 20_000) continue;

    const words = Number(s.wordsRead);
    const derivedWords =
      Number.isFinite(words) && words > 0
        ? words
        : Math.max(0, Number(s.pagesRead) || 0) * ESTIMATED_WORDS_PER_PAGE;
    if (derivedWords <= 0) continue;

    validSessions += 1;
    totalWords += derivedWords;
    totalMinutes += durationMs / 60_000;
  }

  if (validSessions < minSessions || totalMinutes <= 0) {
    return {
      wpm: fallbackWpm,
      isFallback: true,
      validSessions,
    };
  }

  const rawWpm = Math.round(totalWords / totalMinutes);
  return {
    wpm: Math.max(80, Math.min(700, rawWpm)),
    isFallback: false,
    validSessions,
  };
}

export function formatRemainingMinutesLabel(minutes) {
  const safeMin = Math.max(0, Number(minutes) || 0);
  if (safeMin <= 0.1) return 'Concluído';
  if (safeMin < 1) return '< 1 min';
  const rounded = Math.round(safeMin);
  if (rounded < 60) return `~${rounded} min`;
  const hours = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return rem > 0 ? `~${hours} h ${rem} min` : `~${hours} h`;
}

function resolveChapterWords(chapterWordCounts, chapterCharLengths, index) {
  const explicit = Number(chapterWordCounts?.[index]);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const chars = Number(chapterCharLengths?.[index]);
  if (Number.isFinite(chars) && chars > 0) {
    return Math.max(20, Math.round(chars * ESTIMATED_WORDS_PER_CHAR));
  }
  return 400;
}

/**
 * Constroi o modelo enriquecido do Sumario Interativo (TOC) com:
 * - Capitulo atual destacado
 * - Porcentagem concluida do capitulo e do livro
 * - Tempo estimado restante do capitulo atual e do livro inteiro (`tabular-nums`)
 */
export function buildInteractiveTocEntries({
  toc = [],
  chapterCharLengths = [],
  chapterWordCounts = [],
  currentChapterIndex = 0,
  currentCharOffset = 0,
  wpm = READER_PRO_FALLBACK_WPM,
} = {}) {
  const safeWpm = Math.max(80, Number(wpm) || READER_PRO_FALLBACK_WPM);
  const totalChapters = Math.max(
    Array.isArray(chapterCharLengths) ? chapterCharLengths.length : 0,
    Array.isArray(chapterWordCounts) ? chapterWordCounts.length : 0,
    Array.isArray(toc) ? toc.length : 0,
    1
  );
  const safeCurIdx = Math.max(0, Math.min(totalChapters - 1, Math.floor(Number(currentChapterIndex) || 0)));

  const perChapterWords = [];
  let totalBookWords = 0;
  for (let i = 0; i < totalChapters; i += 1) {
    const w = resolveChapterWords(chapterWordCounts, chapterCharLengths, i);
    perChapterWords.push(w);
    totalBookWords += w;
  }

  const curChapterChars = Math.max(1, Number(chapterCharLengths?.[safeCurIdx]) || 2400);
  const curRatio = Math.max(0, Math.min(1, (Number(currentCharOffset) || 0) / curChapterChars));

  let wordsBeforeCurrent = 0;
  for (let i = 0; i < safeCurIdx; i += 1) {
    wordsBeforeCurrent += perChapterWords[i];
  }
  const curChapterTotalWords = perChapterWords[safeCurIdx] || 400;
  const curChapterReadWords = Math.round(curChapterTotalWords * curRatio);
  const curChapterRemainingWords = Math.max(0, curChapterTotalWords - curChapterReadWords);

  let wordsAfterCurrent = 0;
  for (let i = safeCurIdx + 1; i < totalChapters; i += 1) {
    wordsAfterCurrent += perChapterWords[i];
  }

  const bookReadWords = wordsBeforeCurrent + curChapterReadWords;
  const bookRemainingWords = curChapterRemainingWords + wordsAfterCurrent;

  const chapterRemainingMin = curChapterRemainingWords / safeWpm;
  const bookRemainingMin = bookRemainingWords / safeWpm;
  const bookProgressPct =
    totalBookWords > 0
      ? Math.max(0, Math.min(100, Math.round((bookReadWords / totalBookWords) * 100)))
      : 0;

  const safeToc = Array.isArray(toc) && toc.length > 0
    ? toc
    : Array.from({ length: totalChapters }, (_, idx) => ({
        id: `toc-${idx}`,
        label: `Capítulo ${idx + 1}`,
        chapterIndex: idx,
      }));

  const entries = safeToc.map((entry, idx) => {
    const chIdx =
      typeof entry.chapterIndex === 'number' && Number.isFinite(entry.chapterIndex)
        ? Math.max(0, Math.min(totalChapters - 1, entry.chapterIndex))
        : Math.min(totalChapters - 1, idx);
    const chWords = perChapterWords[chIdx] || 400;
    const isActive = chIdx === safeCurIdx;
    const isCompleted = chIdx < safeCurIdx;
    const chapterPct = isCompleted ? 100 : isActive ? Math.round(curRatio * 100) : 0;
    const remainingWordsForRow = isCompleted
      ? 0
      : isActive
        ? curChapterRemainingWords
        : chWords;
    const remainingMinForRow = remainingWordsForRow / safeWpm;

    let wordsUpToStart = 0;
    for (let k = 0; k < chIdx; k += 1) {
      wordsUpToStart += perChapterWords[k];
    }
    const bookPctAtStart =
      totalBookWords > 0 ? Math.round((wordsUpToStart / totalBookWords) * 100) : 0;

    return {
      ...entry,
      chapterIndex: chIdx,
      chapterNumber: chIdx + 1,
      totalChapters,
      isActive,
      isCompleted,
      chapterPct,
      chapterRemainingMin: remainingMinForRow,
      chapterRemainingLabel: isCompleted
        ? 'Concluído'
        : formatRemainingMinutesLabel(remainingMinForRow),
      bookPctAtStart,
    };
  });

  return {
    entries,
    totalChapters,
    currentChapterNumber: safeCurIdx + 1,
    chapterProgressPct: Math.round(curRatio * 100),
    chapterRemainingMin,
    chapterRemainingLabel: formatRemainingMinutesLabel(chapterRemainingMin),
    bookRemainingMin,
    bookRemainingLabel: formatRemainingMinutesLabel(bookRemainingMin),
    bookProgressPct,
    wpm: safeWpm,
  };
}

/**
 * Divide um trecho de resultado de busca em partes `{ text, matched }`
 * destacando todas as ocorrencias do termo sem diferenciar caixa ou acentos.
 */
export function splitSearchSnippetParts(snippet = '', query = '') {
  const raw = String(snippet || '');
  const cleanQuery = String(query || '').trim();
  if (!raw || cleanQuery.length < 2) {
    return raw ? [{ text: raw, matched: false }] : [];
  }

  const normQuery = stripDiacriticsLower(cleanQuery);
  if (!normQuery) return [{ text: raw, matched: false }];

  // Constroi mapa de indice normalizado -> indice original no texto bruto
  const origChars = Array.from(raw);
  let normText = '';
  const normToOrig = [];
  for (let i = 0; i < origChars.length; i += 1) {
    const piece = stripDiacriticsLower(origChars[i]);
    for (let j = 0; j < piece.length; j += 1) {
      normText += piece[j];
      normToOrig.push(i);
    }
  }

  const parts = [];
  let cursorOrig = 0;
  let searchFrom = 0;

  while (searchFrom < normText.length) {
    const hitNorm = normText.indexOf(normQuery, searchFrom);
    if (hitNorm === -1) break;
    const startOrig = normToOrig[hitNorm];
    const endNorm = hitNorm + normQuery.length - 1;
    const endOrig = (normToOrig[endNorm] ?? startOrig) + 1;

    if (startOrig > cursorOrig) {
      parts.push({ text: origChars.slice(cursorOrig, startOrig).join(''), matched: false });
    }
    parts.push({ text: origChars.slice(startOrig, endOrig).join(''), matched: true });
    cursorOrig = endOrig;
    searchFrom = hitNorm + normQuery.length;
  }

  if (cursorOrig < origChars.length) {
    parts.push({ text: origChars.slice(cursorOrig).join(''), matched: false });
  }

  return parts.length > 0 ? parts : [{ text: raw, matched: false }];
}

/**
 * Extrai o trecho inicial legivel ao redor da posicao atual para salvar no marcador rapido.
 */
export function extractBookmarkExcerpt(plainText = '', charOffset = 0, maxLen = 110) {
  const clean = String(plainText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const start = Math.max(0, Math.min(clean.length - 1, Math.floor(Number(charOffset) || 0)));
  let slice = clean.slice(start, start + maxLen + 24).trim();
  if (start > 0 && clean[start - 1] && !/\s/.test(clean[start - 1])) {
    const firstSpace = slice.indexOf(' ');
    if (firstSpace > 0 && firstSpace < 20) {
      slice = slice.slice(firstSpace + 1).trim();
    }
  }
  if (slice.length <= maxLen) return slice;
  const cut = slice.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  const trimmed = lastSpace > 40 ? cut.slice(0, lastSpace) : cut;
  return `${trimmed.trim()}…`;
}

/**
 * Monta o registro estruturado de marcador rapido com CFI/capitulo, trecho inicial e timestamp.
 */
export function createReaderBookmarkRecord({
  id,
  locator = null,
  cfi = null,
  chapterIndex = 0,
  chapterTitle = '',
  page = 1,
  plainText = '',
  charOffset = 0,
  engine = '',
  createdAt = new Date().toISOString(),
} = {}) {
  const safeChapterTitle = String(chapterTitle || `Capítulo ${Math.max(1, Number(chapterIndex) + 1)}`).trim();
  const safePage = Math.max(1, Math.round(Number(page) || 1));
  const excerpt = extractBookmarkExcerpt(plainText, charOffset, 110);
  const safeLocator =
    locator && typeof locator === 'object'
      ? { ...locator, ...(cfi ? { cfi } : {}) }
      : { kind: 'epub', chapterIndex: Math.max(0, Number(chapterIndex) || 0), charOffset: Math.max(0, Number(charOffset) || 0), ...(cfi ? { cfi } : {}) };

  return {
    id: String(id || `bm-${Date.now()}`),
    locator: safeLocator,
    cfi: cfi || safeLocator?.cfi || null,
    chapterIndex: Math.max(0, Number(chapterIndex) || 0),
    chapterTitle: safeChapterTitle,
    page: safePage,
    excerpt,
    engine: String(engine || ''),
    label: `${safeChapterTitle} · Pág. ${safePage}`,
    createdAt: String(createdAt || new Date().toISOString()),
  };
}

/**
 * Formata a barra inferior discreta de capitulo:
 * `Cap. X/Y · ~Z min restantes · P%`
 */
export function formatChapterProgressBarLine({
  currentChapterIndex = 0,
  totalChapters = 1,
  chapterRemainingMin = 0,
  progressPct = 0,
} = {}) {
  const safeTotal = Math.max(1, Math.round(Number(totalChapters) || 1));
  const safeCur = Math.max(1, Math.min(safeTotal, Math.floor(Number(currentChapterIndex) || 0) + 1));
  const safePct = Math.max(0, Math.min(100, Math.round(Number(progressPct) || 0)));
  const minVal = Math.max(0, Number(chapterRemainingMin) || 0);
  let remLabel;
  if (minVal <= 0.1) {
    remLabel = 'fim do cap.';
  } else if (minVal < 1) {
    remLabel = '< 1 min restante';
  } else {
    const rounded = Math.round(minVal);
    remLabel =
      rounded < 60
        ? `~${rounded} min restantes`
        : `~${Math.floor(rounded / 60)} h ${rounded % 60 > 0 ? `${rounded % 60} min ` : ''}restantes`;
  }
  return `Cap. ${safeCur}/${safeTotal} · ${remLabel} · ${safePct}%`;
}
