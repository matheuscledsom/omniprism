import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { computeGlassCardLayout } from '../src/services/shareCardLayout.js';
import {
  SHARE_CARD_BRAND_TEXT,
  buildShareModel,
  buildShareSubtitle,
  formatShareCardDatePtBr,
  loadGlassSharePrefs,
  resolveSharePersonalRating,
  resolveSharePublicBadge,
  saveGlassSharePrefs,
} from '../src/services/shareCardModel.js';
import {
  MOTIF_DEFAULT_HEIGHT,
  MOTIF_DEFAULT_WIDTH,
  drawOmniPrismFooterMark,
  drawShareCardMotif,
  fnv1a32,
  generateMotifGeometry,
  mulberry32,
} from '../src/services/shareCardMotifs.js';
import { drawGlassCardToCanvas } from '../src/services/shareCardGlassRenderer.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function createSimpleMockCanvas(width = 1080, height = 1920) {
  const texts = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    save: () => {},
    restore: () => {},
    scale: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    arc: () => {},
    rect: () => {},
    clip: () => {},
    fill: () => {},
    stroke: () => {},
    fillRect: () => {},
    drawImage: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    measureText: (txt) => ({ width: String(txt || '').length * 14 }),
    fillText: (txt) => texts.push(String(txt)),
    getImageData: () => ({ data: new Uint8ClampedArray(24 * 24 * 4).fill(30) }),
  };
  return {
    width,
    height,
    getContext: () => ctx,
    _texts: () => texts,
  };
}

describe('Parte 2 — Subtítulo por mundo e casos de ausência', () => {
  it('monta "Ano • Criador" correto para Cinema, Série, Anime, Leitura, Games e Música', () => {
    assert.equal(
      buildShareSubtitle(
        { domain: 'cinema', workType: 'movie', title: 'Interestelar', releaseYear: 2014, director: 'Christopher Nolan' },
        'cinema'
      ),
      '2014 • Christopher Nolan'
    );
    assert.equal(
      buildShareSubtitle(
        { domain: 'cinema', workType: 'series', title: 'Severance', releaseYear: 2022, creator: 'Dan Erickson', director: 'Ben Stiller' },
        'cinema'
      ),
      '2022 • Dan Erickson'
    );
    assert.equal(
      buildShareSubtitle(
        { domain: 'cinema', workType: 'anime', title: 'Frieren', releaseYear: 2023, studio: 'Madhouse', director: 'Keiichiro Saito' },
        'cinema'
      ),
      '2023 • Madhouse'
    );
    assert.equal(
      buildShareSubtitle(
        { domain: 'reading', title: 'Duna', releaseYear: 1965, author: 'Frank Herbert' },
        'reading'
      ),
      '1965 • Frank Herbert'
    );
    assert.equal(
      buildShareSubtitle(
        { domain: 'games', title: 'Elden Ring', releaseYear: 2022, developer: 'FromSoftware' },
        'games'
      ),
      '2022 • FromSoftware'
    );
    assert.equal(
      buildShareSubtitle(
        { domain: 'music', title: 'Random Access Memories', releaseYear: 2013, artist: 'Daft Punk' },
        'music'
      ),
      '2013 • Daft Punk'
    );
  });

  it('omite ano/criador ausentes e não repete criador em Música quando item é o próprio artista', () => {
    assert.equal(buildShareSubtitle({ title: 'Obra', director: 'Diretor X' }, 'cinema'), 'Diretor X');
    assert.equal(buildShareSubtitle({ title: 'Obra', releaseYear: 1999 }, 'cinema'), '1999');
    assert.equal(buildShareSubtitle({ title: 'Obra' }, 'cinema'), '');

    // Música: item é o próprio artista -> não repetir nome
    assert.equal(
      buildShareSubtitle({ domain: 'music', title: 'Radiohead', artist: 'Radiohead', releaseYear: 1985 }, 'music'),
      '1985'
    );
    assert.equal(
      buildShareSubtitle({ domain: 'music', title: 'Chico Buarque', artist: 'chico buarque' }, 'music'),
      ''
    );
  });
});

