-- Preserve the legacy binding and subscription ledger. Headquarters has no branch.
CREATE TABLE beverage_licensing_companies (
  central_company_id TEXT PRIMARY KEY,
  source_company_id TEXT NOT NULL UNIQUE,
  company_id TEXT NOT NULL UNIQUE REFERENCES companies(id)
);

CREATE TABLE beverage_licensing_devices (
  id TEXT PRIMARY KEY,
  central_installation_id TEXT NOT NULL UNIQUE,
  installation_id TEXT NOT NULL UNIQUE,
  central_company_id TEXT NOT NULL REFERENCES beverage_licensing_companies(central_company_id),
  source_company_id TEXT NOT NULL,
  central_branch_id TEXT,
  source_branch_id TEXT,
  branch_id TEXT REFERENCES branches(id),
  credential_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  CHECK ((central_branch_id IS NULL AND source_branch_id IS NULL AND branch_id IS NULL) OR
         (central_branch_id IS NOT NULL AND source_branch_id IS NOT NULL AND branch_id IS NOT NULL))
);
