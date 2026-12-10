PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS licenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_hash TEXT NOT NULL UNIQUE,
  key_hint TEXT NOT NULL,
  duration_days INTEGER NOT NULL CHECK (duration_days >= 0 AND duration_days <= 3650),
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  activated_at TEXT,
  expires_at TEXT,
  device_hash TEXT,
  hardware_hash TEXT,
  revoked_at TEXT,
  last_verified_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_licenses_key_hash ON licenses(key_hash);
CREATE INDEX IF NOT EXISTS idx_licenses_key_hint ON licenses(key_hint);
CREATE INDEX IF NOT EXISTS idx_licenses_created_at ON licenses(created_at);

CREATE TABLE IF NOT EXISTS aki_shop_customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT,
  discord_id TEXT UNIQUE,
  discord_name TEXT,
  created_at TEXT NOT NULL,
  reset_token_hash TEXT,
  reset_expires_at TEXT,
  must_reset INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_aki_shop_customers_username
  ON aki_shop_customers(username COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS aki_shop_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL,
  duration_days INTEGER NOT NULL,
  amount_vnd INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  payment_ref TEXT,
  created_at TEXT NOT NULL,
  reported_at TEXT,
  paid_at TEXT,
  license_id INTEGER,
  issued_key TEXT,
  discord_dm_status TEXT,
  FOREIGN KEY(customer_id) REFERENCES aki_shop_customers(id),
  FOREIGN KEY(license_id) REFERENCES licenses(id)
);

CREATE INDEX IF NOT EXISTS idx_aki_shop_orders_customer
  ON aki_shop_orders(customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_aki_shop_orders_status
  ON aki_shop_orders(status, created_at);
