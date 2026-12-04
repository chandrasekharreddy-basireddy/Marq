-- ============================================================================
-- MARQ — Migration 009: Marks workflow, deadlines, withheld status, mark history
-- Implements the DRAFT -> SUBMITTED -> APPROVED -> PUBLISHED chain from the SRS,
-- with dual control: faculty submit, the Dean approves, the Exam Cell publishes.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Workflow state on each assessment
-- ---------------------------------------------------------------------------
ALTER TABLE public.assessments
  ADD COLUMN IF NOT EXISTS workflow_state TEXT NOT NULL DEFAULT 'draft'
    CHECK (workflow_state IN ('draft', 'submitted', 'approved', 'published', 'rejected')),
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS submitted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS published_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS submission_deadline TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS moderation_note TEXT;

-- Existing rows follow the status column they already have.
UPDATE public.assessments
   SET workflow_state = CASE WHEN status = 'published' THEN 'published' ELSE 'draft' END
 WHERE workflow_state = 'draft' AND status = 'published';

CREATE INDEX IF NOT EXISTS idx_assessments_workflow
  ON public.assessments (offering_id, workflow_state);

-- ---------------------------------------------------------------------------
-- 2. Withheld marks ("WH") — a published result can be held back per student
-- ---------------------------------------------------------------------------
ALTER TABLE public.marks DROP CONSTRAINT IF EXISTS marks_attendance_status_check;
ALTER TABLE public.marks
  ADD CONSTRAINT marks_attendance_status_check
  CHECK (attendance_status IN ('present', 'absent', 'exempt', 'pending', 'withheld'));

-- ---------------------------------------------------------------------------
-- 3. Append-only mark history — every change keeps its previous value
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.marks_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mark_id UUID NOT NULL,
  assessment_id UUID NOT NULL,
  student_id UUID NOT NULL,
  old_score NUMERIC,
  new_score NUMERIC,
  old_status TEXT,
  new_status TEXT,
  changed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_marks_history_mark ON public.marks_history (mark_id, changed_at DESC);

ALTER TABLE public.marks_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marks_history FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.marks_history FROM anon, authenticated;
GRANT ALL ON TABLE public.marks_history TO service_role;

CREATE OR REPLACE FUNCTION public.record_mark_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.score IS NOT DISTINCT FROM OLD.score
     AND NEW.attendance_status IS NOT DISTINCT FROM OLD.attendance_status THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.marks_history (
    mark_id, assessment_id, student_id, old_score, new_score,
    old_status, new_status, changed_by
  ) VALUES (
    NEW.id,
    NEW.assessment_id,
    NEW.student_id,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.score ELSE NULL END,
    NEW.score,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.attendance_status ELSE NULL END,
    NEW.attendance_status,
    NEW.updated_by
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_marks_history ON public.marks;
CREATE TRIGGER trg_marks_history
  AFTER INSERT OR UPDATE ON public.marks
  FOR EACH ROW EXECUTE FUNCTION public.record_mark_history();

REVOKE ALL ON FUNCTION public.record_mark_history() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Locked result snapshots — a published SGPA must never drift afterwards
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.course_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  offering_id UUID NOT NULL REFERENCES public.course_offerings(id) ON DELETE CASCADE,
  semester TEXT NOT NULL,
  pct NUMERIC,
  grade TEXT,
  grade_points NUMERIC,
  credits NUMERIC NOT NULL DEFAULT 0,
  is_complete BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  UNIQUE (student_id, offering_id)
);

CREATE INDEX IF NOT EXISTS idx_course_results_student ON public.course_results (student_id, semester);

ALTER TABLE public.course_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_results FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.course_results FROM anon, authenticated;
GRANT ALL ON TABLE public.course_results TO service_role;

CREATE TABLE IF NOT EXISTS public.semester_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  semester TEXT NOT NULL,
  sgpa NUMERIC,
  credits_earned NUMERIC NOT NULL DEFAULT 0,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at TIMESTAMPTZ,
  UNIQUE (student_id, semester)
);

ALTER TABLE public.semester_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.semester_results FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.semester_results FROM anon, authenticated;
GRANT ALL ON TABLE public.semester_results TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Who may move an assessment between states
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assessment_transition_allowed(
  p_from TEXT,
  p_to TEXT,
  p_role TEXT
) RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    -- faculty submit their own work, and may pull it back before approval
    WHEN p_role IN ('faculty', 'ta') AND p_from = 'draft' AND p_to = 'submitted' THEN TRUE
    WHEN p_role IN ('faculty', 'ta') AND p_from = 'submitted' AND p_to = 'draft' THEN TRUE
    -- the Dean approves, or sends it back
    WHEN p_role IN ('hod', 'admin') AND p_from = 'submitted' AND p_to = 'approved' THEN TRUE
    WHEN p_role IN ('hod', 'admin') AND p_from = 'approved' AND p_to = 'rejected' THEN TRUE
    -- only the exam cell (or an admin) publishes, unpublishes or reopens
    WHEN p_role IN ('exam_cell', 'admin') AND p_from = 'approved' AND p_to = 'published' THEN TRUE
    WHEN p_role IN ('exam_cell', 'admin') AND p_from = 'published' AND p_to = 'approved' THEN TRUE
    ELSE FALSE
  END;
$$;

REVOKE ALL ON FUNCTION public.assessment_transition_allowed(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assessment_transition_allowed(TEXT, TEXT, TEXT) TO service_role;
