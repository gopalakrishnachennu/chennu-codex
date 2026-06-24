const form = document.querySelector('#upload-form');
const fileInput = document.querySelector('#jobs-file');
const fileLabel = document.querySelector('#file-label');
const dropZone = document.querySelector('#drop-zone');
const errorMessage = document.querySelector('#error-message');
const launchButton = form.querySelector('.launch-button');
const resultsBody = document.querySelector('#results-body');
const downloadButton = document.querySelector('#download-button');
const fileModeButton = document.querySelector('#file-mode-button');
const pasteModeButton = document.querySelector('#paste-mode-button');
const fileMode = document.querySelector('#file-mode');
const pasteMode = document.querySelector('#paste-mode');
const jdText = document.querySelector('#jd-text');
const characterCount = document.querySelector('#character-count');
const launchLabel = document.querySelector('#launch-label');
const jsonOutput = document.querySelector('#json-output');
const jsonContext = document.querySelector('#json-context');
const copyJsonButton = document.querySelector('#copy-json-button');
const historyList = document.querySelector('#history-list');
const historyCount = document.querySelector('#history-count');
const jobTitleInput = document.querySelector('#job-title');
const companyInput = document.querySelector('#company');
const locationInput = document.querySelector('#location');
const jobIdInput = document.querySelector('#job-id');
const jobUrlInput = document.querySelector('#job-url');
const fetchJdButton = document.querySelector('#fetch-jd-button');
const metadataStatus = document.querySelector('#metadata-status');
const mappingPreview = document.querySelector('#mapping-preview');
const connectMaasButton = document.querySelector('#connect-maas-button');
const loginMaasVisibleButton = document.querySelector('#login-maas-visible-button');
const maasStatus = document.querySelector('#maas-status');
const maasMessage = document.querySelector('#maas-message');
const batchConcurrency = document.querySelector('#batch-concurrency');
const autoSubmit = document.querySelector('#auto-submit');
const pauseRunButton = document.querySelector('#pause-run-button');
const resumeRunButton = document.querySelector('#resume-run-button');
const retryRunButton = document.querySelector('#retry-run-button');
let inputMode = 'paste';
let currentJson = null;
let runEvents = null;

[jobTitleInput, companyInput, locationInput, jobIdInput].forEach((input) => {
  input.addEventListener('input', () => {
    input.dataset.userEdited = 'true';
  });
});

const ui = {
  state: document.querySelector('#run-state'),
  current: document.querySelector('#current-count'),
  total: document.querySelector('#total-count'),
  progress: document.querySelector('#progress-bar'),
  message: document.querySelector('#run-message'),
  activeJob: document.querySelector('#active-job'),
  apply: document.querySelector('#apply-count'),
  rejected: document.querySelector('#reject-count'),
  errors: document.querySelector('#error-count'),
  skipped: document.querySelector('#skip-count'),
  resultCount: document.querySelector('#result-count'),
  batch: document.querySelector('#queue-batch'),
  eta: document.querySelector('#queue-eta'),
  workers: document.querySelector('#queue-workers'),
};

const pad = (value) => String(value || 0).padStart(2, '0');

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function showJson(value, context, historyId = '') {
  currentJson = value || null;
  jsonOutput.textContent = value
    ? JSON.stringify(value, null, 2)
    : '{\n  "status": "NO_JSON_OUTPUT"\n}';
  jsonContext.textContent = context || 'Structured Codex response';
  copyJsonButton.disabled = !value;
  copyJsonButton.textContent = 'COPY JSON';
  document.querySelectorAll('.history-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.historyId === historyId);
  });
}

async function copyJson() {
  if (!currentJson) return;
  const text = JSON.stringify(currentJson, null, 2);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const temporary = document.createElement('textarea');
    temporary.value = text;
    document.body.appendChild(temporary);
    temporary.select();
    document.execCommand('copy');
    temporary.remove();
  }
  copyJsonButton.textContent = 'COPIED ✓';
  window.setTimeout(() => { copyJsonButton.textContent = 'COPY JSON'; }, 1600);
}

copyJsonButton.addEventListener('click', copyJson);

function cleanDetectedValue(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/^[|•·:\-\s]+|[|•·:\-\s]+$/g, '')
    .trim();
}

