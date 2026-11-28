# OMNIPRISM — Padrões de Extensão de UI (`docs/UI_PATTERNS.md`)

> Guia prático para estender a interface nativa do OMNIPRISM sem inflar as telas principais (`WorkDetailPage.jsx`, `AddScreen.jsx`, `CommandPalette.jsx`).

---

## 1. Como registrar uma nova seção na Ficha da Obra (`workSections.js`)

A ficha da obra ([`WorkDetailPage.jsx`](file:///home/aihkaze/cine-codice/src/components/WorkDetailPage.jsx)) é um **orquestrador** que consulta o registro [`src/lib/workSections.js`](file:///home/aihkaze/cine-codice/src/lib/workSections.js) por domínio e `slot` (`overview`, `episodes`, `diary`), controlado pela flag `workSectionRegistry` (padrão LIGADO).

Recursos futuros como **Ecos em Outros Mundos**, **Formato e Versão** e **Re-experiência** entram registrando uma nova seção em `src/components/work/sections/` sem editar o núcleo de `WorkDetailPage.jsx`.

### Regras obrigatórias de uma seção da ficha
1. **Modo leitura estrito:** zero `<input>`, `<textarea>`, `<select>` ou `<table>` dentro do componente da seção. Edições abrem uma `NativeSheet` sob demanda (`ctx.onOpenEditDrawer(...)` ou sheet própria montada após `{isEditDrawerOpen && (`).
2. **Controles táteis:** use `NativeGroupedList` + `NativeRow`, `NativeStepper` ou botões `min-h-[44px]` com `tabular-nums` para contadores.
3. **Zero emojis / zero gradientes decorativos:** use apenas ícones `lucide-react` e tokens de [`native-tokens.css`](file:///home/aihkaze/cine-codice/src/design/native-tokens.css).
4. **Code-splitting:** registre a seção com `lazy(() => import(...))` dentro de [`src/components/work/sections/index.jsx`](file:///home/aihkaze/cine-codice/src/components/work/sections/index.jsx) para não engordar o chunk principal da ficha.

### Contrato da API

```js
import { registerWorkSection } from '../../../lib/workSections.js';

const unregister = registerWorkSection(
  'cinema', // 'cinema' | 'reading' | 'games' | 'music' | '*' | array de domínios
  {
    id: 'ecos-em-outros-mundos', // identificador único estável
    slot: 'overview',            // 'overview' | 'episodes' | 'diary'
    order: 60,                   // menor número renderiza primeiro
    visibleIf: (ctx) => Boolean(ctx?.item?.echoes?.length),
    render: (ctx) => <MinhaSecao key="ecos-em-outros-mundos" item={ctx.item} />,
  }
);
```

### Receitas prontas para recursos futuros

#### A. Ecos em Outros Mundos (cross-domain)
- **Exemplo real já presente e desativado por padrão:** [`WorkDisabledExampleSection.jsx`](file:///home/aihkaze/cine-codice/src/components/work/sections/WorkDisabledExampleSection.jsx) (`id: 'example-future-echoes'`, `domain: '*'`, `slot: 'overview'`, `order: 90`).
- **Como ativar:** troque `visibleIf: (ctx) => Boolean(ctx?.enableFutureEchoesExample)` por `visibleIf: (ctx) => Array.isArray(ctx?.item?.echoes) && ctx.item.echoes.length > 0` e conecte o callback `ctx.onSelectItem(targetWork)` em cada `NativeRow`.

#### B. Formato e Versão (Livros, Games, Cinema, Música)
```js
registerWorkSection('*', {
  id: 'work-format-and-version',
  slot: 'overview',
  order: 35,
  visibleIf: (ctx) => Boolean(ctx?.item?.editionLabel || ctx?.item?.mediaFormat),
  render: (ctx) => (
    <NativeGroupedList key="work-format-and-version" header="Formato e Versão">
      <NativeRow
        title={ctx.item.editionLabel || ctx.item.mediaFormat}
        detail="Edição registrada nesta entrada"
      />
    </NativeGroupedList>
  ),
});
```

#### C. Re-experiência (Rewatch / Releitura / Rejogada)
```js
registerWorkSection('*', {
  id: 'work-reexperience-log',
  slot: 'diary',
  order: 20,
  visibleIf: (ctx) => Number(ctx?.item?.rewatchCount || 0) > 0,
  render: (ctx) => (
    <NativeGroupedList key="work-reexperience-log" header="Re-experiências">
      <NativeRow
        title={`Revisitas registradas: ${ctx.item.rewatchCount}`}
        detail="Cada revisita preserva a memória original da primeira experiência"
      />
    </NativeGroupedList>
  ),
});
```

---

## 2. Como registrar um campo rápido no Catalogar (`quickFields.js`)

O fluxo rápido de [`QuickCatalogSheet.jsx`](file:///home/aihkaze/cine-codice/src/components/catalog/QuickCatalogSheet.jsx) consulta [`src/lib/quickFields.js`](file:///home/aihkaze/cine-codice/src/lib/quickFields.js).

```js
import { registerQuickField } from '../../lib/quickFields.js';

registerQuickField('cinema', {
  id: 'where-watched',
  order: 25,
  visibleIf: (status) => status === 'completed',
  render: ({ draft, setDraft }) => (
    /* chips ou linhas nativas sem <input type="number"> */
  ),
});
```

Veja a prova de conceito em [`GamesQuickFields.jsx`](file:///home/aihkaze/cine-codice/src/components/catalog/GamesQuickFields.jsx).

---

## 3. Como registrar comandos contextuais na Paleta (`commandRegistry.js`)

Qualquer tela ou modal pode registrar comandos temporários via [`registerCommand`](file:///home/aihkaze/cine-codice/src/lib/commandRegistry.js) dentro de um `useEffect` e desregistrá-los no cleanup:

```js
useEffect(() => {
  const stop = registerCommand({
    id: 'work-detail-rate',
    label: 'Avaliar esta obra',
    kind: 'Obra atual',
    order: 5,
    run: () => focusRatingSection(),
  });
  return () => stop();
}, [focusRatingSection]);
```

Comandos com `order < 50` aparecem automaticamente no topo da Paleta de Comandos enquanto a tela estiver aberta.
