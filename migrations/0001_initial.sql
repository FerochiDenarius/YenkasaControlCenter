PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY NOT NULL,
  legal_name TEXT NOT NULL CHECK (length(legal_name) BETWEEN 2 AND 200),
  registration_number TEXT NOT NULL,
  normalized_registration_number TEXT NOT NULL,
  country_code TEXT NOT NULL CHECK (length(country_code) = 2),
  contact_email TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING','VERIFIED','REJECTED')),
  verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(country_code, normalized_registration_number)
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY NOT NULL,
  product_code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY NOT NULL,
  plan_code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  min_branches INTEGER NOT NULL DEFAULT 1 CHECK (min_branches >= 1),
  max_branches INTEGER CHECK (max_branches IS NULL OR max_branches >= min_branches),
  monthly_price_pesewas INTEGER CHECK (monthly_price_pesewas IS NULL OR monthly_price_pesewas >= 0),
  trial_months INTEGER NOT NULL DEFAULT 6 CHECK (trial_months >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  features_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(features_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('TRIAL','ACTIVE','GRACE_PERIOD','EXPIRED','SUSPENDED','CANCELLED','COMPLIMENTARY')),
  trial_started_at TEXT NOT NULL,
  trial_ends_at TEXT NOT NULL,
  period_started_at TEXT NOT NULL,
  period_ends_at TEXT NOT NULL,
  grace_ends_at TEXT,
  custom_monthly_price_pesewas INTEGER CHECK (custom_monthly_price_pesewas IS NULL OR custom_monthly_price_pesewas >= 0),
  max_branches_override INTEGER CHECK (max_branches_override IS NULL OR max_branches_override >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(company_id, product_id)
);

CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  branch_code TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(company_id, branch_code)
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  device_public_id TEXT NOT NULL,
  credential_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEACTIVATED','REVOKED')),
  activated_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  deactivated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(branch_id, product_id, device_public_id),
  UNIQUE(id, company_id, branch_id, product_id)
);

CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY NOT NULL,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','REVOKED','EXPIRED')),
  features_json TEXT NOT NULL CHECK (json_valid(features_json)),
  max_branches INTEGER NOT NULL CHECK (max_branches >= 1),
  issued_at TEXT NOT NULL,
  subscription_expires_at TEXT NOT NULL,
  offline_expires_at TEXT NOT NULL,
  signing_key_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(branch_id, device_id, product_id),
  FOREIGN KEY(device_id, company_id, branch_id, product_id)
    REFERENCES devices(id, company_id, branch_id, product_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY NOT NULL,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL DEFAULT 'PAYSTACK',
  provider_reference TEXT NOT NULL UNIQUE,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  currency TEXT NOT NULL DEFAULT 'GHS' CHECK (currency = 'GHS'),
  status TEXT NOT NULL CHECK (status IN ('INITIALIZED','PENDING','SUCCEEDED','FAILED','REFUNDED')),
  paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS license_verifications (
  id TEXT PRIMARY KEY NOT NULL,
  license_id TEXT REFERENCES licenses(id) ON DELETE SET NULL,
  company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('VALID','EXPIRED','SUSPENDED','INVALID','REVOKED')),
  verified_at TEXT NOT NULL,
  request_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN','SUPPORT_ADMIN','BILLING_ADMIN','READ_ONLY')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  mfa_required INTEGER NOT NULL DEFAULT 1 CHECK (mfa_required IN (0,1)),
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY NOT NULL,
  actor_admin_id TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  request_id TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key TEXT PRIMARY KEY NOT NULL,
  setting_value TEXT NOT NULL,
  value_type TEXT NOT NULL DEFAULT 'STRING' CHECK (value_type IN ('STRING','INTEGER','BOOLEAN','JSON')),
  updated_by TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limit_counters (
  bucket_key TEXT PRIMARY KEY NOT NULL,
  window_started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 0),
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_company_status ON subscriptions(company_id, status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_product_status ON subscriptions(product_id, status);
CREATE INDEX IF NOT EXISTS idx_branches_company_status ON branches(company_id, status);
CREATE INDEX IF NOT EXISTS idx_devices_company_product_status ON devices(company_id, product_id, status);
CREATE INDEX IF NOT EXISTS idx_licenses_company_product_status ON licenses(company_id, product_id, status);
CREATE INDEX IF NOT EXISTS idx_licenses_device_status ON licenses(device_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_company_created ON payments(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_verifications_verified_at ON license_verifications(verified_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_company_created ON audit_logs(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rate_limit_expires ON rate_limit_counters(expires_at);

CREATE TRIGGER IF NOT EXISTS enforce_branch_limit_before_insert
BEFORE INSERT ON branches
WHEN NEW.status = 'ACTIVE'
BEGIN
  SELECT CASE WHEN (
    SELECT COUNT(*) FROM branches b WHERE b.company_id = NEW.company_id AND b.status = 'ACTIVE'
  ) >= COALESCE((
    SELECT s.max_branches_override
    FROM subscriptions s
    JOIN products p ON p.id = s.product_id
    JOIN subscription_plans sp ON sp.id = s.plan_id
    WHERE s.company_id = NEW.company_id
      AND p.product_code IN ('business-suite','school-management','block-factory','builders-stock')
      AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY')
    ORDER BY CASE WHEN p.product_code = 'business-suite' THEN 0 ELSE 1 END
    LIMIT 1
  ), (
    SELECT sp.max_branches FROM subscriptions s JOIN subscription_plans sp ON sp.id=s.plan_id
    WHERE s.company_id = NEW.company_id AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY') LIMIT 1
  ), 1)
  THEN RAISE(ABORT, 'subscription branch limit reached') END;
END;

CREATE TRIGGER IF NOT EXISTS enforce_branch_limit_before_activation
BEFORE UPDATE OF status ON branches
WHEN NEW.status = 'ACTIVE' AND OLD.status != 'ACTIVE'
BEGIN
  SELECT CASE WHEN (
    SELECT COUNT(*) FROM branches b WHERE b.company_id = NEW.company_id AND b.status = 'ACTIVE'
  ) >= COALESCE((
    SELECT s.max_branches_override FROM subscriptions s
    WHERE s.company_id=NEW.company_id AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY')
    ORDER BY s.created_at LIMIT 1
  ), (
    SELECT sp.max_branches FROM subscriptions s JOIN subscription_plans sp ON sp.id=s.plan_id
    WHERE s.company_id=NEW.company_id AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY')
    ORDER BY s.created_at LIMIT 1
  ), 1)
  THEN RAISE(ABORT, 'subscription branch limit reached') END;
END;

INSERT OR IGNORE INTO products (id, product_code, display_name, active, created_at) VALUES
  ('product-builders-stock', 'builders-stock', 'YenkasaBuildersStock', 1, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('product-business-suite', 'business-suite', 'YenkasaBusinessSuite', 1, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('product-school-management', 'school-management', 'Yenkasa School Management', 1, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('product-block-factory', 'block-factory', 'Yenkasa Block Factory Manufacturing', 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO subscription_plans (id, plan_code, display_name, min_branches, max_branches, monthly_price_pesewas, trial_months, active, features_json, created_at, updated_at) VALUES
  ('plan-basic', 'BASIC', 'Basic', 1, 1, 10000, 6, 1, '["core"]', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('plan-business', 'BUSINESS', 'Business', 2, 3, 25000, 6, 1, '["core","multi_branch"]', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('plan-enterprise', 'ENTERPRISE', 'Enterprise', 4, 5, 35000, 6, 1, '["core","multi_branch","priority_support"]', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('plan-custom', 'CUSTOM', 'Custom', 6, NULL, NULL, 6, 1, '["core","custom"]', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO system_settings (setting_key, setting_value, value_type, updated_at) VALUES
  ('trial_months', '6', 'INTEGER', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('grace_period_days', '7', 'INTEGER', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('branch_thresholds_json', '{"basic":1,"business":3,"enterprise":5,"custom_min":6}', 'JSON', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('company_verification_required', 'true', 'BOOLEAN', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
