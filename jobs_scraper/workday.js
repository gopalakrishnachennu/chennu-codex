// workday.js
// Scrapes the full Job Description text from a Workday job URL

/**
 * Scrape the JD text from a Workday job posting page.
 * @param {import('playwright').Page} page
 * @param {string} url
 * @returns {Promise<string>} Full JD text
 */
async function scrapeWorkdayJD(page, url) {
  try {
    // Navigate with longer timeout, wait for network to settle
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForTimeout(2500);

    let jdText = '';

    // Strategy 1: Workday standard job description automation ID
    const primarySel = '[data-automation-id="jobPostingDescription"]';
    if (await page.locator(primarySel).count() > 0) {
      jdText = await page.locator(primarySel).innerText({ timeout: 10000 });
    }

    // Strategy 2: Broader Workday selectors
    if (!jdText || jdText.trim().length < 200) {
      const selectors = [
        '[class*="jobPostingDescription"]',
        '[class*="job-description"]',
        '.job-description',
        '[data-automation-id="job-description"]',
        'section[aria-label*="description" i]',
        'div[class*="description"]',
      ];
      for (const sel of selectors) {
        if (await page.locator(sel).count() > 0) {
          const text = await page.locator(sel).first().innerText({ timeout: 8000 }).catch(() => '');
          if (text.trim().length > 200) { jdText = text; break; }
        }
      }
    }

    // Strategy 3: Wait for any dynamic content then grab main
    if (!jdText || jdText.trim().length < 200) {
      // Some Workday pages need extra time to render
      await page.waitForTimeout(3000);
      const mainText = await page.locator('main').first().innerText({ timeout: 10000 }).catch(() => '');
      if (mainText.trim().length > 200) jdText = mainText;
    }

    // Strategy 4: Full body text as last resort
    if (!jdText || jdText.trim().length < 200) {
      jdText = await page.evaluate(() => {
        const unwanted = document.querySelectorAll('nav, footer, header, script, style, [role="navigation"], [role="banner"]');
        unwanted.forEach(el => el.remove());
        return document.body ? document.body.innerText : '';
      });
    }

    // Clean up
    jdText = jdText
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\t/g, ' ')
      .trim();

    if (!jdText || jdText.length < 100) {
      throw new Error(`JD too short (${jdText.length} chars) — page may not have loaded`);
    }

    return jdText;

  } catch (err) {
    throw new Error(`Workday scrape failed for ${url}: ${err.message}`);
  }
}

module.exports = { scrapeWorkdayJD };
