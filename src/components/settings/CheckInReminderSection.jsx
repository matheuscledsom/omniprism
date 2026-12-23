import { Bell, Calendar, Clock } from 'lucide-react';
import { useState } from 'react';
import {
  CHECKIN_FREQUENCY_OPTIONS,
  CHECKIN_WEEKDAY_OPTIONS,
  buildCheckInNotificationPayload,
  downloadCheckInIcs,
  loadCheckInReminderConfig,
  requestCheckInNotificationPermission,
  saveCheckInReminderConfig,
  triggerLocalCheckInNotification,
} from '../../lib/checkInReminder.js';
import { hapticTap } from '../../lib/haptics.js';
import { NativeSegmentedControl } from '../native/NativeSegmentedControl.jsx';

export function CheckInReminderSection({ items = [] }) {
  const [config, setConfig] = useState(() => loadCheckInReminderConfig());
  const [permissionState, setPermissionState] = useState(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [feedback, setFeedback] = useState('');

  const persist = (patch) => {
    const next = saveCheckInReminderConfig({ ...config, ...patch });
    setConfig(next);
    return next;
  };

  const handleToggleEnabled = async () => {
    hapticTap();
    setFeedback('');
    const nextEnabled = !config.enabled;
    if (nextEnabled) {
      const perm = await requestCheckInNotificationPermission();
      setPermissionState(perm);
      persist({ enabled: true });
      if (perm === 'denied') {
        setFeedback(
          'Permissão bloqueada no navegador. O banner na Home e o calendário (.ics) continuam disponíveis.'
        );
      } else if (perm === 'unsupported') {
        setFeedback(
          'Este navegador não suporta notificações locais. Use o banner na Home ou o calendário (.ics).'
        );
      }
      return;
    }
    persist({ enabled: false });
  };

  const handleTestNotification = async () => {
    hapticTap();
    setFeedback('');
    const perm = await requestCheckInNotificationPermission();
    setPermissionState(perm);
    if (perm !== 'granted') {
      setFeedback(
        perm === 'unsupported'
          ? 'Notificações locais indisponíveis neste navegador. Use o botão do calendário (.ics).'
          : 'Ative as notificações nas permissões do navegador para receber alertas locais.'
      );
      return;
    }

    const inProgress = Array.isArray(items)
      ? items.filter((w) => w?.status === 'playing' || w?.status === 'in_progress')
      : [];
    const payload = buildCheckInNotificationPayload({ inProgressWorks: inProgress });
    const res = await triggerLocalCheckInNotification(payload);
    setFeedback(
      res.delivered
        ? 'Notificação de teste enviada.'
        : 'Não foi possível exibir a notificação agora. Confira as permissões do aparelho.'
    );
  };

  const handleDownloadIcs = () => {
    hapticTap();
    const ok = downloadCheckInIcs(config);
    setFeedback(
      ok
        ? 'Arquivo .ics baixado. Abra para salvar o lembrete recorrente no seu calendário.'
        : 'Não foi possível gerar o arquivo .ics neste ambiente.'
    );
  };

  return (
    <section
      data-testid="checkin-reminder-section"
      className="space-y-3 p-4"
      aria-label="Lembrete de check-in"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
            Lembrete de Check-in
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Receba um aviso suave para registrar o que você leu, assistiu, jogou ou ouviu.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={config.enabled}
          aria-label="Ativar lembrete de check-in"
          data-testid="checkin-reminder-toggle"
          onClick={handleToggleEnabled}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px]"
        >
          <span
            className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
              config.enabled
                ? 'border-accent bg-accent'
                : 'border-line bg-app'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full transition-transform ${
                config.enabled
                  ? 'translate-x-5 bg-accent-ink'
                  : 'translate-x-1 bg-muted'
              }`}
            />
          </span>
        </button>
      </div>

      {config.enabled && (
        <div className="space-y-3 pt-1">
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-muted">Frequência</span>
            <NativeSegmentedControl
              ariaLabel="Frequência do lembrete"
              value={config.frequency}
              onChange={(nextFreq) => persist({ frequency: nextFreq })}
              options={CHECKIN_FREQUENCY_OPTIONS}
            />
          </div>

          {config.frequency === 'weekly' && (
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-muted">Dia da semana</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Dia da semana do lembrete">
                {CHECKIN_WEEKDAY_OPTIONS.map((day) => {
                  const selected = config.weekday === day.value;
                  return (
                    <button
                      key={day.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        hapticTap();
                        persist({ weekday: day.value });
                      }}
                      className={`min-h-[44px] min-w-[44px] rounded-[10px] border px-2.5 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line bg-card text-muted hover:text-ink'
                      }`}
                    >
                      {day.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line bg-card px-3 py-2">
            <label
              htmlFor="checkin-reminder-time"
              className="inline-flex items-center gap-2 text-xs font-medium text-ink"
            >
              <Clock className="h-4 w-4 text-accent" strokeWidth={1.6} />
              <span>Horário preferido</span>
            </label>
            <input
              id="checkin-reminder-time"
              type="time"
              value={config.time}
              onChange={(e) => persist({ time: e.target.value })}
              className="min-h-[44px] rounded-[10px] border border-line bg-app px-3 text-xs font-semibold tabular-nums text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-[12px] border border-line bg-card px-3 py-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-ink">Só lembrar se eu não atualizei</p>
              <p className="text-[11px] text-muted">
                Silencia o lembrete automaticamente quando você já registrou algo no período.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={config.onlyIfInactive}
              aria-label="Só lembrar se eu não atualizei"
              onClick={() => {
                hapticTap();
                persist({ onlyIfInactive: !config.onlyIfInactive });
              }}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px]"
            >
              <span
                className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
                  config.onlyIfInactive
                    ? 'border-accent bg-accent'
                    : 'border-line bg-app'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full transition-transform ${
                    config.onlyIfInactive
                      ? 'translate-x-5 bg-accent-ink'
                      : 'translate-x-1 bg-muted'
                  }`}
                />
              </span>
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="checkin-test-notification-btn"
              onClick={handleTestNotification}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[12px] border border-line bg-card px-3 text-xs font-semibold text-ink hover:border-accent"
            >
              <Bell className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.6} />
              <span>Testar notificação</span>
            </button>

            <button
              type="button"
              data-testid="checkin-export-ics-btn"
              onClick={handleDownloadIcs}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[12px] border border-line bg-card px-3 text-xs font-semibold text-ink hover:border-accent"
            >
              <Calendar className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.6} />
              <span>Adicionar ao calendário (.ics)</span>
            </button>
          </div>

          {feedback && (
            <p className="text-xs font-medium text-ink" role="status">
              {feedback}
            </p>
          )}

          <p className="text-[11px] leading-relaxed text-muted">
            Notificações do navegador funcionam melhor com o app aberto ou em segundo plano
            {permissionState === 'denied' ? ' (permissão bloqueada)' : ''}; para alerta garantido
            com o app fechado, adicione o lembrete ao seu calendário (.ics).
          </p>
        </div>
      )}
    </section>
  );
}
