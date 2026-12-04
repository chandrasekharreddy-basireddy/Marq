-- ============================================================================
-- MARQ — Migration 011: complete the workflow edges
-- The API and the SQL gate must permit exactly the same transitions.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.assessment_transition_allowed(
  p_from TEXT,
  p_to TEXT,
  p_role TEXT
) RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_role IN ('faculty', 'ta') AND p_from = 'draft' AND p_to = 'submitted' THEN TRUE
    WHEN p_role IN ('faculty', 'ta') AND p_from = 'submitted' AND p_to = 'draft' THEN TRUE
    -- a rejected assessment goes back to its author
    WHEN p_role IN ('faculty', 'ta') AND p_from = 'rejected' AND p_to = 'draft' THEN TRUE
    -- the Dean may reject straight from submitted, not only after approving
    WHEN p_role IN ('dean', 'admin') AND p_from IN ('submitted', 'approved') AND p_to = 'rejected' THEN TRUE
    WHEN p_role IN ('dean', 'admin') AND p_from = 'submitted' AND p_to = 'approved' THEN TRUE
    WHEN p_role IN ('exam_cell', 'admin') AND p_from = 'approved' AND p_to = 'published' THEN TRUE
    WHEN p_role IN ('exam_cell', 'admin') AND p_from = 'published' AND p_to = 'approved' THEN TRUE
    ELSE FALSE
  END;
$$;

REVOKE ALL ON FUNCTION public.assessment_transition_allowed(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assessment_transition_allowed(TEXT, TEXT, TEXT) TO service_role;
