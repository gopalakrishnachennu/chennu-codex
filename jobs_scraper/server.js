const { spawn } = require('child_process');
const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const multer = require('multer');
const path = require('path');
const { chromium } = require('playwright');

const { classifyWithCodex } = require('./codex_classifier');
const { submittedOrKnownDuplicate } = require('./duplicate_guard');
const { loadJobsFromUpload, writeResultsCsv } = require('./file_handler');
const { assessJobDescriptionQuality } = require('./jd_quality');
const { openMaasLogin, openMaasVisibleLogin, submitToMaas } = require('./maas');
const { resolveJobMetadata } = require('./metadata_resolver');
const { estimateEtaSeconds, isExpiredPosting, prepareQueueJobs } = require('./queue_utils');
const { scrapeJobPage, scrapeWorkdayJD } = require('./workday');

const PORT = Number(process.env.PORT || 3220);
const HOST = '127.0.0.1';
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const RUNTIME_DIR = path.join(__dirname, 'runtime');
const PUBLIC_DIR = path.join(__dirname, 'public');
const HISTORY_FILE = path.join(RUNTIME_DIR, 'history.json');
const RUNS_DIR = path.join(RUNTIME_DIR, 'runs');
const MAX_CONCURRENCY = 5;
const DEFAULT_CONCURRENCY = 3;
const DOMAIN_DELAY_MS = 2000;
const RESULT_WINDOW = 100;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(RUNTIME_DIR, { recursive: true });
fs.mkdirSync(RUNS_DIR, { recursive: true });

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter(_request, file, callback) {
    const allowed = /\.(csv|xlsx)$/i.test(file.originalname);
    callback(allowed ? null : new Error('Only .csv and .xlsx files are supported.'), allowed);
  },
});

const app = express();
const runs = new Map();
let history = loadHistory();

app.use(express.static(PUBLIC_DIR));
app.use(express.json());

function loadHistory() {
  try {
    const saved = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function saveHistory() {
  const temporaryFile = `${HISTORY_FILE}.tmp`;
  fs.writeFileSync(temporaryFile, JSON.stringify(history, null, 2));
  fs.renameSync(temporaryFile, HISTORY_FILE);
}

function historySummary(item) {
  return {
    historyId: item.historyId,
    createdAt: item.createdAt,
    source: item.source,
    title: item.title,
    org: item.org,
    location: item.location,
    decision: item.decision,
    label: item.label,
    score: item.score,
    status: item.status,
    maasSubmission: item.maasSubmission || null,
    metadataAudit: item.metadataAudit || null,
  };
}

function runFile(runId) {
  return path.join(RUNS_DIR, `${runId}.json`);
}

function serializableRun(run) {
  const { listeners, browser, context, workerPromise, ...saved } = run;
  return saved;
}

function saveRun(run) {
  const temporaryFile = `${runFile(run.id)}.tmp`;
  fs.writeFileSync(temporaryFile, JSON.stringify(serializableRun(run), null, 2));
  fs.renameSync(temporaryFile, runFile(run.id));
}

function loadRuns() {
  for (const file of fs.readdirSync(RUNS_DIR).filter((name) => name.endsWith('.json'))) {
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(RUNS_DIR, file), 'utf8'));
      saved.listeners = new Set();
      saved.browser = null;
      saved.context = null;
      saved.workerPromise = null;
      saved.activeJobs = [];
      if (['running', 'pausing', 'maas_submitting'].includes(saved.state)) {
        for (const job of saved.jobs || []) {
          if (job.state === 'running') job.state = 'queued';
        }
        saved.state = 'paused';
        saved.message = 'Recovered after restart — select Resume';
        saved.pauseRequested = true;
        saveRun(saved);
      }
      runs.set(saved.id, saved);
    } catch (error) {
      console.warn(`Could not restore run ${file}: ${error.message}`);
    }
  }
}

function completedCount(run) {
  return (run.jobs || []).filter((job) => ['complete', 'error', 'skipped'].includes(job.state)).length;
}

function calculateEta(run) {
  return estimateEtaSeconds(run.jobs || [], run.concurrency);
}

