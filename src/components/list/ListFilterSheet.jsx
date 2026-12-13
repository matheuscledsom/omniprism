import { getDomainMeta } from '../../config/domainConfig';
import { NativeSheet } from '../native/NativeSheet';

export function ListFilterSheet({
  isOpen,
  onClose,
  selectedDomain,
  filterTabs = [],
  selectedStatus = 'all',
  setSelectedStatus,
  worldFilterGroups = [],
  selectedWorldFilters = {},
  onToggleWorldFilter,
  formatQuickTabs = [],
  selectedWorkType,
  setSelectedWorkType,
  sortOptions = [],
  sortBy,
  setSortBy,
  visibleViewModes = [],
  layoutMode = 'grid',
  setLayoutMode,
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
        {/* Grupos específicos do mundo ativo (Games, Livros, Cinema & Séries, Anime, Música) */}
        {Array.isArray(worldFilterGroups) &&
          worldFilterGroups.map((group) => {
            const activeOptionId = selectedWorldFilters?.[group.id] || '';
            return (
              <div
                key={group.id}
                data-testid={`filter-group-${group.id}`}
              >
                <p className="mb-1.5 text-xs font-medium text-muted">
                  {group.label}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(group.options || []).map((opt) => {
                    const isActive = activeOptionId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={isActive}
                        data-testid={`filter-option-${opt.id}`}
                        onClick={() => onToggleWorldFilter?.(group.id, opt.id)}
                        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3 text-xs font-medium tabular-nums transition-colors ${
                          isActive
                            ? 'border-accent bg-accent text-accent-ink'
                            : 'border-line bg-app text-muted hover:text-ink'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {typeof opt.count === 'number' && opt.count > 0 && (
                          <span
                            className={`text-[10px] tabular-nums ${
                              isActive ? 'opacity-90' : 'text-subtle'
                            }`}
                          >
                            {opt.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

        {/* Status sincronizado com a barra principal da Estante */}
        {Array.isArray(filterTabs) &&
          filterTabs.length > 0 &&
          typeof setSelectedStatus === 'function' && (
            <div data-testid="filter-group-status">
              <p className="mb-1.5 text-xs font-medium text-muted">Status</p>
              <div className="flex flex-wrap gap-1.5">
                {filterTabs.map((tab) => {
                  const isActive = selectedStatus === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setSelectedStatus(tab.id)}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3 text-xs font-medium tabular-nums transition-colors ${
                        isActive
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line bg-app text-muted hover:text-ink'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`text-[10px] tabular-nums ${
                          isActive ? 'opacity-90' : 'text-subtle'
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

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
                aria-pressed={selectedWorkType === opt.id}
                onClick={() => setSelectedWorkType(opt.id)}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                  selectedWorkType === opt.id
                    ? 'border-accent bg-accent text-accent-ink'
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
                aria-pressed={sortBy === opt.id}
                onClick={() => setSortBy(opt.id)}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                  sortBy === opt.id
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {Array.isArray(visibleViewModes) &&
          visibleViewModes.length > 0 &&
          typeof setLayoutMode === 'function' && (
            <div data-testid="filter-group-view-mode">
              <p className="mb-1.5 text-xs font-medium text-muted">
                Visualização
              </p>
              <div className="flex flex-wrap gap-1.5">
                {visibleViewModes.map((mode) => {
                  const Icon = mode.icon;
                  const isActive = layoutMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setLayoutMode(mode.id)}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                        isActive
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line bg-app text-muted hover:text-ink'
                      }`}
                    >
                      {Icon && <Icon className="h-3.5 w-3.5" strokeWidth={1.6} />}
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

        {collections.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">Coleção</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={selectedCollectionId === 'all'}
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
                  aria-pressed={selectedCollectionId === col.id}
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
                aria-pressed={selectedGenre === 'all'}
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
                  aria-pressed={selectedGenre === g.name}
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
                aria-pressed={selectedFormat === 'all'}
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
                  aria-pressed={selectedFormat === f.name}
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
                aria-pressed={selectedAudioFormat === 'all'}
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
                  aria-pressed={selectedAudioFormat === a.name}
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
                aria-pressed={titleMode === m.id}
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
            className="min-h-[44px] flex-1 rounded-[12px] bg-accent text-xs font-semibold tabular-nums text-accent-ink"
          >
            Aplicar ({filteredCount})
          </button>
        </div>
      </div>
    </NativeSheet>
  );
}
