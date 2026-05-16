# Supabase Connection Diagnostic

<div id="diag-results"></div>
<div id="diag-form"></div>

<script>
  document.addEventListener('DOMContentLoaded', async function () {
    var out = document.getElementById('diag-results');
    var form = document.getElementById('diag-form');
    var lines = [];

    function log(msg, ok) {
      lines.push('<p style="color:' + (ok === false ? 'red' : ok ? 'green' : 'inherit') + '">' + msg + '</p>');
      out.innerHTML = lines.join('');
    }

    // 1. SDK
    log('1. Supabase SDK loaded?');
    if (typeof supabase === 'undefined') { log('FAIL: SDK not loaded', false); return; }
    log('OK: SDK loaded', true);

    // 2. Config
    log('2. Config present?');
    if (typeof SUPABASE_URL === 'undefined' || SUPABASE_URL.startsWith('YOUR_')) {
      log('FAIL: SUPABASE_URL missing or still placeholder', false); return;
    }
    log('OK: URL=' + SUPABASE_URL, true);

    // 3. Client
    log('3. Client created?');
    if (!window.supabaseReady) { log('FAIL: supabaseReady is false', false); return; }
    log('OK: client ready', true);

    // 4. Direct REST call
    log('4. Direct REST API test...');
    try {
      var resp = await fetch(SUPABASE_URL + '/rest/v1/', {
        headers: {
          'apikey': SUPABASE_ANON_KEY,
          'Authorization': 'Bearer ' + SUPABASE_ANON_KEY
        }
      });
      var text = await resp.text();
      log('REST response: status=' + resp.status + ' body=' + text.substring(0, 200));
    } catch (e) {
      log('FAIL: ' + e.message, false);
    }

    // 5. Simple profiles query without count
    log('5. Query profiles (select *)...');
    try {
      var r = await window.supabase.from('profiles').select('*').limit(1);
      if (r.error) {
        log('FAIL: code=' + r.error.code + ' msg=' + r.error.message + ' details=' + r.error.details, false);
      } else {
        log('OK: rows=' + r.data.length, true);
      }
    } catch (e) {
      log('EXCEPTION: ' + e.message, false);
    }

    // 6. Check if auth users table works via rpc
    log('6. Auth session check...');
    var s = await window.supabase.auth.getSession();
    log(s.data.session ? 'Logged in: ' + s.data.session.user.email : 'No session (normal)');

    // 7. Test form
    form.innerHTML = '<hr><h3>Test Signup</h3>' +
      '<form id="test-form" class="auth-form">' +
      '<label>Email<input type="email" id="te" required></label>' +
      '<label>Password<input type="password" id="tp" required minlength="6"></label>' +
      '<button type="submit" class="md-button md-button--primary">Test Sign Up</button>' +
      '</form><div id="tr"></div>';

    document.getElementById('test-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var tr = document.getElementById('tr');
      tr.innerHTML = '<div class="spinner"></div>';
      var email = document.getElementById('te').value;
      var pw = document.getElementById('tp').value;

      // Step A: auth.signUp
      var r1 = await window.supabase.auth.signUp({
        email: email, password: pw,
        options: { data: { full_name: 'Test' } }
      });
      if (r1.error) {
        tr.innerHTML = '<p style="color:red">auth.signUp FAILED:</p><pre>' +
          JSON.stringify(r1.error, null, 2) + '</pre>';
        return;
      }
      tr.innerHTML = '<p style="color:green">Step A: auth.signUp OK</p>';

      if (!r1.data.user) {
        tr.innerHTML += '<p>No user returned (email confirmation required?)</p>';
        return;
      }

      // Step B: wait 500ms for trigger
      await new Promise(function (r) { setTimeout(r, 500); });

      // Step C: try upsert
      var r2 = await window.supabase.from('profiles').upsert({
        id: r1.data.user.id, email: email, full_name: 'Test', role: 'student'
      }, { onConflict: 'id' });

      if (r2.error) {
        tr.innerHTML += '<p style="color:red">Step B: upsert FAILED:</p><pre>' +
          JSON.stringify(r2.error, null, 2) + '</pre>';
      } else {
        tr.innerHTML += '<p style="color:green">Step B: upsert OK</p>';
      }

      // Step D: read back
      var r3 = await window.supabase.from('profiles').select('*').eq('id', r1.data.user.id).single();
      tr.innerHTML += r3.data
        ? '<p style="color:green">Step C: readback OK: ' + r3.data.email + ' role=' + r3.data.role + '</p>'
        : '<p style="color:red">Step C: readback FAILED: ' + (r3.error ? r3.error.message : '') + '</p>';
    });
  });
</script>
