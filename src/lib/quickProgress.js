import { inferDomainFromWork } from '../config/domainConfig.js';
import {
  advanceEpisodeProgress,
  advanceMovieSeconds,
  getTodayLocalISO,
  isEpisodicWork,
} from '../utils/backlogHelpers.js';
import {
  getOneTapCardQuickAction,
  isWorkInProgressForQuickTap,
} from './quickProgressMeta.js';

export { getOneTapCardQuickAction, isWorkInProgressForQuickTap };

/**
 * Calcula o patch de progresso de 1 toque nos cartoes (Home "Em andamento" + Estante),
 * com snapshot completo para Desfazer e conclusao automatica ao atingir 100%.
 */
export function computeOneTapCardProgressPatch(
  work,
  { allowCompletion = true, todayIso = null, nowIso = null } = {}
) {
  if (!work || typeof work !== 'object') return null;
  const domain = inferDomainFromWork(work);
  const today = todayIso || getTodayLocalISO();
  const stamp = nowIso || new Date().toISOString();

  const undoSnapshot = {
    status: work.status,
    startDate: work.startDate || null,
    completedDate: work.completedDate || null,
    firstCompletedAt: work.firstCompletedAt || null,
    progress: work.progress ?? 0,
    pagesRead: Number(work.pagesRead) || 0,
    chaptersRead: Number(work.chaptersRead) || 0,
    hoursPlayed: Number(work.hoursPlayed) || 0,
    listenCount: Number(work.listenCount) || 0,
    currentSeason: work.currentSeason ?? 1,
    currentEpisode: work.currentEpisode ?? 0,
    watchedEpisodes: work.watchedEpisodes || {},
    currentSeconds: work.currentSeconds ?? 0,
    totalSeconds: work.totalSeconds ?? null,
    updatedAt: work.updatedAt || work.createdAt || null,
  };

  if (domain === 'reading') {
    const total = Number(work.totalPages) || 0;
    if (total > 0) {
      const prevPages = Math.max(0, Number(work.pagesRead) || 0);
      const nextPages = Math.min(total, prevPages + 15);
      const nextPct = Math.min(100, Math.round((nextPages / total) * 100));
      const done = allowCompletion && nextPages >= total;
      const patch = {
        pagesRead: nextPages,
        progress: done ? 100 : nextPct,
        status: done ? 'completed' : work.status === 'queued' ? 'playing' : work.status,
        startDate: work.startDate || today,
        ...(done
          ? {
              completedDate: work.completedDate || today,
              firstCompletedAt: work.firstCompletedAt || today,
            }
          : {}),
        updatedAt: stamp,
      };
      return {
        patch,
        undoSnapshot,
        completed: done,
        nextPct: done ? 100 : nextPct,
        label: '+15 págs',
        sound: done ? 'complete' : 'page',
        toastMessage: done
          ? `${work.title}: concluído (${nextPages}/${total} págs)`
          : `${work.title}: +15 págs (${nextPages}/${total})`,
      };
    }

    const prevPct = Math.max(0, Math.min(100, Number(work.progress) || 0));
    const nextPct = Math.min(100, prevPct + 5);
    const done = allowCompletion && nextPct >= 100;
    const patch = {
      progress: nextPct,
      status: done ? 'completed' : work.status === 'queued' ? 'playing' : work.status,
      startDate: work.startDate || today,
      ...(done
        ? {
            completedDate: work.completedDate || today,
            firstCompletedAt: work.firstCompletedAt || today,
          }
        : {}),
      updatedAt: stamp,
    };
    return {
      patch,
      undoSnapshot,
      completed: done,
      nextPct,
      label: '+5%',
      sound: done ? 'complete' : 'page',
      toastMessage: done
        ? `${work.title}: leitura concluída (100%)`
        : `${work.title}: +5% (${nextPct}%)`,
    };
  }

  if (domain === 'games') {
    const prevHours = Math.max(0, Number(work.hoursPlayed) || 0);
    const nextHours = Number((prevHours + 0.5).toFixed(1));
    const totalHours = Number(work.totalHours) || 0;
    const computedPct =
      totalHours > 0 ? Math.min(100, Math.round((nextHours / totalHours) * 100)) : null;
    const done = Boolean(allowCompletion && totalHours > 0 && nextHours >= totalHours);
    const patch = {
      hoursPlayed: nextHours,
      ...(computedPct !== null ? { progress: done ? 100 : computedPct } : {}),
      status: done ? 'completed' : work.status === 'queued' ? 'playing' : work.status,
      startDate: work.startDate || today,
      ...(done
        ? {
            completedDate: work.completedDate || today,
            firstCompletedAt: work.firstCompletedAt || today,
          }
        : {}),
      updatedAt: stamp,
    };
    return {
      patch,
      undoSnapshot,
      completed: done,
      nextPct: computedPct,
      label: '+30 min',
      sound: done ? 'complete' : 'page',
      toastMessage: done
        ? `${work.title}: concluído (${nextHours}h)`
        : `${work.title}: +30 min (${nextHours}h)`,
    };
  }

  if (domain === 'music') {
    const nextListens = Math.max(0, Number(work.listenCount) || 0) + 1;
    const patch = {
      listenCount: nextListens,
      status: work.status === 'queued' ? 'playing' : work.status,
      startDate: work.startDate || today,
      updatedAt: stamp,
    };
    return {
      patch,
      undoSnapshot,
      completed: false,
      nextPct: null,
      label: '+1x',
      sound: 'page',
      toastMessage: `${work.title}: +1 audição (${nextListens}x)`,
    };
  }

  // Cinema (Series/Anime episodicos vs Filmes)
  if (isEpisodicWork(work)) {
    const next = advanceEpisodeProgress(work, { addEpisodes: 1 });
    const totalEpisodes = Number(work.totalEpisodes) || 0;
    const done = Boolean(
      allowCompletion &&
        ((totalEpisodes > 0 && next.progress >= 100) ||
          (totalEpisodes > 0 && Number(next.currentEpisode) >= totalEpisodes && Number(work.totalSeasons || 1) <= 1))
    );
    const patch = {
      currentSeason: next.currentSeason,
      currentEpisode: next.currentEpisode,
      watchedEpisodes: next.watchedEpisodes,
      progress: done ? 100 : next.progress,
      status: done ? 'completed' : work.status === 'queued' ? 'playing' : work.status,
      startDate: work.startDate || today,
      ...(done
        ? {
            completedDate: work.completedDate || today,
            firstCompletedAt: work.firstCompletedAt || today,
          }
        : {}),
      updatedAt: stamp,
    };
    return {
      patch,
      undoSnapshot,
      completed: done,
      nextPct: done ? 100 : next.progress,
      label: '+1 ep',
      sound: done ? 'complete' : 'page',
      toastMessage: done
        ? `${work.title}: concluído (T${next.currentSeason} · E${next.currentEpisode})`
        : `${work.title}: +1 ep (T${next.currentSeason} · E${next.currentEpisode})`,
    };
  }

  const nextMovie = advanceMovieSeconds(work, 15);
  const done = Boolean(
    allowCompletion &&
      nextMovie.totalSeconds &&
      nextMovie.currentSeconds >= nextMovie.totalSeconds
  );
  const patch = {
    currentSeconds: nextMovie.currentSeconds,
    ...(nextMovie.totalSeconds ? { totalSeconds: nextMovie.totalSeconds } : {}),
    progress: done ? 100 : nextMovie.progress,
    status: done ? 'completed' : work.status === 'queued' ? 'playing' : work.status,
    startDate: work.startDate || today,
    ...(done
      ? {
          completedDate: work.completedDate || today,
          firstCompletedAt: work.firstCompletedAt || today,
        }
      : {}),
    updatedAt: stamp,
  };
  return {
    patch,
    undoSnapshot,
    completed: done,
    nextPct: done ? 100 : nextMovie.progress,
    label: '+15 min',
    sound: done ? 'complete' : 'page',
    toastMessage: done
      ? `${work.title}: concluído (100%)`
      : `${work.title}: +15 min registrados`,
  };
}
