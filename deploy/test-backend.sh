#!/usr/bin/env bash
set -euo pipefail

supabase_dir="/opt/ist719/supabase"
api_url="${IST719_API_URL:-http://127.0.0.1:8000}"
cd "$supabase_dir"

anon_key="$(sed -n 's/^ANON_KEY=//p' .env)"
test_email="ist719-test-$(date +%s)@example.com"
test_password="Test-$(openssl rand -hex 12)-Aa1!"
quiz_id=""

psql_value() {
  docker exec supabase-db psql -v ON_ERROR_STOP=1 -U postgres -d postgres -Atqc "$1"
}

cleanup() {
  if [[ -n "$quiz_id" ]]; then
    psql_value "DELETE FROM public.quizzes WHERE id = '$quiz_id';" >/dev/null || true
  fi
  psql_value "DELETE FROM auth.users WHERE email = '$test_email';" >/dev/null || true
}
trap cleanup EXIT

psql_value "NOTIFY pgrst, 'reload schema';" >/dev/null
sleep 1

table_count="$(psql_value "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('profiles','files','quizzes','questions','options','quiz_attempts','user_answers');")"
bucket_count="$(psql_value "SELECT count(*) FROM storage.buckets WHERE id='course-files' AND public=false;")"
[[ "$table_count" == "7" ]] || { echo "Expected 7 business tables, found $table_count" >&2; exit 1; }
[[ "$bucket_count" == "1" ]] || { echo "Private course-files bucket is missing" >&2; exit 1; }

quiz_id="$(psql_value "INSERT INTO public.quizzes (title, description, is_published) VALUES ('Deployment test', 'Temporary', true) RETURNING id;")"
question_id="$(psql_value "INSERT INTO public.questions (quiz_id, question_type, question_text, question_order, points) VALUES ('$quiz_id', 'multiple_choice', 'Deployment test question', 1, 1) RETURNING id;")"
correct_option_id="$(psql_value "INSERT INTO public.options (question_id, option_text, option_order, is_correct) VALUES ('$question_id', 'Correct', 1, true) RETURNING id;")"
psql_value "INSERT INTO public.options (question_id, option_text, option_order, is_correct) VALUES ('$question_id', 'Incorrect', 2, false);" >/dev/null

signup_payload="$(jq -nc --arg email "$test_email" --arg password "$test_password" --arg name "Deployment Test" '{email:$email,password:$password,data:{full_name:$name}}')"
signup_response="$(curl -fsS -X POST "$api_url/auth/v1/signup" \
  -H "apikey: $anon_key" \
  -H 'Content-Type: application/json' \
  -d "$signup_payload")"
access_token="$(jq -r '.access_token // empty' <<<"$signup_response")"
user_id="$(jq -r '.user.id // empty' <<<"$signup_response")"
[[ -n "$access_token" && -n "$user_id" ]] || { echo "Auth signup did not return a session" >&2; exit 1; }

profile_role="$(psql_value "SELECT role FROM public.profiles WHERE id='$user_id';")"
[[ "$profile_role" == "student" ]] || { echo "Signup profile trigger failed" >&2; exit 1; }

quiz_response="$(curl -fsS -X POST "$api_url/rest/v1/rpc/get_quiz_for_student" \
  -H "apikey: $anon_key" \
  -H "Authorization: Bearer $access_token" \
  -H 'Content-Type: application/json' \
  -d "{\"p_quiz_id\":\"$quiz_id\"}")"
jq -e '.questions | length == 1' <<<"$quiz_response" >/dev/null
if jq -e '[.. | objects | has("is_correct")] | any' <<<"$quiz_response" >/dev/null; then
  echo "Correct-answer field leaked to the student RPC" >&2
  exit 1
fi

direct_options="$(curl -fsS "$api_url/rest/v1/options?select=*" \
  -H "apikey: $anon_key" \
  -H "Authorization: Bearer $access_token")"
jq -e 'length == 0' <<<"$direct_options" >/dev/null || {
  echo "Student can read the protected options table directly" >&2
  exit 1
}

attempt_response="$(curl -fsS -X POST "$api_url/rest/v1/quiz_attempts?select=*" \
  -H "apikey: $anon_key" \
  -H "Authorization: Bearer $access_token" \
  -H 'Content-Type: application/json' \
  -H 'Prefer: return=representation' \
  -d "{\"quiz_id\":\"$quiz_id\",\"user_id\":\"$user_id\",\"score\":999,\"is_graded\":true}")"
attempt_id="$(jq -r '.[0].id // empty' <<<"$attempt_response")"
jq -e '.[0].score == 0 and .[0].is_graded == false' <<<"$attempt_response" >/dev/null

answer_response="$(curl -fsS -X POST "$api_url/rest/v1/user_answers?on_conflict=attempt_id,question_id&select=*" \
  -H "apikey: $anon_key" \
  -H "Authorization: Bearer $access_token" \
  -H 'Content-Type: application/json' \
  -H 'Prefer: resolution=merge-duplicates,return=representation' \
  -d "{\"attempt_id\":\"$attempt_id\",\"question_id\":\"$question_id\",\"selected_option_id\":\"$correct_option_id\",\"is_correct\":false}")"
jq -e '.[0].is_correct == null' <<<"$answer_response" >/dev/null || {
  echo "Client was able to set an answer grading field" >&2
  exit 1
}

curl -fsS -X PATCH "$api_url/rest/v1/profiles?id=eq.$user_id" \
  -H "apikey: $anon_key" \
  -H "Authorization: Bearer $access_token" \
  -H 'Content-Type: application/json' \
  -d '{"role":"admin"}' >/dev/null
profile_role="$(psql_value "SELECT role FROM public.profiles WHERE id='$user_id';")"
[[ "$profile_role" == "student" ]] || { echo "Student role escalation was possible" >&2; exit 1; }

curl -fsS -X PATCH "$api_url/rest/v1/profiles?id=eq.$user_id" \
  -H "apikey: $anon_key" \
  -H "Authorization: Bearer $access_token" \
  -H 'Content-Type: application/json' \
  -d '{"full_name":"Updated test user"}' >/dev/null
profile_name="$(psql_value "SELECT full_name FROM public.profiles WHERE id='$user_id';")"
[[ "$profile_name" == "Updated test user" ]] || { echo "Student display-name update failed" >&2; exit 1; }

grade_response="$(curl -fsS -X POST "$api_url/rest/v1/rpc/submit_quiz_attempt" \
  -H "apikey: $anon_key" \
  -H "Authorization: Bearer $access_token" \
  -H 'Content-Type: application/json' \
  -d "{\"p_attempt_id\":\"$attempt_id\"}")"
jq -e --arg correct "$correct_option_id" '.score == 1 and .total_points == 1 and .results[0].correct_option_id == $correct' <<<"$grade_response" >/dev/null || {
  echo "Server-side grading returned an unexpected result" >&2
  jq '{score,total_points,percentage,results}' <<<"$grade_response" >&2
  exit 1
}

echo "PASS tables=$table_count bucket=private auth=ok rls=ok grading=server-side"
