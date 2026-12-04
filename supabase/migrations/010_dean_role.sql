-- ============================================================================
-- MARQ — Migration 010: HOD is renamed Dean
-- The role keeps its meaning; only the name changes, everywhere at once.
-- ============================================================================

-- 1. Drop the old constraints first: updating to a value the current CHECK
--    forbids fails with 23514 on any database that still has 'hod' rows.
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.staff_allowlist DROP CONSTRAINT IF EXISTS staff_allowlist_assigned_role_check;

-- 2. Existing rows
UPDATE public.users SET role = 'dean' WHERE role = 'hod';
UPDATE public.staff_allowlist SET assigned_role = 'dean' WHERE assigned_role = 'hod';

-- 3. Re-add the constraints with the new value
ALTER TABLE public.users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('student', 'ta', 'faculty', 'admin', 'dean', 'exam_cell'));

ALTER TABLE public.staff_allowlist
  ADD CONSTRAINT staff_allowlist_assigned_role_check
  CHECK (assigned_role IN ('ta', 'faculty', 'admin', 'dean', 'exam_cell'));

-- 3. The transition table speaks Dean now
CREATE OR REPLACE FUNCTION public.assessment_transition_allowed(
  p_from TEXT,
  p_to TEXT,
  p_role TEXT
) RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_role IN ('faculty', 'ta') AND p_from = 'draft' AND p_to = 'submitted' THEN TRUE
    WHEN p_role IN ('faculty', 'ta') AND p_from = 'submitted' AND p_to = 'draft' THEN TRUE
    WHEN p_role IN ('dean', 'admin') AND p_from = 'submitted' AND p_to = 'approved' THEN TRUE
    WHEN p_role IN ('dean', 'admin') AND p_from = 'approved' AND p_to = 'rejected' THEN TRUE
    WHEN p_role IN ('exam_cell', 'admin') AND p_from = 'approved' AND p_to = 'published' THEN TRUE
    WHEN p_role IN ('exam_cell', 'admin') AND p_from = 'published' AND p_to = 'approved' THEN TRUE
    ELSE FALSE
  END;
$$;

REVOKE ALL ON FUNCTION public.assessment_transition_allowed(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assessment_transition_allowed(TEXT, TEXT, TEXT) TO service_role;
