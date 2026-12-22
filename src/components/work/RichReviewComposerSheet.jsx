import {
  Award,
  Check,
  EyeOff,
  Quote,
  RotateCcw,
  Send,
  Share2,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  domainConfig,
  inferDomainFromWork,
  normalizeDomainId,
} from '../../config/domainConfig.js';
import { hapticSuccess, hapticTap } from '../../lib/haptics.js';
import {
  LIFE_WORK_LABEL,
  MAX_STARS,
  STAR_STEP,
  formatStarsNumber,
  internalToGameRating11,
  resolveWorkRatingState,
  roundToHalfStar,
  score100ToStars,
  starsToScore100,
} from '../../lib/ratingModel.js';
import { getVerdictForScore } from '../../utils/backlogHelpers.js';
import { CoverArt } from '../CoverArt.jsx';
import { NativeGroupedList } from '../native/NativeGroupedList.jsx';
import { NativeSheet } from '../native/NativeSheet.jsx';

export const WORLD_REVIEW_SUBCRITERIA = Object.freeze({
  cinema: Object.freeze([
    Object.freeze({
      key: 'historia',
      label: 'História',
      aliases: Object.freeze(['historia', 'story', 'roteiro_historia', 'história']),
    }),
    Object.freeze({
      key: 'direcao_arte',
      label: 'Direção / Arte',
      aliases: Object.freeze([
        'direcao_arte',
        'direcaoArte',
        'directionArt',
        'direção / arte',
        'direcao / arte',
      ]),
    }),
    Object.freeze({
      key: 'trilha_sonora',
      label: 'Trilha Sonora',
      aliases: Object.freeze([
        'trilha_sonora',
        'trilhaSonora',
        'soundtrack',
        'trilha sonora',
      ]),
    }),
    Object.freeze({
      key: 'ritmo',
      label: 'Ritmo',
      aliases: Object.freeze(['ritmo', 'pacing']),
    }),
  ]),
  reading: Object.freeze([
    Object.freeze({
      key: 'escrita',
      label: 'Escrita',
      aliases: Object.freeze(['escrita', 'writing']),
    }),
    Object.freeze({
      key: 'ideias_profundidade',
      label: 'Ideias / Profundidade',
      aliases: Object.freeze([
        'ideias_profundidade',
        'ideiasProfundidade',
        'ideasDepth',
        'ideias / profundidade',
      ]),
    }),
    Object.freeze({
      key: 'imersao',
      label: 'Imersão',
      aliases: Object.freeze(['imersao', 'immersion', 'imersão']),
    }),
    Object.freeze({
      key: 'final',
      label: 'Final',
      aliases: Object.freeze(['final', 'ending']),
    }),
  ]),
  games: Object.freeze([
    Object.freeze({
      key: 'gameplay',
      label: 'Gameplay',
      aliases: Object.freeze(['gameplay']),
    }),
    Object.freeze({
      key: 'historia',
      label: 'História',
      aliases: Object.freeze(['historia', 'story', 'história']),
    }),
    Object.freeze({
      key: 'arte_trilha',
      label: 'Arte / Trilha',
      aliases: Object.freeze([
        'arte_trilha',
        'arteTrilha',
        'artSoundtrack',
        'arte / trilha',
      ]),
    }),
    Object.freeze({
      key: 'replay',
      label: 'Replay',
      aliases: Object.freeze(['replay']),
    }),
  ]),
  music: Object.freeze([
    Object.freeze({
      key: 'producao',
      label: 'Produção',
      aliases: Object.freeze(['producao', 'production', 'produção']),
    }),
    Object.freeze({
      key: 'letras',
      label: 'Letras',
      aliases: Object.freeze(['letras', 'lyrics']),
    }),
    Object.freeze({
      key: 'coesao_album',
      label: 'Coesão do Álbum',
      aliases: Object.freeze([
        'coesao_album',
        'coesaoAlbum',
        'albumCohesion',
        'coesão do álbum',
        'coesao do album',
      ]),
    }),
    Object.freeze({
      key: 'replay',
      label: 'Replay',
      aliases: Object.freeze(['replay']),
    }),
  ]),
});

