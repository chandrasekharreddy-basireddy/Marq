"use client";

import { useEffect, useState } from "react";
import { AlertOctagon, Lock, Mail, ShieldAlert, Unlock, Upload, UserCheck } from "lucide-react";
import { DEMO_AUDIT_LOGS, DEMO_STAFF_ALLOWLIST } from "@/lib/demo/mockData";
import { AcademicsManager } from "@/components/admin/AcademicsManager";
import { StructureManager } from "@/components/StructureManager";

interface AdminPortalProps {
  demoMode: boolean;
}

interface AtRiskRow {
  studentId?: string;
  prn: string | null;
  name: string;
  school: string | null;
  absents: number;
  avgPct: number | null;
}

interface AuditRow {
  id: string;
  event_type: string;
  target_ref: string | null;
  ip_address: string | null;
  created_at: string;
}

interface Stats {
  totalUsers: number;
  totalStudents: number;
  publishedAssessments: number;
  brevoSentToday: number;
}

const DEMO_AT_RISK: AtRiskRow[] = [
  { prn: "2025SCDS0043", name: "Diya Krishnan", school: "SCDS", absents: 2, avgPct: 41.5 },
  { prn: "2025SAS0019", name: "Kabir Narayanan", school: "SAS", absents: 3, avgPct: 38.0 },
];

