// The connection's races, on js/net/netplay.js alone (blank pages, no drawing: quick),
// with a host and two guests many times over:
// - a guest's hello can reach the host before the host's second channel is announced:
//   the welcome must not be lost (a join that hangs for 45 s);
// - a guest's link cut: it knocks again and gets the same seat back;
// - a guest's goodbye closes its link while the host is letting it go: that must not be
//   reported as a lost link (the "lost player" notice for someone who just left).
// Usage: GAME_ROOT=<dir> node netraces.mjs [rounds]
// (the same test as the multiplayer template's prueba_carreras.mjs, Webs/PlantillaWeb)
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
import { fileURLToPath } from 'url';
import { mockSignal } from './mocksignal.mjs';

const ROOT = process.env.GAME_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROUNDS = +(process.argv[2] || 20);
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/__blank.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><title>net</title>'); return; }
  fs.readFile(path.join(ROOT, u), (e, d) => { if (e) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'Content-Type': u.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); res.end(d); });
});
await new Promise((r) => server.listen(0, r));
const sig = await mockSignal();
const URL_ = `http://localhost:${server.address().port}/__blank.html?sig=${encodeURIComponent(sig.url)}`;
const errors = [];
const b = await chromium.launch();
// a guest knocks on the room; how long it took (or why it failed)
const join = (g, code) => g.evaluate(async (code) => {
  const net = window.__net;
  const t = performance.now();
  try { await net.joinCode(code); return { local: net.local, ms: Math.round(performance.now() - t) }; } catch (e) { return { err: e.message, ms: Math.round(performance.now() - t) }; }
}, code);
const bad = (r) => r.err || r.ms > 10000;
let joins = 0, hung = 0, backs = 0, wrongSeat = 0, byeAsLoss = 0;
for (let round = 1; round <= ROUNDS; round++) {
  const P = [];
  for (let i = 0; i < 3; i++) {
    const p = await (await b.newContext()).newPage();
    p.on('pageerror', (e) => errors.push(`P${i + 1} ${e.message}`));
    await p.goto(URL_);
    P.push(p);
  }
  const [H, G1, G2] = P;
  const code = await H.evaluate(async () => {
    const { NetPlay } = await import('/js/net/netplay.js');
    const net = new NetPlay('host');
    net.max = 3;
    window.__net = net; window.__lost = [];
    net.onlost = (p) => window.__lost.push(p);
    net.on('bye', (m, from) => net.drop(from)); // (as a game does: that player goes, the others play on)
    return net.hostCode();
  });
  for (const g of [G1, G2]) await g.evaluate(async () => { const { NetPlay } = await import('/js/net/netplay.js'); window.__net = new NetPlay('guest'); });
  const j = [await join(G1, code), await join(G2, code)];
  joins += 2; hung += j.filter(bad).length;
  await H.evaluate(() => { window.__net.started = true; });
  // guest 1's link cut: it knocks again (with the token of its welcome)
  await G1.evaluate(() => window.__net.host.link.pc.close());
  await H.waitForTimeout(300);
  const back = await join(G1, code);
  backs++; if (bad(back)) hung++;
  if (!back.err && back.local !== j[0].local) wrongSeat++;
  // guest 2 says goodbye: the host lets it go, and that is no loss
  const lostBefore = await H.evaluate(() => window.__lost.filter((p) => p === 2).length);
  await G2.evaluate(() => window.__net.bye());
  await H.waitForTimeout(1500);
  const r = await H.evaluate(() => ({ lost2: window.__lost.filter((p) => p === 2).length, guests: window.__net.guests.map((p) => p.player) }));
  if (r.lost2 > lostBefore) byeAsLoss++;
  console.log(`round ${round}: joins ${j.map((x) => x.err || x.ms + ' ms').join(', ')} · back after a cut ${back.err || back.ms + ' ms'} as player ${back.local} · after a goodbye: ${r.lost2 > lostBefore ? 'REPORTED AS LOST' : 'no loss'}, in: ${r.guests.join(',')}`);
  for (const p of P) await p.context().close();
}
const ok = !hung && !wrongSeat && !byeAsLoss && !errors.length;
console.log(`joins and returns that hung or failed: ${hung}/${joins + backs} · back in another seat: ${wrongSeat}/${backs} · goodbyes reported as lost links: ${byeAsLoss}/${ROUNDS}${errors.length ? ' · errors: ' + errors.slice(0, 3).join(' | ') : ''}`);
console.log(ok ? 'RACES OK' : 'RACES FAIL');
await b.close(); server.close(); sig.close();
process.exit(ok ? 0 : 1);
