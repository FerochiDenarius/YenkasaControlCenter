import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

// Isolated local D1 checks. Never run against remote databases.
const base = new URL(process.env.LICENSE_SERVER_URL ?? 'http://127.0.0.1:8787');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Run against isolated local worker only');
const endpoint = new URL('/api/v1/entitlements/beverage-water-manufacturing', base);
const token = randomBytes(32).toString('hex');
const device = crypto.randomUUID();
async function denied(headers, url = endpoint) {
  const response = await fetch(url, { headers, redirect: 'error' });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.json()).error.code, 'UNAUTHORIZED');
}
await denied({});
await denied({'X-Device-Id': device, Authorization: 'Bearer invalid'});
await denied({'X-Device-Id': '../invalid', Authorization: 'Bearer ' + token});
await denied({'X-Device-Id': device, Authorization: 'Bearer ' + token});
await denied({'X-Device-Id': device, Authorization: 'Bearer ' + token}, new URL('/api/v1/entitlements/unknown-product', base));
console.log('PASS missing, malformed and unknown device credentials; unknown product; no-store');

 // Fixture writes are explicitly local and use the same D1 binding as the worker.
 const { execFileSync } = await import('node:child_process');
 const { createHash } = await import('node:crypto');
 const hash = createHash('sha256').update(token).digest('hex');
 const company = crypto.randomUUID(), branch = crypto.randomUUID(), subscription = crypto.randomUUID();
 const product = 'product-beverage-water-manufacturing';
 const now = new Date().toISOString();
 const future = new Date(Date.now()+86400000).toISOString();
 const past = new Date(Date.now()-86400000).toISOString();
 function sql(statement) {
   execFileSync('npx', ['wrangler','d1','execute','DB','--local','--command',statement], {stdio:'pipe'});
 }
 const headers = {'X-Device-Id':device, Authorization:'Bearer '+token};
 async function entitlement(valid) {
   const response = await fetch(endpoint,{headers,redirect:'error'});
   assert.equal(response.status,200);
   const body=await response.json();
   assert.equal(body.valid,valid);
   assert.equal(body.companyId,company);
   assert.equal(body.branchId,branch);
   assert.equal(body.deviceId,device);
 }
 try {
   sql(`UPDATE products SET active=1 WHERE id='${product}';
   INSERT INTO companies (id,legal_name,registration_number,normalized_registration_number,country_code,contact_email,verification_status,created_at,updated_at) VALUES ('${company}','QA fixture','${company}','${company}','GH','qa@example.invalid','VERIFIED','${now}','${now}');
   INSERT INTO subscriptions (id,company_id,product_id,plan_id,status,trial_started_at,trial_ends_at,period_started_at,period_ends_at,created_at,updated_at) VALUES ('${subscription}','${company}','${product}','plan-basic','TRIAL','${past}','${future}','${past}','${future}','${now}','${now}');
   INSERT INTO branches (id,company_id,branch_code,display_name,status,created_at,updated_at) VALUES ('${branch}','${company}','MAIN','QA','ACTIVE','${now}','${now}');
   INSERT INTO devices (id,company_id,branch_id,product_id,device_public_id,credential_hash,display_name,status,activated_at,last_seen_at,created_at,updated_at) VALUES ('${device}','${company}','${branch}','${product}','${device}','${hash}','QA','ACTIVE','${now}','${now}','${now}','${now}');`);
   await entitlement(true);
   sql(`INSERT INTO verified_installation_bindings (central_installation_id,installation_id,central_company_id,central_branch_id,application_key,company_id,branch_id,product_id,created_at) VALUES ('${device}','${device}','${company}','${branch}','qa','${company}','${branch}','${product}','${now}')`);
   sql(`UPDATE verified_installation_bindings SET revoked_at='${now}' WHERE central_installation_id='${device}'`);
   await denied(headers);
   sql(`UPDATE verified_installation_bindings SET revoked_at=NULL WHERE central_installation_id='${device}'`);
   await entitlement(true);
   const exchange = new URL('/api/v1/licensing/exchange',base);
   const missing = await fetch(exchange,{method:'POST'});
   assert.equal(missing.status,401);
   const unavailable = await fetch(exchange,{method:'POST',headers:{Authorization:'Bearer '+crypto.randomUUID()+'-'+crypto.randomUUID(),'X-Installation-Id':device}});
   assert.equal(unavailable.status,503);

   sql(`UPDATE subscriptions SET trial_ends_at='${past}' WHERE id='${subscription}'`);
   await entitlement(false);
   sql(`UPDATE subscriptions SET trial_ends_at='${future}',status='SUSPENDED' WHERE id='${subscription}'`);
   await entitlement(false);
   sql(`UPDATE subscriptions SET status='TRIAL' WHERE id='${subscription}'; UPDATE devices SET status='REVOKED' WHERE id='${device}'`);
   await denied(headers);
   sql(`UPDATE devices SET status='ACTIVE' WHERE id='${device}'; UPDATE companies SET verification_status='PENDING' WHERE id='${company}'`);
   await denied(headers);
   console.log('PASS valid trial, expired trial, suspended subscription, revoked device and unverified company');
 } finally {
   sql(`DELETE FROM verified_installation_bindings WHERE central_installation_id='${device}'; DELETE FROM devices WHERE id='${device}'; DELETE FROM branches WHERE id='${branch}'; DELETE FROM subscriptions WHERE id='${subscription}'; DELETE FROM companies WHERE id='${company}'; UPDATE products SET active=0 WHERE id='${product}';`);
 }
