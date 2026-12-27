import { getPrismaClient } from '../../config/database';
import { getUtcDateKey } from '../commentary/dailyBudget';

export type BudgetDenialReason =
  | 'budget_exhausted'
  | 'backoff_active'
  | 'storage_unavailable'
  | 'already_claimed'
  | 'invalid_reservation';

export interface DurableBudgetReservation {
  allowed: boolean;
  reason?: BudgetDenialReason;
  reservedNeurons: number;
  utcDate: string;
  reconcile: (actualNeurons: number) => Promise<void>;
  release: () => Promise<void>;
  markClaimCompleted: () => Promise<void>;
  markClaimFailed: () => Promise<void>;
}

export interface AiBudgetStore {
  tryReserveAndClaim(input: {
    feature: string;
    claimKey: string;
    utcDate: string;
    estimatedNeurons: number;
    dailyLimit: number;
    now: Date;
  }): Promise<{ allowed: boolean; reason?: BudgetDenialReason }>;
  reconcileUsage(input: {
    feature: string;
    utcDate: string;
    reservedNeurons: number;
    actualNeurons: number;
  }): Promise<void>;
  releaseUsage(input: {
    feature: string;
    utcDate: string;
    reservedNeurons: number;
  }): Promise<void>;
  recordBackoff(input: { feature: string; utcDate: string; backoffUntil: Date }): Promise<void>;
  updateClaimStatus(claimKey: string, status: 'COMPLETED' | 'FAILED'): Promise<void>;
}

/**
 * Default PostgreSQL-backed store using parameterized raw SQL for atomic
 * compare-and-reserve without holding a transaction open during AI inference.
 */
export function createPrismaAiBudgetStore(): AiBudgetStore {
  return {
    async tryReserveAndClaim({ feature, claimKey, utcDate, estimatedNeurons, dailyLimit, now }) {
      const prisma = getPrismaClient();

      // Single short atomic transaction: claim FIRST, then reserve budget.
      // - Duplicate claim returns immediately without touching budget.
      // - Failed reservation throws sentinel rollback so no orphaned claim remains.
      // - Never holds a DB transaction open during external AI inference.
      class RollbackDenial extends Error {
        constructor(readonly reason: BudgetDenialReason) {
          super(reason);
        }
      }

      try {
        await prisma.$transaction(async (tx) => {
          // 1. Atomic per-innings claim check (prevents duplicate cloud calls across restarts/deploys).
          const claimed = await tx.$queryRaw<Array<{ claimKey: string }>>`
            INSERT INTO "ai_inference_claims" ("claimKey", "feature", "status", "createdAt", "updatedAt")
            VALUES (${claimKey}, ${feature}, 'CLAIMED', ${now}, ${now})
            ON CONFLICT ("claimKey") DO NOTHING
            RETURNING "claimKey"
          `;
          if (claimed.length === 0) {
            throw new RollbackDenial('already_claimed');
          }

          // 2. Ensure today's UTC budget row exists (idempotent).
          await tx.$executeRaw`
            INSERT INTO "ai_daily_budgets" ("feature", "utcDate", "usedNeurons", "createdAt", "updatedAt")
            VALUES (${feature}, ${utcDate}, 0, ${now}, ${now})
            ON CONFLICT ("feature", "utcDate") DO NOTHING
          `;

          // 3. Atomic compare-and-reserve checking backoff and daily cap.
          const reserved = await tx.$queryRaw<Array<{ usedNeurons: number }>>`
            UPDATE "ai_daily_budgets"
            SET "usedNeurons" = "usedNeurons" + ${estimatedNeurons},
                "updatedAt" = ${now}
            WHERE "feature" = ${feature}
              AND "utcDate" = ${utcDate}
              AND ("backoffUntil" IS NULL OR "backoffUntil" <= ${now})
              AND ("usedNeurons" + ${estimatedNeurons}) <= ${dailyLimit}
            RETURNING "usedNeurons"
          `;
          if (reserved.length === 0) {
            const current = await tx.$queryRaw<Array<{ backoffUntil: Date | null }>>`
              SELECT "backoffUntil"
              FROM "ai_daily_budgets"
              WHERE "feature" = ${feature} AND "utcDate" = ${utcDate}
              LIMIT 1
            `;
            const inBackoff =
              current.length > 0 &&
              current[0].backoffUntil !== null &&
              current[0].backoffUntil.getTime() > now.getTime();
            throw new RollbackDenial(inBackoff ? 'backoff_active' : 'budget_exhausted');
          }
        });
        return { allowed: true };
      } catch (error) {
        if (error instanceof RollbackDenial) {
          return { allowed: false, reason: error.reason };
        }
        throw error;
      }
    },

    async reconcileUsage({ feature, utcDate, reservedNeurons, actualNeurons }) {
      const delta = Math.max(0, actualNeurons) - Math.max(0, reservedNeurons);
      if (delta === 0) return;
      const prisma = getPrismaClient();
      await prisma.$executeRaw`
        UPDATE "ai_daily_budgets"
        SET "usedNeurons" = GREATEST(0, "usedNeurons" + ${delta}),
            "updatedAt" = NOW()
        WHERE "feature" = ${feature} AND "utcDate" = ${utcDate}
      `;
    },

    async releaseUsage({ feature, utcDate, reservedNeurons }) {
      const amount = Math.max(0, reservedNeurons);
      if (amount === 0) return;
      const prisma = getPrismaClient();
      await prisma.$executeRaw`
        UPDATE "ai_daily_budgets"
        SET "usedNeurons" = GREATEST(0, "usedNeurons" - ${amount}),
            "updatedAt" = NOW()
        WHERE "feature" = ${feature} AND "utcDate" = ${utcDate}
      `;
    },

    async recordBackoff({ feature, utcDate, backoffUntil }) {
      const prisma = getPrismaClient();
      await prisma.$executeRaw`
        INSERT INTO "ai_daily_budgets" ("feature", "utcDate", "usedNeurons", "backoffUntil", "createdAt", "updatedAt")
        VALUES (${feature}, ${utcDate}, 0, ${backoffUntil}, NOW(), NOW())
        ON CONFLICT ("feature", "utcDate")
        DO UPDATE SET "backoffUntil" = ${backoffUntil}, "updatedAt" = NOW()
      `;
    },

    async updateClaimStatus(claimKey, status) {
      const prisma = getPrismaClient();
      await prisma.$executeRaw`
        UPDATE "ai_inference_claims"
        SET "status" = ${status},
            "updatedAt" = NOW()
        WHERE "claimKey" = ${claimKey}
      `;
    },
  };
}

