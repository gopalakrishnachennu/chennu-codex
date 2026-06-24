const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PROFILE_PATH = path.join(__dirname, '.maas_profile');
const LOGIN_URL = 'https://midhtech.in/login/?next=/jobs/suggest/';
const SUGGEST_URL = 'https://midhtech.in/jobs/suggest/';
const MAAS_HEADLESS = process.env.MAAS_HEADLESS !== '0';

let contextPromise = null;
let contextHeadless = null;

async function closeContext() {
  if (!contextPromise) return;
  const context = await contextPromise.catch(() => null);
  contextPromise = null;
  contextHeadless = null;
  await context?.close().catch(() => {});
}

async function getContext({ headless = MAAS_HEADLESS } = {}) {
  if (contextPromise && contextHeadless !== headless) {
    await closeContext();
  }
  if (!contextPromise) {
    fs.mkdirSync(PROFILE_PATH, { recursive: true });
    contextHeadless = headless;
    contextPromise = chromium.launchPersistentContext(PROFILE_PATH, {
      headless,
      executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
      viewport: { width: 1440, height: 1000 },
    }).catch((error) => {
      contextPromise = null;
      contextHeadless = null;
      throw error;
    });
    contextPromise.then((context) => {
      context.on('close', () => {
        contextPromise = null;
        contextHeadless = null;
      });
    }).catch(() => {});
  }
  return contextPromise;
}

async function getPage(options = {}) {
  const context = await getContext(options);
  const pages = context.pages();
  return pages[0] || context.newPage();
}

async function isAuthenticated(page) {
  if (page.url().includes('/login')) return false;
  const loginField = page.locator('input[type="password"]');
  return await loginField.count() === 0;
}

