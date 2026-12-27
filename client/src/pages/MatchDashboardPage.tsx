import { AlertCircle, RefreshCw, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { formatOfflineTimestamp } from '../utils/offlineScorecard';
import { AskMatchPanel } from '../components/dashboard/AskMatchPanel';
import { BattingCard } from '../components/dashboard/BattingCard';
import { BowlingCard } from '../components/dashboard/BowlingCard';
import { CurrentOver } from '../components/dashboard/CurrentOver';
import { DeliveryFeed } from '../components/dashboard/DeliveryFeed';
import { FanChatPanel } from '../components/dashboard/FanChatPanel';
import { InningsSummaryCard } from '../components/dashboard/InningsSummaryCard';
import { LeaderboardTab } from '../components/dashboard/LeaderboardTab';
import { LiveScoreboard } from '../components/dashboard/LiveScoreboard';
import { MatchInfo } from '../components/dashboard/MatchInfo';
import { MatchStats } from '../components/dashboard/MatchStats';
import { MatchTabs, type MatchTabId } from '../components/dashboard/MatchTabs';
import { Scorecard } from '../components/dashboard/Scorecard';
import { WicketAlertButton } from '../components/dashboard/WicketAlertButton';
import { useMatchDashboard } from '../hooks/useMatchDashboard';

export function MatchDashboardPage() {
  const { id } = useParams<{ id?: string }>();
  const matchId = id?.trim() || 'demo';
  const [activeTab, setActiveTab] = useState<MatchTabId>('live');

  const {
    connectionStatus,
    snapshot,
    scorecard,
    allCycleBalls,
    visibleBalls,
    hasEarlierBalls,
    loadEarlierBalls,
    lastRecoveryBatchCount,
    errorMessage,
    isLoading,
    retry,
    scoreBumpKey,
    latestBallSeq,
    lastSequence,
    commentaryBySeq,
    latestLeaderboard,
    latestChatMessage,
    inningsSummaries,
    isOffline,
    isShowingOfflineSnapshot,
    offlineSavedAt,
  } = useMatchDashboard(matchId);

  if (isLoading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading live match">
        <div className="h-56 animate-pulse rounded-2xl border border-border-subtle bg-navy-900" />
        <div className="h-24 animate-pulse rounded-2xl border border-border-subtle bg-navy-900" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="h-64 animate-pulse rounded-2xl border border-border-subtle bg-navy-900 lg:col-span-5" />
          <div className="h-64 animate-pulse rounded-2xl border border-border-subtle bg-navy-900 lg:col-span-7" />
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <section
        role="alert"
        className="mx-auto w-full max-w-lg rounded-2xl border border-border-subtle bg-navy-900 p-8 text-center"
      >
        {isOffline ? (
          <WifiOff className="mx-auto h-8 w-8 text-amber-400" aria-hidden="true" />
        ) : (
          <AlertCircle className="mx-auto h-8 w-8 text-rose-400" aria-hidden="true" />
        )}
        <h1 className="mt-3 text-xl font-semibold text-white">
          {isOffline ? 'No Offline Scorecard Saved' : 'Match Unavailable'}
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          {isOffline
            ? 'You are currently offline and no previous scorecard snapshot is saved on this device. Reconnect to load live scores and save a snapshot for offline viewing.'
            : (errorMessage ?? 'Unable to load the requested match right now.')}
        </p>
        <button
          type="button"
          onClick={retry}
          className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </button>
      </section>
    );
  }

  const activeBatters = (snapshot.batters ?? []).filter(
    (b) => b.isOnStrike || b.isNonStriker,
  );
  const currentBowlerList = snapshot.currentBowler
    ? [snapshot.currentBowler]
    : (snapshot.bowlers ?? []).filter((b) => b.isCurrent).slice(0, 1);

  return (
    <div className="space-y-4 sm:space-y-5">
      {isShowingOfflineSnapshot ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100 sm:text-sm"
        >
          <div className="flex items-center gap-2.5">
            <WifiOff className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span>
              <strong className="font-semibold text-amber-200">Offline snapshot</strong>
              {' — showing the last saved scorecard'}
              {offlineSavedAt ? ` (updated ${formatOfflineTimestamp(offlineSavedAt)})` : ''}.
              Live updates resume automatically when you reconnect.
            </span>
          </div>
          <button
            type="button"
            onClick={retry}
            className="shrink-0 cursor-pointer rounded-md border border-amber-400/40 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
          >
            Retry
          </button>
        </div>
      ) : null}

      {errorMessage && connectionStatus !== 'LIVE' && !isShowingOfflineSnapshot ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100 sm:text-sm"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={retry}
            className="shrink-0 cursor-pointer rounded-md border border-amber-400/40 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
          >
            Retry
          </button>
        </div>
      ) : null}

      <LiveScoreboard
        snapshot={snapshot}
        connectionStatus={connectionStatus}
        scoreBumpKey={scoreBumpKey}
        recoveryBatchCount={lastRecoveryBatchCount}
      />

      <CurrentOver
        balls={visibleBalls}
        currentLegalBalls={snapshot.legalBalls}
        currentInnings={snapshot.inningsNumber}
        currentCycle={snapshot.cycleNumber}
        isOffline={isOffline || isShowingOfflineSnapshot}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <WicketAlertButton matchId={matchId} />
      </div>

      <MatchTabs activeTab={activeTab} onChange={setActiveTab} />

      {(() => {
        const featuredSummary =
          inningsSummaries.find(
            (s) => s.cycleNumber === snapshot.cycleNumber && s.inningsNumber === 1,
          ) ?? inningsSummaries[0];
        if (!featuredSummary || activeTab !== 'live') return null;
        return (
          <InningsSummaryCard
            summary={featuredSummary}
            isPreviousCycle={featuredSummary.cycleNumber !== snapshot.cycleNumber}
            defaultExpanded={snapshot.inningsNumber === 2 && featuredSummary.cycleNumber === snapshot.cycleNumber}
          />
        );
      })()}

      {activeTab === 'live' ? (
        <div
          id="panel-live"
          role="tabpanel"
          aria-labelledby="tab-live"
          className="grid scroll-mt-28 grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start"
        >
          <div className="space-y-4 lg:col-span-5">
            <BattingCard
              title={snapshot.status === 'COMPLETED' ? 'Last Batters' : 'At the Crease'}
              batters={activeBatters}
              isInningsLive={snapshot.status !== 'COMPLETED'}
            />
            <BowlingCard
              title={snapshot.status === 'COMPLETED' ? 'Last Bowler' : 'Current Bowler'}
              bowlers={currentBowlerList}
              isInningsLive={snapshot.status !== 'COMPLETED'}
            />
            <AskMatchPanel
              matchId={matchId}
              currentCycle={snapshot.cycleNumber}
              currentSequence={lastSequence}
              isOffline={isOffline || isShowingOfflineSnapshot}
            />
            <FanChatPanel
              matchId={matchId}
              liveChatMessage={latestChatMessage}
              isLiveConnected={connectionStatus === 'LIVE'}
            />
          </div>

          <div className="lg:col-span-7">
            <DeliveryFeed
              balls={visibleBalls}
              allBalls={allCycleBalls}
              commentaryBySeq={commentaryBySeq}
              latestBallSeq={latestBallSeq}
              hasEarlierBalls={hasEarlierBalls}
              onLoadEarlier={loadEarlierBalls}
            />
          </div>
        </div>
      ) : null}

      {activeTab === 'scorecard' ? (
        <div id="panel-scorecard" role="tabpanel" aria-labelledby="tab-scorecard" className="scroll-mt-28">
          <Scorecard scorecard={scorecard} inningsSummaries={inningsSummaries} />
        </div>
      ) : null}

      {activeTab === 'stats' ? (
        <div id="panel-stats" role="tabpanel" aria-labelledby="tab-stats" className="scroll-mt-28">
          <MatchStats scorecard={scorecard} />
        </div>
      ) : null}

      {activeTab === 'leaderboard' ? (
        <div id="panel-leaderboard" role="tabpanel" aria-labelledby="tab-leaderboard" className="scroll-mt-28">
          <LeaderboardTab
            matchId={matchId}
            cycleNumber={snapshot.cycleNumber}
            liveLeaderboard={latestLeaderboard}
            isLiveConnected={connectionStatus === 'LIVE'}
          />
        </div>
      ) : null}

      {activeTab === 'info' ? (
        <div id="panel-info" role="tabpanel" aria-labelledby="tab-info" className="scroll-mt-28">
          <MatchInfo scorecard={scorecard} />
        </div>
      ) : null}
    </div>
  );
}
