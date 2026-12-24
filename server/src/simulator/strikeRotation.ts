import type { PlayerInfo } from '../types/cricket';

/**
 * Computes strike rotation after a delivery and optional wicket replacement.
 *
 * Rules applied in order:
 * 1. Rotate ends if physical running runs are odd (penalty runs from wides/no-balls
 *    are excluded from runningRuns so a wide or dot no-ball never swaps strike).
 * 2. If a wicket fell, replace the dismissed batter with the next unbatted player
 *    (if fewer than 10 wickets have fallen).
 * 3. If the delivery completed a legal over (legalBallsAfter % 6 === 0 and > 0),
 *    rotate ends for the start of the next over.
 *    This naturally handles combined odd-run + final-ball-of-over cases!
 */
export function resolveNextBatters(input: {
  strikerId: string;
  nonStrikerId: string;
  runningRuns: number;
  isWicket: boolean;
  dismissedPlayerId: string | null;
  battingOrder: readonly PlayerInfo[];
  dismissedIds: ReadonlySet<string>;
  completedOver: boolean;
}): { nextStrikerId: string; nextNonStrikerId: string } {
  let strikerId = input.strikerId;
  let nonStrikerId = input.nonStrikerId;

  // 1. Replace dismissed batter first if there is an available incoming batter.
  if (input.isWicket && input.dismissedPlayerId) {
    const unavailable = new Set(input.dismissedIds);
    unavailable.add(input.dismissedPlayerId);
    unavailable.add(strikerId);
    unavailable.add(nonStrikerId);

    const nextBatter = input.battingOrder.find((player) => !unavailable.has(player.id));
    if (nextBatter) {
      if (input.dismissedPlayerId === strikerId) {
        strikerId = nextBatter.id;
      } else if (input.dismissedPlayerId === nonStrikerId) {
        nonStrikerId = nextBatter.id;
      }
    }
  }

  // 2. Odd completed physical runs rotate strike.
  if (input.runningRuns % 2 === 1) {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  }

  // 3. End of a completed over rotates strike.
  if (input.completedOver) {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  }

  return {
    nextStrikerId: strikerId,
    nextNonStrikerId: nonStrikerId,
  };
}
