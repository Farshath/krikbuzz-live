-- AlterTable: matches
ALTER TABLE "matches"
    ADD COLUMN "lastDeliveryAt" TIMESTAMP(3);

-- AlterTable: match_cycles
ALTER TABLE "match_cycles"
    ADD COLUMN "result" TEXT,
    ADD COLUMN "winnerTeamId" TEXT;

-- AlterTable: innings
ALTER TABLE "innings"
    ADD COLUMN "strikerId" TEXT,
    ADD COLUMN "nonStrikerId" TEXT,
    ADD COLUMN "currentBowlerId" TEXT,
    ADD COLUMN "isFreeHit" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable: balls
ALTER TABLE "balls"
    ADD COLUMN "isFreeHit" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "scoreRunsAfter" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "scoreWicketsAfter" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "scoreLegalBallsAfter" INTEGER NOT NULL DEFAULT 0;

-- AddForeignKey
ALTER TABLE "match_cycles"
    ADD CONSTRAINT "match_cycles_winnerTeamId_fkey"
    FOREIGN KEY ("winnerTeamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "innings"
    ADD CONSTRAINT "innings_strikerId_fkey"
    FOREIGN KEY ("strikerId") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "innings"
    ADD CONSTRAINT "innings_nonStrikerId_fkey"
    FOREIGN KEY ("nonStrikerId") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "innings"
    ADD CONSTRAINT "innings_currentBowlerId_fkey"
    FOREIGN KEY ("currentBowlerId") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Add non-negative and distinct-batter CHECK constraints for new simulator state columns.
ALTER TABLE "innings"
    ADD CONSTRAINT "innings_distinct_active_batters_chk"
    CHECK (
        "strikerId" IS NULL
        OR "nonStrikerId" IS NULL
        OR "strikerId" <> "nonStrikerId"
    );

ALTER TABLE "balls"
    ADD CONSTRAINT "balls_score_after_non_negative_chk"
    CHECK (
        "scoreRunsAfter" >= 0
        AND "scoreWicketsAfter" >= 0
        AND "scoreWicketsAfter" <= 10
        AND "scoreLegalBallsAfter" >= 0
    );
