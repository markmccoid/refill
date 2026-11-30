const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const Module = require("node:module");

const moduleCache = new Map();

function loadTsModule(relativePath) {
  const normalized = relativePath.replace(/\\/g, "/");
  if (moduleCache.has(normalized)) {
    return moduleCache.get(normalized);
  }

  const filename = path.join(__dirname, "..", relativePath);
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;

  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = mod.require.bind(mod);
  mod.require = (id) => {
    if (id.startsWith(".")) {
      const resolved = path.resolve(path.dirname(filename), id);
      const tsPath = resolved.endsWith(".ts") ? resolved : `${resolved}.ts`;
      if (fs.existsSync(tsPath)) {
        const rel = path
          .relative(path.join(__dirname, ".."), tsPath)
          .replace(/\\/g, "/");
        return loadTsModule(rel);
      }
    }
    return originalRequire(id);
  };

  mod._compile(output, filename);
  moduleCache.set(normalized, mod.exports);
  return mod.exports;
}

const { getGroupState } = loadTsModule("lib/supplement-utils.ts");
const {
  classifyGroupMembers,
  computeGroupManageKpis,
  formatShortDate,
  formatWeeklyCadence,
} = loadTsModule("lib/group-manage-utils.ts");

const day = 86_400_000;
const now = new Date(2026, 10, 30, 12, 0, 0).getTime();

function supp(id, name, extra = {}) {
  return { _id: id, name, ...extra };
}

function bottle(id, offsetDays, count, remaining = count, extra = {}) {
  return {
    _id: id,
    count,
    price: count,
    purchasedAt: now + offsetDays * day,
    remainingAtAnchor: remaining,
    ...extra,
  };
}

test("classifyGroupMembers sorts active soonest-first, Infinity last, and tie-breaks alphabetically", () => {
  const members = [
    {
      supplement: supp("s1", "Zeta Blend"),
      bottles: [
        bottle("b1", -5, 30, 20, { pinnedOpen: true, pinnedPillsPerWeek: 7 }), // 20 days left
        bottle("b1s", -1, 30, 30), // sealed spare
        bottle("b1i", 4, 30, 30), // incoming
      ],
    },
    {
      supplement: supp("s2", "Alpha Blend"),
      bottles: [
        bottle("b2", -5, 30, 20, { pinnedOpen: true, pinnedPillsPerWeek: 7 }), // 20 days left (tie -> Alpha before Zeta)
      ],
    },
    {
      supplement: supp("s3", "Beta Boost"),
      bottles: [
        bottle("b3", -5, 30, 6, { pinnedOpen: true, pinnedPillsPerWeek: 14 }), // 3 days left (soonest)
      ],
    },
    {
      supplement: supp("s4", "Infinity Equal A"),
      bottles: [
        bottle("b4", -5, 30, 10, { pinnedOpen: true }),
      ],
    },
    {
      supplement: supp("s5", "Infinity Equal B"),
      bottles: [
        bottle("b5", -5, 30, 10, { pinnedOpen: true }),
      ],
    },
  ];

  // First test per-bottle active ordering & counts
  const perBottleMembers = members.slice(0, 3);
  const perBottleLedger = getGroupState(
    perBottleMembers.map((m) => ({ supplementId: m.supplement._id, bottles: m.bottles })),
    now,
    0,
    now,
    "manualOpen"
  );
  const classifiedPerBottle = classifyGroupMembers(
    perBottleMembers,
    perBottleLedger,
    0,
    true,
    now
  );

  assert.deepEqual(
    classifiedPerBottle.active.map((m) => m.supplement.name),
    ["Beta Boost", "Alpha Blend", "Zeta Blend"]
  );
  const zeta = classifiedPerBottle.active[2];
  assert.equal(zeta.openRemaining, 20);
  assert.equal(zeta.openCapacity, 30);
  assert.equal(zeta.effectiveRatePerDay, 1);
  assert.equal(zeta.effectiveWeeklyRate, 7);
  assert.equal(zeta.openDaysLeft, 20);
  assert.equal(zeta.sealedCount, 1);
  assert.equal(zeta.incomingCount, 1);
  assert.equal(zeta.nextIncomingAt, now + 4 * day);

  // Now test equal-split with groupRatePerDay = 0 -> Infinity openDaysLeft sorted alphabetically
  const equalMembers = members.slice(3);
  const equalLedger = getGroupState(
    equalMembers.map((m) => ({ supplementId: m.supplement._id, bottles: m.bottles })),
    now,
    0,
    now,
    "manualOpen"
  );
  const classifiedEqual = classifyGroupMembers(
    equalMembers,
    equalLedger,
    0,
    true,
    now
  );
  assert.deepEqual(
    classifiedEqual.active.map((m) => m.supplement.name),
    ["Infinity Equal A", "Infinity Equal B"]
  );
  assert.equal(classifiedEqual.active[0].openDaysLeft, Infinity);
  assert.equal(classifiedEqual.active[1].openDaysLeft, Infinity);
});

