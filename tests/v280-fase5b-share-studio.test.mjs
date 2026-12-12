import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildCollectionShareFilename,
  buildCollectionShareHeader,
  computeGrid,
  computeShareMonthReadingHours,
  computeWorksAveragePtBr,
  filterWorksByMonthYear,
  LIST_PAGE_CAPACITY,
  MOSAIC_MAX_PER_PAGE,
  paginateShareWorks,
  parseLocalYearMonth,
  renderCollectionShareCardToCanvas,
  resolveCollectionCoverAspect,
  SHARE_STUDIO_MODELS,
  shareOrDownloadPngFiles,
} from '../src/lib/collectionShareCard.js';
import {
  computeBackgroundResizeDimensions,
  loadCustomShareBackground,
  removeCustomShareBackground,
  resolveCustomBackgroundVeilAndText,
  sampleLuminanceFromRgbaPixels,
  saveCustomShareBackground,
  SHARE_BG_CACHE_NAME,
  SHARE_BG_MAX_BYTES,
  SHARE_BG_MAX_EDGE_PX,
  SHARE_BG_VEIL_OPTIONS,
  validateCustomBackgroundFile,
} from '../src/lib/shareBackground.js';
import {
  renderWorkShareCardToCanvas,
  SHARE_CARD_PALETTES,
} from '../src/lib/workShareCard.js';
import { createProfilePost, getProfilePost } from '../src/services/profilePostsStorage.js';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function createMockCanvas() {
  const calls = [];
  const texts = [];
  let strokeCalls = 0;
  let strokeRectCalls = 0;
  let drawImageCalls = 0;
  const ctx = {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    beginPath: () => calls.push('beginPath'),
    closePath: () => calls.push('closePath'),
    moveTo: (x, y) => calls.push(['moveTo', x, y]),
    lineTo: (x, y) => calls.push(['lineTo', x, y]),
    quadraticCurveTo: () => calls.push('quadraticCurveTo'),
    rect: () => calls.push('rect'),
    clip: () => calls.push('clip'),
    fill: () => calls.push('fill'),
    fillRect: (x, y, w, h) => calls.push(['fillRect', x, y, w, h]),
    stroke: () => {
      strokeCalls += 1;
      calls.push('stroke');
    },
    strokeRect: () => {
      strokeRectCalls += 1;
      calls.push('strokeRect');
    },
    drawImage: (...args) => {
      drawImageCalls += 1;
      calls.push(['drawImage', args.length]);
    },
    fillText: (text, x, y) => {
      texts.push(String(text));
      calls.push(['fillText', String(text), x, y]);
    },
    measureText: (str) => ({ width: String(str || '').length * 14 }),
  };
  return {
    width: 0,
    height: 0,
    getContext: () => ctx,
    _meta: () => ({ calls, texts, strokeCalls, strokeRectCalls, drawImageCalls }),
  };
}

function makeSolidRgbaPixels(r, g, b, pixelCount = 64) {
  const arr = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i += 1) {
    arr[i * 4] = r;
    arr[i * 4 + 1] = g;
    arr[i * 4 + 2] = b;
    arr[i * 4 + 3] = 255;
  }
  return arr;
}

describe('v2.8.0 Fase 5B — Share Studio: grade adaptativa computeGrid(n, format)', () => {
  it('calcula todas as grades de 1 a 12 para Story e Post, diferenciando 7-8', () => {
    const expectedCommon = [
      [1, 1, 1],
      [2, 2, 1],
      [3, 3, 1],
      [4, 2, 2],
      [5, 3, 2],
      [6, 3, 2],
      [9, 3, 3],
      [10, 4, 3],
      [11, 4, 3],
      [12, 4, 3],
    ];
    for (const [n, cols, rows] of expectedCommon) {
      assert.deepEqual(computeGrid(n, 'post'), { cols, rows, capacity: cols * rows });
      assert.deepEqual(computeGrid(n, 'story'), { cols, rows, capacity: cols * rows });
    }
    assert.deepEqual(computeGrid(7, 'post'), { cols: 4, rows: 2, capacity: 8 });
    assert.deepEqual(computeGrid(8, 'post'), { cols: 4, rows: 2, capacity: 8 });
    assert.deepEqual(computeGrid(7, 'story'), { cols: 2, rows: 4, capacity: 8 });
    assert.deepEqual(computeGrid(8, 'story'), { cols: 2, rows: 4, capacity: 8 });
  });
});

