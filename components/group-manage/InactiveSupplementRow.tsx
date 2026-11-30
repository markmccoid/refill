"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Doc, Id } from "@/convex/_generated/dataModel";
import {
  formatShortDate,
  formatWeeklyCadence,
  type InactiveGroupMember,
  type InactiveReason,
} from "@/lib/group-manage-utils";
import { isBottleAvailable } from "@/lib/supplement-utils";
import { unitLabel, unitWord } from "@/lib/unit-label";
import { SupplementThumb } from "@/components/SupplementThumb";
import { MemberBottleList } from "./ActiveSupplementCard";
import { AddBottleInline } from "./AddBottleInline";
import { CadencePicker, type PersonOption } from "./CadencePicker";

type OpenPanel = null | "reactivate" | "addBottle" | "bottles";

const REASON_LABELS: Record<InactiveReason, string> = {
  paused: "Paused",
  "auto-drained": "Auto-drained",
  finished: "Finished",
};

export function InactiveSupplementRow({
  member,
  isManual,
  groupMemberCount,
  people,
  onNotice,
}: {
  member: InactiveGroupMember<Doc<"supplements">, Doc<"bottles">>;
  isManual: boolean;
  groupMemberCount: number;
  people?: PersonOption[];
  onNotice?: (message: string) => void;
}) {
  const reactivateBottle = useMutation(api.groups.reactivateBottle);
  const remainingInputId = useId();

  const [openPanel, setOpenPanel] = useState<OpenPanel>(null);
  const [remainingText, setRemainingText] = useState("8");
  const [rateDraft, setRateDraft] = useState(
    member.lastWeeklyRate && member.lastWeeklyRate > 0
      ? member.lastWeeklyRate
      : 2
  );
  const [personDraft, setPersonDraft] = useState<Id<"people"> | undefined>(
    undefined
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unit = unitLabel(member.supplement.form);
  const recoverable = member.recoverableBottle;
  const canReactivate =
    isManual &&
    recoverable !== null &&
    isBottleAvailable(recoverable.bottle.purchasedAt);

  const lastBottleState =
    member.bottles.length > 0
      ? member.bottles[member.bottles.length - 1]
      : null;

  const reasonLabel = REASON_LABELS[member.inactiveReason];
  const inactiveBadgeText =
    member.inactiveAt !== null
      ? `Inactive ${formatShortDate(member.inactiveAt)} · ${reasonLabel}`
      : reasonLabel;

  const togglePanel = (panel: Exclude<OpenPanel, null>) => {
    setError(null);
    if (openPanel === panel) {
      setOpenPanel(null);
      return;
    }
    if (panel === "reactivate" && recoverable) {
      const initialRemaining =
        member.inactiveReason === "paused" && recoverable.remaining > 0
          ? Math.max(
              1,
              Math.min(
                recoverable.bottle.count,
                Math.round(recoverable.remaining)
              )
            )
          : Math.min(8, recoverable.bottle.count);
      setRemainingText(String(initialRemaining));
      setRateDraft(
        member.lastWeeklyRate && member.lastWeeklyRate > 0
          ? member.lastWeeklyRate
          : 2
      );
      setPersonDraft(recoverable.bottle.pinnedPersonId);
    }
    setOpenPanel(panel);
  };

  const handleConfirmReactivate = async ({
    pillsPerWeek,
    personId,
  }: {
    pillsPerWeek: number;
    personId?: Id<"people">;
  }) => {
    if (!recoverable) return;
    setError(null);
    const parsedRemaining = Math.round(Number(remainingText));
    if (!Number.isFinite(parsedRemaining) || parsedRemaining <= 0) {
      setError(`Enter at least 1 ${unit.singular} left to reactivate.`);
      return;
    }
    const clampedRemaining = Math.max(
      1,
      Math.min(recoverable.bottle.count, parsedRemaining)
    );

    setBusy(true);
    try {
      await reactivateBottle({
        bottleId: recoverable.bottle._id,
        remaining: clampedRemaining,
        pillsPerWeek,
        personId,
      });
      setOpenPanel(null);
      onNotice?.(
        `Reactivated ${member.supplement.name} with ${clampedRemaining} ${unitWord(clampedRemaining, member.supplement.form)} left at ${formatWeeklyCadence(pillsPerWeek)}.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to reactivate bottle."
      );
    } finally {
      setBusy(false);
    }
  };

  const quickChips = recoverable
    ? [5, 8, 10, 15].filter((n) => n <= recoverable.bottle.count)
    : [];
  const parsedRemaining = Math.round(Number(remainingText));

  return (
    <div className="bg-surface-alt border border-border rounded-xl p-3 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            href={`/supplements/${member.supplement._id}`}
            tabIndex={-1}
            className="flex-shrink-0 rounded-lg opacity-75 hover:opacity-100 transition-opacity"
          >
            <SupplementThumb
              iconId={member.supplement.iconId}
              imageUrl={member.supplement.imageUrl}
              name={member.supplement.name}
              size="xs"
            />
          </Link>

          <div className="flex flex-wrap items-center gap-2 min-w-0">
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

            <span className="font-mono tabular-nums text-xs font-semibold px-2 py-0.5 rounded-md bg-surface border border-border-strong text-text-muted whitespace-nowrap">
              {inactiveBadgeText}
            </span>

            {member.lastWeeklyRate !== null && member.lastWeeklyRate > 0 && (
              <span className="font-mono tabular-nums text-xs text-text-faint whitespace-nowrap">
                was {formatWeeklyCadence(member.lastWeeklyRate)}
              </span>
            )}

            {member.sealedBackupCount > 0 && (
              <span className="font-mono tabular-nums text-xs font-semibold text-primary whitespace-nowrap">
                +{member.sealedBackupCount} sealed
              </span>
            )}

            <button
              type="button"
              onClick={() => togglePanel("bottles")}
              aria-expanded={openPanel === "bottles"}
              className={`min-h-11 md:min-h-0 px-2 py-0.5 rounded-md border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                openPanel === "bottles"
                  ? "bg-primary-light border-primary/35 text-primary"
                  : "bg-surface border-border-strong text-text-muted hover:text-text"
              }`}
            >
              {member.bottles.length}{" "}
              {member.bottles.length === 1 ? "bottle" : "bottles"} ▾
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {canReactivate && (
            <button
              type="button"
              onClick={() => togglePanel("reactivate")}
              aria-expanded={openPanel === "reactivate"}
              className={`min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-low/40 ${
                openPanel === "reactivate"
                  ? "bg-low-light border-low text-low ring-2 ring-low/25"
                  : "bg-low-light border-low/35 text-low hover:bg-low-light/80"
              }`}
            >
              Reactivate
            </button>
          )}

          <button
            type="button"
            onClick={() => togglePanel("addBottle")}
            aria-expanded={openPanel === "addBottle"}
            className={`min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              openPanel === "addBottle"
                ? "bg-primary-light text-primary border border-primary/35"
                : "text-text-muted hover:text-text hover:bg-text/5"
            }`}
          >
            + New bottle
          </button>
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

      {openPanel === "reactivate" && canReactivate && recoverable && (
        <div className="border-t border-border pt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={remainingInputId}
              className="text-xs font-semibold text-text capitalize"
            >
              Actual {unit.plural} left
            </label>

            {quickChips.length > 0 && (
              <div className="inline-flex items-center gap-1 flex-wrap">
                {quickChips.map((n) => {
                  const active =
                    remainingText.trim() !== "" && parsedRemaining === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRemainingText(String(n))}
                      className={`min-h-11 md:min-h-0 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                        active
                          ? "bg-primary-light border-primary/35 text-primary"
                          : "bg-surface border-border-strong text-text-muted hover:text-text"
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="inline-flex items-center gap-1.5">
              <input
                id={remainingInputId}
                type="number"
                min="1"
                max={recoverable.bottle.count}
                step="1"
                value={remainingText}
                onChange={(e) => setRemainingText(e.target.value)}
                className="w-20 min-h-11 md:min-h-0 px-2.5 py-1 border border-border-strong rounded-lg font-mono tabular-nums text-sm bg-surface text-text"
              />
              <span className="font-mono tabular-nums text-xs text-text-muted">
                / {recoverable.bottle.count}
              </span>
            </div>
          </div>

          <CadencePicker
            value={rateDraft}
            onChange={setRateDraft}
            form={member.supplement.form}
            people={people}
            personId={personDraft}
            onPersonChange={setPersonDraft}
            sampleCapacity={recoverable.bottle.count}
            label="Resume cadence"
            onSubmit={handleConfirmReactivate}
            onCancel={() => setOpenPanel(null)}
            submitLabel="Reactivate"
            submitting={busy}
          />
        </div>
      )}

      {openPanel === "addBottle" && (
        <AddBottleInline
          supplement={member.supplement}
          lastBottle={lastBottleState?.bottle ?? null}
          isManual={isManual}
          allowImmediateActivate={true}
          defaultWeeklyRate={member.lastWeeklyRate}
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