function isNoisyTitle(value) {
  const clean = cleanDetectedValue(value);
  return !clean
    || clean.length > 90
    || (clean.length > 55 && /[.!?]/.test(clean))
    || /\blogo\b/i.test(clean)
    || /\b(builds?|thinks?|treats?|comfortable|covered|medical|dental|vision|dependents|benefits?)\b/i.test(clean)
    || !/\b(engineer|developer|architect|administrator|analyst|specialist|consultant|lead|manager|sre|devops|platform|cloud|database|network|security|reliability|infrastructure)\b/i.test(clean);
}

function isNoisyCompany(value) {
  const clean = cleanDetectedValue(value);
  return !clean
    || clean.length > 60
    || /[.!?]/.test(clean)
    || /^(unknown company|unknown|required|select|company|organization|employer)$/i.test(clean)
    || /\b(covered|medical|dental|vision|dependents|benefits?|compensation|salary|customers?|consumers?)\b/i.test(clean);
}

function isNoisyId(value) {
  const clean = cleanDetectedValue(value);
  return !clean
    || clean.length < 3
    || clean.length > 80
    || /\s/.test(clean)
    || /^(required|field|required field|select|apply|new|unknown|n\/a)$/i.test(clean);
}

function detectMetadata(text) {
  const rawLines = String(text || '').split(/\r?\n/).map(cleanDetectedValue).filter(Boolean);
  const lines = rawLines.filter((line) => line.length <= 180);
  const joined = rawLines.join('\n');
  const ignored = /^(apply|sign in|search for jobs|skip to main content|job description|careers|home|share|save|back|next|previous|read more)$/i;
  const labelValue = (labels) => {
    const pattern = new RegExp(`^(?:${labels.join('|')})\\s*[:\\-]\\s*(.+)$`, 'i');
    return lines.map((line) => line.match(pattern)).find(Boolean)?.[1] || '';
  };

  const detectedUrl = joined.match(/https?:\/\/[^\s<>"')\]]+/i)?.[0] || '';
  const idFromUrl = detectedUrl.match(/\/(?:job|jobs|requisition|requisitions|posting|postings)\/([A-Z0-9_-]{3,})/i)?.[1]
    || detectedUrl.match(/[?&](?:jobId|job_id|req|reqId|requisitionId|job|jobNumber)=([A-Z0-9_-]{3,})\b/i)?.[1]
    || detectedUrl.match(/[?&]token=([A-Z0-9_-]{5,})\b/i)?.[1]
    || '';
  const idFromLabel = labelValue(['job id', 'job identification', 'job requisition id', 'requisition id', 'requirement id', 'req id', 'posting id']);
  const titleFromLabel = labelValue(['job title', 'position title', 'position']);
  const companyFromLabel = labelValue(['company', 'company name', 'organization', 'employer']);
  const locationFromLabel = labelValue(['location', 'job location', 'locations']);
  const loadedTitle = lines
    .map((line) => line.match(/^(?:page\s+)?(.+?)(?:\s+-\s+.+?\s+careers)?\s+(?:page is )?loaded$/i))
    .find(Boolean)?.[1] || '';
  const aboutCompany = lines.map((line) => line.match(/^about\s+(?!us$)(.+)$/i)).find(Boolean)?.[1] || '';

  const locationIndex = lines.findIndex((line) => /^(locations?|job locations?)$/i.test(line));
  const companyIndex = lines.findIndex((line) => /^(company|organization|employer)$/i.test(line));
  const jobDescriptionIndex = lines.findIndex((line) => /^job description$/i.test(line));
  const viewJobsIndex = lines.findIndex((line) => /^view more jobs$/i.test(line));
  const oracleTitle = viewJobsIndex >= 0
    ? lines.slice(viewJobsIndex + 1, jobDescriptionIndex > viewJobsIndex ? jobDescriptionIndex : viewJobsIndex + 6)
      .find((line) => (
        !/^(trending|apply|job description|locations?)$/i.test(line)
        && !/\b(?:United States|Ireland|Hybrid|Remote|,\s*[A-Z]{2}\b)/i.test(line)
      ))
    : '';
  const titleCandidate = lines.find((line, index) => (
    index < 20
    && !ignored.test(line)
    && !/^(logo|manage profile|our story|our services|our clients|insights|view more jobs)$/i.test(line)
    && !/^about\s+/i.test(line)
    && line.length >= 4
    && line.length <= 100
    && !/^(posted|date posted|time type|full time|part time|remote|hybrid|on-site|requisition|job id|locations?)\b/i.test(line)
    && !/^https?:\/\//i.test(line)
  )) || '';

  const explicitLocation = locationFromLabel
    || lines.find((line) => /\b[A-Z][a-z]+,\s*[A-Z]{2}\b/.test(line))
    || lines.find((line) => /\b(remote|hybrid|on-site)\b/i.test(line))
    || (locationIndex >= 0 ? lines[locationIndex + 1] : '')
    || '';

  const title = cleanDetectedValue(titleFromLabel || oracleTitle || loadedTitle || titleCandidate);
  const company = cleanDetectedValue(companyFromLabel || aboutCompany || (companyIndex >= 0 ? lines[companyIndex + 1] : ''));
  const id = cleanDetectedValue(idFromLabel || idFromUrl || joined.match(/\b(REQ[-_ ]?[A-Z0-9]{3,})\b/i)?.[1] || '');

  return {
    title: isNoisyTitle(title) ? '' : title,
    company: isNoisyCompany(company) ? '' : company,
    location: cleanDetectedValue(explicitLocation),
    id: isNoisyId(id) ? '' : id,
    url: cleanDetectedValue(detectedUrl),
  };
}

function applyDetectedMetadata(text) {
  const detected = detectMetadata(text);
  const applied = [];
  const fields = [
    [jobTitleInput, detected.title, 'TITLE'],
    [companyInput, detected.company, 'COMPANY'],
    [locationInput, detected.location, 'LOCATION'],
    [jobIdInput, detected.id, 'JOB ID'],
    [jobUrlInput, detected.url, 'URL'],
  ];

  for (const [input, value, label] of fields) {
    if (!input.value.trim() && value) {
      input.value = value;
      input.dataset.autoDetected = 'true';
      applied.push(label);
    }
  }

  metadataStatus.className = applied.length ? 'detected' : '';
  metadataStatus.textContent = applied.length
    ? `AUTO-FILLED: ${applied.join(' · ')}`
    : 'JD READY · REVIEW OPTIONAL DETAILS';
}

async function fetchJobDescription() {
  const url = jobUrlInput.value.trim();
  if (!url) {
    errorMessage.textContent = 'PASTE A JOB URL FIRST';
    return;
  }

  errorMessage.textContent = '';
  fetchJdButton.disabled = true;
  fetchJdButton.textContent = 'FETCHING...';
  metadataStatus.className = 'fetching';
  metadataStatus.textContent = 'CHROME IS COLLECTING THE JOB DESCRIPTION';

  try {
    const response = await fetch('/api/scrape', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not fetch the job description.');
    jdText.value = result.jdText;
    characterCount.textContent = result.jdText.length.toLocaleString();
    const serverMetadata = result.metadata || {};
    const serverFields = [
      [jobTitleInput, serverMetadata.title, 'TITLE'],
      [companyInput, serverMetadata.company, 'COMPANY'],
      [locationInput, /^(locations?|job locations?)$/i.test(serverMetadata.location || '') ? '' : serverMetadata.location, 'LOCATION'],
      [jobIdInput, serverMetadata.id, 'JOB ID'],
    ];
    const serverApplied = [];
    for (const [input, value, label] of serverFields) {
      if (input.dataset.userEdited !== 'true' && value) {
        input.value = cleanDetectedValue(value);
        input.dataset.autoDetected = 'true';
        serverApplied.push(label);
      }
    }
    applyDetectedMetadata(result.jdText);
    if (result.quality && result.quality.ok === false) {
      metadataStatus.className = 'error';
      metadataStatus.textContent = `REVIEW SCRAPE · ${(result.quality.reasons || []).join(' ')}`;
    } else {
      metadataStatus.className = 'detected';
      metadataStatus.textContent = `FULL JOB PAGE FETCHED · ${result.jdText.length.toLocaleString()} CHARACTERS · DETAILS AUTO-DETECTED`;
    }
  } catch (error) {
    metadataStatus.className = 'error';
    metadataStatus.textContent = 'FETCH FAILED';
    errorMessage.textContent = error.message.toUpperCase();
  } finally {
    fetchJdButton.disabled = false;
    fetchJdButton.textContent = 'FETCH JD';
  }
}

fetchJdButton.addEventListener('click', fetchJobDescription);

function render(run) {
  const progress = run.total ? Math.round((run.current / run.total) * 100) : 0;
  ui.state.textContent = run.state.toUpperCase();
  ui.current.textContent = pad(run.current);
  ui.total.textContent = pad(run.total);
  ui.progress.style.width = `${progress}%`;
  ui.message.textContent = run.message || 'PROCESSING';
  ui.activeJob.textContent = run.activeJob || 'NO ACTIVE JOB';
  ui.apply.textContent = pad(run.apply);
  ui.rejected.textContent = pad(run.rejected);
  ui.errors.textContent = pad(run.errors);
  ui.skipped.textContent = pad(run.skipped);
  ui.resultCount.textContent = `${run.results.length} RECORD${run.results.length === 1 ? '' : 'S'}`;
  ui.batch.textContent = `BATCH ${run.batchNumber || 0}/${run.totalBatches || 0}`;
  ui.workers.textContent = `${run.concurrency || 0} WORKERS`;
  ui.eta.textContent = run.etaSeconds == null
    ? 'ETA —'
    : `ETA ${Math.floor(run.etaSeconds / 3600)}H ${Math.floor((run.etaSeconds % 3600) / 60)}M`;
  pauseRunButton.disabled = !run.canPause;
  resumeRunButton.disabled = !run.canResume;
  retryRunButton.disabled = !run.canRetry;
  pauseRunButton.dataset.runId = run.id;
  resumeRunButton.dataset.runId = run.id;
  retryRunButton.dataset.runId = run.id;
  window.currentRun = run;
  if (run.mapping) {
    const optional = [
      ['TITLE', run.mapping.title_column],
      ['COMPANY', run.mapping.company_column],
      ['LOCATION', run.mapping.location_column],
      ['ID', run.mapping.id_column],
    ].filter(([, column]) => column).map(([label, column]) => `${label}=C${column}`);
    mappingPreview.classList.add('detected');
    mappingPreview.textContent = `${run.mapping.method.toUpperCase()} · SHEET ${run.mapping.sheetName} · HEADER ROW ${run.mapping.header_row} · URL=C${run.mapping.url_column}${optional.length ? ` · ${optional.join(' · ')}` : ''} · ${run.mapping.confidence}% CONFIDENCE`;
  }

  if (run.results.length) {
    resultsBody.innerHTML = run.results.map((row, index) => {
      const decisionClass = row.decision === 'APPLY'
        ? 'apply'
        : row.decision === 'DO_NOT_APPLY' ? 'reject' : 'error';
      return `
        <tr data-result-index="${index}" tabindex="0" aria-label="Show JSON for ${escapeHtml(row.title || 'job')}">
          <td><span class="decision ${decisionClass}">${escapeHtml(row.decision)}</span></td>
          <td>
            <strong>${escapeHtml(row.title || 'Untitled role')}</strong>
            <small>${escapeHtml(row.org || 'Unknown company')}</small>
            ${row.decision === 'APPLY' ? `<button class="submit-maas-button" type="button" data-history-id="${escapeHtml(row.historyId)}">SUBMIT TO MAAS</button>` : ''}
          </td>
          <td>${escapeHtml(row.label || '—')}</td>
          <td><span class="score">${escapeHtml(row.score || '—')}</span></td>
          <td>${escapeHtml(row.rationale || '—')}</td>
        </tr>`;
    }).join('');

    const latest = run.results[run.results.length - 1];
    if (latest.jsonOutput) {
      showJson(
        latest.jsonOutput,
        `${latest.title || 'Untitled role'} · ${latest.org || 'Unknown company'}`,
        latest.historyId,
      );
    }
  }

  if (run.downloadReady) {
    downloadButton.classList.remove('disabled');
    downloadButton.href = `/api/runs/${run.id}/download`;
    launchButton.disabled = false;
  }

  if (run.state === 'failed') {
    errorMessage.textContent = run.message;
    launchButton.disabled = false;
  }
  if (run.state === 'paused') launchButton.disabled = false;
}

async function runAction(action, button) {
  const runId = button.dataset.runId;
  if (!runId) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/${action}`, { method: 'POST' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Could not ${action} queue.`);
    render(result);
    if (action !== 'pause') watchRun(result.id);
  } catch (error) {
    errorMessage.textContent = error.message.toUpperCase();
  }
}

pauseRunButton.addEventListener('click', () => runAction('pause', pauseRunButton));
resumeRunButton.addEventListener('click', () => runAction('resume', resumeRunButton));
retryRunButton.addEventListener('click', () => runAction('retry-errors', retryRunButton));

function watchRun(runId) {
  runEvents?.close();
  runEvents = new EventSource(`/api/runs/${runId}/events`);
  runEvents.onmessage = (message) => {
    const update = JSON.parse(message.data);
    render(update);
    if (['complete', 'complete_with_maas_errors', 'failed'].includes(update.state)) {
      runEvents.close();
      runEvents = null;
      loadHistory();
    }
  };
  runEvents.onerror = () => {
    errorMessage.textContent = 'LIVE MONITOR DISCONNECTED — QUEUE CONTINUES ON SERVER';
  };
}

resultsBody.addEventListener('click', (event) => {
  const rowElement = event.target.closest('tr[data-result-index]');
  if (!rowElement) return;
  const index = Number(rowElement.dataset.resultIndex);
  const runResult = window.currentRun?.results?.[index];
  if (runResult?.jsonOutput) {
    showJson(
      runResult.jsonOutput,
      `${runResult.title || 'Untitled role'} · ${runResult.org || 'Unknown company'}`,
      runResult.historyId,
    );
  }
});

function renderHistory(items) {
  historyCount.textContent = `${items.length} SAVED`;
  if (!items.length) {
    historyList.innerHTML = '<div class="history-empty">NO SAVED CLASSIFICATIONS</div>';
    return;
  }
  historyList.innerHTML = items.map((item) => {
    const decisionClass = item.decision === 'APPLY'
      ? 'apply'
      : item.decision === 'DO_NOT_APPLY' ? 'reject' : 'error';
    const date = new Date(item.createdAt).toLocaleString();
    const maasDetails = formatMaasDetails(item.maasSubmission);
    const auditWarnings = item.metadataAudit?.warnings?.length
      ? `<details class="metadata-audit"><summary>METADATA CROSS-CHECK</summary><pre>${escapeHtml(item.metadataAudit.warnings.join('\n'))}</pre></details>`
      : '';
    return `
      <div class="history-item" data-history-id="${escapeHtml(item.historyId)}">
        <span class="history-item-top">
          <strong>${escapeHtml(item.title || 'Untitled role')}</strong>
          <span class="history-decision ${decisionClass}">${escapeHtml(item.decision)}</span>
        </span>
        <small>${escapeHtml(item.org || 'Unknown company')} · ${escapeHtml(item.label || 'Unclassified')}</small>
        <small>${escapeHtml(date)} · ${escapeHtml(item.source)}</small>
        ${auditWarnings}
        ${item.decision === 'APPLY' ? `<span class="submission-status ${escapeHtml(item.maasSubmission?.status || '')}">${escapeHtml(item.maasSubmission?.messages?.[0] || 'READY FOR MAAS')}</span>${maasDetails}` : ''}
        <span class="history-actions">
          <button class="history-view-button" type="button" data-history-id="${escapeHtml(item.historyId)}">VIEW JSON</button>
          ${item.decision === 'APPLY' ? `<button class="submit-maas-button" type="button" data-history-id="${escapeHtml(item.historyId)}">SUBMIT MAAS</button>` : ''}
        </span>
      </div>`;
  }).join('');
}

function formatMaasPhase(label, phase) {
  if (!phase) return '';
  const messages = Array.isArray(phase.messages) && phase.messages.length
    ? phase.messages.join('\n\n')
    : 'No alert/toast text captured from MAAS.';
  const pageText = phase.pageText || '';
  return `
    <div class="maas-phase">
      <strong>${escapeHtml(label)}</strong>
      <small>${escapeHtml(phase.url || '')}</small>
      <pre>${escapeHtml(messages)}</pre>
      ${pageText ? `<details><summary>MAAS visible page text</summary><pre>${escapeHtml(pageText)}</pre></details>` : ''}
    </div>`;
}

function formatMaasDetails(submission) {
  if (!submission) return '';
  const response = submission.maasResponse || {};
  const exactMessages = Array.isArray(submission.messages) && submission.messages.length
    ? submission.messages.join('\n\n')
    : '';
  if (!exactMessages && !response.check && !response.submit) return '';
  return `
    <details class="maas-exact-response" open>
      <summary>MAAS exact response</summary>
      ${exactMessages ? `<pre>${escapeHtml(exactMessages)}</pre>` : ''}
      ${formatMaasPhase('Check Before Submit', response.check)}
      ${formatMaasPhase('Submit Suggestion', response.submit)}
    </details>`;
}

async function submitHistoryToMaas(historyId, button) {
  if (!historyId) return;
  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = 'SUBMITTING...';
  errorMessage.textContent = '';
  maasMessage.textContent = 'Validating required fields and checking MAAS for duplicates.';

  try {
    const response = await fetch(`/api/history/${encodeURIComponent(historyId)}/submit-maas`, { method: 'POST' });
    const result = await response.json();
    const exactResponse = (result.messages || [result.error || 'MAAS submission failed.']).join('\n\n');
    if (!response.ok && result.status !== 'auth_required') {
      maasStatus.textContent = String(result.status || 'MAAS RESPONSE').toUpperCase();
      maasStatus.classList.remove('connected');
      maasMessage.textContent = exactResponse;
      await loadHistory();
      return;
    }
    if (result.status === 'auth_required') {
      maasStatus.textContent = 'LOGIN REQUIRED';
      maasStatus.classList.remove('connected');
      maasMessage.textContent = exactResponse;
      return;
    }
    maasStatus.textContent = result.submitted ? 'SUBMITTED' : String(result.status || 'MAAS RESPONSE').toUpperCase();
    maasStatus.classList.add('connected');
    maasMessage.textContent = exactResponse;
    await loadHistory();
  } catch (error) {
    errorMessage.textContent = error.message.toUpperCase();
    maasStatus.textContent = 'SUBMISSION ERROR';
    maasStatus.classList.remove('connected');
    maasMessage.textContent = error.message;
    await loadHistory();
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
}

resultsBody.addEventListener('click', (event) => {
  const button = event.target.closest('.submit-maas-button');
  if (!button) return;
  event.stopPropagation();
  submitHistoryToMaas(button.dataset.historyId, button);
});

async function connectMaas() {
  connectMaasButton.disabled = true;
  connectMaasButton.textContent = 'CHECKING...';
  try {
    const response = await fetch('/api/maas/connect', { method: 'POST' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not open MAAS.');
    maasStatus.textContent = result.connected ? 'CONNECTED' : 'LOGIN REQUIRED';
    maasStatus.classList.toggle('connected', result.connected);
    maasMessage.textContent = result.message;
  } catch (error) {
    maasStatus.textContent = 'CONNECTION ERROR';
    maasStatus.classList.remove('connected');
    maasMessage.textContent = error.message;
  } finally {
    connectMaasButton.disabled = false;
    connectMaasButton.textContent = 'CHECK HEADLESS';
  }
}

connectMaasButton.addEventListener('click', connectMaas);

async function loginMaasVisible() {
  loginMaasVisibleButton.disabled = true;
  loginMaasVisibleButton.textContent = 'OPENING...';
  try {
    const response = await fetch('/api/maas/login-visible', { method: 'POST' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not open visible MAAS login.');
    maasStatus.textContent = result.connected ? 'CONNECTED' : 'LOGIN REQUIRED';
    maasStatus.classList.toggle('connected', result.connected);
    maasMessage.textContent = result.message;
  } catch (error) {
    maasStatus.textContent = 'LOGIN OPEN ERROR';
    maasStatus.classList.remove('connected');
    maasMessage.textContent = error.message;
  } finally {
    loginMaasVisibleButton.disabled = false;
    loginMaasVisibleButton.textContent = 'LOGIN MAAS VISIBLE';
  }
}

loginMaasVisibleButton.addEventListener('click', loginMaasVisible);

async function loadHistory() {
  try {
    const response = await fetch('/api/history');
    if (!response.ok) throw new Error('Could not load history.');
    renderHistory(await response.json());
  } catch (error) {
    historyList.innerHTML = `<div class="history-empty">${escapeHtml(error.message)}</div>`;
  }
}

historyList.addEventListener('click', async (event) => {
  const submitButton = event.target.closest('.submit-maas-button');
  if (submitButton) {
    submitHistoryToMaas(submitButton.dataset.historyId, submitButton);
    return;
  }

  const viewButton = event.target.closest('.history-view-button');
  if (!viewButton) return;
  try {
    const response = await fetch(`/api/history/${encodeURIComponent(viewButton.dataset.historyId)}`);
    const record = await response.json();
    if (!response.ok) throw new Error(record.error || 'Could not load history item.');
    showJson(
      record.jsonOutput,
      `${record.title || 'Untitled role'} · ${record.org || 'Unknown company'} · ${new Date(record.createdAt).toLocaleString()}`,
      record.historyId,
    );
  } catch (error) {
    errorMessage.textContent = error.message.toUpperCase();
  }
});

function setFile(file) {
  if (!file) return;
  const valid = /\.(csv|xlsx)$/i.test(file.name);
  if (!valid) {
    errorMessage.textContent = 'ONLY CSV OR XLSX DATA DISKS ARE ACCEPTED';
    return;
  }
  fileInput.files = new DataTransfer().files;
  const transfer = new DataTransfer();
  transfer.items.add(file);
  fileInput.files = transfer.files;
  fileLabel.textContent = file.name.toUpperCase();
  errorMessage.textContent = '';
}

function setInputMode(mode) {
  inputMode = mode;
  const isFile = mode === 'file';
  fileModeButton.classList.toggle('active', isFile);
  pasteModeButton.classList.toggle('active', !isFile);
  fileModeButton.setAttribute('aria-selected', String(isFile));
  pasteModeButton.setAttribute('aria-selected', String(!isFile));
  fileMode.classList.toggle('active', isFile);
  pasteMode.classList.toggle('active', !isFile);
  launchLabel.textContent = isFile ? 'INITIATE BATCH' : 'CLASSIFY JD';
  errorMessage.textContent = '';
}

fileModeButton.addEventListener('click', () => setInputMode('file'));
pasteModeButton.addEventListener('click', () => setInputMode('paste'));
jdText.addEventListener('input', () => {
  characterCount.textContent = jdText.value.length.toLocaleString();
});
jdText.addEventListener('paste', () => {
  window.setTimeout(() => {
    characterCount.textContent = jdText.value.length.toLocaleString();
    applyDetectedMetadata(jdText.value);
  }, 0);
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  if (file) fileLabel.textContent = file.name.toUpperCase();
});

for (const eventName of ['dragenter', 'dragover']) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add('dragging');
  });
}

for (const eventName of ['dragleave', 'drop']) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove('dragging');
  });
}

