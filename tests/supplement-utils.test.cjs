const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const Module = require("node:module");

function loadSupplementUtils() {
  const filename = path.join(__dirname, "..", "lib", "supplement-utils.ts");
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
  mod._compile(output, filename);
  return mod.exports;
}

const {
  getBottleStates,
  getBottleStatesForDosages,
  getConsumptionRate,
  getGroupState,
  getGroupStateForDosages,
  getGroupDaysLeft,
  hasPerBottleRates,
  getPerBottlePinnedLedger,
  getEffectiveGroupRate,
} = loadSupplementUtils();

const day = 86_400_000;
const jan1 = Date.UTC(2026, 0, 1, 12);

function bottle(count, availableOffsetDays, remaining = count) {
  return {
    count,
    price: count,
    purchasedAt: jan1 + availableOffsetDays * day,
    remainingAtAnchor: remaining,
  };
}

test("future bottles are incoming and do not deplete before available date", () => {
  const ledger = getBottleStates([bottle(30, 3)], jan1, 2, jan1 + 2 * day);

  assert.equal(ledger.onHand, 0);
  assert.equal(ledger.incomingCount, 30);
  assert.equal(ledger.bottleCount, 0);
  assert.equal(ledger.openCostPerPill, 0);
});

test("same calendar day is available even before the stored clock time", () => {
  // Dates are often saved at local noon; morning of that day must not be "incoming".
  const noon = Date.UTC(2026, 0, 1, 12);
  const morning = Date.UTC(2026, 0, 1, 9);
  const ledger = getBottleStates(
    [
      {
        count: 30,
        price: 30,
        purchasedAt: noon,
        remainingAtAnchor: 30,
      },
    ],
    morning,
    2,
    morning
  );

  assert.equal(ledger.onHand, 30);
  assert.equal(ledger.incomingCount, 0);
  assert.equal(ledger.bottleCount, 1);
});

test("next calendar day remains incoming", () => {
  const todayNoon = Date.UTC(2026, 0, 1, 12);
  const tomorrowNoon = Date.UTC(2026, 0, 2, 12);
  const lateToday = Date.UTC(2026, 0, 1, 20);
  const ledger = getBottleStates(
    [
      {
        count: 30,
        price: 30,
        purchasedAt: tomorrowNoon,
        remainingAtAnchor: 30,
      },
    ],
    todayNoon,
    2,
    lateToday
  );

  assert.equal(ledger.onHand, 0);
  assert.equal(ledger.incomingCount, 30);
});

test("future bottles do not accrue pill debt while unavailable", () => {
  // Available from local midnight of day+3; depletion runs from then to now (day+5),
  // not from the stored noon timestamp — so slightly more than 2 full days at rate 2.
  const ledger = getBottleStates([bottle(30, 3)], jan1, 2, jan1 + 5 * day);

  assert.equal(ledger.onHand, 25);
  assert.equal(ledger.incomingCount, 0);
  assert.equal(ledger.openRemaining, 25);
});

test("available bottles drain before future bottles join the queue", () => {
  const ledger = getBottleStates(
    [bottle(10, 0), bottle(30, 5)],
    jan1,
    2,
    jan1 + 6 * day
  );

  assert.equal(ledger.onHand, 28);
  assert.equal(ledger.states[0].remaining, 0);
  assert.equal(ledger.states[1].remaining, 28);
});

test("group state treats member future bottles as incoming", () => {
  const ledger = getGroupState(
    [
      { supplementId: "a", bottles: [bottle(10, 0)] },
      { supplementId: "b", bottles: [bottle(30, 3)] },
    ],
    jan1,
    2,
    jan1 + day
  );

  assert.equal(ledger.onHand, 8);
  assert.equal(ledger.incomingCount, 30);
  assert.equal(ledger.openSupplementId, "a");
  assert.deepEqual(ledger.openSupplementIds, ["a"]);
  assert.equal(ledger.consumptionPaused, false);
});

function pinned(count, availableOffsetDays, remaining = count) {
  return { ...bottle(count, availableOffsetDays, remaining), pinnedOpen: true };
}

test("manual-open equal-splits consumption across pinned bottles", () => {
  const ledger = getGroupState(
    [
      { supplementId: "a", bottles: [pinned(30, 0)] },
      { supplementId: "b", bottles: [pinned(30, 0)] },
      { supplementId: "c", bottles: [pinned(30, 0)] },
    ],
    jan1,
    2,
    jan1 + 3 * day,
    "manualOpen"
  );

  assert.equal(ledger.onHand, 84);
  assert.equal(ledger.states[0].remaining, 28);
  assert.equal(ledger.states[1].remaining, 28);
  assert.equal(ledger.states[2].remaining, 28);
  assert.deepEqual(ledger.openSupplementIds.sort(), ["a", "b", "c"]);
  assert.equal(ledger.openCostPerPill, 1);
});

