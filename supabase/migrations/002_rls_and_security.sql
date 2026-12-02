-- ============================================================================
-- MARQ — Migration 002: Strict Row-Level Security & Atomic Security RPCs
-- ============================================================================
-- Defense-in-depth design:
-- 1. Enable RLS on EVERY table in public schema.
-- 2. Revoke direct table privileges from anon and authenticated PostgREST roles.
--    Because Marq uses custom Brevo/HttpOnly-session auth routed exclusively
--    through server-side Next.js API routes (using SUPABASE_SERVICE_ROLE_KEY),
--    even a leaked anon key CANNOT read or write a single row.
-- 3. Provide atomic SQL functions for OTP consumption & sliding-window rate limits.
-- ============================================================================

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated;', tbl);
  END LOOP;
END $$;

-- Ensure service_role retains full server-side access
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- ----------------------------------------------------------------------------
-- Atomic OTP Verification (prevents TOCTOU race conditions & brute-force)
-- Returns: 'ok', 'invalid', 'expired', 'locked', or 'not_found'
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_and_consume_otp(
  p_email TEXT,
  p_purpose TEXT,
  p_otp_hash TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.auth_otps%ROWTYPE;
BEGIN
  SELECT * INTO v_row
  FROM public.auth_otps
  WHERE email = lower(p_email)
    AND purpose = p_purpose
    AND used_at IS NULL
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  IF v_row.expires_at < now() THEN
    UPDATE public.auth_otps SET used_at = now() WHERE id = v_row.id;
    RETURN 'expired';
  END IF;

  IF v_row.attempts >= v_row.max_attempts THEN
    UPDATE public.auth_otps SET used_at = now() WHERE id = v_row.id;
    RETURN 'locked';
  END IF;

  IF v_row.otp_hash <> p_otp_hash THEN
    UPDATE public.auth_otps
    SET attempts = attempts + 1,
        used_at = CASE WHEN attempts + 1 >= max_attempts THEN now() ELSE NULL END
    WHERE id = v_row.id;
    IF v_row.attempts + 1 >= v_row.max_attempts THEN
      RETURN 'locked';
    END IF;
    RETURN 'invalid';
  END IF;

  -- Mark OTP atomically consumed
  UPDATE public.auth_otps SET used_at = now() WHERE id = v_row.id;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.verify_and_consume_otp(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_and_consume_otp(TEXT, TEXT, TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- Atomic Sliding-Window Rate Limiter
-- Returns TRUE if request is allowed, FALSE if rate-limited
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_bucket_key TEXT,
  p_max_hits INTEGER,
  p_window_seconds INTEGER
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.auth_rate_limits%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  INSERT INTO public.auth_rate_limits (bucket_key, hit_count, window_start, updated_at)
  VALUES (p_bucket_key, 0, v_now, v_now)
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT * INTO v_row
  FROM public.auth_rate_limits
  WHERE bucket_key = p_bucket_key
  FOR UPDATE;

  IF v_row.window_start + make_interval(secs => p_window_seconds) < v_now THEN
    UPDATE public.auth_rate_limits
    SET hit_count = 1, window_start = v_now, updated_at = v_now
    WHERE bucket_key = p_bucket_key;
    RETURN (1 <= p_max_hits);
  END IF;

  IF v_row.hit_count >= p_max_hits THEN
    RETURN FALSE;
  END IF;

  UPDATE public.auth_rate_limits
  SET hit_count = hit_count + 1, updated_at = v_now
  WHERE bucket_key = p_bucket_key;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;
