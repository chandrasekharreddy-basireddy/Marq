"use client";

import { AnalyticsPanel } from "@/components/faculty/AnalyticsPanel";
import { useEffect, useMemo, useState } from "react";
import { PlanGate } from "./PlanGate";
import { AlertTriangle, CheckCircle2, Edit3, FileSpreadsheet, GitCompare, MessageSquare, UploadCloud } from "lucide-react";
import { DEMO_MARKS, DEMO_OFFERINGS, DEMO_RECHECKS, DemoRecheckTicket } from "@/lib/demo/mockData";
import type { ParseMarksheetResult } from "@/lib/parser/sheetParser";
import type { ParseAttendanceResult } from "@/lib/parser/attendanceParser";
import { computeMarksheetDiff } from "@/lib/parser/diffEngine";
import { DEFAULT_CUTOFFS, evaluateGradeCurve, GradeCutoffs } from "@/lib/academics/curveEngine";

interface FacultyPortalProps {
  demoMode: boolean;
  isTa?: boolean;
  /** The signed-in role decides which workflow step this person may take. */
  role?: "faculty" | "ta" | "dean" | "exam_cell" | "admin";
}

interface OfferingRow {
  id: string;
  semester?: string;
  sectionLabel: string;
  courseCode: string;
  title: string;
  enrolledCount: number;
  publishedCount: number;
  draftCount: number;
}

const SAMPLE_FILES = [
  { label: "01 DAA Lab (Lab Sec 8)", href: "/samples/01_DAA_Lab_Sec8.xlsx" },
  { label: "02 End-Sem Lab", href: "/samples/02_EndSem_Lab_Sheet.xlsx" },
  { label: "03 ETA-1 Midterm", href: "/samples/03_ETA1_Midterm.xlsx" },
  { label: "04 FDE Master", href: "/samples/04_FDE_Master_Sec2.xlsx" },
  { label: "05 Web Dev Continuous", href: "/samples/05_WebDev_Continuous.xlsx" },
  { label: "06 Attendance Sheet (Pass-Through)", href: "/samples/06_CS204_Attendance_Sheet.xlsx" },
];

