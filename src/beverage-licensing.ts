export const beverageProduct = 'beverage-water-manufacturing';
const application = 'yenkasa-business-suite';
const identifier = /^[a-zA-Z0-9-]{1,128}$/;
const verifiedStates = new Set(['TRIAL', 'ACTIVE', 'GRACE_PERIOD', 'COMPLIMENTARY']);
const encoder = new TextEncoder();

export type VerifiedBeverage = {
  installation_id: string;
  central_installation_id: string;
  central_company_id: string;
  central_branch_id: string | null;
  source_company_id: string;
  source_branch_id: string | null;
  company_name: string;
  branch_name: string | null;
  scope: 'HEADQUARTERS' | 'BRANCH';
};

export function beverageIdentity(value: Record<string, unknown>, installationId: string): VerifiedBeverage | null {
  const id = (v: unknown) => typeof v === 'string' && identifier.test(v);
  const name = (v: unknown, max: number) => typeof v === 'string' && v.trim().length >= 2 && v.length <= max;
  if (value.application_key !== application || value.product_code !== beverageProduct ||
      value.installation_id !== installationId || !id(value.central_installation_id) ||
      !id(value.central_company_id) || !name(value.company_name, 200) ||
      typeof value.source_company_id !== 'string' || !/^[a-zA-Z0-9-]{1,128}:[0-9]{1,12}$/.test(value.source_company_id))
    return null;
  if (value.scope === 'HEADQUARTERS' && value.central_branch_id === null &&
      value.source_branch_id === null && value.branch_name === null) return value as VerifiedBeverage;
  if (value.scope === 'BRANCH' && id(value.central_branch_id) && id(value.source_branch_id) &&
      name(value.branch_name, 200)) return value as VerifiedBeverage;
  return null;
}

const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
export async function beverageCredentialHash(token: string) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(token)));
}

async function licensingCredential(installationKey: string, identity: VerifiedBeverage, environment: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(installationKey),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const scope = JSON.stringify(['yenkasa-licensing-v1', environment, beverageProduct, identity.central_installation_id,
    identity.central_company_id, identity.source_company_id, identity.central_branch_id, identity.source_branch_id]);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(scope)));
}

type Device = { deviceId: string; companyId: string; branchId: string | null; workspaceCompanyId: string;
  sourceBranchId: string | null; centralInstallationId: string; centralCompanyId: string;
  centralBranchId: string | null; installationId: string; subscriptionId: string; status: string;
  periodEndsAt: string; trialEndsAt: string; graceEndsAt: string | null; planCode: string; credentialHash: string };

async function deviceRecord(db: D1Database, installationId: string) {
  return db.prepare(`
    SELECT d.id AS deviceId, c.company_id AS companyId, d.branch_id AS branchId,
      d.source_company_id AS workspaceCompanyId, d.source_branch_id AS sourceBranchId,
      d.central_installation_id AS centralInstallationId, d.central_company_id AS centralCompanyId,
      d.central_branch_id AS centralBranchId, d.installation_id AS installationId, d.credential_hash AS credentialHash,
      s.id AS subscriptionId, s.status, s.period_ends_at AS periodEndsAt,
      s.trial_ends_at AS trialEndsAt, s.grace_ends_at AS graceEndsAt, sp.plan_code AS planCode
    FROM beverage_licensing_devices d
    JOIN beverage_licensing_companies c ON c.central_company_id=d.central_company_id
    JOIN companies co ON co.id=c.company_id AND co.verification_status='VERIFIED'
    JOIN products p ON p.product_code=? AND p.active=1
    JOIN subscriptions s ON s.company_id=c.company_id AND s.product_id=p.id
    JOIN subscription_plans sp ON sp.id=s.plan_id AND sp.active=1
    WHERE d.installation_id=? AND d.revoked_at IS NULL
      AND (d.branch_id IS NULL OR EXISTS (SELECT 1 FROM branches b WHERE b.id=d.branch_id AND b.company_id=c.company_id AND b.status='ACTIVE'))
      AND NOT EXISTS (SELECT 1 FROM verified_installation_bindings m
        WHERE m.installation_id=d.installation_id AND m.product_id=p.id AND
        (m.revoked_at IS NOT NULL OR m.company_id<>c.company_id OR m.central_company_id<>d.central_company_id OR m.central_branch_id IS NOT d.central_branch_id))
      AND NOT EXISTS (SELECT 1 FROM devices legacy WHERE legacy.device_public_id=d.installation_id
        AND legacy.product_id=p.id AND legacy.status<>'ACTIVE')
  `).bind(beverageProduct, installationId).first<Device>();
}