describe('v2.8.0 Fase 5B — Paginação automática e filtro Top 12', () => {
  it('divide mais de 12 obras no Mosaico em 1/2 e 2/2 e respeita onlyTop12', () => {
    const works = Array.from({ length: 15 }, (_, idx) => ({
      id: `w-${idx + 1}`,
      title: `Obra ${idx + 1}`,
      rating: ((idx % 5) + 1) * 20, // 20..100
    }));

    const pages = paginateShareWorks(works, { model: 'mosaic', ratio: 'story', onlyTop12: false });
    assert.equal(pages.length, 2);
    assert.equal(pages[0].items.length, MOSAIC_MAX_PER_PAGE);
    assert.equal(pages[0].pageLabel, '1/2');
    assert.equal(pages[1].items.length, 3);
    assert.equal(pages[1].pageLabel, '2/2');

    const top12Pages = paginateShareWorks(works, { model: 'mosaic', ratio: 'story', onlyTop12: true });
    assert.equal(top12Pages.length, 1);
    assert.equal(top12Pages[0].items.length, 12);
    assert.equal(top12Pages[0].pageLabel, '');
    // As 3 piores notas (20) ficam de fora
    assert.ok(top12Pages[0].items.every((w) => w.rating > 20));
  });

  it('pagina o Modelo B (Lista editorial) com 7 itens em Story e 5 itens em Post', () => {
    const works = Array.from({ length: 9 }, (_, i) => ({ id: `l-${i}`, title: `Item ${i}` }));
    const storyPages = paginateShareWorks(works, { model: 'list', ratio: 'story' });
    assert.equal(LIST_PAGE_CAPACITY.story, 7);
    assert.equal(storyPages.length, 2);
    assert.equal(storyPages[0].items.length, 7);
    assert.equal(storyPages[1].items.length, 2);
    assert.equal(storyPages[0].pageLabel, '1/2');
    assert.equal(storyPages[1].pageLabel, '2/2');

    const postPages = paginateShareWorks(works, { model: 'list', ratio: 'post' });
    assert.equal(LIST_PAGE_CAPACITY.post, 5);
    assert.equal(postPages.length, 2);
    assert.equal(postPages[0].items.length, 5);
    assert.equal(postPages[1].items.length, 4);
  });
});