export function FacultyPortal({ demoMode, isTa = false, role = "faculty" }: FacultyPortalProps) {
  const [cutoffs, setCutoffs] = useState<GradeCutoffs>(DEFAULT_CUTOFFS);
  const [distribution, setDistribution] = useState<number[]>([]);
  const curve = useMemo(() => evaluateGradeCurve(distribution, cutoffs), [distribution, cutoffs]);
  const [offerings, setOfferings] = useState<OfferingRow[]>(demoMode ? DEMO_OFFERINGS : []);
  const [selectedOffering, setSelectedOffering] = useState(demoMode ? DEMO_OFFERINGS[0].id : "");
  const [loadingCourses, setLoadingCourses] = useState(!demoMode);
  const [preview, setPreview] = useState<ParseMarksheetResult | null>(null);
  const [attPreview, setAttPreview] = useState<ParseAttendanceResult | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [drafts, setDrafts] = useState(demoMode ? DEMO_MARKS : []);
  const [tickets, setTickets] = useState<DemoRecheckTicket[]>(demoMode ? DEMO_RECHECKS : []);
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [replyScore, setReplyScore] = useState<Record<string, string>>({});
  const [editingMarkId, setEditingMarkId] = useState<string | null>(null);
  const [editVal, setEditVal] = useState("");
  const [editMakeup, setEditMakeup] = useState(false);

  // Real data replaces the demo constants the portal used to render in production.
  useEffect(() => {
    if (demoMode) return;
    let active = true;
    Promise.all([
      fetch("/api/faculty/courses", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/faculty/rechecks", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([courses, rechecks]) => {
        if (!active) return;
        const list = (courses?.offerings ?? []) as OfferingRow[];
        setOfferings(list);
        setSelectedOffering((prev) => prev || list[0]?.id || "");
        if (rechecks?.tickets) setTickets(rechecks.tickets as DemoRecheckTicket[]);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingCourses(false);
      });
    return () => {
      active = false;
    };
  }, [demoMode]);

  useEffect(() => {
    if (demoMode || !selectedOffering) return;
    let active = true;
    fetch(`/api/faculty/offerings/${selectedOffering}/marks`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        setDrafts((d.marks ?? []) as typeof DEMO_MARKS);
        setDistribution((d.distribution ?? []) as number[]);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [demoMode, selectedOffering]);

  const handleFilePick = async (file: File) => {
    if (demoMode) {
      setErrorMsg("Uploads are disabled in demo mode. Sign in with a real account to try this.");
      return;
    }
    setSelectedFile(file);
    setErrorMsg(null);
    setStatusMsg(null);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("offeringId", selectedOffering);
      fd.append("commit", "false");
      const res = await fetch("/api/faculty/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Parse error");
      if (data.kind === "attendance") { setAttPreview(data.attendancePreview); setPreview(null); } else { setPreview(data.preview); setAttPreview(null); }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not parse spreadsheet.");
    } finally {
      setUploading(false);
    }
  };

  // V2 Feature: Cumulative Re-Upload Diff Engine preview against current marks
  const diffSummary = useMemo(() => {
    if (!preview) return null;
    const baseline = drafts.map((d) => ({
      identityKey: (d.prn || "").toUpperCase(),
      assessmentTitle: d.assessmentTitle,
      score: d.score,
      attendanceStatus: d.attendanceStatus,
    }));
    return computeMarksheetDiff(preview.rows, baseline);
  }, [preview, drafts]);

  const handleCommitDraft = async () => {
    if (!selectedFile) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", selectedFile);
      fd.append("offeringId", selectedOffering);
      fd.append("commit", "true");
      const res = await fetch("/api/faculty/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setStatusMsg(
        demoMode
          ? `Demo Mode: Saved ${preview?.rows.length ?? 0} students into Draft state (${diffSummary?.newCells ?? 0} new, ${diffSummary?.changedCells ?? 0} changed cells).`
          : `Saved to Drafts: ${data.summary.matchedRows} matched, ${data.summary.unmatchedRows} unmatched, ${data.summary.updatedCells} cells upserted.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setUploading(false);
    }
  };

  // DRAFT -> SUBMITTED -> APPROVED -> PUBLISHED. Each role sees only its own steps.
  type Step = { action: "submitted" | "approved" | "published" | "draft" | "rejected"; label: string };
  const nextSteps = (state: string): Step[] => {
    if ((role === "faculty" || role === "ta") && state === "draft") return [{ action: "submitted", label: "Submit for approval" }];
    if ((role === "faculty" || role === "ta") && state === "submitted") return [{ action: "draft", label: "Recall" }];
    if ((role === "faculty" || role === "ta") && state === "rejected") return [{ action: "draft", label: "Reopen draft" }];
    if ((role === "dean" || role === "admin") && state === "submitted") {
      return [
        { action: "approved", label: "Approve" },
        { action: "rejected", label: "Reject" },
      ];
    }
    if (role === "dean" && state === "approved") return [{ action: "rejected", label: "Reject" }];
    if (role === "admin" && state === "approved") {
      return [
        { action: "published", label: "Publish to students" },
        { action: "rejected", label: "Reject" },
      ];
    }
    if (role === "exam_cell" && state === "approved") return [{ action: "published", label: "Publish to students" }];
    if ((role === "exam_cell" || role === "admin") && state === "approved") return [{ action: "published", label: "Publish to students" }];
    if ((role === "exam_cell" || role === "admin") && state === "published") return [{ action: "approved", label: "Unpublish" }];
    return [];
  };

  const [bulkBusy, setBulkBusy] = useState(false);

  // Submitting is per assessment, not per student: one call covers every mark in
  // it, so a class of 90 is one button, not 270.
  const submitAll = async (assessmentIds: string[]) => {
    setBulkBusy(true);
    const failures: string[] = [];
    for (const id of assessmentIds) {
      if (demoMode) continue;
      const res = await fetch("/api/faculty/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assessmentId: id, action: "submitted" }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        failures.push((d as { error?: string }).error ?? "failed");
      } else {
        setDrafts((prev) =>
          prev.map((d) => (d.assessmentId === id ? { ...d, workflowState: "submitted" } : d))
        );
      }
    }
    setBulkBusy(false);
    if (failures.length > 0) {
      setErrorMsg(`${failures.length} assessment(s) could not be submitted: ${failures[0]}`);
    }
  };

  const transition = async (assessmentId: string, action: "submitted" | "approved" | "published" | "draft" | "rejected") => {
    if (!demoMode) {
      const res = await fetch("/api/faculty/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assessmentId, action }),
      });
      if (!res.ok) {
        const d = await res.json();
        setErrorMsg(d.error || "Could not change the assessment state.");
        return;
      }
    }
    setDrafts((prev) =>
      prev.map((d) =>
        d.assessmentId === assessmentId
          ? { ...d, workflowState: action, status: action === "published" ? "published" : "draft" }
          : d
      )
    );
  };

  // V2 Feature: Inline Quick-Edit & Makeup Flagging
  const saveQuickEdit = async (markId: string) => {
    const parsedNum = editVal.trim() === "" ? null : Number(editVal);
    if (parsedNum !== null && (!Number.isFinite(parsedNum) || parsedNum < 0)) return;

    if (!demoMode) {
      const res = await fetch("/api/faculty/marks/quick-edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          markId,
          score: parsedNum,
          attendanceStatus: parsedNum === null ? "absent" : "present",
          isMakeup: editMakeup,
          remarks: editMakeup ? "Medical Makeup Evaluated" : null,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        setErrorMsg(d.error || "Quick edit failed.");
        return;
      }
    }
    setDrafts((prev) =>
      prev.map((m) =>
        m.markId === markId
          ? {
              ...m,
              score: parsedNum,
              attendanceStatus: parsedNum === null ? "absent" : "present",
              remarks: editMakeup ? "Medical Makeup Evaluated" : m.remarks,
            }
          : m
      )
    );
    setEditingMarkId(null);
    setStatusMsg("Inline score update saved and audit logged.");
  };

  // V2 Feature: In-Place Recheck Resolution
  const resolveRecheck = async (ticketId: string, updated: boolean) => {
    const response = (replyText[ticketId] || "Reviewed and verified against answer script.").trim();
    const scoreStr = replyScore[ticketId];
    const nextScore = updated && scoreStr ? Number(scoreStr) : null;

    if (!demoMode) {
      const res = await fetch("/api/faculty/recheck", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticketId,
          status: updated ? "resolved_updated" : "resolved_unchanged",
          facultyResponse: response,
          newScore: nextScore,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        setErrorMsg(d.error || "Could not resolve recheck ticket.");
        return;
      }
    }

    setTickets((prev) =>
      prev.map((t) =>
        t.id === ticketId
          ? { ...t, status: updated ? "resolved_updated" : "resolved_unchanged", facultyResponse: response }
          : t
      )
    );
    setStatusMsg("Recheck ticket resolved and logged to security audit trail.");
  };

  return (
    <div className="space-y-6">
      {isTa && (
        <div className="rounded-lg border border-gold/50 bg-gold/10 px-4 py-3 text-xs text-ink">
          <strong>Scoped TA Mode:</strong> You can upload draft marksheets and attendance snapshots for assigned sections. Final <strong>Publish</strong>, <strong>Grading Curves</strong>, and <strong>Recheck Resolution</strong> remain restricted to Faculty.
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {loadingCourses && (
          <div className="editorial-card p-4 text-xs text-ink-muted">Loading your courses…</div>
        )}
        {!loadingCourses && offerings.length === 0 && (
          <div className="editorial-card p-4 text-xs text-ink-muted sm:col-span-2 lg:col-span-4">
            No offerings are assigned to you yet. An administrator creates the offering and attaches you to it.
          </div>
        )}
        {offerings.map((off) => {
          const totalItems = off.publishedCount + off.draftCount;
          const pubPct = totalItems > 0 ? Math.round((off.publishedCount / totalItems) * 100) : 0;
          const active = selectedOffering === off.id;
          return (
            <button
              key={off.id}
              onClick={() => setSelectedOffering(off.id)}
              className={`editorial-card editorial-card-interactive p-4 text-left ${
                active ? "border-academic ring-2 ring-academic/25" : ""
              }`}
            >
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span className="font-semibold text-academic">{off.courseCode}</span>
                <span className="rounded-md border border-line bg-paper px-1.5 py-0.5 text-ink-muted">
                  {off.sectionLabel}
                </span>
              </div>
              <p className="mt-2 line-clamp-2 text-sm font-semibold leading-snug text-ink">{off.title}</p>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-paper">
                <div
                  className="h-full rounded-full bg-sage transition-all"
                  style={{ width: `${pubPct}%` }}
                />
              </div>
              <p className="mt-2 font-mono text-[11px] tabular-nums text-ink-muted">
                {off.enrolledCount} students · {off.publishedCount} pub · {off.draftCount} draft
              </p>
            </button>
          );
        })}
      </div>

      {/* 5-Tier Upload Studio + Cumulative Diff Preview */}
      <div id="marks-upload" className="editorial-card scroll-mt-20 p-6">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-academic">
          5-Tier Ingestion Engine · Cumulative Diff Preview
        </p>
        <h2 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-ink">
          Upload Excel / CSV Marksheet
        </h2>

        <label className="group mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-paper px-6 py-8 text-center transition hover:border-academic/60 hover:bg-academic-soft/40">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-surface text-ink-muted shadow-sm transition group-hover:text-academic">
            <UploadCloud className="h-5 w-5" />
          </span>
          <span className="mt-3 text-sm font-semibold text-ink">
            {uploading ? "Parsing workbook…" : "Drop an .xlsx, .xls, or .csv marksheet here"}
          </span>
          <span className="mt-1 text-xs text-ink-muted">
            Click to browse or drag and drop (max 5 MB)
          </span>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFilePick(f);
            }}
          />
        </label>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-ink-muted">Batch 2029 samples:</span>
          {SAMPLE_FILES.map((s) => (
            <a
              key={s.href}
              href={s.href}
              download
              className="inline-flex items-center gap-1 rounded-md border border-line bg-paper px-2.5 py-1 text-ink hover:bg-cream"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-sage" />
              {s.label}
            </a>
          ))}
        </div>

        {errorMsg && (
          <div className="mt-4 rounded-lg border border-crimson/30 bg-crimson/5 px-4 py-3 text-xs text-crimson">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="mt-4 rounded-lg border border-sage/30 bg-sage/10 px-4 py-3 text-xs text-sage">
            {statusMsg}
          </div>
        )}

                {attPreview && (
          <div className="mt-6 space-y-4 border-t border-line pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-mono text-xs">
                <span className="rounded bg-ink px-2 py-1 text-paper">ATTENDANCE FILE DETECTED</span>
                <span className="rounded bg-paper px-2 py-1">{attPreview.rows.length} rows · displayed as-is</span>
              </div>
              <button
                onClick={handleCommitDraft}
                disabled={uploading}
                className="rounded-lg bg-ink px-4 py-2 text-xs font-semibold text-paper hover:bg-ink/90"
              >
                Publish Attendance Snapshot As-Is
              </button>
            </div>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-paper font-mono uppercase text-ink-muted">
                  <tr>
                    <th className="px-3 py-2">Identity</th>
                    <th className="px-3 py-2">Name</th>
                    {attPreview.columns.map((c) => (
                      <th key={c} className="px-3 py-2 text-right">{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {attPreview.rows.slice(0, 10).map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="px-3 py-2 font-mono">{r.prn || r.provisionalNo || r.email || "—"}</td>
                      <td className="px-3 py-2">{r.fullName || "—"}</td>
                      {attPreview.columns.map((c) => (
                        <td key={c} className="px-3 py-2 text-right font-mono">{r.values[c]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {preview && diffSummary && (
          <div className="mt-6 space-y-4 border-t border-line pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                <span className="rounded bg-ink px-2 py-1 text-paper">{preview.archetype}</span>
                <span className="inline-flex items-center gap-1 rounded bg-sage/15 px-2 py-1 text-sage">
                  <GitCompare className="h-3 w-3" /> +{diffSummary.newCells} new
                </span>
                <span className="rounded bg-gold/20 px-2 py-1 text-ink">
                  {diffSummary.changedCells} changed
                </span>
                <span className="rounded bg-paper px-2 py-1 text-ink-muted">
                  {diffSummary.unchangedCells} unchanged
                </span>
              </div>
              <button
                onClick={handleCommitDraft}
                disabled={uploading}
                className="rounded-lg bg-ink px-4 py-2 text-xs font-semibold text-paper hover:bg-ink/90"
              >
                Save Parsed Marks as Draft
              </button>
            </div>

            {preview.warnings.length > 0 && (
              <div className="space-y-1 rounded-lg border border-gold/40 bg-gold/10 p-3 text-xs text-ink">
                {preview.warnings.map((w, i) => (
                  <p key={i} className="flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-gold" /> {w}
                  </p>
                ))}
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-paper font-mono uppercase text-ink-muted">
                  <tr>
                    <th className="px-3 py-2">Identity</th>
                    <th className="px-3 py-2">Name</th>
                    {preview.assessmentColumns.map((col) => (
                      <th key={col.title} className="px-3 py-2 text-right">
                        {col.title} ({col.maxMarks})
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {preview.rows.slice(0, 10).map((row) => (
                    <tr key={row.rowNumber}>
                      <td className="px-3 py-2 font-mono">
                        {row.prn || row.provisionalNo || row.applicationNo || row.email || "—"}
                      </td>
                      <td className="px-3 py-2">{row.fullName || "—"}</td>
                      {row.scores.map((cell) => (
                        <td key={cell.assessmentTitle} className="px-3 py-2 text-right font-mono tabular-nums">
                          {cell.attendanceStatus === "absent" ? (
                            <span className="font-semibold text-crimson">ABSENT</span>
                          ) : cell.attendanceStatus === "exempt" ? (
                            <span className="font-semibold text-gold">EXEMPT</span>
                          ) : cell.score === null ? (
                            <span className="text-ink-muted">—</span>
                          ) : (
                            cell.score
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Week 6-8: class analytics, consolidated export, blank template */}
      {selectedOffering && !isTa && <AnalyticsPanel offeringId={selectedOffering} demoMode={demoMode} />}

      {/* V3 Feature: Faculty Grading Curve & Moderation Studio (Hidden for TAs) */}
      {!isTa && (
        <div className="editorial-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-widest text-crimson">
                Relative Grading Moderation
              </p>
              <h3 className="mt-1 font-serif text-xl font-semibold">Grading Curve Studio</h3>
            </div>
            <div className="flex gap-3 font-mono text-xs">
              <span className="rounded bg-paper px-2.5 py-1">Class GPA: <strong>{curve.classGpa}</strong></span>
              <span className="rounded bg-sage/10 px-2.5 py-1 text-sage">Pass Rate: <strong>{curve.passRatePct}%</strong></span>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-6 space-y-2">
              {(["O", "A+", "A", "B+", "B", "C", "P"] as Array<keyof GradeCutoffs>).map((g) => (
                <div key={g} className="flex items-center gap-3 text-xs">
                  <span className="w-8 font-mono font-bold text-ink">{g}</span>
                  <input
                    type="range"
                    min={30}
                    max={98}
                    value={cutoffs[g]}
                    onChange={(e) => setCutoffs((prev) => ({ ...prev, [g]: Number(e.target.value) }))}
                    className="flex-1 accent-ink"
                  />
                  <span className="w-12 text-right font-mono">{cutoffs[g]}%</span>
                  <span className="w-12 rounded bg-paper px-1.5 py-0.5 text-center font-mono text-[11px]">
                    {curve.counts[g]} std
                  </span>
                </div>
              ))}
            </div>
            <div className="lg:col-span-6 flex items-end gap-1.5 rounded-lg border border-line bg-paper p-4 min-h-[160px]">
              {curve.histogramBuckets.map((b) => (
                <div key={b.label} className="flex flex-1 flex-col items-center gap-1">
                  <span className="font-mono text-[10px] text-ink-muted">{b.count}</span>
                  <div
                    className="w-full rounded-t bg-ink/85 transition-all"
                    style={{ height: `${Math.max(6, b.count * 24)}px` }}
                  />
                  <span className="font-mono text-[9px] text-ink-muted">{b.label.split("–")[0]}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* The gate: no mark is written until the plan adds up to 100%. */}
      {selectedOffering && (
        <PlanGate
          offeringId={selectedOffering}
          columns={(() => {
            // Before the first commit there are no assessments, only the parsed
            // file — so the gate reads the columns from the preview, not the
            // drafts. Otherwise it never appears on a fresh course.
            const fromPreview = (preview?.rows ?? []).flatMap((r) => r.scores ?? []);
            const source =
              fromPreview.length > 0
                ? fromPreview
                : drafts.map((d) => ({ assessmentTitle: d.assessmentTitle, maxMarks: d.maxMarks }));
            const seen = new Set<string>();
            return source
              .filter((c) => {
                if (seen.has(c.assessmentTitle)) return false;
                seen.add(c.assessmentTitle);
                return true;
              })
              .map((c) => ({ title: c.assessmentTitle, maxMarks: c.maxMarks }));
          })()}
        />
      )}

      {/* Inline Quick-Edit, Makeup Flag & Publish Controls */}
      <div className="editorial-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h3 className="font-serif text-lg font-semibold">Publish Controls &amp; Inline Quick-Edit</h3>
          {(() => {
            const unique = Array.from(new Map(drafts.map((d) => [d.assessmentId, d])).values());
            const draftsOnly = unique.filter((d) => (d.workflowState ?? "draft") === "draft");
            if (draftsOnly.length === 0) return null;
            return (
              <button
                onClick={() => submitAll(draftsOnly.map((d) => d.assessmentId))}
                disabled={bulkBusy}
                className="rounded-md bg-academic px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {bulkBusy
                  ? "Submitting…"
                  : `Submit all ${draftsOnly.length} assessment${draftsOnly.length === 1 ? "" : "s"} for approval`}
              </button>
            );
          })()}
        </div>
        <div className="divide-y divide-line">
          {drafts.map((item) => (
            <div key={item.markId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm">
              <div className="min-w-0">
                {/* Whose mark is this? Without the name and PRN a faculty member
                    is editing a score they cannot identify. */}
                <p className="truncate text-sm font-semibold text-ink">
                  {item.studentName || "Unknown student"}
                  {item.prn ? <span className="ml-2 font-mono text-xs font-normal text-ink-muted">{item.prn}</span> : null}
                </p>
                <div className="mt-0.5">
                  <span className="font-mono text-xs font-semibold text-crimson">{item.courseCode}</span>
                  <span className="mx-2 text-line">|</span>
                  <span className="text-xs font-medium text-ink">{item.assessmentTitle}</span>
                  <span className="ml-2 font-mono text-xs text-ink-muted">
                    ({item.score ?? item.attendanceStatus.toUpperCase()} / {item.maxMarks})
                  </span>
                </div>
              </div>

              {editingMarkId === item.markId ? (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <input
                    type="number"
                    step="0.5"
                    value={editVal}
                    onChange={(e) => setEditVal(e.target.value)}
                    placeholder="Score"
                    className="w-20 rounded border border-line bg-paper px-2 py-1 font-mono"
                  />
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={editMakeup}
                      onChange={(e) => setEditMakeup(e.target.checked)}
                    />
                    Makeup
                  </label>
                  <button
                    onClick={() => saveQuickEdit(item.markId)}
                    className="rounded bg-ink px-2.5 py-1 font-semibold text-paper"
                  >
                    Save
                  </button>
                  <button onClick={() => setEditingMarkId(null)} className="text-ink-muted">
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setEditingMarkId(item.markId);
                      setEditVal(item.score === null ? "" : String(item.score));
                      setEditMakeup(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-xs text-ink hover:bg-cream"
                  >
                    <Edit3 className="h-3 w-3" /> Quick Edit
                  </button>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      item.status === "published" ? "bg-sage/10 text-sage" : "bg-gold/15 text-ink"
                    }`}
                  >
                    {item.status === "published" && <CheckCircle2 className="h-3 w-3" />}
                    {item.workflowState === "submitted"
                      ? "Awaiting Dean"
                      : item.workflowState === "approved"
                        ? "Approved"
                        : item.status === "published"
                          ? "Published"
                          : "Draft"}
                  </span>
                  {(() => {
                    const steps = nextSteps(item.workflowState ?? (item.status === "published" ? "published" : "draft"));
                    if (steps.length === 0) {
                      return (
                        <span className="rounded-md border border-line px-3 py-1 text-xs text-ink-muted">
                          {item.workflowState === "submitted"
                            ? "With the Dean"
                            : item.workflowState === "approved"
                              ? "With the exam cell"
                              : "Locked"}
                        </span>
                      );
                    }
                    return (
                      <div className="flex gap-2">
                        {steps.map((step) => (
                          <button
                            key={step.action}
                            onClick={() => transition(item.assessmentId, step.action)}
                            className={`rounded-md border px-3 py-1 text-xs font-semibold ${
                              step.action === "rejected"
                                ? "border-crimson/40 text-crimson hover:bg-crimson/5"
                                : "border-line text-ink hover:bg-cream"
                            }`}
                          >
                            {step.label}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* V2 Feature: In-Place Recheck Ticket Resolution */}
      <div className="editorial-card p-6">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-ink" />
          <h3 className="font-serif text-lg font-semibold">Student Recheck Queue</h3>
        </div>
        <div className="mt-4 space-y-3">
          {tickets.map((t) => (
            <div key={t.id} className="rounded-lg border border-line bg-paper p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-semibold text-ink">
                  {t.courseCode} · {t.assessmentTitle} — {t.studentName} ({t.prn})
                </span>
                <span className="rounded bg-gold/20 px-2 py-0.5 font-mono uppercase">{t.status}</span>
              </div>
              <p className="mt-1.5 text-ink-muted">{t.reason}</p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  type="text"
                  value={replyText[t.id] || ""}
                  onChange={(e) => setReplyText((p) => ({ ...p, [t.id]: e.target.value }))}
                  placeholder="Faculty explanation..."
                  className="rounded border border-line bg-surface px-2.5 py-1.5 sm:col-span-6"
                />
                <input
                  type="number"
                  step="0.5"
                  value={replyScore[t.id] || ""}
                  onChange={(e) => setReplyScore((p) => ({ ...p, [t.id]: e.target.value }))}
                  placeholder="New score (opt)"
                  className="rounded border border-line bg-surface px-2.5 py-1.5 font-mono sm:col-span-2"
                />
                <button
                  disabled={isTa}
                  title={isTa ? "Faculty only" : undefined}
                  onClick={() => resolveRecheck(t.id, true)}
                  className="rounded bg-ink px-2.5 py-1.5 font-semibold text-paper sm:col-span-2"
                >
                  Update Score
                </button>
                <button
                  disabled={isTa}
                  title={isTa ? "Faculty only" : undefined}
                  onClick={() => resolveRecheck(t.id, false)}
                  className="rounded border border-line bg-surface px-2.5 py-1.5 font-semibold text-ink sm:col-span-2"
                >
                  Keep Same
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
