"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Bell, Calculator, CheckCircle2, FileText, MessageSquarePlus, Printer, ShieldCheck, WifiOff } from "lucide-react";
import { DEMO_MARKS, DEMO_RECHECKS, DEMO_USERS, DemoAssessmentMark, DemoRecheckTicket } from "@/lib/demo/mockData";
import { loadOfflineMarks, saveOfflineMarks } from "@/lib/pwa/offlineMarks";
import { computeAnonymousClassStats, computeSgpa, simulateCourseGrade } from "@/lib/academics/gradeSimulator";
import { ResultsPanel } from "@/components/student/ResultsPanel";
import { GpaCalculator } from "@/components/GpaCalculator";

interface StudentPortalProps {
  demoMode: boolean;
  userId: string;
}

type StudentTab = "ledger" | "gpa" | "whatif" | "rechecks";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

const DEMO_CLASS_DISTRIBUTIONS: Record<string, number[]> = {
  "a-1": [12, 14, 15.5, 16, 17, 18.5, 19, 19.5, 20],
  "a-2": [14, 17, 19, 21.5, 23, 24.5, 26.5, 28, 29],
  "a-3": [9, 10.5, 11, 12, 12.5, 13, 14, 14.5, 15],
};

export function StudentPortal({ demoMode, userId }: StudentPortalProps) {
  const [activeTab, setActiveTab] = useState<StudentTab>("ledger");
  const [studentProfile, setStudentProfile] = useState<typeof DEMO_USERS.student | null>(
    demoMode ? DEMO_USERS.student : null
  );
  // The page must never sit on a skeleton because an optional field is missing.
  const [profileState, setProfileState] = useState<"loading" | "ready" | "missing" | "error">(
    demoMode ? "ready" : "loading"
  );
  const [profileError, setProfileError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [claimPrn, setClaimPrn] = useState("");
  const [claimSaving, setClaimSaving] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [marks, setMarks] = useState<DemoAssessmentMark[]>([]);
  const [courses, setCourses] = useState<
    Array<{
      offeringId: string;
      courseCode: string;
      courseTitle: string;
      credits?: number;
      pct: number | null;
      assessedWeightPct: number;
      grade: string | null;
      isComplete: boolean;
    }>
  >([]);
  const [rechecks, setRechecks] = useState<DemoRecheckTicket[]>([]);
  const [offlineBanner, setOfflineBanner] = useState<string | null>(null);
  const [selectedMark, setSelectedMark] = useState<DemoAssessmentMark | null>(null);
  const [recheckReason, setRecheckReason] = useState("");
  const [recheckStatus, setRecheckStatus] = useState<string | null>(null);
  const [pushState, setPushState] = useState<"idle" | "enabled" | "unsupported">("idle");
  const [verifyUrl, setVerifyUrl] = useState<string | null>(null);
  const [simScores, setSimScores] = useState<Record<string, number>>({
    CS201: 84,
    CS204: 80,
    CS208: 88,
    ETA102: 76,
  });

  // Real numbers only: the CGPA and class distributions come from the database.
  const [cgpa, setCgpa] = useState<number | null>(null);
  const [classStats, setClassStats] = useState<Record<string, ReturnType<typeof computeAnonymousClassStats>>>({});

  useEffect(() => {
    if (demoMode) {
      setCgpa(8.67);
      return;
    }
    let active = true;
    fetch("/api/student/summary", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d) setCgpa(typeof d.cgpa === "number" ? d.cgpa : null);
      })
      .catch(() => undefined);
    fetch("/api/student/class-stats", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d?.stats) setClassStats(d.stats);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [demoMode]);

  useEffect(() => {
    let active = true;
    async function load() {
      if (demoMode) {
        const published = DEMO_MARKS.filter((m) => m.status === "published");
        setMarks(published);
        setRechecks(DEMO_RECHECKS);
        await saveOfflineMarks(userId, { marks: published, rechecks: DEMO_RECHECKS });
        return;
      }

      try {
        const res = await fetch("/api/student/marks", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setProfileState("error");
          setProfileError(
            (data as { error?: string }).error || "The portal could not load your marks."
          );
          return;
        }
        const normalized: DemoAssessmentMark[] = (data.marks || []).map((row: Record<string, unknown>) => {
          const assess = (row.assessments || {}) as Record<string, unknown>;
          const off = (assess.course_offerings || {}) as Record<string, unknown>;
          const course = (off.courses || {}) as Record<string, unknown>;
          return {
            markId: String(row.id),
            assessmentId: String(assess.id),
            courseCode: String(course.code || ""),
            courseTitle: String(course.title || ""),
            sectionLabel: String(off.section_label || ""),
            sectionKind: (off.section_kind as "theory" | "lab" | "elective") || "theory",
            schoolCode: String(course.school_code || ""),
            assessmentTitle: String(assess.title || ""),
            componentType: String(assess.component_type || ""),
            score: row.score === null ? null : Number(row.score),
            maxMarks: Number(assess.max_marks || 100),
            weightagePct: Number(assess.weightage_pct || 0),
            attendanceStatus: (row.attendance_status as DemoAssessmentMark["attendanceStatus"]) || "present",
            status: "published",
            publishedAt: (assess.published_at as string) || null,
            remarks: (row.remarks as string) || null,
          };
        });
        if (data.student) {
          setProfileState("ready");
          setProfileError(null);
          setStudentProfile({
            ...DEMO_USERS.student,
            fullName: data.student.full_name || DEMO_USERS.student.fullName,
            prn: data.student.prn || "Pending PRN",
            provisionalNo: data.student.provisional_no || "—",
            applicationNo: data.student.application_no || "—",
            theorySection: data.student.theory_section || "—",
            labSection: data.student.lab_section || "—",
            etaGroup: data.student.eta_group || "—",
          });
        } else {
          // Signed in, but no students row is linked to this account yet.
          setProfileState("missing");
        }
        setMarks(normalized);
        setCourses(data.courses || []);
        setRechecks(data.rechecks || []);
        setOfflineBanner(null);
        await saveOfflineMarks(userId, { marks: normalized, rechecks: data.rechecks || [] });
      } catch {
        const cached = await loadOfflineMarks(userId);
        if (active && cached) {
          const snap = cached.payload as { marks: DemoAssessmentMark[]; rechecks: DemoRecheckTicket[] };
          setMarks(snap.marks || []);
          setRechecks(snap.rechecks || []);
          setOfflineBanner(`Showing saved marks from ${new Date(cached.syncedAt).toLocaleString()}. They may have changed since — reconnect to refresh.`);
          setProfileState("ready");
        } else if (active) {
          setProfileState("error");
          setProfileError("Could not reach the portal. Check your connection and try again.");
        }
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [demoMode, userId, reloadKey]);

  const graded = marks.filter((m) => m.attendanceStatus === "present" && m.score !== null);
  const avgPct =
    graded.length > 0
      ? Math.round((graded.reduce((acc, m) => acc + ((m.score ?? 0) / m.maxMarks) * 100, 0) / graded.length) * 10) / 10
      : 0;

  const creditsByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of courses) {
      if (typeof c.credits === "number" && Number.isFinite(c.credits) && c.credits > 0) {
        map.set(c.courseCode, c.credits);
      }
    }
    return map;
  }, [courses]);

  const simulations = useMemo(() => {
    const byCourse = new Map<string, { earnedWeight: number; completedWeight: number; credits: number }>();
    for (const m of marks) {
      const defaultCredits = demoMode && m.courseCode === "CS201" ? 2 : 4;
      const cur = byCourse.get(m.courseCode) || {
        earnedWeight: 0,
        completedWeight: 0,
        credits: creditsByCode.get(m.courseCode) ?? defaultCredits,
      };
      const w = m.weightagePct > 0 ? m.weightagePct : 25;
      if (m.attendanceStatus === "present" && m.score !== null) {
        cur.earnedWeight += (m.score / m.maxMarks) * w;
        cur.completedWeight += w;
      } else if (m.attendanceStatus === "absent") {
        cur.completedWeight += w;
      }
      byCourse.set(m.courseCode, cur);
    }
    return Array.from(byCourse.entries()).map(([courseCode, info]) =>
      simulateCourseGrade({
        courseCode,
        credits: info.credits,
        earnedWeightPct: Math.round(info.earnedWeight * 10) / 10,
        completedWeightPct: Math.min(100, info.completedWeight),
        simulatedRemainingPct: simScores[courseCode] ?? 80,
      })
    );
  }, [marks, simScores, creditsByCode, demoMode]);

  const projectedSgpa = computeSgpa(
    simulations.map((s) => ({
      credits: creditsByCode.get(s.courseCode) ?? (demoMode && s.courseCode === "CS201" ? 2 : 4),
      points: s.grade.points,
    }))
  );

  const handleSignTranscript = async () => {
    const res = await fetch("/api/transcript/sign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prn: studentProfile?.prn ?? "", publishedCount: marks.length, weightedAvgPct: avgPct }),
    });
    if (res.ok) {
      const data = await res.json();
      setVerifyUrl(data.verifyPath);
    }
  };

  // Roster imports often carry only a PRN, so the student links their own row.
  const claimRecord = async () => {
    if (!claimPrn.trim()) {
      setClaimError("Enter your PRN as printed on your ID card.");
      return;
    }
    setClaimSaving(true);
    setClaimError(null);
    try {
      const res = await fetch("/api/student/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prn: claimPrn.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || "Could not link your record.");
      setProfileState("loading");
      setReloadKey((k) => k + 1);
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : "Could not link your record.");
    } finally {
      setClaimSaving(false);
    }
  };

  const handleEnablePush = async () => {
    if (demoMode) {
      setPushState("enabled");
      return;
    }
    if (!("Notification" in window)) {
      setPushState("unsupported");
      return;
    }
    if (!("serviceWorker" in navigator)) {
      setPushState("unsupported");
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      setPushState("unsupported");
      return;
    }
    try {
      const keyRes = await fetch("/api/push/public-key", { cache: "no-store" });
      const keyData = (await keyRes.json()) as { key: string | null; configured: boolean };
      if (!keyData.configured || !keyData.key) {
        // The server has no VAPID keys, so push cannot work. Say so instead of pretending.
        setPushState("unsupported");
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyData.key),
      });
      const json = subscription.toJSON();
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      setPushState(res.ok ? "enabled" : "unsupported");
    } catch {
      setPushState("unsupported");
    }
  };

  const submitRecheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMark || recheckReason.trim().length < 10) return;
    if (demoMode) {
      setRechecks((prev) => [
        {
          id: `rc-${Date.now()}`,
          markId: selectedMark.markId,
          courseCode: selectedMark.courseCode,
          assessmentTitle: selectedMark.assessmentTitle,
          studentName: studentProfile?.fullName ?? "",
          prn: studentProfile?.prn ?? "",
          reason: recheckReason.trim(),
          status: "open",
          facultyResponse: null,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      setRecheckReason("");
      setSelectedMark(null);
      setRecheckStatus("Recheck ticket submitted.");
      return;
    }
    const res = await fetch("/api/student/recheck", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markId: selectedMark.markId, reason: recheckReason.trim() }),
    });
    if (res.ok) {
      setRecheckReason("");
      setSelectedMark(null);
      setRecheckStatus("Recheck request submitted and logged.");
    } else {
      const d = await res.json().catch(() => ({}));
      setRecheckStatus((d as { error?: string }).error || "Could not submit the recheck.");
    }
  };

  // If nothing has arrived after 12 seconds, stop pretending to load.
  useEffect(() => {
    if (profileState !== "loading") return;
    const timer = setTimeout(() => {
      setProfileState((prev) => {
        if (prev !== "loading") return prev;
        setProfileError("This is taking longer than usual. The portal may be busy.");
        return "error";
      });
    }, 12000);
    return () => clearTimeout(timer);
  }, [profileState]);

  const TABS: Array<{ id: StudentTab; label: string }> = [
    { id: "ledger", label: "Ledger" },
    { id: "gpa", label: "GPA /100" },
    { id: "whatif", label: "What-If" },
    { id: "rechecks", label: "Rechecks" },
  ];

  // Bounded: only while the first request is genuinely in flight.
  if (profileState === "loading") {
    return (
      <div className="space-y-4">
        <div className="editorial-card animate-pulse p-5">
          <div className="h-3 w-40 rounded bg-line" />
          <div className="mt-3 h-6 w-64 rounded bg-line" />
          <div className="mt-3 h-3 w-52 rounded bg-line" />
        </div>
        <div className="editorial-card p-5 text-xs text-ink-muted">Loading your ledger…</div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-20 md:pb-8">
      {/* Desktop Underline Tabs */}
      <div
        role="tablist"
        aria-label="Student workspace sections"
        className="no-print hidden gap-1 border-b border-line md:flex"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            onClick={() => setActiveTab(t.id)}
            className="marq-tab"
          >
            {t.label}
          </button>
        ))}
      </div>

      {offlineBanner && (
        <div
          aria-live="polite"
          role="status"
          className="no-print flex items-center gap-2 rounded-xl border border-gold/40 bg-gold/10 px-4 py-3 text-xs text-ink"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-gold" />
          <span>{offlineBanner}</span>
        </div>
      )}

      {activeTab === "gpa" && <GpaCalculator />}

      {activeTab === "ledger" && (
        <div className="space-y-4">
          {(profileState === "missing" || profileState === "error") && (
            <div className="editorial-card border-crimson/30 p-4 text-xs">
              <p className="font-semibold text-crimson">
                {profileState === "missing"
                  ? "Your account is not linked to a student record yet"
                  : "Could not load your ledger"}
              </p>
              <p className="mt-1 text-ink-muted">
                {profileState === "missing"
                  ? "Marks appear here once the exam cell imports your PRN or your email into the roster. Ask them to add you, then sign in again."
                  : profileError ?? "Something went wrong while loading your marks."}
              </p>
              {profileState === "missing" ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={claimPrn}
                    onChange={(e) => {
                      setClaimPrn(e.target.value);
                      setClaimError(null);
                    }}
                    placeholder="Your PRN, e.g. 250200300"
                    className="w-52 rounded-md border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink"
                  />
                  <button
                    type="button"
                    onClick={claimRecord}
                    disabled={claimSaving}
                    className="rounded-md bg-ink px-2.5 py-1.5 font-semibold text-paper disabled:opacity-60"
                  >
                    {claimSaving ? "Linking…" : "Link my record"}
                  </button>
                  {claimError && <span className="text-crimson">{claimError}</span>}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setProfileState("loading");
                    setProfileError(null);
                    setReloadKey((k) => k + 1);
                  }}
                  className="mt-2 rounded-md border border-line px-2.5 py-1 font-semibold text-ink hover:bg-cream"
                >
                  Try again
                </button>
              )}
            </div>
          )}
          <ResultsPanel demoMode={demoMode} />
          <div className="marq-masthead rounded-xl p-5 text-white sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] text-white/65">
                  3-Stage Identity · Batch 2029
                </p>
                <h2 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-white sm:text-[28px]">
                  {studentProfile?.fullName ?? "Your account"}
                </h2>
                <div className="mt-3 flex flex-wrap gap-2 font-mono text-xs">
                  <span className="rounded-md bg-academic px-2.5 py-1 font-semibold text-white shadow-sm dark:text-navy-deep">
                    PRN {studentProfile?.prn ?? "not on file"}
                  </span>
                  <span className="rounded-md border border-white/15 bg-white/10 px-2.5 py-1 text-slate-100">
                    {studentProfile
                      ? `${studentProfile.theorySection} · ${studentProfile.labSection} · ${studentProfile.etaGroup}`
                      : "Sections appear once your record is linked"}
                  </span>
                </div>
              </div>
              <div className="no-print flex flex-wrap gap-2">
                <button
                  onClick={handleEnablePush}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition hover:bg-white/20"
                >
                  <Bell className="h-3.5 w-3.5 text-amber-300" />
                  {pushState === "enabled" ? "Push: ON" : "Push Alerts"}
                </button>
                <button
                  onClick={handleSignTranscript}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition hover:bg-white/20"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" /> Verify Link
                </button>
                <button
                  onClick={() => window.print()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-navy-deep transition hover:bg-white/90"
                >
                  <Printer className="h-3.5 w-3.5" /> Print PDF
                </button>
              </div>
            </div>
          </div>

          {verifyUrl && (
            <div className="editorial-card border-sage/40 bg-sage/5 p-4 text-xs">
              <p className="font-semibold text-ink">Signed HMAC-SHA256 Verification Link</p>
              <a href={verifyUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block break-all font-mono text-academic underline">
                {verifyUrl}
              </a>
            </div>
          )}

          {/* KPI Grid */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
            <div className="editorial-card p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">Published</p>
              <p className="mt-1.5 font-serif text-3xl font-bold tabular-nums">{marks.length}</p>
            </div>
            <div className="editorial-card p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">Weighted Avg</p>
              <p className="mt-1.5 font-serif text-3xl font-bold tabular-nums text-sage">{avgPct}%</p>
            </div>
            <div className="editorial-card p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">CGPA</p>
              <p className="mt-1.5 font-serif text-3xl font-bold tabular-nums">{cgpa === null ? "—" : cgpa}</p>
            </div>
            <div className="editorial-card p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">Rechecks</p>
              <p className="mt-1.5 font-serif text-3xl font-bold tabular-nums">{rechecks.length}</p>
            </div>
          </div>

          {/* Mobile-First Stacked Published Marks Cards */}
          <div id="published-marks" className="editorial-card scroll-mt-20 p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold tracking-tight">Published Marks</h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-sage/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-sage">
                <CheckCircle2 className="h-3 w-3" /> Synced
              </span>
            </div>
            <div className="mt-3 space-y-2.5">
              {courses.length > 0 && (
                <div className="mb-4 grid gap-2 sm:grid-cols-2">
                  {courses.map((c) => (
                    <div key={c.offeringId} className="rounded-xl border border-line bg-paper p-3.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-mono text-[11px] font-bold text-crimson">{c.courseCode}</span>
                        <span className="font-mono text-lg font-bold text-ink">
                          {c.pct == null ? "—" : `${c.pct}%`}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-ink-muted">{c.courseTitle}</p>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-cream">
                        <div
                          className="h-full rounded-full bg-academic"
                          style={{ width: `${Math.min(100, c.assessedWeightPct)}%` }}
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-ink-muted">
                        {c.isComplete
                          ? `Complete · grade ${c.grade ?? "—"}`
                          : `${c.assessedWeightPct}% of the course assessed so far`}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <p className="sr-only" role="status" aria-live="polite">
                {marks.length} {marks.length === 1 ? "mark" : "marks"} shown.
              </p>

              {marks.map((m) => {
                const stats = demoMode
                  ? computeAnonymousClassStats(DEMO_CLASS_DISTRIBUTIONS[m.assessmentId] || [], m.score)
                  : classStats[m.assessmentId] ?? null;
                return (
                  <div
                    key={m.markId}
                    tabIndex={0}
                    role="group"
                    aria-label={[
                      m.courseCode,
                      m.assessmentTitle,
                      m.attendanceStatus === "absent"
                        ? "absent"
                        : m.score === null
                          ? "not marked"
                          : `${m.score} out of ${m.maxMarks}`,
                      m.groupName ? `${m.groupName}, worth ${m.groupWeightPct ?? 0} percent` : null,
                      m.counted === false
                        ? m.attendanceStatus === "exempt"
                          ? "exempt, not counted"
                          : "not counted"
                        : null,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    className="rounded-xl border border-line bg-paper p-3.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-academic"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="font-mono text-[11px] font-bold text-crimson">
                          {m.courseCode} · {m.sectionLabel}
                        </span>
                        <p className="mt-0.5 text-sm font-semibold text-ink">{m.assessmentTitle}</p>
                        <p className="text-xs text-ink-muted">{m.courseTitle}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                          {m.groupName && (
                            <span className="rounded bg-cream px-1.5 py-0.5 font-medium text-ink-muted">
                              {m.groupName}
                              {m.groupBestOf && m.groupBestOf < 3 ? ` · best ${m.groupBestOf}` : ""}
                            </span>
                          )}
                          {m.groupWeightPct != null && (
                            <span className="rounded bg-gold/20 px-1.5 py-0.5 font-semibold text-ink">
                              worth {m.groupWeightPct}% of the course
                            </span>
                          )}
                          {m.pct != null && (
                            <span className="rounded bg-cream px-1.5 py-0.5 text-ink-muted">{m.pct}%</span>
                          )}
                          {m.counted === false && (
                            <span className="rounded bg-crimson/10 px-1.5 py-0.5 font-semibold text-crimson">
                              {m.attendanceStatus === "exempt"
                                ? "not counted — exempted, so it is not part of your grade"
                                : "not counted — a higher mark in this group replaced it"}
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="shrink-0 text-right font-mono">
                        {m.attendanceStatus === "absent" ? (
                          <span className="rounded-full bg-crimson/10 px-2.5 py-1 text-xs font-bold text-crimson">
                            ABSENT
                          </span>
                        ) : (
                          <span className="text-lg font-bold text-ink">
                            {m.score}
                            <span className="text-xs font-normal text-ink-muted">/{m.maxMarks}</span>
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2.5 text-xs text-ink-muted">
                      <span className="font-mono text-[11px]">
                        {stats ? `Class Med ${stats.median} · Hi ${stats.highest}${stats.studentPercentile ? ` · ${stats.studentPercentile}th pct` : ""}` : m.remarks || "Published"}
                      </span>
                      <button
                        onClick={() => { setSelectedMark(m); setRecheckStatus(null); }}
                        className="no-print inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:bg-cream"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" /> Recheck
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {demoMode && (
            <div className="editorial-card p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-serif text-lg font-semibold">Uploaded Attendance Snapshot</h3>
                <span className="rounded-full bg-cream px-2.5 py-0.5 font-mono text-[11px] text-ink-muted">As-Is from File</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5 font-mono text-xs sm:grid-cols-4">
                <div className="rounded-xl border border-line bg-paper p-3"><p className="text-[10px] uppercase text-ink-muted">Held</p><p className="mt-1 text-base font-bold">28</p></div>
                <div className="rounded-xl border border-line bg-paper p-3"><p className="text-[10px] uppercase text-ink-muted">Attended</p><p className="mt-1 text-base font-bold">25</p></div>
                <div className="rounded-xl border border-line bg-paper p-3"><p className="text-[10px] uppercase text-ink-muted">Attendance %</p><p className="mt-1 text-base font-bold text-sage">89.3%</p></div>
                <div className="rounded-xl border border-line bg-paper p-3"><p className="text-[10px] uppercase text-ink-muted">Remarks</p><p className="mt-1 text-xs font-semibold">On-Duty (1)</p></div>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === "whatif" && (
        <div className="space-y-4">
          <div className="editorial-card p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.15em] text-crimson">Interactive Projection</p>
                <h2 className="font-serif text-2xl font-semibold">What-If SGPA Simulator</h2>
              </div>
              <span className="rounded-full bg-ink px-3.5 py-1.5 font-mono text-sm font-bold text-paper">
                SGPA {projectedSgpa}
              </span>
            </div>
            <div className="mt-4 space-y-3">
              {simulations.map((sim) => (
                <div key={sim.courseCode} className="rounded-xl border border-line bg-paper p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-crimson">{sim.courseCode}</span>
                    <span className="rounded-full bg-ink px-2.5 py-0.5 font-mono text-xs font-semibold text-paper">
                      {sim.grade.letter} · {sim.projectedTotalPct}%
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-ink-muted">
                    Expected on remaining {sim.remainingWeightPct}%: <strong className="font-mono text-ink">{simScores[sim.courseCode] ?? 80}%</strong>
                  </p>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={simScores[sim.courseCode] ?? 80}
                    onChange={(e) => setSimScores((p) => ({ ...p, [sim.courseCode]: Number(e.target.value) }))}
                    className="mt-1.5 w-full accent-ink"
                  />
                  <div className="mt-2 flex flex-wrap gap-2 font-mono text-[11px] text-ink-muted">
                    {(["O", "A+", "A"] as const).map((t) => (
                      <span key={t} className="rounded border border-line bg-surface px-2 py-0.5">
                        For {t}: <strong>{sim.neededForTarget[t] === null ? "Unreachable" : `${sim.neededForTarget[t]}%`}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

        </div>
      )}

      {activeTab === "rechecks" && (
        <div className="editorial-card p-4 sm:p-5">
          <h2 className="font-serif text-2xl font-semibold">Your Recheck Tickets</h2>
          {recheckStatus && (
            <p role="status" aria-live="polite" className="mt-2 text-xs font-semibold text-sage">
              {recheckStatus}
            </p>
          )}
          <div className="mt-3 space-y-2.5">
            {rechecks.map((rc) => (
              <div key={rc.id} className="rounded-xl border border-line bg-paper p-3.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold">{rc.courseCode} · {rc.assessmentTitle}</span>
                  <span className="rounded-full bg-gold/15 px-2.5 py-0.5 font-mono text-[11px] uppercase">{rc.status.replace("_", " ")}</span>
                </div>
                <p className="mt-1.5 text-xs text-ink-muted">{rc.reason}</p>
                {rc.facultyResponse && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-sage">
                    <AlertCircle className="h-3.5 w-3.5" /> Faculty: {rc.facultyResponse}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bottom Sheet Recheck Modal */}
      {selectedMark && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-3 md:items-center">
          <div className="w-full max-w-md rounded-2xl bg-surface p-5 shadow-2xl">
            <h4 className="font-serif text-xl font-semibold">Recheck — {selectedMark.courseCode}</h4>
            <p className="mt-1 text-xs text-ink-muted">{selectedMark.assessmentTitle}</p>
            <form onSubmit={submitRecheck} className="mt-3 space-y-3">
              <textarea
                required
                minLength={10}
                maxLength={1000}
                rows={3}
                value={recheckReason}
                onChange={(e) => setRecheckReason(e.target.value)}
                placeholder="Explain the question number or totaling discrepancy..."
                className="w-full rounded-xl border border-line bg-paper p-3 text-base md:text-sm focus:border-ink focus:outline-none"
              />
              <div className="flex gap-2">
                <button type="submit" className="flex-1 rounded-xl bg-ink py-2.5 text-xs font-semibold text-paper">
                  Submit Ticket
                </button>
                <button type="button" onClick={() => setSelectedMark(null)} className="rounded-xl border border-line px-4 py-2.5 text-xs font-semibold">
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mobile Native Bottom Navigation Bar */}
      <nav
        aria-label="Mobile workspace navigation"
        className="no-print fixed bottom-0 left-0 right-0 z-40 flex h-16 items-stretch justify-around border-t border-line bg-surface/95 backdrop-blur-md md:hidden"
      >
        {TABS.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              aria-current={active ? "page" : undefined}
              className={`relative flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold transition ${
                active ? "text-academic" : "text-ink-muted hover:text-ink"
              }`}
            >
              {active && <span className="absolute inset-x-4 top-0 h-[2.5px] rounded-b bg-academic" />}
              {t.id === "ledger" && <FileText className="h-4 w-4" />}
              {t.id === "gpa" && <Calculator className="h-4 w-4" />}
              {t.id === "whatif" && <ShieldCheck className="h-4 w-4" />}
              {t.id === "rechecks" && <MessageSquarePlus className="h-4 w-4" />}
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
