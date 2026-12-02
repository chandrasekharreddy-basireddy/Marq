-- ============================================================================
-- MARQ — Migration 007: Academic Workflows
-- Co-teaching, attendance arithmetic, recheck deadlines & timeline,
-- in-app notifications, and oversight roles (HOD / Exam Cell).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Oversight roles
--    hod        — read-only oversight of their own school + semester freeze
--    exam_cell  — read-only oversight of every school, roster import, staff list
-- ----------------------------------------------------------------------------
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
  CHECK (role IN ('student', 'ta', 'faculty', 'admin', 'hod', 'exam_cell'));

ALTER TABLE public.staff_allowlist DROP CONSTRAINT IF EXISTS staff_allowlist_assigned_role_check;
ALTER TABLE public.staff_allowlist ADD CONSTRAINT staff_allowlist_assigned_role_check
  CHECK (assigned_role IN ('ta', 'faculty', 'admin', 'hod', 'exam_cell'));

-- ----------------------------------------------------------------------------
-- 2. Co-teaching: any number of instructors per offering
--    course_offerings.faculty_user_id stays as the owning instructor.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.offering_faculty (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id UUID NOT NULL REFERENCES public.course_offerings(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role_in_offering TEXT NOT NULL DEFAULT 'co_instructor'
    CHECK (role_in_offering IN ('owner', 'co_instructor')),
  added_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (offering_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_offering_faculty_user ON public.offering_faculty (user_id);

ALTER TABLE public.offering_faculty ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offering_faculty FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.offering_faculty FROM anon, authenticated;
GRANT ALL ON TABLE public.offering_faculty TO service_role;

-- Backfill: every existing offering owner becomes an explicit owner row.
INSERT INTO public.offering_faculty (offering_id, user_id, role_in_offering)
SELECT id, faculty_user_id, 'owner'
FROM public.course_offerings
WHERE faculty_user_id IS NOT NULL
ON CONFLICT (offering_id, user_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Attendance arithmetic on uploaded snapshots
--    The raw columns stay in columns_json; these are the computed numbers.
-- ----------------------------------------------------------------------------
ALTER TABLE public.attendance_snapshots
  ADD COLUMN IF NOT EXISTS classes_held INTEGER,
  ADD COLUMN IF NOT EXISTS classes_attended INTEGER,
  ADD COLUMN IF NOT EXISTS attendance_pct NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS threshold_pct NUMERIC(5,2) NOT NULL DEFAULT 75;

CREATE INDEX IF NOT EXISTS idx_attendance_pct
  ON public.attendance_snapshots (offering_id, attendance_pct);

-- ----------------------------------------------------------------------------
-- 4. Recheck deadlines and a visible status timeline
-- ----------------------------------------------------------------------------
ALTER TABLE public.assessments
  ADD COLUMN IF NOT EXISTS recheck_closes_at TIMESTAMPTZ;

-- Existing published assessments get a window starting from their publish time.
UPDATE public.assessments
SET recheck_closes_at = COALESCE(published_at, now()) + INTERVAL '7 days'
WHERE status = 'published' AND recheck_closes_at IS NULL;

CREATE TABLE IF NOT EXISTS public.recheck_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES public.recheck_tickets(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  event TEXT NOT NULL CHECK (event IN ('submitted', 'viewed', 'resolved_updated', 'resolved_unchanged', 'rejected')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_recheck_events_ticket ON public.recheck_events (ticket_id, created_at);

ALTER TABLE public.recheck_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recheck_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.recheck_events FROM anon, authenticated;
GRANT ALL ON TABLE public.recheck_events TO service_role;

-- Backfill one 'submitted' event per existing ticket so every ticket has a timeline.
INSERT INTO public.recheck_events (ticket_id, actor_user_id, event, created_at)
SELECT t.id, NULL, 'submitted', t.created_at
FROM public.recheck_tickets t
WHERE NOT EXISTS (SELECT 1 FROM public.recheck_events e WHERE e.ticket_id = t.id);

-- ----------------------------------------------------------------------------
-- 5. In-app notifications (the bell). Email and push are sent from the same
--    trigger, this table is what the UI reads.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('marks_published', 'recheck_update', 'attendance_alert', 'system')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user
  ON public.notifications (user_id, read_at, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notifications FROM anon, authenticated;
GRANT ALL ON TABLE public.notifications TO service_role;

-- ----------------------------------------------------------------------------
-- 6. Grade curves: allow the two extra letter grades the transcript uses
--    (P is already there; nothing to change — kept as a marker for readers)
-- ----------------------------------------------------------------------------
COMMENT ON TABLE public.grade_curves IS
  'Per-offering cutoffs. Keys: O, A+, A, B+, B, C, P. See src/lib/academics/curveEngine.ts';
