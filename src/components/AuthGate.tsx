"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowRight, KeyRound, Mail, ShieldCheck } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";

type AuthView = "login" | "signup" | "verify_otp" | "forgot" | "reset";
type LoginStep = "email" | "password";

interface AuthGateProps {
  onAuthenticated: () => void;
}

const DOMAIN_SUFFIX = "saiuniversity.edu.in";

function initials(email: string): string {
  const local = email.split("@")[0] || "";
  const parts = local.split(/[.\-_]/).filter(Boolean);
  return (parts[0]?.[0] ?? "?").toUpperCase() + (parts[1]?.[0] ?? "").toUpperCase();
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [view, setView] = useState<AuthView>("login");
  const [loginStep, setLoginStep] = useState<LoginStep>("email");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState("");
  const [prn, setPrn] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [campusPhoto, setCampusPhoto] = useState(false);

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const otpRef = useRef<HTMLInputElement>(null);

  const emailDomain = email.split("@")[1]?.toLowerCase() ?? "";
  const schoolHint = useMemo(() => {
    if (!emailDomain) return null;
    const sub = emailDomain.replace(`.${DOMAIN_SUFFIX}`, "").replace(DOMAIN_SUFFIX, "");
    if (!sub) return "Faculty and staff sign in from the root domain.";
    return `School of ${sub.toUpperCase()} — signs in at @${sub}.${DOMAIN_SUFFIX}`;
  }, [emailDomain]);

  const resetMessages = () => {
    setError(null);
    setNotice(null);
    setFieldError(null);
  };

  function go(next: AuthView) {
    resetMessages();
    setView(next);
    if (next === "login") setLoginStep("email");
  }

  async function postJson(url: string, payload: Record<string, unknown>) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || "Request failed.");
    }
    return data;
  }

  /** Step one is local only — nothing is sent until the password is entered. */
  function handleEmailStep(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    const value = email.trim().toLowerCase();
    if (!value) {
      setFieldError("Enter your Sai University email address");
      emailRef.current?.focus();
      return;
    }
    if (!value.includes("@") || !value.endsWith(DOMAIN_SUFFIX)) {
      setFieldError(`Use your Sai University address — it ends with @${DOMAIN_SUFFIX}`);
      emailRef.current?.focus();
      return;
    }
    setEmail(value);
    setLoginStep("password");
    setTimeout(() => passwordRef.current?.focus(), 40);
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!password) {
      setFieldError("Enter your password");
      passwordRef.current?.focus();
      return;
    }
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
    if (!fullName.trim()) {
      setFieldError("Enter your full name");
      return;
    }
    if (!email.includes("@") || !email.toLowerCase().endsWith(DOMAIN_SUFFIX)) {
      setFieldError(`Use your Sai University address — it ends with @${DOMAIN_SUFFIX}`);
      emailRef.current?.focus();
      return;
    }
    if (password.length < 10) {
      setFieldError("Your password must be at least 10 characters");
      return;
    }
    setLoading(true);
    try {
      const data = await postJson("/api/auth/signup", {
        email,
        fullName,
        password,
        prn: prn.trim() || undefined,
      });
      setNotice((data as { message?: string }).message ?? "Verification code sent.");
      setView("verify_otp");
      setTimeout(() => otpRef.current?.focus(), 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Signup failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (otp.length !== 6) {
      setFieldError("Enter the 6-digit code from your email");
      otpRef.current?.focus();
      return;
    }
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
      setNotice((data as { message?: string }).message ?? "A new code is on its way.");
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
      setNotice((data as { message?: string }).message ?? "Reset code sent.");
      setView("reset");
      setTimeout(() => otpRef.current?.focus(), 60);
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
      setNotice((data as { message?: string }).message ?? "Password updated.");
      setPassword("");
      setOtp("");
      setView("login");
      setLoginStep("email");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password reset failed.");
    } finally {
      setLoading(false);
    }
  };

  const heading =
    view === "signup"
      ? "Create your account"
      : view === "verify_otp"
        ? "Check your email"
        : view === "forgot"
          ? "Reset your password"
          : view === "reset"
            ? "Choose a new password"
            : "Sign in";

  const subheading =
    view === "signup"
      ? "Sai University students, faculty and staff. We verify your address with a 6-digit code."
      : view === "verify_otp"
        ? "We sent a 6-digit code to your Sai University inbox."
        : view === "forgot"
          ? "We'll send a 6-digit reset code to your Sai University address."
          : view === "reset"
            ? "Enter the code we sent, then choose a new password."
            : loginStep === "email"
              ? "Use your Sai University email. Students, faculty and the exam cell all sign in here."
              : "Enter your password to continue.";

  // GOV.UK pattern: one summary listing every problem, whether the message came
  // from the server or from a check we ran here.
  const problems = [error, fieldError].filter((m): m is string => Boolean(m));

  return (
    <div className="auth-shell">
      <div className="auth-col">
        <div className="flex items-start justify-between">
          <div className="auth-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="brand-logo" src="/saiu-logo-light.png" alt="Sai University" />
            <span className="brand-name">Marq</span>
          </div>
          <ThemeToggle />
        </div>

        <div className="auth-body">
          {problems.length > 0 && (
            <div className="auth-summary" role="alert">
              <h2>There is a problem</h2>
              <ul>
                {problems.map((problem) => (
                  <li key={problem}>
                    <a
                      href="#auth-email"
                      onClick={(e) => {
                        e.preventDefault();
                        (emailRef.current ?? passwordRef.current ?? otpRef.current)?.focus();
                      }}
                    >
                      {problem}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {notice && <div className="auth-notice">{notice}</div>}

          {view === "login" && loginStep === "email" && (
            <form onSubmit={handleEmailStep} noValidate>
              <div className="auth-pips">
                <span className="on" />
                <span />
              </div>
              <h1 className="auth-title">{heading}</h1>
              <p className="auth-sub">{subheading}</p>
              <div className="mb-4">
                <label className="auth-label" htmlFor="auth-email">
                  SaiU email
                </label>
                <input
                  id="auth-email"
                  ref={emailRef}
                  type="email"
                  autoComplete="username"
                  inputMode="email"
                  autoFocus
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setFieldError(null);
                  }}
                  aria-describedby={fieldError ? "auth-email-error" : undefined}
                  aria-invalid={Boolean(fieldError)}
                  className={`auth-input ${fieldError ? "bad" : ""}`}
                  placeholder={`name-29@scds.${DOMAIN_SUFFIX}`}
                />
                {fieldError && (
                  <p id="auth-email-error" className="auth-field-error">
                    {fieldError}
                  </p>
                )}
              </div>
              <button type="submit" className="auth-btn">
                Continue
                <ArrowRight className="h-4 w-4" />
              </button>
              <p className="auth-alt">
                New to Marq?{" "}
                <button type="button" onClick={() => go("signup")}>
                  Create an account
                </button>
              </p>
            </form>
          )}

          {view === "login" && loginStep === "password" && (
            <form onSubmit={handleLogin} noValidate>
              <div className="auth-pips">
                <span className="on" />
                <span className="on" />
              </div>
              <h1 className="auth-title">{loading ? "Signing you in" : heading}</h1>
              <p className="auth-sub">{loading ? "Hold on a moment." : subheading}</p>

              {loading ? (
                <div className="auth-steps">
                  <div className="auth-step done">
                    <span className="ic">✓</span>
                    <div>
                      <b>Sai University domain</b>
                      <span>{email.split("@")[1]}</span>
                    </div>
                  </div>
                  <div className="auth-step run">
                    <span className="ic">·</span>
                    <div>
                      <b>Verifying your password</b>
                      <span>Checking against your account</span>
                    </div>
                  </div>
                  <div className="auth-step wait">
                    <span className="ic" />
                    <div>
                      <b>Opening your ledger</b>
                      <span>Published marks and attendance</span>
                    </div>
                  </div>
                  <div className="auth-progress">
                    <i style={{ width: "62%" }} />
                  </div>
                </div>
              ) : (
                <>
                  <div className="auth-chip">
                    <span className="av">{initials(email)}</span>
                    <div className="who">
                      <b>{email}</b>
                      <span>@{emailDomain || DOMAIN_SUFFIX}</span>
                    </div>
                    <button
                      type="button"
                      className="chg"
                      onClick={() => {
                        resetMessages();
                        setLoginStep("email");
                        setPassword("");
                      }}
                    >
                      Change
                    </button>
                  </div>
                  <div className="mb-3">
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="auth-label !mb-0" htmlFor="auth-password">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => go("forgot")}
                        className="text-[11.5px] font-medium text-crimson hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <input
                      id="auth-password"
                      ref={passwordRef}
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      autoFocus
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setFieldError(null);
                      }}
                      aria-describedby={fieldError ? "auth-password-error" : undefined}
                      aria-invalid={Boolean(fieldError)}
                      className={`auth-input ${fieldError ? "bad" : ""}`}
                      placeholder="Your password"/>
                    <button
                      type="button"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((v) => !v)}
                      className="password-eye"
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                    {fieldError && (
                      <p id="auth-password-error" className="auth-field-error">
                        {fieldError}
                      </p>
                    )}
                  </div>
                  <button type="submit" className="auth-btn" disabled={loading}>
                    Sign in
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </>
              )}
            </form>
          )}

          {view === "signup" && (
            <form onSubmit={handleSignup} noValidate>
              <h1 className="auth-title">{heading}</h1>
              <p className="auth-sub">{subheading}</p>

              <div className="mb-3">
                <label className="auth-label" htmlFor="signup-name">
                  Full name
                </label>
                <input
                  id="signup-name"
                  type="text"
                  autoComplete="name"
                  required
                  minLength={2}
                  autoFocus
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    setFieldError(null);
                  }}
                  className="auth-input"
                  placeholder="As printed on your ID card"
                />
              </div>

              <div className="mb-3">
                <label className="auth-label" htmlFor="signup-email">
                  SaiU email
                </label>
                <input
                  id="signup-email"
                  ref={emailRef}
                  type="email"
                  autoComplete="username"
                  inputMode="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setFieldError(null);
                  }}
                  className={`auth-input ${fieldError && !fieldError.includes("name") ? "bad" : ""}`}
                  placeholder={`you-29@scds.${DOMAIN_SUFFIX}`}
                />
                {schoolHint && <p className="mt-1.5 text-[11px] text-ink-muted">{schoolHint}</p>}
              </div>

              <div className="mb-3">
                <label className="auth-label" htmlFor="signup-prn">
                  PRN or provisional number <span className="text-crimson">*</span>
                  <span className="ml-1 font-normal normal-case text-ink-muted">(staff may leave this blank)</span>
                </label>
                <input
                  id="signup-prn"
                  type="text"
                  value={prn}
                  onChange={(e) => setPrn(e.target.value)}
                  className="auth-input mono"
                  placeholder="2025SCDS0042"
                  required
                  autoComplete="off"
                  spellCheck={false}
                />
                <p className="mt-1 text-[11px] text-ink-muted">
                  Your marks are matched to this number. Use the PRN or provisional number on your ID card.
                </p>
              </div>

              <div className="mb-4">
                <label className="auth-label" htmlFor="signup-password">
                  Password
                </label>
                <input
                  id="signup-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={10}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setFieldError(null);
                  }}
                  className="auth-input"
                  placeholder="At least 10 characters, with a number"/>
                    <button
                      type="button"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((v) => !v)}
                      className="password-eye"
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                <p className="mt-1.5 text-[11px] text-ink-muted">
                  One uppercase letter, one lowercase letter and one number.
                </p>
              </div>

              {fieldError && <p className="auth-field-error mb-3">{fieldError}</p>}

              <button type="submit" className="auth-btn" disabled={loading}>
                {loading ? "Sending your code…" : "Create account"}
                <ArrowRight className="h-4 w-4" />
              </button>
              <p className="auth-alt">
                Already have an account?{" "}
                <button type="button" onClick={() => go("login")}>
                  Sign in
                </button>
              </p>
            </form>
          )}

          {view === "verify_otp" && (
            <form onSubmit={handleVerifyOtp} noValidate>
              <h1 className="auth-title">{heading}</h1>
              <p className="auth-sub">
                Sent to <strong className="font-semibold text-ink">{email}</strong>
              </p>

              <div className="mb-1">
                <div className="auth-otp" aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <span
                      key={i}
                      className={`box ${otp[i] ? "filled" : ""} ${
                        i === Math.min(otp.length, 5) && otp.length < 6 ? "caret" : ""
                      }`}
                    >
                      {otp[i] ?? ""}
                    </span>
                  ))}
                </div>
                <label className="auth-label mt-1" htmlFor="auth-otp">
                  6-digit code
                </label>
                <input
                  id="auth-otp"
                  ref={otpRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  autoFocus
                  value={otp}
                  onChange={(e) => {
                    setOtp(e.target.value.replace(/\D/g, "").slice(0, 6));
                    setFieldError(null);
                  }}
                  className="auth-input mono text-center tracking-[0.4em]"
                  placeholder="000000"
                />
                {fieldError && <p className="auth-field-error">{fieldError}</p>}
              </div>

              <button type="submit" className="auth-btn mt-3" disabled={loading}>
                {loading ? "Verifying…" : "Verify and open Marq"}
              </button>

              <div className="auth-clocks">
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={loading}
                  className="text-[11.5px] font-medium text-ink-muted hover:text-ink"
                >
                  Didn&apos;t get it? Resend code
                </button>
                <span>Expires in 10 minutes</span>
              </div>

              <p className="auth-alt">
                Wrong address?{" "}
                <button type="button" onClick={() => go("signup")}>
                  Start again
                </button>
              </p>
            </form>
          )}

          {view === "forgot" && (
            <form onSubmit={handleForgot} noValidate>
              <h1 className="auth-title">{heading}</h1>
              <p className="auth-sub">{subheading}</p>
              <div className="mb-4">
                <label className="auth-label" htmlFor="forgot-email">
                  SaiU email
                </label>
                <input
                  id="forgot-email"
                  ref={emailRef}
                  type="email"
                  autoComplete="username"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setFieldError(null);
                  }}
                  className={`auth-input ${fieldError ? "bad" : ""}`}
                  placeholder={`name-29@scds.${DOMAIN_SUFFIX}`}
                />
                {fieldError && <p className="auth-field-error">{fieldError}</p>}
              </div>
              <button type="submit" className="auth-btn" disabled={loading}>
                <KeyRound className="h-4 w-4" />
                {loading ? "Sending…" : "Send reset code"}
              </button>
              <p className="auth-alt">
                <button type="button" onClick={() => go("login")}>
                  Back to sign in
                </button>
              </p>
            </form>
          )}

          {view === "reset" && (
            <form onSubmit={handleReset} noValidate>
              <h1 className="auth-title">{heading}</h1>
              <p className="auth-sub">{subheading}</p>
              <div className="mb-3">
                <label className="auth-label" htmlFor="reset-code">
                  6-digit code
                </label>
                <input
                  id="reset-code"
                  ref={otpRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="auth-input mono text-center tracking-[0.4em]"
                  placeholder="000000"
                />
              </div>
              <div className="mb-4">
                <label className="auth-label" htmlFor="reset-password">
                  New password
                </label>
                <input
                  id="reset-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={10}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="auth-input"
                  placeholder="At least 10 characters"/>
                    <button
                      type="button"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((v) => !v)}
                      className="password-eye"
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
              </div>
              <button type="submit" className="auth-btn" disabled={loading}>
                {loading ? "Updating…" : "Reset password"}
              </button>
              <p className="auth-alt">
                <button type="button" onClick={() => go("login")}>
                  Back to sign in
                </button>
              </p>
            </form>
          )}
        </div>

        <div className="auth-foot">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-sage" />
            Only @*.{DOMAIN_SUFFIX} accounts
          </span>
          <span className="flex items-center gap-1.5">
            <Mail className="h-3.5 w-3.5 text-gold" />
            One-time email codes
          </span>
        </div>
      </div>

      <div className="auth-photo">
        {/* The campus photograph when it exists, the university emblem when it does not. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="campus"
          src="/campus-hero.jpg"
          alt="Sai University campus, Paiyanur, Chennai"
          style={{ display: campusPhoto ? "block" : "none" }}
          onLoad={() => setCampusPhoto(true)}
          onError={() => setCampusPhoto(false)}
        />
        {!campusPhoto && (
          <div className="auth-emblem" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/saiu-emblem.png" alt="" />
            <p>
              Sai University, Chennai
              <span>One Hub Road · Paiyanur · OMR</span>
            </p>
          </div>
        )}
        <span className="tag">{campusPhoto ? "SaiU campus · Paiyanur" : "Sai University · est. 2021"}</span>
        <div className="card">
          <div className="t">This term</div>
          <div className="row">
            <span>Semester</span>
            <b>Fall 2026</b>
          </div>
          <div className="row">
            <span>Recheck window</span>
            <b>7 days after publishing</b>
          </div>
          <div className="row">
            <span>Attendance threshold</span>
            <b>75%</b>
          </div>
        </div>
      </div>
    </div>
  );
}