function publicRun(run) {
  const done = completedCount(run);
  return {
    id: run.id,
    state: run.state,
    fileName: run.fileName,
    total: run.total,
    current: done,
    apply: run.apply,
    rejected: run.rejected,
    errors: run.errors,
    message: run.message,
    activeJob: (run.activeJobs || []).join(' · '),
    activeJobs: run.activeJobs || [],
    mapping: run.mapping || null,
    concurrency: run.concurrency,
    skipped: run.skipped || 0,
    deduplicated: run.deduplicated || 0,
    retried: run.retried || 0,
    etaSeconds: calculateEta(run),
    batchNumber: Math.min(run.totalBatches || 1, Math.floor(done / (run.chunkSize || 100)) + 1),
    totalBatches: run.totalBatches || 1,
    autoSubmit: Boolean(run.autoSubmit),
    maasSubmitted: run.maasSubmitted || 0,
    maasErrors: run.maasErrors || 0,
    results: run.results.slice(-RESULT_WINDOW).map(({ jd, json, ...row }) => row),
    resultWindow: RESULT_WINDOW,
    downloadReady: ['complete', 'complete_with_maas_errors'].includes(run.state),
    canPause: run.state === 'running',
    canResume: run.state === 'paused',
    canRetry: run.state !== 'running' && (run.jobs || []).some((job) => job.state === 'error'),
  };
}

function notify(run) {
  const payload = `data: ${JSON.stringify(publicRun(run))}\n\n`;
  for (const response of run.listeners) response.write(payload);
}

function setRun(run, patch) {
  Object.assign(run, patch);
  run.updatedAt = new Date().toISOString();
  saveRun(run);
  notify(run);
}

function validatePublicJobUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Enter a valid job URL.');
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP and HTTPS job URLs are supported.');
  }

  const hostname = parsed.hostname.toLowerCase();
  const privateHost = hostname === 'localhost'
    || hostname === '0.0.0.0'
    || hostname === '::1'
    || hostname.endsWith('.local')
    || /^127\./.test(hostname)
    || /^10\./.test(hostname)
    || /^192\.168\./.test(hostname)
    || /^169\.254\./.test(hostname)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(hostname);

  if (privateHost) throw new Error('Local and private-network URLs cannot be scraped.');
  return parsed.href;
}

const domainLocks = new Map();
const domainLastStarted = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jobDomain(job) {
  try {
    return new URL(job.url).hostname.toLowerCase();
  } catch {
    return 'pasted-jd';
  }
}

async function withDomainThrottle(domain, task) {
  const previous = domainLocks.get(domain) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  const chain = previous.then(() => current);
  domainLocks.set(domain, chain);
  await previous;
  try {
    const elapsed = Date.now() - (domainLastStarted.get(domain) || 0);
    if (elapsed < DOMAIN_DELAY_MS) await sleep(DOMAIN_DELAY_MS - elapsed);
    domainLastStarted.set(domain, Date.now());
    return await task();
  } finally {
    release();
    if (domainLocks.get(domain) === chain) domainLocks.delete(domain);
  }
}

async function waitWhilePaused(run) {
  while (run.pauseRequested) {
    if (run.state !== 'paused') setRun(run, { state: 'paused', message: 'Queue paused — active jobs completed safely' });
    await sleep(500);
  }
}

function addActiveJob(run, job, add) {
  const label = job.title || job.url || `Job ${job.index + 1}`;
  const active = new Set(run.activeJobs || []);
  if (add) active.add(label);
  else active.delete(label);
  run.activeJobs = [...active];
}

function upsertHistory(row, run, job) {
  const existingIndex = history.findIndex((item) => item.historyId === row.historyId);
  const record = {
    ...row,
    runId: run.id,
    source: job.jd ? 'PASTE JD' : 'FILE BATCH',
    createdAt: row.createdAt || new Date().toISOString(),
  };
  if (existingIndex >= 0) history[existingIndex] = record;
  else history.unshift(record);
  saveHistory();
}

