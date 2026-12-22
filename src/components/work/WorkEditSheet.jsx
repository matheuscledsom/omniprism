import {
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  Tag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  BOOK_FORMATS,
  EXTENDED_GAME_PLATFORMS,
  GAME_COMPLETION_TYPES,
  GAME_EDITION_TYPES,
  GAME_PLATFORM_UNSET_LABEL,
  GAME_STORES_LAUNCHERS,
  MUSIC_RELEASE_FORMATS,
  inferDomainFromWork,
  normalizeGameEditionType,
} from '../../config/domainConfig';
import {
  CINEMA_AUDIO_MODES,
  CINEMA_MEDIUMS,
  CINEMA_VERSION_TYPES,
  GAMES_AKASHIC_EDITION_OPTIONS,
  GAMES_PLAY_METHODS,
  GAMES_REGIONS,
  MUSIC_EDITION_TYPES,
  MUSIC_PHYSICAL_FORMATS,
  OWNERSHIP_CONDITION_OPTIONS,
  OWNERSHIP_STATUS_OPTIONS,
  READING_AKASHIC_BOOK_FORMATS,
  READING_BINDINGS,
  UNIVERSE_CANON_TYPE_OPTIONS,
  normalizeOwnershipCondition,
  normalizeOwnershipStatus,
  normalizeUniverseCanonType,
  normalizeUniverseOrder,
  slugifyUniverseId,
} from '../../lib/akashicFields';
import {
  ANIME_WATCH_MODE_OPTIONS,
  GAME_GOAL_OPTIONS,
  GAME_STORE_ORIGINS,
  MOVIE_WATCH_VENUE_OPTIONS,
} from '../../lib/worldExperienceHelpers';
import {
  buildEditionLinkPatch,
  getEditionBaseWorkId,
} from '../../lib/bookEditions';
import { ALL_FRANCHISE_TIER_OPTIONS } from '../../lib/franchiseTier';
import { normalizeAchievementsModel } from '../../lib/gameDepth';
import { hapticSuccess, hapticTap, hapticWarning } from '../../lib/haptics';
import { compressManualCoverImage } from '../../lib/manualCovers';
import { updateEditableSubgenres } from '../../lib/musicDepth';
import {
  getTodayLocalISO,
  normalizeTagsList,
} from '../../utils/backlogHelpers';
import { downloadWorkMarkdown } from '../../utils/markdownExport';
import { CollectionCreatorBar } from '../CollectionCreatorBar';
import { SmartCatalogButton } from '../SmartCatalogButton';
import { TechnicalAtmosphereSection } from '../TechnicalAtmosphereSection';
import { WorkTypeSelector } from '../WorkTypeSelector';
import { NativeSheet } from '../native/NativeSheet';
import { NativeStepper } from '../native/NativeStepper';

const WorldCatalogFieldsSection = lazy(() =>
  import('../catalog/WorldCatalogFieldsSection').then((m) => ({
    default: m.WorldCatalogFieldsSection,
  }))
);

