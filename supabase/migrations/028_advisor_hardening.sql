-- ============================================================================
-- MARQ — Migration 028: Supabase advisor hardening
-- ============================================================================
-- 1. Revoke public RPC EXECUTE on trigger function ensure_semester_exists()
--    so anon/authenticated callers cannot invoke it directly via PostgREST.
-- 2. Pin search_path = public on all 7 mutable-search-path functions flagged
--    by the Supabase security advisor.
-- ============================================================================

REVOKE ALL ON FUNCTION public.ensure_semester_exists() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.assessment_transition_allowed(text, text, text) SET search_path = public;
ALTER FUNCTION public.guard_mark_enrolment() SET search_path = public;
ALTER FUNCTION public.guard_mark_range() SET search_path = public;
ALTER FUNCTION public.guard_marks_attribution() SET search_path = public;
ALTER FUNCTION public.guard_student_identity() SET search_path = public;
ALTER FUNCTION public.offering_plan_total(uuid) SET search_path = public;
ALTER FUNCTION public.touch_updated_at() SET search_path = public;
