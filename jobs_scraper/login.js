// login.js — One-time ChatGPT session setup
const { chromium } = require('playwright');
const path = require('path');
const readline = require('readline');

const CHROME_PATH     = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SESSION_PROFILE = path.resolve(__dirname, '.session_profile');

async function main() {
  console.log('\n╔══════════════════════════════════════════════════╗');
  console.log('║        ChatGPT One-Time Login Setup              ║');
  console.log('╚══════════════════════════════════════════════════╝\n');
  console.log('🌐 Opening browser...\n');

  const context = await chromium.launchPersistentContext(SESSION_PROFILE, {
    headless: false,
    executablePath: CHROME_PATH,
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-blink-features=AutomationControlled',
    ],
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
  });

  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  const page = await context.newPage();
  await page.goto('https://chatgpt.com', { waitUntil: 'domcontentloaded', timeout: 30000 });

  console.log('═'.repeat(52));
  console.log('  📋 DO THIS IN THE BROWSER WINDOW:\n');
  console.log('  1. Click "Log in"');
  console.log('  2. Click "Continue with Google"');
  console.log('     Email: ghs.srm.2022@gmail.com');
  console.log('  3. Complete MFA if asked');
  console.log('  4. Wait until you see the ChatGPT chat\n');
  console.log('  ⚠️  If Google blocks it → use email/password');
  console.log('      directly (not Google button)');
  console.log('═'.repeat(52));
  console.log('\n✅ Browser is open. Log in, then press ENTER here.\n');

  // Wait for Enter key
  await new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('Press ENTER when logged in: ', () => { rl.close(); resolve(); });
  });

  console.log('\n💾 Saving session...');

  // Close gracefully — session is already saved in SESSION_PROFILE
  try { await context.close(); } catch (_) {}

  console.log('✅ Session saved to .session_profile/');
  console.log('   Login will NOT be needed again.\n');
  console.log('▶️  Now run the test:');
  console.log('   node scraper.js --test 3\n');
}

main().catch(err => {
  console.error('\n💥 Error:', err.message);
  process.exit(1);
});