function parseOptionalStarValue(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  if (typeof raw === 'object') return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  const clamped = Math.max(0, Math.min(MAX_STARS, num));
  return Math.round(clamped * 2) / 2;
}

export function getWorldReviewSubcriteria(domain = 'cinema') {
  const clean = normalizeDomainId(domain);
  return WORLD_REVIEW_SUBCRITERIA[clean] || WORLD_REVIEW_SUBCRITERIA.cinema;
}

export function isModularWorldReviewCriteria(rawCriteria, domain = 'cinema') {
  if (!rawCriteria || typeof rawCriteria !== 'object' || Array.isArray(rawCriteria)) {
    return false;
  }
  const defs = getWorldReviewSubcriteria(domain);
  const aliasSet = new Set(
    defs.flatMap((d) => [d.key.toLowerCase(), ...d.aliases.map((a) => a.toLowerCase())])
  );
  const entries = Object.entries(rawCriteria).filter(
    ([, val]) => val !== null && val !== undefined && val !== ''
  );
  if (entries.length === 0) return false;
  const matchesKey = entries.some(([k]) => aliasSet.has(String(k).trim().toLowerCase()));
  const allWithinFive = entries.every(([, val]) => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 && n <= MAX_STARS;
  });
  return matchesKey && allWithinFive;
}

export function normalizeWorldReviewCriteria(rawCriteria, domain = 'cinema') {
  const defs = getWorldReviewSubcriteria(domain);
  const source =
    rawCriteria && typeof rawCriteria === 'object' && !Array.isArray(rawCriteria)
      ? rawCriteria
      : {};
  const byLowerKey = new Map(
    Object.entries(source).map(([k, v]) => [String(k).trim().toLowerCase(), v])
  );

  const normalized = {};
  for (const def of defs) {
    let matchedRaw = source[def.key];
    if (matchedRaw === undefined) {
      for (const alias of def.aliases) {
        const hit = byLowerKey.get(alias.toLowerCase());
        if (hit !== undefined) {
          matchedRaw = hit;
          break;
        }
      }
    }
    normalized[def.key] = parseOptionalStarValue(matchedRaw);
  }
  return normalized;
}

/**
 * Calcula a média sugerida opcional (0..5 estrelas e equivalente 0..100) a partir
 * apenas dos sub-critérios efetivamente preenchidos do mundo ativo.
 * Sub-critérios vazios NUNCA entram como zero.
 */
export function computeSuggestedReviewAverage(rawCriteria, domain = 'cinema') {
  const cleanDomain = normalizeDomainId(domain);
  const defs = getWorldReviewSubcriteria(cleanDomain);
  const criteria = normalizeWorldReviewCriteria(rawCriteria, cleanDomain);
  const filledValues = defs
    .map((d) => criteria[d.key])
    .filter((v) => v !== null && v !== undefined);

  if (filledValues.length === 0) {
    return {
      domain: cleanDomain,
      criteria,
      filledCount: 0,
      totalCount: defs.length,
      rawAverageStars: null,
      suggestedStars: null,
      suggestedScore100: null,
    };
  }

  const sum = filledValues.reduce((acc, v) => acc + v, 0);
  const rawAverageStars = Math.round((sum / filledValues.length) * 100) / 100;
  const suggestedStars =
    rawAverageStars === 0 ? 0 : Math.max(STAR_STEP, roundToHalfStar(rawAverageStars));
  const suggestedScore100 = starsToScore100(suggestedStars);

  return {
    domain: cleanDomain,
    criteria,
    filledCount: filledValues.length,
    totalCount: defs.length,
    rawAverageStars,
    suggestedStars,
    suggestedScore100,
  };
}

