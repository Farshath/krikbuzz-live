import { ArrowUp, ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BallEvent, CommentaryItem } from '../../types/match';
import { DeliveryItem } from './DeliveryItem';

interface DeliveryFeedProps {
  balls: BallEvent[];
  allBalls?: BallEvent[];
  commentaryBySeq?: Record<number, CommentaryItem>;
  latestBallSeq: number | null;
  hasEarlierBalls: boolean;
  onLoadEarlier: () => void;
}

interface OverGroup {
  key: string;
  cycleNumber: number;
  innings: number;
  overNumber: number;
  balls: BallEvent[];
  overRuns: number;
}

export function DeliveryFeed({
  balls,
  allBalls,
  commentaryBySeq,
  latestBallSeq,
  hasEarlierBalls,
  onLoadEarlier,
}: DeliveryFeedProps) {
  const feedTopRef = useRef<HTMLDivElement | null>(null);
  const [userScrolledAway, setUserScrolledAway] = useState(false);
  const [pendingNewCount, setPendingNewCount] = useState(0);
  const prevTopSeqRef = useRef<number | null>(null);

  useEffect(() => {
    const handleScroll = () => {
      const el = feedTopRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const away = rect.top < -120;
      setUserScrolledAway(away);
      if (!away) {
        setPendingNewCount(0);
      }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    const topSeq = balls[0]?.seq ?? null;
    if (topSeq !== null && prevTopSeqRef.current !== null && topSeq > prevTopSeqRef.current) {
      if (userScrolledAway) {
        setPendingNewCount((count) => count + 1);
      }
    }
    prevTopSeqRef.current = topSeq;
  }, [balls, userScrolledAway]);

  const groups = useMemo<OverGroup[]>(() => {
    // Compute authoritative over totals from the FULL active-cycle ball list so
    // paginated overs never show partial run sums when earlier balls are hidden.
    const fullRunsByKey = new Map<string, number>();
    for (const ball of allBalls ?? balls) {
      const key = `${ball.cycleNumber}:${ball.innings}:${ball.over}`;
      fullRunsByKey.set(key, (fullRunsByKey.get(key) ?? 0) + ball.totalRuns);
    }

    const map = new Map<string, OverGroup>();
    const ordered: OverGroup[] = [];

    for (const ball of balls) {
      const key = `${ball.cycleNumber}:${ball.innings}:${ball.over}`;
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          cycleNumber: ball.cycleNumber,
          innings: ball.innings,
          overNumber: ball.over,
          balls: [],
          overRuns: fullRunsByKey.get(key) ?? 0,
        };
        map.set(key, group);
        ordered.push(group);
      }
      group.balls.push(ball);
    }

    return ordered;
  }, [balls, allBalls]);

  function scrollToLatest(): void {
    feedTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setPendingNewCount(0);
  }

  return (
    <section
      aria-label="Ball-by-ball updates"
      className="overflow-hidden rounded-2xl border border-border-subtle bg-navy-900"
    >
      <div
        ref={feedTopRef}
        className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle/80 px-4 py-3 sm:px-5"
      >
        <h2 className="text-sm font-semibold text-white">Ball-by-Ball</h2>
        {pendingNewCount > 0 ? (
          <button
            type="button"
            onClick={scrollToLatest}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25"
          >
            <ArrowUp className="h-3 w-3" aria-hidden="true" />
            {pendingNewCount} new {pendingNewCount === 1 ? 'delivery' : 'deliveries'}
          </button>
        ) : (
          <span className="text-xs text-slate-400">Newest first</span>
        )}
      </div>

      {groups.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-slate-400 sm:px-5">
          No deliveries yet for this match. Updates will appear here automatically.
        </p>
      ) : (
        <div>
          {groups.map((group) => (
            <div key={group.key}>
              <div className="flex items-center justify-between border-y border-border-subtle/60 bg-navy-950/60 px-4 py-2 text-xs text-slate-400 sm:px-5">
                <span className="font-semibold text-slate-300">
                  Over {group.overNumber + 1}{' '}
                  <span className="font-normal text-slate-500">
                    · {group.innings === 1 ? '1st Inns' : '2nd Inns'}
                  </span>
                </span>
                <span className="tabular-nums">
                  {group.overRuns} {group.overRuns === 1 ? 'run' : 'runs'}
                </span>
              </div>
              <div className="divide-y divide-border-subtle/40">
                {group.balls.map((ball) => (
                  <DeliveryItem
                    key={ball.seq}
                    ball={ball}
                    isLatest={latestBallSeq === ball.seq}
                    commentary={commentaryBySeq?.[ball.seq] ?? null}
                  />
                ))}
              </div>
            </div>
          ))}

          {hasEarlierBalls ? (
            <div className="border-t border-border-subtle/70 p-3 text-center">
              <button
                type="button"
                onClick={onLoadEarlier}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-navy-850 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              >
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                Load earlier deliveries
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
