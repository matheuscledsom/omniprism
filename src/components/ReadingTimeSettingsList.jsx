import { hapticTap } from '../lib/haptics.js';
import { NativeGroupedList, NativeRow } from './native/NativeGroupedList.jsx';

function ToggleSwitch({ checked, onChange, label, testId }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      data-testid={testId}
      onClick={() => {
        hapticTap();
        onChange(!checked);
      }}
      className={`inline-flex min-h-[44px] min-w-[52px] items-center justify-end px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-full`}
    >
      <span
        className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
          checked ? 'border-accent bg-accent' : 'border-line bg-app'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full transition-transform ${
            checked ? 'translate-x-5 bg-accent-ink' : 'translate-x-1 bg-muted'
          }`}
        />
      </span>
    </button>
  );
}

export function ReadingTimeSettingsList({ prefs, onUpdatePrefs }) {
  if (!prefs || typeof onUpdatePrefs !== 'function') return null;

  return (
    <div data-testid="reading-time-settings-list" className="space-y-4">
      <NativeGroupedList
        header="Registro de tempo de leitura"
        footer="Pausa automaticamente ao sair da aba, perder foco ou ficar 3 min sem interação. Desligar pausa apenas o tempo: posição, marcadores e retomada continuam salvos."
      >
        <NativeRow
          title="Registrar tempo de leitura"
          detail="Ativa ou pausa a gravação de novas sessões no leitor"
          action={
            <ToggleSwitch
              checked={prefs.trackReadingTime !== false}
              onChange={(val) => onUpdatePrefs({ trackReadingTime: val })}
              label="Registrar tempo de leitura"
              testId="toggle-track-reading-time"
            />
          }
        />
      </NativeGroupedList>

      <NativeGroupedList
        header="Exibição nos cartões e ficha"
        footer="Sessões antigas sem tempo ativo nunca são apagadas; quando incluídas, contam no máximo 30 min e exibem selo estimado."
      >
        <NativeRow
          title="Tempo total"
          detail="Exibe horas acumuladas na linha de cada livro"
          action={
            <ToggleSwitch
              checked={prefs.showReadingTotal !== false}
              onChange={(val) => onUpdatePrefs({ showReadingTotal: val })}
              label="Exibir tempo total"
              testId="toggle-show-reading-total"
            />
          }
        />
        <NativeRow
          title="Tempo de hoje"
          detail="Mostra o tempo lido no dia local atual"
          action={
            <ToggleSwitch
              checked={prefs.showReadingToday !== false}
              onChange={(val) => onUpdatePrefs({ showReadingToday: val })}
              label="Exibir tempo de hoje"
              testId="toggle-show-reading-today"
            />
          }
        />
        <NativeRow
          title="Datas"
          detail="Exibe início e primeira conclusão (preservada em releituras)"
          action={
            <ToggleSwitch
              checked={prefs.showReadingDates !== false}
              onChange={(val) => onUpdatePrefs({ showReadingDates: val })}
              label="Exibir datas de leitura"
              testId="toggle-show-reading-dates"
            />
          }
        />
        <NativeRow
          title="Detalhe por sessão"
          detail="Mostra horários de cada sessão em Detalhes de leitura"
          action={
            <ToggleSwitch
              checked={prefs.showReadingSessionDetail !== false}
              onChange={(val) => onUpdatePrefs({ showReadingSessionDetail: val })}
              label="Exibir detalhe por sessão"
              testId="toggle-show-reading-session-detail"
            />
          }
        />
        <NativeRow
          title="Incluir histórico antigo"
          detail="Contar sessões antigas sem tempo ativo (máx. 30 min, estimado)"
          action={
            <ToggleSwitch
              checked={prefs.includeLegacyReadingHistory !== false}
              onChange={(val) => onUpdatePrefs({ includeLegacyReadingHistory: val })}
              label="Incluir histórico antigo"
              testId="toggle-include-legacy-history"
            />
          }
        />
      </NativeGroupedList>
    </div>
  );
}
