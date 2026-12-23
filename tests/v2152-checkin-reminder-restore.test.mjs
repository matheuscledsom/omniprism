import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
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
});
