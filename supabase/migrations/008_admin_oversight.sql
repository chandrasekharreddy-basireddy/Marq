-- ============================================================================
-- MARQ — Migration 008: Admin oversight queries
-- The at-risk radar used to be hard-coded demo rows in the UI. This computes
-- it from published marks instead, in one round trip.
-- ============================================================================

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
          WHEN m.score IS NOT NULL AND a.max_marks > 0
          THEN (m.score / a.max_marks) * 100
        END
      ) AS pct
    FROM public.students s
    JOIN public.marks m ON m.student_id = s.id
    JOIN public.assessments a ON a.id = m.assessment_id AND a.status = 'published'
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
  LIMIT p_limit;
$$;

REVOKE ALL ON FUNCTION public.admin_at_risk(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_at_risk(INTEGER) TO service_role;
