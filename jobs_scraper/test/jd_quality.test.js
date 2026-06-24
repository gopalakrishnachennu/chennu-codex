const assert = require('node:assert/strict');
const test = require('node:test');

const { assessJobDescriptionQuality, contentHash } = require('../jd_quality');

test('rejects blocked or incomplete scrape text', () => {
  const result = assessJobDescriptionQuality('Access denied. Please login to continue.', { source: 'scrape' });
  assert.equal(result.ok, false);
  assert.ok(result.reasons.some((reason) => /too short/i.test(reason)));
  assert.ok(result.reasons.some((reason) => /blocked|unavailable/i.test(reason)));
});

test('accepts a complete JD with role sections', () => {
  const jd = [
    'About the role',
    'We need a Senior DevOps Engineer for platform automation.',
    'Responsibilities include building CI/CD pipelines, Jenkins infrastructure, release automation, and observability.',
    'Qualifications include 7 years of experience with AWS, Terraform, Kubernetes, Linux, and production support.',
    'Must-have skills include automation, cloud infrastructure, incident response, and strong collaboration.',
  ].join('\n').repeat(8);
  const result = assessJobDescriptionQuality(jd, { source: 'scrape' });
  assert.equal(result.ok, true);
  assert.ok(result.sectionSignals >= 3);
});

test('normalizes content hashes', () => {
  assert.equal(contentHash('A  B\nC'), contentHash('a b c'));
});
