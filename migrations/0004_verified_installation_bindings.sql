-- Provision only through trusted administrative workflows, never client input.
CREATE TABLE verified_installation_bindings (
  central_installation_id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL,
  central_company_id TEXT NOT NULL,
  central_branch_id TEXT NOT NULL,
  application_key TEXT NOT NULL,
  company_id TEXT NOT NULL REFERENCES companies(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(installation_id, product_id)
);
