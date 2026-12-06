import { ChevronDown, ChevronUp, Link2, RefreshCw, Search, Upload } from 'lucide-react';
import { useState } from 'react';
import {
  BOOK_FORMATS,
  EXTENDED_GAME_PLATFORMS,
  GAME_COMPLETION_TYPES,
  GAME_EDITION_TYPES,
  GAME_PLATFORM_UNSET_LABEL,
  GAME_STORES_LAUNCHERS,
  MUSIC_RELEASE_FORMATS,
  getDomainMeta,
  getDomainVocabulary,
  getStatusConfigForDomain,
  normalizeDomainId,
} from '../../config/domainConfig.js';
import { hapticSuccess, hapticTap } from '../../lib/haptics.js';
import { buildQuickCatalogDraftWithStatus } from '../../utils/catalogDraftHelpers.js';
import { GENRE_OPTIONS } from '../../utils/readerPreferences.js';
import { WorkTypeSelector } from '../WorkTypeSelector.jsx';
import { NativeGroupedList, NativeRow } from '../native/NativeGroupedList.jsx';
import { NativeSegmentedControl } from '../native/NativeSegmentedControl.jsx';
import { NativeSheet } from '../native/NativeSheet.jsx';
import { NativeStepper } from '../native/NativeStepper.jsx';

const MANUAL_STATUS_IDS = ['queued', 'playing', 'completed'];

