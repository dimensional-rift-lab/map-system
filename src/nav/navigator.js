import { cumulative, projectOnPolyline, pointAt, bearing } from '../core/geo.js';
import { InstructionBuilder } from '../routing/instructions.js';

/**
 * Live turn-by-turn guidance along a route: tracks progress from position fixes, says which
 * step is next, how far away it is and when you will arrive, and re-plans if you leave the route.
 */
export class Navigator {
  constructor({ router, bus }) {
    this.router = router;
    this.bus = bus;
    this.offCount = 0;
  }

  start(route, destinations) {
    this.route = route;
    this.destinations = destinations; // [{x, y, name}] remaining stops including the end
    this.prepare();
    this.along = 0;
    this.offCount = 0;
    this.announced = new Set();
    this.active = true;
    this.bus.emit('nav:start', this.state());
  }

  prepare() {
    this.cum = cumulative(this.route.pts);
    this.steps = new InstructionBuilder(this.router.graph).build(this.route);
    const legs = this.route.legs;
    this.stopAlongs = (this.route.stopLegIndex || []).slice(0, -1).map((k) => legs[k - 1].startAlong + legs[k - 1].len);
  }

  stop(reason = 'ended') {
    if (!this.active) return;
    this.active = false;
    this.bus.emit('nav:end', { reason });
  }

  /** Where along the route is this fix? Search near the last known spot so loops don't confuse it. */
  locate(f) {
    const pts = this.route.pts, cum = this.cum;
    let best = null;
    for (let i = 1; i < pts.length; i++) {
      if (cum[i] < this.along - 60 || cum[i - 1] > this.along + 600) continue;
      const p = projectOnPolyline(f.x, f.y, [pts[i - 1], pts[i]]);
      const along = cum[i - 1] + p.along;
      if (!best || p.d < best.d) best = { d: p.d, along, x: p.x, y: p.y };
    }
    return best || { d: Infinity, along: this.along };
  }

  update(f) {
    if (!this.active) return null;
    if (f.acc > 100) return this.state(null, f); // too rough to place on a road; keep the last known spot
    const loc = this.locate(f);
    if (loc.d > 45 && (f.acc || 10) < 40) this.offCount++; else this.offCount = 0;
    if (this.offCount >= 3) return this.reroute(f);
    if (loc.d <= 45) this.along = Math.max(this.along, loc.along);
    const st = this.state(loc, f);
    this.speak(st);
    if (this.stopAlongs.length && this.stopAlongs[0] - this.along < 25) {
      this.stopAlongs.shift();
      this.destinations.shift();
      this.bus.emit('nav:stop-reached', st);
    } else if (st.remaining < 25) {
      this.bus.emit('nav:arrived', st);
      this.stop('arrived');
    }
    this.bus.emit('nav:progress', st);
    return st;
  }

  reroute(f) {
    this.offCount = 0;
    const r = this.router.routeVia([{ x: f.x, y: f.y }, ...this.destinations], { depart: new Date(f.t || Date.now()) });
    if (!r) { this.bus.emit('nav:lost', {}); return null; }
    this.route = r;
    this.prepare();
    this.along = 0;
    this.announced = new Set();
    this.bus.emit('nav:rerouted', this.state());
    return this.state();
  }

  state(loc, f) {
    const along = this.along;
    const remaining = Math.max(0, this.route.distance - along);
    // Remaining time: remaining part of the current leg plus all later legs.
    let secs = 0;
    for (const l of this.route.legs) {
      const end = l.startAlong + l.len;
      if (end <= along) continue;
      const part = Math.min(l.len, end - along);
      secs += l.len ? (l.time * part) / l.len : 0;
    }
    const idx = this.steps.findIndex((s) => s.at > along + 5);
    const next = idx >= 0 ? this.steps[idx] : this.steps[this.steps.length - 1];
    const toNext = Math.max(0, next.at - along);
    const pos = loc && loc.d < 45 ? [loc.x, loc.y] : f ? [f.x, f.y] : pointAt(this.route.pts, along, this.cum);
    const ahead = pointAt(this.route.pts, along + 15, this.cum);
    return {
      along, remaining, seconds: secs, eta: new Date(Date.now() + secs * 1000), next, stepIndex: idx, toNext,
      current: this.steps[Math.max(0, idx - 1)], pos, heading: f?.heading ?? bearing(pos[0], pos[1], ahead[0], ahead[1]), speed: f?.speed, offRoute: loc ? loc.d : 0,
    };
  }

  /** Read words out loud, where the browser can. */
  say(text) { try { const u = new SpeechSynthesisUtterance(text); speechSynthesis.cancel(); speechSynthesis.speak(u); } catch { /* not available */ } }

  speak(st) {
    if (!this.voice || !st.next) return;
    const key = (k) => `${st.stepIndex}:${k}`;
    const imperial = this.imperial !== false;
    if (st.toNext < 60 && !this.announced.has(key('now'))) { this.announced.add(key('now')); this.say(st.next.text); }
    else if (st.toNext < 260 && st.toNext > 120 && !this.announced.has(key('soon'))) { this.announced.add(key('soon')); this.say(`In ${imperial ? Math.round(st.toNext * 3.28 / 100) * 100 + ' feet' : Math.round(st.toNext / 50) * 50 + ' metres'}, ${st.next.text}`); }
  }
}
