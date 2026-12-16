// What: the quota check that runs before every paid AI request. Each of the
//   four products has its own plan (basis, plus, pro) and its own expiry date
//   on the user record, and each limit map uses null for "unlimited".
// Why it is interesting: a one-character bug. `limits[plan] ?? 3` turns
//   Pro's `null` into 3, so Pro subscribers would silently get the free limit.
//   The helper uses `in` instead, and an expired plan falls back to basis
//   instead of keeping paid limits.
// Excerpt, trimmed for reading. Limit values replaced with placeholders.
// From src/lib/plan-limits.ts and src/app/api/apply-master/route.ts.

// ── plan-limits.ts ──────────────────────────────────────────────────────────
/**
 * Safe lookup for plan limits.
 *
 * In every limit map `null` explicitly means "unlimited" (typical for Pro):
 *
 *   const APPLY_MASTER_LIMITS = { basis: N, plus: M, pro: null };
 *
 * A direct lookup with `??` hides a bug:
 *
 *   const limit = APPLY_MASTER_LIMITS[plan] ?? N;   // Pro → N instead of null
 *
 * because `null ?? N` evaluates to `N`. Pro users would land on the Basis
 * limit, unnoticed in production.
 *
 * Never write `?? defaultLimit` directly on a limit lookup again.
 *
 * @param defaultLimit  Returned when `plan` is NOT in the map (for example an
 *                      unknown value in the database). Should be the strictest
 *                      limit.
 */
export function getPlanLimit(
  limits: Record<string, number | null>,
  plan: string,
  defaultLimit: number | null
): number | null {
  return plan in limits ? limits[plan] : defaultLimit;
}

/** `true` when the limit is exceeded. `null` (unlimited) is never exceeded. */
export function isLimitExceeded(used: number, limit: number | null): boolean {
  return limit !== null && used >= limit;
}

// ── apply-master/route.ts ───────────────────────────────────────────────────
export const APPLY_MASTER_LIMITS: Record<string, number | null> = {
  basis: APPLY_MASTER_MONTHLY_LIMIT,
  plus: APPLY_MASTER_PLUS_MONTHLY,
  pro: APPLY_MASTER_PRO_MONTHLY, // null
};

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Nicht eingeloggt." }, { status: 401 });
  }
  const userId = session.user.id;

  // Per-product plan: a user can be on Pro for Apply Master and on Basis
  // for Thesis Companion at the same time.
  const userRecord = await prisma.user.findUnique({
    where: { id: userId },
    select: { amPlan: true, amPlanValidUntil: true },
  });
  const now = new Date();
  const amPlan = userRecord?.amPlan ?? "basis";
  const isPlanActive =
    amPlan === "basis" ||
    (!!userRecord?.amPlanValidUntil && userRecord.amPlanValidUntil > now);
  const activePlan = isPlanActive ? amPlan : "basis";
  const monthlyLimit = getPlanLimit(APPLY_MASTER_LIMITS, activePlan, APPLY_MASTER_MONTHLY_LIMIT);

  // Usage is counted from the log, not from a cached counter.
  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);
  const usedThisMonth = await prisma.usageLog.count({
    where: { userId, toolId: "apply-master", createdAt: { gte: startOfMonth } },
  });

  if (isLimitExceeded(usedThisMonth, monthlyLimit)) {
    return NextResponse.json(
      { error: `Monatliches Limit erreicht. …`, limitReached: true },
      { status: 429 }
    );
  }

  // … build prompts, run the attempt ladder (see attempt-ladder.ts).
  // A usage row is written only after a complete result exists.
}
