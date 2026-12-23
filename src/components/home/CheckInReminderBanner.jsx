import { Bell } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  CHECKIN_REMINDER_EVENT,
  buildCheckInNotificationPayload,
  evaluateCheckInBannerDue,
  getLastCatalogActivityAt,
  getLocalDateKey,
  loadCheckInReminderConfig,
  saveCheckInReminderConfig,
} from '../../lib/checkInReminder.js';
import { hapticTap } from '../../lib/haptics.js';

export function CheckInReminderBanner({
  items = [],
  dailyLogs = null,
  onUpdateNow,
}) {
  const [config, setConfig] = useState(() => loadCheckInReminderConfig());

  useEffect(() => {
    const sync = () => setConfig(loadCheckInReminderConfig());
    if (typeof window === 'undefined') return undefined;
    window.addEventListener(CHECKIN_REMINDER_EVENT, sync);
    return () => {
      window.removeEventListener(CHECKIN_REMINDER_EVENT, sync);
    };
  }, []);

  const lastActivityAt = getLastCatalogActivityAt(items, dailyLogs);
  const status = evaluateCheckInBannerDue({ config, lastActivityAt });
  if (!status.due) return null;

  const inProgressWorks = Array.isArray(items)
    ? items.filter((w) => w?.status === 'playing' || w?.status === 'in_progress')
    : [];
  const payload = buildCheckInNotificationPayload({ inProgressWorks });

  const handleDismissToday = () => {
    hapticTap();
    const next = saveCheckInReminderConfig({
      ...config,
      dismissedDateKey: getLocalDateKey(),
    });
    setConfig(next);
  };

  return (
    <section
      data-testid="checkin-reminder-banner"
      aria-label="Lembrete de atualização"
      className="flex flex-col gap-3 rounded-[14px] border border-line bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <span
          aria-hidden="true"
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-line bg-app text-accent"
        >
          <Bell className="h-4 w-4" strokeWidth={1.6} />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-ink">{payload.title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{payload.body}</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          data-testid="checkin-banner-update-btn"
          onClick={() => {
            hapticTap();
            onUpdateNow?.();
          }}
          className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-90"
        >
          Atualizar agora
        </button>
        <button
          type="button"
          data-testid="checkin-banner-dismiss-btn"
          onClick={handleDismissToday}
          className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] border border-line bg-app px-3 text-xs font-medium text-muted hover:text-ink"
        >
          Hoje não
        </button>
      </div>
    </section>
  );
}
