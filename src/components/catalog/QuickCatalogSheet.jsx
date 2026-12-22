import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { Suspense, lazy, useEffect, useState } from 'react';
import {
  BOOK_FORMATS,
  MUSIC_RELEASE_FORMATS,
  getDomainVocabulary,
  getStatusConfigForDomain,
  getWorkTypeLabel,
  normalizeDomainId,
} from '../../config/domainConfig.js';
import { hapticSuccess, hapticTap } from '../../lib/haptics.js';
import { getQuickFieldsForDomain } from '../../lib/quickFields.js';
import {
  detectCinemaExtraOrSpecial,
  getDisplayGenres,
  getDisplaySynopsis,
} from '../../services/multiDomainSearchService.js';
import { getVerdictForScore, isEpisodicWork } from '../../utils/backlogHelpers.js';
import {
  buildQuickCatalogDraftWithStatus,
  getQuickSheetLeanFields,
  shouldShowSynopsisExpandToggle,
} from '../../utils/catalogDraftHelpers.js';
import { CoverArt } from '../CoverArt.jsx';
import { StarRatingPicker } from '../StarRatingPicker.jsx';
import { WorkTypeSelector } from '../WorkTypeSelector.jsx';
import { NativeGroupedList, NativeRow } from '../native/NativeGroupedList.jsx';
import { NativeSheet } from '../native/NativeSheet.jsx';
import { NativeStepper } from '../native/NativeStepper.jsx';
// Garante registro dos chips rapidos de Games no registro extensivel
import './GamesQuickFields.jsx';

const WorldCatalogFieldsSection = lazy(() =>
  import('./WorldCatalogFieldsSection.jsx').then((m) => ({
    default: m.WorldCatalogFieldsSection,
  }))
);

const QUICK_STATUS_IDS = ['queued', 'playing', 'completed'];

const MUSIC_QUICK_TYPES = [
  { id: 'album', label: 'Álbum', workType: 'album', releaseFormat: 'Álbum de Estúdio' },
  { id: 'ep', label: 'EP', workType: 'ep_single', releaseFormat: 'EP' },
  { id: 'single', label: 'Single', workType: 'ep_single', releaseFormat: 'Single' },
  { id: 'live', label: 'Ao Vivo', workType: 'live_show', releaseFormat: 'Ao Vivo' },
];

