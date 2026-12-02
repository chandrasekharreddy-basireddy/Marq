-- ============================================================================
-- MARQ — OPTIONAL local/demo roster
-- ============================================================================
-- The six numbered migrations create the schema, the 8 schools, 5 courses and
-- the staff allowlist. They deliberately create NO students, offerings or
-- enrolments, because a production portal must start empty.
--
-- Run this file only when you want the faculty portal to show a course and a
-- class list you can immediately upload marks against (for example while
-- verifying a deployment). It inserts:
--   * 2 offerings for Fall 2026  (CS204 theory Sec 2, CS201 lab Sec 8)
--   * 6 demo students (Batch 2029)
--   * enrolments for those 6 students in both offerings
--
-- Every statement is idempotent, so running it twice is safe.
--
-- TO REMOVE ALL OF IT AGAIN:
--   delete from public.students where email like '%@demo.saiuniversity.edu.in';
--   delete from public.course_offerings where semester = 'Fall 2026';
-- (deleting students cascades their enrolments; deleting offerings cascades
--  their assessments and marks)
-- ============================================================================

-- 1. Offerings ---------------------------------------------------------------
INSERT INTO public.course_offerings (course_id, semester, section_label, section_kind)
SELECT c.id, 'Fall 2026', 'Theory Sec 2', 'theory'
FROM public.courses c WHERE c.code = 'CS204'
ON CONFLICT (course_id, semester, section_label) DO NOTHING;

INSERT INTO public.course_offerings (course_id, semester, section_label, section_kind)
SELECT c.id, 'Fall 2026', 'Lab Sec 8', 'lab'
FROM public.courses c WHERE c.code = 'CS201'
ON CONFLICT (course_id, semester, section_label) DO NOTHING;

-- 2. Demo students (Batch 2029) ---------------------------------------------
INSERT INTO public.students
  (email, full_name, school_code, batch_year, application_no, provisional_no, prn,
   theory_section, lab_section, eta_group)
VALUES
  ('aarav.menon-29@demo.saiuniversity.edu.in',    'Aarav Menon',     'SCDS', 2029, 'SAI2025APP0412', 'PROV2025SCDS088', '2025SCDS0042', 'Theory Sec 2', 'Lab Sec 8', 'ETA-1'),
  ('diya.raghavan-29@demo.saiuniversity.edu.in',  'Diya Raghavan',   'SCDS', 2029, 'SAI2025APP0413', 'PROV2025SCDS089', '2025SCDS0043', 'Theory Sec 2', 'Lab Sec 8', 'ETA-1'),
  ('kabir.shetty-29@demo.saiuniversity.edu.in',   'Kabir Shetty',    'SCDS', 2029, 'SAI2025APP0414', 'PROV2025SCDS090', '2025SCDS0044', 'Theory Sec 2', 'Lab Sec 8', 'ETA-1'),
  ('meera.iyer-29@demo.saiuniversity.edu.in',     'Meera Iyer',      'SCDS', 2029, 'SAI2025APP0415', 'PROV2025SCDS091', '2025SCDS0045', 'Theory Sec 2', 'Lab Sec 8', 'ETA-1'),
  ('rohan.das-29@demo.saiuniversity.edu.in',      'Rohan Das',       'SCDS', 2029, 'SAI2025APP0416', 'PROV2025SCDS092', '2025SCDS0046', 'Theory Sec 2', 'Lab Sec 8', 'ETA-1'),
  ('sara.nair-29@demo.saiuniversity.edu.in',      'Sara Nair',       'SCDS', 2029, 'SAI2025APP0417', 'PROV2025SCDS093', '2025SCDS0047', 'Theory Sec 2', 'Lab Sec 8', 'ETA-1')
ON CONFLICT (email) DO NOTHING;

-- 3. Enrolments --------------------------------------------------------------
INSERT INTO public.enrollments (student_id, offering_id)
SELECT s.id, o.id
FROM public.students s
CROSS JOIN public.course_offerings o
JOIN public.courses c ON c.id = o.course_id
WHERE s.email LIKE '%@demo.saiuniversity.edu.in'
  AND o.semester = 'Fall 2026'
  AND c.code IN ('CS204', 'CS201')
ON CONFLICT (student_id, offering_id) DO NOTHING;

-- 4. Summary -----------------------------------------------------------------
DO $$
DECLARE
  v_offerings INT;
  v_students  INT;
  v_enrols    INT;
BEGIN
  SELECT count(*) INTO v_offerings FROM public.course_offerings WHERE semester = 'Fall 2026';
  SELECT count(*) INTO v_students  FROM public.students WHERE email LIKE '%@demo.saiuniversity.edu.in';
  SELECT count(*) INTO v_enrols    FROM public.enrollments;
  RAISE NOTICE 'Marq demo roster: % offering(s), % demo student(s), % enrolment(s)',
    v_offerings, v_students, v_enrols;
END $$;
