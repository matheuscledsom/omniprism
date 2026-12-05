import { BookOpen, Calendar, Clock, RotateCcw } from 'lucide-react';
import {
  formatCompactReadingDuration,
  formatShortLocalDatePtBr,
} from '../lib/readingTime.js';
import { NativeGroupedList, NativeRow } from './native/NativeGroupedList.jsx';
import { NativeSheet } from './native/NativeSheet.jsx';

export function ReadingDetailsSheet({
  isOpen = false,
  onClose,
  title = '',
  summary = null,
  prefs = null,
}) {
  if (!isOpen) return null;

  const showSessionDetail = prefs?.showReadingSessionDetail !== false;
  const trackingEnabled = prefs?.trackReadingTime !== false;
  const totalText = summary?.totalActiveMs > 0 ? summary.totalLabel : '0 min';
  const todayText = summary?.todayActiveMs > 0 ? summary.todayLabel : '0 min';
  const days = Array.isArray(summary?.days) ? summary.days : [];
  const rereads = Array.isArray(summary?.rereads) ? summary.rereads : [];

  return (
    <NativeSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Detalhes de leitura"
      subtitle={title || undefined}
      cancelLabel="Fechar"
    >
      <div data-testid="reading-details-sheet" className="space-y-5">
        {!trackingEnabled && (
          <p className="rounded-[12px] border border-line bg-app px-3.5 py-2.5 text-xs text-muted">
            O registro automático de tempo de leitura está desligado nas configurações.
          </p>
        )}

        <NativeGroupedList
          header="Resumo"
          footer={
            summary?.hasEstimatedLegacy
              ? 'Inclui histórico antigo sem tempo ativo (limitado a 30 min por sessão, marcado como estimado).'
              : undefined
          }
        >
          <NativeRow
            icon={Clock}
            title="Tempo total"
            accessory={
              <span className="inline-flex items-center gap-1.5 font-semibold text-ink tabular-nums">
                <span>{totalText}</span>
                {summary?.hasEstimatedLegacy && (
                  <span
                    data-testid="reading-details-estimated-badge"
                    className="rounded-[6px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted"
                  >
                    estimado
                  </span>
                )}
              </span>
            }
          />
          <NativeRow
            icon={BookOpen}
            iconTone="muted"
            title="Hoje"
            accessory={<span className="font-medium text-ink tabular-nums">{todayText}</span>}
          />
          <NativeRow
            icon={Calendar}
            iconTone="muted"
            title="Iniciado em"
            accessory={
              <span className="tabular-nums">
                {summary?.startedReadingAt
                  ? formatShortLocalDatePtBr(summary.startedReadingAt, { includeYear: true })
                  : 'Não iniciado'}
              </span>
            }
          />
          <NativeRow
            icon={Calendar}
            iconTone="muted"
            title="1ª conclusão"
            accessory={
              <span className="tabular-nums">
                {summary?.firstCompletedAt
                  ? formatShortLocalDatePtBr(summary.firstCompletedAt, { includeYear: true })
                  : 'Em andamento'}
              </span>
            }
          />
          {rereads.length > 0 && (
            <NativeRow
              icon={RotateCcw}
              iconTone="muted"
              title="Releituras"
              detail={
                rereads[rereads.length - 1]?.completedAt
                  ? `Última concluída em ${formatShortLocalDatePtBr(
                      rereads[rereads.length - 1].completedAt,
                      { includeYear: true }
                    )}`
                  : undefined
              }
              accessory={
                <span className="font-medium text-ink tabular-nums">
                  {rereads.length}x
                </span>
              }
            />
          )}
        </NativeGroupedList>

        <NativeGroupedList header="Leituras por dia">
          {days.length === 0 ? (
            <NativeRow
              title="Nenhuma sessão registrada ainda"
              detail="Sessões ativas de 10 segundos ou mais aparecem aqui automaticamente."
            />
          ) : (
            days.slice(0, 30).map((day) => {
              const dateLabel =
                day.localDate === summary?.todayLocalDate
                  ? `Hoje (${formatShortLocalDatePtBr(day.localDate)})`
                  : formatShortLocalDatePtBr(day.localDate, { includeYear: true });
              const sessionRanges =
                showSessionDetail && Array.isArray(day.sessions) && day.sessions.length > 0
                  ? day.sessions
                      .slice(0, 4)
                      .map((s) => {
                        const span =
                          s.startTimeLabel && s.endTimeLabel
                            ? `${s.startTimeLabel}–${s.endTimeLabel}`
                            : '';
                        const dur = formatCompactReadingDuration(s.activeMs);
                        return [span, dur, s.isEstimated ? 'estimado' : '']
                          .filter(Boolean)
                          .join(' · ');
                      })
                      .join(' | ')
                  : `${day.sessionsCount} ${day.sessionsCount === 1 ? 'sessão' : 'sessões'}${
                      day.pagesRead > 0 ? ` · ${Math.round(day.pagesRead)} págs` : ''
                    }`;

              return (
                <NativeRow
                  key={day.localDate}
                  title={dateLabel}
                  detail={sessionRanges}
                  accessory={
                    <span className="inline-flex items-center gap-1.5 font-semibold text-ink tabular-nums">
                      <span>{formatCompactReadingDuration(day.activeMs)}</span>
                      {day.hasEstimated && (
                        <span className="rounded-[6px] border border-line bg-app px-1.5 py-0.5 text-[10px] font-medium text-muted">
                          estimado
                        </span>
                      )}
                    </span>
                  }
                />
              );
            })
          )}
        </NativeGroupedList>
      </div>
    </NativeSheet>
  );
}
