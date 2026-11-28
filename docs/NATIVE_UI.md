# Fundação de Interface Nativa — OMNIPRISM (v2.8.0)

Este documento estabelece as regras, tokens e padrões de construção da camada nativa do OMNIPRISM (`src/design/native-tokens.css` e `src/components/native/`). O objetivo é oferecer a calma, a clareza tátil e a organização de um aplicativo móvel nativo — sem copiar interfaces proprietárias, sem "cara de formulário web", sem tabelas densas e sem adornos artificiais.

---

## 1. Política de Coexistência

| Camada | Escopo | Tokens & Raios | Validador |
| :--- | :--- | :--- | :--- |
| **Legado (v2.4–v2.7)** | Telas existentes (`HomeScreen`, `ListScreen`, `AddScreen`, `ProfileScreen`, `WorkDetailPage`) | `src/design/tokens.css` (`6px` controles/cards, `14px` folhas) | Regras globais de `scripts/validate-design.mjs` |
| **Nativo (v2.8+)** | Primitivos em `src/components/native/` e Shell Nativo (`nativeShell`) | `src/design/native-tokens.css` (`8 / 12 / 16 / 20 px`, divisores `0,5 px`) | Regras globais + regras estritas exclusivas para `src/components/native/` |

Ambas as camadas compartilham integralmente o **motor de cores OKLCH** (`dark`, `white`, `sepia` + cor de ambiente + 4 paletas de mundo).

---

## 2. Sistema de Tokens (`src/design/native-tokens.css`)

### 2.1 Espaçamento (Grade 4/8)
- `--native-space-0`: `0px`
- `--native-space-1`: `4px`
- `--native-space-2`: `8px`
- `--native-space-3`: `12px`
- `--native-space-4`: `16px`
- `--native-space-5`: `20px`
- `--native-space-6`: `24px`
- `--native-space-8`: `32px`
- `--native-space-10`: `40px`
- `--native-space-12`: `48px`

### 2.2 Raios & Divisores
- `--native-radius-sm`: `8px` (segmentos internos, miniaturas, badges neutros)
- `--native-radius-md`: `12px` (botões primários, campos de busca, controles táteis)
- `--native-radius-lg`: `16px` (grupos `NativeGroupedList`, menus contextuais, toasts)
- `--native-radius-xl`: `20px` (folhas inferiores `NativeSheet`, modais)
- `--native-divider-width`: `1px` em telas 1x e `0.5px` em telas HiDPI (`min-resolution: 2dppx`).

### 2.3 Tipografia (em `rem`, responsiva à escala da raiz)

A interface nativa usa pilha de sistema (`-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Roboto", "Segoe UI", sans-serif`). A serifa editorial (`Newsreader Variable`, self-hosted latino com `font-display: swap`) é reservada **exclusivamente para títulos de obra** (`.native-work-title`).

| Papel | Classe | Tamanho (`rem` / base `16px`) | Line-height | Peso | Tracking |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Large Title | `.native-large-title` | `2.125rem` (`34px`) | `1.18` | `700` | `-0.022em` |
| Title | `.native-title` | `1.375rem` (`22px`) | `1.27` | `700` | `-0.016em` |
| Headline | `.native-headline` | `1.0625rem` (`17px`) | `1.30` | `600` | `-0.012em` |
| Body | `.native-body` | `1.0625rem` (`17px`) | `1.41` | `400` | `-0.008em` |
| Callout | `.native-callout` | `1rem` (`16px`) | `1.38` | `400` | `-0.006em` |
| Subhead | `.native-subhead` | `0.9375rem` (`15px`) | `1.33` | `400` | `-0.004em` |
| Footnote | `.native-footnote` | `0.8125rem` (`13px`) | `1.38` | `400` | `0em` |
| Caption | `.native-caption` | `0.75rem` (`12px`) | `1.33` | `400` | `0.005em` |

Todos os valores numéricos (notas, contadores, episódios, páginas, horas, anos) usam `.native-tabular` (`font-variant-numeric: tabular-nums`).