export function ManualCatalogSheet({
  isOpen,
  manualDraft,
  effectiveDomain = 'cinema',
  manualDuplicate = null,
  onSelectExisting = null,
  onClose,
  onSave,
  onPatchManual,
  manualCoverMode = 'upload',
  setManualCoverMode,
  manualCoverBusy = false,
  manualCoverError = '',
  onManualCoverFile,
  isbnInput = '',
  setIsbnInput,
  isbnLoading = false,
  isbnFeedback = null,
  onIsbnLookup = null,
  reducedMotion = null,
}) {
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);

  if (!isOpen || !manualDraft) return null;

  const manualDomain = normalizeDomainId(manualDraft.domain || effectiveDomain);
  const manualDomainMeta = getDomainMeta(manualDomain);
  const manualVocab = getDomainVocabulary(manualDomain);
  const canSave = Boolean(String(manualDraft.title || '').trim());

  const handleConfirm = () => {
    if (!canSave) return;
    hapticSuccess();
    onSave?.();
  };

  return (
    <NativeSheet
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      title={`Cadastrar · ${manualDomainMeta.tabLabel || manualDomainMeta.shortLabel}`}
      cancelLabel="Cancelar"
      saveLabel={manualVocab.addButtonLabel}
      saveDisabled={!canSave}
      onSave={handleConfirm}
      ariaLabel={`Cadastro manual em ${manualDomainMeta.label}`}
      reducedMotion={reducedMotion}
    >
      <div className="space-y-4" data-testid="manual-catalog-native-sheet">
        {manualDuplicate && (
          <div
            role="status"
            data-testid="manual-duplicate-warning-banner"
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
            style={{
              backgroundColor: 'var(--native-surface-elevated)',
              borderRadius: 'var(--native-radius-md)',
              border: 'var(--native-divider-width) solid var(--native-separator)',
            }}
          >
            <div className="min-w-0 flex-1">
              <p className="native-footnote font-semibold" style={{ color: 'var(--native-text-primary)' }}>
                {manualDuplicate.message}
              </p>
              <p className="native-caption" style={{ color: 'var(--native-text-secondary)' }}>
                {manualDuplicate.item?.title} · Você ainda pode salvar se for outra edição.
              </p>
            </div>
            {onSelectExisting && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  const target = manualDuplicate.item;
                  onClose?.();
                  onSelectExisting(target);
                }}
                className="native-touch-target native-footnote min-h-[44px] shrink-0 rounded-[10px] px-3 font-semibold"
                style={{
                  backgroundColor: 'var(--native-surface-fill)',
                  color: 'var(--native-accent)',
                }}
              >
                Abrir ficha
              </button>
            )}
          </div>
        )}

        {/* Busca por ISBN em Livros direto na folha manual */}
        {manualDomain === 'reading' && typeof onIsbnLookup === 'function' && (
          <NativeGroupedList header="Preencher por ISBN (opcional)">
            <div className="px-4 py-3 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={isbnInput}
                  onChange={(e) => setIsbnInput?.(e.target.value)}
                  placeholder="ISBN-10 ou ISBN-13"
                  aria-label="Buscar por ISBN no cadastro manual"
                  className="min-h-[44px] min-w-0 flex-1 rounded-[10px] px-3 text-sm tabular-nums focus:outline-none"
                  style={{
                    backgroundColor: 'var(--native-surface-canvas)',
                    color: 'var(--native-text-primary)',
                    border: 'var(--native-divider-width) solid var(--native-separator)',
                  }}
                />
                <button
                  type="button"
                  disabled={isbnLoading || !String(isbnInput || '').trim()}
                  onClick={onIsbnLookup}
                  className="native-touch-target native-footnote inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[10px] px-3 font-semibold disabled:opacity-45"
                  style={{
                    backgroundColor: 'var(--native-accent)',
                    color: 'var(--native-accent-contrast)',
                  }}
                >
                  {isbnLoading ? (
                    <RefreshCw className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                  ) : (
                    <Search className="h-4 w-4" strokeWidth={1.5} />
                  )}
                  <span>{isbnLoading ? 'Buscando...' : 'Buscar ISBN'}</span>
                </button>
              </div>
              {isbnFeedback?.message && (
                <p
                  role={isbnFeedback.type === 'error' ? 'alert' : 'status'}
                  className="native-caption"
                  style={{
                    color:
                      isbnFeedback.type === 'ok'
                        ? 'var(--native-accent)'
                        : 'var(--native-text-secondary)',
                  }}
                >
                  {isbnFeedback.message}
                </p>
              )}
            </div>
          </NativeGroupedList>
        )}

        {/* Campos essenciais em linhas agrupadas com edicao inline */}
        <NativeGroupedList header="Essenciais">
          <div className="px-4 py-2.5">
            <label className="block">
              <span className="native-caption block font-medium" style={{ color: 'var(--native-text-secondary)' }}>
                Título *
              </span>
              <input
                type="text"
                required
                value={manualDraft.title || ''}
                onChange={(e) =>
                  onPatchManual?.((curr) => ({ ...curr, title: e.target.value }))
                }
                placeholder={manualVocab.manualTitlePlaceholder}
                className="min-h-[44px] w-full bg-transparent text-base font-medium focus:outline-none"
                style={{ color: 'var(--native-text-primary)' }}
              />
            </label>
          </div>

          <div className="px-4 py-2.5">
            <label className="block">
              <span className="native-caption block font-medium" style={{ color: 'var(--native-text-secondary)' }}>
                {manualDomain === 'reading'
                  ? 'Autor(es)'
                  : manualDomain === 'games'
                    ? 'Desenvolvedor / Estúdio'
                    : manualDomain === 'music'
                      ? 'Artista / Banda'
                      : manualVocab.creatorLabel}
              </span>
              <input
                type="text"
                value={manualDraft.director || manualDraft.creator || ''}
                onChange={(e) =>
                  onPatchManual?.((curr) => ({
                    ...curr,
                    director: e.target.value,
                    creator: e.target.value,
                    author: e.target.value,
                  }))
                }
                placeholder={
                  manualDomain === 'reading'
                    ? 'Ex.: Machado de Assis'
                    : manualDomain === 'games'
                      ? 'Ex.: FromSoftware'
                      : manualDomain === 'music'
                        ? 'Ex.: Iron Maiden'
                        : 'Opcional'
                }
                className="min-h-[44px] w-full bg-transparent text-sm focus:outline-none"
                style={{ color: 'var(--native-text-primary)' }}
              />
            </label>
          </div>

          <div className="flex min-h-[44px] items-center justify-between gap-3 px-4 py-2">
            <label htmlFor="manual-year-inline" className="native-callout font-medium" style={{ color: 'var(--native-text-primary)' }}>
              Ano
            </label>
            <input
              id="manual-year-inline"
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={manualDraft.releaseYear || ''}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                onPatchManual?.((curr) => ({
                  ...curr,
                  releaseYear: digits ? Number(digits) : null,
                }));
              }}
              placeholder="Ex.: 2024"
              aria-label="Ano de lançamento"
              className="min-h-[44px] w-24 rounded-[10px] px-3 text-right text-sm tabular-nums focus:outline-none"
              style={{
                backgroundColor: 'var(--native-surface-canvas)',
                color: 'var(--native-text-primary)',
                border: 'var(--native-divider-width) solid var(--native-separator)',
              }}
            />
          </div>

          {(manualDomain === 'reading' || manualDomain === 'cinema') && (
            <div className="px-4 py-3">
              <WorkTypeSelector
                domain={manualDomain}
                label={manualVocab.workTypeLabel}
                value={manualDraft.workType}
                onChange={(nextType) =>
                  onPatchManual?.((curr) => ({ ...curr, workType: nextType }))
                }
              />
            </div>
          )}

          {manualDomain === 'music' && (
            <div className="px-4 py-3 space-y-1.5">
              <span className="native-caption block font-medium" style={{ color: 'var(--native-text-secondary)' }}>
                Tipo
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { id: 'album', label: 'Álbum', workType: 'album', releaseFormat: 'Álbum de Estúdio' },
                  { id: 'ep', label: 'EP', workType: 'ep_single', releaseFormat: 'EP' },
                  { id: 'single', label: 'Single', workType: 'ep_single', releaseFormat: 'Single' },
                  { id: 'live', label: 'Ao Vivo', workType: 'live_show', releaseFormat: 'Ao Vivo' },
                ].map((opt) => {
                  const active =
                    (manualDraft.releaseFormat || MUSIC_RELEASE_FORMATS[0]) === opt.releaseFormat ||
                    (opt.id === 'album' && !manualDraft.releaseFormat);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onPatchManual?.((curr) => ({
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
          )}

          {manualDomain === 'games' && (
            <div className="px-4 py-2.5">
              <label className="block">
                <span className="native-caption mb-1 block font-medium" style={{ color: 'var(--native-text-secondary)' }}>
                  Plataforma
                </span>
                <select
                  value={manualDraft.platform || ''}
                  onChange={(e) =>
                    onPatchManual?.((curr) => ({ ...curr, platform: e.target.value }))
                  }
                  className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--native-surface-canvas)',
                    color: 'var(--native-text-primary)',
                    border: 'var(--native-divider-width) solid var(--native-separator)',
                  }}
                >
                  <option value="">{GAME_PLATFORM_UNSET_LABEL}</option>
                  {EXTENDED_GAME_PLATFORMS.map((plat) => (
                    <option key={plat} value={plat}>
                      {plat}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </NativeGroupedList>

        {/* Status */}
        <section aria-label="Status inicial" className="space-y-1.5">
          <p className="native-caption px-1 font-semibold uppercase tracking-wider" style={{ color: 'var(--native-text-secondary)' }}>
            Status
          </p>
          <NativeSegmentedControl
            ariaLabel="Status do cadastro manual"
            value={manualDraft.status || 'queued'}
            onChange={(nextStatus) =>
              onPatchManual?.((curr) => buildQuickCatalogDraftWithStatus(curr, nextStatus))
            }
            options={MANUAL_STATUS_IDS.map((statusId) => ({
              value: statusId,
              label: getStatusConfigForDomain(statusId, manualDomain).label,
            }))}
            reducedMotion={reducedMotion}
          />
        </section>

        {/* Capa: Galeria/Camera ou URL */}
        <NativeGroupedList header="Capa (opcional)">
          <div className="px-4 py-3 space-y-3">
            <NativeSegmentedControl
              ariaLabel="Origem da capa"
              value={manualCoverMode}
              onChange={(val) => setManualCoverMode?.(val)}
              options={[
                { value: 'upload', label: 'Galeria / Câmera' },
                { value: 'url', label: 'Colar URL' },
              ]}
              reducedMotion={reducedMotion}
            />

            {manualCoverMode === 'upload' ? (
              <div className="flex items-center gap-3">
                {manualDraft.manualCoverDataUrl && (
                  <img
                    src={manualDraft.manualCoverDataUrl}
                    alt="Prévia da capa enviada"
                    className={`w-12 shrink-0 rounded-[8px] object-cover ${
                      manualDomain === 'music' ? 'aspect-square' : 'aspect-[2/3]'
                    }`}
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <label
                    className="native-touch-target native-footnote inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[10px] px-3.5 font-medium"
                    style={{
                      backgroundColor: 'var(--native-surface-fill)',
                      color: 'var(--native-text-primary)',
                    }}
                  >
                    <Upload className="h-4 w-4" style={{ color: 'var(--native-accent)' }} strokeWidth={1.5} />
                    <span>
                      {manualCoverBusy
                        ? 'Comprimindo...'
                        : manualDraft.manualCoverDataUrl
                          ? 'Trocar imagem'
                          : 'Escolher da galeria / câmera'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onManualCoverFile?.(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {manualDraft.manualCoverDataUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        onPatchManual?.((curr) => ({
                          ...curr,
                          coverUrl: '',
                          manualCoverDataUrl: '',
                        }))
                      }
                      className="native-touch-target native-caption ml-2 inline-flex min-h-[44px] items-center underline"
                      style={{ color: 'var(--native-text-secondary)' }}
                    >
                      Remover
                    </button>
                  )}
                  {manualCoverError && (
                    <p className="native-caption" style={{ color: 'var(--native-danger)' }}>
                      {manualCoverError}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 shrink-0" style={{ color: 'var(--native-text-secondary)' }} strokeWidth={1.5} />
                <input
                  type="url"
                  value={manualDraft.manualCoverDataUrl ? '' : manualDraft.coverUrl || ''}
                  onChange={(e) =>
                    onPatchManual?.((curr) => ({
                      ...curr,
                      coverUrl: e.target.value,
                      manualCoverDataUrl: '',
                    }))
                  }
                  placeholder="https://..."
                  aria-label="URL da capa"
                  className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--native-surface-canvas)',
                    color: 'var(--native-text-primary)',
                    border: 'var(--native-divider-width) solid var(--native-separator)',
                  }}
                />
              </div>
            )}
          </div>
        </NativeGroupedList>

        {/* Mais detalhes (recolhido por padrao em lista agrupada) */}
        <NativeGroupedList>
          <NativeRow
            title="Mais detalhes (opcional)"
            detail={moreDetailsOpen ? 'Toque para recolher' : 'Formato, sinopse, gêneros e números'}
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
              {manualDomain === 'reading' && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="native-footnote font-medium" style={{ color: 'var(--native-text-primary)' }}>
                      Total de páginas
                    </span>
                      <NativeStepper
                        label="Total de páginas"
                        value={Number(manualDraft.totalPages) || 0}
                        min={0}
                        max={9999}
                        step={1}
                        largeStep={10}
                      onChange={(val) =>
                        onPatchManual?.((curr) => ({ ...curr, totalPages: val > 0 ? val : null }))
                      }
                    />
                  </div>
                  <label className="block">
                    <span className="native-caption mb-1 block font-medium" style={{ color: 'var(--native-text-secondary)' }}>
                      Formato
                    </span>
                    <select
                      value={manualDraft.bookFormat || BOOK_FORMATS[0]}
                      onChange={(e) =>
                        onPatchManual?.((curr) => ({ ...curr, bookFormat: e.target.value }))
                      }
                      className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                      style={{
                        backgroundColor: 'var(--native-surface-canvas)',
                        color: 'var(--native-text-primary)',
                        border: 'var(--native-divider-width) solid var(--native-separator)',
                      }}
                    >
                      {BOOK_FORMATS.map((fmt) => (
                        <option key={fmt} value={fmt}>
                          {fmt}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={manualDraft.franchiseName || ''}
                      onChange={(e) =>
                        onPatchManual?.((curr) => ({ ...curr, franchiseName: e.target.value }))
                      }
                      placeholder="Saga / Série"
                      aria-label="Saga ou Série"
                      className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                      style={{
                        backgroundColor: 'var(--native-surface-canvas)',
                        color: 'var(--native-text-primary)',
                        border: 'var(--native-divider-width) solid var(--native-separator)',
                      }}
                    />
                    <input
                      type="text"
                      value={manualDraft.seriesVolume || ''}
                      onChange={(e) =>
                        onPatchManual?.((curr) => ({ ...curr, seriesVolume: e.target.value }))
                      }
                      placeholder="Volume (ex.: 1)"
                      aria-label="Volume"
                      className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                      style={{
                        backgroundColor: 'var(--native-surface-canvas)',
                        color: 'var(--native-text-primary)',
                        border: 'var(--native-divider-width) solid var(--native-separator)',
                      }}
                    />
                  </div>
                  <input
                    type="text"
                    value={manualDraft.isbnOrDoi || ''}
                    onChange={(e) =>
                      onPatchManual?.((curr) => ({ ...curr, isbnOrDoi: e.target.value }))
                    }
                    placeholder="ISBN (opcional)"
                    aria-label="ISBN"
                    className="min-h-[44px] w-full rounded-[10px] px-3 text-sm tabular-nums focus:outline-none"
                    style={{
                      backgroundColor: 'var(--native-surface-canvas)',
                      color: 'var(--native-text-primary)',
                      border: 'var(--native-divider-width) solid var(--native-separator)',
                    }}
                  />
                  <input
                    type="url"
                    value={manualDraft.workUrl || ''}
                    onChange={(e) =>
                      onPatchManual?.((curr) => ({ ...curr, workUrl: e.target.value }))
                    }
                    placeholder="Link da obra (https://...)"
                    aria-label="Link da obra"
                    className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                    style={{
                      backgroundColor: 'var(--native-surface-canvas)',
                      color: 'var(--native-text-primary)',
                      border: 'var(--native-divider-width) solid var(--native-separator)',
                    }}
                  />
                  <input
                    type="text"
                    value={manualDraft.originalTitle || ''}
                    onChange={(e) =>
                      onPatchManual?.((curr) => ({ ...curr, originalTitle: e.target.value }))
                    }
                    placeholder="Título original (opcional)"
                    aria-label="Título original"
                    className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                    style={{
                      backgroundColor: 'var(--native-surface-canvas)',
                      color: 'var(--native-text-primary)',
                      border: 'var(--native-divider-width) solid var(--native-separator)',
                    }}
                  />
                </>
              )}

              {manualDomain === 'games' && (
                <div className="space-y-2.5">
                  <select
                    value={manualDraft.editionType || GAME_EDITION_TYPES[0]}
                    onChange={(e) =>
                      onPatchManual?.((curr) => ({ ...curr, editionType: e.target.value }))
                    }
                    aria-label="Tipo de edição"
                    className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                    style={{
                      backgroundColor: 'var(--native-surface-canvas)',
                      color: 'var(--native-text-primary)',
                      border: 'var(--native-divider-width) solid var(--native-separator)',
                    }}
                  >
                    {GAME_EDITION_TYPES.map((ed) => (
                      <option key={ed} value={ed}>
                        {ed}
                      </option>
                    ))}
                  </select>
                  <select
                    value={manualDraft.storeOrLauncher || ''}
                    onChange={(e) =>
                      onPatchManual?.((curr) => ({ ...curr, storeOrLauncher: e.target.value }))
                    }
                    aria-label="Origem ou loja"
                    className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                    style={{
                      backgroundColor: 'var(--native-surface-canvas)',
                      color: 'var(--native-text-primary)',
                      border: 'var(--native-divider-width) solid var(--native-separator)',
                    }}
                  >
                    <option value="">Origem / Loja (opcional)</option>
                    {GAME_STORES_LAUNCHERS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <select
                    value={manualDraft.completionType || GAME_COMPLETION_TYPES[0]}
                    onChange={(e) =>
                      onPatchManual?.((curr) => ({ ...curr, completionType: e.target.value }))
                    }
                    aria-label="Tipo de conclusão"
                    className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                    style={{
                      backgroundColor: 'var(--native-surface-canvas)',
                      color: 'var(--native-text-primary)',
                      border: 'var(--native-divider-width) solid var(--native-separator)',
                    }}
                  >
                    {GAME_COMPLETION_TYPES.map((ct) => (
                      <option key={ct} value={ct}>
                        {ct}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {manualDomain === 'music' && (
                <input
                  type="text"
                  value={manualDraft.subgenre || ''}
                  onChange={(e) =>
                    onPatchManual?.((curr) => ({ ...curr, subgenre: e.target.value }))
                  }
                  placeholder="Subgênero (MPB, Jazz, Rock...)"
                  aria-label="Subgênero"
                  className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--native-surface-canvas)',
                    color: 'var(--native-text-primary)',
                    border: 'var(--native-divider-width) solid var(--native-separator)',
                  }}
                />
              )}

              {manualDomain === 'cinema' &&
                (manualDraft.workType === 'movie' ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="native-footnote font-medium" style={{ color: 'var(--native-text-primary)' }}>
                      Duração (min)
                    </span>
                    <NativeStepper
                      label="Duração em minutos"
                      value={Number(manualDraft.durationMinutes) || 0}
                      min={0}
                      max={1200}
                      step={5}
                      unit="min"
                      onChange={(val) =>
                        onPatchManual?.((curr) => ({
                          ...curr,
                          durationMinutes: val > 0 ? val : null,
                        }))
                      }
                    />
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="native-footnote font-medium" style={{ color: 'var(--native-text-primary)' }}>
                        Temporadas
                      </span>
                      <NativeStepper
                        label="Temporadas"
                        value={Number(manualDraft.totalSeasons) || 1}
                        min={1}
                        max={99}
                        step={1}
                        onChange={(val) =>
                          onPatchManual?.((curr) => ({ ...curr, totalSeasons: val }))
                        }
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="native-footnote font-medium" style={{ color: 'var(--native-text-primary)' }}>
                        Total de episódios
                      </span>
                      <NativeStepper
                        label="Total de episódios"
                        value={Number(manualDraft.totalEpisodes) || 0}
                        min={0}
                        max={5000}
                        step={1}
                        largeStep={5}
                        onChange={(val) =>
                          onPatchManual?.((curr) => ({
                            ...curr,
                            totalEpisodes: val > 0 ? val : null,
                          }))
                        }
                      />
                    </div>
                  </div>
                ))}

              <textarea
                rows={3}
                value={manualDraft.synopsis || ''}
                onChange={(e) =>
                  onPatchManual?.((curr) => ({ ...curr, synopsis: e.target.value }))
                }
                placeholder="Sinopse (opcional)"
                aria-label="Sinopse"
                className="w-full rounded-[10px] p-3 text-sm focus:outline-none"
                style={{
                  backgroundColor: 'var(--native-surface-canvas)',
                  color: 'var(--native-text-primary)',
                  border: 'var(--native-divider-width) solid var(--native-separator)',
                }}
              />

              <input
                type="text"
                value={manualDraft.genresText || ''}
                onChange={(e) =>
                  onPatchManual?.((curr) => ({ ...curr, genresText: e.target.value }))
                }
                placeholder={manualVocab.manualGenresPlaceholder}
                aria-label="Gêneros"
                className="min-h-[44px] w-full rounded-[10px] px-3 text-sm focus:outline-none"
                style={{
                  backgroundColor: 'var(--native-surface-canvas)',
                  color: 'var(--native-text-primary)',
                  border: 'var(--native-divider-width) solid var(--native-separator)',
                }}
              />

              {manualDomain === 'cinema' && (
                <div className="flex flex-wrap gap-1.5">
                  {GENRE_OPTIONS.slice(0, 6).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onPatchManual?.((curr) => {
                          const current = String(curr.genresText || '')
                            .split(',')
                            .map((x) => x.trim())
                            .filter(Boolean);
                          if (current.includes(g)) return curr;
                          return {
                            ...curr,
                            genresText: [...current, g].slice(0, 3).join(', '),
                          };
                        });
                      }}
                      className="native-touch-target native-caption min-h-[44px] rounded-[10px] px-2.5"
                      style={{
                        backgroundColor: 'var(--native-surface-fill)',
                        color: 'var(--native-text-secondary)',
                      }}
                    >
                      + {g}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </NativeGroupedList>
      </div>
    </NativeSheet>
  );
}

export default ManualCatalogSheet;
