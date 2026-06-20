// scraper.js
// ============================================================
// MAAS Job Classifier — Playwright Automation
// ============================================================
// Reads 200 job URLs from Excel → scrapes Workday JDs →
// pastes into ChatGPT MAAS conversation → extracts JSON →
// writes APPLY rows to output Excel
//
// Usage:
//   node scraper.js            — full run (all jobs)
//   node scraper.js --test 5   — test with first N jobs
//   node scraper.js --resume   — skip already-processed jobs
// ============================================================

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const { loadJobs, writeApplySheet } = require('./excel_handler');
const { scrapeWorkdayJD } = require('./workday');
const { classifyJD, ensureChatGPTReady, CHATGPT_URL } = require('./chatgpt');

// ─── CONFIG ──────────────────────────────────────────────────
const PROGRESS_FILE   = path.resolve(__dirname, 'progress.json');
const LOG_FILE        = path.resolve(__dirname, 'logs/run.log');
const CHROME_PATH     = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SESSION_PROFILE = path.resolve(__dirname, '.session_profile');
const COOKIES_FILE    = path.resolve(__dirname, 'chatgpt_cookies.json');

// Delay between jobs (ms)
const DELAY_BETWEEN_JOBS = 3000;

// ─── ARGS ────────────────────────────────────────────────────
const args = process.argv.slice(2);
const isTest   = args.includes('--test');
const testCount = isTest ? parseInt(args[args.indexOf('--test') + 1]) || 3 : null;
const isResume = args.includes('--resume');

// ─── LOGGER ──────────────────────────────────────────────────
fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + '\n');
}

// ─── PROGRESS ────────────────────────────────────────────────
function loadProgress() {
  if (fs.existsSync(PROGRESS_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8'));
    } catch { return { processed: {}, applyRows: [] }; }
  }
  return { processed: {}, applyRows: [] };
}

function saveProgress(progress) {
  fs.writeFileSync(PROGRESS_FILE, JSON.stringify(progress, null, 2));
}