test("manual-open redistributes leftover when one pinned bottle empties", () => {
  const ledger = getGroupState(
    [
      { supplementId: "a", bottles: [pinned(1, 0, 1)] },
      { supplementId: "b", bottles: [pinned(30, 0)] },
      { supplementId: "c", bottles: [pinned(30, 0)] },
    ],
    jan1,
    2,
    jan1 + 3 * day,
    "manualOpen"
  );

  assert.equal(ledger.states[0].remaining, 0);
  assert.equal(ledger.states[0].isOpen, false);
  assert.equal(ledger.states[1].remaining, 27.5);
  assert.equal(ledger.states[2].remaining, 27.5);
  assert.deepEqual(ledger.openSupplementIds.sort(), ["b", "c"]);
});

test("manual-open does not drain unpinned bottles and does not auto-fill", () => {
  const ledger = getGroupState(
    [
      { supplementId: "a", bottles: [pinned(2, 0, 2)] },
      { supplementId: "b", bottles: [bottle(30, 0)] },
    ],
    jan1,
    2,
    jan1 + 3 * day,
    "manualOpen"
  );

  assert.equal(ledger.states[0].remaining, 0);
  assert.equal(ledger.states[1].remaining, 30);
  assert.equal(ledger.onHand, 30);
  assert.equal(ledger.consumptionPaused, true);
  assert.equal(getGroupDaysLeft(ledger, 2), 0);
  assert.deepEqual(ledger.openSupplementIds, []);
});

test("manual-open incoming pinned bottles do not drain before available date", () => {
  const ledger = getGroupState(
    [
      { supplementId: "a", bottles: [pinned(10, 0)] },
      { supplementId: "b", bottles: [pinned(30, 3)] },
    ],
    jan1,
    2,
    jan1 + day,
    "manualOpen"
  );

  assert.equal(ledger.onHand, 8);
  assert.equal(ledger.incomingCount, 30);
  assert.equal(ledger.openSupplementId, "a");
  assert.equal(ledger.states[1].remaining, 30);
});

test("fifo drainMode ignores pinnedOpen and stays sequential", () => {
  const ledger = getGroupState(
    [
      { supplementId: "a", bottles: [bottle(10, 0)] },
      { supplementId: "b", bottles: [{ ...bottle(30, 0), pinnedOpen: true }] },
    ],
    jan1,
    2,
    jan1 + 3 * day,
    "fifo"
  );

  assert.equal(ledger.states[0].remaining, 4);
  assert.equal(ledger.states[1].remaining, 30);
  assert.equal(ledger.openSupplementId, "a");
  assert.equal(ledger.states[1].isOpen, false);
});

test("active pauses contribute zero current consumption", () => {
  const rate = getConsumptionRate(
    [{ pillsPerWeek: 7, pausedAt: jan1 }],
    jan1 + day
  );

  assert.equal(rate, 0);
});

test("expired pauses resume current consumption", () => {
  const rate = getConsumptionRate(
    [{ pillsPerWeek: 7, pausedAt: jan1, pauseUntil: jan1 + day }],
    jan1 + 2 * day
  );

  assert.equal(rate, 1);
});

test("pause-aware bottle ledger skips paused intervals", () => {
  const ledger = getBottleStatesForDosages(
    [bottle(30, 0)],
    jan1,
    [{ pillsPerWeek: 7, pausedAt: jan1 + day, pauseUntil: jan1 + 4 * day }],
    jan1 + 6 * day
  );

  assert.equal(ledger.onHand, 27);
});

function perBottlePinned(
  count,
  availableOffsetDays,
  pinnedPillsPerWeek,
  remaining = count,
  extra = {}
) {
  return {
    ...bottle(count, availableOffsetDays, remaining),
    pinnedOpen: true,
    pinnedPillsPerWeek,
    ...extra,
  };
}

test("hasPerBottleRates detects positive pinnedPillsPerWeek overrides", () => {
  assert.equal(hasPerBottleRates([bottle(30, 0)]), false);
  assert.equal(
    hasPerBottleRates([{ ...bottle(30, 0), pinnedPillsPerWeek: 0 }]),
    false
  );
  assert.equal(
    hasPerBottleRates([{ ...bottle(30, 0), pinnedPillsPerWeek: 7 }]),
    true
  );
});

test("per-bottle rates drain independently without redistributing leftover", () => {
  const ledger = getGroupState(
    [
      { supplementId: "a", bottles: [perBottlePinned(30, 0, 7, 2)] },
      { supplementId: "b", bottles: [perBottlePinned(30, 0, 14, 30)] },
    ],
    jan1,
    10,
    jan1 + 5 * day,
    "manualOpen"
  );

  assert.equal(ledger.usesPerBottleRates, true);
  assert.equal(ledger.states[0].remaining, 0);
  assert.equal(ledger.states[0].isOpen, false);
  assert.equal(ledger.states[0].isEmpty, true);
  assert.equal(ledger.states[0].ratePerDay, 0);

  // Bottle B drains strictly at 14/wk = 2/day over 5 days -> 20 remaining.
  assert.equal(ledger.states[1].remaining, 20);
  assert.equal(ledger.states[1].isOpen, true);
  assert.equal(ledger.states[1].ratePerDay, 2);
  assert.equal(ledger.activeRatePerDay, 2);
  assert.deepEqual(ledger.openSupplementIds, ["b"]);
});

