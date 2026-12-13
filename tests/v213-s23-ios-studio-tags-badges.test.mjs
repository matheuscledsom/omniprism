import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { extractAkashicWorkFields } from '../src/lib/akashicFields.js';
import {
  applyManualWorkSelection,
  filterShareStudioWorks,
  resolveShareStudioTabs,
  selectTopNWorks,
  toggleWorkIdInSelection,
} from '../src/lib/shareStudioSelection.js';
import {
  drawPlatformSquircleBadge,
  formatWhereConsumedPhrase,
  getWhereConsumedLabel,
  getWorldPlatformPresets,
  resolvePlatformBadge,
} from '../src/services/platformBadges.js';
import {
  drawGlassCardToCanvas,
  GLASS_BLUR_LEVELS,
  normalizeGlassBlurLevel,
} from '../src/services/shareCardGlassRenderer.js';
import { computeGlassCardLayout, GLASS_CARD_METRICS } from '../src/services/shareCardLayout.js';
import { buildShareModel } from '../src/services/shareCardModel.js';
import {
  getWorldReactionTags,
  MAX_REACTION_TAGS,
  normalizeReactionTags,
  resolveReactionTagObjects,
  toggleReactionTag,
  WORLD_REACTION_TAGS,
} from '../src/services/worldReactionTags.js';

const ROOT = process.cwd();

