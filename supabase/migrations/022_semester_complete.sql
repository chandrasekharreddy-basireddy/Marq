-- ============================================================================
-- MARQ — Migration 022: a semester result says whether it is final
-- ============================================================================

ALTER TABLE public.semester_results
  ADD COLUMN IF NOT EXISTS is_complete BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.semester_results.is_complete IS
  'False while the term is still being assessed; SGPA is null until it is true.';
