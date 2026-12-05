import { BookOpen, Check, Clock, Database, FileText, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { hapticTap } from '../lib/haptics.js';
import { EPUB_ENGINE_OPTIONS } from '../lib/readerEngineRegistry.js';
import {
  READER_GESTURE_MODES,
  READER_PAGE_ANIMATIONS,
  loadReaderPreferences,
  saveReaderPreferences,
  subscribeReaderPreferences,
} from '../lib/readerThemeTokens.js';
import { NativeGroupedList, NativeRow } from './native/NativeGroupedList.jsx';
import { NativeSegmentedControl } from './native/NativeSegmentedControl.jsx';
import { ReadingTimeSettingsList } from './ReadingTimeSettingsList.jsx';

/**
 * Fonte única de estado para preferências do leitor e tempo de leitura (`omniprism_reader_prefs_v1`).
 * Compartilhada entre Perfil → engrenagem (Leitura / Biblioteca) e a gaveta Configurações da Biblioteca.
 */
export function useSharedReaderPreferences() {
  const [prefs, setPrefs] = useState(() => loadReaderPreferences());

  useEffect(() => subscribeReaderPreferences(setPrefs), []);

  const updatePrefs = useCallback((patch) => {
    setPrefs((prev) => saveReaderPreferences({ ...prev, ...patch }));
  }, []);

  return [prefs, updatePrefs];
}

/**
 * Controles canônicos de Motor de Leitura Padrão (EPUB), modo de toque,
 * modo de página e animação de virada. Renderizado tanto em Perfil → engrenagem → Biblioteca
 * quanto na gaveta Configurações da Biblioteca (alias explícito, mesma fonte de estado).
 */
export function ReaderEngineAndNavigationSettings({
  prefs,
  onUpdatePrefs,
  onEngineSelected = null,
}) {
  const activeEngine = prefs?.epubEngine || 'omniprism';

  return (
    <div
      data-testid="shared-reader-engine-navigation-settings"
      className="space-y-4"
    >
      {/* Motor de Leitura Padrão (global) */}
      <div data-testid="library-global-engine-selector" className="space-y-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            Motor de Leitura Padrão (EPUB)
          </p>
          <p className="mt-0.5 text-[11px] text-subtle">
            Padrão global · a escolha individual fica nos detalhes de cada livro.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {EPUB_ENGINE_OPTIONS.map((opt) => {
            const isActive = activeEngine === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`library-engine-card-${opt.id}`}
                aria-pressed={isActive}
                onClick={() => {
                  hapticTap();
                  onUpdatePrefs?.({ epubEngine: opt.id });
                  onEngineSelected?.(opt);
                }}
                className={`flex min-h-[72px] flex-col justify-between gap-1 rounded-[12px] border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isActive
                    ? 'border-accent bg-elevated'
                    : 'border-line bg-card hover:border-muted'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">{opt.name}</span>
                  {isActive && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-ink">
                      <Check className="h-3 w-3" strokeWidth={2} />
                      <span>Padrão</span>
                    </span>
                  )}
                </div>
                <p className="text-[11px] leading-snug text-muted">{opt.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Modo de página, modo de toque e animação de virada */}
      <div className="space-y-3 border-t border-line pt-3">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted">Modo de página</p>
          <NativeSegmentedControl
            ariaLabel="Modo de página padrão do leitor"
            value={prefs?.readingMode || 'swipe'}
            onChange={(val) => onUpdatePrefs?.({ readingMode: val })}
            options={[
              { value: 'swipe', label: 'Paginado' },
              { value: 'scroll', label: 'Rolagem Contínua' },
            ]}
          />
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted">Modo de toque</p>
          <NativeSegmentedControl
            ariaLabel="Modo de toque padrão do leitor"
            value={prefs?.gestureMode || 'tap-swipe'}
            onChange={(val) => onUpdatePrefs?.({ gestureMode: val })}
            options={READER_GESTURE_MODES.map((g) => ({
              value: g.id,
              label: g.label,
            }))}
          />
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted">Animação de página</p>
          <NativeSegmentedControl
            ariaLabel="Animação de virada de página padrão"
            value={prefs?.pageAnimation || 'slide'}
            onChange={(val) => onUpdatePrefs?.({ pageAnimation: val })}
            options={READER_PAGE_ANIMATIONS.map((a) => ({
              value: a.id,
              label: a.label,
            }))}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Resumo compacto de métricas da Biblioteca + acesso ao Backup dentro da gaveta Configurações da Biblioteca.
 * Não repete Importar CSV (que vive exclusivamente em Perfil → engrenagem → Biblioteca).
 */
export function LibraryCompactMetricsAndBackup({
  metrics = null,
  onOpenBackupModal = null,
}) {
  return (
    <div className="space-y-3">
      {metrics && (
        <NativeGroupedList
          header="Resumo da Biblioteca local"
          footer="Os arquivos ficam salvos apenas neste aparelho (não sincronizam entre aparelhos)."
        >
          <NativeRow
            icon={BookOpen}
            title="Arquivos locais"
            detail={`EPUB ${metrics.byFormat?.epub ?? 0} · PDF ${metrics.byFormat?.pdf ?? 0} · CBZ ${metrics.byFormat?.cbz ?? 0}`}
            accessory={
              <span className="font-semibold text-ink tabular-nums">
                {metrics.totalFiles ?? 0} ({metrics.readingCount ?? 0} lendo)
              </span>
            }
          />
          <NativeRow
            icon={FileText}
            iconTone="muted"
            title="Páginas lidas"
            detail={`Faltam ${metrics.pagesRemaining ?? 0} em leitura`}
            accessory={
              <span className="font-semibold text-ink tabular-nums">
                {metrics.pagesRead ?? 0}
              </span>
            }
          />
          <NativeRow
            icon={TrendingUp}
            iconTone="muted"
            title="Progresso médio"
            accessory={
              <span className="font-semibold text-ink tabular-nums">
                {metrics.averageProgressPct ?? 0}%
              </span>
            }
          />
          <NativeRow
            icon={Clock}
            iconTone="muted"
            title="Ritmo (14 dias)"
            detail={
              metrics.hasReadingPace
                ? `Estimativa: ${metrics.estimatedTimeLabel}`
                : 'Sem ritmo registrado ainda'
            }
            accessory={
              <span className="font-medium text-ink tabular-nums">
                {metrics.hasReadingPace ? `${metrics.pacePagesPerDay} pág/dia` : '—'}
              </span>
            }
          />
        </NativeGroupedList>
      )}

      {typeof onOpenBackupModal === 'function' && (
        <NativeGroupedList header="Backup do catálogo">
          <NativeRow
            icon={Database}
            title="Backup e Restauração"
            detail="Abrir central de backup (.json / .ccodex)"
            chevron
            onClick={onOpenBackupModal}
          />
        </NativeGroupedList>
      )}
    </div>
  );
}

/**
 * Conteúdo composto da gaveta "Configurações da Biblioteca" (alias explícito dos grupos
 * Leitura e Biblioteca de Perfil → engrenagem, compartilhando os mesmos componentes e estado).
 */
export function LibrarySettingsSheetContent({
  prefs,
  onUpdatePrefs,
  metrics = null,
  onOpenBackupModal = null,
  onEngineSelected = null,
}) {
  return (
    <div
      data-testid="library-settings-alias-content"
      className="space-y-5"
    >
      <ReaderEngineAndNavigationSettings
        prefs={prefs}
        onUpdatePrefs={onUpdatePrefs}
        onEngineSelected={onEngineSelected}
      />

      <div className="border-t border-line pt-4">
        <ReadingTimeSettingsList
          prefs={prefs}
          onUpdatePrefs={onUpdatePrefs}
        />
      </div>

      <div className="border-t border-line pt-4">
        <LibraryCompactMetricsAndBackup
          metrics={metrics}
          onOpenBackupModal={onOpenBackupModal}
        />
      </div>
    </div>
  );
}
