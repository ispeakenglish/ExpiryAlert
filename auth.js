// FRONTEND AUTH: both forms send JSON to /api/login or /api/register in server.js.
async function submitAccountForm(formId, endpoint, successPage) {
  const form = document.getElementById(formId);
  if (!form) return;
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const message = document.getElementById('authMessage');
    button.disabled = true;
    button.textContent = 'Please wait…';
    message.textContent = '';
    try {
      const body = Object.fromEntries(new FormData(form).entries());
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Account request failed.');
      window.location.href = successPage;
    } catch (error) {
      if (error.message === 'Failed to fetch') {
        message.textContent = 'Cannot reach the ExpiryAlert server. Start it with npm start and open http://localhost:3000/login.html.';
      } else {
        message.textContent = error.message;
      }

      button.disabled = false;
      button.textContent = formId === 'loginForm'
        ? 'Log in →'
        : 'Create account →';
    }
  });
}

submitAccountForm('loginForm', '/api/login', '/index.html');
submitAccountForm('registerForm', '/api/register', '/index.html');
