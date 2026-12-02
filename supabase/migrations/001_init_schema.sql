-- ============================================================================
-- MARQ — Sai University Marks & Assessment Portal
-- Migration 001: Core Schema (Custom Brevo Auth + Academic Domain + Audits)
-- Run in Supabase SQL Editor or via Supabase CLI.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. INSTITUTIONAL SCHOOLS (All 8 Official Sai University Schools)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.schools (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email_subdomain TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. CUSTOM AUTHENTICATION & AUTHORIZATION (Brevo + Domain-Locked)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'faculty', 'admin')),
  school_code TEXT REFERENCES public.schools(code) ON DELETE SET NULL,
  password_hash TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Pre-authorized faculty/admin emails (prevents self-assigned privilege escalation at signup)
CREATE TABLE IF NOT EXISTS public.staff_allowlist (
  email TEXT PRIMARY KEY CHECK (email = lower(email)),
  assigned_role TEXT NOT NULL CHECK (assigned_role IN ('faculty', 'admin')),
  school_code TEXT REFERENCES public.schools(code) ON DELETE SET NULL,
  department TEXT,
  added_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Hashed 6-digit OTP codes (never store plaintext OTPs!)
CREATE TABLE IF NOT EXISTS public.auth_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL CHECK (email = lower(email)),
  purpose TEXT NOT NULL CHECK (purpose IN ('signup_verify', 'password_reset')),
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_auth_otps_lookup ON public.auth_otps (email, purpose, created_at DESC);

-- Opaque server-side sessions (stored as SHA-256 hash; HttpOnly cookie holds raw token)
CREATE TABLE IF NOT EXISTS public.user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  ip_address TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON public.user_sessions (user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON public.user_sessions (expires_at);

-- Sliding-window rate limiter (per IP & per email for OTP/login abuse protection)
CREATE TABLE IF NOT EXISTS public.auth_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 1,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Brevo Email Outbox (tracks quota usage, delivery status, and failure diagnostics)
CREATE TABLE IF NOT EXISTS public.email_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_email TEXT NOT NULL,
  template_type TEXT NOT NULL CHECK (template_type IN ('signup_otp', 'password_reset_otp', 'marks_published', 'recheck_update')),
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  provider_message_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_email_outbox_date ON public.email_outbox (created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. 3-STAGE STUDENT IDENTITY & ROSTER
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES public.users(id) ON DELETE SET NULL,
  email TEXT UNIQUE CHECK (email IS NULL OR email = lower(email)),
  full_name TEXT NOT NULL,
  school_code TEXT NOT NULL REFERENCES public.schools(code),
  batch_year INTEGER NOT NULL,
  -- Three-stage Sai University student identity progression
  application_no TEXT UNIQUE,
  provisional_no TEXT UNIQUE,
  prn TEXT UNIQUE,
  theory_section TEXT, -- e.g. 'Sec 1' .. 'Sec 7'
  lab_section TEXT,    -- e.g. 'Lab Sec 1' .. 'Lab Sec 8' (supports shared Lab Sec 8)
  eta_group TEXT,      -- e.g. 'ETA-1', 'ETA-2', 'ETA-3'
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT students_at_least_one_id CHECK (
    application_no IS NOT NULL OR provisional_no IS NOT NULL OR prn IS NOT NULL OR email IS NOT NULL
  )
);
CREATE INDEX IF NOT EXISTS idx_students_school_batch ON public.students (school_code, batch_year);
CREATE INDEX IF NOT EXISTS idx_students_prn ON public.students (prn);
CREATE INDEX IF NOT EXISTS idx_students_prov ON public.students (provisional_no);
CREATE INDEX IF NOT EXISTS idx_students_app ON public.students (application_no);

-- ----------------------------------------------------------------------------
-- 4. COURSES, OFFERINGS (THEORY / LAB / CROSS-SCHOOL ELECTIVES) & ENROLLMENTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  school_code TEXT NOT NULL REFERENCES public.schools(code),
  credits NUMERIC(3,1) NOT NULL DEFAULT 4.0,
  course_type TEXT NOT NULL DEFAULT 'core' CHECK (course_type IN ('core', 'lab', 'elective_eta', 'open_elective')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.course_offerings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  semester TEXT NOT NULL,           -- e.g. 'Fall 2026', 'Spring 2027'
  section_label TEXT NOT NULL,      -- e.g. 'Theory Sec 2', 'Lab Sec 8', 'ETA-1'
  section_kind TEXT NOT NULL CHECK (section_kind IN ('theory', 'lab', 'elective')),
  faculty_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  is_cross_school BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_id, semester, section_label)
);
CREATE INDEX IF NOT EXISTS idx_offerings_faculty ON public.course_offerings (faculty_user_id);

CREATE TABLE IF NOT EXISTS public.enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  offering_id UUID NOT NULL REFERENCES public.course_offerings(id) ON DELETE CASCADE,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, offering_id)
);
CREATE INDEX IF NOT EXISTS idx_enrollments_student ON public.enrollments (student_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_offering ON public.enrollments (offering_id);

-- ----------------------------------------------------------------------------
-- 5. ASSESSMENTS, MARKS (DRAFT / PUBLISHED) & RECHECK TICKETS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id UUID NOT NULL REFERENCES public.course_offerings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  component_type TEXT NOT NULL CHECK (component_type IN ('quiz', 'assignment', 'lab', 'midsem', 'endsem', 'project', 'continuous')),
  max_marks NUMERIC(6,2) NOT NULL CHECK (max_marks > 0),
  weightage_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (weightage_pct >= 0 AND weightage_pct <= 100),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at TIMESTAMPTZ,
  published_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (offering_id, title)
);
CREATE INDEX IF NOT EXISTS idx_assessments_offering_status ON public.assessments (offering_id, status);

CREATE TABLE IF NOT EXISTS public.marks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  score NUMERIC(6,2),
  attendance_status TEXT NOT NULL DEFAULT 'present' CHECK (attendance_status IN ('present', 'absent', 'exempt', 'pending')),
  remarks TEXT,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (assessment_id, student_id),
  CONSTRAINT marks_score_non_negative CHECK (score IS NULL OR score >= 0)
);
CREATE INDEX IF NOT EXISTS idx_marks_student ON public.marks (student_id);
CREATE INDEX IF NOT EXISTS idx_marks_assessment ON public.marks (assessment_id);

CREATE TABLE IF NOT EXISTS public.recheck_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mark_id UUID NOT NULL REFERENCES public.marks(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 10 AND 1000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'resolved_updated', 'resolved_unchanged', 'rejected')),
  faculty_response TEXT,
  resolved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_recheck_student ON public.recheck_tickets (student_id);
CREATE INDEX IF NOT EXISTS idx_recheck_mark ON public.recheck_tickets (mark_id);

-- ----------------------------------------------------------------------------
-- 6. AUDIT LOGS (UPLOAD TRACEABILITY + SECURITY EVENTS)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.upload_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id UUID NOT NULL REFERENCES public.course_offerings(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  filename TEXT NOT NULL,
  archetype_detected TEXT NOT NULL,
  total_rows INTEGER NOT NULL DEFAULT 0,
  matched_rows INTEGER NOT NULL DEFAULT 0,
  unmatched_rows INTEGER NOT NULL DEFAULT 0,
  updated_cells INTEGER NOT NULL DEFAULT 0,
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.security_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  target_ref TEXT,
  ip_address TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_security_audit_date ON public.security_audit_logs (created_at DESC);
