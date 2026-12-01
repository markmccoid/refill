"use client";

import { useId, useState } from "react";
import { Id } from "@/convex/_generated/dataModel";
import { unitLabel } from "@/lib/unit-label";

export type PersonOption = {
  _id: Id<"people">;
  name: string;
  status?: string;
};

type CadenceUnit = "week" | "day";

const PRESETS: { label: string; weekly: number; unit: CadenceUnit }[] = [
  { label: "1/wk", weekly: 1, unit: "week" },
  { label: "2/wk", weekly: 2, unit: "week" },
  { label: "3/wk", weekly: 3, unit: "week" },
  { label: "5/wk", weekly: 5, unit: "week" },
  { label: "1/day", weekly: 7, unit: "day" },
];

function initialUnitFor(weekly: number): CadenceUnit {
  return weekly >= 7 && Math.abs(weekly / 7 - Math.round(weekly / 7)) < 1e-6
    ? "day"
    : "week";
}

function formatNumber(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return String(rounded);
}

export function CadencePicker({
  value,
  onChange,
  form,
  people,
  personId,
  onPersonChange,
  sampleCapacity,
  label = "Cadence",
  onSubmit,
  onCancel,
  submitLabel = "Save",
  submitting = false,
}: {
  value: number;
  onChange: (pillsPerWeek: number) => void;
  form?: string | null;
  people?: PersonOption[];
  personId?: Id<"people">;
  onPersonChange?: (personId: Id<"people"> | undefined) => void;
  sampleCapacity?: number;
  label?: string;
  onSubmit?: (result: {
    pillsPerWeek: number;
    personId?: Id<"people">;
  }) => void | Promise<void>;
  onCancel?: () => void;
  submitLabel?: string;
  submitting?: boolean;
}) {
  const inputId = useId();
  const personSelectId = useId();

  const [unit, setUnit] = useState<CadenceUnit>(() => initialUnitFor(value));
  const [inputText, setInputText] = useState<string>(() => {
    const initialUnit = initialUnitFor(value);
    const display = initialUnit === "day" ? value / 7 : value;
    return display > 0 ? formatNumber(display) : "";
  });
  const [internalPersonId, setInternalPersonId] = useState<
    Id<"people"> | undefined
  >(personId);

  const unitInfo = unitLabel(form);
  const activePeople = (people ?? []).filter((p) => p.status !== "disabled");
  const controlledPersonId = onPersonChange ? personId : internalPersonId;
  const effectivePersonId =
    activePeople.length === 1
      ? (controlledPersonId ?? activePeople[0]._id)
      : controlledPersonId;

  const isValid = Number.isFinite(value) && value > 0;
  const estimatedDays =
    sampleCapacity && sampleCapacity > 0 && isValid
      ? Math.ceil(sampleCapacity / (value / 7))
      : null;

  const handleUnitChange = (nextUnit: CadenceUnit) => {
    if (nextUnit === unit) return;
    if (nextUnit === "day") {
      const perDay = Math.max(
        0.5,
        Math.round(((isValid ? value : 2) / 7) * 10) / 10
      );
      setUnit("day");
      setInputText(formatNumber(perDay));
      onChange(perDay * 7);
    } else {
      const perWeek = Math.max(
        0.5,
        Math.round((isValid ? value : 2) * 10) / 10
      );
      setUnit("week");
      setInputText(formatNumber(perWeek));
      onChange(perWeek);
    }
  };

  const handleInputChange = (raw: string) => {
    setInputText(raw);
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      onChange(unit === "day" ? parsed * 7 : parsed);
    } else {
      onChange(0);
    }
  };

  const handlePresetClick = (preset: {
    weekly: number;
    unit: CadenceUnit;
  }) => {
    setUnit(preset.unit);
    setInputText(
      preset.unit === "day"
        ? formatNumber(preset.weekly / 7)
        : formatNumber(preset.weekly)
    );
    onChange(preset.weekly);
  };

  const handlePersonSelect = (nextValue: string) => {
    const next = nextValue ? (nextValue as Id<"people">) : undefined;
    if (onPersonChange) {
      onPersonChange(next);
    } else {
      setInternalPersonId(next);
    }
  };

  const triggerSubmit = () => {
    if (!onSubmit || !isValid || submitting) return;
    void onSubmit({
      pillsPerWeek: value,
      personId: effectivePersonId,
    });
  };

  const chipClass = (active: boolean) =>
    `min-h-11 md:min-h-0 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
      active
        ? "bg-primary-light border-primary/35 text-primary"
        : "bg-surface-alt border-border-strong text-text-muted hover:text-text"
    }`;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-text-label">{label}</span>

        <div className="inline-flex items-center gap-1" role="group" aria-label="Cadence unit">
          <button
            type="button"
            onClick={() => handleUnitChange("week")}
            aria-pressed={unit === "week"}
            className={chipClass(unit === "week")}
          >
            Per week
          </button>
          <button
            type="button"
            onClick={() => handleUnitChange("day")}
            aria-pressed={unit === "day"}
            className={chipClass(unit === "day")}
          >
            Per day
          </button>
        </div>

        <div className="inline-flex items-center gap-1.5">
          <label htmlFor={inputId} className="sr-only">
            {label} ({unitInfo.plural} per {unit === "day" ? "day" : "week"})
          </label>
          <input
            id={inputId}
            type="number"
            min="0.5"
            step="0.5"
            value={inputText}
            onChange={(e) => handleInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && onSubmit) {
                e.preventDefault();
                triggerSubmit();
              } else if (e.key === "Escape" && onCancel) {
                e.preventDefault();
                onCancel();
              }
            }}
            className="w-20 min-h-11 md:min-h-0 px-2.5 py-1 border border-border-strong rounded-lg font-mono tabular-nums text-sm bg-surface text-text"
          />
          <span className="text-xs text-text-muted">
            {unitInfo.plural}/{unit === "day" ? "day" : "wk"}
          </span>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1" role="group" aria-label="Quick presets">
          {PRESETS.map((preset) => {
            const active = isValid && Math.abs(value - preset.weekly) < 1e-6;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => handlePresetClick(preset)}
                className={chipClass(active)}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          {activePeople.length > 1 && (
            <label
              htmlFor={personSelectId}
              className="inline-flex items-center gap-1.5 text-xs text-text-label font-semibold"
            >
              <span>Taken by</span>
              <select
                id={personSelectId}
                value={effectivePersonId ?? ""}
                onChange={(e) => handlePersonSelect(e.target.value)}
                className="min-h-11 md:min-h-0 px-2.5 py-1 border border-border-strong rounded-lg text-xs font-medium bg-surface text-text focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="">Shared / household</option>
                {activePeople.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {estimatedDays !== null && (
            <span className="font-mono tabular-nums text-xs text-text-muted">
              ~{estimatedDays} {estimatedDays === 1 ? "day" : "days"} per bottle
            </span>
          )}
        </div>

        {onSubmit && (
          <div className="flex items-center gap-2 ml-auto">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                disabled={submitting}
                className="min-h-11 md:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold text-text-muted hover:text-text hover:bg-text/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              onClick={triggerSubmit}
              disabled={!isValid || submitting}
              className="btn-primary min-h-11 md:min-h-0 py-1.5 px-3 text-xs disabled:opacity-40"
            >
              {submitting ? "Saving…" : submitLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
