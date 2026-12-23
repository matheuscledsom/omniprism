/**
 * Sistema de Versionamento Nominal e Semântico do Cine Códice.
 *
 * Regras oficiais:
 * - Pequenas atualizações / correções (patch / minor): incrementam apenas os números
 *   (ex.: 1.0.1, 1.1.0, 1.2.0), mantendo o codinome atual.
 * - Grandes atualizações (major): recebem um novo codinome oficial
 *   (ex.: Lumière 1.0.0, Méliès 2.0.0).
 */

export const VERSIONING_RULES = {
  patchMinor:
    'Pequenas atualizações e correções (patch/minor) incrementam apenas o número (1.0.1, 1.1.0, 1.2.0), mantendo o codinome atual.',
  major:
    'Grandes atualizações (major) recebem um novo codinome oficial (ex.: Lumière 1.0.0, Méliès 2.0.0).',
};

import { OMNIPRISM_VERSION, OMNIPRISM_VERSION_LABEL } from './appVersion.js';

export const APP_BUILD_VERSION = OMNIPRISM_VERSION;
export const APP_BUILD_LABEL = OMNIPRISM_VERSION_LABEL;

export const CODICE_RELEASE = {
  version: OMNIPRISM_VERSION,
  codename: '',
  label: OMNIPRISM_VERSION_LABEL,
  releaseType: 'minor',
  date: '2026-12',
  summary:
    'OmniPrism v2.16.0 (Redesign Editorial do Início e da Estante): navegação mais limpa com barra inferior >= 96% + blur, DomainSwitcherBar compacto em pílula ativa + ícones que cabem em 360px, Obras|Pastas ao lado do título da Estante, barra de Status em linha única com snap-x e ponto colorido ocultando contagens 0 e remoção do subtítulo redundante no Início; Início editorial com destaque adaptativo por capa (CoverArt + extractAdaptiveTintFromCover), botão único de avanço com confirmação e Desfazer, carrosséis lazy abaixo da dobra com efeito peek, prioridade estrita de 1 banner por vez, ritmo semanal em linha discreta e View Transitions respeitando reduzir movimento; Estante com botão Grade|Lista reconhecível, nota pequena sobre a capa na Grade e linha única de detalhes deduplicada na Lista, mantendo RELATIONAL_DB_VERSION = 6 e zero alterações SQL.',
};

