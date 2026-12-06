import {
  Check,
  Clock,
  Edit3,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trophy,
} from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import {
  GAME_COMPLETION_TYPES,
  GAME_EDITION_TYPES,
  GAME_PLATFORMS,
  GAME_PLATFORM_UNSET_LABEL,
  normalizeGameEditionType,
} from '../../../config/domainConfig';
import {
  ACHIEVEMENT_SOURCE_OPTIONS,
  buildAchievementsSyncPatch,
  formatAchievementsSourceLabel,
  formatGameAchievementsSummary,
} from '../../../lib/gameDepth';
import { hapticSuccess, hapticTap } from '../../../lib/haptics';
import {
  GAME_ACTIVE_PLATFORMS,
  GAME_GOAL_OPTIONS,
  GAME_STORE_ORIGINS,
  getGameGoalLabel,
} from '../../../lib/worldExperienceHelpers';
import { getTodayLocalISO } from '../../../utils/backlogHelpers';
import { playTactileSound } from '../../../utils/soundEffects';
import { NativeGroupedList } from '../../native/NativeGroupedList';
import { NativeStepper } from '../../native/NativeStepper';

const GameSessionSheet = lazy(() =>
  import('../GameSessionSheet').then((m) => ({ default: m.GameSessionSheet }))
);

export const WORK_GAMES_PROGRESS_SECTION_ID = 'games-campaign-and-achievements';

