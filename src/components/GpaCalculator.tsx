"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, RotateCcw, SlidersHorizontal, Trash2, X } from "lucide-react";

interface ScaleBand {
  code: string;
  minMarks: number;
  points: number;
  label: string;
}

type CourseMode = "graded" | "AU" | "AB" | "I" | "W";

interface CalcCourse {
  id: string;
  code: string;
  name: string;
  credits: number;
  marks: string;
  mode: CourseMode;
}

interface CalcSemester {
  id: string;
  name: string;
  courses: CalcCourse[];
}

const OFFICIAL_MARKS_SCALE: ScaleBand[] = [
  { code: "O",  minMarks: 90, points: 10, label: "Outstanding" },
  { code: "A+", minMarks: 80, points: 9,  label: "Excellent" },
  { code: "A",  minMarks: 70, points: 8,  label: "Very Good" },
  { code: "B+", minMarks: 60, points: 7,  label: "Good" },
  { code: "B",  minMarks: 50, points: 6,  label: "Above Average" },
  { code: "C",  minMarks: 45, points: 5,  label: "Average" },
  { code: "P",  minMarks: 40, points: 4,  label: "Pass (Min)" },
  { code: "F",  minMarks: 0,  points: 0,  label: "Fail" },
];

const STORAGE_KEY = "marq_saiu_marks_gpa_v32";

function makeBlankSemesters(): CalcSemester[] {
  return [
    {
      id: "sem-1",
      name: "Semester 1.0",
      courses: [1, 2, 3, 4, 5].map((n) => ({
        id: `gc-${n}`,
        code: "",
        name: "",
        credits: n === 5 ? 2 : 4,
        marks: "",
        mode: "graded",
      })),
    },
  ];
}

