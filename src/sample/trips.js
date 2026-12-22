import { rng, cumulative, pointAt } from '../core/geo.js';
import { Router } from '../routing/router.js';
import { Trace } from '../learn/trace.js';
import { buildSampleTown, realSpeed } from './town.js';

/**
 * Drives simulated trips through the *real* sample town and records them the way a phone
 * would: one fix a second, 4-9 m of jitter, occasional wild jumps and short signal losses.
 */
export class TripSimulator {
  constructor(seed = 7) {
    this.real = buildSampleTown({ real: true });
    this.router = new Router(this.real, { speedFor: realSpeed });
    this.r = rng(seed);
  }

  at(i, j) { const n = this.real.nodes.get(`g${i}_${j}`); return { x: n.x, y: n.y }; }

  drive(points, depart, name) {
    const route = this.router.routeVia(points, { depart });
    if (!route) throw new Error('no route');
    const r = this.r, proj = this.real.projection;
    // Time at each metre mark along the route, with a pause at some intersections.
    const marks = [];
    let t = 0;
    for (const l of route.legs) {
      const v = realSpeed(l.edge, depart) * (0.9 + 0.2 * r());
      marks.push([l.startAlong, t]);
      t += l.len / v;
      if (r() < 0.35) t += 3 + r() * 12; // waited at a light or stop sign
    }
    marks.push([route.distance, t]);
    const cum = cumulative(route.pts);
    const fixes = [];
    let lost = 0;
    for (let s = 0; s <= t; s += 1) {
      let k = 0;
      while (k < marks.length - 2 && marks[k + 1][1] <= s) k++;
      const [a0, t0] = marks[k], [a1, t1] = marks[k + 1];
      const along = t1 > t0 ? a0 + ((a1 - a0) * Math.min(1, (s - t0) / (t1 - t0))) : a1;
      const [x, y] = pointAt(route.pts, Math.min(along, route.distance), cum);
      if (lost > 0) { lost--; continue; }
      if (r() < 0.004) { lost = 4 + Math.floor(r() * 8); continue; }
      const acc = 4 + r() * 5;
      let nx = x + r.gauss() * acc * 0.8, ny = y + r.gauss() * acc * 0.8;
      if (r() < 0.015) { nx += (r() - 0.5) * 160; ny += (r() - 0.5) * 160; }
      const [lat, lon] = proj.toLatLon(nx, ny);
      fixes.push({ lat, lon, t: depart.getTime() + s * 1000, acc: Math.round(acc) });
    }
    return { trace: new Trace({ id: `sample-${name.replace(/\W+/g, '-').toLowerCase()}`, name, points: fixes, source: 'sample' }), route, trueSeconds: t };
  }

  /** The standard set of sample trips (a week of driving around town). */
  sampleTrips() {
    const d = (day, h, m) => new Date(2026, 11, day, h, m); // Dec 2026; 14th is a Monday
    const A = (i, j) => this.at(i, j);
    const mill = () => { const e = this.real.edges.get('real-mill'); const p = pointAt(e.pts, e.len / 2, e.cum); return { x: p[0], y: p[1] }; };
    const creek = () => { const e = this.real.edges.get('real-creek'); const p = pointAt(e.pts, e.len * 0.45, e.cum); return { x: p[0], y: p[1] }; };
    const main = (rev) => { const p = [0, 1, 2, 3, 4, 5, 6].map((i) => A(i, 3)); return rev ? p.reverse() : p; };
    const plan = [
      ['Main St east, Monday evening rush', main(false), d(14, 17, 5)],
      ['Main St west, Monday evening rush', main(true), d(14, 17, 40)],
      ['Market to Hardware Store via Mill Cut', [A(4, 1), mill(), A(5, 2)], d(15, 10, 20)],
      ['Creek Ln delivery, Tuesday', [A(5, 4), creek(), A(6, 3)], d(15, 11, 5)],
      ['Main St crosstown, Tuesday rush', main(false), d(15, 16, 50)],
      ['River Rd out and back', [A(5, 6), { x: 2160, y: 2050 }, A(6, 5)], d(16, 9, 30)],
      ['Elm St north, Wednesday', [A(4, 0), A(4, 6)], d(16, 13, 10)],
      ['Mill Cut again, Wednesday', [A(3, 1), mill(), A(5, 3)], d(16, 14, 40)],
      ['Creek Ln loop, Thursday', [A(6, 2), creek(), A(6, 5)], d(17, 10, 0)],
      ['River Rd evening drive', [A(6, 4), { x: 2160, y: 2050 }], d(17, 19, 20)],
      ['Main St at midday', main(true), d(18, 12, 15)],
      ['Highway to Cedar Ave', [{ x: -350, y: -320 }, A(2, 4)], d(18, 8, 0)],
    ];
    return plan.map(([name, pts, when]) => this.drive(pts, when, name).trace);
  }
}
