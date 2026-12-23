# Changelog — Projeto Códice

## Regras de Versionamento Nominal e Semântico

Este projeto adota versionamento semântico (`MAJOR.MINOR.PATCH`) combinado a codinomes nominais para grandes marcos:

- **Pequenas atualizações / correções (`patch` / `minor`):** incrementam apenas os números (`4.1.1`, `4.1.2`, `4.2.0`), mantendo o codinome oficial atual.
- **Grandes atualizações (`major`):** recebem um novo codinome oficial (ex.: *Ymir 4.1.0*, *Odin 5.0.0*, *Alexandria 6.0.0*).

Automação via CLI (`scripts/bump-version.mjs`):

```bash
npm run version:patch
npm run version:minor
npm run version:major -- --name="Odin"
```

---

## [2.16.0] - 2026-12-22

**Resumo:** OmniPrism v2.16.0 — Redesign Editorial do Início e da Estante:
- **Navegação & Chrome (`D1`):** barra inferior (`NativeTabBar` e `BottomNav`) com fundo `>= 96%` pelos tokens + blur e conteúdo/toasts acima dela; `DomainSwitcherBar` compacto abrindo apenas o mundo ativo em pílula (ícone, nome e contagem na cor do mundo) e os demais como ícones com `aria-label` cabendo em `360px`; `Obras | Pastas` compacto ao lado do título da Estante; barra de Status em linha única com `snap-x`, ponto colorido sem caixas, ocultando contagem `0` (exceto "Todos" e selecionado) e esmaecimento apenas se houver rolagem; removido subtítulo redundante no Início.
- **Início Editorial (`D2`):** destaque (`HomeHeroSpotlight.jsx`) com capa grande (`CoverArt` `priority`, `1:1` em Música), fundo com cor adaptativa da capa dissolvendo no app (`extractAdaptiveTintFromCover` + cor reserva), barra fina e 1 botão de avanço com confirmação de conclusão e **Desfazer** (com fallback para próximo da fila ou convite para adicionar); carrosséis lazy (`HomeCoverCarousel.jsx`) com efeito *peek* para *Outras em andamento* (até 10 + *Ver todos*) e *Próximos da fila*; ritmo semanal discreto em 1 linha (`HomeWeeklyRhythmCard` `compactLine`); no máximo 1 banner por vez (`backup > check-in > instalar`); e transição capa → ficha via `runSafeViewTransition`.
- **Estante (`D3`):** botão `Grade | Lista` reconhecível com `aria-label` preservando escolha salva e paginação em lotes; Grade com capas `2:3` (`1:1` em Música), nota pequena sobre a capa e progresso na base; Lista com capa maior, título, linha única de detalhes deduplicada (`buildDeduplicatedListDetailLine` contra `"Metal · Metal"`, `"Físico · Físico"` e páginas duplicadas) e status, mantendo `RELATIONAL_DB_VERSION = 6` e zero alterações SQL.

---

## [2.15.2] - 2026-12-22

**Resumo:** OmniPrism v2.15.2 — Hotfix nas capas das Pastas e na restauração de `checkInReminder` em backup v2:
- **Capas reais nas Pastas:** corrigidos os 4 usos em `CollectionWorldCard.jsx` (Faixa e Mosaico 2x2), `CollectionDetailSheet.jsx` e `CreateOrEditCollectionSheet.jsx` de `<CoverImage work={...} />` para `<CoverArt item={...} />`, preservando `aspectRatio` e `className` para que todas as capas de obras/álbuns carreguem corretamente.
- **Persistência no restore:** ao importar/restaurar um backup v2 (`restoreSnapshotWithSafety` e `useBacklog.importBackup`), `checkInReminder` é gravado em `localStorage` (`omniprism_checkin_reminder_v1`) via `saveCheckInReminderConfig` (em chunk lazy).
- **Estado local do aparelho preservado:** `lastNotifiedKey` e `dismissedDateKey` não são exportados no backup v2 e são preservados localmente ao restaurar.
- **Backups sem lembrete:** se o backup não tiver `checkInReminder`, o lembrete local atual permanece intacto (tanto em modo mesclar quanto substituir), mantendo `RELATIONAL_DB_VERSION = 6` e zero alterações SQL.

---

## [2.15.1] - 2026-12-22

**Resumo:** OmniPrism v2.15.1 — Hotfix "Pastas", Layout Mobile da Estante & Lembrete de Check-in:
- **Hotfix da aba Pastas & Layout Mobile (`H1`):** corrigido o bug no contrato de opções do `NativeSegmentedControl` (`{ id, label }` → `{ value, label }`) em `ListScreen.jsx` e `CollectionDetailSheet.jsx`, adicionado fallback defensivo no controle segmentado e `ErrorBoundary` + `Suspense` com botão **"Tentar novamente"** na visão `Pastas`; barra de busca da Estante em linha dedicada no mobile (sem truncar `"Buscar..."`) e nota compacta com `shrink-0 tabular-nums` no `WorkCard.jsx`.
- **Lembrete Configurável de Check-in (`H2`):** novo motor lazy `src/lib/checkInReminder.js`, seção em *Preferências* (`CheckInReminderSection.jsx`) com frequência (*Diário*, *Dias úteis*, *Semanal*), horário, modo *só lembrar se eu não atualizei*, botão **"Testar notificação"** e exportação recorrente **`.ics`** (`RRULE`); banner discreto na Home (`CheckInReminderBanner.jsx`) com **"Atualizar agora"** / **"Hoje não"** e persistência no backup v2 mantendo `RELATIONAL_DB_VERSION = 6` e zero alterações SQL.

---

## [2.15.0] - 2026-12-22

