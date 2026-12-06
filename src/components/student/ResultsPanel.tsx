"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BookOpen, CalendarCheck, Download, GraduationCap, Target } from "lucide-react";

interface CourseTarget {
  letter: string;
  neededPct: number | null;
}

interface CourseResultRow {
  offeringId: string;
  courseCode: string;
  courseTitle: string;
  credits: number;
  pct: number | null;
  completedPct: number | null;
  grade: string | null;
  remainingWeight: number;
  isComplete: boolean;
  targets: CourseTarget[];
}

interface SemesterRow {
  semester: string;
  sgpa: number | null;
  provisionalSgpa: number | null;
  creditsEarned: number;
  creditsInProgress: number;
  courses: CourseResultRow[];
}

interface Bucket {
  key: string;
  label: string;
  earned: number;
  inProgress: number;
  required: number;
  pct: number;
}

interface Summary {
  semesters: SemesterRow[];
  cgpa: number | null;
  degreeAudit: {
    cgpa: number | null;
    totalCreditsEarned: number;
    totalCreditsInProgress: number;
    targetCredits: number;
    buckets: Bucket[];
  };
  hasData: boolean;
}

interface AttendanceCourse {
  offeringId: string;
  courseCode: string;
  courseTitle: string;
  classesHeld: number | null;
  classesAttended: number | null;
  pct: number | null;
  threshold: number;
  isShort: boolean;
  /** Null when the sheet carried only a percentage and no class counts. */
  classesNeeded: number | null;
  classesCanMiss: number | null;
}

interface AttendancePayload {
  courses: AttendanceCourse[];
  summary: {
    totalHeld: number;
    totalAttended: number;
    overallPct: number | null;
    coursesBelowThreshold: number;
    threshold: number;
  };
}

const fmt = (n: number | null, digits = 2) => (n === null || !Number.isFinite(n) ? "—" : n.toFixed(digits));

/**
 * The results half of the student portal: real SGPA/CGPA, the degree audit,
 * attendance with the shortage maths, grade targets and the PDF downloads.
 */
