import { mutation, query, MutationCtx, QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import {
  reanchorSupplement,
  reanchorGroup,
  classifyDosagesForSupplement,
  refreshForecastCacheFor,
  refreshForecastCacheForGroup,
} from "./consumption";
import {
  getDosageWeekly,
  getEffectiveGroupRate,
  getGroupRate,
  getGroupStateForDosages,
  isBottleAvailable,
  sortBottles,
} from "../lib/supplement-utils";
import {
  requireMembership,
  requireGroupAccess,
  requirePersonAccess,
  requireSupplementAccess,
} from "./authz";
import {
  deleteGroupSubjectLifecycle,
  migrateGroupSubjectLifecycle,
  migrateSupplementsToGroupLifecycle,
} from "./candidateProducts";
import { linkPurchaseUrl } from "./retailers";

/**
 * Assemble a group's client view: its member brands, each brand's bottles, the
 * pooled rate (active takers only), and the per-person group dosage for display.
 * Shared by list + getForSupplement so both stay in sync.
 */
async function buildGroupView(ctx: QueryCtx, g: Doc<"groups">) {
  const members = await ctx.db
    .query("supplements")
    .withIndex("by_group", (q) => q.eq("groupId", g._id))
    .collect();

  const memberData = await Promise.all(
    members.map(async (m) => {
      const bottles = await ctx.db
        .query("bottles")
        .withIndex("by_supplement", (q) => q.eq("supplementId", m._id))
        .collect();
      return { supplement: m, bottles };
    })
  );

  // One dosages pass per member: rate, person-active dosages, and takers.
  const weeklies: { personId: string; weekly: number }[] = [];
  const dosages: Doc<"dosages">[] = [];
  const takerWeekly = new Map<string, number>();
  for (const m of members) {
    const classified = await classifyDosagesForSupplement(ctx, m._id);
    dosages.push(...classified.personActive);
    for (const d of classified.activeForRate) {
      weeklies.push({ personId: d.personId, weekly: getDosageWeekly(d) });
    }
    for (const d of classified.all) {
      const w = getDosageWeekly(d);
      takerWeekly.set(
        d.personId,
        Math.max(takerWeekly.get(d.personId) ?? 0, w)
      );
    }
  }
  const takers = [...takerWeekly.entries()].map(([personId, pillsPerWeek]) => ({
    personId: personId as Id<"people">,
    pillsPerWeek,
  }));

  const groupLedger = getGroupStateForDosages(
    memberData.map((m) => ({
      supplementId: m.supplement._id as string,
      bottles: m.bottles,
    })),
    g.anchoredAt,
    dosages,
    Date.now(),
    g.drainMode === "manualOpen" ? "manualOpen" : "fifo"
  );

  return {
    ...g,
    members: memberData,
    takers,
    dosages,
    consumptionRate: getEffectiveGroupRate(groupLedger, getGroupRate(weeklies)),
  };
}

/** Member supplements of a group (the brands it pools). */
export async function groupMembers(ctx: MutationCtx, groupId: Id<"groups">) {
  return await ctx.db
    .query("supplements")
    .withIndex("by_group", (q) => q.eq("groupId", groupId))
    .collect();
}

/**
 * Materialise a per-person dosage set onto one member, replacing whatever it had.
 * This is how "group dosage inherited by every brand" is stored (ADR-0004, D1):
 * no dosage schema change — each member simply carries identical dosage rows, so
 * the whole group shares one rate. A future per-brand override just lets one
 * member's rows differ.
 */
export async function setMemberDosages(
  ctx: MutationCtx,
  supplementId: Id<"supplements">,
  dosages: { personId: Id<"people">; pillsPerWeek: number }[]
) {
  const existing = await ctx.db
    .query("dosages")
    .withIndex("by_supplement", (q) => q.eq("supplementId", supplementId))
    .collect();
  for (const d of existing) await ctx.db.delete(d._id);
  const supplement = await ctx.db.get(supplementId);
  for (const d of dosages) {
    if (d.pillsPerWeek > 0) {
      await ctx.db.insert("dosages", {
        householdId: supplement?.householdId,
        supplementId,
        personId: d.personId,
        pillsPerWeek: d.pillsPerWeek,
      });
    }
  }
}

/** Read the group's current per-person dosage from an existing member. */
export async function groupDosageTemplate(
  ctx: MutationCtx,
  memberId: Id<"supplements">
) {
  const rows = await ctx.db
    .query("dosages")
    .withIndex("by_supplement", (q) => q.eq("supplementId", memberId))
    .collect();
  return rows.map((d) => ({
    personId: d.personId,
    pillsPerWeek: d.pillsPerWeek ?? 0,
  }));
}

/**
 * Shared body for groups.create, purchase-time group formation, and the Add
 * flow's create-supplement-into-new-group. Accepts a single supplement: the
 * new Add flow starts a group with the supplement being created as its first
 * brand, expecting more to join later (auto-dissolve at one member still
 * applies on detach — see detachSupplementFromGroup).
 */
export async function createGroupFromSupplements(
  ctx: MutationCtx,
  args: {
    householdId: Id<"households">;
    name: string;
    category?: string;
    supplementIds: Id<"supplements">[];
    dosages: { personId: Id<"people">; pillsPerWeek: number }[];
  }
): Promise<Id<"groups">> {
  const { householdId, name, category, supplementIds, dosages } = args;
  if (supplementIds.length < 1) {
    throw new Error("A group needs at least one supplement.");
  }
  for (const id of supplementIds) {
    const supplement = await ctx.db.get(id);
    if (!supplement || supplement.householdId !== householdId) {
      throw new Error("Supplement not in household.");
    }
  }
  for (const id of supplementIds) await reanchorSupplement(ctx, id);

  const now = Date.now();
  const groupId = await ctx.db.insert("groups", {
    householdId,
    name,
    category: category || undefined,
    anchoredAt: now,
    createdAt: now,
  });

  for (const id of supplementIds) {
    await ctx.db.patch(id, { groupId, anchoredAt: now });
    await setMemberDosages(ctx, id, dosages);
  }
  await migrateSupplementsToGroupLifecycle(
    ctx,
    householdId,
    supplementIds,
    groupId
  );
  await refreshForecastCacheForGroup(ctx, groupId);
  return groupId;
}

/** Shared body for groups.addMember and purchase-time group join. */
export async function addSupplementToGroup(
  ctx: MutationCtx,
  groupId: Id<"groups">,
  supplementId: Id<"supplements">
) {
  const group = await ctx.db.get(groupId);
  if (!group) throw new Error("Group not found.");
  const supplement = await ctx.db.get(supplementId);
  if (!supplement) throw new Error("Supplement not found.");
  if (supplement.householdId !== group.householdId) {
    throw new Error("Supplement and Group must belong to the same household.");
  }
  if (supplement.groupId && supplement.groupId !== groupId) {
    throw new Error("Supplement already belongs to another Group.");
  }

  await reanchorGroup(ctx, groupId);
  await reanchorSupplement(ctx, supplementId);

  const members = await groupMembers(ctx, groupId);
  const template = members[0]
    ? await groupDosageTemplate(ctx, members[0]._id)
    : [];

  const now = Date.now();
  await ctx.db.patch(supplementId, { groupId, anchoredAt: now });
  await setMemberDosages(ctx, supplementId, template);
  await ctx.db.patch(groupId, { anchoredAt: now });
  await migrateSupplementsToGroupLifecycle(
    ctx,
    group.householdId,
    [supplementId],
    groupId
  );
  await refreshForecastCacheForGroup(ctx, groupId);
}

/**
 * Create a group from ≥1 existing supplements (ADR-0004). Each member is frozen
 * solo at its current rate first, then pooled under one fresh shared anchor. The
 * confirmed group dosage is materialised onto every member; members' prior
 * per-brand dosages are DISCARDED (option B — the group starts override-free).
 * A single-member group is valid: the Add flow starts one with the supplement
 * being created as its first brand.
 */
export const create = mutation({
  args: {
    householdId: v.id("households"),
    name: v.string(),
    category: v.optional(v.string()),
    supplementIds: v.array(v.id("supplements")),
    dosages: v.array(
      v.object({ personId: v.id("people"), pillsPerWeek: v.number() })
    ),
  },
  returns: v.id("groups"),
  async handler(ctx, { householdId, name, category, supplementIds, dosages }) {
    await requireMembership(ctx, householdId);
    for (const id of supplementIds) await requireSupplementAccess(ctx, id);
    return await createGroupFromSupplements(ctx, {
      householdId,
      name,
      category,
      supplementIds,
      dosages,
    });
  },
});

/**
 * Link another brand into an existing group. Freezes both the group and the
 * incoming member to now, then attaches it and materialises the group's dosage
 * onto it so it inherits (no zero-rate footgun).
 */
export const addMember = mutation({
  args: { groupId: v.id("groups"), supplementId: v.id("supplements") },
  returns: v.null(),
  async handler(ctx, { groupId, supplementId }) {
    await requireGroupAccess(ctx, groupId);
    await requireSupplementAccess(ctx, supplementId);
    await addSupplementToGroup(ctx, groupId, supplementId);
    return null;
  },
});

/**
 * Shared transactional detach body. Callers must authorize both the supplement
 * and Group before invoking it.
 */
export async function detachSupplementFromGroup(
  ctx: MutationCtx,
  supplementId: Id<"supplements">,
  group: Doc<"groups">
): Promise<void> {
  await reanchorGroup(ctx, group._id);
  const departingBottles = await ctx.db
    .query("bottles")
    .withIndex("by_supplement", (q) => q.eq("supplementId", supplementId))
    .collect();
  await clearPinnedOpen(ctx, departingBottles);

  const now = Date.now();
  await ctx.db.patch(supplementId, {
    groupId: undefined,
    anchoredAt: now,
  });

  const remaining = await groupMembers(ctx, group._id);
  if (remaining.length === 1) {
    const survivor = remaining[0];
    const survivorBottles = await ctx.db
      .query("bottles")
      .withIndex("by_supplement", (q) => q.eq("supplementId", survivor._id))
      .collect();
    await clearPinnedOpen(ctx, survivorBottles);
    await ctx.db.patch(survivor._id, {
      groupId: undefined,
      anchoredAt: now,
    });
    await migrateGroupSubjectLifecycle(
      ctx,
      group.householdId,
      group._id,
      survivor._id
    );
    await ctx.db.delete(group._id);
    await refreshForecastCacheFor(ctx, survivor._id);
    await refreshForecastCacheFor(ctx, supplementId);
  } else if (remaining.length === 0) {
    await deleteGroupSubjectLifecycle(ctx, group.householdId, group._id);
    await ctx.db.delete(group._id);
    await refreshForecastCacheFor(ctx, supplementId);
  } else {
    await refreshForecastCacheForGroup(ctx, group._id);
    await refreshForecastCacheFor(ctx, supplementId);
  }
}

/**
 * Unlink a brand from its group. Freezes the whole group to now first (so the
 * departing member keeps its correct frozen remaining), then detaches it. If the
 * group is left with fewer than two members it auto-dissolves — the last member
 * becomes a solo supplement again and the group row is deleted (ADR-0004).
 */
export const removeMember = mutation({
  args: { supplementId: v.id("supplements") },
  returns: v.null(),
  async handler(ctx, { supplementId }) {
    const supplement = await requireSupplementAccess(ctx, supplementId);
    if (!supplement.groupId) return null;
    const groupId = supplement.groupId;
    const group = await requireGroupAccess(ctx, groupId);

    await detachSupplementFromGroup(ctx, supplementId, group);
    return null;
  },
});

/**
 * Set the group's dosage for one person (pills/week), materialised onto every
 * member so the group keeps a single rate. 0 removes that person as a taker.
 * Re-anchors the group first so the new rate applies only going forward.
 */
export const setDosage = mutation({
  args: {
    groupId: v.id("groups"),
    personId: v.id("people"),
    pillsPerWeek: v.number(),
  },
  async handler(ctx, { groupId, personId, pillsPerWeek }) {
    await requireGroupAccess(ctx, groupId);
    await reanchorGroup(ctx, groupId);
    const members = await groupMembers(ctx, groupId);
    const group = await ctx.db.get(groupId);
    for (const m of members) {
      const rows = await ctx.db
        .query("dosages")
        .withIndex("by_supplement", (q) => q.eq("supplementId", m._id))
        .collect();
      const mine = rows.find((d) => d.personId === personId);
      if (pillsPerWeek > 0) {
        if (mine) await ctx.db.patch(mine._id, { pillsPerWeek });
        else
          await ctx.db.insert("dosages", {
            householdId: group?.householdId ?? m.householdId,
            supplementId: m._id,
            personId,
            pillsPerWeek,
          });
      } else if (mine) {
        await ctx.db.delete(mine._id);
      }
    }
    await refreshForecastCacheForGroup(ctx, groupId);
  },
});

async function bottlesForMembers(
  ctx: MutationCtx,
  members: Doc<"supplements">[]
) {
  const lists = await Promise.all(
    members.map((m) =>
      ctx.db
        .query("bottles")
        .withIndex("by_supplement", (q) => q.eq("supplementId", m._id))
        .collect()
    )
  );
  return lists.flat();
}

async function clearPinnedOpen(
  ctx: MutationCtx,
  bottles: Doc<"bottles">[]
) {
  for (const b of bottles) {
    if (
      b.pinnedOpen ||
      b.pinnedPillsPerWeek !== undefined ||
      b.pinnedPersonId !== undefined
    ) {
      await ctx.db.patch(b._id, {
        pinnedOpen: undefined,
        pinnedPillsPerWeek: undefined,
        pinnedPersonId: undefined,
        lastPillsPerWeek: b.pinnedPillsPerWeek ?? b.lastPillsPerWeek,
      });
    }
  }
}

async function requireGroupedBottle(
  ctx: MutationCtx,
  bottleId: Id<"bottles">
) {
  const bottle = await ctx.db.get(bottleId);
  if (!bottle) throw new Error("Bottle not found.");
  const supplement = await requireSupplementAccess(ctx, bottle.supplementId);
  if (!supplement.groupId) {
    throw new Error("Only grouped bottles can be activated.");
  }
  const group = await requireGroupAccess(ctx, supplement.groupId);
  return { bottle, supplement, group };
}

async function requireHouseholdPerson(
  ctx: MutationCtx,
  personId: Id<"people">,
  householdId: Id<"households">
) {
  const person = await requirePersonAccess(ctx, personId);
  if (person.householdId !== householdId) {
    throw new Error("Person not in household.");
  }
}

/**
 * Opt a group into manual-open (activate bottles yourself) or back to FIFO.
 * FIFO → manualOpen pins the current FIFO-open bottle so consumption does not pause.
 * manualOpen → FIFO clears pins and resumes oldest-first.
 */
export const setDrainMode = mutation({
  args: {
    groupId: v.id("groups"),
    drainMode: v.union(v.literal("fifo"), v.literal("manualOpen")),
  },
  returns: v.null(),
  async handler(ctx, { groupId, drainMode }) {
    const group = await requireGroupAccess(ctx, groupId);
    const currentlyManual = group.drainMode === "manualOpen";
    const nextManual = drainMode === "manualOpen";
    if (currentlyManual === nextManual) return null;

    await reanchorGroup(ctx, groupId);
    const members = await groupMembers(ctx, groupId);
    const bottles = await bottlesForMembers(ctx, members);

    if (nextManual) {
      const weeklies: { personId: string; weekly: number }[] = [];
      for (const m of members) {
        const classified = await classifyDosagesForSupplement(ctx, m._id);
        for (const d of classified.activeForRate) {
          weeklies.push({ personId: d.personId, weekly: getDosageWeekly(d) });
        }
      }
      const weekly = getGroupRate(weeklies) * 7;
      const open = sortBottles(bottles).find(
        (b) => isBottleAvailable(b.purchasedAt) && b.remainingAtAnchor > 0
      );
      if (open) {
        await ctx.db.patch(open._id, {
          pinnedOpen: true,
          ...(weekly > 0
            ? { pinnedPillsPerWeek: weekly, lastPillsPerWeek: weekly }
            : {}),
          deactivatedAt: undefined,
          deactivatedReason: undefined,
        });
      }
      await ctx.db.patch(groupId, { drainMode: "manualOpen" });
    } else {
      await clearPinnedOpen(ctx, bottles);
      await ctx.db.patch(groupId, { drainMode: undefined });
    }
    await refreshForecastCacheForGroup(ctx, groupId);
    return null;
  },
});

/**
 * Activate or deactivate a bottle in a manual-open group. Incoming and empty
 * bottles cannot be activated. Does not auto-fill a replacement.
 */
export const setBottleOpen = mutation({
  args: {
    bottleId: v.id("bottles"),
    pinnedOpen: v.boolean(),
  },
  returns: v.null(),
  async handler(ctx, { bottleId, pinnedOpen }) {
    const { bottle, group } = await requireGroupedBottle(ctx, bottleId);
    if (group.drainMode !== "manualOpen") {
      throw new Error(
        "Activate bottles after switching the group to choose which are open."
      );
    }
    if (pinnedOpen && !isBottleAvailable(bottle.purchasedAt)) {
      throw new Error("Incoming bottles cannot be activated.");
    }

    await reanchorGroup(ctx, group._id);
    const current = await ctx.db.get(bottleId);
    if (!current) return null;
    if (pinnedOpen && current.remainingAtAnchor <= 0) {
      throw new Error("Empty bottles cannot be activated.");
    }
    if (pinnedOpen) {
      await ctx.db.patch(bottleId, {
        pinnedOpen: true,
        deactivatedAt: undefined,
        deactivatedReason: undefined,
      });
    } else {
      await ctx.db.patch(bottleId, {
        pinnedOpen: undefined,
        pinnedPillsPerWeek: undefined,
        lastPillsPerWeek:
          current.pinnedPillsPerWeek ?? current.lastPillsPerWeek,
      });
    }
    await refreshForecastCacheForGroup(ctx, group._id);
    return null;
  },
});

/** Activate a shelf bottle in a manual-open group with a per-bottle weekly rate. */
export const activateBottle = mutation({
  args: {
    bottleId: v.id("bottles"),
    pillsPerWeek: v.number(),
    personId: v.optional(v.id("people")),
  },
  returns: v.null(),
  async handler(ctx, { bottleId, pillsPerWeek, personId }) {
    if (!Number.isFinite(pillsPerWeek) || pillsPerWeek <= 0) {
      throw new Error("Pills per week must be greater than zero.");
    }
    const { bottle, group } = await requireGroupedBottle(ctx, bottleId);
    if (group.drainMode !== "manualOpen") {
      throw new Error(
        "Activate bottles after switching the group to choose which are open."
      );
    }
    if (!isBottleAvailable(bottle.purchasedAt)) {
      throw new Error("Incoming bottles cannot be activated.");
    }
    if (personId !== undefined) {
      await requireHouseholdPerson(ctx, personId, group.householdId);
    }

    await reanchorGroup(ctx, group._id);
    const current = await ctx.db.get(bottleId);
    if (!current || current.remainingAtAnchor <= 0) {
      throw new Error("Empty bottles cannot be activated.");
    }
    await ctx.db.patch(bottleId, {
      pinnedOpen: true,
      pinnedPillsPerWeek: pillsPerWeek,
      lastPillsPerWeek: pillsPerWeek,
      pinnedPersonId: personId,
      deactivatedAt: undefined,
      deactivatedReason: undefined,
    });
    await refreshForecastCacheForGroup(ctx, group._id);
    return null;
  },
});

/** Update the per-bottle weekly rate (and optional attributed person) on an open bottle. */
export const updateBottleRate = mutation({
  args: {
    bottleId: v.id("bottles"),
    pillsPerWeek: v.number(),
    personId: v.optional(v.id("people")),
  },
  returns: v.null(),
  async handler(ctx, { bottleId, pillsPerWeek, personId }) {
    if (!Number.isFinite(pillsPerWeek) || pillsPerWeek <= 0) {
      throw new Error("Pills per week must be greater than zero.");
    }
    const { group } = await requireGroupedBottle(ctx, bottleId);
    if (group.drainMode !== "manualOpen") {
      throw new Error(
        "Update bottle rates after switching the group to manual open."
      );
    }
    if (personId !== undefined) {
      await requireHouseholdPerson(ctx, personId, group.householdId);
    }

    await reanchorGroup(ctx, group._id);
    const current = await ctx.db.get(bottleId);
    if (!current) return null;
    await ctx.db.patch(bottleId, {
      pinnedPillsPerWeek: pillsPerWeek,
      lastPillsPerWeek: pillsPerWeek,
      ...(personId !== undefined ? { pinnedPersonId: personId } : {}),
    });
    await refreshForecastCacheForGroup(ctx, group._id);
    return null;
  },
});

/** Pause or empty a bottle in a manual-open group, preserving lastPillsPerWeek. */
export const deactivateBottle = mutation({
  args: {
    bottleId: v.id("bottles"),
    reason: v.optional(v.union(v.literal("paused"), v.literal("emptied"))),
  },
  returns: v.null(),
  async handler(ctx, { bottleId, reason }) {
    const { group } = await requireGroupedBottle(ctx, bottleId);
    await reanchorGroup(ctx, group._id);
    const current = await ctx.db.get(bottleId);
    if (!current) return null;
    const resolvedReason =
      reason ?? (current.remainingAtAnchor <= 0 ? "emptied" : "paused");
    await ctx.db.patch(bottleId, {
      pinnedOpen: undefined,
      lastPillsPerWeek:
        current.pinnedPillsPerWeek ?? current.lastPillsPerWeek,
      pinnedPillsPerWeek: undefined,
      deactivatedAt: Date.now(),
      deactivatedReason: resolvedReason,
    });
    await refreshForecastCacheForGroup(ctx, group._id);
    return null;
  },
});

/** Reactivate a previously deactivated/emptied bottle with a recounted remaining pill count. */
export const reactivateBottle = mutation({
  args: {
    bottleId: v.id("bottles"),
    remaining: v.number(),
    pillsPerWeek: v.number(),
    personId: v.optional(v.id("people")),
  },
  returns: v.null(),
  async handler(ctx, { bottleId, remaining, pillsPerWeek, personId }) {
    if (!Number.isFinite(remaining) || remaining <= 0) {
      throw new Error("Remaining pills must be greater than zero.");
    }
    if (!Number.isFinite(pillsPerWeek) || pillsPerWeek <= 0) {
      throw new Error("Pills per week must be greater than zero.");
    }
    const { bottle, group } = await requireGroupedBottle(ctx, bottleId);
    if (group.drainMode !== "manualOpen") {
      throw new Error(
        "Reactivate bottles after switching the group to manual open."
      );
    }
    if (!isBottleAvailable(bottle.purchasedAt)) {
      throw new Error("Incoming bottles cannot be activated.");
    }
    if (personId !== undefined) {
      await requireHouseholdPerson(ctx, personId, group.householdId);
    }

    await reanchorGroup(ctx, group._id);
    const current = await ctx.db.get(bottleId);
    if (!current) return null;
    const clamped = Math.max(1, Math.min(remaining, current.count));
    await ctx.db.patch(bottleId, {
      remainingAtAnchor: clamped,
      pinnedOpen: true,
      pinnedPillsPerWeek: pillsPerWeek,
      lastPillsPerWeek: pillsPerWeek,
      pinnedPersonId: personId ?? current.pinnedPersonId,
      deactivatedAt: undefined,
      deactivatedReason: undefined,
    });

    const supplementBottles = await ctx.db
      .query("bottles")
      .withIndex("by_supplement", (q) =>
        q.eq("supplementId", bottle.supplementId)
      )
      .collect();
    const total = supplementBottles.reduce(
      (sum, b) => sum + b.remainingAtAnchor,
      0
    );
    await ctx.db.patch(bottle.supplementId, { quantityAnchor: total });

    await refreshForecastCacheForGroup(ctx, group._id);
    return null;
  },
});

/** Create a new brand supplement directly inside a group along with its initial bottles. */
export const createMemberSupplement = mutation({
  args: {
    groupId: v.id("groups"),
    name: v.string(),
    brand: v.optional(v.string()),
    form: v.optional(v.string()),
    jarSize: v.number(),
    count: v.number(),
    price: v.number(),
    qty: v.number(),
    purchasedAt: v.number(),
    purchaseUrl: v.optional(v.string()),
    activate: v.optional(
      v.object({
        pillsPerWeek: v.number(),
        personId: v.optional(v.id("people")),
      })
    ),
  },
  returns: v.object({
    supplementId: v.id("supplements"),
    firstBottleId: v.id("bottles"),
  }),
  async handler(
    ctx,
    {
      groupId,
      name,
      brand,
      form,
      jarSize,
      count,
      price,
      qty,
      purchasedAt,
      purchaseUrl,
      activate,
    }
  ) {
    const group = await requireGroupAccess(ctx, groupId);
    const trimmedName = name.trim();
    if (!trimmedName) throw new Error("Supplement name is required.");
    if (!Number.isFinite(jarSize) || jarSize <= 0) {
      throw new Error("Jar size must be greater than zero.");
    }
    if (!Number.isFinite(count) || count <= 0) {
      throw new Error("Bottle count must be greater than zero.");
    }
    if (!Number.isFinite(price) || price < 0) {
      throw new Error("Price must be zero or greater.");
    }
    if (activate?.personId !== undefined) {
      await requireHouseholdPerson(ctx, activate.personId, group.householdId);
    }

    await reanchorGroup(ctx, groupId);
    const existingMembers = await groupMembers(ctx, groupId);
    const template = existingMembers[0]
      ? await groupDosageTemplate(ctx, existingMembers[0]._id)
      : [];

    const now = Date.now();
    const n = Number.isFinite(qty)
      ? Math.max(1, Math.min(99, Math.round(qty)))
      : 1;
    const supplementId = await ctx.db.insert("supplements", {
      householdId: group.householdId,
      groupId,
      name: trimmedName,
      brand: brand?.trim() || undefined,
      form: form?.trim() || undefined,
      jarSize,
      quantityAnchor: count * n,
      anchoredAt: now,
      createdAt: now,
    });
    await ctx.db.patch(groupId, { anchoredAt: now });
    await setMemberDosages(ctx, supplementId, template);

    const url = purchaseUrl?.trim();
    const retailerId = url
      ? await linkPurchaseUrl(ctx, group.householdId, supplementId, url)
      : null;

    const shouldActivate =
      !!activate &&
      Number.isFinite(activate.pillsPerWeek) &&
      activate.pillsPerWeek > 0 &&
      group.drainMode === "manualOpen" &&
      isBottleAvailable(purchasedAt);

    let firstBottleId: Id<"bottles"> | null = null;
    for (let i = 0; i < n; i++) {
      const activateThis = i === 0 && shouldActivate;
      const id = await ctx.db.insert("bottles", {
        householdId: group.householdId,
        supplementId,
        count,
        price,
        purchaseUrl: url || undefined,
        retailerId: retailerId ?? undefined,
        purchasedAt,
        remainingAtAnchor: count,
        ...(activateThis
          ? {
              pinnedOpen: true,
              pinnedPillsPerWeek: activate!.pillsPerWeek,
              lastPillsPerWeek: activate!.pillsPerWeek,
              pinnedPersonId: activate!.personId,
            }
          : {}),
      });
      if (i === 0) firstBottleId = id;
    }

    await refreshForecastCacheForGroup(ctx, groupId);
    return { supplementId, firstBottleId: firstBottleId! };
  },
});

/** Rename a group or change its category. Identity only — no re-anchor. */
export const update = mutation({
  args: {
    id: v.id("groups"),
    name: v.optional(v.string()),
    category: v.optional(v.string()),
  },
  async handler(ctx, { id, ...updates }) {
    await requireGroupAccess(ctx, id);
    await ctx.db.patch(id, updates);
    return await ctx.db.get(id);
  },
});

export const get = query({
  args: { id: v.id("groups") },
  async handler(ctx, { id }) {
    const group = await ctx.db.get(id);
    if (!group) return null;
    await requireMembership(ctx, group.householdId);
    return await buildGroupView(ctx, group);
  },
});

/**
 * Groups for a household, each with its member brands, their bottles, and the
 * pooled group rate — the ingredients the client needs to compute pooled on-hand,
 * the open brand, and the run-out forecast live (via getGroupState).
 */
export const list = query({
  args: { householdId: v.id("households") },
  async handler(ctx, { householdId }) {
    await requireMembership(ctx, householdId);
    const groups = await ctx.db
      .query("groups")
      .withIndex("by_household", (q) => q.eq("householdId", householdId))
      .collect();
    return await Promise.all(groups.map((g) => buildGroupView(ctx, g)));
  },
});

/**
 * The group a supplement belongs to (with the same pooled view as list), or null
 * if it's ungrouped. Lets the supplement detail page show a member's pooled/frozen
 * state instead of an independent (wrong) per-brand depletion.
 */
export const getForSupplement = query({
  args: { supplementId: v.id("supplements") },
  async handler(ctx, { supplementId }) {
    const supplement = await requireSupplementAccess(ctx, supplementId);
    if (!supplement || !supplement.groupId) return null;
    const group = await ctx.db.get(supplement.groupId);
    if (!group) return null;
    return await buildGroupView(ctx, group);
  },
});