test("classifyGroupMembers splits equal-split manualOpen and handles FIFO mode", () => {
  const members = [
    {
      supplement: supp("s1", "Brand One"),
      bottles: [
        bottle("b1a", -10, 30, 14, { pinnedOpen: true }),
        bottle("b1b", -8, 30, 14, { pinnedOpen: true }),
      ],
    },
    {
      supplement: supp("s2", "Brand Two"),
      bottles: [bottle("b2a", -6, 30, 20, { pinnedOpen: true })],
    },
    {
      supplement: supp("s3", "Brand Three"),
      bottles: [bottle("b3a", -2, 30, 30)],
    },
  ];

  // Equal-split manualOpen: 3 open bottles total -> Brand One gets 2/3 of rate, Brand Two gets 1/3
  const manualLedger = getGroupState(
    members.map((m) => ({ supplementId: m.supplement._id, bottles: m.bottles })),
    now,
    3,
    now,
    "manualOpen"
  );
  const classifiedManual = classifyGroupMembers(members, manualLedger, 3, true, now);
  assert.equal(classifiedManual.active.length, 2);
  assert.equal(classifiedManual.sealed.length, 1);
  const brandOne = classifiedManual.active.find((m) => m.supplement._id === "s1");
  const brandTwo = classifiedManual.active.find((m) => m.supplement._id === "s2");
  assert.equal(brandOne.effectiveRatePerDay, 2);
  assert.equal(brandOne.effectiveWeeklyRate, 14);
  assert.equal(brandOne.openDaysLeft, 14);
  assert.equal(brandTwo.effectiveRatePerDay, 1);
  assert.equal(brandTwo.openDaysLeft, 20);

  // FIFO mode: oldest bottle opens at full groupRatePerDay, remaining go to sealed
  const fifoLedger = getGroupState(
    members.map((m) => ({ supplementId: m.supplement._id, bottles: m.bottles })),
    now,
    2,
    now,
    "fifo"
  );
  const classifiedFifo = classifyGroupMembers(members, fifoLedger, 2, false, now);
  assert.deepEqual(
    classifiedFifo.active.map((m) => m.supplement._id),
    ["s1"]
  );
  assert.equal(classifiedFifo.active[0].effectiveRatePerDay, 2);
  assert.equal(classifiedFifo.active[0].sealedCount, 1);
  assert.deepEqual(
    classifiedFifo.sealed.map((m) => m.supplement._id),
    ["s3", "s2"]
  );
});

