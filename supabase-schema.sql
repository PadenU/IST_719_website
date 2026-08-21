-- IST 719 database schema for managed or self-hosted Supabase.
-- Run as the postgres owner. The migration is safe to rerun.

BEGIN;

-- Profiles extend auth.users. Roles are controlled by administrators only.
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('admin', 'student')),
  full_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email)
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Users may edit their display name, but identity and authorization fields
-- remain controlled by Auth and administrators.
CREATE OR REPLACE FUNCTION public.protect_profile_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    NEW.id := OLD.id;
    NEW.email := OLD.email;
    NEW.role := OLD.role;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  file_type TEXT NOT NULL DEFAULT 'other',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  parent_folder TEXT NOT NULL DEFAULT '',
  uploaded_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.quizzes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  created_by UUID REFERENCES public.profiles(id),
  is_published BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  question_type TEXT NOT NULL CHECK (question_type IN ('multiple_choice', 'true_false')),
  question_text TEXT NOT NULL,
  question_order INT NOT NULL DEFAULT 1,
  points INT NOT NULL DEFAULT 1 CHECK (points > 0)
);

CREATE TABLE IF NOT EXISTS public.options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  option_text TEXT NOT NULL,
  option_order INT NOT NULL DEFAULT 0,
  is_correct BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.quiz_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  score INT NOT NULL DEFAULT 0,
  total_points INT NOT NULL DEFAULT 0,
  is_graded BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.user_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES public.quiz_attempts(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  selected_option_id UUID REFERENCES public.options(id),
  is_correct BOOLEAN,
  UNIQUE (attempt_id, question_id)
);

CREATE INDEX IF NOT EXISTS files_parent_folder_idx
  ON public.files (parent_folder) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS questions_quiz_order_idx
  ON public.questions (quiz_id, question_order);
CREATE INDEX IF NOT EXISTS options_question_order_idx
  ON public.options (question_id, option_order);
CREATE INDEX IF NOT EXISTS quiz_attempts_quiz_user_idx
  ON public.quiz_attempts (quiz_id, user_id);
CREATE INDEX IF NOT EXISTS user_answers_attempt_idx
  ON public.user_answers (attempt_id);

-- SECURITY DEFINER avoids recursive RLS when policies check the profile role.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

DROP TRIGGER IF EXISTS protect_profile_update_trigger ON public.profiles;
CREATE TRIGGER protect_profile_update_trigger
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_update();

