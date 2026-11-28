import { Plus } from 'lucide-react';
import { hapticSuccess, hapticTap } from '../../../lib/haptics';
import { computeDerivedAverage, updateEditableSubgenres } from '../../../lib/musicDepth';
import { fetchLastfmSubgenres } from '../../../services/musicDepthService';
import { makeAlbumTrackKey } from '../../../utils/catalogDraftHelpers';
import { playTactileSound } from '../../../utils/soundEffects';

export const WORK_MUSIC_TRACKS_SECTION_ID = 'music-tracks-and-listens';

export function WorkMusicTracksSection({
  item,
  albumTrackRatings = {},
  activeTrackRatingKey,
  setActiveTrackRatingKey,
  subgenresLoading,
  setSubgenresLoading,
  runDomainQuickAction,
  handleTrackRatingSelect,
  onUpdateItem,
  showToast,
}) {
  if (!item) return null;

  return (
    <section
      data-work-section-id={WORK_MUSIC_TRACKS_SECTION_ID}
      aria-label="Tracklist e audições musicais"
      className="space-y-4 border border-line bg-card p-5"
      style={{ borderRadius: 'var(--native-radius-lg)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">
            Faixas &amp; Audições ·{' '}
            <span className="tabular-nums text-accent">
              {Number(item.listenCount || 0)} audições
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            {[
              item.releaseFormat || 'Álbum de Estúdio',
              item.favoriteTrack && `Fav.: ${item.favoriteTrack}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={subgenresLoading}
            onClick={async () => {
              setSubgenresLoading(true);
              try {
                const res = await fetchLastfmSubgenres({
                  artist: item.creator || item.director || '',
                  album: item.workType === 'album' ? item.title : item.albumName || '',
                });
                if (res.notConfigured) {
                  showToast?.({
                    message:
                      'Last.fm não configurado no servidor. Você pode editar subgêneros manualmente em Editar.',
                    type: 'info',
                  });
                } else if (res.ok && res.tags.length > 0) {
                  const merged = updateEditableSubgenres(
                    Array.isArray(item.subgenres) ? item.subgenres : [],
                    { replaceWith: res.tags }
                  );
                  onUpdateItem(item.id, {
                    subgenres: merged,
                    subgenre: merged.join(', '),
                  });
                  hapticSuccess();
                  showToast?.({
                    message: `Subgêneros sugeridos (Last.fm): ${merged.join(', ')}`,
                    type: 'success',
                  });
                } else {
                  showToast?.({
                    message: 'Nenhuma tag acima do limite mínimo encontrada no Last.fm.',
                    type: 'info',
                  });
                }
              } finally {
                setSubgenresLoading(false);
              }
            }}
            data-testid="music-suggest-subgenres-btn"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-app px-3 text-xs font-medium text-ink hover:border-accent disabled:opacity-55"
          >
            <span>
              {subgenresLoading ? 'Buscando...' : 'Sugerir subgêneros (Last.fm)'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => runDomainQuickAction('music_listen')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] bg-accent px-4 py-2 text-xs font-semibold tabular-nums text-accent-ink hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>+1 audição</span>
          </button>
        </div>
      </div>

      {Array.isArray(item.tracks) && item.tracks.length > 0 ? (
        <div className="space-y-1.5 border-t border-line pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-muted">
              Tracklist ({item.tracks.length} faixas — avalie cada faixa de 0 a 10 sem
              alterar sua estrela manual)
            </p>
            {(() => {
              const derived = computeDerivedAverage({
                ratings: Object.values(albumTrackRatings),
                totalItems: item.tracks.length,
                unit: 'track',
              });
              if (derived.average === null) return null;
              return (
                <span
                  data-testid="album-derived-track-average"
                  className="inline-flex flex-wrap items-center gap-1.5 rounded-[8px] border border-line bg-app px-2.5 py-1 text-[11px] font-medium tabular-nums text-ink"
                >
                  <span>Média derivada: {derived.average.toFixed(1)}/10</span>
                  <span className="text-muted">({derived.coverageLabel})</span>
                  {derived.provisional && (
                    <span className="rounded-[6px] border border-line bg-card px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                      provisória
                    </span>
                  )}
                </span>
              );
            })()}
          </div>
          <div className="no-scrollbar max-h-96 divide-y divide-line overflow-y-auto rounded-[12px] border border-line bg-app">
            {item.tracks.map((tr, idx) => {
              const isFav = item.favoriteTrack === tr.title;
              const trackKey = makeAlbumTrackKey(tr, idx);
              const trackScore = albumTrackRatings[trackKey];
              const pickerOpen = activeTrackRatingKey === trackKey;
              return (
                <div
                  key={`${tr.number || idx}-${tr.title}`}
                  className={`px-3 py-2 text-xs transition-colors ${
                    isFav ? 'bg-accent/10' : ''
                  }`}
                >
                  <div className="flex min-h-[44px] items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const prevFav = item.favoriteTrack || '';
                        const nextFav = isFav ? '' : tr.title;
                        onUpdateItem(item.id, { favoriteTrack: nextFav });
                        hapticTap();
                        playTactileSound('page');
                        showToast?.({
                          message: nextFav
                            ? `Faixa favorita: "${nextFav}".`
                            : 'Faixa favorita removida.',
                          type: 'info',
                          duration: 5000,
                          action: {
                            label: 'Desfazer',
                            onClick: () =>
                              onUpdateItem(item.id, { favoriteTrack: prevFav }),
                          },
                        });
                      }}
                      title={
                        isFav
                          ? 'Remover destaque de faixa favorita'
                          : 'Definir como faixa favorita'
                      }
                      className={`min-h-[44px] min-w-0 flex-1 truncate text-left ${
                        isFav ? 'font-semibold text-accent' : 'text-ink hover:text-accent'
                      }`}
                    >
                      <span className="mr-2 tabular-nums text-subtle">
                        {tr.number || idx + 1}.
                      </span>
                      {tr.title}
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {isFav && (
                        <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-ink">
                          Favorita
                        </span>
                      )}
                      <button
                        type="button"
                        aria-expanded={pickerOpen}
                        aria-label={`Avaliar faixa ${tr.title}`}
                        onClick={() => {
                          hapticTap();
                          setActiveTrackRatingKey(pickerOpen ? null : trackKey);
                        }}
                        className={`min-h-[44px] min-w-[44px] rounded-[10px] border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                          typeof trackScore === 'number'
                            ? 'border-accent/50 bg-accent/15 text-accent'
                            : 'border-line bg-card text-muted hover:border-accent hover:text-ink'
                        }`}
                      >
                        {typeof trackScore === 'number' ? `${trackScore}/10` : 'Nota'}
                      </button>
                    </div>
                  </div>

                  {pickerOpen && (
                    <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-line/60 pt-2">
                      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((sc) => (
                        <button
                          key={sc}
                          type="button"
                          onClick={() => {
                            hapticTap();
                            handleTrackRatingSelect(tr, idx, sc);
                            setActiveTrackRatingKey(null);
                          }}
                          className={`min-h-[44px] min-w-[44px] rounded-[10px] border px-2 text-[11px] font-semibold tabular-nums transition-colors ${
                            trackScore === sc
                              ? 'border-accent bg-accent text-accent-ink'
                              : 'border-line bg-card text-ink hover:border-accent'
                          }`}
                        >
                          {sc}
                        </button>
                      ))}
                      {typeof trackScore === 'number' && (
                        <button
                          type="button"
                          onClick={() => {
                            hapticTap();
                            handleTrackRatingSelect(tr, idx, null);
                            setActiveTrackRatingKey(null);
                          }}
                          className="min-h-[44px] rounded-[10px] border border-line bg-card px-2.5 text-[11px] text-muted hover:text-ink"
                        >
                          Limpar
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="border-t border-line pt-3 text-xs text-muted">
          Use Editar Metadados caso queira cadastrar sua faixa favorita ou subgênero
          manualmente.
        </p>
      )}
    </section>
  );
}
