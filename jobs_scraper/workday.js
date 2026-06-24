// Scrapes complete job content from Workday, Oracle Recruiting, and similar career pages.

function cleanText(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/[ ]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function contentScore(text) {
  const value = cleanText(text);
  if (value.length < 100) return 0;

  const sectionSignals = [
    /\bresponsibilit(?:y|ies)\b/i,
    /\bqualifications?\b/i,
    /\brequirements?\b/i,
    /\babout you\b/i,
    /\byour role\b/i,
    /\bwhat you(?:'|’)ll do\b/i,
    /\bexperience\b/i,
    /\bskills?\b/i,
    /\bbenefits?\b/i,
    /\bjob (?:info|identification|category)\b/i,
  ];
  const matchedSections = sectionSignals.filter((pattern) => pattern.test(value)).length;
  const responsibilityLines = (value.match(/\b(build|design|develop|implement|lead|manage|operate|maintain|define|automate|monitor|deploy|support|troubleshoot)\b/gi) || []).length;

  return Math.min(value.length, 30000)
    + (matchedSections * 1800)
    + (Math.min(responsibilityLines, 30) * 80);
}

function bestCandidate(candidates) {
  return candidates
    .map((candidate) => ({ ...candidate, text: cleanText(candidate.text) }))
    .filter((candidate) => candidate.text.length >= 100)
    .sort((left, right) => contentScore(right.text) - contentScore(left.text))[0];
}

function trimJobContent(text, title = '') {
  let value = cleanText(text);
  const cleanTitle = cleanText(title);

  if (cleanTitle) {
    const titleIndex = value.toLowerCase().indexOf(cleanTitle.toLowerCase());
    if (titleIndex > 0) value = value.slice(titleIndex);
  }

  const endIndexes = [
    /\n\s*Similar Jobs\s*\n/i,
    /\n\s*Related Jobs\s*\n/i,
    /\n\s*Recommended Jobs\s*\n/i,
    /\n\s*Page\s+/i,
  ]
    .map((pattern) => value.search(pattern))
    .filter((index) => index > 100);
  if (endIndexes.length) value = value.slice(0, Math.min(...endIndexes));

  return cleanText(value);
}

async function collectCandidate(page, selector, name, candidates, all = false) {
  const locator = page.locator(selector);
  const count = await locator.count();
  if (!count) return;

  if (all) {
    const texts = await locator.allTextContents().catch(() => []);
    const combined = cleanText(texts.join('\n\n'));
    if (combined) candidates.push({ name, text: combined });
    return;
  }

  const text = await locator.first().innerText({ timeout: 10000 }).catch(() => '');
  if (text) candidates.push({ name, text });
}

async function extractMetadata(page) {
  return page.evaluate(() => {
    const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const text = (selector) => clean(document.querySelector(selector)?.textContent);
    const meta = (name) => clean(
      document.querySelector(`meta[property="${name}"]`)?.content
      || document.querySelector(`meta[name="${name}"]`)?.content,
    );

    const headings = Array.from(document.querySelectorAll('h1, [role="heading"][aria-level="1"]'))
      .map((element) => clean(element.textContent))
      .filter(Boolean);
    const locationSelectors = [
      '[data-automation-id="locations"]',
      '[data-automation-id="location"]',
      '[class*="job-location"]',
      '[class*="jobLocation"]',
      '[class*="location"]',
    ];
    const companySelectors = [
      '[data-automation-id="company"]',
      '[class*="company-name"]',
      '[class*="companyName"]',
    ];

    const title = headings.find((value) => value.length >= 3 && value.length <= 180)
      || meta('og:title')
      || text('title');
    const location = locationSelectors
      .map(text)
      .find((value) => value && !/^(locations?|job locations?)$/i.test(value))
      || '';
    const company = companySelectors.map(text).find(Boolean)
      || meta('og:site_name')
      || '';

    return { title, company, location };
  });
}

/**
 * Scrape the most complete job content and page metadata.
 * @param {import('playwright').Page} page
 * @param {string} url
 * @returns {Promise<{jdText: string, metadata: {title: string, company: string, location: string}}>}
 */
async function scrapeJobPage(page, url) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(3500);
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

    // Trigger lazy-rendered sections on long Oracle/Workday pages.
    await page.evaluate(async () => {
      const distance = Math.max(document.body?.scrollHeight || 0, 1000);
      for (let y = 0; y < distance; y += 700) {
        window.scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(800);

    const candidates = [];

    // Focused description containers.
    await collectCandidate(page, '[data-automation-id="jobPostingDescription"]', 'workday-description', candidates, true);
    await collectCandidate(page, '[data-automation-id="job-description"]', 'automation-description', candidates, true);
    await collectCandidate(page, '[class*="jobPostingDescription"]', 'workday-class', candidates, true);
    await collectCandidate(page, '[class*="job-description"]', 'job-description-class', candidates, true);
    await collectCandidate(page, '.job-description', 'job-description', candidates, true);
    await collectCandidate(page, 'section[aria-label*="description" i]', 'description-section', candidates, true);

    // Oracle Recruiting often divides Job Description, Responsibilities,
    // Qualifications, Benefits, and Job Info into sibling regions.
    await collectCandidate(page, 'main', 'main', candidates);
    await collectCandidate(page, '[role="main"]', 'role-main', candidates);

    const bodyText = await page.evaluate(() => document.body?.innerText || '');
    candidates.push({ name: 'body', text: bodyText });

    const selected = bestCandidate(candidates);
    const metadata = await extractMetadata(page);
    const jdText = trimJobContent(selected?.text || '', metadata.title);
    if (jdText.length < 100) {
      throw new Error(`JD too short (${jdText.length} chars) — page may not have loaded`);
    }

    return { jdText, metadata, source: selected.name };
  } catch (error) {
    throw new Error(`Job-page scrape failed for ${url}: ${error.message}`);
  }
}

async function scrapeWorkdayJD(page, url) {
  const result = await scrapeJobPage(page, url);
  return result.jdText;
}

module.exports = {
  cleanText,
  contentScore,
  bestCandidate,
  trimJobContent,
  scrapeJobPage,
  scrapeWorkdayJD,
};
