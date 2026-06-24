const assert = require('node:assert/strict');
const test = require('node:test');

const { findLocalDuplicate, normalizeUrl, submittedOrKnownDuplicate } = require('../duplicate_guard');

test('normalizes tracking parameters in job URLs', () => {
  assert.equal(
    normalizeUrl('https://example.com/job/123?utm_source=x&jr_id=y&keep=1#top'),
    'https://example.com/job/123?keep=1',
  );
});

test('finds duplicate by requirement ID', () => {
  const history = [{
    historyId: 'old',
    title: 'DevOps Engineer',
    org: 'Example',
    url: 'https://jobs.example.com/job/REQ-12345',
    jd: 'Responsibilities and qualifications '.repeat(20),
    maasSubmission: { submitted: true },
  }];
  const duplicate = findLocalDuplicate({
    historyId: 'new',
    title: 'Platform Engineer',
    org: 'Example',
    url: 'https://other.example.com/careers?req=REQ-12345',
    jd: 'different content',
  }, history);

  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.reason, 'same requirement ID');
  assert.equal(duplicate.historyId, 'old');
});

test('finds duplicate by company title and location', () => {
  const history = [{
    historyId: 'old',
    title: 'Senior Jenkins Engineer',
    org: 'Citco',
    location: 'Dallas, TX — Hybrid',
    url: 'https://example.com/job/1',
  }];
  const duplicate = findLocalDuplicate({
    historyId: 'new',
    title: ' senior jenkins engineer ',
    org: 'CITCO',
    location: 'Dallas, TX — Hybrid',
    url: 'https://example.com/job/2',
  }, history);

  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.reason, 'same company, title, and location');
});

test('MAAS duplicate guard allows retry after failed submission attempt', () => {
  const history = [{
    historyId: 'old-failed',
    title: 'Sr. Cloud Engineer',
    org: 'McLane',
    location: 'Austin, TX — Hybrid',
    url: 'https://example.com/job/JR105100',
    jd: 'Cloud engineer JD '.repeat(30),
    maasSubmission: { status: 'error', submitted: false },
  }];
  const duplicate = submittedOrKnownDuplicate({
    historyId: 'new',
    title: 'Sr. Cloud Engineer',
    org: 'McLane',
    location: 'Austin, TX — Hybrid',
    url: 'https://example.com/job/JR105100',
    jd: 'Cloud engineer JD '.repeat(30),
  }, history);

  assert.equal(duplicate.duplicate, false);
});

test('MAAS duplicate guard blocks already submitted records', () => {
  const history = [{
    historyId: 'old-submitted',
    title: 'Sr. Cloud Engineer',
    org: 'McLane',
    location: 'Austin, TX — Hybrid',
    url: 'https://example.com/job/JR105100',
    maasSubmission: { status: 'submitted', submitted: true },
  }];
  const duplicate = submittedOrKnownDuplicate({
    historyId: 'new',
    title: 'Sr. Cloud Engineer',
    org: 'McLane',
    location: 'Austin, TX — Hybrid',
    url: 'https://example.com/job/JR105100',
  }, history);

  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.reason, 'same original posting URL');
});
