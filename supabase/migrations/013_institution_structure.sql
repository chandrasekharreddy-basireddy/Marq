-- ============================================================================
-- MARQ — Migration 013: institution structure
-- Schools -> departments -> sections, so an administrator can build the whole
-- institution from the portal instead of from SQL.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_code TEXT NOT NULL REFERENCES public.schools(code) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  head_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (school_code, code)
);

CREATE INDEX IF NOT EXISTS idx_departments_school ON public.departments (school_code);

ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.departments FROM anon, authenticated;
GRANT ALL ON TABLE public.departments TO service_role;

CREATE TABLE IF NOT EXISTS public.sections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  label TEXT NOT NULL,
  strength INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (department_id, label)
);

CREATE INDEX IF NOT EXISTS idx_sections_department ON public.sections (department_id);

ALTER TABLE public.sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sections FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sections FROM anon, authenticated;
GRANT ALL ON TABLE public.sections TO service_role;

-- Optional link from a course offering to the section it belongs to.
ALTER TABLE public.course_offerings
  ADD COLUMN IF NOT EXISTS section_id UUID REFERENCES public.sections(id) ON DELETE SET NULL;

-- An empty installation must be able to bootstrap: no allowlist, no schools.
ALTER TABLE public.staff_allowlist
  ALTER COLUMN school_code DROP NOT NULL;
