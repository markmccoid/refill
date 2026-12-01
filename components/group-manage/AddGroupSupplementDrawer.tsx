"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Doc, Id } from "@/convex/_generated/dataModel";
import { fromDateInput, toDateInput } from "@/lib/add-supplement-utils";
import { isBottleAvailable } from "@/lib/supplement-utils";
import { unitLabel } from "@/lib/unit-label";
import { CadencePicker, type PersonOption } from "./CadencePicker";

const FORM_SUGGESTIONS = [
  "Powder",
  "Capsule",
  "Tablet",
  "Softgel",
  "Liquid",
  "Gummy",
];

function getPredominantForm(
  members: { supplement: Doc<"supplements"> }[]
): string {
  const counts = new Map<string, number>();
  for (const m of members) {
    const f = m.supplement.form?.trim();
    if (!f) continue;
    counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  let best = "Powder";
  let bestCount = 0;
  for (const [f, count] of counts) {
    if (count > bestCount) {
      best = f;
      bestCount = count;
    }
  }
  return best;
}

function getPredominantJarSize(
  members: { supplement: Doc<"supplements"> }[]
): number {
  const counts = new Map<number, number>();
  for (const m of members) {
    const size = m.supplement.jarSize;
    if (Number.isFinite(size) && size > 0) {
      counts.set(size, (counts.get(size) ?? 0) + 1);
    }
  }
  let best = 30;
  let bestCount = 0;
  for (const [size, count] of counts) {
    if (count > bestCount) {
      best = size;
      bestCount = count;
    }
  }
  return best;
}

function getLatestBottlePrice(
  members: { bottles: Doc<"bottles">[] }[]
): number {
  let latestAt = -Infinity;
  let latestPrice = 0;
  for (const m of members) {
    for (const b of m.bottles) {
      if (b.purchasedAt >= latestAt) {
        latestAt = b.purchasedAt;
        latestPrice = b.price;
      }
    }
  }
  return latestPrice;
}

export function AddGroupSupplementDrawer({
  group,
  isManual,
  people,
  ungroupedSolos,
  onClose,
  onNotice,
}: {
  group: {
    _id: Id<"groups">;
    name: string;
    members: { supplement: Doc<"supplements">; bottles: Doc<"bottles">[] }[];
  };
  isManual: boolean;
  people?: PersonOption[];
  ungroupedSolos: { _id: Id<"supplements">; name: string; brand?: string }[];
  onClose: () => void;
  onNotice?: (message: string) => void;
}) {
  const createMemberSupplement = useMutation(api.groups.createMemberSupplement);
  const addMember = useMutation(api.groups.addMember);
  const formDatalistId = useId();

  const defaultForm = useMemo(
    () => getPredominantForm(group.members),
    [group.members]
  );
  const defaultJarSize = useMemo(
    () => getPredominantJarSize(group.members),
    [group.members]
  );
  const defaultPrice = useMemo(
    () => getLatestBottlePrice(group.members),
    [group.members]
  );

  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [form, setForm] = useState(defaultForm);
  const [jarSizeText, setJarSizeText] = useState(String(defaultJarSize));
  const [qtyText, setQtyText] = useState("1");
  const [priceText, setPriceText] = useState(String(defaultPrice));
  const [purchasedAt, setPurchasedAt] = useState(() => toDateInput(Date.now()));
  const [purchaseUrl, setPurchaseUrl] = useState("");
  const [activateNow, setActivateNow] = useState(false);
  const [weeklyRate, setWeeklyRate] = useState(2);
  const [personId, setPersonId] = useState<Id<"people"> | undefined>(
    undefined
  );

  const [showMoveExisting, setShowMoveExisting] = useState(false);
  const [movingId, setMovingId] = useState<Id<"supplements"> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unit = unitLabel(form);
  const purchasedAtMs = purchasedAt ? fromDateInput(purchasedAt) : Date.now();
  const isIncoming = !isBottleAvailable(purchasedAtMs);

  const parsedJarSize = Math.max(0, Math.round(Number(jarSizeText) || 0));
  const parsedQty = Math.max(1, Math.min(20, Math.round(Number(qtyText) || 1)));
  const parsedPrice = Math.max(0, Number(priceText) || 0);

  const activePeople = (people ?? []).filter((p) => p.status !== "disabled");
  const effectivePersonId =
    activePeople.length === 1 ? (personId ?? activePeople[0]._id) : personId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Supplement name is required.");
      return;
    }
    if (!Number.isFinite(parsedJarSize) || parsedJarSize <= 0) {
      setError(`${unit.plural} per bottle must be greater than zero.`);
      return;
    }
    if (
      isManual &&
      activateNow &&
      !isIncoming &&
      (!Number.isFinite(weeklyRate) || weeklyRate <= 0)
    ) {
      setError("Cadence must be greater than zero to activate immediately.");
      return;
    }

    setSaving(true);
    try {
      const willActivate = isManual && activateNow && !isIncoming;
      await createMemberSupplement({
        groupId: group._id,
        name: trimmedName,
        brand: brand.trim() || undefined,
        form: form.trim() || undefined,
        jarSize: parsedJarSize,
        count: parsedJarSize,
        price: parsedPrice,
        qty: parsedQty,
        purchasedAt: purchasedAtMs,
        purchaseUrl: purchaseUrl.trim() || undefined,
        activate: willActivate
          ? {
              pillsPerWeek: weeklyRate,
              personId: effectivePersonId,
            }
          : undefined,
      });

      const bottleWord = parsedQty === 1 ? "bottle" : "bottles";
      onNotice?.(
        willActivate
          ? `Added ${trimmedName} (${parsedQty} ${bottleWord}) to ${group.name} and activated 1 on the counter.`
          : `Added ${trimmedName} (${parsedQty} ${bottleWord}) to ${group.name}.`
      );
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to add supplement to group."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleMoveExisting = async (solo: {
    _id: Id<"supplements">;
    name: string;
  }) => {
    setError(null);
    setMovingId(solo._id);
    try {
      await addMember({ groupId: group._id, supplementId: solo._id });
      onNotice?.(`Moved ${solo.name} into ${group.name}.`);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to move supplement into group."
      );
    } finally {
      setMovingId(null);
    }
  };

  return (
    <section
      aria-label={`Add supplement to ${group.name}`}
      className="bg-surface border border-primary/35 rounded-xl shadow-card p-4 space-y-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-text">
          Add new supplement to {group.name}
        </h2>
        <button
          type="button"
          onClick={onClose}
          disabled={saving || movingId !== null}
          className="min-h-11 md:min-h-0 px-3 py-1 rounded-lg text-xs font-semibold text-text-muted hover:text-text hover:bg-text/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          Cancel
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-critical-light border border-critical/25 text-critical px-3 py-2 rounded-lg text-xs font-medium"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="text-xs font-semibold text-text-label space-y-1 sm:col-span-2">
            <span className="block">Product / Flavor name *</span>
            <input
              type="text"
              required
              placeholder="e.g. Bombsicle · Gorilla Mode"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full min-h-11 md:min-h-0 px-3 py-1.5 border border-border-strong rounded-lg text-sm bg-surface text-text"
            />
          </label>

          <label className="text-xs font-semibold text-text-label space-y-1">
            <span className="block">Brand</span>
            <input
              type="text"
              placeholder="e.g. Gorilla Mind"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              className="w-full min-h-11 md:min-h-0 px-3 py-1.5 border border-border-strong rounded-lg text-sm bg-surface text-text"
            />
          </label>

          <label className="text-xs font-semibold text-text-label space-y-1">
            <span className="block">Form</span>
            <input
              type="text"
              list={formDatalistId}
              placeholder="e.g. Powder"
              value={form}
              onChange={(e) => setForm(e.target.value)}
              className="w-full min-h-11 md:min-h-0 px-3 py-1.5 border border-border-strong rounded-lg text-sm bg-surface text-text"
            />
            <datalist id={formDatalistId}>
              {FORM_SUGGESTIONS.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>

          <label className="text-xs font-semibold text-text-label space-y-1">
            <span className="block capitalize">{unit.plural} / bottle</span>
            <input
              type="number"
              min="1"
              value={jarSizeText}
              onChange={(e) => setJarSizeText(e.target.value)}
              className="w-full min-h-11 md:min-h-0 px-3 py-1.5 border border-border-strong rounded-lg font-mono tabular-nums text-sm bg-surface text-text"
            />
          </label>

          <label className="text-xs font-semibold text-text-label space-y-1">
            <span className="block">Bottles bought (1–20)</span>
            <input
              type="number"
              min="1"
              max="20"
              value={qtyText}
              onChange={(e) => setQtyText(e.target.value)}
              className="w-full min-h-11 md:min-h-0 px-3 py-1.5 border border-border-strong rounded-lg font-mono tabular-nums text-sm bg-surface text-text"
            />
          </label>

          <label className="text-xs font-semibold text-text-label space-y-1">
            <span className="block">Price / bottle ($)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
              className="w-full min-h-11 md:min-h-0 px-3 py-1.5 border border-border-strong rounded-lg font-mono tabular-nums text-sm bg-surface text-text"
            />
          </label>

          <label className="text-xs font-semibold text-text-label space-y-1">
            <span className="block">Available date</span>
            <input
              type="date"
              value={purchasedAt}
              onChange={(e) => setPurchasedAt(e.target.value)}
              className="w-full min-h-11 md:min-h-0 px-3 py-1.5 border border-border-strong rounded-lg text-sm bg-surface text-text"
            />
          </label>
        </div>

        <label className="text-xs font-semibold text-text-label space-y-1 block">
          <span className="block">Purchase URL (optional)</span>
          <input
            type="url"
            placeholder="https://store.com/product"
            value={purchaseUrl}
            onChange={(e) => setPurchaseUrl(e.target.value)}
            className="w-full min-h-11 md:min-h-0 px-3 py-1.5 border border-border-strong rounded-lg font-mono text-sm bg-surface text-text"
          />
        </label>

        {isManual && (
          <div className="space-y-2.5 rounded-lg bg-surface-alt border border-border p-3">
            <label className="inline-flex items-center gap-2 min-h-11 md:min-h-0 text-xs font-semibold text-text cursor-pointer select-none">
              <input
                type="checkbox"
                checked={activateNow && !isIncoming}
                disabled={isIncoming}
                onChange={(e) => setActivateNow(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span>Activate immediately</span>
              {isIncoming && (
                <span className="font-normal text-low">
                  (Future available dates stay sealed until arrival)
                </span>
              )}
            </label>

            {activateNow && !isIncoming && (
              <CadencePicker
                value={weeklyRate}
                onChange={setWeeklyRate}
                form={form}
                people={people}
                personId={effectivePersonId}
                onPersonChange={setPersonId}
                sampleCapacity={parsedJarSize}
                label="Initial cadence"
              />
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border">
          <Link
            href={`/supplements/new?groupId=${group._id}`}
            className="min-h-11 md:min-h-0 inline-flex items-center text-xs font-semibold text-primary hover:underline"
          >
            Full wizard / DSLD lookup →
          </Link>

          <button
            type="submit"
            disabled={saving}
            className="btn-primary min-h-11 md:min-h-0 py-2 px-4 text-xs disabled:opacity-40"
          >
            {saving ? "Saving…" : `Save to ${group.name}`}
          </button>
        </div>
      </form>

      {ungroupedSolos.length > 0 && (
        <div className="border-t border-border pt-3 space-y-2">
          <button
            type="button"
            onClick={() => setShowMoveExisting((v) => !v)}
            aria-expanded={showMoveExisting}
            className="min-h-11 md:min-h-0 w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-surface-alt border border-border-strong text-xs font-semibold text-text-muted hover:text-text transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            <span>
              Move an existing supplement into this group ({ungroupedSolos.length})
            </span>
            <span>{showMoveExisting ? "▴" : "▾"}</span>
          </button>

          {showMoveExisting && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ungroupedSolos.map((solo) => (
                <div
                  key={solo._id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface-alt px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-text truncate">
                      {solo.name}
                    </p>
                    {solo.brand && (
                      <p className="text-[11px] text-text-muted truncate">
                        {solo.brand}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={movingId !== null || saving}
                    onClick={() => void handleMoveExisting(solo)}
                    className="min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg bg-primary-light border border-primary/35 text-xs font-semibold text-primary hover:bg-primary-light/80 flex-shrink-0 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  >
                    {movingId === solo._id ? "Moving…" : "Move in"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
