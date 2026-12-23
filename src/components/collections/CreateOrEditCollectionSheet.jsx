import {
  Check,
  ChevronDown,
  ChevronUp,
  FolderPlus,
  Plus,
  Search,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { inferDomainFromWork } from '../../config/domainConfig.js';
import { hapticSuccess, hapticTap } from '../../lib/haptics.js';
import {
  FOLDER_ROLE_OPTIONS,
  normalizeFolderWorldScope,
} from '../../lib/visualCollectionsModel.js';
import { EDITORIAL_FOLDER_PRESETS } from '../../services/collectionPaletteService.js';
import { CoverImage } from '../CoverImage.jsx';
import { NativeGroupedList, NativeRow } from '../native/NativeGroupedList.jsx';
import { NativeSheet } from '../native/NativeSheet.jsx';

const WORLD_CHIPS = Object.freeze([
  { id: 'all', label: 'Todos' },
  { id: 'books', label: 'Livros' },
  { id: 'cinema', label: 'Cinema' },
  { id: 'games', label: 'Games' },
  { id: 'music', label: 'Música' },
]);

function normalizeSearch(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function addDaysIso(days) {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function endOfYearIso() {
  return `${new Date().getFullYear()}-12-31`;
}

export function CreateOrEditCollectionSheet({
  isOpen,
  onClose,
  items = [],
  existingFolders = [],
  editingFolder = null,
  assignWorkIds = null,
  initialWorldScope = 'all',
  onSaveFolder,
  onAssignWorksToFolder,
}) {
  const isAssignMode =
    Array.isArray(assignWorkIds) && assignWorkIds.length > 0 && !editingFolder;
  const [forceCreateInAssignMode, setForceCreateInAssignMode] = useState(false);

  const [name, setName] = useState('');
  const [selectedWorkIds, setSelectedWorkIds] = useState([]);
  const [coverSearch, setCoverSearch] = useState('');
  const [worldFilter, setWorldFilter] = useState('all');
  const [optionalOpen, setOptionalOpen] = useState(false);
  const [role, setRole] = useState('');
  const [accentOverride, setAccentOverride] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [linkedUniverseId, setLinkedUniverseId] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setForceCreateInAssignMode(false);
    setCoverSearch('');
    setOptionalOpen(false);
    if (editingFolder) {
      setName(String(editingFolder.name || ''));
      setSelectedWorkIds(
        Array.isArray(editingFolder.orderedWorkIds)
          ? editingFolder.orderedWorkIds.map(String)
          : []
      );
      setWorldFilter(normalizeFolderWorldScope(editingFolder.worldScope || 'all'));
      setRole(String(editingFolder.role || ''));
      setAccentOverride(String(editingFolder.accentOverride || ''));
      setTargetDate(String(editingFolder.targetDate || ''));
      setLinkedUniverseId(String(editingFolder.linkedUniverseId || ''));
    } else {
      setName('');
      setSelectedWorkIds(
        Array.isArray(assignWorkIds) ? assignWorkIds.map(String) : []
      );
      setWorldFilter(normalizeFolderWorldScope(initialWorldScope));
      setRole('');
      setAccentOverride('');
      setTargetDate('');
      setLinkedUniverseId('');
    }
  }, [isOpen, editingFolder, assignWorkIds, initialWorldScope]);

  const backlogItems = useMemo(
    () => (Array.isArray(items) ? items.filter((w) => w && w.id && w.inBacklog !== false) : []),
    [items]
  );

  const availableUniverses = useMemo(() => {
    const map = new Map();
    for (const w of backlogItems) {
      const uId = String(w.universeId || w.progress_data?.universeId || '').trim();
      if (!uId || map.has(uId)) continue;
      const uName =
        String(w.universeName || w.progress_data?.universeName || w.franchiseName || '').trim() ||
        uId.replace(/^univ:/, '');
      map.set(uId, uName);
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [backlogItems]);

  const filteredCovers = useMemo(() => {
    const q = normalizeSearch(coverSearch);
    return backlogItems.filter((w) => {
      const dom = inferDomainFromWork(w);
      if (worldFilter === 'books' && dom !== 'reading') return false;
      if (worldFilter === 'cinema' && dom !== 'cinema') return false;
      if (worldFilter === 'games' && dom !== 'games') return false;
      if (worldFilter === 'music' && dom !== 'music') return false;
      if (!q) return true;
      const hay = normalizeSearch(
        `${w.title || ''} ${w.originalTitle || ''} ${w.creator || w.author || w.director || ''}`
      );
      return hay.includes(q);
    });
  }, [backlogItems, coverSearch, worldFilter]);

  if (!isOpen) return null;

  const showAssignList = isAssignMode && !forceCreateInAssignMode;

  if (showAssignList) {
    const targetIds = assignWorkIds.map(String);
    const manualFolders = (Array.isArray(existingFolders) ? existingFolders : []).filter(
      (f) => f && f.kind !== 'universe' && !f.archived
    );

    return (
      <NativeSheet
        isOpen={isOpen}
        onClose={onClose}
        title={targetIds.length > 1 ? `Colocar ${targetIds.length} obras em pasta` : 'Colocar em pasta'}
        cancelLabel="Concluir"
        ariaLabel="Escolher pastas para as obras"
      >
        <div className="space-y-4" data-testid="assign-collection-sheet">
          <NativeGroupedList header="Suas pastas">
            {manualFolders.length === 0 ? (
              <div className="px-4 py-3 text-xs text-muted">
                Nenhuma pasta criada ainda. Crie a primeira abaixo.
              </div>
            ) : (
              manualFolders.map((folder) => {
                const memberSet = new Set(
                  (Array.isArray(folder.orderedWorkIds) ? folder.orderedWorkIds : []).map(String)
                );
                const allIncluded = targetIds.every((id) => memberSet.has(id));
                return (
                  <NativeRow
                    key={folder.id}
                    icon={FolderPlus}
                    title={folder.name}
                    detail={`${memberSet.size} obra(s)`}
                    accessory={
                      allIncluded ? (
                        <Check className="h-4 w-4 text-accent" strokeWidth={2} />
                      ) : null
                    }
                    onClick={async () => {
                      hapticTap();
                      await onAssignWorksToFolder?.(targetIds, folder.id, !allIncluded);
                    }}
                  />
                );
              })
            )}
            <NativeRow
              icon={Plus}
              title={
                targetIds.length > 1
                  ? 'Criar nova pasta com estas obras'
                  : 'Criar nova pasta já com esta obra'
              }
              showChevron
              onClick={() => {
                hapticTap();
                setSelectedWorkIds(targetIds);
                setForceCreateInAssignMode(true);
              }}
            />
          </NativeGroupedList>
        </div>
      </NativeSheet>
    );
  }

  const inferScopeFromSelection = () => {
    if (worldFilter !== 'all') return worldFilter;
    const selectedSet = new Set(selectedWorkIds);
    const chosen = backlogItems.filter((w) => selectedSet.has(String(w.id)));
    if (chosen.length === 0) return 'all';
    const doms = new Set(chosen.map((w) => inferDomainFromWork(w)));
    if (doms.size === 1) {
      const only = Array.from(doms)[0];
      return only === 'reading' ? 'books' : only;
    }
    return 'all';
  };

  const handleToggleWork = (id) => {
    hapticTap();
    const sId = String(id);
    setSelectedWorkIds((prev) =>
      prev.includes(sId) ? prev.filter((x) => x !== sId) : [...prev, sId]
    );
  };

  const handleSave = async () => {
    const cleanName = name.trim().slice(0, 60);
    if (!cleanName || saving) return;
    setSaving(true);
    try {
      await onSaveFolder?.({
        ...(editingFolder || {}),
        name: cleanName,
        kind: 'manual',
        role,
        worldScope: inferScopeFromSelection(),
        linkedUniverseId,
        orderedWorkIds: selectedWorkIds,
        accentOverride,
        targetDate,
        updatedAt: new Date().toISOString(),
      });
      hapticSuccess();
      onClose?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title={editingFolder ? 'Editar pasta' : 'Nova pasta'}
      cancelLabel="Cancelar"
      saveLabel={saving ? 'Salvando...' : editingFolder ? 'Salvar' : 'Criar pasta'}
      onSave={handleSave}
      saveDisabled={!name.trim() || saving}
      ariaLabel={editingFolder ? 'Editar pasta visual' : 'Criar nova pasta visual'}
    >
      <div className="space-y-4" data-testid="create-collection-sheet">
        {/* 1. Nome da pasta */}
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-muted">Nome da pasta</span>
          <input
            type="text"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 60))}
            placeholder="Ex: Cosmere, Filmes do Miyazaki, Discografia..."
            data-testid="collection-name-input"
            className="min-h-[44px] w-full rounded-[12px] border border-line bg-app px-3.5 text-sm font-medium text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
          />
        </label>

        {/* 2. Seletor instantâneo de capas do catálogo */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">
              Escolher obras do catálogo
            </span>
            <span
              data-testid="collection-selected-count"
              className="text-xs font-semibold tabular-nums text-accent"
            >
              {selectedWorkIds.length} selecionada(s)
            </span>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle"
              strokeWidth={1.6}
            />
            <input
              type="search"
              value={coverSearch}
              onChange={(e) => setCoverSearch(e.target.value)}
              placeholder="Buscar por título ou autor..."
              aria-label="Buscar obras para a pasta"
              className="min-h-[44px] w-full rounded-[10px] border border-line bg-app pl-8 pr-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
          </div>

          <div
            className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5"
            data-horizontal-carousel="true"
          >
            {WORLD_CHIPS.map((chip) => {
              const active = worldFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setWorldFilter(chip.id);
                  }}
                  className={`min-h-[44px] shrink-0 rounded-full border px-3 text-xs font-medium transition-colors ${
                    active
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line bg-card text-muted hover:text-ink'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          <div className="grid max-h-[260px] grid-cols-4 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-5">
            {filteredCovers.slice(0, 60).map((work) => {
              const isSelected = selectedWorkIds.includes(String(work.id));
              const isMusic = inferDomainFromWork(work) === 'music';
              return (
                <button
                  key={work.id}
                  type="button"
                  data-testid={`collection-picker-cover-${work.id}`}
                  aria-pressed={isSelected}
                  onClick={() => handleToggleWork(work.id)}
                  className={`relative overflow-hidden rounded-[8px] text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    isSelected ? 'ring-2 ring-accent ring-offset-1 ring-offset-app' : 'opacity-80 hover:opacity-100'
                  }`}
                >
                  <CoverImage
                    work={work}
                    alt={work.title}
                    aspectRatio={isMusic ? '1:1' : '2:3'}
                    className="w-full rounded-[8px]"
                  />
                  {isSelected && (
                    <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-ink shadow">
                      <Check className="h-3 w-3" strokeWidth={2.5} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Única seção recolhida: Opcional (tipo, cor e prazo) */}
        <div className="overflow-hidden rounded-[12px] border border-line bg-card">
          <button
            type="button"
            data-testid="collection-optional-toggle"
            aria-expanded={optionalOpen}
            onClick={() => {
              hapticTap();
              setOptionalOpen((v) => !v);
            }}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 text-xs font-semibold text-ink"
          >
            <span>Opcional (tipo, cor e prazo)</span>
            {optionalOpen ? (
              <ChevronUp className="h-4 w-4 text-muted" strokeWidth={1.6} />
            ) : (
              <ChevronDown className="h-4 w-4 text-muted" strokeWidth={1.6} />
            )}
          </button>

          {optionalOpen && (
            <div className="space-y-4 border-t border-line px-3.5 py-3">
              {/* Papel */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold text-muted">Papel</span>
                <div className="flex flex-wrap gap-1.5">
                  {FOLDER_ROLE_OPTIONS.map((opt) => {
                    const active = role === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          hapticTap();
                          setRole(active ? '' : opt.id);
                        }}
                        className={`min-h-[44px] rounded-full border px-3 text-xs font-medium ${
                          active
                            ? 'border-accent bg-accent text-accent-ink'
                            : 'border-line bg-app text-muted hover:text-ink'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Cor */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold text-muted">Cor do cartão</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      setAccentOverride('');
                    }}
                    className={`min-h-[44px] rounded-full border px-3 text-xs font-medium ${
                      !accentOverride
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-line bg-app text-muted'
                    }`}
                  >
                    Automática da capa
                  </button>
                  {EDITORIAL_FOLDER_PRESETS.map((preset) => {
                    const active = accentOverride === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-label={`Cor ${preset.label}`}
                        aria-pressed={active}
                        onClick={() => {
                          hapticTap();
                          setAccentOverride(preset.id);
                        }}
                        className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border ${
                          active ? 'border-ink ring-2 ring-accent' : 'border-line'
                        }`}
                      >
                        <span
                          className="h-5 w-5 rounded-full"
                          style={{ backgroundColor: preset.hex }}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Prazo */}
              <div className="space-y-2">
                <span className="block text-[11px] font-semibold text-muted">Prazo (para ritmo)</span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Sem prazo', value: '' },
                    { label: '+30 dias', value: addDaysIso(30) },
                    { label: '+90 dias', value: addDaysIso(90) },
                    { label: 'Fim do ano', value: endOfYearIso() },
                  ].map((opt) => {
                    const active = targetDate === opt.value;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => {
                          hapticTap();
                          setTargetDate(opt.value);
                        }}
                        className={`min-h-[44px] rounded-full border px-3 text-xs font-medium ${
                          active
                            ? 'border-accent bg-accent text-accent-ink'
                            : 'border-line bg-app text-muted'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  aria-label="Data alvo da pasta"
                  className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                />
              </div>

              {/* Vínculo opcional com universo */}
              {availableUniverses.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-muted">
                    Vincular a um universo existente
                  </span>
                  <select
                    value={linkedUniverseId}
                    onChange={(e) => setLinkedUniverseId(e.target.value)}
                    aria-label="Vincular universo"
                    className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="">Nenhum vínculo automático</option>
                    {availableUniverses.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </NativeSheet>
  );
}

export default CreateOrEditCollectionSheet;
