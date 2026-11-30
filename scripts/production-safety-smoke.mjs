import assert from 'node:assert/strict';

const baseUrl = (process.env.LICENSE_SERVER_URL ?? 'https://yenkasa-license-server.enkasa-ontrol-enter.workers.dev').replace(/\/$/, '');
const before = await fetch(`${baseUrl}/health`);
assert.equal(before.status, 200);

const response = await fetch(`${baseUrl}/api/v1/companies/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    legalName: 'Yenkasa Production Gate QA',
    registrationNumber: `GATE-${crypto.randomUUID()}`,
    countryCode: 'GH',
    contactEmail: 'gate-qa@example.invalid',
    productCode: 'school-management',
  }),
});
assert.equal(response.status, 503);
assert.equal((await response.json()).error.code, 'REGISTRATION_UNAVAILABLE');
console.log('PASS production blocks unauthenticated registration until identity verification is ready');
