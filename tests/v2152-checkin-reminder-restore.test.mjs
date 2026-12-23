import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function walkSrcFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSrcFiles(full, acc);
    } else if (/\.(js|jsx|mjs)$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}
import {
  CHECKIN_REMINDER_STORAGE_KEY,
  loadCheckInReminderConfig,
  saveCheckInReminderConfig,
} from '../src/lib/checkInReminder.js';
import {
  exportSignedBackupPayload,
  inspectBackupPayload,
  restoreSnapshotWithSafety,
} from '../src/services/backupEngine.js';
import { buildCodiceDatabase } from '../src/services/codiceDatabase.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

describe('OmniPrism v2.15.2 — Hotfix restauração de checkInReminder em localStorage', () => {
  it('1. Exporta backup v2 sem campos locais do aparelho, limpa localStorage, restaura e grava omniprism_checkin_reminder_v1', async () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    const storage = createMemoryStorage();
    const prevLocalStorage = globalThis.localStorage;
    globalThis.localStorage = storage;

    try {
      // 1) Salva lembrete no aparelho com campos portáveis + campos locais do aparelho
      saveCheckInReminderConfig(
        {
          enabled: true,
          frequency: 'weekly',
          weekday: 3,
          time: '21:30',
          onlyIfInactive: false,
          lastNotifiedKey: 'weekly:2026-W24',
          dismissedDateKey: '2026-06-10',
        },
        storage
      );

      // 2) Exporta backup v2 lendo de localStorage e confirma que campos locais NÃO são exportados
      const db = buildCodiceDatabase({ items: [] });
      const signed = await exportSignedBackupPayload(db, { storage });
      assert.deepEqual(signed.metadata.checkInReminder, {
        enabled: true,
        frequency: 'weekly',
        weekday: 3,
        time: '21:30',
        onlyIfInactive: false,
      });
      assert.equal('lastNotifiedKey' in signed.metadata.checkInReminder, false);
      assert.equal('dismissedDateKey' in signed.metadata.checkInReminder, false);

      // 3) Limpa o localStorage simulando novo aparelho / reinstalação
      storage.clear();
      assert.equal(storage.getItem(CHECKIN_REMINDER_STORAGE_KEY), null);

      // 4) Restaura via fluxo oficial de importação e confere a chave gravada no localStorage
      const inspected = await inspectBackupPayload(signed);
      assert.equal(inspected.ok, true);

      const restored = await restoreSnapshotWithSafety({
        currentWorkspace: { items: [] },
        incomingSnapshot: inspected.snapshot,
        mode: 'merge',
        saveSnapshotFn: null,
        storage,
      });
      assert.equal(restored.ok, true);

      const rawSaved = storage.getItem(CHECKIN_REMINDER_STORAGE_KEY);
      assert.ok(rawSaved, 'Deve gravar omniprism_checkin_reminder_v1 no localStorage ao restaurar');
      const loaded = loadCheckInReminderConfig(storage);
      assert.deepEqual(loaded, {
        enabled: true,
        frequency: 'weekly',
        weekday: 3,
        time: '21:30',
        onlyIfInactive: false,
        lastNotifiedKey: '',
        dismissedDateKey: '',
      });
    } finally {
      globalThis.localStorage = prevLocalStorage;
    }
  });

  it('2. Ao restaurar, preserva lastNotifiedKey e dismissedDateKey locais do aparelho', async () => {
    const storage = createMemoryStorage();
    saveCheckInReminderConfig(
      {
        enabled: false,
        frequency: 'daily',
        weekday: 0,
        time: '20:00',
        onlyIfInactive: true,
        lastNotifiedKey: 'daily:2026-12-22',
        dismissedDateKey: '2026-12-22',
      },
      storage
    );

    const db = buildCodiceDatabase({
      items: [],
      checkInReminder: {
        enabled: true,
        frequency: 'weekdays',
        weekday: 1,
        time: '19:45',
        onlyIfInactive: true,
        lastNotifiedKey: 'stale-from-other-device',
        dismissedDateKey: '2020-01-01',
      },
    });
    const signed = await exportSignedBackupPayload(db, { storage });
    const inspected = await inspectBackupPayload(signed);

    await restoreSnapshotWithSafety({
      currentWorkspace: { items: [] },
      incomingSnapshot: inspected.snapshot,
      mode: 'replace',
      saveSnapshotFn: null,
      storage,
    });

    const loaded = loadCheckInReminderConfig(storage);
    assert.deepEqual(loaded, {
      enabled: true,
      frequency: 'weekdays',
      weekday: 1,
      time: '19:45',
      onlyIfInactive: true,
      lastNotifiedKey: 'daily:2026-12-22',
      dismissedDateKey: '2026-12-22',
    });
  });

  it('3. Se o backup não tiver checkInReminder, mantém o lembrete local atual intacto (merge e replace)', async () => {
    const storage = createMemoryStorage();
    const localBefore = saveCheckInReminderConfig(
      {
        enabled: true,
        frequency: 'daily',
        weekday: 0,
        time: '22:00',
        onlyIfInactive: true,
        lastNotifiedKey: 'daily:2026-12-22',
        dismissedDateKey: '',
      },
      storage
    );

    // Backup legado/sem lembrete (checkInReminder: null)
    const dbWithoutReminder = buildCodiceDatabase({
      items: [],
      checkInReminder: null,
    });
    const signed = await exportSignedBackupPayload(dbWithoutReminder, { storage });
    const inspected = await inspectBackupPayload(signed);

    await restoreSnapshotWithSafety({
      currentWorkspace: { items: [], checkInReminder: localBefore },
      incomingSnapshot: inspected.snapshot,
      mode: 'replace',
      saveSnapshotFn: null,
      storage,
    });

    assert.deepEqual(loadCheckInReminderConfig(storage), localBefore);
  });

  it('4. Nenhum arquivo em src/ passa work ou item para <CoverImage>, e as 4 capas de Pastas usam <CoverArt item={...} />', () => {
    const srcFiles = walkSrcFiles(path.join(ROOT_DIR, 'src'));
    const violations = [];
    const coverImageTagRe = /<CoverImage\b([^>]*)>/gs;

    for (const file of srcFiles) {
      const text = fs.readFileSync(file, 'utf8');
      let match;
      while ((match = coverImageTagRe.exec(text)) !== null) {
        const attrs = match[1] || '';
        if (/\b(work|item)\s*=/.test(attrs)) {
          violations.push(`${path.relative(ROOT_DIR, file)}: <CoverImage${attrs}>`);
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `CoverImage não aceita props work/item (use CoverArt): ${violations.join(' | ')}`
    );

    const worldCardSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src/components/collections/CollectionWorldCard.jsx'),
      'utf8'
    );
    const detailSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src/components/collections/CollectionDetailSheet.jsx'),
      'utf8'
    );
    const creatorSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src/components/collections/CreateOrEditCollectionSheet.jsx'),
      'utf8'
    );

    assert.equal((worldCardSrc.match(/<CoverArt\b/g) || []).length, 2);
    assert.match(detailSrc, /<CoverArt\s+item=\{work\}/);
    assert.match(creatorSrc, /<CoverArt\s+item=\{work\}/);
  });
});