test("classifyGroupMembers handles paused, auto-drained, finished, and empty inactive members", () => {
  const pausedAt = now - 2 * day;
  const finishedAt = now - 5 * day;
  const members = [
    {
      supplement: supp("p", "Paused Brand"),
      bottles: [
        bottle("bp", -20, 30, 12, {
          pinnedOpen: false,
          deactivatedReason: "paused",
          deactivatedAt: pausedAt,
          lastPillsPerWeek: 5,
        }),
        bottle("bp_spare", -5, 30, 30), // sealed backup
        bottle("bp_inc", 4, 30, 30), // incoming (not counted in sealedBackupCount)
      ],
    },
    {
      supplement: supp("ad", "Auto Drained Brand"),
      bottles: [
        bottle("bad", -10, 30, 5, {
          pinnedOpen: true,
          pinnedPillsPerWeek: 14, // 2/day -> empties 2.5 days after anchor (now - 10d + 2.5d = now - 7.5d)
        }),
      ],
    },
    {
      supplement: supp("fin", "Finished Brand"),
      bottles: [
        bottle("bfin", -30, 30, 0, {
          deactivatedReason: "emptied",
          deactivatedAt: finishedAt,
          lastPillsPerWeek: 3.5,
        }),
      ],
    },
    {
      supplement: supp("none", "Never Bought"),
      bottles: [],
    },
    {
      supplement: supp("act", "Active Anchor"),
      bottles: [
        bottle("bact", -10, 30, 25, { pinnedOpen: true, pinnedPillsPerWeek: 7 }),
      ],
    },
  ];

  const anchoredAt = now - 10 * day;
  const ledger = getGroupState(
    members.map((m) => ({ supplementId: m.supplement._id, bottles: m.bottles })),
    anchoredAt,
    0,
    now,
    "manualOpen"
  );

  const classified = classifyGroupMembers(members, ledger, 0, true, now);
  assert.deepEqual(
    classified.active.map((m) => m.supplement._id),
    ["act"]
  );
  assert.equal(classified.sealed.length, 0);

  // Ordered descending by inactiveAt: Paused (-2d), Finished (-5d), Auto Drained (-7.5d), Never Bought (null)
  assert.deepEqual(
    classified.inactive.map((m) => m.supplement._id),
    ["p", "fin", "ad", "none"]
  );

  const [paused, finished, autoDrained, neverBought] = classified.inactive;
  assert.equal(paused.inactiveReason, "paused");
  assert.equal(paused.inactiveAt, pausedAt);
  assert.equal(paused.recoverableBottle.bottle._id, "bp");
  assert.equal(paused.lastWeeklyRate, 5);
  assert.equal(paused.sealedBackupCount, 1);

  assert.equal(finished.inactiveReason, "finished");
  assert.equal(finished.inactiveAt, finishedAt);
  assert.equal(finished.recoverableBottle.bottle._id, "bfin");
  assert.equal(finished.lastWeeklyRate, 3.5);
  assert.equal(finished.sealedBackupCount, 0);

  assert.equal(autoDrained.inactiveReason, "auto-drained");
  assert.equal(autoDrained.inactiveAt, anchoredAt + 2.5 * day);
  assert.equal(autoDrained.recoverableBottle.bottle._id, "bad");
  assert.equal(autoDrained.lastWeeklyRate, 14);
  assert.equal(autoDrained.sealedBackupCount, 0);

  assert.equal(neverBought.inactiveReason, "finished");
  assert.equal(neverBought.inactiveAt, null);
  assert.equal(neverBought.recoverableBottle, null);
  assert.equal(neverBought.lastWeeklyRate, null);
});

test("classifyGroupMembers routes sealed-only and incoming-only members to sealed sorted alphabetically", () => {
  const members = [
    {
      supplement: supp("inc", "Zebra Incoming"),
      bottles: [
        bottle("bi1", 6, 40, 40),
        bottle("bi2", 3, 20, 20),
      ],
    },
    {
      supplement: supp("seal", "Apple Sealed"),
      bottles: [
        bottle("bs_old", -30, 30, 0, {
          deactivatedAt: now - 10 * day,
          lastPillsPerWeek: 4,
        }),
        bottle("bs_new", -2, 30, 30, { lastPillsPerWeek: 6 }),
      ],
    },
  ];

  const ledger = getGroupState(
    members.map((m) => ({ supplementId: m.supplement._id, bottles: m.bottles })),
    now,
    2,
    now,
    "manualOpen"
  );
  const classified = classifyGroupMembers(members, ledger, 2, true, now);

  assert.equal(classified.active.length, 0);
  assert.equal(classified.inactive.length, 0);
  assert.deepEqual(
    classified.sealed.map((m) => m.supplement.name),
    ["Apple Sealed", "Zebra Incoming"]
  );

  const [apple, zebra] = classified.sealed;
  assert.equal(apple.sealedTotalRemaining, 30);
  assert.equal(apple.incomingTotalRemaining, 0);
  assert.equal(apple.nextIncomingAt, null);
  assert.equal(apple.lastWeeklyRate, 6);

  assert.equal(zebra.sealedTotalRemaining, 0);
  assert.equal(zebra.incomingTotalRemaining, 60);
  assert.equal(zebra.nextIncomingAt, now + 3 * day);
  assert.equal(zebra.lastWeeklyRate, null);
});

