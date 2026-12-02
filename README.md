# Marq — Sai University Marks & Assessment Portal (PWA)

> **Build note (v5):** this build fixes the PWA manifest, batches the marks-upload writes, moves the Excel parser to a patched SheetJS build, and upgrades Next.js to 15.5.29 + React 19. See `FIXES_V5.md` for what changed and what is still open.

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
cp .env.example .env.local
npm run dev
```
Open `http://localhost:3000`. With `NEXT_PUBLIC_DEMO_MODE=true` locally, you can test Student, Faculty, and Admin views and drag-and-drop any of the 5 `.xlsx` sample files immediately. *(Demo Mode is hard-blocked in Vercel production builds.)*

## Production Deployment (Supabase + Brevo + Vercel + GitHub Student Pack)
1. **Supabase**: Create a project and run `supabase/migrations/001_init_schema.sql`, `002_rls_and_security.sql`, and `003_seed_demo.sql` in the SQL Editor.
2. **Custom Domain (GitHub Student Pack)**: Claim a free `.me`/`.tech` domain via Namecheap or Name.com, attach it to Vercel, and add Brevo's **SPF, DKIM, and DMARC** DNS records so OTP emails reach `@saiuniversity.edu.in` primary inboxes instead of Spam.
3. **Vercel Environment Variables**: Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_PEPPER` (`openssl rand -hex 32`), `APP_URL`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, and `NEXT_PUBLIC_DEMO_MODE=false`.
4. **Verify**: Run `npm run typecheck`, `npm test`, and `npm run build` before pushing.
