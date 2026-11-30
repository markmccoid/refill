import {
  type BottleLike,
  type BottleState,
  type GroupLedgerState,
  getDaysLeft,
  getEffectiveGroupRate,
  getSpendRatePerDay,
  isBottleAvailable,
} from "./supplement-utils";

export interface GroupManageSupplementLike {
  _id: string;
  name: string;
  brand?: string;
  form?: string;
  jarSize?: number;
}

export type InactiveReason = "paused" | "auto-drained" | "finished";

export interface ActiveGroupMember<
  S extends GroupManageSupplementLike = GroupManageSupplementLike,
  B extends BottleLike = BottleLike,
> {
  supplement: S;
  bottles: BottleState<B & { supplementId: string }>[];
  openBottles: BottleState<B & { supplementId: string }>[];
  openRemaining: number;
  openCapacity: number;
  effectiveRatePerDay: number;
  effectiveWeeklyRate: number;
  openDaysLeft: number;
  sealedCount: number;
  incomingCount: number;
  nextIncomingAt: number | null;
}

export interface SealedGroupMember<
  S extends GroupManageSupplementLike = GroupManageSupplementLike,
  B extends BottleLike = BottleLike,
> {
  supplement: S;
  bottles: BottleState<B & { supplementId: string }>[];
  sealedBottles: BottleState<B & { supplementId: string }>[];
  incomingBottles: BottleState<B & { supplementId: string }>[];
  sealedTotalRemaining: number;
  incomingTotalRemaining: number;
  nextIncomingAt: number | null;
  lastWeeklyRate: number | null;
}

export interface InactiveGroupMember<
  S extends GroupManageSupplementLike = GroupManageSupplementLike,
  B extends BottleLike = BottleLike,
> {
  supplement: S;
  bottles: BottleState<B & { supplementId: string }>[];
  inactiveAt: number | null;
  inactiveReason: InactiveReason;
  recoverableBottle: BottleState<B & { supplementId: string }> | null;
  lastWeeklyRate: number | null;
  sealedBackupCount: number;
}

export interface ClassifiedGroupMembers<
  S extends GroupManageSupplementLike = GroupManageSupplementLike,
  B extends BottleLike = BottleLike,
> {
  active: ActiveGroupMember<S, B>[];
  sealed: SealedGroupMember<S, B>[];
  inactive: InactiveGroupMember<S, B>[];
}

export interface GroupManageKpis {
  activeCount: number;
  sealedMemberCount: number;
  inactiveMemberCount: number;
  totalMembers: number;
  totalBottles: number;
  nonEmptyBottles: number;
  openRemaining: number;
  sealedRemaining: number;
  incomingRemaining: number;
  totalWeeklyRate: number;
  avgOpenCostPerUnit: number;
  monthlySpend: number;
}

function pickMostRecentBottle<B extends BottleLike>(
  states: BottleState<B & { supplementId: string }>[],
  primaryTimestamp: (s: BottleState<B & { supplementId: string }>) => number
): BottleState<B & { supplementId: string }> | null {
  if (states.length === 0) return null;
  return [...states].sort((a, b) => {
    const diff = primaryTimestamp(b) - primaryTimestamp(a);
    if (diff !== 0) return diff;
    return b.bottle.purchasedAt - a.bottle.purchasedAt;
  })[0];
}

function getBottleLastRate<B extends BottleLike>(
  s: BottleState<B & { supplementId: string }> | null
): number | null {
  if (!s) return null;
  return s.bottle.lastPillsPerWeek ?? s.bottle.pinnedPillsPerWeek ?? null;
}

export function classifyGroupMembers<
  S extends GroupManageSupplementLike,
  B extends BottleLike,
