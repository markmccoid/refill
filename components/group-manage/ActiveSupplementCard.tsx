"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Doc, Id } from "@/convex/_generated/dataModel";
import {
  type ActiveGroupMember,
  formatShortDate,
  formatWeeklyCadence,
} from "@/lib/group-manage-utils";
import {
  type BottleState,
  getSupplementStatus,
  isBottleAvailable,
} from "@/lib/supplement-utils";
import { unitLabel, unitWord } from "@/lib/unit-label";
import { SupplementThumb } from "@/components/SupplementThumb";
import { AddBottleInline } from "./AddBottleInline";
import { CadencePicker, type PersonOption } from "./CadencePicker";

export function MemberBottleList({
  supplementId,
  supplementName,
  form,
  bottles,
  groupMemberCount,
  onNotice,
}: {
  supplementId: Id<"supplements">;
  supplementName: string;
  form?: string | null;
  bottles: BottleState<Doc<"bottles"> & { supplementId: string }>[];
  groupMemberCount: number;
  onNotice?: (message: string) => void;
}) {
  const addBottle = useMutation(api.bottles.add);
  const removeMember = useMutation(api.groups.removeMember);

  const [cloningId, setCloningId] = useState<string | null>(null);
  const [unlinking, setUnlinking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unit = unitLabel(form);

  const handleCloneOne = async (
    s: BottleState<Doc<"bottles"> & { supplementId: string }>
  ) => {
    setError(null);
    setCloningId(s.bottle._id);
    try {
      await addBottle({
        supplementId,
        count: s.bottle.count,
        price: s.bottle.price,
        purchaseUrl: s.bottle.purchaseUrl,
        purchasedAt: Date.now(),
        remaining: s.bottle.count,
        qty: 1,
      });
      onNotice?.(
        `Added 1 more bottle (${s.bottle.count} ${unit.plural}) to ${supplementName}.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to add matching bottle."
      );
    } finally {
      setCloningId(null);
    }
  };

  const handleUnlink = async () => {
    const confirmMessage =
      groupMemberCount <= 2
        ? `Unlink ${supplementName} from this group? Because only one supplement will remain, the group will dissolve and both will become solo supplements.`
        : `Unlink ${supplementName} from this group? Its bottles and current remaining counts will stay intact as a solo supplement.`;
    if (!window.confirm(confirmMessage)) return;
    setError(null);
    setUnlinking(true);
    try {
      await removeMember({ supplementId });
      onNotice?.(`Unlinked ${supplementName} from the group.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unlink.");
    } finally {
      setUnlinking(false);
    }
  };

  return (
    <div className="border-t border-border pt-3 space-y-2.5">
      {error && (
        <div
          role="alert"
          className="bg-critical-light border border-critical/25 text-critical px-3 py-2 rounded-lg text-xs font-medium"
        >
          {error}
        </div>
      )}

      {bottles.length === 0 ? (
        <p className="text-xs text-text-muted">No bottles logged yet.</p>
      ) : (
        <div className="space-y-1.5">
          {bottles.map((s, idx) => {
            const available = isBottleAvailable(s.bottle.purchasedAt);
            const isPaused =
              !s.isOpen &&
              s.remaining > 0 &&
              s.bottle.deactivatedReason === "paused";
            const badge =
              s.isOpen && s.remaining > 0
                ? {
                    label: "Active",
                    cls: "bg-on-track-light text-on-track border-on-track/30",
                  }
                : !available && s.remaining > 0
                  ? {
                      label: "Incoming",
                      cls: "bg-low-light text-low border-dashed border-low/40",
                    }
                  : isPaused
                    ? {
                        label: "Paused",
                        cls: "bg-low-light text-low border-low/30",
                      }
                    : s.remaining <= 0
                      ? {
                          label: "Empty",
                          cls: "bg-surface text-text-faint border-border",
                        }
                      : {
                          label: "Sealed",
                          cls: "bg-primary-light text-primary border-primary/30",
                        };

            const dateTs =
              s.remaining <= 0
                ? (s.emptiedAt ?? s.bottle.deactivatedAt)
                : null;
            const dateText = dateTs
              ? `out ${formatShortDate(dateTs)}`
              : !available && s.remaining > 0
                ? `arrives ${formatShortDate(s.bottle.purchasedAt)}`
                : formatShortDate(s.bottle.purchasedAt);

            return (
              <div
                key={s.bottle._id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs bg-surface-alt ${
                  s.remaining <= 0
                    ? "border-border opacity-75"
                    : s.isOpen
                      ? "border-primary/35"
                      : "border-border-strong"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="font-mono tabular-nums font-bold text-text-muted">
                    #{idx + 1}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-text">
                    {Math.round(s.remaining)} / {s.bottle.count}
                  </span>
                  <span className="font-mono tabular-nums text-text-muted">
                    ${s.bottle.price.toFixed(2)}
                  </span>
                  <span className="font-mono tabular-nums text-text-faint">
                    ${s.costPerPill.toFixed(2)}/{unit.singular}
                  </span>
                  <span className="text-text-faint">{dateText}</span>
                </div>

                <button
                  type="button"
                  onClick={() => handleCloneOne(s)}
                  disabled={cloningId !== null || unlinking}
                  className="min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg bg-surface border border-border-strong text-xs font-semibold text-primary hover:bg-primary-light/50 transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  {cloningId === s.bottle._id ? "Adding…" : "+1 same"}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-1">
        <Link
          href={`/supplements/${supplementId}`}
          className="min-h-11 md:min-h-0 inline-flex items-center text-xs font-semibold text-text-muted hover:text-primary hover:underline"
        >
          Open supplement page →
        </Link>
        <button
          type="button"
          onClick={handleUnlink}
          disabled={unlinking}
          className="min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg text-xs font-semibold text-critical hover:bg-critical-light transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-critical/40"
        >
          {unlinking ? "Unlinking…" : "Unlink"}
        </button>
      </div>
    </div>
  );
}

type OpenPanel = null | "adjust" | "rate" | "addBottle" | "bottles";

export function ActiveSupplementCard({
  member,
  isManual,
  groupMemberCount,
  people,
  onNotice,
  onEditGroupDosage,
}: {
  member: ActiveGroupMember<Doc<"supplements">, Doc<"bottles">>;
  isManual: boolean;
  groupMemberCount: number;
  people?: PersonOption[];
  onNotice?: (message: string) => void;
  onEditGroupDosage?: () => void;
}) {
  const recountBottle = useMutation(api.bottles.recount);
  const updateBottleRate = useMutation(api.groups.updateBottleRate);
  const deactivateBottle = useMutation(api.groups.deactivateBottle);

  const adjustInputId = useId();

  const [openPanel, setOpenPanel] = useState<OpenPanel>(null);
  const [adjustText, setAdjustText] = useState("");
  const [rateDraft, setRateDraft] = useState(2);
  const [personDraft, setPersonDraft] = useState<Id<"people"> | undefined>(
    undefined
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const primaryOpen = member.openBottles[0];
  const unit = unitLabel(member.supplement.form);
  const roundedRemaining = Math.round(member.openRemaining);
  const status = getSupplementStatus(member.openDaysLeft);
  const pct =
    member.openCapacity > 0
      ? Math.min(
          100,
          Math.max(0, (member.openRemaining / member.openCapacity) * 100)
        )
      : 0;

  const activePeople = (people ?? []).filter((p) => p.status !== "disabled");
  const attributedPersonName =
    activePeople.length > 1 && primaryOpen?.bottle.pinnedPersonId
      ? activePeople.find((p) => p._id === primaryOpen.bottle.pinnedPersonId)
          ?.name
      : undefined;

  const lastBottleState =
    member.bottles.length > 0
      ? member.bottles[member.bottles.length - 1]
      : null;

  const togglePanel = (panel: Exclude<OpenPanel, null>) => {
    setError(null);
    if (openPanel === panel) {
      setOpenPanel(null);
      return;
    }
    if (panel === "adjust" && primaryOpen) {
      setAdjustText(String(Math.round(primaryOpen.remaining)));
    }
    if (panel === "rate" && primaryOpen) {
      const initialRate =
        member.effectiveWeeklyRate > 0
          ? member.effectiveWeeklyRate
          : (primaryOpen.bottle.pinnedPillsPerWeek ??
            primaryOpen.bottle.lastPillsPerWeek ??
            2);
      setRateDraft(initialRate);
      setPersonDraft(primaryOpen.bottle.pinnedPersonId);
    }
    setOpenPanel(panel);
  };

  const handleAdjustDelta = (delta: number) => {
    if (!primaryOpen) return;
    const base =
      adjustText.trim() === ""
        ? Math.round(primaryOpen.remaining)
        : Number(adjustText);
    const current = Number.isFinite(base)
      ? base
      : Math.round(primaryOpen.remaining);
    const next = Math.max(
      0,
      Math.min(primaryOpen.bottle.count, Math.round(current + delta))
    );
    setAdjustText(String(next));
  };

  const handleSaveAdjust = async () => {
    if (!primaryOpen) return;
    setError(null);
    const parsed = Number(adjustText);
    const raw =
      adjustText.trim() === "" || !Number.isFinite(parsed)
        ? Math.round(primaryOpen.remaining)
        : parsed;
    const clamped = Math.max(
      0,
      Math.min(primaryOpen.bottle.count, Math.round(raw))
    );

    setBusy(true);
    try {
      await recountBottle({
        id: primaryOpen.bottle._id,
        remaining: clamped,
      });
      setOpenPanel(null);
      onNotice?.(
        clamped === 0
          ? `${member.supplement.name} reached 0 ${unit.plural} and moved out of Active.`
          : `Updated ${member.supplement.name} to ${clamped} / ${primaryOpen.bottle.count} ${unitWord(clamped, member.supplement.form)} left.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save recount.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRate = async ({
    pillsPerWeek,
    personId,
  }: {
    pillsPerWeek: number;
    personId?: Id<"people">;
  }) => {
    if (!primaryOpen) return;
    setError(null);
    setBusy(true);
    try {
      await updateBottleRate({
        bottleId: primaryOpen.bottle._id,
        pillsPerWeek,
        personId,
      });
      setOpenPanel(null);
      onNotice?.(
        `Updated ${member.supplement.name} cadence to ${formatWeeklyCadence(pillsPerWeek)}.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update cadence."
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePause = async () => {
    if (member.openBottles.length === 0) return;
    setError(null);
    setBusy(true);
    try {
      for (const open of member.openBottles) {
        await deactivateBottle({
          bottleId: open.bottle._id,
          reason: "paused",
        });
      }
      setOpenPanel(null);
      onNotice?.(`Paused ${member.supplement.name} and moved it to Inactive.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to pause bottle.");
    } finally {
      setBusy(false);
    }
  };

  const dotClass =
    status === "critical"
      ? "bg-critical shadow-[0_0_0_3px] shadow-critical/20"
      : status === "low"
        ? "bg-low shadow-[0_0_0_3px] shadow-low/20"
        : "bg-on-track shadow-[0_0_0_3px] shadow-on-track/20";

  const fillClass =
    status === "critical"
      ? "bg-critical"
      : status === "low"
        ? "bg-low"
        : "bg-on-track";

  const cardBorderClass =
    status === "critical"
      ? "border-critical/40"
      : status === "low"
        ? "border-low/40"
        : "border-border-strong";

  const parsedAdjust = Number(adjustText);
  const isFullSelected =
    primaryOpen != null &&
    adjustText.trim() !== "" &&
    Number.isFinite(parsedAdjust) &&
    Math.round(parsedAdjust) === primaryOpen.bottle.count;

  return (
    <div
      className={`bg-surface border ${cardBorderClass} rounded-xl shadow-card p-3 sm:p-4 space-y-3`}
    >
      <div className="grid grid-cols-1 md:grid-cols-[minmax(225px,1.35fr)_minmax(205px,1.1fr)_auto] gap-3 items-center">
        {/* 1. Identity */}
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href={`/supplements/${member.supplement._id}`}
            tabIndex={-1}
            className="flex-shrink-0 rounded-lg hover:opacity-90 transition-opacity"
          >
            <SupplementThumb
              iconId={member.supplement.iconId}
              imageUrl={member.supplement.imageUrl}
              name={member.supplement.name}
              size="sm"
            />
          </Link>

          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dotClass}`} />
              <Link
                href={`/supplements/${member.supplement._id}`}
                className="text-sm font-bold text-text hover:text-primary hover:underline truncate"
              >
                {member.supplement.name}
              </Link>
              {member.supplement.brand && (
                <span className="text-xs text-text-muted truncate">
                  · {member.supplement.brand}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <span className={`pill text-xs px-2 py-0.5 status-${status}`}>
                {Number.isFinite(member.openDaysLeft)
                  ? `~${member.openDaysLeft}d left`
                  : "Paused"}
              </span>
              <button
                type="button"
                onClick={() => togglePanel("bottles")}
                aria-expanded={openPanel === "bottles"}
                className={`min-h-11 md:min-h-0 px-2 py-0.5 rounded-md border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  openPanel === "bottles"
                    ? "bg-primary-light border-primary/35 text-primary"
                    : "bg-surface-alt border-border-strong text-text-muted hover:text-text"
                }`}
              >
                {member.bottles.length}{" "}
                {member.bottles.length === 1 ? "bottle" : "bottles"}
                {member.sealedCount > 0 ? ` · +${member.sealedCount} sealed` : ""}
                {member.incomingCount > 0
                  ? ` · +${member.incomingCount} incoming`
                  : ""}{" "}
                ▾
              </button>
            </div>
          </div>
        </div>

        {/* 2. Clean Readout + Adjust */}
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-sm text-text-muted">
              <strong className="font-mono tabular-nums text-text font-bold">
                {roundedRemaining}
              </strong>{" "}
              /{" "}
              <span className="font-mono tabular-nums">
                {member.openCapacity}
              </span>{" "}
              {unitWord(roundedRemaining, member.supplement.form)} left
            </span>
            <button
              type="button"
              onClick={() => togglePanel("adjust")}
              aria-expanded={openPanel === "adjust"}
              className={`min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                openPanel === "adjust"
                  ? "bg-primary-light border-primary/35 text-primary"
                  : "bg-surface-alt border-border-strong text-text-muted hover:text-text hover:border-primary/35"
              }`}
            >
              Adjust
            </button>
          </div>

          <div className="supply-track">
            <div
              className={`supply-fill transition-all ${fillClass}`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* 3. Right Actions */}
        <div className="flex items-center gap-1.5 flex-wrap md:justify-end">
          {isManual ? (
            <>
              <button
                type="button"
                onClick={() => togglePanel("rate")}
                aria-expanded={openPanel === "rate"}
                title="Edit intake cadence"
                className={`min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg border font-mono tabular-nums text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  openPanel === "rate"
                    ? "bg-primary-light border-primary/35 text-primary"
                    : "bg-surface-alt border-border-strong text-text hover:border-primary/35 hover:text-primary"
                }`}
              >
                {member.effectiveWeeklyRate > 0
                  ? formatWeeklyCadence(member.effectiveWeeklyRate)
                  : "Set rate"}
                {attributedPersonName ? ` · ${attributedPersonName}` : ""}
              </button>

              <button
                type="button"
                onClick={() => togglePanel("addBottle")}
                aria-expanded={openPanel === "addBottle"}
                className={`min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  openPanel === "addBottle"
                    ? "bg-primary text-white border-primary"
                    : "bg-primary-light border-primary/35 text-primary hover:bg-primary-light/80"
                }`}
              >
                + Bottle
              </button>

              <button
                type="button"
                onClick={handlePause}
                disabled={busy}
                className="min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg text-xs font-semibold text-text-muted hover:text-text hover:bg-text/5 transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                Pause
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => togglePanel("addBottle")}
                aria-expanded={openPanel === "addBottle"}
                className={`min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  openPanel === "addBottle"
                    ? "bg-primary text-white border-primary"
                    : "bg-primary-light border-primary/35 text-primary hover:bg-primary-light/80"
                }`}
              >
                + Bottle
              </button>

              <button
                type="button"
                onClick={() => onEditGroupDosage?.()}
                className="min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg border border-border-strong bg-surface-alt font-mono tabular-nums text-xs font-semibold text-text-muted hover:text-text hover:border-primary/35 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                {formatWeeklyCadence(member.effectiveWeeklyRate)} · Shared
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-critical-light border border-critical/25 text-critical px-3 py-2 rounded-lg text-xs font-medium"
        >
          {error}
        </div>
      )}

      {openPanel === "adjust" && primaryOpen && (
        <div className="border-t border-border pt-3 flex flex-wrap items-center gap-2.5">
          <label
            htmlFor={adjustInputId}
            className="text-xs font-semibold text-text"
          >
            Actual {unit.plural} left (0–{primaryOpen.bottle.count})
          </label>
          <input
            id={adjustInputId}
            type="number"
            min="0"
            max={primaryOpen.bottle.count}
            step="1"
            value={adjustText}
            onChange={(e) => setAdjustText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleSaveAdjust();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setOpenPanel(null);
              }
            }}
            className="w-20 min-h-11 md:min-h-0 px-2.5 py-1 border border-border-strong rounded-lg font-mono tabular-nums text-sm bg-surface text-text"
          />

          <div className="inline-flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => handleAdjustDelta(5)}
              className="min-h-11 md:min-h-0 px-2.5 py-1 rounded-full text-xs font-semibold bg-surface-alt border border-border-strong text-text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              +5
            </button>
            <button
              type="button"
              onClick={() => handleAdjustDelta(10)}
              className="min-h-11 md:min-h-0 px-2.5 py-1 rounded-full text-xs font-semibold bg-surface-alt border border-border-strong text-text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              +10
            </button>
            <button
              type="button"
              onClick={() => setAdjustText(String(primaryOpen.bottle.count))}
              className={`min-h-11 md:min-h-0 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                isFullSelected
                  ? "bg-primary-light border-primary/35 text-primary"
                  : "bg-surface-alt border-border-strong text-text-muted hover:text-text"
              }`}
            >
              Full
            </button>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={() => setOpenPanel(null)}
              disabled={busy}
              className="min-h-11 md:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold text-text-muted hover:text-text hover:bg-text/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSaveAdjust()}
              disabled={busy}
              className="btn-primary min-h-11 md:min-h-0 py-1.5 px-3 text-xs disabled:opacity-40"
            >
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}

      {openPanel === "rate" && isManual && primaryOpen && (
        <div className="border-t border-border pt-3">
          <CadencePicker
            value={rateDraft}
            onChange={setRateDraft}
            form={member.supplement.form}
            people={people}
            personId={personDraft}
            onPersonChange={setPersonDraft}
            sampleCapacity={primaryOpen.bottle.count}
            label="Cadence"
            onSubmit={handleSaveRate}
            onCancel={() => setOpenPanel(null)}
            submitLabel="Save rate"
            submitting={busy}
          />
        </div>
      )}

      {openPanel === "addBottle" && (
        <AddBottleInline
          supplement={member.supplement}
          lastBottle={lastBottleState?.bottle ?? null}
          isManual={isManual}
          allowImmediateActivate={false}
          defaultWeeklyRate={member.effectiveWeeklyRate}
          people={people}
          onDone={() => setOpenPanel(null)}
          onCancel={() => setOpenPanel(null)}
          onNotice={onNotice}
        />
      )}

      {openPanel === "bottles" && (
        <MemberBottleList
          supplementId={member.supplement._id}
          supplementName={member.supplement.name}
          form={member.supplement.form}
          bottles={member.bottles}
          groupMemberCount={groupMemberCount}
          onNotice={onNotice}
        />
      )}
    </div>
  );
}
