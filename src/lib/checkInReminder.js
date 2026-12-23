export const CHECKIN_REMINDER_STORAGE_KEY = 'omniprism_checkin_reminder_v1';
export const CHECKIN_REMINDER_EVENT = 'omniprism:checkin-reminder-changed';

export const CHECKIN_FREQUENCY_OPTIONS = Object.freeze([
  { value: 'daily', label: 'Diário' },
  { value: 'weekdays', label: 'Dias úteis' },
  { value: 'weekly', label: 'Semanal' },
]);

export const CHECKIN_WEEKDAY_OPTIONS = Object.freeze([
  { value: 0, shortLabel: 'Dom', fullLabel: 'Domingo', icsCode: 'SU' },
  { value: 1, shortLabel: 'Seg', fullLabel: 'Segunda', icsCode: 'MO' },
  { value: 2, shortLabel: 'Ter', fullLabel: 'Terça', icsCode: 'TU' },
  { value: 3, shortLabel: 'Qua', fullLabel: 'Quarta', icsCode: 'WE' },
  { value: 4, shortLabel: 'Qui', fullLabel: 'Quinta', icsCode: 'TH' },
  { value: 5, shortLabel: 'Sex', fullLabel: 'Sexta', icsCode: 'FR' },
  { value: 6, shortLabel: 'Sáb', fullLabel: 'Sábado', icsCode: 'SA' },
]);

export const DEFAULT_CHECKIN_REMINDER_CONFIG = Object.freeze({
  enabled: false,
  frequency: 'daily',
  weekday: 0,
  time: '20:00',
  onlyIfInactive: true,
  lastNotifiedKey: '',
  dismissedDateKey: '',
});

const VALID_FREQUENCIES = new Set(['daily', 'weekdays', 'weekly']);

function pad2(n) {
  return String(Math.max(0, Math.floor(Number(n) || 0))).padStart(2, '0');
}

export function normalizeCheckInTime(rawTime) {
  const str = String(rawTime || '').trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(str);
  if (!match) return DEFAULT_CHECKIN_REMINDER_CONFIG.time;
  const hh = Math.min(23, Math.max(0, Number(match[1])));
  const mm = Math.min(59, Math.max(0, Number(match[2])));
  return `${pad2(hh)}:${pad2(mm)}`;
}

export function normalizeCheckInReminderConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CHECKIN_REMINDER_CONFIG };
  }
  const frequency = VALID_FREQUENCIES.has(raw.frequency)
    ? raw.frequency
    : DEFAULT_CHECKIN_REMINDER_CONFIG.frequency;
  const weekdayNum = Number(raw.weekday);
  const weekday =
    Number.isInteger(weekdayNum) && weekdayNum >= 0 && weekdayNum <= 6
      ? weekdayNum
      : DEFAULT_CHECKIN_REMINDER_CONFIG.weekday;

  return {
    enabled: Boolean(raw.enabled),
    frequency,
    weekday,
    time: normalizeCheckInTime(raw.time),
    onlyIfInactive:
      raw.onlyIfInactive !== undefined
        ? Boolean(raw.onlyIfInactive)
        : DEFAULT_CHECKIN_REMINDER_CONFIG.onlyIfInactive,
    lastNotifiedKey: typeof raw.lastNotifiedKey === 'string' ? raw.lastNotifiedKey.trim().slice(0, 64) : '',
    dismissedDateKey:
      typeof raw.dismissedDateKey === 'string' ? raw.dismissedDateKey.trim().slice(0, 16) : '',
  };
}

export function sanitizeCheckInReminderForBackup(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const normalized = normalizeCheckInReminderConfig(raw);
  return {
    enabled: normalized.enabled,
    frequency: normalized.frequency,
    weekday: normalized.weekday,
    time: normalized.time,
    onlyIfInactive: normalized.onlyIfInactive,
  };
}

