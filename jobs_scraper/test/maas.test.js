const assert = require('node:assert/strict');
const test = require('node:test');

const { extractRequirementId, MAAS_HEADLESS, validateMaasRecord } = require('../maas');

test('uses headless MAAS automation by default', () => {
  assert.equal(MAAS_HEADLESS, true);
});

test('extracts Oracle requirement ID from the job URL', () => {
  assert.equal(
    extractRequirementId({ url: 'https://example.oraclecloud.com/sites/CX_1/job/12308?source=board' }),
    '12308',
  );
});

test('blocks non-APPLY and incomplete MAAS submissions', () => {
  const result = validateMaasRecord({
    decision: 'DO_NOT_APPLY',
    jsonOutput: { apply_decision: 'DO_NOT_APPLY' },
  });
  assert.ok(result.missing.includes('APPLY decision'));
  assert.ok(result.missing.includes('Job Title'));
  assert.ok(result.missing.includes('Decision Payload') === false);
});

test('accepts a complete APPLY record', () => {
  const result = validateMaasRecord({
    decision: 'APPLY',
    title: 'Senior DevOps Engineer',
    url: 'https://example.com/job/REQ-12345',
    org: 'Example',
    location: 'Chicago, IL — Hybrid',
    jd: 'Complete job description '.repeat(10),
    jsonOutput: { apply_decision: 'APPLY' },
  });
  assert.deepEqual(result.missing, []);
});
