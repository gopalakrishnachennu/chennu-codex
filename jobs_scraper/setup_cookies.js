// setup_cookies.js
// ════════════════════════════════════════════════════════
// Extracts your existing Chrome session cookies for
// chatgpt.com and saves them so the scraper never
// needs to log in again.
//
// Run ONCE:  node setup_cookies.js
// ════════════════════════════════════════════════════════

const chromeCookies = require('chrome-cookies-secure');
const fs = require('fs');
const path = require('path');

const COOKIES_FILE = path.resolve(__dirname, 'chatgpt_cookies.json');

const TARGETS = [
  { url: 'https://chatgpt.com',      domain: '.chatgpt.com' },
  { url: 'https://openai.com',       domain: '.openai.com' },
  { url: 'https://auth.openai.com',  domain: 'auth.openai.com' },
];

function getCookiesAsObject(url) {
  return new Promise((resolve, reject) => {
    chromeCookies.getCookies(url, 'object', (err, cookies) => {
      if (err) reject(err);
      else resolve(cookies || {});
    });
  });
}

async function main() {
  console.log('\n🔑 Extracting ChatGPT cookies from Chrome...');
  console.log('   (macOS may ask for your Keychain password — click Allow)\n');

  const allCookies = [];

  for (const { url, domain } of TARGETS) {
    try {
      const obj = await getCookiesAsObject(url);
      const entries = Object.entries(obj);
      console.log(`   ✅ ${url}: ${entries.length} cookies`);

      for (const [name, value] of entries) {
        // Build Playwright-compatible cookie object
        allCookies.push({
          name,
          value: String(value),
          domain,
          path: '/',
          expires: -1,
          httpOnly: false,
          secure: true,
          sameSite: 'None',
        });
      }
    } catch (err) {
      console.log(`   ⚠️  ${url}: ${err.message}`);
    }
  }

  if (allCookies.length === 0) {
    console.log('\n❌ No cookies found!');
    console.log('   Make sure you are logged into ChatGPT in Chrome.\n');
    process.exit(1);
  }

  // Deduplicate by name+domain
  const seen = new Set();
  const unique = allCookies.filter(c => {
    const key = `${c.name}|${c.domain}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  fs.writeFileSync(COOKIES_FILE, JSON.stringify(unique, null, 2));

  console.log(`\n✅ Saved ${unique.length} cookies → chatgpt_cookies.json`);
  console.log('   No login needed — ever!\n');
  console.log('▶️  Now run:  node scraper.js --test 3\n');
}

main().catch(err => {
  console.error('\n💥 Error:', err.message);
  process.exit(1);
});
