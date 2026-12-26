-- Additive non-destructive migration: Official M4 free over predictions and immutable points ledger.
CREATE TYPE "PredictionBucket" AS ENUM ('RANGE_0_5', 'RANGE_6_10', 'RANGE_11_PLUS');
CREATE TYPE "PredictionStatus" AS ENUM ('PENDING', 'SCORED', 'VOID');

CREATE TABLE "predictions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "matchCycleId" TEXT NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "bucket" "PredictionBucket" NOT NULL,
    "status" "PredictionStatus" NOT NULL DEFAULT 'PENDING',
    "actualRuns" INTEGER,
    "actualBucket" "PredictionBucket",
    "pointsAwarded" INTEGER NOT NULL DEFAULT 0,
    "scoredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "predictions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "predictions_innings_chk" CHECK ("innings" IN (1, 2)),
    CONSTRAINT "predictions_over_chk" CHECK ("over" >= 1),
    CONSTRAINT "predictions_points_nonneg_chk" CHECK ("pointsAwarded" >= 0),
    CONSTRAINT "predictions_actual_runs_nonneg_chk" CHECK ("actualRuns" IS NULL OR "actualRuns" >= 0)
);

CREATE TABLE "prediction_point_ledger" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "matchCycleId" TEXT NOT NULL,
    "predictionId" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prediction_point_ledger_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "prediction_point_ledger_points_nonneg_chk" CHECK ("points" >= 0)
);

CREATE UNIQUE INDEX "predictions_userId_matchCycleId_innings_over_key" ON "predictions"("userId", "matchCycleId", "innings", "over");
CREATE INDEX "predictions_matchId_matchCycleId_innings_over_status_idx" ON "predictions"("matchId", "matchCycleId", "innings", "over", "status");
CREATE INDEX "predictions_userId_matchId_createdAt_idx" ON "predictions"("userId", "matchId", "createdAt");

CREATE UNIQUE INDEX "prediction_point_ledger_predictionId_key" ON "prediction_point_ledger"("predictionId");
CREATE INDEX "prediction_point_ledger_matchId_userId_idx" ON "prediction_point_ledger"("matchId", "userId");
CREATE INDEX "prediction_point_ledger_matchCycleId_userId_idx" ON "prediction_point_ledger"("matchCycleId", "userId");
CREATE INDEX "prediction_point_ledger_userId_createdAt_idx" ON "prediction_point_ledger"("userId", "createdAt");

ALTER TABLE "predictions" ADD CONSTRAINT "predictions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_matchCycleId_fkey" FOREIGN KEY ("matchCycleId") REFERENCES "match_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "prediction_point_ledger" ADD CONSTRAINT "prediction_point_ledger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prediction_point_ledger" ADD CONSTRAINT "prediction_point_ledger_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prediction_point_ledger" ADD CONSTRAINT "prediction_point_ledger_matchCycleId_fkey" FOREIGN KEY ("matchCycleId") REFERENCES "match_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prediction_point_ledger" ADD CONSTRAINT "prediction_point_ledger_predictionId_fkey" FOREIGN KEY ("predictionId") REFERENCES "predictions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
