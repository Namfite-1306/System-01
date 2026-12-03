import { createClient } from '@supabase/supabase-js';
import { clearAccountSession } from '../dist/account-session.js';

function leaveAccount(ownerId, destination) {
  clearAccountSession(sessionStorage, ownerId);
  const main = document.querySelector('#main');
  if (main) main.replaceChildren();
  location.replace(destination);
}

let clientPromise;
export function authClient() {
  clientPromise ||= fetch('/api/config', { cache: 'no-store' }).then(async (response) => {
    const config = await response.json();
    if (!response.ok) throw new Error(config.error || 'Không tải được cấu hình đăng nhập.');
    if (config.auth !== 'supabase') return null;
    return createClient(config.supabaseUrl, config.supabaseKey);
  });
  return clientPromise;
}

export async function accessToken(refresh = false) {
  const client = await authClient();
  if (!client) return '';
  const { data, error } = refresh
    ? await client.auth.refreshSession()
    : await client.auth.getSession();
  if (error || !data.session) {
    location.assign('/login.html');
    throw new Error('Hãy đăng nhập lại.');
  }
  const expected = document.documentElement.dataset.userId;
  if (expected && data.session.user.id !== expected) {
    leaveAccount(expected, '/');
    throw new Error('Tài khoản đã thay đổi. Đang mở lại không gian của bạn.');
  }
  return data.session.access_token;
}

export async function startWorkspace() {
  const client = await authClient();
  if (!client) return;
  const { data, error } = await client.auth.getSession();
  if (error || !data.session) {
    location.replace('/login.html');
    await new Promise(() => {});
  }
  const response = await fetch('/api/me', {
    headers: { Authorization: `Bearer ${data.session.access_token}` },
    cache: 'no-store',
  });
  if (response.status === 401) {
    location.replace('/login.html');
    await new Promise(() => {});
  }
  const account = await response.json();
  if (!response.ok) throw new Error(account.error || 'Không xác minh được tài khoản. Hãy thử lại.');
  document.documentElement.dataset.userId = account.id;
  document.querySelector('.profile-mini > div').textContent = account.display_name;
  document.querySelector('.profile-mini').title = account.email || '';
  document.querySelector('.avatar').textContent = account.display_name.slice(0, 2).toUpperCase();
  const email = account.email || 'Tài khoản';
  client.auth.onAuthStateChange((_event, session) => {
    if (!session) leaveAccount(account.id, '/login.html');
    else if (session.user.id !== account.id) leaveAccount(account.id, '/');
  });
  const button = document.createElement('button');
  button.className = 'theme-toggle';
  button.type = 'button';
  button.textContent = 'Đăng xuất';
  button.title = email;
  button.onclick = async () => {
    if (!window.confirm('Đăng xuất? Hãy lưu bản nháp đang viết trước khi tiếp tục.')) return;
    const { error } = await client.auth.signOut();
    if (error) {
      window.alert('Chưa đăng xuất được. Hãy thử lại.');
      return;
    }
    leaveAccount(account.id, '/login.html');
  };
  document.querySelector('.sidebar-bottom').prepend(button);
}

async function login() {
  const form = document.querySelector('#login-form');
  if (!form) return;
  const message = document.querySelector('#auth-message');
  const buttons = [...form.querySelectorAll('button')];
  let client;
  let recovering = false;
  let signingUp = false;
  function showSignup(value) {
    signingUp = value;
    document.querySelector('h1').textContent = value ? 'Tạo tài khoản' : 'Đăng nhập';
    document.querySelector('#signup-name-field').hidden = !value;
    document.querySelector('#auth-name').required = value;
    document.querySelector('#auth-password').autocomplete = value
      ? 'new-password'
      : 'current-password';
    document.querySelector('#signin').textContent = value ? 'Tạo tài khoản' : 'Đăng nhập';
    document.querySelector('#signup-mode').textContent = value
      ? 'Đã có tài khoản? Đăng nhập'
      : 'Tạo tài khoản mới';
    document.querySelector('#reset-password').hidden = value;
    message.textContent = '';
  }
  const reset = new URLSearchParams(location.search).has('reset');
  function showRecovery() {
    recovering = true;
    document.querySelector('#signup-name-field').hidden = true;
    document.querySelector('#auth-name').required = false;
    document.querySelector('h1').textContent = 'Đặt mật khẩu mới';
    document.querySelector('#auth-password').autocomplete = 'new-password';
    document.querySelector('#auth-email').required = false;
    document.querySelector('#email-field').hidden = true;
    buttons.forEach((button) => {
      button.hidden = button.value !== 'signin';
    });
    document.querySelector('#signin').textContent = 'Lưu mật khẩu';
  }
  try {
    client = await authClient();
    if (!client) {
      location.replace('/');
      return;
    }
    client.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') showRecovery();
    });
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (data.session && reset) showRecovery();
    else if (data.session) {
      location.replace('/');
      return;
    }
    buttons.forEach((button) => {
      button.disabled = false;
    });
    message.textContent = '';
  } catch (error) {
    message.textContent = error.message;
    return;
  }

  async function submit(action) {
    const email = document.querySelector('#auth-email').value.trim();
    const password = document.querySelector('#auth-password').value;
    buttons.forEach((button) => {
      button.disabled = true;
    });
    form.setAttribute('aria-busy', 'true');
    message.textContent = 'Đang xử lý…';
    try {
      if (recovering) {
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
        location.replace('/');
      } else if (action === 'reset') {
        const { error } = await client.auth.resetPasswordForEmail(email, {
          redirectTo: `${location.origin}/login.html?reset=1`,
        });
        if (error) throw error;
        message.textContent = 'Nếu email có tài khoản, bạn sẽ nhận được liên kết đặt lại mật khẩu.';
      } else {
        const result =
          action === 'signup'
            ? await client.auth.signUp({
                email,
                password,
                options: {
                  emailRedirectTo: `${location.origin}/login.html`,
                  data: { display_name: document.querySelector('#auth-name').value.trim() },
                },
              })
            : await client.auth.signInWithPassword({ email, password });
        if (result.error) throw result.error;
        if (result.data.session) location.replace('/');
        else
          message.textContent = 'Kiểm tra email và xác nhận tài khoản, sau đó quay lại đăng nhập.';
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      buttons.forEach((button) => {
        button.disabled = false;
      });
      form.setAttribute('aria-busy', 'false');
    }
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    submit(signingUp ? 'signup' : 'signin');
  };
  document.querySelector('#signup-mode').onclick = () => showSignup(!signingUp);
  document.querySelector('#reset-password').onclick = () => {
    if (document.querySelector('#auth-email').reportValidity()) submit('reset');
  };
}

login();
