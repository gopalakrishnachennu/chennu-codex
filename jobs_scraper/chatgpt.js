// chatgpt.js
// Automates the ChatGPT conversation to classify JDs using the MAAS prompt

const CHATGPT_URL = 'https://chatgpt.com/g/g-p-69e286d927508191a957db9332c41b83/c/6a3586ef-04b4-83ea-85e7-8345a70ae143';

// Selectors for ChatGPT web UI
const SELECTORS = {
  input:       '#prompt-textarea',
  sendBtn:     '[data-testid="send-button"]',
  stopBtn:     '[data-testid="stop-button"], button[aria-label*="Stop"], button[aria-label*="stop"]',
  loginModal:  '#modal-no-auth-login, [id*="no-auth"], [data-testid*="login"]',
  loginBtn:    'button:has-text("Log in"), a:has-text("Log in"), button:has-text("Sign in")',
  googleBtn:   'button:has-text("Continue with Google"), [data-provider="google"]',
};

/**
 * Check if ChatGPT is showing a login modal/wall.
 */
async function isLoggedIn(page) {
  // If login modal is open — NOT logged in
  const loginModal = await page.locator('#modal-no-auth-login').count();
  if (loginModal > 0) return false;

  // If input box is accessible — logged in
  const inputCount = await page.locator(SELECTORS.input).count();
  return inputCount > 0;
}

/**
 * Ensure we are on the correct ChatGPT conversation and it's ready.
 * Resilient — wraps all navigation in try/catch.
 */
async function ensureChatGPTReady(page) {
  const currentUrl = page.url();

  // If not on chatgpt.com at all, navigate there
  if (!currentUrl.includes('chatgpt.com')) {
    try {
      await page.goto(CHATGPT_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    } catch (e) {
      console.log(`   ⚠️  Navigation warning: ${e.message.split('\n')[0]}`);
    }
    await page.waitForTimeout(3000);
  }

  // If not on the right conversation, navigate to it
  if (!page.url().includes('6a3586ef-04b4-83ea-85e7-8345a70ae143')) {
    try {
      await page.goto(CHATGPT_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    } catch (e) {
      console.log(`   ⚠️  Navigation warning: ${e.message.split('\n')[0]}`);
    }
    await page.waitForTimeout(3000);
  }

  // Check if the chat input is accessible
  const inputReady = await page.locator(SELECTORS.input).count() > 0;

  if (!inputReady) {
    // Check for login modal
    const hasLoginModal = await page.locator('#modal-no-auth-login').count() > 0;
    if (hasLoginModal) {
      throw new Error('ChatGPT login required — cookies may have expired. Run: node setup_cookies.js');
    }
    // Wait a bit more for dynamic content
    await page.waitForTimeout(3000);
    const retryInput = await page.locator(SELECTORS.input).count() > 0;
    if (!retryInput) {
      throw new Error('ChatGPT input not found — page may not have loaded correctly');
    }
  }
}


/**
 * Type/paste text into the ChatGPT input box.
 */
async function fillInput(page, text) {
  await page.waitForSelector(SELECTORS.input, { timeout: 15000 });

  // Click to focus
  await page.click(SELECTORS.input);
  await page.waitForTimeout(400);

  // Clear any existing content
  await page.keyboard.press('Meta+a');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(300);

  // Use clipboard paste for speed (avoids slow char-by-char typing)
  await page.evaluate((txt) => navigator.clipboard.writeText(txt), text);
  await page.waitForTimeout(300);
  await page.keyboard.press('Meta+v');
  await page.waitForTimeout(600);

  // Verify — if clipboard paste didn't work, use execCommand fallback
  const content = await page.locator(SELECTORS.input).innerText().catch(() => '');
  if (!content || content.trim().length < 20) {
    await page.evaluate((txt) => {
      const el = document.querySelector('#prompt-textarea');
      if (el) {
        el.focus();
        // React-compatible input event
        const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'innerText');
        el.innerText = txt;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      }
    }, text);
    await page.waitForTimeout(500);
  }
}

/**
 * Send the message and wait for ChatGPT to finish streaming.
 */
async function sendAndWait(page) {
  // Make sure the input isn't empty before sending
  const content = await page.locator(SELECTORS.input).innerText().catch(() => '');
  if (!content || content.trim().length < 10) {
    throw new Error('Input is empty — paste may have failed');
  }

  // Click send button
  const sendBtn = page.locator(SELECTORS.sendBtn);
  await sendBtn.waitFor({ state: 'visible', timeout: 10000 });
  await sendBtn.click();
  await page.waitForTimeout(2000);

  // Wait for stop button to appear (streaming started)
  console.log('   ⏳ Waiting for ChatGPT response...');
  let streamingStarted = false;
  for (let i = 0; i < 15; i++) {
    if (await page.locator(SELECTORS.stopBtn).count() > 0) {
      streamingStarted = true;
      break;
    }
    await page.waitForTimeout(1000);
  }

  if (streamingStarted) {
    // Wait for streaming to finish (stop button disappears, send button reappears)
    await page.waitForSelector(SELECTORS.stopBtn, { state: 'hidden', timeout: 120000 });
  }

  // Extra buffer for final render
  await page.waitForTimeout(2500);
}

/**
 * Extract the last assistant message and parse JSON from it.
 */
async function extractJsonFromResponse(page) {
  // Get the last assistant message
  const messages = await page.locator('[data-message-author-role="assistant"]').all();
  if (messages.length === 0) {
    throw new Error('No assistant messages found on page');
  }

  const lastMessage = messages[messages.length - 1];
  const rawText = await lastMessage.innerText();

  if (!rawText || rawText.trim().length < 10) {
    throw new Error('Response message is empty');
  }

  // Strategy 1: Extract from ```json ... ``` code block
  const jsonBlockMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (jsonBlockMatch) {
    const jsonStr = jsonBlockMatch[1].trim();
    try {
      return JSON.parse(jsonStr);
    } catch { /* try next */ }
  }

  // Strategy 2: Find { ... } block
  const braceStart = rawText.indexOf('{');
  const braceEnd = rawText.lastIndexOf('}');
  if (braceStart !== -1 && braceEnd > braceStart) {
    try {
      return JSON.parse(rawText.substring(braceStart, braceEnd + 1));
    } catch { /* try next */ }
  }

  // Strategy 3: Return raw text (for debugging)
  console.log('   ⚠️  Could not parse JSON — storing raw response');
  return { raw_response: rawText.substring(0, 500), apply_decision: 'PARSE_ERROR' };
}

/**
 * Main: submit JD to ChatGPT conversation and return classification JSON.
 */
async function classifyJD(chatgptPage, jdText, retries = 2) {
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    try {
      await ensureChatGPTReady(chatgptPage);
      await fillInput(chatgptPage, jdText);
      await sendAndWait(chatgptPage);
      const result = await extractJsonFromResponse(chatgptPage);
      return result;
    } catch (err) {
      console.log(`   ⚠️  Attempt ${attempt} failed: ${err.message}`);
      if (attempt <= retries) {
        console.log(`   🔄 Retrying in 5s...`);
        await chatgptPage.waitForTimeout(5000);
        await chatgptPage.goto(CHATGPT_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await chatgptPage.waitForTimeout(3000);
      } else {
        throw new Error(`ChatGPT classification failed after ${retries + 1} attempts: ${err.message}`);
      }
    }
  }
}

module.exports = { classifyJD, ensureChatGPTReady, CHATGPT_URL };
