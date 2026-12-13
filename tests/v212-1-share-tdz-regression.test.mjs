import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();

const SHARE_FILES = [
  'src/components/ShareStudioModal.jsx',
  'src/components/work/WorkShareCardModal.jsx',
  'src/lib/workShareCard.js',
  'src/lib/collectionShareCard.js',
  'src/lib/shareBackground.js',
  'src/services/shareCardLayout.js',
  'src/services/shareCardGlassRenderer.js',
  'src/services/shareCardModel.js',
  'src/services/shareCardMotifs.js',
];

function collectStaticImports(relFile) {
  const fullPath = path.join(ROOT, relFile);
  if (!fs.existsSync(fullPath)) return [];
  const src = fs.readFileSync(fullPath, 'utf8');
  const dir = path.dirname(fullPath);
  const deps = [];
  const re = /^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm;
  let match;
  while ((match = re.exec(src)) !== null) {
    const spec = match[1];
    if (!spec.startsWith('.')) continue;
    const resolved = path.relative(ROOT, path.resolve(dir, spec)).replace(/\\/g, '/');
    deps.push(resolved);
  }
  return deps;
}

describe('OmniPrism v2.12.1 — Hotfix TDZ no Share Studio / Compartilhar', () => {
  it('1. grafo de importacoes estaticas entre ShareStudioModal, WorkShareCardModal e shareCard* nao possui ciclos', () => {
    const adj = new Map();
    const visited = new Set();
    const stack = [...SHARE_FILES];

    while (stack.length > 0) {
      const file = stack.pop();
      if (visited.has(file)) continue;
      visited.add(file);
      const deps = collectStaticImports(file);
      adj.set(file, deps);
      for (const dep of deps) {
        if (!visited.has(dep)) stack.push(dep);
      }
    }

    const state = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
    const cycles = [];

    function dfs(node, trail) {
      state.set(node, 1);
      for (const next of adj.get(node) || []) {
        const st = state.get(next) || 0;
        if (st === 1) {
          const idx = trail.indexOf(next);
          cycles.push([...trail.slice(idx), next]);
        } else if (st === 0) {
          dfs(next, [...trail, next]);
        }
      }
      state.set(node, 2);
    }

    for (const node of adj.keys()) {
      if ((state.get(node) || 0) === 0) {
        dfs(node, [node]);
      }
    }

    assert.deepEqual(cycles, [], `Ciclo de importação detectado: ${JSON.stringify(cycles)}`);
  });

  it('2. ShareStudioModal declara resolvedWork antes dos useEffect que dependem dele (sem TDZ)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/components/ShareStudioModal.jsx'), 'utf8');
    const declIdx = src.indexOf('const resolvedWork = useMemo(');
    assert.ok(declIdx > 0, 'resolvedWork deve existir em ShareStudioModal.jsx');

    const beforeDecl = src.slice(0, declIdx);
    const fnStart = beforeDecl.indexOf('export function ShareStudioModal(');
    const bodyBeforeDecl = beforeDecl.slice(fnStart);
    assert.equal(
      /\bresolvedWork\b/.test(bodyBeforeDecl),
      false,
      'resolvedWork não pode ser referenciado antes da sua declaração em ShareStudioModal'
    );
  });

  it('3. chunks minificados de producao em dist/assets/ avaliam sem ReferenceError / TDZ', async () => {
    const assetsDir = path.join(ROOT, 'dist', 'assets');
    if (!fs.existsSync(assetsDir)) return;

    const entries = fs.readdirSync(assetsDir);
    const targets = entries.filter((name) =>
      /^(ShareStudioModal|workShareCard|shareCardModel|shareCardMotifs|shareCardGlassRenderer)-.*\.js$/.test(
        name
      )
    );
    assert.ok(targets.length >= 1, 'Esperado ao menos o chunk ShareStudioModal-*.js em dist/assets/');

    if (typeof globalThis.window === 'undefined') {
      globalThis.window = globalThis;
    }
    if (typeof globalThis.document === 'undefined') {
      const makeEl = () => ({
        nodeType: 1,
        ownerDocument: globalThis.document,
        getContext: () => null,
        setAttribute: () => {},
        removeAttribute: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        appendChild: () => {},
        insertBefore: () => {},
        removeChild: () => {},
        childNodes: [],
        children: [],
        style: {},
      });
      globalThis.document = {
        nodeType: 9,
        defaultView: globalThis.window,
        createElement: makeEl,
        createElementNS: makeEl,
        createTextNode: (txt) => ({ nodeType: 3, nodeValue: String(txt ?? '') }),
        createComment: (txt) => ({ nodeType: 8, nodeValue: String(txt ?? '') }),
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementById: () => makeEl(),
        addEventListener: () => {},
        removeEventListener: () => {},
        head: null,
        body: null,
        documentElement: null,
        fonts: { ready: Promise.resolve() },
      };
      globalThis.document.head = makeEl();
      globalThis.document.body = makeEl();
      globalThis.document.documentElement = makeEl();
      if (typeof globalThis.window.addEventListener !== 'function') {
        globalThis.window.addEventListener = () => {};
        globalThis.window.removeEventListener = () => {};
      }
      if (typeof globalThis.window.location === 'undefined') {
        globalThis.window.location = { search: '', pathname: '/', hash: '', href: 'https://localhost/' };
      }
      if (typeof globalThis.Node === 'undefined') globalThis.Node = class {};
      if (typeof globalThis.Element === 'undefined') globalThis.Element = class extends globalThis.Node {};
      if (typeof globalThis.HTMLElement === 'undefined') globalThis.HTMLElement = class extends globalThis.Element {};
      if (typeof globalThis.SVGElement === 'undefined') globalThis.SVGElement = class extends globalThis.Element {};
      if (typeof globalThis.HTMLIFrameElement === 'undefined') {
        globalThis.HTMLIFrameElement = class extends globalThis.HTMLElement {};
      }
      if (typeof globalThis.MutationObserver === 'undefined') {
        globalThis.MutationObserver = class {
          observe() {}
          disconnect() {}
        };
      }
      if (typeof globalThis.matchMedia !== 'function') {
        globalThis.matchMedia = () => ({
          matches: false,
          addEventListener: () => {},
          removeEventListener: () => {},
        });
      }
      if (typeof globalThis.navigator === 'undefined') {
        Object.defineProperty(globalThis, 'navigator', {
          value: { userAgent: 'node-test', onLine: true },
          configurable: true,
        });
      }
      if (typeof globalThis.localStorage === 'undefined') {
        globalThis.localStorage = {
          getItem: () => null,
          setItem: () => {},
          removeItem: () => {},
        };
      }
    }

    for (const fileName of targets) {
      const modUrl = pathToFileURL(path.join(assetsDir, fileName)).href;
      const mod = await import(modUrl);
      assert.ok(mod && typeof mod === 'object', `${fileName} deve avaliar sem erro de TDZ`);
      if (fileName.startsWith('ShareStudioModal-') && typeof mod.ShareStudioModal === 'function') {
        const React = (await import('react')).default;
        const { renderToString } = await import('react-dom/server');
        const html = renderToString(
          React.createElement(mod.ShareStudioModal, {
            isOpen: true,
            onClose: () => {},
            initialOrigin: 'work',
            initialWorkId: 'w1',
            items: [{ id: 'w1', title: 'Interestelar', domain: 'cinema', year: 2014, rating: 95 }],
          })
        );
        assert.ok(typeof html === 'string', 'ShareStudioModal renderizado no bundle de produção sem TDZ');
      }
    }
  });
});