test("computeGroupManageKpis summarizes counts, rates, weighted cost, and monthly spend", () => {
  const members = [
    {
      supplement: supp("a", "Active A"),
      bottles: [
        bottle("ba1", -5, 100, 50, {
          price: 20, // $0.20/unit
          pinnedOpen: true,
          pinnedPillsPerWeek: 7, // 1/day
        }),
        bottle("ba2", -2, 60, 60, { price: 30 }), // sealed spare
      ],
    },
    {
      supplement: supp("b", "Active B"),
      bottles: [
        bottle("bb1", -5, 100, 40, {
          price: 50, // $0.50/unit
          pinnedOpen: true,
          pinnedPillsPerWeek: 14, // 2/day
        }),
      ],
    },
    {
      supplement: supp("s", "Sealed C"),
      bottles: [
        bottle("bs1", -1, 30, 30),
        bottle("bs2", 5, 45, 45), // incoming
      ],
    },
    {
      supplement: supp("i", "Inactive D"),
      bottles: [
        bottle("bi1", -20, 30, 0, {
          deactivatedAt: now - 4 * day,
          deactivatedReason: "emptied",
        }),
      ],
    },
  ];

  const ledger = getGroupState(
    members.map((m) => ({ supplementId: m.supplement._id, bottles: m.bottles })),
    now,
    0,
    now,
    "manualOpen"
  );
  const classified = classifyGroupMembers(members, ledger, 0, true, now);
  const kpis = computeGroupManageKpis(classified, ledger, 0);

  assert.equal(kpis.activeCount, 2);
  assert.equal(kpis.sealedMemberCount, 1);
  assert.equal(kpis.inactiveMemberCount, 1);
  assert.equal(kpis.totalMembers, 4);
  assert.equal(kpis.totalBottles, 6);
  assert.equal(kpis.nonEmptyBottles, 5);
  assert.equal(kpis.openRemaining, 90);
  assert.equal(kpis.sealedRemaining, 90);
  assert.equal(kpis.incomingRemaining, 45);
  assert.equal(kpis.totalWeeklyRate, 21);
  // Rate-weighted cost: (1 * 0.20 + 2 * 0.50) / 3 = 1.20 / 3 = 0.40
  assert.ok(Math.abs(kpis.avgOpenCostPerUnit - 0.4) < 1e-9);
  // Monthly spend = 3/day * $0.40 * 30 = $36
  assert.ok(Math.abs(kpis.monthlySpend - 36) < 1e-9);

  // When paused (no active members), totalWeeklyRate and monthlySpend drop to 0
  const pausedMembers = [
    { supplement: supp("only", "Only Sealed"), bottles: [bottle("bo1", -1, 30, 30)] },
  ];
  const pausedLedger = getGroupState(
    pausedMembers.map((m) => ({ supplementId: m.supplement._id, bottles: m.bottles })),
    now,
    2,
    now,
    "manualOpen"
  );
  const classifiedPaused = classifyGroupMembers(pausedMembers, pausedLedger, 2, true, now);
  const pausedKpis = computeGroupManageKpis(classifiedPaused, pausedLedger, 2);
  assert.equal(pausedKpis.activeCount, 0);
  assert.equal(pausedKpis.totalWeeklyRate, 0);
  assert.equal(pausedKpis.monthlySpend, 0);
});

test("formatShortDate and formatWeeklyCadence format dates and cadences cleanly", () => {
  const nov24 = new Date(2026, 10, 24, 12, 0, 0).getTime();
  assert.equal(formatShortDate(nov24), "Nov 24");
  assert.equal(formatShortDate(Number.NaN), "");

  assert.equal(formatWeeklyCadence(0), "0/wk");
  assert.equal(formatWeeklyCadence(-2), "0/wk");
  assert.equal(formatWeeklyCadence(3), "3/wk");
  assert.equal(formatWeeklyCadence(2.5), "2.5/wk");
  assert.equal(formatWeeklyCadence(3.5), "3.5/wk");
  assert.equal(formatWeeklyCadence(7), "1/day");
  assert.equal(formatWeeklyCadence(14), "2/day");
  assert.equal(formatWeeklyCadence(10), "10/wk");
});
