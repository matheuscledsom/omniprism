import { X } from 'lucide-react';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { DomainSwitcherBar } from '../components/DomainSwitcherBar';
import { InstallAppBanner } from '../components/InstallAppBanner';
import { HomeHeroSpotlight } from '../components/home/HomeHeroSpotlight';
import { resolveActiveHomeBanner } from '../components/home/homeBannerPriority';
import { NativeSkeleton } from '../components/native/NativeSkeleton';
import { OMNIPRISM_VERSION_LABEL } from '../config/appVersion';
import {
  domainConfig,
  getDomainVocabulary,
  inferDomainFromWork,
} from '../config/domainConfig';
import { useToast } from '../context/ToastContext';
import { runSafeViewTransition } from '../design/motion';
import { hapticSuccess, hapticTap } from '../lib/haptics';
import {
  buildHomeInProgressStrip,
  buildHomeNextInQueue,
  computeHeroAdvancePlan,
} from '../lib/homeEngine';

const BackupReminderBanner = lazy(() =>
  import('../components/BackupReminderBanner').then((m) => ({
    default: m.BackupReminderBanner,
  }))
);
const CheckInReminderBanner = lazy(() =>
  import('../components/home/CheckInReminderBanner').then((m) => ({
    default: m.CheckInReminderBanner,
  }))
);
const HomeCoverCarousel = lazy(() =>
  import('../components/home/HomeCoverCarousel').then((m) => ({
    default: m.HomeCoverCarousel,
  }))
);
const HomeWeeklyRhythmCard = lazy(() =>
  import('../components/HomeWeeklyRhythmCard').then((m) => ({
    default: m.HomeWeeklyRhythmCard,
  }))
);
const ReleaseHistoryModal = lazy(() =>
  import('../components/ReleaseHistoryModal').then((m) => ({
    default: m.ReleaseHistoryModal,
  }))
);

function captureWorkProgressSnapshot(work) {
  if (!work) return null;
  return {
    status: work.status,
    currentPage: work.currentPage,
    currentEpisode: work.currentEpisode,
    currentSeason: work.currentSeason,
    watchedMinutes: work.watchedMinutes,
    hoursPlayed: work.hoursPlayed,
    currentTrack: work.currentTrack,
    completedAt: work.completedAt ?? null,
    updatedAt: work.updatedAt,
  };
}

