import type {
  GeneratedDelivery,
  RandomFn,
  SupportedWicketType,
} from '../types/cricket';

interface WeightedOutcome {
  kind: GeneratedDelivery['outcome'];
  weight: number;
}

/**
 * Plausible T20 outcome weights (sum = 100):
 * - High frequency of dots and singles, occasional boundaries, ~5.5% wickets, ~6% extras.
 */
const DEFAULT_OUTCOME_WEIGHTS: readonly WeightedOutcome[] = [
  { kind: 'DOT', weight: 30 },
  { kind: 'SINGLE', weight: 32 },
  { kind: 'DOUBLE', weight: 9 },
  { kind: 'TRIPLE', weight: 1 },
  { kind: 'FOUR', weight: 11 },
  { kind: 'SIX', weight: 5.5 },
  { kind: 'WICKET', weight: 5.5 },
  { kind: 'WIDE', weight: 2.5 },
  { kind: 'NO_BALL', weight: 1.5 },
  { kind: 'BYE', weight: 1 },
  { kind: 'LEG_BYE', weight: 1 },
];

const WICKET_TYPES_REGULAR: readonly SupportedWicketType[] = ['CAUGHT', 'BOWLED', 'LBW', 'RUN_OUT'];

function pickOutcome(rng: RandomFn, weights: readonly WeightedOutcome[]): GeneratedDelivery['outcome'] {
  const totalWeight = weights.reduce((sum, item) => sum + item.weight, 0);
  const roll = Math.min(Math.max(rng(), 0), 0.999999) * totalWeight;

  let cumulative = 0;
  for (const item of weights) {
    cumulative += item.weight;
    if (roll < cumulative) {
      return item.kind;
    }
  }
  return 'DOT';
}

function pickRegularWicketType(rng: RandomFn): SupportedWicketType {
  const roll = Math.min(Math.max(rng(), 0), 0.999999);
  if (roll < 0.48) return 'CAUGHT';
  if (roll < 0.72) return 'BOWLED';
  if (roll < 0.87) return 'LBW';
  return 'RUN_OUT';
}

/**
 * Generates a realistic, invariant-safe cricket delivery.
 * Accepts an injectable RNG so tests remain 100% deterministic.
 *
 * Free-hit rule:
 * On a free hit (immediately after a no-ball), only RUN_OUT is a valid dismissal.
 */
export function generateDelivery(
  options: {
    rng?: RandomFn;
    isFreeHit?: boolean;
    weights?: readonly WeightedOutcome[];
  } = {},
): GeneratedDelivery {
  const rng = options.rng ?? Math.random;
  const isFreeHit = options.isFreeHit ?? false;
  const outcome = pickOutcome(rng, options.weights ?? DEFAULT_OUTCOME_WEIGHTS);

  switch (outcome) {
    case 'DOT':
      return {
        outcome,
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'NONE',
        totalRuns: 0,
        runningRuns: 0,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    case 'SINGLE':
      return {
        outcome,
        batterRuns: 1,
        extraRuns: 0,
        extraType: 'NONE',
        totalRuns: 1,
        runningRuns: 1,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    case 'DOUBLE':
      return {
        outcome,
        batterRuns: 2,
        extraRuns: 0,
        extraType: 'NONE',
        totalRuns: 2,
        runningRuns: 2,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    case 'TRIPLE':
      return {
        outcome,
        batterRuns: 3,
        extraRuns: 0,
        extraType: 'NONE',
        totalRuns: 3,
        runningRuns: 3,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    case 'FOUR':
      return {
        outcome,
        batterRuns: 4,
        extraRuns: 0,
        extraType: 'NONE',
        totalRuns: 4,
        runningRuns: 0,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    case 'SIX':
      return {
        outcome,
        batterRuns: 6,
        extraRuns: 0,
        extraType: 'NONE',
        totalRuns: 6,
        runningRuns: 0,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    case 'WIDE': {
      // Standard wide: 1 penalty extra run (0 completed running runs -> no strike rotation).
      return {
        outcome,
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'WIDE',
        totalRuns: 1,
        runningRuns: 0,
        isLegal: false,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    }
    case 'NO_BALL': {
      // No-ball: 1 penalty extra run separated from optional runs scored off the bat.
      const batRoll = Math.min(Math.max(rng(), 0), 0.999999);
      const batterRuns = batRoll < 0.45 ? 0 : batRoll < 0.72 ? 1 : batRoll < 0.86 ? 2 : batRoll < 0.95 ? 4 : 6;
      const runningRuns = batterRuns === 4 || batterRuns === 6 ? 0 : batterRuns;
      return {
        outcome,
        batterRuns,
        extraRuns: 1,
        extraType: 'NO_BALL',
        totalRuns: batterRuns + 1,
        runningRuns,
        isLegal: false,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    }
    case 'BYE': {
      const byeRuns = rng() < 0.75 ? 1 : 2;
      return {
        outcome,
        batterRuns: 0,
        extraRuns: byeRuns,
        extraType: 'BYE',
        totalRuns: byeRuns,
        runningRuns: byeRuns,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    }
    case 'LEG_BYE': {
      const legByeRuns = rng() < 0.75 ? 1 : 2;
      return {
        outcome,
        batterRuns: 0,
        extraRuns: legByeRuns,
        extraType: 'LEG_BYE',
        totalRuns: legByeRuns,
        runningRuns: legByeRuns,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedEnd: null,
      };
    }
    case 'WICKET': {
      // On a free hit, only RUN_OUT is permitted; otherwise pick among supported dismissal types.
      const wicketType: SupportedWicketType = isFreeHit ? 'RUN_OUT' : pickRegularWicketType(rng);
      const isRunOut = wicketType === 'RUN_OUT';
      const dismissedEnd: 'STRIKER' | 'NON_STRIKER' =
        isRunOut && rng() < 0.35 ? 'NON_STRIKER' : 'STRIKER';
      const batterRuns = isRunOut && rng() < 0.3 ? 1 : 0;

      return {
        outcome,
        batterRuns,
        extraRuns: 0,
        extraType: 'NONE',
        totalRuns: batterRuns,
        runningRuns: batterRuns,
        isLegal: true,
        isWicket: true,
        wicketType,
        dismissedEnd,
      };
    }
  }
}

export { DEFAULT_OUTCOME_WEIGHTS, WICKET_TYPES_REGULAR };