-- Students receive quiz choices without the is_correct field.
CREATE OR REPLACE FUNCTION public.get_quiz_for_student(p_quiz_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  result JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'quiz', jsonb_build_object(
      'id', q.id,
      'title', q.title,
      'description', q.description
    ),
    'questions', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', question.id,
          'question_type', question.question_type,
          'question_text', question.question_text,
          'question_order', question.question_order,
          'points', question.points,
          'options', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', answer_option.id,
                'option_text', answer_option.option_text,
                'option_order', answer_option.option_order
              ) ORDER BY answer_option.option_order
            )
            FROM public.options AS answer_option
            WHERE answer_option.question_id = question.id
          ), '[]'::jsonb)
        ) ORDER BY question.question_order
      )
      FROM public.questions AS question
      WHERE question.quiz_id = q.id
    ), '[]'::jsonb)
  )
  INTO result
  FROM public.quizzes AS q
  WHERE q.id = p_quiz_id
    AND (q.is_published OR public.is_admin());

  IF result IS NULL THEN
    RAISE EXCEPTION 'Quiz not found or not published' USING ERRCODE = 'P0002';
  END IF;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_quiz_for_student(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_quiz_for_student(UUID) TO authenticated, service_role;

-- Force all student-created attempts to start ungraded with a zero score.
CREATE OR REPLACE FUNCTION public.protect_quiz_attempt_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    NEW.user_id := auth.uid();
    NEW.started_at := now();
    NEW.submitted_at := NULL;
    NEW.score := 0;
    NEW.total_points := 0;
    NEW.is_graded := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_quiz_attempt_insert_trigger ON public.quiz_attempts;
CREATE TRIGGER protect_quiz_attempt_insert_trigger
  BEFORE INSERT ON public.quiz_attempts
  FOR EACH ROW EXECUTE FUNCTION public.protect_quiz_attempt_insert();

-- Validate each answer and prevent clients from writing grading fields.
CREATE OR REPLACE FUNCTION public.protect_user_answer_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  attempt_owner UUID;
  attempt_quiz UUID;
  attempt_submitted_at TIMESTAMPTZ;
  question_quiz UUID;
  option_question UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT public.is_admin() THEN
    NEW.attempt_id := OLD.attempt_id;
    NEW.question_id := OLD.question_id;
  END IF;

  SELECT user_id, quiz_id, submitted_at
  INTO attempt_owner, attempt_quiz, attempt_submitted_at
  FROM public.quiz_attempts
  WHERE id = NEW.attempt_id;

  IF attempt_owner IS NULL THEN
    RAISE EXCEPTION 'Attempt not found';
  END IF;
  IF NOT public.is_admin() AND attempt_owner <> auth.uid() THEN
    RAISE EXCEPTION 'Attempt does not belong to current user' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_admin() AND attempt_submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Submitted attempts cannot be changed' USING ERRCODE = '42501';
  END IF;

  SELECT quiz_id INTO question_quiz
  FROM public.questions
  WHERE id = NEW.question_id;
  IF question_quiz IS DISTINCT FROM attempt_quiz THEN
    RAISE EXCEPTION 'Question does not belong to this quiz';
  END IF;

  SELECT question_id INTO option_question
  FROM public.options
  WHERE id = NEW.selected_option_id;
  IF option_question IS DISTINCT FROM NEW.question_id THEN
    RAISE EXCEPTION 'Option does not belong to this question';
  END IF;

  IF NOT public.is_admin()
     AND COALESCE(current_setting('ist719.server_grading', true), 'false') <> 'true' THEN
    NEW.is_correct := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_user_answer_write_trigger ON public.user_answers;
CREATE TRIGGER protect_user_answer_write_trigger
  BEFORE INSERT OR UPDATE ON public.user_answers
  FOR EACH ROW EXECUTE FUNCTION public.protect_user_answer_write();

-- Grade inside PostgreSQL so clients cannot forge scores or correctness.
CREATE OR REPLACE FUNCTION public.submit_quiz_attempt(p_attempt_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  attempt_owner UUID;
  attempt_quiz UUID;
  existing_submission TIMESTAMPTZ;
  calculated_score INT;
  calculated_total INT;
  result JSONB;
BEGIN
  SELECT user_id, quiz_id, submitted_at
  INTO attempt_owner, attempt_quiz, existing_submission
  FROM public.quiz_attempts
  WHERE id = p_attempt_id
  FOR UPDATE;

  IF attempt_owner IS NULL THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'P0002';
  END IF;
  IF attempt_owner <> auth.uid() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Attempt does not belong to current user' USING ERRCODE = '42501';
  END IF;

  IF existing_submission IS NULL THEN
    -- Transaction-local flag lets the protected trigger distinguish this
    -- SECURITY DEFINER grading write from an untrusted client write.
    PERFORM set_config('ist719.server_grading', 'true', true);

    UPDATE public.user_answers AS ua
    SET is_correct = answer_option.is_correct
    FROM public.options AS answer_option
    WHERE ua.attempt_id = p_attempt_id
      AND answer_option.id = ua.selected_option_id
      AND answer_option.question_id = ua.question_id;

    SELECT COALESCE(sum(points), 0)::INT
    INTO calculated_total
    FROM public.questions
    WHERE quiz_id = attempt_quiz;

    SELECT COALESCE(sum(question.points), 0)::INT
    INTO calculated_score
    FROM public.user_answers AS ua
    JOIN public.questions AS question ON question.id = ua.question_id
    WHERE ua.attempt_id = p_attempt_id AND ua.is_correct = true;

    UPDATE public.quiz_attempts
    SET submitted_at = now(),
        score = calculated_score,
        total_points = calculated_total,
        is_graded = true
    WHERE id = p_attempt_id;
  ELSE
    SELECT score, total_points
    INTO calculated_score, calculated_total
    FROM public.quiz_attempts
    WHERE id = p_attempt_id;
  END IF;

  SELECT jsonb_build_object(
    'score', calculated_score,
    'total_points', calculated_total,
    'percentage', CASE
      WHEN calculated_total > 0 THEN round((calculated_score::NUMERIC / calculated_total) * 100)
      ELSE 0
    END,
    'results', COALESCE(jsonb_agg(
      jsonb_build_object(
        'question_id', question.id,
        'selected_option_id', ua.selected_option_id,
        'correct_option_id', correct_option.id,
        'is_correct', COALESCE(ua.is_correct, false)
      ) ORDER BY question.question_order
    ), '[]'::jsonb)
  )
  INTO result
  FROM public.questions AS question
  LEFT JOIN public.user_answers AS ua
    ON ua.question_id = question.id AND ua.attempt_id = p_attempt_id
  LEFT JOIN LATERAL (
    SELECT answer_option.id
    FROM public.options AS answer_option
    WHERE answer_option.question_id = question.id AND answer_option.is_correct = true
    ORDER BY answer_option.option_order
    LIMIT 1
  ) AS correct_option ON true
  WHERE question.quiz_id = attempt_quiz;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_quiz_attempt(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_quiz_attempt(UUID) TO authenticated, service_role;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_answers ENABLE ROW LEVEL SECURITY;

-- Drop policies from the original prototype and from previous migration runs.
DROP POLICY IF EXISTS "Admins can read all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users can read own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
DROP POLICY IF EXISTS profiles_admin_all ON public.profiles;

CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO authenticated USING (auth.uid() = id);
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);
CREATE POLICY profiles_admin_all ON public.profiles
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin full access files" ON public.files;
DROP POLICY IF EXISTS "Student read files" ON public.files;
DROP POLICY IF EXISTS files_admin_all ON public.files;
DROP POLICY IF EXISTS files_public_read ON public.files;

CREATE POLICY files_admin_all ON public.files
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY files_public_read ON public.files
  FOR SELECT TO anon, authenticated USING (is_deleted = false);

DROP POLICY IF EXISTS "Admin full access quizzes" ON public.quizzes;
DROP POLICY IF EXISTS "Student read published quizzes" ON public.quizzes;
DROP POLICY IF EXISTS quizzes_admin_all ON public.quizzes;
DROP POLICY IF EXISTS quizzes_public_read_published ON public.quizzes;

CREATE POLICY quizzes_admin_all ON public.quizzes
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY quizzes_public_read_published ON public.quizzes
  FOR SELECT TO anon, authenticated USING (is_published = true);

DROP POLICY IF EXISTS "Admin full access questions" ON public.questions;
DROP POLICY IF EXISTS "Student read questions" ON public.questions;
DROP POLICY IF EXISTS questions_admin_all ON public.questions;
CREATE POLICY questions_admin_all ON public.questions
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin full access options" ON public.options;
DROP POLICY IF EXISTS "Student read options" ON public.options;
DROP POLICY IF EXISTS options_admin_all ON public.options;
CREATE POLICY options_admin_all ON public.options
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Student manage own attempts" ON public.quiz_attempts;
DROP POLICY IF EXISTS "Admin read all attempts" ON public.quiz_attempts;
DROP POLICY IF EXISTS attempts_select_own ON public.quiz_attempts;
DROP POLICY IF EXISTS attempts_insert_own ON public.quiz_attempts;
DROP POLICY IF EXISTS attempts_admin_all ON public.quiz_attempts;

CREATE POLICY attempts_select_own ON public.quiz_attempts
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY attempts_insert_own ON public.quiz_attempts
  FOR INSERT TO authenticated WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.quizzes
      WHERE id = quiz_id AND is_published = true
    )
  );
