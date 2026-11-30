"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Doc, Id } from "@/convex/_generated/dataModel";
import {
  formatShortDate,
  formatWeeklyCadence,
  type SealedGroupMember,
} from "@/lib/group-manage-utils";
import { unitWord } from "@/lib/unit-label";
import { SupplementThumb } from "@/components/SupplementThumb";
import { MemberBottleList } from "./ActiveSupplementCard";
import { AddBottleInline } from "./AddBottleInline";
import { CadencePicker, type PersonOption } from "./CadencePicker";

type OpenPanel = null | "activate" | "addBottle" | "bottles";

export function SealedSupplementCard({
  member,
  isManual,
  groupMemberCount,
  people,
  onNotice,
}: {
  member: SealedGroupMember<Doc<"supplements">, Doc<"bottles">>;
  isManual: boolean;
  groupMemberCount: number;
  people?: PersonOption[];
  onNotice?: (message: string) => void;
}) {
  const activateBottle = useMutation(api.groups.activateBottle);

  const [openPanel, setOpenPanel] = useState<OpenPanel>(null);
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

  const oldestSealed = [...member.sealedBottles].sort(
    (a, b) => a.bottle.purchasedAt - b.bottle.purchasedAt
  )[0];
  const lastBottleState =
    member.bottles.length > 0
      ? member.bottles[member.bottles.length - 1]
      : null;

  const hasSealed = member.sealedBottles.length > 0;
  const roundedSealed = Math.round(member.sealedTotalRemaining);
  const roundedIncoming = Math.round(member.incomingTotalRemaining);

  const togglePanel = (panel: Exclude<OpenPanel, null>) => {
    setError(null);
    if (openPanel === panel) {
      setOpenPanel(null);
      return;
    }
    if (panel === "activate") {
      setRateDraft(
        member.lastWeeklyRate && member.lastWeeklyRate > 0
          ? member.lastWeeklyRate
          : 2
      );
      setPersonDraft(oldestSealed?.bottle.pinnedPersonId);
    }
    setOpenPanel(panel);
  };

  const handleConfirmActivate = async ({
    pillsPerWeek,
    personId,
  }: {
    pillsPerWeek: number;
    personId?: Id<"people">;
  }) => {
    if (!oldestSealed) return;
    setError(null);
    setBusy(true);
    try {
      await activateBottle({
        bottleId: oldestSealed.bottle._id,
        pillsPerWeek,
        personId,
      });
      setOpenPanel(null);
      onNotice?.(
        `Activated ${member.supplement.name} at ${formatWeeklyCadence(pillsPerWeek)}.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to activate bottle."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-surface border border-border-strong rounded-xl shadow-card p-3 sm:p-4 space-y-2.5 flex flex-col justify-between">
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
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

            <div className="min-w-0">
              <Link
                href={`/supplements/${member.supplement._id}`}
                className="text-sm font-bold text-text hover:text-primary hover:underline block truncate"
              >
                {member.supplement.name}
              </Link>
              {member.supplement.brand && (
                <p className="text-xs text-text-muted truncate">
                  {member.supplement.brand}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => togglePanel("bottles")}
            aria-expanded={openPanel === "bottles"}
            className={`min-h-11 md:min-h-0 px-2 py-0.5 rounded-md border text-xs font-semibold flex-shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              openPanel === "bottles"
                ? "bg-primary-light border-primary/35 text-primary"
                : "bg-surface-alt border-border-strong text-text-muted hover:text-text"
            }`}
          >
            <span className="font-mono tabular-nums">
              {hasSealed ? roundedSealed : roundedIncoming}
            </span>{" "}
            {hasSealed
              ? unitWord(roundedSealed, member.supplement.form)
              : `${unitWord(roundedIncoming, member.supplement.form)} incoming`}{" "}
            ▾
          </button>
        </div>

        <div className="flex items-center flex-wrap gap-1.5 text-xs text-text-muted">
          <span className="inline-flex items-center gap-1" aria-hidden>
            {member.sealedBottles.map((s) => (
              <span
                key={s.bottle._id}
                title="Sealed bottle"
                className="inline-block w-2 h-2.5 rounded-[2px] border-[1.5px] border-primary bg-primary-light"
              />
            ))}
            {member.incomingBottles.map((s) => (
              <span
                key={s.bottle._id}
                title="Incoming bottle"
                className="inline-block w-2 h-2.5 rounded-[2px] border-[1.5px] border-dashed border-low bg-low-light"
              />
            ))}
          </span>

          {(hasSealed || member.incomingBottles.length === 0) && (
            <span className="font-mono tabular-nums">
              {member.sealedBottles.length} sealed
            </span>
          )}

          {member.incomingBottles.length > 0 && member.nextIncomingAt !== null && (
            <span className="font-mono tabular-nums text-low">
              {hasSealed ? "· " : ""}+{member.incomingBottles.length} arriving{" "}
              {formatShortDate(member.nextIncomingAt)}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
        <div className="flex items-center gap-2 flex-wrap">
          {isManual && (
            <>
              <button
                type="button"
                disabled={!hasSealed}
                onClick={() => togglePanel("activate")}
                aria-expanded={openPanel === "activate"}
                className={`min-h-11 md:min-h-0 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  openPanel === "activate"
                    ? "bg-primary text-white border-primary"
                    : "bg-primary-light border-primary/35 text-primary hover:bg-primary-light/80"
                }`}
              >
                Activate
              </button>
              {!hasSealed && (
                <span className="text-xs text-low font-medium">
                  Arriving{" "}
                  {member.nextIncomingAt
                    ? formatShortDate(member.nextIncomingAt)
                    : "soon"}
                </span>
              )}
            </>
          )}
        </div>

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
          + Bottle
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

      {openPanel === "activate" && isManual && oldestSealed && (
        <div className="border-t border-border pt-3">
          <CadencePicker
            value={rateDraft}
            onChange={setRateDraft}
            form={member.supplement.form}
            people={people}
            personId={personDraft}
            onPersonChange={setPersonDraft}
            sampleCapacity={oldestSealed.bottle.count}
            label="Start taking"
            onSubmit={handleConfirmActivate}
            onCancel={() => setOpenPanel(null)}
            submitLabel="Confirm"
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
