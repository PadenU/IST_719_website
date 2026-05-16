# Admin Login

<div id="auth-container"></div>

<script>
  document.addEventListener('DOMContentLoaded', function () {
    var mode = (new URLSearchParams(window.location.search)).get('mode') === 'signup' ? 'signup' : 'login';
    Auth.initAuthUI('auth-container', { mode: mode });
  });
</script>