describe('v2.8.0 Fase 5B — Filtro Mês/Ano no fuso local, média pt-BR e horas lidas', () => {
  it('interpreta datas locais sem deslocar mês em fronteiras de fuso horário', () => {
    assert.deepEqual(parseLocalYearMonth('2026-11-30'), { year: 2026, month: 11 });
    assert.deepEqual(parseLocalYearMonth('2026-12-01'), { year: 2026, month: 12 });

    const lateNovLocal = new Date(2026, 10, 30, 23, 45, 0); // 30 Nov local 23:45
    const works = [
      {
        id: 'nov-book',
        domain: 'reading',
        title: 'Livro de Novembro',
        status: 'completed',
        firstCompletedAt: lateNovLocal.toISOString(),
        rating: 92,
      },
      {
        id: 'nov-book-linked',
        domain: 'reading',
        title: 'Livro via Biblioteca',
        status: 'completed',
        rating: 88,
      },
      {
        id: 'nov-film',
        domain: 'cinema',
        title: 'Filme de Novembro',
        status: 'completed',
        completedDate: '2026-11-15',
        rating: 100,
      },
      {
        id: 'dec-film',
        domain: 'cinema',
        title: 'Filme de Dezembro',
        status: 'completed',
        completedDate: '2026-12-01',
        rating: 80,
      },
      {
        id: 'backlog-only',
        domain: 'cinema',
        title: 'Não concluído',
        status: 'playing',
        createdAt: '2026-11-10',
      },
    ];
    const books = [{ id: 'b1', workId: 'nov-book-linked', firstCompletedAt: '2026-11-28' }];

    const novAll = filterWorksByMonthYear(works, { year: 2026, month: 11, domain: 'all', books });
    assert.deepEqual(
      novAll.map((w) => w.id).sort(),
      ['nov-book', 'nov-book-linked', 'nov-film']
    );

    const novReading = filterWorksByMonthYear(works, {
      year: 2026,
      month: 11,
      domain: 'reading',
      books,
    });
    assert.deepEqual(
      novReading.map((w) => w.id).sort(),
      ['nov-book', 'nov-book-linked']
    );
  });

  it('calcula média em pt-BR (vírgula) e oculta média quando nenhuma obra tem nota', () => {
    const avg = computeWorksAveragePtBr([
      { id: '1', rating: 90 }, // 4.5
      { id: '2', rating: 94 }, // 4.7
    ]);
    assert.equal(avg.formattedPtBr, '4,6');

    const headerRated = buildCollectionShareHeader({
      title: 'NOVEMBRO 2026',
      works: [
        { id: '1', rating: 90 },
        { id: '2', rating: 94 },
      ],
      domain: 'reading',
      readingHours: { formattedHours: '12,5 h' },
    });
    assert.equal(headerRated.subtitle, '2 LIVROS · MÉDIA 4,6 · 12,5 H LIDAS');

    const unrated = computeWorksAveragePtBr([
      { id: '1', rating: null },
      { id: '2', rating: undefined },
    ]);
    assert.equal(unrated.formattedPtBr, '');

    const headerUnrated = buildCollectionShareHeader({
      title: 'LISTA SEM NOTAS',
      works: [{ id: '1', rating: null }],
      domain: 'all',
    });
    assert.equal(headerUnrated.subtitle, '1 OBRA');
    assert.ok(!headerUnrated.subtitle.includes('MÉDIA'));
  });

  it('soma horas lidas do mês reutilizando readingTime.js (incluindo teto legado de 30 min)', () => {
    const sessions = [
      { id: 's1', localDate: '2026-11-05', activeMs: 3_600_000 }, // 1h real
      { id: 's2', localDate: '2026-11-12', durationSeconds: 7200 }, // legado -> teto 30 min (0.5h)
      { id: 's3', localDate: '2026-12-01', activeMs: 5_000_000 }, // outro mês
    ];

    const withLegacy = computeShareMonthReadingHours({
      sessions,
      year: 2026,
      month: 11,
      prefs: { includeLegacyReadingHistory: true },
    });
    assert.equal(withLegacy.hours, 1.5);
    assert.equal(withLegacy.estimated, true);
    assert.equal(withLegacy.formattedHours, '~1,5 h');

    const withoutLegacy = computeShareMonthReadingHours({
      sessions,
      year: 2026,
      month: 11,
      prefs: { includeLegacyReadingHistory: false },
    });
    assert.equal(withoutLegacy.hours, 1);
    assert.equal(withoutLegacy.estimated, false);
    assert.equal(withoutLegacy.formattedHours, '1 h');
  });
});