describe('Parte 2 — Nota pessoal (escala do app) e Selo de nota pública (faixas e prioridade)', () => {
  it('oculta bloco Minha nota quando sem avaliação/0/legacy-default, aceita 0,5 estrela e nunca converte para /10', () => {
    assert.equal(resolveSharePersonalRating({ rating: null }), null);
    assert.equal(resolveSharePersonalRating({ rating: undefined }), null);
    assert.equal(resolveSharePersonalRating({ rating: 0, ratingSource: 'manual' }), null);
    assert.equal(resolveSharePersonalRating({ rating: 80, ratingSource: 'legacy-default' }), null);

    // 0,5 estrela (rating 10) é nota válida!
    const halfStar = resolveSharePersonalRating({ rating: 10, ratingSource: 'manual' });
    assert.ok(halfStar);
    assert.equal(halfStar.formattedValue, '0,5/5');

    // 4,5 estrelas (rating 90) -> "4,5/5" na escala do app, nunca "/10"
    const fourHalf = resolveSharePersonalRating({ rating: 90, ratingSource: 'manual' });
    assert.ok(fourHalf);
    assert.equal(fourHalf.formattedValue, '4,5/5');
    assert.ok(!fourHalf.formattedValue.includes('/10'));
  });

  it('valida faixas das fontes públicas e segue prioridade estrita por mundo com vírgula decimal', () => {
    // Cinema: IMDb > TMDB
    const cinemaImdb = resolveSharePublicBadge(
      {
        workType: 'movie',
        externalRatings: {
          imdb: { value: 8.7, scale: 10 },
          tmdb: { value: 8.4, scale: 10 },
        },
      },
      'cinema'
    );
    assert.equal(cinemaImdb.sourceLabel, 'IMDb');
    assert.equal(cinemaImdb.formattedValue, '8,7');
    assert.equal(cinemaImdb.scaleText, '/10');

    // Cinema com IMDb fora de faixa (> 10) cai para TMDB
    const cinemaFallback = resolveSharePublicBadge(
      {
        workType: 'movie',
        externalRatings: {
          imdb: { value: 11.2, scale: 10 },
          tmdb: { value: 8.1, scale: 10 },
        },
      },
      'cinema'
    );
    assert.equal(cinemaFallback.sourceLabel, 'TMDB');
    assert.equal(cinemaFallback.formattedValue, '8,1');

    // Anime: AniList > MAL
    const animeAni = resolveSharePublicBadge(
      {
        workType: 'anime',
        externalRatings: {
          anilist: { value: 91, scale: 100 },
          mal: { value: 9.28, scale: 10 },
        },
      },
      'cinema'
    );
    assert.equal(animeAni.sourceLabel, 'AniList');
    assert.equal(animeAni.formattedValue, '91');
    assert.equal(animeAni.scaleText, '/100');

    const animeMal = resolveSharePublicBadge(
      {
        workType: 'anime',
        externalRatings: {
          anilist: { value: 120, scale: 100 }, // fora da faixa
          mal: { value: 8.75, scale: 10 },
        },
      },
      'cinema'
    );
    assert.equal(animeMal.sourceLabel, 'MAL');
    assert.equal(animeMal.formattedValue, '8,75');
    assert.equal(animeMal.scaleText, '/10');

    // Games: Metacritic > IGDB > RAWG
    const gamesMeta = resolveSharePublicBadge(
      {
        externalRatings: {
          metacritic: { value: 96, scale: 100 },
          igdb: { value: 94, scale: 100 },
          rawg: { value: 4.5, scale: 5 },
        },
      },
      'games'
    );
    assert.equal(gamesMeta.sourceLabel, 'Metacritic');
    assert.equal(gamesMeta.formattedValue, '96');

    const gamesIgdb = resolveSharePublicBadge(
      {
        externalRatings: {
          metacritic: { value: NaN, scale: 100 },
          igdb: { value: 89, scale: 100 },
          rawg: { value: 4.4, scale: 5 },
        },
      },
      'games'
    );
    assert.equal(gamesIgdb.sourceLabel, 'IGDB');
    assert.equal(gamesIgdb.formattedValue, '89');

    const gamesRawg = resolveSharePublicBadge(
      {
        externalRatings: {
          metacritic: { value: -5, scale: 100 },
          igdb: { value: 105, scale: 100 },
          rawg: { value: 4.6, scale: 5 },
        },
      },
      'games'
    );
    assert.equal(gamesRawg.sourceLabel, 'RAWG');
    assert.equal(gamesRawg.formattedValue, '4,6');
    assert.equal(gamesRawg.scaleText, '/5');

    // Leitura: usa fonte salva
    const readingBadge = resolveSharePublicBadge(
      { externalRatings: { goodreads: { value: 4.35, scale: 5 } } },
      'reading'
    );
    assert.equal(readingBadge.sourceLabel, 'Goodreads');
    assert.equal(readingBadge.formattedValue, '4,35');

    // Música: nenhuma por padrão; mostra somente se houver nota salva
    assert.equal(resolveSharePublicBadge({ title: 'Álbum' }, 'music'), null);
    const musicSaved = resolveSharePublicBadge(
      { externalRatings: { metacritic: { value: 87, scale: 100 } } },
      'music'
    );
    assert.equal(musicSaved.sourceLabel, 'Metacritic');
  });
});

