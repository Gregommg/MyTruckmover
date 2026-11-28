const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const money = (value) => `KES ${Number(value || 0).toLocaleString()}`;
let adminKey = '';

async function adminApi(path, options = {}) {
  const headers = { 'x-admin-key': adminKey };
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api/admin/${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Admin request failed');
  return data;
}

function showDashboard() {
  $('#loginPanel').classList.add('hidden');
  $('#dashboard').classList.remove('hidden');
  $('#logout').classList.remove('hidden');
}

function lockDashboard() {
  adminKey = '';
  $('#adminKey').value = '';
  $('#loginPanel').classList.remove('hidden');
  $('#dashboard').classList.add('hidden');
  $('#logout').classList.add('hidden');
}

async function loadSettings() {
  const settings = await adminApi('settings');
  $('#commissionPercent').value = settings.commissionPercent;
  $('#prices').innerHTML = settings.truckTypes.map((truck) => `
    <div class="price-row" data-truck="${esc(truck.id)}">
      <h3>${esc(truck.label)}</h3>
      <label>Base fare (KES)<input type="number" min="0" step="1" data-price="base" value="${Number(truck.base)}"></label>
      <label>Per km (KES)<input type="number" min="1" step="1" data-price="perKm" value="${Number(truck.perKm)}"></label>
    </div>`).join('');
}

async function loadSettlements() {
  const data = await adminApi('settlements');
  $('#heldTotal').textContent = money(data.totals.held_amount);
  $('#payableTotal').textContent = money(data.totals.driver_payable);
  $('#commissionTotal').textContent = money(data.totals.commission_earned);
  $('#settlements').innerHTML = data.rows.length ? data.rows.map((row) => {
    const settlement = row.settlement_status === 'payable'
      ? `<button class="button settle-button" data-settle="${Number(row.id)}">Record payout</button>`
      : row.settlement_status === 'paid'
        ? `Paid ${row.settlement_reference ? `· ${esc(row.settlement_reference)}` : ''}`
        : esc(row.settlement_status || 'held');
    return `<tr>
      <td>#${Number(row.id)}<br><small>${esc(row.payment_method || 'payment')}</small></td>
      <td>${esc(row.driver_name || 'Not assigned')}<br><small>${esc(row.driver_phone || '')}</small></td>
      <td>${esc(row.status)}</td>
      <td>${money(row.price)}</td>
      <td>${money(row.commission_amount)} (${Number(row.commission_percent || 0)}%)</td>
      <td>${money(row.driver_amount)}</td>
      <td>${settlement}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="7">No collected trips yet.</td></tr>';

  document.querySelectorAll('[data-settle]').forEach((button) => {
    button.onclick = async () => {
      const reference = window.prompt('Enter the M-Pesa or bank payout receipt/reference:');
      if (!reference || !reference.trim()) return;
      button.disabled = true;
      try {
        await adminApi(`settlements/${button.dataset.settle}/paid`, {
          method: 'POST', body: JSON.stringify({ reference: reference.trim() }),
        });
        $('#settlementMessage').textContent = 'Payout recorded.';
        await loadSettlements();
      } catch (error) {
        $('#settlementMessage').textContent = error.message;
        button.disabled = false;
      }
    };
  });
}

$('#loginForm').onsubmit = async (event) => {
  event.preventDefault();
  adminKey = $('#adminKey').value;
  $('#loginError').textContent = '';
  try {
    showDashboard();
    await Promise.all([loadSettings(), loadSettlements()]);
  } catch (error) {
    $('#loginError').textContent = error.message;
    lockDashboard();
  }
};

$('#logout').onclick = lockDashboard;

$('#saveSettings').onclick = async () => {
  const button = $('#saveSettings');
  const message = $('#settingsMessage');
  const truckTypes = [...document.querySelectorAll('.price-row')].map((row) => ({
    id: row.dataset.truck,
    base: Number(row.querySelector('[data-price="base"]').value),
    perKm: Number(row.querySelector('[data-price="perKm"]').value),
  }));
  button.disabled = true;
  message.textContent = '';
  try {
    const result = await adminApi('settings', {
      method: 'PUT',
      body: JSON.stringify({ commissionPercent: Number($('#commissionPercent').value), truckTypes }),
    });
    $('#commissionPercent').value = result.commissionPercent;
    message.textContent = 'Pricing and commission saved. New trips will use these values.';
    await loadSettings();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
