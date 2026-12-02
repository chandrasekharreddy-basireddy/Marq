-- ============================================================================
-- MARQ — Migration 004: V2 Power Features
-- Web Push, Semester Freeze/Archive, Anonymous Class Stats, Makeup Flags, Recheck Diff
-- ============================================================================

-- 1. Semester Lifecycle (Freeze & Archive)
CREATE TABLE IF NOT EXISTS public.semesters (
  name TEXT PRIMARY KEY,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at TIMESTAMPTZ,
  locked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.semesters (name, is_locked) VALUES
  ('Fall 2026', FALSE),
  ('Spring 2026', TRUE)
ON CONFLICT (name) DO NOTHING;

-- 2. Opt-in Anonymous Class Distribution on Assessments
ALTER TABLE public.assessments
  ADD COLUMN IF NOT EXISTS show_class_stats BOOLEAN NOT NULL DEFAULT FALSE;

-- 3. Medical / Makeup Exam Flag on Marks
ALTER TABLE public.marks
  ADD COLUMN IF NOT EXISTS is_makeup BOOLEAN NOT NULL DEFAULT FALSE;

-- 4. Score Audit Columns on Recheck Tickets
ALTER TABLE public.recheck_tickets
  ADD COLUMN IF NOT EXISTS previous_score NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS updated_score NUMERIC(6,2);

-- 5. Web Push Subscriptions (Zero Brevo Quota Notifications)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_subs_user ON public.push_subscriptions (user_id);

-- Enforce strict default-deny RLS on new tables
ALTER TABLE public.semesters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.semesters FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.semesters FROM anon, authenticated;
GRANT ALL ON TABLE public.semesters TO service_role;

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_subscriptions FROM anon, authenticated;
GRANT ALL ON TABLE public.push_subscriptions TO service_role;
