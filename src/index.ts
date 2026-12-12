import { Hono } from 'hono';
import { beverageIdentity, beverageProduct, provisionBeverage, readBeverageLicense } from './beverage-licensing';

type Bindings = {
  DB: D1Database;
  DEVELOPER_CONSOLE_VERIFY_URL?: string;
  REGISTRATION_RATE_LIMITER: RateLimit;
  REGISTRATION_ENABLED?: 'true' | 'false';
  ENVIRONMENT: 'development' | 'staging' | 'production';
};

type Variables = { requestId: string };
type App = Hono<{ Bindings: Bindings; Variables: Variables }>;

const app: App = new Hono();
const validProductCodes = new Set([
  'builders-stock', 'business-suite', 'school-management', 'block-factory', 'beverage-water-manufacturing',
]);

app.use('*', async (c, next) => {
  c.set('requestId', crypto.randomUUID());
  await next();
  c.header('X-Request-Id', c.get('requestId'));
  const publicCatalog = c.req.method === 'GET' && ['/api/v1/plans', '/api/v1/products'].includes(c.req.path);
  c.header('Cache-Control', publicCatalog ? 'public, max-age=30, s-maxage=30' : 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (c.env.ENVIRONMENT === 'production') c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
});

app.onError((error, c) => {
  console.error(JSON.stringify({ level: 'error', requestId: c.get('requestId'), route: c.req.path, errorName: error.name }));
  return c.json({ error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.', requestId: c.get('requestId') } }, 500);
});

app.get('/health', async (c) => {
  try {
    await c.env.DB.prepare('SELECT 1 AS ok').first();
    return c.json({ status: 'ok', service: 'yenkasa-license-server', database: 'connected', environment: c.env.ENVIRONMENT ?? 'development' });
  } catch {
    return c.json({ status: 'degraded', service: 'yenkasa-license-server', database: 'unavailable' }, 503);
  }
});

app.get('/api/v1/plans', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT plan_code AS code, display_name AS name, min_branches AS minBranches,
      max_branches AS maxBranches, monthly_price_pesewas AS monthlyPricePesewas,
      trial_months AS trialMonths, features_json AS features
     FROM subscription_plans WHERE active = 1 ORDER BY min_branches ASC`,
  ).all<{ code: string; name: string; minBranches: number; maxBranches: number | null; monthlyPricePesewas: number | null; trialMonths: number; features: string }>();
  return c.json({ plans: results.map((plan) => ({ ...plan, features: JSON.parse(plan.features) as string[] })) });
});

app.get('/api/v1/products', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT product_code AS code, display_name AS name FROM products WHERE active=1 ORDER BY display_name',
  ).all<{ code: string; name: string }>();
  return c.json({ products: results });
});

app.post('/api/v1/companies/register', async (c) => {
  if (c.env.ENVIRONMENT === 'production' && c.env.REGISTRATION_ENABLED !== 'true') {
    return apiError(c, 503, 'REGISTRATION_UNAVAILABLE', 'Company registration is temporarily unavailable.');
  }

  const identity = c.req.header('CF-Connecting-IP') ?? 'local-development';
  const rateLimit = await c.env.REGISTRATION_RATE_LIMITER.limit({ key: identity });
  if (!rateLimit.success) return apiError(c, 429, 'RATE_LIMITED', 'Too many registration attempts. Try again later.');

  const contentLength = Number(c.req.header('Content-Length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > 16_384) {
    return apiError(c, 413, 'PAYLOAD_TOO_LARGE', 'The request body cannot exceed 16 KB.');
  }
  if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return apiError(c, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.');
  }

  let input: unknown;
  try { input = await c.req.json(); }
  catch { return apiError(c, 400, 'INVALID_JSON', 'Request body must be valid JSON.'); }
  const parsed = validateCompanyRegistration(input);
  if (!parsed.ok) return apiError(c, 422, 'VALIDATION_ERROR', parsed.message);
  if (parsed.value.productCode === beverageProduct)
    return apiError(c, 403, 'VERIFIED_INSTALLATION_REQUIRED', 'Beverage subscriptions require a verified installation.');
  const product = await c.env.DB.prepare('SELECT id FROM products WHERE product_code=? AND active=1').bind(parsed.value.productCode).first<{ id: string }>();
  if (!product) return apiError(c, 422, 'UNKNOWN_PRODUCT', 'The selected Yenkasa product is not available.');

  const timestamp = new Date().toISOString();
  const companyId = crypto.randomUUID();
  const subscriptionId = crypto.randomUUID();
  const branchId = crypto.randomUUID();
  const trialMonths = await settingInteger(c.env.DB, 'trial_months', 3);
  const trialEnd = addCalendarMonths(new Date(timestamp), trialMonths).toISOString();
  const branchName = parsed.value.branchName || 'Main Office';

  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO companies (id, legal_name, registration_number, normalized_registration_number,
          country_code, contact_email, verification_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      ).bind(companyId, parsed.value.legalName, parsed.value.registrationNumber, normalizeRegistration(parsed.value.registrationNumber), parsed.value.countryCode, parsed.value.contactEmail, timestamp, timestamp),
      c.env.DB.prepare(
        `INSERT INTO subscriptions (id, company_id, product_id, plan_id, status, trial_started_at,
          trial_ends_at, period_started_at, period_ends_at, created_at, updated_at)
         VALUES (?, ?, ?, 'plan-basic', 'TRIAL', ?, ?, ?, ?, ?, ?)`,
      ).bind(subscriptionId, companyId, product.id, timestamp, trialEnd, timestamp, trialEnd, timestamp, timestamp),
      c.env.DB.prepare(
        `INSERT INTO branches (id, company_id, branch_code, display_name, status, created_at, updated_at)
         VALUES (?, ?, 'MAIN', ?, 'ACTIVE', ?, ?)`,
      ).bind(branchId, companyId, branchName, timestamp, timestamp),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('UNIQUE constraint failed: companies.country_code, companies.normalized_registration_number')) {
      return apiError(c, 409, 'REGISTRATION_EXISTS', 'A company with this country and registration number is already registered.');
    }
    throw error;
  }

  return c.json({
    company: { id: companyId, legalName: parsed.value.legalName, verificationStatus: 'PENDING' },
    branch: { id: branchId, name: branchName, status: 'ACTIVE' },
    subscription: {
      id: subscriptionId,
      productCode: parsed.value.productCode,
      status: 'TRIAL',
      trialStartedAt: timestamp,
      trialEndsAt: trialEnd,
      verificationRequired: true,
    },
  }, 201);
});

// Read-only entitlement lookup. Device credentials are provisioned by a separate trusted enrollment flow.
app.post('/api/v1/licensing/exchange', async (c) => {
  const denied = () => c.json({error:{code:'UNAUTHORIZED'}},401);
  const unavailable = () => c.json({error:{code:'VERIFICATION_UNAVAILABLE'}},503);
  const token = /^Bearer ([a-f0-9-]{73})$/.exec(c.req.header('Authorization') ?? '')?.[1];
  const installationId = c.req.header('X-Installation-Id') ?? '';
  if (!token || !/^[a-zA-Z0-9-]{1,128}$/.test(installationId)) return denied();
  const limit = await c.env.REGISTRATION_RATE_LIMITER.limit({key:'exchange:'+(c.req.header('CF-Connecting-IP') ?? 'local')});
  if (!limit.success) return c.json({error:{code:'RATE_LIMITED'}},429);
  const result = await verifyInstallation(c.env, installationId, token);
  if (result === 'unavailable') return unavailable();
  if (!result) return denied();
  const identity = result;
  const verified = beverageIdentity(identity, installationId);
  if (identity.product_code !== undefined || c.req.header('X-Workspace-Company-Id')) {
    if (!verified || c.req.header('X-Workspace-Company-Id') !== verified.source_company_id ||
        (c.req.header('X-Source-Branch-Id') || null) !== verified.source_branch_id) return denied();
    const now = new Date();
    const provisioned = await provisionBeverage(c.env.DB, verified, token, c.env.ENVIRONMENT,
      now.toISOString(), addCalendarMonths(now, 3).toISOString());
    if ('error' in provisioned) return c.json({ error: { code: provisioned.error } }, 409);
    return c.json(provisioned.value, 201);
  }
  if (identity.installation_id !== installationId ||
      !['central_installation_id','central_company_id','central_branch_id','application_key'].every(
        key => typeof identity[key] === 'string' && /^[a-zA-Z0-9-]{1,128}$/.test(identity[key] as string))) return denied();
  const credential = Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(credential))),b=>b.toString(16).padStart(2,'0')).join('');
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const inserted = await c.env.DB.prepare(`
    INSERT INTO devices (id,company_id,branch_id,product_id,device_public_id,credential_hash,display_name,status,activated_at,last_seen_at,created_at,updated_at)
    SELECT ?,m.company_id,m.branch_id,m.product_id,?,?,'Verified installation','ACTIVE',?,?,?,?
    FROM verified_installation_bindings m
    JOIN companies co ON co.id=m.company_id AND co.verification_status='VERIFIED'
    JOIN branches b ON b.id=m.branch_id AND b.company_id=m.company_id AND b.status='ACTIVE'
    JOIN products p ON p.id=m.product_id AND p.active=1 AND p.product_code='beverage-water-manufacturing'
    JOIN subscriptions s ON s.company_id=m.company_id AND s.product_id=m.product_id
    WHERE m.central_installation_id=? AND m.installation_id=? AND m.central_company_id=?
      AND m.central_branch_id=? AND m.application_key=? AND m.revoked_at IS NULL
    ON CONFLICT(branch_id,product_id,device_public_id) DO NOTHING
  `).bind(id,installationId,hash,now,now,now,now,identity.central_installation_id,installationId,identity.central_company_id,identity.central_branch_id,identity.application_key).run();
  if (inserted.meta.changes !== 1) return denied();
  const binding = await c.env.DB.prepare('SELECT company_id AS companyId, branch_id AS branchId FROM devices WHERE id=?').bind(id).first<{companyId:string;branchId:string}>();
  if (!binding) return unavailable();
  return c.json({deviceId:id,credential,productCode:'beverage-water-manufacturing',...binding},201);
});

app.get('/api/v1/entitlements/:productCode', async (c) => {
  const productCode = c.req.param('productCode');
  const deviceId = c.req.header('X-Device-Id') ?? '';
  const token = /^Bearer ([a-f0-9]{64})$/.exec(c.req.header('Authorization') ?? '')?.[1];
  if (!token || !/^[a-zA-Z0-9-]{1,128}$/.test(deviceId) || !validProductCodes.has(productCode)) {
    return c.json({ error: { code: 'UNAUTHORIZED' } }, 401);
  }
  if (productCode === beverageProduct) {
    const installationId = c.req.header('X-Installation-Id') ?? '';
    const installationKey = /^Bearer ([a-f0-9-]{73})$/.exec(c.req.header('X-Installation-Authorization') ?? '')?.[1];
    if (installationId || installationKey) {
      if (!installationKey || !/^[a-zA-Z0-9-]{1,128}$/.test(installationId))
        return c.json({ error: { code: 'UNAUTHORIZED' } }, 401);
      const identity = await verifyInstallation(c.env, installationId, installationKey);
      if (identity === 'unavailable') return c.json({ error: { code: 'VERIFICATION_UNAVAILABLE' } }, 503);
      const verified = identity && beverageIdentity(identity, installationId);
      const entitlement = verified && await readBeverageLicense(c.env.DB, deviceId, token, verified);
      if (!entitlement) return c.json({ error: { code: 'UNAUTHORIZED' } }, 401);
      return c.json(entitlement);
    }
  }
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), b => b.toString(16).padStart(2, '0')).join('');
  const row = await c.env.DB.prepare(`
    SELECT d.id AS deviceId, d.company_id AS companyId, d.branch_id AS branchId,
      s.id AS subscriptionId, s.status, s.period_ends_at AS periodEndsAt,
      s.trial_ends_at AS trialEndsAt, s.grace_ends_at AS graceEndsAt,
      sp.plan_code AS planCode
    FROM devices d
    JOIN companies co ON co.id=d.company_id AND co.verification_status='VERIFIED'
    JOIN branches b ON b.id=d.branch_id AND b.company_id=d.company_id AND b.status='ACTIVE'
    JOIN products p ON p.id=d.product_id AND p.active=1
    JOIN subscriptions s ON s.company_id=d.company_id AND s.product_id=d.product_id
    JOIN subscription_plans sp ON sp.id=s.plan_id AND sp.active=1
    WHERE d.id=? AND d.credential_hash=? AND d.status='ACTIVE' AND p.product_code=?
    AND NOT EXISTS (SELECT 1 FROM beverage_licensing_devices bd WHERE bd.installation_id=d.device_public_id AND p.product_code='beverage-water-manufacturing')
    AND NOT EXISTS (SELECT 1 FROM verified_installation_bindings m WHERE m.installation_id=d.device_public_id AND m.product_id=d.product_id AND (m.revoked_at IS NOT NULL OR m.company_id<>d.company_id OR m.branch_id<>d.branch_id))
  `).bind(deviceId, hash, productCode).first<{deviceId:string; companyId:string; branchId:string; subscriptionId:string; status:string; periodEndsAt:string; trialEndsAt:string; graceEndsAt:string|null; planCode:string}>();
  if (!row) return c.json({ error: { code: 'UNAUTHORIZED' } }, 401);
  const expiry = row.status === 'TRIAL' ? row.trialEndsAt : row.status === 'GRACE_PERIOD' ? row.graceEndsAt : row.periodEndsAt;
  const valid = ['TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY'].includes(row.status) && expiry !== null && Date.parse(expiry) > Date.now();
  return c.json({ ...row, productCode, valid, expiresAt: expiry, checkedAt: new Date().toISOString() });
});

async function verifyInstallation(env: Bindings, installationId: string, token: string):
    Promise<Record<string, unknown> | 'unavailable' | null> {
  if (!env.DEVELOPER_CONSOLE_VERIFY_URL) return 'unavailable';
  try {
    const url = new URL(env.DEVELOPER_CONSOLE_VERIFY_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return 'unavailable';
    const response = await fetch(url, {
      // The deployed Worker compatibility date does not support redirect: 'error'.
      // Manual mode still prevents forwarding the installation credential to a redirect.
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ installation_id: installationId }),
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) {
      console.warn('Licensing verifier upstream status', response.status);
      return 'unavailable';
    }
    const identity: unknown = await response.json();
    return identity && typeof identity === 'object' && !Array.isArray(identity)
      ? identity as Record<string, unknown> : 'unavailable';
  } catch (error) {
    console.warn('Licensing verifier transport failed', error instanceof Error ? error.name : 'UnknownError');
    return 'unavailable';
  }
}

app.notFound((c) => apiError(c, 404, 'NOT_FOUND', 'The requested endpoint does not exist.'));

export default app;

function validateCompanyRegistration(input: unknown):
  | { ok: true; value: { legalName: string; registrationNumber: string; countryCode: string; contactEmail: string; productCode: string; branchName: string } }
  | { ok: false; message: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, message: 'A JSON object is required.' };
  const value = input as Record<string, unknown>;
  const legalName = typeof value.legalName === 'string' ? value.legalName.trim() : '';
  const registrationNumber = typeof value.registrationNumber === 'string' ? value.registrationNumber.trim() : '';
  const countryCode = typeof value.countryCode === 'string' ? value.countryCode.trim().toUpperCase() : '';
  const contactEmail = typeof value.contactEmail === 'string' ? value.contactEmail.trim().toLowerCase() : '';
  const productCode = typeof value.productCode === 'string' ? value.productCode.trim().toLowerCase() : '';
  const branchName = typeof value.branchName === 'string' ? value.branchName.trim() : '';
  if (legalName.length < 2 || legalName.length > 200) return { ok: false, message: 'legalName must contain 2 to 200 characters.' };
  if (registrationNumber.length < 2 || registrationNumber.length > 80) return { ok: false, message: 'registrationNumber must contain 2 to 80 characters.' };
  if (!/^[A-Z]{2}$/.test(countryCode)) return { ok: false, message: 'countryCode must be a two-letter ISO country code.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail) || contactEmail.length > 254) return { ok: false, message: 'contactEmail must be a valid email address.' };
  if (!validProductCodes.has(productCode)) return { ok: false, message: 'productCode must identify a supported Yenkasa product.' };
  if (branchName.length > 200) return { ok: false, message: 'branchName cannot exceed 200 characters.' };
  return { ok: true, value: { legalName, registrationNumber, countryCode, contactEmail, productCode, branchName } };
}

function normalizeRegistration(value: string) { return value.toUpperCase().replace(/[^A-Z0-9]/g, ''); }

function addCalendarMonths(date: Date, months: number) {
  const originalDay = date.getUTCDate();
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()));
  const finalDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(originalDay, finalDay));
  return result;
}

async function settingInteger(db: D1Database, key: string, fallback: number) {
  const row = await db.prepare('SELECT setting_value FROM system_settings WHERE setting_key=?').bind(key).first<{ setting_value: string }>();
  const parsed = Number(row?.setting_value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function apiError(c: Parameters<Parameters<App['notFound']>[0]>[0], status: 400 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 500 | 503, code: string, message: string, headers?: Record<string, string>) {
  return c.json({ error: { code, message, requestId: c.get('requestId') } }, status, headers);
}
