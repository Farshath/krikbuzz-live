import { performance } from 'node:perf_hooks';
import { getPrismaClient } from '../config/database';
import { selectNextBowler } from '../simulator/bowlingRotation';
import { simulateNextDelivery } from '../simulator/cricketEngine';
import { resolveMatchLifecycle } from '../simulator/inningsManager';
import {
  matchEventPublisher,
  type MatchDomainEvent,
  type MatchEventPublisher,
} from '../simulator/matchEvents';
import { AppError } from '../types/auth';
import {
  sortBattingOrder,
  type BallEventDTO,
  type EngineBallHistoryEntry,
  type GeneratedDelivery,
  type PlayerInfo,
  type RandomFn,
} from '../types/cricket';

export interface DeliveryTimingTelemetry {
  seq: number;
  generationDurationMs: number;
  txStartToEndMs: number;
  publishedAtMs: number;
  usedHistoryCache: boolean;
  wasTransition: boolean;
}

export interface SimulateStepOptions {
  rng?: RandomFn;
  deliveryOverride?: GeneratedDelivery;
  onTelemetry?: (telemetry: DeliveryTimingTelemetry) => void;
}

export interface SimulatorService {
  simulateOneDelivery(matchId: string, options?: SimulateStepOptions): Promise<BallEventDTO>;
}

interface CachedMatchStaticData {
  id: string;
  oversPerInnings: number;
  teamA: { id: string; name: string; shortName: string; players: PlayerInfo[] };
  teamB: { id: string; name: string; shortName: string; players: PlayerInfo[] };
  playerNameById: Map<string, string>;
}

interface CachedInningsHistory {
  inningsId: string;
  expectedLegalBalls: number;
  expectedWickets: number;
  expectedTotalRuns: number;
  entries: EngineBallHistoryEntry[];
}

/**
 * Transactional cricket simulation service backed by PostgreSQL.
 *
 * Concurrency guarantee:
 * Every delivery acquires a PostgreSQL row-level `FOR UPDATE` lock on the `matches` row
 * inside a short Prisma transaction so concurrent scheduler ticks, admin requests, and
 * multiple backend instances can never allocate duplicate sequence numbers or overwrite scores.
 *
 * Performance optimizations:
 * 1. Static team rosters are cached outside the transaction.
 * 2. Active-innings ball history is cached in memory and validated against the locked DB
 *    innings snapshot (legalBalls, wickets, totalRuns). If another process modified the DB,
 *    the cache misses and reloads cleanly from PostgreSQL.
 * 3. Events are published strictly AFTER the transaction commits.
 */
