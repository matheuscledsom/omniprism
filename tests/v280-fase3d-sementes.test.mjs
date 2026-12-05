import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  extractDesignTokensFromCss,
} from '../scripts/export-design-tokens.mjs';
import { buildCommandPaletteEntries } from '../src/components/commandPaletteSearch.js';
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAG_DEFINITIONS,
  FEATURE_FLAGS_STORAGE_KEY,
  getFeatureFlags,
  isFeatureEnabled,
  resetFeatureFlagOverrides,
  setFeatureFlagOverride,
} from '../src/config/featureFlags.js';
import {
  clearRegisteredCommandsForTests,
  getRegisteredCommands,
  registerCommand,
} from '../src/lib/commandRegistry.js';
import {
  COVER_VIEW_TRANSITION_NAME,
  canRunCoverTransition,
  runCoverToDetailTransition,
} from '../src/lib/coverTransition.js';
import {
  MAX_SHARED_QUERY_LENGTH,
  PWA_PLATFORM_LIMITATIONS,
  extractShareTargetQuery,
  parseAppDeepLink,
  sanitizeSharedQuery,
} from '../src/lib/deepLinks.js';
import {
  DEFAULT_DEVICE_APPEARANCE,
  DEVICE_APPEARANCE_KEY,
  THEME_PREFERENCE_OPTIONS,
  applyDeviceAppearanceToRoot,
  loadDeviceAppearance,
  resolveEffectiveThemeMode,
  saveDeviceAppearance,
} from '../src/lib/deviceAppearance.js';
import {
  getWorkSectionsForDomain,
  listRegisteredWorkSections,
  registerWorkSection,
  resetWorkSectionsForTests,
} from '../src/lib/workSections.js';

const ROOT_DIR = process.cwd();

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    keys: () => Array.from(map.keys()),
  };
}

afterEach(() => {
  clearRegisteredCommandsForTests();
  resetWorkSectionsForTests();
});

