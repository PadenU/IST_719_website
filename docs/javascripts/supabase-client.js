(function () {
  var SUPABASE_URL = 'https://vlfkdfmehrgrjcgdumni.supabase.co';
  var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZsZmtkZm1laHJncmpjZ2R1bW5pIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg4NzcxNDMsImV4cCI6MjA5NDQ1MzE0M30.Rm_sakCUJisOXPqyVI7W0WVhDefx8qCAI-IHpIsuMNs';

  window.SUPABASE_URL = SUPABASE_URL;
  window.SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;

  if (SUPABASE_URL.startsWith('YOUR_')) {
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