export function restoreCheckInReminderFromBackup(
  incomingReminder,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const currentLocal = loadCheckInReminderConfig(storage);
  if (!incomingReminder || typeof incomingReminder !== 'object') {
    return { restored: false, config: currentLocal };
  }
  const portable = sanitizeCheckInReminderForBackup(incomingReminder);
  if (!portable) {
    return { restored: false, config: currentLocal };
  }
  const merged = {
    ...portable,
    lastNotifiedKey: currentLocal.lastNotifiedKey,
    dismissedDateKey: currentLocal.dismissedDateKey,
  };
  const saved = saveCheckInReminderConfig(merged, storage);
  return { restored: true, config: saved };
}

export function loadCheckInReminderConfig(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try {
    if (!storage) return { ...DEFAULT_CHECKIN_REMINDER_CONFIG };
    const raw = storage.getItem(CHECKIN_REMINDER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CHECKIN_REMINDER_CONFIG };
    return normalizeCheckInReminderConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CHECKIN_REMINDER_CONFIG };
  }
}

export function saveCheckInReminderConfig(
  config,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalized = normalizeCheckInReminderConfig(config);
  try {
    if (storage) {
      storage.setItem(CHECKIN_REMINDER_STORAGE_KEY, JSON.stringify(normalized));
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(CHECKIN_REMINDER_EVENT, { detail: normalized }));
    }
  } catch {
    // Silencioso em modo privado/quota cheia
  }
  return normalized;
}

