import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  buildAddReexperiencePatch,
  buildFormatVersionBadges,
  buildOwnershipSummary,
  buildRatingEvolutionEntries,
  buildRemoveReexperiencePatch,
  extractAkashicWorkFields,
  getReexperienceVocab,
  hasPhysicalOwnership,
} from '../src/lib/akashicFields.js';
import { exportSignedBackupPayload } from '../src/services/backupEngine.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';
import {
  mapCatalogRowToLocalWork,
  prepareCatalogRowForCloudUpload,
} from '../src/services/omniSyncService.js';

const ROOT_DIR = process.cwd();
const TMP_DIR = path.join(ROOT_DIR, 'node_modules/.cache/omniprism-fase6-b1-test');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

async function bundleComponent(entryRelPath, outName) {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const outfile = path.join(TMP_DIR, `${outName}.mjs`);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, entryRelPath)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'lucide-react'],
  });
  return import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
}

after(() => {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

describe('OMNIPRISM v2.8.0 — Fase 6 Bloco 1: Akashic I (Formato/Versao, Re-experiencia e Midia Fisica)', () => {
  it('1. preserva Formato & Versao nos 4 dominios em registros novos e retrocompatibilidade em antigos (sync + backup sem SQL novo)', async () => {
    const legacyWork = {
      id: 'legacy-film-1',
      domain: 'cinema',
      workType: 'movie',
      title: 'Solaris',
      status: 'completed',
      rating: 90,
      ratingSource: 'manual',
      rewatchCount: 2,
      updatedAt: '2026-10-01T12:00:00.000Z',
    };

    const cinemaWork = {
      id: 'akashic-cinema-1',
      domain: 'cinema',
      workType: 'movie',
      title: 'Blade Runner',
      status: 'completed',
      rating: 95,
      ratingSource: 'manual',
      versionType: "Director's Cut",
      medium: 'Blu-ray/DVD',
      audioMode: 'Dual Áudio',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };

    const musicWork = {
      id: 'akashic-music-1',
      domain: 'music',
      workType: 'album',
      title: 'Kind of Blue',
      status: 'completed',
      editionType: 'Remaster',
      physicalFormat: 'Vinil',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };

    const gameOriginal = {
      id: 'akashic-game-orig',
      domain: 'games',
      workType: 'game',
      title: 'Resident Evil 4',
      releaseYear: 2005,
      status: 'completed',
      editionType: 'Jogo',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };

    const gameRemake = {
      id: 'akashic-game-remake',
      domain: 'games',
      workType: 'game',
      title: 'Resident Evil 4 Remake',
      releaseYear: 2023,
      status: 'completed',
      editionType: 'GOTY',
      region: 'NTSC',
      playMethod: 'Hardware Original',
      editionOf: 'akashic-game-orig',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };

    const bookWork = {
      id: 'akashic-book-1',
      domain: 'reading',
      workType: 'book',
      title: 'Duna',
      status: 'completed',
      binding: 'Capa Dura',
      bookFormat: 'Físico',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };

    // Retrocompatibilidade em registro antigo: campos novos vazios/neutros, sem quebrar
    const legacyFields = extractAkashicWorkFields(legacyWork);
    assert.equal(legacyFields.versionType, '');
    assert.equal(legacyFields.ownershipStatus, 'none');
    assert.deepEqual(legacyFields.reexperiences, []);
    assert.equal(buildFormatVersionBadges(legacyWork).length, 0);

    // Badges apenas quando preenchidos nos 4 dominios
    assert.deepEqual(
      buildFormatVersionBadges(cinemaWork).map((b) => `${b.id}:${b.value}`),
      ["versionType:Director's Cut", 'medium:Blu-ray/DVD', 'audioMode:Dual Áudio']
    );
    assert.deepEqual(
      buildFormatVersionBadges(musicWork).map((b) => `${b.id}:${b.value}`),
      ['editionType:Remaster', 'physicalFormat:Vinil']
    );
    assert.deepEqual(
      buildFormatVersionBadges(gameRemake, [gameOriginal, gameRemake]).map(
        (b) => `${b.id}:${b.value}`
      ),
      [
        'editionType:GOTY',
        'region:NTSC',
        'playMethod:Hardware Original',
        'editionOf:Resident Evil 4',
      ]
    );
    assert.deepEqual(
      buildFormatVersionBadges(bookWork).map((b) => `${b.id}:${b.value}`),
      ['bookFormat:Físico', 'binding:Capa Dura']
    );

    // Round-trip Supabase Sync via progress_data JSONB (zero SQL novo)
    for (const work of [legacyWork, cinemaWork, musicWork, gameRemake, bookWork]) {
      const prepared = prepareCatalogRowForCloudUpload(work, 'user-akashic-1');
      assert.equal(prepared.ok, true, `Sync falhou para ${work.id}: ${prepared.reason}`);
      const restored = mapCatalogRowToLocalWork(prepared.row);
      assert.equal(restored.versionType, work.versionType || '');
      assert.equal(restored.medium, work.medium || '');
      assert.equal(restored.audioMode, work.audioMode || '');
      assert.equal(restored.physicalFormat, work.physicalFormat || '');
      assert.equal(restored.region, work.region || '');
      assert.equal(restored.playMethod, work.playMethod || '');
      assert.equal(restored.binding, work.binding || '');
      if (work.editionOf) assert.equal(restored.editionOf, work.editionOf);
      if (work.domain === 'games' && work.editionType === 'GOTY') {
        assert.equal(restored.editionType, 'GOTY');
      }
      if (work.domain === 'music') {
        assert.equal(restored.editionType, 'Remaster');
      }
    }

    // Round-trip Backup v2 (buildCodiceDatabase -> exportSignedBackupPayload -> hydrateAppSnapshotFromDatabase)
    const db = buildCodiceDatabase({
      items: [legacyWork, cinemaWork, musicWork, gameOriginal, gameRemake, bookWork],
    });
    const signed = await exportSignedBackupPayload(db, { forceFnvFallback: true });
    assert.equal(signed.format, 'omniprism-backup-v2');
    const hydrated = hydrateAppSnapshotFromDatabase(signed);
    const hCinema = hydrated.items.find((i) => i.id === 'akashic-cinema-1');
    const hMusic = hydrated.items.find((i) => i.id === 'akashic-music-1');
    const hGame = hydrated.items.find((i) => i.id === 'akashic-game-remake');
    const hBook = hydrated.items.find((i) => i.id === 'akashic-book-1');
    assert.equal(hCinema.versionType, "Director's Cut");
    assert.equal(hCinema.medium, 'Blu-ray/DVD');
    assert.equal(hCinema.audioMode, 'Dual Áudio');
    assert.equal(hMusic.editionType, 'Remaster');
    assert.equal(hMusic.physicalFormat, 'Vinil');
    assert.equal(hGame.editionType, 'GOTY');
    assert.equal(hGame.region, 'NTSC');
    assert.equal(hGame.playMethod, 'Hardware Original');
    assert.equal(hGame.editionOf, 'akashic-game-orig');
    assert.equal(hBook.binding, 'Capa Dura');
    assert.equal(hBook.bookFormat, 'Físico');
  });

  it('2. gerencia Log de Re-experiencia compativel com rewatchCount, evolucao de nota e Desfazer', () => {
    const work = {
      id: 'film-reexp-1',
      domain: 'cinema',
      workType: 'movie',
      title: 'A Chegada',
      status: 'completed',
      rating: 80, // 4,0 estrelas
      ratingSource: 'manual',
      rewatchCount: 1,
      medium: 'Blu-ray/DVD',
      versionType: 'Teatral',
    };

    const add1 = buildAddReexperiencePatch(work, {
      date: '2026-12-01',
      rating: 100, // 5,0 estrelas
      note: 'Ainda mais emocionante na segunda sessão.',
    });
    assert.ok(add1);
    assert.equal(add1.patch.reexperiences.length, 1);
    assert.equal(add1.patch.rewatchCount, 2);
    assert.equal(add1.entry.formatSnapshot, 'Teatral · Blu-ray/DVD');
    assert.equal(add1.undoSnapshot.rewatchCount, 1);
    assert.deepEqual(add1.undoSnapshot.reexperiences, []);

    const updatedWork = { ...work, ...add1.patch };
    const evolution = buildRatingEvolutionEntries(updatedWork);
    assert.equal(evolution.summaryText, '1ª vez: 4,0 · 2ª vez: 5,0');

    // Vocabulario varia por dominio
    assert.match(getReexperienceVocab('cinema').sectionTitle, /Rewatches/i);
    assert.match(getReexperienceVocab('reading').sectionTitle, /Releituras/i);
    assert.match(getReexperienceVocab('games').sectionTitle, /Rejogadas/i);
    assert.match(getReexperienceVocab('music').sectionTitle, /Revisitas/i);

    // Sync preserva reexperiences + rewatchCount sem perder historico
    const prepared = prepareCatalogRowForCloudUpload(updatedWork, 'user-reexp-1');
    assert.equal(prepared.ok, true);
    const restored = mapCatalogRowToLocalWork(prepared.row);
    assert.equal(restored.rewatchCount, 2);
    assert.equal(restored.reexperiences.length, 1);
    assert.equal(restored.reexperiences[0].rating, 100);

    // Remocao retorna snapshot de Desfazer
    const removed = buildRemoveReexperiencePatch(updatedWork, add1.entry.id);
    assert.ok(removed);
    assert.equal(removed.patch.reexperiences.length, 0);
    assert.equal(removed.undoSnapshot.reexperiences.length, 1);
  });

  it('3. suporta Midia Fisica & Posse e filtro "Fisicos" na Estante', () => {
    const items = [
      {
        id: 'p1',
        domain: 'reading',
        title: 'O Hobbit',
        ownershipStatus: 'owned',
        condition: 'like_new',
        locationOrBorrower: 'Estante da sala',
      },
      {
        id: 'p2',
        domain: 'games',
        title: 'Zelda: Ocarina of Time',
        ownershipStatus: 'lent',
        condition: 'good',
        locationOrBorrower: 'Emprestado para João',
        lentDate: '2026-11-20',
      },
      {
        id: 'p3',
        domain: 'cinema',
        title: 'Interstellar',
        ownershipStatus: 'none',
      },
      {
        id: 'p4',
        domain: 'music',
        title: 'Dark Side of the Moon',
        // registro legado sem ownershipStatus
      },
    ];

    const physical = items.filter((w) => hasPhysicalOwnership(w));
    assert.deepEqual(
      physical.map((w) => w.id),
      ['p1', 'p2']
    );

    const summary = buildOwnershipSummary(items[1]);
    assert.equal(summary.hasOwnership, true);
    assert.equal(summary.statusLabel, 'Emprestado');
    assert.equal(summary.conditionLabel, 'Bom');
    assert.equal(summary.locationOrBorrower, 'Emprestado para João');
    assert.equal(summary.lentDate, '2026-11-20');

    // Round-trip sync preserva posse fisica
    const prepared = prepareCatalogRowForCloudUpload(items[1], 'user-phys-1');
    assert.equal(prepared.ok, true);
    const back = mapCatalogRowToLocalWork(prepared.row);
    assert.equal(back.ownershipStatus, 'lent');
    assert.equal(back.condition, 'good');
    assert.equal(back.locationOrBorrower, 'Emprestado para João');
    assert.equal(back.lentDate, '2026-11-20');

    // Filtro "Fisicos" conectado em ListFilterSheet e ListScreen
    const filterSheetSrc = readText('src/components/list/ListFilterSheet.jsx');
    const listSrc = readText('src/screens/ListScreen.jsx');
    assert.match(filterSheetSrc, /data-testid="filter-physical-toggle"/);
    assert.match(filterSheetSrc, /Físicos/);
    assert.match(listSrc, /hasPhysicalOwnership/);
    assert.match(listSrc, /onlyPhysical/);
  });

  it('4. garante invariante de ZERO <input>, <textarea> e <select> na Ficha da Obra em modo leitura (source + SSR)', async () => {
    const readOnlyFiles = [
      'src/components/WorkDetailPage.jsx',
      'src/components/work/sections/WorkFormatAndOwnershipSection.jsx',
      'src/components/work/sections/WorkReexperienceSection.jsx',
    ];
    for (const rel of readOnlyFiles) {
      const src = readText(rel);
      assert.equal(/<input\b/i.test(src), false, `${rel} não pode conter <input>`);
      assert.equal(/<textarea\b/i.test(src), false, `${rel} não pode conter <textarea>`);
      assert.equal(/<select\b/i.test(src), false, `${rel} não pode conter <select>`);
    }

    // SSR real das duas novas secoes registradas em modo leitura
    const fmtMod = await bundleComponent(
      'src/components/work/sections/WorkFormatAndOwnershipSection.jsx',
      'work-fmt-ownership'
    );
    const reexpMod = await bundleComponent(
      'src/components/work/sections/WorkReexperienceSection.jsx',
      'work-reexperience'
    );

    const sampleWork = {
      id: 'ssr-work-1',
      domain: 'cinema',
      workType: 'movie',
      title: 'Blade Runner',
      rating: 80,
      ratingSource: 'manual',
      versionType: "Director's Cut",
      medium: 'Blu-ray/DVD',
      audioMode: 'Legendado',
      ownershipStatus: 'owned',
      condition: 'like_new',
      locationOrBorrower: 'Estante',
      rewatchCount: 1,
      reexperiences: [
        {
          id: 'r1',
          date: '2026-12-01',
          rating: 100,
          note: 'Obra-prima absoluta.',
          formatSnapshot: "Director's Cut · Blu-ray/DVD",
        },
      ],
    };

    const htmlFmt = renderToStaticMarkup(
      React.createElement(fmtMod.WorkFormatAndOwnershipSection, {
        item: sampleWork,
        allItems: [sampleWork],
      })
    );
    assert.match(htmlFmt, /Director&#x27;s Cut|Director's Cut/);
    assert.match(htmlFmt, /Blu-ray\/DVD/);
    assert.match(htmlFmt, /Na coleção \(Possuo\)/);
    assert.equal(/<(?:input|textarea|select|table)\b/i.test(htmlFmt), false);

    const htmlReexp = renderToStaticMarkup(
      React.createElement(reexpMod.WorkReexperienceSection, {
        item: sampleWork,
        workDomain: 'cinema',
        onOpenReexperienceSheet: () => {},
      })
    );
    assert.match(htmlReexp, /1ª vez: 4,0 · 2ª vez: 5,0/);
    assert.match(htmlReexp, /Registrar nova experiência/);
    assert.equal(/<(?:input|textarea|select|table)\b/i.test(htmlReexp), false);
  });
});