describe('v2.8.0 Fase 5B — Proporção de capas, fallback por capa e Modelo B sem linhas divisórias', () => {
  it('usa 1:1 somente quando todas as obras são Música, e 2:3 quando misto', () => {
    assert.equal(
      resolveCollectionCoverAspect([
        { id: 'm1', domain: 'music' },
        { id: 'm2', domain: 'music' },
      ]).aspect,
      '1:1'
    );
    assert.equal(
      resolveCollectionCoverAspect([
        { id: 'm1', domain: 'music' },
        { id: 'b1', domain: 'reading' },
      ]).aspect,
      '2:3'
    );
  });

  it('no Mosaico aplica fallback tipográfico somente na capa ausente, preservando capas carregadas', () => {
    const canvas = createMockCanvas();
    const coverMap = new Map([['w1', { width: 300, height: 450 }]]);
    renderCollectionShareCardToCanvas(canvas, {
      works: [
        { id: 'w1', title: 'Obra Com Capa', rating: 90 },
        { id: 'w2', title: 'Obra Sem Capa', rating: 80 },
      ],
      title: 'SELEÇÃO',
      model: 'mosaic',
      ratio: 'story',
      palette: 'paper',
      coverImagesById: coverMap,
    });
    const meta = canvas._meta();
    assert.equal(meta.drawImageCalls, 1, 'Somente w1 deve chamar drawImage');
    assert.ok(
      meta.texts.some((t) => t.includes('Obra Sem Capa')),
      'Somente w2 deve cair no fallback tipográfico com título'
    );
    assert.ok(
      !meta.texts.some((t) => t.includes('Obra Com Capa')),
      'w1 com imagem carregada não deve renderizar fallback tipográfico'
    );
  });

  it('no Modelo B (Lista editorial) desenha capas, estrelas vetoriais, título/autor e ZERO linhas divisórias', () => {
    const canvas = createMockCanvas();
    const works = [
      { id: 'a', title: 'Duna', author: 'Frank Herbert', rating: 100 },
      { id: 'b', title: 'Sertões', author: 'Euclides da Cunha', rating: 90 },
      { id: 'c', title: 'Solaris', author: 'Stanisław Lem', rating: 86 },
      { id: 'd', title: 'Neuromancer', author: 'William Gibson', rating: 84 },
      { id: 'e', title: 'Ficções', author: 'Jorge Luis Borges', rating: 96 },
    ];
    renderCollectionShareCardToCanvas(canvas, {
      works,
      title: 'FAVORITOS DO ANO',
      model: 'list',
      ratio: 'post',
      palette: 'ink',
      caption: 'Cinco leituras marcantes.',
      pageLabel: '1/2',
    });

    const meta = canvas._meta();
    assert.equal(meta.strokeCalls, 0, 'Modelo B não pode chamar ctx.stroke() para divisórias');
    assert.equal(meta.strokeRectCalls, 0, 'Modelo B não pode chamar ctx.strokeRect()');
    assert.ok(meta.texts.includes('Duna'));
    assert.ok(meta.texts.includes('Frank Herbert'));
    assert.ok(meta.texts.includes('5,0'));
    assert.ok(meta.texts.includes('OMNIPRISM'));
    assert.ok(meta.texts.includes('1/2'));
    assert.equal(SHARE_STUDIO_MODELS.length, 2);
  });
});

