-- ============================================================================
-- MARQ — Migration 005: As-Is Uploaded Attendance Snapshots
-- Stores parsed attendance columns verbatim from faculty-uploaded Excel/CSV files.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.attendance_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id UUID NOT NULL REFERENCES public.course_offerings(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  source_filename TEXT NOT NULL,
  columns_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  uploaded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (offering_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_attendance_snapshots_student ON public.attendance_snapshots (student_id);

ALTER TABLE public.attendance_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_snapshots FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.attendance_snapshots FROM anon, authenticated;
GRANT ALL ON TABLE public.attendance_snapshots TO service_role;
