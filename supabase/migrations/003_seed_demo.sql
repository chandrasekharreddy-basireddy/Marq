-- ============================================================================
-- MARQ — Migration 003: Official Sai University Schools & Initial Seed
-- ============================================================================

INSERT INTO public.schools (code, name, email_subdomain) VALUES
  ('SCDS',  'School of Computing and Data Science', 'scds'),
  ('SoAI',  'School of Artificial Intelligence',    'soai'),
  ('SAS',   'School of Arts and Sciences',          'sas'),
  ('SoB',   'School of Business',                   'sob'),
  ('SoT',   'School of Technology',                 'sot'),
  ('Law',   'School of Law',                        'law'),
  ('Media', 'School of Media',                      'media'),
  ('SAHS',  'School of Allied Health Sciences',     'sahs')
ON CONFLICT (code) DO NOTHING;

-- Example: Pre-authorize your first Admin & Faculty emails before they sign up.
-- Replace with real Sai University emails before deploying to production!
INSERT INTO public.staff_allowlist (email, assigned_role, school_code, department) VALUES
  ('registrar@saiuniversity.edu.in', 'admin', NULL, 'Office of the Registrar'),
  ('dean.scds@saiuniversity.edu.in', 'faculty', 'SCDS', 'Computing & Data Science')
ON CONFLICT (email) DO NOTHING;

-- Sample Courses (Batch 2029)
INSERT INTO public.courses (code, title, school_code, credits, course_type) VALUES
  ('CS201',  'Design & Analysis of Algorithms (Lab)', 'SCDS', 2.0, 'lab'),
  ('CS204',  'Foundations of Data Engineering',       'SCDS', 4.0, 'core'),
  ('CS208',  'Web Application Development',           'SCDS', 4.0, 'core'),
  ('ETA102', 'Ethics, Technology & Aesthetics',       'SAS',  3.0, 'elective_eta'),
  ('AI201',  'Machine Learning Foundations',          'SoAI', 4.0, 'core')
ON CONFLICT (code) DO NOTHING;
