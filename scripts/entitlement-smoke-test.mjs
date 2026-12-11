import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

// Read-only checks. Never create or activate production devices.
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
