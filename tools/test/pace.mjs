// The screen's refresh rate kept out of what it should not change (js/core/pace.js),
// without a browser: screens of 60, 90, 120, 144 and 240 Hz simulated for 20 s, their
// frames a little early or late as real ones are. The network sends at most ~60 a second
// (and on a 60 Hz screen every frame still sends); the frame limit gives 60 (or the
// nearest even rate) and leaves a 90 Hz screen alone; with no limit, every frame.
// Usage: node tools/test/pace.mjs
import { pace, FramePacer } from '../../js/core/pace.js';

let ok = true;
const check = (c, what) => { console.log((c ? '  ok   ' : '  FAIL ') + what); if (!c) ok = false; };
// a repeatable little randomness (the jitter of a real screen: ±0.6 ms, a late frame now and then)
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
function frames(hz, secs = 20) {
  const out = [];
  let t = 1000;
  while (t < 1000 + secs * 1000) {
    out.push(t);
    t += 1000 / hz + (rnd() - 0.5) * 1.2 + (rnd() < 0.01 ? 1000 / hz : 0);
  }
  return out;
}
const rate = (ts, keep) => { const n = ts.filter(keep).length; return n / ((ts[ts.length - 1] - ts[0]) / 1000); };

console.log('network: sends a second');
for (const hz of [60, 90, 120, 144, 240]) {
  const ts = frames(hz);
  const due = pace(62);
  const sent = ts.map((t) => due(t));
  const r = rate(ts, (t, i) => sent[i]);
  // (gaps between sends: never more than two frames on any screen)
  let worst = 0, last = null;
  ts.forEach((t, i) => { if (sent[i]) { if (last != null) worst = Math.max(worst, t - last); last = t; } });
  const fps = ts.length / 20;
  const want = Math.min(fps, 62);
  check(Math.abs(r - want) < 2 && worst < 2.2 * 1000 / Math.min(hz, 60) + 2, `${hz} Hz screen (${fps.toFixed(0)} frames/s): ${r.toFixed(1)} sends a second, longest gap ${worst.toFixed(1)} ms`);
  if (hz === 60) check(sent.filter((x) => !x).length <= 3, `on a 60 Hz screen almost every frame sends (${sent.filter((x) => !x).length} of ${ts.length} skipped)`);
}

console.log('frame limit 60: frames a second');
const expect = { 60: 60, 90: 90, 120: 60, 144: 72, 240: 60 };
for (const hz of [60, 90, 120, 144, 240]) {
  const ts = frames(hz);
  const p = new FramePacer(60);
  const done = ts.map((t) => p.tick(t));
  const r = rate(ts.slice(40), (t, i) => done[i + 40]); // (after it has measured the screen)
  check(Math.abs(r - expect[hz]) < expect[hz] * 0.05, `${hz} Hz screen: ${r.toFixed(1)} frames a second (want ~${expect[hz]})`);
}
{
  const ts = frames(120);
  const p = new FramePacer(0);
  check(ts.every((t) => p.tick(t)), 'no limit: every frame on a 120 Hz screen');
  const q = new FramePacer(60);
  ts.slice(0, 200).forEach((t) => q.tick(t));
  q.setLimit(0);
  check(ts.slice(200, 400).every((t) => q.tick(t)), 'the limit taken off in the middle: every frame at once');
}
{
  // a 120 Hz phone that cannot keep up (it calls at 60): nothing more is skipped
  const ts = frames(60);
  const p = new FramePacer(60);
  check(ts.every((t) => p.tick(t)), 'a phone that only manages 60: no frame skipped');
}
console.log('held at 30 (a device that cannot keep 60): frames a second, and evenly');
for (const hz of [60, 120]) {
  const ts = frames(hz);
  const p = new FramePacer(30);
  const done = ts.map((t) => p.tick(t));
  const r = rate(ts.slice(40), (t, i) => done[i + 40]);
  const gaps = []; let last = null;
  ts.forEach((t, i) => { if (i >= 40 && done[i]) { if (last != null) gaps.push(t - last); last = t; } });
  const even = gaps.filter((g) => Math.abs(g - 1000 / 30) < 4).length / gaps.length;
  check(Math.abs(r - 30) < 1.5 && even > 0.95, `${hz} Hz screen: ${r.toFixed(1)} frames a second, ${(even * 100).toFixed(0)} % of them 33 ms apart`);
}
{
  // a slow device on a 60 Hz screen: a frame it draws takes one refresh or two (a skipped
  // call costs nothing: the next comes one refresh later). Held at 30, every frame shows
  // for two refreshes (no more 16-33-16-33 jerks)
  const p = new FramePacer(30);
  const ts = [], done = []; let t = 1000;
  while (t < 21000) { ts.push(t); const d = p.tick(t); done.push(d); t += (d && rnd() < 0.5 ? 2 : 1) * 1000 / 60 + (rnd() - 0.5) * 1.2; }
  const gaps = []; let last = null;
  ts.forEach((x, i) => { if (i >= 40 && done[i]) { if (last != null) gaps.push(x - last); last = x; } });
  const even = gaps.filter((g) => Math.abs(g - 1000 / 30) < 4).length / gaps.length;
  check(even > 0.95, `a device that manages 40-50 on a 60 Hz screen, held at 30: ${(even * 100).toFixed(0)} % of frames 33 ms apart`);
}

console.log(ok ? 'PACE OK' : 'PACE FAIL');
process.exit(ok ? 0 : 1);
