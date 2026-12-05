import { getDomainMeta } from '../../config/domainConfig';
import { NativeSheet } from '../native/NativeSheet';

export function ListFilterSheet({
  isOpen,
  onClose,
  selectedDomain,
  formatQuickTabs = [],
  selectedWorkType,
  setSelectedWorkType,
  sortOptions = [],
  sortBy,
  setSortBy,
  collections = [],
  selectedCollectionId,
  setSelectedCollectionId,
  availableGenres = [],
  selectedGenre,
  setSelectedGenre,
  availableFormats = [],
  selectedFormat,
  setSelectedFormat,
  availableAudioTags = [],
  selectedAudioFormat,
  setSelectedAudioFormat,
  titleModes = [],
  titleMode,
  setTitleMode,
  onlyPhysical = false,
  setOnlyPhysical,
  physicalCount = 0,
  filteredCount = 0,
  onClearAll,
}) {
  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Filtrar"
      cancelLabel="Fechar"
      saveLabel={`Aplicar (${filteredCount})`}
      onSave={onClose}
      ariaLabel="Filtrar e ordenar catálogo"
    >
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">
            Tipo{' '}
            {selectedDomain !== 'all'
              ? `· ${getDomainMeta(selectedDomain).shortLabel}`
              : '· Todos'}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {formatQuickTabs.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedWorkType(opt.id)}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium ${
                  selectedWorkType === opt.id
                    ? 'border-accent bg-accent/15 text-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">Ordenação</p>
          <div className="flex flex-wrap gap-1.5">
            {sortOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortBy(opt.id)}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium ${
                  sortBy === opt.id
                    ? 'border-accent bg-accent/15 text-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {collections.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">Coleção</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedCollectionId('all')}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium ${
                  selectedCollectionId === 'all'
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                Todas
              </button>
              {collections.map((col) => (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => setSelectedCollectionId(col.id)}
                  className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium ${
                    selectedCollectionId === col.id
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line bg-app text-muted hover:text-ink'
                  }`}
                >
                  {col.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {availableGenres.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">Gênero</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedGenre('all')}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium ${
                  selectedGenre === 'all'
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                Todos
              </button>
              {availableGenres.map((g) => (
                <button
                  key={g.name}
                  type="button"
                  onClick={() => setSelectedGenre(g.name)}
                  className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium tabular-nums ${
                    selectedGenre === g.name
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line bg-app text-muted hover:text-ink'
                  }`}
                >
                  {g.name} ({g.count})
                </button>
              ))}
            </div>
          </div>
        )}

        {availableFormats.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">
              Mídia / Exibição
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedFormat('all')}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium ${
                  selectedFormat === 'all'
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                Todas
              </button>
              {availableFormats.map((f) => (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => setSelectedFormat(f.name)}
                  className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium ${
                    selectedFormat === f.name
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line bg-app text-muted hover:text-ink'
                  }`}
                >
                  {f.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {availableAudioTags.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">
              Áudio / Edição
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedAudioFormat('all')}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium ${
                  selectedAudioFormat === 'all'
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                Todos
              </button>
              {availableAudioTags.map((a) => (
                <button
                  key={a.name}
                  type="button"
                  onClick={() => setSelectedAudioFormat(a.name)}
                  className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium ${
                    selectedAudioFormat === a.name
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line bg-app text-muted hover:text-ink'
                  }`}
                >
                  {a.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {typeof setOnlyPhysical === 'function' && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">
              Mídia Física &amp; Posse
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-testid="filter-physical-toggle"
                aria-pressed={Boolean(onlyPhysical)}
                onClick={() => setOnlyPhysical(!onlyPhysical)}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium tabular-nums ${
                  onlyPhysical
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                Físicos ({physicalCount})
              </button>
            </div>
          </div>
        )}

        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">
            Exibição dos Títulos
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {titleModes.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setTitleMode(m.id)}
                className={`min-h-[44px] rounded-[10px] border text-xs font-medium ${
                  titleMode === m.id
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-2 border-t border-line pt-3">
          <button
            type="button"
            onClick={onClearAll}
            className="min-h-[44px] flex-1 rounded-[12px] border border-line bg-app text-xs font-medium text-ink"
          >
            Limpar Tudo
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] flex-1 rounded-[12px] bg-accent text-xs font-semibold text-accent-ink"
          >
            Aplicar ({filteredCount})
          </button>
        </div>
      </div>
    </NativeSheet>
  );
}
