#!/usr/bin/env node
/**
 * Verifies that the homepage featured slider renders a <picture> element with
 * srcset for the newest posts, and that the visible image actually loads.
 *
 * Usage: node scripts/featured-image-probe.js [url] [slug...]
 */

const { chromium } = require('playwright');

const URL = process.argv[2] || 'http://localhost:8100/';
const SLUGS = process.argv.slice(3);

(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const failed = [];
  page.on('response', (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
  });

  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('.hm-slider img, .hm-slider picture', { timeout: 30000 });
  await page.waitForTimeout(2000);

  const slides = await page.evaluate(() => {
    const out = [];
    const slider = document.querySelector('.hm-slider');
    if (slider) {
      const pic = slider.querySelector('picture');
      const img = slider.querySelector('img');
      const source = slider.querySelector('source');
      out.push({
        area: 'slider',
        hasPicture: !!pic,
        srcset: source ? source.getAttribute('srcset') : null,
        imgSrc: img ? img.getAttribute('src') : null,
        naturalWidth: img ? img.naturalWidth : 0,
        renderedW: img ? Math.round(img.getBoundingClientRect().width) : 0,
        renderedH: img ? Math.round(img.getBoundingClientRect().height) : 0,
        complete: img ? img.complete : false,
      });
    }
    document.querySelectorAll('.hm-highlighted-post').forEach((el, i) => {
      const img = el.querySelector('img');
      const source = el.querySelector('source');
      out.push({
        area: `highlight-${i + 1}`,
        hasPicture: !!el.querySelector('picture'),
        srcset: source ? source.getAttribute('srcset') : null,
        imgSrc: img ? img.getAttribute('src') : null,
        naturalWidth: img ? img.naturalWidth : 0,
        renderedW: img ? Math.round(img.getBoundingClientRect().width) : 0,
        renderedH: img ? Math.round(img.getBoundingClientRect().height) : 0,
        complete: img ? img.complete : false,
      });
    });
    return out;
  });

  const dots = await page.$$eval('.hm-slider-dot', (els) => els.length).catch(() => 0);

  console.log(`URL: ${URL}`);
  console.log(`slider dots (article count): ${dots}`);
  for (const s of slides) {
    const srcsetCount = s.srcset ? s.srcset.split(',').length : 0;
    console.log(
      `${s.area}: picture=${s.hasPicture} srcsetEntries=${srcsetCount} naturalWidth=${s.naturalWidth} rendered=${s.renderedW}x${s.renderedH} complete=${s.complete}`
    );
    console.log(`  img=${s.imgSrc}`);
  }
  console.log(`failed requests: ${failed.length}`);
  failed.slice(0, 10).forEach((f) => console.log(`  ${f}`));

  // Walk the slider and report the title/permalink of each slide.
  const slideTitles = await page.evaluate(() => {
    const links = Array.from(document.querySelectorAll('.hm-slider .hm-fp-link-overlay'));
    return links.map((a) => a.getAttribute('href'));
  });
  console.log(`slider links: ${JSON.stringify(slideTitles)}`);

  await page.screenshot({ path: '/tmp/homepage-probe.png', fullPage: false });
  console.log('screenshot: /tmp/homepage-probe.png');

  await browser.close();
})().catch((err) => {
  console.error('probe failed:', err.message);
  process.exit(1);
});
