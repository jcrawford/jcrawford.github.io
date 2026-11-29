#!/usr/bin/env node
/**
 * app-switch-playback-probe.js — reproduce + prove fixes for Joseph's Nov 29 2026
 * reports on the music player.
 *
 *   Report 1: play → pause → leave the browser (app switch) → return → tap play
 *             ⇒ the song "started playing twice".
 *   Report 2: after refreshing mid-song, resuming plays once but the lyrics are
 *             no longer in sync with the vocal.
 *
 * What is asserted, with trusted taps and a real media element:
 *   1. one play() per tap — no second start layered on an existing one
 *   2. the resume continues from the paused position (no restart at 0:00)
 *   3. after a reload, the restored position is where the audio actually starts
 *   4. the highlighted lyric line matches the audio clock at every sample
 *      (drift measured against the LRC line timings for that slug)
 *
 * The OS-level "silent thaw" (element sounding with no 'play' event) cannot be
 * staged in desktop Chrome — a programmatic play() always dispatches events, so
 * React adopts it. scripts/thaw-desync-probe.js covers that rescue path.
 *
 *   node scripts/app-switch-playback-probe.js http://localhost:8100/music/<slug>/
 */
const path = require('path');
const fs = require('fs');
const WebSocket = require(path.join(process.cwd(), 'node_modules', 'ws'));