export function getLocalDateKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function getLocalWeekKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? new Date(dateInput.getTime()) : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  // Semana ISO baseada em data local
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dayNum = (target.getDay() + 6) % 7;
  target.setDate(target.getDate() - dayNum + 3);
  const firstThursday = new Date(target.getFullYear(), 0, 4);
  const firstDayNum = (firstThursday.getDay() + 6) % 7;
  firstThursday.setDate(firstThursday.getDate() - firstDayNum + 3);
  const weekNo = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${target.getFullYear()}-W${pad2(weekNo)}`;
}

function parseActivityDateKey(lastActivityAt) {
  if (!lastActivityAt) return { dateKey: '', weekKey: '', ms: 0 };
  if (typeof lastActivityAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(lastActivityAt.trim())) {
    const [y, m, day] = lastActivityAt.trim().split('-').map(Number);
    const localDate = new Date(y, m - 1, day, 12, 0, 0);
    return {
      dateKey: lastActivityAt.trim(),
      weekKey: getLocalWeekKey(localDate),
      ms: localDate.getTime(),
    };
  }
  const d = lastActivityAt instanceof Date ? lastActivityAt : new Date(lastActivityAt);
  if (Number.isNaN(d.getTime())) return { dateKey: '', weekKey: '', ms: 0 };
  return {
    dateKey: getLocalDateKey(d),
    weekKey: getLocalWeekKey(d),
    ms: d.getTime(),
  };
}

export function getLastCatalogActivityAt(items = [], dailyLogs = null) {
  let latestMs = 0;
  let latestValue = null;

  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const candidates = [item.updatedAt, item.lastUpdatedAt, item.createdAt];
      for (const c of candidates) {
        if (!c) continue;
        const ms = Date.parse(c);
        if (Number.isFinite(ms) && ms > latestMs) {
          latestMs = ms;
          latestValue = c;
        }
      }
    }
  }

  if (dailyLogs && typeof dailyLogs === 'object') {
    for (const key of Object.keys(dailyLogs)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
      const [y, m, d] = key.split('-').map(Number);
      const ms = new Date(y, m - 1, d, 23, 59, 0).getTime();
      if (ms > latestMs) {
        latestMs = ms;
        latestValue = key;
      }
    }
  }

  return latestValue;
}

export function evaluateReminderDue({
  config,
  now = new Date(),
  lastActivityAt = null,
  ignoreLastNotified = false,
} = {}) {
  const cfg = normalizeCheckInReminderConfig(config);
  const current = now instanceof Date ? now : new Date(now);
  const dateKey = getLocalDateKey(current);
  const weekKey = getLocalWeekKey(current);
  const windowKey = cfg.frequency === 'weekly' ? `weekly:${weekKey}` : `${cfg.frequency}:${dateKey}`;

  if (!cfg.enabled) {
    return { due: false, reason: 'disabled', windowKey, dateKey };
  }

  const dayOfWeek = current.getDay();
  if (cfg.frequency === 'weekdays' && (dayOfWeek === 0 || dayOfWeek === 6)) {
    return { due: false, reason: 'weekend', windowKey, dateKey };
  }
  if (cfg.frequency === 'weekly' && dayOfWeek !== cfg.weekday) {
    return { due: false, reason: 'wrong_weekday', windowKey, dateKey };
  }

  const [targetH, targetM] = cfg.time.split(':').map(Number);
  const nowMinutes = current.getHours() * 60 + current.getMinutes();
  const targetMinutes = targetH * 60 + targetM;
  if (nowMinutes < targetMinutes) {
    return { due: false, reason: 'before_time', windowKey, dateKey };
  }

  if (!ignoreLastNotified && cfg.lastNotifiedKey && cfg.lastNotifiedKey === windowKey) {
    return { due: false, reason: 'already_notified', windowKey, dateKey };
  }

  if (cfg.onlyIfInactive && lastActivityAt) {
    const act = parseActivityDateKey(lastActivityAt);
    if (cfg.frequency === 'weekly') {
      if (act.weekKey && act.weekKey === weekKey) {
        return { due: false, reason: 'active_this_week', windowKey, dateKey };
      }
    } else if (act.dateKey && act.dateKey === dateKey) {
      return { due: false, reason: 'active_today', windowKey, dateKey };
    }
  }

  return { due: true, reason: 'due', windowKey, dateKey };
}

export function evaluateCheckInBannerDue({ config, now = new Date(), lastActivityAt = null } = {}) {
  const cfg = normalizeCheckInReminderConfig(config);
  const current = now instanceof Date ? now : new Date(now);
  const dateKey = getLocalDateKey(current);
  if (cfg.dismissedDateKey && cfg.dismissedDateKey === dateKey) {
    return { due: false, reason: 'dismissed_today', windowKey: '', dateKey };
  }
  return evaluateReminderDue({
    config: cfg,
    now: current,
    lastActivityAt,
    ignoreLastNotified: true,
  });
}

export function buildCheckInNotificationPayload({
  inProgressWorks = [],
  daysSinceLastUpdate = null,
} = {}) {
  const activeCount = Array.isArray(inProgressWorks) ? inProgressWorks.length : 0;
  const title = 'Hora de atualizar o OmniPrism';
  let body = 'Registre o que você leu, assistiu ou jogou hoje.';

  if (activeCount === 1) {
    const firstTitle = String(inProgressWorks[0]?.title || '').trim();
    body = firstTitle
      ? `Você tem 1 obra em andamento (${firstTitle}). Registre seu progresso de hoje.`
      : 'Você tem 1 obra em andamento. Registre seu progresso de hoje.';
  } else if (activeCount > 1) {
    body = `Você tem ${activeCount} obras em andamento. Registre seu progresso de hoje.`;
  } else if (Number.isFinite(Number(daysSinceLastUpdate)) && Number(daysSinceLastUpdate) >= 3) {
    body = `Faz ${Math.floor(Number(daysSinceLastUpdate))} dias desde sua última atualização. Registre seu progresso.`;
  }

  return {
    title,
    body,
    tag: 'omniprism-checkin-reminder',
  };
}

function formatIcsLocalDateTime(d) {
  return (
    `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}${pad2(d.getMinutes())}00`
  );
}

function formatIcsUtcStamp(d) {
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  );
}

export function generateCheckInIcs(config, now = new Date()) {
  const cfg = normalizeCheckInReminderConfig(config);
  const base = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  const [hh, mm] = cfg.time.split(':').map(Number);

  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hh, mm, 0);
  if (cfg.frequency === 'weekly') {
    const delta = (cfg.weekday - start.getDay() + 7) % 7;
    start.setDate(start.getDate() + delta);
  } else if (cfg.frequency === 'weekdays') {
    while (start.getDay() === 0 || start.getDay() === 6) {
      start.setDate(start.getDate() + 1);
    }
  }
  const end = new Date(start.getTime() + 15 * 60 * 1000);

  let rrule = 'FREQ=DAILY';
  if (cfg.frequency === 'weekdays') {
    rrule = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
  } else if (cfg.frequency === 'weekly') {
    const code = CHECKIN_WEEKDAY_OPTIONS[cfg.weekday]?.icsCode || 'SU';
    rrule = `FREQ=WEEKLY;BYDAY=${code}`;
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OmniPrism//CheckIn Reminder//PT',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    'UID:omniprism-checkin-reminder@omniprism.app',
    `DTSTAMP:${formatIcsUtcStamp(base)}`,
    `DTSTART:${formatIcsLocalDateTime(start)}`,
    `DTEND:${formatIcsLocalDateTime(end)}`,
    `RRULE:${rrule}`,
    'SUMMARY:Atualizar o OmniPrism',
    'DESCRIPTION:Registre o que voce leu, assistiu, jogou ou ouviu no OmniPrism.',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}

export function downloadCheckInIcs(config) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return false;
  }
  const content = generateCheckInIcs(config);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'omniprism-lembrete-checkin.ics';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Silencioso
    }
  }, 500);
  return true;
}

export async function requestCheckInNotificationPermission() {
  if (typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export async function triggerLocalCheckInNotification(payload) {
  const title = payload?.title || 'Hora de atualizar o OmniPrism';
  const body = payload?.body || 'Registre o que você leu, assistiu ou jogou hoje.';
  const tag = payload?.tag || 'omniprism-checkin-reminder';

  if (typeof Notification === 'undefined') {
    return { delivered: false, reason: 'unsupported' };
  }
  if (Notification.permission !== 'granted') {
    return { delivered: false, reason: Notification.permission || 'denied' };
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.ready) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, { body, tag });
        return { delivered: true, channel: 'service-worker' };
      }
    }
  } catch {
    // Fallback para Notification API direta
  }

  try {
    new Notification(title, { body, tag });
    return { delivered: true, channel: 'window-notification' };
  } catch {
    return { delivered: false, reason: 'error' };
  }
}

export function startCheckInReminderScheduler({
  getItems = () => [],
  getDailyLogs = () => null,
  intervalMs = 5 * 60 * 1000,
} = {}) {
  if (typeof document === 'undefined') {
    return () => {};
  }
  let stopped = false;

  const runCheck = async () => {
    if (stopped) return;
    const cfg = loadCheckInReminderConfig();
    if (!cfg.enabled) return;
    const items = getItems() || [];
    const dailyLogs = getDailyLogs() || null;
    const lastActivityAt = getLastCatalogActivityAt(items, dailyLogs);
    const status = evaluateReminderDue({ config: cfg, lastActivityAt });
    if (!status.due) return;
    const inProgressWorks = items.filter(
      (w) => w?.status === 'playing' || w?.status === 'in_progress'
    );
    const payload = buildCheckInNotificationPayload({ inProgressWorks });
    const res = await triggerLocalCheckInNotification(payload);
    if (res?.delivered) {
      saveCheckInReminderConfig({
        ...cfg,
        lastNotifiedKey: status.windowKey,
      });
    }
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      runCheck();
    }
  };

  runCheck();
  const intervalId = setInterval(runCheck, intervalMs);
  document.addEventListener('visibilitychange', handleVisibility);

  return () => {
    stopped = true;
    clearInterval(intervalId);
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}
