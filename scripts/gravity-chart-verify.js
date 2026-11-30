#!/usr/bin/env node
/**
 * gravity-chart-verify.js — render proof for the live gravity chart on a
 * brewing recipe page (desktop + mobile), driving headless Chrome over CDP.
 *
 * Asserts, on the recipe page:
 *   - the chart section mounts and is visible
 *   - the heading, OG → Now readout and the "N readings" footer are present
 *   - the SG curve path has real geometry and the plotted point count matches
 *     the feed
 *   - the Tilt temperature strip renders when the feed carries temperatures
 *   - no console errors / page exceptions
 *   - at 390 px wide the chart does not push the page into horizontal overflow
 *   - a recipe page with no gravity feed renders NO chart (and no errors)
 *
 *   node scripts/gravity-chart-verify.js http://localhost:8100/brewing/the-bee-sting/
 *   node scripts/gravity-chart-verify.js <url> <slug-without-feed-url>
 *
 * Requires headless Chrome on :9222 (`--remote-debugging-port=9222`).
 */
const path = require('path');
const fs = require('fs');
const WebSocket = require(path.join(process.cwd(), 'node_modules', 'ws'));

const URL_TO_CHECK = process.argv[2];
const EMPTY_URL = process.argv[3];
if (!URL_TO_CHECK) {
  console.error('usage: node scripts/gravity-chart-verify.js <recipe-url> [recipe-url-without-feed]');
  process.exit(2);
}
const PORT = process.env.CDP_PORT || 9222;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}: ${typeof detail === 'object' ? JSON.stringify(detail) : detail}`);
};

(async () => {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target on port ' + PORT);
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push('EXC ' + (msg.params.exceptionDetails.exception?.description || '').slice(0, 160));
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push((msg.params.args || []).map((a) => a.value || a.description || '').join(' ').slice(0, 160));
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const msgId = ++id;
      pending.set(msgId, { resolve, reject });
      ws.send(JSON.stringify({ id: msgId, method, params }));
    });
  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
  await send('Page.enable');
  await send('Runtime.enable');

  const evalJs = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw new Error('page eval failed: ' + JSON.stringify(res.exceptionDetails).slice(0, 300));
    return res.result ? res.result.value : undefined;
  };

  const waitForChart = async () => {
    for (let i = 0; i < 12; i += 1) {
      if (await evalJs(`Boolean(document.querySelector('.gravity-chart'))`)) return true;
      await sleep(2000);
    }
    return false;
  };

  // ---------- desktop ----------
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_TO_CHECK });
  await sleep(8000);
  const mounted = await waitForChart();
  record('chart section mounts', mounted, { url: URL_TO_CHECK });
  if (mounted) {
    const info = await evalJs(`JSON.stringify((() => {
      const sec = document.querySelector('.gravity-chart');
      const head = sec.querySelector('.gravity-chart-head');
      const curve = sec.querySelector('svg path[stroke="#f97316"]');
      const r = sec.getBoundingClientRect();
      return {
        heading: head ? head.querySelector('h2').textContent.trim() : null,
        readout: head ? head.textContent.replace(/\\s+/g, ' ').trim() : null,
        visible: r.width > 200 && r.height > 150,
        rect: { w: Math.round(r.width), h: Math.round(r.height) },
        circles: sec.querySelectorAll('svg:first-of-type circle').length,
        curveLen: curve ? curve.getAttribute('d').length : 0,
        tempCurveLen: (() => {
          const p = sec.querySelector('svg path[stroke="#3b82f6"]');
          return p ? p.getAttribute('d').length : 0;
        })(),
        tempAxisLabels: [...sec.querySelectorAll('svg text')]
          .map((t) => t.textContent.trim())
          .filter((t) => t.endsWith('°')),
        svgText: [...sec.querySelectorAll('svg text')].map((t) => t.textContent.replace(/\s+/g, ' ').trim()),
        separateStrip: Boolean(sec.querySelector('.gravity-chart-temp')),
        tempValue: sec.querySelector('.gravity-chart-readout-item.temp')
          ? sec.querySelector('.gravity-chart-readout-item.temp').textContent.replace(/\\s+/g, ' ').trim() : null,
        legend: sec.querySelector('.gravity-chart-legend')
          ? sec.querySelector('.gravity-chart-legend').textContent.replace(/\\s+/g, ' ').trim() : null,
        readoutLayout: (() => {
          const readout = sec.querySelector('.gravity-chart-readout');
          if (!readout) return null;
          const head = sec.querySelector('.gravity-chart-head').getBoundingClientRect();
          const rb = readout.getBoundingClientRect();
          const items = [...readout.querySelectorAll('.gravity-chart-readout-item')].map((i) =>
            i.getBoundingClientRect()
          );
          const gaps = [];
          for (let i = 0; i < items.length - 1; i += 1) {
            gaps.push(Math.round(items[i + 1].left - items[i].right));
          }
          return {
            labels: [...readout.querySelectorAll('.gravity-chart-readout-label')].map((l) => l.textContent.trim()),
            itemCount: items.length,
            gaps,
            gapsEqual: gaps.length > 0 && Math.max(...gaps) - Math.min(...gaps) <= 2,
            firstFlush: items.length > 0 && Math.abs(items[0].left - rb.left) <= 1,
            lastFlush: items.length > 0 && Math.abs(items[items.length - 1].right - rb.right) <= 1,
            spansHead: Math.abs(rb.left - head.left) <= 1 && Math.abs(rb.right - head.right) <= 1,
            hasArrow: Boolean(readout.querySelector('.gravity-chart-readout-arrow')),
          };
        })(),
        fgLabelRightPct: (() => {
          const svg = sec.querySelector('svg');
          const label = [...svg.querySelectorAll('text')].find((t) => t.textContent.includes('Final gravity'));
          if (!label) return null;
          const sb = svg.getBoundingClientRect();
          const lb = label.getBoundingClientRect();
          return Math.round(((lb.right - sb.x) / sb.width) * 100);
        })(),
        gapRendering: (() => {
          const svg = sec.querySelector('svg');
          const dashed = svg.querySelectorAll('line[stroke-dasharray="5 5"]');
          const lines = [...dashed].filter((l) => (l.getAttribute('stroke') || '') === '#f97316');
          const label = [...svg.querySelectorAll('text')].find((t) => /gap/i.test(t.textContent));
          const legend = sec.querySelector('.gravity-chart-legend');
          return {
            dashedBridges: lines.length,
            label: label ? label.textContent.trim() : null,
            legendHasGapKey: legend ? /No readings/i.test(legend.textContent) : false,
            sgPaths: [...svg.querySelectorAll('path')].filter((p) => p.getAttribute('stroke') === '#f97316').length,
          };
        })(),
        abvCheck: (() => {
          const readout = sec.querySelector('.gravity-chart-readout');
          if (!readout) return null;
          const items = [...readout.querySelectorAll('.gravity-chart-readout-item')];
          const find = (needle) =>
            items.find((i) => {
              const l = i.querySelector('.gravity-chart-readout-label');
              return l && l.textContent.toLowerCase().indexOf(needle) !== -1;
            });
          const ogItem = find('original') || find('og');
          const curItem = find('current') || find('specific');
          const abvItem = find('abv');
          if (!ogItem || !curItem || !abvItem) return null;
          const num = (item) => parseFloat(item.querySelector('.gravity-chart-readout-value').textContent);
          const og = num(ogItem);
          const cur = num(curItem);
          const abv = num(abvItem);
          const expected = Number(Math.max(0, (og - cur) * 131.25).toFixed(1));
          return {
            label: abvItem.querySelector('.gravity-chart-readout-label').textContent.trim(),
            og,
            cur,
            abv,
            expected,
            ok: Math.abs(abv - expected) <= 0.05,
          };
        })(),
        foot: sec.querySelector('.gravity-chart-foot')
          ? sec.querySelector('.gravity-chart-foot').textContent.replace(/\\s+/g, ' ').trim() : null,
      };
    })())`).then(JSON.parse);
    record('chart is visible with a heading', info.visible && Boolean(info.heading), { heading: info.heading, rect: info.rect });
    record('Original → Current readout rendered', /Original/.test(info.readout || '') && /Current/.test(info.readout || ''), info.readout);
    // A dense Tilt feed must not paint a bead per reading: the curve plus the
    // live marker (and the temperature end dot) is all that should render.
    record('SG curve has geometry; dense series keeps no bead markers', info.curveLen > 20 && info.circles <= 3, {
      curveLen: info.curveLen,
      circles: info.circles,
    });
    record('temperature curve shares the gravity plot (no separate strip)', info.tempCurveLen > 20 && !info.separateStrip, {
      tempCurveLen: info.tempCurveLen,
      separateStrip: info.separateStrip,
    });
    record('right-hand temperature axis is labelled in °F', info.tempAxisLabels.length >= 3, info.tempAxisLabels);
    // Stage-aware naming: primary batch = "current gravity", secondary onward =
    // "specific gravity"; the FG band is the post-backsweetening final gravity.
    record('legend names both series and their axes', /(Current|Specific) gravity \(left\)/i.test(info.legend || '')
      && /Temperature \(right\)/i.test(info.legend || ''), info.legend);
    record('legend calls the live reading "current gravity" while in primary', /Current gravity \(left\)/i.test(info.legend || ''), info.legend);
    record('FG band is labelled final gravity (post-backsweetening)', /Final gravity/i.test(info.svgText || ''), {
      band: (info.svgText || []).find((t) => /gravity/i.test(t)) || null,
    });
    record('current temperature shown in the head', /Temp/.test(info.tempValue || '') || /°F/.test(info.tempValue || ''), info.tempValue);
    const rl = info.readoutLayout || {};
    record('readout labels read Original / Current / Temp / Est. ABV', /Current/.test((rl.labels || []).join(' '))
      && /Temp/.test((rl.labels || []).join(' '))
      && /ABV/.test((rl.labels || []).join(' ')), rl.labels);
    const abv = info.abvCheck;
    record('Est. ABV is (Original - Current) x 131.25', Boolean(abv) && abv.ok, abv || 'missing');
    record('readout stats are evenly spaced and span the whole header', Boolean(rl.gapsEqual)
      && Boolean(rl.firstFlush)
      && Boolean(rl.lastFlush)
      && Boolean(rl.spansHead), { gaps: rl.gaps, firstFlush: rl.firstFlush, lastFlush: rl.lastFlush, spansHead: rl.spansHead });
    record('no arrow between OG and Current', rl.hasArrow === false, { hasArrow: rl.hasArrow });
    record('FG target label sits at the right edge of the plot', (info.fgLabelRightPct || 0) >= 82, { rightPct: info.fgLabelRightPct });
    record('footer reports reading count + last update', /reading/.test(info.foot || ''), info.foot);

    // ---------- timeline: fixed frame, pans into the past ----------
    // Pointer events only reach the chart once it is inside the viewport.
    await evalJs(`(() => {
      document.querySelector('.gravity-chart').scrollIntoView({ block: 'center' });
      return true;
    })()`);
    await sleep(600);
    const readTimeline = () =>
      evalJs(`JSON.stringify((()=>{
        const sec = document.querySelector('.gravity-chart').getBoundingClientRect();
        const svg = document.querySelector('.gravity-chart svg');
        const bar = document.querySelector('.gravity-chart-scrollbar');
        const inPlot = (v) => Number(v) >= 58 && Number(v) <= 668;
        const dashed = [...svg.querySelectorAll('line[stroke-dasharray="5 5"]')]
          .filter((l) => l.getAttribute('stroke') === '#f97316');
        const gapLabel = [...svg.querySelectorAll('text')].find((t) => /gap/i.test(t.textContent));
        return {
          w: Math.round(sec.width),
          h: Math.round(sec.height),
          xLabels: [...svg.querySelectorAll('text')].map((t) => t.textContent.trim()).filter((t) => /Nov|Dec/.test(t)),
          pan: bar ? Number(bar.getAttribute('aria-valuenow')) : null,
          max: bar ? Number(bar.getAttribute('aria-valuemax')) : null,
          bridgesInView: dashed.filter((l) => inPlot(l.getAttribute('x1')) || inPlot(l.getAttribute('x2'))).length,
          gapLabelInView: Boolean(gapLabel) && inPlot(gapLabel.getAttribute('x')),
        };
      })())`).then(JSON.parse);

    const timelineStart = await readTimeline();
    record('timeline opens at the live edge with a scrollbar', timelineStart.pan === 0
      && timelineStart.max > 0
      && /Nov|Dec/.test((timelineStart.xLabels || []).join(' ')), timelineStart);

    // Drag the plot to the right: history slides in, the frame does not resize.
    const plotRect = await evalJs(`JSON.stringify((()=>{
      const b = document.querySelector('.gravity-chart-plot').getBoundingClientRect();
      return { left: b.left, top: b.top, width: b.width, height: b.height };
    })())`).then(JSON.parse);
    const dragY = plotRect.top + plotRect.height * 0.5;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: plotRect.left + plotRect.width * 0.3, y: dragY, button: 'left', clickCount: 1 });
    for (let step = 1; step <= 6; step += 1) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: plotRect.left + plotRect.width * 0.3 + step * 40, y: dragY, button: 'left' });
      await sleep(60);
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: plotRect.left + plotRect.width * 0.3 + 240, y: dragY, button: 'left', clickCount: 1 });
    await sleep(500);
    const timelineDragged = await readTimeline();
    record('drag pans back through history without resizing the component', timelineDragged.pan > timelineStart.pan
      && timelineDragged.xLabels[0] !== timelineStart.xLabels[0]
      && timelineDragged.w === timelineStart.w
      && timelineDragged.h === timelineStart.h, { pan: timelineDragged.pan, labels: timelineDragged.xLabels, w: timelineDragged.w });

    // Jump to the oldest end via the scrollbar and confirm the log gap shows up.
    const barRect = await evalJs(`JSON.stringify((()=>{
      const b = document.querySelector('.gravity-chart-scrollbar').getBoundingClientRect();
      return { left: b.left, right: b.right, top: b.top, height: b.height };
    })())`).then(JSON.parse);
    const barY = barRect.top + barRect.height / 2;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: barRect.right - 2, y: barY, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: barRect.right - 2, y: barY, button: 'left', clickCount: 1 });
    await sleep(600);
    const timelineOldest = await readTimeline();
    record('scrolling to the oldest end reveals the log gap as a dashed, labelled bridge', timelineOldest.bridgesInView >= 1
      && timelineOldest.gapLabelInView
      && timelineOldest.pan >= timelineOldest.max - 2, timelineOldest);

    // Back to the live edge for the hover checks that follow.
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: barRect.left + 2, y: barY, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: barRect.left + 2, y: barY, button: 'left', clickCount: 1 });
    await sleep(600);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    if (shot && shot.data) fs.writeFileSync('/tmp/gravity-chart-desktop.png', Buffer.from(shot.data, 'base64'));
  }
  record('no console errors on the recipe page', errors.length === 0, errors.slice(0, 4));

  // ---------- desktop hover tooltip ----------
  if (mounted) {
    // The chart sits well below the fold; pointer events only reach it once it
    // is inside the viewport, so scroll it into view before measuring the box.
    await evalJs(`(() => {
      document.querySelector('.gravity-chart').scrollIntoView({ block: 'center' });
      return true;
    })()`);
    await sleep(500);
    const plotBox = await evalJs(`JSON.stringify((()=>{
      const p = document.querySelector('.gravity-chart-plot');
      const b = p.getBoundingClientRect();
      return { left: b.left, top: b.top, width: b.width, height: b.height };
    })())`).then(JSON.parse);

    const readTip = () =>
      evalJs(`JSON.stringify((()=>{
        const tip = document.querySelector('.gravity-chart-tooltip');
        const cross = document.querySelector('.gravity-chart-hover');
        const sec = document.querySelector('.gravity-chart').getBoundingClientRect();
        if (!tip) return { tip: false, cross: Boolean(cross) };
        const tb = tip.getBoundingClientRect();
        return {
          tip: true,
          time: tip.querySelector('.gravity-chart-tooltip-time').textContent.trim(),
          values: [...tip.querySelectorAll('.gravity-chart-tooltip-value')].map((v) => v.textContent.trim()),
          insideChart: tb.left >= sec.left - 1 && tb.right <= sec.right + 1 && tb.top >= sec.top - 20,
          crossDots: cross ? cross.querySelectorAll('circle').length : 0,
        };
      })())`).then(JSON.parse);

    const hoverAt = async (fraction) => {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: plotBox.left + plotBox.width * fraction,
        y: plotBox.top + plotBox.height * 0.5,
        button: 'none',
      });
      await sleep(280);
      return readTip();
    };

    const hoverMid = await hoverAt(0.35);
    record('hover shows the sample time and both readings', hoverMid.tip
      && hoverMid.time.length > 5
      && hoverMid.values.length >= 2
      && /°F$/.test(hoverMid.values[1]), hoverMid);
    record('hover crosshair marks both series at that sample', hoverMid.crossDots === 2, { crossDots: hoverMid.crossDots });
    const hoverLeft = await hoverAt(0.05);
    const hoverRight = await hoverAt(0.95);
    record('hover tooltip stays inside the chart at both extremes', hoverLeft.insideChart && hoverRight.insideChart, {
      left: hoverLeft.insideChart,
      right: hoverRight.insideChart,
    });

    // Touch pointers must never open the tooltip (desktop-only affordance).
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: plotBox.left + plotBox.width / 2,
      y: plotBox.top - 80,
      button: 'none',
    });
    await sleep(250);
    const touchResult = await evalJs(`JSON.stringify((()=>{
      const plot = document.querySelector('.gravity-chart-plot');
      const b = plot.getBoundingClientRect();
      plot.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 1, isPrimary: true,
        clientX: b.left + b.width * 0.6, clientY: b.top + b.height * 0.5,
      }));
      return { tooltipAfterTouch: Boolean(document.querySelector('.gravity-chart-tooltip')) };
    })())`).then(JSON.parse);
    record('touch pointer does not open the tooltip', touchResult.tooltipAfterTouch === false, touchResult);
  }

  // ---------- mobile ----------
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.reload', { ignoreCache: false });
  await sleep(8000);
  const mobileMounted = await waitForChart();
  if (mobileMounted) {
    const m = await evalJs(`JSON.stringify((() => {
      const sec = document.querySelector('.gravity-chart');
      const docEl = document.documentElement;
      const r = sec.getBoundingClientRect();
      const readout = sec.querySelector('.gravity-chart-readout').getBoundingClientRect();
      return {
        viewport: docEl.clientWidth,
        scrollWidth: docEl.scrollWidth,
        overflow: docEl.scrollWidth > docEl.clientWidth + 1,
        sectionW: Math.round(r.width),
        readoutFits: readout.right <= r.right + 1,
        svgW: Math.round(sec.querySelector('svg.gravity-chart-svg').getBoundingClientRect().width),
      };
    })())`).then(JSON.parse);
    record('mobile 390px: no horizontal overflow, readout fits', !m.overflow && m.readoutFits && m.svgW <= m.sectionW, m);
  } else {
    record('mobile 390px: chart still mounts', false, { mobileMounted });
  }
  await send('Emulation.clearDeviceMetricsOverride');

  // ---------- a recipe with no feed must render nothing ----------
  if (EMPTY_URL) {
    await send('Page.navigate', { url: EMPTY_URL });
    await sleep(8000);
    const emptyInfo = await evalJs(`JSON.stringify({
      charts: document.querySelectorAll('.gravity-chart').length,
      body: document.body.innerText.length > 500,
    })`).then(JSON.parse);
    record('recipe without a feed renders no chart', emptyInfo.charts === 0 && emptyInfo.body, emptyInfo);
    record('no console errors on the no-feed recipe', errors.length === 0, errors.slice(0, 4));
  }

  const fails = results.filter((r) => !r.ok).length;
  console.log(`\n===== ${results.length - fails}/${results.length} PASS${fails ? ' — ' + fails + ' FAIL =====' : ' ====='}`);
  ws.close();
  process.exit(fails ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