>(
  members: { supplement: S; bottles: B[] }[],
  ledger: GroupLedgerState<B>,
  groupRatePerDay: number,
  isManual: boolean,
  now: number = Date.now()
): ClassifiedGroupMembers<S, B> {
  const active: ActiveGroupMember<S, B>[] = [];
  const sealed: SealedGroupMember<S, B>[] = [];
  const inactive: InactiveGroupMember<S, B>[] = [];

  const totalOpenCount =
    ledger.openBottleIds.length > 0
      ? ledger.openBottleIds.length
      : ledger.states.filter((s) => s.isOpen && s.remaining > 0).length;

  for (const member of members) {
    const memberBottles = ledger.states.filter(
      (s) => s.bottle.supplementId === member.supplement._id
    );
    const openBottles = memberBottles.filter((s) => s.isOpen && s.remaining > 0);

    if (openBottles.length > 0) {
      const openRemaining = openBottles.reduce((sum, s) => sum + s.remaining, 0);
      const openCapacity = openBottles.reduce(
        (sum, s) => sum + s.bottle.count,
        0
      );
      const effectiveRatePerDay = ledger.usesPerBottleRates
        ? openBottles.reduce((sum, s) => sum + (s.ratePerDay ?? 0), 0)
        : isManual
          ? totalOpenCount > 0
            ? (openBottles.length / totalOpenCount) * groupRatePerDay
            : 0
          : groupRatePerDay;
      const effectiveWeeklyRate = effectiveRatePerDay * 7;
      const openDaysLeft = getDaysLeft(openRemaining, effectiveRatePerDay);

      const sealedBottles = memberBottles.filter(
        (s) =>
          !s.isOpen &&
          isBottleAvailable(s.bottle.purchasedAt, now) &&
          s.remaining > 0
      );
      const incomingBottles = memberBottles.filter(
        (s) => !isBottleAvailable(s.bottle.purchasedAt, now) && s.remaining > 0
      );

      active.push({
        supplement: member.supplement,
        bottles: memberBottles,
        openBottles,
        openRemaining,
        openCapacity,
        effectiveRatePerDay,
        effectiveWeeklyRate,
        openDaysLeft,
        sealedCount: sealedBottles.length,
        incomingCount: incomingBottles.length,
        nextIncomingAt:
          incomingBottles.length > 0
            ? Math.min(...incomingBottles.map((s) => s.bottle.purchasedAt))
            : null,
      });
      continue;
    }

    const hasNonEmpty = memberBottles.some((s) => s.remaining > 0);
    const pausedBottles = memberBottles.filter(
      (s) => s.bottle.deactivatedReason === "paused" && s.remaining > 0
    );

    if (!hasNonEmpty || pausedBottles.length > 0) {
      let maxInactiveAt = 0;
      for (const s of memberBottles) {
        const ts = s.emptiedAt ?? s.bottle.deactivatedAt ?? 0;
        if (ts > maxInactiveAt) maxInactiveAt = ts;
      }
      const inactiveAt = maxInactiveAt > 0 ? maxInactiveAt : null;

      const hasAutoDrained = memberBottles.some(
        (s) =>
          s.bottle.pinnedOpen === true &&
          s.remaining <= 0 &&
          s.emptiedAt != null
      );
      const inactiveReason: InactiveReason =
        pausedBottles.length > 0
          ? "paused"
          : hasAutoDrained
            ? "auto-drained"
            : "finished";

      const emptiedBottles = memberBottles.filter((s) => s.remaining <= 0);
      const recoverableBottle =
        pausedBottles.length > 0
          ? pickMostRecentBottle(
              pausedBottles,
              (s) => s.bottle.deactivatedAt ?? s.bottle.purchasedAt
            )
          : emptiedBottles.length > 0
            ? pickMostRecentBottle(
                emptiedBottles,
                (s) =>
                  s.emptiedAt ?? s.bottle.deactivatedAt ?? s.bottle.purchasedAt
              )
            : pickMostRecentBottle(
                memberBottles,
                (s) => s.bottle.purchasedAt
              );

      const sealedBackupCount = memberBottles.filter(
        (s) =>
          isBottleAvailable(s.bottle.purchasedAt, now) &&
          s.remaining > 0 &&
          s.bottle.deactivatedReason !== "paused"
      ).length;

      inactive.push({
        supplement: member.supplement,
        bottles: memberBottles,
        inactiveAt,
        inactiveReason,
        recoverableBottle,
        lastWeeklyRate: getBottleLastRate(recoverableBottle),
        sealedBackupCount,
      });
      continue;
    }

    const sealedBottles = memberBottles.filter(
      (s) => isBottleAvailable(s.bottle.purchasedAt, now) && s.remaining > 0
    );
    const incomingBottles = memberBottles.filter(
      (s) => !isBottleAvailable(s.bottle.purchasedAt, now) && s.remaining > 0
    );
    const ratedBottles = memberBottles.filter(
      (s) => getBottleLastRate(s) !== null
    );
    const mostRecentRated = pickMostRecentBottle(
      ratedBottles,
      (s) => s.emptiedAt ?? s.bottle.deactivatedAt ?? s.bottle.purchasedAt
    );

    sealed.push({
      supplement: member.supplement,
      bottles: memberBottles,
      sealedBottles,
      incomingBottles,
      sealedTotalRemaining: sealedBottles.reduce(
        (sum, s) => sum + s.remaining,
        0
      ),
      incomingTotalRemaining: incomingBottles.reduce(
        (sum, s) => sum + s.remaining,
        0
      ),
      nextIncomingAt:
        incomingBottles.length > 0
          ? Math.min(...incomingBottles.map((s) => s.bottle.purchasedAt))
          : null,
      lastWeeklyRate: getBottleLastRate(mostRecentRated),
    });
  }

  active.sort((a, b) => {
    const aFinite = Number.isFinite(a.openDaysLeft);
    const bFinite = Number.isFinite(b.openDaysLeft);
    if (aFinite !== bFinite) return aFinite ? -1 : 1;
    if (aFinite && bFinite && a.openDaysLeft !== b.openDaysLeft) {
      return a.openDaysLeft - b.openDaysLeft;
    }
    return a.supplement.name.localeCompare(b.supplement.name);
  });

  inactive.sort((a, b) => {
    if (a.inactiveAt === null && b.inactiveAt !== null) return 1;
    if (a.inactiveAt !== null && b.inactiveAt === null) return -1;
    if (
      a.inactiveAt !== null &&
      b.inactiveAt !== null &&
      a.inactiveAt !== b.inactiveAt
    ) {
      return b.inactiveAt - a.inactiveAt;
    }
    return a.supplement.name.localeCompare(b.supplement.name);
  });

  sealed.sort((a, b) => a.supplement.name.localeCompare(b.supplement.name));

  return { active, sealed, inactive };
}

