-- ============================================================================
-- MARQ — Migration 020: a semester always exists if an offering names it
--
-- Offerings were created with free-text semester names ("Semester 3",
-- "Semester 3(fall 2026)") while the semesters table stayed empty. Every feature
-- that looks a semester up — the freeze check, the publish gate, the plan, the
-- transcript — then found nothing and behaved as if the term were undefined.
-- ============================================================================

-- Backfill: one row per distinct semester already referenced by an offering.
INSERT INTO public.semesters (name, is_locked)
SELECT DISTINCT trim(co.semester), false
  FROM public.course_offerings co
 WHERE co.semester IS NOT NULL
   AND trim(co.semester) <> ''
   AND NOT EXISTS (SELECT 1 FROM public.semesters s WHERE s.name = trim(co.semester));

-- From now on, creating an offering creates its semester if it is new.
CREATE OR REPLACE FUNCTION public.ensure_semester_exists()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.semester IS NOT NULL AND trim(NEW.semester) <> '' THEN
    INSERT INTO public.semesters (name, is_locked)
    VALUES (trim(NEW.semester), false)
    ON CONFLICT (name) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ensure_semester ON public.course_offerings;
CREATE TRIGGER trg_ensure_semester
  BEFORE INSERT OR UPDATE OF semester ON public.course_offerings
  FOR EACH ROW EXECUTE FUNCTION public.ensure_semester_exists();
