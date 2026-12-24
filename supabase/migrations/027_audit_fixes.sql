-- ============================================================================
-- MARQ — Migration 027: commit_marksheet integrity + admin_at_risk hardening
-- ============================================================================
-- 1. commit_marksheet():
--    - Adds 3-stage matching (PRN -> Provisional No. -> Application No. -> Email)
--    - Keeps the first row when a student appears twice in one sheet (matching
--      the upload route warning)
--    - Refuses to write marks into non-draft assessments
--    - Rejects negative scores and separates skipped_no_id vs skipped_out_of_range
--    - Lowercases placeholder student emails
-- 2. admin_at_risk():
--    - Excludes withheld marks from avg_pct so hidden scores cannot skew risk
--    - Clamps p_limit to [1, 500]
-- ============================================================================

CREATE OR REPLACE FUNCTION public.commit_marksheet(
  p_offering UUID,
  p_actor UUID,
  p_assessments JSONB,   -- [{title, max_marks}]
  p_rows JSONB           -- [{prn, provisional_no, application_no, full_name, email, section, scores:[{title, score, status}]}]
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
  v_skipped_out_of_range INT := 0;
  v_skipped_no_id INT := 0;
  v_seen_students UUID[] := ARRAY[]::UUID[];
  v_assessment JSONB;
  v_row JSONB;
  v_score JSONB;
  v_assessment_id UUID;
  v_status TEXT;
  v_workflow_state TEXT;
  v_student_id UUID;
  v_prn TEXT;
  v_prov TEXT;
  v_app TEXT;
  v_email TEXT;
  v_section TEXT;
  v_max NUMERIC;
  v_score_value NUMERIC;
BEGIN
  SELECT c.school_code, o.section_kind
    INTO v_school, v_section_kind
    FROM course_offerings o
    JOIN courses c ON c.id = o.course_id
   WHERE o.id = p_offering;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Offering % not found', p_offering USING ERRCODE = 'P0002';
  END IF;

  -- 1. Assessments: create or update draft columns inside the same transaction.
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
      WHERE assessments.workflow_state = 'draft' AND assessments.status = 'draft';
  END LOOP;

  -- 2. Students and marks (3-stage ID match, first-row-wins dedup).
  FOR v_row IN SELECT * FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb))
  LOOP
    v_prn := NULLIF(upper(trim(COALESCE(v_row->>'prn', ''))), '');
    v_prov := NULLIF(upper(trim(COALESCE(v_row->>'provisional_no', ''))), '');
    v_app := NULLIF(upper(trim(COALESCE(v_row->>'application_no', ''))), '');
    v_email := NULLIF(lower(trim(COALESCE(v_row->>'email', ''))), '');
    v_student_id := NULL;

    IF v_prn IS NOT NULL THEN
      SELECT id INTO v_student_id FROM students WHERE upper(prn) = v_prn LIMIT 1;
    END IF;

    IF v_student_id IS NULL AND v_prov IS NOT NULL THEN
      SELECT id INTO v_student_id FROM students WHERE upper(provisional_no) = v_prov LIMIT 1;
    END IF;

    IF v_student_id IS NULL AND v_app IS NOT NULL THEN
      SELECT id INTO v_student_id FROM students WHERE upper(application_no) = v_app LIMIT 1;
    END IF;

    IF v_student_id IS NULL AND v_email IS NOT NULL THEN
      SELECT id INTO v_student_id FROM students WHERE lower(email) = v_email LIMIT 1;
    END IF;

    IF v_student_id IS NULL THEN
      IF v_prn IS NULL AND v_prov IS NULL AND v_app IS NULL THEN
        v_skipped_no_id := v_skipped_no_id + 1;
        CONTINUE;
      END IF;

      v_section := NULLIF(trim(COALESCE(v_row->>'section', '')), '');

      INSERT INTO students (
        prn, provisional_no, application_no, full_name, email, school_code, batch_year, theory_section, lab_section
      )
      VALUES (
        v_prn,
        v_prov,
        v_app,
        COALESCE(NULLIF(trim(v_row->>'full_name'), ''), v_prn, v_prov, v_app),
        v_email,
        v_school,
        EXTRACT(YEAR FROM now())::INT + 4,
        CASE WHEN v_section_kind = 'theory' THEN v_section END,
        CASE WHEN v_section_kind = 'lab' THEN v_section END
      )
      RETURNING id INTO v_student_id;

      v_created := v_created + 1;
    ELSE
      IF v_student_id = ANY(v_seen_students) THEN
        -- First row wins for duplicate students within the same sheet.
        CONTINUE;
      END IF;
      v_matched := v_matched + 1;
    END IF;

    v_seen_students := array_append(v_seen_students, v_student_id);

    INSERT INTO enrollments (student_id, offering_id)
    VALUES (v_student_id, p_offering)
    ON CONFLICT (student_id, offering_id) DO NOTHING;

    FOR v_score IN SELECT * FROM jsonb_array_elements(COALESCE(v_row->'scores', '[]'::jsonb))
    LOOP
      SELECT id, max_marks, status, workflow_state INTO v_assessment_id, v_max, v_status, v_workflow_state
        FROM assessments
       WHERE offering_id = p_offering AND title = v_score->>'title'
       LIMIT 1;

      IF v_assessment_id IS NULL OR v_status <> 'draft' OR v_workflow_state <> 'draft' THEN
        CONTINUE;
      END IF;

      v_score_value := NULLIF(v_score->>'score', '')::NUMERIC;
      IF v_score_value IS NOT NULL AND (v_score_value < 0 OR v_score_value > COALESCE(v_max, 100)) THEN
        v_skipped_out_of_range := v_skipped_out_of_range + 1;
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
    'skipped', v_skipped_out_of_range + v_skipped_no_id,
    'skipped_out_of_range', v_skipped_out_of_range,
    'skipped_no_id', v_skipped_no_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.commit_marksheet(UUID, UUID, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_marksheet(UUID, UUID, JSONB, JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_at_risk(p_limit INTEGER DEFAULT 20)
RETURNS TABLE (
  student_id UUID,
  prn TEXT,
  full_name TEXT,
  school_code TEXT,
  absents BIGINT,
  avg_pct NUMERIC
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH scored AS (
    SELECT
      s.id AS sid,
      s.prn AS sprn,
      s.full_name AS sname,
      s.school_code AS sschool,
      COUNT(*) FILTER (WHERE m.attendance_status = 'absent') AS absent_count,
      AVG(
        CASE
          WHEN m.attendance_status = 'absent' THEN 0
          WHEN m.attendance_status = 'present' AND m.score IS NOT NULL AND a.max_marks > 0
          THEN (m.score / a.max_marks) * 100
        END
      ) AS pct
    FROM public.students s
    JOIN public.marks m ON m.student_id = s.id
    JOIN public.assessments a ON a.id = m.assessment_id AND a.status = 'published'
    WHERE m.attendance_status <> 'withheld'
    GROUP BY s.id
  )
  SELECT
    sid,
    sprn,
    sname,
    sschool,
    absent_count,
    ROUND(pct, 1)
  FROM scored
  WHERE absent_count >= 2 OR (pct IS NOT NULL AND pct < 45)
  ORDER BY pct ASC NULLS LAST
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 20), 500));
$$;

REVOKE ALL ON FUNCTION public.admin_at_risk(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_at_risk(INTEGER) TO service_role;
