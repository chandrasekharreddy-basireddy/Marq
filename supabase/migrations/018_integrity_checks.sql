-- ============================================================================
-- MARQ — Migration 018: invariants that belonged in the database
-- ============================================================================

-- L-03: a score can never exceed the assessment's maximum, whatever the route does.
CREATE OR REPLACE FUNCTION public.guard_mark_range()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_max NUMERIC;
BEGIN
  SELECT max_marks INTO v_max FROM assessments WHERE id = NEW.assessment_id;
  IF v_max IS NOT NULL AND NEW.score IS NOT NULL AND NEW.score > v_max THEN
    RAISE EXCEPTION 'Score % exceeds the maximum of % for this assessment', NEW.score, v_max
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mark_range ON public.marks;
CREATE TRIGGER trg_mark_range
  BEFORE INSERT OR UPDATE ON public.marks
  FOR EACH ROW EXECUTE FUNCTION public.guard_mark_range();

-- L-04: updated_at maintained by the database, not by whoever remembered.
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['marks','assessments','students','users','course_offerings','courses']
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name=t AND column_name='updated_at'
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_updated_at ON public.%I', t);
      EXECUTE format(
        'CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON public.%I
           FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()', t);
    END IF;
  END LOOP;
END;
$$;