export function ResultsPanel({ demoMode }: { demoMode: boolean }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [attendance, setAttendance] = useState<AttendancePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (demoMode) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [summaryRes, attendanceRes] = await Promise.all([
        fetch("/api/student/summary", { cache: "no-store" }),
        fetch("/api/student/attendance", { cache: "no-store" }),
      ]);
      if (summaryRes.ok) setSummary((await summaryRes.json()) as Summary);
      else if (summaryRes.status === 404) setError("No student profile is linked to this account yet.");
      if (attendanceRes.ok) setAttendance((await attendanceRes.json()) as AttendancePayload);
    } catch {
      setError("Could not load your results.");
    } finally {
      setLoading(false);
    }
  }, [demoMode]);

  useEffect(() => {
    void load();
  }, [load]);

  if (demoMode) return null;

  if (loading) {
    return (
      <div className="editorial-card p-5 text-sm text-ink-muted">Loading your academic record…</div>
    );
  }

  if (error) {
    return <div className="editorial-card p-5 text-sm text-ink-muted">{error}</div>;
  }

  const hasResults = Boolean(summary?.hasData);
  const audit = summary?.degreeAudit;

  return (
    <div className="space-y-4">
      {/* Transcript downloads */}
      <div className="editorial-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.15em] text-crimson">Signed documents</p>
            <h3 className="mt-0.5 font-serif text-lg font-semibold">Transcript &amp; Grade Cards</h3>
            <p className="mt-1 text-xs text-ink-muted">
              Every PDF carries a signed verification link that can be checked at /verify.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href="/api/student/transcript/pdf"
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-2 text-xs font-semibold text-paper hover:opacity-90"
            >
              <Download className="h-3.5 w-3.5" /> Consolidated transcript
            </a>
            {(summary?.semesters ?? []).slice(0, 1).map((s) => (
              <a
                key={s.semester}
                href={`/api/student/transcript/pdf?semester=${encodeURIComponent(s.semester)}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-2 text-xs font-semibold text-ink hover:bg-paper"
              >
                <Download className="h-3.5 w-3.5" /> {s.semester} grade card
              </a>
            ))}
          </div>
        </div>
      </div>

      {!hasResults && (
        <div className="editorial-card p-5 text-sm text-ink-muted">
          No published results yet. Your SGPA, CGPA and degree audit appear here as soon as a faculty member publishes marks.
        </div>
      )}

      {hasResults && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Semesters */}
          <div className="editorial-card p-4 sm:p-5">
            <div className="flex items-center gap-2">
              <GraduationCap className="h-4 w-4 text-crimson" />
              <h3 className="font-serif text-lg font-semibold">Semester results</h3>
            </div>
            <div className="mt-3 space-y-3">
              {(summary?.semesters ?? []).map((sem) => (
                <div key={sem.semester} className="rounded-xl border border-line bg-paper p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">{sem.semester}</span>
                    <span className="font-mono text-xs text-ink-muted">
                      SGPA {fmt(sem.sgpa)} · {fmt(sem.creditsEarned, 1)} cr
                    </span>
                  </div>
                  <div className="mt-2 space-y-1">
                    {sem.courses.map((course) => (
                      <div key={course.offeringId} className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate">
                          <span className="font-mono font-semibold text-crimson">{course.courseCode}</span>{" "}
                          <span className="text-ink-muted">{course.courseTitle}</span>
                        </span>
                        <span className="shrink-0 font-mono">
                          {course.isComplete ? (
                            <span className="font-semibold">{course.grade}</span>
                          ) : (
                            <span className="text-ink-muted">IP</span>
                          )}{" "}
                          <span className="text-ink-muted">{fmt(course.pct, 1)}%</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Degree audit */}
          <div className="editorial-card p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-crimson" />
                <h3 className="font-serif text-lg font-semibold">Degree audit</h3>
              </div>
              <span className="font-mono text-sm font-semibold">
                CGPA {fmt(audit?.cgpa ?? null)}
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              {fmt(audit?.totalCreditsEarned ?? 0, 1)} of {audit?.targetCredits ?? 120} credits earned
              {audit && audit.totalCreditsInProgress > 0 ? ` · ${fmt(audit.totalCreditsInProgress, 1)} in progress` : ""}
            </p>
            <div className="mt-3 space-y-2.5">
              {(audit?.buckets ?? []).map((bucket) => (
                <div key={bucket.key}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-muted">{bucket.label}</span>
                    <span className="font-mono">
                      {fmt(bucket.earned, 1)}/{bucket.required}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line">
                    <div className="h-full rounded-full bg-academic" style={{ width: `${bucket.pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Grade targets */}
          <div className="editorial-card p-4 sm:p-5 lg:col-span-2">
            <div className="flex items-center gap-2">
              <Target className="h-4 w-4 text-crimson" />
              <h3 className="font-serif text-lg font-semibold">What you need for each grade</h3>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              Average required on the work that has not been graded yet.
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-ink-muted">
                    <th className="py-1.5 pr-3 font-semibold">Course</th>
                    <th className="py-1.5 pr-3 font-semibold">Remaining</th>
                    {["O", "A+", "A", "B+", "B"].map((g) => (
                      <th key={g} className="py-1.5 pr-3 text-right font-semibold">{g}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(summary?.semesters ?? [])
                    .flatMap((s) => s.courses)
                    .filter((c) => !c.isComplete)
                    .map((course) => (
                      <tr key={course.offeringId}>
                        <td className="py-2 pr-3 font-mono font-semibold text-crimson">{course.courseCode}</td>
                        <td className="py-2 pr-3 text-ink-muted">{fmt(course.remainingWeight, 0)} pts</td>
                        {["O", "A+", "A", "B+", "B"].map((g) => {
                          const target = course.targets.find((t) => t.letter === g);
                          return (
                            <td key={g} className="py-2 pr-3 text-right font-mono">
                              {target?.neededPct === null || target?.neededPct === undefined
                                ? "—"
                                : `${target.neededPct.toFixed(0)}%`}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Attendance */}
      <div className="editorial-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarCheck className="h-4 w-4 text-crimson" />
            <h3 className="font-serif text-lg font-semibold">Attendance</h3>
          </div>
          {attendance?.summary.overallPct !== null && attendance ? (
            <span className="font-mono text-xs text-ink-muted">
              Overall {fmt(attendance.summary.overallPct, 1)}% ·{" "}
              {attendance.summary.totalAttended}/{attendance.summary.totalHeld} classes
            </span>
          ) : null}
        </div>

        {(attendance?.courses.length ?? 0) === 0 ? (
          <p className="mt-2 text-xs text-ink-muted">
            No attendance uploaded yet. It appears here once your faculty uploads the attendance sheet.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {attendance?.courses.map((course) => (
              <div key={course.offeringId} className="rounded-xl border border-line bg-paper p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs">
                    <span className="font-mono font-semibold text-crimson">{course.courseCode}</span>{" "}
                    <span className="text-ink-muted">{course.courseTitle}</span>
                  </span>
                  <span className={`font-mono text-xs font-semibold ${course.isShort ? "text-crimson" : "text-sage"}`}>
                    {fmt(course.pct, 1)}%
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-ink-muted">
                  {course.classesHeld != null
                    ? `${course.classesAttended ?? 0}/${course.classesHeld} classes`
                    : "class counts not reported"}{" "}
                  · threshold {course.threshold}%
                </p>
                {course.isShort ? (
                  <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-crimson">
                    <AlertTriangle className="h-3 w-3" />
                    {course.classesNeeded === null
                      ? "Below the threshold — the uploaded sheet has no class counts, so ask your faculty how many classes you need to recover."
                      : `Short by ${course.classesNeeded} class${course.classesNeeded === 1 ? "" : "es"} — attend the next ${course.classesNeeded} without a break to recover.`}
                  </p>
                ) : (
                  <p className="mt-1 text-[11px] text-sage">
                    {course.classesCanMiss === null
                      ? "Above the threshold — the uploaded sheet has no class counts, so how many you can still miss is not known."
                      : `Safe — you can miss ${course.classesCanMiss} more class${course.classesCanMiss === 1 ? "" : "es"}.`}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
