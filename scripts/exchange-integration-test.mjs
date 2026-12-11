import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Miniflare } from 'miniflare';
import { readFileSync, readdirSync } from 'node:fs';

const id = randomUUID(), company = randomUUID(), branch = randomUUID(), product = 'product-beverage-water-manufacturing';
const token = randomUUID()+'-'+randomUUID();
const now = new Date().toISOString(), future = new Date(Date.now()+86400000).toISOString();
execFileSync('npx',['wrangler','deploy','--dry-run','--env=','--outdir','.exchange-test-build'],{stdio:'inherit'});
let mismatch = false, revoked = false;
const mf = new Miniflare({workers:[{
  modules:true, scriptPath:'.exchange-test-build/index.js', compatibilityDate:'2026-11-30',
  d1Databases:{DB:'exchange-test'},
  bindings:{ENVIRONMENT:'development',DEVELOPER_CONSOLE_VERIFY_URL:'https://verifier.invalid/verify'},
  ratelimits:[{binding:'REGISTRATION_RATE_LIMITER',namespace_id:'73001',simple:{limit:100,period:60}}],
  outboundService: async request => {
    assert.equal(request.url,'https://verifier.invalid/verify');
    assert.equal(request.headers.get('authorization'),'Bearer '+token);
    assert.equal((await request.json()).installation_id,id);
    return revoked ? new Response(null,{status:401}) : Response.json({
      installation_id:id,central_installation_id:id,central_company_id:mismatch?randomUUID():company,
      central_branch_id:branch,application_key:'qa'
    });
  }
}]});
try {
  const db=await mf.getD1Database('DB');
  // Use SQLite CLI through Wrangler for migration parsing, not naive semicolon splitting.
  // Miniflare D1 batch migration SQL is loaded by the worker test helper below.
  for(const file of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort()){
    const sql=readFileSync('migrations/'+file,'utf8');
    await db.prepare('SELECT 1').first();
    // D1 exec accepts complete SQL statements separated by newlines; preserve trigger bodies.
    await db.exec(sql);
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
} finally { await mf.dispose(); }
