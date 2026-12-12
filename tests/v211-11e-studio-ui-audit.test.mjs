import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import { convertMangaForKindle } from '../src/lib/mangaEinkConverter.js';
import { EINK_STUDIO_PREFS_STORAGE_KEY } from '../src/lib/xteinkBookStudio.js';
import { buildHarmonizedThemeVars, getContrastRatio } from '../src/utils/themeTokens.js';

const ROOT_DIR = process.cwd();
let tmpDir = '';
let EinkStudioSheet;
let ToastProvider;

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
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

describe('Etapa 11E — Auditoria de Memória, UI do Estúdio E-ink, Bundle & Contraste', () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(ROOT_DIR, '.tmp-v211-11e-'));
    const [studioMod, toastMod] = await Promise.all([
      bundleComponent('src/components/EinkStudioSheet.jsx', 'EinkStudioSheet'),
      bundleComponent('src/context/ToastContext.jsx', 'ToastContext'),
    ]);
    EinkStudioSheet = studioMod.EinkStudioSheet;
    ToastProvider = toastMod.ToastProvider;
  });

  after(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('alterna perfis Kindle 2024 vs Xteink X4 Pro mantendo Xteink 100% livre de opções de mangá', () => {
    const sampleBooks = [
      { id: 'b1', title: 'Duna', author: 'Frank Herbert', format: 'epub', hasLocalFile: true },
    ];

    // 1. Modo Kindle 2024
    const kindleHtml = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(EinkStudioSheet, {
          isOpen: true,
          onClose: () => {},
          books: sampleBooks,
          collections: [],
          catalogItems: [],
          initialDevice: 'kindle-2024',
          onOpenKindleBookPrep: () => {},
        })
      )
    );

    assert.match(kindleHtml, /data-testid="eink-studio-sheet"/);
    assert.match(kindleHtml, /data-testid="eink-studio-kindle-manga"/);
    assert.match(kindleHtml, /Converter Mangá/);
    assert.match(kindleHtml, /1072 × 1448/);
    assert.match(kindleHtml, /Preparar livro \(EPUB\) para Send to Kindle/);
    assert.match(kindleHtml, /data-testid="kindle-manga-more-options-toggle"/);
    // "Mais opções" inicia recolhido
    assert.equal(kindleHtml.includes('data-testid="kindle-manga-more-options"'), false);
    assert.equal(kindleHtml.includes('data-testid="eink-studio-xteink-panel"'), false);

    // 2. Modo Xteink X4 Pro: somente Livros e Tela de descanso, ZERO mangá/HQ
    const xteinkHtml = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(EinkStudioSheet, {
          isOpen: true,
          onClose: () => {},
          books: sampleBooks,
          collections: [],
          catalogItems: [],
          initialDevice: 'xteink-x4-pro',
        })
      )
    );

    assert.match(xteinkHtml, /data-testid="eink-studio-xteink-panel"/);
    assert.match(xteinkHtml, /480 × 800/);
    assert.match(xteinkHtml, /Otimizar/);
    assert.match(xteinkHtml, /Verificar/);
    assert.match(xteinkHtml, /Descanso/);
    assert.match(xteinkHtml, /Cartão SD/);
    assert.equal(xteinkHtml.includes('data-testid="eink-studio-kindle-manga"'), false);
    assert.equal(xteinkHtml.includes('Converter Mangá'), false);
    assert.equal(xteinkHtml.includes('split-rotate-2x'), false);
    assert.equal(xteinkHtml.includes('landscape-rotate-90'), false);
    assert.equal(xteinkHtml.includes('Webtoon'), false);
  });

  it('aborta conversão longa no meio de forma limpa via AbortController sem deixar erro pendente', async () => {
    const controller = new AbortController();
    const pages = Array.from({ length: 12 }, (_, idx) => ({
      name: `${idx + 1}.jpg`,
      luminance: new Uint8ClampedArray(60 * 90).fill(200),
      width: 60,
      height: 90,
    }));

    let seenProgressCalls = 0;
    await assert.rejects(
      () =>
        convertMangaForKindle(
          { name: 'vol-longo.cbz', luminancePages: pages },
          {
            signal: controller.signal,
            onProgress: (p) => {
              seenProgressCalls += 1;
              if (p.current >= 3) {
                controller.abort();
              }
            },
            encodeImage: async (_lum, w, h) => ({
              bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
              mimeType: 'image/jpeg',
              width: w,
              height: h,
            }),
          }
        ),
      (err) => err?.name === 'AbortError'
    );
    assert.ok(seenProgressCalls >= 3, 'Deve ter avançado e abortado exatamente no meio da conversão');
  });

  it('audita revogação de ObjectURL, limpeza de canvas (width=0; height=0), prévia Antes/Depois e controles de Mais opções', () => {
    const studioSrc = readSrc('src/components/EinkStudioSheet.jsx');
    const pipeSrc = readSrc('src/lib/einkImagePipeline.js');
    const convSrc = readSrc('src/lib/mangaEinkConverter.js');
    const xteinkSrc = readSrc('src/lib/xteinkBookStudio.js');

    // Revogação estrita de ObjectURLs + proteção contra corrida assíncrona
    assert.match(studioSrc, /URL\.revokeObjectURL/);
    assert.match(studioSrc, /revokeAllPreviewUrls/);
    assert.match(studioSrc, /previewSeqRef/);
    assert.match(studioSrc, /abortActiveWork/);

    // Prévia Antes/Depois, 3 amostras, simulador RTL, auto-crop, spread, webtoon, partes > 190 MB
    assert.match(studioSrc, /label:\s*'Antes'/);
    assert.match(studioSrc, /label:\s*'Depois'/);
    assert.match(studioSrc, /label:\s*'Início'/);
    assert.match(studioSrc, /label:\s*'Meio'/);
    assert.match(studioSrc, /label:\s*'Fim'/);
    assert.match(studioSrc, /data-testid="kindle-reader-simulator"/);
    assert.match(studioSrc, /Mediana do capítulo/);
    assert.match(studioSrc, /Páginas duplas \(spreads\)/);
    assert.match(studioSrc, /Cortar tira vertical \(Webtoon\)/);
    assert.match(studioSrc, /Dividir em partes acima de 190 MB/);
    assert.match(studioSrc, /Juntar capítulos em 1 volume/);

    // Limpeza explícita de canvas em todos os adaptadores (zero canvas vivo após página)
    for (const src of [pipeSrc, convSrc, xteinkSrc]) {
      assert.match(src, /canvas\.width\s*=\s*0/);
      assert.match(src, /canvas\.height\s*=\s*0/);
    }

    // Sem <input type="number"> e sem emojis/AI nos novos arquivos
    for (const src of [studioSrc, pipeSrc, convSrc, xteinkSrc]) {
      assert.equal(/type\s*=\s*["']number["']/.test(src), false);
      assert.equal(/generativelanguage|openai\.com|anthropic\.com/i.test(src), false);
    }
  });

  it('valida invariantes de arquitetura: DB v6, prefs em localStorage, Workbox precache limpo e contraste Claro + OLED Escuro', () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);
    assert.equal(EINK_STUDIO_PREFS_STORAGE_KEY, 'omniprism_eink_studio_prefs_v1');

    const viteSrc = readSrc('vite.config.js');
    for (const pattern of [
      'einkImagePipeline-*.js',
      'mangaEinkConverter-*.js',
      'xteinkBookStudio-*.js',
      'EinkStudioSheet-*.js',
      'pdf-*.js',
      'jszip.min-*.js',
    ]) {
      assert.ok(viteSrc.includes(pattern), `Workbox globIgnores deve excluir ${pattern}`);
    }

    // Confirma que dist/assets/index-*.js (quando já compilado) não embute nada do Estúdio
    const assetsDir = path.join(ROOT_DIR, 'dist/assets');
    if (fs.existsSync(assetsDir)) {
      const indexFile = fs.readdirSync(assetsDir).find((f) => /^index-.*\.js$/.test(f));
      if (indexFile) {
        const indexContent = fs.readFileSync(path.join(assetsDir, indexFile), 'utf8');
        for (const forbidden of [
          'einkImagePipeline',
          'mangaEinkConverter',
          'xteinkBookStudio',
          'buildFixedLayoutMangaEpub',
          'buildKindlePdf',
          'buildSleepScreen',
          'DEVICE_DISPLAY_PROFILES',
        ]) {
          assert.equal(
            indexContent.includes(forbidden),
            false,
            `Bundle inicial ${indexFile} não pode conter ${forbidden}`
          );
        }
      }
    }

    // Contraste WCAG AA/AAA nos temas Claro e OLED Escuro (#050505)
    for (const mode of ['white', 'dark']) {
      const theme = buildHarmonizedThemeVars(mode, null, '#6366F1');
      const bg = mode === 'dark' ? '#050505' : theme.vars['--bg-canvas'];
      const ink = theme.vars['--text-primary'];
      const accent = theme.accentColor;
      const accentInk = theme.accentContrast;

      assert.ok(
        getContrastRatio(ink, bg) >= 7.0,
        `Contraste texto/fundo no modo ${mode} deve ser AAA (>= 7.0)`
      );
      assert.ok(
        getContrastRatio(accentInk, accent) >= 4.5,
        `Contraste botão principal (accent-ink/accent) no modo ${mode} deve ser >= 4.5`
      );
    }
  });
});