function matches(record: Device, identity: VerifiedBeverage) {
  return record.installationId === identity.installation_id &&
    record.centralInstallationId === identity.central_installation_id && record.centralCompanyId === identity.central_company_id &&
    record.workspaceCompanyId === identity.source_company_id && record.centralBranchId === identity.central_branch_id &&
    record.sourceBranchId === identity.source_branch_id;
}

export async function provisionBeverage(db: D1Database, identity: VerifiedBeverage, token: string,
    environment: string, now: string, trialEnd: string) {
  const { central_company_id: company, central_branch_id: branch, installation_id: installation } = identity;
  const product = await db.prepare('SELECT id FROM products WHERE product_code=? AND active=1')
    .bind(beverageProduct).first<{id:string}>();
  if (!product) return { error: 'PRODUCT_INACTIVE' } as const;

  // Existing paid subscriptions and trials are only adopted through trusted legacy mappings.
  const legacy = await db.prepare(`SELECT DISTINCT company_id FROM verified_installation_bindings
    WHERE central_company_id=? AND product_id=? LIMIT 2`).bind(company, product.id).all<{company_id:string}>();
  if (legacy.results.length > 1) return { error: 'ORGANIZATION_CONFLICT' } as const;
  const legacyCompany = legacy.results[0]?.company_id;
  const legacyBranch = branch ? await db.prepare(`SELECT DISTINCT branch_id FROM verified_installation_bindings
    WHERE central_company_id=? AND central_branch_id=? AND company_id=? AND product_id=? LIMIT 2`)
    .bind(company, branch, legacyCompany ?? '', product.id).all<{branch_id:string}>() : null;
  if ((legacyBranch?.results.length ?? 0) > 1) return { error: 'ORGANIZATION_CONFLICT' } as const;
  const mappedCompany = await db.prepare('SELECT company_id, source_company_id FROM beverage_licensing_companies WHERE central_company_id=?')
    .bind(company).first<{company_id:string;source_company_id:string}>();
  if (mappedCompany && (mappedCompany.source_company_id !== identity.source_company_id ||
      (legacyCompany && legacyCompany !== mappedCompany.company_id)))
    return { error: 'ORGANIZATION_CONFLICT' } as const;

  const credential = await licensingCredential(token, identity, environment);
  const hash = await beverageCredentialHash(credential);
  const companyId = mappedCompany?.company_id ?? legacyCompany ?? 'dc:' + company;
  const branchId = branch ? (legacyBranch?.results[0]?.branch_id ?? 'dc:' + branch) : null;
  const statements: D1PreparedStatement[] = [];

  if (!mappedCompany && !legacyCompany && identity.scope === 'HEADQUARTERS') {
    // No business identifier, country or contact address is accepted from the exchange client.
    // These internal identifiers occupy a reserved namespace outside public registration.
    statements.push(db.prepare(`INSERT INTO companies
      (id,legal_name,registration_number,normalized_registration_number,country_code,contact_email,verification_status,created_at,updated_at)
      SELECT ?, ?, ?, ?, 'ZZ', 'licensing@invalid.example', 'VERIFIED', ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM beverage_licensing_companies WHERE source_company_id=?)
      ON CONFLICT(id) DO NOTHING`)
      .bind(companyId, identity.company_name, companyId, companyId, now, now, identity.source_company_id));
  }
  statements.push(db.prepare(`INSERT INTO beverage_licensing_companies (central_company_id,source_company_id,company_id)
    SELECT ?,?,id FROM companies WHERE id=? AND verification_status='VERIFIED'
    ON CONFLICT DO NOTHING`).bind(company, identity.source_company_id, companyId));

  if (identity.scope === 'HEADQUARTERS' && !legacyCompany) {
    statements.push(db.prepare(`INSERT INTO subscriptions
      (id,company_id,product_id,plan_id,status,trial_started_at,trial_ends_at,period_started_at,period_ends_at,created_at,updated_at)
      SELECT ?,m.company_id,p.id,sp.id,'TRIAL',?,?,?,?,?,?
      FROM beverage_licensing_companies m
      JOIN products p ON p.id=? AND p.active=1 JOIN subscription_plans sp ON sp.id='plan-basic' AND sp.active=1
      WHERE m.central_company_id=? AND m.company_id=? AND m.source_company_id=?
      ON CONFLICT(company_id,product_id) DO NOTHING`)
      .bind(crypto.randomUUID(), now, trialEnd, now, trialEnd, now, now, product.id, company, companyId, identity.source_company_id));
  }

  if (branchId && !legacyBranch?.results.length) {
    statements.push(db.prepare(`INSERT INTO branches (id,company_id,branch_code,display_name,status,created_at,updated_at)
      SELECT ?,m.company_id,?,?,'ACTIVE',?,? FROM beverage_licensing_companies m
      JOIN subscriptions s ON s.company_id=m.company_id AND s.product_id=?
      WHERE m.central_company_id=? AND m.company_id=?
      ON CONFLICT(id) DO NOTHING`).bind(branchId, branchId, identity.branch_name, now, now, product.id, company, companyId));
  }

  statements.push(db.prepare(`INSERT INTO beverage_licensing_devices
    (id,central_installation_id,installation_id,central_company_id,source_company_id,central_branch_id,source_branch_id,branch_id,credential_hash,created_at)
    SELECT ?,?,?,?,?,?,?,?,?,? FROM beverage_licensing_companies m
    JOIN subscriptions s ON s.company_id=m.company_id AND s.product_id=?
    JOIN products p ON p.id=s.product_id AND p.active=1
    WHERE m.central_company_id=? AND m.company_id=? AND m.source_company_id=?
      AND (? IS NULL OR EXISTS (SELECT 1 FROM branches b WHERE b.id=? AND b.company_id=m.company_id AND b.status='ACTIVE'))
      AND NOT EXISTS (SELECT 1 FROM verified_installation_bindings v WHERE v.installation_id=?
        AND v.product_id=p.id AND (v.revoked_at IS NOT NULL OR v.central_company_id<>m.central_company_id OR v.central_branch_id IS NOT ?))
      AND NOT EXISTS (SELECT 1 FROM devices legacy WHERE legacy.device_public_id=? AND legacy.product_id=p.id AND legacy.status<>'ACTIVE')
    ON CONFLICT(installation_id) DO UPDATE SET credential_hash=excluded.credential_hash
    WHERE beverage_licensing_devices.revoked_at IS NULL
      AND beverage_licensing_devices.central_installation_id=excluded.central_installation_id
      AND beverage_licensing_devices.central_company_id=excluded.central_company_id
      AND beverage_licensing_devices.source_company_id=excluded.source_company_id
      AND beverage_licensing_devices.central_branch_id IS excluded.central_branch_id
      AND beverage_licensing_devices.source_branch_id IS excluded.source_branch_id
      AND beverage_licensing_devices.branch_id IS excluded.branch_id`)
    .bind(crypto.randomUUID(), identity.central_installation_id, installation, company, identity.source_company_id,
      branch, identity.source_branch_id, branchId, hash, now, product.id, company, companyId, identity.source_company_id, branchId, branchId,
      installation, branch, installation));
  await db.batch(statements);

  const record = await deviceRecord(db, installation);
  if (!record || !matches(record, identity) || record.credentialHash !== hash)
    return { error: 'ORGANIZATION_PROVISIONING_REQUIRED' } as const;
  return { value: { deviceId: record.deviceId, companyId: record.companyId, branchId: record.branchId,
    workspaceCompanyId: identity.source_company_id, sourceBranchId: identity.source_branch_id,
    installationId: installation, scope: identity.scope, credential, productCode: beverageProduct } } as const;
}

export async function readBeverageLicense(db: D1Database, deviceId: string, token: string, identity: VerifiedBeverage) {
  const record = await deviceRecord(db, identity.installation_id);
  if (!record || record.deviceId !== deviceId || !matches(record, identity) ||
      record.credentialHash !== await beverageCredentialHash(token)) return null;
  const { credentialHash: _hash, centralInstallationId: _installation, centralCompanyId: _company,
    centralBranchId: _branch, ...entitlement } = record;
  const expiry = record.status === 'TRIAL' ? record.trialEndsAt :
    record.status === 'GRACE_PERIOD' ? record.graceEndsAt : record.periodEndsAt;
  return { ...entitlement, scope: identity.scope, productCode: beverageProduct, expiresAt: expiry,
    valid: verifiedStates.has(record.status) && expiry !== null && Date.parse(expiry) > Date.now(),
    checkedAt: new Date().toISOString() };
}
