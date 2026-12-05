-- ============================================================================
-- MARQ — Migration 014: carry the PRN from signup to verification
-- A student who registers with a PRN must be linked to the marks already stored
-- against that PRN, once their email is proven.
-- ============================================================================

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS pending_prn TEXT;
