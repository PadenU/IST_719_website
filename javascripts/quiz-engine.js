(function () {
  'use strict';

  // ── Public API ──
  window.QuizEngine = {
    renderQuizList,
    renderQuizPlayer,
    renderQuizCreator,
    renderQuizStats,
  };

  function sb() { return window.supabase; }

  // ═══════════════════════════════════════════
  // STUDENT: Quiz listing
  // ═══════════════════════════════════════════
  async function renderQuizList(containerId) {
    var container = document.getElementById(containerId);
    if (!container) return;

    var { data: quizzes, error } = await sb()
      .from('quizzes')
      .select('*')
      .eq('is_published', true)
      .order('created_at', { ascending: false });

    if (error) {
      container.innerHTML = '<p>Failed to load quizzes.</p>';
      return;
    }
    if (!quizzes.length) {
      container.innerHTML = '<p>No quizzes available yet.</p>';
      return;
    }

    var user = await Auth.getUser();
    var userId = user ? user.id : null;

    container.innerHTML = quizzes.map(function (q) {
      return '<div class="question-card">' +
        '<h3>' + escapeHtml(q.title) + '</h3>' +
        '<p>' + escapeHtml(q.description || '') + '</p>' +
        '<a href="/quiz/take/?quiz_id=' + q.id + '" class="md-button md-button--primary">Take Quiz</a>' +
        '</div>';
    }).join('');
  }

  // ═══════════════════════════════════════════
  // STUDENT: Quiz player + server-side grader
  // ═══════════════════════════════════════════
  async function renderQuizPlayer(containerId) {
    var container = document.getElementById(containerId);
    if (!container) return;

    var authed = await Auth.requireAuth();
    if (!authed) return;

    var user = await Auth.getUser();
    var params = new URLSearchParams(window.location.search);
    var quizId = params.get('quiz_id');
    if (!quizId) { container.innerHTML = '<p>No quiz specified.</p>'; return; }

    // This RPC intentionally omits options.is_correct. Correct answers never
    // reach the browser until the server has finalized the attempt.
    var { data: quizPayload, error: quizError } = await sb()
      .rpc('get_quiz_for_student', { p_quiz_id: quizId });
    if (quizError || !quizPayload) {
      container.innerHTML = '<p>Quiz not found or unavailable.</p>';
      return;
    }

    var quiz = quizPayload.quiz;
    var questions = quizPayload.questions || [];

    var totalPoints = questions.reduce(function (s, q) { return s + q.points; }, 0);
    var currentIdx = 0;
    var answers = {};
    var attemptId = null;

    // Create attempt
    var { data: attempt, error: attemptError } = await sb().from('quiz_attempts').insert({
      quiz_id: quizId,
      user_id: user.id,
      started_at: new Date().toISOString(),
    }).select().single();
    if (attemptError || !attempt) {
      container.innerHTML = '<p>Could not start this quiz. Please try again.</p>';
      return;
    }
    attemptId = attempt.id;

    document.querySelector('h1').textContent = quiz.title;

    renderQuestion(currentIdx);

    function renderQuestion(idx) {
      if (idx >= questions.length) {
        showResults();
        return;
      }

      var q = questions[idx];
      var progress = Math.round((idx / questions.length) * 100);

      container.innerHTML =
        '<div class="quiz-player">' +
        '<div class="quiz-progress">' +
        '<span>' + (idx + 1) + ' / ' + questions.length + '</span>' +
        '<div class="bar"><div class="bar-fill" style="width:' + progress + '%"></div></div>' +
        '</div>' +
        '<div class="quiz-question">' +
        '<div class="q-text">' + escapeHtml(q.question_text) + ' <small>(' + q.points + ' pt' + (q.points > 1 ? 's' : '') + ')</small></div>' +
        q.options.map(function (o) {
          var selected = answers[q.id] === o.id;
          return '<div class="q-option' + (selected ? ' selected' : '') + '" data-opt-id="' + o.id + '">' + escapeHtml(o.option_text) + '</div>';
        }).join('') +
        '</div>' +
        '<div style="display:flex;gap:1rem;justify-content:space-between">' +
        (idx > 0 ? '<button id="quiz-prev" class="md-button">Back</button>' : '<span></span>') +
        (idx < questions.length - 1
          ? '<button id="quiz-next" class="md-button md-button--primary">Next</button>'
          : '<button id="quiz-submit" class="md-button md-button--primary">Submit</button>') +
        '</div>' +
        '</div>';

      // Option click
      container.querySelectorAll('.q-option').forEach(function (el) {
        el.addEventListener('click', function () {
          container.querySelectorAll('.q-option').forEach(function (e) { e.classList.remove('selected'); });
          el.classList.add('selected');
          answers[q.id] = el.dataset.optId;
          saveAnswer(q.id, el.dataset.optId);
        });
      });

      if (document.getElementById('quiz-prev')) {
        document.getElementById('quiz-prev').addEventListener('click', function () { currentIdx--; renderQuestion(currentIdx); });
      }
      if (document.getElementById('quiz-next')) {
        document.getElementById('quiz-next').addEventListener('click', function () { currentIdx++; renderQuestion(currentIdx); });
      }
      if (document.getElementById('quiz-submit')) {
        document.getElementById('quiz-submit').addEventListener('click', function () { showResults(); });
      }
    }

    async function saveAnswer(questionId, optionId) {
      var { error } = await sb().from('user_answers').upsert({
        attempt_id: attemptId,
        question_id: questionId,
        selected_option_id: optionId,
      }, { onConflict: 'attempt_id,question_id' });
      if (error) Auth.toast('Could not save answer: ' + error.message, 'error');
    }

    async function showResults() {
      if (!confirm('Submit your quiz? You cannot change your answers after submission.')) return;

      var { data: grade, error: gradeError } = await sb()
        .rpc('submit_quiz_attempt', { p_attempt_id: attemptId });
      if (gradeError || !grade) {
        Auth.toast('Submission failed: ' + (gradeError ? gradeError.message : 'Unknown error'), 'error');
        return;
      }

      var score = grade.score || 0;
      totalPoints = grade.total_points || totalPoints;
      var gradeRows = grade.results || [];
      var results = questions.map(function (q) {
        var row = gradeRows.find(function (r) { return r.question_id === q.id; }) || {};
        return {
          question: q,
          selectedOptionId: row.selected_option_id || null,
          correctOptionId: row.correct_option_id || null,
          isCorrect: !!row.is_correct,
        };
      });

      // Render results
      var pct = Math.round((score / totalPoints) * 100);
      var gradeColor = pct >= 80 ? '#4caf50' : pct >= 60 ? '#ff9800' : '#f44336';

      container.innerHTML =
        '<div class="quiz-player">' +
        '<div class="quiz-result">' +
        '<h2>Quiz Submitted!</h2>' +
        '<div class="score-circle" style="border:4px solid ' + gradeColor + ';color:' + gradeColor + '">' + pct + '%</div>' +
        '<p><strong>' + score + ' / ' + totalPoints + ' points</strong></p>' +
        '</div>' +
        '<h3>Review</h3>' +
        results.map(function (r, idx) {
          return '<div class="quiz-question">' +
            '<div class="q-text">' + (idx + 1) + '. ' + escapeHtml(r.question.question_text) +
            ' <small>(' + r.question.points + ' pts)</small>' +
            (r.isCorrect ? ' ✅' : ' ❌') + '</div>' +
            r.question.options.map(function (o) {
              var cls = '';
              if (o.id === r.correctOptionId) cls = ' correct';
              if (o.id === r.selectedOptionId && o.id !== r.correctOptionId) cls = ' incorrect';
              return '<div class="q-option' + cls + '">' + escapeHtml(o.option_text) +
                (o.id === r.correctOptionId ? ' ← Correct' : '') + '</div>';
            }).join('') +
            '</div>';
        }).join('') +
        '<p style="text-align:center;margin-top:2rem"><a href="/quizzes/" class="md-button md-button--primary">Back to Quizzes</a></p>' +
        '</div>';
    }
  }

  // ═══════════════════════════════════════════
  // ADMIN: Quiz creator
  // ═══════════════════════════════════════════
  async function renderQuizCreator(containerId) {
    var container = document.getElementById(containerId);
    if (!container) return;

    var admin = await Auth.requireAdmin();
    if (!admin) return;

    var editingId = (new URLSearchParams(window.location.search)).get('edit');

    var quiz = { title: '', description: '', is_published: false };
    var questions = [];
    var savedQuizId = null;

    if (editingId) {
      var { data } = await sb().from('quizzes').select('*').eq('id', editingId).single();
      if (data) quiz = data;
      var { data: qs } = await sb().from('questions').select('*, options(*)').eq('quiz_id', editingId).order('question_order');
      questions = qs || [];
      savedQuizId = editingId;
    }

    renderStep(1);

    function renderStep(step) {
      container.innerHTML = '<div class="quiz-wizard">' +
        '<div class="step ' + (step === 1 ? 'active' : '') + '" id="step-1">' +
        '<h2>Step 1: Quiz Details</h2>' +
        '<label>Title<input type="text" id="qz-title" class="md-input" value="' + escapeHtml(quiz.title) + '"></label>' +
        '<label>Description<textarea id="qz-desc" class="md-input" rows="3">' + escapeHtml(quiz.description || '') + '</textarea></label>' +
        '<br><button id="qz-step1-next" class="md-button md-button--primary">Next: Add Questions</button>' +
        '</div>' +

        '<div class="step ' + (step === 2 ? 'active' : '') + '" id="step-2">' +
        '<h2>Step 2: Questions</h2>' +
        '<div id="qz-questions"></div>' +
        '<button id="qz-add-mcq" class="md-button">+ Add Multiple Choice</button> ' +
        '<button id="qz-add-tf" class="md-button">+ Add True/False</button>' +
        '<br><br><button id="qz-step2-back" class="md-button">Back</button> ' +
        '<button id="qz-step2-next" class="md-button md-button--primary">Next: Review</button>' +
        '</div>' +

        '<div class="step ' + (step === 3 ? 'active' : '') + '" id="step-3">' +
        '<h2>Step 3: Review & Publish</h2>' +
        '<div id="qz-review"></div>' +
        '<br><button id="qz-step3-back" class="md-button">Back</button> ' +
        '<button id="qz-save" class="md-button md-button--primary">Save Quiz</button> ' +
        '</div>' +
        '</div>';

      if (step === 1) bindStep1();
      if (step === 2) { renderQuestionsList(); bindStep2(); }
      if (step === 3) { renderReview(); bindStep3(); }
    }

    function bindStep1() {
      document.getElementById('qz-step1-next').addEventListener('click', function () {
        quiz.title = document.getElementById('qz-title').value;
        quiz.description = document.getElementById('qz-desc').value;
        if (!quiz.title.trim()) { Auth.toast('Title is required.', 'error'); return; }
        renderStep(2);
      });
    }

    function renderQuestionsList() {
      var el = document.getElementById('qz-questions');
      if (!questions.length) {
        el.innerHTML = '<p>No questions yet. Add one below.</p>';
        return;
      }
      el.innerHTML = questions.map(function (q, i) {
        return '<div class="question-card">' +
          '<div class="q-header"><strong>' + (i + 1) + '. [' + (q.question_type === 'true_false' ? 'T/F' : 'MCQ') + ']</strong> ' +
          escapeHtml(q.question_text) + ' (' + q.points + ' pts)' +
          '<button class="qz-del-q" data-idx="' + i + '" style="color:red;cursor:pointer;border:none;background:none">✕</button></div>' +
          (q.options || []).map(function (o) {
            return '<div>' + (o.is_correct ? '✓ ' : '○ ') + escapeHtml(o.option_text) + '</div>';
          }).join('') +
          '</div>';
      }).join('');
    }

    function bindStep2() {
      document.getElementById('qz-step2-back').addEventListener('click', function () { renderStep(1); });
      document.getElementById('qz-step2-next').addEventListener('click', function () {
        if (!questions.length) { Auth.toast('Add at least one question.', 'error'); return; }
        renderStep(3);
      });

      document.getElementById('qz-add-mcq').addEventListener('click', addMCQ);
      document.getElementById('qz-add-tf').addEventListener('click', addTF);
      document.getElementById('qz-questions').addEventListener('click', function (e) {
        if (e.target.classList.contains('qz-del-q')) {
          questions.splice(parseInt(e.target.dataset.idx), 1);
          renderQuestionsList();
        }
      });
    }

    function addMCQ() {
      var text = prompt('Enter question text:');
      if (!text) return;
      var points = parseInt(prompt('Points:', '1')) || 1;
      var options = [];
      for (var i = 0; i < 4; i++) {
        var opt = prompt('Option ' + (i + 1) + ' text:');
        if (!opt) return;
        options.push({ option_text: opt, option_order: i, is_correct: i === 0 });
      }
      var correct = prompt('Which option is correct? (1-' + options.length + '):');
      options.forEach(function (o) { o.is_correct = false; });
      if (options[parseInt(correct) - 1]) options[parseInt(correct) - 1].is_correct = true;

      questions.push({
        question_type: 'multiple_choice',
        question_text: text,
        question_order: questions.length + 1,
        points: points,
        options: options,
      });
      renderQuestionsList();
    }

    function addTF() {
      var text = prompt('Enter True/False question text:');
      if (!text) return;
      var points = parseInt(prompt('Points:', '1')) || 1;
      var isTrue = confirm('Is the correct answer TRUE? (OK for True, Cancel for False)');
      questions.push({
        question_type: 'true_false',
        question_text: text,
        question_order: questions.length + 1,
        points: points,
        options: [
          { option_text: 'True', option_order: 0, is_correct: isTrue },
          { option_text: 'False', option_order: 1, is_correct: !isTrue },
        ],
      });
      renderQuestionsList();
    }

    function renderReview() {
      var totalPoints = questions.reduce(function (s, q) { return s + q.points; }, 0);
      document.getElementById('qz-review').innerHTML =
        '<p><strong>Title:</strong> ' + escapeHtml(quiz.title) + '</p>' +
        '<p><strong>Description:</strong> ' + escapeHtml(quiz.description || '') + '</p>' +
        '<p><strong>Questions:</strong> ' + questions.length + ' | <strong>Total Points:</strong> ' + totalPoints + '</p>' +
        '<p><strong>Status:</strong> ' + (quiz.is_published ? 'Published' : 'Draft') + '</p>';
    }

    function bindStep3() {
      document.getElementById('qz-step3-back').addEventListener('click', function () { renderStep(2); });
      document.getElementById('qz-save').addEventListener('click', saveQuiz);
    }

    async function saveQuiz() {
      var user = await Auth.getUser();
      var user_id = user.id;  // store reference for closure below
      var quizPayload = {
        title: quiz.title,
        description: quiz.description,
        is_published: confirm('Publish quiz now? (Cancel = Save as draft)'),
        created_by: user_id,
      };

      try {
        var quizId;
        if (savedQuizId) {
          await sb().from('quizzes').update(quizPayload).eq('id', savedQuizId);
          quizId = savedQuizId;
          await sb().from('questions').delete().eq('quiz_id', quizId);
        } else {
          var { data } = await sb().from('quizzes').insert(quizPayload).select().single();
          quizId = data.id;
        }

        for (var i = 0; i < questions.length; i++) {
          var q = questions[i];
          var { data: qData } = await sb().from('questions').insert({
            quiz_id: quizId,
            question_type: q.question_type,
            question_text: q.question_text,
            question_order: i + 1,
            points: q.points,
          }).select().single();

          for (var j = 0; j < q.options.length; j++) {
            await sb().from('options').insert({
              question_id: qData.id,
              option_text: q.options[j].option_text,
              option_order: q.options[j].option_order,
              is_correct: q.options[j].is_correct,
            });
          }
        }

        Auth.toast('Quiz saved!', 'success');
        window.location.href = '/admin/quizzes/';
      } catch (err) {
        Auth.toast('Save failed: ' + err.message, 'error');
      }
    }
  }

  // ═══════════════════════════════════════════
  // ADMIN: Quiz statistics
  // ═══════════════════════════════════════════
  async function renderQuizStats(containerId) {
    var container = document.getElementById(containerId);
    if (!container) return;

    var admin = await Auth.requireAdmin();
    if (!admin) return;

    var { data: quizzes } = await sb().from('quizzes').select('*').order('created_at', { ascending: false });
    var params = new URLSearchParams(window.location.search);
    var selectedId = params.get('quiz_id');

    container.innerHTML = '<h3>Select a Quiz</h3>' +
      quizzes.map(function (q) {
        return '<a href="?quiz_id=' + q.id + '" class="md-button" style="margin:0.25rem">' + escapeHtml(q.title) + '</a>';
      }).join('') +
      '<div id="quiz-stats-detail" style="margin-top:2rem"></div>';

    if (!selectedId && quizzes.length) {
      var firstId = quizzes[0].id;
      window.history.replaceState({}, '', '?quiz_id=' + firstId);
      selectedId = firstId;
    }

    if (selectedId) {
      await renderStatsDetail(selectedId);
    }
  }

  async function renderStatsDetail(quizId) {
    var detail = document.getElementById('quiz-stats-detail');
    if (!detail) return;

    var { data: quiz } = await sb().from('quizzes').select('*').eq('id', quizId).single();
    var { data: attempts } = await sb().from('quiz_attempts').select('*, profiles(full_name, email)')
      .eq('quiz_id', quizId).eq('is_graded', true);

    var total = attempts.length;
    var avgScore = total ? (attempts.reduce(function (s, a) { return s + a.score; }, 0) / total) : 0;
    var maxScore = total ? Math.max.apply(null, attempts.map(function (a) { return a.score; })) : 0;
    var minScore = total ? Math.min.apply(null, attempts.map(function (a) { return a.score; })) : 0;

    // Score distribution
    var distribution = { '0-59': 0, '60-69': 0, '70-79': 0, '80-89': 0, '90-100': 0 };
    attempts.forEach(function (a) {
      var pct = a.total_points ? (a.score / a.total_points) * 100 : 0;
      if (pct < 60) distribution['0-59']++;
      else if (pct < 70) distribution['60-69']++;
      else if (pct < 80) distribution['70-79']++;
      else if (pct < 90) distribution['80-89']++;
      else distribution['90-100']++;
    });

    // Per-question stats
    var { data: questions } = await sb().from('questions').select('*').eq('quiz_id', quizId).order('question_order');

    var questionStatsHtml = '';
    for (var i = 0; i < questions.length; i++) {
      var q = questions[i];
      var { data: answers } = await sb().from('user_answers').select('*')
        .eq('question_id', q.id).eq('is_correct', true);
      var correctCount = total ? answers.length : 0;
      var pctCorrect = total ? Math.round((correctCount / total) * 100) : 0;
      questionStatsHtml += '<tr><td>' + (i + 1) + '</td><td>' + escapeHtml(q.question_text.substring(0, 60)) + '...</td>' +
        '<td>' + pctCorrect + '%</td><td>' + correctCount + ' / ' + total + '</td></tr>';
    }

    detail.innerHTML =
      '<h4>' + escapeHtml(quiz.title) + '</h4>' +
      '<div class="stats-grid">' +
      '<div class="stat-card"><div class="stat-value">' + total + '</div>Attempts</div>' +
      '<div class="stat-card"><div class="stat-value">' + (avgScore ? avgScore.toFixed(1) : 0) + '</div>Avg Score</div>' +
      '<div class="stat-card"><div class="stat-value">' + maxScore + '</div>High</div>' +
      '<div class="stat-card"><div class="stat-value">' + minScore + '</div>Low</div>' +
      '</div>' +

      '<h4>Score Distribution</h4>' +
      '<table><thead><tr><th>Range</th><th>Students</th></tr></thead><tbody>' +
      Object.keys(distribution).map(function (k) {
        return '<tr><td>' + k + '</td><td>' + distribution[k] + '</td></tr>';
      }).join('') +
      '</tbody></table>' +

      '<h4>Per-Question Difficulty</h4>' +
      '<table><thead><tr><th>#</th><th>Question</th><th>% Correct</th><th>Correct / Total</th></tr></thead><tbody>' +
      questionStatsHtml +
      '</tbody></table>' +

      '<h4>Individual Results</h4>' +
      '<table><thead><tr><th>Student</th><th>Email</th><th>Score</th><th>%</th><th>Submitted</th></tr></thead><tbody>' +
      attempts.map(function (a) {
        var pct = a.total_points ? Math.round((a.score / a.total_points) * 100) : 0;
        var name = a.profiles ? a.profiles.full_name : 'Unknown';
        var email = a.profiles ? a.profiles.email : '';
        return '<tr><td>' + escapeHtml(name) + '</td><td>' + escapeHtml(email) + '</td>' +
          '<td>' + a.score + ' / ' + a.total_points + '</td><td>' + pct + '%</td>' +
          '<td>' + new Date(a.submitted_at).toLocaleDateString() + '</td></tr>';
      }).join('') +
      '</tbody></table>';
  }

  function escapeHtml(str) {
    var d = document.createElement('div');
    d.textContent = str || '';
    return d.innerHTML;
  }
})();