export function GpaCalculator() {
  const [scale, setScale] = useState<ScaleBand[]>(OFFICIAL_MARKS_SCALE);
  const [semesters, setSemesters] = useState<CalcSemester[]>(makeBlankSemesters);
  const [showScaleModal, setShowScaleModal] = useState(false);
  const [targetCgpa, setTargetCgpa] = useState("9.00");
  const [nextCredits, setNextCredits] = useState("20");
  const hydratedRef = useRef(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.semesters) && parsed.semesters.length > 0 && Array.isArray(parsed.scale) && parsed.scale.length > 0) {
          setSemesters(parsed.semesters);
          setScale(parsed.scale);
        }
      }
    } catch {
      // ignore storage errors
    } finally {
      hydratedRef.current = true;
    }
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ scale, semesters }));
    } catch {
      // ignore storage errors
    }
  }, [scale, semesters]);

  const marksToBand = (m: number): ScaleBand => {
    const clamped = Math.max(0, Math.min(100, m));
    const sorted = [...scale].sort((a, b) => b.minMarks - a.minMarks);
    for (const b of sorted) {
      if (clamped >= b.minMarks) return b;
    }
    return sorted[sorted.length - 1];
  };

  const evalCourse = (c: CalcCourse) => {
    const cr = Number(c.credits) || 0;
    if (c.mode === "AU" || c.mode === "W" || c.mode === "I") {
      return { letter: c.mode, pts: 0, wPts: 0, counted: false, tone: "bg-cream text-ink-muted" };
    }
    if (c.mode === "AB") {
      return { letter: "AB", pts: 0, wPts: 0, counted: cr > 0, tone: "bg-crimson/10 text-crimson" };
    }
    if (c.marks.trim() === "" || !Number.isFinite(Number(c.marks))) {
      return { letter: "—", pts: 0, wPts: 0, counted: false, tone: "bg-cream text-ink-muted" };
    }
    const band = marksToBand(Number(c.marks));
    const tone =
      band.points >= 8
        ? "bg-sage/15 text-sage"
        : band.points === 0
        ? "bg-crimson/10 text-crimson"
        : "bg-gold/15 text-ink";
    return { letter: band.code, pts: band.points, wPts: cr * band.points, counted: cr > 0, tone };
  };

  const totals = useMemo(() => {
    let totalCr = 0;
    let totalPts = 0;
    let mSum = 0;
    let mCr = 0;
    const sems = semesters.map((s) => {
      let cr = 0;
      let pts = 0;
      for (const c of s.courses) {
        const ev = evalCourse(c);
        if (ev.counted) {
          const cVal = Number(c.credits) || 0;
          cr += cVal;
          pts += ev.wPts;
          if (c.mode === "graded" && c.marks.trim() !== "") {
            mSum += cVal * Math.max(0, Math.min(100, Number(c.marks)));
            mCr += cVal;
          }
        }
      }
      totalCr += cr;
      totalPts += pts;
      return { id: s.id, cr, sgpa: cr > 0 ? pts / cr : 0 };
    });
    return {
      totalCr,
      totalPts,
      cgpa: totalCr > 0 ? totalPts / totalCr : 0,
      avgMarks: mCr > 0 ? mSum / mCr : null,
      sems,
    };
  }, [semesters, scale]);

  const updateCourse = (sIdx: number, cIdx: number, patch: Partial<CalcCourse>) => {
    setSemesters((prev) =>
      prev.map((s, si) =>
        si !== sIdx
          ? s
          : { ...s, courses: s.courses.map((c, ci) => (ci !== cIdx ? c : { ...c, ...patch })) }
      )
    );
  };

  const addCourse = (sIdx: number) => {
    setSemesters((prev) =>
      prev.map((s, si) =>
        si !== sIdx
          ? s
          : {
              ...s,
              courses: [
                ...s.courses,
                { id: `gc-${Date.now()}`, code: "", name: "", credits: 4, marks: "", mode: "graded" },
              ],
            }
      )
    );
  };

  const deleteCourse = (sIdx: number, cIdx: number) => {
    setSemesters((prev) =>
      prev.map((s, si) => (si !== sIdx ? s : { ...s, courses: s.courses.filter((_, ci) => ci !== cIdx) }))
    );
  };

  const addSemester = () => {
    setSemesters((prev) => [
      ...prev,
      {
        id: `sem-${Date.now()}`,
        name: `Semester ${prev.length + 1}.0`,
        courses: [
          { id: `gc-${Date.now()}-1`, code: "", name: "", credits: 4, marks: "", mode: "graded" },
          { id: `gc-${Date.now()}-2`, code: "", name: "", credits: 4, marks: "", mode: "graded" },
        ],
      },
    ]);
  };

  const targetNum = Number(targetCgpa) || 0;
  const nextCrNum = Number(nextCredits) || 0;
  const requiredSgpa =
    totals.totalCr > 0 && nextCrNum > 0
      ? (targetNum * (totals.totalCr + nextCrNum) - totals.totalPts) / nextCrNum
      : null;

  return (
    <div className="space-y-4">
      <div className="editorial-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.15em] text-crimson">
              Blank 100-Marks Calculator
            </p>
            <h2 className="mt-0.5 font-serif text-2xl font-semibold text-ink">Marks-to-GPA Engine</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setShowScaleModal(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-line bg-paper px-3 text-xs font-semibold text-ink hover:bg-cream"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" /> Scale
            </button>
            <button
              onClick={addSemester}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-ink px-3 text-xs font-semibold text-paper hover:bg-ink/90"
            >
              <Plus className="h-3.5 w-3.5" /> Semester
            </button>
            <button
              onClick={() => setSemesters(makeBlankSemesters())}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-crimson/30 bg-surface px-3 text-xs font-semibold text-crimson hover:bg-crimson/5"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Blank
            </button>
          </div>
        </div>
      </div>

      {/* Live KPI Cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3.5">
        <div className="editorial-card p-3.5">
          <p className="text-[10.5px] uppercase tracking-wider text-ink-muted">CGPA</p>
          <p className="mt-1 font-serif text-3xl font-bold tabular-nums">{totals.cgpa.toFixed(2)}</p>
          <p className="mt-0.5 text-[11px] text-ink-muted">Σ(C×G) / ΣC</p>
        </div>
        <div className="editorial-card p-3.5">
          <p className="text-[10.5px] uppercase tracking-wider text-ink-muted">Percent Equiv</p>
          <p className="mt-1 font-serif text-3xl font-bold tabular-nums text-sage">
            {(totals.cgpa * 10).toFixed(1)}%
          </p>
          <p className="mt-0.5 text-[11px] text-ink-muted">Official CGPA × 10</p>
        </div>
        <div className="editorial-card p-3.5">
          <p className="text-[10.5px] uppercase tracking-wider text-ink-muted">Avg Marks</p>
          <p className="mt-1 font-serif text-3xl font-bold tabular-nums">
            {totals.avgMarks === null ? "—" : totals.avgMarks.toFixed(1)}
          </p>
          <p className="mt-0.5 text-[11px] text-ink-muted">Out of 100</p>
        </div>
        <div className="editorial-card p-3.5">
          <p className="text-[10.5px] uppercase tracking-wider text-ink-muted">Credits</p>
          <p className="mt-1 font-serif text-3xl font-bold tabular-nums">{totals.totalCr.toFixed(1)}</p>
          <p className="mt-0.5 text-[11px] text-ink-muted">AU / W / blank excl.</p>
        </div>
      </div>

      {/* Mobile-First Stacked Semester Course Cards */}
      {semesters.map((sem, sIdx) => {
        const sRes = totals.sems[sIdx];
        return (
          <div key={sem.id} className="editorial-card p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <input
                type="text"
                value={sem.name}
                onChange={(e) =>
                  setSemesters((prev) => prev.map((s, i) => (i === sIdx ? { ...s, name: e.target.value } : s)))
                }
                className="w-44 rounded-lg border border-transparent bg-transparent px-2 py-1 font-serif text-lg font-semibold text-ink hover:border-line focus:border-ink focus:bg-paper focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-cream px-2.5 py-1 font-mono text-xs text-ink-muted">
                  Cr {sRes.cr.toFixed(1)}
                </span>
                <span className="rounded-full bg-ink px-2.5 py-1 font-mono text-xs font-semibold text-paper">
                  SGPA {sRes.sgpa.toFixed(2)}
                </span>
                <button
                  onClick={() => addCourse(sIdx)}
                  className="rounded-lg border border-line bg-paper px-2.5 py-1 text-xs font-semibold hover:bg-cream"
                >
                  + Course
                </button>
                {semesters.length > 1 && (
                  <button
                    onClick={() => setSemesters((prev) => prev.filter((_, i) => i !== sIdx))}
                    className="rounded-lg border border-crimson/30 px-2.5 py-1 text-xs font-semibold text-crimson"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 space-y-2.5">
              {sem.courses.map((c, cIdx) => {
                const ev = evalCourse(c);
                return (
                  <div
                    key={c.id}
                    className="rounded-xl border border-line bg-paper p-3 md:grid md:grid-cols-[96px_1.4fr_84px_104px_124px_96px_38px] md:items-center md:gap-2"
                  >
                    <div className="grid grid-cols-[96px_1fr] gap-2 md:contents">
                      <div>
                        <span className="mb-1 block text-[10px] font-semibold uppercase text-ink-muted md:hidden">
                          Code
                        </span>
                        <input
                          type="text"
                          value={c.code}
                          placeholder="CS201"
                          onChange={(e) => updateCourse(sIdx, cIdx, { code: e.target.value })}
                          className="w-full rounded-lg border border-line bg-surface px-2.5 py-2 font-mono text-base md:text-xs"
                        />
                      </div>
                      <div>
                        <span className="mb-1 block text-[10px] font-semibold uppercase text-ink-muted md:hidden">
                          Course Name
                        </span>
                        <input
                          type="text"
                          value={c.name}
                          placeholder="Course name (optional)"
                          onChange={(e) => updateCourse(sIdx, cIdx, { name: e.target.value })}
                          className="w-full rounded-lg border border-line bg-surface px-2.5 py-2 text-base md:text-xs"
                        />
                      </div>
                    </div>

                    <div className="mt-2.5 grid grid-cols-2 gap-2 md:mt-0 md:contents">
                      <div>
                        <span className="mb-1 block text-[10px] font-semibold uppercase text-ink-muted md:hidden">
                          Credits
                        </span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          max={12}
                          value={c.credits}
                          onChange={(e) => updateCourse(sIdx, cIdx, { credits: Number(e.target.value) })}
                          className="w-full rounded-lg border border-line bg-surface px-2.5 py-2 font-mono text-base md:text-xs"
                        />
                      </div>
                      <div>
                        <span className="mb-1 block text-[10px] font-semibold uppercase text-ink-muted md:hidden">
                          Marks (/100)
                        </span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          max={100}
                          disabled={c.mode !== "graded"}
                          value={c.marks}
                          placeholder="0 – 100"
                          onChange={(e) => updateCourse(sIdx, cIdx, { marks: e.target.value })}
                          className="w-full rounded-lg border border-line bg-surface px-2.5 py-2 font-mono text-base disabled:opacity-50 md:text-xs"
                        />
                      </div>
                    </div>

                    <div className="mt-2.5 grid grid-cols-2 items-center gap-2 md:mt-0 md:contents">
                      <div>
                        <span className="mb-1 block text-[10px] font-semibold uppercase text-ink-muted md:hidden">
                          Mode
                        </span>
                        <select
                          value={c.mode}
                          onChange={(e) => updateCourse(sIdx, cIdx, { mode: e.target.value as CourseMode })}
                          className="w-full rounded-lg border border-line bg-surface px-2 py-2 text-base md:text-xs"
                        >
                          <option value="graded">Marks /100</option>
                          <option value="AU">AU (Audit)</option>
                          <option value="AB">AB (Absent)</option>
                          <option value="I">I (Incomp.)</option>
                          <option value="W">W (Withdrawn)</option>
                        </select>
                      </div>
                      <div className="flex items-center justify-between pt-4 md:contents md:pt-0">
                        <span className={`inline-flex justify-center rounded-full px-3 py-1 font-mono text-xs font-bold ${ev.tone}`}>
                          {ev.letter} · {ev.pts}pt
                        </span>
                        <button
                          onClick={() => deleteCourse(sIdx, cIdx)}
                          aria-label="Remove course"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-crimson/25 bg-surface text-crimson hover:bg-crimson/5"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {/* Target CGPA Planner */}
      <div className="editorial-card p-4 sm:p-5">
        <h3 className="font-serif text-lg font-semibold">Target CGPA Planner</h3>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
              Target CGPA
            </label>
            <input
              type="number"
              step="0.05"
              min={0}
              max={10}
              value={targetCgpa}
              onChange={(e) => setTargetCgpa(e.target.value)}
              className="mt-1 w-full rounded-lg border border-line bg-paper px-3 py-2 font-mono text-base md:text-sm"
            />
          </div>
          <div>
            <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
              Next Sem Credits
            </label>
            <input
              type="number"
              step="0.5"
              min={1}
              max={40}
              value={nextCredits}
              onChange={(e) => setNextCredits(e.target.value)}
              className="mt-1 w-full rounded-lg border border-line bg-paper px-3 py-2 font-mono text-base md:text-sm"
            />
          </div>
        </div>
        <div className="mt-3 rounded-lg border border-gold/40 bg-gold/10 px-3.5 py-2.5 text-xs text-ink">
          {requiredSgpa === null ? (
            <span>Enter marks out of 100 above to calculate the exact SGPA needed next semester.</span>
          ) : requiredSgpa <= 0 ? (
            <span>You&apos;ve already locked in <strong>{targetNum.toFixed(2)} CGPA</strong>.</span>
          ) : requiredSgpa > 10 ? (
            <span className="text-crimson font-semibold">
              Not reachable in 1 semester (needs {requiredSgpa.toFixed(2)} SGPA).
            </span>
          ) : (
            <span>
              To reach <strong className="font-mono">{targetNum.toFixed(2)} CGPA</strong> after {nextCrNum} credits, aim for{" "}
              <strong className="font-mono text-sage">{requiredSgpa.toFixed(2)} SGPA</strong>.
            </span>
          )}
        </div>
      </div>

      {/* Customise Scale Modal */}
      {showScaleModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-3 md:items-center">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-xl font-semibold">Customise 100-Mark Cutoffs</h3>
              <button onClick={() => setShowScaleModal(false)} className="text-ink-muted hover:text-ink">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-2">
              {scale.map((b, idx) => (
                <div key={b.code} className="flex items-center justify-between rounded-lg border border-line bg-paper px-3 py-2">
                  <div>
                    <span className="font-mono text-sm font-bold text-ink">{b.code}</span>
                    <span className="ml-2 text-xs text-ink-muted">{b.label}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={b.minMarks}
                      onChange={(e) =>
                        setScale((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, minMarks: Number(e.target.value) || 0 } : x))
                        )
                      }
                      className="w-16 rounded border border-line bg-surface px-2 py-1 font-mono text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      max={10}
                      step="0.5"
                      value={b.points}
                      onChange={(e) =>
                        setScale((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, points: Number(e.target.value) || 0 } : x))
                        )
                      }
                      className="w-14 rounded border border-line bg-surface px-2 py-1 font-mono text-xs"
                    />
                  </div>
                </div>
              ))}
            </div>
            <button
              onClick={() => setScale(OFFICIAL_MARKS_SCALE)}
              className="mt-4 w-full rounded-lg border border-line py-2 text-xs font-semibold text-ink hover:bg-cream"
            >
              Restore Official SaiU Defaults
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
