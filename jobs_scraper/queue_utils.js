function prepareQueueJobs(jobs, processedUrls = new Set()) {
  const seen = new Set();
  let deduplicated = 0;
  let skipped = 0;
  const unique = [];

  for (const job of jobs) {
    const key = job.url ? job.url.trim().toLowerCase() : `pasted:${job.jd}`;
    if (seen.has(key)) {
      deduplicated += 1;
      continue;
    }
    seen.add(key);
    unique.push(job);
  }

  const queueJobs = unique.map((job, index) => {
    const alreadyProcessed = Boolean(job.url && processedUrls.has(job.url.trim().toLowerCase()));
    if (alreadyProcessed) skipped += 1;
    return {
      ...job,
      index,
      state: alreadyProcessed ? 'skipped' : 'queued',
      skipReason: alreadyProcessed ? 'Already processed in CHENN history' : '',
      attempts: 0,
      durationMs: 0,
    };
  });

  return { jobs: queueJobs, deduplicated, skipped };
}

function isExpiredPosting(jd) {
  return /\b(job (?:is )?no longer available|posting (?:has )?expired|no longer accepting applications|position has been filled|job was not found|page not found)\b/i.test(jd);
}

function estimateEtaSeconds(jobs, concurrency) {
  const durations = jobs
    .map((job) => job.durationMs)
    .filter((value) => Number.isFinite(value) && value > 0);
  if (!durations.length) return null;
  const averageMs = durations.reduce((sum, value) => sum + value, 0) / durations.length;
  const remaining = jobs.filter((job) => ['queued', 'running'].includes(job.state)).length;
  return Math.ceil((remaining * averageMs) / Math.max(1, concurrency) / 1000);
}

module.exports = { estimateEtaSeconds, isExpiredPosting, prepareQueueJobs };