**Resumo:** OmniPrism v2.15.0 — Pastas & Mundinhos Visuais Multi-Mundo:
- **Modelo Unificado & Paleta Adaptativa (`P1`):** `src/lib/visualCollectionsModel.js` (lazy) com schema `VisualFolder`, teto de 3 pastas fixadas, merge idempotente, poda de IDs órfãos, projeção automática de sagas por `universeId`, proporção `1:1` para Música vs `2:3` para os demais mundos e ritmo condicional apenas com `targetDate`; `src/services/collectionPaletteService.js` (lazy) com amostragem em canvas `16x16`, cache LRU (`<= 120`) e tokens WCAG AA (`>= 4.5:1`) em Claro e OLED Escuro.
- **Cartão "Mundinho" & Visão Pastas (`P2`–`P3`):** `CollectionWorldCard.jsx` com faixa horizontal *peek*, modo alternativo `Mosaico 2x2`, sinalização por capa estilo álbum de figurinhas e ações de long-press protegidas contra scroll (`> 8px`); nova visão `Pastas` na Estante (`CollectionsShelfView.jsx`), folha `CollectionDetailSheet.jsx` com reordenação `Subir`/`Descer` e criador/atribuidor em 1 passo (`CreateOrEditCollectionSheet.jsx`).
- **Pontes com v2.14.0, Share Studio & Auditoria (`P4`–`P5`):** atalho `Pasta` no toast do `+ Adicionar`, chips clicáveis na Ficha da Obra (zero `<input>` em modo leitura), atribuição em lote na Estante, integração com a Biblioteca, Busca Global de pastas/sagas, Share Studio para pastas (`1:1` automático para Música) e mensagem amigável para erros de rede/Supabase pausado (`formatCloudAuthErrorMessage`), mantendo `RELATIONAL_DB_VERSION = 6` e zero alterações SQL.

## [2.14.0] - 2026-12-22

**Resumo:** OmniPrism v2.14.0 — Redesign da Catalogação, Review Rica por Mundo & Organização Inteligente:
- **Captura Relâmpago & Campos Específicos por Mundo (C1):** botões de 1 toque `+ Fila` e `+ Agora` na busca, link colado e ISBN em `AddScreen.jsx` com toast `Completar ficha` e `Desfazer`; camada detalhada exclusiva por mundo estilo iOS em `src/services/worldCatalogSchema.js` (lazy) e `WorldCatalogFieldsSection.jsx` mantendo campos vazios ocultos em modo leitura.
- **Review Rica & Modular por Mundo (C2):** `RichReviewComposerSheet.jsx` (lazy) com 4 sub-critérios 0–5 por mundo (`História`, `Direção / Arte`, `Trilha Sonora`, `Ritmo`; `Escrita`, `Ideias / Profundidade`, `Imersão`, `Final`; `Gameplay`, `História`, `Arte / Trilha`, `Replay`; `Produção`, `Letras`, `Coesão do Álbum`, `Replay`), cálculo opcional de média sugerida em 1 toque sem sobrescrever nota própria, até 3 `reactionTags`, `favoriteQuote`, flag `hasSpoiler` com bloqueio padrão na Ficha e Perfil até tocar para revelar, e botões integrados `Salvar review`, `Publicar no Perfil` e `Gerar Cartão Glass`.
- **Organização Inteligente & Fila Prioritária (C3):** `src/services/smartCollectionsEngine.js` (lazy) e `SmartOrganizeSheet.jsx` na gaveta `Organizar` da Estante com 5 coleções automáticas (`Próximos da Fila`, `Parados há +30 dias`, `Favoritos 5 estrelas`, `Com Review / Citação` e `Desistidos`), destaque de `isPriority` no topo da fila e triagem em lote, mantendo `RELATIONAL_DB_VERSION = 6` sem SQL novo.

## [2.13.0] - 2026-12-13

**Resumo:** OmniPrism v2.13.0 — Share Studio Estilo iOS, Capas Reais Filmes/Games, Tags de Sentimento, Emblemas Coloridos & Desfoque:
- **Capas Reais Filmes, Séries & Games (S1):** pipeline resiliente em `workShareCard.js` e `shareCardGlassRenderer.js` com fallback automático para a Pages Function `functions/api/image-proxy.js` (allowlist anti-SSRF para TMDB, RAWG, IGDB, AniList, OpenLibrary, CoverArtArchive e Steam), convertendo para Blob local sem taint e gravando em `codice_image_cache_v1` para reuso offline.
- **40 Tags de Sentimento, Datas/Desisti, Emblemas Coloridos & Desfoque (S2):** catálogo lazy `worldReactionTags.js` (10 tags por mundo, máx. 3 por obra em `reactionTags` preservadas em JSONB/backup v2); renderizador Canvas 2D `platformBadges.js` com emblemas vetoriais coloridos estilo squircle iOS (Netflix, YouTube, Prime Video, Disney+, Max/HBO, Crunchyroll, Cinema/IMAX, Steam, Epic Games, PS1, PCSX2/PS2, PS4/PS5, Xbox, Switch/Emulador, Kindle, Xteink, Físico, Spotify, YouTube Music, Apple Music, Deezer e Vinil); cabeçalho `REVIEW OMNIPRISM` com logo vetorial do prisma (sem ícone de compartilhar), `Nota OmniPrism`, datas `Comecei`/`Terminei`/`Desisti` e desfoque configurável `Nítido · Suave · Médio · Intenso` sem `ctx.filter`.
- **Share Studio Estilo iOS & Seleção Manual de Obras (S3):** `ShareStudioModal.jsx` reformulado com preview protagonista, `Story · Post · 1:1`, 4 abas compactas (`Fundo`, `Cartão` com lista agrupada iOS + switches nativos + chips rápidos de plataformas, `Tags` e `Obras` com busca, miniaturas, checkmarks e atalhos `Top 6` / `Top 12` / `Limpar`), zero SQL novo e `RELATIONAL_DB_VERSION = 6` preservada.

## [2.12.1] - 2026-12-13

**Resumo:** OmniPrism v2.12.1 — Hotfix de abertura do Share Studio:
- **Correção de TDZ ao abrir Compartilhar:** em `src/components/ShareStudioModal.jsx`, movida a declaração de `resolvedWork` (`useMemo`) para antes do `useEffect` que depende de `resolvedWork?.id`, eliminando o `ReferenceError: Cannot access 'z' before initialization` no bundle minificado em produção.
- **Regressão de Bundle:** adicionado `tests/v212-1-share-tdz-regression.test.mjs` validando ausência de ciclos de importação nos módulos de compartilhamento e avaliação limpa dos chunks de produção.

## [2.12.0] - 2026-12-13