/**
 * Durable PostgreSQL-backed daily neuron budget + duplicate claim guard.
 *
 * Guarantees:
 * - Never holds a database transaction open during external AI calls.
 * - Fails closed (`storage_unavailable`) if PostgreSQL or the budget tables are unavailable.
 * - Never silently falls back to an in-memory budget in production.
 * - Enforces at most one AI inference attempt per `claimKey` across restarts and deploys.
 */
export class DurablePostgresAiBudget {
  private readonly feature: string;
  private readonly dailyLimit: number;
  private readonly store: AiBudgetStore;
  private readonly nowFn: () => Date;

  constructor(options: {
    feature: string;
    dailyLimit: number;
    store?: AiBudgetStore;
    nowFn?: () => Date;
  }) {
    this.feature = options.feature;
    this.dailyLimit = Math.max(0, options.dailyLimit);
    this.store = options.store ?? createPrismaAiBudgetStore();
    this.nowFn = options.nowFn ?? (() => new Date());
  }

  async recordRateLimitBackoff(durationMs = 5 * 60_000): Promise<void> {
    const now = this.nowFn();
    const utcDate = getUtcDateKey(now);
    const backoffUntil = new Date(now.getTime() + Math.max(1_000, durationMs));
    try {
      await this.store.recordBackoff({ feature: this.feature, utcDate, backoffUntil });
    } catch {
      // Fail silently — next reservation attempt will fail closed if DB is unavailable.
    }
  }

  async tryReserveForClaim(
    claimKey: string,
    estimatedNeurons: number,
  ): Promise<DurableBudgetReservation> {
    const now = this.nowFn();
    const utcDate = getUtcDateKey(now);
    const noop = async (): Promise<void> => undefined;

    if (!Number.isFinite(estimatedNeurons) || estimatedNeurons < 0) {
      return {
        allowed: false,
        reason: 'invalid_reservation',
        reservedNeurons: 0,
        utcDate,
        reconcile: noop,
        release: noop,
        markClaimCompleted: noop,
        markClaimFailed: noop,
      };
    }

    const reserve = estimatedNeurons;

    if (reserve > this.dailyLimit) {
      return {
        allowed: false,
        reason: 'budget_exhausted',
        reservedNeurons: 0,
        utcDate,
        reconcile: noop,
        release: noop,
        markClaimCompleted: noop,
        markClaimFailed: noop,
      };
    }

    try {
      const outcome = await this.store.tryReserveAndClaim({
        feature: this.feature,
        claimKey,
        utcDate,
        estimatedNeurons: reserve,
        dailyLimit: this.dailyLimit,
        now,
      });

      if (!outcome.allowed) {
        return {
          allowed: false,
          reason: outcome.reason ?? 'budget_exhausted',
          reservedNeurons: 0,
          utcDate,
          reconcile: noop,
          release: noop,
          markClaimCompleted: noop,
          markClaimFailed: noop,
        };
      }

      let settled = false;
      return {
        allowed: true,
        reservedNeurons: reserve,
        utcDate,
        reconcile: async (actualNeurons: number) => {
          if (settled || !Number.isFinite(actualNeurons) || actualNeurons < 0) return;
          settled = true;
          try {
            await this.store.reconcileUsage({
              feature: this.feature,
              utcDate,
              reservedNeurons: reserve,
              actualNeurons,
            });
          } catch {
            // Conservative reservation already deducted — safe on transient DB error.
          }
        },
        release: async () => {
          if (settled) return;
          settled = true;
          try {
            await this.store.releaseUsage({
              feature: this.feature,
              utcDate,
              reservedNeurons: reserve,
            });
          } catch {
            // Conservative: keeping reserved neurons prevents accidental overspend.
          }
        },
        markClaimCompleted: async () => {
          try {
            await this.store.updateClaimStatus(claimKey, 'COMPLETED');
          } catch {
            // Claim already exists as CLAIMED, so duplicate inference stays blocked.
          }
        },
        markClaimFailed: async () => {
          try {
            await this.store.updateClaimStatus(claimKey, 'FAILED');
          } catch {
            // Claim already exists as CLAIMED, so duplicate inference stays blocked.
          }
        },
      };
    } catch {
      // Fail closed on missing table, connectivity loss, or query error.
      return {
        allowed: false,
        reason: 'storage_unavailable',
        reservedNeurons: 0,
        utcDate,
        reconcile: noop,
        release: noop,
        markClaimCompleted: noop,
        markClaimFailed: noop,
      };
    }
  }
}
