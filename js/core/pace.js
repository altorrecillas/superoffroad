// Keeping time with the screen's refresh rate out of what it should not change. Phones
// with 90, 120 or 144 Hz screens call the frame loop that many times a second: drawing the
// 3D scene on every call costs battery and heat (until the phone slows itself down), and
// a game that sends its state once a frame sends twice as much on a 120 Hz phone, for
// nothing. Pure functions: tested in Node (tools/test/pace.mjs).

// At most `hz` times a second, whatever the frame rate: call it once a frame, it says
// whether this one is due. Time not used is kept (up to one extra call), so a 60 Hz screen
// whose frames come a little early or late still gets every one of them.
export function pace(hz) {
  let credit = 1, last = 0;
  return (now = performance.now()) => {
    if (last) credit = Math.min(2, credit + (now - last) * hz / 1000);
    last = now;
    if (credit < 1) return false;
    credit -= 1;
    return true;
  };
}

// The frame limit (OPCIONES → LÍMITE DE FPS): 60 (or 30) frames a second at most, whatever
// the screen. A call does a frame only once enough time has gone since the last one
// (with half a screen refresh of slack, so frames stay on the screen's beat): a 120 Hz
// screen gives 60 evenly spaced, a 144 Hz one 72, and a 60 Hz one held at 30 shows each
// frame for exactly two refreshes, no uneven 2-1-2-1 jerks. A 90 Hz screen is left alone
// (every other call would be 45, below the limit).
export class FramePacer {
  constructor(limit = 60) { this.limit = limit; this.gaps = []; this.last = 0; this.done = -1e9; this.vsync = 1000 / 60; this.calls = 0; }
  setLimit(limit) { this.limit = limit; }
  // true: do a frame now; false: skip this call
  tick(now) {
    const d = now - this.last;
    this.last = now;
    if (d > 0 && d < 100) { this.gaps.push(d); if (this.gaps.length > 60) this.gaps.shift(); }
    // the screen's refresh: the short gaps between calls (a slow frame makes long ones)
    if (++this.calls % 30 === 0 && this.gaps.length >= 20) { const s = this.gaps.slice().sort((a, b) => a - b); this.vsync = s[Math.floor(s.length * 0.1)]; }
    if (this.limit && now - this.done < 1000 / this.limit - this.vsync * 0.6) return false;
    this.done = now;
    return true;
  }
}
