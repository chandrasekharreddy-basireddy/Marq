-- ============================================================================
-- MARQ — Migration 025: deleting a user must not be blocked by marks
--
-- H-07. `marks.updated_by` is `REFERENCES users(id) ON DELETE SET NULL`, but
-- `guard_marks_attribution()` refuses every row whose `updated_by` is null —
-- including the row Postgres is only clearing because its author's account is
-- being deleted. Removing a user therefore failed with 23514, and the account
-- could never be deleted at all.
--
-- The rule that matters is "a mark write must name an author". Housekeeping
-- that clears the attribution, and changes nothing else about the mark, is not
-- a mark write. It is now allowed; every other null stays refused.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.guard_marks_attribution()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.updated_by IS NULL THEN
    -- ON DELETE SET NULL arrives as an UPDATE that only clears updated_by.
    -- Nothing about the score changed, so no author is being hidden.
    IF TG_OP = 'UPDATE'
       AND OLD.updated_by IS NOT NULL
       AND NEW.score IS NOT DISTINCT FROM OLD.score
       AND NEW.attendance_status IS NOT DISTINCT FROM OLD.attendance_status THEN
      RETURN NEW;
    END IF;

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