export function WorkGamesProgressSection({
  item,
  runDomainQuickAction,
  achSourceTab,
  setAchSourceTab,
  achSyncLoading,
  achSyncFeedback,
  setAchSyncFeedback,
  steamIdDraft,
  steamAppIdDraft,
  raUsernameDraft,
  raGameIdDraft,
  openAchievementsSheet,
  handleSyncSteamAchievements,
  handleSyncRetroAchievements,
  onUpdateItem,
  onOpenEditDrawer,
  showToast,
}) {
  const [sessionSheetOpen, setSessionSheetOpen] = useState(false);

  if (!item) return null;

  const activePlatformLabel = item.gamePlatform || item.platform || GAME_PLATFORM_UNSET_LABEL;
  const activeGoalLabel =
    getGameGoalLabel(item.gameGoal) || item.completionType || 'História Principal';
  const playSessions = Array.isArray(item.playSessions) ? item.playSessions : [];

  const achSummary = formatGameAchievementsSummary(item.achievements);
  const achUpdatedLabel = item.achievements?.updated_at
    ? (() => {
        const dt = new Date(item.achievements.updated_at);
        return Number.isNaN(dt.getTime())
          ? ''
          : dt.toLocaleDateString('pt-BR', {
              day: '2-digit',
              month: '2-digit',
              year: 'numeric',
            });
      })()
    : '';
  const effectiveSteamAppId =
    steamAppIdDraft || (item.ids?.steam ? String(item.ids.steam) : '');
  const effectiveRaGameId =
    raGameIdDraft ||
    (item.ids?.retroachievements ? String(item.ids.retroachievements) : '');
  const manualUnlocked = Math.max(0, Number(item.achievements?.unlocked) || 0);
  const manualTotal =
    item.achievements?.total !== null && item.achievements?.total !== undefined
      ? Math.max(0, Number(item.achievements.total) || 0)
      : null;

  return (
    <section
      data-work-section-id={WORK_GAMES_PROGRESS_SECTION_ID}
      aria-label="Controle de campanha e horas jogadas"
      className="space-y-4 border border-line bg-card p-5"
      style={{ borderRadius: 'var(--native-radius-lg)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">
            Plataforma &amp; Campanha ·{' '}
            <span className="tabular-nums text-accent">
              {activePlatformLabel} · {Number(item.hoursPlayed || 0)}h
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            {[
              item.gameStore || '',
              item.editionType || GAME_EDITION_TYPES[0],
              activeGoalLabel,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="game-log-session-btn"
            onClick={() => {
              hapticTap();
              setSessionSheetOpen(true);
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-accent/40 bg-accent/10 px-3.5 py-2 text-xs font-semibold text-ink hover:bg-accent hover:text-accent-ink"
          >
            <Clock className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
            <span>Registrar sessão</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const prev = {
                status: item.status,
                completedAt: item.completedAt || null,
                completedDate: item.completedDate || null,
                progress: item.progress ?? 0,
              };
              onUpdateItem(item.id, {
                status: 'completed',
                completedAt: getTodayLocalISO(),
                completedDate: getTodayLocalISO(),
                progress: 100,
              });
              hapticSuccess();
              playTactileSound('complete');
              showToast?.({
                message: `"${item.title}" marcado como Zerado.`,
                type: 'success',
                duration: 6000,
                action: {
                  label: 'Desfazer',
                  onClick: () => onUpdateItem(item.id, prev),
                },
              });
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90"
          >
            <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Marcar Zerado</span>
          </button>
        </div>
      </div>

      {/* Atalhos rápidos de tempo (+30 min · +1h) */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => runDomainQuickAction('games_30m')}
          className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[12px] border border-line bg-app px-3.5 py-2 text-xs font-semibold tabular-nums text-ink hover:border-accent"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>30 min</span>
        </button>
        <button
          type="button"
          onClick={() => runDomainQuickAction('games_1h')}
          className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[12px] border border-line bg-app px-3.5 py-2 text-xs font-semibold tabular-nums text-ink hover:border-accent"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>1 h</span>
        </button>
      </div>

      <div className="space-y-3 border-t border-line pt-4">
        <div>
          <span className="mb-1.5 block text-[11px] font-medium text-muted">
            Plataforma Jogada
          </span>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onUpdateItem(item.id, { platform: '' });
              }}
              className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                !item.platform
                  ? 'border-accent bg-accent/15 text-accent'
                  : 'border-line bg-app text-muted hover:text-ink'
              }`}
            >
              A definir
            </button>
            {Array.from(
              new Set([
                ...(Array.isArray(item.platforms) ? item.platforms : []),
                ...(Array.isArray(item.originalPlatforms)
                  ? item.originalPlatforms
                  : []),
                ...GAME_ACTIVE_PLATFORMS,
                ...GAME_PLATFORMS,
              ])
            ).map((p) => {
              const isOriginal =
                Array.isArray(item.originalPlatforms) &&
                item.originalPlatforms.includes(p);
              const isSelected = (item.gamePlatform || item.platform) === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onUpdateItem(item.id, { platform: p, gamePlatform: p });
                  }}
                  className={`inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                    isSelected
                      ? 'border-accent bg-accent/15 text-accent'
                      : isOriginal
                        ? 'border-accent/50 bg-app text-ink hover:border-accent'
                        : 'border-line bg-app text-muted hover:text-ink'
                  }`}
                >
                  <span>{p}</span>
                  {isOriginal && (
                    <span className="rounded-[4px] border border-current/30 px-1 py-0.5 text-[9px] uppercase">
                      Original
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-[11px] font-medium text-muted">
            Tipo de Edição
          </span>
          <div className="flex flex-wrap gap-1.5">
            {GAME_EDITION_TYPES.map((ed) => (
              <button
                key={ed}
                type="button"
                onClick={() => {
                  hapticTap();
                  onUpdateItem(item.id, { editionType: ed });
                }}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                  normalizeGameEditionType(item.editionType) === ed
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                {ed}
              </button>
            ))}
          </div>
        </div>

        {/* Troféus & Conquistas — Manual/Offline com NativeStepper, Steam e RetroAchievements (zero campos de formulário em modo leitura) */}
        <div
          data-testid="game-achievements-section"
          className="space-y-3 rounded-[12px] border border-line bg-app p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Trophy
                className="h-3.5 w-3.5 shrink-0 text-accent"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="text-xs font-semibold text-ink">
                Troféus &amp; Conquistas
              </span>
              <span className="rounded-[6px] border border-line bg-card px-1.5 py-0.5 text-[10px] text-subtle">
                {achSummary?.sourceLabel ||
                  formatAchievementsSourceLabel(achSourceTab)}
              </span>
            </div>
            <span className="text-xs font-semibold tabular-nums text-accent">
              {achSummary?.label || '0 obtidos'}
            </span>
          </div>

          {achSummary && typeof achSummary.pct === 'number' && (
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-line"
              role="progressbar"
              aria-valuenow={achSummary.pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Progresso de troféus e conquistas"
            >
              <div
                className="h-full rounded-full bg-accent transition-all"
                style={{ width: `${achSummary.pct}%` }}
              />
            </div>
          )}

          <div
            role="tablist"
            aria-label="Origem das conquistas"
            className="flex flex-wrap gap-1.5"
          >
            {ACHIEVEMENT_SOURCE_OPTIONS.map((opt) => {
              const active = achSourceTab === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    hapticTap();
                    setAchSourceTab(opt.id);
                    setAchSyncFeedback({ type: 'idle', message: '' });
                  }}
                  className={`min-h-[44px] rounded-[10px] border px-3 text-[11px] font-medium transition-colors ${
                    active
                      ? 'border-accent bg-accent/15 text-accent'
                      : 'border-line bg-card text-muted hover:text-ink'
                  }`}
                >
                  {opt.id === 'manual' ? 'Manual / Console Offline' : opt.shortLabel}
                </button>
              );
            })}
          </div>

          {achSourceTab === 'manual' && (
            <div className="flex flex-wrap items-center gap-2.5">
              <NativeStepper
                label="Troféus obtidos"
                value={manualUnlocked}
                min={0}
                max={manualTotal !== null ? Math.max(manualTotal, manualUnlocked) : 9999}
                step={1}
                formatValue={(val) =>
                  manualTotal !== null ? `${val}/${manualTotal}` : String(val)
                }
                onChange={(nextVal) => {
                  const patch = buildAchievementsSyncPatch(item, {
                    source: 'manual',
                    unlocked: nextVal,
                    total: manualTotal,
                    updated_at: new Date().toISOString(),
                  });
                  if (patch) onUpdateItem(item.id, patch);
                }}
              />
              <button
                type="button"
                onClick={() => openAchievementsSheet('manual')}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-card px-3 text-xs font-medium text-ink hover:border-accent"
              >
                <SlidersHorizontal
                  className="h-3.5 w-3.5 text-accent"
                  strokeWidth={1.5}
                />
                <span>
                  Editar obtidos / total ({item.achievements?.unlocked ?? 0} /{' '}
                  {item.achievements?.total ?? '—'})
                </span>
              </button>
            </div>
          )}

          {achSourceTab === 'steam' && (
            <div className="space-y-2">
              <p className="text-[11px] leading-relaxed text-muted">
                {steamIdDraft
                  ? `SteamID ${steamIdDraft}${effectiveSteamAppId ? ` · AppID ${effectiveSteamAppId}` : ' · AppID detectado via biblioteca'}`
                  : 'Vincule seu SteamID64 para sincronizar conquistas via servidor (perfil público).'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={achSyncLoading}
                  onClick={() =>
                    steamIdDraft
                      ? handleSyncSteamAchievements()
                      : openAchievementsSheet('steam')
                  }
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-55"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${achSyncLoading ? 'animate-spin' : ''}`}
                    strokeWidth={1.5}
                  />
                  <span>
                    {achSyncLoading ? 'Sincronizando...' : 'Sincronizar conquistas'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => openAchievementsSheet('steam')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-card px-3 text-xs font-medium text-muted hover:border-accent hover:text-ink"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Configurar Steam</span>
                </button>
              </div>
            </div>
          )}

          {achSourceTab === 'retroachievements' && (
            <div className="space-y-2">
              <p className="text-[11px] leading-relaxed text-muted">
                {raUsernameDraft && effectiveRaGameId
                  ? `Usuário ${raUsernameDraft} · Game ID ${effectiveRaGameId}`
                  : 'Para emuladores (PS1, PS2, SNES, GBA, N64, PSP). Informe seu usuário e o Game ID.'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={achSyncLoading}
                  onClick={() =>
                    raUsernameDraft && effectiveRaGameId
                      ? handleSyncRetroAchievements()
                      : openAchievementsSheet('retroachievements')
                  }
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-55"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${achSyncLoading ? 'animate-spin' : ''}`}
                    strokeWidth={1.5}
                  />
                  <span>
                    {achSyncLoading ? 'Sincronizando...' : 'Sincronizar conquistas'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => openAchievementsSheet('retroachievements')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-card px-3 text-xs font-medium text-muted hover:border-accent hover:text-ink"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Configurar RetroAchievements</span>
                </button>
              </div>
            </div>
          )}

          {(achSyncFeedback?.message || achUpdatedLabel) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2 text-[11px]">
              <span
                className={
                  achSyncFeedback?.type === 'error'
                    ? 'text-ink'
                    : achSyncFeedback?.type === 'success'
                      ? 'text-accent'
                      : 'text-muted'
                }
              >
                {achSyncFeedback?.message ||
                  'Notas e comentários preservados ao sincronizar.'}
              </span>
              {achUpdatedLabel && (
                <span className="tabular-nums text-[10px] text-subtle">
                  Atualizado em {achUpdatedLabel}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Loja / Origem + Objetivo atual */}
        <div className="space-y-3 border-t border-line pt-3">
          <div>
            <span className="mb-1.5 block text-[11px] font-medium text-muted">
              Loja / Origem
            </span>
            <div className="flex flex-wrap gap-1.5">
              {GAME_STORE_ORIGINS.map((st) => {
                const active = item.gameStore === st;
                return (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      hapticTap();
                      onUpdateItem(item.id, { gameStore: active ? '' : st });
                    }}
                    className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-line bg-app text-muted hover:text-ink'
                    }`}
                  >
                    {st}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[11px] font-medium text-muted">
              Objetivo Atual
            </span>
            <div className="flex flex-wrap gap-1.5">
              {GAME_GOAL_OPTIONS.map((opt) => {
                const active = item.gameGoal === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      hapticTap();
                      onUpdateItem(item.id, {
                        gameGoal: active ? '' : opt.id,
                        ...(opt.id === 'platinum_100' ? { completionType: '100% / Platina' } : {}),
                      });
                    }}
                    className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-line bg-app text-muted hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Diário de Jogatina (sessões registradas) */}
        {playSessions.length > 0 && (
          <div data-testid="game-play-sessions-timeline" className="border-t border-line pt-3">
            <NativeGroupedList header={`Sessões recentes (${playSessions.length})`}>
              {playSessions.slice(0, 6).map((sess) => (
                <div
                  key={sess.id}
                  className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="font-semibold tabular-nums text-ink">
                      {sess.minutes >= 60
                        ? `${Math.floor(sess.minutes / 60)}h${sess.minutes % 60 > 0 ? ` ${sess.minutes % 60}m` : ''}`
                        : `${sess.minutes} min`}
                      {sess.platform ? ` · ${sess.platform}` : ''}
                    </p>
                    {sess.note && (
                      <p className="leading-relaxed text-muted">{sess.note}</p>
                    )}
                  </div>
                  {sess.date && (
                    <span className="shrink-0 text-[11px] tabular-nums text-subtle">
                      {sess.date}
                    </span>
                  )}
                </div>
              ))}
            </NativeGroupedList>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {GAME_COMPLETION_TYPES.map((ct) => (
              <button
                key={ct}
                type="button"
                onClick={() => {
                  hapticTap();
                  onUpdateItem(item.id, { completionType: ct });
                }}
                className={`min-h-[44px] rounded-[10px] border px-3 text-xs font-medium transition-colors ${
                  (item.completionType || GAME_COMPLETION_TYPES[0]) === ct
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-line bg-app text-muted hover:text-ink'
                }`}
              >
                {ct}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              hapticTap();
              onOpenEditDrawer?.({ expandMoreDetails: true });
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-line bg-app px-3 text-xs font-medium text-muted hover:border-accent hover:text-ink"
          >
            <Edit3 className="h-3.5 w-3.5 text-accent" strokeWidth={1.5} />
            <span>Mais detalhes / Editar</span>
          </button>
        </div>
      </div>

      <Suspense fallback={null}>
        {sessionSheetOpen && (
          <GameSessionSheet
            isOpen={sessionSheetOpen}
            onClose={() => setSessionSheetOpen(false)}
            item={item}
            onUpdateItem={onUpdateItem}
            showToast={showToast}
          />
        )}
      </Suspense>
    </section>
  );
}