/**
 * Aplica opcionalmente a média sugerida dos sub-critérios à nota principal:
 * - Quando `forceApply === false` e o usuário já escolheu nota própria, preserva a nota do usuário.
 * - Quando `forceApply === true` (toque em "Usar média sugerida"), aplica a média sugerida em 1 toque.
 */
export function applySuggestedAverageToRating(
  currentRatingScore100,
  rawCriteria,
  domain = 'cinema',
  { forceApply = true } = {}
) {
  const avg = computeSuggestedReviewAverage(rawCriteria, domain);
  const hasExisting =
    currentRatingScore100 !== null &&
    currentRatingScore100 !== undefined &&
    currentRatingScore100 !== '' &&
    Number.isFinite(Number(currentRatingScore100));

  if (avg.suggestedScore100 === null) {
    const cleanCur = hasExisting
      ? Math.max(0, Math.min(100, Math.round(Number(currentRatingScore100))))
      : null;
    return {
      rating: cleanCur,
      stars: cleanCur !== null ? score100ToStars(cleanCur) : null,
      ratingManualOverride: false,
      suggestedStars: null,
      suggestedScore100: null,
    };
  }

  if (!forceApply && hasExisting) {
    const cleanCur = Math.max(0, Math.min(100, Math.round(Number(currentRatingScore100))));
    const curStars = score100ToStars(cleanCur);
    return {
      rating: cleanCur,
      stars: curStars,
      ratingManualOverride: curStars !== avg.suggestedStars,
      suggestedStars: avg.suggestedStars,
      suggestedScore100: avg.suggestedScore100,
    };
  }

  return {
    rating: avg.suggestedScore100,
    stars: avg.suggestedStars,
    ratingManualOverride: false,
    suggestedStars: avg.suggestedStars,
    suggestedScore100: avg.suggestedScore100,
  };
}

export function buildRichReviewSavePatch(
  item = {},
  {
    domain = null,
    mainStars = null,
    lifeWork = false,
    subcriteria = {},
    reactionTags = [],
    favoriteQuote = '',
    notes = '',
    hasSpoiler = false,
  } = {}
) {
  const cleanDomain = normalizeDomainId(domain || inferDomainFromWork(item));
  const avg = computeSuggestedReviewAverage(subcriteria, cleanDomain);
  const snappedMain = mainStars !== null && mainStars !== undefined ? roundToHalfStar(mainStars) : null;
  const score100 =
    snappedMain !== null
      ? starsToScore100(snappedMain)
      : lifeWork
        ? 100
        : null;
  const cleanQuote = String(favoriteQuote || '').trim().slice(0, 400);
  const cleanNotes = String(notes || '').trim();
  const compactCriteria = {};
  for (const [k, v] of Object.entries(avg.criteria)) {
    if (v !== null && v !== undefined) {
      compactCriteria[k] = v;
    }
  }
  const hasAnySub = Object.keys(compactCriteria).length > 0;
  const manualOverride =
    snappedMain !== null && avg.suggestedStars !== null && snappedMain !== avg.suggestedStars;

  return {
    rating: score100,
    ratingSource: score100 !== null ? 'manual' : item.ratingSource || null,
    ratingManualOverride: manualOverride,
    lifeWork: Boolean(lifeWork),
    verdict: lifeWork
      ? 'Obra-Prima'
      : score100 !== null
        ? getVerdictForScore(score100)
        : null,
    reviewCriteria: hasAnySub ? compactCriteria : null,
    reactionTags: Array.isArray(reactionTags) ? reactionTags.slice(0, 3) : [],
    favoriteQuote: cleanQuote,
    favoriteScene: cleanQuote ? cleanQuote.slice(0, 200) : String(item.favoriteScene || ''),
    notes: cleanNotes,
    fichamento: cleanNotes,
    hasSpoiler: Boolean(hasSpoiler),
    ...(cleanDomain === 'games'
      ? { gameRating11: internalToGameRating11(score100, Boolean(lifeWork)) }
      : {}),
    updatedAt: new Date().toISOString(),
  };
}