**Resumo:** OmniPrism v2.12.0 — Cartão Glass nos 4 Mundos & Substituto do Calibre:
- **Cartão Glass nos 4 Mundos (Partes 1–2):** motor em 3 fases (`src/services/shareCardLayout.js`, `src/services/shareCardGlassRenderer.js`, `src/services/shareCardModel.js` e `src/services/shareCardMotifs.js`, todos lazy e fora do precache) com formatos Story (`1080×1920`), Post (`1080×1350`) e 1:1 (`1080×1080`), desfoque escalonado sem `ctx.filter`, contraste WCAG adaptativo (`>= 4.5:1`), conteúdo fiel por mundo, datas sem erro de fuso, 4 motivos vetoriais determinísticos no rodapé e controles ao vivo no `ShareStudioModal.jsx`.
- **Motor de Preparo de EPUB (Parte 3):** `src/lib/omniKindleEngine.js` (lazy, não destrutivo, `metadataOverrides` sem alterar o original em `book_files`) com verificador rápido (bloqueia DRM real e preserva fontes ofuscadas IDPF/Adobe), metadados OPF EPUB 2/3 escapados em XML, capa JPEG `<= 1200 px` sem transparência, geração de `toc.ncx` e `nav.xhtml`, `mimetype` primeiro em `STORE`, nomes sanitizados e sugestões de limpeza/pareamento.
- **Entrega pela Nuvem & Pastas USB/SD (Partes 4–5):** endpoint `functions/api/send-kindle.js` (sessão Supabase, Resend/Brevo, regex único `@kindle.com`, Base64 em fatias, timeout 20 s) + `src/lib/kindleDelivery.js` (trava anti-duplo-clique, fallback automático offline/`501` com *Send to Kindle*, Web Share com `AbortError` silencioso); e `src/lib/deviceFolders.js` (IndexedDB isolado `omniprism-handles`, File System Access API para Kindle USB + `My Clippings.txt` com dedupe incremental + Xteink SD com otimizador e nomes FAT32 + Xteink Wi-Fi sem conteúdo misto).
- **Folha Enviar para o Leitor, Lote, Histórico & Dispositivos (Parte 6):** `src/components/library/OmniKindleSenderSheet.jsx` (lazy, 3 passos em `NativeSheet` + `NativeGroupedList`), aviso de duplicata SHA-256, `book.sendHistory` (máx. 20), envio em lote sequencial com opção `.zip` dividido acima de 200 MB e seção `Perfil -> Dispositivos E-ink` via `settingsRegistry.js` (`RELATIONAL_DB_VERSION = 6`, zero SQL).

## [2.11.0] - 2026-12-11

**Resumo:** OmniPrism v2.11.0 — Estúdio E-Ink (Mangá & HQ no Kindle 2024 · Livros no Xteink X4 Pro):
- **Motor de Imagem E-ink (11A):** `src/lib/einkImagePipeline.js` (100% client-side, lazy, fora do bundle inicial e do precache Workbox) com perfis dedicados **Kindle Basic 2024** (`1072 × 1448 · 300 PPI · 16 tons · stepped downsampling · anti-moiré · nitidez 0,25`) e **Xteink X4 Pro** (`480 × 800 · 219 PPI · 4 tons nativos [2|4|16] · curva gamma 1,18 · alerta conservador 140 KB`), auto-crop inteligente com limite de `8%` por lado e modo `chapter-median`, divisor de páginas duplas (`split-rtl`, `split-ltr`, `rotate-90`, `keep`, `skipFirstPage`), fatiador de webtoon por gutter branco (ou sobreposição de `4%`), limpeza (`autoLevels`, `whitenPaper`, `despeckle`), detector de páginas em branco (`>= 99,5% > 245`) e duplicadas (`dHash <= 2`), quantização/dithering (`none`, `bayer-4x4`, `floyd-steinberg` serpentina, `nanquim`) e encoder **BMP 24-bit** próprio.
- **Conversor de Mangá & HQ para Kindle 2024 (11B):** `src/lib/mangaEinkConverter.js` suportando `.cbz`/`.zip`, `.pdf` (via `pdfjs-dist` dinâmico), `.epub` e imagens soltas/pasta com `naturalSort` e orientação clara para `.cbr` (RAR); saídas **EPUB 3 Fixed-Layout RTL/LTR** (`rendition:layout="pre-paginated"`, `page-progression-direction="rtl"`, viewport `1072×1448`, `toc.ncx` + `nav.xhtml`, `cover-image` e metadados Amazon comic), **PDF 1.4 mínimo próprio** (saída reserva com 1 imagem JPEG por página e `xref` exato) e **CBZ otimizado**; junção de capítulos em volume com TOC automático, preenchimento de metadados pelo catálogo, divisão em partes acima de `190 MB` e fila de lote cancelável (`AbortSignal`) com relatório `.txt`.
- **Estúdio de Livros Xteink X4 Pro (11C):** `src/lib/xteinkBookStudio.js` dedicado exclusivamente a livros EPUB e tela de descanso (sem funções de mangá na UI): otimizador de EPUB (`<= 480 px`, JPEG baseline não-progressivo, opção 4 tons, CSS limpo, TOC NCX+NAV), verificador local de EPUB (`Pronto` / `Atenção` / `Não recomendado`), gerador local de **Tela de Descanso** (`480 × 800 · 4 tons` nos estilos *Nanquim*, *Tons limpos* e *Ruído fino*, exportando JPG baseline e BMP 24-bit) e exportação de coleções para o **Cartão SD** em `.zip` organizado por `Autor/Série/` com nomes FAT32 únicos e índice `.txt`.
- **Estúdio E-ink Unificado & Auditoria (11D–11E):** folha lazy `EinkStudioSheet.jsx` na gaveta Ferramentas da Biblioteca alternando **Kindle 2024** × **Xteink X4 Pro** com prévia **Antes | Depois** em 3 amostras, simulador de leitura Kindle RTL, gestão estrita de memória (`URL.revokeObjectURL`, `canvas.width = 0; canvas.height = 0`, `AbortController`), preferências em `omniprism_eink_studio_prefs_v1`, zero SQL e `RELATIONAL_DB_VERSION = 6` preservada.

## [2.10.0] - 2026-12-11