function createMockCanvas(width = 1080, height = 1920) {
  const ops = [];
  let filterUsed = false;
  const ctx = {
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    get filter() {
      return 'none';
    },
    set filter(_v) {
      filterUsed = true;
    },
    save: () => ops.push(['save']),
    restore: () => ops.push(['restore']),
    scale: () => {},
    beginPath: () => ops.push(['beginPath']),
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    arc: () => {},
    clip: () => {},
    fill: () => ops.push(['fill', ctx.fillStyle]),
    stroke: () => ops.push(['stroke', ctx.strokeStyle]),
    fillRect: (x, y, w, h) => ops.push(['fillRect', x, y, w, h, ctx.fillStyle]),
    strokeRect: (x, y, w, h) => ops.push(['strokeRect', x, y, w, h]),
    drawImage: () => ops.push(['drawImage']),
    fillText: (text, x, y) => ops.push(['fillText', text, x, y]),
    measureText: (txt) => ({ width: String(txt || '').length * 14 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    getImageData: (_x, _y, w, h) => ({
      data: new Uint8ClampedArray(Math.max(1, w * h) * 4).fill(40),
    }),
  };
  return {
    width,
    height,
    getContext: () => ctx,
    _ops: () => ops,
    _filterUsed: () => filterUsed,
  };
}

describe('OmniPrism v2.13.0 — Etapas S2 & S3: Tags de Sentimento, Emblemas Coloridos, Desfoque e Share Studio iOS', () => {
  it('1. define exatamente 10 tags curadas por mundo (40 tags: 4 positivas, 3 neutras, 3 negativas) com limite de 3 e persistencia JSONB', () => {
    const domains = ['cinema', 'reading', 'games', 'music'];
    let total = 0;

    for (const d of domains) {
      const list = getWorldReactionTags(d);
      assert.equal(list.length, 10, `${d} deve ter exatamente 10 tags`);
      assert.equal(list.filter((t) => t.tone === 'positive').length, 4, `${d}: 4 positivas`);
      assert.equal(list.filter((t) => t.tone === 'neutral').length, 3, `${d}: 3 neutras`);
      assert.equal(list.filter((t) => t.tone === 'negative').length, 3, `${d}: 3 negativas`);
      total += list.length;
    }
    assert.equal(total, 40);
    assert.equal(Object.keys(WORLD_REACTION_TAGS).length, 4);

    // Confere rótulos exatos chave de cada mundo
    assert.ok(getWorldReactionTags('cinema').some((t) => t.label === 'Obra-prima'));
    assert.ok(getWorldReactionTags('cinema').some((t) => t.label === 'Tenso do início ao fim'));
    assert.ok(getWorldReactionTags('reading').some((t) => t.label === 'Devorei rápido'));
    assert.ok(getWorldReactionTags('reading').some((t) => t.label === 'Abandonei no meio'));
    assert.ok(getWorldReactionTags('games').some((t) => t.label === 'Gameplay perfeito'));
    assert.ok(getWorldReactionTags('games').some((t) => t.label === 'Mal otimizado'));
    assert.ok(getWorldReactionTags('music').some((t) => t.label === 'Sem pulos'));
    assert.ok(getWorldReactionTags('music').some((t) => t.label === 'Para ouvir dirigindo'));

    // Limite máximo de 3 tags + toggle
    assert.equal(MAX_REACTION_TAGS, 3);
    let sel = [];
    sel = toggleReactionTag(sel, 'cinema-obra-prima', 'cinema');
    sel = toggleReactionTag(sel, 'cinema-emocionante', 'cinema');
    sel = toggleReactionTag(sel, 'cinema-reflexivo', 'cinema');
    sel = toggleReactionTag(sel, 'cinema-cansativo', 'cinema'); // 4ª ignorada
    assert.equal(sel.length, 3);
    assert.equal(sel.includes('cinema-cansativo'), false);

    // Remover 1 permite adicionar outra
    sel = toggleReactionTag(sel, 'cinema-reflexivo', 'cinema');
    assert.equal(sel.length, 2);
    sel = toggleReactionTag(sel, 'cinema-cansativo', 'cinema');
    assert.equal(sel.length, 3);

    // Normalização por rótulo também funciona e limita a 3
    const resolved = resolveReactionTagObjects(
      ['Viciante', 'Nostálgico', 'Desafiador', 'Frustrante'],
      'games'
    );
    assert.equal(resolved.length, 3);
    assert.deepEqual(
      resolved.map((t) => t.label),
      ['Viciante', 'Nostálgico', 'Desafiador']
    );

    // Persistência em extractAkashicWorkFields (progress_data JSONB / backup v2)
    const extracted = extractAkashicWorkFields({
      reactionTags: normalizeReactionTags(sel, 'cinema'),
    });
    assert.deepEqual(extracted.reactionTags, sel);
  });

  it('2. resolve emblemas coloridos estilo squircle iOS (Netflix, YouTube, Steam, PCSX2, PS1, Epic, Kindle, Spotify) e frases por mundo', () => {
    const cases = [
      ['Netflix', 'cinema', 'netflix', 'rgb(20, 20, 20)', 'rgb(229, 9, 20)'],
      ['YouTube', 'cinema', 'youtube', 'rgb(255, 0, 0)', 'rgb(255, 255, 255)'],
      ['Prime Video', 'cinema', 'prime_video', 'rgb(0, 168, 225)', 'rgb(15, 23, 42)'],
      ['Disney+', 'cinema', 'disney_plus', 'rgb(17, 60, 207)', 'rgb(125, 211, 252)'],
      ['Max / HBO', 'cinema', 'max_hbo', 'rgb(88, 34, 180)', 'rgb(255, 255, 255)'],
      ['Crunchyroll', 'cinema', 'crunchyroll', 'rgb(244, 117, 33)', 'rgb(255, 255, 255)'],
      ['Cinema', 'cinema', 'cinema', 'rgb(217, 119, 6)', 'rgb(255, 255, 255)'],
      ['IMAX', 'cinema', 'imax', 'rgb(0, 87, 184)', 'rgb(255, 255, 255)'],
      ['Steam', 'games', 'steam', 'rgb(23, 26, 33)', 'rgb(102, 192, 244)'],
      ['Epic Games', 'games', 'epic_games', 'rgb(18, 18, 18)', 'rgb(255, 255, 255)'],
      ['PS1', 'games', 'ps1', 'rgb(209, 213, 219)', 'rgb(223, 0, 36)'],
      ['PCSX2', 'games', 'ps2', 'rgb(10, 17, 40)', 'rgb(37, 99, 235)'],
      ['PS5', 'games', 'ps4_ps5', 'rgb(0, 67, 156)', 'rgb(255, 255, 255)'],
      ['Xbox', 'games', 'xbox', 'rgb(16, 124, 16)', 'rgb(255, 255, 255)'],
      ['Switch', 'games', 'switch_emu', 'rgb(230, 0, 18)', 'rgb(255, 255, 255)'],
      ['Kindle', 'reading', 'kindle', 'rgb(26, 143, 227)', 'rgb(255, 255, 255)'],
      ['Xteink', 'reading', 'xteink', 'rgb(17, 24, 39)', 'rgb(226, 232, 240)'],
      ['Físico', 'reading', 'fisico', 'rgb(180, 83, 9)', 'rgb(255, 255, 255)'],
      ['Spotify', 'music', 'spotify', 'rgb(29, 185, 84)', 'rgb(255, 255, 255)'],
      ['YouTube Music', 'music', 'youtube_music', 'rgb(255, 0, 0)', 'rgb(255, 255, 255)'],
      ['Apple Music', 'music', 'apple_music', 'rgb(250, 36, 60)', 'rgb(255, 255, 255)'],
      ['Deezer', 'music', 'deezer', 'rgb(162, 56, 255)', 'rgb(255, 255, 255)'],
      ['Vinil', 'music', 'vinil', 'rgb(31, 41, 55)', 'rgb(245, 158, 11)'],
    ];

    const canvas = createMockCanvas(200, 200);
    const ctx = canvas.getContext('2d');

    for (const [text, domain, expectedId, expectedBg, expectedAccent] of cases) {
      const badge = resolvePlatformBadge(text, domain);
      assert.equal(badge.id, expectedId, `Texto "${text}" deve resolver para "${expectedId}"`);
      assert.equal(badge.bgColor, expectedBg);
      assert.equal(badge.accentColor, expectedAccent);
      assert.equal(badge.isFallback, false);
      drawPlatformSquircleBadge(ctx, badge, 10, 10, 26);
    }

    // PS1 possui as 4 cores retrô clássicas
    const ps1 = resolvePlatformBadge('PS1', 'games');
    assert.equal(ps1.colors.length, 4);

    // Local personalizado cai no fallback colorido do mundo sem quebrar
    const customVenue = resolvePlatformBadge('Cine Clube da Praça', 'cinema');
    assert.equal(customVenue.isFallback, true);
    drawPlatformSquircleBadge(ctx, customVenue, 10, 10, 26);

    // Frases adaptadas aos 4 mundos
    assert.equal(getWhereConsumedLabel('cinema'), 'Assistido no:');
    assert.equal(getWhereConsumedLabel('reading'), 'Lido no:');
    assert.equal(getWhereConsumedLabel('games'), 'Jogado no:');
    assert.equal(getWhereConsumedLabel('music'), 'Ouvido no:');
    assert.equal(formatWhereConsumedPhrase('Netflix', 'cinema'), 'Assistido no: Netflix');
    assert.equal(formatWhereConsumedPhrase('Kindle', 'reading'), 'Lido no: Kindle');
    assert.equal(formatWhereConsumedPhrase('PCSX2', 'games'), 'Jogado no: PCSX2');
    assert.equal(formatWhereConsumedPhrase('Spotify', 'music'), 'Ouvido no: Spotify');

    // Presets rápidos disponíveis para todos os 4 mundos
    for (const d of ['cinema', 'games', 'reading', 'music']) {
      assert.ok(getWorldPlatformPresets(d).length >= 3);
    }
  });

  it('3. Cartao Glass exibe REVIEW OMNIPRISM sem icone de compartilhar, Nota OmniPrism, Comecei/Terminei/Desisti e Tags', () => {
    assert.equal(GLASS_CARD_METRICS.headerPillLabel, 'REVIEW OMNIPRISM');

    // Obra concluída com Comecei + Terminei + Plataforma + 3 Tags
    const completedModel = buildShareModel(
      {
        id: 'g-mgs3',
        domain: 'games',
        title: 'Metal Gear Solid 3',
        developer: 'Konami',
        releaseYear: 2004,
        rating: 95,
        ratingSource: 'manual',
        startedAt: '2026-11-01',
        firstCompletedAt: '2026-12-10',
        gamePlatform: 'PCSX2',
        notes: 'Um dos finais mais marcantes dos videogames.',
        reactionTags: ['games-historia-marcante', 'games-nostalgico', 'games-atmosfera-unica'],
      },
      'games'
    );

    assert.equal(completedModel.reactionTags.length, 3);
    assert.deepEqual(
      completedModel.pills.map((p) => [p.id, p.label, p.value]),
      [
        ['started', 'Comecei:', '01/11/2026'],
        ['finished', 'Terminei:', '10/12/2026'],
        ['where', 'Jogado no:', 'PCSX2'],
      ]
    );
    assert.equal(completedModel.pills[2].platformBadge?.id, 'ps2');

    const layout = computeGlassCardLayout(completedModel, { format: 'story' });
    assert.equal(layout.header.pill.label, 'REVIEW OMNIPRISM');
    assert.equal(layout.header.shareIcon, null, 'Ícone de compartilhar deve ser removido do cartão exportado');
    assert.equal(layout.hero.personalRating.prefixLabel, 'Nota OmniPrism:');
    assert.equal(layout.tags.items.length, 3);
    assert.equal(layout.pills.items.length, 3);

    // Todos os elementos dentro do cartão
    for (const tag of layout.tags.items) {
      assert.ok(tag.x >= layout.card.x && tag.x + tag.width <= layout.card.x + layout.card.width);
    }
    for (const pill of layout.pills.items) {
      assert.ok(pill.x >= layout.card.x && pill.x + pill.width <= layout.card.x + layout.card.width);
    }

    // Obra abandonada (dropped): mostra Comecei + Desisti e OMITE Terminei
    const droppedModel = buildShareModel(
      {
        id: 'b-drop',
        domain: 'reading',
        title: 'Livro Arrastado',
        status: 'dropped',
        startedReadingAt: '2026-05-03',
        firstCompletedAt: '2026-06-01', // deve ser ignorado/omitido quando dropped!
        bookFormat: 'Kindle',
      },
      'reading'
    );
    assert.equal(droppedModel.dropped, true);
    assert.deepEqual(
      droppedModel.pills.map((p) => [p.id, p.value]),
      [
        ['started', '03/05/2026'],
        ['dropped', 'Desisti'],
        ['where', 'Kindle'],
      ]
    );
    assert.equal(
      droppedModel.pills.some((p) => p.label === 'Terminei:'),
      false,
      'Obra abandonada nunca deve exibir Terminei'
    );
  });

  it('4. niveis de desfoque (none, soft, medium, strong) usam passos offscreen configuraveis sem ctx.filter', () => {
    assert.equal(normalizeGlassBlurLevel('none'), 'none');
    assert.equal(normalizeGlassBlurLevel('soft'), 'soft');
    assert.equal(normalizeGlassBlurLevel('medium'), 'medium');
    assert.equal(normalizeGlassBlurLevel('strong'), 'strong');
    assert.equal(GLASS_BLUR_LEVELS.none.glassSteps, 0);
    assert.equal(GLASS_BLUR_LEVELS.soft.glassSteps, 2);
    assert.equal(GLASS_BLUR_LEVELS.medium.glassSteps, 4);
    assert.equal(GLASS_BLUR_LEVELS.strong.glassSteps, 6);

    const model = buildShareModel(
      { id: 'c1', domain: 'cinema', title: 'Interestelar', rating: 90, ratingSource: 'manual' },
      'cinema'
    );

    for (const [level, expectedSteps] of [
      ['none', 0],
      ['soft', 2],
      ['medium', 4],
      ['strong', 6],
    ]) {
      const target = createMockCanvas(540, 960);
      const res = drawGlassCardToCanvas(target, model, {
        format: 'story',
        scale: 0.5,
        blurLevel: level,
        createCanvas: (w, h) => createMockCanvas(w, h),
      });
      assert.equal(res.blurLevel, level);
      assert.equal(res.blurSteps, expectedSteps);
      assert.equal(target._filterUsed(), false, `Nunca deve usar ctx.filter em blurLevel=${level}`);
      assert.ok(
        target._ops().some((op) => op[0] === 'fillText' && op[1] === 'REVIEW OMNIPRISM'),
        'Deve desenhar cabeçalho REVIEW OMNIPRISM'
      );
      assert.ok(
        target._ops().some((op) => op[0] === 'fillText' && op[1] === 'Nota OmniPrism:'),
        'Deve desenhar Nota OmniPrism:'
      );
    }
  });

  it('5. Share Studio iOS tem 4 abas (Obras nos modos multiobra), selecao manual (Top 6 / Top 12 / Limpar) e switches nativos', () => {
    assert.deepEqual(
      resolveShareStudioTabs('work').map((t) => t.value),
      ['fundo', 'cartao', 'tags']
    );
    assert.deepEqual(
      resolveShareStudioTabs('month').map((t) => t.value),
      ['fundo', 'cartao', 'tags', 'obras']
    );
    assert.deepEqual(
      resolveShareStudioTabs('batch').map((t) => t.value),
      ['fundo', 'cartao', 'tags', 'obras']
    );
    assert.deepEqual(
      resolveShareStudioTabs('collection').map((t) => t.value),
      ['fundo', 'cartao', 'tags', 'obras']
    );

    const catalog = Array.from({ length: 15 }, (_, idx) => ({
      id: `w-${idx + 1}`,
      title: `Obra ${idx + 1}`,
      director: idx === 4 ? 'Christopher Nolan' : 'Diretor',
      rating: (idx + 1) * 6,
    }));

    // Busca na aba Obras
    const filtered = filterShareStudioWorks(catalog, 'nolan');
    assert.deepEqual(
      filtered.map((w) => w.id),
      ['w-5']
    );

    // Atalho Top 6 e Top 12
    const top6 = selectTopNWorks(catalog, 6);
    assert.equal(top6.size, 6);
    assert.ok(top6.has('w-15'));
    assert.equal(applyManualWorkSelection(catalog, top6).length, 6);

    const top12 = selectTopNWorks(catalog, 12);
    assert.equal(top12.size, 12);

    // Alternar manualmente uma obra + Limpar
    const toggled = toggleWorkIdInSelection(top6, 'w-15', catalog);
    assert.equal(toggled.has('w-15'), false);
    assert.equal(toggled.size, 5);
    assert.equal(applyManualWorkSelection(catalog, new Set()).length, 0);

    // Contrato da UI iOS em ShareStudioModal.jsx
    const studioSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ShareStudioModal.jsx'),
      'utf8'
    );
    assert.ok(studioSrc.includes('NativeGroupedList'));
    assert.ok(studioSrc.includes('role="switch"'));
    assert.ok(studioSrc.includes('share-studio-tab-fundo'));
    assert.ok(studioSrc.includes('share-studio-tab-cartao'));
    assert.ok(studioSrc.includes('share-studio-tab-tags'));
    assert.ok(studioSrc.includes('share-studio-tab-obras'));
    assert.ok(studioSrc.includes('Top 6'));
    assert.ok(studioSrc.includes('Top 12'));
    assert.ok(studioSrc.includes('Salvar imagem'));
    assert.ok(studioSrc.includes('Publicar no Perfil'));
  });
});
