const fs = require('fs');
const path = require('path');

const usePg = !!(process.env.DATABASE_URL || process.env.PG_CONNECTION_STRING);

let db;

if (usePg) {
  const { Pool } = require('pg');
  const connectionString = process.env.DATABASE_URL || process.env.PG_CONNECTION_STRING;
  const pool = new Pool({
    connectionString,
    ssl: connectionString.includes('sslmode=require') ? { rejectUnauthorized: false } : false,
  });

  function normalizeQuery(sql, params = []) {
    let i = 1;
    let text = sql.replace(/\?/g, () => `$${i++}`);
    const insertTable = text.match(/^\s*INSERT\s+INTO\s+([a-z_]+)/i);
    if (insertTable && ['users', 'requests', 'offers'].includes(insertTable[1].toLowerCase()) &&
        !/\s+RETURNING\b/i.test(text)) text += ' RETURNING id';
    return { text, values: params };
  }

  db = {
    prepare(sql) {
      return {
        get: async (...args) => {
          const res = await pool.query(normalizeQuery(sql, args));
          return res.rows[0] || undefined;
        },
        all: async (...args) => {
          const res = await pool.query(normalizeQuery(sql, args));
          return res.rows;
        },
        run: async (...args) => {
          const res = await pool.query(normalizeQuery(sql, args));
          const id = res.rows[0] && res.rows[0].id != null ? res.rows[0].id : null;
          return { changes: res.rowCount || 0, lastInsertRowid: id };
        },
      };
    },
    exec: async (sql) => pool.query(sql),
    query: async (sql, params = []) => pool.query(normalizeQuery(sql, params)),
    get: async (sql, params = []) => {
      const res = await pool.query(normalizeQuery(sql, params));
      return res.rows[0] || undefined;
    },
    all: async (sql, params = []) => {
      const res = await pool.query(normalizeQuery(sql, params));
      return res.rows;
    },
    run: async (sql, params = []) => {
      const res = await pool.query(normalizeQuery(sql, params));
      const id = res.rows[0] && res.rows[0].id != null ? res.rows[0].id : null;
      return { changes: res.rowCount || 0, lastInsertRowid: id };
    },
    transaction: (fn) => async (...args) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx = {
          prepare(sql) {
            return {
              get: async (...values) => {
                const res = await client.query(normalizeQuery(sql, values));
                return res.rows[0] || undefined;
              },
              all: async (...values) => {
                const res = await client.query(normalizeQuery(sql, values));
                return res.rows;
              },
              run: async (...values) => {
                const res = await client.query(normalizeQuery(sql, values));
                const id = res.rows[0] && res.rows[0].id != null ? res.rows[0].id : null;
                return { changes: res.rowCount || 0, lastInsertRowid: id };
              },
            };
          },
          exec: (sql) => client.query(sql),
        };
        const result = await fn(tx, ...args);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    pragma() {},
  };

  const schemaSql = `
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    phone TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user','driver')),
    reset_code_hash TEXT,
    reset_expires BIGINT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS drivers (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    truck_reg TEXT NOT NULL,
    truck_type TEXT NOT NULL,
    id_pdf TEXT NOT NULL,
    passport_pdf TEXT NOT NULL,
    truck_photo TEXT NOT NULL,
    verified INTEGER DEFAULT 1,
    availability TEXT DEFAULT 'offline',
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    loc_at TIMESTAMPTZ
  );

  CREATE TABLE IF NOT EXISTS requests (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    driver_id INTEGER REFERENCES users(id),
    truck_type TEXT NOT NULL,
    item TEXT,
    pickup_lat DOUBLE PRECISION,
    pickup_lng DOUBLE PRECISION,
    pickup_addr TEXT,
    dest_lat DOUBLE PRECISION,
    dest_lng DOUBLE PRECISION,
    dest_addr TEXT,
    distance_km DOUBLE PRECISION,
    price INTEGER,
    status TEXT DEFAULT 'pending',
    retries INTEGER DEFAULT 0,
    expires_at BIGINT,
    payment_status TEXT DEFAULT 'unpaid',
    payment_method TEXT,
    mpesa_receipt TEXT,
    mpesa_checkout_id TEXT,
    mpesa_merchant_id TEXT,
    mpesa_phone TEXT,
    pesapal_tracking_id TEXT,
    pesapal_reference TEXT,
    commission_percent DOUBLE PRECISION DEFAULT 0,
    commission_amount INTEGER DEFAULT 0,
    driver_amount INTEGER DEFAULT 0,
    settlement_status TEXT DEFAULT 'unpaid',
    settled_at TIMESTAMPTZ,
    settlement_reference TEXT,
    driver_payout_status TEXT DEFAULT 'not_due',
    driver_payout_phone TEXT,
    driver_payout_conversation_id TEXT,
    driver_payout_originator_conversation_id TEXT,
    driver_payout_receipt TEXT,
    driver_payout_failure TEXT,
    driver_payout_requested_at TIMESTAMPTZ,
    driver_payout_completed_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS offers (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES requests(id),
    driver_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT DEFAULT 'pending',
    UNIQUE (request_id, driver_id)
  );

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('web','expo')),
    subscription_key TEXT NOT NULL,
    subscription_json TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (platform, subscription_key)
  );

  CREATE TABLE IF NOT EXISTS platform_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL
  );

  ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_code_hash TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_expires BIGINT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'unpaid';
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS payment_method TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS mpesa_receipt TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS mpesa_checkout_id TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS mpesa_merchant_id TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS mpesa_phone TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS pesapal_tracking_id TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS pesapal_reference TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS commission_percent DOUBLE PRECISION DEFAULT 0;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS commission_amount INTEGER DEFAULT 0;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS driver_amount INTEGER DEFAULT 0;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS settlement_status TEXT DEFAULT 'unpaid';
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS settlement_reference TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS driver_payout_status TEXT DEFAULT 'legacy';
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS driver_payout_phone TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS driver_payout_conversation_id TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS driver_payout_originator_conversation_id TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS driver_payout_receipt TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS driver_payout_failure TEXT;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS driver_payout_requested_at TIMESTAMPTZ;
  ALTER TABLE requests ADD COLUMN IF NOT EXISTS driver_payout_completed_at TIMESTAMPTZ;
  ALTER TABLE requests ALTER COLUMN driver_payout_status SET DEFAULT 'not_due';
  CREATE INDEX IF NOT EXISTS requests_driver_payout_conversation_idx
    ON requests(driver_payout_conversation_id);
  UPDATE requests SET driver_amount=price,
    settlement_status=CASE WHEN payment_status='paid' AND status='completed' THEN 'payable'
      WHEN payment_status='paid' THEN 'held' ELSE 'unpaid' END
    WHERE driver_amount=0 AND commission_amount=0 AND commission_percent=0 AND price>0;
  UPDATE requests SET driver_payout_status='paid', driver_payout_receipt=settlement_reference
    WHERE driver_payout_status='legacy' AND settlement_status='paid';
  `;

  db.isPostgres = true;
  db.ready = pool.query(schemaSql).catch((err) => {
    console.error('Neon/Postgres database init failed:', err.message);
    process.exit(1);
  });
} else {
  const Database = require('better-sqlite3');
  const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'trackmovers.db');
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  function addColumn(table, def) {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${def}`); } catch { /* already there */ }
  }

  db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    phone TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user','driver')),
    reset_code_hash TEXT,
    reset_expires INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS drivers (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    truck_reg TEXT NOT NULL,
    truck_type TEXT NOT NULL,
    id_pdf TEXT NOT NULL,
    passport_pdf TEXT NOT NULL,
    truck_photo TEXT NOT NULL,
    verified INTEGER DEFAULT 1,
    availability TEXT DEFAULT 'offline',
    lat REAL, lng REAL, loc_at TEXT
  );

  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    driver_id INTEGER REFERENCES users(id),
    truck_type TEXT NOT NULL,
    item TEXT,
    pickup_lat REAL, pickup_lng REAL, pickup_addr TEXT,
    dest_lat REAL, dest_lng REAL, dest_addr TEXT,
    distance_km REAL,
    price INTEGER,
    status TEXT DEFAULT 'pending',
    retries INTEGER DEFAULT 0,
    expires_at INTEGER,
    payment_status TEXT DEFAULT 'unpaid',
    payment_method TEXT,
    mpesa_receipt TEXT,
    mpesa_checkout_id TEXT,
    mpesa_merchant_id TEXT,
    mpesa_phone TEXT,
    pesapal_tracking_id TEXT,
    pesapal_reference TEXT,
    commission_percent REAL DEFAULT 0,
    commission_amount INTEGER DEFAULT 0,
    driver_amount INTEGER DEFAULT 0,
    settlement_status TEXT DEFAULT 'unpaid',
    settled_at TEXT,
    settlement_reference TEXT,
    driver_payout_status TEXT DEFAULT 'not_due',
    driver_payout_phone TEXT,
    driver_payout_conversation_id TEXT,
    driver_payout_originator_conversation_id TEXT,
    driver_payout_receipt TEXT,
    driver_payout_failure TEXT,
    driver_payout_requested_at TEXT,
    driver_payout_completed_at TEXT,
    paid_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL REFERENCES requests(id),
    driver_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT DEFAULT 'pending',
    UNIQUE (request_id, driver_id)
  );

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('web','expo')),
    subscription_key TEXT NOT NULL,
    subscription_json TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (platform, subscription_key)
  );

  CREATE TABLE IF NOT EXISTS platform_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL
  );
  `);

  addColumn('users', 'reset_code_hash TEXT');
  addColumn('users', 'reset_expires INTEGER');
  addColumn('requests', "payment_status TEXT DEFAULT 'unpaid'");
  addColumn('requests', 'payment_method TEXT');
  addColumn('requests', 'mpesa_receipt TEXT');
  addColumn('requests', 'mpesa_checkout_id TEXT');
  addColumn('requests', 'mpesa_merchant_id TEXT');
  addColumn('requests', 'mpesa_phone TEXT');
  addColumn('requests', 'pesapal_tracking_id TEXT');
  addColumn('requests', 'pesapal_reference TEXT');
  addColumn('requests', 'commission_percent REAL DEFAULT 0');
  addColumn('requests', 'commission_amount INTEGER DEFAULT 0');
  addColumn('requests', 'driver_amount INTEGER DEFAULT 0');
  addColumn('requests', "settlement_status TEXT DEFAULT 'unpaid'");
  addColumn('requests', 'settled_at TEXT');
  addColumn('requests', 'settlement_reference TEXT');
  addColumn('requests', "driver_payout_status TEXT DEFAULT 'legacy'");
  addColumn('requests', 'driver_payout_phone TEXT');
  addColumn('requests', 'driver_payout_conversation_id TEXT');
  addColumn('requests', 'driver_payout_originator_conversation_id TEXT');
  addColumn('requests', 'driver_payout_receipt TEXT');
  addColumn('requests', 'driver_payout_failure TEXT');
  addColumn('requests', 'driver_payout_requested_at TEXT');
  addColumn('requests', 'driver_payout_completed_at TEXT');
  addColumn('requests', 'paid_at TEXT');
  db.exec(`CREATE INDEX IF NOT EXISTS requests_driver_payout_conversation_idx
    ON requests(driver_payout_conversation_id)`);
  db.exec(`UPDATE requests SET driver_payout_status='paid', driver_payout_receipt=settlement_reference
    WHERE driver_payout_status='legacy' AND settlement_status='paid'`);
  db.exec(`UPDATE requests SET driver_amount=price,
    settlement_status=CASE WHEN payment_status='paid' AND status='completed' THEN 'payable'
      WHEN payment_status='paid' THEN 'held' ELSE 'unpaid' END
    WHERE driver_amount=0 AND commission_amount=0 AND commission_percent=0 AND price>0`);
  db.isPostgres = false;
  db.ready = Promise.resolve();
}

module.exports = db;
