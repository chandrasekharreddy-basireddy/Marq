# Marq (SaiU College Marks Portal) — Multi-Agent Orchestration Audit Report

Three independent specialist agents audited the entire codebase in parallel across Security/OWASP, Academic Logic/Parsers, and Frontend/PWA/Production Readiness.

## Agent 1 — Security & Auth Auditor (Fixed Findings)
1. **[Critical] Cryptographic Transcript Forgery (`/api/transcript/sign`)**: Eliminated client-supplied `prn`/`publishedCount`/`weightedAvgPct`; server now computes and signs values strictly from Supabase `students` + `marks` (`status = 'published'`).
2. **[Critical] TA Authorization Bypass on Attendance Upload (`/api/faculty/upload`)**: Extracted shared `assertOfferingUploadAccess` enforcing `offering_tas` membership and Semester Freeze across both attendance and marks upload paths.
3. **[High] TA Published-Marks Overwrite (`/api/faculty/upload`)**: Blocked TAs (`role === 'ta'`) from modifying already-published assessments (`403 Forbidden`) and enforced `score <= maxMarks`.
4. **[High] Cross-Roster Mutation (`/api/faculty/upload`)**: Scoped student ID resolution strictly to `enrollments` for the target `offeringId` (also prevents >1,000-row PostgREST truncation).
5. **[High] CSRF & IP Hardening (`src/lib/auth/session.ts`)**: Hardened `verifyCsrfOrigin` to fail-closed when `Origin`/`Referer`/`Sec-Fetch-Site` are absent, preferred platform-verified IP headers (`x-vercel-forwarded-for`, `cf-connecting-ip`), checked session insert errors, and ensured `last_seen_at` executes.
6. **[Medium] Web Push SSRF & Semester Freeze on Student Rechecks**: Allowlisted official HTTPS browser push hosts in `/api/push/subscribe` and enforced `semesters.is_locked` (`423 Locked`) in `/api/student/recheck`.

## Agent 2 — Academic Logic & Parser Auditor (Fixed Findings)
1. **[Critical] Official SaiU Grading Curve Scale (`curveEngine.ts` + `FacultyPortal.tsx`)**: Replaced unofficial `A-` with official Sai University Transcript scale (`O=10, A+=9, A=8, B+=7, B=6, C=5, P=4, F=0`) with `Number.isFinite` guards.
2. **[Critical] Attendance Auto-Detection & Formatting (`attendanceParser.ts`)**: Restricted detection to header rows (removing `"present"`/`"absent"` false positives on marksheets), enforced word-boundary filename checks, added summary-row filtering, and enabled `raw: false` so formatted Excel percentages (`89.3%`) display verbatim.
3. **[High] Cumulative Re-Upload Blank Cell Protection & Hyphenated Headers (`sheetParser.ts` + `/api/faculty/upload`)**: Prevented blank/pending cells from wiping prior marks and fixed `"Quiz - 1"` header regex so trailing exam numbers aren't misread as `maxMarks: 1`.

## Agent 3 — Frontend, PWA & Production Readiness Auditor (Fixed Findings)
1. **[Critical] Service Worker Offline Fallback & Static Caching (`public/sw.js`)**: Fixed `caches.match("/")` async promise fallback bug, added `/_next/static/*` caching (keeping `/api/*` strictly uncached), and enforced same-origin URL checks on `notificationclick`.
2. **[High] Shared-Device Logout Cleanup (`MarqApp.tsx` + `GpaCalculator.tsx`)**: Logout now wipes IndexedDB, clears `localStorage` GPA calculator data, and unsubscribes active Web Push subscriptions; fixed `GpaCalculator` mount hydration race.
3. **[High] Mobile 390×844 Ergonomics & WCAG AA Contrast (`PwaManager.tsx`, `AuthGate.tsx`, `tailwind.config.ts`)**: Repositioned PWA banners above the 64px mobile bottom nav (`bottom-20 md:bottom-4`), added `controllerchange` SW reload guard, added mobile edge padding to `AuthGate`, darkened semantic text tokens to pass WCAG AA (≥4.5:1), added `/api/health`, `error.tsx`, `not-found.tsx`, `robots.ts`, and `vercel.json` (`bom1` Mumbai).
