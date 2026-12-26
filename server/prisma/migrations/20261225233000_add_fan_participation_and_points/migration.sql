-- Additive non-destructive migration: free fan participation records and non-redeemable points ledger.
CREATE TYPE "ParticipationType" AS ENUM ('MATCH_CHECK_IN', 'INNINGS_ENGAGEMENT');

CREATE TABLE "fan_participations" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "matchCycleId" TEXT NOT NULL,
    "type" "ParticipationType" NOT NULL,
    "referenceKey" TEXT NOT NULL,
    "pointsAwarded" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fan_participations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fan_participations_points_nonneg_chk" CHECK ("pointsAwarded" >= 0)
);

CREATE TABLE "fan_point_ledger" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "matchCycleId" TEXT NOT NULL,
    "participationId" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fan_point_ledger_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fan_point_ledger_points_nonneg_chk" CHECK ("points" >= 0)
);

CREATE UNIQUE INDEX "fan_participations_userId_matchCycleId_type_referenceKey_key" ON "fan_participations"("userId", "matchCycleId", "type", "referenceKey");
CREATE INDEX "fan_participations_matchId_matchCycleId_idx" ON "fan_participations"("matchId", "matchCycleId");
CREATE INDEX "fan_participations_matchCycleId_userId_idx" ON "fan_participations"("matchCycleId", "userId");
CREATE INDEX "fan_participations_userId_matchId_createdAt_idx" ON "fan_participations"("userId", "matchId", "createdAt");

CREATE UNIQUE INDEX "fan_point_ledger_participationId_key" ON "fan_point_ledger"("participationId");
CREATE INDEX "fan_point_ledger_matchId_userId_idx" ON "fan_point_ledger"("matchId", "userId");
CREATE INDEX "fan_point_ledger_matchCycleId_userId_idx" ON "fan_point_ledger"("matchCycleId", "userId");
CREATE INDEX "fan_point_ledger_userId_createdAt_idx" ON "fan_point_ledger"("userId", "createdAt");

ALTER TABLE "fan_participations" ADD CONSTRAINT "fan_participations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fan_participations" ADD CONSTRAINT "fan_participations_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fan_participations" ADD CONSTRAINT "fan_participations_matchCycleId_fkey" FOREIGN KEY ("matchCycleId") REFERENCES "match_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "fan_point_ledger" ADD CONSTRAINT "fan_point_ledger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fan_point_ledger" ADD CONSTRAINT "fan_point_ledger_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fan_point_ledger" ADD CONSTRAINT "fan_point_ledger_matchCycleId_fkey" FOREIGN KEY ("matchCycleId") REFERENCES "match_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fan_point_ledger" ADD CONSTRAINT "fan_point_ledger_participationId_fkey" FOREIGN KEY ("participationId") REFERENCES "fan_participations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
