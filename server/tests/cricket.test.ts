import { describe, expect, it } from 'vitest';
import {
  areTeamsDistinct,
  ballInputSchema,
  chatMessageTextSchema,
  formatOversFromLegalBalls,
  inningsHighlightsSchema,
  isLegalDelivery,
  nextLegalBallCount,
  normalizeEmail,
} from '../src/utils/cricket';

describe('Cricket Domain & Validation Logic', () => {
  it('formats legal ball counts into standard cricket overs notation', () => {
    expect(formatOversFromLegalBalls(0)).toBe('0.0');
    expect(formatOversFromLegalBalls(1)).toBe('0.1');
    expect(formatOversFromLegalBalls(5)).toBe('0.5');
    expect(formatOversFromLegalBalls(6)).toBe('1.0');
    expect(formatOversFromLegalBalls(14)).toBe('2.2');
    expect(formatOversFromLegalBalls(120)).toBe('20.0');
  });

  it('rejects negative or non-integer legal ball counts', () => {
    expect(() => formatOversFromLegalBalls(-1)).toThrow();
    expect(() => formatOversFromLegalBalls(1.5)).toThrow();
    expect(() => nextLegalBallCount(-2, 'NONE')).toThrow();
  });

  it('does not increment legal balls for wides and no-balls', () => {
    expect(isLegalDelivery('NONE')).toBe(true);
    expect(isLegalDelivery('BYE')).toBe(true);
    expect(isLegalDelivery('LEG_BYE')).toBe(true);
    expect(isLegalDelivery('WIDE')).toBe(false);
    expect(isLegalDelivery('NO_BALL')).toBe(false);

    expect(nextLegalBallCount(5, 'WIDE')).toBe(5);
    expect(nextLegalBallCount(5, 'NO_BALL')).toBe(5);
    expect(nextLegalBallCount(5, 'NONE')).toBe(6);
    expect(nextLegalBallCount(5, 'BYE')).toBe(6);
    expect(nextLegalBallCount(5, 'LEG_BYE')).toBe(6);
  });

  it('ensures match and innings teams are distinct', () => {
    expect(areTeamsDistinct('team-a', 'team-b')).toBe(true);
    expect(areTeamsDistinct('team-a', 'team-a')).toBe(false);
    expect(areTeamsDistinct('', 'team-b')).toBe(false);
  });

  it('normalizes user email addresses consistently', () => {
    expect(normalizeEmail('  Fan.One@Example.COM ')).toBe('fan.one@example.com');
  });

  it('validates a legal scoring delivery', () => {
    const result = ballInputSchema.safeParse({
      matchId: 'demo',
      inningsId: 'inn-1',
      seq: 1,
      overNumber: 0,
      ballNumber: 1,
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'b1',
      batterRuns: 4,
      extraRuns: 0,
      extraType: 'NONE',
      totalRuns: 4,
      isLegal: true,
      isWicket: false,
    });
    expect(result.success).toBe(true);
  });

  it('validates a wide delivery marked illegal with extra runs', () => {
    const result = ballInputSchema.safeParse({
      matchId: 'demo',
      inningsId: 'inn-1',
      seq: 2,
      overNumber: 0,
      ballNumber: 1,
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'b1',
      batterRuns: 0,
      extraRuns: 1,
      extraType: 'WIDE',
      totalRuns: 1,
      isLegal: false,
      isWicket: false,
    });
    expect(result.success).toBe(true);
  });

  it('rejects mismatched totalRuns, negative runs, illegal wide marked legal, and identical batters', () => {
    const base = {
      matchId: 'demo',
      inningsId: 'inn-1',
      seq: 1,
      overNumber: 0,
      ballNumber: 1,
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'b1',
      batterRuns: 2,
      extraRuns: 0,
      extraType: 'NONE' as const,
      totalRuns: 2,
      isLegal: true,
      isWicket: false,
    };

    expect(ballInputSchema.safeParse({ ...base, totalRuns: 3 }).success).toBe(false);
    expect(ballInputSchema.safeParse({ ...base, batterRuns: -1, totalRuns: -1 }).success).toBe(false);
    expect(ballInputSchema.safeParse({ ...base, strikerId: 'p1', nonStrikerId: 'p1' }).success).toBe(false);
    expect(
      ballInputSchema.safeParse({
        ...base,
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'WIDE',
        totalRuns: 1,
        isLegal: true,
      }).success,
    ).toBe(false);
  });

  it('requires wicketType and dismissedPlayerId when isWicket is true', () => {
    const validWicket = ballInputSchema.safeParse({
      matchId: 'demo',
      inningsId: 'inn-1',
      seq: 3,
      overNumber: 0,
      ballNumber: 2,
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'b1',
      batterRuns: 0,
      extraRuns: 0,
      extraType: 'NONE',
      totalRuns: 0,
      isLegal: true,
      isWicket: true,
      wicketType: 'BOWLED',
      dismissedPlayerId: 'p1',
    });
    expect(validWicket.success).toBe(true);

    const missingDetails = ballInputSchema.safeParse({
      matchId: 'demo',
      inningsId: 'inn-1',
      seq: 3,
      overNumber: 0,
      ballNumber: 2,
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'b1',
      batterRuns: 0,
      extraRuns: 0,
      extraType: 'NONE',
      totalRuns: 0,
      isLegal: true,
      isWicket: true,
    });
    expect(missingDetails.success).toBe(false);
  });

  it('prevents empty chat messages and enforces three innings highlights', () => {
    expect(chatMessageTextSchema.safeParse('   ').success).toBe(false);
    expect(chatMessageTextSchema.safeParse('Great yorker!').success).toBe(true);

    expect(inningsHighlightsSchema.safeParse(['One', 'Two', 'Three']).success).toBe(true);
    expect(inningsHighlightsSchema.safeParse(['One', 'Two']).success).toBe(false);
  });
});