export function computeGroupManageKpis<
  S extends GroupManageSupplementLike,
  B extends BottleLike,
>(
  classified: ClassifiedGroupMembers<S, B>,
  ledger: GroupLedgerState<B>,
  groupRatePerDay: number
): GroupManageKpis {
  const activeCount = classified.active.length;
  const sealedMemberCount = classified.sealed.length;
  const inactiveMemberCount = classified.inactive.length;
  const totalMembers = activeCount + sealedMemberCount + inactiveMemberCount;

  const totalBottles = ledger.states.length;
  const nonEmptyBottles = ledger.states.filter((s) => s.remaining > 0).length;

  const openRemainingExact = ledger.states
    .filter((s) => s.isOpen && s.remaining > 0)
    .reduce((sum, s) => sum + s.remaining, 0);
  const openRemaining = Math.round(openRemainingExact);
  const sealedRemaining = Math.max(
    0,
    Math.round(ledger.onHandExact - openRemainingExact)
  );
  const incomingRemaining = ledger.incomingCount;

  const effectiveDailyRate =
    activeCount > 0 ? getEffectiveGroupRate(ledger, groupRatePerDay) : 0;
  const totalWeeklyRate = effectiveDailyRate * 7;
  const avgOpenCostPerUnit = ledger.openCostPerPill;
  const monthlySpend =
    getSpendRatePerDay(effectiveDailyRate, avgOpenCostPerUnit) * 30;

  return {
    activeCount,
    sealedMemberCount,
    inactiveMemberCount,
    totalMembers,
    totalBottles,
    nonEmptyBottles,
    openRemaining,
    sealedRemaining,
    incomingRemaining,
    totalWeeklyRate,
    avgOpenCostPerUnit,
    monthlySpend,
  };
}

export function formatShortDate(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export function formatWeeklyCadence(weekly: number): string {
  if (!Number.isFinite(weekly) || weekly <= 0) return "0/wk";
  const perDay = weekly / 7;
  if (weekly >= 7 && Math.abs(perDay - Math.round(perDay)) < 1e-6) {
    return `${Math.round(perDay)}/day`;
  }
  const rounded = Math.round(weekly * 10) / 10;
  return `${rounded}/wk`;
}