function buildReviewRow(job, jd, reason, status = 'needs_review') {
  const historyId = job.historyId || crypto.randomUUID();
  job.historyId = historyId;
  return {
    historyId,
    createdAt: job.createdAt || new Date().toISOString(),
    title: job.title,
    id: job.id,
    org: job.org,
    location: job.location,
    url: job.url,
    decision: 'NEEDS_REVIEW',
    label: '',
    score: '',
    status,
    redFlags: reason,
    rationale: reason,
    jd,
    json: '',
    jsonOutput: null,
    metadataAudit: job.metadataAudit || null,
  };
}

async function processJob(run, job) {
  const started = Date.now();
  job.state = 'running';
  job.attempts = (job.attempts || 0) + 1;
  addActiveJob(run, job, true);
  setRun(run, { message: `Processing ${completedCount(run) + 1} of ${run.total}` });

  let page;
  let jd = job.jd || '';
  try {
    if (!jd) {
      const domain = jobDomain(job);
      const scraped = await withDomainThrottle(domain, async () => {
        page = await run.context.newPage();
        try {
          return await scrapeJobPage(page, job.url);
        } finally {
          await page.close().catch(() => {});
          page = null;
        }
      });
      jd = scraped.jdText;
      resolveJobMetadata(job, { jd, scrapedMetadata: scraped.metadata });
      if (isExpiredPosting(jd)) {
        job.state = 'skipped';
        job.skipReason = 'Expired or unavailable posting';
        run.skipped += 1;
        return;
      }
    }

    if (job.jd) resolveJobMetadata(job, { jd });

    const quality = assessJobDescriptionQuality(jd, { source: job.jd ? 'paste' : 'scrape' });
    if (!quality.ok) {
      const reason = quality.reasons.join(' ');
      const row = buildReviewRow(job, jd, reason, 'bad_scrape');
      row.scrapeQuality = quality;
      run.results.push(row);
      upsertHistory(row, run, job);
      run.errors += 1;
      job.state = 'complete';
      return;
    }

    const result = await classifyWithCodex(job, jd);
    const decision = result?.apply_decision || 'ERROR';
    const historyId = job.historyId || crypto.randomUUID();
    job.historyId = historyId;
    const row = {
      historyId,
      createdAt: job.createdAt || new Date().toISOString(),
      title: job.title,
      id: job.id,
      org: job.org,
      location: job.location,
      url: job.url,
      decision,
      label: result?.strongest_label || '',
      score: result?.jd_maas_standard?.score ?? '',
      status: result?.jd_maas_standard?.status || '',
      redFlags: result?.red_flags?.join('; ') || '',
      rationale: result?.rationale || '',
      jd,
      json: JSON.stringify(result),
      jsonOutput: result,
      metadataAudit: job.metadataAudit || null,
    };
    run.results.push(row);
    upsertHistory(row, run, job);
    if (decision === 'APPLY') run.apply += 1;
    else if (decision === 'DO_NOT_APPLY') run.rejected += 1;
    else run.errors += 1;
    job.state = 'complete';
  } catch (error) {
    job.lastError = error.message;
    if (job.attempts <= run.maxRetries) {
      job.state = 'queued';
      run.retried += 1;
      await sleep(Math.min(10000, job.attempts * 2000));
    } else {
      job.state = 'error';
      run.errors += 1;
      const historyId = job.historyId || crypto.randomUUID();
      job.historyId = historyId;
      const row = {
        historyId,
        createdAt: job.createdAt || new Date().toISOString(),
        title: job.title,
        id: job.id,
        org: job.org,
        location: job.location,
        url: job.url,
        decision: 'ERROR',
        label: '',
        score: '',
        status: 'error',
        redFlags: '',
        rationale: error.message,
        jd,
        json: '',
        jsonOutput: null,
        metadataAudit: job.metadataAudit || null,
      };
      run.results.push(row);
      upsertHistory(row, run, job);
    }
  } finally {
    job.durationMs = Date.now() - started;
    addActiveJob(run, job, false);
    saveRun(run);
    notify(run);
  }
}

async function worker(run) {
  while (true) {
    await waitWhilePaused(run);
    const job = run.jobs.find((candidate) => candidate.state === 'queued');
    if (!job) return;
    await processJob(run, job);
  }
}

