const configured = () => !!(
  process.env.PESAPAL_CONSUMER_KEY &&
  process.env.PESAPAL_CONSUMER_SECRET &&
  process.env.APP_BASE_URL
);

const BASE = process.env.PESAPAL_ENV === 'production'
  ? 'https://pay.pesapal.com/v3'
  : 'https://cybqa.pesapal.com/pesapalv3';

let accessToken = null;
let tokenExpiresAt = 0;
let ipnId = process.env.PESAPAL_IPN_ID || null;

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(data.error && data.error.message || data.message || `PesaPal request failed (${res.status})`);
  }
  return data;
}

async function getToken() {
  if (accessToken && Date.now() < tokenExpiresAt) return accessToken;
  const data = await request('/api/Auth/RequestToken', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      consumer_key: process.env.PESAPAL_CONSUMER_KEY,
      consumer_secret: process.env.PESAPAL_CONSUMER_SECRET,
    }),
  });
  if (!data.token) throw new Error(data.message || 'PesaPal did not return an access token');
  accessToken = data.token;
  const expiry = Date.parse(data.expiryDate);
  tokenExpiresAt = Number.isFinite(expiry) ? expiry - 30000 : Date.now() + 4 * 60 * 1000;
  return accessToken;
}

async function authenticated(path, options = {}) {
  const token = await getToken();
  return request(path, {
    ...options,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
}

async function getIpnId() {
  if (ipnId) return ipnId;
  const url = process.env.PESAPAL_IPN_URL || `${process.env.APP_BASE_URL.replace(/\/+$/, '')}/api/payments/pesapal/ipn`;
  const data = await authenticated('/api/URLSetup/RegisterIPN', {
    method: 'POST',
    body: JSON.stringify({ url, ipn_notification_type: 'GET' }),
  });
  if (!data.ipn_id) throw new Error(data.message || 'PesaPal did not register the IPN URL');
  ipnId = data.ipn_id;
  return ipnId;
}

async function submitOrder({ reference, amount, description, customer, requestId }) {
  if (!configured()) throw new Error('PesaPal is not configured. Set PESAPAL_CONSUMER_KEY, PESAPAL_CONSUMER_SECRET, and APP_BASE_URL.');
  const notificationId = await getIpnId();
  const baseUrl = process.env.APP_BASE_URL.replace(/\/+$/, '');
  const data = await authenticated('/api/Transactions/SubmitOrderRequest', {
    method: 'POST',
    body: JSON.stringify({
      id: reference,
      currency: 'KES',
      amount,
      description: String(description).slice(0, 100),
      callback_url: `${baseUrl}/?payment=pesapal&requestId=${encodeURIComponent(requestId)}`,
      cancellation_url: `${baseUrl}/?payment=cancelled&requestId=${encodeURIComponent(requestId)}`,
      notification_id: notificationId,
      billing_address: {
        phone_number: customer.phone,
        email_address: customer.email,
        country_code: 'KE',
        first_name: customer.name.split(/\s+/)[0] || 'Customer',
        last_name: customer.name.split(/\s+/).slice(1).join(' ') || 'Customer',
      },
    }),
  });
  if (!data.order_tracking_id || !data.redirect_url) {
    throw new Error(data.message || 'PesaPal did not return a checkout link');
  }
  return { trackingId: data.order_tracking_id, redirectUrl: data.redirect_url };
}

async function transactionStatus(trackingId) {
  if (!configured()) throw new Error('PesaPal is not configured');
  return authenticated(`/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(trackingId)}`);
}

module.exports = { configured, submitOrder, transactionStatus };