// ─── MAIN ────────────────────────────────────────────────────
async function main() {
  console.log('');
  console.log('╔═══════════════════════════════════════════════════╗');
  console.log('║   MAAS Job Classifier — Playwright Automation     ║');
  console.log('╚═══════════════════════════════════════════════════╝');
  console.log('');

  // 1. Load jobs from Excel
  let jobs = await loadJobs();
  if (isTest && testCount) {
    jobs = jobs.slice(0, testCount);
    log(`🧪 TEST MODE: Processing first ${testCount} jobs`);
  } else {
    log(`📋 Full run: ${jobs.length} jobs to process`);
  }

  // 2. Load progress
  const progress = loadProgress();
  if (isResume) {
    const alreadyDone = Object.keys(progress.processed).length;
    log(`▶️  Resume mode: ${alreadyDone} jobs already processed`);
  } else if (!isTest) {
    // Fresh run — reset progress
    progress.processed = {};
    progress.applyRows = [];
    saveProgress(progress);
  }

  // 3. Launch Chrome with user's existing profile (headed, logged-in session)
  log('🌐 Launching Chrome browser with your existing profile...');
  log(`   Profile path: ${CHROME_PATH}`);

  // ── Browser Launch ──────────────────────────────────────────
  log('🌐 Launching browser...');
  fs.mkdirSync(SESSION_PROFILE, { recursive: true });

  const browser = await chromium.launch({
    headless: false,
    executablePath: CHROME_PATH,
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-blink-features=AutomationControlled',
    ],
  });

  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
  });

  // Hide webdriver fingerprint
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  // ── Load saved cookies (from setup_cookies.js) ──
  if (fs.existsSync(COOKIES_FILE)) {
    const rawCookies = JSON.parse(fs.readFileSync(COOKIES_FILE, 'utf8'));
    const cookies = rawCookies.map(c => {
      const name = String(c.name);
      const isHost = name.startsWith('__Host-');
      const isSecure = name.startsWith('__Secure-') || c.secure;
      const domain = (c.domain || '.chatgpt.com').includes('openai')
                       ? (c.domain || '.openai.com')
                       : (c.domain || '.chatgpt.com');
      const entry = {
        name,
        value:    String(c.value),
        domain:   isHost ? 'chatgpt.com' : domain,
        path:     '/',
        secure:   isSecure || true,
        httpOnly: name.includes('session-token') || name.includes('csrf'),
        sameSite: 'Lax',
      };
      return entry;
    }).filter(c => c.name && c.value);
    await context.addCookies(cookies);
    log(`✅ Loaded ${cookies.length} cookies from chatgpt_cookies.json`);
  } else {
    log('⚠️  No cookies file found! Run: node setup_cookies.js first');
  }

  log('✅ Browser launched');




  // 4. Open ChatGPT tab
  const chatgptPage = await context.newPage();
  log(`📨 Opening ChatGPT conversation...`);
  await chatgptPage.goto(CHATGPT_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await chatgptPage.waitForTimeout(4000);

  // Verify ChatGPT is ready
  await ensureChatGPTReady(chatgptPage);
  log('✅ ChatGPT conversation ready');
  console.log('');

  // 5. Process each job
  const stats = { apply: 0, doNotApply: 0, errors: 0, skipped: 0 };
  const applyRows = [...(progress.applyRows || [])];

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const jobKey = job.url;

    // Skip if already processed in resume mode
    if (isResume && progress.processed[jobKey]) {
      stats.skipped++;
      continue;
    }

    const jobNum = i + 1;
    log(`\n[${jobNum}/${jobs.length}] ${job.title} — ${job.org}`);
    log(`   URL: ${job.url}`);

    let jdText = '';
    let jsonOutput = null;
    let applyDecision = 'UNKNOWN';
    let status = 'SUCCESS';

    // ── Step A: Scrape Workday JD ──
    const workdayPage = await context.newPage();
    try {
      log(`   🔍 Scraping Workday JD...`);
      jdText = await scrapeWorkdayJD(workdayPage, job.url);
      log(`   ✅ JD scraped (${jdText.length} chars)`);
    } catch (err) {
      log(`   ❌ Scrape error: ${err.message}`);
      status = 'SCRAPE_ERROR';
      stats.errors++;
    } finally {
      await workdayPage.close();
    }

    // ── Step B: Classify with ChatGPT ──
    if (jdText && status === 'SUCCESS') {
      try {
        log(`   🤖 Sending to ChatGPT for classification...`);
        jsonOutput = await classifyJD(chatgptPage, jdText);
        applyDecision = jsonOutput?.apply_decision || 'UNKNOWN';
        log(`   📊 Result: ${applyDecision} (${jsonOutput?.strongest_label || '?'})`);
      } catch (err) {
        log(`   ❌ ChatGPT error: ${err.message}`);
        status = 'LLM_ERROR';
        stats.errors++;
      }
    }

    // ── Step C: Record APPLY rows ──
    if (applyDecision === 'APPLY') {
      applyRows.push({
        title:      job.title,
        id:         job.id,
        url:        job.url,
        location:   job.location,
        jd:         jdText,
        org:        job.org,
        jsonOutput: jsonOutput,
      });
      stats.apply++;
      log(`   ✅ → ADDED TO APPLY SHEET`);
    } else if (applyDecision === 'DO_NOT_APPLY') {
      stats.doNotApply++;
      log(`   ⛔ → DO NOT APPLY`);
    } else {
      if (status === 'SUCCESS') stats.doNotApply++;
    }

    // ── Save progress after each job ──
    progress.processed[jobKey] = { status, applyDecision, title: job.title };
    progress.applyRows = applyRows;
    saveProgress(progress);

    // ── Delay before next job ──
    if (i < jobs.length - 1) {
      await new Promise(r => setTimeout(r, DELAY_BETWEEN_JOBS));
    }
  }

  // 6. Write output Excel
  console.log('');
  log('📝 Writing output Excel...');
  if (applyRows.length > 0) {
    await writeApplySheet(applyRows);
  } else {
    log('ℹ️  No APPLY rows found — no Excel written');
  }

  // 7. Print summary
  console.log('');
  console.log('╔═══════════════════════════════════════╗');
  console.log('║           RUN COMPLETE ✅              ║');
  console.log('╠═══════════════════════════════════════╣');
  console.log(`║  Total jobs processed : ${String(jobs.length - stats.skipped).padEnd(12)}║`);
  console.log(`║  ✅ APPLY             : ${String(stats.apply).padEnd(12)}║`);
  console.log(`║  ⛔ DO NOT APPLY      : ${String(stats.doNotApply).padEnd(12)}║`);
  console.log(`║  ❌ Errors            : ${String(stats.errors).padEnd(12)}║`);
  console.log(`║  ⏭️  Skipped (resume)  : ${String(stats.skipped).padEnd(12)}║`);
  console.log('╚═══════════════════════════════════════╝');
  console.log('');

  // Close browser
  await context.close();
  await browser.close();
  if (browser) await browser.close();

  log('Done! Browser closed.');
}

// ─── RUN ─────────────────────────────────────────────────────
main().catch((err) => {
  console.error('\n💥 Fatal error:', err.message);
  console.error(err.stack);
  process.exit(1);
});
