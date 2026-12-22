import { cumulative, pointAt, bearing, rng } from '../core/geo.js';

/**
 * Position sources all emit the same fix shape: {x, y, t, acc, speed, heading, lat, lon}.
 * The navigator and the trip recorder do not care where fixes come from.
 */
export class PositionSource {
  constructor() { this.listeners = new Set(); this.running = false; }
  onFix(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(f) { for (const fn of this.listeners) fn(f); }
  stop() { this.running = false; }
}

/** Plays back a recorded trip as if it were happening now (faster if you like). */
export class ReplaySource extends PositionSource {
  constructor(trace, projection, speedUp = 4) { super(); this.trace = trace; this.projection = projection; this.speedUp = speedUp; this.kind = 'replay'; }
  start() {
    const pts = this.trace.points;
    const t0 = pts[0].t, wall0 = performance.now();
    let i = 0;
    this.running = true;
    const tick = () => {
      if (!this.running) return;
      const now = t0 + (performance.now() - wall0) * this.speedUp;
      while (i < pts.length && pts[i].t <= now) {
        const p = pts[i], q = pts[i - 1];
        const [x, y] = this.projection.toXY(p.lat, p.lon);
        let speed = null, heading = null;
        if (q) { const [qx, qy] = this.projection.toXY(q.lat, q.lon); const dt = (p.t - q.t) / 1000; speed = dt > 0 ? Math.hypot(x - qx, y - qy) / dt : null; heading = bearing(qx, qy, x, y); }
        this.emit({ x, y, t: Date.now(), srcT: p.t, acc: p.acc, speed, heading, lat: p.lat, lon: p.lon });
        i++;
      }
      if (i >= pts.length) { this.running = false; this.onEnd?.(); return; }
      this.timer = setTimeout(tick, 100);
    };
    tick();
    return true;
  }
  stop() { super.stop(); clearTimeout(this.timer); }
}

/** Drives a planned route at the speeds the app expects, with a little GPS-like wobble. */
export class SimulatedDrive extends PositionSource {
  constructor(route, projection, speedUp = 4) { super(); this.route = route; this.projection = projection; this.speedUp = speedUp; this.kind = 'sim'; this.r = rng(99); }
  start() {
    const route = this.route, cum = cumulative(route.pts);
    const wall0 = performance.now(), date0 = Date.now();
    this.running = true;
    let last = null;
    const tick = () => {
      if (!this.running) return;
      const t = ((performance.now() - wall0) / 1000) * this.speedUp;
      const leg = route.legs.find((l) => t < l.startTime + l.time) || route.legs[route.legs.length - 1];
      const frac = leg.time ? Math.min(1, (t - leg.startTime) / leg.time) : 1;
      const along = Math.min(route.distance, leg.startAlong + frac * leg.len);
      const [x0, y0] = pointAt(route.pts, along, cum);
      const x = x0 + this.r.gauss() * 3, y = y0 + this.r.gauss() * 3;
      const [lat, lon] = this.projection.toLatLon(x, y);
      const heading = last ? bearing(last[0], last[1], x0, y0) : null;
      const speed = leg.time ? leg.len / leg.time : 0;
      if (!last || Math.hypot(x0 - last[0], y0 - last[1]) > 0.5) last = [x0, y0];
      this.emit({ x, y, t: date0 + t * 1000, acc: 5, speed, heading, lat, lon, sim: true });
      if (along >= route.distance - 0.5) { this.running = false; this.onEnd?.(); return; }
      this.timer = setTimeout(tick, 1000 / Math.max(1, Math.min(4, this.speedUp)));
    };
    tick();
    return true;
  }
  stop() { super.stop(); clearTimeout(this.timer); }
}
