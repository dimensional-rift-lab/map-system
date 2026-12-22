import { TraceCleaner } from './trace.js';
import { MapMatcher } from './matcher.js';
import { SpeedModel } from './speeds.js';
import { ShapeModel } from './shapes.js';
import { RoadDiscovery } from './roads.js';

/**
 * Ties the learning pieces together for one map: clean a trip, match it to roads,
 * then update speeds, road shapes and missing-road candidates. The base map is never
 * edited; everything learned is kept separately and re-applied on load.
 */
export class Learner {
  constructor(graph, opts = {}) {
    this.graph = graph;
    this.cleaner = new TraceCleaner(opts.cleaner);
    this.speeds = new SpeedModel();
    this.shapes = new ShapeModel(opts.shapes);
    this.roads = new RoadDiscovery(opts.roads);
    this.trips = []; // summaries
    this.autoAdd = opts.autoAdd ?? true;
    graph.onSplit((ev) => { this.speeds.handleSplit(ev); this.shapes.handleSplit(ev); });
  }

  /** Learn from one trip. Returns a plain report of what changed. */
  learn(trace) {
    if (this.trips.some((t) => t.id === trace.id)) return { duplicate: true, id: trace.id };
    const proj = this.graph.projection;
    const { pieces, dropped, total } = this.cleaner.clean(trace, proj);
    const matcher = new MapMatcher(this.graph);
    const rep = { id: trace.id, name: trace.name, points: total, dropped, pieces: pieces.length, speedObs: 0, roadsDriven: new Set(), shapePts: 0, offRuns: 0, newCandidates: 0, promoted: [], metres: 0, start: trace.start, end: trace.end, noTime: trace.points.some((p) => p.noTime) };
    let matchedW = 0, keptW = 0;
    const touched = new Set();
    for (const pc of pieces) {
      const m = matcher.match(pc);
      matchedW += m.matchedShare * m.keep.length; keptW += m.keep.length;
      for (const v of m.visits) {
        rep.roadsDriven.add(v.edgeId);
        rep.metres += v.metres;
        if (!rep.noTime && this.speeds.observe(v.edgeId, v.metres, v.seconds, new Date((v.t0 + v.t1) / 2))) rep.speedObs++;
      }
      for (const o of m.offsets) { const e = this.graph.edges.get(o.edgeId); if (e) { this.shapes.add(e, o.along, o.off, trace.id); touched.add(o.edgeId); rep.shapePts++; } }
      for (const run of m.offRuns) {
        rep.offRuns++;
        const r = this.roads.addRun(run, trace.id, trace.start);
        if (r.isNew) rep.newCandidates++;
      }
    }
    rep.matchedShare = keptW ? matchedW / keptW : 0;
    rep.reshaped = this.shapes.apply(this.graph, [...touched]);
    if (this.autoAdd) for (const it of this.roads.ready()) { const id = this.roads.promote(it, this.graph); if (id) rep.promoted.push(it.id); }
    rep.roadsDriven = rep.roadsDriven.size;
    this.trips.push({ id: rep.id, name: rep.name, start: rep.start, end: rep.end, points: rep.points, metres: Math.round(rep.metres), matchedShare: rep.matchedShare, promoted: rep.promoted.length });
    return rep;
  }

  stats() {
    const learnedRoads = this.roads.items.filter((i) => i.status === 'road');
    return {
      trips: this.trips.length,
      speedRoads: this.speeds.size,
      reshaped: this.shapes.size,
      candidates: this.roads.items.filter((i) => i.status === 'candidate').length,
      newRoads: learnedRoads.length,
      newRoadMetres: learnedRoads.reduce((s, i) => s + (this.graph.edges.get(i.edgeId)?.len || 0), 0),
    };
  }

  toJSON() {
    return { v: 1, mapId: this.graph.meta.mapId, savedAt: Date.now(), speeds: this.speeds.toJSON(), shapes: this.shapes.toJSON(), roads: this.roads.toJSON(), trips: this.trips };
  }

  /** Load learned data into a freshly built base graph. Roads first (they split edges), then the rest. */
  load(o) {
    if (!o) return;
    this.roads.load(o.roads);
    this.roads.applyAll(this.graph);
    this.speeds.load(o.speeds);
    this.shapes.load(o.shapes);
    this.shapes.apply(this.graph);
    this.trips = o.trips || [];
  }
}