function HalfStarVisual({ fill = 0, sizeClass = 'h-5 w-5' }) {
  if (fill >= 1) {
    return (
      <Star
        className={`${sizeClass} text-accent`}
        strokeWidth={1.5}
        fill="currentColor"
        aria-hidden="true"
      />
    );
  }
  if (fill >= 0.5) {
    return (
      <span className={`relative inline-block ${sizeClass}`} aria-hidden="true">
        <Star className={`${sizeClass} text-line`} strokeWidth={1.5} />
        <span className="absolute inset-y-0 left-0 w-1/2 overflow-hidden">
          <Star
            className={`${sizeClass} text-accent`}
            strokeWidth={1.5}
            fill="currentColor"
          />
        </span>
      </span>
    );
  }
  return <Star className={`${sizeClass} text-line`} strokeWidth={1.5} aria-hidden="true" />;
}

/**
 * Barra de 0–5 estrelas com suporte a toque em meia estrela E deslize tátil horizontal.
 */
function TactileStarSlider({
  label,
  value = null,
  onChange,
  sizeClass = 'h-5 w-5',
  testId = '',
}) {
  const trackRef = useRef(null);
  const draggingRef = useRef(false);

  const resolveStarsFromClientX = (clientX) => {
    const el = trackRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!rect.width) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const raw = ratio * MAX_STARS;
    const snapped = Math.round(raw * 2) / 2;
    return Math.max(0, Math.min(MAX_STARS, snapped));
  };

  return (
    <div className="flex items-center gap-1" data-testid={testId || undefined}>
      <div
        ref={trackRef}
        role="group"
        aria-label={`${label} (0 a 5 estrelas)`}
        onPointerDown={(e) => {
          draggingRef.current = true;
          const next = resolveStarsFromClientX(e.clientX);
          if (next !== null) onChange?.(next);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current || e.buttons === 0) return;
          const next = resolveStarsFromClientX(e.clientX);
          if (next !== null && next !== value) onChange?.(next);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        className="inline-flex touch-none select-none items-center"
      >
        {[1, 2, 3, 4, 5].map((idx) => {
          const halfVal = idx - 0.5;
          const fullVal = idx;
          const diff = value !== null && value !== undefined ? value - (idx - 1) : 0;
          const fill = diff >= 1 ? 1 : diff >= 0.5 ? 0.5 : 0;

          return (
            <div
              key={idx}
              className="relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
            >
              <HalfStarVisual fill={fill} sizeClass={sizeClass} />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  hapticTap();
                  onChange?.(value === halfVal ? null : halfVal);
                }}
                aria-label={`${label}: ${halfVal.toFixed(1)} estrelas`}
                aria-pressed={value === halfVal}
                className="absolute inset-y-0 left-0 w-1/2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  hapticTap();
                  onChange?.(value === fullVal ? null : fullVal);
                }}
                aria-label={`${label}: ${fullVal.toFixed(1)} estrelas`}
                aria-pressed={value === fullVal}
                className="absolute inset-y-0 right-0 w-1/2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
            </div>
          );
        })}
      </div>

      <span className="w-9 text-right text-xs font-semibold tabular-nums text-ink">
        {value !== null && value !== undefined ? formatStarsNumber(value).replace('.', ',') : '—'}
      </span>

      <button
        type="button"
        disabled={value === null || value === undefined}
        onClick={() => {
          hapticTap();
          onChange?.(null);
        }}
        aria-label={`Limpar ${label}`}
        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-muted transition-colors hover:bg-app hover:text-ink disabled:opacity-25"
      >
        <X className="h-3.5 w-3.5" strokeWidth={1.5} />
      </button>
    </div>
  );
}

