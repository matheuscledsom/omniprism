import { Search } from 'lucide-react';
import { hapticSuccess } from '../../lib/haptics';
import { looksLikeIsbnInput } from '../../lib/isbn';
import { mergeManualWorkWithApiCandidate } from '../../lib/manualWorkLink';
import { searchCinemaMedia } from '../../services/cinemaApi';
import {
  fetchBookByIsbn,
  searchWorksByDomain,
} from '../../services/multiDomainSearchService';
import { CoverArt } from '../CoverArt';
import { NativeSheet } from '../native/NativeSheet';

export function WorkManualLinkSheet({
  isOpen,
  onClose,
  item,
  workDomain,
  tmdbKey = '',
  linkSearchQuery,
  setLinkSearchQuery,
  linkSearchLoading,
  setLinkSearchLoading,
  linkSearchResults,
  setLinkSearchResults,
  linkSearchError,
  setLinkSearchError,
  onUpdateItem,
  showToast,
  ariaLabel = 'Vincular obra manual a uma fonte',
}) {
  if (!item) return null;

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Vincular a uma fonte"
      ariaLabel={ariaLabel}
    >
      <div className="space-y-4">
        <p className="text-xs text-muted">
          Preserva sua nota, progresso e comentários; permite desfazer.
        </p>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const q = linkSearchQuery.trim();
            if (!q) return;
            setLinkSearchLoading(true);
            setLinkSearchError('');
            try {
              const runner =
                workDomain === 'reading' && looksLikeIsbnInput(q)
                  ? fetchBookByIsbn(q)
                  : workDomain === 'cinema'
                    ? searchCinemaMedia(q, { tmdbApiKey: tmdbKey })
                    : searchWorksByDomain(workDomain, q);
              const out = await runner;
              setLinkSearchResults(
                Array.isArray(out?.results) ? out.results.slice(0, 12) : []
              );
              if (!out?.ok && out?.error) setLinkSearchError(out.error);
            } catch {
              setLinkSearchError('Falha ao consultar as APIs.');
            } finally {
              setLinkSearchLoading(false);
            }
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={linkSearchQuery}
            onChange={(e) => setLinkSearchQuery(e.target.value)}
            placeholder={
              workDomain === 'reading'
                ? 'Título, autor ou ISBN...'
                : 'Título ou criador...'
            }
            aria-label="Buscar obra nas fontes para vincular"
            className="min-h-[44px] flex-1 rounded-[12px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
          />
          <button
            type="submit"
            disabled={linkSearchLoading || !linkSearchQuery.trim()}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[12px] bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
          >
            <Search className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{linkSearchLoading ? 'Buscando...' : 'Buscar'}</span>
          </button>
        </form>

        {linkSearchError && <p className="text-xs text-muted">{linkSearchError}</p>}

        {!linkSearchLoading && linkSearchResults.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted">
            Nenhum resultado encontrado para este termo nas fontes externas.
          </p>
        ) : (
          <div className="divide-y divide-line border-y border-line">
            {linkSearchResults.map((cand) => (
              <div
                key={cand.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <CoverArt
                    item={cand}
                    compact
                    className={`w-10 shrink-0 rounded-[8px] ${
                      workDomain === 'music' ? 'aspect-square' : 'aspect-[2/3]'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="font-editorial truncate text-sm font-semibold text-ink">
                      {cand.title}
                    </p>
                    <p className="truncate text-xs tabular-nums text-muted">
                      {[
                        cand.creator || cand.director || cand.author,
                        cand.releaseYear,
                        cand.sourceBadge,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const merged = mergeManualWorkWithApiCandidate(item, cand);
                    if (!merged) return;
                    onUpdateItem(item.id, merged.updatedWork);
                    hapticSuccess();
                    onClose?.();
                    showToast?.({
                      message: `Obra vinculada a ${cand.sourceBadge || 'fonte externa'}.`,
                      type: 'success',
                      duration: 7000,
                      action: {
                        label: 'Desfazer',
                        onClick: () => onUpdateItem(item.id, merged.undoSnapshot),
                      },
                    });
                  }}
                  className="min-h-[44px] shrink-0 rounded-[10px] border border-accent bg-accent/15 px-3 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
                >
                  Vincular
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </NativeSheet>
  );
}