**Resumo:** OmniPrism v2.10.0 — Central Kindle Completa, Bento Dashboard Editorial & Modo Sheets Interativo:
- **Central Kindle Completa (10A):** fluxo dedicado **Preparar & Enviar para o Kindle** (1 toque na ficha do livro ou lote `.zip`) garantindo Dublin Core limpo (`dc:title`, `dc:creator`, `dc:language`), sumário TOC `toc.ncx` + `nav.xhtml` válido para *Send to Kindle*, imagens `<= 800 px`, nome limpo `Autor - Titulo.epub` e botões **Baixar EPUB pronto** / **Compartilhar para App Kindle**; sincronia USB unificada aceitando `My Clippings.txt` e `vocab.db` juntos ou separados com guia dos caminhos reais no Kindle; pareamento fuzzy inteligente (`matchKindleBookToCatalog`) com botão **+ Catalogar automaticamente**; reconciliação de progresso sem regressão via `mergeExternalReadingProgress` (`>= 98%` conclui); atalho pós-sync direto para **Flashcards**; e cartão do dispositivo Kindle persistido em `profile.einkDevices` e backup v2 (`RELATIONAL_DB_VERSION = 6`, zero SQL novo).
- **Motor Analítico Unificado (10B):** `metricsSheetsEngine.js` (lazy-load) com filtros compartilhados (mundo, status, período, nota mínima e busca), ordenação determinística em 8 colunas, barra de fórmulas (`CONT`, `MÉDIA`, `SOMA`, `CONCLUÍDO %`), cálculo de `streak`, matriz de heatmap diário (16/24 semanas) e exportação CSV UTF-8 com BOM (`\uFEFF`) para Google Sheets.
- **Bento Dashboard Editorial (10C):** aba Métricas redesenhada em grade Bento responsiva (`BentoMetricsDashboard.jsx`, lazy-load) com alternador **Métricas | Sheets** no topo, grade 2×2 de KPIs (hero sólido com contraste WCAG AA/AAA, Sequência com recorde, Tempo & Ritmo e Meta Anual), Heatmap interativo de consistência (*Menos → Mais*), gráfico SVG leve de barras arredondadas com padrão diagonal hachurado (`7 dias` / `12 meses`) e Arco Semicircular de Progresso Geral com distribuição por mundo.
- **Modo Sheets Interativo (10D):** planilha moderna local-first (`MetricsSheetsView.jsx`, lazy-load) com cabeçalho fixo (`sticky top-0`), 9 colunas ordenáveis, zebra striping sutil, barra de fórmulas `fx` ao vivo, janela incremental de 40 linhas, edição inline de **Status** (1 toque), **Nota** e **Progresso** (`+1` / `NativeStepper` exato) e botão **Exportar CSV**.

## [2.9.0] - 2026-12-06

**Resumo:** OmniPrism v2.9.0 — Leitor EPUB Pro, Experiência Rica por Mundo, QoL, Polimento Visual & Performance:
- **Leitor EPUB Pro (9A):** sumário interativo em `NativeSheet` + `NativeGroupedList` com resumo de capítulo atual, progresso e tempo restante do capítulo/livro (`tabular-nums`, ritmo real ou fallback `220 WPM`), busca in-book com destaque do termo encontrado (insensível a acento e caixa), marcadores rápidos salvando `cfi`, capítulo, trecho inicial (`excerpt`) e data preservados no backup v2, e rodapé discreto de capítulo com fade automático junto ao HUD.
- **Experiência Rica em Filmes, Séries, Anime & Jogos (9B):** em Séries & Anime, pílula `T2 · Ep 14/24`, arco atual (`currentArc`), modo de acompanhamento (`animeWatchMode`), contagem de fillers pulados e botão de 1 toque **Próximo episódio** com virada automática de temporada e conclusão na última temporada; em Jogos, folha lazy **Registrar sessão** (`GameSessionSheet`) com `+30m`/`+1h`/`+2h`/livre + nota alimentando o Diário de Jogatina (`playSessions`) e chips táteis de plataforma (`gamePlatform`), loja (`gameStore`) e objetivo (`gameGoal`); em Filmes, resumo cinematográfico somente leitura (`Xh Ym`, diretor clicável, onde assistiu `watchVenue` e botão de 1 toque **Registrar reassistida**); e faixa de filtros contextuais por mundo na Estante — todos os campos opcionais dentro de `progress_data` JSONB sem SQL novo nem alteração de `RELATIONAL_DB_VERSION = 6`.
- **QoL, Polimento Visual & Performance (9C):** Busca Global unificada (`CommandPalette`) cruzando catálogo, criadores, universos, notas/cenas/destaques e livros locais da Biblioteca com `useDeferredValue`, histórico das últimas 5 buscas, atalhos `/` e `Ctrl+K` e botão mobile rápido no shell; cartão tipográfico lazy **Seu Ritmo** (7 dias) na Home; `CoverImage` exibindo sempre cartaz tipográfico editorial com filete de mundo (nunca caixa cinza vazia); entrada fluida do `NativeSheet` respeitando `prefers-reduced-motion`; `content-visibility: auto` na Estante e na Biblioteca; memoização cirúrgica e remoção de `versioning.js` do bundle inicial.
- **Auditoria de Bugs & Resiliência Offline (9D):** proteção monotônica contra condição de corrida em trocas rápidas de capítulo e `buildCfi` no leitor EPUB, cancelamento de busca e limpeza de timers no unmount, merge de marcadores por `cfi` preservando `excerpt` na restauração de backup, alinhamento de campos reais (`notes`/`favoriteScene`/`minutes`/`reexperiences`) na busca global e ritmo semanal, e degradação graciosa offline (zero chamadas HTTP) em Wikidata, TMDB e AniList.

## [2.8.0] - 2026-12-06

