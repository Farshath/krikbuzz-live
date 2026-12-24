import { disconnectDatabase, getPrismaClient } from '../src/config/database';
import type { PlayerRole } from '../src/generated/prisma/client';

interface SeedPlayer {
  name: string;
  role: PlayerRole;
  battingStyle: string;
  bowlingStyle: string;
}

const CHENNAI_STRIKERS_PLAYERS: readonly SeedPlayer[] = [
  { name: 'Aravind Karthik', role: 'BATTER', battingStyle: 'Right-hand bat', bowlingStyle: 'None' },
  { name: 'Vikramaditya Rao', role: 'BATTER', battingStyle: 'Left-hand bat', bowlingStyle: 'None' },
  { name: 'Suresh Menon', role: 'BATTER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm offbreak' },
  { name: 'Pranav Subramanian', role: 'WICKET_KEEPER', battingStyle: 'Right-hand bat', bowlingStyle: 'None' },
  { name: 'Deepak Krishnan', role: 'ALL_ROUNDER', battingStyle: 'Left-hand bat', bowlingStyle: 'Slow left-arm orthodox' },
  { name: 'Harish Balaji', role: 'ALL_ROUNDER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm medium-fast' },
  { name: 'Raghav Narayanan', role: 'ALL_ROUNDER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm legbreak' },
  { name: 'Siddharth Iyer', role: 'BOWLER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm fast-medium' },
  { name: 'Kiran Venkat', role: 'BOWLER', battingStyle: 'Left-hand bat', bowlingStyle: 'Left-arm fast-medium' },
  { name: 'Manoj Selvam', role: 'BOWLER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm offbreak' },
  { name: 'Naveen Sundaram', role: 'BOWLER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm fast' },
];

const MUMBAI_TITANS_PLAYERS: readonly SeedPlayer[] = [
  { name: 'Rohan Deshmukh', role: 'BATTER', battingStyle: 'Right-hand bat', bowlingStyle: 'None' },
  { name: 'Aryan Kulkarni', role: 'BATTER', battingStyle: 'Left-hand bat', bowlingStyle: 'None' },
  { name: 'Kunal Joshi', role: 'BATTER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm offbreak' },
  { name: 'Devansh Sawant', role: 'WICKET_KEEPER', battingStyle: 'Left-hand bat', bowlingStyle: 'None' },
  { name: 'Sameer Patil', role: 'ALL_ROUNDER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm fast-medium' },
  { name: 'Tanmay Gokhale', role: 'ALL_ROUNDER', battingStyle: 'Left-hand bat', bowlingStyle: 'Slow left-arm orthodox' },
  { name: 'Nikhil Bhosale', role: 'ALL_ROUNDER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm medium' },
  { name: 'Varun Shetty', role: 'BOWLER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm fast' },
  { name: 'Omkar Salunkhe', role: 'BOWLER', battingStyle: 'Left-hand bat', bowlingStyle: 'Left-arm fast' },
  { name: 'Pratik Nair', role: 'BOWLER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm legbreak' },
  { name: 'Yashwant Kamble', role: 'BOWLER', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm fast-medium' },
];

const DEMO_MATCH_ID = 'demo';

async function upsertTeamWithPlayers(
  name: string,
  shortName: string,
  players: readonly SeedPlayer[],
) {
  const prisma = getPrismaClient();

  const team = await prisma.team.upsert({
    where: { shortName },
    update: { name },
    create: { name, shortName },
  });

  for (const player of players) {
    await prisma.player.upsert({
      where: {
        teamId_name: {
          teamId: team.id,
          name: player.name,
        },
      },
      update: {
        role: player.role,
        battingStyle: player.battingStyle,
        bowlingStyle: player.bowlingStyle,
      },
      create: {
        name: player.name,
        teamId: team.id,
        role: player.role,
        battingStyle: player.battingStyle,
        bowlingStyle: player.bowlingStyle,
      },
    });
  }

  return team;
}

async function seed(): Promise<void> {
  const prisma = getPrismaClient();

  console.log('[seed] Starting idempotent database seed...');

  const teamA = await upsertTeamWithPlayers('Chennai Strikers', 'CSKX', CHENNAI_STRIKERS_PLAYERS);
  const teamB = await upsertTeamWithPlayers('Mumbai Titans', 'MTX', MUMBAI_TITANS_PLAYERS);

  // Use update: {} so re-running the seed never resets live match status,
  // currentInnings, or the monotonically increasing lastSequence.
  await prisma.match.upsert({
    where: { id: DEMO_MATCH_ID },
    update: {},
    create: {
      id: DEMO_MATCH_ID,
      teamAId: teamA.id,
      teamBId: teamB.id,
      venue: 'Chennai',
      status: 'SCHEDULED',
      format: 'T20',
      oversPerInnings: 20,
      currentInnings: 1,
      lastSequence: 0,
    },
  });

  // Ensure initial match cycle #1 exists without modifying existing cycle progress.
  const initialCycle = await prisma.matchCycle.upsert({
    where: {
      matchId_cycleNumber: {
        matchId: DEMO_MATCH_ID,
        cycleNumber: 1,
      },
    },
    update: {},
    create: {
      matchId: DEMO_MATCH_ID,
      cycleNumber: 1,
      status: 'SCHEDULED',
    },
  });

  // Ensure innings 1 and 2 exist for cycle #1 without resetting scores or balls.
  await prisma.innings.upsert({
    where: {
      matchCycleId_inningsNumber: {
        matchCycleId: initialCycle.id,
        inningsNumber: 1,
      },
    },
    update: {},
    create: {
      matchCycleId: initialCycle.id,
      inningsNumber: 1,
      battingTeamId: teamA.id,
      bowlingTeamId: teamB.id,
      status: 'NOT_STARTED',
    },
  });

  await prisma.innings.upsert({
    where: {
      matchCycleId_inningsNumber: {
        matchCycleId: initialCycle.id,
        inningsNumber: 2,
      },
    },
    update: {},
    create: {
      matchCycleId: initialCycle.id,
      inningsNumber: 2,
      battingTeamId: teamB.id,
      bowlingTeamId: teamA.id,
      status: 'NOT_STARTED',
    },
  });

  const [teamCount, playerCount, cycleCount, inningsCount] = await Promise.all([
    prisma.team.count(),
    prisma.player.count(),
    prisma.matchCycle.count({ where: { matchId: DEMO_MATCH_ID } }),
    prisma.innings.count({ where: { matchCycleId: initialCycle.id } }),
  ]);

  console.log(`[seed] Teams: ${teamCount}`);
  console.log(`[seed] Players: ${playerCount}`);
  console.log(`[seed] Demo match cycles: ${cycleCount}`);
  console.log(`[seed] Initial cycle innings: ${inningsCount}`);
  console.log('[seed] Seed completed safely.');
}

seed()
  .catch((error: unknown) => {
    console.error('[seed] Failed:', error instanceof Error ? error.message : 'Unknown error');
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