export function AdminPortal({ demoMode }: AdminPortalProps) {
  const [staff, setStaff] = useState(demoMode ? DEMO_STAFF_ALLOWLIST : []);
  const [semesters, setSemesters] = useState<Array<{ name: string; isLocked: boolean }>>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>(
    demoMode
      ? DEMO_AUDIT_LOGS.map((l) => ({
          id: l.id,
          event_type: l.eventType,
          target_ref: l.target,
          ip_address: null,
          created_at: l.createdAt,
        }))
      : []
  );
  const [atRisk, setAtRisk] = useState<AtRiskRow[]>(demoMode ? DEMO_AT_RISK : []);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<"ta" | "faculty" | "admin">("faculty");
  const [newDept, setNewDept] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [rosterMsg, setRosterMsg] = useState<string | null>(null);
  const [liveStats, setLiveStats] = useState<Stats | null>(demoMode ? { totalUsers: 412, totalStudents: 386, publishedAssessments: 28, brevoSentToday: 14 } : null);

  useEffect(() => {
    if (demoMode) return;
    fetch("/api/admin/overview", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) {
          setOverviewError("Could not load the administration overview.");
          return;
        }
        if (d.stats) setLiveStats(d.stats as Stats);
        if (Array.isArray(d.atRisk)) setAtRisk(d.atRisk as AtRiskRow[]);
        if (Array.isArray(d.auditLogs)) setAuditLogs(d.auditLogs as AuditRow[]);
        if (Array.isArray(d.semesters)) {
          setSemesters((d.semesters as Array<{ name: string; is_locked: boolean }>).map((x) => ({
            name: x.name,
            isLocked: Boolean(x.is_locked),
          })));
        }
        if (Array.isArray(d.staffAllowlist)) {
          setStaff(d.staffAllowlist.map((x: Record<string, string | null>) => ({
            email: x.email || "",
            assignedRole: x.assigned_role || "faculty",
            schoolCode: x.school_code || null,
            department: x.department || "Sai University",
          })));
        }
      })
      .catch(() => {});
  }, [demoMode]);

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (demoMode) {
      setStaff((prev) => [
        { email: newEmail.trim().toLowerCase(), assignedRole: newRole, schoolCode: null, department: newDept || "Sai University" },
        ...prev,
      ]);
      setNewEmail("");
      setNewDept("");
      setMsg("Added to staff allowlist (Demo Mode).");
      return;
    }

    const res = await fetch("/api/admin/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: newEmail, assignedRole: newRole, department: newDept }),
    });
    const data = await res.json();
    setMsg(res.ok ? "Staff allowlist updated & audit logged." : data.error || "Could not add staff email.");
    if (res.ok) {
      setNewEmail("");
      setNewDept("");
    }
  };

  const toggleSemester = async (name: string, nextLocked: boolean) => {
    if (!demoMode) {
      const res = await fetch("/api/admin/semesters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, isLocked: nextLocked }),
      });
      if (!res.ok) return;
    }
    setSemesters((prev) => prev.map((s) => (s.name === name ? { ...s, isLocked: nextLocked } : s)));
  };

  const handleRosterPromote = async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/admin/roster-promote", { method: "POST", body: fd });
    const data = await res.json();
    setRosterMsg(res.ok ? (data.message || `Promoted ${data.promotedCount} student IDs.`) : data.error || "Import failed.");
  };

  return (
    <div className="space-y-6">
      {overviewError && (
        <div className="rounded-lg border border-crimson/30 bg-crimson/5 px-4 py-3 text-xs text-crimson">
          {overviewError}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="editorial-card p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">Verified Users</p>
          <p className="mt-1.5 font-serif text-3xl font-semibold tabular-nums">{liveStats ? liveStats.totalUsers : "—"}</p>
        </div>
        <div className="editorial-card p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">Students (8 Schools)</p>
          <p className="mt-1.5 font-serif text-3xl font-semibold tabular-nums">{liveStats ? liveStats.totalStudents : "—"}</p>
        </div>
        <div className="editorial-card p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">At-Risk Flagged</p>
          <p className={`mt-1.5 font-serif text-3xl font-semibold tabular-nums ${atRisk.length > 0 ? "text-crimson" : "text-sage"}`}>
            {atRisk.length}
          </p>
        </div>
        <div className="editorial-card p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            <span>Brevo Quota Today</span>
            <Mail className="h-3.5 w-3.5 text-gold" />
          </div>
          <p className="mt-1.5 font-serif text-3xl font-semibold tabular-nums">
            {liveStats ? liveStats.brevoSentToday : "—"}{" "}
            <span className="font-sans text-xs font-normal text-ink-muted">/ 280 cap</span>
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-paper">
            <div
              className={`h-full rounded-full transition-all ${
                (liveStats?.brevoSentToday ?? 0) >= 224 ? "bg-crimson" : "bg-gold"
              }`}
              style={{ width: `${Math.min(100, Math.round(((liveStats?.brevoSentToday ?? 0) / 280) * 100))}%` }}
            />
          </div>
        </div>
      </div>

      {/* Week 1-2: courses, offerings, roster import, co-teachers */}
      <StructureManager demoMode={demoMode} />
      <AcademicsManager demoMode={demoMode} />

      {/* V2 Feature: Semester Freeze & Archive + 3-Stage ID Promotion Importer */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="editorial-card p-6">
          <h2 className="font-serif text-xl font-semibold tracking-tight">Semester Freeze &amp; Archive</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Frozen semesters become strictly read-only across all faculty uploads, quick-edits, and publish endpoints.
          </p>
          <div className="mt-4 divide-y divide-line">
            {semesters.map((s) => (
              <div key={s.name} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div className="flex items-center gap-2.5">
                  {s.isLocked ? <Lock className="h-4 w-4 text-crimson" /> : <Unlock className="h-4 w-4 text-sage" />}
                  <span className="font-medium text-ink">{s.name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold ${
                      s.isLocked ? "bg-crimson/10 text-crimson" : "bg-sage/10 text-sage"
                    }`}
                  >
                    {s.isLocked ? "Frozen" : "Active"}
                  </span>
                </div>
                <button
                  onClick={() => toggleSemester(s.name, !s.isLocked)}
                  className="rounded-lg border border-line bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-ink/30 hover:bg-cream"
                >
                  {s.isLocked ? "Unlock" : "Freeze Semester"}
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="editorial-card p-6">
          <h2 className="font-serif text-xl font-semibold">3-Stage ID Promotion Importer</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Upload a Registrar CSV/Excel mapping <code className="font-mono">Application No → Provisional No → PRN</code> without losing prior marks.
          </p>
          <label className="mt-4 flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line bg-paper px-4 py-6 text-xs font-medium text-ink hover:border-ink/50">
            <Upload className="h-4 w-4 text-ink-muted" />
            Choose Registrar Promotion CSV / XLSX
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleRosterPromote(f);
              }}
            />
          </label>
          {rosterMsg && <p className="mt-2.5 text-xs font-medium text-sage">{rosterMsg}</p>}
        </div>
      </div>

      {/* V2 Feature: At-Risk Student Radar */}
      <div className="editorial-card p-6">
        <div className="flex items-center gap-2">
          <AlertOctagon className="h-5 w-5 text-crimson" />
          <h2 className="font-serif text-xl font-semibold">At-Risk Student Radar</h2>
        </div>
        <p className="mt-1 text-xs text-ink-muted">
          Automatically flags students with ≥ 2 ABSENT assessments or &lt; 45% continuous average for advisor outreach.
        </p>
        <div className="mt-4 divide-y divide-line text-xs">
          {atRisk.length === 0 && (
            <p className="py-3 text-xs text-ink-muted">
              No students are flagged. The radar fills as faculty publish marks and absences.
            </p>
          )}
          {atRisk.map((st) => (
            <div key={`${st.prn ?? st.name}-${st.school ?? ""}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <span className="font-mono font-semibold text-ink">{st.prn ?? "no PRN"}</span>
                <span className="mx-2 text-line">|</span>
                <span className="font-medium text-ink">{st.name}</span>
                <span className="ml-2 rounded bg-paper px-1.5 py-0.5 font-mono text-[11px]">{st.school ?? "—"}</span>
              </div>
              <span className="rounded bg-crimson/10 px-2.5 py-0.5 font-medium text-crimson">
                {st.absents >= 2 ? `${st.absents} ABSENT` : ""}
                {st.absents >= 2 && st.avgPct !== null ? " + " : ""}
                {st.avgPct !== null ? `${st.avgPct}% avg` : ""}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Staff Allowlist */}
      <div className="editorial-card p-6">
        <div className="flex items-center gap-2">
          <UserCheck className="h-5 w-5 text-ink" />
          <h2 className="font-serif text-xl font-semibold">Staff Role Allowlist</h2>
        </div>
        <form onSubmit={handleAddStaff} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
          <input
            type="email"
            required
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="faculty@saiuniversity.edu.in"
            className="rounded-lg border border-line bg-paper px-3 py-2 text-sm sm:col-span-5"
          />
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as "ta" | "faculty" | "admin")}
            className="rounded-lg border border-line bg-paper px-3 py-2 text-sm sm:col-span-2"
          >
            <option value="ta">TA (Drafts Only)</option>
            <option value="faculty">Faculty</option>
            <option value="admin">Admin</option>
          </select>
          <input
            type="text"
            value={newDept}
            onChange={(e) => setNewDept(e.target.value)}
            placeholder="School / Department"
            className="rounded-lg border border-line bg-paper px-3 py-2 text-sm sm:col-span-3"
          />
          <button
            type="submit"
            className="rounded-lg bg-ink px-4 py-2 text-xs font-semibold text-paper hover:bg-ink/90 sm:col-span-2"
          >
            Authorize
          </button>
        </form>
        {msg && <p className="mt-2 text-xs font-medium text-sage">{msg}</p>}

        <div className="mt-5 divide-y divide-line border-t border-line text-sm">
          {staff.map((s) => (
            <div key={s.email} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-xs font-medium text-ink">{s.email}</p>
                <p className="text-xs text-ink-muted">{s.department || "Sai University"}</p>
              </div>
              <span className="shrink-0 rounded-md bg-paper px-2.5 py-0.5 font-mono text-xs uppercase text-ink">
                {s.assignedRole}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Audit Trail */}
      <div className="editorial-card p-6">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-crimson" />
          <h2 className="font-serif text-xl font-semibold">Security &amp; Academic Audit Trail</h2>
        </div>
        <div className="mt-4 divide-y divide-line text-xs">
          {auditLogs.length === 0 && (
            <p className="py-3 text-xs text-ink-muted">No security events recorded yet.</p>
          )}
          {auditLogs.map((log) => (
            <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="flex items-center gap-2.5">
                <span className="rounded bg-paper px-2 py-0.5 font-mono font-semibold text-ink">
                  {log.event_type}
                </span>
                <span className="truncate text-ink-muted">{log.target_ref ?? "—"}</span>
              </div>
              <span className="font-mono text-ink-muted">
                {new Date(log.created_at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
