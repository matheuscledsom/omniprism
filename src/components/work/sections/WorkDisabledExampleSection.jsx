import { Sparkles } from 'lucide-react';
import { registerWorkSection } from '../../../lib/workSections.js';
import { NativeGroupedList, NativeRow } from '../../native/NativeGroupedList';

/**
 * SEMENTE (v2.8.0 — Fase 4B.4): Exemplo de seção desativada por padrão.
 * Demonstra como recursos futuros (Ecos em Outros Mundos, Formato e Versão,
 * Re-experiência) entram na ficha da obra sem editar WorkDetailPage.jsx.
 *
 * Para ativar numa versão futura, basta ajustar `visibleIf` para ler o dado
 * correspondente (ex.: `Array.isArray(ctx.item?.echoes) && ctx.item.echoes.length > 0`).
 */
export const FUTURE_ECHOES_EXAMPLE_SECTION_ID = 'example-future-echoes';

export function WorkDisabledExampleSection({ item }) {
  if (!item) return null;

  return (
    <div
      data-work-section-id={FUTURE_ECHOES_EXAMPLE_SECTION_ID}
      data-example-disabled-section="true"
    >
      <NativeGroupedList
        header="Ecos em Outros Mundos (Exemplo)"
        footer="Seção semente desativada por padrão até a entrega da funcionalidade."
      >
        <NativeRow
          icon={Sparkles}
          title={item.title || 'Obra'}
          detail="Conexões futuras entre Cinema, Livros, Games e Música aparecerão aqui."
          accessory="Em breve"
        />
      </NativeGroupedList>
    </div>
  );
}

export function registerFutureEchoesExampleSection() {
  return registerWorkSection('*', {
    id: FUTURE_ECHOES_EXAMPLE_SECTION_ID,
    slot: 'overview',
    order: 90,
    // Desativada por padrão: retorna false exceto quando explicitamente habilitada em testes/experimentos
    visibleIf: (ctx) => Boolean(ctx?.enableFutureEchoesExample),
    render: (ctx) => (
      <WorkDisabledExampleSection
        key={FUTURE_ECHOES_EXAMPLE_SECTION_ID}
        item={ctx?.item}
      />
    ),
  });
}