export const RELEASE_HISTORY = [
  {
    version: OMNIPRISM_VERSION,
    codename: '',
    label: OMNIPRISM_VERSION_LABEL,
    releaseType: 'minor',
    date: '2026-12',
    summary: CODICE_RELEASE.summary,
    highlights: [
      'Navegação & Base (D1): barra inferior com fundo >= 96% + blur, toasts acima da barra, DomainSwitcherBar em pílula ativa + ícones em 360px, Obras|Pastas ao lado do título da Estante, Status com snap-x + ponto colorido sem caixas e remoção do subtítulo do Início.',
      'Início Editorial (D2): HomeHeroSpotlight com capa grande e cor adaptativa dissolvendo no fundo, 1 botão de avanço com confirmação + Desfazer, carrosséis lazy (Outras em andamento até 10 + Próximos da fila) com efeito peek, ritmo semanal em 1 linha, prioridade máxima de 1 banner por vez e View Transitions.',
      'Estante Refinada (D3): alternador Grade|Lista reconhecível com aria-label, nota compacta sobre a capa na Grade (2:3 / 1:1 em Música) e Lista com capa maior + helper puro anti-repetição (listRowMetadata.js).',
    ],
  },
  {
    version: '2.15.2',
    codename: '',
    label: 'v2.15.2',
    releaseType: 'patch',
    date: '2026-12',
    summary:
      'OmniPrism v2.15.2 (Hotfix Capas das Pastas & Restauração do Lembrete de Check-in): corrigidos os 4 usos de CoverImage nas Pastas (CollectionWorldCard, CollectionDetailSheet e CreateOrEditCollectionSheet) para CoverArt; ao restaurar um backup v2, checkInReminder agora é gravado em localStorage (omniprism_checkin_reminder_v1) via saveCheckInReminderConfig; campos locais do aparelho (lastNotifiedKey e dismissedDateKey) não são exportados e são preservados na restauração; backups sem lembrete mantêm a configuração atual intacta, com RELATIONAL_DB_VERSION = 6 e zero alterações SQL.',
    highlights: [
      'Capas das Pastas corrigidas: CollectionWorldCard (Faixa e Mosaico 2x2), CollectionDetailSheet e CreateOrEditCollectionSheet agora usam <CoverArt item={...} /> com aspectRatio e className preservados.',
      'Restauração de checkInReminder no backup v2: gravação automática em localStorage (omniprism_checkin_reminder_v1) via saveCheckInReminderConfig nos fluxos de importação e restauração segura.',
      'Isolamento de estado por aparelho: lastNotifiedKey e dismissedDateKey não são exportados no backup e permanecem preservados localmente ao restaurar.',
      'Proteção para backups legados: se o backup não contiver checkInReminder, a configuração local atual é mantida intacta.',
    ],
  },
  {
    version: '2.15.1',
    codename: '',
    label: 'v2.15.1',
    releaseType: 'patch',
    date: '2026-12',
    summary:
      'OmniPrism v2.15.1 (Hotfix Aba Pastas, Layout Mobile da Estante & Lembrete de Check-in): correção do contrato { value, label } no NativeSegmentedControl na Estante e no detalhe de pastas com ErrorBoundary + Suspense ("Tentar novamente"); barra de busca em linha própria no mobile (sem cortar "Buscar...") e nota compacta com tabular-nums sem recorte em cartões de 4 colunas; e lembrete configurável de check-in em chunks lazy (notificação local, banner discreto na Home e exportação recorrente .ics) com persistência no backup v2 e RELATIONAL_DB_VERSION = 6 intacto.',
    highlights: [
      'Hotfix da aba Pastas (H1): corrigido contrato { value, label } no NativeSegmentedControl em ListScreen e CollectionDetailSheet, fallback defensivo para id e ErrorBoundary local com botão "Tentar novamente".',
      'Polimento mobile da Estante (H1): busca em linha dedicada no mobile (sem truncar "Buscar...") e nota numérica compacta com shrink-0 tabular-nums nos cartões.',
      'Lembrete de Check-in (H2): motor puro lazy (checkInReminder.js), seção de configuração nas Preferências, banner discreto na Home com "Atualizar agora" / "Hoje não", notificação local com teste e exportação de evento recorrente (.ics).',
    ],
  },
  {
    version: '2.15.0',
    codename: '',
    label: 'v2.15.0',
    releaseType: 'minor',
    date: '2026-12',
    summary:
      'OmniPrism v2.15.0 (Pastas & Mundinhos Visuais Multi-Mundo): modelo unificado de pastas visuais multi-mundo (visualCollectionsModel.js lazy) e extrator de paleta adaptativa com contraste WCAG AA em Claro e OLED Escuro (collectionPaletteService.js lazy); cartões mundinho em Faixa Peek e Mosaico 2x2 com sinalização por capa, proporção 1:1 para Música e 2:3 para os demais mundos, ritmo condicional apenas quando há prazo e ações de long-press com proteção contra scroll; nova visão Pastas na Estante com filtros em 1 linha, seção Fixadas (máx. 3), Concluídas recolhida e criador/atribuidor em 1 passo; pontes com v2.14.0 no Adicionar, Ficha da Obra (zero inputs em modo leitura), Biblioteca, Busca Global e Share Studio; e mensagem amigável para falhas de rede/projeto pausado no Supabase, mantendo RELATIONAL_DB_VERSION = 6.',
    highlights: [
      'Pastas & Mundinhos Visuais Multi-Mundo (P1–P3): schema VisualFolder unificado, paleta adaptativa por capa (canvas 16x16 + cache LRU), cartões em Faixa Peek e Mosaico 2x2, filtros em 1 linha na Estante e criador em 1 passo.',
      'Pontes com a v2.14.0 (P4): atalho Pasta no toast de captura rápida, chips clicáveis na Ficha da Obra, atribuição em lote na Estante, cartões na Biblioteca, busca global de pastas/sagas e Share Studio editorial (1:1 automático para Música).',
      'Auditoria & Resiliência (P5): proteção de scroll vs long-press (> 8px), poda automática de órfãos, teto de 3 fixadas, 0 referências estáticas no bundle inicial e mensagem amigável para erros de conexão/Supabase pausado.',
    ],
  },
  {
    version: '2.14.0',
    codename: '',
    label: 'v2.14.0',
    releaseType: 'minor',
    date: '2026-12',
    summary:
      'OmniPrism v2.14.0 (Redesign da Catalogação, Review Rica por Mundo & Organização Inteligente): captura relâmpago em 1 toque (+ Fila / + Agora) com toast Desfazer e Completar ficha; camada detalhada específica por mundo estilo iOS (worldCatalogSchema.js lazy para Cinema/Séries/Anime, Livros, Games e Música); Review Rica modular (RichReviewComposerSheet.jsx lazy) com sub-critérios 0–5 por mundo, média sugerida em 1 toque, tags de sentimento, citação marcante, toggle Contém spoilers (ocultando texto na Ficha e Perfil) e integração direta com Publicar no Perfil e Cartão Glass; e Organização Inteligente na Estante (smartCollectionsEngine.js lazy) com 5 coleções automáticas (Próximos da Fila, Parados há +30 dias, Favoritos 5 estrelas, Com Review / Citação e Desistidos), prioridade no topo da fila e triagem em lote, mantendo RELATIONAL_DB_VERSION = 6.',
    highlights: [
      'Captura Relâmpago & Campos por Mundo (C1): botões 1-toque + Fila e + Agora na busca, link e ISBN com toast Completar ficha / Desfazer; schema exclusivo por mundo (worldCatalogSchema.js lazy) com chips e seletores iOS.',
      'Review Rica & Modular por Mundo (C2): RichReviewComposerSheet.jsx (lazy) com 4 sub-critérios 0–5 por mundo, média sugerida opcional sem sobrescrever nota própria, tags de sentimento, citação marcante, flag hasSpoiler com bloqueio por padrão na Ficha e Perfil, e atalhos Salvar / Publicar no Perfil / Gerar Cartão Glass.',
      'Organização Inteligente & Fila Prioritária (C3): smartCollectionsEngine.js (lazy) acessível via gaveta Organizar na Estante com 5 coleções automáticas, destaque de Próximos da Fila (isPriority) no topo da fila e triagem em lote, com persistência integral em JSONB e backup v2 (DB v6).',
    ],
  },
  {
    version: '2.13.0',
    codename: '',
    label: 'v2.13.0',
    releaseType: 'minor',
    date: '2026-12',
    summary:
      'OmniPrism v2.13.0 (Share Studio iOS, Capas Reais Filmes/Games, Tags de Sentimento, Emblemas Coloridos e Controle de Desfoque): pipeline resiliente de capas reais sem taint via CORS e proxy same-origin anti-SSRF (/api/image-proxy) com cache local em codice_image_cache_v1; catálogo lazy de 40 tags de sentimento (10 por mundo, máx. 3 por obra persistidas em JSONB/backup v2); emblemas vetoriais coloridos estilo squircle iOS para plataformas dos 4 mundos (Netflix, YouTube, Prime Video, Disney+, Max/HBO, Crunchyroll, Cinema/IMAX, Steam, Epic, PS1/PS2/PCSX2/PS5, Xbox, Switch, Kindle, Xteink, Físico, Spotify, YouTube Music, Apple Music, Deezer e Vinil); Cartão Glass com cabeçalho REVIEW OMNIPRISM + prisma vetorial (sem ícone de compartilhar), Nota OmniPrism, datas Comecei/Terminei/Desisti e desfoque configurável (Nítido/Suave/Médio/Intenso sem ctx.filter); e redesign completo estilo iOS do Share Studio com 4 abas compactas (Fundo, Cartão, Tags e Obras com seleção manual, Top 6/Top 12 e switches nativos).',
    highlights: [
      'Capas Reais Filmes & Games (S1): resolveWorkShareCoverImage e shareCardGlassRenderer agora baixam capas/backdrops de CDNs permitidos (TMDB, RAWG, IGDB, AniList, OpenLibrary, CoverArtArchive, Steam) via CORS ou /api/image-proxy anti-SSRF, salvando em codice_image_cache_v1 sem contaminar o canvas.',
      'Tags de Sentimento & Emblemas Coloridos (S2): 40 tags curadas (10 por mundo, máx. 3 em reactionTags) na Ficha da Obra e no Share Studio; emblemas vetoriais coloridos estilo squircle iOS com frase adaptada (Assistido no / Lido no / Jogado no / Ouvido no); cabeçalho REVIEW OMNIPRISM com logo do prisma; datas Comecei / Terminei / Desisti; e controle de desfoque Nítido · Suave · Médio · Intenso sem ctx.filter.',
      'Share Studio Estilo iOS (S3): preview protagonista com Story · Post · 1:1, 4 abas compactas (Fundo, Cartão com switches nativos em lista agrupada e chips rápidos de plataforma, Tags e Obras com busca, miniaturas, checkmarks nativos e atalhos Top 6 / Top 12 / Limpar) mantendo DB v6 intacta.',
    ],
  },
  {
    version: '2.12.1',
    codename: '',
    label: 'v2.12.1',
    releaseType: 'patch',
    date: '2026-12',
    summary:
      'OmniPrism v2.12.1 (Hotfix Share Studio): corrige ReferenceError (TDZ) ao abrir Compartilhar causado pelo uso de resolvedWork na lista de dependências de um useEffect antes da sua declaração em ShareStudioModal.jsx, e adiciona teste de regressão contra ciclo de imports e avaliação do bundle minificado.',
    highlights: [
      'Hotfix Compartilhar (v2.12.1): move a declaração de resolvedWork (useMemo) para antes do useEffect que sincroniza as pílulas da obra no ShareStudioModal.jsx, eliminando o erro "Cannot access \'z\' before initialization" no bundle minificado.',
      'Regressão Automatizada: novo teste tests/v212-1-share-tdz-regression.test.mjs validando grafo acíclico de imports e avaliação limpa dos chunks de produção.',
    ],
  },
  {
    version: '2.12.0',
    codename: '',
    label: 'v2.12.0',
    releaseType: 'minor',
    date: '2026-12',
    summary:
      'OmniPrism v2.12.0 (Cartão Glass nos 4 Mundos & Substituto do Calibre): motor de Cartão Glass em 3 fases (layout puro sem canvas, desfoque escalonado sem ctx.filter, contraste WCAG adaptativo e exportação segura) com conteúdo dedicado por mundo (Cinema/Séries/Anime, Leitura, Games e Música), motivos vetoriais determinísticos no rodapé e Share Studio ao vivo; motor não destrutivo de preparo de EPUB (metadados OPF 2/3, capa JPEG <= 1200 px, TOC NCX+NAV, verificador com bloqueio de DRM e preservação de fontes ofuscadas, sugestões de limpeza e pareamento); entrega pela nuvem via Cloudflare Pages Function (/api/send-kindle com Resend/Brevo, validação estrita @kindle.com e fallback automático); cópia segura por pasta (File System Access API) para Kindle USB e cartão SD do Xteink com importação de My Clippings.txt e Xteink Wi-Fi; e folha unificada Enviar para o Leitor em 3 passos com envio em lote, histórico persistido e configuração em Perfil -> Dispositivos E-ink.',
    highlights: [
      'Cartão Glass nos 4 Mundos (Partes 1–2): arquitetura em 3 fases (entradas assíncronas, layout puro em shareCardLayout.js e desenho em shareCardGlassRenderer.js) com formatos Story/Post/1:1, vidro com desfoque escalonado sem halo e véu adaptativo WCAG >= 4.5:1; modelo puro por mundo (subtítulo, nota pessoal na escala do app, selo público validado, observação com grafemas/emojis, pílulas Onde & Quando sem erro de fuso) e 4 motivos vetoriais determinísticos no rodapé com controles ao vivo no Share Studio.',
      'Motor de Preparo de EPUB (Parte 3): omniKindleEngine.js lazy e não destrutivo com verificador rápido (DRM real bloqueado, ofuscação de fonte preservada), metadados OPF EPUB 2/3 escapados em XML, capa JPEG com fundo branco sobre transparência <= 1200 px, TOC toc.ncx + nav.xhtml, mimetype primeiro sem compressão, nomes sanitizados e sugestões de limpeza/pareamento sem aplicação automática.',
      'Entrega pela Nuvem & Pastas USB/SD (Partes 4–5): endpoint autenticado functions/api/send-kindle.js (Resend/Brevo, regex estrito @kindle.com, base64 em fatias, limite KINDLE_MAX_MB e fallback automático offline/501 com Send to Kindle); deviceFolders.js com IndexedDB separado (omniprism-handles) para Kindle USB (verificação de tamanho, dedupe de My Clippings.txt) e Xteink SD/Wi-Fi (otimizador Xteink e nomes FAT32 seguros).',
      'Folha Enviar para o Leitor, Lote & Dispositivos (Parte 6): OmniKindleSenderSheet.jsx lazy em 3 passos (Conferir -> Destino -> Enviar), aviso de duplicata SHA-256, histórico book.sendHistory (máx. 20), envio em lote sequencial com opção .zip dividido acima de 200 MB e seção unificada Perfil -> Dispositivos E-ink via settingsRegistry.js mantendo DB v6 intacta.',
    ],
  },
  {
    version: '2.11.0',
    codename: '',
    label: 'v2.11.0',
    releaseType: 'minor',
    date: '2026-12',
    summary:
      'OmniPrism v2.11.0 (Estúdio E-Ink: Mangá & HQ no Kindle 2024 · Livros no Xteink X4 Pro): motor de imagem E-ink 100% client-side com perfis dedicados Kindle Basic 2024 (1072×1448 · 300 PPI · 16 tons) e Xteink X4 Pro (480×800 · 219 PPI · 4 tons nativos), auto-crop inteligente com limite de 8% e modo mediana do capítulo, divisor de páginas duplas RTL/LTR, fatiador de webtoon por gutter, limpeza de scan, detector de páginas em branco/duplicadas e encoder BMP 24-bit próprio; conversor completo de CBZ/PDF/EPUB/imagens para EPUB 3 Fixed-Layout RTL, PDF reserva próprio e CBZ otimizado com junção de capítulos, divisão automática acima de 190 MB e fila de lote cancelável; Estúdio de Livros Xteink X4 Pro (sem opções de mangá) com otimizador EPUB, verificador local, tela de descanso 480×800 em 4 tons (JPG/BMP) e exportação organizada para cartão SD FAT32; e Estúdio E-ink unificado na Biblioteca com prévia Antes/Depois e simulador Kindle RTL.',
    highlights: [
      'Motor de Imagem E-ink (11A): núcleo puro em luminância para Kindle 2024 (1072×1448 · 16 tons · stepped downsampling + anti-moiré + nitidez 0,25) e Xteink X4 Pro (480×800 · 4 tons · curva gamma 1,18), auto-crop com limite 8%/lado e chapter-median, spreads RTL/LTR, fatiador de webtoon por gutter branco, limpeza (auto-níveis/papel branco/despeckle), detector de branco/duplicadas e encoder BMP 24-bit.',
      'Conversor de Mangá & HQ para Kindle 2024 (11B): entradas CBZ/ZIP, PDF (pdfjs-dist lazy), EPUB e imagens/pasta com naturalSort e detecção graciosa de CBR; saídas EPUB 3 Fixed-Layout RTL/LTR com metadados Amazon, PDF 1.4 mínimo próprio com xref exato e CBZ otimizado; junção de capítulos em volume com TOC, divisão acima de 190 MB e fila cancelável.',
      'Estúdio de Livros Xteink X4 Pro (11C): otimizador EPUB (imagens <= 480 px JPEG baseline, 4 tons, CSS limpo, TOC NAV+NCX), verificador local (Pronto/Atenção/Não recomendado), gerador de tela de descanso 480×800 (nanquim, tons limpos, ruído fino em JPG e BMP) e exportação Autor/Série em .zip FAT32 para cartão SD.',
      'Estúdio E-ink Unificado & Auditoria (11D–11E): folha lazy na Biblioteca alternando Kindle 2024 × Xteink X4 Pro (zero mangá na UI do Xteink), prévia Antes/Depois em 3 amostras, simulador Kindle RTL, revogação estrita de ObjectURLs/canvas, zero vazamento no bundle inicial e DB v6 intacta.',
    ],
  },
  {
    version: '2.10.0',
    codename: '',
    label: 'v2.10.0',
    releaseType: 'minor',
    date: '2026-12',
    summary:
      'OmniPrism v2.10.0 (Central Kindle, Bento Metrics & Interactive Sheets): Central Kindle completa com preparo Send-to-Kindle (NCX+NAV, Dublin Core, imagens <= 800 px, nome limpo Autor - Titulo.epub, lote .zip e compartilhamento direto para o app Kindle), sincronia USB unificada (My Clippings.txt + vocab.db juntos), pareamento fuzzy inteligente com auto-catalogação, reconciliação segura sem regressão, atalho direto para Flashcards e cartão do dispositivo Kindle no backup v2; motor analítico unificado com heatmap diário, streak e CSV UTF-8 com BOM; novo Bento Dashboard editorial na aba Métricas (KPIs 2x2, heatmap 16/24 semanas, barras arredondadas com padrão diagonal hachurado e arco semicircular); e Modo Sheets interativo com 9 colunas ordenáveis, edição inline de Status/Nota/Progresso, barra de fórmulas fx ao vivo e janela incremental de 40 linhas.',
    highlights: [
      'Central Kindle Completa (10A): preparo 1-toque ou lote para Send-to-Kindle sintetizando TOC NCX + NAV e dc:language, nome limpo Autor - Titulo.epub, download USB e Compartilhar para App Kindle; sincronia USB unificada de My Clippings.txt + vocab.db; pareamento fuzzy com + Catalogar automaticamente; reconciliação sem regressão (>= 98% conclui); atalho direto para Flashcards e cartão do dispositivo Kindle salvo em profile.einkDevices / backup v2.',
      'Motor Analítico Unificado (10B): filtros compartilhados (mundo, status, período, nota mínima e busca), ordenação multi-coluna determinística, fórmulas CONT/MÉDIA/SOMA/CONCLUÍDO %, cálculo de streak, matriz de heatmap 16/24 semanas e exportação CSV UTF-8 com BOM para Google Sheets.',
      'Bento Dashboard Editorial (10C): redesign lazy da aba Métricas com alternador Métricas | Sheets no topo, grade Bento 2x2 (hero sólido, Sequência, Tempo & Ritmo e Meta Anual), Heatmap interativo de consistência, gráfico SVG de barras arredondadas com padrão hachurado diagonal e Arco Semicircular de Progresso Geral.',
      'Modo Sheets Interativo (10D): planilha moderna lazy com cabeçalho fixo, 9 colunas ordenáveis, zebra striping sutil, barra de fórmulas fx ao vivo, janela incremental de 40 linhas, edição inline de Status (1 toque), Nota e Progresso (+1 / stepper exato) e botão Exportar CSV.',
    ],
  },
  {
    version: '2.9.0',
    codename: '',
    label: 'v2.9.0',
    releaseType: 'minor',
    date: '2026-12',
    summary:
      'OmniPrism v2.9.0 (Leitor Pro, Mundos Ricos, QoL & Performance): Leitor EPUB Pro com sumário interativo e tempo restante do capítulo/livro, busca in-book com realce do termo, marcadores rápidos com trecho/CFI e rodapé discreto; experiência rica por mundo com tracker por temporada/arco e virada automática de temporada em Séries/Anime, Diário de Jogatina (sessões, loja e objetivo) em Jogos, resumo cinematográfico com local e reassistida rápida em Filmes, e filtros contextuais por mundo na Estante; Busca Global unificada (títulos, criadores, universos, notas/cenas e livros da Biblioteca + histórico de 5 buscas), cartão discreto Seu Ritmo (7 dias) na Home, polimento visual (cartaz tipográfico editorial sem caixas vazias e NativeSheet respeitando prefers-reduced-motion), otimizações de renderização e auditoria completa de integridade e modo offline.',
    highlights: [
      'Leitor EPUB Pro (9A): sumário interativo em NativeSheet/NativeGroupedList com capítulo atual, progresso e tempo restante (ritmo real ou 220 WPM), busca no livro destacando termos (insensível a acentos), marcadores rápidos com CFI/trecho inicial preservados no backup v2 e rodapé discreto auto-ocultável.',
      'Mundos Ricos (9B): Séries/Anime com pílula T2 · Ep 14/24, arco atual, modo de acompanhamento, filtros de fillers e virada automática de temporada em 1 toque; Jogos com folha lazy de Diário de Jogatina (+30m/+1h/+2h/livre + nota), plataforma/loja/objetivo; Filmes com duração Xh Ym, diretor clicável, onde assistiu e reassistida rápida; e filtros contextuais por mundo na Estante.',
      'QoL, Visual & Performance (9C): Busca Global unificada (catálogo, notas/cenas/destaques, universos e Biblioteca local) com atalhos / e Ctrl+K, acesso mobile rápido e histórico de 5 buscas; cartão tipográfico lazy Seu Ritmo (7 dias) na Home; CoverImage sempre com cartaz editorial tipográfico (sem caixa cinza vazia); NativeSheet animado respeitando prefers-reduced-motion; content-visibility: auto na Estante e Biblioteca e tree-shaking de versioning.js.',
      'Auditoria & Resiliência Offline (9D): proteção contra corrida em trocas rápidas de capítulo e CFI no leitor EPUB, limpeza total de timers/AbortController no unmount, merge de marcadores por CFI sem perda de trecho no backup, correção de campos reais (notes/favoriteScene/minutes/reexperiences) na busca e ritmo semanal, e short-circuit offline limpo em Wikidata, TMDB e AniList.',
    ],
  },
  {
    version: '2.8.0',
    codename: '',
    label: 'v2.8.0',
    releaseType: 'minor',
    date: '2026-12',
    summary:
      'OmniPrism v2.8.0 (Akashic, Leitor E-ink, Share Studio, Review & Editorial UX): Leitor EPUB polido com rolagem contínua real, colunas sem vazamento e HUD auto-ocultável; Tempo de Leitura por livro e sessão com pausa de ociosidade e divisão à meia-noite; navegação enxuta de 5 abas com Configurações centralizadas; Perfil estilo feed com carrossel 1–10 imagens, Pins e Composer com prévia; Share Studio & Review unificados com fundo personalizado; ecossistema Xteink X4 Pro/Kindle/Kobo com clippings idempotentes, vocab.db e sementes cross-device; Akashic II (Universos Transmídia e Páginas de Diretores/Estúdios); e melhorias de QoL (atalhos de 1 toque, Continuar Leitura, flashcards silenciosos, prevenção de duplicatas e colar link/ISBN).',
    highlights: [
      'Leitor EPUB/PDF/CBZ polido: paginação exata sem vazamento lateral, medida máxima editorial em paisagem, rolagem contínua real com carregamento adjacente, HUD auto-ocultável, cache LRU de layout e seleção rápida com Destacar, Vocabulário e Compartilhar Citação.',
      'Tempo de Leitura por livro e sessão: persistência de activeMs/localDate, ociosidade de 180 s, unificação de sessões < 2 min, divisão na meia-noite local, datas automáticas (início/conclusão/releituras) e preservação integral no backup v2.',
      'Navegação enxuta de 5 abas (Início, Estante, Biblioteca, Métricas, Perfil) com Configurações centralizadas em 6 grupos sem duplicatas, Metas Anuais por mundo e Perfil estilo feed com carrossel 1–10 fotos, Pins e Composer com prévia na grade.',
      'Share Studio & Review unificados: cartões individuais e de coleção com capa real, fundo personalizado com contraste WCAG AA, fluxo direto Crítica -> Publicar no Perfil ou Cartão de Review sem redigitar.',
      'Ecossistema E-ink (Xteink X4 Pro / Kindle / Kobo) & Akashic II: perfis de otimização, exportação limpa FAT32/.zip, importação idempotente de My Clippings.txt e vocab.db, sementes cross-device (einkDevices, exportação .md/Clippings e merge sem regressão), Grafo de Universos Transmídia e Páginas de Diretores e Estúdios.',
      'Qualidade de Vida (QoL): atalhos de 1 toque nos cartões em andamento (+1 ep, +15 págs/+5%, +30 min), chip Continuar Leitura na Biblioteca, flashcards silenciosos de vocabulário, detecção inline de duplicatas, colar URL/ISBN e lembrete discreto de backup de 14 dias.',
    ],
  },
  {
    version: '2.7.4',
    codename: '',
    label: 'v2.7.4',
    releaseType: 'patch',
    date: '2026-11',
    summary:
      'OmniPrism v2.7.4 (Fase 5A — Minha Biblioteca no Perfil e Importação): stores locais `book_files` e `reading_sessions` no IndexedDB v3 preservando todas as stores antigas, importação múltipla de `.epub`, `.pdf`, `.cbz` (com aviso para `.cbr`) e `My Clippings.txt` (PT-BR e EN), deduplicação/religação por SHA-256, backup `omniprism-backup-v2` apenas de metadados (`hasLocalFile`, zero binários), métricas puras de leitura/ritmo em 14 dias e vínculo bidirecional por `updated_at` com obras do Catálogo de Leitura.',
    highlights: [
      'IndexedDB v3 aditivo (`book_files` e `reading_sessions`) preservando integralmente as 5 stores anteriores, com `navigator.storage.persist()`, aviso acima de 200 MB e tratamento claro de cota cheia.',
      'Importação múltipla com progresso e cancelamento para `.epub` (OPF/capa), `.pdf` (páginas e capa da 1ª página), `.cbz` (ordem natural sem `__MACOSX`), aviso didático para `.cbr` e importador de `My Clippings.txt` (PT-BR e EN, BOM, dedupe e sobreposição).',
      'Backup `omniprism-backup-v2` estritamente sem binários (exporta apenas metadados + `hasLocalFile`), com religação por hash SHA-256 ou título sem perder progresso, destaques nem vocabulário.',
      'Seção Minha Biblioteca no Perfil com métricas tabulares (formatos, em leitura, páginas lidas/restantes, % média e ritmo de 14 dias), estante local e folha de detalhes com vínculo ao Catálogo de Leitura.',
    ],
  },
  {
    version: '2.7.3',
    codename: '',
    label: 'v2.7.3',
    releaseType: 'patch',
    date: '2026-11',
    summary:
      'OmniPrism v2.7.3: fundação visual nativa (tokens OKLCH, fontes self-hosted offline, háptica e primitivos táteis), shell nativo opcional (nativeShell), Catalogar em NativeSheet com quickFields, Ficha da Obra modular em seções registradas (workSections) com edição em folha nativa, Estante com NativeStepper digitável/acelerado, swipe com guarda de borda (28 px), pull-to-refresh e Visões Salvas locais, além de Toast/Desfazer unificados e limpeza de CSS morto.',
    highlights: [
      'Fundação e primitivos nativos (Fases 3A–3D): tokens de espaço/tipografia/mola, fontes self-hosted offline, háptica respeitando prefers-reduced-motion, Laboratório de interruptores, aparência local por aparelho e Shell Nativo opcional (nativeShell).',
      'Catalogar (4A): busca primeiro + NativeSheet de confirmação e cadastro manual com status sem pré-seleção, avaliação por 5 critérios (44×44 px), registro quickFields e Desfazer.',
      'Ficha da Obra (4B): cabeçalho editorial com barra compacta ao rolar, seções registradas com code-splitting (workSections), edição em NativeSheet, transição capa → ficha opcional (nativeCoverTransition) e comandos contextuais na Paleta.',
      'Estante e polimento global (4C–4D): NativeStepper com toque para digitar e repetição acelerada, swipe sem conflito com a borda esquerda (28 px), menu de contexto, pull-to-refresh, Visões Salvas locais, zero campos numéricos crus e Toast/Desfazer unificados.',
    ],
  },
  {
    version: '2.7.2',
    codename: '',
    label: 'v2.7.2',
    releaseType: 'patch',
    date: '2026-11',
    summary:
      'OmniPrism v2.7.2: libera explicitamente todos os hosts de capa interceptados pelo Service Worker em connect-src (CSP), restringe o CacheFirst do Supabase no Workbox apenas ao bucket público covers (impedindo cache indevido de /rest/v1 e /auth/v1), preserva URLs protocol-relative no sync e exibe o rótulo correto do domínio nos cartazes editoriais de fallback.',
    highlights: [
      'Service Worker e CSP alinhados: todos os hosts de capa interceptados pelo Workbox (IGDB, RAWG, Steam, TMDB, AniList, MAL, OpenLibrary, Google Books, Wikimedia, iTunes/mzstatic) foram liberados explicitamente em connect-src sem curingas amplos.',
      'Sync protegido contra cache obsoleto: o Workbox não intercepta mais /rest/v1/* nem /auth/v1/* do Supabase, cacheando apenas objetos públicos em /storage/v1/object/public/covers/*.',
      'Preservação de URLs de capa protocol-relative (//...) durante o sync e restauração de coverSources quando o array vier vazio.',
      'Cartazes editoriais de fallback agora exibem o tipo real da obra (JOGO, LIVRO, MANGÁ, ÁLBUM, FILME etc.).',
    ],
  },
  {
    version: '2.7.1',
    codename: '',
    label: 'v2.7.1',
    releaseType: 'patch',
    date: '2026-11',
    summary:
      'OmniPrism v2.7.1 ("Conexão Confiável"): auto-configuração do Supabase via /api/config sem digitar chaves nos aparelhos, sessão persistente com renovação silenciosa e avisos claros, sincronização bidirecional entre PC e celular com fila offline, retry exponencial, tombstones (deleted_at) com modo compatível pré-SQL, resumo e snapshot automático na 1ª conexão, capas resilientes com cache segmentado por autenticação + retry no CoverImage e versão unificada em fonte única.',
    highlights: [
      'Auto-configuração pública do Supabase via /api/config (apenas { supabaseUrl, supabaseAnonKey }, nunca chaves privilegiadas), salva localmente para uso offline, com entrada manual recolhida em Avançado.',
      'Sessão persistente com reinscrição automática de onAuthStateChange, tolerância offline, renovação silenciosa ao voltar ao foco e avisos claros em português se a sessão expirar.',
      'Sincronização bidirecional confiável (independente do Realtime) com fila offline persistente, retry exponencial, tombstones via deleted_at com fallback automático pré-SQL, proteção de obras sem updated_at (contam como mais antigas) e resumo + snapshot automático na 1ª conexão de um segundo aparelho.',
      'Capas confiáveis: estado de autenticação na chave de cache da busca, aviso "Entre para carregar capas" quando deslogado, correção do coverUrl duplicado em useBacklog.js preservando capa manual, retry automático no CoverImage e hosts de capa explícitos no CSP img-src e no Workbox.',
      'Versão unificada em fonte única (src/config/appVersion.js) refletida em package.json, version.json, backup, Início, Perfil e Diagnóstico.',
    ],
  },
  {
    version: '2.4.0',
    codename: '',
    label: 'v2.4.0',
    releaseType: 'minor',
    date: '2026-11',
    summary:
      'OmniPrism v2.4.0 ("Refino & Profundidade"): modelo único de avaliação 5 estrelas (0.5 a 5.0) + marca Obra da vida + 5 critérios opcionais por domínio, migrações aditivas com snapshot automático no IndexedDB, busca progressiva 250 ms com streaming por fonte, direção de arte limpa (capas protagonistas, 2 raios, alvos >= 44 px), catalogação enxuta com alerta de duplicatas, escopos de franquia (Linha Principal vs Universo Completo), hierarquia musical SOUND (Banda -> Discografia -> Álbuns/EPs/Singles -> Faixas), Página de Entidade clicável, Curador por domínio e Diagnóstico local.',
    highlights: [
      'Avaliação unificada 5 estrelas com meia estrela (0.5 a 5.0, escala interna 0–100), marca opcional "Obra da vida" (compatível com o antigo 11 de Games) e avaliação inteligente opcional por 5 critérios específicos por domínio (20% / 1 estrela cada) com sobrescrita manual livre.',
      'IndexedDB com migrações aditivas versionadas e snapshot automático antes de migrar e antes de restaurar backup no modo Mesclar, Error Boundary global com exportação de backup de emergência, auditoria de segurança (docs/SEGURANCA.md) e rascunhos SQL locais de RLS para revisão.',
      'Busca progressiva (debounce 250 ms, AbortController, catálogo local primeiro, streaming por fonte sem travar em MusicBrainz/Wikidata e histórico local), imagens lazy/async em proporção fixa (2:3 e 1:1), paginação incremental >200 itens com IntersectionObserver, code-splitting e banner discreto de atualização PWA.',
      'Direção de arte editorial (docs/DESIGN.md): capas limpas sem pílulas poluentes, 2 valores de raio, alvos de toque >= 44 px, serifa apenas em títulos de obra/tela, números tabulares e fim de caixas vazias pesadas e card dentro de card.',
      'Catalogação search-first com folha rápida enxuta e alerta de duplicatas; escopos de franquia (Linha Principal vs Universo Completo) para Cinema, Livros e Games; hierarquia musical SOUND (Banda -> Discografia -> Lançamentos -> Faixas); Página de Entidade clicável (Autor, Diretor, Elenco, Estúdio, Banda); Acervo com folha única "Filtrar" e Desfazer em lote.',
      'Home com faixa "Em andamento" cross-domain + Curador (OracleWidget) adaptado ao domínio ativo, e Perfil com acesso rápido à Central de Backup, Novidades da versão e Configurações > Diagnóstico (versão, catálogo, storage, status das fontes e log local copiável dos últimos 50 erros sem envio externo).',
    ],
  },
  {
    version: '2.3.3',
    codename: '',
    label: 'v2.3.3',
    releaseType: 'patch',
    date: '2026-11',
    summary:
      'OmniPrism v2.3.3: CSP completa para os 4 domínios (Cinema, Leitura, Games e Música), proxy autenticado Cloudflare Pages Functions (/api/tmdb/*, /api/omdb e /api/status) com cache de borda e fallback transparente para chave local, painel Status das APIs em Configurações e suíte de testes de segurança dos dados.',
    highlights: [
      'CSP (public/_headers) atualizada apenas com os hosts ausentes de Leitura, Games, Música e Google Drive (itunes.apple.com, musicbrainz.org, openlibrary.org, www.googleapis.com, www.cheapshark.com, www.freetogame.com e coverartarchive.org), protegida por teste automatizado contra regressões.',
      'Proxy autenticado em Cloudflare Pages Functions (functions/api/) para TMDB (/api/tmdb/* com allowlist estrita), OMDb (/api/omdb) e diagnóstico (/api/status), validando Bearer token do Supabase, injetando chaves apenas no servidor e aplicando cache em caches.default (10 min busca / 24h detalhes).',
      'Fallback resiliente no cliente: com sessão Supabase ativa usa /api/... automaticamente; em 401/404/5xx, sem sessão ou em desenvolvimento, mantém chave local/VITE_ sem quebrar o app.',
      'Novo painel "Status das APIs" em Configurações (Dados & APIs) com indicador por fonte, latência em ms, botão Testar e estado "Configurado no servidor" para TMDB e OMDb, sem exibir chaves nem emojis.',
      'Testes dedicados de segurança dos dados garantindo que sync com nuvem vazia ou erro de rede nunca apaga obras locais e que backup/restauração preserva os 4 domínios, progress_data e track_ratings.',
    ],
  },
  {
    version: '1.3.0',
    codename: 'Lumière',
    label: 'v1.3.0 · Lumière',
    releaseType: 'minor',
    date: '2026-11',
    summary:
      'Cine Códice v1.3.0 Lumière: Cinema Moderno, Motor Visual OKLCH (Dark, White, Sepia + Harmonização de Cor de Fundo sem presets antigos), PWA Instalável com Cache LRU de 80 MB, Criptografia AES-GCM (.ccodex), Backup Google Drive, Paleta Adaptativa por Obra, Episódios Paginados de Anime Longo (One Piece), Radar de Franquias vs. Universos com Progresso Determinístico, Streaming no Brasil, Métricas Zero-Scroll e Perfil Editorial Letterboxd/Serializd com Histograma de Notas.',
    highlights: [
      'Motor de Temas OKLCH ("Cinema Moderno") com 3 modos base (Dark, White, Sepia) e harmonização matemática da cor de fundo (bgTintColor) gerando 5 variáveis derivadas (--bg-canvas 10%, --bg-surface 14%, --bg-elevated 18%, --border-hairline 14% e acento com contraste WCAG 2.2 AA >= 4.5:1), eliminando os 21 presets antigos e padronizando o vocabulário para "Catálogo".',
      'PWA Nativo Instalável para PC e Android (manifest standalone, atalhos rápidos e ícones maskable) com cache de pôsteres limitado a 80 MB (LRU com descarte automático de excessos) e banner não-intrusivo de instalação.',
      'Sistema de Backup Criptografado (.ccodex) com compressão GZIP nativa, criptografia PBKDF2 (150.000 iterações SHA-256) + AES-GCM 256-bit, exclusão de Base64 em pôsteres e integração com Google Drive (drive.appdata), mantendo compatibilidade 100% com backups .json.',
      'Página da Obra Imersiva com Paleta Adaptativa extraída do pôster/backdrop (--work-accent, --work-glow e fundo atmosférico com blur 32px), episódios reais paginados em blocos de 100 da Jikan com títulos, datas e selos de Filler (One Piece) com salto rápido "Ir para o ep. #", e selos de crítica comparativos (Sintonia Total, Obra-Prima Consensual, Você Amou Mais que o Público, Mais Exigente que a Crítica).',
      'Franquias de Filmes vs. Universos de Séries/Animes com cálculo exato de progresso (X/Y obras · Z% concluído), provedores de Streaming no Brasil (Netflix, Prime, Max, Disney+, Crunchyroll, etc.) e distinção visual imediata nos cards do catálogo por formato e minutagem.',
      'Dashboard de Métricas Compactas Zero-Scroll em 2 dobras máximas, Início refinada com resumo de catálogo vivo e título do próximo episódio no Hero, e Perfil Editorial estilo Letterboxd/Serializd com avatar quadrado arredondado (rounded-2xl), vitrine Top 4 limpa, grade de Atividade Recente e Histograma de Notas (0–100).',
    ],
  },
  {
    version: '1.2.0',
    codename: 'Lumière',
    label: 'v1.2.0 · Lumière',
    releaseType: 'minor',
    date: '2026-11',
    summary:
      'Cine Códice v1.2.0 Lumière: Design Editorial Cinematográfico, Página Completa da Obra (WorkDetailPage sem formulários abertos no modo leitura), IndexedDB Relacional Estruturado (5 stores com snapshot prévio), isolamento total de rascunhos sem vazamento de sinopse, busca automática de temporadas para séries/animes destravando T1..TN, pôsteres 2:3 reais nas sugestões, Home sem duplicação, Métricas acumuladas em horas/episódios/décadas e Perfil com vitrine Top 4 Favoritos, avatar customizável e remoção física do código social legado.',
    highlights: [
      'Banco relacional local em IndexedDB (cine_codice_relational_v2) com 5 stores estruturadas (works, season_progress, episode_reviews, sessions_log, api_cache) e migração idempotente com snapshot prévio obrigatório.',
      'Isolamento completo entre rascunhos de catalogação (fim do vazamento de sinopse), busca automática de temporadas via TMDB/TVmaze/AniList destravando T1→T2→T3+ e auto-mapeamento de gêneros para Atmosfera & Tags.',
      'Página Completa da Obra (WorkDetailPage.jsx) em design editorial cinematográfico com Hero widescreen, pôster 2:3, 3 abas limpas (Visão Geral, Temporadas & Episódios, Cenas & Diário) e zero inputs abertos no modo leitura.',
      'Pôsteres 2:3 reais nas sugestões curadas com cache no IndexedDB e skeleton shimmer, Home sem duplicação entre Hero e trilho Continuar Assistindo e progresso honesto sem 0% falso.',
      'Painel de Métricas redesenhado em Bento Grid Editorial com foco em Horas Assistidas, Dias Equivalentes de Cinema, Episódios Assistidos, Distribuição por Formato e Linha do Tempo por Década.',
      'Perfil Editorial com Vitrine Favoritos da Vida (Top 4), Avatar Customizável (foto 256×256 ou 8 emblemas cinematográficos), feed dinâmico de Últimas Cenas & Avaliações e remoção física definitiva do código social morto.',
    ],
  },
  {
    version: '1.1.0',
    codename: 'Lumière',
    label: 'v1.1.0 · Lumière',
    releaseType: 'minor',
    date: '2026-11',
    summary:
      'Cine Códice v1.1.0 Lumière: modo pessoal e privado (SOCIAL_ENABLED = false), fila de APIs com cache IndexedDB e ponte de IDs, OMDb (IMDb, Rotten Tomatoes e Metacritic), avaliação individual de episódios (0–100), radar de franquias com grafo automático AniList/Jikan/TMDB, Home em 4 estados com backfill de cenários e migração atômica sem nota 80 automática.',
    highlights: [
      'Infraestrutura de APIs com fila por provedor, controle de cota/429 (Retry-After), timeout, lote AniList com aliases, ponte canônica de IDs (tmdb/imdb/tvmaze/anilist/mal) e cache offline no IndexedDB.',
      'Integração OMDb (IMDb, Rotten Tomatoes e Metacritic) com contador diário, normalização 0–100 sem valores inventados, backdrops em segundo plano e painel "Sua Nota vs. Público".',
      'Avaliação por episódio (0–10 com passos de 0,5 internos em 0–100), tags/reações, gráfico e tabela acessíveis, alertas de falha de gravação (R11) e grafo automático de franquias para filmes, séries e animes.',
      'Home redesenhada com renderização local imediata, Hero nos 4 estados, pílulas de obras ativas, trilhos sob demanda e Cena Favorita (até 200 caracteres).',
      'Perfil renovado com banner dinâmico da obra ativa, métricas reais do acervo (Obras, Episódios/Horas sem durações inventadas e Média Geral), ocultação reversível das telas sociais e eliminação de termos residuais de livro.',
      'Migração atômica v1.0.0 → v1.1.0 com snapshot prévio verificado e fim da criação automática da nota padrão 80.',
    ],
  },
  {
    version: '1.0.0',
    codename: 'Lumière',
    label: 'v1.0.0 · Lumière',
    releaseType: 'major',
    date: '2026-11',
    summary:
      'Cine Códice v1.0.0 Lumière: Cinemateca física curada para filmes, séries e animes com agregador multi-fonte (AniList, MAL, TVmaze, TMDB, IMDb, Wikidata, Internet Archive), controle tátil de minutagem e episódios/fillers, radar cronológico de sagas, DNA do Espectador em 8 dimensões, bilhetes PNG e Blindagem Tripla.',
    highlights: [
      'Agregador multi-fonte gratuito com cache IndexedDB de 7 dias, timeout de 8s, deduplificação e falha isolada.',
      'Controle tátil para filmes (01:14:20 / 02:28:00, +15/+30 min, Rewatch #N, Legendado/Dublado/Original/IMAX/4K) e séries/animes (Temp. X/Y · Ep. Z/W, +1 Ep, +3 Eps, +1 Temp, grade de episódios com arcos e fillers).',
      'Radar de Franquias, Sagas & Ordem Cronológica com + Catalogar em 1 toque.',
      'DNA do Espectador em 8 dimensões com nota ponderada determinística, Roleta com filtro de tempo (25 min / 50 min / 2h+), Bilhete de Cinema PNG e Cine Wrapped PNG.',
      'Blindagem Tripla (storage.persist, espelho LZW sem Base64 e backup SHA-256) + Importador Letterboxd/IMDb/MyAnimeList.',
    ],
  },
];

export function formatReleaseBadge(release = CODICE_RELEASE) {
  const baseLabel =
    release.label ||
    (release.codename ? `v${release.version} · ${release.codename}` : `v${release.version}`);
  return `OmniPrism ${baseLabel}`;
}
