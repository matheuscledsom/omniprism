import { Bookmark, Heart, RotateCcw } from 'lucide-react';
import { Suspense, lazy, useEffect, useState } from 'react';
import {
  GAME_COMPLETION_TYPES,
  GAME_PLATFORM_UNSET_LABEL,
  normalizeGameEditionType,
} from '../../../config/domainConfig';
import {
  formatAchievementsSourceLabel,
  formatGameAchievementsSummary,
  formatGameCampaignTime,
} from '../../../lib/gameDepth';
import { hapticTap } from '../../../lib/haptics';
import { getVerdictForScore } from '../../../utils/backlogHelpers';
import { playTactileSound } from '../../../utils/soundEffects';
import { StarRatingPicker } from '../../StarRatingPicker';

const ExternalRatingsPanel = lazy(() =>
  import('../../ExternalRatingsPanel').then((m) => ({
    default: m.ExternalRatingsPanel,
  }))
);

export const WORK_RATING_SECTION_ID = 'work-rating-and-summary';

export function WorkRatingSection({
  item,
  workDomain,
  domainMeta,
  workVocab,
  workFormatLabel,
  uiDetail,
  ratingsLoading,
  ratingsMeta,
  onRetryExternalRatings,
  onOpenApiSettings,
  onUpdateItem,
}) {
  const [reactionTagsMod, setReactionTagsMod] = useState(null);

  useEffect(() => {
    let active = true;
    import('../../../services/worldReactionTags.js')
      .then((mod) => {
        if (active) setReactionTagsMod(mod);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!item) return null;

  const availableReactionTags = reactionTagsMod
    ? reactionTagsMod.getWorldReactionTags(workDomain)
    : [];
  const selectedReactionTagIds = reactionTagsMod
    ? reactionTagsMod.normalizeReactionTags(item.reactionTags || [], workDomain)
    : [];

  return (
    <div
      data-work-section-id={WORK_RATING_SECTION_ID}
      className="grid grid-cols-1 gap-4 lg:grid-cols-2"
    >
      <div
        className="border border-line bg-card p-4"
        style={{ borderRadius: 'var(--native-radius-lg)' }}
      >
        {workDomain === 'cinema' ? (
          <Suspense
            fallback={<div className="h-24 animate-pulse rounded-[12px] bg-app" />}
          >
            <ExternalRatingsPanel
              item={item}
              loading={ratingsLoading}
              failedSources={ratingsMeta?.failedSources || []}
              omdbMissingKey={Boolean(ratingsMeta?.omdbMissingKey)}
              isOfflineCache={Boolean(ratingsMeta?.isOfflineCache)}
              cacheDateLabel={ratingsMeta?.cacheDateLabel || ''}
              hasAttempted={Boolean(ratingsMeta?.hasAttempted)}
              onRetryRefresh={onRetryExternalRatings}
              onOpenApiSettings={onOpenApiSettings}
            />
          </Suspense>
        ) : (
          <div className="space-y-3 p-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                Ficha · {domainMeta.label}
              </h2>
              <span className="rounded-[8px] border border-accent/40 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
                {workFormatLabel}
              </span>
            </div>

            {workDomain === 'reading' && (
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-[12px] border border-line bg-app p-2.5">
                  <dt className="text-[10px] text-subtle">Progresso</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                    Pág. {Number(item.pagesRead || 0)}
                    {Number(item.totalPages) > 0 ? ` / ${item.totalPages}` : ''}
                  </dd>
                </div>
                <div className="rounded-[12px] border border-line bg-app p-2.5">
                  <dt className="text-[10px] text-subtle">Capítulos</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                    {Number(item.chaptersRead || 0)} cap.
                  </dd>
                </div>
                <div className="col-span-2 rounded-[12px] border border-line bg-app p-2.5">
                  <dt className="text-[10px] text-subtle">Formato</dt>
                  <dd className="mt-0.5 font-semibold text-ink">
                    {item.bookFormat || 'Físico'}
                  </dd>
                </div>
              </dl>
            )}

            {workDomain === 'games' &&
              (() => {
                const fichaCampaign = formatGameCampaignTime(item);
                const fichaAch = formatGameAchievementsSummary(item.achievements);
                const origPlats = Array.isArray(item.originalPlatforms)
                  ? item.originalPlatforms
                  : [];
                const parentName =
                  item.versionParent?.name || item.parentGame?.name || '';
                return (
                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-[12px] border border-line bg-app p-2.5">
                      <dt className="text-[10px] text-subtle">Plataforma Jogada</dt>
                      <dd className="mt-0.5 font-semibold text-ink">
                        {item.platform || GAME_PLATFORM_UNSET_LABEL}
                      </dd>
                      {origPlats.length > 0 && (
                        <p className="mt-0.5 text-[10px] text-subtle">
                          Original: {origPlats.join(', ')}
                        </p>
                      )}
                    </div>
                    <div className="rounded-[12px] border border-line bg-app p-2.5">
                      <dt className="text-[10px] text-subtle">Edição</dt>
                      <dd className="mt-0.5 font-semibold text-accent">
                        {normalizeGameEditionType(item.editionType)}
                      </dd>
                      {parentName && (
                        <p className="mt-0.5 truncate text-[10px] text-subtle">
                          Base: {parentName}
                        </p>
                      )}
                    </div>
                    <div className="rounded-[12px] border border-line bg-app p-2.5">
                      <dt className="text-[10px] text-subtle">Seu Tempo Jogado</dt>
                      <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                        {Number(item.hoursPlayed || 0)}h
                      </dd>
                      {fichaCampaign && (
                        <p className="mt-0.5 text-[10px] text-subtle">
                          Média: {fichaCampaign.label} (
                          {fichaCampaign.isFromIgdb
                            ? 'IGDB'
                            : fichaCampaign.isFromRawg
                              ? 'RAWG'
                              : 'Manual'}
                          )
                        </p>
                      )}
                    </div>
                    <div className="rounded-[12px] border border-line bg-app p-2.5">
                      <dt className="text-[10px] text-subtle">Conclusão</dt>
                      <dd className="mt-0.5 font-semibold text-ink">
                        {item.completionType || GAME_COMPLETION_TYPES[0]}
                      </dd>
                      {item.storeOrLauncher && (
                        <p className="mt-0.5 truncate text-[10px] text-subtle">
                          Origem: {item.storeOrLauncher}
                        </p>
                      )}
                    </div>
                    {fichaAch && (
                      <div className="col-span-2 rounded-[12px] border border-line bg-app p-2.5">
                        <dt className="text-[10px] text-subtle">
                          Troféus / Conquistas (
                          {formatAchievementsSourceLabel(fichaAch.source)})
                        </dt>
                        <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                          {fichaAch.label}
                        </dd>
                      </div>
                    )}
                    {item.masterpieceJustification && (
                      <div className="col-span-2 rounded-[12px] border border-accent/40 bg-accent/10 p-2.5">
                        <dt className="text-[10px] font-semibold text-accent">
                          Justificativa · Nota 11 (Obra-Prima)
                        </dt>
                        <dd className="mt-0.5 text-xs text-ink">
                          {item.masterpieceJustification}
                        </dd>
                      </div>
                    )}
                  </dl>
                );
              })()}

            {workDomain === 'music' && (
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-[12px] border border-line bg-app p-2.5">
                  <dt className="text-[10px] text-subtle">Formato</dt>
                  <dd className="mt-0.5 truncate font-semibold text-ink">
                    {item.releaseFormat ||
                      (item.workType === 'track'
                        ? 'Faixa Individual'
                        : 'Álbum de Estúdio')}
                  </dd>
                </div>
                <div className="rounded-[12px] border border-line bg-app p-2.5">
                  <dt className="text-[10px] text-subtle">Audições</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                    {Number(item.listenCount || 0)} audições
                  </dd>
                </div>
                {item.workType === 'track' ? (
                  <div className="col-span-2 rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Álbum vinculado</dt>
                    <dd className="mt-0.5 truncate font-semibold text-accent">
                      {item.albumName || 'Single / Faixa avulsa'}
                    </dd>
                  </div>
                ) : (
                  <div className="col-span-2 rounded-[12px] border border-line bg-app p-2.5">
                    <dt className="text-[10px] text-subtle">Faixa favorita</dt>
                    <dd className="mt-0.5 truncate font-semibold text-accent">
                      {item.favoriteTrack ||
                        'Toque na aba Faixas & Audições para escolher'}
                    </dd>
                  </div>
                )}
              </dl>
            )}
          </div>
        )}
      </div>

      <section
        aria-label="Sua avaliação pessoal"
        data-section-anchor="work-rating"
        tabIndex={-1}
        className="space-y-4 border border-line bg-card p-5 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        style={{ borderRadius: 'var(--native-radius-lg)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Sua Avaliação Pessoal
            </h2>
            <p className="mt-0.5 text-xs text-subtle">
              5 estrelas com meia estrela · avaliação opcional por 5 critérios
            </p>
          </div>
        </div>

        <StarRatingPicker
          domain={workDomain}
          rating={item.rating}
          ratingSource={item.ratingSource}
          reviewCriteria={item.reviewCriteria}
          reviewCriteria5={item.reviewCriteria5}
          ratingManualOverride={item.ratingManualOverride}
          lifeWork={item.lifeWork}
          gameRating11={item.gameRating11}
          onChange={(patch) => {
            onUpdateItem(item.id, {
              ...patch,
              verdict: patch.lifeWork
                ? 'Obra-Prima'
                : patch.rating !== null && patch.rating !== undefined
                  ? getVerdictForScore(patch.rating)
                  : null,
            });
            hapticTap();
            playTactileSound('page');
          }}
        />

        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onUpdateItem(item.id, { isFavorite: !item.isFavorite });
            }}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border px-3.5 py-2 text-xs font-medium transition-colors ${
              item.isFavorite
                ? 'border-accent/60 bg-accent/15 text-accent'
                : 'border-line bg-app text-muted hover:text-ink'
            }`}
          >
            <Heart
              className="h-3.5 w-3.5"
              fill={item.isFavorite ? 'currentColor' : 'none'}
              strokeWidth={1.5}
            />
            <span>{uiDetail.favoriteLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticTap();
              onUpdateItem(item.id, { wantToReread: !item.wantToReread });
            }}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border px-3.5 py-2 text-xs font-medium transition-colors ${
              item.wantToReread
                ? 'border-accent/60 bg-accent/15 text-accent'
                : 'border-line bg-app text-muted hover:text-ink'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>
              {item.wantToReread
                ? workVocab.revisitActiveLabel
                : workVocab.revisitLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticTap();
              onUpdateItem(item.id, { isWishlist: !item.isWishlist });
            }}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border px-3.5 py-2 text-xs font-medium transition-colors ${
              item.isWishlist
                ? 'border-accent/60 bg-accent/15 text-accent'
                : 'border-line bg-app text-muted hover:text-ink'
            }`}
          >
            <Bookmark
              className="h-3.5 w-3.5"
              fill={item.isWishlist ? 'currentColor' : 'none'}
              strokeWidth={1.5}
            />
            <span>{workVocab.wishlistToggleLabel}</span>
          </button>
        </div>

        {availableReactionTags.length > 0 && (
          <div
            data-testid="work-reaction-tags-block"
            className="space-y-2 border-t border-line pt-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted">
                Tags de sentimento
              </span>
              <span className="text-[11px] text-muted tabular-nums">
                {selectedReactionTagIds.length}/3
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {availableReactionTags.map((tag) => {
                const isSelected = selectedReactionTagIds.includes(tag.id);
                const limitReached = !isSelected && selectedReactionTagIds.length >= 3;
                const toneClasses =
                  tag.tone === 'positive'
                    ? isSelected
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-ink'
                      : 'border-line bg-app text-muted hover:text-ink'
                    : tag.tone === 'negative'
                      ? isSelected
                        ? 'border-rose-500/60 bg-rose-500/15 text-ink'
                        : 'border-line bg-app text-muted hover:text-ink'
                      : isSelected
                        ? 'border-accent/60 bg-accent/15 text-ink'
                        : 'border-line bg-app text-muted hover:text-ink';
                return (
                  <button
                    key={tag.id}
                    type="button"
                    disabled={limitReached}
                    aria-pressed={isSelected}
                    onClick={() => {
                      if (!reactionTagsMod) return;
                      hapticTap();
                      const next = reactionTagsMod.toggleReactionTag(
                        selectedReactionTagIds,
                        tag.id,
                        workDomain
                      );
                      onUpdateItem(item.id, { reactionTags: next });
                    }}
                    className={`inline-flex min-h-[44px] items-center rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${toneClasses}`}
                  >
                    {tag.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