async function autoSubmitApplyJobs(run) {
  if (!run.autoSubmit) return;
  setRun(run, { state: 'maas_submitting', message: 'Classification complete — submitting APPLY jobs to MAAS' });
  for (const row of run.results.filter((result) => result.decision === 'APPLY')) {
    const item = history.find((entry) => entry.historyId === row.historyId);
    if (!item || item.maasSubmission?.submitted) continue;
    const localDuplicate = submittedOrKnownDuplicate(item, history);
    if (localDuplicate.duplicate) {
      item.maasSubmission = {
        status: 'local_duplicate',
        submitted: false,
        messages: [`Blocked locally before MAAS submit: ${localDuplicate.reason}.`],
        duplicateOf: localDuplicate.historyId,
        attemptedAt: new Date().toISOString(),
      };
      run.maasErrors += 1;
      saveHistory();
      saveRun(run);
      notify(run);
      continue;
    }
    const submission = await submitToMaas(item);
    item.maasSubmission = { ...submission, attemptedAt: new Date().toISOString() };
    if (submission.submitted) run.maasSubmitted += 1;
    else run.maasErrors += 1;
    saveHistory();
    saveRun(run);
    notify(run);
    if (submission.status === 'auth_required') break;
  }
}

async function processRun(run) {
  if (run.workerPromise) return run.workerPromise;
  run.workerPromise = (async () => {
    try {
      run.pauseRequested = false;
      const needsScraping = run.jobs.some((job) => job.state === 'queued' && !job.jd);
      setRun(run, {
        state: 'running',
        message: needsScraping ? `Launching ${run.concurrency} queue workers` : 'Starting Codex queue',
      });
      if (needsScraping && !run.browser) {
        run.browser = await chromium.launch({
          headless: false,
          executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
        });
        run.context = await run.browser.newContext({ viewport: { width: 1280, height: 900 } });
      }

      await Promise.all(Array.from({ length: run.concurrency }, () => worker(run)));
      if (run.pauseRequested) return;

      await autoSubmitApplyJobs(run);
      const outputPath = path.join(RUNTIME_DIR, `${run.id}-results.csv`);
      writeResultsCsv(outputPath, run.results);
      setRun(run, {
        state: run.maasErrors ? 'complete_with_maas_errors' : 'complete',
        message: run.maasErrors
          ? `Complete with ${run.maasErrors} MAAS submission issue(s)`
          : 'Queue complete — CSV is ready',
        outputPath,
        activeJobs: [],
      });
    } catch (error) {
      setRun(run, { state: 'failed', message: error.message, activeJobs: [] });
    } finally {
      await run.context?.close().catch(() => {});
      await run.browser?.close().catch(() => {});
      run.context = null;
      run.browser = null;
      run.workerPromise = null;
      if (run.uploadPath) fs.rmSync(run.uploadPath, { force: true });
      saveRun(run);
    }
  })();
  return run.workerPromise;
}

