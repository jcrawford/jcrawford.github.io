#!/usr/bin/env node
/**
 * Walks every slide in the homepage featured slider and reports the permalink,
 * image src, and whether the image actually decoded.
 *
 * Usage: node scripts/featured-slider-walk.js [url]
 */

const { chromium } = require('playwright');

const URL = process.argv[2] || 'http://localhost:8100/';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('.hm-slider img', { timeout: 30000 });
  await page.waitForTimeout(1500);

  const dots = await page.$$('.hm-slider-dot');
  console.log(`${URL} — ${dots.length} slides`);

  for (let i = 0; i < dots.length; i++) {
    await dots[i].click();
    await page.waitForTimeout(900);
    const info = await page.evaluate(() => {
      const slider = document.querySelector('.hm-slider');
      const img = slider.querySelector('img');
      const source = slider.querySelector('source');
      const link = slider.querySelector('.hm-fp-link-overlay');
      return {
        href: link ? link.getAttribute('href') : null,
        src: img ? img.getAttribute('src') : null,
        srcset: source ? source.getAttribute('srcset') : null,
        naturalWidth: img ? img.naturalWidth : 0,
        rendered: img
          ? `${Math.round(img.getBoundingClientRect().width)}x${Math.round(
              img.getBoundingClientRect().height
            )}`
          : null,
        complete: img ? img.complete : false,
      };
    });
    const entries = info.srcset ? info.srcset.split(',').length : 0;
    console.log(
      `  slide ${i + 1}: ${info.href} | naturalWidth=${info.naturalWidth} rendered=${info.rendered} complete=${info.complete} srcsetEntries=${entries}`
    );
    console.log(`            ${info.src}`);
  }

  await browser.close();
})().catch((err) => {
  console.error('walk failed:', err.message);
  process.exit(1);
});
