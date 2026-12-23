import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildUnifiedCollectionCards,
  upsertVisualFolder,
} from '../src/lib/visualCollectionsModel.js';
import {
  buildFolderSurfaceTokens,
  clearPaletteCacheForTests,
  extractAdaptiveTintFromCover,
  getPaletteCacheSize,
  MAX_PALETTE_CACHE,
} from '../src/services/collectionPaletteService.js';
import { formatCloudAuthErrorMessage } from '../src/services/omniSyncService.js';

const ROOT_DIR = process.cwd();

describe('OMNIPRISM v2.15.0 — Etapa P5: Auditoria de Gestos, Memória, Persistência, Contraste & Nuvem', () => {
  it('1. protege contra conflito de gestos no swipe horizontal (> 8px) na faixa de capas', () => {
    const cardSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src/components/collections/CollectionWorldCard.jsx'),
      'utf8'
    );
    assert.match(cardSrc, /LONG_PRESS_MOVE_THRESHOLD_PX\s*=\s*8/);
    assert.match(cardSrc, /movedDuringPressRef/);
    assert.match(cardSrc, /if \(movedDuringPressRef\.current\)/);
  });

  it('2. limita cache LRU de paleta (<= 120), usa canvas único e cai silenciosamente offline/CORS', async () => {
    clearPaletteCacheForTests();
    for (let i = 0; i < MAX_PALETTE_CACHE + 25; i += 1) {
      await extractAdaptiveTintFromCover(`https://example.com/cover-${i}.jpg`, 'cinema');
    }
    assert.ok(getPaletteCacheSize() <= MAX_PALETTE_CACHE);

    const paletteSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src/services/collectionPaletteService.js'),
      'utf8'
    );
    assert.match(paletteSrc, /let sharedSampleCanvas = null;/);
  });

  it('3. excluir obra que estava em 3 pastas recalcula contadores e nextUpWorkId sem quebrar nenhuma pasta', () => {
    const itemsBefore = [
      { id: 'w1', title: 'Obra Excluída', domain: 'cinema', status: 'playing', inBacklog: true },
      { id: 'w2', title: 'Próxima Obra', domain: 'cinema', status: 'queued', inBacklog: true },
    ];
    const folders = [
      { id: 'f1', name: 'Pasta 1', orderedWorkIds: ['w1', 'w2'], pinned: true, updatedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'f2', name: 'Pasta 2', orderedWorkIds: ['w1', 'w2'], pinned: true, updatedAt: '2026-12-02T00:00:00.000Z' },
      { id: 'f3', name: 'Pasta 3', orderedWorkIds: ['w1'], pinned: true, updatedAt: '2026-12-03T00:00:00.000Z' },
    ];

    // Obra w1 removida do catálogo
    const itemsAfterDelete = itemsBefore.filter((w) => w.id !== 'w1');
    const cards = buildUnifiedCollectionCards(folders, itemsAfterDelete);
    assert.equal(cards.length, 3);
    assert.equal(cards[0].metrics.total, 1);
    assert.equal(cards[0].metrics.nextUpWorkId, 'w2');
    assert.equal(cards[2].metrics.total, 0);
    assert.equal(cards[2].metrics.nextUpWorkId, null);

    // 4ª pasta fixada desafixa a mais antiga (f1)
    const pin4 = upsertVisualFolder(folders, {
      id: 'f4',
      name: 'Pasta 4',
      pinned: true,
      updatedAt: '2026-12-04T00:00:00.000Z',
    });
    assert.deepEqual(pin4.unpinnedIds, ['f1']);
    assert.equal(pin4.folders.filter((f) => f.pinned).length, 3);
  });

  it('4. mapeia Failed to fetch / ERR_NAME_NOT_RESOLVED para mensagem amigável sem confundir com senha incorreta', () => {
    const netMsg = formatCloudAuthErrorMessage(new Error('TypeError: Failed to fetch'));
    assert.match(netMsg, /Não foi possível conectar ao servidor da nuvem/);
    assert.match(netMsg, /Supabase está pausado \(Resume\)/);
    assert.match(netMsg, /Seus dados locais continuam salvos/);

    const dnsMsg = formatCloudAuthErrorMessage('net::ERR_NAME_NOT_RESOLVED');
    assert.match(dnsMsg, /Não foi possível conectar ao servidor da nuvem/);

    const credMsg = formatCloudAuthErrorMessage({ message: 'Invalid login credentials' });
    assert.equal(credMsg, 'E-mail ou senha inválidos.');
  });

  it('5. garante contraste WCAG AA (>= 4.5:1) em Claro/OLED e 0 referências estáticas aos módulos lazy no bundle inicial', () => {
    const light = buildFolderSurfaceTokens('', 'white', 'books');
    const dark = buildFolderSurfaceTokens('', 'dark', 'books');
    assert.ok(light.contrastRatio >= 4.5);
    assert.ok(dark.contrastRatio >= 4.5);

    // Garante que App.jsx e useBacklog.js não importam estaticamente os novos módulos
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.jsx'), 'utf8');
    const backlogSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/hooks/useBacklog.js'), 'utf8');
    for (const forbiddenStatic of [
      'visualCollectionsModel',
      'collectionPaletteService',
      'CollectionWorldCard',
      'CollectionsShelfView',
      'CollectionDetailSheet',
      'CreateOrEditCollectionSheet',
    ]) {
      assert.equal(
        new RegExp(`import\\s+[^;]*${forbiddenStatic}`).test(backlogSrc),
        false,
        `useBacklog.js não deve importar estaticamente ${forbiddenStatic}`
      );
      if (forbiddenStatic !== 'CollectionDetailSheet' && forbiddenStatic !== 'CreateOrEditCollectionSheet') {
        assert.equal(
          new RegExp(`import\\s+[^;]*${forbiddenStatic}`).test(appSrc),
          false,
          `App.jsx não deve importar estaticamente ${forbiddenStatic}`
        );
      }
    }
  });
});
