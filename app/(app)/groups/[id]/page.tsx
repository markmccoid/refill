"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useHousehold } from "@/hooks/useHousehold";
import { DosageInput } from "@/components/DosageInput";
import { CandidateSummaryCard } from "@/components/restock/CandidateSummaryCard";
import { ActiveSupplementCard } from "@/components/group-manage/ActiveSupplementCard";
import { SealedSupplementCard } from "@/components/group-manage/SealedSupplementCard";
import { InactiveSupplementRow } from "@/components/group-manage/InactiveSupplementRow";
import { AddGroupSupplementDrawer } from "@/components/group-manage/AddGroupSupplementDrawer";
import {
  classifyGroupMembers,
  computeGroupManageKpis,
} from "@/lib/group-manage-utils";
import { getGroupStateForDosages } from "@/lib/supplement-utils";
import { unitLabel, unitWord } from "@/lib/unit-label";

function getPredominantGroupForm(
  members: { supplement: { form?: string } }[]
): string | undefined {
  const counts = new Map<string, number>();
  for (const m of members) {
    const f = m.supplement.form?.trim();
    if (!f) continue;
    counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [f, count] of counts) {
    if (count > bestCount) {
      best = f;
      bestCount = count;
    }
  }
  return best;
}

function matchesFilter(
  supplement: { name: string; brand?: string },
  query: string
): boolean {
  if (!query) return true;
  const hay = `${supplement.name} ${supplement.brand ?? ""}`.toLowerCase();
  return hay.includes(query);
}

