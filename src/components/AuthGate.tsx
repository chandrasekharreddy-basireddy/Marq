"use client";

import { useState } from "react";
import { ArrowRight, KeyRound, Lock, Mail, ShieldCheck, UserPlus } from "lucide-react";

type AuthView = "login" | "signup" | "verify_otp" | "forgot" | "reset";

interface AuthGateProps {
  onAuthenticated: () => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [view, setView] = useState<AuthView>("login");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [prn, setPrn] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetMessages = () => {
    setError(null);
    setNotice(null);
  };

  async function postJson(url: string, payload: Record<string, unknown>) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Request failed.");
    }
    return data;
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      await postJson("/api/auth/login", { email, password });
      onAuthenticated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sign in failed.";
      setError(msg);
      if (msg.toLowerCase().includes("verify your sai university email")) {
        setView("verify_otp");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const data = await postJson("/api/auth/signup", {
        email,
        fullName,
        password,
        prn: prn.trim() || undefined,
      });
      setNotice(data.message);
      setView("verify_otp");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Signup failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      await postJson("/api/auth/verify-otp", { email, otp });
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    resetMessages();
    setLoading(true);
    try {
      const data = await postJson("/api/auth/resend-otp", { email });
      setNotice(data.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resend code.");
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const data = await postJson("/api/auth/forgot-password", { email });
      setNotice(data.message);
      setView("reset");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send reset code.");
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const data = await postJson("/api/auth/reset-password", { email, otp, newPassword: password });
      setNotice(data.message);
      setPassword("");
      setOtp("");
      setView("login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password reset failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-8 px-4 py-10 sm:px-6 lg:grid-cols-12">
      {/* Left editorial manifesto */}
      <div className="flex flex-col justify-between lg:col-span-6 lg:pr-6">
        <div>
          <img
            src="/saiu-logo-dark.png"
            alt="Sai University, Chennai"
            className="h-12 w-auto object-contain"
          />
          <p className="mt-8 font-mono text-xs uppercase tracking-[0.2em] text-crimson">
            Sai University · Chennai
          </p>
          <h1 className="mt-3 font-serif text-4xl font-semibold leading-tight text-ink sm:text-5xl">
            Marq Academic Ledger
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-ink-muted">
            Verified marks, continuous evaluation, and recheck tracking across all eight Sai University schools—engineered for Theory Sections 1–7, Lab Section 8, and cross-school ETA electives.
          </p>
        </div>

        <div className="mt-8 space-y-3 border-t border-line pt-6 text-xs text-ink-muted">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-4 w-4 text-sage" />
            <span>
              Restricted strictly to <code className="font-mono text-ink">@*.saiuniversity.edu.in</code> &amp;{" "}
              <code className="font-mono text-ink">@saiuniversity.edu.in</code>
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <Mail className="h-4 w-4 text-gold" />
            <span>One-time Brevo 6-digit email verification on signup &amp; password reset</span>
          </div>
          <div className="flex items-center gap-2.5">
            <Lock className="h-4 w-4 text-ink" />
            <span>HttpOnly sessions, server-enforced RBAC, and zero draft leakage</span>
          </div>
        </div>
      </div>

      {/* Right auth card */}
      <div className="editorial-card p-6 sm:p-8 lg:col-span-6">
        <div className="flex gap-2 border-b border-line pb-4 text-sm">
          <button
            type="button"
            onClick={() => { resetMessages(); setView("login"); }}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              view === "login" ? "bg-ink text-paper" : "text-ink-muted hover:bg-cream"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => { resetMessages(); setView("signup"); }}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              view === "signup" || view === "verify_otp" ? "bg-ink text-paper" : "text-ink-muted hover:bg-cream"
            }`}
          >
            Create Account
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-crimson/30 bg-crimson/5 px-4 py-3 text-xs text-crimson">
            {error}
          </div>
        )}
        {notice && (
          <div className="mt-4 rounded-lg border border-sage/30 bg-sage/10 px-4 py-3 text-xs text-sage">
            {notice}
          </div>
        )}

        {view === "login" && (
          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Sai University Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name-29@scds.saiuniversity.edu.in"
                className="mt-1.5 w-full rounded-lg border border-line bg-paper px-3.5 py-2.5 text-sm focus:border-ink focus:outline-none"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => { resetMessages(); setView("forgot"); }}
                  className="text-xs font-medium text-crimson hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••"
                className="mt-1.5 w-full rounded-lg border border-line bg-paper px-3.5 py-2.5 text-sm focus:border-ink focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-paper transition hover:bg-ink/90 disabled:opacity-60"
            >
              {loading ? "Signing in..." : "Sign in to Marq"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        )}

        {view === "signup" && (
          <form onSubmit={handleSignup} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Full Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Basireddy Chandra Sekhar Reddy"
                className="mt-1.5 w-full rounded-lg border border-line bg-paper px-3.5 py-2.5 text-sm focus:border-ink focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Sai University Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you-29@scds.saiuniversity.edu.in"
                className="mt-1.5 w-full rounded-lg border border-line bg-paper px-3.5 py-2.5 text-sm focus:border-ink focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                PRN / Provisional No. <span className="font-normal normal-case">(optional for staff)</span>
              </label>
              <input
                type="text"
                value={prn}
                onChange={(e) => setPrn(e.target.value)}
                placeholder="e.g. 2025SCDS0042"
                className="mt-1.5 w-full rounded-lg border border-line bg-paper px-3.5 py-2.5 font-mono text-sm focus:border-ink focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Password <span className="font-normal normal-case">(min 10 chars, upper + lower + number)</span>
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Create a strong password"
                className="mt-1.5 w-full rounded-lg border border-line bg-paper px-3.5 py-2.5 text-sm focus:border-ink focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-paper transition hover:bg-ink/90 disabled:opacity-60"
            >
              <UserPlus className="h-4 w-4" />
              {loading ? "Sending verification code..." : "Send 6-Digit Brevo Verification Code"}
            </button>
          </form>
        )}

        {view === "verify_otp" && (
          <form onSubmit={handleVerifyOtp} className="mt-6 space-y-4">
            <p className="text-xs text-ink-muted">
              Enter the 6-digit code sent via Brevo to <strong className="text-ink">{email}</strong>.
            </p>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                6-Digit Verification Code
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                className="mt-1.5 w-full rounded-lg border border-line bg-paper px-3.5 py-3 text-center font-mono text-2xl tracking-[0.4em] focus:border-ink focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-paper hover:bg-ink/90 disabled:opacity-60"
            >
              {loading ? "Verifying..." : "Verify & Open Portal"}
            </button>
            <button
              type="button"
              onClick={handleResendOtp}
              disabled={loading}
              className="w-full text-center text-xs font-medium text-ink-muted hover:text-ink"
            >
              Didn&apos;t receive it? Resend code (60s cooldown)
            </button>
          </form>
        )}

        {view === "forgot" && (
          <form onSubmit={handleForgot} className="mt-6 space-y-4">
            <p className="text-xs text-ink-muted">
              Enter your Sai University email and we&apos;ll send a 6-digit password reset code via Brevo.
            </p>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name-29@scds.saiuniversity.edu.in"
              className="w-full rounded-lg border border-line bg-paper px-3.5 py-2.5 text-sm focus:border-ink focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-paper hover:bg-ink/90 disabled:opacity-60"
            >
              <KeyRound className="h-4 w-4" />
              {loading ? "Sending reset code..." : "Send Reset Code"}
            </button>
          </form>
        )}

        {view === "reset" && (
          <form onSubmit={handleReset} className="mt-6 space-y-4">
            <input
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              required
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="6-digit reset code"
              className="w-full rounded-lg border border-line bg-paper px-3.5 py-2.5 font-mono text-sm focus:border-ink focus:outline-none"
            />
            <input
              type="password"
              required
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="New strong password (min 10 chars)"
              className="w-full rounded-lg border border-line bg-paper px-3.5 py-2.5 text-sm focus:border-ink focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-paper hover:bg-ink/90 disabled:opacity-60"
            >
              {loading ? "Updating password..." : "Reset Password & Sign Out Other Devices"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
