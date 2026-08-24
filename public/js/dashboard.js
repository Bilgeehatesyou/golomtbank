// public/js/dashboard.js — Голомт банкны хянах самбар.

const banner = document.getElementById('txBanner');
const tableBody = document.getElementById('txTableBody');
const emptyState = document.getElementById('emptyState');
const pageInfo = document.getElementById('pageInfo');
const whoami = document.getElementById('whoami');
const toast = document.getElementById('toast');

let accounts = [];
let currentPage = 1;
const pageSize = 20;
let currentFilters = {};

// ---- Туслах функцууд ----
function fmtMoney(n, currency) {
  if (n === null || n === undefined || n === '') return '—';
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n);
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + ' ' + (currency || '');
}
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('mn-MN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function showToast(msg, type = 'info') {
  toast.textContent = msg;
  toast.className = `toast show ${type}`;
  setTimeout(() => toast.classList.remove('show'), 3000);
}
function clearBanner() { banner.className = 'banner'; banner.textContent = ''; }
function setFieldError(fieldId, msg) {
  const f = document.getElementById(fieldId);
  if (!f) return;
  f.classList.toggle('error', Boolean(msg));
  const e = f.querySelector('.field-error');
  if (e) e.textContent = msg || '';
}
function clearFieldErrors(ids) { ids.forEach((id) => setFieldError(id, '')); }
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ---- Session ----
(async function checkSession() {
  try {
    const res = await fetch('/api/auth/me');
    const data = await res.json();
    if (!data.loggedIn) { window.location.href = '/'; return; }
    whoami.textContent = `${data.user.username}`;
  } catch (e) { window.location.href = '/'; }
})();

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/';
});

// ---- Дансууд ----
async function loadAccounts() {
  try {
    const res = await fetch('/api/accounts');
    const data = await res.json();
    accounts = data.accounts || [];
    renderAccounts();
    populateAccountSelect();
  } catch (e) { console.error(e); }
}

function renderAccounts() {
  const wrap = document.getElementById('accountsWrap');
  if (accounts.length === 0) {
    wrap.innerHTML = `<div class="empty-state">Танд одоогоор данс байхгүй байна. "Данс нээх" дарж шинэ данс нээнэ үү.</div>`;
    return;
  }
  wrap.innerHTML = accounts.map((a) => `
    <div class="account-card ${a.status !== 'active' ? 'inactive' : ''}">
      <div class="acc-top">
        <span class="acc-type">${a.account_type.toUpperCase()}</span>
        <span class="acc-status">${a.status}</span>
      </div>
      <div class="acc-number">${a.account_number}</div>
      <div class="acc-balance">${fmtMoney(a.balance, a.currency)}</div>
      <div class="acc-meta">Лимит/өдөр: ${fmtMoney(a.daily_limit, a.currency)}</div>
      <div class="acc-actions">
        <button class="btn small secondary" data-act="statement" data-num="${a.account_number}">Хуулга</button>
      </div>
    </div>
  `).join('');
  wrap.querySelectorAll('button[data-act="statement"]').forEach((btn) => {
    btn.addEventListener('click', () => openStatement(btn.dataset.num));
  });
}

function populateAccountSelect() {
  const sel = document.getElementById('searchAccount');
  sel.innerHTML = '<option value="">Бүх данс</option>' +
    accounts.map((a) => `<option value="${a.account_number}">${a.account_number} (${a.currency})</option>`).join('');
}

// ---- Данс нээх modal ----
const openModal = document.getElementById('openAccountModal');
document.getElementById('openAccountBtn').addEventListener('click', () => {
  document.getElementById('openAccountBanner').className = 'banner';
  document.getElementById('openAccountBanner').textContent = '';
  openModal.style.display = 'flex';
});
document.getElementById('cancelOpenAccount').addEventListener('click', () => { openModal.style.display = 'none'; });

document.getElementById('openAccountForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const banner = document.getElementById('openAccountBanner');
  banner.className = 'banner'; banner.textContent = '';
  const body = {
    account_type: document.getElementById('newAccountType').value,
    currency: document.getElementById('newAccountCurrency').value,
    initial_balance: Number(document.getElementById('newAccountBalance').value || 0),
  };
  try {
    const res = await fetch('/api/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      banner.className = 'banner error';
      banner.textContent = data.error || 'Данс нээхэд алдаа гарлаа.';
      return;
    }
    openModal.style.display = 'none';
    showToast('Данс амжилттай нээгдлээ.', 'success');
    await loadAccounts();
  } catch (err) {
    banner.className = 'banner error';
    banner.textContent = 'Сервертэй холбогдож чадсангүй.';
  }
});

