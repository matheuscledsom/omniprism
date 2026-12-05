import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  EDGE_SWIPE_START_ZONE_PX,
  EDGE_SWIPE_TRIGGER_PX,
  NATIVE_SHELL_DESTINATIONS,
  NATIVE_SHELL_ENTRY_POINTS,
  evaluateEdgeSwipeBack,
  resolveCloudStatusMeta,
  resolveNativeShellScreenMeta,
} from '../src/components/native/shellHelpers.js';
import {
  DEFAULT_FEATURE_FLAGS,
  getFeatureFlags,
  isFeatureEnabled,
  resetFeatureFlagOverrides,
  setFeatureFlagOverride,
} from '../src/config/featureFlags.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';
let shellMod = null;

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('OMNIPRISM v2.8.0 — Fase 3C: Shell Nativo atras do interruptor nativeShell', () => {
  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-3c-'));
    const outfile = path.join(tmpDir, 'native-shell.mjs');
    await esbuild.build({
      entryPoints: [path.join(ROOT_DIR, 'src/components/native/NativeShell.jsx')],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      jsx: 'automatic',
      packages: 'external',
      logLevel: 'silent',
    });
    shellMod = await import(pathToFileURL(outfile).href);
  });

  after(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. mantem nativeShell LIGADO por padrao (v2.8.0 Fase 3A), alterna para Shell classico via sobrescrita local e preserva shell legado intacto', () => {
    const storage = createMemoryStorage();
    assert.equal(DEFAULT_FEATURE_FLAGS.nativeShell, true);
    assert.equal(isFeatureEnabled('nativeShell', storage), true);

    setFeatureFlagOverride('nativeShell', false, { storage, emitEvent: false });
    assert.equal(isFeatureEnabled('nativeShell', storage), false);
    assert.equal(getFeatureFlags(storage).nativeShell, false);

    resetFeatureFlagOverrides({ storage, emitEvent: false });
    assert.equal(isFeatureEnabled('nativeShell', storage), true);

    // Verifica ambos os caminhos (nativeShell ON e OFF) em App.jsx
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.jsx'), 'utf8');
    assert.match(appSrc, /const NativeShell = lazy\(/);
    assert.match(appSrc, /featureFlags\.nativeShell \?/);
    assert.match(appSrc, /data-legacy-shell="true"/);
    assert.match(appSrc, /\{legacyHeaderElement\}/);
    assert.match(appSrc, /<BottomNav/);
    assert.match(appSrc, /onOpenDiagnostics=\{handleOpenDiagnostics\}/);
    assert.match(appSrc, /onOpenBackupModal=\{\(\) => setBackupModalOpen\(true\)\}/);
    assert.match(appSrc, /onCheckPwaUpdate=\{handleCheckPwaUpdate\}/);
  });

  it('2. renderiza NativeShell completo com barra inferior unificada de 5 abas, barra lateral desktop, 4 mundos e nuvem discreta sem utilidades duplicadas', () => {
    const { NativeShell } = shellMod;
    assert.equal(NATIVE_SHELL_DESTINATIONS.length, 5);
    assert.deepEqual(NATIVE_SHELL_ENTRY_POINTS, [
      'profile',
      'cloud',
      'domainSwitch',
    ]);

    const html = renderToStaticMarkup(
      React.createElement(
        NativeShell,
        {
          activeTab: 'list',
          onChangeTab: () => {},
          activeDomain: 'reading',
          activeDomainMeta: { id: 'reading', label: 'Leitura & Acadêmico', shortLabel: 'Leitura' },
          onSelectDomain: () => {},
          cloudSyncState: { authenticated: true, offline: false, pendingCount: 2 },
          onOpenCloudModal: () => {},
          onOpenCommandPalette: () => {},
          canGoBack: true,
          onNavigateBack: () => {},
          reducedMotion: true,
        },
        React.createElement('div', null, 'Conteúdo da tela')
      )
    );

    // Shell nativo, cabecalho large-title, barra lateral desktop e tab bar mobile
    assert.match(html, /data-native-shell="true"/);
    assert.match(html, /data-native-domain="reading"/);
    assert.match(html, /data-native-header="large-title"/);
    assert.match(html, /data-native-sidebar="true"/);
    assert.match(html, /data-native-tabbar="true"/);
    assert.match(html, /data-reduced-motion="true"/);

    // Botao voltar quando canGoBack=true
    assert.match(html, />Voltar</);

    // Todos os 5 destinos unificados de navegacao
    for (const label of ['Início', 'Estante', 'Biblioteca', 'Métricas', 'Perfil']) {
      assert.ok(html.includes(label), `Destino ausente no NativeShell: ${label}`);
    }

    // Troca de dominio na barra lateral desktop (sem seletor fixo duplicado no header mobile)
    for (const world of ['Cinema', 'Livros', 'Games', 'Música']) {
      assert.ok(html.includes(world), `Mundo ausente no NativeShell: ${world}`);
    }

    // Indicador discreto de nuvem mantido e entradas duplicadas de configuracoes removidas do shell
    assert.ok(html.includes('Na fila (2)'));
    assert.equal(html.includes('Backup e Restauração'), false);
    assert.equal(html.includes('header-my-library-shortcut'), false);
    assert.ok(html.includes('Conteúdo da tela'));
  });

  it('3. valida gesto de voltar pela borda esquerda (edge-swipe back)', () => {
    assert.equal(EDGE_SWIPE_START_ZONE_PX, 28);
    assert.equal(EDGE_SWIPE_TRIGGER_PX, 72);

    // Inicia na borda esquerda e arrasta horizontalmente alem do limite
    const triggered = evaluateEdgeSwipeBack({
      startX: 12,
      startY: 220,
      currentX: 96,
      currentY: 230,
      canGoBack: true,
    });
    assert.equal(triggered.active, true);
    assert.equal(triggered.shouldTrigger, true);
    assert.equal(triggered.progress, 1);

    // Arraste parcial (ainda nao dispara)
    const partial = evaluateEdgeSwipeBack({
      startX: 10,
      startY: 220,
      currentX: 46,
      currentY: 225,
      canGoBack: true,
    });
    assert.equal(partial.active, true);
    assert.equal(partial.shouldTrigger, false);

    // Fora da borda esquerda (meio da tela) -> ignorado
    const midScreen = evaluateEdgeSwipeBack({
      startX: 120,
      startY: 220,
      currentX: 240,
      currentY: 220,
      canGoBack: true,
    });
    assert.equal(midScreen.active, false);

    // Rolagem vertical predominante -> ignorada
    const vertical = evaluateEdgeSwipeBack({
      startX: 8,
      startY: 200,
      currentX: 40,
      currentY: 320,
      canGoBack: true,
    });
    assert.equal(vertical.active, false);

    // Sem historico para voltar -> ignorado
    const cannotGoBack = evaluateEdgeSwipeBack({
      startX: 8,
      startY: 200,
      currentX: 110,
      currentY: 200,
      canGoBack: false,
    });
    assert.equal(cannotGoBack.active, false);
  });

  it('4. preserva todos os estados da nuvem e metadados das telas no shell nativo', () => {
    assert.equal(resolveCloudStatusMeta({ syncing: true }).shortLabel, 'Sincronizando...');
    assert.equal(resolveCloudStatusMeta({ firstSyncPreview: {} }).shortLabel, 'Confirmar 1ª sincronização');
    assert.equal(resolveCloudStatusMeta({ sessionExpired: true }).shortLabel, 'Sessão Expirada');
    assert.equal(
      resolveCloudStatusMeta({ authenticated: true, offline: true, pendingCount: 3 }).shortLabel,
      'Offline (3)'
    );
    assert.equal(
      resolveCloudStatusMeta({ authenticated: true, offline: true, pendingCount: 0 }).shortLabel,
      'Offline (Salvo local)'
    );
    assert.equal(
      resolveCloudStatusMeta({ authenticated: true, error: 'boom', pendingCount: 0 }).shortLabel,
      'Erro no sync'
    );
    assert.equal(
      resolveCloudStatusMeta({ authenticated: true, pendingCount: 0 }).shortLabel,
      'Sincronizado Supabase'
    );
    assert.equal(resolveCloudStatusMeta({ authenticated: false }).shortLabel, 'Local Offline');

    assert.equal(resolveNativeShellScreenMeta('home', { label: 'Cinema & Séries' }).title, 'Início');
    assert.equal(resolveNativeShellScreenMeta('list', { label: 'Games' }).title, 'Estante');
    assert.equal(resolveNativeShellScreenMeta('library', { label: 'Leitura' }).title, 'Biblioteca');
    assert.equal(resolveNativeShellScreenMeta('profile', { label: 'Música' }).title, 'Perfil');
  });
});