### 2.4 Superfícies, Texto e Mundos (Motor OKLCH)
- **Superfícies:** `--native-surface-canvas`, `--native-surface-grouped`, `--native-surface-elevated`, `--native-surface-fill`, `--native-surface-fill-strong`.
- **Texto:** `--native-text-primary`, `--native-text-secondary`, `--native-text-tertiary`, `--native-text-on-accent`.
- **Acento ativo:** `--native-accent`, `--native-accent-contrast`, `--native-accent-soft`.
- **4 Mundos calibrados em WCAG 2.2 AA:**
  - Cinema (`cinema`): `#EC8829` (Dark) / `#9B3E00` (White/Sepia)
  - Leitura (`reading`): `#34BF8B` (Dark) / `#007446` (White/Sepia)
  - Games (`games`): `#AD84FF` (Dark) / `#6834C6` (White/Sepia)
  - Música (`music`): `#FF6477` (Dark) / `#B20033` (White/Sepia)

### 2.5 Movimento e Feedback Tátil
- **Durações:** `--native-dur-fast` (`150ms`), `--native-dur-normal` (`250ms`), `--native-dur-slow` (`350ms`).
- **Curvas:** `--native-ease-standard`, `--native-ease-spring`, `--native-ease-spring-snappy`, `--native-ease-spring-gentle` (com upgrade automático para `linear(...)` físico via `@supports`).
- **Movimento reduzido:** `@media (prefers-reduced-motion: reduce)` e `:root[data-motion="reduced"]` reduzem todas as durações para `0.01ms` e desabilitam animações decorativas.
- **Vibração tátil (`src/lib/haptics.js`):** padrões `tap`/`toque`, `success`/`sucesso`, `warning`/`aviso` via `navigator.vibrate`, respeitando a preferência local do aparelho (`omniprism_appearance_v1.haptics`) e degradando silenciosamente sem erro quando não há suporte.

---

## 3. Regras de Materiais e Acessibilidade

1. **Translucidez controlada:** `backdrop-filter` só é permitido em `.native-chrome-header` (cabeçalhos fixos) e `.native-chrome-tabbar` (barra de abas), sempre com fallback de cor sólida (`--native-surface-chrome-solid`) e desativação em `prefers-reduced-transparency: reduce` e `forced-colors: active`. Nunca aplicar blur em cards, linhas ou listas.
2. **Alvos de toque `>= 44×44 px`:** obrigatório em todos os controles interativos (`.native-touch-target` / `min-h-[44px] min-w-[44px]`).
3. **Sem `<input type="number">` cru:** valores numéricos incrementais em `src/components/native/` devem usar `NativeStepper` (`- valor +`).
4. **Sem gradientes decorativos e sem emojis:** iconografia exclusivamente via `lucide-react` (`strokeWidth={1.5}`), cores sólidas e divisores limpos.
5. **Foco, teclado e leitores de tela:** `:focus-visible` sempre visível com `--native-focus-ring`, ordem natural de tabulação, `role`, `aria-label`, `aria-selected` e `aria-live` onde aplicável.
6. **Nunca modal sobre modal:** `NativeSheet` gerencia foco, `Escape`, teclado virtual (`visualViewport`) e alça de arrastar sem empilhar diálogos concorrentes.

---

## 4. Exportação de Tokens para o Futuro Omni OS

O arquivo `docs/design-tokens.json` espelha automaticamente a escala de espaço, raios, tipografia, movimento e nomes de cores semânticas de `src/design/native-tokens.css` via `npm run tokens` (`scripts/export-design-tokens.mjs`). Um teste automatizado valida continuamente que o JSON permanece sincronizado com o CSS.

---

## 5. Sementes Arquiteturais e Preferências do Aparelho (Fase 3D)

### 5.1 Interruptores de Recursos (`src/config/featureFlags.js`)
- Armazenados localmente em `omniprism_feature_flags_v1`; sobrescritas ficam apenas no aparelho e **nunca escondem nem alteram dados do catálogo**.
- Gerenciáveis em **Configurações > Dados & APIs > Avançado > Laboratório** (seção recolhida por padrão):
  - `nativeShell` (`false`): ativa o shell nativo (`NativeShell`).
  - `nativeCoverTransition` (`false`): ativa a transição progressiva capa → ficha via View Transitions API.
  - `commandPalette` (`true`): ativa a Paleta de Comandos (`Ctrl/Cmd+K` e ícone de lupa).
  - `workSectionRegistry` (`true`): ativa o registro extensível de seções na ficha (`src/lib/workSections.js`).
  - `nativeGallery` (`false`): libera o acesso à galeria interna de desenvolvimento (`NativeGalleryDev`, lazy-load).

