const test = require('node:test');
const assert = require('node:assert/strict');

function loadNotificationsWithDb(rows) {
  const dbPath = require.resolve('./db');
  const previousDb = require.cache[dbPath];
  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      prepare: () => ({
        all: async () => rows,
      }),
    },
  };
  delete require.cache[require.resolve('./notifications')];
  return {
    notifications: require('./notifications'),
    restore() {
      delete require.cache[require.resolve('./notifications')];
      if (previousDb) require.cache[dbPath] = previousDb;
      else delete require.cache[dbPath];
    },
  };
}

test('Expo push sends the saved device token and notification payload', async () => {
  const previousFetch = global.fetch;
  let request;
  const { notifications, restore } = loadNotificationsWithDb([{
    id: 1,
    platform: 'expo',
    subscription_json: JSON.stringify({ token: 'ExponentPushToken[test]' }),
  }]);
  global.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ data: { status: 'ok', id: 'ticket-1' } }) };
  };

  try {
    await notifications.sendPush(7, { title: 'Trip update', body: 'Driver assigned.', url: '/' });
    assert.equal(request.url, 'https://exp.host/--/api/v2/push/send');
    assert.deepEqual(JSON.parse(request.options.body), {
      to: 'ExponentPushToken[test]',
      title: 'Trip update',
      body: 'Driver assigned.',
      sound: 'default',
      data: { url: '/' },
    });
  } finally {
    global.fetch = previousFetch;
    restore();
  }
});

test('browser subscriptions only accept trusted push-provider HTTPS endpoints', () => {
  const { notifications, restore } = loadNotificationsWithDb([]);
  const keys = { p256dh: 'public-key', auth: 'auth-key' };

  try {
    assert.equal(notifications.validWebSubscription({
      endpoint: 'https://fcm.googleapis.com/fcm/send/subscription',
      keys,
    }), true);
    assert.equal(notifications.validWebSubscription({
      endpoint: 'https://127.0.0.1/private',
      keys,
    }), false);
    assert.equal(notifications.validWebSubscription({
      endpoint: 'http://fcm.googleapis.com/fcm/send/subscription',
      keys,
    }), false);
  } finally {
    restore();
  }
});
