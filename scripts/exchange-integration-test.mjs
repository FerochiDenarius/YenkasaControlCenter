import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';

const id = randomUUID(), company = randomUUID(), branch = randomUUID(), product = 'product-beverage-water-manufacturing';
const token = randomUUID()+'-'+randomUUID();
const now = new Date().toISOString(), future = new Date(Date.now()+86400000).toISOString();
execFileSync('npx',['wrangler','deploy','--dry-run','--env=','--outdir','.exchange-test-build'],{stdio:'inherit'});
let mismatch = false, revoked = false;
let beverageFixtures;
const sqlite = new DatabaseSync(':memory:');
const db = {
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(statement.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
  prepare(sql) {
    let args=[];
    const stmt=sqlite.prepare(sql);
    const wrapper={
      bind(...values){args=values;return wrapper;},
      async first(){return stmt.get(...args)??null;},
      run(){const result=stmt.run(...args);return {success:true,meta:{changes:Number(result.changes)}};},
      async all(){return {success:true,results:stmt.all(...args)};}
    };
    return wrapper;
  }
};
const worker=(await import(pathToFileURL(resolve('.exchange-test-build/index.js')).href)).default;
const originalFetch=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const request=new Request(input,init);
  assert.equal(request.url,'https://verifier.invalid/verify');
  if (beverageFixtures) {
    const {installation_id} = await request.json();
    const fixture = beverageFixtures.get(installation_id);
    return fixture && !fixture.revoked && request.headers.get('authorization') === 'Bearer ' + fixture.token
      ? Response.json(fixture.identity) : new Response(null, {status: 401});
  }
  assert.equal(request.headers.get('authorization'),'Bearer '+token);
  assert.equal((await request.json()).installation_id,id);
  return revoked ? new Response(null,{status:401}) : Response.json({
    installation_id:id,central_installation_id:id,central_company_id:mismatch?randomUUID():company,
    central_branch_id:branch,application_key:'qa'
  });
};
const env={DB:db,ENVIRONMENT:'development',DEVELOPER_CONSOLE_VERIFY_URL:'https://verifier.invalid/verify',REGISTRATION_RATE_LIMITER:{limit:async()=>({success:true})}};
const mf={dispatchFetch:(url,init)=>worker.fetch(new Request(url,init),env,{waitUntil(){},passThroughOnException(){}})};
try {
  for(const file of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort()){
    sqlite.exec(readFileSync('migrations/'+file,'utf8'));
  }
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  await run('UPDATE products SET active=1 WHERE id=?',product);
  await run("INSERT INTO companies (id,legal_name,registration_number,normalized_registration_number,country_code,contact_email,verification_status,created_at,updated_at) VALUES (?,'QA',?,?,'GH','qa@example.invalid','VERIFIED',?,?)",company,company,company,now,now);
  await run("INSERT INTO subscriptions (id,company_id,product_id,plan_id,status,trial_started_at,trial_ends_at,period_started_at,period_ends_at,created_at,updated_at) VALUES (?,?,?,'plan-basic','TRIAL',?,?,?,?,?,?)",randomUUID(),company,product,now,future,now,future,now,now);
  await run("INSERT INTO branches (id,company_id,branch_code,display_name,status,created_at,updated_at) VALUES (?,?,'MAIN','QA','ACTIVE',?,?)",branch,company,now,now);
  await run("INSERT INTO verified_installation_bindings (central_installation_id,installation_id,central_company_id,central_branch_id,application_key,company_id,branch_id,product_id,created_at) VALUES (?,?,?,?,'qa',?,?,?,?)",id,id,company,branch,company,branch,product,now);
  const exchange=()=>mf.dispatchFetch('http://localhost/api/v1/licensing/exchange',{method:'POST',headers:{Authorization:'Bearer '+token,'X-Installation-Id':id}});
  mismatch=true; assert.equal((await exchange()).status,401); mismatch=false;
  revoked=true; assert.equal((await exchange()).status,401); revoked=false;
  const response=await exchange(); assert.equal(response.status,201);
  const issued=await response.json();
  assert.match(issued.credential,/^[a-f0-9]{64}$/);
  const entitlement=()=>mf.dispatchFetch('http://localhost/api/v1/entitlements/beverage-water-manufacturing',{headers:{Authorization:'Bearer '+issued.credential,'X-Device-Id':issued.deviceId}});
  assert.equal((await (await entitlement()).json()).valid,true);
  assert.equal((await exchange()).status,401);
  await run('UPDATE verified_installation_bindings SET revoked_at=? WHERE central_installation_id=?',now,id);
  assert.equal((await entitlement()).status,401);
  console.log('PASS exchange, mismatch, revoked verifier, duplicate issuance, entitlement and binding revocation');
  beverageFixtures = new Map();
  const centralCompany = randomUUID(), sourceCompany = randomUUID() + ':1';
  function fixture(centralCompanyId, workspaceCompanyId, branch = false) {
    const installation = randomUUID(), secret = randomUUID() + '-' + randomUUID();
    const identity = {
      installation_id: installation, central_installation_id: randomUUID(), central_company_id: centralCompanyId,
      central_branch_id: branch ? randomUUID() : null, source_company_id: workspaceCompanyId,
      source_branch_id: branch ? randomUUID() : null, company_name: 'Verified QA organization',
      branch_name: branch ? 'QA Plant' : null, application_key: 'yenkasa-business-suite',
      product_code: 'beverage-water-manufacturing', scope: branch ? 'BRANCH' : 'HEADQUARTERS',
    };
    const fixture = {identity, token: secret, revoked: false};
    beverageFixtures.set(installation, fixture);
    return fixture;
  }
  const hq = fixture(centralCompany, sourceCompany);
  const plant = fixture(centralCompany, sourceCompany, true);
  const requestExchange = ({identity, token}, overrides = {}) => mf.dispatchFetch('http://localhost/api/v1/licensing/exchange', {
    method: 'POST', headers: {'X-Installation-Id': identity.installation_id, 'X-Workspace-Company-Id': identity.source_company_id,
      ...(identity.source_branch_id ? {'X-Source-Branch-Id': identity.source_branch_id} : {}),
      Authorization: 'Bearer ' + token, ...overrides},
  });
  async function issue(fixture, status = 201) {
    const response = await requestExchange(fixture);
    assert.equal(response.status, status);
    return response.json();
  }
  const getLicense = ({identity, token}, license) => mf.dispatchFetch('http://localhost/api/v1/entitlements/beverage-water-manufacturing', {
    headers: {'X-Installation-Id': identity.installation_id, 'X-Installation-Authorization': 'Bearer ' + token,
      'X-Device-Id': license.deviceId, Authorization: 'Bearer ' + license.credential},
  });
  assert.equal((await requestExchange(hq, {'X-Workspace-Company-Id': 'another:1'})).status, 401);
  assert.equal((await requestExchange(plant, {'X-Source-Branch-Id': 'another-branch'})).status, 401);
  assert.equal((await requestExchange(hq, {Authorization: 'Bearer ' + plant.token})).status, 401);
  await issue(plant, 409);
  await run('UPDATE products SET active=0 WHERE id=?', product);
  assert.equal((await issue(hq, 409)).error.code, 'PRODUCT_INACTIVE');
  await run('UPDATE products SET active=1 WHERE id=?', product);
  const [first, retried] = await Promise.all([issue(hq), issue(hq)]);
  assert.deepEqual(first, retried);
  assert.equal(first.branchId, null);
  const trial = await (await getLicense(hq, first)).json();
  assert.equal(trial.status, 'TRIAL');
  assert.equal(trial.valid, true);
  const subscription = sqlite.prepare('SELECT * FROM subscriptions WHERE id=?').get(trial.subscriptionId);
  const start = new Date(subscription.trial_started_at);
  const end = new Date(subscription.trial_ends_at);
  assert.equal((end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth(), 3);
  assert.equal(end.getUTCDate(), Math.min(start.getUTCDate(), new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()));
  const branchLicense = await issue(plant);
  const branchEntitlement = await (await getLicense(plant, branchLicense)).json();
  assert.equal(branchEntitlement.subscriptionId, trial.subscriptionId);
  assert.equal(branchEntitlement.branchId, branchLicense.branchId);
  assert.equal((await getLicense(hq, branchLicense)).status, 401);
  const replacement = fixture(centralCompany, sourceCompany);
  const replacementLicense = await issue(replacement);
  assert.equal((await (await getLicense(replacement, replacementLicense)).json()).expiresAt, trial.expiresAt);
  await run("UPDATE subscriptions SET status='ACTIVE' WHERE id=?", trial.subscriptionId);
  await issue(hq);
  assert.equal((await (await getLicense(hq, first)).json()).status, 'ACTIVE');
  await run("UPDATE subscriptions SET status='EXPIRED' WHERE id=?", trial.subscriptionId);
  await issue(replacement);
  assert.equal((await (await getLicense(replacement, replacementLicense)).json()).valid, false);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM subscriptions WHERE company_id=?').get(first.companyId).n, 1);
  hq.revoked = true;
  assert.equal((await getLicense(hq, first)).status, 401);
  assert.equal((await requestExchange(hq)).status, 401);
  console.log('PASS scoped headquarters and branch provisioning, concurrent retry, three calendar months, paid and expired preservation, isolation and revocation');

} finally { globalThis.fetch=originalFetch; sqlite.close(); }
