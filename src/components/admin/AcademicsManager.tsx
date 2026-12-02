"use client";

import { useCallback, useEffect, useState } from "react";
import { BookPlus, Building2, Plus, Trash2, Upload, UserPlus, Users } from "lucide-react";

interface Course {
  id: string;
  code: string;
  title: string;
  school_code: string;
  credits: number;
  course_type: string;
  offeringCount?: number;
}

interface Offering {
  id: string;
  semester: string;
  sectionLabel: string;
  sectionKind: string;
  course: { id: string; code: string; title: string; school_code: string; credits: number };
  faculty: { id: string; email: string; full_name: string } | null;
  studentCount: number;
  publishedAssessments: number;
}

const SCHOOLS = ["SCDS", "SoAI", "SAS", "SoB", "SoT", "Law", "Media", "SAHS"];
const COURSE_TYPES = ["core", "lab", "elective_eta", "open_elective"];

/**
 * Week 1-2: the admin screen that was missing entirely — create a course,
 * open an offering, attach faculty, and import a class roster.
 */
export function AcademicsManager({ demoMode }: { demoMode: boolean }) {
  const [courses, setCourses] = useState<Course[]>([]);
  const [offerings, setOfferings] = useState<Offering[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const [courseForm, setCourseForm] = useState({ code: "", title: "", schoolCode: "SCDS", credits: 4, courseType: "core" });
  const [offeringForm, setOfferingForm] = useState({
    courseId: "",
    semester: "Fall 2026",
    sectionLabel: "Theory Sec 1",
    sectionKind: "theory",
    facultyEmail: "",
  });
  const [rosterTarget, setRosterTarget] = useState<string | null>(null);
  const [rosterFile, setRosterFile] = useState<File | null>(null);
  const [rosterPreview, setRosterPreview] = useState<Record<string, unknown> | null>(null);
  const [coTeacher, setCoTeacher] = useState({ offeringId: "", email: "" });

  const load = useCallback(async () => {
    if (demoMode) return;
    const [c, o] = await Promise.all([
      fetch("/api/admin/courses", { cache: "no-store" }),
      fetch("/api/admin/offerings", { cache: "no-store" }),
    ]);
    if (c.ok) setCourses(((await c.json()) as { courses: Course[] }).courses);
    if (o.ok) setOfferings(((await o.json()) as { offerings: Offering[] }).offerings);
  }, [demoMode]);

  useEffect(() => {
    void load();
  }, [load]);

  if (demoMode) return null;

  async function createCourse() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: courseForm.code,
          title: courseForm.title,
          schoolCode: courseForm.schoolCode,
          credits: Number(courseForm.credits),
          courseType: courseForm.courseType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create course.");
      setMessage({ tone: "ok", text: `Course ${courseForm.code.toUpperCase()} created.` });
      setCourseForm({ ...courseForm, code: "", title: "" });
      await load();
    } catch (err) {
      setMessage({ tone: "err", text: err instanceof Error ? err.message : "Failed." });
    } finally {
      setBusy(false);
    }
  }

  async function createOffering() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/offerings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId: offeringForm.courseId,
          semester: offeringForm.semester,
          sectionLabel: offeringForm.sectionLabel,
          sectionKind: offeringForm.sectionKind,
          facultyEmail: offeringForm.facultyEmail || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create offering.");
      setMessage({ tone: "ok", text: "Offering created." });
      await load();
    } catch (err) {
      setMessage({ tone: "err", text: err instanceof Error ? err.message : "Failed." });
    } finally {
      setBusy(false);
    }
  }

  async function previewRoster(offeringId: string) {
    if (!rosterFile) {
      setMessage({ tone: "err", text: "Choose a roster file first." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("file", rosterFile);
      form.set("commit", "false");
      const res = await fetch(`/api/admin/offerings/${offeringId}/roster`, { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read the roster.");
      setRosterPreview(data as Record<string, unknown>);
      setMessage({ tone: "ok", text: "Preview ready. Nothing has been saved yet." });
    } catch (err) {
      setMessage({ tone: "err", text: err instanceof Error ? err.message : "Failed." });
    } finally {
      setBusy(false);
    }
  }

  async function commitRoster(offeringId: string) {
    if (!rosterFile) return;
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("file", rosterFile);
      form.set("commit", "true");
      const res = await fetch(`/api/admin/offerings/${offeringId}/roster`, { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not import the roster.");
      const counts = data.counts as { created: number; enrolled: number; errors: number };
      setMessage({
        tone: counts.errors > 0 ? "err" : "ok",
        text: `Imported: ${counts.created} new students, ${counts.enrolled} enrolments${counts.errors ? `, ${counts.errors} row errors` : ""}.`,
      });
      setRosterPreview(null);
      setRosterTarget(null);
      await load();
    } catch (err) {
      setMessage({ tone: "err", text: err instanceof Error ? err.message : "Failed." });
    } finally {
      setBusy(false);
    }
  }

  async function addCoTeacher() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/offerings/${coTeacher.offeringId}/faculty`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: coTeacher.email }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not add the instructor.");
      setMessage({ tone: "ok", text: `${coTeacher.email} added to the offering.` });
      setCoTeacher({ offeringId: "", email: "" });
    } catch (err) {
      setMessage({ tone: "err", text: err instanceof Error ? err.message : "Failed." });
    } finally {
      setBusy(false);
    }
  }

  async function deleteOffering(id: string) {
    if (!window.confirm("Delete this offering? All its assessments and marks are deleted with it.")) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/offerings/${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not delete.");
      setMessage({ tone: "ok", text: "Offering deleted." });
      await load();
    } catch (err) {
      setMessage({ tone: "err", text: err instanceof Error ? err.message : "Failed." });
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    "w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-academic";

  return (
    <div className="space-y-4">
      {message && (
        <div
          className={`rounded-md border px-3 py-2 text-xs ${
            message.tone === "ok" ? "border-sage/40 bg-sage/10 text-sage" : "border-crimson/40 bg-crimson/10 text-crimson"
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Create course */}
        <div className="editorial-card p-5">
          <div className="flex items-center gap-2">
            <BookPlus className="h-4 w-4 text-crimson" />
            <h2 className="font-serif text-lg font-semibold">Courses</h2>
          </div>
          <p className="mt-1 text-xs text-ink-muted">Add a course once; open as many sections per semester as you need.</p>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <input className={inputCls} placeholder="Code (CS204)" value={courseForm.code} onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value })} />
            <input className={inputCls} placeholder="Title" value={courseForm.title} onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })} />
            <select className={inputCls} value={courseForm.schoolCode} onChange={(e) => setCourseForm({ ...courseForm, schoolCode: e.target.value })}>
              {SCHOOLS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className={inputCls} value={courseForm.courseType} onChange={(e) => setCourseForm({ ...courseForm, courseType: e.target.value })}>
              {COURSE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <input className={inputCls} type="number" step="0.5" min="0.5" max="20" value={courseForm.credits} onChange={(e) => setCourseForm({ ...courseForm, credits: Number(e.target.value) })} />
            <button onClick={createCourse} disabled={busy} className="rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-paper disabled:opacity-50">
              <Plus className="mr-1 inline h-3 w-3" /> Add course
            </button>
          </div>

          <div className="mt-3 max-h-52 divide-y divide-line overflow-y-auto">
            {courses.length === 0 && <p className="py-3 text-xs text-ink-muted">No courses yet.</p>}
            {courses.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                <span>
                  <span className="font-mono font-semibold text-crimson">{c.code}</span>{" "}
                  <span className="text-ink">{c.title}</span>
                </span>
                <span className="shrink-0 font-mono text-ink-muted">
                  {c.school_code} · {c.credits} cr · {c.offeringCount ?? 0} sections
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Create offering */}
        <div className="editorial-card p-5">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-crimson" />
            <h2 className="font-serif text-lg font-semibold">Offerings</h2>
          </div>
          <p className="mt-1 text-xs text-ink-muted">
            An offering is one section of a course in one semester, owned by one faculty member.
          </p>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <select className={inputCls} value={offeringForm.courseId} onChange={(e) => setOfferingForm({ ...offeringForm, courseId: e.target.value })}>
              <option value="">Select course…</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.title}</option>)}
            </select>
            <input className={inputCls} placeholder="Semester (Fall 2026)" value={offeringForm.semester} onChange={(e) => setOfferingForm({ ...offeringForm, semester: e.target.value })} />
            <input className={inputCls} placeholder="Section (Theory Sec 2)" value={offeringForm.sectionLabel} onChange={(e) => setOfferingForm({ ...offeringForm, sectionLabel: e.target.value })} />
            <select className={inputCls} value={offeringForm.sectionKind} onChange={(e) => setOfferingForm({ ...offeringForm, sectionKind: e.target.value })}>
              <option value="theory">theory</option>
              <option value="lab">lab</option>
              <option value="elective">elective</option>
            </select>
            <input className={inputCls} placeholder="Faculty email" value={offeringForm.facultyEmail} onChange={(e) => setOfferingForm({ ...offeringForm, facultyEmail: e.target.value })} />
            <button onClick={createOffering} disabled={busy || !offeringForm.courseId} className="rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-paper disabled:opacity-50">
              <Plus className="mr-1 inline h-3 w-3" /> Open offering
            </button>
          </div>

          <div className="mt-3 space-y-2">
            <div className="flex items-center gap-2 text-xs">
              <UserPlus className="h-3.5 w-3.5 text-ink-muted" />
              <select className={`${inputCls} flex-1`} value={coTeacher.offeringId} onChange={(e) => setCoTeacher({ ...coTeacher, offeringId: e.target.value })}>
                <option value="">Co-teacher: pick offering…</option>
                {offerings.map((o) => <option key={o.id} value={o.id}>{o.course.code} {o.sectionLabel}</option>)}
              </select>
              <input className={`${inputCls} flex-1`} placeholder="email" value={coTeacher.email} onChange={(e) => setCoTeacher({ ...coTeacher, email: e.target.value })} />
              <button onClick={addCoTeacher} disabled={busy || !coTeacher.offeringId} className="rounded-md border border-line px-2 py-1.5 text-xs font-semibold disabled:opacity-50">
                Add
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Offering table */}
      <div className="editorial-card p-5">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-crimson" />
          <h2 className="font-serif text-lg font-semibold">All offerings</h2>
        </div>

        {offerings.length === 0 ? (
          <p className="mt-3 text-xs text-ink-muted">No offerings yet. Create one above, then import its roster.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-ink-muted">
                  <th className="py-1.5 pr-3">Course</th>
                  <th className="py-1.5 pr-3">Semester</th>
                  <th className="py-1.5 pr-3">Section</th>
                  <th className="py-1.5 pr-3">Faculty</th>
                  <th className="py-1.5 pr-3 text-right">Students</th>
                  <th className="py-1.5 pr-3 text-right">Published</th>
                  <th className="py-1.5 pr-3">Roster</th>
                  <th className="py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {offerings.map((o) => (
                  <tr key={o.id}>
                    <td className="py-2 pr-3">
                      <span className="font-mono font-semibold text-crimson">{o.course.code}</span>{" "}
                      <span className="text-ink-muted">{o.course.title}</span>
                    </td>
                    <td className="py-2 pr-3">{o.semester}</td>
                    <td className="py-2 pr-3">{o.sectionLabel}</td>
                    <td className="py-2 pr-3 text-ink-muted">{o.faculty?.email ?? "unassigned"}</td>
                    <td className="py-2 pr-3 text-right font-mono">{o.studentCount}</td>
                    <td className="py-2 pr-3 text-right font-mono">{o.publishedAssessments}</td>
                    <td className="py-2 pr-3">
                      {rosterTarget === o.id ? (
                        <div className="flex flex-col gap-1">
                          <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => setRosterFile(e.target.files?.[0] ?? null)} className="text-[10px]" />
                          <div className="flex gap-1">
                            <button onClick={() => previewRoster(o.id)} disabled={busy} className="rounded border border-line px-1.5 py-0.5 text-[10px] font-semibold">Preview</button>
                            <button onClick={() => commitRoster(o.id)} disabled={busy} className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-semibold text-paper">Import</button>
                            <button onClick={() => { setRosterTarget(null); setRosterPreview(null); }} className="px-1 text-[10px] text-ink-muted">cancel</button>
                          </div>
                        </div>
                      ) : (
                        <button onClick={() => setRosterTarget(o.id)} className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[10px] font-semibold">
                          <Upload className="h-2.5 w-2.5" /> Import
                        </button>
                      )}
                    </td>
                    <td className="py-2 text-right">
                      <button onClick={() => deleteOffering(o.id)} className="text-ink-muted hover:text-crimson" aria-label="Delete offering">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {rosterPreview && (
          <div className="mt-3 rounded-md border border-line bg-paper p-3 text-xs">
            <p className="font-semibold">Roster preview</p>
            <pre className="mt-1 max-h-40 overflow-auto text-[10px] text-ink-muted">
              {JSON.stringify(rosterPreview.counts ?? {}, null, 1)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