async function openMaasLogin() {
  const page = await getPage();
  await page.goto(SUGGEST_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (!MAAS_HEADLESS) await page.bringToFront();
  const connected = await isAuthenticated(page);
  return {
    connected,
    headless: MAAS_HEADLESS,
    message: connected
      ? 'MAAS headless session is connected.'
      : 'MAAS headless session is not authenticated. Use an already trusted .maas_profile session, then retry.',
  };
}

async function openMaasVisibleLogin() {
  const page = await getPage({ headless: false });
  await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.bringToFront();
  const connected = await isAuthenticated(page);
  return {
    connected,
    headless: false,
    message: connected
      ? 'MAAS visible session is already connected. Close the MAAS Chrome window before headless submit.'
      : 'MAAS visible login opened. Sign in, trust this device if available, then close the MAAS Chrome window before headless submit.',
  };
}

function extractRequirementId(record) {
  if (record.id && String(record.id).trim()) return String(record.id).trim();

  const sources = [record.url, record.jd].filter(Boolean).map(String);
  const patterns = [
    /\/job\/([A-Z0-9_-]{3,})/i,
    /\bJob Identification\s*[:#-]?\s*([A-Z0-9_-]{3,})/i,
    /\b(?:job requisition id|requisition id|requirement id|req id)\s*[:#-]?\s*([A-Z0-9_-]{3,})/i,
    /\b(REQ-[A-Z0-9_-]+)\b/i,
  ];

  for (const source of sources) {
    for (const pattern of patterns) {
      const match = source.match(pattern);
      if (match) return match[1];
    }
  }
  return '';
}

function validateMaasRecord(record) {
  const requirementId = extractRequirementId(record);
  const fields = {
    title: String(record.title || '').trim(),
    requirementId,
    url: String(record.url || '').trim(),
    company: String(record.org || '').trim(),
    location: String(record.location || '').trim(),
    jd: String(record.jd || '').trim(),
    payload: record.jsonOutput,
  };

  const missing = [];
  const badTitle = /\blogo\b/i.test(fields.title)
    || fields.title.length > 90
    || (fields.title.length > 55 && /[.!?]/.test(fields.title));
  const badCompany = /^(unknown company|unknown|required|select)$/i.test(fields.company)
    || fields.company.length > 60
    || /[.!?]/.test(fields.company)
    || /\b(covered|medical|dental|vision|dependents|benefits?|compensation|salary)\b/i.test(fields.company);
  const badRequirementId = /^(required|field|required field|select|apply|new|unknown|n\/a)$/i.test(fields.requirementId)
    || /\s/.test(fields.requirementId);

  if (record.decision !== 'APPLY' || record.jsonOutput?.apply_decision !== 'APPLY') {
    missing.push('APPLY decision');
  }
  if (!fields.title || badTitle) missing.push('Job Title');
  if (!fields.requirementId || badRequirementId) missing.push('Requirement ID');
  if (!fields.url) missing.push('URL for Original Posting');
  if (!fields.company || badCompany) missing.push('Company Name');
  if (!fields.location) missing.push('Location + Work Type');
  if (fields.jd.length < 100) missing.push('Job Description');
  if (!fields.payload) missing.push('Decision Payload');

  return { fields, missing };
}

async function fillByPlaceholder(page, placeholder, value) {
  const control = page.getByPlaceholder(placeholder, { exact: false });
  if (await control.count() === 0) throw new Error(`MAAS field not found: ${placeholder}`);
  for (let index = 0; index < await control.count(); index += 1) {
    const candidate = control.nth(index);
    if (await candidate.isVisible().catch(() => false)) {
      await candidate.fill(value);
      return;
    }
  }
  await setFormValue(page, { placeholder }, value);
}

async function fillJobDescription(page, value) {
  const placeholder = page.getByPlaceholder('Paste full job description here', { exact: false });
  if (await placeholder.count() > 0) {
    for (let index = 0; index < await placeholder.count(); index += 1) {
      const candidate = placeholder.nth(index);
      if (await candidate.isVisible().catch(() => false)) {
        await candidate.fill(value);
        return;
      }
    }
  }

  const editor = page.locator('[contenteditable="true"], .ql-editor, .ProseMirror, .ck-editor__editable');
  for (let index = 0; index < await editor.count(); index += 1) {
    const candidate = editor.nth(index);
    if (await candidate.isVisible().catch(() => false)) {
      await candidate.fill(value).catch(async () => {
        await candidate.evaluate((element, text) => {
          element.textContent = text;
          element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
          element.dispatchEvent(new Event('change', { bubbles: true }));
        }, value);
      });
      await setFormValue(page, { name: 'job_description', id: 'id_job_description' }, value).catch(() => {});
      return;
    }
  }

  await setFormValue(page, {
    placeholder: 'Paste full job description here',
    name: 'job_description',
    id: 'id_job_description',
  }, value);
}

async function setFormValue(page, selectors, value) {
  const updated = await page.evaluate(({ selectors: wanted, value: nextValue }) => {
    const matches = [];
    const byId = wanted.id ? document.getElementById(wanted.id) : null;
    if (byId) matches.push(byId);
    if (wanted.name) matches.push(...document.querySelectorAll(`[name="${CSS.escape(wanted.name)}"]`));
    if (wanted.placeholder) {
      const placeholder = String(wanted.placeholder).toLowerCase();
      matches.push(...Array.from(document.querySelectorAll('input, textarea')).filter((element) => (
        String(element.getAttribute('placeholder') || '').toLowerCase().includes(placeholder.toLowerCase())
      )));
    }

    const unique = [...new Set(matches)];
    for (const element of unique) {
      if (!('value' in element)) continue;
      const prototype = Object.getPrototypeOf(element);
      const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
      if (descriptor?.set) descriptor.set.call(element, nextValue);
      else element.value = nextValue;
      element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: nextValue }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      element.dispatchEvent(new Event('blur', { bubbles: true }));
      return true;
    }
    return false;
  }, { selectors, value });

  if (!updated) {
    throw new Error(`MAAS field not found: ${selectors.id || selectors.name || selectors.placeholder}`);
  }
}

async function collectMaasResponse(page, phase) {
  return page.evaluate(() => {
    const selectors = [
      '[role="alert"]',
      '[aria-live]',
      '.alert',
      '.toast',
      '.toast-body',
      '.invalid-feedback',
      '.text-danger',
      '.text-success',
      '.text-warning',
      '.text-info',
      '.errorlist',
      '[class*="error"]',
      '[class*="warning"]',
      '[class*="success"]',
      '[class*="message"]',
      '[class*="toast"]',
    ];
    const messages = [];
    for (const element of document.querySelectorAll(selectors.join(','))) {
      const text = String(element.innerText || element.textContent || '').trim();
      if (text && text.length < 1000 && !messages.includes(text)) messages.push(text);
    }
    const pageText = String(document.body?.innerText || '').trim();
    return {
      messages: messages.slice(0, 30),
      pageText: pageText.slice(0, 8000),
    };
  }).then(async (response) => ({
    phase,
    url: page.url(),
    title: await page.title().catch(() => ''),
    capturedAt: new Date().toISOString(),
    ...response,
  }));
}

async function clickNamedButton(page, name) {
  const button = page.getByRole('button', { name, exact: true });
  if (await button.count() === 0) throw new Error(`MAAS button not found: ${name}`);
  await button.first().click();
}

async function submitToMaas(record) {
  const { fields, missing } = validateMaasRecord(record);
  if (missing.length) {
    return {
      status: 'validation_error',
      submitted: false,
      messages: [`Missing or invalid: ${missing.join(', ')}`],
    };
  }

  const page = await getPage();
  await page.goto(SUGGEST_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (!await isAuthenticated(page)) {
    if (!MAAS_HEADLESS) await page.bringToFront();
    return {
      status: 'auth_required',
      submitted: false,
      messages: [MAAS_HEADLESS
        ? 'MAAS headless session is not authenticated. Use an already trusted .maas_profile session, then retry.'
        : 'MAAS login is required. Sign in in the opened browser window, then retry.'],
    };
  }

  await fillByPlaceholder(page, 'Role title', fields.title);
  await fillByPlaceholder(page, 'REQ-12345', fields.requirementId);
  await fillByPlaceholder(page, 'https://careers.example.com/job/123', fields.url);
  await fillByPlaceholder(page, 'Company name', fields.company);
  await fillByPlaceholder(page, 'Dallas, TX', fields.location);
  await fillJobDescription(page, fields.jd);
  await fillByPlaceholder(page, '"apply_decision": "APPLY"', JSON.stringify(fields.payload, null, 2));

  await clickNamedButton(page, 'Check Before Submit');
  await page.waitForTimeout(1200);
  const checkResponse = await collectMaasResponse(page, 'check_before_submit');
  const checkMessages = checkResponse.messages;
  const blockingCheck = checkMessages.filter((message) => /duplicate|already|error|required|invalid|conflict|cannot|exists/i.test(message));
  if (blockingCheck.length) {
    return {
      status: /duplicate|already|exists/i.test(blockingCheck.join(' '))
        ? 'duplicate'
        : 'validation_error',
      submitted: false,
      messages: blockingCheck,
      maasResponse: {
        check: checkResponse,
      },
    };
  }

  await clickNamedButton(page, 'Submit Suggestion');
  await page.waitForTimeout(1500);
  const submitResponse = await collectMaasResponse(page, 'submit_suggestion');
  const submitMessages = submitResponse.messages;
  const currentUrl = page.url();
  const failure = submitMessages.filter((message) => /duplicate|already|error|required|invalid|conflict|cannot|exists/i.test(message));
  if (failure.length) {
    return {
      status: /duplicate|already|exists/i.test(failure.join(' ')) ? 'duplicate' : 'error',
      submitted: false,
      messages: failure,
      maasResponse: {
        check: checkResponse,
        submit: submitResponse,
      },
    };
  }

  return {
    status: 'submitted',
    submitted: true,
    messages: submitMessages.length ? submitMessages : ['Job suggestion submitted to MAAS.'],
    maasResponse: {
      check: checkResponse,
      submit: submitResponse,
    },
    url: currentUrl,
  };
}

module.exports = {
  extractRequirementId,
  MAAS_HEADLESS,
  openMaasLogin,
  openMaasVisibleLogin,
  submitToMaas,
  validateMaasRecord,
};
