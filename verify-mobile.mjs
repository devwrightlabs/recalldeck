import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const PORT = 4197;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await wait(250);
  }
  throw new Error('Preview server did not start in time');
}

async function checkTapTargets(page) {
  return page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('button, a, input[type="submit"]'));
    const bad = [];
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.height < 43.5 || rect.width < 43.5) {
        bad.push({
          tag: el.tagName,
          text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    }
    return bad;
  });
}

async function checkOverflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
  }));
}


async function visibleGlyphCounts(page) {
  return page.evaluate(() => {
    const text = document.body.innerText || '';
    return {
      piGlyphs: (text.match(/\u03c0/g) || []).length,
      dollarPrices: (text.match(/\$\s*\d/g) || []).length,
    };
  });
}

async function runViewport(browser, width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  // Mock /api/pegpay/quotes so live quote path is verified cleanly on vite preview
  await page.route('**/api/pegpay/quotes', async (route) => {
    const now = Date.now();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        fetchedAt: now,
        quotes: [
          { sku: 'exam_pack', piSubtotal: '35.40', piNetworkFee: '0.01', piTotal: '35.41', rateSource: 'pegpay', expiresAt: now + 180000 },
          { sku: 'term_pass', piSubtotal: '70.98', piNetworkFee: '0.01', piTotal: '70.99', rateSource: 'pegpay', expiresAt: now + 180000 },
          { sku: 'mastery_badge', piSubtotal: '8.72', piNetworkFee: '0.01', piTotal: '8.73', rateSource: 'pegpay', expiresAt: now + 180000 },
          { sku: 'squad_pass', piSubtotal: '17.61', piNetworkFee: '0.01', piTotal: '17.62', rateSource: 'pegpay', expiresAt: now + 180000 },
          { sku: 'creator_tip', piSubtotal: '8.72', piNetworkFee: '0.01', piTotal: '8.73', rateSource: 'pegpay', expiresAt: now + 180000 },
        ],
      }),
    });
  });

  // 1. Landing page "/"
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  const landingOverflow = await checkOverflow(page);
  const landingTapViolations = await checkTapTargets(page);
  const landingGlyphs = await visibleGlyphCounts(page);
  const signInButtons = await page.locator('button:has-text("Sign in with Pi")').count();
  const passwordInputs = await page.locator('input[type="password"], input[type="email"]').count();

  // 2. Sign in with Pi -> Dashboard
  await page.getByTestId('sign-in-with-pi-btn').click();
  await page.getByTestId('quick-study-btn').waitFor({ state: 'visible', timeout: 5000 });
  const dashOverflow = await checkOverflow(page);
  const dashTapViolations = await checkTapTargets(page);
  const dashGlyphs = await visibleGlyphCounts(page);

  // 3. Interactive FSRS deck review flow
  await page.getByTestId('quick-study-btn').click();
  await page.getByTestId('reveal-answer-btn').waitFor({ state: 'visible', timeout: 5000 });
  await page.getByTestId('reveal-answer-btn').click();
  await page.getByTestId('rating-buttons').waitFor({ state: 'visible', timeout: 5000 });
  await page.getByTestId('rate-good').click();
  const studyOverflow = await checkOverflow(page);
  const studyTapViolations = await checkTapTargets(page);
  const studyGlyphs = await visibleGlyphCounts(page);
  const reviewedText = await page.locator('text=1 reviewed this sprint').count();

  // Exit study -> Notes-to-Deck flow
  await page.locator('button:has-text("Decks")').click();
  await page.getByTestId('tab-create').click();
  await page.locator('button:has-text("Paste sample notes")').click();
  const detectedVisible = await page.locator('text=Detected 6 flashcards').count();
  await page.getByTestId('build-deck-btn').click();
  await page.getByTestId('reveal-answer-btn').waitFor({ state: 'visible', timeout: 5000 });

  // Exit study -> Pi Utility tab & PegPay modal
  await page.locator('button:has-text("Decks")').click();
  await page.getByTestId('tab-pi').click();
  await page.getByTestId('pi-price-exam_pack').waitFor({ state: 'visible', timeout: 5000 });
  const piPriceText = await page.getByTestId('pi-price-exam_pack').textContent();
  const piTabOverflow = await checkOverflow(page);
  const dollarMatches = await page.evaluate(() => (document.body.innerText.match(/\$\d+\.\d{2}/g) || []).length);

  const piTabGlyphs = await visibleGlyphCounts(page);
  const piTabText = await page.evaluate(() => document.body.innerText);
  const utilityCopy = {
    studySquadOrSponsor: /Study-Squad Pass/.test(piTabText) && /Sponsor-a-Study-Table/.test(piTabText),
    examPack: /Exam Pack/.test(piTabText),
    termPass: /Term Pass/.test(piTabText),
    masteryCertificates: /Pi-Verified Mastery Certificates/.test(piTabText),
    nonCustodialDirectPiCheckout: /non-custodial direct Pi checkout/i.test(piTabText),
    escrow: /escrow/i.test(piTabText),
    yieldOrResale: /\byield\b|\bresale\b|\bresell\b/i.test(piTabText),
    storedValue: /stored value/i.test(piTabText),
  };

  await page.getByTestId('pi-price-exam_pack').locator('xpath=ancestor::div[contains(@class,"rounded-3xl")][1]').getByRole('button').click();
  await page.getByRole('dialog').waitFor({ state: 'visible', timeout: 5000 });
  const modalOverflow = await checkOverflow(page);
  const modalTapViolations = await checkTapTargets(page);
  const modalGlyphs = await visibleGlyphCounts(page);
  const modalText = await page.evaluate(() => document.body.innerText);
  const modalNonCustodial = /Non-Custodial Pi Checkout/.test(modalText);
  const modalPayLabel = (await page.locator('[role="dialog"] button').allTextContents()).map((s) => s.trim()).filter(Boolean);

  // 4. Support page "/support"
  await page.goto(`${BASE_URL}/support`, { waitUntil: 'networkidle' });
  const supportOverflow = await checkOverflow(page);
  const supportTapViolations = await checkTapTargets(page);
  const supportGlyphs = await visibleGlyphCounts(page);

  await context.close();

  return {
    viewport: `${width}x${height}`,
    consoleErrors,
    pageErrors,
    landing: {
      overflowPx: landingOverflow.overflowPx,
      signInWithPiButtonCount: signInButtons,
      emailOrPasswordInputCount: passwordInputs,
      tapViolations: landingTapViolations,
      piGlyphCount: landingGlyphs.piGlyphs,
      dollarPriceCount: landingGlyphs.dollarPrices,
    },
    dashboard: {
      overflowPx: dashOverflow.overflowPx,
      tapViolations: dashTapViolations,
      piGlyphCount: dashGlyphs.piGlyphs,
      dollarPriceCount: dashGlyphs.dollarPrices,
    },
    studyFlow: {
      overflowPx: studyOverflow.overflowPx,
      reviewedIncremented: reviewedText > 0,
      notesToDeckDetected6: detectedVisible > 0,
      tapViolations: studyTapViolations,
      piGlyphCount: studyGlyphs.piGlyphs,
      dollarPriceCount: studyGlyphs.dollarPrices,
    },
    piUtility: {
      overflowPx: piTabOverflow.overflowPx,
      examPackPiPrice: piPriceText?.trim(),
      dollarPriceMatches: dollarMatches,
      piGlyphCount: piTabGlyphs.piGlyphs,
      dollarPriceCount: piTabGlyphs.dollarPrices,
      utilityCopy,
    },
    checkoutModal: {
      overflowPx: modalOverflow.overflowPx,
      tapViolations: modalTapViolations,
      piGlyphCount: modalGlyphs.piGlyphs,
      dollarPriceCount: modalGlyphs.dollarPrices,
      nonCustodialPiCheckout: modalNonCustodial,
      buttons: modalPayLabel,
    },
    support: {
      overflowPx: supportOverflow.overflowPx,
      tapViolations: supportTapViolations,
      piGlyphCount: supportGlyphs.piGlyphs,
      dollarPriceCount: supportGlyphs.dollarPrices,
    },
  };
}

const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

try {
  await waitForServer(BASE_URL);
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const r390 = await runViewport(browser, 390, 844);
    const r375 = await runViewport(browser, 375, 812);
    const report = { verifiedAt: new Date().toISOString(), results: [r390, r375] };
    mkdirSync('qa-proof', { recursive: true });
    writeFileSync('qa-proof/verification-proof.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
} finally {
  server.kill('SIGTERM');
}