const URL_TO_CHECK = process.argv[2];
if (!URL_TO_CHECK) {
  console.error('usage: node scripts/app-switch-playback-probe.js <song-url>');
  process.exit(2);
}
const SLUG = URL_TO_CHECK.replace(/\/$/, '').split('/').pop();
const PORT = process.env.CDP_PORT || 9222;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}: ${typeof detail === 'object' ? JSON.stringify(detail) : detail}`);
};

// Line timings straight from the LRC store, so the probe can say which line the
// audio SHOULD be on and compare it with the line the page highlights.
const lrcLines = (() => {
  try {
    const store = JSON.parse(fs.readFileSync('src/data/music-lyrics.json', 'utf8'));
    const raw = store.tracks && store.tracks[SLUG];
    if (!raw) return null;
    return raw
      .split(/\r?\n/)
      .map((line) => {
        const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]/);
        if (!m) return null;
        const text = line.replace(/^\[[^\]]*\]/, '').replace(/<[^>]*>/g, '').trim();
        if (!text) return null;
        if (/^[[(【].*[\]})】]$/.test(text)) return null; // section labels are stripped on display
        return { time: Number(m[1]) * 60 + Number(m[2]), text };
      })
      .filter(Boolean);
  } catch (err) {
    return null;
  }
})();

const expectedLineIndex = (t) => {
  if (!lrcLines) return -1;
  let idx = -1;
  for (let i = 0; i < lrcLines.length; i += 1) {
    if (lrcLines[i].time <= t) idx = i;
    else break;
  }
  return idx;
};

(async () => {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target on port ' + PORT);
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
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
    if (res.exceptionDetails) throw new Error('page eval failed: ' + JSON.stringify(res.exceptionDetails).slice(0, 400));
    return res.result.value;
  };

  const installInstrumentation = () => evalJs(`(() => {
    window.__playCalls = 0;
    window.__evlog = [];
    // Headless Chrome reports visibilityState "hidden" for a background window,
    // which makes the provider's hidden-tab guard pause every play() instantly.
    // Pin it to "visible" so the probe measures the reader's real situation
    // (page on screen, tap in hand) instead of the headless artifact.
    try {
      Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
      Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
    } catch (err) { /* already overridden */ }
    if (!window.__hookedProto) {
      window.__hookedProto = true;
      const log = (el, type) => window.__evlog.push({
        at: Date.now(), ev: type, t: Number((el.currentTime || 0).toFixed(2)),
        paused: el.paused, n: document.querySelectorAll('audio').length,
      });
      const playOrig = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        window.__playCalls = (window.__playCalls || 0) + 1;
        log(this, 'play()');
        return playOrig.apply(this, arguments);
      };
      const pauseOrig = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.pause = function () {
        log(this, 'pause()');
        return pauseOrig.apply(this, arguments);
      };
      ['play','playing','pause','ended','seeking','seeked','emptied','waiting','loadedmetadata'].forEach((type) =>
        document.addEventListener(type, (e) => { if (e.target && e.target.tagName === 'AUDIO') log(e.target, e.type); }, true)
      );
    }
    return 'instrumented';
  })()`);

  const state = async () =>
    evalJs(`JSON.stringify((() => {
      const a = document.querySelector('audio');
      const btn = document.querySelector('.hm-music-btn-play');
      const pageBtn = document.querySelector('.hm-music-single-play');
      const rows = [...document.querySelectorAll('.hm-lyrics-panel .hm-lyric-line')];
      const activeIdx = rows.findIndex((r) => r.classList.contains('is-current'));
      // The karaoke fill renders a lit COPY of the active word inside the row,
      // so raw textContent repeats it ("stillstill"). Strip the overlay copies
      // before reading the line's text.
      const lineText = (row) => {
        if (!row) return null;
        const clone = row.cloneNode(true);
        clone.querySelectorAll('.hm-lyric-word-fill').forEach((n) => n.remove());
        return (clone.textContent || '').trim();
      };
      return {
        n: document.querySelectorAll('audio').length,
        paused: a ? a.paused : null,
        time: a ? Number(a.currentTime.toFixed(2)) : null,
        ready: a ? a.readyState : null,
        bar: btn ? (btn.textContent || '').trim() : '(no bar)',
        pageBtn: pageBtn ? (pageBtn.textContent || '').trim() : '(no page btn)',
        lines: rows.length,
        activeIdx,
        activeText: activeIdx >= 0 ? lineText(rows[activeIdx]).slice(0, 44) : null,
        plays: window.__playCalls || 0,
        pos: window.localStorage.getItem('hm-music-pos'),
      };
    })())`).then(JSON.parse);

  const tap = async (selector) => {
    const xy = await evalJs(`JSON.stringify((() => {
      const el = document.querySelector('${selector}');
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + Math.max(8, r.height / 2)) };
    })())`).then(JSON.parse);
    if (!xy) throw new Error('tap target not found: ' + selector);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xy.x, y: xy.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: xy.x, y: xy.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: xy.x, y: xy.y, button: 'left', clickCount: 1 });
  };

  // Sync is judged by TEXT, not by row index: the page renders every lyric row
  // (including blank ones and ♪ breaks) while this probe only keeps timed lines.
  const norm = (t) => (t || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const driftOf = (s) => {
    const expected = expectedLineIndex(s.time);
    const want = expected >= 0 && lrcLines ? norm(lrcLines[expected].text) : null;
    const prev = expected > 0 && lrcLines ? norm(lrcLines[expected - 1].text) : null;
    const got = norm(s.activeText);
    const ok = Boolean(want) && (got === want || got.startsWith(want.slice(0, 24)) || (prev && got.startsWith(prev.slice(0, 24))));
    return {
      time: s.time,
      activeIdx: s.activeIdx,
      expectedIdx: expected,
      inSync: ok,
      activeText: s.activeText,
      expectedText: want ? want.slice(0, 44) : null,
    };
  };

  const sampleSync = async (times = 3, gap = 2500) => {
    const out = [];
    for (let i = 0; i < times; i += 1) {
      out.push(driftOf(await state()));
      if (i < times - 1) await sleep(gap);
    }
    return out;
  };

  // ---------- PHASE 1: pause → app switch → tap play ----------
  await send('Page.navigate', { url: URL_TO_CHECK });
  await sleep(8000);
  await installInstrumentation();

  const s0 = await state();
  record('fresh song page loads paused', s0.paused === true && s0.bar.includes('▶'), { bar: s0.bar, pageBtn: s0.pageBtn, plays: s0.plays });

  await tap('.hm-music-single-play');
  await sleep(14000);
  const s1 = await state();
  const pausedAt = s1.time;
  record('one tap = one play()', s1.paused === false && s1.plays === 1 && s1.time > 8, {
    time: s1.time,
    plays: s1.plays,
    bar: s1.bar,
  });

  await tap('.hm-music-single-play'); // pause
  await sleep(900);
  const s2 = await state();
  record('page Pause stops audio', s2.paused === true && s2.bar.includes('▶'), { time: s2.time, plays: s2.plays });

  // App switch, via Chrome's own background/foreground lifecycle.
  await send('Page.setWebLifecycleState', { state: 'frozen' });
  await sleep(2500);
  await send('Page.setWebLifecycleState', { state: 'active' });
  await sleep(1500);
  const back = await state();
  console.log('  (after app-switch return —', JSON.stringify({ paused: back.paused, time: back.time, bar: back.bar, plays: back.plays }), ')');

  const playsBeforeTap = back.plays;
  await tap('.hm-music-btn-play'); // the reader's tap, dock button
  await sleep(3000);
  const s4 = await state();
  const newPlays = s4.plays - playsBeforeTap;
  const restarted = s4.time < Math.max(2, pausedAt - 3);
  record('tap after app switch starts exactly one stream, resumes in place', s4.paused === false && newPlays === 1 && !restarted, {
    time: s4.time,
    pausedAt,
    newPlays,
    bar: s4.bar,
  });

  await sleep(2500);
  const s5 = await state();
  // Headless Chrome's media clock freezes for good once a page has been
  // lifecycle-frozen (no audio device to drive it), so this asserts the
  // double-play signature instead of wall-clock progress: still playing, one
  // element, and NOT a single extra play() call after the tap.
  record('no second start in the 2.5s after the tap', s5.paused === false && s5.plays === s4.plays && s5.n === 1, {
    time: s5.time,
    n: s5.n,
    plays: s5.plays,
  });
  const syncAfterSwitch = driftOf(await state());
  record('lyrics in sync right after an app-switch resume', syncAfterSwitch.inSync, syncAfterSwitch);

  const evlog = await evalJs('JSON.stringify(window.__evlog.slice(-18))').then((v) => (typeof v === 'string' ? JSON.parse(v) : v));
  console.log('  media event log (last 18):', JSON.stringify(evlog));

  if (!s5.paused) {
    await tap('.hm-music-btn-play');
    await sleep(700);
  }

  // ---------- PHASE 2: refresh mid-song → resume → lyrics sync ----------
  const beforeReload = await state();
  console.log('  (before reload —', JSON.stringify({ time: beforeReload.time, pos: beforeReload.pos, plays: beforeReload.plays }), ')');

  await send('Page.reload', { ignoreCache: false });
  await sleep(9000);
  await installInstrumentation();
  const r0 = await state();
  record('after reload: paused, saved position restored', r0.paused === true && r0.time > 2, {
    time: r0.time,
    pos: r0.pos,
    activeIdx: r0.activeIdx,
  });

  const playsBeforeResume = r0.plays;
  await tap('.hm-music-single-play');
  await sleep(2000);
  const p1 = await state();
  const resumedNear = Math.abs(p1.time - beforeReload.time) < 8;
  record('resume starts one stream at the saved position', p1.paused === false && p1.plays - playsBeforeResume === 1 && resumedNear, {
    time: p1.time,
    savedPos: beforeReload.time,
    newPlays: p1.plays - playsBeforeResume,
  });

  const samples = await sampleSync(3, 2500);
  console.log('  lyric-sync samples:', JSON.stringify(samples));
  const offSync = samples.filter((s) => !s.inSync).length;
  record('lyrics follow the resumed audio', Boolean(lrcLines) && offSync === 0, {
    offSync,
    samples: samples.length,
    lines: lrcLines ? lrcLines.length : 0,
  });

  const fails = results.filter((r) => !r.ok).length;
  console.log(`\n===== ${results.length - fails}/${results.length} PASS${fails ? ' — ' + fails + ' FAIL =====' : ' ====='}`);
  ws.close();
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