app.post('/api/runs', upload.single('jobsFile'), async (request, response, next) => {
  try {
    const pastedJd = String(request.body?.jdText || '').trim();
    let jobs;
    let fileName;

    if (pastedJd) {
      const quality = assessJobDescriptionQuality(pastedJd, { source: 'paste' });
      if (quality.length < 100) {
        throw new Error('The pasted job description is too short. Paste the complete JD.');
      }
      jobs = [{
        title: String(request.body?.jobTitle || '').trim() || 'Pasted Job Description',
        org: String(request.body?.company || '').trim(),
        location: String(request.body?.location || '').trim(),
        id: String(request.body?.jobId || '').trim(),
        url: String(request.body?.jobUrl || '').trim(),
        jd: pastedJd,
      }];
      resolveJobMetadata(jobs[0], { jd: pastedJd });
      fileName = 'Pasted job description';
    } else {
      if (!request.file) throw new Error('Choose a CSV/XLSX file or paste a job description.');
      const batch = await loadJobsFromUpload(request.file.path, request.file.originalname);
      jobs = batch.jobs;
      request.batchMapping = {
        sheetName: batch.sheetName,
        ...batch.mapping,
      };
      fileName = request.file.originalname;
    }

    if (!jobs.length) throw new Error('No job URLs were found in the uploaded file.');

    const processedUrls = request.file
      ? new Set(history
        .filter((item) => item.url && item.status !== 'error')
        .map((item) => item.url.trim().toLowerCase()))
      : new Set();
    const prepared = prepareQueueJobs(jobs, processedUrls);
    const queueJobs = prepared.jobs;

    const id = crypto.randomUUID();
    const concurrency = Math.max(1, Math.min(
      MAX_CONCURRENCY,
      Number(request.body?.concurrency) || DEFAULT_CONCURRENCY,
    ));
    const run = {
      id,
      state: 'queued',
      fileName,
      uploadPath: request.file?.path || '',
      total: queueJobs.length,
      apply: 0,
      rejected: 0,
      errors: 0,
      skipped: prepared.skipped,
      deduplicated: prepared.deduplicated,
      retried: 0,
      maasSubmitted: 0,
      maasErrors: 0,
      message: 'Run queued',
      activeJobs: [],
      results: [],
      jobs: queueJobs,
      listeners: new Set(),
      outputPath: '',
      mapping: request.batchMapping || null,
      concurrency,
      maxRetries: 2,
      chunkSize: 100,
      totalBatches: Math.max(1, Math.ceil(queueJobs.length / 100)),
      autoSubmit: request.body?.autoSubmit === 'true',
      pauseRequested: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    runs.set(id, run);
    saveRun(run);
    response.status(202).json(publicRun(run));
    processRun(run);
  } catch (error) {
    if (request.file) fs.rmSync(request.file.path, { force: true });
    next(error);
  }
});

app.post('/api/runs/:id/pause', (request, response) => {
  const run = runs.get(request.params.id);
  if (!run) return response.status(404).json({ error: 'Run not found.' });
  if (run.state !== 'running') return response.status(409).json({ error: 'Only a running queue can be paused.' });
  run.pauseRequested = true;
  setRun(run, { state: 'pausing', message: 'Pausing after active jobs finish' });
  return response.json(publicRun(run));
});

app.post('/api/runs/:id/resume', (request, response) => {
  const run = runs.get(request.params.id);
  if (!run) return response.status(404).json({ error: 'Run not found.' });
  if (run.state !== 'paused') return response.status(409).json({ error: 'Only a paused queue can be resumed.' });
  run.pauseRequested = false;
  setRun(run, { state: 'running', message: 'Queue resuming' });
  processRun(run);
  return response.json(publicRun(run));
});

app.post('/api/runs/:id/retry-errors', (request, response) => {
  const run = runs.get(request.params.id);
  if (!run) return response.status(404).json({ error: 'Run not found.' });
  let retryCount = 0;
  for (const job of run.jobs) {
    if (job.state !== 'error') continue;
    job.state = 'queued';
    job.attempts = 0;
    job.lastError = '';
    retryCount += 1;
  }
  if (!retryCount) return response.status(409).json({ error: 'No failed jobs are available to retry.' });
  run.errors = Math.max(0, run.errors - retryCount);
  run.results = run.results.filter((row) => row.decision !== 'ERROR');
  run.pauseRequested = false;
  setRun(run, { state: 'queued', message: `Retrying ${retryCount} failed job(s)` });
  processRun(run);
  return response.json(publicRun(run));
});

app.get('/api/runs', (_request, response) => {
  response.json([...runs.values()]
    .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))
    .slice(0, 20)
    .map(publicRun));
});