export function createSimulatorService(
  eventPublisher: MatchEventPublisher = matchEventPublisher,
): SimulatorService {
  const staticMatchCache = new Map<string, CachedMatchStaticData>();
  const inningsHistoryCache = new Map<string, CachedInningsHistory>();

  async function loadMatchStaticData(matchId: string): Promise<CachedMatchStaticData> {
    const cached = staticMatchCache.get(matchId);
    if (cached) {
      return cached;
    }

    const prisma = getPrismaClient();
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        oversPerInnings: true,
        teamA: { select: { id: true, name: true, shortName: true, players: true } },
        teamB: { select: { id: true, name: true, shortName: true, players: true } },
      },
    });

    if (!match) {
      throw new AppError(404, 'Match not found');
    }

    const playerNameById = new Map<string, string>();
    for (const player of [...match.teamA.players, ...match.teamB.players]) {
      playerNameById.set(player.id, player.name);
    }

    const entry: CachedMatchStaticData = {
      id: match.id,
      oversPerInnings: match.oversPerInnings,
      teamA: match.teamA,
      teamB: match.teamB,
      playerNameById,
    };
    staticMatchCache.set(matchId, entry);
    return entry;
  }

  return {
    async simulateOneDelivery(matchId, options = {}) {
      const prisma = getPrismaClient();
      const postCommitEvents: MatchDomainEvent[] = [];

      const matchMeta = await loadMatchStaticData(matchId);
      const txStartedPerf = performance.now();
      let generationDurationMs = 0;
      let usedHistoryCache = false;
      let wasTransition = false;
      let nextHistoryEntry: {
        inningsId: string;
        fullEntries: EngineBallHistoryEntry[];
        runsAfter: number;
        wicketsAfter: number;
        legalBallsAfter: number;
        ended: boolean;
      } | null = null;

      const ballEvent = await prisma.$transaction(
        async (tx) => {
          // 1. Row-level lock on matches row serializes concurrent simulation steps.
          const lockedMatches = await tx.$queryRaw<
            Array<{
              id: string;
              status: 'SCHEDULED' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';
              currentInnings: number;
              lastSequence: number;
              oversPerInnings: number;
            }>
          >`
            SELECT "id", "status", "currentInnings", "lastSequence", "oversPerInnings"
            FROM "matches"
            WHERE "id" = ${matchId}
            FOR UPDATE
          `;
          const match = lockedMatches[0];
          if (!match) {
            staticMatchCache.delete(matchId);
            throw new AppError(404, 'Match not found');
          }

          // 2. Load latest cycle and its innings in one small include query.
          const latestCycle = await tx.matchCycle.findFirst({
            where: { matchId: match.id },
            orderBy: { cycleNumber: 'desc' },
            include: {
              innings: {
                orderBy: { inningsNumber: 'asc' },
              },
            },
          });

          const now = new Date();
          let activeCycle = latestCycle;

          // 3. Auto-start a fresh MatchCycle if none exists or previous cycle completed.
          if (!activeCycle || activeCycle.status === 'COMPLETED') {
            wasTransition = true;
            inningsHistoryCache.delete(match.id);
            const nextCycleNumber = activeCycle ? activeCycle.cycleNumber + 1 : 1;
            const battingOrderA = sortBattingOrder(matchMeta.teamA.players);
            const openingBowler = selectNextBowler({
              bowlingSquad: matchMeta.teamB.players,
              lastBowlerId: null,
              legalBallsByBowler: new Map(),
              oversPerInnings: match.oversPerInnings,
            });

            activeCycle = await tx.matchCycle.create({
              data: {
                matchId: match.id,
                cycleNumber: nextCycleNumber,
                status: 'LIVE',
                startedAt: now,
                innings: {
                  create: [
                    {
                      inningsNumber: 1,
                      battingTeamId: matchMeta.teamA.id,
                      bowlingTeamId: matchMeta.teamB.id,
                      status: 'LIVE',
                      startedAt: now,
                      strikerId: battingOrderA[0].id,
                      nonStrikerId: battingOrderA[1].id,
                      currentBowlerId: openingBowler.id,
                      isFreeHit: false,
                    },
                    {
                      inningsNumber: 2,
                      battingTeamId: matchMeta.teamB.id,
                      bowlingTeamId: matchMeta.teamA.id,
                      status: 'NOT_STARTED',
                    },
                  ],
                },
              },
              include: {
                innings: {
                  orderBy: { inningsNumber: 'asc' },
                },
              },
            });

            await tx.match.update({
              where: { id: match.id },
              data: {
                status: 'LIVE',
                currentInnings: 1,
              },
            });

            postCommitEvents.push({
              type: 'match_start',
              matchId: match.id,
              cycleNumber: activeCycle.cycleNumber,
              innings: 1,
              timestamp: now.toISOString(),
            });
          }

          // 4. Identify active innings (and resume safely if scheduled/innings break).
          let activeInnings =
            activeCycle.innings.find((inn) => inn.status === 'LIVE') ??
            activeCycle.innings.find((inn) => inn.status === 'NOT_STARTED') ??
            null;

          if (!activeInnings) {
            throw new AppError(409, 'No playable innings available for current cycle');
          }

          const battingSquad: PlayerInfo[] =
            activeInnings.battingTeamId === matchMeta.teamA.id
              ? matchMeta.teamA.players
              : matchMeta.teamB.players;
          const bowlingSquad: PlayerInfo[] =
            activeInnings.bowlingTeamId === matchMeta.teamA.id
              ? matchMeta.teamA.players
              : matchMeta.teamB.players;

          const battingTeamName =
            activeInnings.battingTeamId === matchMeta.teamA.id
              ? matchMeta.teamA.name
              : matchMeta.teamB.name;
          const bowlingTeamName =
            activeInnings.bowlingTeamId === matchMeta.teamA.id
              ? matchMeta.teamA.name
              : matchMeta.teamB.name;

          if (
            activeInnings.status === 'NOT_STARTED' ||
            !activeInnings.strikerId ||
            !activeInnings.nonStrikerId ||
            !activeInnings.currentBowlerId
          ) {
            wasTransition = true;
            const battingOrder = sortBattingOrder(battingSquad);
            const openingBowler = selectNextBowler({
              bowlingSquad,
              lastBowlerId: null,
              legalBallsByBowler: new Map(),
              oversPerInnings: match.oversPerInnings,
            });

            activeInnings = await tx.innings.update({
              where: { id: activeInnings.id },
              data: {
                status: 'LIVE',
                startedAt: activeInnings.startedAt ?? now,
                strikerId: activeInnings.strikerId ?? battingOrder[0].id,
                nonStrikerId: activeInnings.nonStrikerId ?? battingOrder[1].id,
                currentBowlerId: activeInnings.currentBowlerId ?? openingBowler.id,
              },
            });

            if (activeCycle.status !== 'LIVE' || match.status !== 'LIVE') {
              await tx.matchCycle.update({
                where: { id: activeCycle.id },
                data: { status: 'LIVE', startedAt: activeCycle.startedAt ?? now },
              });
              await tx.match.update({
                where: { id: match.id },
                data: { status: 'LIVE', currentInnings: activeInnings.inningsNumber },
              });
            }

            if (activeInnings.inningsNumber === 1 && activeInnings.legalBalls === 0) {
              postCommitEvents.push({
                type: 'match_start',
                matchId: match.id,
                cycleNumber: activeCycle.cycleNumber,
                innings: 1,
                timestamp: now.toISOString(),
              });
            }
          }

          // 5. Reuse cached innings history ONLY when it exactly matches the locked DB snapshot.
          const cachedHistory = inningsHistoryCache.get(match.id);
          let currentInningsHistory: EngineBallHistoryEntry[];

          if (
            cachedHistory &&
            cachedHistory.inningsId === activeInnings.id &&
            cachedHistory.expectedLegalBalls === activeInnings.legalBalls &&
            cachedHistory.expectedWickets === activeInnings.wickets &&
            cachedHistory.expectedTotalRuns === activeInnings.totalRuns
          ) {
            currentInningsHistory = cachedHistory.entries;
            usedHistoryCache = true;
          } else {
            currentInningsHistory = await tx.ball.findMany({
              where: { inningsId: activeInnings.id },
              orderBy: { seq: 'asc' },
              select: {
                strikerId: true,
                nonStrikerId: true,
                bowlerId: true,
                batterRuns: true,
                extraRuns: true,
                extraType: true,
                totalRuns: true,
                isLegal: true,
                isWicket: true,
                wicketType: true,
                dismissedPlayerId: true,
                overNumber: true,
              },
            });
          }

          // 6. Compute delivery using the pure cricket engine.
          const genStart = performance.now();
          const step = simulateNextDelivery(
            {
              inningsId: activeInnings.id,
              inningsNumber: activeInnings.inningsNumber === 2 ? 2 : 1,
              battingTeamId: activeInnings.battingTeamId,
              bowlingTeamId: activeInnings.bowlingTeamId,
              battingSquad,
              bowlingSquad,
              totalRuns: activeInnings.totalRuns,
              wickets: activeInnings.wickets,
              legalBalls: activeInnings.legalBalls,
              target: activeInnings.target,
              oversPerInnings: match.oversPerInnings,
              strikerId: activeInnings.strikerId!,
              nonStrikerId: activeInnings.nonStrikerId!,
              currentBowlerId: activeInnings.currentBowlerId!,
              isFreeHit: activeInnings.isFreeHit,
              history: currentInningsHistory,
            },
            options,
          );
          generationDurationMs = performance.now() - genStart;

          // 7. Allocate monotonically increasing global sequence number (NEVER resets).
          const nextSeq = match.lastSequence + 1;

          // 8. Persist Ball record + update Innings & Match atomically.
          const createdBall = await tx.ball.create({
            data: {
              matchId: match.id,
              inningsId: activeInnings.id,
              seq: nextSeq,
              overNumber: step.overNumber,
              ballNumber: step.ballNumber,
              strikerId: step.strikerId,
              nonStrikerId: step.nonStrikerId,
              bowlerId: step.bowlerId,
              batterRuns: step.delivery.batterRuns,
              extraRuns: step.delivery.extraRuns,
              extraType: step.delivery.extraType,
              totalRuns: step.delivery.totalRuns,
              isLegal: step.delivery.isLegal,
              isFreeHit: step.isFreeHitDelivery,
              isWicket: step.delivery.isWicket,
              wicketType: step.delivery.wicketType,
              dismissedPlayerId: step.dismissedPlayerId,
              scoreRunsAfter: step.scoreAfter.runs,
              scoreWicketsAfter: step.scoreAfter.wickets,
              scoreLegalBallsAfter: step.scoreAfter.legalBalls,
              createdAt: now,
            },
          });

          // Resolve innings break or match completion transitions before parallelizing updates.
          const lifecycle = resolveMatchLifecycle({
            inningsNumber: activeInnings.inningsNumber === 2 ? 2 : 1,
            inningsEnded: step.inningsEnded,
            battingTeamId: activeInnings.battingTeamId,
            battingTeamName,
            bowlingTeamId: activeInnings.bowlingTeamId,
            bowlingTeamName,
            totalRuns: step.scoreAfter.runs,
            wickets: step.scoreAfter.wickets,
            target: activeInnings.target,
          });

          let nextMatchStatus = match.status === 'SCHEDULED' ? 'LIVE' : match.status;
          let nextCurrentInnings = activeInnings.inningsNumber;

          await tx.innings.update({
            where: { id: activeInnings.id },
            data: {
              totalRuns: step.scoreAfter.runs,
              wickets: step.scoreAfter.wickets,
              legalBalls: step.scoreAfter.legalBalls,
              strikerId: step.nextStrikerId,
              nonStrikerId: step.nextNonStrikerId,
              currentBowlerId: step.nextBowlerId,
              isFreeHit: step.nextFreeHit,
              status: step.inningsEnded ? 'COMPLETED' : 'LIVE',
              completedAt: step.inningsEnded ? now : null,
            },
          });

          if (lifecycle.kind === 'INNINGS_BREAK') {
            wasTransition = true;
            const secondInnings = activeCycle.innings.find((inn) => inn.inningsNumber === 2);
            if (secondInnings) {
              const secondBattingOrder = sortBattingOrder(bowlingSquad);
              const secondOpeningBowler = selectNextBowler({
                bowlingSquad: battingSquad,
                lastBowlerId: null,
                legalBallsByBowler: new Map(),
                oversPerInnings: match.oversPerInnings,
              });

              await tx.innings.update({
                where: { id: secondInnings.id },
                data: {
                  target: lifecycle.target,
                  status: 'NOT_STARTED',
                  strikerId: secondBattingOrder[0].id,
                  nonStrikerId: secondBattingOrder[1].id,
                  currentBowlerId: secondOpeningBowler.id,
                  isFreeHit: false,
                },
              });
            }

            nextMatchStatus = 'LIVE';
            nextCurrentInnings = 2;

            postCommitEvents.push({
              type: 'innings_end',
              matchId: match.id,
              cycleNumber: activeCycle.cycleNumber,
              innings: activeInnings.inningsNumber,
              totalRuns: step.scoreAfter.runs,
              wickets: step.scoreAfter.wickets,
              overs: step.scoreAfter.overs,
              target: lifecycle.target,
              timestamp: now.toISOString(),
            });
          } else if (lifecycle.kind === 'MATCH_COMPLETE') {
            wasTransition = true;
            await tx.matchCycle.update({
              where: { id: activeCycle.id },
              data: {
                status: 'COMPLETED',
                result: lifecycle.result,
                winnerTeamId: lifecycle.winnerTeamId,
                completedAt: now,
              },
            });

            nextMatchStatus = 'COMPLETED';
            nextCurrentInnings = 2;

            postCommitEvents.push({
              type: 'innings_end',
              matchId: match.id,
              cycleNumber: activeCycle.cycleNumber,
              innings: activeInnings.inningsNumber,
              totalRuns: step.scoreAfter.runs,
              wickets: step.scoreAfter.wickets,
              overs: step.scoreAfter.overs,
              target: activeInnings.target,
              timestamp: now.toISOString(),
            });

            postCommitEvents.push({
              type: 'match_end',
              matchId: match.id,
              cycleNumber: activeCycle.cycleNumber,
              result: lifecycle.result,
              winnerTeamId: lifecycle.winnerTeamId,
              timestamp: now.toISOString(),
            });
          } else {
            nextMatchStatus = 'LIVE';
            nextCurrentInnings = activeInnings.inningsNumber;
          }

          await tx.match.update({
            where: { id: match.id },
            data: {
              lastSequence: nextSeq,
              lastDeliveryAt: now,
              status: nextMatchStatus,
              currentInnings: nextCurrentInnings,
            },
          });

          const committedEntry: EngineBallHistoryEntry = {
            strikerId: createdBall.strikerId,
            nonStrikerId: createdBall.nonStrikerId,
            bowlerId: createdBall.bowlerId,
            batterRuns: createdBall.batterRuns,
            extraRuns: createdBall.extraRuns,
            extraType: createdBall.extraType,
            totalRuns: createdBall.totalRuns,
            isLegal: createdBall.isLegal,
            isWicket: createdBall.isWicket,
            wicketType: createdBall.wicketType,
            dismissedPlayerId: createdBall.dismissedPlayerId,
            overNumber: createdBall.overNumber,
          };

          nextHistoryEntry = {
            inningsId: activeInnings.id,
            fullEntries: [...currentInningsHistory, committedEntry],
            runsAfter: step.scoreAfter.runs,
            wicketsAfter: step.scoreAfter.wickets,
            legalBallsAfter: step.scoreAfter.legalBalls,
            ended: step.inningsEnded,
          };

          const dto: BallEventDTO = {
            type: 'ball',
            seq: createdBall.seq,
            matchId: createdBall.matchId,
            cycleNumber: activeCycle.cycleNumber,
            innings: activeInnings.inningsNumber,
            over: createdBall.overNumber,
            ball: createdBall.ballNumber,
            batter: matchMeta.playerNameById.get(createdBall.strikerId) ?? 'Unknown',
            nonStriker: matchMeta.playerNameById.get(createdBall.nonStrikerId) ?? 'Unknown',
            bowler: matchMeta.playerNameById.get(createdBall.bowlerId) ?? 'Unknown',
            batterRuns: createdBall.batterRuns,
            extraRuns: createdBall.extraRuns,
            totalRuns: createdBall.totalRuns,
            extraType: createdBall.extraType,
            isLegal: createdBall.isLegal,
            isFreeHit: createdBall.isFreeHit,
            isWicket: createdBall.isWicket,
            wicketType: createdBall.wicketType,
            dismissedPlayer: createdBall.dismissedPlayerId
              ? (matchMeta.playerNameById.get(createdBall.dismissedPlayerId) ?? 'Unknown')
              : null,
            scoreAfter: step.scoreAfter,
            timestamp: createdBall.createdAt.toISOString(),
          };

          return dto;
        },
        {
          maxWait: 10_000,
          timeout: 15_000,
        },
      );

      const txStartToEndMs = performance.now() - txStartedPerf;
      const publishedAtMs = Date.now();

      // Update cached innings history strictly AFTER commit.
      if (nextHistoryEntry !== null) {
        const committed: {
          inningsId: string;
          fullEntries: EngineBallHistoryEntry[];
          runsAfter: number;
          wicketsAfter: number;
          legalBallsAfter: number;
          ended: boolean;
        } = nextHistoryEntry;
        if (committed.ended) {
          inningsHistoryCache.delete(matchId);
        } else {
          inningsHistoryCache.set(matchId, {
            inningsId: committed.inningsId,
            expectedLegalBalls: committed.legalBallsAfter,
            expectedWickets: committed.wicketsAfter,
            expectedTotalRuns: committed.runsAfter,
            entries: committed.fullEntries,
          });
        }
      }

      options.onTelemetry?.({
        seq: ballEvent.seq,
        generationDurationMs,
        txStartToEndMs,
        publishedAtMs,
        usedHistoryCache,
        wasTransition,
      });

      const startEvent = postCommitEvents.find((e) => e.type === 'match_start');
      if (startEvent) {
        eventPublisher.publish(startEvent);
      }
      eventPublisher.publish(ballEvent);
      for (const lifecycleEvent of postCommitEvents) {
        if (lifecycleEvent.type !== 'match_start') {
          eventPublisher.publish(lifecycleEvent);
        }
      }

      return ballEvent;
    },
  };
}
