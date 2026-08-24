const banner = document.getElementById('banner');
const loginView = document.getElementById('loginView');
const registerView = document.getElementById('registerView');

document.getElementById('showRegister').addEventListener('click', () => {
  loginView.style.display = 'none';
  registerView.style.display = 'block';
  clearBanner();
});
document.getElementById('showLogin').addEventListener('click', () => {
  registerView.style.display = 'none';
  loginView.style.display = 'block';
  clearBanner();
});

function clearBanner() {
  banner.className = 'banner';
  banner.textContent = '';
}

function showBanner(message, type = 'error') {
  banner.className = `banner ${type}`;
  banner.textContent = message;
}

function setFieldError(fieldId, message) {
  const field = document.getElementById(fieldId);
  if (!field) return;
  field.classList.toggle('error', Boolean(message));
  const errEl = field.querySelector('.field-error');
  if (errEl) errEl.textContent = message || '';
}

function clearFieldErrors(ids) {
  ids.forEach((id) => setFieldError(id, ''));
}

// Аль хэдийн нэвтэрсэн бол шууд dashboard руу шилжүүлэх
(async function checkSession() {
  try {
    const res = await fetch('/api/auth/me');
    const data = await res.json();
    if (data.loggedIn) {
      window.location.href = '/dashboard.html';
    }
  } catch (e) {
    // сервертэй холбогдох боломжгүй бол нэвтрэх дэлгэц дээр үлдэнэ
  }
})();

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearBanner();
  clearFieldErrors(['f-login-username', 'f-login-password']);

  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value;

  let hasError = false;
  if (!username) { setFieldError('f-login-username', 'Хэрэглэгчийн нэрээ оруулна уу.'); hasError = true; }
  if (!password) { setFieldError('f-login-password', 'Нууц үгээ оруулна уу.'); hasError = true; }
  if (hasError) return;

  const btn = document.getElementById('loginBtn');
  btn.disabled = true;
  btn.textContent = 'Нэвтэрч байна...';

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      showBanner(data.error || 'Нэвтрэхэд алдаа гарлаа.');
      return;
    }
    window.location.href = '/dashboard.html';
  } catch (err) {
    showBanner('Сервертэй холбогдож чадсангүй. Дахин оролдоно уу.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Нэвтрэх';
  }
});

document.getElementById('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearBanner();
  clearFieldErrors(['f-reg-username', 'f-reg-password']);

  const username = document.getElementById('regUsername').value.trim();
  const password = document.getElementById('regPassword').value;

  let hasError = false;
  if (username.length < 3) { setFieldError('f-reg-username', 'Багадаа 3 тэмдэгт байх ёстой.'); hasError = true; }
  if (password.length < 6) { setFieldError('f-reg-password', 'Багадаа 6 тэмдэгт байх ёстой.'); hasError = true; }
  if (hasError) return;

  const btn = document.getElementById('registerBtn');
  btn.disabled = true;
  btn.textContent = 'Бүртгэж байна...';

  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      showBanner(data.error || 'Бүртгэхэд алдаа гарлаа.');
      return;
    }
    showBanner('Амжилттай бүртгэгдлээ. Одоо нэвтэрнэ үү.', 'success');
    registerView.style.display = 'none';
    loginView.style.display = 'block';
    document.getElementById('loginUsername').value = username;
  } catch (err) {
    showBanner('Сервертэй холбогдож чадсангүй. Дахин оролдоно уу.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Бүртгүүлэх';
  }
});