// ---- Гүйлгээ хийх ----
document.getElementById('txForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearBanner();
  clearFieldErrors(['f-sender', 'f-receiver', 'f-amount', 'f-currency', 'f-description']);

  const sender_account = document.getElementById('senderAccount').value.trim();
  const receiver_account = document.getElementById('receiverAccount').value.trim();
  const amount = document.getElementById('amount').value.trim();
  const currency = document.getElementById('currency').value;
  const description = document.getElementById('description').value.trim();

  let err = false;
  if (!/^[0-9]{6,34}$/.test(sender_account)) { setFieldError('f-sender', 'Дансны дугаар буруу байна.'); err = true; }
  if (!/^[0-9]{6,34}$/.test(receiver_account)) { setFieldError('f-receiver', 'Дансны дугаар буруу байна.'); err = true; }
  if (sender_account && receiver_account && sender_account === receiver_account) {
    setFieldError('f-receiver', 'Ижил данс руу шилжүүлэх боломжгүй.'); err = true;
  }
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) { setFieldError('f-amount', 'Дүн 0-ээс их байх ёстой.'); err = true; }
  if (!description) { setFieldError('f-description', 'Гүйлгээний утгыг оруулна уу.'); err = true; }
  if (err) return;

  // Idempotency key: ижил submit дахин илгээхэд хамгаалах
  const idempotency_key = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const btn = document.getElementById('submitBtn');
  btn.disabled = true; btn.textContent = 'Илгээж байна...';
  try {
    const res = await fetch('/api/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender_account, receiver_account, amount, currency, description, idempotency_key }),
    });
    const data = await res.json();
    if (!res.ok) {
      banner.className = 'banner error';
      banner.textContent = data.error || 'Гүйлгээ амжилгүй боллоо.';
      return;
    }
    banner.className = 'banner success';
    banner.textContent = `Амжилттай. Шилжүүлсэн дүн: ${fmtMoney(data.transaction.amount, data.transaction.currency)}`;
    document.getElementById('txForm').reset();
    await loadAccounts();
    await loadTransactions(1);
  } catch (err) {
    banner.className = 'banner error';
    banner.textContent = 'Сервертэй холбогдож чадсангүй.';
  } finally {
    btn.disabled = false; btn.textContent = 'Гүйлгээ хийх';
  }
});

// ---- Гүйлгээний жагсаалт ----
function buildQuery(filters, page) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.currency) params.set('currency', filters.currency);
  if (filters.account) params.set('account', filters.account);
  if (filters.direction) params.set('direction', filters.direction);
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  params.set('page', String(page));
  params.set('limit', String(pageSize));
  return `/api/transactions?${params.toString()}`;
}

async function loadTransactions(page = 1) {
  currentPage = page;
  const url = buildQuery(currentFilters, page);
  try {
    const res = await fetch(url);
    if (res.status === 401) { window.location.href = '/'; return; }
    const data = await res.json();
    renderTransactions(data);
  } catch (e) {
    console.error(e);
    tableBody.innerHTML = '';
    emptyState.style.display = 'block';
    emptyState.textContent = 'Сервертэй холбогдож чадсангүй.';
  }
}

function renderTransactions(data) {
  const list = data.transactions || [];
  if (list.length === 0) {
    tableBody.innerHTML = '';
    emptyState.style.display = 'block';
    emptyState.textContent = 'Гүйлгээ олдсонгүй.';
    pageInfo.textContent = '';
    return;
  }
  emptyState.style.display = 'none';
  tableBody.innerHTML = list.map((tx) => `
    <tr>
      <td>${fmtDate(tx.created_at)}</td>
      <td>
        <div><strong>${tx.sender_account_number}</strong> → <strong>${tx.receiver_account_number}</strong></div>
        <div class="muted">${tx.reference.slice(0, 8)}…</div>
      </td>
      <td>${fmtMoney(tx.amount, tx.currency)}</td>
      <td>${escapeHtml(tx.description)}</td>
      <td><button class="btn small secondary" data-tx="${tx.id}">Дэлгэрэнгүй</button></td>
    </tr>
  `).join('');
  tableBody.querySelectorAll('button[data-tx]').forEach((b) => {
    b.addEventListener('click', () => openTxDetail(b.dataset.tx));
  });
  pageInfo.textContent = `Нийт: ${data.total} • Хуудас ${data.page} / ${data.totalPages}`;
}