describe('Parte 2 — Observação, datas em UTC-3 e Pílulas "Onde & Quando"', () => {
  it('omite observação vazia ou só espaços reorganizando altura, preserva emoji do usuário e trunca 2000 chars sem cortar grafema', () => {
    const baseWork = { id: 'w1', domain: 'cinema', title: 'Interestelar', rating: 90, ratingSource: 'manual' };

    const mEmpty = buildShareModel({ ...baseWork, notes: '   \n\t  ' }, 'cinema');
    assert.equal(mEmpty.note, '');
    const layoutEmpty = computeGlassCardLayout(mEmpty, { format: 'story' });
    assert.equal(layoutEmpty.note, null);

    const familyEmoji = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
    const longNote = `Inesquecível ${familyEmoji} `.repeat(120); // > 2000 chars
    assert.ok(longNote.length > 2000);
    const mLong = buildShareModel({ ...baseWork, notes: longNote }, 'cinema');
    assert.ok(mLong.note.includes(familyEmoji), 'Deve preservar emoji do usuário na observação');

    const layoutLong = computeGlassCardLayout(mLong, { format: 'story' });
    assert.ok(layoutLong.note);
    assert.ok(layoutLong.note.lines.length <= 6);
    assert.equal(layoutLong.note.truncated, true);
    assert.ok(layoutLong.card.height > layoutEmpty.card.height);

    // Garante nenhum par substituto (surrogate) quebrado ao meio
    const joined = layoutLong.note.lines.join('');
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(joined));
    assert.ok(!/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(joined));
  });

  it('formata data somente-dia "2026-12-10" como "10/12/2026" em UTC-3 sem voltar um dia', () => {
    const prevTz = process.env.TZ;
    process.env.TZ = 'America/Sao_Paulo';
    try {
      assert.equal(formatShareCardDatePtBr('2026-12-10'), '10/12/2026');
      assert.equal(formatShareCardDatePtBr('2026-01-01'), '01/01/2026');
      assert.equal(formatShareCardDatePtBr('invalid-date'), '');
      assert.equal(formatShareCardDatePtBr(''), '');

      // ISO com horário usa Date local (meio-dia UTC = 09:00 em UTC-3 -> ainda dia 10)
      assert.equal(formatShareCardDatePtBr('2026-12-10T12:00:00.000Z'), '10/12/2026');
    } finally {
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    }
  });

  it('monta pílulas corretas por mundo, pega reexperiência mais recente e omite pílula quando dado ausente', () => {
    // Obra sem data nem local -> 0 pílulas (nunca inventa valor padrão)
    const bare = buildShareModel({ id: 'b1', title: 'Sem Metadados' }, 'reading');
    assert.equal(bare.pills.length, 0);

    // Cinema com reexperiências -> pega a mais recente
    const cinema = buildShareModel(
      {
        id: 'c1',
        title: 'Interestelar',
        completedDate: '2014-11-07',
        reexperiences: [
          { id: 'r1', date: '2020-05-01', formatSnapshot: 'Streaming' },
          { id: 'r2', date: '2026-12-10', formatSnapshot: 'Cinema (IMAX)' },
        ],
      },
      'cinema'
    );
    assert.equal(cinema.pills.length, 2);
    assert.equal(cinema.pills[0].label, 'Terminei:');
    assert.equal(cinema.pills[0].value, '10/12/2026');
    assert.equal(cinema.pills[1].label, 'Assistido no:');
    assert.equal(cinema.pills[1].value, 'Cinema (IMAX)');

    const reading = buildShareModel(
      { id: 'l1', title: 'Duna', completedDate: '2026-08-15', bookFormat: 'Kindle' },
      'reading'
    );
    assert.deepEqual(
      reading.pills.map((p) => [p.label, p.value, p.icon]),
      [
        ['Terminei:', '15/08/2026', 'calendar'],
        ['Lido no:', 'Kindle', 'book'],
      ]
    );

    const games = buildShareModel(
      { id: 'g1', title: 'Shadow of the Colossus', completedDate: '2026-03-20', gamePlatform: 'PS2', playMethod: 'Emulador' },
      'games'
    );
    assert.deepEqual(
      games.pills.map((p) => [p.label, p.value, p.icon]),
      [
        ['Terminei:', '20/03/2026', 'calendar'],
        ['Jogado no:', 'PS2 · Emulador', 'gamepad'],
      ]
    );

    const music = buildShareModel(
      { id: 'm1', title: 'Kind of Blue', completedDate: '2026-04-02', physicalFormat: 'Vinil' },
      'music'
    );
    assert.deepEqual(
      music.pills.map((p) => [p.label, p.value, p.icon]),
      [
        ['Terminei:', '02/04/2026', 'calendar'],
        ['Ouvido no:', 'Vinil', 'headphones'],
      ]
    );
  });
});