app.post('/api/scrape', async (request, response, next) => {
  let browser;
  try {
    const url = validatePublicJobUrl(request.body?.url);
    browser = await chromium.launch({
      headless: false,
      executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const scraped = await scrapeJobPage(page, url);
    await context.close();
    const quality = assessJobDescriptionQuality(scraped.jdText, { source: 'scrape' });
    const metadataJob = { url };
    const metadataAudit = resolveJobMetadata(metadataJob, {
      jd: scraped.jdText,
      scrapedMetadata: scraped.metadata,
    });
    response.json({
      url,
      jdText: scraped.jdText,
      metadata: {
        title: metadataJob.title,
        company: metadataJob.org,
        location: metadataJob.location,
        id: metadataJob.id,
      },
      rawMetadata: scraped.metadata,
      metadataAudit,
      extractionSource: scraped.source,
      quality,
    });
  } catch (error) {
    next(error);
  } finally {
    await browser?.close().catch(() => {});
  }
});

app.get('/api/runs/:id', (request, response) => {
  const run = runs.get(request.params.id);
  if (!run) return response.status(404).json({ error: 'Run not found.' });
  return response.json(publicRun(run));
});

app.get('/api/runs/:id/events', (request, response) => {
  const run = runs.get(request.params.id);
  if (!run) return response.status(404).end();

  response.setHeader('Content-Type', 'text/event-stream');
  response.setHeader('Cache-Control', 'no-cache');
  response.setHeader('Connection', 'keep-alive');
  response.flushHeaders();
  run.listeners.add(response);
  response.write(`data: ${JSON.stringify(publicRun(run))}\n\n`);
  request.on('close', () => run.listeners.delete(response));
});

app.get('/api/runs/:id/download', (request, response) => {
  const run = runs.get(request.params.id);
  if (!run || !['complete', 'complete_with_maas_errors'].includes(run.state) || !run.outputPath) {
    return response.status(404).json({ error: 'Result CSV is not ready.' });
  }
  return response.download(run.outputPath, `maas-job-results-${run.id.slice(0, 8)}.csv`);
});

app.get('/api/history', (_request, response) => {
  response.json(history.map(historySummary));
});

app.get('/api/history/:id', (request, response) => {
  const item = history.find((entry) => entry.historyId === request.params.id);
  if (!item) return response.status(404).json({ error: 'History item not found.' });
  return response.json(item);
});

app.post('/api/maas/connect', async (_request, response, next) => {
  try {
    response.json(await openMaasLogin());
  } catch (error) {
    next(error);
  }
});

app.post('/api/maas/login-visible', async (_request, response, next) => {
  try {
    response.json(await openMaasVisibleLogin());
  } catch (error) {
    next(error);
  }
});

app.post('/api/history/:id/submit-maas', async (request, response, next) => {
  try {
    const item = history.find((entry) => entry.historyId === request.params.id);
    if (!item) return response.status(404).json({ error: 'History item not found.' });

    const localDuplicate = submittedOrKnownDuplicate(item, history);
    if (localDuplicate.duplicate) {
      item.maasSubmission = {
        status: 'local_duplicate',
        submitted: false,
        messages: [`Blocked locally before MAAS submit: ${localDuplicate.reason}.`],
        duplicateOf: localDuplicate.historyId,
        attemptedAt: new Date().toISOString(),
      };
      saveHistory();
      return response.status(409).json(item.maasSubmission);
    }

    const result = await submitToMaas(item);
    item.maasSubmission = {
      ...result,
      attemptedAt: new Date().toISOString(),
    };
    saveHistory();
    response.status(result.submitted ? 200 : 409).json(item.maasSubmission);
  } catch (error) {
    const item = history.find((entry) => entry.historyId === request.params.id);
    if (item) {
      item.maasSubmission = {
        status: 'error',
        submitted: false,
        messages: [error.message],
        attemptedAt: new Date().toISOString(),
      };
      saveHistory();
    }
    next(error);
  }
});

app.get('/api/health', (_request, response) => {
  response.json({ ok: true, auth: 'Codex CLI saved login' });
});

app.use((error, _request, response, _next) => {
  response.status(400).json({ error: error.message });
});

loadRuns();

const server = app.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log(`CHENN Job Console running at ${url}`);
  if (process.env.NO_OPEN !== '1') {
    const opener = process.platform === 'darwin'
      ? spawn('open', ['-a', 'Google Chrome', url], { detached: true, stdio: 'ignore' })
      : spawn(process.platform === 'win32' ? 'cmd' : 'xdg-open', process.platform === 'win32'
        ? ['/c', 'start', url]
        : [url], { detached: true, stdio: 'ignore' });
    opener.unref();
  }
});

server.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