describe('OMNIPRISM v2.8.0 — Fase 3D: Sementes para o Futuro (Flags, Aparelho, Secoes, Comandos, PWA, View Transitions, Tokens JSON)', () => {
  it('1. featureFlags.js: define todas as flags iniciais com sobrescrita local e Laboratorio recolhido em Configuracoes > Avancado', () => {
    const ids = FEATURE_FLAG_DEFINITIONS.map((d) => d.id);
    for (const requiredFlag of [
      'nativeShell',
      'nativeCoverTransition',
      'commandPalette',
      'workSectionRegistry',
    ]) {
      assert.ok(ids.includes(requiredFlag), `Flag obrigatoria ausente: ${requiredFlag}`);
      const def = FEATURE_FLAG_DEFINITIONS.find((d) => d.id === requiredFlag);
      assert.ok(def.description && def.description.length > 15, `Flag ${requiredFlag} precisa de descricao`);
    }

    assert.equal(DEFAULT_FEATURE_FLAGS.nativeShell, true);
    assert.equal(DEFAULT_FEATURE_FLAGS.nativeCoverTransition, false);
    assert.equal(DEFAULT_FEATURE_FLAGS.commandPalette, true);
    assert.equal(DEFAULT_FEATURE_FLAGS.workSectionRegistry, true);

    // Sobrescrita local e reset nunca tocam outras chaves de dados
    const storage = createMemoryStorage({ cine_codice_backlog_v1: '[{"id":"w1"}]' });
    setFeatureFlagOverride('nativeCoverTransition', true, { storage, emitEvent: false });
    assert.equal(isFeatureEnabled('nativeCoverTransition', storage), true);
    assert.equal(storage.getItem('cine_codice_backlog_v1'), '[{"id":"w1"}]');

    resetFeatureFlagOverrides({ storage, emitEvent: false });
    assert.equal(getFeatureFlags(storage).nativeCoverTransition, false);
    assert.equal(storage.getItem(FEATURE_FLAGS_STORAGE_KEY), null);
    assert.equal(storage.getItem('cine_codice_backlog_v1'), '[{"id":"w1"}]');

    // Area "Laboratorio" recolhida por padrao em Configuracoes > Avancado
    const drawerSrc = readText('src/components/ProfileSettingsDrawer.jsx');
    assert.match(drawerSrc, /Avançado/);
    assert.match(drawerSrc, /<details[\s\S]*?data-laboratory-section="true"/);
    assert.equal(/<details[^>]*\bopen\b[^>]*data-laboratory-section/.test(drawerSrc), false);
    assert.match(drawerSrc, /Laboratório/);
    assert.match(drawerSrc, /nunca escondem nem alteram dados/i);
  });

  it('2. deviceAppearance.js: preferencias locais (omniprism_appearance_v1) com tema Automatico, texto, movimento, vibracao e densidade sem sync/backup', () => {
    assert.equal(DEVICE_APPEARANCE_KEY, 'omniprism_appearance_v1');
    assert.ok(
      THEME_PREFERENCE_OPTIONS.some(
        (opt) => opt.id === 'auto' && /Automático/i.test(opt.label)
      )
    );

    const storage = createMemoryStorage();
    assert.deepEqual(loadDeviceAppearance(storage), DEFAULT_DEVICE_APPEARANCE);

    const saved = saveDeviceAppearance(
      {
        textSize: 'larger',
        motion: 'reduced',
        haptics: false,
        density: 'compact',
        themePreference: 'auto',
      },
      { storage, emitEvent: false }
    );
    assert.equal(saved.textSize, 'larger');
    assert.equal(saved.motion, 'reduced');
    assert.equal(saved.haptics, false);
    assert.equal(saved.density, 'compact');
    assert.equal(saved.themePreference, 'auto');
    assert.deepEqual(loadDeviceAppearance(storage), saved);

    // Resolucao do tema Automatico (segue o sistema)
    assert.equal(
      resolveEffectiveThemeMode('auto', (q) => ({ matches: q.includes('light') })),
      'white'
    );
    assert.equal(
      resolveEffectiveThemeMode('auto', () => ({ matches: false })),
      'dark'
    );
    assert.equal(resolveEffectiveThemeMode('sepia'), 'sepia');

    // Aplicacao no root
    const attrs = new Map();
    const fakeRoot = { setAttribute: (k, v) => attrs.set(k, v) };
    applyDeviceAppearanceToRoot(saved, { root: fakeRoot, matchMediaFn: () => ({ matches: false }) });
    assert.equal(attrs.get('data-font-scale'), 'xlarge');
    assert.equal(attrs.get('data-density'), 'compact');
    assert.equal(attrs.get('data-motion'), 'reduced');
    assert.equal(attrs.get('data-haptics'), 'off');
    assert.equal(attrs.get('data-theme-pref'), 'auto');

    // Garantia explicita: NAO sincroniza e NAO entra no backup
    const syncSrc = readText('src/services/omniSyncService.js');
    const backupSrc = readText('src/services/backupEngine.js');
    assert.equal(syncSrc.includes(DEVICE_APPEARANCE_KEY), false);
    assert.equal(backupSrc.includes(DEVICE_APPEARANCE_KEY), false);
  });

  it('3. workSections.js: registerWorkSection ordena, filtra por dominio/visibleIf e integra secao migrada na WorkDetailPage', () => {
    const unregisterA = registerWorkSection('cinema', {
      id: 'ecos-mundos',
      order: 20,
      visibleIf: (ctx) => Boolean(ctx.hasEchoes),
      render: () => 'ecos',
    });
    registerWorkSection('*', {
      id: 're-experiencia',
      order: 10,
      visibleIf: () => true,
      render: () => 're',
    });
    registerWorkSection('games', {
      id: 'formato-versao',
      order: 5,
      visibleIf: () => true,
      render: () => 'fmt',
    });

    const cinemaWithEchoes = getWorkSectionsForDomain('cinema', { hasEchoes: true });
    assert.deepEqual(
      cinemaWithEchoes.map((s) => s.id),
      ['re-experiencia', 'ecos-mundos']
    );

    const cinemaNoEchoes = getWorkSectionsForDomain('cinema', { hasEchoes: false });
    assert.deepEqual(
      cinemaNoEchoes.map((s) => s.id),
      ['re-experiencia']
    );

    const gamesSections = getWorkSectionsForDomain('games', {});
    assert.deepEqual(
      gamesSections.map((s) => s.id),
      ['formato-versao', 're-experiencia']
    );

    unregisterA();
    assert.equal(listRegisteredWorkSections().some((s) => s.id === 'ecos-mundos'), false);

    // Secao migrada de baixo risco integrada em WorkDetailPage atras de workSectionRegistry
    const detailSrc = readText('src/components/WorkDetailPage.jsx');
    const migratedSrc = readText('src/components/workSections/MovieRuntimeSessionSection.jsx');
    assert.match(detailSrc, /isFeatureEnabled\('workSectionRegistry'\)/);
    assert.match(detailSrc, /getWorkSectionsForDomain/);
    assert.match(migratedSrc, /registerWorkSection\('cinema'/);
    assert.equal(/<(?:input|textarea|select)\b/i.test(migratedSrc), false);
  });

  it('4. Paleta de comandos (lazy): inclui comandos obrigatorios, busca local por titulo e registro extensivel registerCommand', () => {
    const called = [];
    const unregisterCustom = registerCommand({
      id: 'omni-echoes-future',
      label: 'Abrir Ecos em Outros Mundos',
      hint: 'Extensão futura',
      keywords: ['ecos', 'cross-domain'],
      order: 1,
      run: () => called.push('custom'),
    });

    assert.equal(getRegisteredCommands().length, 1);

    const items = [
      { id: 'w1', title: 'Stalker', director: 'Andrei Tarkovsky', releaseYear: 1979, inBacklog: true },
      { id: 'w2', title: 'Grande Sertão: Veredas', author: 'Guimarães Rosa', releaseYear: 1956, inBacklog: true },
    ];

    const emptyEntries = buildCommandPaletteEntries({
      query: '',
      items,
      onNavigateTab: (t) => called.push(`tab:${t}`),
      onSyncNow: () => called.push('sync'),
      onCheckPwaUpdate: () => called.push('update'),
      onOpenDiagnostics: () => called.push('diag'),
      onCycleTheme: () => called.push('theme'),
    });
    const labels = emptyEntries.map((e) => e.label);
    for (const expected of [
      'Ir para Início',
      'Ir para Estante',
      'Ir para Biblioteca',
      'Abrir Catalogar',
      'Ir para Métricas',
      'Ir para Perfil',
      'Sincronizar agora',
      'Verificar atualização',
      'Abrir Diagnóstico',
      'Alternar tema',
    ]) {
      assert.ok(labels.includes(expected), `Comando obrigatorio ausente na paleta: ${expected}`);
    }

    // Executa comandos e busca local por titulo
    emptyEntries.find((e) => e.label === 'Sincronizar agora').run();
    emptyEntries.find((e) => e.label === 'Verificar atualização').run();
    emptyEntries.find((e) => e.label === 'Abrir Diagnóstico').run();
    emptyEntries.find((e) => e.label === 'Alternar tema').run();
    assert.deepEqual(called, ['sync', 'update', 'diag', 'theme']);

    const titleMatches = buildCommandPaletteEntries({ query: 'stalker', items });
    assert.equal(titleMatches[0]?.id, 'work-w1');

    const extMatches = buildCommandPaletteEntries({ query: 'ecos', items });
    assert.equal(extMatches.some((e) => e.id === 'ext-omni-echoes-future'), true);
    extMatches.find((e) => e.id === 'ext-omni-echoes-future').run();
    assert.ok(called.includes('custom'));

    unregisterCustom();

    // Acessibilidade por teclado e leitor de tela + lazy load em App.jsx
    const paletteSrc = readText('src/components/CommandPalette.jsx');
    const appSrc = readText('src/App.jsx');
    assert.match(paletteSrc, /role="combobox"/);
    assert.match(paletteSrc, /role="listbox"/);
    assert.match(paletteSrc, /role="option"/);
    assert.match(paletteSrc, /aria-live="polite"/);
    assert.match(appSrc, /const CommandPalette = lazy\(/);
  });

  it('5. App instalado: shortcuts no manifest, deep links (#/add, #/search, #/doing) e share_target GET sanitizado sem auto-save', () => {
    const manifest = JSON.parse(readText('public/manifest.webmanifest'));
    assert.equal(manifest.shortcuts.length, 3);
    assert.deepEqual(
      manifest.shortcuts.map((s) => s.url),
      ['/#/add', '/#/search', '/#/doing']
    );
    assert.equal(manifest.share_target.method, 'GET');
    assert.deepEqual(manifest.share_target.params, {
      title: 'title',
      text: 'text',
      url: 'url',
    });

    // Deep links simples por hash
    assert.equal(parseAppDeepLink({ hash: '#/add' }).tab, 'add');
    assert.equal(parseAppDeepLink({ hash: '#/search' }).openCommandPalette, true);
    assert.equal(parseAppDeepLink({ hash: '#/doing' }).focusDoing, true);

    // Share target GET sanitiza XSS/esquemas e NUNCA salva automaticamente
    const dirtyShare = parseAppDeepLink({
      search: '?title=<script>alert(1)</script>Duna%20Parte%202&text=javascript:evil()&url=https://example.com/movie/duna',
    });
    assert.equal(dirtyShare.kind, 'share');
    assert.equal(dirtyShare.tab, 'add');
    assert.equal(dirtyShare.autoSave, false);
    assert.equal(dirtyShare.query.includes('<script'), false);
    assert.match(dirtyShare.query, /Duna Parte 2/);

    // Sanitizacao de tamanho maximo e fallback por URL legivel
    const longStr = 'a'.repeat(300);
    assert.equal(sanitizeSharedQuery(longStr).length, MAX_SHARED_QUERY_LENGTH);
    const urlOnly = extractShareTargetQuery('?url=https://example.com/movie/blade-runner-2049');
    assert.equal(urlOnly.isShare, true);
    assert.equal(urlOnly.query, 'blade runner 2049');
    assert.ok(PWA_PLATFORM_LIMITATIONS.length >= 3);
  });

  it('6. coverTransition.js: usa View Transitions API atras de nativeCoverTransition (padrao OFF), respeita reduced-motion e fallback', async () => {
    const storage = createMemoryStorage();
    let ran = 0;

    // Padrao DESLIGADO -> nao chama startViewTransition
    let vtCalled = 0;
    const mockDoc = {
      documentElement: { getAttribute: () => null },
      startViewTransition(cb) {
        vtCalled += 1;
        cb();
        return { finished: Promise.resolve() };
      },
    };
    const resDefault = runCoverToDetailTransition(() => {
      ran += 1;
    }, { doc: mockDoc, storage, reducedMotion: false });
    assert.equal(resDefault.usedViewTransition, false);
    assert.equal(vtCalled, 0);
    assert.equal(ran, 1);

    // Ligado + sem reduced motion -> usa startViewTransition e limpa viewTransitionName
    setFeatureFlagOverride('nativeCoverTransition', true, { storage, emitEvent: false });
    const fakeCoverEl = { style: { viewTransitionName: '' } };
    let capturedNameDuringTransition = '';
    const mockDocCapture = {
      documentElement: { getAttribute: () => null },
      startViewTransition(cb) {
        vtCalled += 1;
        capturedNameDuringTransition = fakeCoverEl.style.viewTransitionName;
        cb();
        return { finished: Promise.resolve() };
      },
    };
    const resActive = runCoverToDetailTransition(() => {
      ran += 1;
    }, {
      coverElement: fakeCoverEl,
      doc: mockDocCapture,
      storage,
      reducedMotion: false,
    });
    assert.equal(resActive.usedViewTransition, true);
    assert.equal(capturedNameDuringTransition, COVER_VIEW_TRANSITION_NAME);
    await resActive.transition.finished;
    assert.equal(fakeCoverEl.style.viewTransitionName, '');

    // Reduced motion LIGADO -> pula animacao mesmo com flag ligada
    assert.equal(
      canRunCoverTransition({ doc: mockDocCapture, storage, reducedMotion: true }),
      false
    );

    // Fallback sem API startViewTransition
    const resNoApi = runCoverToDetailTransition(() => {
      ran += 1;
    }, { doc: { documentElement: { getAttribute: () => null } }, storage, reducedMotion: false });
    assert.equal(resNoApi.usedViewTransition, false);
    assert.equal(ran, 3);
  });

  it('7. docs/design-tokens.json existe e esta 100% em sincronia com src/design/native-tokens.css', () => {
    const cssText = readText('src/design/native-tokens.css');
    const expected = extractDesignTokensFromCss(cssText);
    const actual = JSON.parse(readText('docs/design-tokens.json'));

    assert.deepEqual(actual, expected);
    assert.equal(actual.radii.sm, '8px');
    assert.equal(actual.radii.md, '12px');
    assert.equal(actual.radii.lg, '16px');
    assert.equal(actual.radii.xl, '20px');
    assert.equal(actual.dividers.hairline, '0.5px');
    assert.equal(actual.motion.durations.fast, '150ms');
    assert.equal(actual.motion.durations.normal, '250ms');
    assert.equal(actual.motion.durations.slow, '350ms');
    assert.equal(actual.typography.scale['large-title'].size, '2.125rem');
    assert.equal(actual.typography.scale.caption.size, '0.75rem');
    assert.ok(actual.semanticColors.surfaces.includes('--native-surface-canvas'));
    assert.ok(actual.semanticColors.worlds.dark['--native-domain-cinema-accent']);
    assert.ok(actual.semanticColors.worlds.lightAndSepia['--native-domain-cinema-accent']);

    const pkg = JSON.parse(readText('package.json'));
    assert.equal(pkg.scripts.tokens, 'node scripts/export-design-tokens.mjs');
  });
});