document.getElementById('searchBtn').addEventListener('click', () => {
  currentFilters = {
    q: document.getElementById('searchQ').value.trim(),
    currency: document.getElementById('searchCurrency').value,
    account: document.getElementById('searchAccount').value,
    direction: document.getElementById('searchDirection').value,
    from: document.getElementById('searchFrom').value ? `${document.getElementById('searchFrom').value} 00:00:00` : '',
    to: document.getElementById('searchTo').value ? `${document.getElementById('searchTo').value} 23:59:59` : '',
  };
  loadTransactions(1);
});

document.getElementById('prevPage').addEventListener('click', () => {
  if (currentPage > 1) loadTransactions(currentPage - 1);
});
document.getElementById('nextPage').addEventListener('click', () => {
  loadTransactions(currentPage + 1);
});

// ---- Гүйлгээний дэлгэрэнгүй modal ----
const txModal = document.getElementById('txModal');
document.getElementById('closeTxModal').addEventListener('click', () => { txModal.style.display = 'none'; });
async function openTxDetail(id) {
  try {
    const res = await fetch(`/api/transactions/${id}`);
    const data = await res.json();
    if (!res.ok) {
      document.getElementById('txDetail').innerHTML = `<div class="banner error">${data.error || 'Алдаа'}</div>`;
    } else {
      const t = data.transaction;
      const ledger = data.ledger || [];
      document.getElementById('txDetail').innerHTML = `
        <div class="kv"><span>Reference</span><span>${t.reference}</span></div>
        <div class="kv"><span>Огноо</span><span>${fmtDate(t.created_at)}</span></div>
        <div class="kv"><span>Шилжүүлэгч</span><span>${t.sender_account_number}</span></div>
        <div class="kv"><span>Хүлээн авагч</span><span>${t.receiver_account_number}</span></div>
        <div class="kv"><span>Дүн</span><span><strong>${fmtMoney(t.amount, t.currency)}</strong></span></div>
        <div class="kv"><span>Утга</span><span>${escapeHtml(t.description)}</span></div>
        <div class="kv"><span>Статус</span><span>${t.status}</span></div>
        <h4 style="margin-top:12px;">Ledger (double-entry)</h4>
        <table>
          <thead><tr><th>Данс</th><th>Төрөл</th><th>Дүн</th><th>Дараагийн үлдэгдэл</th></tr></thead>
          <tbody>
            ${ledger.map((l) => `
              <tr>
                <td>${l.account_id}</td>
                <td>${l.entry_type}</td>
                <td>${fmtMoney(l.amount, l.currency)}</td>
                <td>${fmtMoney(l.balance_after, l.currency)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    }
    txModal.style.display = 'flex';
  } catch (e) { showToast('Дэлгэрэнгүй авах боломжгүй.', 'error'); }
}

// ---- Дансны хуулга ----
const statementCard = document.getElementById('statementCard');
document.getElementById('closeStatement').addEventListener('click', () => { statementCard.style.display = 'none'; });
async function openStatement(accountNumber) {
  try {
    const res = await fetch(`/api/accounts/${accountNumber}/statement?limit=100`);
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Хуулга авах боломжгүй.', 'error');
      return;
    }
    const acc = data.account;
    const entries = data.entries || [];
    document.getElementById('statementTitle').textContent = `Хуулга — ${acc.account_number} (${acc.currency})`;
    document.getElementById('statementBody').innerHTML = `
      <div class="kv"><span>Данс</span><span>${acc.account_number}</span></div>
      <div class="kv"><span>Үлдэгдэл</span><span><strong>${fmtMoney(acc.balance, acc.currency)}</strong></span></div>
      <table style="margin-top:12px;">
        <thead><tr><th>Огноо</th><th>Төрөл</th><th>Дүн</th><th>Дараагийн үлдэгдэл</th><th>Утга</th></tr></thead>
        <tbody>
          ${entries.map((e) => `
            <tr>
              <td>${fmtDate(e.posted_at)}</td>
              <td><span class="pill ${e.entry_type}">${e.entry_type}</span></td>
              <td>${fmtMoney(e.amount, e.currency)}</td>
              <td>${fmtMoney(e.balance_after, e.currency)}</td>
              <td>${escapeHtml(e.description || '')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    statementCard.style.display = 'block';
  } catch (e) { showToast('Хуулга авах боломжгүй.', 'error'); }
}

// Init
loadAccounts();
loadTransactions(1);
