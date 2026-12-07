// StillPoint app only: signing in to the website from the phone.
//
// The app's page is not on the website, so it can't share the site's
// sign-in cookie. Instead it signs in once with the site's username and
// password and keeps the token it is given on the phone. timer.js sends
// that token with each call (window.StillPointAccount.headers) and saves
// sits to the account just as the website does for a signed-in visitor.
//
// Signing in moves the sits already kept on this phone into the account;
// signing out leaves the account's sits where they are and puts any not yet
// saved back on the phone, so a sit is never lost either way. The page
// reloads after each, so the timer starts afresh in the new state.
(function () {
  var KEY = 'stillpoint.app.account';      // { token, username }
  var LOCAL = 'stillpoint.sessions';        // sits kept on the phone (timer.js)
  var OUTBOX = 'stillpoint.pending';        // sits on their way to the account (timer.js)
  var site = (window.STILLPOINT_APP_SITE || '').replace(/\/$/, '');

  function read(key, fallback) {
    try {
      var value = JSON.parse(localStorage.getItem(key) || 'null');
      return value == null ? fallback : value;
    } catch (e) { return fallback; }
  }
  function write(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* storage unavailable: nothing to keep */ }
  }
  function list(key) {
    var value = read(key, []);
    return Array.isArray(value) ? value : [];
  }
  function signedIn() {
    var saved = read(KEY, null);
    return saved && saved.token ? saved : null;
  }

  // Before timer.js runs: tell it whether this phone is signed in
  var current = signedIn();
  if (current && site) {
    window.STILLPOINT_AUTHENTICATED = true;
    window.STILLPOINT_SESSIONS_URL = site + '/stillpoint/api/app/sessions/';
  }

  window.StillPointAccount = {
    headers: function () {
      var saved = signedIn();
      return saved ? { Authorization: 'Bearer ' + saved.token } : {};
    },
    // timer.js calls this when the website no longer accepts the token
    // (signed out from the site's admin, or the account closed): forget it,
    // keep every sit, and offer the form again
    signedOut: function () {
      write(KEY, null);
      render();
    }
  };

  // ── The account line under "How to meditate" ──
  var box, status, form, error, submit;

  function sitting() { return document.body.classList.contains('sp-focus'); }

  function link(text, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'stillpoint__guide-login-btn';
    button.textContent = text;
    button.addEventListener('click', onClick);
    return button;
  }

  function render() {
    if (!box) return;
    var saved = signedIn();
    status.textContent = '';
    if (saved) {
      status.append('Signed in as ');
      var name = document.createElement('strong');
      name.textContent = saved.username;
      status.append(name, '. Your sits are kept with your account. ');
      status.append(link('Sign out', signOut));
      form.hidden = true;
    } else {
      status.append('Your sits are kept on this phone. ');
      status.append(link('Sign in', openForm));
      status.append(' to keep them with your account.');
    }
  }

  function showError(message) {
    error.textContent = message;
    error.hidden = !message;
  }

  function openForm() {
    // inside the collapsed guide: open it, so a "Sign in" from the notice lands here
    var guide = box.closest('details');
    if (guide) guide.open = true;
    form.hidden = false;
    showError('');
    form.elements.username.focus();
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function closeForm() {
    form.hidden = true;
    form.reset();
    showError('');
  }

  // Sits kept on the phone join the outbox, which timer.js sends once the
  // page is signed in. Only whole sits can move: one recorded before the
  // app kept their times (just a date) can't, and is cleared on sign-in
  // like any signed-in page's local record (timer.js).
  function moveLocalSitsToAccount() {
    var outbox = list(OUTBOX);
    var sent = {};
    outbox.forEach(function (entry) { sent[entry.completedAt] = true; });
    list(LOCAL).forEach(function (sit) {
      if (sit && sit.completedAt && typeof sit.durationSeconds === 'number') {
        if (!sent[sit.completedAt]) {
          outbox.push({ completedAt: sit.completedAt, durationSeconds: sit.durationSeconds, mode: sit.mode || 'master' });
          sent[sit.completedAt] = true;
        }
      }
    });
    write(OUTBOX, outbox.length ? outbox : null);
    write(LOCAL, null);
  }

  // The reverse, on signing out: sits not yet saved come back to the phone
  function keepUnsavedSitsOnPhone() {
    var local = list(LOCAL);
    list(OUTBOX).forEach(function (entry) {
      var when = new Date(entry.completedAt);
      local.push({
        date: when.getFullYear() + '-' + String(when.getMonth() + 1).padStart(2, '0') + '-' + String(when.getDate()).padStart(2, '0'),
        completedAt: entry.completedAt,
        durationSeconds: entry.durationSeconds,
        mode: entry.mode
      });
    });
    write(LOCAL, local.length ? local : null);
    write(OUTBOX, null);
  }

  function signIn(event) {
    event.preventDefault();
    if (sitting()) { showError('Sign in once this sit has finished.'); return; }
    var username = form.elements.username.value.trim();
    var password = form.elements.password.value;
    if (!username || !password) { showError('Enter your username and password.'); return; }
    submit.disabled = true;
    showError('');
    fetch(site + '/stillpoint/api/app/sign-in/', {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: username, password: password })
    })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          return { ok: response.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok || !result.data.token) {
          showError(result.data.error || 'Signing in didn’t work. Try again in a moment.');
          submit.disabled = false;
          return;
        }
        write(KEY, { token: result.data.token, username: result.data.username });
        moveLocalSitsToAccount();
        location.reload();
      })
      .catch(function () {
        showError('Couldn’t reach accidentalscientist.net. Check the connection and try again.');
        submit.disabled = false;
      });
  }

  function signOut() {
    if (sitting()) return;
    var headers = window.StillPointAccount.headers();
    keepUnsavedSitsOnPhone();
    write(KEY, null);
    // tell the website to forget the token too; the phone has already
    // forgotten it, so a failure here changes nothing for the sitter
    var done = function () { location.reload(); };
    fetch(site + '/stillpoint/api/app/sign-out/', { method: 'POST', credentials: 'omit', headers: headers })
      .then(done, done);
    setTimeout(done, 3000);
  }

  document.addEventListener('DOMContentLoaded', function () {
    box = document.getElementById('sp-account');
    if (!box || !site) return;
    status = document.getElementById('sp-account-status');
    form = document.getElementById('sp-account-form');
    error = document.getElementById('sp-account-error');
    submit = form.querySelector('.sp-account__submit');
    form.addEventListener('submit', signIn);
    document.getElementById('sp-account-cancel').addEventListener('click', closeForm);
    // "Sign in" in the notice under the timer, written by timer.js
    document.addEventListener('click', function (event) {
      if (event.target.closest('[data-sp-sign-in]')) openForm();
    });
    render();
  });
})();
