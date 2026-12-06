import { inferDomainFromWork } from '../config/domainConfig.js';
import { isEpisodicWork } from '../utils/backlogHelpers.js';

const IN_PROGRESS_STATUSES = new Set(['playing', 'in-progress', 'rewatching']);

export function isWorkInProgressForQuickTap(work) {
  if (!work || typeof work !== 'object') return false;
  return IN_PROGRESS_STATUSES.has(String(work.status || '').toLowerCase());
}

export function getOneTapCardQuickAction(work) {
  if (!isWorkInProgressForQuickTap(work)) return null;
  const domain = inferDomainFromWork(work);

  if (domain === 'reading') {
    const totalPages = Number(work.totalPages) || 0;
    if (totalPages > 0) {
      return {
        actionType: 'card_reading_pages_15',
        label: '+15 págs',
        ariaLabel: `Avançar 15 páginas em ${work.title || 'obra'}`,
      };
    }
    return {
      actionType: 'card_reading_pct_5',
      label: '+5%',
      ariaLabel: `Avançar 5% em ${work.title || 'obra'}`,
    };
  }

  if (domain === 'games') {
    return {
      actionType: 'card_games_30m',
      label: '+30 min',
      ariaLabel: `Registrar 30 minutos em ${work.title || 'jogo'}`,
    };
  }

  if (domain === 'music') {
    return {
      actionType: 'card_music_listen',
      label: '+1x',
      ariaLabel: `Registrar 1 audição em ${work.title || 'álbum'}`,
    };
  }

  if (isEpisodicWork(work)) {
    return {
      actionType: 'card_cinema_ep',
      label: '+1 ep',
      ariaLabel: `Avançar 1 episódio em ${work.title || 'série'}`,
    };
  }

  return {
    actionType: 'card_cinema_min',
    label: '+15 min',
    ariaLabel: `Avançar 15 minutos em ${work.title || 'filme'}`,
  };
}
