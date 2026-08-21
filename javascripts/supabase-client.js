(function () {
  var config = window.IST719_CONFIG || {};
  var SUPABASE_URL = config.supabaseUrl || 'YOUR_SUPABASE_URL';
  var SUPABASE_ANON_KEY = config.supabaseAnonKey || 'YOUR_SUPABASE_ANON_KEY';

  window.SUPABASE_URL = SUPABASE_URL;
  window.SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;

  if (SUPABASE_URL.startsWith('YOUR_') || SUPABASE_ANON_KEY.startsWith('YOUR_')) {
    console.warn('Supabase not configured.');
    window.supabaseReady = false;
    return;
  }

  // Create client with explicit localStorage persistence
  window.supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      storage: window.localStorage,
      detectSessionInUrl: false,
    },
  });

  // Track session state in a resolved promise for reliable checks
  window._authReady = window.supabase.auth.getSession().then(function (r) {
    window._authSession = r.data.session;
    return r.data.session;
  });

  // Keep session reference updated
  window.supabase.auth.onAuthStateChange(function (event, session) {
    window._authSession = session;
  });

  window.supabaseReady = true;
})();
