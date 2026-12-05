-- ============================================================================
-- MARQ — Migration 021: the column rosterLink writes
-- rosterLink.ts records a claim against an email-less roster row so the exam
-- cell can approve it. That column was referenced in code but never created.
-- ============================================================================

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS claimed_pending_email TEXT;

COMMENT ON COLUMN public.students.claimed_pending_email IS
  'Email that asked to claim this roster row; the exam cell confirms it.';