dropZone.addEventListener('drop', (event) => setFile(event.dataTransfer.files[0]));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorMessage.textContent = '';
  const file = fileInput.files[0];
  if (inputMode === 'file' && !file) {
    errorMessage.textContent = 'INSERT A CSV OR XLSX DATA DISK FIRST';
    return;
  }
  if (inputMode === 'paste' && jdText.value.trim().length < 100) {
    errorMessage.textContent = 'PASTE THE COMPLETE JOB DESCRIPTION — MINIMUM 100 CHARACTERS';
    return;
  }

  launchButton.disabled = true;
  downloadButton.classList.add('disabled');
  resultsBody.innerHTML = '<tr class="empty-row"><td colspan="5">INITIALIZING CODEX LINK...</td></tr>';

  const data = new FormData();
  if (inputMode === 'file') {
    data.append('jobsFile', file);
    data.append('concurrency', batchConcurrency.value);
    data.append('autoSubmit', String(autoSubmit.checked));
  } else {
    data.append('jdText', jdText.value.trim());
    data.append('jobTitle', document.querySelector('#job-title').value.trim());
    data.append('company', document.querySelector('#company').value.trim());
    data.append('location', document.querySelector('#location').value.trim());
    data.append('jobId', document.querySelector('#job-id').value.trim());
    data.append('jobUrl', document.querySelector('#job-url').value.trim());
  }

  try {
    const response = await fetch('/api/runs', { method: 'POST', body: data });
    const run = await response.json();
    if (!response.ok) throw new Error(run.error || 'Could not start run.');
    render(run);
    watchRun(run.id);
  } catch (error) {
    errorMessage.textContent = error.message.toUpperCase();
    launchButton.disabled = false;
  }
});

setInputMode('paste');
loadHistory();

async function restoreLatestRun() {
  try {
    const response = await fetch('/api/runs');
    const recent = await response.json();
    if (!response.ok || !recent.length) return;
    const latest = recent[0];
    render(latest);
    if (['running', 'queued', 'pausing', 'paused', 'maas_submitting'].includes(latest.state)) {
      watchRun(latest.id);
    }
  } catch {
    // History remains usable even when no prior queue can be restored.
  }
}

restoreLatestRun();
