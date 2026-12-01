"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { fromDateInput, toDateInput } from "@/lib/add-supplement-utils";
import { isBottleAvailable } from "@/lib/supplement-utils";
import { unitLabel } from "@/lib/unit-label";
import { CadencePicker, type PersonOption } from "./CadencePicker";

export function AddBottleInline({
  supplement,
  lastBottle,
  isManual,
  allowImmediateActivate = false,
  defaultWeeklyRate,
  people,
  onDone,
  onCancel,
  onNotice,
}: {
  supplement: {
    _id: Id<"supplements">;
    name: string;
    form?: string;
    jarSize: number;
  };
  lastBottle?: { count: number; price: number; purchaseUrl?: string } | null;
  isManual: boolean;
  allowImmediateActivate?: boolean;
  defaultWeeklyRate?: number | null;
  people?: PersonOption[];
  onDone: () => void;
  onCancel: () => void;
  onNotice?: (message: string) => void;
}) {
  const addBottle = useMutation(api.bottles.add);
  const activateBottle = useMutation(api.groups.activateBottle);

  const initialCount =
    supplement.jarSize > 0
      ? supplement.jarSize
      : lastBottle?.count && lastBottle.count > 0
        ? lastBottle.count
        : 30;
  const initialPrice = lastBottle ? lastBottle.price : 0;

  const [qtyText, setQtyText] = useState("1");
  const [countText, setCountText] = useState(String(initialCount));
  const [priceText, setPriceText] = useState(String(initialPrice));
  const [purchasedAt, setPurchasedAt] = useState(() => toDateInput(Date.now()));
  const [purchaseUrl, setPurchaseUrl] = useState(
    lastBottle?.purchaseUrl ?? ""
  );
  const [activateNow, setActivateNow] = useState(false);
  const [weeklyRate, setWeeklyRate] = useState<number>(
    defaultWeeklyRate && defaultWeeklyRate > 0 ? defaultWeeklyRate : 2
  );
  const [personId, setPersonId] = useState<Id<"people"> | undefined>(
    undefined
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unit = unitLabel(supplement.form);
  const purchasedAtMs = purchasedAt ? fromDateInput(purchasedAt) : Date.now();
  const isIncoming = !isBottleAvailable(purchasedAtMs);
  const canActivateImmediately = isManual && Boolean(allowImmediateActivate);

  const parsedQty = Math.max(1, Math.min(99, Math.round(Number(qtyText) || 1)));
  const parsedCount = Math.max(0, Math.round(Number(countText) || 0));
  const parsedPrice = Math.max(0, Number(priceText) || 0);

  const activePeople = (people ?? []).filter((p) => p.status !== "disabled");
  const effectivePersonId =
    activePeople.length === 1 ? (personId ?? activePeople[0]._id) : personId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!Number.isFinite(parsedCount) || parsedCount <= 0) {
      setError(`Bottle capacity (${unit.plural}) must be greater than zero.`);
      return;
    }
    if (
      canActivateImmediately &&
      activateNow &&
      !isIncoming &&
      (!Number.isFinite(weeklyRate) || weeklyRate <= 0)
    ) {
      setError("Cadence must be greater than zero to activate immediately.");
      return;
    }

    setSaving(true);
    try {
      const bottleId = await addBottle({
        supplementId: supplement._id,
        count: parsedCount,
        price: parsedPrice,
        purchaseUrl: purchaseUrl.trim() || undefined,
        purchasedAt: purchasedAtMs,
        remaining: parsedCount,
        qty: parsedQty,
      });

      const willActivate = canActivateImmediately && activateNow && !isIncoming;
      if (willActivate) {
        await activateBottle({
          bottleId,
          pillsPerWeek: weeklyRate,
          personId: effectivePersonId,
        });
      }

      const bottleWord = parsedQty === 1 ? "bottle" : "bottles";
      onNotice?.(
        willActivate
          ? `Added ${parsedQty} ${bottleWord} (${parsedCount} ${unit.plural} each) to ${supplement.name} and activated 1 on the counter.`
          : isIncoming
            ? `Logged ${parsedQty} incoming ${bottleWord} (${parsedCount} ${unit.plural} each) for ${supplement.name}.`
            : `Added ${parsedQty} ${bottleWord} (${parsedCount} ${unit.plural} each) to ${supplement.name}.`
      );
      onDone();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to add bottle. Try again."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="border-t border-border pt-3 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-text">
          Add bottle(s) to {supplement.name}
        </p>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg text-xs font-semibold text-text-muted hover:text-text hover:bg-text/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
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

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
        <label className="text-xs font-semibold text-text-label space-y-1">
          <span className="block">Qty</span>
          <input
            type="number"
            min="1"
            max="99"
            value={qtyText}
            onChange={(e) => setQtyText(e.target.value)}
            className="w-full min-h-11 md:min-h-0 px-2.5 py-1.5 border border-border-strong rounded-lg font-mono tabular-nums text-sm bg-surface text-text"
          />
        </label>

        <label className="text-xs font-semibold text-text-label space-y-1">
          <span className="block capitalize">{unit.plural} / bottle</span>
          <input
            type="number"
            min="1"
            value={countText}
            onChange={(e) => setCountText(e.target.value)}
            className="w-full min-h-11 md:min-h-0 px-2.5 py-1.5 border border-border-strong rounded-lg font-mono tabular-nums text-sm bg-surface text-text"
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
            className="w-full min-h-11 md:min-h-0 px-2.5 py-1.5 border border-border-strong rounded-lg font-mono tabular-nums text-sm bg-surface text-text"
          />
        </label>

        <label className="text-xs font-semibold text-text-label space-y-1">
          <span className="block">Available date</span>
          <input
            type="date"
            value={purchasedAt}
            onChange={(e) => setPurchasedAt(e.target.value)}
            className="w-full min-h-11 md:min-h-0 px-2.5 py-1.5 border border-border-strong rounded-lg text-sm bg-surface text-text"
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
          className="w-full min-h-11 md:min-h-0 px-2.5 py-1.5 border border-border-strong rounded-lg font-mono text-sm bg-surface text-text"
        />
      </label>

      {canActivateImmediately && (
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
                (Available date is in the future — incoming bottles stay sealed until arrival)
              </span>
            )}
          </label>

          {activateNow && !isIncoming && (
            <CadencePicker
              value={weeklyRate}
              onChange={setWeeklyRate}
              form={supplement.form}
              people={people}
              personId={effectivePersonId}
              onPersonChange={setPersonId}
              sampleCapacity={parsedCount}
              label="Initial cadence"
            />
          )}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="min-h-11 md:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold text-text-muted hover:text-text hover:bg-text/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="btn-primary min-h-11 md:min-h-0 py-1.5 px-3.5 text-xs disabled:opacity-40"
        >
          {saving ? "Adding…" : "Add bottle"}
        </button>
      </div>
    </form>
  );
}
