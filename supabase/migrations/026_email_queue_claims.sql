-- ============================================================================
-- MARQ — Migration 026: email queue claims
-- The drain moves a row to 'sending' before it calls the provider, but it only
-- ever selected 'pending'. A run killed at the 60-second limit (40 rows × a
-- 10-second timeout is 400 seconds) left every row it had touched in 'sending'
-- forever: never sent, never retried, and invisible to the next run.
-- `claimed_at` lets a stale claim be recognised and picked up again.
-- ============================================================================

ALTER TABLE public.email_queue
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ;

-- Rows a previous run claimed and never finished, ordered by when they were
-- claimed. The drain looks for these once a minute.
CREATE INDEX IF NOT EXISTS idx_email_queue_stale_claims
  ON public.email_queue (claimed_at)
  WHERE status = 'sending';
