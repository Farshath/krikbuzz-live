import { disconnectDatabase, getPrismaClient } from '../config/database';

async function checkDatabase(): Promise<void> {
  const prisma = getPrismaClient();

  try {
    // 1. Simple connectivity check.
    await prisma.$queryRaw`SELECT 1`;
    console.log('Database connection: SUCCESS');
    console.log('Database provider: PostgreSQL');

    // 2. Count seeded teams and players.
    const [teamCount, playerCount] = await Promise.all([
      prisma.team.count(),
      prisma.player.count(),
    ]);
    console.log(`Teams: ${teamCount}`);
    console.log(`Players: ${playerCount}`);

    // 3. Verify demo match and team relationships.
    const demoMatch = await prisma.match.findUnique({
      where: { id: 'demo' },
      include: {
        teamA: { include: { _count: { select: { players: true } } } },
        teamB: { include: { _count: { select: { players: true } } } },
        cycles: {
          include: {
            innings: {
              orderBy: { inningsNumber: 'asc' },
            },
          },
          orderBy: { cycleNumber: 'asc' },
        },
      },
    });

    if (!demoMatch) {
      console.log('Demo match: MISSING');
      console.log('Database verification: FAILED');
      process.exitCode = 1;
      return;
    }

    console.log('Demo match: FOUND');
    console.log(
      `Match teams: ${demoMatch.teamA.shortName} (${demoMatch.teamA._count.players} players) vs ${demoMatch.teamB.shortName} (${demoMatch.teamB._count.players} players)`,
    );
    console.log(`Match cycles: ${demoMatch.cycles.length}`);
    console.log(`Current match status: ${demoMatch.status}`);
    console.log(`Last sequence: ${demoMatch.lastSequence}`);

    // 4. Verify applied migrations safely from Prisma's metadata table.
    const migrations = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null }>>`
      SELECT migration_name, finished_at
      FROM "_prisma_migrations"
      WHERE rolled_back_at IS NULL
      ORDER BY started_at ASC
    `;
    const appliedCount = migrations.filter((m) => m.finished_at !== null).length;
    console.log(`Applied migrations: ${appliedCount}`);

    const relationshipsValid =
      demoMatch.teamAId !== demoMatch.teamBId &&
      demoMatch.teamA._count.players === 11 &&
      demoMatch.teamB._count.players === 11 &&
      teamCount >= 2 &&
      playerCount >= 22;

    if (!relationshipsValid) {
      console.log('Team relationships: INVALID');
      console.log('Database verification: FAILED');
      process.exitCode = 1;
      return;
    }

    console.log('Team relationships: VALID');
    console.log('Database verification: PASSED');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown database error';
    console.error('Database connection: FAILED');
    console.error(`Reason: ${message}`);
    console.log('Database verification: FAILED');
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

void checkDatabase();
