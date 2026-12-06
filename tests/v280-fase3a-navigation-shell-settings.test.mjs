import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { domainConfig } from '../src/config/domainConfig.js';
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAGS_STORAGE_KEY,
  NATIVE_SHELL_DEFAULT_MIGRATION_KEY,
  getFeatureFlags,
  isFeatureEnabled,
  migrateLegacyNativeShellDefault,
  resetFeatureFlagOverrides,
  setFeatureFlagOverride,
} from '../src/config/featureFlags.js';
import { NATIVE_SHELL_DESTINATIONS } from '../src/components/native/shellHelpers.js';
import { HOME_MAX_ACTIVE_ITEMS, buildHomeInProgressStrip } from '../src/lib/homeEngine.js';
import {
  APP_FUNCTION_LOCATIONS,
  SETTINGS_GROUPS,
  resolveSettingsTabId,
  validateSettingsRegistry,
} from '../src/lib/settingsRegistry.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

async function bundleComponent(relPath, outName) {
  const outfile = path.join(tmpDir, `${outName}.mjs`);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, relPath)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    packages: 'external',
    logLevel: 'silent',
  });
  return import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
}

describe('OMNIPRISM v2.8.0 — Fase 3A: Shell Unificado, Barra de 5 Abas, Home/Estante Enxutas e Configurações Centralizadas', () => {
  let bottomNavMod = null;
  let nativeShellMod = null;
  let homeScreenMod = null;
  let settingsDrawerMod = null;

  before(async () => {
    const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
    fs.mkdirSync(cacheBase, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(cacheBase, 'omniprism-3a-'));
    [bottomNavMod, nativeShellMod, homeScreenMod, settingsDrawerMod] = await Promise.all([
      bundleComponent('src/components/BottomNav.jsx', 'bottom-nav'),
      bundleComponent('src/components/native/NativeShell.jsx', 'native-shell'),
      bundleComponent('src/screens/HomeScreen.jsx', 'home-screen'),
      bundleComponent('src/components/ProfileSettingsDrawer.jsx', 'settings-drawer'),
    ]);
  });

  after(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. unifica ordem e rótulos das 5 abas nos DOIS shells (NativeShell e BottomNav): Início · Estante · Biblioteca · Métricas · Perfil', () => {
    const expectedIds = ['home', 'list', 'library', 'stats', 'profile'];
    const expectedLabels = ['Início', 'Estante', 'Biblioteca', 'Métricas', 'Perfil'];

    assert.deepEqual(
      domainConfig.navigation.map((n) => n.id),
      expectedIds
    );
    assert.deepEqual(
      domainConfig.navigation.map((n) => n.label),
      expectedLabels
    );
    assert.deepEqual(
      NATIVE_SHELL_DESTINATIONS.map((n) => n.id),
      expectedIds
    );
    assert.deepEqual(
      NATIVE_SHELL_DESTINATIONS.map((n) => n.label),
      expectedLabels
    );
    assert.equal(domainConfig.ui.list.title, 'Estante');

    // SSR real do BottomNav (Shell clássico)
    const bottomHtml = renderToStaticMarkup(
      React.createElement(bottomNavMod.BottomNav, {
        activeTab: 'library',
        onChangeTab: () => {},
      })
    );
    let lastPos = -1;
    for (const label of expectedLabels) {
      const pos = bottomHtml.indexOf(label);
      assert.ok(pos > lastPos, `Ordem incorreta no BottomNav para "${label}"`);
      lastPos = pos;
    }
    assert.equal(bottomHtml.includes('Catalogar'), false);
    assert.equal(bottomHtml.includes('Catálogo'), false);

    // SSR real do NativeShell (Shell nativo)
    const nativeHtml = renderToStaticMarkup(
      React.createElement(
        nativeShellMod.NativeShell,
        {
          activeTab: 'list',
          onChangeTab: () => {},
          activeDomain: 'cinema',
          activeDomainMeta: { id: 'cinema', label: 'Cinema & Séries', shortLabel: 'Cinema' },
          onSelectDomain: () => {},
          cloudSyncState: { authenticated: false },
          onOpenCloudModal: () => {},
          onOpenCommandPalette: () => {},
          reducedMotion: true,
        },
        React.createElement('div', null, 'Estante')
      )
    );
    const tabBarStart = nativeHtml.indexOf('data-native-tabbar="true"');
    assert.ok(tabBarStart > 0);
    const tabBarSlice = nativeHtml.slice(tabBarStart);
    let nativePos = -1;
    for (const label of expectedLabels) {
      const pos = tabBarSlice.indexOf(label);
      assert.ok(pos > nativePos, `Ordem incorreta na NativeTabBar para "${label}"`);
      nativePos = pos;
    }
    assert.equal(tabBarSlice.includes('Catalogar'), false);
    assert.equal(tabBarSlice.includes('Catálogo'), false);

    // AddScreen mantém botão Voltar claro para a Estante e App.jsx carrega Biblioteca via lazy como aba de 1º nível
    const addSrc = readSrc('src/screens/AddScreen.jsx');
    const appSrc = readSrc('src/App.jsx');
    assert.match(addSrc, /data-testid="add-back-to-shelf-btn"/);
    assert.match(addSrc, />Voltar</);
    assert.match(appSrc, /activeTab === 'library'/);
    assert.match(appSrc, /const MyLibraryScreen = lazy\(/);
  });

  it('2. ativa nativeShell por padrão (true), migra valor legado false uma única vez e preserva escolha futura pelo Shell clássico', () => {
    assert.equal(DEFAULT_FEATURE_FLAGS.nativeShell, true);

    // Aparelho limpo -> nativeShell ON por padrão
    const freshStorage = createMemoryStorage();
    assert.equal(isFeatureEnabled('nativeShell', freshStorage), true);
    assert.equal(freshStorage.getItem(NATIVE_SHELL_DEFAULT_MIGRATION_KEY), '1');

    // Aparelho antigo com nativeShell: false salvo antes da Fase 3A -> migra uma única vez para true preservando outras flags
    const legacyStorage = createMemoryStorage({
      [FEATURE_FLAGS_STORAGE_KEY]: JSON.stringify({
        nativeShell: false,
        nativeCoverTransition: true,
      }),
    });
    const mig1 = migrateLegacyNativeShellDefault(legacyStorage);
    assert.equal(mig1.migrated, true);
    assert.equal(mig1.hadLegacyFalse, true);
    assert.equal(isFeatureEnabled('nativeShell', legacyStorage), true);
    assert.equal(isFeatureEnabled('nativeCoverTransition', legacyStorage), true);

    // Segunda execução da migração é no-op
    const mig2 = migrateLegacyNativeShellDefault(legacyStorage);
    assert.equal(mig2.migrated, false);

    // Usuário escolhe explicitamente voltar ao "Shell clássico" -> respeitado em futuras leituras
    setFeatureFlagOverride('nativeShell', false, { storage: legacyStorage, emitEvent: false });
    assert.equal(isFeatureEnabled('nativeShell', legacyStorage), false);
    assert.equal(getFeatureFlags(legacyStorage).nativeShell, false);

    // Reset volta ao padrão ON
    resetFeatureFlagOverrides({ storage: legacyStorage, emitEvent: false });
    assert.equal(isFeatureEnabled('nativeShell', legacyStorage), true);
  });

  it('3. remove seletor de mundo duplicado do header mobile e os atalhos redundantes do NativeShell; faixa única em Início/Estante/Métricas', () => {
    const shellSrc = readSrc('src/components/native/NativeShell.jsx');
    assert.equal(shellSrc.includes('NativeSegmentedControl'), false);
    assert.equal(shellSrc.includes('header-my-library-shortcut'), false);
    assert.equal(shellSrc.includes('sidebar-my-library-shortcut'), false);
    assert.equal(shellSrc.includes('utilityMenuItems'), false);
    assert.equal(shellSrc.includes('Backup e Restauração'), false);
    assert.equal(shellSrc.includes('Verificar atualização'), false);

    // Início, Estante e Métricas usam DomainSwitcherBar compact + includeAll
    for (const screenPath of [
      'src/screens/HomeScreen.jsx',
      'src/screens/ListScreen.jsx',
      'src/screens/StatsScreen.jsx',
    ]) {
      const src = readSrc(screenPath);
      assert.match(
        src,
        /<DomainSwitcherBar[\s\S]*?compact[\s\S]*?includeAll/,
        `${screenPath} deve exibir UMA faixa compacta com Todos · Cinema · Livros · Games · Música`
      );
    }

    // Perfil e Biblioteca não possuem seletor de mundo no topo
    const profileSrc = readSrc('src/screens/ProfileScreen.jsx');
    const libScreenSrc = readSrc('src/screens/MyLibraryScreen.jsx');
    assert.equal(profileSrc.includes('<DomainSwitcherBar'), false);
    assert.equal(libScreenSrc.includes('<DomainSwitcherBar'), false);
  });

  it('4. mantém Home enxuta: máximo 3 itens ativos em andamento + Ver todos + sugestão rápida recolhida por padrão', () => {
    assert.equal(HOME_MAX_ACTIVE_ITEMS, 3);

    const fiveActive = Array.from({ length: 5 }, (_, idx) => ({
      id: `active-${idx + 1}`,
      domain: idx % 2 === 0 ? 'cinema' : 'reading',
      workType: idx % 2 === 0 ? 'movie' : 'book',
      title: `Obra Ativa ${idx + 1}`,
      status: 'playing',
      inBacklog: true,
      updatedAt: `2026-12-0${idx + 1}T10:00:00Z`,
    }));
    const queuedItem = {
      id: 'queued-1',
      domain: 'cinema',
      workType: 'movie',
      title: 'Obra na Fila',
      status: 'queued',
      inBacklog: true,
    };

    // Helper aceita limit=3 e ordena pelos mais recentes
    const top3 = buildHomeInProgressStrip(fiveActive, { domainFilter: 'all', limit: 3 });
    assert.equal(top3.length, 3);
    assert.equal(top3[0].id, 'active-5');

    // SSR de HomeScreen exibe no máximo 3 cards <article>, botão Ver todos e sugestão rápida recolhida
    const html = renderToStaticMarkup(
      React.createElement(homeScreenMod.HomeScreen, {
        items: [...fiveActive, queuedItem],
        activeDomain: 'cinema',
        onSelectDomain: () => {},
        onNavigateList: () => {},
        onNavigateAdd: () => {},
        onSelectItem: () => {},
      })
    );
    const articleMatches = html.match(/<article\b/g) || [];
    assert.equal(articleMatches.length, 3, 'Home deve mostrar no máximo 3 itens em andamento');
    assert.match(html, /data-testid="home-see-all-active-btn"/);
    assert.match(html, /Ver todos/);
    assert.match(html, /data-testid="home-quick-suggestions-toggle"/);
    assert.match(html, /aria-expanded="false"/);
    assert.equal(
      html.includes('data-testid="home-quick-suggestions-body"'),
      false,
      'Bloco de sugestão rápida (Próximos da fila/Curador/Sortear) deve começar recolhido'
    );
  });

  it('5. Estante com 1 ação primária (+ Adicionar), 1 secundária (Filtrar) e menu ⋯ com 5 itens; Roleta em no máximo 2 lugares no app', () => {
    const listSrc = readSrc('src/screens/ListScreen.jsx');
    assert.match(listSrc, /data-testid="estante-add-btn"/);
    assert.match(listSrc, /data-testid="list-filter-button"/);
    assert.match(listSrc, /<NativeContextMenu/);
    assert.match(listSrc, /label:\s*'Coleções'/);
    assert.match(listSrc, /Visões salvas/);
    assert.match(listSrc, /Selecionar em lote/);
    assert.match(listSrc, /label:\s*'Sortear'/);
    assert.match(listSrc, /Duplicatas/);
    // Fase 5B: "Compartilhar seleção" existe SOMENTE dentro da barra de seleção em lote (nunca botão solto no topo)
    assert.match(listSrc, /data-testid="estante-batch-share-btn"/);
    assert.equal(listSrc.includes('data-testid="saved-views-bar"'), false);
    assert.equal(listSrc.includes('data-testid="duplicates-notice-button"'), false);

    // Conta pontos de entrada de OfflineBookPickerModal (Roleta/Sortear) em todo src/
    const appSrc = readSrc('src/App.jsx');
    const homeSrc = readSrc('src/screens/HomeScreen.jsx');
    const paletteSearchSrc = readSrc('src/components/commandPaletteSearch.js');
    const rouletteFiles = [
      ['HomeScreen.jsx', homeSrc],
      ['ListScreen.jsx', listSrc],
      ['App.jsx', appSrc],
      ['commandPaletteSearch.js', paletteSearchSrc],
    ].filter(([, src]) => /OfflineBookPickerModal|act-roulette/.test(src));

    assert.equal(
      rouletteFiles.length <= 2,
      true,
      `Roleta/Sortear deve existir em no máximo 2 lugares; encontrado em: ${rouletteFiles.map(([n]) => n).join(', ')}`
    );
  });

  it('6. centraliza Configurações nos 6 grupos sem função repetida, unifica Aparência, elimina duplicatas e corrige onOpenAuthModal', () => {
    assert.deepEqual(
      SETTINGS_GROUPS.map((g) => g.label),
      ['Leitura', 'Biblioteca', 'APIs', 'Sync e Backup', 'Aparência', 'Avançado']
    );

    const validation = validateSettingsRegistry(APP_FUNCTION_LOCATIONS);
    assert.equal(validation.ok, true);
    assert.deepEqual(validation.duplicateIds, []);
    assert.deepEqual(validation.invalidGroupIds, []);
    assert.deepEqual(validation.emptyGroups, []);

    // Prova que o validador detecta duplicatas entre grupos
    const dupCheck = validateSettingsRegistry([
      ...APP_FUNCTION_LOCATIONS,
      {
        id: 'settings.backup_restore',
        label: 'Backup duplicado',
        area: 'settings',
        groupId: 'advanced',
        tapsFromBar: 3,
      },
    ]);
    assert.equal(dupCheck.ok, false);
    assert.deepEqual(dupCheck.duplicateIds, ['settings.backup_restore']);

    // Aliases legados redirecionam corretamente
    assert.equal(resolveSettingsTabId('dna'), 'reading');
    assert.equal(resolveSettingsTabId('privacy'), 'reading');
    assert.equal(resolveSettingsTabId('data'), 'sync-backup');
    assert.equal(resolveSettingsTabId('#settings-diagnostics'), 'advanced');

    // SSR real do ProfileSettingsDrawer exibe exatamente os 6 grupos
    const drawerHtml = renderToStaticMarkup(
      React.createElement(settingsDrawerMod.ProfileSettingsDrawer, {
        isOpen: true,
        onClose: () => {},
        profile: {},
        items: [],
        onOpenAuthModal: () => {},
        onOpenCloudModal: () => {},
        onOpenBackupModal: () => {},
        onOpenImportCatalog: () => {},
      })
    );
    for (const label of ['Leitura', 'Biblioteca', 'APIs', 'Sync e Backup', 'Aparência', 'Avançado']) {
      assert.ok(drawerHtml.includes(label), `Grupo ausente em ProfileSettingsDrawer: ${label}`);
    }

    // Sem duplicatas nas telas/componentes
    const profileSrc = readSrc('src/screens/ProfileScreen.jsx');
    const drawerSrc = readSrc('src/components/ProfileSettingsDrawer.jsx');
    const diagSrc = readSrc('src/components/DiagnosticsPanel.jsx');
    const addSrc = readSrc('src/screens/AddScreen.jsx');

    // Botão solto "Temas & Aparência" e gaveta duplicada removidos do Perfil
    assert.equal(profileSrc.includes('Temas &amp; Aparência'), false);
    assert.equal(profileSrc.includes('data-testid="profile-system-drawer"'), false);

    // onOpenAuthModal corrigida: passada pelo Perfil e consumida pelo drawer
    assert.match(profileSrc, /onOpenAuthModal=\{onOpenAuthModal \|\| onOpenCloudModal\}/);
    assert.match(drawerSrc, /onOpenAuthModal/);

    // ApiStatusPanel em UM único lugar (Configurações → APIs)
    assert.equal(diagSrc.includes('<ApiStatusPanel'), false);
    assert.equal((drawerSrc.match(/<ApiStatusPanel\b/g) || []).length, 1);

    // Importar CSV em UM único lugar (Configurações → Biblioteca, removido de AddScreen)
    assert.equal(addSrc.includes('Importar CSV'), false);
    assert.equal((drawerSrc.match(/settings-import-csv-btn/g) || []).length, 1);

    // SSR na aba Avançado renderiza Shell clássico fallback + PWA update + Diagnóstico
    const advancedHtml = renderToStaticMarkup(
      React.createElement(settingsDrawerMod.ProfileSettingsDrawer, {
        isOpen: true,
        initialTab: 'advanced',
        onClose: () => {},
        profile: {},
        items: [],
        onCheckPwaUpdate: () => {},
      })
    );
    assert.match(advancedHtml, /data-testid="settings-classic-shell-toggle"/);
    assert.match(advancedHtml, /Shell clássico \(fallback\)/);
    assert.match(advancedHtml, /data-testid="settings-pwa-update-btn"/);
    assert.match(advancedHtml, /data-testid="settings-diagnostics-toggle"/);
    assert.match(advancedHtml, /data-laboratory-section="true"/);
  });
});
