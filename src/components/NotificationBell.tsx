"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Check } from "lucide-react";

interface NotificationRow {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

/** Week 5: the bell. Reads the notifications table that publish/recheck now write to. */
export function NotificationBell({ demoMode }: { demoMode: boolean }) {
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    if (demoMode) return;
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { notifications: NotificationRow[]; unread: number };
      setRows(data.notifications ?? []);
      setUnread(data.unread ?? 0);
    } catch {
      // The bell is decoration if it fails; never break the shell for it.
    }
  }, [demoMode]);

  useEffect(() => {
    void load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  async function markAllRead() {
    await fetch("/api/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
    }).catch(() => undefined);
    setRows((prev) => prev.map((r) => ({ ...r, read_at: r.read_at ?? new Date().toISOString() })));
    setUnread(0);
  }

  if (demoMode) return null;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative rounded-md p-1.5 text-slate-300 hover:bg-white/10"
        aria-label="Notifications"
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-crimson px-1 text-[9px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-40 mt-2 w-72 rounded-lg border border-line bg-surface p-2 shadow-lg">
          <div className="flex items-center justify-between px-1.5 pb-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">Notifications</span>
            {unread > 0 && (
              <button onClick={markAllRead} className="inline-flex items-center gap-1 text-[10px] font-semibold text-academic">
                <Check className="h-3 w-3" /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-72 divide-y divide-line overflow-y-auto">
            {rows.length === 0 && <p className="px-1.5 py-3 text-xs text-ink-muted">Nothing yet.</p>}
            {rows.map((n) => (
              <div key={n.id} className={`px-1.5 py-2 text-xs ${n.read_at ? "opacity-60" : ""}`}>
                <p className="font-semibold text-ink">{n.title}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">{n.body}</p>
                <p className="mt-0.5 font-mono text-[9px] text-ink-muted">
                  {new Date(n.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
