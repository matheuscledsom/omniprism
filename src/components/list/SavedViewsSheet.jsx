import { Bookmark, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { getDomainMeta } from '../../config/domainConfig';
import { hapticSuccess, hapticTap, hapticWarning } from '../../lib/haptics';
import { NativeGroupedList, NativeRow } from '../native/NativeGroupedList';
import { NativeSheet } from '../native/NativeSheet';

export function SavedViewsSheet({
  isOpen,
  onClose,
  savedViews = [],
  activeViewId = null,
  currentSummary = '',
  onCreateView,
  onApplyView,
  onRenameView,
  onDeleteView,
}) {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState('');

  const handleSaveCurrent = () => {
    const clean = newName.trim();
    if (!clean) return;
    const ok = onCreateView?.(clean);
    if (ok !== false) {
      hapticSuccess();
      setNewName('');
    }
  };

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Visões Salvas"
      cancelLabel="Fechar"
      saveLabel={newName.trim() ? 'Salvar' : undefined}
      onSave={newName.trim() ? handleSaveCurrent : null}
      ariaLabel="Gerenciar visões salvas da Estante"
    >
      <div className="space-y-4">
        <section className="space-y-2.5 rounded-[12px] border border-line bg-card p-3.5">
          <div>
            <p className="text-xs font-semibold text-ink">Salvar visão atual</p>
            {currentSummary && (
              <p className="mt-0.5 text-[11px] text-muted">{currentSummary}</p>
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveCurrent();
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ex.: Filmes 5 estrelas, Jogos em aberto..."
              aria-label="Nome da visão salva"
              maxLength={48}
              className="min-h-[44px] min-w-0 flex-1 rounded-[12px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newName.trim()}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[12px] bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Salvar</span>
            </button>
          </form>
        </section>

        {savedViews.length > 0 ? (
          <NativeGroupedList
            header={`Salvas neste aparelho (${savedViews.length})`}
            footer="Somente local (omniprism_saved_views_v1): ainda não sincroniza com a nuvem nem entra no backup."
          >
            {savedViews.map((view) => {
              const isEditing = editingId === view.id;
              const domLabel =
                view.domain === 'all'
                  ? 'Todos os mundos'
                  : getDomainMeta(view.domain)?.shortLabel || view.domain;

              if (isEditing) {
                return (
                  <div
                    key={view.id}
                    className="flex items-center gap-2 px-4 py-2.5"
                  >
                    <input
                      type="text"
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      aria-label={`Renomear visão ${view.name}`}
                      maxLength={48}
                      className="min-h-[44px] min-w-0 flex-1 rounded-[10px] border border-accent bg-app px-3 text-xs text-ink focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (editingName.trim()) {
                          onRenameView?.(view.id, editingName.trim());
                          hapticSuccess();
                        }
                        setEditingId(null);
                        setEditingName('');
                      }}
                      aria-label="Confirmar novo nome"
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] bg-accent text-accent-ink"
                    >
                      <Check className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(null);
                        setEditingName('');
                      }}
                      aria-label="Cancelar renomeação"
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-line bg-app text-muted"
                    >
                      <X className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                );
              }

              return (
                <NativeRow
                  key={view.id}
                  icon={Bookmark}
                  title={view.name}
                  detail={`${domLabel} · ${view.layoutMode === 'detailed' ? 'Lista' : view.layoutMode === 'shelf' ? 'Estante' : 'Grade'}`}
                  accessory={
                    activeViewId === view.id ? (
                      <span className="text-[11px] font-semibold text-accent">
                        Ativa
                      </span>
                    ) : null
                  }
                  onClick={() => {
                    hapticTap();
                    onApplyView?.(view);
                    onClose?.();
                  }}
                  action={
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          hapticTap();
                          setEditingId(view.id);
                          setEditingName(view.name);
                        }}
                        aria-label={`Renomear visão ${view.name}`}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-muted hover:text-ink"
                      >
                        <Pencil className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          hapticWarning();
                          onDeleteView?.(view);
                        }}
                        aria-label={`Excluir visão ${view.name}`}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-rose-400 hover:opacity-80"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  }
                />
              );
            })}
          </NativeGroupedList>
        ) : (
          <p className="rounded-[12px] border border-line bg-card px-4 py-4 text-xs text-muted">
            Nenhuma visão salva ainda. Salve uma combinação de domínio, filtros e
            ordenação para abrir em 1 toque ou pela Paleta de Comandos (
            <strong>Abrir visão: nome</strong>). Somente local neste aparelho (
            <code>omniprism_saved_views_v1</code>).
          </p>
        )}
      </div>
    </NativeSheet>
  );
}
