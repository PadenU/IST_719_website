(function () {
  'use strict';

  window.Auth = {
    getSession: getSession,
    getUser: getUser,
    isAdmin: isAdmin,
    isLoggedIn: isLoggedIn,
    signUp: signUp,
    signIn: signIn,
    signOut: signOut,
    requireAuth: requireAuth,
    requireAdmin: requireAdmin,
    initAuthUI: initAuthUI,
    toast: toast,
    redirectToLogin: redirectToLogin,
  };

  // ── Session (uses pre-fetched _authSession) ──
  async function getSession() {
    if (!window.supabaseReady) return null;
    // Wait for initial session load to complete
    if (window._authReady) await window._authReady;
    return window._authSession || null;
  }

  async function getUser() {
    var session = await getSession();
    if (!session) return null;
    var _a = await window.supabase
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .single();
    return _a.data || null;
  }

  async function isAdmin() {
    var user = await getUser();
    return !!(user && user.role === 'admin');
  }

  async function isLoggedIn() {
    if (!window.supabaseReady) return false;
    var s = await getSession();
    return !!s;
  }

  // ── Auth actions ──
  async function signUp(email, password, fullName, role) {
    if (!window.supabaseReady) throw new Error('Supabase not configured');
    var _a = await window.supabase.auth.signUp({
      email: email,
      password: password,
      options: { data: { full_name: fullName } },
    });
    if (_a.error) throw _a.error;
    return _a.data;
  }

  async function signIn(email, password) {
    if (!window.supabaseReady) throw new Error('Supabase not configured');
    var _a = await window.supabase.auth.signInWithPassword({
      email: email,
      password: password,
    });
    if (_a.error) throw _a.error;
    window._authSession = _a.data.session;
    return _a.data;
  }

  async function signOut() {
    if (!window.supabaseReady) return;
    await window.supabase.auth.signOut();
    window._authSession = null;
    window.location.href = '/';
  }

  // ── Route guards ──
  async function requireAuth() {
    if (!(await isLoggedIn())) {
      redirectToLogin();
      return false;
    }
    return true;
  }

  async function requireAdmin() {
    if (!(await requireAuth())) return false;
    if (!(await isAdmin())) {
      toast('Access denied. Admin only.', 'error');
      window.location.href = '/';
      return false;
    }
    return true;
  }

  function redirectToLogin() {
    sessionStorage.setItem('ist719_redirect', window.location.pathname);
    window.location.href = '/admin/login/';
  }

  // ── Auth UI ──
  function initAuthUI(containerId, options) {
    var opts = Object.assign({ mode: 'login', onSuccess: null }, options);
    var container = document.getElementById(containerId);
    if (!container) return;

    // If already logged in, show session info instead of form
    (async function checkExisting() {
      var loggedIn = await isLoggedIn();
      if (loggedIn && opts.mode === 'login') {
        var user = await getUser();
        container.innerHTML = ''
          + '<div class="auth-container" style="text-align:center">'
          + '  <h2>Already Signed In</h2>'
          + '  <p>' + user.full_name + ' (' + user.email + ')</p>'
          + '  <p>Role: <strong>' + user.role + '</strong></p>'
          + '  <p>'
          + '    <a href="/admin/" class="md-button md-button--primary">Dashboard</a>'
          + '  </p>'
          + '  <p>'
          + '    <button id="auth-logout-btn" class="md-button">Sign Out</button>'
          + '  </p>'
          + '</div>';
        document.getElementById('auth-logout-btn').addEventListener('click', signOut);
        return;
      }
      renderForm();
    })();

    function renderForm() {
      var isLogin = opts.mode === 'login';
      container.innerHTML = ''
        + '<div class="auth-container">'
        + '  <h1>' + (isLogin ? 'Sign In' : 'Create Account') + '</h1>'
        + '  <form class="auth-form" id="auth-form">'
        + (isLogin ? ''
          : '<label>Full Name</label>'
          + '<input type="text" id="auth-name" required>')
        + '    <label>Email</label>'
        + '    <input type="email" id="auth-email" required>'
        + '    <label>Password</label>'
        + '    <input type="password" id="auth-password" required minlength="6">'
        + '    <div class="auth-error" id="auth-error"></div>'
        + '    <button type="submit" class="md-button md-button--primary">'
        + (isLogin ? 'Sign In' : 'Sign Up') + '</button>'
        + '  </form>'
        + '  <p class="auth-toggle">'
        + (isLogin
          ? "Don't have an account? <a href=\"?mode=signup\">Sign Up</a>"
          : 'Already have an account? <a href="?mode=login">Sign In</a>')
        + '  </p>'
        + '</div>';

      document.getElementById('auth-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var email = document.getElementById('auth-email').value;
        var password = document.getElementById('auth-password').value;
        var errEl = document.getElementById('auth-error');

        (async function () {
          try {
            if (isLogin) {
              await signIn(email, password);
              var admin = await isAdmin();
              if (opts.onSuccess) { opts.onSuccess(admin); return; }
              var redirect = sessionStorage.getItem('ist719_redirect');
              sessionStorage.removeItem('ist719_redirect');
              window.location.href = redirect || (admin ? '/admin/' : '/');
            } else {
              var name = document.getElementById('auth-name').value;
              await signUp(email, password, name, 'student');
              toast('Account created! Please sign in.', 'success');
              initAuthUI(containerId, { mode: 'login', onSuccess: opts.onSuccess });
            }
          } catch (err) {
            errEl.textContent = err.message || 'Authentication failed';
            errEl.style.display = 'block';
          }
        })();
      });

      // Toggle mode via query param
      var urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('mode') === 'signup' && isLogin) {
        initAuthUI(containerId, Object.assign({}, opts, { mode: 'signup' }));
      } else if (urlParams.get('mode') === 'login' && !isLogin) {
        initAuthUI(containerId, Object.assign({}, opts, { mode: 'login' }));
      }
    }
  }

  // ── Toast ──
  function toast(message, type) {
    type = type || 'info';
    var el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = message;
    document.body.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('show'); });
    setTimeout(function () { el.classList.remove('show'); setTimeout(function () { el.remove(); }, 300); }, 3500);
  }
})();
