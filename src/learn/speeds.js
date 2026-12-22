import { ROAD_CLASSES } from '../map/graph.js';

/** Time bands the speed model learns separately (weekday rush hours behave differently). */
export const BANDS = [
  { id: 'night', label: 'Night (12-6 AM)', from: 0, to: 6 },
  { id: 'am', label: 'Morning rush (6-9 AM)', from: 6, to: 9 },
  { id: 'mid', label: 'Midday (9 AM-3 PM)', from: 9, to: 15 },
  { id: 'pm', label: 'Evening rush (3-7 PM)', from: 15, to: 19 },
  { id: 'eve', label: 'Evening (7 PM-12 AM)', from: 19, to: 24 },
];

export function bandOf(date) {
  const h = date.getHours();
  const weekend = date.getDay() === 0 || date.getDay() === 6;
  const b = BANDS.find((x) => h >= x.from && h < x.to) || BANDS[0];
  return (weekend ? 'we-' : 'wd-') + b.id;
}

/**
 * Learns how fast each road piece is really driven, per time band, from matched trips.
 * Stores total metres and seconds (a ratio estimate copes with stops at lights).
 */
export class SpeedModel {
  constructor() {
    this.obs = new Map(); // edgeId -> { band -> [metres, seconds, count] }
    this.priorStrength = 2; // how many observations before the learned speed outweighs the default
  }

  defaultSpeed(edge) {
    const cls = ROAD_CLASSES[edge.cls] || ROAD_CLASSES.local;
    const kph = edge.limit ? Math.min(edge.limit * 0.95, cls.kph * 1.6) : cls.kph;
    return kph / 3.6;
  }

  /** Record that a stretch of `metres` on an edge took `seconds`, at `date`. */
  observe(edgeId, metres, seconds, date) {
    if (metres < 15 || seconds < 1.5) return false;
    const v = metres / seconds;
    if (v > 50 || v < 0.3) return false; // implausible
    const band = bandOf(date);
    let m = this.obs.get(edgeId);
    if (!m) this.obs.set(edgeId, (m = {}));
    for (const k of [band, 'all']) {
      const o = m[k] || (m[k] = [0, 0, 0]);
      o[0] += metres; o[1] += seconds; o[2] += 1;
    }
    return true;
  }

  learned(edgeId, date) {
    const m = this.obs.get(edgeId);
    if (!m) return null;
    const b = date ? m[bandOf(date)] : null;
    return { band: b ? { v: b[0] / b[1], n: b[2] } : null, all: m.all ? { v: m.all[0] / m.all[1], n: m.all[2] } : null };
  }

  /** Expected speed (m/s) on an edge at a time: learned band, then learned overall, then the default. */
  speedFor(edge, date = new Date()) {
    const prior0 = this.defaultSpeed(edge);
    const m = this.obs.get(edge.id);
    if (!m) return prior0;
    let prior = prior0;
    if (m.all) {
      const w = m.all[2] / (m.all[2] + this.priorStrength);
      prior = 1 / (w * (m.all[1] / m.all[0]) + (1 - w) / prior0);
    }
    const b = m[bandOf(date)];
    if (!b) return prior;
    const w = b[2] / (b[2] + this.priorStrength);
    const v = 1 / (w * (b[1] / b[0]) + (1 - w) / prior);
    return Math.max(1.4, Math.min(40, v));
  }

  /** Move learned speeds when an edge is split in two. */
  handleSplit({ oldId, parts, at, len }) {
    const m = this.obs.get(oldId);
    if (!m) return;
    this.obs.delete(oldId);
    const share = [at / len, 1 - at / len];
    parts.forEach((p, i) => {
      const copy = {};
      for (const [k, o] of Object.entries(m)) copy[k] = [o[0] * share[i], o[1] * share[i], o[2]];
      this.obs.set(p, copy);
    });
  }

  get size() { return this.obs.size; }

  toJSON() { return Object.fromEntries([...this.obs].map(([k, v]) => [k, v])); }
  load(o) { this.obs = new Map(Object.entries(o || {})); }
}
