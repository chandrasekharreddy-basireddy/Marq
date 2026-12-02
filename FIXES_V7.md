# Marq v7 — the new sign-in, and a light/dark theme

## What changed

**Auth screens rebuilt** (`src/components/AuthGate.tsx`). Same API calls, same
validation contract, new interface:

- **Two-step sign in** — the email is asked for first and checked locally; the
  password is only revealed once an address is accepted, under a chip that shows
  which account you are signing into with a way to change it.
- **One-time code screen** — six display boxes over a single input with
  `autocomplete="one-time-code"`, so iOS and Android can fill the code straight
  from the notification. Expiry and resend are separate clocks.
- **Error handling follows the GOV.UK pattern** — a summary at the top reading
  "There is a problem", each message linking to the field it belongs to, the same
  wording repeated beside the field, and focus moved to the first bad input.
  Client-side validation and server errors share one summary.
- **Submitting state** — while the login request is in flight the form is replaced
  by the three steps it is actually performing (domain, password, ledger), so a
  stall names itself.
- **Mobile** — below 1024px the campus panel becomes a 190px header, the form
  stacks under it, and inputs and buttons go to 48px.

**Theme system** (`src/app/globals.css`, `tailwind.config.ts`):

- Every colour is a CSS variable holding an RGB triplet, so Tailwind's opacity
  modifiers keep working (`bg-ink/10`). `:root` is light, `.dark` overrides the
  same names — no component knows which mode it is in.
- `ThemeToggle` in the header, plus a pre-paint script in the root layout so the
  page never flashes the wrong theme. The choice is saved to `localStorage` and
  falls back to the OS preference.
- 24 hard-coded `bg-white` surfaces became `bg-surface` so the dashboards, tables
  and modals follow the theme instead of staying white.

**Type** — Satoshi, Supreme and Switzer are loaded from Fontshare in the root
layout, and the CSP now allows `api.fontshare.com` (styles) and
`cdn.fontshare.com` (fonts). The rest of the portal keeps its existing stack.

## Verified

- `tsc --noEmit` clean, 23/23 tests, `next build` clean (31 routes).
- Sign-in, step two, error summary, create-account and the OTP layout rendered at
  1440×900 and 390×844, in both modes.
- Student, faculty and admin dashboards rendered in dark mode — cards, tables,
  badges, charts and the sidebar all follow the tokens.
- Fontshare files load (Satoshi and Supreme confirmed present, not fallbacks).

## Still open

- `/public/campus-hero.jpg` does not exist yet. The panel falls back to a tonal
  gradient and hides the broken image, so nothing looks broken — but the photo
  should be dropped in from the university's media kit.
- The three rebuilt entry screens (kiosk, notice rail, command palette) are
  design comps, not routes. They need product decisions before they ship.
