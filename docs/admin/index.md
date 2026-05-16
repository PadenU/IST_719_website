# Admin Dashboard

<div id="admin-dashboard"></div>

<script>
  document.addEventListener('DOMContentLoaded', async function () {
    var admin = await Auth.requireAdmin();
    if (!admin) return;

    var user = await Auth.getUser();
    document.getElementById('admin-dashboard').innerHTML = `
      <p>Welcome, <strong>${user.full_name}</strong> (${user.email}).</p>
      <div class="admin-dashboard">
        <div class="admin-card">
          <h3>File Manager</h3>
          <p>Upload, move, and delete course files.</p>
          <a href="files/" class="md-button md-button--primary">Manage Files</a>
        </div>
        <div class="admin-card">
          <h3>Quizzes</h3>
          <p>Create and manage quizzes.</p>
          <a href="quizzes/" class="md-button md-button--primary">Manage Quizzes</a>
        </div>
        <div class="admin-card">
          <h3>Quiz Statistics</h3>
          <p>View student results and performance.</p>
          <a href="quiz-stats/" class="md-button md-button--primary">View Stats</a>
        </div>
      </div>
      <p style="margin-top:2rem">
        <button onclick="Auth.signOut()" class="md-button">Sign Out</button>
      </p>
    `;
  });
</script>
