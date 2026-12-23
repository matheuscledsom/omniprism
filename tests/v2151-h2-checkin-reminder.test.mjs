import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RELATIONAL_DB_VERSION } from '../src/api/limits.js';
import {
  buildCheckInNotificationPayload,
  evaluateCheckInBannerDue,
  evaluateReminderDue,
  generateCheckInIcs,
  getLocalDateKey,
  normalizeCheckInReminderConfig,
} from '../src/lib/checkInReminder.js';
import { findForbiddenEmojisOrSymbols } from '../src/lib/emojiCheck.js';
import {
  exportSignedBackupPayload,
  inspectBackupPayload,
  smartMergeBackup,
} from '../src/services/backupEngine.js';
import {
  buildCodiceDatabase,
  hydrateAppSnapshotFromDatabase,
} from '../src/services/codiceDatabase.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

let tmpDir = '';

async function bundleComponent(relPath, outName) {
  const outPath = path.join(tmpDir, outName);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, relPath)],
    outfile: outPath,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    packages: 'external',
    loader: { '.js': 'jsx', '.jsx': 'jsx' },
    logLevel: 'silent',
  });
  return import(pathToFileURL(outPath).href);
}

describe('OmniPrism v2.15.1 H2 — Lembrete de check-in (local, banner e .ics)', () => {
  const mods = {};

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(ROOT_DIR, 'node_modules', '.cache', 'v2151-h2-'));
    mods.section = await bundleComponent(
      'src/components/settings/CheckInReminderSection.jsx',
      'section.mjs'
    );
    mods.banner = await bundleComponent(
      'src/components/home/CheckInReminderBanner.jsx',
      'banner.mjs'
    );
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. evaluateReminderDue respeita daily, weekdays (ignora sab/dom), weekly, onlyIfInactive e deduplicacao por lastNotifiedKey', () => {
    // Quarta-feira 2026-06-10 20:30 local
    const wedEvening = new Date(2026, 5, 10, 20, 30, 0);
    const wedMorning = new Date(2026, 5, 10, 9, 0, 0);
    // Sábado 2026-06-13 20:30 local
    const satEvening = new Date(2026, 5, 13, 20, 30, 0);
    // Domingo 2026-06-14 20:30 local
    const sunEvening = new Date(2026, 5, 14, 20, 30, 0);

    // Desligado por padrão
    const disabledRes = evaluateReminderDue({
      config: normalizeCheckInReminderConfig({}),
      now: wedEvening,
    });
    assert.equal(disabledRes.due, false);
    assert.equal(disabledRes.reason, 'disabled');

    // Daily antes do horário -> não dispara
    const beforeRes = evaluateReminderDue({
      config: { enabled: true, frequency: 'daily', time: '20:00', onlyIfInactive: true },
      now: wedMorning,
    });
    assert.equal(beforeRes.due, false);
    assert.equal(beforeRes.reason, 'before_time');

    // Daily no horário sem atividade hoje -> dispara
    const dueDaily = evaluateReminderDue({
      config: { enabled: true, frequency: 'daily', time: '20:00', onlyIfInactive: true },
      now: wedEvening,
      lastActivityAt: '2026-06-08',
    });
    assert.equal(dueDaily.due, true);
    assert.equal(dueDaily.windowKey, 'daily:2026-06-10');

    // Deduplicação por lastNotifiedKey -> não dispara duas vezes no mesmo dia
    const dedupRes = evaluateReminderDue({
      config: {
        enabled: true,
        frequency: 'daily',
        time: '20:00',
        onlyIfInactive: true,
        lastNotifiedKey: dueDaily.windowKey,
      },
      now: wedEvening,
      lastActivityAt: '2026-06-08',
    });
    assert.equal(dedupRes.due, false);
    assert.equal(dedupRes.reason, 'already_notified');

    // onlyIfInactive=true com registro hoje -> não dispara
    const activeTodayRes = evaluateReminderDue({
      config: { enabled: true, frequency: 'daily', time: '20:00', onlyIfInactive: true },
      now: wedEvening,
      lastActivityAt: getLocalDateKey(wedEvening),
    });
    assert.equal(activeTodayRes.due, false);
    assert.equal(activeTodayRes.reason, 'active_today');

    // Weekdays: ignora sábado e domingo, dispara quarta
    const satRes = evaluateReminderDue({
      config: { enabled: true, frequency: 'weekdays', time: '20:00', onlyIfInactive: false },
      now: satEvening,
    });
    assert.equal(satRes.due, false);
    assert.equal(satRes.reason, 'weekend');

    const sunRes = evaluateReminderDue({
      config: { enabled: true, frequency: 'weekdays', time: '20:00', onlyIfInactive: false },
      now: sunEvening,
    });
    assert.equal(sunRes.due, false);
    assert.equal(sunRes.reason, 'weekend');

    const wedWeekdaysRes = evaluateReminderDue({
      config: { enabled: true, frequency: 'weekdays', time: '20:00', onlyIfInactive: false },
      now: wedEvening,
    });
    assert.equal(wedWeekdaysRes.due, true);

    // Weekly: domingo (0) dispara no domingo, não na quarta
    const weeklyWed = evaluateReminderDue({
      config: { enabled: true, frequency: 'weekly', weekday: 0, time: '20:00', onlyIfInactive: false },
      now: wedEvening,
    });
    assert.equal(weeklyWed.due, false);
    assert.equal(weeklyWed.reason, 'wrong_weekday');

    const weeklySun = evaluateReminderDue({
      config: { enabled: true, frequency: 'weekly', weekday: 0, time: '20:00', onlyIfInactive: false },
      now: sunEvening,
    });
    assert.equal(weeklySun.due, true);

    // Banner respeita dismissedDateKey
    const dismissedBanner = evaluateCheckInBannerDue({
      config: {
        enabled: true,
        frequency: 'daily',
        time: '20:00',
        onlyIfInactive: false,
        dismissedDateKey: '2026-06-10',
      },
      now: wedEvening,
    });
    assert.equal(dismissedBanner.due, false);
    assert.equal(dismissedBanner.reason, 'dismissed_today');
  });

  it('2. buildCheckInNotificationPayload gera texto claro em pt-BR e zero emojis', () => {
    const p0 = buildCheckInNotificationPayload({ inProgressWorks: [] });
    const p1 = buildCheckInNotificationPayload({
      inProgressWorks: [{ id: '1', title: 'Duna' }],
    });
    const p3 = buildCheckInNotificationPayload({
      inProgressWorks: [{ id: '1' }, { id: '2' }, { id: '3' }],
    });

    for (const p of [p0, p1, p3]) {
      assert.equal(p.title, 'Hora de atualizar o OmniPrism');
      assert.deepEqual(findForbiddenEmojisOrSymbols(`${p.title} ${p.body}`), []);
    }
    assert.match(p1.body, /1 obra em andamento/);
    assert.match(p3.body, /3 obras em andamento/);
  });

  it('3. generateCheckInIcs gera arquivo .ics valido com BEGIN:VCALENDAR, RRULE, SUMMARY e DTSTART', () => {
    const refDate = new Date(2026, 5, 10, 12, 0, 0);

    const dailyIcs = generateCheckInIcs(
      { enabled: true, frequency: 'daily', time: '20:30' },
      refDate
    );
    assert.match(dailyIcs, /BEGIN:VCALENDAR/);
    assert.match(dailyIcs, /BEGIN:VEVENT/);
    assert.match(dailyIcs, /DTSTART:20260610T203000/);
    assert.match(dailyIcs, /RRULE:FREQ=DAILY/);
    assert.match(dailyIcs, /SUMMARY:Atualizar o OmniPrism/);
    assert.match(dailyIcs, /END:VCALENDAR/);

    const weekdaysIcs = generateCheckInIcs(
      { enabled: true, frequency: 'weekdays', time: '19:15' },
      refDate
    );
    assert.match(weekdaysIcs, /RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR/);

    const weeklyIcs = generateCheckInIcs(
      { enabled: true, frequency: 'weekly', weekday: 0, time: '18:00' },
      refDate
    );
    assert.match(weeklyIcs, /RRULE:FREQ=WEEKLY;BYDAY=SU/);
  });

  it('4. Round-trip da configuracao checkInReminder no backup v2, DB v6 intacto, cleanup de timers e UI lazy', async () => {
    assert.equal(RELATIONAL_DB_VERSION, 6);

    const cfg = {
      enabled: true,
      frequency: 'weekdays',
      weekday: 1,
      time: '21:15',
      onlyIfInactive: true,
      lastNotifiedKey: 'weekdays:2026-06-10',
      dismissedDateKey: '2026-06-10',
    };
    const expectedPortable = {
      enabled: true,
      frequency: 'weekdays',
      weekday: 1,
      time: '21:15',
      onlyIfInactive: true,
    };

    const db = buildCodiceDatabase({
      items: [],
      checkInReminder: cfg,
    });
    assert.deepEqual(db.metadata.checkInReminder, expectedPortable);
    assert.equal('lastNotifiedKey' in db.metadata.checkInReminder, false);
    assert.equal('dismissedDateKey' in db.metadata.checkInReminder, false);

    const signed = await exportSignedBackupPayload(db);
    const inspected = await inspectBackupPayload(signed);
    assert.equal(inspected.ok, true);

    const hydrated = hydrateAppSnapshotFromDatabase(inspected.db);
    assert.deepEqual(hydrated.checkInReminder, expectedPortable);

    const merged = smartMergeBackup({
      currentWorkspace: { items: [], checkInReminder: null },
      incomingSnapshot: inspected.snapshot,
    });
    assert.deepEqual(merged.workspace.checkInReminder, expectedPortable);

    // Verifica cleanup de timers e listeners no scheduler lazy + App.jsx (zero vazamento)
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.jsx'), 'utf8');
    const reminderSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/lib/checkInReminder.js'), 'utf8');
    assert.match(appSrc, /import\('\.\/lib\/checkInReminder\.js'\)/);
    assert.match(appSrc, /stopScheduler\?\.\(\)/);
    assert.match(reminderSrc, /clearInterval\(intervalId\)/);
    assert.match(reminderSrc, /removeEventListener\('visibilitychange', handleVisibility\)/);

    // Renderização SSR dos componentes lazy sem crash
    const { CheckInReminderSection } = mods.section;
    const sectionHtml = renderToStaticMarkup(
      React.createElement(CheckInReminderSection, { items: [] })
    );
    assert.match(sectionHtml, /Lembrete de Check-in/);
    assert.match(sectionHtml, /role="switch"/);

    const { CheckInReminderBanner } = mods.banner;
    const bannerHtml = renderToStaticMarkup(
      React.createElement(CheckInReminderBanner, { items: [], dailyLogs: {} })
    );
    assert.equal(bannerHtml, '');
  });
});
