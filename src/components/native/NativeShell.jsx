import {
  AlertTriangle,
  BarChart2,
  BookOpen,
  ChevronLeft,
  Cloud,
  CloudOff,
  Film,
  Gamepad2,
  Home,
  Library,
  Music,
  RefreshCw,
  Search,
  User,
  WifiOff,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { OMNIPRISM_DOMAINS } from '../../config/domainConfig.js';
import { hapticTap } from '../../lib/haptics.js';
import { OmniLogo } from '../OmniLogo.jsx';
import { NativeLargeTitleHeader } from './NativeLargeTitleHeader.jsx';
import { NativeTabBar } from './NativeTabBar.jsx';
import { shouldReduceNativeMotion } from './nativeHelpers.js';
import {
  NATIVE_SHELL_DESTINATIONS,
  evaluateEdgeSwipeBack,
  resolveCloudStatusMeta,
  resolveNativeShellScreenMeta,
} from './shellHelpers.js';

const NAV_ICONS = {
  Home,
  Library,
  BookOpen,
  BarChart2,
  User,
};

const WORLD_ICONS = {
  cinema: Film,
  reading: BookOpen,
  games: Gamepad2,
  music: Music,
};

function CloudStatusIcon({ statusKey }) {
  if (statusKey === 'syncing') {
    return <RefreshCw className="h-4 w-4" strokeWidth={1.5} />;
  }
  if (statusKey === 'expired' || statusKey === 'error') {
    return <AlertTriangle className="h-4 w-4" strokeWidth={1.5} />;
  }
  if (statusKey === 'offline') {
    return <WifiOff className="h-4 w-4" strokeWidth={1.5} />;
  }
  if (statusKey === 'local') {
    return <CloudOff className="h-4 w-4" strokeWidth={1.5} />;
  }
  return <Cloud className="h-4 w-4" strokeWidth={1.5} />;
}

export function NativeShell({
  activeTab = 'home',
  onChangeTab,
  activeDomain = 'cinema',
  activeDomainMeta = null,
  onSelectDomain,
  cloudSyncState = {},
  onOpenCloudModal,
  onOpenCommandPalette = null,
  showCommandPaletteButton = true,
  canGoBack = false,
  onNavigateBack = null,
  reducedMotion = null,
  headerAlerts = null,
  children,
}) {
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [edgeSwipe, setEdgeSwipe] = useState({ active: false, progress: 0, offsetX: 0 });
  const swipeOriginRef = useRef(null);
  const isReduced = shouldReduceNativeMotion(reducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return undefined;
    const vv = window.visualViewport;
    const checkKeyboard = () => {
      const diff = window.innerHeight - vv.height;
      setKeyboardOpen(diff > 130);
    };
    vv.addEventListener('resize', checkKeyboard);
    checkKeyboard();
    return () => vv.removeEventListener('resize', checkKeyboard);
  }, []);

  const navItems = useMemo(
    () =>
      NATIVE_SHELL_DESTINATIONS.map((dest) => ({
        id: dest.id,
        label: dest.label,
        icon: NAV_ICONS[dest.iconName] || Home,
      })),
    []
  );

  const screenMeta = useMemo(
    () => resolveNativeShellScreenMeta(activeTab, activeDomainMeta),
    [activeTab, activeDomainMeta]
  );

  const cloudMeta = useMemo(
    () => resolveCloudStatusMeta(cloudSyncState),
    [cloudSyncState]
  );

  const handleTouchStart = (e) => {
    if (!canGoBack || e.touches.length !== 1) return;
    const t = e.touches[0];
    swipeOriginRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchMove = (e) => {
    if (!swipeOriginRef.current || e.touches.length !== 1) return;
    const t = e.touches[0];
    const result = evaluateEdgeSwipeBack({
      startX: swipeOriginRef.current.x,
      startY: swipeOriginRef.current.y,
      currentX: t.clientX,
      currentY: t.clientY,
      canGoBack,
    });
    if (result.active) {
      setEdgeSwipe(result);
    } else if (edgeSwipe.active) {
      setEdgeSwipe({ active: false, progress: 0, offsetX: 0 });
    }
  };

  const handleTouchEnd = () => {
    if (!swipeOriginRef.current) return;
    const shouldGoBack = edgeSwipe.active && edgeSwipe.shouldTrigger;
    swipeOriginRef.current = null;
    setEdgeSwipe({ active: false, progress: 0, offsetX: 0 });
    if (shouldGoBack) {
      hapticTap();
      onNavigateBack?.();
    }
  };

  const cloudToneColor =
    cloudMeta.tone === 'danger'
      ? 'var(--native-danger)'
      : cloudMeta.tone === 'warning'
        ? 'var(--native-warning)'
        : cloudMeta.tone === 'success' || cloudMeta.tone === 'accent'
          ? 'var(--native-accent)'
          : 'var(--native-text-secondary)';

  return (
    <div
      data-native-shell="true"
      data-native-domain={activeDomain}
      data-reduced-motion={isReduced ? 'true' : 'false'}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="native-ui relative z-10 min-h-screen w-full lg:flex"
      style={{
        backgroundColor: 'var(--native-surface-canvas)',
        color: 'var(--native-text-primary)',
      }}
    >
      {/* Indicador sutil do gesto de voltar pela borda esquerda */}
      {edgeSwipe.active && (
        <div
          aria-hidden="true"
          data-native-edge-back-indicator="true"
          className="pointer-events-none fixed left-2 top-1/2 z-50 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full"
          style={{
            backgroundColor: 'var(--native-surface-elevated)',
            color: 'var(--native-accent)',
            border: 'var(--native-divider-width) solid var(--native-separator)',
            boxShadow: 'var(--native-shadow-popover)',
            opacity: Math.max(0.4, edgeSwipe.progress),
            transform: isReduced
              ? 'translateY(-50%)'
              : `translate(${Math.min(20, Math.round(edgeSwipe.offsetX * 0.2))}px, -50%)`,
          }}
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2} />
        </div>
      )}

      {/* Barra Lateral em Telas Largas (>= lg / 1024px) */}
      <aside
        aria-label="Navegação lateral OmniPrism"
        data-native-sidebar="true"
        className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:justify-between lg:overflow-y-auto lg:p-4"
        style={{
          backgroundColor: 'var(--native-surface-grouped)',
          borderRight: 'var(--native-divider-width) solid var(--native-separator)',
        }}
      >
        <div className="space-y-6">
          {/* Marca + Atalho de Busca/Paleta */}
          <div className="flex items-center justify-between gap-2 px-1">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onChangeTab?.('home');
              }}
              aria-label="Ir para Início OmniPrism"
              className="native-touch-target inline-flex min-h-[44px] items-center gap-2.5 rounded-[12px] px-2 text-left"
              style={{ color: 'var(--native-text-primary)' }}
            >
              <OmniLogo size={22} />
              <span className="native-headline">OmniPrism</span>
            </button>

            {showCommandPaletteButton && typeof onOpenCommandPalette === 'function' && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onOpenCommandPalette();
                }}
                aria-label="Abrir busca rápida e paleta de comandos"
                title="Paleta de comandos (Ctrl/Cmd+K)"
                className="native-touch-target flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[12px]"
                style={{
                  backgroundColor: 'var(--native-surface-fill)',
                  color: 'var(--native-text-secondary)',
                }}
              >
                <Search className="h-4 w-4" strokeWidth={1.5} />
              </button>
            )}
          </div>

          {/* 5 Destinos principais (Início · Estante · Biblioteca · Métricas · Perfil) */}
          <nav aria-label="Destinos principais" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onChangeTab?.(item.id);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className="native-touch-target native-callout flex min-h-[44px] w-full items-center gap-3 rounded-[12px] px-3 text-left font-medium"
                  style={{
                    backgroundColor: isActive ? 'var(--native-accent-soft)' : 'transparent',
                    color: isActive
                      ? 'var(--native-accent)'
                      : 'var(--native-text-primary)',
                  }}
                >
                  <Icon className="h-5 w-5 shrink-0" strokeWidth={isActive ? 2 : 1.5} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Seletor de 4 Mundos (apenas barra lateral desktop; mobile usa a faixa única da tela) */}
          <div className="space-y-1.5">
            <p
              className="native-caption px-3 font-semibold uppercase tracking-wider"
              style={{ color: 'var(--native-text-tertiary)' }}
            >
              Mundos
            </p>
            <div role="tablist" aria-label="Trocar mundo ativo" className="space-y-1">
              {OMNIPRISM_DOMAINS.map((domain) => {
                const WIcon = WORLD_ICONS[domain.id] || Film;
                const isActive = activeDomain === domain.id;
                return (
                  <button
                    key={domain.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      hapticTap();
                      onSelectDomain?.(domain.id);
                    }}
                    className="native-touch-target native-subhead flex min-h-[44px] w-full items-center gap-3 rounded-[12px] px-3 text-left font-medium"
                    style={{
                      backgroundColor: isActive ? 'var(--native-accent)' : 'transparent',
                      color: isActive
                        ? 'var(--native-accent-contrast)'
                        : 'var(--native-text-secondary)',
                    }}
                  >
                    <WIcon className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                    <span className="truncate">{domain.tabLabel || domain.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Rodapé enxuto da barra lateral: apenas indicador discreto de nuvem (configurações vivem em Perfil → engrenagem) */}
        <div
          className="mt-6 pt-4"
          style={{ borderTop: 'var(--native-divider-width) solid var(--native-separator)' }}
        >
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onOpenCloudModal?.();
            }}
            aria-label={cloudMeta.ariaLabel}
            className="native-touch-target native-footnote flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[12px] px-3 text-left font-medium"
            style={{
              backgroundColor: 'var(--native-surface-fill)',
              color: 'var(--native-text-primary)',
            }}
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <span style={{ color: cloudToneColor }}>
                <CloudStatusIcon statusKey={cloudMeta.key} />
              </span>
              <span className="truncate">{cloudMeta.shortLabel}</span>
            </span>
          </button>
        </div>
      </aside>

      {/* Área Principal (Mobile + Desktop) */}
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <NativeLargeTitleHeader
          title={screenMeta.title}
          subtitle={screenMeta.subtitle}
          hideLargeTitle={activeTab === 'list'}
          reducedMotion={isReduced}
          leading={
            canGoBack && typeof onNavigateBack === 'function' ? (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onNavigateBack();
                }}
                aria-label="Voltar"
                className="native-touch-target native-callout inline-flex min-h-[44px] min-w-[44px] items-center gap-0.5 rounded-[12px] pr-2 font-medium"
                style={{ color: 'var(--native-accent)' }}
              >
                <ChevronLeft className="h-5 w-5" strokeWidth={2} />
                <span>Voltar</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onChangeTab?.('home');
                }}
                aria-label="Início OmniPrism"
                className="native-touch-target inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[12px] lg:hidden"
                style={{ color: 'var(--native-text-primary)' }}
              >
                <OmniLogo size={22} />
              </button>
            )
          }
          trailing={
            <div className="flex items-center gap-1">
              {showCommandPaletteButton && typeof onOpenCommandPalette === 'function' && (
                <button
                  type="button"
                  data-testid="shell-quick-search-btn"
                  onClick={() => {
                    hapticTap();
                    onOpenCommandPalette();
                  }}
                  aria-label="Buscar e abrir paleta de comandos"
                  className="native-touch-target flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[12px]"
                  style={{ color: 'var(--native-text-secondary)' }}
                >
                  <Search className="h-5 w-5" strokeWidth={1.5} />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onOpenCloudModal?.();
                }}
                aria-label={cloudMeta.ariaLabel}
                className="native-touch-target relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[12px]"
                style={{ color: cloudToneColor }}
              >
                <CloudStatusIcon statusKey={cloudMeta.key} />
                {cloudMeta.badgeCount > 0 && (
                  <span
                    className="native-caption native-tabular absolute right-1 top-1 flex min-w-[16px] items-center justify-center rounded-full px-1 font-semibold leading-4"
                    style={{
                      backgroundColor: 'var(--native-accent)',
                      color: 'var(--native-accent-contrast)',
                    }}
                  >
                    {cloudMeta.badgeCount}
                  </span>
                )}
              </button>
            </div>
          }
        />

        {headerAlerts}

        <div
          className="mx-auto w-full max-w-md flex-1 md:max-w-2xl lg:max-w-4xl"
          style={{
            paddingBottom: keyboardOpen
              ? 'var(--native-space-4)'
              : 'calc(5rem + var(--native-safe-bottom))',
          }}
        >
          {children}
        </div>

        {/* Barra de abas inferior no mobile (oculta em telas largas ou com teclado aberto) */}
        {!keyboardOpen && (
          <div className="lg:hidden">
            <NativeTabBar
              items={navItems}
              activeId={activeTab}
              onSelect={(next) => onChangeTab?.(next)}
              reducedMotion={isReduced}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default NativeShell;
