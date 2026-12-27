-- Phase 11E.2: Additive-only durable PostgreSQL AI budget accounting
-- and per-innings duplicate inference claim guard.
-- Does NOT modify, rename, or delete any existing table or record.

CREATE TABLE "ai_daily_budgets" (
    "feature" TEXT NOT NULL,
    "utcDate" TEXT NOT NULL,
    "usedNeurons" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "backoffUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_daily_budgets_pkey" PRIMARY KEY ("feature","utcDate"),
    CONSTRAINT "ai_daily_budgets_usedNeurons_non_negative" CHECK ("usedNeurons" >= 0)
);

CREATE TABLE "ai_inference_claims" (
    "claimKey" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CLAIMED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_inference_claims_pkey" PRIMARY KEY ("claimKey"),
    CONSTRAINT "ai_inference_claims_status_check" CHECK ("status" IN ('CLAIMED', 'COMPLETED', 'FAILED'))
);

CREATE INDEX "ai_inference_claims_feature_createdAt_idx" ON "ai_inference_claims"("feature", "createdAt");
