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
const sqlite = new DatabaseSync(':memory:');
const db = {
  prepare(sql) {
    let args=[];
    const stmt=sqlite.prepare(sql);
    const wrapper={
      bind(...values){args=values;return wrapper;},
      async first(){return stmt.get(...args)??null;},
      async run(){const result=stmt.run(...args);return {success:true,meta:{changes:Number(result.changes)}};},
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
} finally { globalThis.fetch=originalFetch; sqlite.close(); }
