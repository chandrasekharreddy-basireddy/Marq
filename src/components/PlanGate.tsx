"use client";

import { useEffect, useMemo, useState } from "react";

interface Column {
  title: string;
  maxMarks: number;
}

interface GroupDraft {
  name: string;
  weightPct: number;
  bestOfN: number;
  titles: string[];
}

interface PlanGateProps {
  offeringId: string;
  columns: Column[];
  onSaved?: () => void;
}

/**
 * The gate that runs before any mark is written.
 *
 * The parser can only guess a maximum, and nothing else knows what a quiz is
 * worth, so this asks once per group: what is it called, what share of the
 * course does it carry, and how many of its columns count. The total is pinned
 * at 100 — a course scored out of 85 produces grades nobody can defend.
 */
export function PlanGate({ offeringId, columns, onSaved }: PlanGateProps) {
  const [groups, setGroups] = useState<GroupDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  // Start from one group holding every column: the safest default, one edit away.
  useEffect(() => {
    if (columns.length === 0) return;
    setGroups([
      {
        name: "Coursework",
        weightPct: 100,
        bestOfN: columns.length,
        titles: columns.map((c) => c.title),
      },
    ]);
  }, [columns]);

  const total = useMemo(() => groups.reduce((sum, g) => sum + (Number(g.weightPct) || 0), 0), [groups]);
  // A plan grows through the term; it only has to be complete before the end.
  const over = total > 100.01;
  const complete = Math.abs(total - 100) < 0.01;

  const assign = (title: string, groupIndex: number) => {
    setGroups((prev) =>
      prev.map((g, i) => ({
        ...g,
        titles: i === groupIndex ? Array.from(new Set([...g.titles, title])) : g.titles.filter((t) => t !== title),
      }))
    );
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    const payload = {
      groups: groups
        .filter((g) => g.titles.length > 0)
        .map((g) => ({
          name: g.name,
          weightPct: Number(g.weightPct),
          bestOfN: Math.min(g.bestOfN || g.titles.length, g.titles.length),
          assessments: g.titles.map((title) => ({
            title,
            maxMarks: columns.find((c) => c.title === title)?.maxMarks ?? 100,
          })),
        })),
    };
    const res = await fetch(`/api/faculty/offerings/${offeringId}/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setMessage((data as { error?: string }).error || "Could not save the plan.");
      return;
    }
    setMessage("Plan saved. Marks can now be committed.");
    onSaved?.();
  };

  if (columns.length === 0) return null;

  return (
    <div className="editorial-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-serif text-lg font-semibold">Confirm the assessment plan</h3>
          <p className="mt-1 text-xs text-ink-muted">
            Marks arrive through the term. Save the groups you know now; the plan must total 100% before the final publish.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            className={`rounded-md px-3 py-1 font-mono text-xs font-semibold ${
              over ? "bg-crimson/10 text-crimson" : complete ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-gold/20 text-ink"
            }`}
          >
            {total}% of 100%
          </span>
          <button
            onClick={() => setOpen((v) => !v)}
            className="rounded-md border border-line px-3 py-1 text-xs font-semibold text-ink hover:bg-cream"
          >
            {open ? "Hide" : "Edit plan"}
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-5 space-y-4">
          {groups.map((group, i) => (
            <div key={i} className="rounded-lg border border-line bg-paper p-4">
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs font-medium text-ink-muted">
                  Group
                  <input
                    value={group.name}
                    onChange={(e) => setGroups((prev) => prev.map((g, gi) => (gi === i ? { ...g, name: e.target.value } : g)))}
                    className="mt-1 block w-40 rounded border border-line bg-surface px-2 py-1 text-sm text-ink"
                  />
                </label>
                <label className="text-xs font-medium text-ink-muted">
                  Weight %
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={group.weightPct}
                    onChange={(e) =>
                      setGroups((prev) => prev.map((g, gi) => (gi === i ? { ...g, weightPct: Number(e.target.value) } : g)))
                    }
                    className="mt-1 block w-24 rounded border border-line bg-surface px-2 py-1 text-sm text-ink"
                  />
                </label>
                <label className="text-xs font-medium text-ink-muted">
                  Best of
                  <input
                    type="number"
                    min={1}
                    max={group.titles.length || 1}
                    value={group.bestOfN}
                    onChange={(e) =>
                      setGroups((prev) => prev.map((g, gi) => (gi === i ? { ...g, bestOfN: Number(e.target.value) } : g)))
                    }
                    className="mt-1 block w-20 rounded border border-line bg-surface px-2 py-1 text-sm text-ink"
                  />
                </label>
                <button
                  onClick={() => setGroups((prev) => prev.filter((_, gi) => gi !== i))}
                  className="ml-auto rounded-md border border-line px-2 py-1 text-xs text-ink-muted hover:bg-cream"
                >
                  Remove
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {columns.map((column) => {
                  const inGroup = group.titles.includes(column.title);
                  return (
                    <button
                      key={column.title}
                      onClick={() => assign(column.title, i)}
                      className={`rounded-md border px-2 py-1 text-xs ${
                        inGroup ? "border-academic bg-academic/10 text-ink" : "border-line text-ink-muted hover:bg-cream"
                      }`}
                    >
                      {column.title} · {column.maxMarks}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() =>
                setGroups((prev) => [...prev, { name: "New group", weightPct: 0, bestOfN: 1, titles: [] }])
              }
              className="rounded-md border border-line px-3 py-1 text-xs font-semibold text-ink hover:bg-cream"
            >
              Add group
            </button>
            <button
              onClick={save}
              disabled={saving || over || total === 0}
              className="rounded-md bg-ink px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
            >
              {saving ? "Saving…" : over ? "Over 100% — fix the weights" : complete ? "Save plan" : "Save partial plan"}
            </button>
            {message && <span className="text-xs text-ink-muted">{message}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