export function WorkEditSheet({
  isOpen,
  onClose,
  item,
  allItems = [],
  collections = [],
  workDomain,
  domainMeta,
  workVocab,
  uiDetail,
  episodic,
  geminiKey = '',
  editMoreDetailsOpen,
  setEditMoreDetailsOpen,
  focusSection = null,
  setSteamAppIdDraft,
  setRaGameIdDraft,
  onUpdateItem,
  onToggleCollection,
  onCreateCollection,
  onRemoveItem,
  onClosePage,
  onOpenGeminiSettings,
  showToast,
}) {
  const [tagInput, setTagInput] = useState('');
  const [subgenreInput, setSubgenreInput] = useState('');
  const [coverUploadBusy, setCoverUploadBusy] = useState(false);
  const [coverUploadError, setCoverUploadError] = useState('');
  const collectionsSectionRef = useRef(null);

  useEffect(() => {
    if (!isOpen || focusSection !== 'collections') return undefined;
    const t = setTimeout(() => {
      collectionsSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 80);
    return () => clearTimeout(t);
  }, [isOpen, focusSection]);

  if (!item) return null;

  const tags = Array.isArray(item.tags) ? item.tags : [];

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Editar Metadados"
      cancelLabel="Fechar"
      saveLabel="Concluir"
      onSave={onClose}
      ariaLabel={`Editar metadados de ${item.title}`}
    >
      <div className="space-y-5">
        <p className="text-xs text-muted">
          Altere informações técnicas, progresso, sinopse e coleções. As mudanças são
          salvas automaticamente.
        </p>

        <WorkTypeSelector
          domain={workDomain}
          label={workVocab.workTypeLabel}
          value={item.workType}
          onChange={(nextType) => onUpdateItem(item.id, { workType: nextType })}
        />

        {/* Camada detalhada exclusiva do mundo ativo (NativeGroupedList + seletores tateis estilo iOS) */}
        <Suspense fallback={null}>
          <WorldCatalogFieldsSection
            item={item}
            domain={workDomain}
            onPatch={(patch) => onUpdateItem(item.id, patch)}
          />
        </Suspense>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted">
              Título Principal
            </span>
            <input
              type="text"
              value={item.title || ''}
              onChange={(e) => onUpdateItem(item.id, { title: e.target.value })}
              className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted">
              {domainMeta.creatorLabel}
            </span>
            <input
              type="text"
              value={item.creator || item.director || item.author || ''}
              onChange={(e) =>
                onUpdateItem(item.id, {
                  creator: e.target.value,
                  director: e.target.value,
                  author: e.target.value,
                })
              }
              placeholder={domainMeta.creatorLabel}
              className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted">
              Ano de Lançamento
            </span>
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={item.releaseYear || ''}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                onUpdateItem(item.id, {
                  releaseYear: digits ? Number(digits) : null,
                });
              }}
              placeholder="2001"
              className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs tabular-nums text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted">
              Data de Término
            </span>
            <input
              type="date"
              value={
                item.completedDate
                  ? String(item.completedDate).slice(0, 10)
                  : item.completedAt
                    ? String(item.completedAt).slice(0, 10)
                    : ''
              }
              onChange={(e) =>
                onUpdateItem(item.id, {
                  completedDate: e.target.value || null,
                  completedAt: e.target.value || null,
                })
              }
              className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
            />
          </label>

          {workDomain === 'cinema' ? (
            episodic ? (
              <>
                <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3 py-2">
                  <span className="text-xs font-medium text-ink">Temporadas</span>
                  <NativeStepper
                    label="Total de Temporadas"
                    value={Number(item.totalSeasons || 1)}
                    min={1}
                    max={150}
                    step={1}
                    onChange={(nextTotal) =>
                      onUpdateItem(item.id, { totalSeasons: nextTotal })
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3 py-2">
                  <span className="text-xs font-medium text-ink">Total de Episódios</span>
                  <NativeStepper
                    label="Total de Episódios"
                    value={Number(item.totalEpisodes || 0)}
                    min={0}
                    max={5000}
                    step={1}
                    largeStep={5}
                    formatValue={(v) => (v > 0 ? String(v) : '—')}
                    onChange={(nextVal) =>
                      onUpdateItem(item.id, {
                        totalEpisodes: nextVal > 0 ? nextVal : null,
                      })
                    }
                  />
                </div>

                <label className="block sm:col-span-2">
                  <span className="mb-1 block text-[11px] font-medium text-muted">
                    Arco / Temporada atual (opcional)
                  </span>
                  <input
                    type="text"
                    maxLength={80}
                    value={item.currentArc || ''}
                    onChange={(e) =>
                      onUpdateItem(item.id, { currentArc: e.target.value })
                    }
                    placeholder="Ex.: Arco de Shibuya, Temporada de Inverno..."
                    data-testid="edit-current-arc-input"
                    className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                  />
                </label>

                {String(item.workType || '').toLowerCase() === 'anime' && (
                  <>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Estado de acompanhamento
                      </span>
                      <select
                        value={item.animeWatchMode || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { animeWatchMode: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        {ANIME_WATCH_MODE_OPTIONS.map((opt) => (
                          <option key={opt.id || 'none'} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3 py-2">
                      <span className="text-xs font-medium text-ink">Fillers pulados</span>
                      <NativeStepper
                        label="Fillers pulados"
                        value={Number(item.skippedFillersCount || 0)}
                        min={0}
                        max={2000}
                        step={1}
                        largeStep={5}
                        onChange={(nextVal) =>
                          onUpdateItem(item.id, { skippedFillersCount: nextVal })
                        }
                      />
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3 py-2">
                  <span className="text-xs font-medium text-ink">
                    Duração do Filme (min)
                  </span>
                  <NativeStepper
                    label="Duração do Filme em minutos"
                    value={Number(item.runtimeMinutes || 0)}
                    min={0}
                    max={1200}
                    step={5}
                    formatValue={(v) => (v > 0 ? `${v} min` : '—')}
                    onChange={(nextVal) =>
                      onUpdateItem(item.id, {
                        runtimeMinutes: nextVal > 0 ? nextVal : null,
                      })
                    }
                  />
                </div>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-muted">
                    Onde / Como assistiu
                  </span>
                  <select
                    value={item.watchVenue || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      const found = MOVIE_WATCH_VENUE_OPTIONS.find((o) => o.id === val);
                      onUpdateItem(item.id, {
                        watchVenue: val,
                        ...(found ? { medium: found.label } : {}),
                      });
                    }}
                    className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="">Não informado</option>
                    {MOVIE_WATCH_VENUE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )
          ) : workDomain === 'reading' ? (
            <>
              <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3 py-2">
                <span className="text-xs font-medium text-ink">Páginas Lidas</span>
                <NativeStepper
                  label="Páginas Lidas"
                  value={Number(item.pagesRead ?? 0)}
                  min={0}
                  max={20000}
                  step={1}
                  largeStep={10}
                  onChange={(nextVal) =>
                    onUpdateItem(item.id, { pagesRead: nextVal })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3 py-2">
                <span className="text-xs font-medium text-ink">Total de Páginas</span>
                <NativeStepper
                  label="Total de Páginas"
                  value={Number(item.totalPages || 0)}
                  min={0}
                  max={20000}
                  step={1}
                  largeStep={10}
                  formatValue={(v) => (v > 0 ? String(v) : '—')}
                  onChange={(nextVal) =>
                    onUpdateItem(item.id, {
                      totalPages: nextVal > 0 ? nextVal : null,
                    })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3 py-2">
                <span className="text-xs font-medium text-ink">Capítulos Lidos</span>
                <NativeStepper
                  label="Capítulos Lidos"
                  value={Number(item.chaptersRead ?? 0)}
                  min={0}
                  max={5000}
                  step={1}
                  onChange={(nextVal) =>
                    onUpdateItem(item.id, { chaptersRead: nextVal })
                  }
                />
              </div>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Formato
                </span>
                <select
                  value={item.bookFormat || BOOK_FORMATS[0]}
                  onChange={(e) =>
                    onUpdateItem(item.id, { bookFormat: e.target.value })
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  {Array.from(
                    new Set([...READING_AKASHIC_BOOK_FORMATS, ...BOOK_FORMATS])
                  ).map((fmt) => (
                    <option key={fmt} value={fmt}>
                      {fmt}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : workDomain === 'games' ? (
            <>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Plataforma Jogada
                </span>
                <select
                  value={item.gamePlatform || item.platform || ''}
                  onChange={(e) =>
                    onUpdateItem(item.id, {
                      platform: e.target.value,
                      gamePlatform: e.target.value,
                    })
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option value="">{GAME_PLATFORM_UNSET_LABEL}</option>
                  {Array.from(
                    new Set([
                      ...(Array.isArray(item.platforms) ? item.platforms : []),
                      ...(Array.isArray(item.originalPlatforms)
                        ? item.originalPlatforms
                        : []),
                      ...EXTENDED_GAME_PLATFORMS,
                    ])
                  ).map((p) => (
                    <option key={p} value={p}>
                      {p}
                      {Array.isArray(item.originalPlatforms) &&
                      item.originalPlatforms.includes(p)
                        ? ' (Original)'
                        : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Tipo de Edição
                </span>
                <select
                  value={normalizeGameEditionType(item.editionType)}
                  onChange={(e) =>
                    onUpdateItem(item.id, { editionType: e.target.value })
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  {Array.from(new Set([...GAME_EDITION_TYPES, 'GOTY'])).map((ed) => (
                    <option key={ed} value={ed}>
                      {ed}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Loja / Origem
                </span>
                <select
                  value={item.gameStore || ''}
                  onChange={(e) =>
                    onUpdateItem(item.id, { gameStore: e.target.value })
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option value="">Não informada</option>
                  {GAME_STORE_ORIGINS.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Objetivo Atual
                </span>
                <select
                  value={item.gameGoal || ''}
                  onChange={(e) =>
                    onUpdateItem(item.id, { gameGoal: e.target.value })
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option value="">Não definido</option>
                  {GAME_GOAL_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Tipo de Conclusão
                </span>
                <select
                  value={item.completionType || GAME_COMPLETION_TYPES[0]}
                  onChange={(e) =>
                    onUpdateItem(item.id, { completionType: e.target.value })
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  {GAME_COMPLETION_TYPES.map((ct) => (
                    <option key={ct} value={ct}>
                      {ct}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Formato do Lançamento
                </span>
                <select
                  value={item.releaseFormat || MUSIC_RELEASE_FORMATS[0]}
                  onChange={(e) =>
                    onUpdateItem(item.id, { releaseFormat: e.target.value })
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  {MUSIC_RELEASE_FORMATS.map((rf) => (
                    <option key={rf} value={rf}>
                      {rf}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-app px-3 py-2">
                <span className="text-xs font-medium text-ink">Audições</span>
                <NativeStepper
                  label="Audições"
                  value={Number(item.listenCount ?? 0)}
                  min={0}
                  max={9999}
                  step={1}
                  largeStep={5}
                  onChange={(nextVal) =>
                    onUpdateItem(item.id, { listenCount: nextVal })
                  }
                />
              </div>

              <label className="block sm:col-span-2">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Faixa Favorita
                </span>
                <input
                  type="text"
                  value={item.favoriteTrack || ''}
                  onChange={(e) =>
                    onUpdateItem(item.id, { favoriteTrack: e.target.value })
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>
            </>
          )}
        </div>

        {/* Seção recolhida "Mais detalhes" para campos avançados */}
        <section className="rounded-[12px] border border-line bg-app p-3.5">
          <button
            type="button"
            aria-expanded={editMoreDetailsOpen}
            onClick={() => {
              hapticTap();
              setEditMoreDetailsOpen((v) => !v);
            }}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left text-xs font-semibold text-ink"
          >
            <span>Mais detalhes</span>
            {editMoreDetailsOpen ? (
              <ChevronUp className="h-4 w-4 text-muted" strokeWidth={1.5} />
            ) : (
              <ChevronDown className="h-4 w-4 text-muted" strokeWidth={1.5} />
            )}
          </button>

          {editMoreDetailsOpen && (
            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Título Original
                </span>
                <input
                  type="text"
                  value={item.originalTitle || ''}
                  onChange={(e) =>
                    onUpdateItem(item.id, { originalTitle: e.target.value })
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  {workDomain === 'cinema'
                    ? 'Estúdio / Rede'
                    : 'Selo / Editora / Publicadora'}
                </span>
                <input
                  type="text"
                  value={item.studio || ''}
                  onChange={(e) => onUpdateItem(item.id, { studio: e.target.value })}
                  placeholder={
                    workDomain === 'cinema' ? 'Ex: Studio Ghibli, HBO' : 'Opcional'
                  }
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  Franquia / Universo
                </span>
                <input
                  type="text"
                  value={item.franchiseName || item.seriesName || ''}
                  onChange={(e) =>
                    onUpdateItem(item.id, {
                      franchiseName: e.target.value,
                      seriesName: e.target.value,
                    })
                  }
                  placeholder="Ex: Duna, Zelda..."
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                />
              </label>

              {workDomain === 'reading' && (
                <>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      ISBN / DOI
                    </span>
                    <input
                      type="text"
                      value={item.isbnOrDoi || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, { isbnOrDoi: e.target.value })
                      }
                      placeholder="ISBN-13 ou DOI"
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Volume na Saga
                    </span>
                    <input
                      type="text"
                      value={item.seriesVolume || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, { seriesVolume: e.target.value })
                      }
                      placeholder="Ex.: 1 ou Livro I"
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Link da obra (Amazon, Wattpad, site do autor)
                    </span>
                    <input
                      type="url"
                      value={item.workUrl || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, { workUrl: e.target.value })
                      }
                      placeholder="https://..."
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Citação marcante
                    </span>
                    <input
                      type="text"
                      value={item.favoriteScene || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, { favoriteScene: e.target.value })
                      }
                      placeholder="Trecho ou passagem inesquecível..."
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                </>
              )}

              <div className="space-y-2 rounded-[12px] border border-line bg-card p-3 sm:col-span-2">
                <span className="block text-[11px] font-medium text-muted">
                  Enviar nova capa local (comprimida até 300 KB no IndexedDB)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[12px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent">
                    <span>{coverUploadBusy ? 'Comprimindo...' : 'Escolher imagem'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setCoverUploadBusy(true);
                        setCoverUploadError('');
                        try {
                          const res = await compressManualCoverImage(file);
                          if (!res.ok || !res.dataUrl) {
                            setCoverUploadError(
                              res.error || 'Falha ao comprimir imagem.'
                            );
                            return;
                          }
                          onUpdateItem(item.id, {
                            coverUrl: res.dataUrl,
                            manualCoverDataUrl: res.dataUrl,
                          });
                          hapticSuccess();
                          showToast?.({
                            message: 'Capa local atualizada.',
                            type: 'success',
                          });
                        } finally {
                          setCoverUploadBusy(false);
                        }
                      }}
                    />
                  </label>
                  {item.manualCoverDataUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateItem(item.id, {
                          manualCoverDataUrl: '',
                          coverUrl:
                            item.coverUrl === item.manualCoverDataUrl
                              ? ''
                              : item.coverUrl,
                        })
                      }
                      className="min-h-[44px] rounded-[12px] border border-line bg-app px-3 text-xs text-muted hover:text-ink"
                    >
                      Remover capa enviada
                    </button>
                  )}
                </div>
                {coverUploadError && (
                  <p className="text-[11px] text-muted">{coverUploadError}</p>
                )}
              </div>

              {workDomain === 'games' && (
                <>
                  <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-card px-3 py-2">
                    <span className="text-xs font-medium text-ink">Horas Jogadas</span>
                    <NativeStepper
                      label="Horas Jogadas"
                      value={Number(item.hoursPlayed ?? 0)}
                      min={0}
                      max={9999}
                      step={0.5}
                      largeStep={2}
                      formatValue={(v) => `${v}h`}
                      onChange={(nextVal) =>
                        onUpdateItem(item.id, { hoursPlayed: nextVal })
                      }
                    />
                  </div>

                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Origem / Loja (ex.: Local / Offline)
                    </span>
                    <select
                      value={item.storeOrLauncher || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, { storeOrLauncher: e.target.value })
                      }
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="">A definir</option>
                      {GAME_STORES_LAUNCHERS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block sm:col-span-2">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Build / Personagem / Time
                    </span>
                    <input
                      type="text"
                      value={item.buildOrCharacter || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, { buildOrCharacter: e.target.value })
                      }
                      placeholder="Build, campeão ou time"
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>

                  <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-card px-3 py-2">
                    <span className="text-xs font-medium text-ink">
                      Campanha manual (h)
                    </span>
                    <NativeStepper
                      label="Tempo médio de campanha manual"
                      value={Number(item.manualCampaignHours ?? 0)}
                      min={0}
                      max={2000}
                      step={0.5}
                      formatValue={(v) => (v > 0 ? `${v}h` : '—')}
                      onChange={(nextVal) =>
                        onUpdateItem(item.id, {
                          manualCampaignHours: nextVal > 0 ? nextVal : null,
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-card px-3 py-2">
                    <span className="text-xs font-medium text-ink">Tempo 100% (h)</span>
                    <NativeStepper
                      label="Tempo 100% em horas"
                      value={Number(item.completion100Hours ?? 0)}
                      min={0}
                      max={2000}
                      step={0.5}
                      formatValue={(v) => (v > 0 ? `${v}h` : '—')}
                      onChange={(nextVal) =>
                        onUpdateItem(item.id, {
                          completion100Hours: nextVal > 0 ? nextVal : null,
                          completion100Source: nextVal > 0 ? 'manual' : null,
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-card px-3 py-2">
                    <span className="text-xs font-medium text-ink">
                      Troféus obtidos
                    </span>
                    <NativeStepper
                      label="Troféus e conquistas obtidos"
                      value={Number(item.achievements?.unlocked ?? 0)}
                      min={0}
                      max={9999}
                      step={1}
                      onChange={(nextUnlocked) =>
                        onUpdateItem(item.id, {
                          achievements: normalizeAchievementsModel({
                            source: 'manual',
                            unlocked: nextUnlocked,
                            total: item.achievements?.total ?? null,
                            updated_at: new Date().toISOString(),
                          }),
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-card px-3 py-2">
                    <span className="text-xs font-medium text-ink">
                      Total de Troféus
                    </span>
                    <NativeStepper
                      label="Total de troféus e conquistas"
                      value={Number(item.achievements?.total ?? 0)}
                      min={0}
                      max={9999}
                      step={1}
                      formatValue={(v) => (v > 0 ? String(v) : '—')}
                      onChange={(nextTotal) =>
                        onUpdateItem(item.id, {
                          achievements: normalizeAchievementsModel({
                            source: 'manual',
                            unlocked: item.achievements?.unlocked ?? 0,
                            total: nextTotal > 0 ? nextTotal : null,
                            updated_at: new Date().toISOString(),
                          }),
                        })
                      }
                    />
                  </div>

                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      AppID Steam (opcional · conquistas)
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={item.ids?.steam ?? ''}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '');
                        const nextIds = { ...(item.ids || {}) };
                        if (digits) nextIds.steam = Number(digits);
                        else delete nextIds.steam;
                        setSteamAppIdDraft?.(digits);
                        onUpdateItem(item.id, { ids: nextIds });
                      }}
                      placeholder="Ex.: 620"
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Game ID RetroAchievements (emulador)
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={item.ids?.retroachievements ?? ''}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '');
                        const nextIds = { ...(item.ids || {}) };
                        if (digits) nextIds.retroachievements = Number(digits);
                        else delete nextIds.retroachievements;
                        setRaGameIdDraft?.(digits);
                        onUpdateItem(item.id, { ids: nextIds });
                      }}
                      placeholder="Ex.: 14402"
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                    />
                  </label>

                  <label className="block sm:col-span-2">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Justificativa da Nota 11 (Obra-Prima · opcional)
                    </span>
                    <input
                      type="text"
                      value={item.masterpieceJustification || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, {
                          masterpieceJustification: e.target.value,
                        })
                      }
                      placeholder="Por que este jogo é um marco excepcional da sua vida..."
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                </>
              )}

              {workDomain === 'music' && (
                <>
                  <div className="space-y-2 sm:col-span-2">
                    <span className="block text-[11px] font-medium text-muted">
                      Subgêneros (editáveis)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(Array.isArray(item.subgenres) && item.subgenres.length > 0
                        ? item.subgenres
                        : item.subgenre
                          ? String(item.subgenre)
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean)
                          : []
                      ).map((sg) => (
                        <button
                          key={sg}
                          type="button"
                          onClick={() => {
                            const cur =
                              Array.isArray(item.subgenres) &&
                              item.subgenres.length > 0
                                ? item.subgenres
                                : String(item.subgenre || '')
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean);
                            const next = updateEditableSubgenres(cur, {
                              remove: sg,
                            });
                            onUpdateItem(item.id, {
                              subgenres: next,
                              subgenre: next.join(', '),
                            });
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-card px-2.5 text-xs text-ink hover:border-accent"
                        >
                          <span>{sg}</span>
                          <X className="h-3 w-3 text-subtle" strokeWidth={1.5} />
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={subgenreInput}
                        onChange={(e) => setSubgenreInput(e.target.value)}
                        placeholder="Adicionar subgênero (ex: Shoegaze, Post-Punk)..."
                        className="min-h-[44px] flex-1 rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!subgenreInput.trim()) return;
                          const cur =
                            Array.isArray(item.subgenres) &&
                            item.subgenres.length > 0
                              ? item.subgenres
                              : String(item.subgenre || '')
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                          const next = updateEditableSubgenres(cur, {
                            add: subgenreInput,
                          });
                          onUpdateItem(item.id, {
                            subgenres: next,
                            subgenre: next.join(', '),
                          });
                          setSubgenreInput('');
                        }}
                        className="min-h-[44px] rounded-[12px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent"
                      >
                        Adicionar
                      </button>
                    </div>
                  </div>

                  <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[12px] border border-line bg-card px-3 text-xs text-ink sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={Boolean(item.excludeFromDiscography)}
                      onChange={(e) =>
                        onUpdateItem(item.id, {
                          excludeFromDiscography: Boolean(e.target.checked),
                        })
                      }
                      className="h-4 w-4 accent-accent"
                    />
                    <span>Não conta na completude da discografia</span>
                  </label>

                  <label className="block sm:col-span-2">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Álbum vinculado
                    </span>
                    <input
                      type="text"
                      value={item.albumName || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, { albumName: e.target.value })
                      }
                      placeholder="Nome do álbum original"
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                </>
              )}

              {(workDomain === 'cinema' ||
                workDomain === 'reading' ||
                workDomain === 'games') && (
                <div className="grid grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Franquia / Série
                    </span>
                    <input
                      type="text"
                      value={item.franchiseName || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, { franchiseName: e.target.value })
                      }
                      placeholder="Ex.: Duna, Zelda, Senhor dos Anéis..."
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Escopo na Franquia
                    </span>
                    <select
                      value={item.franchiseTier || 'mainline'}
                      onChange={(e) =>
                        onUpdateItem(item.id, { franchiseTier: e.target.value })
                      }
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    >
                      {ALL_FRANCHISE_TIER_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {/* Universo Transmídia (Akashic II — Fase 7) */}
              <div
                data-testid="edit-transmedia-universe-block"
                className="space-y-2.5 rounded-[12px] border border-line bg-app p-3 sm:col-span-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Universo Transmídia (Ecos em Outros Mundos)
                  </span>
                  {(item.universeName || item.universeId) && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateItem(item.id, {
                          universeId: '',
                          universeName: '',
                          universeOrder: null,
                          universeCanonType: '',
                        })
                      }
                      className="min-h-[44px] rounded-[8px] px-2 text-[11px] font-medium text-subtle hover:text-ink"
                    >
                      Remover vínculo
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="block sm:col-span-2">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Nome do Universo
                    </span>
                    <input
                      type="text"
                      value={item.universeName || ''}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        onUpdateItem(item.id, {
                          universeName: nextName,
                          universeId: nextName.trim() ? slugifyUniverseId(nextName) : '',
                        });
                      }}
                      placeholder="Ex.: Cosmere, Duna, Terra-Média, Star Wars..."
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>

                  {(() => {
                    const seen = new Map();
                    for (const cand of Array.isArray(allItems) ? allItems : []) {
                      const uName = String(cand?.universeName || '').trim();
                      if (!uName) continue;
                      const uId = String(cand.universeId || slugifyUniverseId(uName)).trim();
                      if (uId && !seen.has(uId)) seen.set(uId, { id: uId, name: uName });
                    }
                    const existingList = Array.from(seen.values()).slice(0, 6);
                    if (existingList.length === 0) return null;
                    return (
                      <div className="flex flex-wrap gap-1.5 sm:col-span-2">
                        {existingList.map((u) => {
                          const active = String(item.universeId || '') === u.id;
                          return (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => {
                                hapticTap();
                                onUpdateItem(item.id, {
                                  universeId: u.id,
                                  universeName: u.name,
                                });
                              }}
                              className={`min-h-[44px] rounded-[8px] border px-2.5 text-xs font-medium ${
                                active
                                  ? 'border-accent bg-accent/15 text-accent'
                                  : 'border-line bg-card text-muted hover:text-ink'
                              }`}
                            >
                              {u.name}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()}

                  <div className="flex items-center justify-between gap-2 rounded-[12px] border border-line bg-card px-3 py-1.5">
                    <span className="text-[11px] font-medium text-muted">Ordem cronológica</span>
                    <NativeStepper
                      label="Ordem cronológica no universo"
                      value={normalizeUniverseOrder(item.universeOrder) || 0}
                      min={0}
                      max={999}
                      step={1}
                      largeStep={5}
                      formatValue={(v) => (v > 0 ? `#${v}` : '—')}
                      onChange={(val) =>
                        onUpdateItem(item.id, {
                          universeOrder: val > 0 ? val : null,
                        })
                      }
                    />
                  </div>

                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Tipo no cânone
                    </span>
                    <select
                      value={normalizeUniverseCanonType(item.universeCanonType)}
                      onChange={(e) =>
                        onUpdateItem(item.id, {
                          universeCanonType: normalizeUniverseCanonType(e.target.value),
                        })
                      }
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    >
                      {UNIVERSE_CANON_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.id || 'none'} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {workDomain === 'reading' && (
                <label className="block sm:col-span-2">
                  <span className="mb-1 block text-[11px] font-medium text-muted">
                    Edição de outra obra (editionOf)
                  </span>
                  <select
                    value={getEditionBaseWorkId(item)}
                    onChange={(e) => {
                      const patch = buildEditionLinkPatch(
                        item,
                        e.target.value,
                        allItems
                      );
                      if (patch) onUpdateItem(item.id, patch);
                    }}
                    className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="">Obra base (não é edição de outra obra)</option>
                    {allItems
                      .filter(
                        (cand) =>
                          cand &&
                          cand.inBacklog !== false &&
                          cand.id !== item.id &&
                          inferDomainFromWork(cand) === 'reading' &&
                          getEditionBaseWorkId(cand) !== String(item.id)
                      )
                      .map((cand) => (
                        <option key={cand.id} value={cand.id}>
                          {cand.title}
                          {cand.releaseYear ? ` (${cand.releaseYear})` : ''}
                        </option>
                      ))}
                  </select>
                  <span className="mt-1 block text-[11px] text-subtle">
                    Conta nas estatísticas do autor e nunca altera o progresso da obra
                    base.
                  </span>
                </label>
              )}

              {/* Akashic I — Formato & Versão por Domínio (recolhido em Mais detalhes) */}
              <div
                data-testid="edit-format-version-block"
                className="space-y-3 rounded-[12px] border border-line bg-app p-3 sm:col-span-2"
              >
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Formato &amp; Versão (opcional)
                </p>

                {workDomain === 'cinema' && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Versão
                      </span>
                      <select
                        value={item.versionType || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { versionType: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Não informada</option>
                        {CINEMA_VERSION_TYPES.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Meio
                      </span>
                      <select
                        value={item.medium || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { medium: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Não informado</option>
                        {CINEMA_MEDIUMS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Áudio
                      </span>
                      <select
                        value={item.audioMode || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { audioMode: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Não informado</option>
                        {CINEMA_AUDIO_MODES.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                {workDomain === 'music' && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Edição Musical
                      </span>
                      <select
                        value={item.editionType || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { editionType: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Não informada</option>
                        {MUSIC_EDITION_TYPES.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Formato Físico / Digital
                      </span>
                      <select
                        value={item.physicalFormat || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { physicalFormat: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Não informado</option>
                        {MUSIC_PHYSICAL_FORMATS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                {workDomain === 'games' && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Edição do Jogo
                      </span>
                      <select
                        value={
                          normalizeGameEditionType(item.editionType) === 'Jogo'
                            ? 'Original'
                            : normalizeGameEditionType(item.editionType)
                        }
                        onChange={(e) =>
                          onUpdateItem(item.id, {
                            editionType:
                              e.target.value === 'Original' ? 'Jogo' : e.target.value,
                          })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        {GAMES_AKASHIC_EDITION_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Região
                      </span>
                      <select
                        value={item.region || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { region: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Não informada</option>
                        {GAMES_REGIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Como joguei
                      </span>
                      <select
                        value={item.playMethod || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { playMethod: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Não informado</option>
                        {GAMES_PLAY_METHODS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block sm:col-span-3">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Relacionar Original e Remake/Remaster (editionOf)
                      </span>
                      <select
                        value={getEditionBaseWorkId(item)}
                        onChange={(e) =>
                          onUpdateItem(item.id, {
                            editionOf: e.target.value ? String(e.target.value) : null,
                          })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Nenhum vínculo</option>
                        {allItems
                          .filter(
                            (cand) =>
                              cand &&
                              cand.inBacklog !== false &&
                              cand.id !== item.id &&
                              inferDomainFromWork(cand) === 'games' &&
                              getEditionBaseWorkId(cand) !== String(item.id)
                          )
                          .map((cand) => (
                            <option key={cand.id} value={cand.id}>
                              {cand.title}
                              {cand.releaseYear ? ` (${cand.releaseYear})` : ''}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                )}

                {workDomain === 'reading' && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Encadernação
                      </span>
                      <select
                        value={item.binding || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { binding: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Não informada</option>
                        {READING_BINDINGS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted">
                        Formato de Leitura
                      </span>
                      <select
                        value={item.bookFormat || ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, { bookFormat: e.target.value })
                        }
                        className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">Não informado</option>
                        {Array.from(
                          new Set([...READING_AKASHIC_BOOK_FORMATS, ...BOOK_FORMATS])
                        ).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>

              {/* Akashic I — Mídia Física & Posse (recolhido em Mais detalhes) */}
              <div
                data-testid="edit-physical-ownership-block"
                className="space-y-3 rounded-[12px] border border-line bg-app p-3 sm:col-span-2"
              >
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Mídia Física &amp; Posse (opcional)
                </p>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Posse
                    </span>
                    <select
                      value={normalizeOwnershipStatus(item.ownershipStatus)}
                      onChange={(e) => {
                        const nextStatus = normalizeOwnershipStatus(e.target.value);
                        const patch = { ownershipStatus: nextStatus };
                        if (nextStatus === 'lent' && !item.lentDate) {
                          patch.lentDate = getTodayLocalISO();
                        }
                        onUpdateItem(item.id, patch);
                      }}
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    >
                      {OWNERSHIP_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Estado de conservação
                    </span>
                    <select
                      value={normalizeOwnershipCondition(item.condition)}
                      onChange={(e) =>
                        onUpdateItem(item.id, { condition: e.target.value })
                      }
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
                    >
                      {OWNERSHIP_CONDITION_OPTIONS.map((opt) => (
                        <option key={opt.id || 'none'} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Local ou quem pegou emprestado
                    </span>
                    <input
                      type="text"
                      value={item.locationOrBorrower || ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, {
                          locationOrBorrower: e.target.value.slice(0, 140),
                        })
                      }
                      placeholder="Ex.: Estante, Cartão SD Xteink, Emprestado para João"
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-muted">
                      Data do empréstimo (se emprestado)
                    </span>
                    <input
                      type="date"
                      value={item.lentDate ? String(item.lentDate).slice(0, 10) : ''}
                      onChange={(e) =>
                        onUpdateItem(item.id, { lentDate: e.target.value || null })
                      }
                      className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  URL da Capa
                </span>
                <input
                  type="url"
                  value={item.coverUrl || ''}
                  onChange={(e) => onUpdateItem(item.id, { coverUrl: e.target.value })}
                  placeholder="https://..."
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted">
                  URL do Banner Widescreen (16:9)
                </span>
                <input
                  type="url"
                  value={item.backdropUrl || ''}
                  onChange={(e) =>
                    onUpdateItem(item.id, { backdropUrl: e.target.value })
                  }
                  placeholder="https://..."
                  className="min-h-[44px] w-full rounded-[12px] border border-line bg-card px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                />
              </label>
            </div>
          )}
        </section>

        {workDomain === 'cinema' && (
          <SmartCatalogButton
            item={item}
            geminiKey={geminiKey}
            onApplyFields={(updates) => onUpdateItem(item.id, updates)}
            onOpenGeminiSettings={() => {
              onClose?.();
              onClosePage?.();
              onOpenGeminiSettings?.();
            }}
          />
        )}

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">
            Sinopse (sem spoilers)
          </span>
          <textarea
            rows={4}
            value={item.synopsis || item.overview || ''}
            onChange={(e) =>
              onUpdateItem(item.id, {
                synopsis: e.target.value,
                overview: e.target.value,
              })
            }
            placeholder="Premissa sem spoilers da obra..."
            className="w-full resize-none rounded-[12px] border border-line bg-app px-3 py-2.5 text-xs leading-relaxed text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
          />
        </label>

        <TechnicalAtmosphereSection
          item={item}
          onChange={(updates) => onUpdateItem(item.id, updates)}
        />

        {/* Coleções Personalizadas */}
        <section
          ref={collectionsSectionRef}
          data-section-anchor="edit-collections"
          aria-label="Coleções personalizadas"
          className="space-y-2.5 rounded-[12px] border border-line bg-app p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
              <FolderOpen className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
              <span>Coleções &amp; Mostras</span>
            </span>
            <span className="text-[10px] tabular-nums text-subtle">
              {Array.isArray(item.collectionIds) ? item.collectionIds.length : 0}{' '}
              selecionada(s)
            </span>
          </div>

          {collections.length > 0 && (
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {collections.map((col) => {
                const checked =
                  Array.isArray(item.collectionIds) &&
                  item.collectionIds.map(String).includes(String(col.id));
                return (
                  <label
                    key={col.id}
                    className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[12px] border px-3 py-2 text-xs font-medium transition-colors ${
                      checked
                        ? 'border-accent bg-accent/10 text-ink'
                        : 'border-line bg-card text-muted hover:text-ink'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        hapticTap();
                        onToggleCollection?.(item.id, col.id);
                      }}
                      className="h-4 w-4 accent-[var(--accent-color)]"
                    />
                    <span className="truncate">{col.name}</span>
                  </label>
                );
              })}
            </div>
          )}

          {onCreateCollection && (
            <CollectionCreatorBar
              collections={collections}
              onCreateCollection={onCreateCollection}
              onCreated={(created) => {
                if (
                  created?.id &&
                  !(item.collectionIds || [])
                    .map(String)
                    .includes(String(created.id))
                ) {
                  onToggleCollection?.(item.id, created.id);
                }
              }}
            />
          )}
        </section>

        {/* Tags Livres & Empréstimo de Mídia Física */}
        <section className="space-y-3 rounded-[12px] border border-line bg-app p-3.5">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
              <Tag className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
              <span>Tags livres</span>
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && tagInput.trim()) {
                    e.preventDefault();
                    const nextTags = normalizeTagsList([...tags, tagInput.trim()]);
                    onUpdateItem(item.id, { tags: nextTags });
                    setTagInput('');
                  }
                }}
                placeholder="Ex: imax, anos-80, ghibli..."
                aria-label="Adicionar tag livre"
                className="min-h-[44px] min-w-0 flex-1 rounded-[12px] border border-line bg-card px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!tagInput.trim()) return;
                  const nextTags = normalizeTagsList([...tags, tagInput.trim()]);
                  onUpdateItem(item.id, { tags: nextTags });
                  setTagInput('');
                }}
                className="min-h-[44px] rounded-[12px] border border-line bg-card px-3.5 text-xs font-medium text-ink hover:border-accent"
              >
                + Tag
              </button>
            </div>

            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {tags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() =>
                      onUpdateItem(item.id, {
                        tags: tags.filter((x) => x !== t),
                      })
                    }
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-medium text-ink"
                  >
                    <span>#{t}</span>
                    <X className="h-3 w-3 text-subtle" strokeWidth={1.5} />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-line pt-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
              <UserCheck className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
              <span>{workVocab.loanLabel}</span>
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={item.loanedTo || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateItem(item.id, {
                    loanedTo: val,
                    loanedAt: val.trim() ? item.loanedAt || getTodayLocalISO() : null,
                  });
                }}
                placeholder="Emprestado para quem?"
                aria-label="Nome de quem pegou a mídia emprestada"
                className="min-h-[44px] rounded-[12px] border border-line bg-card px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
              />
              <input
                type="date"
                value={item.loanedAt ? String(item.loanedAt).slice(0, 10) : ''}
                onChange={(e) =>
                  onUpdateItem(item.id, { loanedAt: e.target.value || null })
                }
                aria-label="Data do empréstimo"
                className="min-h-[44px] rounded-[12px] border border-line bg-card px-3 text-xs text-ink focus:border-accent focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* Exportar e Excluir com Desfazer */}
        <div className="grid grid-cols-1 gap-2 border-t border-line pt-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => {
              downloadWorkMarkdown(item);
              hapticSuccess();
              showToast?.({
                message: 'Ficha exportada em Markdown (.md).',
                type: 'success',
              });
            }}
            className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[12px] border border-line bg-app py-2.5 text-xs font-medium text-ink hover:border-accent"
          >
            <Download className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
            <span>Exportar crítica e ficha (.md)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticWarning();
              onRemoveItem(item.id);
              onClose?.();
              onClosePage?.();
            }}
            className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[12px] border border-rose-500/20 bg-rose-500/10 py-2.5 text-xs font-medium text-rose-400 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{uiDetail.removeLabel}</span>
          </button>
        </div>
      </div>
    </NativeSheet>
  );
}
