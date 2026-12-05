-- ============================================================================
-- MARQ — Migration 016: database-level guards (the second layer)
--
-- The application connects with service_role, which bypasses RLS, so the 30
-- tables' policies are decorative. Full RLS enforcement needs a per-request
-- client scoped to a Supabase JWT, and Marq's sessions are custom HMAC cookies
-- — that bridge is a re-architecture, not a migration.
--
-- What this migration does instead is put the two rules that matter most into
-- the database itself, so an API bug cannot break them:
--   1. Every mark write is attributable to a real user.
--   2. A roster row already linked to one account can never be relinked to
--      another — the account-takeover class of bug, refused in SQL.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Marks must say who wrote them.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_marks_attribution()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.updated_by IS NULL THEN
    RAISE EXCEPTION 'A mark must record who changed it (updated_by is null)'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.score IS NOT DISTINCT FROM OLD.score
     AND NEW.attendance_status IS NOT DISTINCT FROM OLD.attendance_status THEN
    RETURN NEW; -- nothing changed, nothing to police
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_marks_attribution ON public.marks;
CREATE TRIGGER trg_marks_attribution
  BEFORE INSERT OR UPDATE ON public.marks
  FOR EACH ROW EXECUTE FUNCTION public.guard_marks_attribution();

-- ---------------------------------------------------------------------------
-- 2. A linked roster row cannot be stolen by relinking it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_student_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- A row that already belongs to an account may only be re-pointed by clearing
  -- it first (an exam-cell action), never silently from one user to another.
  IF TG_OP = 'UPDATE'
     AND OLD.user_id IS NOT NULL
     AND NEW.user_id IS NOT NULL
     AND NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'This roster record already belongs to another account'
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_student_identity ON public.students;
CREATE TRIGGER trg_student_identity
  BEFORE UPDATE ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.guard_student_identity();

-- ---------------------------------------------------------------------------
-- 3. A PRN is a person. Two roster rows cannot share one.
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uniq_students_prn
  ON public.students (upper(prn))
  WHERE prn IS NOT NULL AND prn <> '-';