function IosSpoilerSwitch({ checked, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label="Contém spoilers"
      data-testid="rich-review-spoiler-toggle"
      onClick={() => {
        hapticTap();
        onChange?.(!checked);
      }}
      className="inline-flex min-h-[44px] min-w-[56px] shrink-0 items-center justify-end"
    >
      <span
        className="relative inline-flex h-[31px] w-[51px] items-center rounded-full p-[2px] transition-colors"
        style={{
          backgroundColor: checked ? 'var(--native-accent)' : 'var(--native-surface-fill)',
          border: 'var(--native-divider-width) solid var(--native-separator)',
        }}
      >
        <span
          className="h-[27px] w-[27px] rounded-full bg-white shadow-sm transition-transform"
          style={{
            transform: checked ? 'translateX(20px)' : 'translateX(0px)',
          }}
        />
      </span>
    </button>
  );
}

export function RichReviewComposerSheet({
  isOpen = false,
  onClose,
  item,
  workDomain = 'cinema',
  onUpdateItem,
  onSavedProfilePost = null,
  onOpenJournal = null,
  onOpenShareGlassCard = null,
  showToast = null,
  reactionTagsModOverride = null,
  reducedMotion = null,
}) {
  const resolvedDomain = normalizeDomainId(workDomain || inferDomainFromWork(item || {}));
  const subcriteriaDefs = useMemo(
    () => getWorldReviewSubcriteria(resolvedDomain),
    [resolvedDomain]
  );

  const [reactionTagsMod, setReactionTagsMod] = useState(reactionTagsModOverride);
  useEffect(() => {
    if (reactionTagsModOverride) {
      setReactionTagsMod(reactionTagsModOverride);
      return undefined;
    }
    let active = true;
    import('../../services/worldReactionTags.js')
      .then((mod) => {
        if (active) setReactionTagsMod(mod);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [reactionTagsModOverride]);

  const initialRatingState = useMemo(
    () => (item ? resolveWorkRatingState(item) : null),
    [item]
  );

  const [mainStars, setMainStars] = useState(() =>
    initialRatingState?.hasConfirmedRating ? initialRatingState.stars : null
  );
  const [lifeWork, setLifeWork] = useState(() => Boolean(initialRatingState?.lifeWork));
  const [subcriteria, setSubcriteria] = useState(() =>
    isModularWorldReviewCriteria(item?.reviewCriteria, resolvedDomain)
      ? normalizeWorldReviewCriteria(item?.reviewCriteria, resolvedDomain)
      : normalizeWorldReviewCriteria({}, resolvedDomain)
  );
  const [selectedTags, setSelectedTags] = useState(() =>
    Array.isArray(item?.reactionTags) ? item.reactionTags.slice(0, 3) : []
  );
  const [favoriteQuote, setFavoriteQuote] = useState(() =>
    String(item?.favoriteQuote || item?.favoriteScene || '')
  );
  const [notes, setNotes] = useState(() =>
    String(item?.notes || item?.fichamento || '')
  );
  const [hasSpoiler, setHasSpoiler] = useState(() => Boolean(item?.hasSpoiler));
  const [publishingProfile, setPublishingProfile] = useState(false);

  const initializedWorkRef = useRef(null);
  useEffect(() => {
    if (!isOpen || !item) {
      initializedWorkRef.current = null;
      return;
    }
    const key = `${item.id}:${resolvedDomain}`;
    if (initializedWorkRef.current === key) return;
    initializedWorkRef.current = key;

    const rState = resolveWorkRatingState(item);
    setMainStars(rState.hasConfirmedRating ? rState.stars : null);
    setLifeWork(Boolean(rState.lifeWork));
    setSubcriteria(
      isModularWorldReviewCriteria(item.reviewCriteria, resolvedDomain)
        ? normalizeWorldReviewCriteria(item.reviewCriteria, resolvedDomain)
        : normalizeWorldReviewCriteria({}, resolvedDomain)
    );
    setSelectedTags(Array.isArray(item.reactionTags) ? item.reactionTags.slice(0, 3) : []);
    setFavoriteQuote(String(item.favoriteQuote || item.favoriteScene || ''));
    setNotes(String(item.notes || item.fichamento || ''));
    setHasSpoiler(Boolean(item.hasSpoiler));
  }, [isOpen, item, resolvedDomain]);

  if (!isOpen || !item) return null;

  const suggestedAvg = computeSuggestedReviewAverage(subcriteria, resolvedDomain);
  const availableTags = reactionTagsMod
    ? reactionTagsMod.getWorldReactionTags(resolvedDomain)
    : [];
  const normalizedSelectedTagIds = reactionTagsMod
    ? reactionTagsMod.normalizeReactionTags(selectedTags, resolvedDomain)
    : selectedTags.slice(0, 3);

  const buildCurrentPatch = () =>
    buildRichReviewSavePatch(item, {
      domain: resolvedDomain,
      mainStars,
      lifeWork,
      subcriteria,
      reactionTags: normalizedSelectedTagIds,
      favoriteQuote,
      notes,
      hasSpoiler,
    });

  const handleSaveReview = () => {
    const patch = buildCurrentPatch();
    onUpdateItem?.(item.id, patch);
    hapticSuccess();
    showToast?.({
      message: `Review de "${item.title}" salva na ficha.`,
      type: 'success',
    });
    onClose?.();
  };

  const handlePublishProfile = async () => {
    if (publishingProfile) return;
    const patch = buildCurrentPatch();
    onUpdateItem?.(item.id, patch);

    const quoteBlock = patch.favoriteQuote ? `"${patch.favoriteQuote}"` : '';
    const composedCaption = [quoteBlock, patch.notes].filter(Boolean).join('\n\n').trim();
    const fallbackStarsText =
      mainStars !== null
        ? `Avaliação: ${formatStarsNumber(mainStars).replace('.', ',')}/5`
        : `Review de ${item.title}`;
    const finalCaption = composedCaption || fallbackStarsText;

    if (typeof onSavedProfilePost === 'function') {
      setPublishingProfile(true);
      try {
        const postsMod = await import('../../services/profilePostsStorage.js');
        const created = await postsMod.createProfilePost({
          workId: item.id,
          itemId: item.id,
          itemTitle: item.title || '',
          itemSnapshot: {
            id: item.id,
            title: item.title,
            author: item.author || item.creator || item.director || '',
            workType: item.workType || 'movie',
            domain: resolvedDomain,
            coverUrl: item.coverUrl || null,
            coverSources: Array.isArray(item.coverSources) ? item.coverSources : [],
            palette: item.palette,
            monogram: item.monogram,
            format: item[domainConfig.cardFields.primary],
          },
          caption: finalCaption,
          hasSpoiler: Boolean(patch.hasSpoiler),
        });
        onSavedProfilePost(created);
        hapticSuccess();
        showToast?.({
          message: 'Review publicada no seu Perfil.',
          type: 'success',
        });
        onClose?.();
        return;
      } catch {
        // Fallback para o compositor do Perfil caso ocorra erro
      } finally {
        setPublishingProfile(false);
      }
    }

    if (typeof onOpenJournal === 'function') {
      hapticTap();
      onClose?.();
      onOpenJournal(item.id, {
        initialCaption: finalCaption,
        initialHasSpoiler: Boolean(patch.hasSpoiler),
      });
    }
  };

  const handleOpenGlassCard = () => {
    const patch = buildCurrentPatch();
    onUpdateItem?.(item.id, patch);
    const patchedWork = { ...item, ...patch };
    const observation = patch.favoriteQuote || patch.notes || '';
    hapticSuccess();
    onClose?.();
    onOpenShareGlassCard?.(observation, patchedWork);
  };

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Review Rica"
      cancelLabel="Cancelar"
      saveLabel="Salvar"
      onSave={handleSaveReview}
      ariaLabel={`Escrever review rica de ${item.title}`}
      reducedMotion={reducedMotion}
    >
      <div className="space-y-4" data-testid="rich-review-composer-sheet">
        {/* Cabeçalho compacto da obra */}
        <div className="flex items-center gap-3">
          <CoverArt
            item={item}
            compact
            className={`${
              resolvedDomain === 'music' ? 'w-14 aspect-square' : 'w-14 aspect-[2/3]'
            } shrink-0 rounded-[10px]`}
          />
          <div className="min-w-0 flex-1">
            <h3 className="font-editorial line-clamp-2 text-base font-semibold text-ink">
              {item.title}
            </h3>
            <p className="truncate text-xs tabular-nums text-muted">
              {[item.creator || item.director || item.author, item.releaseYear]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>

        {/* Nota Principal Independente (0.5–5.0 estrelas + deslize tátil + Obra da vida) */}
        <NativeGroupedList header="Nota Principal">
          <div className="space-y-2.5 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TactileStarSlider
                label="Nota principal"
                value={mainStars}
                onChange={(next) => setMainStars(next)}
                sizeClass="h-6 w-6"
                testId="rich-review-main-stars"
              />
              <button
                type="button"
                aria-pressed={lifeWork}
                onClick={() => {
                  hapticTap();
                  const nextLife = !lifeWork;
                  setLifeWork(nextLife);
                  if (nextLife && mainStars === null) {
                    setMainStars(5);
                  }
                }}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3 text-xs font-semibold transition-colors ${
                  lifeWork
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                <Award className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>{LIFE_WORK_LABEL}</span>
              </button>
            </div>
          </div>
        </NativeGroupedList>

        {/* 1. Sub-critérios Opcionais por Mundo (0–5 estrelas ou deslize tátil, salvos em reviewCriteria) */}
        <NativeGroupedList header="Sub-critérios do Mundo (Opcional)">
          <div className="divide-y divide-line">
            {subcriteriaDefs.map((crit) => (
              <div
                key={crit.key}
                data-testid={`rich-subcriterion-${crit.key}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5"
              >
                <span className="min-w-[116px] flex-1 text-xs font-medium text-ink">
                  {crit.label}
                </span>
                <TactileStarSlider
                  label={crit.label}
                  value={subcriteria[crit.key] ?? null}
                  onChange={(nextVal) =>
                    setSubcriteria((prev) => ({
                      ...prev,
                      [crit.key]: nextVal,
                    }))
                  }
                  sizeClass="h-4 w-4"
                  testId={`subcriterion-slider-${crit.key}`}
                />
              </div>
            ))}
          </div>

          {suggestedAvg.suggestedStars !== null && (
            <div
              data-testid="rich-review-suggested-average-bar"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5"
            >
              <div className="text-xs tabular-nums text-muted">
                <span>Média sugerida ({suggestedAvg.filledCount}/4): </span>
                <strong className="font-semibold text-ink">
                  {formatStarsNumber(suggestedAvg.suggestedStars).replace('.', ',')} / 5,0
                </strong>
              </div>
              <button
                type="button"
                data-testid="apply-suggested-average-btn"
                onClick={() => {
                  hapticSuccess();
                  setMainStars(suggestedAvg.suggestedStars);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-accent/45 bg-accent/12 px-3 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-accent-ink"
              >
                {mainStars === suggestedAvg.suggestedStars ? (
                  <>
                    <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Média aplicada</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                    <span>
                      Usar média sugerida (
                      {formatStarsNumber(suggestedAvg.suggestedStars).replace('.', ',')})
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </NativeGroupedList>

        {/* 2.1 Tags de Sentimento (até 3 do mundo ativo) */}
        {availableTags.length > 0 && (
          <NativeGroupedList header={`Tags de Sentimento (${normalizedSelectedTagIds.length}/3)`}>
            <div
              data-testid="rich-review-reaction-tags"
              className="flex flex-wrap gap-1.5 px-4 py-3"
            >
              {availableTags.map((tag) => {
                const isSelected = normalizedSelectedTagIds.includes(tag.id);
                const limitReached = !isSelected && normalizedSelectedTagIds.length >= 3;
                return (
                  <button
                    key={tag.id}
                    type="button"
                    disabled={limitReached}
                    aria-pressed={isSelected}
                    onClick={() => {
                      if (!reactionTagsMod) return;
                      hapticTap();
                      setSelectedTags((curr) =>
                        reactionTagsMod.toggleReactionTag(curr, tag.id, resolvedDomain)
                      );
                    }}
                    className={`inline-flex min-h-[44px] items-center rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-35 ${
                      isSelected
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-line bg-app text-muted hover:text-ink'
                    }`}
                  >
                    {tag.label}
                  </button>
                );
              })}
            </div>
          </NativeGroupedList>
        )}

        {/* 2.2 Bloco Editorial: Momento / Citação Marcante + Texto da Review + Toggle Contém Spoilers */}
        <NativeGroupedList header="Bloco Editorial">
          <div className="space-y-3 px-4 py-3">
            <div>
              <label
                htmlFor="rich-review-quote-input"
                className="mb-1 flex items-center justify-between gap-2 text-xs font-medium text-muted"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Quote className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
                  <span>Momento ou citação marcante</span>
                </span>
                <span className="text-[11px] tabular-nums text-subtle">
                  {favoriteQuote.length}/400
                </span>
              </label>
              <textarea
                id="rich-review-quote-input"
                data-testid="rich-review-quote-input"
                rows={2}
                maxLength={400}
                value={favoriteQuote}
                onChange={(e) => setFavoriteQuote(e.target.value.slice(0, 400))}
                placeholder="Cena inesquecível, trecho grifado, verso ou momento..."
                className="w-full resize-none rounded-[10px] border border-line bg-app px-3 py-2 text-xs leading-relaxed text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="rich-review-notes-input"
                className="mb-1 flex items-center justify-between gap-2 text-xs font-medium text-muted"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
                  <span>Sua review pessoal</span>
                </span>
                <span className="text-[11px] tabular-nums text-subtle">
                  {notes.length} caract.
                </span>
              </label>
              <textarea
                id="rich-review-notes-input"
                data-testid="rich-review-notes-input"
                rows={4}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Escreva suas impressões com liberdade editorial..."
                className="w-full resize-none rounded-[10px] border border-line bg-app px-3 py-2.5 text-xs leading-relaxed text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <EyeOff className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
                  <span>Contém spoilers</span>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-muted">
                  Oculta o texto na Ficha da Obra e no Perfil até tocar para revelar.
                </p>
              </div>
              <IosSpoilerSwitch checked={hasSpoiler} onChange={setHasSpoiler} />
            </div>
          </div>
        </NativeGroupedList>

        {/* 2.3 Botões integrados ao final: Salvar review, Publicar no Perfil e Gerar Cartão Glass */}
        <div
          data-testid="rich-review-footer-actions"
          className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3"
        >
          <button
            type="button"
            data-testid="rich-review-save-btn"
            onClick={handleSaveReview}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90"
          >
            <Check className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>Salvar review</span>
          </button>

          <button
            type="button"
            data-testid="rich-review-publish-btn"
            disabled={publishingProfile}
            onClick={handlePublishProfile}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] border border-line bg-card px-3.5 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} />
            <span>{publishingProfile ? 'Publicando...' : 'Publicar no Perfil'}</span>
          </button>

          <button
            type="button"
            data-testid="rich-review-glass-btn"
            onClick={handleOpenGlassCard}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] border border-accent/45 bg-accent/12 px-3.5 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-accent-ink"
          >
            <Share2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
            <span>Gerar Cartão Glass</span>
          </button>
        </div>
      </div>
    </NativeSheet>
  );
}

export default RichReviewComposerSheet;