### 5.2 Preferências de Aparência por Aparelho (`omniprism_appearance_v1`)
- Gerenciadas por `src/lib/deviceAppearance.js` e gravadas **exclusivamente no aparelho** (`localStorage['omniprism_appearance_v1']`).
- **Política explícita:** esta chave **NÃO sincroniza** com o Supabase (`omniSyncService`) e **NÃO entra no backup** (`backupEngine`), pois tamanho de texto, vibração, densidade, movimento e tema automático são ergonomias individuais de cada tela/aparelho.
- Opções:
  - **Tema:** `Automático (segue o sistema)`, `Dark`, `White`, `Sépia`.
  - **Tamanho do texto:** `Padrão` (`100%`), `Grande` (`112%`), `Maior` (`124%`) via escala da raiz.
  - **Movimento:** `Sistema` / `Reduzido`.
  - **Vibração tátil:** Liga / Desliga (consumido por `src/lib/haptics.js`).
  - **Densidade:** `Confortável` / `Compacta`.

### 5.3 Registro Extensível da Ficha (`src/lib/workSections.js`)
- API: `registerWorkSection(domain, { id, slot, order, visibleIf, render })`.
- Prova de conceito migrada: `MovieRuntimeSessionSection` (`cinema-movie-runtime-session`, slot `episodes`).
- Permite que recursos futuros (*Ecos em Outros Mundos*, *Formato e Versão*, *Re-experiência*) sejam acoplados ao slot `overview` ou `episodes` sem editar o miolo de `WorkDetailPage.jsx`.

### 5.4 Paleta de Comandos (`src/lib/commandRegistry.js` + `CommandPalette.jsx`)
- Carregada em lazy-load; acionada por `Ctrl/Cmd+K` ou ícone de lupa.
- Comandos nativos: ir para cada aba, abrir Catalogar, Sincronizar agora, Verificar atualização, abrir Diagnóstico, alternar tema e buscar no catálogo local por título, além de comandos dinâmicos via `registerCommand(...)`.

### 5.5 App Instalado (Shortcuts, Deep Links por Hash e Share Target GET)
- `public/manifest.webmanifest` define 3 atalhos (`Catalogar` → `/#/add`, `Buscar` → `/#/search`, `Em andamento` → `/#/doing`) e `share_target` GET (`action: "/"`, params `title`, `text`, `url`).
- `src/lib/deepLinks.js` sanitiza qualquer entrada compartilhada (remove HTML, caracteres de controle e esquemas `javascript:`/`data:`) e **apenas pré-preenche a busca em Catalogar — nunca salva nada automaticamente**.
- **Limitações por plataforma:**
  - *Android (Chrome/Edge PWA):* suporta atalhos no ícone e `share_target` no menu Compartilhar.
  - *iOS / iPadOS (Safari PWA):* Web Share Target não é suportado pelo WebKit e atalhos de manifest têm suporte limitado; deep links por hash (`#/add`, `#/search`, `#/doing`) funcionam normalmente.
  - *Desktop (Chrome/Edge):* atalhos funcionam na barra de tarefas/dock; `share_target` depende do sistema operacional (suportado em Windows/ChromeOS, limitado em macOS/Linux).

### 5.6 Transição Capa → Ficha (`src/lib/coverTransition.js`)
- Melhoria progressiva via `document.startViewTransition`, controlada por `nativeCoverTransition` (padrão `false`), respeitando `prefers-reduced-motion` e com fallback direto sem animação.

---

## 6. Exemplo de Composição

```jsx
import {
  NativeLargeTitleHeader,
  NativeGroupedList,
  NativeRow,
  NativeStepper,
} from '../components/native';

export function ExemploTelaNativa({ capitulos, setCapitulos }) {
  return (
    <div className="native-ui">
      <NativeLargeTitleHeader title="Ajustes" subtitle="Preferências do aparelho" />
      <NativeGroupedList header="Progresso">
        <NativeRow
          title="Capítulo atual"
          detail="Sincronizado no próximo envio"
          accessory={
            <NativeStepper
              label="Capítulo atual"
              value={capitulos}
              min={0}
              max={120}
              onChange={setCapitulos}
            />
          }
        />
      </NativeGroupedList>
    </div>
  );
}
```
