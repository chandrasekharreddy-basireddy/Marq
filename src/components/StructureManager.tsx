"use client";

import { useCallback, useEffect, useState } from "react";

interface School {
  code: string;
  name: string;
  email_subdomain: string;
}
interface Department {
  id: string;
  school_code: string;
  code: string;
  name: string;
}
interface Section {
  id: string;
  department_id: string;
  label: string;
  strength: number | null;
}

/**
 * Institution setup. A fresh installation has no schools, no departments and no
 * sections, and none of that should need SQL — an administrator builds the whole
 * structure here.
 */
export function StructureManager({ demoMode }: { demoMode?: boolean }) {
  const [schools, setSchools] = useState<School[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [schoolForm, setSchoolForm] = useState({ code: "", name: "", emailSubdomain: "" });
  const [deptForm, setDeptForm] = useState({ schoolCode: "", code: "", name: "" });
  const [sectionForm, setSectionForm] = useState({ departmentId: "", label: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/structure", { cache: "no-store" });
      if (!res.ok) {
        setError("Could not load the institution structure.");
        return;
      }
      const data = await res.json();
      setSchools(data.schools ?? []);
      setDepartments(data.departments ?? []);
      setSections(data.sections ?? []);
      setError(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!demoMode) void load();
    else setLoading(false);
  }, [demoMode, load]);

  const submit = async (payload: Record<string, unknown>) => {
    if (demoMode) {
      setError("Demo mode — sign in with a real account to change the structure.");
      return;
    }
    const res = await fetch("/api/admin/structure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError((data as { error?: string }).error || "Could not save.");
      return;
    }
    setError(null);
    await load();
  };

  const remove = async (kind: string, id: string) => {
    const res = await fetch(`/api/admin/structure?kind=${kind}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) await load();
  };

  return (
    <div className="editorial-card p-6">
      <h3 className="font-serif text-lg font-semibold">Institution structure</h3>
      <p className="mt-1 text-xs text-ink-muted">
        Schools, departments and sections. Build these first — courses and offerings hang off them.
        The subdomain is the part before saiuniversity.edu.in, so <span className="font-mono">sol</span> for @sol.saiuniversity.edu.in.
      </p>

      {error && (
        <p className="mt-3 rounded-md border border-crimson/30 bg-crimson/5 px-3 py-2 text-xs text-crimson">{error}</p>
      )}

      {/* Schools */}
      <div className="mt-5">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Schools</h4>
        <div className="mt-2 space-y-1.5">
          {schools.length === 0 && !loading && (
            <p className="text-xs text-ink-muted">No schools yet. Create the first one below.</p>
          )}
          {schools.map((s) => (
            <div key={s.code} className="flex items-center justify-between rounded-md border border-line bg-paper px-3 py-2 text-xs">
              <span>
                <span className="font-mono font-bold text-ink">{s.code}</span>
                <span className="ml-2 text-ink-muted">{s.name}</span>
                <span className="ml-2 text-[11px] text-ink-muted">@{s.email_subdomain}</span>
              </span>
              <button onClick={() => remove("school", s.code)} className="text-[11px] text-crimson hover:underline">
                Remove
              </button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <input
            placeholder="Code (SCDS)"
            value={schoolForm.code}
            onChange={(e) => setSchoolForm({ ...schoolForm, code: e.target.value })}
            className="w-28 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
          />
          <input
            placeholder="School name"
            value={schoolForm.name}
            onChange={(e) => setSchoolForm({ ...schoolForm, name: e.target.value })}
            className="w-64 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
          />
          <input
            placeholder="Subdomain (sol)"
            value={schoolForm.emailSubdomain}
            onChange={(e) => setSchoolForm({ ...schoolForm, emailSubdomain: e.target.value })}
            className="w-40 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
          />
          <button
            onClick={() => submit({ kind: "school", ...schoolForm })}
            className="rounded-md bg-academic px-3 py-1 text-xs font-semibold text-white"
          >
            Add school
          </button>
        </div>
      </div>

      {/* Departments */}
      <div className="mt-6">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Departments</h4>
        <div className="mt-2 space-y-1.5">
          {departments.length === 0 && <p className="text-xs text-ink-muted">No departments yet.</p>}
          {departments.map((d) => (
            <div key={d.id} className="flex items-center justify-between rounded-md border border-line bg-paper px-3 py-2 text-xs">
              <span>
                <span className="font-mono text-ink-muted">{d.school_code}</span>
                <span className="ml-2 font-mono font-bold text-ink">{d.code}</span>
                <span className="ml-2 text-ink-muted">{d.name}</span>
              </span>
              <button onClick={() => remove("department", d.id)} className="text-[11px] text-crimson hover:underline">
                Remove
              </button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <select
            value={deptForm.schoolCode}
            onChange={(e) => setDeptForm({ ...deptForm, schoolCode: e.target.value })}
            className="w-32 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
          >
            <option value="">School…</option>
            {schools.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code}
              </option>
            ))}
          </select>
          <input
            placeholder="Code (CSE)"
            value={deptForm.code}
            onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })}
            className="w-24 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
          />
          <input
            placeholder="Department name"
            value={deptForm.name}
            onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
            className="w-64 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
          />
          <button
            onClick={() => submit({ kind: "department", ...deptForm })}
            className="rounded-md bg-academic px-3 py-1 text-xs font-semibold text-white"
          >
            Add department
          </button>
        </div>
      </div>

      {/* Sections */}
      <div className="mt-6">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Sections</h4>
        <div className="mt-2 space-y-1.5">
          {sections.length === 0 && <p className="text-xs text-ink-muted">No sections yet.</p>}
          {sections.map((s) => (
            <div key={s.id} className="flex items-center justify-between rounded-md border border-line bg-paper px-3 py-2 text-xs">
              <span>
                <span className="font-mono font-bold text-ink">{s.label}</span>
                <span className="ml-2 text-ink-muted">
                  {departments.find((d) => d.id === s.department_id)?.code ?? "—"}
                </span>
              </span>
              <button onClick={() => remove("section", s.id)} className="text-[11px] text-crimson hover:underline">
                Remove
              </button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <select
            value={sectionForm.departmentId}
            onChange={(e) => setSectionForm({ ...sectionForm, departmentId: e.target.value })}
            className="w-56 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
          >
            <option value="">Department…</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.school_code} · {d.code}
              </option>
            ))}
          </select>
          <input
            placeholder="Label (Section 4)"
            value={sectionForm.label}
            onChange={(e) => setSectionForm({ ...sectionForm, label: e.target.value })}
            className="w-40 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
          />
          <button
            onClick={() => submit({ kind: "section", ...sectionForm })}
            className="rounded-md bg-academic px-3 py-1 text-xs font-semibold text-white"
          >
            Add section
          </button>
        </div>
      </div>
    </div>
  );
}
