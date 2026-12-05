-- ============================================================================
-- MARQ — Migration 017: queued email
-- Publishing used to send up to 100 emails sequentially inside a 60-second
-- budget; every student past that received only an in-app notice. Mail is now
-- queued and drained by a cron job, so a 400-student publish costs one insert.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.email_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email TEXT NOT NULL,
  to_name TEXT,
  template_type TEXT NOT NULL,
  subject TEXT NOT NULL,
  html TEXT NOT NULL,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed')),
  attempts INT NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_email_queue_pending
  ON public.email_queue (status, created_at)
  WHERE status = 'pending';

ALTER TABLE public.email_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_queue FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_queue FROM anon, authenticated;
GRANT ALL ON TABLE public.email_queue TO service_role;
