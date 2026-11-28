import {
  AlertCircle,
  BookOpen,
  Check,
  Film,
  Gamepad2,
  Home,
  Library,
  Music,
  Pencil,
  PlusCircle,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { OMNIPRISM_DOMAINS } from '../../config/domainConfig.js';
import { buildHarmonizedThemeVars } from '../../utils/themeTokens.js';
import { NativeContextMenu } from './NativeContextMenu.jsx';
import { NativeEmptyState } from './NativeEmptyState.jsx';
import { NativeGroupedList, NativeRow } from './NativeGroupedList.jsx';
import { NativeLargeTitleHeader } from './NativeLargeTitleHeader.jsx';
import { NativePullToRefresh } from './NativePullToRefresh.jsx';
import { NativeSegmentedControl } from './NativeSegmentedControl.jsx';
import { NativeSheet } from './NativeSheet.jsx';
import { NativeSkeleton } from './NativeSkeleton.jsx';
import { NativeStepper } from './NativeStepper.jsx';
import { NativeSwipeActions } from './NativeSwipeActions.jsx';
import { NativeTabBar } from './NativeTabBar.jsx';
import { NativeToast } from './NativeToast.jsx';

export const GALLERY_SURFACE_MODES = [
  { value: 'dark', label: 'Dark' },
  { value: 'white', label: 'White' },
  { value: 'sepia', label: 'Sépia' },
];

export const GALLERY_DOMAIN_OPTIONS = [
  { value: 'cinema', label: 'Cinema', icon: Film },
  { value: 'reading', label: 'Leitura', icon: BookOpen },
  { value: 'games', label: 'Games', icon: Gamepad2 },
  { value: 'music', label: 'Música', icon: Music },
];

const DEMO_TABS = [
  { id: 'home', label: 'Início', icon: Home },
  { id: 'list', label: 'Catálogo', icon: Library },
  { id: 'add', label: 'Catalogar', icon: PlusCircle },
  { id: 'stats', label: 'Panorama', icon: Sparkles },
  { id: 'profile', label: 'Perfil', icon: User },
];

export const GALLERY_SCREEN_STATE_MODES = [
  { value: 'empty', label: 'Vazio' },
  { value: 'loading', label: 'Carregando' },
  { value: 'error', label: 'Erro' },
];

const GALLERY_SCREEN_SAMPLES = [
  {
    id: 'home',
    label: 'Início',
    emptyTitle: 'Nada em andamento agora',
    emptyDescription: 'Escolha uma obra da fila ou busque algo novo para começar.',
    errorTitle: 'Não foi possível atualizar o painel',
    errorDescription: 'Seus registros locais continuam disponíveis offline.',
    skeletonVariant: 'card',
  },
  {
    id: 'list',
    label: 'Estante',
    emptyTitle: 'Nenhuma obra encontrada neste filtro',
    emptyDescription: 'Limpe os filtros ativos ou salve uma nova visão da estante.',
    errorTitle: 'Falha ao sincronizar a estante',
    errorDescription: 'As alterações locais permanecem seguras e na fila de sincronização.',
    skeletonVariant: 'cover',
  },
  {
    id: 'add',
    label: 'Catalogar',
    emptyTitle: 'Busque por título, criador ou ISBN',
    emptyDescription: 'O catálogo local responde primeiro, mesmo sem conexão.',
    errorTitle: 'Busca online indisponível no momento',
    errorDescription: 'Você ainda pode cadastrar manualmente ou usar resultados locais.',
    skeletonVariant: 'row',
  },
  {
    id: 'detail',
    label: 'Ficha da Obra',
    emptyTitle: 'Sem notas nem sessões registradas ainda',
    emptyDescription: 'Toque em Editar para registrar avaliação, progresso ou citações.',
    errorTitle: 'Não foi possível carregar dados externos',
    errorDescription: 'Sua ficha local continua intacta e editável.',
    skeletonVariant: 'row',
  },
  {
    id: 'stats',
    label: 'Métricas',
    emptyTitle: 'Sem métricas neste mundo ainda',
    emptyDescription: 'Catalogue e conclua obras para acompanhar horas, médias e rankings.',
    errorTitle: 'Não foi possível gerar o resumo visual',
    errorDescription: 'Tente novamente para exportar o card em PNG.',
    skeletonVariant: 'card',
  },
  {
    id: 'profile',
    label: 'Perfil',
    emptyTitle: 'Nenhuma obra fixada na vitrine Top 4',
    emptyDescription: 'Escolha seus quatro títulos favoritos de cada mundo.',
    errorTitle: 'Não foi possível verificar atualizações',
    errorDescription: 'Verifique a conexão e tente novamente em Configurações.',
    skeletonVariant: 'row',
  },
];

export function NativeGalleryDev({
  onClose = null,
  initialMode = 'dark',
  initialDomain = 'cinema',
  initialScreenState = 'empty',
}) {
  const [surfaceMode, setSurfaceMode] = useState(initialMode);
  const [worldId, setWorldId] = useState(initialDomain);
  const [headerCollapsed, setHeaderCollapsed] = useState(false);
  const [activeDemoTab, setActiveDemoTab] = useState('home');
  const [stepperValue, setStepperValue] = useState(12);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [swipeFeedback, setSwipeFeedback] = useState('');
  const [toastOpen, setToastOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [screenStateMode, setScreenStateMode] = useState(initialScreenState);
  const [sampleScreenId, setSampleScreenId] = useState('home');

  const activeScreenSample = useMemo(
    () => GALLERY_SCREEN_SAMPLES.find((s) => s.id === sampleScreenId) || GALLERY_SCREEN_SAMPLES[0],
    [sampleScreenId]
  );

  const domainMeta = useMemo(
    () => OMNIPRISM_DOMAINS.find((d) => d.id === worldId) || OMNIPRISM_DOMAINS[0],
    [worldId]
  );

  const previewStyle = useMemo(() => {
    const built = buildHarmonizedThemeVars(surfaceMode, domainMeta.tintHex);
    const v = built.vars;
    return {
      ...v,
      '--native-surface-canvas': v['--bg-canvas'],
      '--native-surface-grouped': v['--bg-surface'],
      '--native-surface-elevated': v['--bg-elevated'],
      '--native-surface-chrome-solid': v['--bg-canvas'],
      '--native-surface-chrome-translucent': `color-mix(in srgb, ${v['--bg-canvas']} 84%, transparent)`,
      '--native-text-primary': v['--text-primary'],
      '--native-text-secondary': v['--text-muted'],
      '--native-text-tertiary': v['--text-subtle'],
      '--native-text-on-accent': v['--accent-contrast'],
      '--native-separator': v['--border-hairline'],
      '--native-separator-opaque': v['--border-hairline'],
      '--native-accent': v['--accent-primary'],
      '--native-accent-contrast': v['--accent-contrast'],
      '--native-accent-soft': `color-mix(in srgb, ${v['--accent-primary']} 14%, transparent)`,
      '--native-surface-fill': `color-mix(in srgb, ${v['--text-primary']} 7%, transparent)`,
      '--native-surface-fill-strong': `color-mix(in srgb, ${v['--text-primary']} 13%, transparent)`,
      backgroundColor: v['--bg-canvas'],
      color: v['--text-primary'],
    };
  }, [surfaceMode, domainMeta]);

  const showUndoToast = (msg) => {
    setToastMessage(msg);
    setToastOpen(true);
  };

  return (
    <div
      data-native-gallery-dev="true"
      data-preview-mode={surfaceMode}
      data-native-domain={worldId}
      className="native-ui min-h-screen pb-24"
      style={previewStyle}
    >
      <NativeLargeTitleHeader
        title="Galeria Nativa"
        subtitle={`${domainMeta.label} · Modo ${surfaceMode}`}
        forceCollapsed={headerCollapsed}
        leading={
          typeof onClose === 'function' ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar galeria"
              className="native-touch-target inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[12px]"
              style={{ color: 'var(--native-accent)' }}
            >
              <X className="h-5 w-5" strokeWidth={1.5} />
            </button>
          ) : null
        }
        trailing={
          <button
            type="button"
            onClick={() => setHeaderCollapsed((prev) => !prev)}
            aria-label="Alternar título compacto"
            className="native-touch-target native-footnote inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[12px] px-2 font-medium"
            style={{ color: 'var(--native-accent)' }}
          >
            {headerCollapsed ? 'Expandir' : 'Encolher'}
          </button>
        }
      />

      <div className="mx-auto max-w-2xl space-y-6 px-4 pt-4">
        {/* Controles dos 3 modos de superficie e 4 mundos */}
        <section aria-label="Ambiente da galeria" className="space-y-3">
          <NativeSegmentedControl
            ariaLabel="Modo de superfície"
            options={GALLERY_SURFACE_MODES}
            value={surfaceMode}
            onChange={setSurfaceMode}
          />
          <NativeSegmentedControl
            ariaLabel="Mundo ativo"
            options={GALLERY_DOMAIN_OPTIONS.map((d) => ({ value: d.value, label: d.label }))}
            value={worldId}
            onChange={setWorldId}
          />
        </section>

        {/* Escala Tipografica */}
        <NativeGroupedList header="Tipografia & Números Tabulares">
          <NativeRow title="Large Title (34px)" detail="Título principal da tela" accessory="2.125rem" />
          <NativeRow title="Título de Obra Editorial" detail="Serifa reservada à obra" accessory={<span className="native-work-title font-semibold">Solaris</span>} />
          <NativeRow title="Progresso tabular" detail="Alinhamento numérico preciso" accessory="14 / 24" />
        </NativeGroupedList>

        {/* NativeStepper + NativeGroupedList + NativeRow */}
        <NativeGroupedList
          header="Lista Agrupada & Stepper"
          footer="Substitui qualquer input numérico cru por controle tátil >= 44×44 px."
        >
          <NativeRow
            icon={SlidersHorizontal}
            title="Episódios assistidos"
            detail="Controle tátil com teclado e vibração"
            accessory={
              <NativeStepper
                label="Episódios assistidos"
                value={stepperValue}
                min={0}
                max={99}
                onChange={setStepperValue}
              />
            }
          />
          <NativeRow
            icon={domainMeta.id === 'reading' ? BookOpen : domainMeta.id === 'games' ? Gamepad2 : domainMeta.id === 'music' ? Music : Film}
            title="Abrir Folha Nativa (NativeSheet)"
            detail="Alça, arrastar para fechar, Cancelar / Título / Salvar"
            showChevron
            onClick={() => setSheetOpen(true)}
          />
        </NativeGroupedList>

        {/* NativeSwipeActions */}
        <section aria-label="Ações por deslize" className="space-y-2">
          <h2
            className="native-footnote px-4 font-semibold uppercase tracking-wider"
            style={{ fontFamily: 'var(--native-font-sans)', color: 'var(--native-text-secondary)' }}
          >
            Deslizar para Ações (Concluir · Editar · Excluir com Desfazer)
          </h2>
          <NativeSwipeActions
            itemLabel="A Viagem de Chihiro"
            showInlineAccessibleActions
            onComplete={() => {
              setSwipeFeedback('Obra marcada como concluída');
              showUndoToast('Marcada como concluída');
            }}
            onEdit={() => setSwipeFeedback('Ação Editar acionada')}
            onDelete={() => setSwipeFeedback('Obra removida temporariamente')}
            onUndoDelete={() => setSwipeFeedback('Remoção desfeita com sucesso')}
          >
            <NativeRow
              icon={Film}
              title="A Viagem de Chihiro"
              detail={swipeFeedback || 'Deslize ou use os botões acessíveis ao lado'}
            />
          </NativeSwipeActions>
        </section>

        {/* NativeContextMenu */}
        <NativeGroupedList header="Menu Contextual (Pressionar e Segurar)">
          <div className="px-2 py-1">
            <NativeContextMenu
              triggerLabel="Menu de contexto da obra"
              items={[
                { id: 'complete', label: 'Marcar como concluído', icon: Check, onSelect: () => showUndoToast('Concluído via menu contextual') },
                { id: 'edit', label: 'Editar ficha', icon: Pencil, onSelect: () => setSheetOpen(true) },
                { id: 'delete', label: 'Remover do catálogo', icon: Trash2, destructive: true, onSelect: () => showUndoToast('Item removido') },
              ]}
            >
              <NativeRow title="Pressione e segure esta linha" detail="Ou toque no botão de menu à direita" />
            </NativeContextMenu>
          </div>
        </NativeGroupedList>

        {/* NativePullToRefresh */}
        <NativeGroupedList header="Puxar para Atualizar">
          <NativePullToRefresh
            showManualButton
            onRefresh={async () => {
              setRefreshCount((c) => c + 1);
              showUndoToast('Catálogo atualizado');
            }}
          >
            <NativeRow
              title="Lista sincronizável"
              detail={`Atualizações executadas: ${refreshCount}`}
              accessory={`${refreshCount}x`}
            />
          </NativePullToRefresh>
        </NativeGroupedList>

        {/* NativeEmptyState */}
        <NativeGroupedList header="Estado Vazio Limpo">
          <NativeEmptyState
            icon={Search}
            title={`Nada em ${domainMeta.shortLabel} ainda`}
            description="Busque uma obra para começar seu registro."
            actionLabel="Testar Toast com Desfazer"
            onAction={() => showUndoToast('Ação registrada no mundo ativo')}
          />
        </NativeGroupedList>

        {/* NativeSkeleton */}
        <section aria-label="Esqueletos de carregamento" className="space-y-3">
          <h2
            className="native-footnote px-4 font-semibold uppercase tracking-wider"
            style={{ fontFamily: 'var(--native-font-sans)', color: 'var(--native-text-secondary)' }}
          >
            Carregamento (NativeSkeleton)
          </h2>
          <NativeSkeleton variant="row" count={2} />
          <NativeSkeleton
            variant="cover"
            count={3}
            aspect={worldId === 'music' ? '1/1' : '2/3'}
          />
        </section>

        {/* NativeToast inline preview */}
        <section aria-label="Toast nativo" className="space-y-2">
          <h2
            className="native-footnote px-4 font-semibold uppercase tracking-wider"
            style={{ fontFamily: 'var(--native-font-sans)', color: 'var(--native-text-secondary)' }}
          >
            Toast com Desfazer
          </h2>
          <NativeToast
            open
            inline
            durationMs={0}
            tone="success"
            message="Progresso salvo (+1 episódio)"
            onUndo={() => setStepperValue((v) => Math.max(0, v - 1))}
            onDismiss={() => {}}
          />
        </section>

        {/* Estados das Telas Principais (Vazio, Carregando e Erro com dados de exemplo) */}
        <section
          aria-label="Estados das telas principais"
          data-gallery-screen-states="true"
          className="space-y-3"
        >
          <h2
            className="native-footnote px-4 font-semibold uppercase tracking-wider"
            style={{ fontFamily: 'var(--native-font-sans)', color: 'var(--native-text-secondary)' }}
          >
            Estados das Telas (Vazio · Carregando · Erro)
          </h2>

          <NativeSegmentedControl
            ariaLabel="Estado visual de exemplo"
            options={GALLERY_SCREEN_STATE_MODES}
            value={screenStateMode}
            onChange={setScreenStateMode}
          />

          <div
            role="group"
            aria-label="Escolher tela de exemplo"
            className="flex flex-wrap gap-2 px-1"
          >
            {GALLERY_SCREEN_SAMPLES.map((screen) => {
              const selected = screen.id === activeScreenSample.id;
              return (
                <button
                  key={screen.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSampleScreenId(screen.id)}
                  className="native-touch-target native-footnote inline-flex min-h-[44px] items-center justify-center rounded-[10px] px-3 font-medium"
                  style={{
                    backgroundColor: selected
                      ? 'var(--native-accent)'
                      : 'var(--native-surface-grouped)',
                    color: selected
                      ? 'var(--native-accent-contrast)'
                      : 'var(--native-text-primary)',
                    border: 'var(--native-divider-width) solid var(--native-separator)',
                  }}
                >
                  {screen.label}
                </button>
              );
            })}
          </div>

          <NativeGroupedList
            header={`${activeScreenSample.label} · ${
              screenStateMode === 'empty'
                ? 'Estado Vazio'
                : screenStateMode === 'loading'
                  ? 'Carregando'
                  : 'Estado de Erro'
            }`}
          >
            {screenStateMode === 'empty' && (
              <NativeEmptyState
                icon={Search}
                title={activeScreenSample.emptyTitle}
                description={activeScreenSample.emptyDescription}
                actionLabel="Simular ação com Desfazer"
                onAction={() =>
                  showUndoToast(`Ação executada em ${activeScreenSample.label}`)
                }
              />
            )}

            {screenStateMode === 'loading' && (
              <div className="p-4" aria-busy="true">
                <NativeSkeleton
                  variant={activeScreenSample.skeletonVariant}
                  count={activeScreenSample.skeletonVariant === 'cover' ? 3 : 2}
                  aspect={worldId === 'music' ? '1/1' : '2/3'}
                />
              </div>
            )}

            {screenStateMode === 'error' && (
              <NativeEmptyState
                icon={AlertCircle}
                title={activeScreenSample.errorTitle}
                description={activeScreenSample.errorDescription}
                actionLabel="Tentar novamente"
                onAction={() =>
                  showUndoToast(`Nova tentativa iniciada em ${activeScreenSample.label}`)
                }
              />
            )}
          </NativeGroupedList>
        </section>

        {/* NativeTabBar inline preview */}
        <section aria-label="Barra de abas nativa" className="space-y-2">
          <h2
            className="native-footnote px-4 font-semibold uppercase tracking-wider"
            style={{ fontFamily: 'var(--native-font-sans)', color: 'var(--native-text-secondary)' }}
          >
            Barra de Abas (máx. 5 destinos)
          </h2>
          <div
            className="overflow-hidden"
            style={{
              borderRadius: 'var(--native-radius-lg)',
              border: 'var(--native-divider-width) solid var(--native-separator)',
            }}
          >
            <NativeTabBar
              fixed={false}
              items={DEMO_TABS}
              activeId={activeDemoTab}
              onSelect={setActiveDemoTab}
            />
          </div>
        </section>
      </div>

      <NativeSheet
        isOpen={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Editar Progresso"
        onSave={() => {
          setSheetOpen(false);
          showUndoToast(`Progresso salvo: ${stepperValue}`);
        }}
      >
        <NativeGroupedList header="Ajuste rápido">
          <NativeRow
            title="Quantidade"
            accessory={
              <NativeStepper
                label="Quantidade na folha"
                value={stepperValue}
                min={0}
                max={99}
                onChange={setStepperValue}
              />
            }
          />
        </NativeGroupedList>
      </NativeSheet>

      <NativeToast
        open={toastOpen}
        tone="success"
        message={toastMessage}
        onUndo={() => setToastOpen(false)}
        onDismiss={() => setToastOpen(false)}
      />
    </div>
  );
}

export default NativeGalleryDev;
