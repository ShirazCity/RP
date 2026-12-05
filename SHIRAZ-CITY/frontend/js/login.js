(() => {
  'use strict';
  const form = document.getElementById('loginForm');
  if (!form) return;
  const message = document.getElementById('message');
  const submit = form.querySelector('button[type="submit"],button:not([type])');

  function show(text, error = false) {
    if (!message) return;
    message.textContent = text;
    message.classList.remove('hidden', 'error');
    if (error) message.classList.add('error');
  }

  async function json(response) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'درخواست ناموفق بود.');
    return data;
  }

  async function redirectIfSignedIn() {
    try {
      const response = await fetch('/api/auth/me', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data.user) {
        window.location.replace(data.user.isAdmin ? '/admin-system/' : '/pages/panel.html');
      }
    } catch (_) {}
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit?.disabled) return;
    if (submit) { submit.disabled = true; submit.textContent = 'در حال ورود...'; }
    try {
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;
      const csrfResponse = await fetch('/api/csrf', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });
      const csrf = await json(csrfResponse);
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf.csrfToken
        },
        body: JSON.stringify({ username, password })
      });
      const data = await json(response);
      window.location.replace(data.user?.isAdmin ? '/admin-system/' : '/pages/panel.html');
    } catch (error) {
      show(error.message || 'ورود انجام نشد.', true);
    } finally {
      if (submit) { submit.disabled = false; submit.textContent = 'ورود امن'; }
    }
  });

  redirectIfSignedIn();
})();
