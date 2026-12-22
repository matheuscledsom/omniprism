import { Suspense, lazy } from 'react';
import {
  listRegisteredWorkSections,
  registerWorkSection,
} from '../../../lib/workSections.js';
import { NativeSkeleton } from '../../native/NativeSkeleton';
import {
  MOVIE_RUNTIME_SECTION_ID,
  MovieRuntimeSessionSection,
  registerDefaultWorkSections as registerMovieRuntimeSection,
} from '../../workSections/MovieRuntimeSessionSection';
import {
  FUTURE_ECHOES_EXAMPLE_SECTION_ID,
  WORK_BOOK_EDITIONS_SECTION_ID,
  WORK_CINEMA_EPISODES_SECTION_ID,
  WORK_DETAILS_SECTION_ID,
  WORK_DIARY_SECTION_ID,
  WORK_FORMAT_OWNERSHIP_SECTION_ID,
  WORK_FRANCHISE_SECTION_ID,
  WORK_GAMES_PROGRESS_SECTION_ID,
  WORK_MUSIC_TRACKS_SECTION_ID,
  WORK_RATING_SECTION_ID,
  WORK_READING_PROGRESS_SECTION_ID,
  WORK_REEXPERIENCE_SECTION_ID,
  WORK_TRANSMEDIA_SECTION_ID,
} from './sectionIds.js';
import {
  buildFormatVersionBadges,
  buildOwnershipSummary,
  hasPhysicalOwnership,
} from '../../../lib/akashicFields.js';
import { registerFutureEchoesExampleSection } from './WorkDisabledExampleSection';

// Lazy-load por seção para encolher o chunk inicial de WorkDetailPage.jsx
const LazyWorkRatingSection = lazy(() =>
  import('./WorkRatingSection').then((m) => ({ default: m.WorkRatingSection }))
);
const LazyWorkDetailsSection = lazy(() =>
  import('./WorkDetailsAndAttributionSection').then((m) => ({
    default: m.WorkDetailsAndAttributionSection,
  }))
);
const LazyWorkFormatOwnershipSection = lazy(() =>
  import('./WorkFormatAndOwnershipSection').then((m) => ({
    default: m.WorkFormatAndOwnershipSection,
  }))
);
const LazyWorkReexperienceSection = lazy(() =>
  import('./WorkReexperienceSection').then((m) => ({
    default: m.WorkReexperienceSection,
  }))
);
const LazyWorkBookEditionsSection = lazy(() =>
  import('./WorkBookEditionsSection').then((m) => ({
    default: m.WorkBookEditionsSection,
  }))
);
const LazyWorkFranchiseSection = lazy(() =>
  import('./WorkFranchiseSection').then((m) => ({
    default: m.WorkFranchiseSection,
  }))
);
const LazyWorkTransmediaSection = lazy(() =>
  import('./WorkTransmediaSection').then((m) => ({
    default: m.WorkTransmediaSection,
  }))
);
const LazyWorkReadingProgressSection = lazy(() =>
  import('./WorkReadingProgressSection').then((m) => ({
    default: m.WorkReadingProgressSection,
  }))
);
const LazyWorkGamesProgressSection = lazy(() =>
  import('./WorkGamesProgressSection').then((m) => ({
    default: m.WorkGamesProgressSection,
  }))
);
const LazyWorkMusicTracksSection = lazy(() =>
  import('./WorkMusicTracksSection').then((m) => ({
    default: m.WorkMusicTracksSection,
  }))
);
const LazyWorkCinemaEpisodesSection = lazy(() =>
  import('./WorkCinemaEpisodesSection').then((m) => ({
    default: m.WorkCinemaEpisodesSection,
  }))
);
const LazyWorkDiarySection = lazy(() =>
  import('./WorkDiarySection').then((m) => ({
    default: m.WorkDiarySection,
  }))
);

function SectionFallback() {
  return <NativeSkeleton variant="card" count={1} />;
}

