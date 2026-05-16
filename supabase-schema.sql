-- Run this in the Supabase SQL Editor to set up the database schema
-- Supabase project: https://supabase.com/dashboard

-- ── Profiles (extends auth.users) ──
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('admin', 'student')),
  full_name TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Automatically create profile on signup via trigger
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO profiles (id, email, full_name)
  VALUES (NEW.id, NEW.email, COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY definer;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- ── Files metadata ──
CREATE TABLE IF NOT EXISTS files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  file_type TEXT NOT NULL DEFAULT 'other',
  size_bytes BIGINT DEFAULT 0,
  parent_folder TEXT DEFAULT '',
  uploaded_by UUID REFERENCES profiles(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  is_deleted BOOLEAN DEFAULT false
);

-- ── Quizzes ──
CREATE TABLE IF NOT EXISTS quizzes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  created_by UUID REFERENCES profiles(id),
  is_published BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- ── Questions ──
CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  question_type TEXT NOT NULL CHECK (question_type IN ('multiple_choice', 'true_false')),
  question_text TEXT NOT NULL,
  question_order INT NOT NULL DEFAULT 1,
  points INT NOT NULL DEFAULT 1
);

-- ── Options (choices for MCQ) ──
CREATE TABLE IF NOT EXISTS options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  option_text TEXT NOT NULL,
  option_order INT NOT NULL DEFAULT 0,
  is_correct BOOLEAN DEFAULT false
);

-- ── Quiz attempts ──
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id),
  started_at TIMESTAMPTZ DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  score INT DEFAULT 0,
  total_points INT DEFAULT 0,
  is_graded BOOLEAN DEFAULT false
);

-- ── User answers ──
CREATE TABLE IF NOT EXISTS user_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES quiz_attempts(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  selected_option_id UUID REFERENCES options(id),
  is_correct BOOLEAN,
  UNIQUE (attempt_id, question_id)
);

-- ══════════════════════════════════════════════════════
-- RLS Policies
-- ══════════════════════════════════════════════════════

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE files ENABLE ROW LEVEL SECURITY;
ALTER TABLE quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE options ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_answers ENABLE ROW LEVEL SECURITY;

-- profiles: admin reads all, user reads own
CREATE POLICY "Admins can read all profiles" ON profiles
  FOR SELECT USING (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));
CREATE POLICY "Users can read own profile" ON profiles
  FOR SELECT USING (auth.uid() = id);
CREATE POLICY "Users can insert own profile" ON profiles
  FOR INSERT WITH CHECK (auth.uid() = id);
CREATE POLICY "Users can update own profile" ON profiles
  FOR UPDATE USING (auth.uid() = id);

-- files: admin all access, student read non-deleted
CREATE POLICY "Admin full access files" ON files
  USING (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'))
  WITH CHECK (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));
CREATE POLICY "Student read files" ON files
  FOR SELECT USING (is_deleted = false);

-- quizzes: admin all, student read published
CREATE POLICY "Admin full access quizzes" ON quizzes
  USING (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'))
  WITH CHECK (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));
CREATE POLICY "Student read published quizzes" ON quizzes
  FOR SELECT USING (is_published = true);

-- questions: admin all, student read
CREATE POLICY "Admin full access questions" ON questions
  USING (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'))
  WITH CHECK (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));
CREATE POLICY "Student read questions" ON questions
  FOR SELECT USING (true);

-- options: admin all, student read
CREATE POLICY "Admin full access options" ON options
  USING (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'))
  WITH CHECK (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));
CREATE POLICY "Student read options" ON options
  FOR SELECT USING (true);

-- quiz_attempts: student CRUD own, admin read all
CREATE POLICY "Student manage own attempts" ON quiz_attempts
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Admin read all attempts" ON quiz_attempts
  FOR SELECT USING (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));

-- user_answers: student CRUD own, admin read all
CREATE POLICY "Student manage own answers" ON user_answers
  USING (attempt_id IN (SELECT id FROM quiz_attempts WHERE user_id = auth.uid()))
  WITH CHECK (attempt_id IN (SELECT id FROM quiz_attempts WHERE user_id = auth.uid()));
CREATE POLICY "Admin read all answers" ON user_answers
  FOR SELECT USING (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));

-- ══════════════════════════════════════════════════════
-- Storage bucket for course files
-- ══════════════════════════════════════════════════════
-- Create bucket via Supabase Dashboard (name: 'course-files', public: false)
-- Then run storage policies:

-- CREATE POLICY "Admins can upload files" ON storage.objects
--   FOR INSERT WITH CHECK (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));
-- CREATE POLICY "Admins can update files" ON storage.objects
--   FOR UPDATE USING (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));
-- CREATE POLICY "Admins can delete files" ON storage.objects
--   FOR DELETE USING (auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin'));
-- CREATE POLICY "Anyone can read files" ON storage.objects
--   FOR SELECT USING (true);
