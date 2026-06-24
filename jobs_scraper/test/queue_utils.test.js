const assert = require('node:assert/strict');
const test = require('node:test');

const { estimateEtaSeconds, isExpiredPosting, prepareQueueJobs } = require('../queue_utils');

test('prepares a 1000-row queue with dedupe and processed skips', () => {
  const jobs = Array.from({ length: 1000 }, (_, index) => ({
    url: `https://jobs.example.com/${index % 990}`,
  }));
  const processed = new Set(['https://jobs.example.com/5', 'https://jobs.example.com/6']);
  const result = prepareQueueJobs(jobs, processed);
  assert.equal(result.jobs.length, 990);
  assert.equal(result.deduplicated, 10);
  assert.equal(result.skipped, 2);
  assert.equal(result.jobs.filter((job) => job.state === 'queued').length, 988);
});

test('estimates remaining queue time using completed durations and concurrency', () => {
  const jobs = [
    { state: 'complete', durationMs: 20000 },
    { state: 'complete', durationMs: 40000 },
    ...Array.from({ length: 9 }, () => ({ state: 'queued', durationMs: 0 })),
  ];
  assert.equal(estimateEtaSeconds(jobs, 3), 90);
});

test('recognizes expired job posting messages', () => {
  assert.equal(isExpiredPosting('This job is no longer available.'), true);
  assert.equal(isExpiredPosting('We are accepting applications for this platform role.'), false);
});
