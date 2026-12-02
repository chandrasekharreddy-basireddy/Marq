-- ============================================================================
-- MARQ — Migration 006: V3 Power Features
-- Scoped TA Role (draft uploads only, no publish/recheck) + Faculty Grade Curves
-- ============================================================================

-- Expand role checks to include 'ta'
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check CHECK (role IN ('student', 'ta', 'faculty', 'admin'));

ALTER TABLE public.staff_allowlist DROP CONSTRAINT IF EXISTS staff_allowlist_assigned_role_check;
ALTER TABLE public.staff_allowlist ADD CONSTRAINT staff_allowlist_assigned_role_check CHECK (assigned_role IN ('ta', 'faculty', 'admin'));

-- Explicit TA-to-Course-Offering assignment table (least privilege)
CREATE TABLE IF NOT EXISTS public.offering_tas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id UUID NOT NULL REFERENCES public.course_offerings(id) ON DELETE CASCADE,
  ta_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (offering_id, ta_user_id)
);

-- Faculty Relative Grading Curve Cutoffs per Offering
CREATE TABLE IF NOT EXISTS public.grade_curves (
  offering_id UUID PRIMARY KEY REFERENCES public.course_offerings(id) ON DELETE CASCADE,
  cutoffs_json JSONB NOT NULL, -- e.g. {"O":90,"A+":82,"A":74,"A-":66,"B+":58,"B":50,"C":40}
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.offering_tas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offering_tas FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.offering_tas FROM anon, authenticated;
GRANT ALL ON TABLE public.offering_tas TO service_role;

ALTER TABLE public.grade_curves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grade_curves FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.grade_curves FROM anon, authenticated;
GRANT ALL ON TABLE public.grade_curves TO service_role;