**Resumo:** OmniPrism v2.8.0 — Akashic, Leitor E-ink, Share Studio, Review & Editorial UX:
- **Leitor EPUB/PDF/CBZ polido:** paginação CSS em colunas sem vazamento lateral, medida máxima editorial (`<= 680 px` / `68ch`) em telas largas e paisagem, rolagem contínua real com carregamento adjacente, gestos com máquina pura, cache LRU de layout com debounce de resize, HUD auto-ocultável respeitando `prefers-reduced-motion`, tema OLED E-ink (`#000000` canvas + `#050505` superfície) com alto contraste e seleção rápida com **Destacar**, **Vocabulário** e **Compartilhar Citação**.
- **Tempo de Leitura por livro e sessão:** rastreador com `activeMs`, `startPosition`, `endPosition` e `localDate` (fuso local), pausa em `blur` e ociosidade de `180 s`, descarte de sessões `< 10 s`, fusão de sessões separadas por `< 2 min`, divisão automática na meia-noite local, preservação de histórico legado (teto de `30 min` marcado como *estimado*), interruptor mestre sem perda de posição e propagação de datas (`startedReadingAt`, `firstCompletedAt`, `rereads`) para a obra vinculada.
- **Navegação enxuta & Configurações centralizadas:** barra unificada de 5 abas (**Início · Estante · Biblioteca · Métricas · Perfil**) nos dois shells, Configurações em 6 grupos sem duplicatas (`settingsRegistry.js`), gaveta de Configurações da Biblioteca como alias único e Metas Anuais por mundo (`{ cinema, reading, games, music }`) seguras para o sync Supabase.
- **Perfil estilo feed, Pins & Publicação/Review unificados:** posts locais com carrossel de 1 a 10 fotos em IndexedDB v6 (`profile_posts`), 4 Pins personalizáveis com carrossel, `JournalComposerModal` com prévia fiel na grade, contador `tabular-nums`, busca rápida de obras e atalho direto entre Crítica na Ficha, Publicar no Perfil e Cartão de Review.
- **Share Studio & Fundo Personalizado:** cartões editoriais individuais e de coleção com `wrapText` por grafema, capa real antes do fallback, 4 paletas incluindo imagem personalizada salva em Cache API / `codice_image_cache_v1` com cálculo automático de véu e contraste WCAG AA (`>= 4.5:1`), e limpeza rigorosa de `ObjectURL` e `ImageBitmap`.
- **Ecossistema Xteink X4 Pro / Kindle / Kobo & Sementes Cross-Device:** perfis de otimização de EPUB para e-readers, sanitização FAT32 e exportação em `.zip` por coleção, sincronia idempotente de `My Clippings.txt` (incluindo separadores de milhar) e importador puro-JS de `vocab.db` (SQLite 3), além de `src/lib/einkSyncSeeds.js` (`einkDevices` no backup v2, exportação `.md`/Clippings `.txt` e reconciliador `mergeExternalReadingProgress` com proteção contra regressão acidental).
- **Akashic II — Universos Transmídia & Páginas de Entidades:** grafo cross-domain (`universeId`, `universeName`, `universeOrder`, `universeCanonType`) com progresso consolidado e ordem Cronológica/Lançamento, páginas de Diretores (TMDB) e Estúdios (AniList) com fallback gracioso offline e zero `<input>` em modo leitura na Ficha da Obra.
- **Qualidade de Vida (QoL) & Integridade:** atalhos de 1 toque nos cartões em andamento (`+1 ep`, `+15 págs`/`+5%`, `+30 min`) concluindo automaticamente em 100%, chip único **Continuar Leitura** na Biblioteca, flashcards silenciosos de vocabulário (lazy-load), detecção inline de duplicatas e reconhecimento de URL/ISBN colado (Steam, IMDb, Letterboxd, Goodreads, Spotify e ISBN-10/13) no `+ Adicionar`, lembrete discreto de backup local de 14 dias (`omniprism_last_backup_at`) e auditoria completa de memória/sync/backup mantendo `RELATIONAL_DB_VERSION = 6` e zero SQL novo.

## [v2.7.4] — 2026-11

**Resumo:**
- **Fase 5A — Minha Biblioteca no Perfil e Importação:** migração aditiva do IndexedDB (`v3`) adicionando `book_files` e `reading_sessions` sem tocar nas stores anteriores; importação múltipla com progresso e cancelamento para `.epub` (OPF + capa), `.pdf` (páginas + capa da 1ª página via `pdfjs-dist` dinâmico), `.cbz` (imagens em ordem natural sem `__MACOSX` via `jszip` dinâmico), aviso claro para `.cbr` e parser de `My Clippings.txt` (PT-BR e EN, BOM, dedupe, sobreposição mantendo o trecho mais longo e `source: 'kindle'`); deduplicação e religação por SHA-256 com `navigator.storage.persist()`, aviso acima de 200 MB e tratamento de cota cheia; backup `omniprism-backup-v2` estritamente sem binários (`hasLocalFile`) com botão **Reimportar arquivo** sem perder progresso/destaques/vocabulário; métricas puras de biblioteca local (`src/lib/libraryMetrics.js`); e seção **Minha Biblioteca** no Perfil com vínculo bidirecional por `updated_at` com obras do Catálogo de Leitura.
- **Fase 5B — Leitor estilo Kindle e OLED:** `EinkReaderModal` carregado via `import()` dinâmico com botão **Ler** nos itens da Biblioteca; motor EPUB próprio sobre `jszip` com sanitização estrita de XHTML e renderização em `iframe sandbox` sem `allow-scripts` e sem rede, motor PDF (`pdfjs-dist` renderizando apenas página atual ±1, liberando bitmaps e aplicando inversão + escala de cinza em temas escuros) e motor CBZ com pré-carga da próxima imagem e modo Mangá/HQ (RTL e LTR); interface 100% dedicada com HUD no toque dos 40% centrais, 4 temas (**White**, **Sépia**, **Dark**, **OLED `#000000`**), luz quente (0%–60%) e brilho interno (0%–65%) misturando cores sem overlay (mantendo `#000000` puro no OLED); tipografia com preset 8–12 palavras/linha, entrelinha `1.4`–`1.7`, 3 margens e OpenDyslexic local sob demanda; navegação Somente Swipe (< 180 ms, sem rebote e sem virada acidental nas bordas) e Rolagem Contínua; posição fiel por `locator` preservada ao mudar fonte/margem e mapeada ao `totalPages` do catálogo; rodapé discreto com estimativa de tempo restante no capítulo e no livro (230 WPM até 3 sessões); gravador de sessões (`>= 20 s`, salvamento ~15 s / `visibilitychange` / `pagehide`); TOC navegável, busca interna sob demanda (EPUB e PDF), marcadores, destaques em 3 estilos sólidos exportáveis e dicionário offline-first (DictionaryAPI.dev EN + Wikcionário REST PT com CORS verificado, timeout de 5 s e cache na store IndexedDB `dictionary_cache` v4) com vocabulário por livro.
- **Fase 5B.1 — Seleção de motor de leitura de EPUB:** dois motores selecionáveis em cards lado a lado na Minha Biblioteca (padrão global) e nos ajustes do leitor (por livro): **Padrão OmniPrism** (`epubEngine.js`, padrão) e **Compatível (foliate-js)** (`epubFoliateEngine.js` sobre `foliate-js`, carregado só via `import()` dinâmico fora do bundle inicial e fora do precache do Workbox, com EPUB CFI real via `foliate-js/epubcfi.js`); mesma sanitização de XHTML, `iframe sandbox` sem `allow-scripts` e bloqueio de rede em ambos os motores; cartão de fallback **“Este livro não abriu bem. Tentar com o outro motor”** em erro, capítulo vazio ou sumário ausente; conversão de posição entre motores (`offset` ↔ `CFI`) por capítulo + porcentagem com aviso de posição aproximada; higienização endurecida do parser do Wikcionário PT com botão **Abrir no Wiktionary**; e preservação integral de destaques e marcadores com marca do motor de origem (todos incluídos na exportação `.md`).
- **Fase 5C — Conversor PDF → EPUB, Otimizador Xteink e Criador de Capas:** barra de ferramentas da Minha Biblioteca ampliada com as 3 ferramentas locais carregadas sob demanda via `import()` dinâmico (fora do bundle inicial e fora do precache do Workbox): (1) **Conversor PDF → EPUB 3** (`pdfToEpubConverter.js` + `epubValidator.js`) sobre `pdfjs-dist` dinâmico, agrupamento vertical de parágrafos, deshifenização, remoção de cabeçalhos/rodapés/números de página repetidos (>50%), capítulos por outline/heurística de fonte >1,2× mediana/blocos “Parte N”, detecção de PDF escaneado sem gerar EPUB vazio, progresso real com `AbortController`, sanitização (`sanitizeEpubXhtml`) e validação automática de `mimetype` (1º em `STORE`), XML bem formado e consistência `manifest` ↔ `spine`; (2) **Otimizador EPUB para Xteink** (`xteinkOptimizer.js` + `xteinkProfile.js`) gerando `<nome>.xteink.epub` sem alterar o original, com recusa de DRM (mantendo ofuscação de fontes), limpeza de CSS, remoção de fontes/`@font-face`/manifest, redução de imagens para 480 px JPEG + escala de cinza com contraste nítido (SVG intacto, referências atualizadas em XHTML/CSS/OPF), normalização NFC de título/autor, capa EPUB 3 + EPUB 2, relatório em `tabular-nums`, download + Web Share API e orientação Send to Kindle; e (3) **Criador de Capas local 2:3** (`BookCoverStudioModal.jsx` + `bookCoverLayout.js`) em `1200×1800` JPEG + miniatura, modo Editorial Tipográfico (quebra/autoajuste automático, 8 paletas sólidas e fontes locais, zero IA) e modo Imagem enviada (recorte por arrasto + filtro E-ink Alto Contraste), reutilizando `manualCovers.js` para obras vinculadas e injetando capa em EPUB resolvendo a pasta do OPF pelo `container.xml` sem duplicar o manifest (com escolha **Substituir na Biblioteca** ou **Salvar como cópia**).