test("per-bottle ledger computes analytical emptiedAt and preserves deactivatedAt", () => {
  const preDeactivated = jan1 - 3 * day;
  const ledger = getPerBottlePinnedLedger(
    [
      perBottlePinned(30, 0, 14, 5), // drains 2/day -> empties at jan1 + 2.5 days
      perBottlePinned(30, 0, 7, 20), // still open at jan1 + 6 days (14 left)
      {
        ...bottle(30, -5, 0),
        deactivatedAt: preDeactivated,
        deactivatedReason: "emptied",
      },
      bottle(30, -4, 0),
    ],
    jan1,
    jan1 + 6 * day
  );

  const [emptyNoDeactivated, drained, openBottle, preEmptied] = [
    ledger.states.find((s) => s.bottle.purchasedAt === jan1 - 4 * day),
    ledger.states.find((s) => s.bottle.remainingAtAnchor === 5),
    ledger.states.find((s) => s.bottle.remainingAtAnchor === 20),
    ledger.states.find((s) => s.bottle.deactivatedAt === preDeactivated),
  ];

  assert.equal(drained.remaining, 0);
  assert.equal(drained.emptiedAt, jan1 + 2.5 * day);
  assert.equal(openBottle.isOpen, true);
  assert.equal(openBottle.emptiedAt, null);
  assert.equal(preEmptied.emptiedAt, preDeactivated);
  assert.equal(emptyNoDeactivated.emptiedAt, null);
});

test("per-bottle rate-weighted openCostPerPill, activeRatePerDay, and getEffectiveGroupRate", () => {
  const b1 = {
    ...perBottlePinned(100, 0, 7, 50),
    price: 20, // $0.20/pill at 1/day
  };
  const b2 = {
    ...perBottlePinned(100, 0, 14, 50),
    price: 40, // $0.40/pill at 2/day
  };
  const ledger = getGroupState(
    [
      { supplementId: "a", bottles: [b1] },
      { supplementId: "b", bottles: [b2] },
    ],
    jan1,
    99,
    jan1,
    "manualOpen"
  );

  assert.equal(ledger.usesPerBottleRates, true);
  assert.equal(ledger.activeRatePerDay, 3);
  assert.ok(Math.abs(ledger.openCostPerPill - 1 / 3) < 1e-9);
  assert.equal(getEffectiveGroupRate(ledger, 99), 3);

  // Equal-split manualOpen keeps usesPerBottleRates false and uses fallback rate.
  const equalLedger = getGroupState(
    [
      { supplementId: "a", bottles: [{ ...bottle(30, 0), pinnedOpen: true }] },
    ],
    jan1,
    2.5,
    jan1,
    "manualOpen"
  );
  assert.equal(equalLedger.usesPerBottleRates, false);
  assert.equal(equalLedger.activeRatePerDay, 0);
  assert.equal(getEffectiveGroupRate(equalLedger, 2.5), 2.5);
});

test("per-bottle manualOpen freezes unpinned and incoming bottles and supports dosages dispatch", () => {
  const ledger = getGroupStateForDosages(
    [
      {
        supplementId: "a",
        bottles: [perBottlePinned(10, 0, 14, 4)], // empties at day 2
      },
      {
        supplementId: "b",
        bottles: [
          bottle(30, 0), // unpinned
          perBottlePinned(30, 3, 7), // incoming pinned
        ],
      },
    ],
    jan1,
    [{ personId: "p1", pillsPerWeek: 7 }],
    jan1 + 2 * day,
    "manualOpen"
  );

  assert.equal(ledger.usesPerBottleRates, true);
  assert.equal(ledger.activeRatePerDay, 0);
  assert.equal(getEffectiveGroupRate(ledger, 5), 0);
  assert.equal(ledger.consumptionPaused, true);
  assert.equal(ledger.states[0].remaining, 0);
  assert.equal(ledger.states[1].remaining, 30);
  assert.equal(ledger.states[2].remaining, 30);
  assert.equal(ledger.onHand, 30);
  assert.equal(ledger.incomingCount, 30);
});

test("fifo ignores pinnedPillsPerWeek and reports usesPerBottleRates false", () => {
  const ledger = getGroupState(
    [
      { supplementId: "a", bottles: [bottle(10, 0)] },
      {
        supplementId: "b",
        bottles: [perBottlePinned(30, 0, 14)],
      },
    ],
    jan1,
    2,
    jan1 + 3 * day,
    "fifo"
  );

  assert.equal(ledger.usesPerBottleRates, false);
  assert.equal(ledger.activeRatePerDay, 0);
  assert.equal(getEffectiveGroupRate(ledger, 2), 2);
  assert.equal(ledger.states[0].remaining, 4);
  assert.equal(ledger.states[1].remaining, 30);
  assert.equal(ledger.openSupplementId, "a");
});
