-- ============================================================================
-- MARQ — Migration 012: assessment groups ("best 2 of 3 quizzes = 15%")
-- A group carries ONE weight for the whole semester. Inside it, the best N
-- marks are selected and averaged. Groups must total 100% for the course.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.assessment_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id UUID NOT NULL REFERENCES public.course_offerings(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  /** Share of the course's 100%, entered once for the whole group. */
  weight_pct NUMERIC NOT NULL CHECK (weight_pct >= 0 AND weight_pct <= 100),
  /** How many of the group's assessments count. Defaults to all of them. */
  best_of_n INTEGER CHECK (best_of_n IS NULL OR best_of_n > 0),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (offering_id, name)
);

CREATE INDEX IF NOT EXISTS idx_assessment_groups_offering
  ON public.assessment_groups (offering_id, position);

ALTER TABLE public.assessment_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessment_groups FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.assessment_groups FROM anon, authenticated;
GRANT ALL ON TABLE public.assessment_groups TO service_role;

ALTER TABLE public.assessments
  ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES public.assessment_groups(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_assessments_group ON public.assessments (group_id);

-- ---------------------------------------------------------------------------
-- The plan is only valid when the groups add up to 100.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.offering_plan_total(p_offering UUID)
RETURNS NUMERIC
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(SUM(weight_pct), 0)
    FROM public.assessment_groups
   WHERE offering_id = p_offering;
$$;

REVOKE ALL ON FUNCTION public.offering_plan_total(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.offering_plan_total(UUID) TO service_role;