## [v2.7.3] — 2026-11

**Resumo:** OmniPrism v2.7.3 (Fases 3 e 4 — Fundação Nativa & Telas Refatoradas): tokens nativos sobre o motor OKLCH, fontes self-hosted offline, háptica, primitivos nativos (`NativeSheet`, `NativeStepper` digitável e com aceleração ao segurar, `NativeSwipeActions` com guarda de 28 px na borda esquerda, `NativeContextMenu`, `NativePullToRefresh`, `NativeToast`, `NativeSegmentedControl`, `NativeEmptyState`, `NativeSkeleton`), Shell Nativo atrás do interruptor `nativeShell`, Laboratório em Configurações > Avançado, Catalogar em `NativeSheet` com registro `quickFields`, Ficha da Obra modularizada em seções registradas (`workSections`) com comandos contextuais e `nativeCoverTransition` opcional, Estante com Visões Salvas locais (`omniprism_saved_views_v1`), eliminação de 100% dos `<input type="number">` crus em `src/`, `ToastContext` unificado no `NativeToast`, harmonização de Início/Métricas/Perfil, limpeza de CSS morto e receitas em `docs/UI_PATTERNS.md`.

## [v2.7.2] — 2026-11

**Resumo:** Correção de carregamento de capas no Service Worker (CSP + Workbox): liberação explícita em `connect-src` (`public/_headers`) de todos os hosts de capa interceptados pelo Workbox (`images.igdb.com`, `media.rawg.io`, `shared.fastly.steamstatic.com`, `cdn.akamai.steamstatic.com`, `cdn.cloudflare.steamstatic.com`, `image.tmdb.org`, `s4.anilist.co`, `img.anili.st`, `cdn.myanimelist.net`, `static.tvmaze.com`, `m.media-amazon.com`, `img.omdbapi.com`, `commons.wikimedia.org`, `upload.wikimedia.org`, `books.google.com`, `books.googleusercontent.com`, `covers.openlibrary.org`, `*.mzstatic.com`); separação do `CacheFirst` do Supabase em `vite.config.js` restrito exclusivamente a `/storage/v1/object/public/covers/*` para nunca cachear `/rest/v1/*` nem `/auth/v1/*`; preservação de URLs protocol-relative (`//...`) no sync e em `CoverImage.jsx`; e correção do rótulo de tipo/domínio nos cartazes editoriais gerados (`JOGO`, `LIVRO`, `MANGÁ`, `ÁLBUM`, `FILME`).

## [v2.7.1] — 2026-11

**Resumo:** OmniPrism v2.7.1 ("Conexão Confiável"): auto-configuração pública do Supabase via `/api/config` (`{ supabaseUrl, supabaseAnonKey }`, nunca chaves secretas) com entrada manual recolhida em Avançado; login persistente sem espelhar refresh token no IndexedDB (com `navigator.storage.persist()`, reinscrição automática de `onAuthStateChange`, renovação silenciosa ao retornar ao foco e avisos claros em caso de sessão expirada); sincronização bidirecional entre PC e celular independente do Realtime com fila offline persistente, retry exponencial, tombstones via `deleted_at` com fallback automático pré-SQL, proteção contra timestamps inventados em obras legadas e resumo + snapshot automático na 1ª conexão de um segundo aparelho; capas resilientes com estado de autenticação na chave de cache da busca, aviso claro quando deslogado, correção do `coverUrl` duplicado em `useBacklog.js`, retry automático no `CoverImage.jsx` e hosts de capa listados explicitamente em `img-src` e no Workbox; e versão unificada em fonte única (`src/config/appVersion.js`).