export const CORE_WORK_SECTION_IDS = Object.freeze([
  WORK_RATING_SECTION_ID,
  WORK_DETAILS_SECTION_ID,
  WORK_FORMAT_OWNERSHIP_SECTION_ID,
  WORK_BOOK_EDITIONS_SECTION_ID,
  WORK_REEXPERIENCE_SECTION_ID,
  WORK_TRANSMEDIA_SECTION_ID,
  WORK_FRANCHISE_SECTION_ID,
  WORK_READING_PROGRESS_SECTION_ID,
  WORK_GAMES_PROGRESS_SECTION_ID,
  WORK_MUSIC_TRACKS_SECTION_ID,
  WORK_CINEMA_EPISODES_SECTION_ID,
  MOVIE_RUNTIME_SECTION_ID,
  WORK_DIARY_SECTION_ID,
  FUTURE_ECHOES_EXAMPLE_SECTION_ID,
]);

export function ensureWorkDetailSectionsRegistered() {
  const existing = new Set(listRegisteredWorkSections().map((s) => s.id));

  if (!existing.has(WORK_RATING_SECTION_ID)) {
    registerWorkSection('*', {
      id: WORK_RATING_SECTION_ID,
      slot: 'overview',
      order: 20,
      visibleIf: (ctx) => Boolean(ctx?.item),
      render: (ctx) => (
        <Suspense key={WORK_RATING_SECTION_ID} fallback={<SectionFallback />}>
          <LazyWorkRatingSection
            item={ctx.item}
            workDomain={ctx.workDomain}
            domainMeta={ctx.domainMeta}
            workVocab={ctx.workVocab}
            workFormatLabel={ctx.workFormatLabel}
            uiDetail={ctx.uiDetail}
            ratingsLoading={ctx.ratingsLoading}
            ratingsMeta={ctx.ratingsMeta}
            onRetryExternalRatings={ctx.onRetryExternalRatings}
            onOpenApiSettings={ctx.onOpenApiSettings}
            onUpdateItem={ctx.onUpdateItem}
            onOpenRichReview={ctx.onOpenRichReview}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_DETAILS_SECTION_ID)) {
    registerWorkSection('*', {
      id: WORK_DETAILS_SECTION_ID,
      slot: 'overview',
      order: 30,
      visibleIf: (ctx) => Boolean(ctx?.item),
      render: (ctx) => (
        <Suspense key={WORK_DETAILS_SECTION_ID} fallback={<SectionFallback />}>
          <LazyWorkDetailsSection
            item={ctx.item}
            allItems={ctx.allItems}
            workDomain={ctx.workDomain}
            genres={ctx.genres}
            moods={ctx.moods}
            tags={ctx.tags}
            moreDetailsOpen={ctx.moreDetailsOpen}
            setMoreDetailsOpen={ctx.setMoreDetailsOpen}
            rawgLoading={ctx.rawgLoading}
            setRawgLoading={ctx.setRawgLoading}
            onOpenEditDrawer={ctx.onOpenEditDrawer}
            onOpenReexperienceSheet={ctx.onOpenReexperienceSheet}
            onSelectEntity={ctx.onSelectEntity}
            onUpdateItem={ctx.onUpdateItem}
            showToast={ctx.showToast}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_FORMAT_OWNERSHIP_SECTION_ID)) {
    registerWorkSection('*', {
      id: WORK_FORMAT_OWNERSHIP_SECTION_ID,
      slot: 'overview',
      order: 35,
      visibleIf: (ctx) =>
        Boolean(ctx?.item) &&
        (buildFormatVersionBadges(ctx.item, ctx.allItems).length > 0 ||
          hasPhysicalOwnership(ctx.item) ||
          buildOwnershipSummary(ctx.item).hasOwnership),
      render: (ctx) => (
        <Suspense key={WORK_FORMAT_OWNERSHIP_SECTION_ID} fallback={<SectionFallback />}>
          <LazyWorkFormatOwnershipSection
            item={ctx.item}
            allItems={ctx.allItems}
            onSelectItem={ctx.onSelectItem}
            onOpenEditDrawer={ctx.onOpenEditDrawer}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_BOOK_EDITIONS_SECTION_ID)) {
    registerWorkSection('reading', {
      id: WORK_BOOK_EDITIONS_SECTION_ID,
      slot: 'overview',
      order: 40,
      visibleIf: (ctx) =>
        ctx?.workDomain === 'reading' &&
        Boolean(ctx?.editionBaseWork || (ctx?.linkedBookEditions?.length || 0) > 0),
      render: (ctx) => (
        <Suspense
          key={WORK_BOOK_EDITIONS_SECTION_ID}
          fallback={<SectionFallback />}
        >
          <LazyWorkBookEditionsSection
            editionBaseWork={ctx.editionBaseWork}
            linkedBookEditions={ctx.linkedBookEditions}
            onSelectItem={ctx.onSelectItem}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_REEXPERIENCE_SECTION_ID)) {
    registerWorkSection('*', {
      id: WORK_REEXPERIENCE_SECTION_ID,
      slot: 'overview',
      order: 45,
      visibleIf: (ctx) => Boolean(ctx?.item),
      render: (ctx) => (
        <Suspense key={WORK_REEXPERIENCE_SECTION_ID} fallback={<SectionFallback />}>
          <LazyWorkReexperienceSection
            item={ctx.item}
            workDomain={ctx.workDomain}
            onOpenReexperienceSheet={ctx.onOpenReexperienceSheet}
            onUpdateItem={ctx.onUpdateItem}
            showToast={ctx.showToast}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_TRANSMEDIA_SECTION_ID)) {
    registerWorkSection('*', {
      id: WORK_TRANSMEDIA_SECTION_ID,
      slot: 'overview',
      order: 48,
      visibleIf: (ctx) => {
        const w = ctx?.item;
        if (!w) return false;
        return Boolean(
          w.universeId ||
            w.universeName ||
            w.progress_data?.universeId ||
            w.progress_data?.universeName ||
            w.franchiseName
        );
      },
      render: (ctx) => (
        <Suspense key={WORK_TRANSMEDIA_SECTION_ID} fallback={null}>
          <LazyWorkTransmediaSection
            item={ctx.item}
            allItems={ctx.allItems}
            onSelectItem={ctx.onSelectItem}
            onQuickCatalogItem={ctx.onQuickCatalogItem}
            onUpdateItem={ctx.onUpdateItem}
            onOpenEditDrawer={ctx.onOpenEditDrawer}
            showToast={ctx.showToast}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_FRANCHISE_SECTION_ID)) {
    registerWorkSection(['cinema', 'reading', 'games'], {
      id: WORK_FRANCHISE_SECTION_ID,
      slot: 'overview',
      order: 50,
      visibleIf: (ctx) =>
        ctx?.workDomain === 'cinema' ||
        ctx?.workDomain === 'reading' ||
        ctx?.workDomain === 'games',
      render: (ctx) => (
        <Suspense key={WORK_FRANCHISE_SECTION_ID} fallback={null}>
          <LazyWorkFranchiseSection
            item={ctx.item}
            allItems={ctx.allItems}
            franchise={ctx.franchise}
            tmdbKey={ctx.tmdbKey}
            onSelectItem={ctx.onSelectItem}
            onQuickCatalogItem={ctx.onQuickCatalogItem}
            onUpdateItem={ctx.onUpdateItem}
            showToast={ctx.showToast}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_READING_PROGRESS_SECTION_ID)) {
    registerWorkSection('reading', {
      id: WORK_READING_PROGRESS_SECTION_ID,
      slot: 'episodes',
      order: 10,
      visibleIf: (ctx) => ctx?.workDomain === 'reading',
      render: (ctx) => (
        <Suspense
          key={WORK_READING_PROGRESS_SECTION_ID}
          fallback={<SectionFallback />}
        >
          <LazyWorkReadingProgressSection
            item={ctx.item}
            workVocab={ctx.workVocab}
            runDomainQuickAction={ctx.runDomainQuickAction}
            handleStatusSelect={ctx.handleStatusSelect}
            setPendingPagesFillPrompt={ctx.setPendingPagesFillPrompt}
            onUpdateItem={ctx.onUpdateItem}
            onOpenEditDrawer={ctx.onOpenEditDrawer}
            showToast={ctx.showToast}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_GAMES_PROGRESS_SECTION_ID)) {
    registerWorkSection('games', {
      id: WORK_GAMES_PROGRESS_SECTION_ID,
      slot: 'episodes',
      order: 10,
      visibleIf: (ctx) => ctx?.workDomain === 'games',
      render: (ctx) => (
        <Suspense
          key={WORK_GAMES_PROGRESS_SECTION_ID}
          fallback={<SectionFallback />}
        >
          <LazyWorkGamesProgressSection
            item={ctx.item}
            runDomainQuickAction={ctx.runDomainQuickAction}
            achSourceTab={ctx.achSourceTab}
            setAchSourceTab={ctx.setAchSourceTab}
            achSyncLoading={ctx.achSyncLoading}
            achSyncFeedback={ctx.achSyncFeedback}
            setAchSyncFeedback={ctx.setAchSyncFeedback}
            steamIdDraft={ctx.steamIdDraft}
            steamAppIdDraft={ctx.steamAppIdDraft}
            raUsernameDraft={ctx.raUsernameDraft}
            raGameIdDraft={ctx.raGameIdDraft}
            openAchievementsSheet={ctx.openAchievementsSheet}
            handleSyncSteamAchievements={ctx.handleSyncSteamAchievements}
            handleSyncRetroAchievements={ctx.handleSyncRetroAchievements}
            onUpdateItem={ctx.onUpdateItem}
            onOpenEditDrawer={ctx.onOpenEditDrawer}
            showToast={ctx.showToast}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_MUSIC_TRACKS_SECTION_ID)) {
    registerWorkSection('music', {
      id: WORK_MUSIC_TRACKS_SECTION_ID,
      slot: 'episodes',
      order: 10,
      visibleIf: (ctx) => ctx?.workDomain === 'music',
      render: (ctx) => (
        <Suspense
          key={WORK_MUSIC_TRACKS_SECTION_ID}
          fallback={<SectionFallback />}
        >
          <LazyWorkMusicTracksSection
            item={ctx.item}
            albumTrackRatings={ctx.albumTrackRatings}
            activeTrackRatingKey={ctx.activeTrackRatingKey}
            setActiveTrackRatingKey={ctx.setActiveTrackRatingKey}
            subgenresLoading={ctx.subgenresLoading}
            setSubgenresLoading={ctx.setSubgenresLoading}
            runDomainQuickAction={ctx.runDomainQuickAction}
            handleTrackRatingSelect={ctx.handleTrackRatingSelect}
            onUpdateItem={ctx.onUpdateItem}
            showToast={ctx.showToast}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(WORK_CINEMA_EPISODES_SECTION_ID)) {
    registerWorkSection('cinema', {
      id: WORK_CINEMA_EPISODES_SECTION_ID,
      slot: 'episodes',
      order: 10,
      visibleIf: (ctx) => ctx?.workDomain === 'cinema' && Boolean(ctx?.isEpisodic),
      render: (ctx) => (
        <Suspense
          key={WORK_CINEMA_EPISODES_SECTION_ID}
          fallback={<SectionFallback />}
        >
          <LazyWorkCinemaEpisodesSection
            item={ctx.item}
            curSeason={ctx.curSeason}
            curEp={ctx.curEp}
            tmdbKey={ctx.tmdbKey}
            omdbKey={ctx.omdbKey}
            onUpdateItem={ctx.onUpdateItem}
            showToast={ctx.showToast}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(MOVIE_RUNTIME_SECTION_ID)) {
    registerMovieRuntimeSection();
  }

  if (!existing.has(WORK_DIARY_SECTION_ID)) {
    registerWorkSection('*', {
      id: WORK_DIARY_SECTION_ID,
      slot: 'diary',
      order: 10,
      visibleIf: (ctx) => Boolean(ctx?.item),
      render: (ctx) => (
        <Suspense key={WORK_DIARY_SECTION_ID} fallback={<SectionFallback />}>
          <LazyWorkDiarySection
            item={ctx.item}
            onUpdateItem={ctx.onUpdateItem}
            onOpenJournal={ctx.onOpenJournal}
            onOpenShareReview={ctx.onOpenShareReview}
            onOpenRichReview={ctx.onOpenRichReview}
          />
        </Suspense>
      ),
    });
  }

  if (!existing.has(FUTURE_ECHOES_EXAMPLE_SECTION_ID)) {
    registerFutureEchoesExampleSection();
  }
}

export function renderFallbackWorkSections(slot, ctx) {
  if (!ctx?.item) return null;

  if (slot === 'overview') {
    return (
      <>
        <Suspense fallback={<SectionFallback />}>
          <LazyWorkRatingSection
            item={ctx.item}
            workDomain={ctx.workDomain}
            domainMeta={ctx.domainMeta}
            workVocab={ctx.workVocab}
            workFormatLabel={ctx.workFormatLabel}
            uiDetail={ctx.uiDetail}
            ratingsLoading={ctx.ratingsLoading}
            ratingsMeta={ctx.ratingsMeta}
            onRetryExternalRatings={ctx.onRetryExternalRatings}
            onOpenApiSettings={ctx.onOpenApiSettings}
            onUpdateItem={ctx.onUpdateItem}
            onOpenRichReview={ctx.onOpenRichReview}
          />
        </Suspense>
        <Suspense fallback={<SectionFallback />}>
          <LazyWorkDetailsSection
            item={ctx.item}
            allItems={ctx.allItems}
            workDomain={ctx.workDomain}
            genres={ctx.genres}
            moods={ctx.moods}
            tags={ctx.tags}
            moreDetailsOpen={ctx.moreDetailsOpen}
            setMoreDetailsOpen={ctx.setMoreDetailsOpen}
            rawgLoading={ctx.rawgLoading}
            setRawgLoading={ctx.setRawgLoading}
            onOpenEditDrawer={ctx.onOpenEditDrawer}
            onOpenReexperienceSheet={ctx.onOpenReexperienceSheet}
            onSelectEntity={ctx.onSelectEntity}
            onUpdateItem={ctx.onUpdateItem}
            showToast={ctx.showToast}
          />
        </Suspense>
        {(buildFormatVersionBadges(ctx.item, ctx.allItems).length > 0 ||
          hasPhysicalOwnership(ctx.item) ||
          buildOwnershipSummary(ctx.item).hasOwnership) && (
          <Suspense fallback={<SectionFallback />}>
            <LazyWorkFormatOwnershipSection
              item={ctx.item}
              allItems={ctx.allItems}
              onSelectItem={ctx.onSelectItem}
              onOpenEditDrawer={ctx.onOpenEditDrawer}
            />
          </Suspense>
        )}
        {ctx.workDomain === 'reading' &&
          (ctx.editionBaseWork || (ctx.linkedBookEditions?.length || 0) > 0) && (
            <Suspense fallback={<SectionFallback />}>
              <LazyWorkBookEditionsSection
                editionBaseWork={ctx.editionBaseWork}
                linkedBookEditions={ctx.linkedBookEditions}
                onSelectItem={ctx.onSelectItem}
              />
            </Suspense>
          )}
        <Suspense fallback={<SectionFallback />}>
          <LazyWorkReexperienceSection
            item={ctx.item}
            workDomain={ctx.workDomain}
            onOpenReexperienceSheet={ctx.onOpenReexperienceSheet}
            onUpdateItem={ctx.onUpdateItem}
            showToast={ctx.showToast}
          />
        </Suspense>
        {(ctx.workDomain === 'cinema' ||
          ctx.workDomain === 'reading' ||
          ctx.workDomain === 'games') && (
          <Suspense fallback={null}>
            <LazyWorkFranchiseSection
              item={ctx.item}
              allItems={ctx.allItems}
              franchise={ctx.franchise}
              tmdbKey={ctx.tmdbKey}
              onSelectItem={ctx.onSelectItem}
              onQuickCatalogItem={ctx.onQuickCatalogItem}
              onUpdateItem={ctx.onUpdateItem}
              showToast={ctx.showToast}
            />
          </Suspense>
        )}
      </>
    );
  }

  if (slot === 'episodes') {
    if (ctx.workDomain === 'reading') {
      return (
        <Suspense fallback={<SectionFallback />}>
          <LazyWorkReadingProgressSection
            item={ctx.item}
            workVocab={ctx.workVocab}
            runDomainQuickAction={ctx.runDomainQuickAction}
            handleStatusSelect={ctx.handleStatusSelect}
            setPendingPagesFillPrompt={ctx.setPendingPagesFillPrompt}
            onUpdateItem={ctx.onUpdateItem}
            onOpenEditDrawer={ctx.onOpenEditDrawer}
            showToast={ctx.showToast}
          />
        </Suspense>
      );
    }
    if (ctx.workDomain === 'games') {
      return (
        <Suspense fallback={<SectionFallback />}>
          <LazyWorkGamesProgressSection
            item={ctx.item}
            runDomainQuickAction={ctx.runDomainQuickAction}
            achSourceTab={ctx.achSourceTab}
            setAchSourceTab={ctx.setAchSourceTab}
            achSyncLoading={ctx.achSyncLoading}
            achSyncFeedback={ctx.achSyncFeedback}
            setAchSyncFeedback={ctx.setAchSyncFeedback}
            steamIdDraft={ctx.steamIdDraft}
            steamAppIdDraft={ctx.steamAppIdDraft}
            raUsernameDraft={ctx.raUsernameDraft}
            raGameIdDraft={ctx.raGameIdDraft}
            openAchievementsSheet={ctx.openAchievementsSheet}
            handleSyncSteamAchievements={ctx.handleSyncSteamAchievements}
            handleSyncRetroAchievements={ctx.handleSyncRetroAchievements}
            onUpdateItem={ctx.onUpdateItem}
            onOpenEditDrawer={ctx.onOpenEditDrawer}
            showToast={ctx.showToast}
          />
        </Suspense>
      );
    }
    if (ctx.workDomain === 'music') {
      return (
        <Suspense fallback={<SectionFallback />}>
          <LazyWorkMusicTracksSection
            item={ctx.item}
            albumTrackRatings={ctx.albumTrackRatings}
            activeTrackRatingKey={ctx.activeTrackRatingKey}
            setActiveTrackRatingKey={ctx.setActiveTrackRatingKey}
            subgenresLoading={ctx.subgenresLoading}
            setSubgenresLoading={ctx.setSubgenresLoading}
            runDomainQuickAction={ctx.runDomainQuickAction}
            handleTrackRatingSelect={ctx.handleTrackRatingSelect}
            onUpdateItem={ctx.onUpdateItem}
            showToast={ctx.showToast}
          />
        </Suspense>
      );
    }
    if (ctx.isEpisodic) {
      return (
        <Suspense fallback={<SectionFallback />}>
          <LazyWorkCinemaEpisodesSection
            item={ctx.item}
            curSeason={ctx.curSeason}
            curEp={ctx.curEp}
            tmdbKey={ctx.tmdbKey}
            omdbKey={ctx.omdbKey}
            onUpdateItem={ctx.onUpdateItem}
            showToast={ctx.showToast}
          />
        </Suspense>
      );
    }
    return (
      <MovieRuntimeSessionSection
        item={ctx.item}
        onUpdateItem={ctx.onUpdateItem}
        onMarkCompleted={ctx.onMarkCompleted}
      />
    );
  }

  if (slot === 'diary') {
    return (
      <Suspense fallback={<SectionFallback />}>
        <LazyWorkDiarySection
          item={ctx.item}
          onUpdateItem={ctx.onUpdateItem}
          onOpenJournal={ctx.onOpenJournal}
          onOpenShareReview={ctx.onOpenShareReview}
          onOpenRichReview={ctx.onOpenRichReview}
        />
      </Suspense>
    );
  }

  return null;
}

// Auto-registra todas as secoes padrao ao carregar o modulo
ensureWorkDetailSectionsRegistered();
