// Where a frame's time goes, in a real race (the player's truck on autopilot): the
// simulation, the world's update, the drawing (finished with gl.finish, so the GPU's work
// is in it), the HUD and the sound, plus draw calls, triangles and pixels. For weak
// devices (a Fire TV Stick, an old phone): the CPU can be slowed down (CDP throttling: JS
// only) and the drawing compared between qualities. Under SwiftShader the drawing is done
// by the CPU, so only the comparison between settings means something, not the numbers.
// Usage: GAME_ROOT=<dir> node perfbench.mjs [quality=low] [width=960] [height=540] [dpr=2]
//        [cpu slowdown=1] [seconds=8] [extra url params, e.g. "&track=volcano"]
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
const ROOT = process.env.GAME_ROOT;
const [Q = 'low', W = '960', H = '540', DPR = '2', CPU = '1', SECS = '8', EXTRA = ''] = process.argv.slice(2);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  fs.readFile(f.endsWith('/') ? f + 'index.html' : f, (e, d) => { if (e) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(d); });
});
await new Promise((r) => server.listen(0, r));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: +W, height: +H }, deviceScaleFactor: +DPR });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const t0 = Date.now();
await page.goto(`http://localhost:${server.address().port}/index.html?demo=1&player=1&q=${Q}&autopilot=1&apskill=0.9&nofade=1${EXTRA}`, { timeout: 300000 });
await page.waitForFunction(() => window.__game && window.__game.race && window.__game.race.state === 'race', null, { timeout: 300000, polling: 500 });
const loadS = ((Date.now() - t0) / 1000).toFixed(1);
if (+CPU > 1) { const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: +CPU }); }
// wrap the parts of a frame; the drawing waits for the GPU to finish
await page.evaluate(() => {
  const g = window.__game, T = (window.__t = { frames: 0, sim: 0, world: 0, render: 0, hud: 0, audio: 0, total: 0, worst: 0, calls: 0, tris: 0 });
  g.view.dynamic = false;
  const wrap = (obj, name, key, after) => { const f = obj[name].bind(obj); obj[name] = (...a) => { const s = performance.now(); const r = f(...a); if (after) after(); T[key] += performance.now() - s; return r; }; };
  const gl = g.view.renderer.getContext();
  wrap(g, 'stepRace', 'sim');
  wrap(g.world, 'update', 'world');
  wrap(g.view, 'render', 'render', () => gl.finish());
  wrap(g.hud, 'update', 'hud');
  wrap(g.audio, 'update', 'audio');
  const f = g._frame.bind(g);
  g._frame = (now) => {
    const s = performance.now();
    const r = f(now);
    const d = performance.now() - s;
    T.total += d; T.frames++; T.worst = Math.max(T.worst, d);
    const info = g.view.renderer.info.render; T.calls += info.calls; T.tris += info.triangles;
    return r;
  };
});
await page.waitForTimeout(+SECS * 1000);
const r = await page.evaluate(() => {
  const g = window.__game, T = window.__t, n = Math.max(1, T.frames), v = g.view, c = v.renderer.domElement;
  const ms = (k) => +(T[k] / n).toFixed(2);
  return {
    frames: T.frames, perFrame: { sim: ms('sim'), world: ms('world'), render: ms('render'), hud: ms('hud'), audio: ms('audio'), total: ms('total'), worst: +T.worst.toFixed(1) },
    calls: Math.round(T.calls / n), tris: Math.round(T.tris / n), programs: v.renderer.info.programs.length,
    textures: v.renderer.info.memory.textures, geometries: v.renderer.info.memory.geometries,
    buffer: `${c.width}x${c.height}`, dpr: v.dpr, quality: v.qualityName, state: g.race && g.race.state,
  };
});
console.log(JSON.stringify({ q: Q, viewport: `${W}x${H}@${DPR}`, cpu: +CPU, load: +loadS, ...r }));
if (errors.length) console.log('errors: ' + errors.slice(0, 3).join(' | '));
await browser.close(); server.close();
