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
  type GeneratedDelivery,
  type PlayerInfo,
  type RandomFn,
} from '../types/cricket';

export interface SimulateStepOptions {
  rng?: RandomFn;
  deliveryOverride?: GeneratedDelivery;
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

/**
 * Transactional cricket simulation service backed by PostgreSQL.
 *
 * Concurrency guarantee:
 * Every delivery acquires a PostgreSQL row-level `FOR UPDATE` lock on the `matches` row
 * inside a short Prisma transaction so concurrent scheduler ticks, admin requests, and
 * multiple backend instances can never allocate duplicate sequence numbers or overwrite scores.
 *
 * Performance note:
 * Static team rosters are cached outside the transaction so each tick performs only the
 * minimal locked state read/writes inside PostgreSQL (cutting nested Prisma include queries
 * that would otherwise add multiple WAN round-trips per delivery on remote Neon databases).
 *
 * Events are published STRICTLY AFTER the database transaction commits.
 */
export function createSimulatorService(
  eventPublisher: MatchEventPublisher = matchEventPublisher,
): SimulatorService {
  const staticMatchCache = new Map<string, CachedMatchStaticData>();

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

      // Load static team/player metadata outside the write transaction to keep lock duration tiny.
      const matchMeta = await loadMatchStaticData(matchId);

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

          // Initialize opening batters/bowler if innings has not started yet.
          if (
            activeInnings.status === 'NOT_STARTED' ||
            !activeInnings.strikerId ||
            !activeInnings.nonStrikerId ||
            !activeInnings.currentBowlerId
          ) {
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

          // 5. Load ball history of the CURRENT innings only (to compute dismissed batters & bowler quotas).
          const currentInningsHistory = await tx.ball.findMany({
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

          // 6. Compute delivery using the pure cricket engine.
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

          // 7. Allocate monotonically increasing global sequence number (NEVER resets).
          const nextSeq = match.lastSequence + 1;

          // 8. Persist immutable Ball record with historical scoreAfter snapshot.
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

          // 9. Update innings totals and active player state.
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

          // 10. Resolve innings break or match completion transitions.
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

          if (lifecycle.kind === 'INNINGS_BREAK') {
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

          const playerNameById = new Map<string, string>();
          for (const player of [...battingSquad, ...bowlingSquad]) {
            playerNameById.set(player.id, player.name);
          }

          const dto: BallEventDTO = {
            type: 'ball',
            seq: createdBall.seq,
            matchId: createdBall.matchId,
            cycleNumber: activeCycle.cycleNumber,
            innings: activeInnings.inningsNumber,
            over: createdBall.overNumber,
            ball: createdBall.ballNumber,
            batter: playerNameById.get(createdBall.strikerId) ?? 'Unknown',
            nonStriker: playerNameById.get(createdBall.nonStrikerId) ?? 'Unknown',
            bowler: playerNameById.get(createdBall.bowlerId) ?? 'Unknown',
            batterRuns: createdBall.batterRuns,
            extraRuns: createdBall.extraRuns,
            totalRuns: createdBall.totalRuns,
            extraType: createdBall.extraType,
            isLegal: createdBall.isLegal,
            isFreeHit: createdBall.isFreeHit,
            isWicket: createdBall.isWicket,
            wicketType: createdBall.wicketType,
            dismissedPlayer: createdBall.dismissedPlayerId
              ? (playerNameById.get(createdBall.dismissedPlayerId) ?? 'Unknown')
              : null,
            scoreAfter: step.scoreAfter,
            timestamp: createdBall.createdAt.toISOString(),
          };

          return dto;
        },
        {
          // Keep transaction timeout bounded for serverless Neon PostgreSQL.
          maxWait: 10_000,
          timeout: 15_000,
        },
      );

      // Publish strictly AFTER commit so subscribers never observe rolled-back deliveries.
      // Order: match_start (if new cycle) -> ball -> innings_end / match_end.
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
