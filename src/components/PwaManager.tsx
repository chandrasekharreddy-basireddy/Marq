"use client";

import { useEffect, useState } from "react";
import { Download, RefreshCw, Share, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function PwaManager() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [swWaiting, setSwWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // A page served over plain http, or inside some in-app webviews, has no
    // navigator.serviceWorker at all. Read it once, through this guard, so the
    // component mounts instead of throwing before it renders anything.
    const sw: ServiceWorkerContainer | null =
      "serviceWorker" in navigator ? navigator.serviceWorker : null;

    // Register Service Worker
    if (sw) {
      sw.register("/sw.js", { updateViaCache: "none" })
        .then((reg) => {
          // Ask for a fresh worker on every load; the served file carries the
          // build stamp, so a new deploy always differs from the cached copy.
          reg.update().catch(() => undefined);
          if (reg.waiting) setSwWaiting(reg.waiting);
          reg.addEventListener("updatefound", () => {
            const next = reg.installing;
            if (!next) return;
            next.addEventListener("statechange", () => {
              if (next.state === "installed" && sw.controller) {
                setSwWaiting(next);
              }
            });
          });
        })
        .catch(() => {
          // Non-fatal in unsupported contexts
        });
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    // Detect iOS Safari (no native install prompt)
    const ua = window.navigator.userAgent;
    const isIos = /iPad|iPhone|iPod/.test(ua);
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches;
    if (isIos && !isStandalone && !sessionStorage.getItem("marq_ios_hint_dismissed")) {
      setShowIosHint(true);
    }

    let reloaded = false;
    const onControllerChange = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };
    sw?.addEventListener("controllerchange", onControllerChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      sw?.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const handleUpdate = () => {
    if (!swWaiting) return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
    swWaiting.postMessage({ type: "SKIP_WAITING" });
  };

  return (
    <>
      {swWaiting && (
        <div className="fixed bottom-20 right-4 md:bottom-4 z-50 flex items-center gap-3 rounded-lg bg-ink px-4 py-3 text-sm text-paper shadow-lg">
          <RefreshCw className="h-4 w-4 text-gold" />
          <span>A newer version of Marq is ready.</span>
          <button
            onClick={handleUpdate}
            className="rounded bg-paper px-2.5 py-1 text-xs font-semibold text-ink hover:bg-cream"
          >
            Reload
          </button>
        </div>
      )}

      {installPrompt && (
        <button
          onClick={handleInstall}
          className="fixed bottom-20 left-4 md:bottom-4 z-40 flex items-center gap-2 rounded-full border border-ink/20 bg-surface px-4 py-2 text-xs font-semibold text-ink shadow-md hover:bg-cream"
        >
          <Download className="h-3.5 w-3.5 text-crimson" />
          Install Marq App
        </button>
      )}

      {showIosHint && (
        <div className="fixed bottom-20 left-4 md:bottom-4 right-4 z-40 mx-auto max-w-md rounded-xl border border-line bg-surface p-4 shadow-lg">
          <div className="flex items-start justify-between gap-3">
            <div className="text-xs leading-relaxed text-ink-muted">
              <p className="font-semibold text-ink">Install Marq on your iPhone / iPad</p>
              <p className="mt-1">
                Tap <Share className="inline h-3.5 w-3.5 text-ink" /> <strong>Share</strong> in Safari, then choose{" "}
                <strong>Add to Home Screen</strong> for instant offline access to published marks.
              </p>
            </div>
            <button
              onClick={() => {
                sessionStorage.setItem("marq_ios_hint_dismissed", "1");
                setShowIosHint(false);
              }}
              aria-label="Dismiss iOS install tip"
              className="text-ink-muted hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