## [v2.4.0] — 2026-11

**Resumo:** OmniPrism v2.4.0 ("Refino & Profundidade"): modelo único de avaliação em 5 estrelas com meia estrela (`0.5` a `5.0`, interno `0–100`) + marca opcional **"Obra da vida"** (`progress_data.lifeWork`, retrocompatível com o antigo `11` de Games) + avaliação opcional por **5 critérios por domínio** (20% / 1 estrela cada, ausente nunca é zero, sobrescrita manual livre); IndexedDB com versão de schema e migrações aditivas com snapshot automático pré-migração e pré-mesclagem; auditoria de segurança (`docs/SEGURANCA.md`), Error Boundary global com exportação de backup de emergência e rascunhos SQL locais de RLS (`supabase/migrations/20261124_rls_catalog_works.sql` e `supabase/verify_rls.sql`); busca progressiva (`250 ms` debounce, `AbortController`, local primeiro, streaming por fonte e histórico recente), imagens `lazy`/`async` com proporção fixa (`2:3` e `1:1`), paginação incremental acima de 200 itens com `IntersectionObserver`, code-splitting e banner discreto de atualização PWA; direção de arte (`docs/DESIGN.md`) com capa protagonista, 2 raios, alvos `>= 44 px` e UI limpa; catalogação search-first com folha rápida enxuta e detector de duplicatas; escopos de franquia (**Linha Principal** vs **Universo Completo**) para Cinema, Livros e Games; hierarquia musical SOUND (**Banda -> Discografia -> Álbuns / EPs / Singles -> Faixas**) com escopos e nota por faixa; **Página de Entidade** clicável para Autor, Diretor, Elenco, Estúdio e Banda; Acervo com folha única **"Filtrar"** e **Desfazer** em todas as operações em lote; Home com faixa **"Em andamento"** cross-domain + **Curador (`OracleWidget`)** adaptado ao domínio ativo; e **Configurações > Diagnóstico** (versão, tamanho do catálogo, uso de storage, status das fontes e log local copiável dos últimos 50 erros sem envio externo).

## [v2.3.3] — 2026-11

**Resumo:** Site publicado funcional para uso diário no Cloudflare Pages sem digitar chaves de API e sem risco aos dados do usuário: liberação estrita na CSP (`public/_headers`) dos hosts ausentes dos 4 domínios (`itunes.apple.com`, `musicbrainz.org`, `openlibrary.org`, `www.googleapis.com`, `www.cheapshark.com`, `www.freetogame.com`, `coverartarchive.org`) com teste automatizado, proxy autenticado via Cloudflare Pages Functions (`functions/api/` para `/api/tmdb/*`, `/api/omdb` e `/api/status`) validando Bearer token do Supabase e usando cache de borda (`caches.default`: 10 min busca / 24h detalhes), roteamento `_routes.json` para proteger `/api/*` do catch-all `_redirects`, fallback transparente para chave local quando o proxy está indisponível ou sem sessão, painel **Status das APIs** em Configurações (com indicador, latência, botão Testar e status de configuração no servidor sem exibir chaves) e testes de segurança dos dados (proteção contra nuvem vazia/erro de rede e round-trip de backup/restauração nos 4 domínios incluindo `progress_data` e `track_ratings`).

## [v1.3.0 · Lumière] — 2026-11

**Resumo:** Cinema Moderno & Motor de Cores OKLCH (Dark, White, Sepia + Harmonização Matemática da Cor de Fundo sem presets antigos), PWA Nativo Instalável para PC e Android com Cache LRU de Pôsteres limitado a 80 MB, Sistema de Backup Criptografado (.ccodex) com GZIP nativo e AES-GCM 256-bit com sincronização no Google Drive, Página da Obra com Paleta Adaptativa atmosférica (--work-accent, --work-glow), Episódios Reais Paginados em blocos de 100 da Jikan com títulos, datas e selos de Filler (*One Piece*), Radar de Franquias de Filmes vs. Universos de Séries/Animes com cálculo exato de progresso (X/Y obras), Provedores de Streaming no Brasil (Streaming BR), Badges Visuais Superiores no Catálogo, Dashboard de Métricas Zero-Scroll em 2 dobras máximas, Tela Início com resumo de catálogo vivo e título do próximo episódio no Hero, e Perfil Editorial estilo Letterboxd/Serializd com avatar quadrado arredondado (rounded-2xl), vitrine Top 4 limpa, grade de Atividade Recente e Histograma de Notas (0–100).

## [v1.2.0 · Lumière] — 2026-11

**Resumo:** Design Editorial Cinematográfico e Arquitetura Relacional Local: IndexedDB estruturado em 5 stores (`works`, `season_progress`, `episode_reviews`, `sessions_log`, `api_cache`) com snapshot prévio obrigatório, isolamento completo de rascunhos sem vazamento de sinopse, busca automática de temporadas via TMDB/TVmaze/AniList destravando `T1 → T2 → T3+`, Página Completa da Obra (`WorkDetailPage.jsx`) sem formulários abertos no modo leitura, pôsteres `2:3` reais nas sugestões curadas, Home sem duplicação entre Hero e trilho *Continuar Assistindo*, Métricas em Bento Grid focadas em Horas Assistidas/Episódios/Décadas e Perfil Editorial com Vitrine Top 4 Favoritos, Avatar Customizável e remoção física definitiva do código social morto.

## [v1.1.0 · Lumière] — 2026-11

**Resumo:** Atualização de uso pessoal e privado (`SOCIAL_ENABLED = false`), infraestrutura de fila/cache de APIs (incluindo OMDb com IMDb, Rotten Tomatoes e Metacritic), ponte canônica de IDs, migração atômica sem nota 80 automática, avaliação individual por episódio (`0–100`), radar automático de franquias (TMDB/AniList/Jikan), Home redesenhada em 4 estados e Perfil com banner da obra ativa, métricas reais e limpeza de textos residuais de livro.

## [v1.0.0 · Lumière] — 2026-11

