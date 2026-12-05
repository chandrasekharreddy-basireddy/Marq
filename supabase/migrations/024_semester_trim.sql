-- ============================================================================
-- MARQ — Migration 024: a semester name is trimmed before it is stored
--
-- H-06. The freeze check compares `course_offerings.semester` with
-- `semesters.name`, and `semesters.name` is the primary key — so 'Semester 3'
-- and ' Semester 3' are two different terms. Migration 020 trimmed the name it
-- wrote into `semesters` but left the offering's own copy untouched, so an
-- offering created as ' Semester 3' pointed at a term row that no freeze lookup
-- could find, and a locked term quietly accepted uploads.
--
-- The trigger now normalises the column itself, and the backfill repairs rows
-- already written.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.ensure_semester_exists()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- The offering keeps the trimmed name. Without this the row could hold a
  -- value that is not a key in `semesters` at all.
  IF NEW.semester IS NOT NULL THEN
    NEW.semester := trim(NEW.semester);
  END IF;

  IF NEW.semester IS NOT NULL AND NEW.semester <> '' THEN
    INSERT INTO public.semesters (name, is_locked)
    VALUES (NEW.semester, false)
    ON CONFLICT (name) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Backfill 1: fold every whitespace variant of a term into the trimmed name.
-- A lock on any variant wins, so repairing data can never unfreeze a term.
-- ---------------------------------------------------------------------------
INSERT INTO public.semesters AS s (name, is_locked, locked_at, locked_by)
SELECT trim(name),
       bool_or(is_locked),
       max(locked_at),
       (array_agg(locked_by) FILTER (WHERE locked_by IS NOT NULL))[1]
  FROM public.semesters
 WHERE name <> trim(name)
 GROUP BY trim(name)
ON CONFLICT (name) DO UPDATE
  SET is_locked = s.is_locked OR EXCLUDED.is_locked,
      locked_at = COALESCE(s.locked_at, EXCLUDED.locked_at),
      locked_by = COALESCE(s.locked_by, EXCLUDED.locked_by);

-- ---------------------------------------------------------------------------
-- Backfill 2: point the offerings at the name the term actually has.
-- ---------------------------------------------------------------------------
UPDATE public.course_offerings
   SET semester = trim(semester)
 WHERE semester IS NOT NULL
   AND semester <> trim(semester);

-- ---------------------------------------------------------------------------
-- Backfill 3: drop the untidy term rows now that nothing references them.
-- ---------------------------------------------------------------------------
DELETE FROM public.semesters
 WHERE name <> trim(name);
