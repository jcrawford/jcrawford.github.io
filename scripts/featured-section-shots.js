#!/usr/bin/env node
/**
 * Captures a screenshot of the homepage featured section, one per slider slide,
 * so what the browser actually paints can be inspected directly.
 *
 * Usage: node scripts/featured-section-shots.js [url] [outdir]
 */

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const URL = process.argv[2] || 'http://localhost:8100/';
const OUT = process.argv[3] || '/tmp/featured-shots';

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('.hm-slider img', { timeout: 30000 });
  await page.waitForTimeout(1500);

  const section = page.locator('.hm-fp1').first();
  await section.screenshot({ path: path.join(OUT, 'featured-section.png') });
  console.log(`saved ${OUT}/featured-section.png`);

  const dots = await page.$$('.hm-slider-dot');
  const slider = page.locator('.hm-slider').first();

  for (let i = 0; i < dots.length; i++) {
    await dots[i].click();
    await page.waitForTimeout(900);
    const href = await page.evaluate(() => {
      const a = document.querySelector('.hm-slider .hm-fp-link-overlay');
      return a ? a.getAttribute('href') : null;
    });
    const file = path.join(OUT, `slide-${i + 1}.png`);
    await slider.screenshot({ path: file });
    console.log(`slide ${i + 1}: ${href} -> ${file}`);
  }

  const grid = page.locator('.hm-article-grid').first();
  if (await grid.count()) {
    await grid.screenshot({ path: path.join(OUT, 'article-grid.png') });
    console.log(`saved ${OUT}/article-grid.png`);
  }

  await browser.close();
})().catch((err) => {
  console.error('shots failed:', err.message);
  process.exit(1);
});