**Resumo:** Lançamento da cinemateca pessoal Cine Códice (filmes, séries e animes) com agregador multi-fonte gratuito, controle tátil de minutagem/episódios, DNA do Espectador em 8 dimensões, Bilhete de Cinema PNG, Cine Wrapped PNG e Blindagem Tripla anti-perda.

## [v5.0.0 · Alexandria] — 2026-11

**Resumo:** Códice 5.0.0 Alexandria: Leitura Conjunta com Escudo Anti-Spoiler no DOM, Códice Wrapped exportável em PNG, Blindagem Tripla sem imagens Base64 e File Handlers PWA (.epub/.pdf/.cbz).

## [v4.17.0 · Ymir] — 2026-11

**Resumo:** Acessibilidade WCAG/teclado (UX_AUDIT.md), 3 escalas de fonte, espaçamento dislexia, badges com formas para daltonismo, PWA registerType prompt com toast e banner de modo privado

## [v4.16.0 · Ymir] — 2026-11

**Resumo:** Power user: atalhos globais (?), importador Goodreads/StoryGraph/Calibre/Lista com detector de duplicadas, scanner ISBN, tags, Para reler, empréstimos, Markdown e Undo universal

## [v4.15.0 · Ymir] — 2026-11

**Resumo:** Motion FLIP, Skeletons com forma, Passaporte do Leitor SVG, 2 dias de descanso/mês, Modo Calmo e som tátil de página opt-in

## [v4.14.0 · Ymir] — 2026-11

**Resumo:** Ecossistema sem servidor: dicionário offline-cached, Cápsula do Tempo (Neste Dia) e 3 templates editoriais PNG

## [v4.13.0 · Ymir] — 2026-11

**Resumo:** Engajamento sem ruído: check-in +1 Cap, heatmap SVG acessível com padrões daltônicos, roleta ponderada pelo DNA e timer silencioso no leitor

## [v4.12.0 · Ymir] — 2026-11

**Resumo:** Seleção em lote com Desfazer (Toast), coleções reordenáveis com capa mosaico SVG e Command Palette global (Ctrl+K)

## [v4.11.0 · Ymir] — 2026-11

**Resumo:** Fase 10: Upgrade do Leitor Manga/CBZ com RTL, Spread duplo, Webtoon virtualizado, filtros E-Ink Sumi/Noturno e Zoom 2x no toque

## [v4.10.0 · Ymir] — 2026-11

**Resumo:** Fase 9: Motor de Franquias em Andamento com deteccao de volumes faltantes, carrossel na Home e + Catalogar em 1 toque

## [v4.9.0 · Ymir] — 2026-11

**Resumo:** Fase 8: Progresso aditivo de volumes/capitulos e ownedVolumes para mangá, light novel e comic com grade clicavel acessivel

## [v4.8.0 · Ymir] — 2026-11

**Resumo:** Fase 7: Conectores AniList GraphQL e Internet Archive, backoff/8s timeout, cache 7 dias IndexedDB, dedup melhorada e Ler Gratis Agora

## [v4.7.0 · Ymir] — 2026-11

**Resumo:** Fase 6: Identidade @handle#XXXX (0001-9999), leitura estatica VITE_SUPABASE_*, busca por codigo/tag e schema RLS completo

## [v4.6.0 · Ymir] — 2026-11

**Resumo:** Fase 5: Code splitting lazy por aba/modal, Web Worker (>500 obras), pipeline de capas WebP LRU, windowing e debounce de persistencia

## [v4.5.0 · Ymir] — 2026-11

**Resumo:** Fase 4: Configuracoes em 4 abas com hash, DNA do Leitor em 8 dimensoes, exclusoes e migracao retrocompativel

## [v4.4.0 · Ymir] — 2026-11

**Resumo:** Fase 3: Acervo Estante Direta, Filtros em ResponsiveSheet, Estante de Lombadas, Cor Dominante e Capas SVG Geradas

## [v4.3.0 · Ymir] — 2026-11

**Resumo:** Fase 2: 6 temas distintos com miniaturas vivas, ResponsiveSheet, View Transitions e atalho global de Temas

## [v4.2.0 · Ymir] — 2026-11

**Resumo:** Design System v2 com tokens em 3 camadas, ThemeEngine sem flash, fontes variáveis autohospedadas e motor gráfico nativo.

## [v4.1.1 · Ymir] — 2026-11

**Resumo:** Deploy contínuo Cloudflare Pages, novos temas, check-in rápido, roleta offline, coleções e cartões de perfil sem servidor.

## [v4.1.0 · Ymir] — 2026-11

**Resumo:** Motor híbrido local/nuvem, leitor imersivo, busca seletiva e rede literária.

- Sistema oficial de versionamento nominal e semântico (`src/config/versioning.js`, `scripts/bump-version.mjs` e painel de histórico da versão).
- Aceleração da busca na catalogação (`Google Books` por padrão no modo geral, `Jikan` em mangás e `CrossRef + OpenAlex` em acadêmicos), cache persistente em `localStorage` (`codice_search_cache_v2`), renderização progressiva imediata, timeout de `4500ms` e debounce de `220ms` com sugestões rápidas.
- Blindagem do cliente Google Gemini (`geminiApi.js`) com sanitização de chave, fallback sequencial entre até 3 modelos estáveis, extração resiliente de JSON, mensagens de erro acionáveis, botão **Testar Conexão** e preenchimento inteligente local quando offline.
- Upload direto de leitura (**+ Adicionar Arquivo para Ler**) no hub **Continuar Lendo**, seção **Indicações para Sua Próxima Leitura** na Home e botão **Indicar Livro** na ficha da obra.
- Identidade dinâmica do leitor (137 títulos e Título Vivo por CDD/gênero) e rede literária híbrida com mural, feed, seguimento e chat 1:1 com anexo de livros.

## [v4.0.0] — 2026-10

- Schema relacional `4.0-codice-sql`, títulos bilíngues PT-BR/Original, progresso por percentual/Kindle Loc, estante digital offline e backup assinado com SHA-256.

## [v3.0.0] — 2026-09

- Leitor integrado em IndexedDB (`PDF`, `EPUB`, `CBZ`, `TXT` e `Markdown`), sugestão CDD/Cutter, exportação BibTeX/CSV e temas com contraste WCAG 2.2 AA.