CREATE POLICY attempts_admin_all ON public.quiz_attempts
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Student manage own answers" ON public.user_answers;
DROP POLICY IF EXISTS "Admin read all answers" ON public.user_answers;
DROP POLICY IF EXISTS answers_select_own ON public.user_answers;
DROP POLICY IF EXISTS answers_insert_own ON public.user_answers;
DROP POLICY IF EXISTS answers_update_own ON public.user_answers;
DROP POLICY IF EXISTS answers_admin_all ON public.user_answers;

CREATE POLICY answers_select_own ON public.user_answers
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.quiz_attempts
      WHERE id = attempt_id AND user_id = auth.uid()
    )
  );
CREATE POLICY answers_insert_own ON public.user_answers
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.quiz_attempts
      WHERE id = attempt_id AND user_id = auth.uid() AND submitted_at IS NULL
    )
  );
CREATE POLICY answers_update_own ON public.user_answers
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.quiz_attempts
      WHERE id = attempt_id AND user_id = auth.uid() AND submitted_at IS NULL
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.quiz_attempts
      WHERE id = attempt_id AND user_id = auth.uid() AND submitted_at IS NULL
    )
  );
CREATE POLICY answers_admin_all ON public.user_answers
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.files, public.quizzes TO anon;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.files, public.quizzes,
  public.questions, public.options, public.quiz_attempts, public.user_answers TO authenticated;
GRANT ALL ON public.profiles, public.files, public.quizzes, public.questions,
  public.options, public.quiz_attempts, public.user_answers TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

-- Private bucket with signed downloads. Only admins may mutate objects.
INSERT INTO storage.buckets (id, name, public)
VALUES ('course-files', 'course-files', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "Admins can upload files" ON storage.objects;
DROP POLICY IF EXISTS "Admins can update files" ON storage.objects;
DROP POLICY IF EXISTS "Admins can delete files" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can read files" ON storage.objects;
DROP POLICY IF EXISTS course_files_read ON storage.objects;
DROP POLICY IF EXISTS course_files_admin_insert ON storage.objects;
DROP POLICY IF EXISTS course_files_admin_update ON storage.objects;
DROP POLICY IF EXISTS course_files_admin_delete ON storage.objects;

CREATE POLICY course_files_read ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'course-files');
CREATE POLICY course_files_admin_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'course-files' AND public.is_admin());
CREATE POLICY course_files_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'course-files' AND public.is_admin())
  WITH CHECK (bucket_id = 'course-files' AND public.is_admin());
CREATE POLICY course_files_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'course-files' AND public.is_admin());

COMMIT;
