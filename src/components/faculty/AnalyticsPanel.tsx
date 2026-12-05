"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3, Download, FileSpreadsheet, TrendingDown } from "lucide-react";

interface AssessmentStat {
  id: string;
  title: string;
  maxMarks: number;
  status: string;
  graded: number;
  notGraded: number;
  absent: number;
  meanPct: number | null;
  medianPct: number | null;
  highestPct: number | null;
  lowestPct: number | null;
  passRatePct: number | null;
  buckets: Array<{ label: string; count: number }>;
}

interface StudentRow {
  studentId: string;
  prn: string | null;
  name: string;
  pct: number | null;
  grade: string | null;
  atRisk: boolean;
  absentCount: number;
}

interface Analytics {
  classSize: number;
  classMeanPct: number | null;
  classMedianPct: number | null;
  assessments: AssessmentStat[];
  students: StudentRow[];
  atRisk: StudentRow[];
}

const fmt = (n: number | null, d = 1) => (n === null || !Number.isFinite(n) ? "—" : n.toFixed(d));

/** Week 6-8: what a faculty member could not see before — the shape of their class. */
export function AnalyticsPanel({ offeringId, demoMode = false }: { offeringId: string; demoMode?: boolean }) {
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (demoMode) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/faculty/offerings/${offeringId}/analytics`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not load analytics.");
      setData(json as Analytics);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed.");
    } finally {
      setLoading(false);
    }
  }, [offeringId, demoMode]);

  useEffect(() => {
    void load();
  }, [load]);

  if (demoMode) return null;
  if (loading) return <div className="editorial-card p-5 text-sm text-ink-muted">Crunching the class data…</div>;
  if (error) return <div className="editorial-card p-5 text-sm text-crimson">{error}</div>;
  if (!data) return null;

  // With nobody enrolled, every tile reads "—%" and every distribution is an
  // empty bar. That looks broken rather than empty, so say what is missing and
  // how to fix it.
  if (data.classSize === 0) {
    return (
      <div className="editorial-card p-6">
        <h3 className="font-serif text-lg font-semibold">No students enrolled yet</h3>
        <p className="mt-1 text-sm text-ink-muted">
          Analytics appear once this offering has a roster. Import the class list first, then upload marks —
          class size, mean, median and the at-risk list all come from those two.
        </p>
        <p className="mt-3 text-xs text-ink-muted">
          {data.assessments?.length
            ? `${data.assessments.length} assessment(s) already exist, but with no students there is nothing to measure.`
            : "No assessments exist yet either."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="editorial-card p-3.5">
          <p className="text-[10.5px] uppercase tracking-wider text-ink-muted">Class size</p>
          <p className="mt-1 font-serif text-2xl font-bold tabular-nums">{data.classSize}</p>
        </div>
        <div className="editorial-card p-3.5">
          <p className="text-[10.5px] uppercase tracking-wider text-ink-muted">Class mean</p>
          <p className="mt-1 font-serif text-2xl font-bold tabular-nums">{fmt(data.classMeanPct)}%</p>
        </div>
        <div className="editorial-card p-3.5">
          <p className="text-[10.5px] uppercase tracking-wider text-ink-muted">Median</p>
          <p className="mt-1 font-serif text-2xl font-bold tabular-nums">{fmt(data.classMedianPct)}%</p>
        </div>
        <div className="editorial-card p-3.5">
          <p className="text-[10.5px] uppercase tracking-wider text-ink-muted">At risk</p>
          <p className="mt-1 font-serif text-2xl font-bold tabular-nums text-crimson">{data.atRisk.length}</p>
        </div>
      </div>

      <div className="editorial-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-crimson" />
            <h3 className="font-serif text-lg font-semibold">Assessment analysis</h3>
          </div>
          <div className="flex gap-2">
            <a
              href={`/api/faculty/offerings/${offeringId}/export`}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-2.5 py-1.5 text-[11px] font-semibold text-paper"
            >
              <FileSpreadsheet className="h-3 w-3" /> Consolidated marks
            </a>
            <a
              href={`/api/faculty/offerings/${offeringId}/template`}
              className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[11px] font-semibold"
            >
              <Download className="h-3 w-3" /> Blank template
            </a>
          </div>
        </div>

        {data.assessments.length === 0 ? (
          <p className="mt-3 text-xs text-ink-muted">No assessments yet for this offering.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {data.assessments.map((a) => {
              const max = Math.max(1, ...a.buckets.map((b) => b.count));
              return (
                <div key={a.id} className="rounded-xl border border-line bg-paper p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold">
                      {a.title}{" "}
                      <span className="font-mono text-[10px] font-normal text-ink-muted">/{a.maxMarks}</span>
                      {a.status === "draft" && (
                        <span className="ml-1.5 rounded bg-warning/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-warning">draft</span>
                      )}
                    </span>
                    <span className="font-mono text-[11px] text-ink-muted">
                      mean {fmt(a.meanPct)}% · median {fmt(a.medianPct)}% · pass {fmt(a.passRatePct, 0)}%
                    </span>
                  </div>
                  <div className="mt-2 flex items-end gap-0.5">
                    {a.buckets.map((b) => (
                      <div key={b.label} className="flex-1" title={`${b.label}%: ${b.count}`}>
                        <div
                          className="w-full rounded-t bg-academic"
                          style={{ height: `${Math.max(2, (b.count / max) * 36)}px` }}
                        />
                      </div>
                    ))}
                  </div>
                  <p className="mt-1 flex justify-between text-[9px] text-ink-muted">
                    <span>0%</span>
                    <span>
                      {a.graded} graded · {a.notGraded} pending · {a.absent} absent
                    </span>
                    <span>100%</span>
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="editorial-card p-5">
        <div className="flex items-center gap-2">
          <TrendingDown className="h-4 w-4 text-crimson" />
          <h3 className="font-serif text-lg font-semibold">At-risk students</h3>
        </div>
        <p className="mt-1 text-xs text-ink-muted">Below 50% overall, or two or more absences.</p>
        {data.atRisk.length === 0 ? (
          <p className="mt-3 text-xs text-sage">Nobody is flagged right now.</p>
        ) : (
          <div className="mt-3 divide-y divide-line text-xs">
            {data.atRisk.map((s) => (
              <div key={s.studentId} className="flex items-center justify-between py-2">
                <span>
                  <span className="font-mono font-semibold text-crimson">{s.prn ?? "—"}</span>{" "}
                  <span>{s.name}</span>
                </span>
                <span className="font-mono text-ink-muted">
                  {fmt(s.pct)}% · {s.absentCount} absent
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