describe('v2.8.0 Fase 5B — Fundo personalizado: validação, redimensionamento, véu/contraste WCAG e Cache API', () => {
  it('valida formatos/tamanho (<= 10 MB) e calcula redução mantendo lado maior <= 1920 px', () => {
    assert.equal(validateCustomBackgroundFile({ type: 'image/jpeg', size: 1024 }).ok, true);
    assert.equal(validateCustomBackgroundFile({ type: 'image/png', size: 1024 }).ok, true);
    assert.equal(validateCustomBackgroundFile({ type: 'image/webp', size: 1024 }).ok, true);
    assert.equal(validateCustomBackgroundFile({ type: 'image/gif', size: 1024 }).ok, false);
    assert.equal(
      validateCustomBackgroundFile({ type: 'image/png', size: SHARE_BG_MAX_BYTES + 1 }).ok,
      false
    );

    const shrunk = computeBackgroundResizeDimensions(4000, 3000, SHARE_BG_MAX_EDGE_PX);
    assert.equal(shrunk.width, 1920);
    assert.equal(shrunk.height, 1440);

    const untouched = computeBackgroundResizeDimensions(1080, 1350, SHARE_BG_MAX_EDGE_PX);
    assert.deepEqual(untouched, { width: 1080, height: 1350 });
  });

  it('garante contraste WCAG >= 4.5:1 em fundos sintéticos escuros, claros e médios em todos os níveis de véu', () => {
    const darkLum = sampleLuminanceFromRgbaPixels(makeSolidRgbaPixels(15, 15, 20));
    const brightLum = sampleLuminanceFromRgbaPixels(makeSolidRgbaPixels(245, 245, 240));
    const midLum = sampleLuminanceFromRgbaPixels(makeSolidRgbaPixels(140, 140, 140));

    assert.equal(SHARE_BG_VEIL_OPTIONS.length, 3);
    for (const opt of SHARE_BG_VEIL_OPTIONS) {
      const resDark = resolveCustomBackgroundVeilAndText(darkLum, opt.id);
      assert.equal(resDark.inkMode, 'light');
      assert.ok(resDark.contrastRatio >= 4.5, `Fundo escuro (${opt.id}) contraste=${resDark.contrastRatio}`);

      const resBright = resolveCustomBackgroundVeilAndText(brightLum, opt.id);
      assert.equal(resBright.inkMode, 'dark');
      assert.ok(resBright.contrastRatio >= 4.5, `Fundo claro (${opt.id}) contraste=${resBright.contrastRatio}`);

      const resMid = resolveCustomBackgroundVeilAndText(midLum, opt.id);
      assert.ok(resMid.contrastRatio >= 4.5, `Fundo médio (${opt.id}) contraste=${resMid.contrastRatio}`);
    }
  });

  it('persiste e remove o fundo personalizado via Cache API (sem localStorage) e renderiza no cartão individual', async () => {
    const store = new Map();
    const mockCaches = {
      open: async (name) => {
        assert.equal(name, SHARE_BG_CACHE_NAME);
        return {
          put: async (url, response) => store.set(url, response),
          match: async (url) => store.get(url) || null,
          delete: async (url) => store.delete(url),
        };
      },
    };

    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' });
    await saveCustomShareBackground(
      { blob, avgLuminance: 0.88, veilIntensity: 'strong', width: 1080, height: 1920 },
      { cacheStorage: mockCaches }
    );
    const loaded = await loadCustomShareBackground({ cacheStorage: mockCaches });
    assert.ok(loaded?.blob);
    assert.equal(loaded.veilIntensity, 'strong');
    assert.ok(Math.abs(loaded.avgLuminance - 0.88) < 0.01);

    // Renderiza cartão individual com paleta 'custom'
    const canvas = createMockCanvas();
    const veil = resolveCustomBackgroundVeilAndText(loaded.avgLuminance, loaded.veilIntensity);
    renderWorkShareCardToCanvas(
      canvas,
      { id: 'w1', title: 'Grande Sertão', author: 'Guimarães Rosa', rating: 100 },
      {
        palette: 'custom',
        ratio: 'story',
        customBackground: {
          image: { width: 1080, height: 1920 },
          veilColor: veil.veilColor,
          inkMode: veil.inkMode,
        },
      }
    );
    assert.ok(canvas._meta().drawImageCalls >= 1);

    await removeCustomShareBackground({ cacheStorage: mockCaches });
    const afterRemove = await loadCustomShareBackground({ cacheStorage: mockCaches });
    assert.equal(afterRemove, null);

    const bgSrc = fs.readFileSync(path.join(ROOT, 'src/lib/shareBackground.js'), 'utf8');
    const bgCodeOnly = bgSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.ok(!/\blocalStorage\b/.test(bgCodeOnly), 'shareBackground.js nunca pode usar localStorage');
  });
});