export function HomeScreen({
  items = [],
  activeDomain = 'cinema',
  onSelectDomain,
  readingSessions = [],
  dailyLogs = {},
  loading = false,
  themeMode = 'dark',
  backupReminder = null,
  onSaveBackupNow,
  onDismissBackupReminder,
  onQuickAdvanceWork,
  onUpdateItem,
  onStartPickedWork,
  onSelectItem,
  onNavigateList,
  onNavigateAdd,
}) {
  const { showToast } = useToast();

  // Por padrão o Início exibe o painel cross-domain ("all"); tocar num mundo filtra e aplica a paleta OKLCH.
  const [homeFilterDomain, setHomeFilterDomain] = useState('all');
  const [releaseModalOpen, setReleaseModalOpen] = useState(false);
  const [advancingWorkId, setAdvancingWorkId] = useState(null);
  const [completionPrompt, setCompletionPrompt] = useState(null);

  const readReminderFlag = () => {
    try {
      return Boolean(localStorage.getItem('omniprism_checkin_reminder_v1')?.includes('"enabled":true'));
    } catch {
      return false;
    }
  };
  const [checkInReminderEnabled, setCheckInReminderEnabled] = useState(readReminderFlag);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onReminderChange = (e) =>
      setCheckInReminderEnabled(
        e?.detail && typeof e.detail === 'object' ? Boolean(e.detail.enabled) : readReminderFlag()
      );
    window.addEventListener('omniprism:checkin-reminder-changed', onReminderChange);
    return () => window.removeEventListener('omniprism:checkin-reminder-changed', onReminderChange);
  }, []);

  const advanceLockRef = useRef(new Map());

  const handleSelectHomeDomain = (nextDomain) => {
    hapticTap();
    if (nextDomain === 'all') {
      setHomeFilterDomain('all');
      return;
    }
    if (homeFilterDomain === nextDomain) {
      setHomeFilterDomain('all');
      return;
    }
    setHomeFilterDomain(nextDomain);
    onSelectDomain?.(nextDomain);
  };

  const activeVocab = useMemo(
    () => getDomainVocabulary(homeFilterDomain),
    [homeFilterDomain]
  );

  const inProgressEntries = useMemo(
    () => buildHomeInProgressStrip(items, { domainFilter: homeFilterDomain }),
    [items, homeFilterDomain]
  );

  const nextInQueueEntries = useMemo(
    () => buildHomeNextInQueue(items, { domainFilter: homeFilterDomain }),
    [items, homeFilterDomain]
  );

  const spotlightEntry = inProgressEntries[0] || null;
  const fallbackQueueEntry = !spotlightEntry ? nextInQueueEntries[0] || null : null;
  const otherInProgressEntries = useMemo(
    () => inProgressEntries.slice(1, 11),
    [inProgressEntries]
  );
  const carouselQueueEntries = useMemo(
    () => (fallbackQueueEntry ? nextInQueueEntries.slice(1) : nextInQueueEntries),
    [nextInQueueEntries, fallbackQueueEntry]
  );

  const activeBanner = resolveActiveHomeBanner({
    hasBackupReminder: Boolean(backupReminder?.shouldRemind),
    hasCheckInReminder: checkInReminderEnabled,
    canShowInstall: true,
  });

  const handleOpenWork = (work, coverEl = null) => {
    if (!work) return;
    hapticTap();
    runSafeViewTransition(() => {
      onSelectItem?.(work, coverEl);
    });
  };

  const runProtectedAdvance = (work, actionType = null, { allowCompletion = true } = {}) => {
    if (!work?.id || !onQuickAdvanceWork) return;
    const now = Date.now();
    const lockedUntil = advanceLockRef.current.get(work.id) || 0;
    if (now < lockedUntil) return;

    const isCardOneTap = typeof actionType === 'string' && actionType.startsWith('card_');
    const workDomain = inferDomainFromWork(work);

    if (!isCardOneTap && workDomain === 'cinema') {
      const plan = computeHeroAdvancePlan(work);
      if (!plan) return;

      if (plan.kind === 'episode' && plan.requiresCompletionConfirm && allowCompletion === true) {
        setCompletionPrompt({ work, plan });
        return;
      }

      if (plan.kind === 'minutes' && plan.addMinutes <= 0) {
        showToast({
          message: 'Esta obra já atingiu a duração total conhecida.',
          type: 'info',
        });
        return;
      }
    }

    const prevSnapshot = captureWorkProgressSnapshot(work);
    advanceLockRef.current.set(work.id, now + 500);
    setAdvancingWorkId(work.id);
    hapticTap();
    onQuickAdvanceWork(work, { allowCompletion, actionType });

    if (typeof onUpdateItem === 'function' && prevSnapshot) {
      showToast({
        message: `Progresso atualizado em "${work.title}"`,
        type: 'success',
        duration: 4200,
        action: {
          label: 'Desfazer',
          onClick: () => {
            onUpdateItem(work.id, prevSnapshot);
          },
        },
      });
    }

    setTimeout(() => {
      setAdvancingWorkId((curr) => (curr === work.id ? null : curr));
    }, 400);
  };

  const confirmEpisodeAdvance = (markCompleted) => {
    if (!completionPrompt?.work) return;
    const { work } = completionPrompt;
    setCompletionPrompt(null);

    const prevSnapshot = captureWorkProgressSnapshot(work);
    const now = Date.now();
    advanceLockRef.current.set(work.id, now + 500);
    setAdvancingWorkId(work.id);
    if (markCompleted) hapticSuccess();
    else hapticTap();
    onQuickAdvanceWork?.(work, {
      allowCompletion: markCompleted,
      actionType: 'cinema_episode',
    });

    if (typeof onUpdateItem === 'function' && prevSnapshot) {
      showToast({
        message: markCompleted
          ? `"${work.title}" marcada como concluída`
          : `Episódio avançado em "${work.title}"`,
        type: 'success',
        duration: 4500,
        action: {
          label: 'Desfazer',
          onClick: () => {
            onUpdateItem(work.id, prevSnapshot);
          },
        },
      });
    }

    setTimeout(() => {
      setAdvancingWorkId((curr) => (curr === work.id ? null : curr));
    }, 400);
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Seletor compacto de mundos: apenas o ativo em pílula + os outros como ícones */}
      <DomainSwitcherBar
        compact
        includeAll
        activeDomain={homeFilterDomain}
        onSelectDomain={handleSelectHomeDomain}
        items={items}
        themeMode={themeMode}
      />

      {/* Máximo 1 banner por vez (prioridade: backup > check-in > instalar) */}
      {activeBanner === 'backup' && (
        <Suspense fallback={null}>
          <BackupReminderBanner
            daysWithoutBackup={backupReminder.daysWithoutBackup}
            onSaveBackupNow={onSaveBackupNow}
            onDismiss={onDismissBackupReminder}
          />
        </Suspense>
      )}
      {activeBanner === 'checkin' && (
        <Suspense fallback={null}>
          <CheckInReminderBanner
            items={items}
            dailyLogs={dailyLogs}
            onUpdateNow={() => onNavigateList?.({ status: 'playing' })}
          />
        </Suspense>
      )}
      {activeBanner === 'install' && <InstallAppBanner variant="home" />}

      {loading ? (
        <section aria-label="Carregando painel" aria-busy="true" className="space-y-3">
          <NativeSkeleton variant="card" count={2} />
        </section>
      ) : (
        <>
          {/* Destaque Editorial (acima da dobra) */}
          <HomeHeroSpotlight
            spotlightEntry={spotlightEntry}
            fallbackQueueEntry={fallbackQueueEntry}
            advancingWorkId={advancingWorkId}
            onOpenWork={handleOpenWork}
            onAdvanceWork={(work, actionType) =>
              runProtectedAdvance(work, actionType, { allowCompletion: true })
            }
            onStartQueueWork={(work) => {
              hapticSuccess();
              onStartPickedWork?.(work);
            }}
            onAddFirstWork={() => {
              hapticTap();
              onNavigateAdd?.(
                '',
                homeFilterDomain === 'all' ? activeDomain : homeFilterDomain
              );
            }}
            emptyCtaLabel={activeVocab.emptyCta || 'Adicionar obra'}
          />

          {/* Confirmação ao avançar +1 Ep alcançando/passando o total conhecido */}
          {completionPrompt?.work && (
            <div
              role="dialog"
              aria-modal="false"
              aria-label="Confirmar conclusão da série"
              className="space-y-2.5 rounded-[14px] border border-accent bg-card p-3.5 text-xs text-ink"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="font-semibold">
                    {completionPrompt.plan?.passesTotal
                      ? `Você já passou do total conhecido de episódios de "${completionPrompt.work.title}".`
                      : `Você chegou ao último episódio conhecido de "${completionPrompt.work.title}".`}
                  </p>
                  <p className="text-[11px] text-muted">
                    Deseja marcar esta obra como Concluída ou apenas avançar o episódio?
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCompletionPrompt(null)}
                  aria-label="Fechar confirmação"
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] border border-line bg-app text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => confirmEpisodeAdvance(true)}
                  className="inline-flex min-h-[44px] items-center rounded-[10px] bg-accent px-3.5 text-xs font-semibold text-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  Concluir obra
                </button>
                <button
                  type="button"
                  onClick={() => confirmEpisodeAdvance(false)}
                  className="inline-flex min-h-[44px] items-center rounded-[10px] border border-line bg-app px-3.5 text-xs font-medium text-ink hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  Só avançar (+1 Ep)
                </button>
              </div>
            </div>
          )}

          {/* Carrosséis abaixo da dobra (lazy) */}
          <Suspense fallback={null}>
            {otherInProgressEntries.length > 0 && (
              <HomeCoverCarousel
                title="Outras em andamento"
                entries={otherInProgressEntries}
                testId="home-other-in-progress-carousel"
                showProgress
                seeAllLabel="Ver todos"
                seeAllTestId="home-see-all-active-btn"
                onSeeAll={
                  onNavigateList
                    ? () => {
                        hapticTap();
                        onNavigateList({
                          status: 'playing',
                          domain: homeFilterDomain,
                        });
                      }
                    : null
                }
                onSelectWork={handleOpenWork}
              />
            )}

            {carouselQueueEntries.length > 0 && (
              <HomeCoverCarousel
                title="Próximos da fila"
                entries={carouselQueueEntries}
                testId="home-next-in-queue-carousel"
                showProgress={false}
                seeAllLabel="Ver fila"
                onSeeAll={
                  onNavigateList
                    ? () => {
                        hapticTap();
                        onNavigateList({
                          status: 'wishlist',
                          domain: homeFilterDomain,
                        });
                      }
                    : null
                }
                onSelectWork={handleOpenWork}
              />
            )}

            {/* Ritmo semanal discreto em uma linha no final */}
            <HomeWeeklyRhythmCard
              items={items}
              readingSessions={readingSessions}
              dailyLogs={dailyLogs}
              domainFilter={homeFilterDomain}
              compactLine
            />
          </Suspense>
        </>
      )}

      <footer className="pt-1 text-center">
        <button
          type="button"
          onClick={() => setReleaseModalOpen(true)}
          className="inline-flex min-h-[44px] items-center justify-center px-3 text-[11px] tabular-nums underline-offset-2 hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          {domainConfig.appName} · {OMNIPRISM_VERSION_LABEL}
        </button>
      </footer>

      <Suspense fallback={null}>
        {releaseModalOpen && (
          <ReleaseHistoryModal
            isOpen={releaseModalOpen}
            onClose={() => setReleaseModalOpen(false)}
          />
        )}
      </Suspense>
    </div>
  );
}
