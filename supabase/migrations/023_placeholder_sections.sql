-- ============================================================================
-- MARQ — Migration 023: placeholder students keep their section
--
-- The upload route used to create placeholder students itself, one insert per
-- row, and it was the only thing that filled theory_section / lab_section.
-- commit_marksheet() is now the single writer (C-03), so the function has to
-- record the section the sheet names, or a placeholder arrives with no section
-- and the roster shows a student in no group.
--
-- The function already reads the offering's section_kind; it now uses it.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.commit_marksheet(
  p_offering UUID,
  p_actor UUID,
  p_assessments JSONB,   -- [{title, max_marks}]
  p_rows JSONB           -- [{prn, full_name, email, section, scores:[{title, score, status}]}]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school TEXT;
  v_section_kind TEXT;
  v_created INT := 0;
  v_matched INT := 0;
  v_marks INT := 0;
  v_skipped INT := 0;
  v_assessment JSONB;
  v_row JSONB;
  v_score JSONB;
  v_assessment_id UUID;
  v_student_id UUID;
  v_prn TEXT;
  v_section TEXT;
  v_max NUMERIC;
  v_score_value NUMERIC;
BEGIN
  -- The offering must exist; its school and section kind drive the rest.
  SELECT c.school_code, o.section_kind
    INTO v_school, v_section_kind
    FROM course_offerings o
    JOIN courses c ON c.id = o.course_id
   WHERE o.id = p_offering;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Offering % not found', p_offering USING ERRCODE = 'P0002';
  END IF;

  -- 1. Assessments: create or update by title, inside the same transaction.
  FOR v_assessment IN SELECT * FROM jsonb_array_elements(COALESCE(p_assessments, '[]'::jsonb))
  LOOP
    INSERT INTO assessments (offering_id, title, max_marks, weightage_pct, component_type, status, workflow_state)
    VALUES (
      p_offering,
      v_assessment->>'title',
      COALESCE((v_assessment->>'max_marks')::NUMERIC, 100),
      0,
      'continuous',
      'draft',
      'draft'
    )
    ON CONFLICT (offering_id, title) DO UPDATE
      SET max_marks = EXCLUDED.max_marks
      WHERE assessments.workflow_state = 'draft';
  END LOOP;

  -- 2. Students and marks.
  FOR v_row IN SELECT * FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb))
  LOOP
    v_prn := NULLIF(upper(trim(COALESCE(v_row->>'prn', ''))), '');
    v_student_id := NULL;

    IF v_prn IS NOT NULL THEN
      SELECT id INTO v_student_id FROM students WHERE upper(prn) = v_prn LIMIT 1;
    END IF;

    IF v_student_id IS NULL AND NULLIF(trim(COALESCE(v_row->>'email','')), '') IS NOT NULL THEN
      SELECT id INTO v_student_id
        FROM students
       WHERE lower(email) = lower(v_row->>'email')
       LIMIT 1;
    END IF;

    -- Not on the roster yet: create the placeholder so the marks survive until
    -- the student registers. Signup links it by PRN.
    IF v_student_id IS NULL THEN
      IF v_prn IS NULL THEN
        v_skipped := v_skipped + 1;
        CONTINUE;
      END IF;

      v_section := NULLIF(trim(COALESCE(v_row->>'section', '')), '');

      INSERT INTO students (
        prn, full_name, email, school_code, batch_year, theory_section, lab_section
      )
      VALUES (
        v_prn,
        COALESCE(NULLIF(trim(v_row->>'full_name'), ''), v_prn),
        NULLIF(trim(v_row->>'email'), ''),
        v_school,
        EXTRACT(YEAR FROM now())::INT + 4,
        CASE WHEN v_section_kind = 'theory' THEN v_section END,
        CASE WHEN v_section_kind = 'lab' THEN v_section END
      )
      RETURNING id INTO v_student_id;

      v_created := v_created + 1;
    ELSE
      v_matched := v_matched + 1;
    END IF;

    INSERT INTO enrollments (student_id, offering_id)
    VALUES (v_student_id, p_offering)
    ON CONFLICT (student_id, offering_id) DO NOTHING;

    FOR v_score IN SELECT * FROM jsonb_array_elements(COALESCE(v_row->'scores', '[]'::jsonb))
    LOOP
      SELECT id, max_marks INTO v_assessment_id, v_max
        FROM assessments
       WHERE offering_id = p_offering AND title = v_score->>'title'
       LIMIT 1;

      IF v_assessment_id IS NULL THEN
        CONTINUE;
      END IF;

      v_score_value := NULLIF(v_score->>'score', '')::NUMERIC;
      IF v_score_value IS NOT NULL AND v_score_value > COALESCE(v_max, 100) THEN
        v_skipped := v_skipped + 1;
        CONTINUE;
      END IF;

      INSERT INTO marks (assessment_id, student_id, score, attendance_status, updated_by, updated_at)
      VALUES (
        v_assessment_id,
        v_student_id,
        v_score_value,
        COALESCE(NULLIF(v_score->>'status', ''), 'present'),
        p_actor,
        now()
      )
      ON CONFLICT (assessment_id, student_id) DO UPDATE
        SET score = EXCLUDED.score,
            attendance_status = EXCLUDED.attendance_status,
            updated_by = EXCLUDED.updated_by,
            updated_at = now();

      v_marks := v_marks + 1;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'matched', v_matched,
    'created', v_created,
    'marks', v_marks,
    'skipped', v_skipped
  );
END;
$$;

REVOKE ALL ON FUNCTION public.commit_marksheet(UUID, UUID, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_marksheet(UUID, UUID, JSONB, JSONB) TO service_role;
