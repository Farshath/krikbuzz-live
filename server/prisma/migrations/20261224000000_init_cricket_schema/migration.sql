-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('FAN', 'ADMIN');

-- CreateEnum
CREATE TYPE "PlayerRole" AS ENUM ('BATTER', 'BOWLER', 'ALL_ROUNDER', 'WICKET_KEEPER');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('SCHEDULED', 'LIVE', 'INNINGS_BREAK', 'COMPLETED');

-- CreateEnum
CREATE TYPE "InningsStatus" AS ENUM ('NOT_STARTED', 'LIVE', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ExtraType" AS ENUM ('NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE');

-- CreateEnum
CREATE TYPE "WicketType" AS ENUM ('BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED', 'HIT_WICKET', 'RETIRED_OUT', 'OBSTRUCTING_FIELD', 'TIMED_OUT', 'HANDLED_BALL');

-- CreateEnum
CREATE TYPE "ModerationStatus" AS ENUM ('PENDING', 'APPROVED', 'FLAGGED', 'REMOVED');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'FAN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teams" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shortName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "players" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "role" "PlayerRole" NOT NULL,
    "battingStyle" TEXT NOT NULL,
    "bowlingStyle" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "players_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matches" (
    "id" TEXT NOT NULL,
    "teamAId" TEXT NOT NULL,
    "teamBId" TEXT NOT NULL,
    "venue" TEXT NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'SCHEDULED',
    "format" TEXT NOT NULL DEFAULT 'T20',
    "oversPerInnings" INTEGER NOT NULL DEFAULT 20,
    "currentInnings" INTEGER NOT NULL DEFAULT 1,
    "lastSequence" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "match_cycles" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "cycleNumber" INTEGER NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'SCHEDULED',
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "match_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "innings" (
    "id" TEXT NOT NULL,
    "matchCycleId" TEXT NOT NULL,
    "inningsNumber" INTEGER NOT NULL,
    "battingTeamId" TEXT NOT NULL,
    "bowlingTeamId" TEXT NOT NULL,
    "totalRuns" INTEGER NOT NULL DEFAULT 0,
    "wickets" INTEGER NOT NULL DEFAULT 0,
    "legalBalls" INTEGER NOT NULL DEFAULT 0,
    "target" INTEGER,
    "status" "InningsStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "innings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "balls" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "inningsId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "overNumber" INTEGER NOT NULL,
    "ballNumber" INTEGER NOT NULL,
    "strikerId" TEXT NOT NULL,
    "nonStrikerId" TEXT NOT NULL,
    "bowlerId" TEXT NOT NULL,
    "batterRuns" INTEGER NOT NULL DEFAULT 0,
    "extraRuns" INTEGER NOT NULL DEFAULT 0,
    "extraType" "ExtraType" NOT NULL DEFAULT 'NONE',
    "totalRuns" INTEGER NOT NULL DEFAULT 0,
    "isLegal" BOOLEAN NOT NULL DEFAULT true,
    "isWicket" BOOLEAN NOT NULL DEFAULT false,
    "wicketType" "WicketType",
    "dismissedPlayerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "balls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commentaries" (
    "id" TEXT NOT NULL,
    "ballId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commentaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "moderationStatus" "ModerationStatus" NOT NULL DEFAULT 'APPROVED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "innings_summaries" (
    "id" TEXT NOT NULL,
    "inningsId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "highlights" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "innings_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "teams_shortName_key" ON "teams"("shortName");

-- CreateIndex
CREATE INDEX "teams_name_idx" ON "teams"("name");

-- CreateIndex
CREATE INDEX "players_teamId_role_idx" ON "players"("teamId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "players_teamId_name_key" ON "players"("teamId", "name");

-- CreateIndex
CREATE INDEX "matches_status_idx" ON "matches"("status");

-- CreateIndex
CREATE INDEX "matches_teamAId_idx" ON "matches"("teamAId");

-- CreateIndex
CREATE INDEX "matches_teamBId_idx" ON "matches"("teamBId");

-- CreateIndex
CREATE INDEX "match_cycles_matchId_status_idx" ON "match_cycles"("matchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "match_cycles_matchId_cycleNumber_key" ON "match_cycles"("matchId", "cycleNumber");

-- CreateIndex
CREATE INDEX "innings_matchCycleId_status_idx" ON "innings"("matchCycleId", "status");

-- CreateIndex
CREATE INDEX "innings_battingTeamId_idx" ON "innings"("battingTeamId");

-- CreateIndex
CREATE INDEX "innings_bowlingTeamId_idx" ON "innings"("bowlingTeamId");

-- CreateIndex
CREATE UNIQUE INDEX "innings_matchCycleId_inningsNumber_key" ON "innings"("matchCycleId", "inningsNumber");

-- CreateIndex
CREATE INDEX "balls_inningsId_seq_idx" ON "balls"("inningsId", "seq");

-- CreateIndex
CREATE INDEX "balls_strikerId_idx" ON "balls"("strikerId");

-- CreateIndex
CREATE INDEX "balls_bowlerId_idx" ON "balls"("bowlerId");

-- CreateIndex
CREATE INDEX "balls_dismissedPlayerId_idx" ON "balls"("dismissedPlayerId");

-- CreateIndex
CREATE UNIQUE INDEX "balls_matchId_seq_key" ON "balls"("matchId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "commentaries_ballId_key" ON "commentaries"("ballId");

-- CreateIndex
CREATE INDEX "chat_messages_matchId_createdAt_idx" ON "chat_messages"("matchId", "createdAt");

-- CreateIndex
CREATE INDEX "chat_messages_userId_createdAt_idx" ON "chat_messages"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "innings_summaries_inningsId_key" ON "innings_summaries"("inningsId");

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_teamAId_fkey" FOREIGN KEY ("teamAId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_teamBId_fkey" FOREIGN KEY ("teamBId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_cycles" ADD CONSTRAINT "match_cycles_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "innings" ADD CONSTRAINT "innings_matchCycleId_fkey" FOREIGN KEY ("matchCycleId") REFERENCES "match_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "innings" ADD CONSTRAINT "innings_battingTeamId_fkey" FOREIGN KEY ("battingTeamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "innings" ADD CONSTRAINT "innings_bowlingTeamId_fkey" FOREIGN KEY ("bowlingTeamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "innings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_strikerId_fkey" FOREIGN KEY ("strikerId") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_nonStrikerId_fkey" FOREIGN KEY ("nonStrikerId") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_bowlerId_fkey" FOREIGN KEY ("bowlerId") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_dismissedPlayerId_fkey" FOREIGN KEY ("dismissedPlayerId") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commentaries" ADD CONSTRAINT "commentaries_ballId_fkey" FOREIGN KEY ("ballId") REFERENCES "balls"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "innings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- PostgreSQL CHECK Constraints & Cross-Table Invariants (Reviewed Migration SQL)
-- ---------------------------------------------------------------------------

-- Ensure stored user emails are normalized (trimmed and lowercase).
ALTER TABLE "users"
    ADD CONSTRAINT "users_email_normalized_chk"
    CHECK ("email" = lower(btrim("email")) AND char_length(btrim("email")) > 0);

-- Prevent a match from referencing the same team twice, and enforce non-negative counters.
ALTER TABLE "matches"
    ADD CONSTRAINT "matches_distinct_teams_chk"
    CHECK ("teamAId" <> "teamBId"),
    ADD CONSTRAINT "matches_overs_positive_chk"
    CHECK ("oversPerInnings" > 0),
    ADD CONSTRAINT "matches_current_innings_positive_chk"
    CHECK ("currentInnings" >= 1),
    ADD CONSTRAINT "matches_last_sequence_non_negative_chk"
    CHECK ("lastSequence" >= 0);

-- Match cycles start at 1.
ALTER TABLE "match_cycles"
    ADD CONSTRAINT "match_cycles_number_positive_chk"
    CHECK ("cycleNumber" >= 1);

-- Innings invariants: two innings per standard match, distinct teams, non-negative stats.
ALTER TABLE "innings"
    ADD CONSTRAINT "innings_number_valid_chk"
    CHECK ("inningsNumber" IN (1, 2)),
    ADD CONSTRAINT "innings_distinct_teams_chk"
    CHECK ("battingTeamId" <> "bowlingTeamId"),
    ADD CONSTRAINT "innings_total_runs_non_negative_chk"
    CHECK ("totalRuns" >= 0),
    ADD CONSTRAINT "innings_wickets_range_chk"
    CHECK ("wickets" >= 0 AND "wickets" <= 10),
    ADD CONSTRAINT "innings_legal_balls_non_negative_chk"
    CHECK ("legalBalls" >= 0),
    ADD CONSTRAINT "innings_target_positive_chk"
    CHECK ("target" IS NULL OR "target" > 0);

-- Ball invariants: sequence > 0, non-negative runs, totalRuns = batterRuns + extraRuns,
-- wides/no-balls must be illegal, wicket metadata must match isWicket, striker <> nonStriker.
ALTER TABLE "balls"
    ADD CONSTRAINT "balls_seq_positive_chk"
    CHECK ("seq" > 0),
    ADD CONSTRAINT "balls_over_non_negative_chk"
    CHECK ("overNumber" >= 0),
    ADD CONSTRAINT "balls_number_non_negative_chk"
    CHECK ("ballNumber" >= 0),
    ADD CONSTRAINT "balls_batter_runs_non_negative_chk"
    CHECK ("batterRuns" >= 0),
    ADD CONSTRAINT "balls_extra_runs_non_negative_chk"
    CHECK ("extraRuns" >= 0),
    ADD CONSTRAINT "balls_total_runs_sum_chk"
    CHECK ("totalRuns" = "batterRuns" + "extraRuns"),
    ADD CONSTRAINT "balls_legality_matches_extra_chk"
    CHECK (
        ("extraType" IN ('WIDE', 'NO_BALL') AND "isLegal" = false)
        OR ("extraType" IN ('NONE', 'BYE', 'LEG_BYE') AND "isLegal" = true)
    ),
    ADD CONSTRAINT "balls_wicket_details_chk"
    CHECK (
        ("isWicket" = false AND "wicketType" IS NULL AND "dismissedPlayerId" IS NULL)
        OR ("isWicket" = true AND "wicketType" IS NOT NULL AND "dismissedPlayerId" IS NOT NULL)
    ),
    ADD CONSTRAINT "balls_distinct_batters_chk"
    CHECK ("strikerId" <> "nonStrikerId");

-- Chat messages must contain non-whitespace text.
ALTER TABLE "chat_messages"
    ADD CONSTRAINT "chat_messages_non_empty_text_chk"
    CHECK (char_length(btrim("text")) > 0);

-- Trigger ensuring every ball's innings belongs to a match cycle of the same match.
CREATE OR REPLACE FUNCTION "ensure_ball_innings_matches_match"()
RETURNS TRIGGER AS $$
DECLARE
    innings_match_id TEXT;
BEGIN
    SELECT mc."matchId"
      INTO innings_match_id
      FROM "innings" i
      JOIN "match_cycles" mc ON mc."id" = i."matchCycleId"
     WHERE i."id" = NEW."inningsId";

    IF innings_match_id IS NULL OR innings_match_id <> NEW."matchId" THEN
        RAISE EXCEPTION 'Ball inningsId (%) does not belong to matchId (%)', NEW."inningsId", NEW."matchId";
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "balls_ensure_innings_match_trg"
BEFORE INSERT OR UPDATE OF "matchId", "inningsId" ON "balls"
FOR EACH ROW
EXECUTE FUNCTION "ensure_ball_innings_matches_match"();