describe('Parte 2 — Motivos determinísticos dos 4 mundos, área 30–45%, controles e zero logos de terceiros', () => {
  it('gera os 4 motivos de forma determinística, 100% dentro da caixa e com área preenchida entre 30% e 45%', () => {
    const seeds = [
      'id-1|Interestelar',
      'id-2|Duna',
      'id-3|Shadow of the Colossus',
      'id-4|Random Access Memories',
      'id-5|Obra Aleatória 999',
    ];

    // PRNG determinismo básico
    assert.equal(fnv1a32('abc'), fnv1a32('abc'));
    assert.notEqual(fnv1a32('abc'), fnv1a32('abd'));
    const rA = mulberry32(42);
    const rB = mulberry32(42);
    assert.equal(rA(), rB());

    for (const domain of ['music', 'cinema', 'reading', 'games']) {
      for (const seedKey of seeds) {
        const g1 = generateMotifGeometry(domain, seedKey);
        const g2 = generateMotifGeometry(domain, seedKey);

        // Determinismo absoluto
        assert.deepEqual(g1, g2, `[${domain}/${seedKey}] duas chamadas devem ser idênticas`);
        assert.equal(g1.width, MOTIF_DEFAULT_WIDTH);
        assert.equal(g1.height, MOTIF_DEFAULT_HEIGHT);
        assert.ok(g1.shapes.length > 0);

        // 100% dentro da caixa
        for (const s of g1.shapes) {
          assert.ok(s.x >= -0.01 && s.y >= -0.01, `[${domain}] shape fora da origem: ${JSON.stringify(s)}`);
          assert.ok(
            s.x + s.w <= g1.width + 0.05 && s.y + s.h <= g1.height + 0.05,
            `[${domain}] shape excedeu caixa: ${JSON.stringify(s)}`
          );
        }

        // Área preenchida entre 30% e 45% da caixa
        assert.ok(
          g1.fillRatio >= 0.30 && g1.fillRatio <= 0.45,
          `[${domain}/${seedKey}] fillRatio=${g1.fillRatio} fora de [0.30, 0.45]`
        );
      }
    }

    // Desenho no canvas mock funciona sem erros
    const c = createSimpleMockCanvas(400, 100);
    const ctx = c.getContext('2d');
    for (const domain of ['music', 'cinema', 'reading', 'games']) {
      const drawn = drawShareCardMotif(ctx, { x: 20, y: 20, width: 343, height: 43 }, { domain, seedKey: 'x|y' });
      assert.ok(drawn.fillRatio >= 0.30 && drawn.fillRatio <= 0.45);
    }
    drawOmniPrismFooterMark(ctx, 100, 80, 20);
  });

  it('liga/desliga blocos reorganizando altura do cartão, persiste preferências globais e não contém strings de logos de terceiros', () => {
    const work = Object.freeze({
      id: 'w-inter',
      domain: 'cinema',
      workType: 'movie',
      title: 'Interestelar',
      director: 'Christopher Nolan',
      releaseYear: 2014,
      rating: 90,
      ratingSource: 'manual',
      externalRatings: { imdb: { value: 8.7, scale: 10 } },
      notes: 'Trilha sonora arrepiante de Hans Zimmer do começo ao fim.',
      completedDate: '2026-12-10',
      medium: 'Cinema',
      versionType: 'IMAX',
    });

    const fullModel = buildShareModel(work, 'cinema', {
      showPublicBadge: true,
      showNote: true,
      showPills: true,
      showMotif: true,
    });
    const fullLayout = computeGlassCardLayout(fullModel, { format: 'story' });

    const minimalModel = buildShareModel(work, 'cinema', {
      showPublicBadge: false,
      showNote: false,
      showPills: false,
      showMotif: false,
    });
    const minimalLayout = computeGlassCardLayout(minimalModel, { format: 'story' });

    assert.ok(fullLayout.hero.publicBadge !== null);
    assert.ok(fullLayout.note !== null);
    assert.ok(fullLayout.pills !== null);
    assert.ok(fullLayout.footer.motifRect !== null);

    assert.equal(minimalLayout.hero.publicBadge, null);
    assert.equal(minimalLayout.note, null);
    assert.equal(minimalLayout.pills, null);
    assert.equal(minimalLayout.footer.motifRect, null);
    assert.ok(
      minimalLayout.card.height < fullLayout.card.height - 150,
      'Desligar blocos deve reduzir a altura do cartão'
    );

    // Override de pílulas só para o cartão (não muta work congelado)
    const overridden = buildShareModel(work, 'cinema', {
      whenOverride: '25/12/2026',
      whereOverride: 'Sala 4K em casa',
    });
    assert.equal(overridden.pills[0].value, '25/12/2026');
    assert.equal(overridden.pills[1].value, 'Sala 4K em casa');
    assert.equal(work.completedDate, '2026-12-10');

    // Desenho completo no canvas renderiza assinatura OmniPrism e selo textual
    const canvas = createSimpleMockCanvas();
    drawGlassCardToCanvas(canvas, fullModel, {
      format: 'story',
      scale: 0.5,
      motifModule: { drawShareCardMotif, drawOmniPrismFooterMark },
    });
    const texts = canvas._texts();
    assert.ok(texts.includes(SHARE_CARD_BRAND_TEXT));
    assert.ok(texts.includes('OBSERVAÇÃO'));
    assert.ok(texts.includes('IMDb'));
    assert.ok(texts.includes('8,7'));
    assert.ok(texts.includes('4,5/5'));

    // Persistência global de formato/fundo/véu
    const mem = new Map();
    const mockStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
    };
    assert.equal(
      saveGlassSharePrefs({ format: 'square', backgroundMode: 'cover', veilMode: 'dark' }, mockStorage),
      true
    );
    assert.deepEqual(loadGlassSharePrefs(mockStorage), {
      format: 'square',
      backgroundMode: 'cover',
      veilMode: 'dark',
      blurLevel: 'medium',
    });

    // Zero referências a logos/marcas de terceiros nos novos arquivos do cartão glass
    const filesToCheck = [
      'src/services/shareCardLayout.js',
      'src/services/shareCardModel.js',
      'src/services/shareCardMotifs.js',
      'src/services/shareCardGlassRenderer.js',
    ];
    for (const rel of filesToCheck) {
      const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(!/spotify/i.test(code), `${rel} não deve referenciar Spotify`);
      assert.ok(!/letterboxd/i.test(code), `${rel} não deve referenciar Letterboxd`);
      assert.ok(!/Minhas Notas/i.test(code), `${rel} não deve copiar texto "Minhas Notas"`);
    }
  });
});