describe('v2.8.0 Fase 5B — Web Share API, Salvar no Perfil, 4 paletas e contratos de UI', () => {
  it('verifica navigator.canShare({ files }) antes de navigator.share e faz fallback para download', async () => {
    const order = [];
    const entry = { blob: new Blob(['png'], { type: 'image/png' }), filename: 'card-1.png' };

    const resShared = await shareOrDownloadPngFiles([entry], {
      title: 'Coleção',
      navigatorImpl: {
        canShare: ({ files }) => {
          order.push('canShare');
          return Array.isArray(files) && files.length === 1;
        },
        share: async ({ files }) => {
          order.push('share');
          assert.equal(files.length, 1);
        },
      },
      downloadFn: () => {
        order.push('download');
      },
    });
    assert.deepEqual(order, ['canShare', 'share']);
    assert.deepEqual(resShared, { mode: 'shared', count: 1 });

    let shareCalled = false;
    const downloaded = [];
    const resFallback = await shareOrDownloadPngFiles([entry, { ...entry, filename: 'card-2.png' }], {
      navigatorImpl: {
        canShare: () => false,
        share: async () => {
          shareCalled = true;
        },
      },
      downloadFn: (_blob, name) => downloaded.push(name),
    });
    assert.equal(shareCalled, false);
    assert.deepEqual(downloaded, ['card-1.png', 'card-2.png']);
    assert.deepEqual(resFallback, { mode: 'downloaded', count: 2 });

    assert.equal(
      buildCollectionShareFilename('Novembro 2026', 'story', 0, 2),
      'omniprism-novembro-2026-story-1de2.png'
    );
  });

  it('Salvar no Perfil cria publicação real via createProfilePost (profile_posts)', async () => {
    const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const created = await createProfilePost(
      {
        media: [pngBlob],
        caption: 'NOVEMBRO 2026 · 4 LIVROS',
        workId: null,
      },
      {
        imageProcessor: async (blob) => ({
          id: 'media-share-1',
          type: 'image',
          mimeType: 'image/png',
          blob,
          thumb: blob,
          w: 1080,
          h: 1920,
          order: 0,
        }),
      }
    );
    assert.ok(created?.id);
    assert.equal(created.caption, 'NOVEMBRO 2026 · 4 LIVROS');
    assert.equal(created.media.length, 1);
    const fetched = await getProfilePost(created.id);
    assert.equal(fetched?.id, created.id);
  });

  it('expõe 4 paletas, zero linear-gradient nos arquivos de Share, todas as entradas e mantém DB v6 / v2.7.4', () => {
    assert.equal(SHARE_CARD_PALETTES.length, 4);
    assert.ok(SHARE_CARD_PALETTES.some((p) => p.id === 'custom'));

    const shareFiles = [
      'src/lib/workShareCard.js',
      'src/lib/collectionShareCard.js',
      'src/lib/shareBackground.js',
      'src/components/ShareStudioModal.jsx',
      'src/components/work/WorkShareCardModal.jsx',
      'src/components/WrappedModal.jsx',
    ];
    for (const rel of shareFiles) {
      const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(!/linear-gradient/i.test(code), `${rel} não pode conter linear-gradient`);
      assert.ok(!/radial-gradient/i.test(code), `${rel} não pode conter radial-gradient`);
      assert.ok(!/bg-gradient-/i.test(code), `${rel} não pode conter bg-gradient-`);
    }

    const workDetailSrc = fs.readFileSync(path.join(ROOT, 'src/components/WorkDetailPage.jsx'), 'utf8');
    const listSrc = fs.readFileSync(path.join(ROOT, 'src/screens/ListScreen.jsx'), 'utf8');
    const libSrc = fs.readFileSync(path.join(ROOT, 'src/components/MyLibrarySection.jsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    const studioSrc = fs.readFileSync(path.join(ROOT, 'src/components/ShareStudioModal.jsx'), 'utf8');
    const wrappedSrc = fs.readFileSync(path.join(ROOT, 'src/components/WrappedModal.jsx'), 'utf8');

    assert.ok(workDetailSrc.includes('work-top-share-btn'));
    assert.ok(listSrc.includes('estante-batch-share-btn'));
    assert.ok(listSrc.includes("id: 'share-studio'"));
    assert.ok(libSrc.includes('library-collection-share-'));
    assert.ok(appSrc.includes("import('./components/ShareStudioModal')"));
    assert.ok(studioSrc.includes('createProfilePost'));
    assert.ok(studioSrc.includes('disabled={isEmpty || exporting || savingToProfile}'));
    assert.ok(wrappedSrc.includes('ShareStudioModal'));

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.10.0');
    assert.equal(RELATIONAL_DB_VERSION, 6);
  });
});
