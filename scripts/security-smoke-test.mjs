import assert from 'node:assert/strict';

const baseUrl = (process.env.LICENSE_SERVER_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const endpoint = `${baseUrl}/api/v1/companies/register`;

const health = await fetch(`${baseUrl}/health`);
assert.equal(health.status, 200);
assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
assert.equal(health.headers.get('x-frame-options'), 'DENY');
assert.match(health.headers.get('content-security-policy') ?? '', /default-src 'none'/);
assert.ok(health.headers.get('x-request-id'));
console.log('PASS live security headers and request correlation');

const unsupported = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'ignored' });
assert.equal(unsupported.status, 415);
assert.equal((await unsupported.json()).error.code, 'UNSUPPORTED_MEDIA_TYPE');
console.log('PASS unsupported content type rejected');

const oversized = await fetch(endpoint, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: ' '.repeat(16_385),
});
assert.equal(oversized.status, 413);
assert.equal((await oversized.json()).error.code, 'PAYLOAD_TOO_LARGE');
console.log('PASS payload over 16 KB rejected');

const invalidJson = await fetch(endpoint, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{invalid',
});
assert.equal(invalidJson.status, 400);
assert.equal((await invalidJson.json()).error.code, 'INVALID_JSON');
console.log('PASS malformed JSON rejected with a generic structured error');