export default function GroupManagePage() {
  const params = useParams();
  const router = useRouter();
  const householdId = useHousehold();
  const groupId = params.id as Id<"groups">;

  const group = useQuery(api.groups.get, { id: groupId });
  const people = useQuery(
    api.people.list,
    householdId ? { householdId } : "skip"
  );
  const ungroupedSolos = useQuery(
    api.supplements.list,
    householdId ? { householdId } : "skip"
  );

  const updateGroup = useMutation(api.groups.update);
  const setDrainMode = useMutation(api.groups.setDrainMode);
  const setDosage = useMutation(api.groups.setDosage);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);

  const [showAddDrawer, setShowAddDrawer] = useState(false);
  const [showSharedDosage, setShowSharedDosage] = useState(false);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const renameInputId = useId();
  const searchInputId = useId();
  const sharedDosageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (group === null) {
      router.replace("/supplements");
    }
  }, [group, router]);

  const activePeople = useMemo(
    () => (people ?? []).filter((p) => p.status !== "disabled"),
    [people]
  );

  const memberCount = group?.members.length ?? 0;
  const predominantForm = useMemo(
    () => (group ? getPredominantGroupForm(group.members) : undefined),
    [group]
  );

  if (group === undefined) {
    return (
      <div className="py-12 text-center text-sm text-text-muted">
        Loading group…
      </div>
    );
  }

  if (group === null) {
    return (
      <div className="py-12 text-center text-sm text-text-muted">
        Group not found. Redirecting…
      </div>
    );
  }

  const isManual = group.drainMode === "manualOpen";
  const ledger = getGroupStateForDosages(
    group.members.map((m) => ({
      supplementId: m.supplement._id as string,
      bottles: m.bottles,
    })),
    group.anchoredAt,
    group.dosages,
    Date.now(),
    isManual ? "manualOpen" : "fifo"
  );

  const classified = classifyGroupMembers(
    group.members,
    ledger,
    group.consumptionRate,
    isManual
  );
  const kpis = computeGroupManageKpis(
    classified,
    ledger,
    group.consumptionRate
  );

  const unit = unitLabel(predominantForm);
  const query = search.trim().toLowerCase();
  const filteredActive = classified.active.filter((m) =>
    matchesFilter(m.supplement, query)
  );
  const filteredSealed = classified.sealed.filter((m) =>
    matchesFilter(m.supplement, query)
  );
  const filteredInactive = classified.inactive.filter((m) =>
    matchesFilter(m.supplement, query)
  );

  const takersLabel = group.takers
    .map((t) => {
      const personName =
        people?.find((p) => p._id === t.personId)?.name ?? "Unknown";
      return `${personName} ${t.pillsPerWeek}/wk`;
    })
    .join(" · ");

  const handleStartRename = () => {
    setPageError(null);
    setNameDraft(group.name);
    setEditingName(true);
  };

  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setPageError("Group name cannot be empty.");
      return;
    }
    setPageError(null);
    setSavingName(true);
    try {
      await updateGroup({ id: group._id, name: trimmed });
      setEditingName(false);
      setNotice(`Renamed group to "${trimmed}".`);
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : "Failed to rename group."
      );
    } finally {
      setSavingName(false);
    }
  };

  const handleToggleDrainMode = async () => {
    setPageError(null);
    setSwitchingMode(true);
    const nextMode = isManual ? "fifo" : "manualOpen";
    try {
      await setDrainMode({ groupId: group._id, drainMode: nextMode });
      setNotice(
        nextMode === "manualOpen"
          ? "Switched to Counter Rotation — each open bottle now runs on its own cadence."
          : "Switched to FIFO order — oldest available bottle drains first."
      );
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : "Failed to switch group mode."
      );
    } finally {
      setSwitchingMode(false);
    }
  };

  const handleOpenSharedDosage = () => {
    setShowSharedDosage(true);
    requestAnimationFrame(() => {
      sharedDosageRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    });
  };

  return (
    <div className="space-y-5">
      {/* Back link + Header */}
      <div className="space-y-3">
        <Link
          href="/supplements"
          className="min-h-11 md:min-h-0 inline-flex items-center text-sm font-medium text-text-muted hover:text-text"
        >
          ← Back to supplements
        </Link>

        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            {editingName ? (
              <form
                onSubmit={handleSaveRename}
                className="flex flex-wrap items-center gap-2"
              >
                <label htmlFor={renameInputId} className="sr-only">
                  Group name
                </label>
                <input
                  id={renameInputId}
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="min-h-11 md:min-h-0 px-3 py-1.5 border border-border-strong rounded-lg text-lg font-bold bg-surface text-text"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={savingName}
                  className="btn-primary min-h-11 md:min-h-0 py-1.5 px-3 text-xs disabled:opacity-40"
                >
                  {savingName ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  disabled={savingName}
                  onClick={() => setEditingName(false)}
                  className="min-h-11 md:min-h-0 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-text-muted hover:text-text hover:bg-text/5"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl font-bold tracking-tight text-text">
                  {group.name}
                </h1>
                <button
                  type="button"
                  onClick={handleStartRename}
                  className="min-h-11 md:min-h-0 px-2 py-0.5 rounded-md text-xs font-semibold text-text-muted hover:text-text hover:bg-text/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  Rename
                </button>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-light border border-primary/35 text-primary">
                  {isManual ? "Counter Rotation" : "FIFO"} · {kpis.totalBottles}{" "}
                  {kpis.totalBottles === 1 ? "bottle" : "bottles"} across{" "}
                  {kpis.totalMembers}{" "}
                  {kpis.totalMembers === 1 ? "supplement" : "supplements"}
                </span>
              </div>
            )}

            <p className="text-xs text-text-muted">
              {isManual
                ? "Active bottles on the counter at top, sealed stock in the middle, finished or paused bottles at the bottom."
                : "Sequential FIFO queue: the oldest available bottle depletes first across all brands in the group."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleDrainMode()}
              disabled={switchingMode}
              className="btn-outline min-h-11 md:min-h-0 py-1.5 px-3 text-xs border-border-strong text-text-muted hover:text-text disabled:opacity-40"
            >
              {switchingMode
                ? "Switching…"
                : isManual
                  ? "Switch to FIFO"
                  : "Switch to Counter Rotation"}
            </button>

            <button
              type="button"
              onClick={() => setShowAddDrawer((v) => !v)}
              aria-expanded={showAddDrawer}
              className="btn-primary min-h-11 md:min-h-0 py-1.5 px-3.5 text-xs"
            >
              {showAddDrawer ? "Close" : "+ New supplement"}
            </button>
          </div>
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-surface border border-border-strong rounded-xl p-3 space-y-0.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
            Active on counter
          </p>
          <p className="font-mono tabular-nums text-lg font-bold text-text">
            {kpis.activeCount}{" "}
            <span className="text-xs font-medium text-text-muted">
              ({kpis.totalWeeklyRate.toFixed(1)} {unit.plural}/wk)
            </span>
          </p>
          <p className="font-mono tabular-nums text-xs text-text-muted">
            {kpis.openRemaining} open{" "}
            {unitWord(kpis.openRemaining, predominantForm)} left
          </p>
        </div>

        <div className="bg-surface border border-border-strong rounded-xl p-3 space-y-0.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
            Sealed on shelf
          </p>
          <p className="font-mono tabular-nums text-lg font-bold text-text">
            {kpis.sealedRemaining}{" "}
            {unitWord(kpis.sealedRemaining, predominantForm)}
          </p>
          <p className="text-xs text-text-muted">
            {kpis.incomingRemaining > 0
              ? `+${kpis.incomingRemaining} incoming`
              : "Ready to open"}
          </p>
        </div>

        <div className="bg-surface border border-border-strong rounded-xl p-3 space-y-0.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
            Total inventory
          </p>
          <p className="font-mono tabular-nums text-lg font-bold text-text">
            {kpis.nonEmptyBottles}{" "}
            {kpis.nonEmptyBottles === 1 ? "bottle" : "bottles"}
          </p>
          <p className="font-mono tabular-nums text-xs text-text-muted">
            {kpis.openRemaining + kpis.sealedRemaining} available{" "}
            {unitWord(
              kpis.openRemaining + kpis.sealedRemaining,
              predominantForm
            )}
          </p>
        </div>

        <div className="bg-surface border border-border-strong rounded-xl p-3 space-y-0.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
            Active avg cost
          </p>
          <p className="font-mono tabular-nums text-lg font-bold text-text">
            ${kpis.avgOpenCostPerUnit.toFixed(2)}
          </p>
          <p className="text-xs text-text-muted">
            per {unit.singular}
            {kpis.monthlySpend > 0
              ? ` · $${kpis.monthlySpend.toFixed(2)}/mo`
              : ""}
          </p>
        </div>
      </div>

      {/* Notices & Errors */}
      {pageError && (
        <div
          role="alert"
          className="bg-critical-light border border-critical/25 text-critical px-4 py-2.5 rounded-lg text-xs font-medium flex items-center justify-between gap-3"
        >
          <span>{pageError}</span>
          <button
            type="button"
            onClick={() => setPageError(null)}
            className="min-h-11 md:min-h-0 px-2 text-xs font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="bg-primary-light border border-primary/35 text-primary px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-3"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="min-h-11 md:min-h-0 px-2 text-xs font-semibold underline flex-shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Add New Supplement Drawer */}
      {showAddDrawer && (
        <AddGroupSupplementDrawer
          group={{
            _id: group._id,
            name: group.name,
            members: group.members,
          }}
          isManual={isManual}
          people={activePeople}
          ungroupedSolos={(ungroupedSolos ?? []).map((s) => ({
            _id: s._id,
            name: s.name,
            brand: s.brand,
          }))}
          onClose={() => setShowAddDrawer(false)}
          onNotice={setNotice}
        />
      )}

      {/* Search bar for larger groups */}
      {group.members.length >= 6 && (
        <div className="flex items-center gap-2">
          <label htmlFor={searchInputId} className="sr-only">
            Filter group supplements
          </label>
          <input
            id={searchInputId}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter supplements by name or brand…"
            className="flex-1 min-h-11 md:min-h-0 px-3 py-2 border border-border-strong rounded-lg text-sm bg-surface text-text"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="min-h-11 md:min-h-0 px-3 py-1.5 rounded-lg border border-border-strong bg-surface text-xs font-semibold text-text-muted hover:text-text"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {/* Shared Group Dosage Bar (FIFO mode) */}
      {!isManual && (
        <div
          ref={sharedDosageRef}
          className="bg-surface border border-border-strong rounded-xl p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-semibold text-text">
                Shared FIFO dosage:{" "}
                <span className="font-normal text-text-muted">
                  {takersLabel || "No takers yet"}
                </span>
              </p>
              <p className="text-xs text-text-muted">
                Want independent schedules for multiple open bottles?{" "}
                <button
                  type="button"
                  onClick={() => void handleToggleDrainMode()}
                  disabled={switchingMode}
                  className="font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  Switch to Counter Rotation
                </button>
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowSharedDosage((v) => !v)}
              aria-expanded={showSharedDosage}
              className="min-h-11 md:min-h-0 px-3 py-1.5 rounded-lg bg-primary-light border border-primary/35 text-xs font-semibold text-primary hover:bg-primary-light/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              {showSharedDosage ? "Done" : "Edit shared dosage"}
            </button>
          </div>

          {showSharedDosage && (
            <div className="border-t border-border pt-3 space-y-3">
              {activePeople.length === 0 ? (
                <p className="text-xs text-text-muted">
                  No active people in this household yet.
                </p>
              ) : (
                activePeople.map((person) => {
                  const current =
                    group.takers.find((t) => t.personId === person._id)
                      ?.pillsPerWeek ?? 0;
                  return (
                    <SharedGroupDosageRow
                      key={person._id}
                      name={person.name}
                      value={current}
                      form={predominantForm}
                      onSave={async (weekly) => {
                        await setDosage({
                          groupId: group._id,
                          personId: person._id,
                          pillsPerWeek: weekly,
                        });
                        setNotice(
                          `Updated shared dosage for ${person.name} to ${weekly}/wk.`
                        );
                      }}
                    />
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* ZONE 1: ACTIVE ON COUNTER */}
      <section className="space-y-2.5" aria-label="Active on counter">
        <div className="flex items-center gap-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-primary whitespace-nowrap">
            Active on counter
          </h2>
          <span className="font-mono tabular-nums text-xs font-bold px-2 py-0.5 rounded-full bg-surface-alt border border-border-strong text-text-muted">
            {filteredActive.length}
          </span>
          <span className="flex-1 h-px bg-border" aria-hidden />
          <span className="text-xs text-text-faint whitespace-nowrap hidden sm:inline">
            Ordered soonest to empty
          </span>
        </div>

        {filteredActive.length === 0 ? (
          <div className="bg-surface border border-border-strong rounded-xl p-4 text-sm text-text-muted">
            {query
              ? "No active supplements match your filter."
              : isManual
                ? "No bottles currently active on the counter. Activate one from Sealed below."
                : "No open bottles in this group yet."}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredActive.map((member) => (
              <ActiveSupplementCard
                key={member.supplement._id}
                member={member}
                isManual={isManual}
                groupMemberCount={memberCount}
                people={activePeople}
                onNotice={setNotice}
                onEditGroupDosage={handleOpenSharedDosage}
              />
            ))}
          </div>
        )}
      </section>

      {/* ZONE 2: ON THE SHELF · SEALED */}
      <section className="space-y-2.5" aria-label="On the shelf">
        <div className="flex items-center gap-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-text-muted whitespace-nowrap">
            On the shelf · Sealed
          </h2>
          <span className="font-mono tabular-nums text-xs font-bold px-2 py-0.5 rounded-full bg-surface-alt border border-border-strong text-text-muted">
            {filteredSealed.length}
          </span>
          <span className="flex-1 h-px bg-border" aria-hidden />
          <span className="text-xs text-text-faint whitespace-nowrap hidden sm:inline">
            {isManual ? "Frozen until activated" : "Queued after active bottle"}
          </span>
        </div>

        {filteredSealed.length === 0 ? (
          <div className="bg-surface border border-border rounded-xl p-4 text-sm text-text-muted">
            {query
              ? "No sealed supplements match your filter."
              : "No sealed or incoming bottles on the shelf."}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {filteredSealed.map((member) => (
              <SealedSupplementCard
                key={member.supplement._id}
                member={member}
                isManual={isManual}
                groupMemberCount={memberCount}
                people={activePeople}
                onNotice={setNotice}
              />
            ))}
          </div>
        )}
      </section>

      {/* ZONE 3: INACTIVE · FINISHED */}
      <section className="space-y-2.5" aria-label="Inactive or finished">
        <div className="flex items-center gap-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-text-muted whitespace-nowrap">
            Inactive · Finished
          </h2>
          <span className="font-mono tabular-nums text-xs font-bold px-2 py-0.5 rounded-full bg-surface-alt border border-border-strong text-text-muted">
            {filteredInactive.length}
          </span>
          <span className="flex-1 h-px bg-border" aria-hidden />
          <span className="text-xs text-text-faint whitespace-nowrap hidden sm:inline">
            Most recently inactive first
          </span>
        </div>

        {filteredInactive.length === 0 ? (
          <div className="bg-surface-alt border border-border rounded-xl p-4 text-sm text-text-muted">
            {query
              ? "No inactive supplements match your filter."
              : "No paused or finished supplements."}
          </div>
        ) : (
          <div className="space-y-2">
            {filteredInactive.map((member) => (
              <InactiveSupplementRow
                key={member.supplement._id}
                member={member}
                isManual={isManual}
                groupMemberCount={memberCount}
                people={activePeople}
                onNotice={setNotice}
              />
            ))}
          </div>
        )}
      </section>

      {/* Restock candidate continuity */}
      <CandidateSummaryCard
        householdId={group.householdId}
        subjectKind="group"
        subjectId={group._id}
        subjectName={group.name}
      />
    </div>
  );
}

function SharedGroupDosageRow({
  name,
  value,
  form,
  onSave,
}: {
  name: string;
  value: number;
  form?: string;
  onSave: (weekly: number) => Promise<void>;
}) {
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const dirty = draft !== value;

  return (
    <div className="flex flex-col sm:flex-row sm:items-start gap-3 rounded-lg bg-surface-alt border border-border p-3">
      <span className="sm:w-24 text-sm font-semibold text-text pt-1">
        {name}
      </span>
      <div className="flex-1 min-w-0">
        <DosageInput value={draft} onChange={setDraft} form={form} />
      </div>
      <button
        type="button"
        disabled={!dirty || busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onSave(draft);
          } finally {
            setBusy(false);
          }
        }}
        className="btn-primary min-h-11 md:min-h-0 text-xs py-1.5 px-3 disabled:opacity-40 self-end sm:self-start"
      >
        {busy ? "Saving…" : "Save"}
      </button>
    </div>
  );
}
