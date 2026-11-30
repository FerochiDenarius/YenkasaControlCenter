import assert from 'node:assert/strict';

const baseUrl = process.env.LICENSE_SERVER_URL ?? 'http://127.0.0.1:8787';
const jsonHeaders = { 'content-type': 'application/json' };

const health = await fetch(`${baseUrl}/health`);
assert.equal(health.status, 200, 'health endpoint should return HTTP 200');
const healthBody = await health.json();
assert.equal(healthBody.database, 'connected');
console.log('PASS health and D1 connection');

const plansResponse = await fetch(`${baseUrl}/api/v1/plans`);
assert.equal(plansResponse.status, 200);
const plansBody = await plansResponse.json();
const plans = Object.fromEntries(plansBody.plans.map((plan) => [plan.code, plan]));
assert.deepEqual(
  ['BASIC', 'BUSINESS', 'ENTERPRISE', 'CUSTOM'].map((code) => [plans[code].minBranches, plans[code].maxBranches, plans[code].monthlyPricePesewas]),
  [[1, 1, 10000], [2, 3, 25000], [4, 5, 35000], [6, null, null]],
);
console.log('PASS configurable plan seed values and pesewa prices');

const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 14).toUpperCase();
const legalName = `Yenkasa Licensing QA ${suffix}`;
const registrationNumber = `QA-${suffix}`;
const payload = {
  legalName,
  registrationNumber,
  countryCode: 'GH',
  contactEmail: 'license-qa@example.invalid',
  productCode: 'school-management',
  branchName: 'QA Main Branch',
  planCode: 'ENTERPRISE',
  monthlyPricePesewas: 1,
  trialEndsAt: '2099-01-01T00:00:00.000Z',
  maxBranches: 999,
  verificationStatus: 'VERIFIED',
};

const register = async (body) => fetch(`${baseUrl}/api/v1/companies/register`, {
  method: 'POST', headers: jsonHeaders, body: JSON.stringify(body),
});
const createdResponse = await register(payload);
assert.equal(createdResponse.status, 201);
const created = await createdResponse.json();
assert.equal(created.company.verificationStatus, 'PENDING', 'client must not self-verify');
assert.equal(created.subscription.status, 'TRIAL');
assert.equal(created.subscription.productCode, 'school-management');
assert.equal(created.branch.name, 'QA Main Branch');
assert.equal(created.subscription.verificationRequired, true);
const trialStart = new Date(created.subscription.trialStartedAt);
const trialEnd = new Date(created.subscription.trialEndsAt);
assert.equal(trialEnd.getUTCFullYear(), trialStart.getUTCFullYear() + (trialStart.getUTCMonth() + 6 >= 12 ? 1 : 0));
assert.equal(trialEnd.getUTCMonth(), (trialStart.getUTCMonth() + 6) % 12);
assert.equal(trialEnd.getUTCHours(), trialStart.getUTCHours());
assert.notEqual(created.subscription.trialEndsAt, payload.trialEndsAt, 'client must not assign trial expiry');
console.log('PASS atomic company, six-calendar-month trial and main branch registration');

const duplicateResponse = await register({ ...payload, registrationNumber: registrationNumber.toLowerCase().replaceAll('-', '') });
assert.equal(duplicateResponse.status, 409, 'normalized duplicate registration should be rejected');
const duplicate = await duplicateResponse.json();
assert.equal(duplicate.error.code, 'REGISTRATION_EXISTS');
console.log('PASS normalized duplicate-company trial prevention');

const invalidResponse = await register({ ...payload, registrationNumber: 'x', countryCode: 'Ghana' });
assert.equal(invalidResponse.status, 422, 'invalid registration payload should be rejected');
console.log('PASS input validation');
