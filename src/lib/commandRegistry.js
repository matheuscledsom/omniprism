/**
 * Registro extensivel de comandos para a Paleta de Comandos (v2.8.0 — Fase 3D.4).
 * Modulos futuros podem chamar registerCommand(...) sem editar CommandPalette.jsx.
 */

const registeredCommands = new Map();

export function registerCommand(command) {
  if (!command || typeof command.id !== 'string' || !command.id.trim()) {
    throw new Error('registerCommand exige um id textual não vazio.');
  }
  if (typeof command.label !== 'string' || !command.label.trim()) {
    throw new Error(`Comando "${command.id}" exige label textual.`);
  }
  if (typeof command.run !== 'function') {
    throw new Error(`Comando "${command.id}" exige função run(context).`);
  }

  const normalized = {
    id: command.id.trim(),
    label: command.label.trim(),
    hint: typeof command.hint === 'string' ? command.hint.trim() : '',
    kind: typeof command.kind === 'string' && command.kind.trim() ? command.kind.trim() : 'Comando',
    iconKey: typeof command.iconKey === 'string' ? command.iconKey : 'command',
    keywords: Array.isArray(command.keywords)
      ? command.keywords.map((k) => String(k || '').trim()).filter(Boolean)
      : [],
    order: Number.isFinite(Number(command.order)) ? Number(command.order) : 100,
    visibleIf: typeof command.visibleIf === 'function' ? command.visibleIf : () => true,
    run: command.run,
  };

  registeredCommands.set(normalized.id, normalized);
  return () => unregisterCommand(normalized.id);
}

export function unregisterCommand(id) {
  return registeredCommands.delete(String(id || '').trim());
}

export function getRegisteredCommands(context = {}) {
  const list = Array.from(registeredCommands.values()).filter((cmd) => {
    try {
      return Boolean(cmd.visibleIf(context));
    } catch {
      return false;
    }
  });
  list.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.label.localeCompare(b.label, 'pt-BR');
  });
  return list;
}

export function clearRegisteredCommandsForTests() {
  registeredCommands.clear();
}
