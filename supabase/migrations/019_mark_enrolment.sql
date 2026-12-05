-- ============================================================================
-- MARQ — Migration 019: a mark belongs to an enrolled student
--
-- Nothing tied a mark's student to an enrolment in the assessment's offering, so
-- a mark could point at somebody who was never in that class. The upload and the
-- commit function both create the enrolment, so this cannot fire in normal use —
-- it catches the path nobody wrote, and direct SQL.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.guard_mark_enrolment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_offering UUID;
BEGIN
  SELECT offering_id INTO v_offering FROM assessments WHERE id = NEW.assessment_id;
  IF v_offering IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM enrollments
     WHERE student_id = NEW.student_id AND offering_id = v_offering
  ) THEN
    RAISE EXCEPTION 'Student % is not enrolled in this offering', NEW.student_id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mark_enrolment ON public.marks;
CREATE TRIGGER trg_mark_enrolment
  BEFORE INSERT OR UPDATE ON public.marks
  FOR EACH ROW EXECUTE FUNCTION public.guard_mark_enrolment();
