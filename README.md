# Marq — Sai University Marks & Assessment Portal (PWA)

> **Build note (v6):** adds course/offering management, roster import, marksheet templates, real SGPA/CGPA, attendance shortage maths, working notifications, recheck deadlines, PDF transcripts, faculty analytics, HOD/Exam Cell roles and co-teaching. `FIXES_V5.md` covers the previous build; `FIXES_V6.md` covers this one.

**Marq** is a domain-locked, installable Progressive Web App (PWA) built for **Sai University, Chennai** (`@*.saiuniversity.edu.in` and `@saiuniversity.edu.in`) using **Next.js App Router**, **Supabase PostgreSQL**, **Brevo Transactional Email**, and **Vercel**.

## Key Features
- **Custom Brevo Auth & Authorization (Quota-Safe)**: Daily logins use Email + Password (`crypto.scrypt` with per-user random salt + timing-safe verification). Brevo 6-digit OTPs are used only for signup email verification and password reset, protecting Brevo's 300/day free cap with a 280/day soft cap, 60-second resend cooldown, and `email_outbox` logging.
- **Strict Sai University Domain Lock**: Anchored ASCII-only validator allowing `@<school>.saiuniversity.edu.in` (`scds`, `soai`, `sas`, `sob`, `sot`, `law`, `media`, `sahs`) and root `@saiuniversity.edu.in` (faculty/admins), blocking spoofed lookalikes, nested subdomains, and Unicode homoglyphs.
- **Zero Client Privilege Escalation**: All new signups default to `student`. Faculty and Admin accounts are assigned strictly via the server-side `staff_allowlist` table.
- **Academic Domain Model**: Supports all 8 Sai University schools, 3-stage student IDs (`Application No.` → `Provisional No.` → `PRN`), Theory Sections 1–7, Lab Section 8 splits, cross-school electives (`ETA-1/2/3`), Draft vs. Published isolation, and Recheck Tickets.
- **5-Tier Forgiving SheetJS Marksheet Parser**: Auto-skips banner rows, handles missing emails via 3-stage ID cascade, preserves `ABSENT`/`AB` vs. `0` vs. `EXEMPT` vs. blank cells, supports decimal scores, and includes 5 downloadable Batch 2029 `.xlsx` test workbooks in `public/samples/`.
- **Safe Offline PWA**: Installable on Android, Desktop, and iOS Safari (with built-in iOS "Add to Home Screen" guide and Service Worker update banner). Never caches `/api/*` in the shared Service Worker; stores published student marks in user-scoped `IndexedDB` and wipes them immediately on logout.

## Quick Start (Local Demo Mode)
```bash
npm install
npm run dev
```
No `.env.local` is needed: with no Supabase credentials and a development build, `isDemoMode()` returns true and the portal runs on mock data with a Student / TA / Faculty / Admin role switcher. Copy `.env.example` to `.env.local` only when you want to point the app at the real database.
Open `http://localhost:3000`. With `NEXT_PUBLIC_DEMO_MODE=true` locally, you can test Student, Faculty, and Admin views and drag-and-drop any of the 5 `.xlsx` sample files immediately. *(Demo Mode is hard-blocked in Vercel production builds.)*

## Deployment (Vercel + Supabase + Brevo)

**Repository:** https://github.com/chandrasekharreddy-basireddy/Marq (private, branch `main`)

**Supabase project:** `Marq` — ref `brtgobbowtiggixgmvkz`, region `ap-south-1` (Mumbai).
All seven migrations in `supabase/migrations/` are already applied to it: 24 tables, RLS enabled **and forced** on every one, zero table grants to `anon`, and the `check_rate_limit` / `verify_and_consume_otp` RPCs in place. Seeded: 8 schools, 5 courses, 2 semesters, and two pre-authorised staff emails (`registrar@saiuniversity.edu.in` → admin, `dean.scds@saiuniversity.edu.in` → faculty).

The database is intentionally empty of students, offerings and enrolments. Run `supabase/seed_demo_offering.sql` if you want a Fall 2026 course and a six-student roster to test uploads against; the file also contains the two statements that remove it again.

### 1. Vercel project

Import the GitHub repo. Framework is detected from `vercel.json` (Next.js, region `bom1`). Set **Node.js 22.x** in Project Settings → General, because `@supabase/supabase-js` requires Node ≥ 22.

### 2. Environment variables

Set these in Vercel → Project Settings → Environment Variables (Production, and Preview if you want preview deploys to work):

| Variable | Value |
|---|---|
| `SUPABASE_URL` | `https://brtgobbowtiggixgmvkz.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API keys → `service_role` (secret — never expose to the client) |
| `AUTH_PEPPER` | generate once: `openssl rand -hex 32` |
| `APP_URL` | your production URL, e.g. `https://marq.your-domain.me` |
| `BREVO_API_KEY` | Brevo → SMTP & API → API keys |
| `BREVO_SENDER_EMAIL` | a sender on a domain verified in Brevo |
| `BREVO_SENDER_NAME` | `Marq — Sai University Portal` |
| `NEXT_PUBLIC_DEMO_MODE` | `false` |
| `VAPID_PUBLIC_KEY` | only for Web Push — `npx web-push generate-vapid-keys` |
| `VAPID_PRIVATE_KEY` | only for Web Push (server-side only) |
| `RECHECK_WINDOW_DAYS` | optional, defaults to `7` |

Two things that bite here:

- `AUTH_PEPPER` must never change after launch. It derives every password hash, session token hash, OTP hash and transcript signature — rotating it invalidates all of them at once.
- `BREVO_SENDER_EMAIL` must be on a domain with Brevo's SPF, DKIM and DMARC records, or OTP mail lands in spam and nobody can complete signup. Signup cannot finish without a working Brevo key: the route returns "Email delivery is not configured on the server." and creates no account.

Demo mode is hard-blocked on Vercel (`VERCEL_ENV=production`), so the deployed site always requires a real login.

### 3. First admin

`registrar@saiuniversity.edu.in` is pre-authorised in `staff_allowlist`. Sign up with that address, verify the OTP, and the account is created with the `admin` role. Any other `@*.saiuniversity.edu.in` address signs up as a student. To pre-authorise a real faculty member, insert their email into `staff_allowlist` **before** they sign up (Admin portal → Staff Role Allowlist also works once you are in).

### 4. Before you push

```bash
npm run typecheck && npm test && npm run build
```