export function QuickCatalogSheet({
  draftItem,
  effectiveDomain = 'cinema',
  enrichingCandidate = false,
  draftDuplicate = null,
  onClose,
  onSave,
  onPatchDraft,
  onSelectExisting = null,
  otherPlatformOpen = false,
  setOtherPlatformOpen,
  customPlatformText = '',
  setCustomPlatformText,
  confirmFillFullPages = false,
  setConfirmFillFullPages,
  isCompletingExisting = false,
  initialExpandDetails = false,
  reducedMotion = null,
}) {
  const [synopsisExpanded, setSynopsisExpanded] = useState(false);
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(Boolean(initialExpandDetails));
  useEffect(() => {
    if (initialExpandDetails) {
      setMoreDetailsOpen(true);
    }
  }, [initialExpandDetails]);

  if (!draftItem) return null;

  const draftDomain = normalizeDomainId(draftItem.domain || effectiveDomain);
  const draftVocab = getDomainVocabulary(draftDomain);
  const leanFields = getQuickSheetLeanFields(draftDomain, draftItem.status);
  const extraInfo =
    draftDomain === 'cinema'
      ? detectCinemaExtraOrSpecial(draftItem)
      : { isExtra: false, label: '' };
  const displayGenres = getDisplayGenres(draftItem, { max: 4 });
  const displaySynopsis = getDisplaySynopsis(draftItem);
  const showSynopsisToggle = shouldShowSynopsisExpandToggle(displaySynopsis);
  const episodicCinema = draftDomain === 'cinema' && isEpisodicWork(draftItem);

  const registeredQuickFields =
    draftItem.status && draftItem.status !== 'queued'
      ? getQuickFieldsForDomain(draftDomain, draftItem.status, {
          draftItem,
          draftDomain,
          leanFields,
        })
      : [];

  const handleConfirm = () => {
    if (!draftItem.status) return;
    hapticSuccess();
    onSave?.();
  };

  return (
    <NativeSheet
      isOpen={Boolean(draftItem)}
      onClose={onClose}
      title={
        isCompletingExisting
          ? `Completar ficha · ${draftItem.title || 'obra'}`
          : draftItem.title || 'Catalogar obra'
      }
      cancelLabel={isCompletingExisting ? 'Fechar' : 'Cancelar'}
      saveLabel={
        isCompletingExisting
          ? 'Salvar ficha'
          : draftItem.status
            ? draftVocab.addButtonLabel
            : 'Adicionar'
      }
      saveDisabled={!draftItem.status}
      onSave={handleConfirm}
      ariaLabel={`Catalogar ${draftItem.title || 'obra'}`}
      reducedMotion={reducedMotion}
    >
      <div className="space-y-4" data-testid="quick-catalog-native-sheet">
        {/* Cabecalho da obra: capa, titulo editorial, ano e selo discreto de tipo/extra */}
        <div className="flex items-start gap-3.5">
          <CoverArt
            item={draftItem}
            compact
            className={`${
              draftDomain === 'music' ? 'w-16 aspect-square' : 'w-16 aspect-[2/3]'
            } shrink-0 rounded-[10px]`}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="native-caption font-medium"
                style={{ color: 'var(--native-text-secondary)' }}
              >
                {getWorkTypeLabel(draftItem, draftDomain)}
                {enrichingCandidate ? ' · Carregando...' : ''}
              </span>
              {extraInfo.isExtra && (
                <span
                  data-testid="cinema-extra-badge"
                  className="native-caption rounded-[6px] px-1.5 py-0.5 font-semibold"
                  style={{
                    backgroundColor: 'var(--native-surface-fill-strong)',
                    color: 'var(--native-text-primary)',
                  }}
                >
                  {extraInfo.label || 'Extra'}
                </span>
              )}
            </div>

            <h3
              className="native-work-title native-headline mt-0.5 line-clamp-2"
              style={{ color: 'var(--native-text-primary)' }}
            >
              {draftItem.title}
            </h3>

            <p
              className="native-footnote native-tabular mt-0.5"
              style={{ color: 'var(--native-text-secondary)' }}
            >
              {[
                draftItem.creator || draftItem.director || draftItem.studio,
                draftItem.releaseYear,
                draftDomain === 'reading' && draftItem.totalPages
                  ? `${draftItem.totalPages} págs`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>

        {/* Alerta de duplicata */}
        {draftDuplicate && (
          <div
            role="alert"
            data-testid="duplicate-warning-banner"
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
            style={{
              backgroundColor: 'var(--native-surface-elevated)',
              borderRadius: 'var(--native-radius-md)',
              border: 'var(--native-divider-width) solid var(--native-separator)',
            }}
          >
            <div className="min-w-0 flex-1">
              <p className="native-footnote font-semibold" style={{ color: 'var(--native-text-primary)' }}>
                {draftDuplicate.message || 'Já está na sua Estante'}
              </p>
              <p className="native-caption" style={{ color: 'var(--native-text-secondary)' }}>
                {draftDuplicate.label}
              </p>
            </div>
            {onSelectExisting && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  const target = draftDuplicate.match;
                  onClose?.();
                  onSelectExisting(target);
                }}
                className="native-touch-target native-footnote min-h-[44px] shrink-0 rounded-[10px] px-3 font-semibold"
                style={{
                  backgroundColor: 'var(--native-surface-fill)',
                  color: 'var(--native-accent)',
                }}
              >
                Abrir existente
              </button>
            )}
          </div>
        )}

        {/* Sinopse 2 linhas com Ler mais / Ler menos */}
        {displaySynopsis && (
          <div className="space-y-0.5" data-testid="quick-sheet-synopsis">
            <p
              className={`native-footnote leading-relaxed ${
                synopsisExpanded ? '' : 'line-clamp-2'
              }`}
              style={{ color: 'var(--native-text-secondary)' }}
            >
              {displaySynopsis}
            </p>
            {showSynopsisToggle && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  setSynopsisExpanded((v) => !v);
                }}
                aria-expanded={synopsisExpanded}
                data-testid="quick-sheet-synopsis-toggle"
                className="native-touch-target native-footnote -my-1.5 inline-flex min-h-[44px] items-center font-medium underline underline-offset-2"
                style={{ color: 'var(--native-accent)' }}
              >
                {synopsisExpanded ? 'Ler menos' : 'Ler mais'}
              </button>
            )}
          </div>
        )}

        {/* Segmentado de Status (Quero · Em andamento · Concluido) SEM pre-selecao */}
        <section aria-label="Status da obra" className="space-y-1.5">
          <p className="native-caption font-semibold uppercase tracking-wider" style={{ color: 'var(--native-text-secondary)' }}>
            Status {!draftItem.status ? '· Escolha uma opção' : ''}
          </p>
          <div
            role="radiogroup"
            aria-label="Escolher status inicial"
            data-testid="quick-sheet-status-segmented"
            className="grid grid-cols-3 gap-1 p-1"
            style={{
              backgroundColor: 'var(--native-surface-fill)',
              borderRadius: 'var(--native-radius-md)',
              border: 'var(--native-divider-width) solid var(--native-separator)',
            }}
          >
            {QUICK_STATUS_IDS.map((statusId) => {
              const cfg = getStatusConfigForDomain(statusId, draftDomain);
              const active = draftItem.status === statusId;
              return (
                <button
                  key={statusId}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-pressed={active}
                  onClick={() => {
                    hapticTap();
                    setConfirmFillFullPages?.(false);
                    onPatchDraft?.((curr) => buildQuickCatalogDraftWithStatus(curr, statusId));
                  }}
                  className="native-touch-target native-footnote flex min-h-[44px] items-center justify-center rounded-[8px] px-2 text-center font-semibold transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--native-accent)' : 'transparent',
                    color: active
                      ? 'var(--native-accent-contrast)'
                      : 'var(--native-text-secondary)',
                  }}
                >
                  <span className="truncate">{cfg.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* FILA (queued) = ZERO perguntas extras. Campos abaixo so aparecem quando o status exige */}

        {/* Campos rapidos registrados dinamicamente (ex.: Games chips via src/lib/quickFields.js) */}
        {registeredQuickFields.length > 0 && (
          <div className="space-y-3" data-testid="quick-fields-registry-host">
            {registeredQuickFields.map((field) =>
              field.render({
                draftItem,
                draftDomain,
                onPatchDraft,
                otherPlatformOpen,
                setOtherPlatformOpen,
                customPlatformText,
                setCustomPlatformText,
                askGamePlatform: leanFields.askGamePlatform,
              })
            )}
          </div>
        )}

        {/* Livros (Lendo): Pagina atual com NativeStepper + Formato */}
        {draftDomain === 'reading' && draftItem.status === 'playing' && (
          <NativeGroupedList header="Progresso de Leitura">
            <NativeRow
              title="Página atual"
              detail={
                Number(draftItem.totalPages) > 0
                  ? `De ${draftItem.totalPages} páginas`
                  : 'Total em aberto'
              }
              accessory={
                <NativeStepper
                  label="Página atual"
                  value={Number(draftItem.pagesRead) || 0}
                  min={0}
                  max={Number(draftItem.totalPages) > 0 ? Number(draftItem.totalPages) : 9999}
                  step={1}
                  largeStep={10}
                  onChange={(nextPage) =>
                    onPatchDraft?.((curr) => ({ ...curr, pagesRead: nextPage }))
                  }
                />
              }
            />
            <div className="px-4 py-3 space-y-1.5">
              <span className="native-caption block font-medium" style={{ color: 'var(--native-text-secondary)' }}>
                Formato
              </span>
              <div className="flex flex-wrap gap-1.5">
                {BOOK_FORMATS.map((fmt) => {
                  const active = (draftItem.bookFormat || BOOK_FORMATS[0]) === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        hapticTap();
                        onPatchDraft?.((curr) => ({ ...curr, bookFormat: fmt }));
                      }}
                      className="native-touch-target native-footnote min-h-[44px] rounded-[10px] px-3 font-medium"
                      style={{
                        backgroundColor: active
                          ? 'var(--native-accent)'
                          : 'var(--native-surface-fill)',
                        color: active
                          ? 'var(--native-accent-contrast)'
                          : 'var(--native-text-secondary)',
                      }}
                    >
                      {fmt}
                    </button>
                  );
                })}
              </div>
            </div>
          </NativeGroupedList>
        )}

        {/* Musica (Ouvindo ou Ouvido): Tipo + Audicoes com NativeStepper */}
        {draftDomain === 'music' &&
          (draftItem.status === 'playing' || draftItem.status === 'completed') && (
            <NativeGroupedList header="Escuta Musical">
              <div className="px-4 py-3 space-y-1.5">
                <span className="native-caption block font-medium" style={{ color: 'var(--native-text-secondary)' }}>
                  Tipo de lançamento
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {MUSIC_QUICK_TYPES.map((opt) => {
                    const active =
                      (draftItem.releaseFormat || MUSIC_RELEASE_FORMATS[0]) === opt.releaseFormat;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          hapticTap();
                          onPatchDraft?.((curr) => ({
                            ...curr,
                            workType: opt.workType,
                            releaseFormat: opt.releaseFormat,
                          }));
                        }}
                        className="native-touch-target native-caption min-h-[44px] rounded-[10px] px-2 font-semibold"
                        style={{
                          backgroundColor: active
                            ? 'var(--native-accent)'
                            : 'var(--native-surface-fill)',
                          color: active
                            ? 'var(--native-accent-contrast)'
                            : 'var(--native-text-secondary)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <NativeRow
                title="Audições"
                detail="Quantas vezes você ouviu"
                accessory={
                  <NativeStepper
                    label="Audições"
                    value={Number(draftItem.listenCount) || (draftItem.status === 'completed' ? 1 : 0)}
                    min={0}
                    max={999}
                    step={1}
                    largeStep={5}
                    onChange={(nextCount) =>
                      onPatchDraft?.((curr) => ({ ...curr, listenCount: nextCount }))
                    }
                  />
                }
              />
            </NativeGroupedList>
          )}

        {/* Cinema / Animes episodicos (Assistindo): Temporada e Episodio com NativeStepper */}
        {episodicCinema && draftItem.status === 'playing' && (
          <NativeGroupedList header="Onde você parou">
            <NativeRow
              title="Temporada"
              accessory={
                <NativeStepper
                  label="Temporada atual"
                  value={Number(draftItem.currentSeason) || 1}
                  min={1}
                  max={Math.max(99, Number(draftItem.totalSeasons) || 99)}
                  step={1}
                  onChange={(nextSeason) =>
                    onPatchDraft?.((curr) => ({ ...curr, currentSeason: nextSeason }))
                  }
                />
              }
            />
            <NativeRow
              title="Episódio"
              detail={
                Number(draftItem.totalEpisodes) > 0
                  ? `De ${draftItem.totalEpisodes} episódios`
                  : undefined
              }
              accessory={
                <NativeStepper
                  label="Episódio atual"
                  value={Number(draftItem.currentEpisode) || 0}
                  min={0}
                  max={Math.max(5000, Number(draftItem.totalEpisodes) || 5000)}
                  step={1}
                  largeStep={5}
                  onChange={(nextEp) =>
                    onPatchDraft?.((curr) => ({ ...curr, currentEpisode: nextEp }))
                  }
                />
              }
            />
          </NativeGroupedList>
        )}

        {/* Concluido / Lido / Zerado / Ouvido: Nota rapida em 5 estrelas + Avaliar por 5 criterios (44x44) */}
        {leanFields.askStarRating && (
          <div className="space-y-3 pt-1">
            <StarRatingPicker
              domain={draftDomain}
              rating={draftItem.rating}
              ratingSource={draftItem.ratingSource}
              reviewCriteria={draftItem.reviewCriteria}
              reviewCriteria5={draftItem.reviewCriteria5}
              ratingManualOverride={draftItem.ratingManualOverride}
              lifeWork={draftItem.lifeWork}
              gameRating11={draftItem.gameRating11}
              compact
              onChange={(patch) =>
                onPatchDraft?.((curr) => ({
                  ...curr,
                  ...patch,
                  verdict:
                    patch.rating !== null && patch.rating !== undefined
                      ? getVerdictForScore(patch.rating)
                      : null,
                }))
              }
            />

            {leanFields.showConfirmFullPages &&
              Number(draftItem.totalPages) > 0 &&
              Number(draftItem.pagesRead || 0) < Number(draftItem.totalPages) && (
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={confirmFillFullPages}
                    onChange={(e) => setConfirmFillFullPages?.(e.target.checked)}
                    className="h-4 w-4 shrink-0 accent-[var(--accent-color)]"
                  />
                  <span>
                    Confirmar páginas lidas ({draftItem.totalPages} págs)
                  </span>
                </label>
              )}
          </div>
        )}

        {/* Camada detalhada especifica por mundo (NativeGroupedList + chips tateis estilo iOS) */}
        {draftItem.status && (draftItem.status !== 'queued' || initialExpandDetails) && (
          <Suspense fallback={null}>
            <WorldCatalogFieldsSection
              item={draftItem}
              domain={draftDomain}
              onPatch={(patch) =>
                onPatchDraft?.((curr) => (curr ? { ...curr, ...patch } : curr))
              }
            />
          </Suspense>
        )}

        {/* "Mais detalhes" recolhido em lista agrupada (nunca polui a folha rapida) */}
        {(draftItem.status !== 'queued' || initialExpandDetails) && (
          <NativeGroupedList>
            <NativeRow
              icon={Sparkles}
              iconTone="muted"
              title="Mais detalhes"
              detail={moreDetailsOpen ? 'Toque para recolher' : 'Tipo, gêneros e título original'}
              accessory={
                moreDetailsOpen ? (
                  <ChevronUp className="h-4 w-4" strokeWidth={1.5} />
                ) : (
                  <ChevronDown className="h-4 w-4" strokeWidth={1.5} />
                )
              }
              onClick={() => setMoreDetailsOpen((v) => !v)}
            />
            {moreDetailsOpen && (
              <div className="space-y-3 px-4 py-3">
                <WorkTypeSelector
                  key={`wt-${draftItem.id}-${draftDomain}`}
                  domain={draftDomain}
                  label={draftVocab.workTypeLabel}
                  value={draftItem.workType}
                  onChange={(nextType) =>
                    onPatchDraft?.((curr) => ({ ...curr, workType: nextType }))
                  }
                />
                {displayGenres.length > 0 && (
                  <p className="native-footnote" style={{ color: 'var(--native-text-secondary)' }}>
                    Gêneros: {displayGenres.join(' · ')}
                  </p>
                )}
                {draftItem.originalTitle && draftItem.originalTitle !== draftItem.title && (
                  <p className="native-footnote" style={{ color: 'var(--native-text-secondary)' }}>
                    Título original: {draftItem.originalTitle}
                  </p>
                )}
              </div>
            )}
          </NativeGroupedList>
        )}
      </div>
    </NativeSheet>
  );
}

export default QuickCatalogSheet;
