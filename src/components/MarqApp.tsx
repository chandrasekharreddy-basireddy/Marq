"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  BookOpen,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Shield,
  Users,
} from "lucide-react";
import { AuthGate } from "@/components/AuthGate";
import { StudentPortal } from "@/components/StudentPortal";
import { FacultyPortal } from "@/components/FacultyPortal";
import { AdminPortal } from "@/components/AdminPortal";
import { PwaManager } from "@/components/PwaManager";
import { DEMO_USERS } from "@/lib/demo/mockData";
import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { clearAllOfflineMarks } from "@/lib/pwa/offlineMarks";

type Role = "student" | "ta" | "faculty" | "admin" | "dean" | "exam_cell";

interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  schoolCode: string | null;
}

export function MarqApp() {
  const [loading, setLoading] = useState(true);
  const [demoMode, setDemoMode] = useState(false);
  const [demoRole, setDemoRole] = useState<Role>("student");
  const [academicYear, setAcademicYear] = useState("2026-27");
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const fetchSession = useCallback(async () => {
    setLoading(true);
    setSessionError(null);
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) {
        // A 5xx is not "signed out"; leave the session alone rather than bounce.
        if (res.status >= 500) {
          setUser(null);
          setSessionError("We could not verify your session. Refresh to try again.");
          return;
        }
      }
      const data = await res.json().catch(() => ({}));
      setDemoMode(Boolean(data.demoMode));
      setUser(data.user ?? null);
    } catch {
      setUser(null);
      setSessionError("Could not reach the portal. Check your connection and refresh.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSession();
  }, [fetchSession]);

  // The demo switcher only has the four seeded personas; oversight roles are
  // real-account only, so fall back to the admin persona in demo mode.
  const demoUser = DEMO_USERS[(demoRole === "dean" || demoRole === "exam_cell" ? "admin" : demoRole) as keyof typeof DEMO_USERS];
  const activeUser: CurrentUser | null = demoMode ? demoUser : user;

  const handleLogout = async (allDevices = false) => {
    await clearAllOfflineMarks();
    try { localStorage.removeItem("marq_saiu_marks_gpa_v32"); } catch {}
    try {
      const reg = await navigator.serviceWorker?.ready;
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        // Remove the server row first: unsubscribing the browser alone leaves
        // the account's pushes pointed at a signed-out device.
        if (!demoMode) {
          try {
            await fetch("/api/push/subscribe", {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ endpoint: sub.endpoint }),
            });
          } catch {}
        }
        await sub.unsubscribe();
      }
    } catch {}
    if (!demoMode) {
      try {
        await fetch(allDevices ? "/api/auth/logout-all" : "/api/auth/logout", { method: "POST" });
      } finally {
        setUser(null);
      }
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-ink-muted">
        Loading SaiU Marks Portal...
      </div>
    );
  }

  if (!activeUser) {
    return (
      <div className="min-h-screen bg-canvas">
        {sessionError && (
          <div
            role="alert"
            className="mx-auto max-w-md px-4 pt-4 text-center text-sm text-danger"
          >
            <div className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-2.5">
              {sessionError}
            </div>
          </div>
        )}
        <AuthGate onAuthenticated={fetchSession} />
        <PwaManager />
      </div>
    );
  }

  const roleLabel =
    activeUser.role === "student"
      ? "Student"
      : activeUser.role === "ta"
      ? "Teaching Assistant"
      : activeUser.role === "faculty"
      ? "Faculty"
      : activeUser.role === "dean"
      ? "School oversight"
      : activeUser.role === "exam_cell"
      ? "Exam cell"
      : "Administration";

  return (
    <div className="min-h-screen bg-canvas text-ink lg:grid lg:grid-cols-[240px_1fr]">
      {/* Desktop Fixed 240px Deep Navy (#0A1930) Sidebar */}
      <aside className="no-print hidden flex-col justify-between bg-navy-deep text-white lg:flex lg:min-h-screen lg:sticky lg:top-0 lg:h-screen">
        <div>
          <div className="flex items-center gap-3 border-b border-white/10 px-5 py-5">
            <img
              src="/saiu-emblem.png"
              alt="Sai University"
              className="h-9 w-9 rounded-md bg-surface p-1 object-contain"
            />
            <div className="leading-tight">
              <p className="font-serif text-lg font-semibold tracking-tight text-white">SaiU Marks</p>
              <p className="font-mono text-[10px] uppercase tracking-wider text-slate-300">Marq Portal</p>
            </div>
          </div>

          <div className="px-3 py-5">
            <p className="px-3 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
              {roleLabel} Workspace
            </p>
            <nav className="mt-2 space-y-1 text-sm">
              <div className="flex items-center gap-2.5 rounded-lg bg-academic px-3 py-2.5 font-medium text-white">
                <LayoutDashboard className="h-4 w-4" />
                <span>Dashboard</span>
              </div>
              {activeUser.role === "student" && (
                <>
                  <div className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-slate-300">
                    <BookOpen className="h-4 w-4" />
                    <span>Results &amp; GPA /100</span>
                  </div>
                </>
              )}
              {(activeUser.role === "faculty" || activeUser.role === "ta") && (
                <div className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-slate-300">
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>Marks &amp; Bulk Upload</span>
                </div>
              )}
              {activeUser.role === "admin" && (
                <div className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-slate-300">
                  <Users className="h-4 w-4" />
                  <span>Registrar &amp; Audit</span>
                </div>
              )}
            </nav>

            {demoMode && (
              <div className="mt-6 border-t border-white/10 pt-5">
                <p className="px-3 text-[10px] font-semibold uppercase tracking-widest text-warning">
                  Demo Role Switcher
                </p>
                <div className="mt-2 grid grid-cols-2 gap-1.5 px-2">
                  {(["student", "ta", "faculty", "admin"] as Role[]).map((r) => (
                    <button
                      key={r}
                      onClick={() => setDemoRole(r)}
                      className={`rounded-md px-2 py-1.5 text-xs font-semibold capitalize transition ${
                        demoRole === r
                          ? "bg-academic text-white"
                          : "bg-white/10 text-slate-200 hover:bg-white/20"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-white/10 p-4">
          <div className="text-xs">
            <p className="truncate font-semibold text-white">{activeUser.fullName}</p>
            <p className="truncate font-mono text-[11px] text-slate-400">{activeUser.email}</p>
          </div>
          <p className="mt-2 font-mono text-[9.5px] uppercase tracking-[0.14em] text-slate-500">
            v7 · {process.env.NEXT_PUBLIC_BUILD_STAMP ?? "local"}
          </p>
          {!demoMode && (
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => handleLogout(false)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/20"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign Out
              </button>
              <button
                onClick={() => handleLogout(true)}
                title="Revoke all sessions"
                className="rounded-md border border-danger/50 px-2 py-1.5 text-xs font-medium text-red-200 hover:bg-danger/20"
              >
                All
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Right Workspace Column */}
      <div className="flex min-w-0 flex-col">
        {/* Mobile Deep Navy Top Bar (Image 14) + Desktop White 64px Top Bar (Image 02-13) */}
        <header className="no-print sticky top-0 z-30 border-b border-line bg-navy-deep text-white lg:bg-surface lg:text-ink">
          <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex items-center gap-2.5 lg:hidden">
              <img
                src="/saiu-emblem.png"
                alt="SaiU"
                className="h-7 w-7 rounded bg-surface p-0.5 object-contain"
              />
              <span className="font-serif text-lg font-semibold">SaiU Marks Portal</span>
            </div>

            <div className="hidden items-center gap-2 text-sm lg:flex">
              <span className="text-ink-muted">{roleLabel}</span>
              <span className="text-line">/</span>
              <span className="font-semibold text-ink">Dashboard</span>
            </div>

            <div className="flex items-center gap-2.5">
              <select
                aria-label="Academic Year"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="hidden rounded-lg border border-line bg-canvas px-2.5 py-1.5 font-mono text-xs font-medium text-ink sm:block"
              >
                <option value="2026-27">AY 2026-27</option>
                <option value="2025-26">AY 2025-26</option>
              </select>

              {demoMode && (
                <select
                  aria-label="Switch Demo Role"
                  value={demoRole}
                  onChange={(e) => setDemoRole(e.target.value as Role)}
                  className="rounded-lg border border-white/20 bg-navy-mid px-2.5 py-1.5 text-xs font-semibold text-white lg:hidden"
                >
                  <option value="student">Student</option>
                  <option value="ta">TA</option>
                  <option value="faculty">Faculty</option>
                  <option value="admin">Admin</option>
                </select>
              )}

              {!demoMode && (
                <button
                  onClick={() => handleLogout(false)}
                  className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-medium text-white lg:hidden"
                >
                  Sign Out
                </button>
              )}

              <ThemeToggle className="hidden lg:inline-flex" />
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line text-ink-muted">
                <NotificationBell demoMode={demoMode} />
              </span>
            </div>
          </div>
        </header>

        {/* Keyboard users should not tab through the whole header to reach marks. */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-1.5 focus:text-sm focus:text-white"
        >
          Skip to main content
        </a>

        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
          {activeUser.role === "student" && (
            <StudentPortal demoMode={demoMode} userId={activeUser.id} />
          )}
          {(activeUser.role === "faculty" || activeUser.role === "ta") && (
            <FacultyPortal
              demoMode={demoMode}
              isTa={activeUser.role === "ta"}
              role={activeUser.role}
            />
          )}
          {/* Oversight roles get the marks review queue as well: approval and
              publication live there, not in the administration console. */}
          {(activeUser.role === "admin" ||
            activeUser.role === "dean" ||
            activeUser.role === "exam_cell") && (
            <>
              <FacultyPortal
                demoMode={demoMode}
                role={activeUser.role}
              />
              <div className="mt-10 border-t border-line pt-8">
                <AdminPortal demoMode={demoMode} />
              </div>
            </>
          )}
        </main>

        <footer className="no-print hidden border-t border-line bg-surface px-6 py-4 text-xs text-ink-muted lg:block">
          <div className="mx-auto flex max-w-6xl items-center justify-between">
            <span className="inline-flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5 text-navy" />
              SaiU College Marks Portal (Marq) · Sai University, Paiyanur, OMR, Chennai
            </span>
            <span className="font-mono text-[11px]">Next.js · Supabase RLS · Brevo Auth · PWA</span>
          </div>
        </footer>
      </div>

      <PwaManager />
    </div>
  );
}
