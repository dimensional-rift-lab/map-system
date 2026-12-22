import { resample, projectOnPolyline, cumulative, simplify, polylineLength } from '../core/geo.js';

const STEP = 8;
const NEAR = 15;

/**
 * Finds roads that are missing from the map. Every stretch of a trip that ran far from all
 * known roads becomes a candidate; candidates seen on more trips merge and average out, and
 * once enough trips agree the road is added to the map and becomes routable.
 */
export class RoadDiscovery {
  constructor(opts = {}) {
    this.items = []; // {id, pts, support, trips, status, name, edgeId, firstSeen, lastSeen}
    this.minSupport = opts.minSupport ?? 2;
    this.seq = 0;
  }

  nearShare(a, b) {
    const cb = cumulative(b);
    let n = 0;
    for (const p of a) if (projectOnPolyline(p[0], p[1], b, cb).d <= NEAR) n++;
    return n / a.length;
  }

  /** Add one off-map stretch from a trip. Returns {item, isNew}. */
  addRun(run, tripId, when = Date.now()) {
    const r = resample(run.pts, STEP);
    let best = null;
    for (const it of this.items) {
      if (it.status === 'rejected' && this.nearShare(r, it.pts) > 0.5) return { item: it, ignored: true };
      if (it.status !== 'candidate') continue;
      const share = Math.max(this.nearShare(r, it.pts), this.nearShare(it.pts, r));
      if (share >= 0.5 && (!best || share > best.share)) best = { it, share };
    }
    if (!best) {
      const it = { id: `c${++this.seq}`, pts: r, support: 1, trips: [tripId], status: 'candidate', name: '', firstSeen: when, lastSeen: when, len: polylineLength(r) };
      this.items.push(it);
      return { item: it, isNew: true };
    }
    const it = best.it;
    this.merge(it, r);
    if (!it.trips.includes(tripId)) { it.trips.push(tripId); it.support++; }
    it.lastSeen = when;
    return { item: it, isNew: false };
  }

  merge(it, r) {
    const w = 1 / (it.support + 1);
    const cr = cumulative(r);
    // Pull the candidate's points toward the new observation.
    for (const p of it.pts) {
      const q = projectOnPolyline(p[0], p[1], r, cr);
      if (q.d <= NEAR) { p[0] += (q.x - p[0]) * w; p[1] += (q.y - p[1]) * w; }
    }
    // Extend at either end where the new run goes further.
    const ci = cumulative(it.pts);
    const near = r.map((p) => projectOnPolyline(p[0], p[1], it.pts, ci).d <= NEAR);
    const i0 = near.indexOf(true), i1 = near.lastIndexOf(true);
    if (i0 < 0) return;
    const head = r.slice(0, i0), tail = r.slice(i1 + 1);
    const s = it.pts[0];
    const startsAtHead = Math.hypot(r[i0][0] - s[0], r[i0][1] - s[1]) < Math.hypot(r[i1][0] - s[0], r[i1][1] - s[1]);
    let pts = it.pts;
    if (startsAtHead) pts = [...head, ...pts, ...tail];
    else pts = [...tail.slice().reverse(), ...pts, ...head.slice().reverse()];
    it.pts = resample(pts, STEP);
    it.len = polylineLength(it.pts);
  }

  ready() { return this.items.filter((it) => it.status === 'candidate' && it.support >= this.minSupport); }

  /** Add a candidate to the graph as a real road. Ends join the nearest road or intersection. */
  promote(it, graph, name) {
    const pts = simplify(it.pts, 1.5).map((p) => [p[0], p[1]]);
    const attach = (p) => {
      const nn = graph.nearestNode(p[0], p[1], 22);
      if (nn) return nn.node.id;
      const ne = graph.nearestEdges(p[0], p[1], 35, 1)[0];
      if (ne) return graph.splitEdge(ne.edge.id, ne.along);
      return graph.addNode(p[0], p[1]);
    };
    const a = attach(pts[0]);
    const b = attach(pts[pts.length - 1]);
    if (a === b) return null;
    const na = graph.nodes.get(a), nb = graph.nodes.get(b);
    pts[0] = [na.x, na.y];
    pts[pts.length - 1] = [nb.x, nb.y];
    it.edgeId = `L${it.id.slice(1)}`;
    it.name = name || it.name || `New road ${it.id.slice(1)}`;
    graph.addEdge({ id: it.edgeId, a, b, pts, name: it.name, cls: 'local', source: 'learned' });
    it.status = 'road';
    it.promotedAt = it.promotedAt || Math.max(0, ...this.items.map((x) => x.promotedAt || 0)) + 1;
    it.roadPts = pts;
    return it.edgeId;
  }

  /** On load: rebuild promoted roads into a fresh base graph, in the order they were added. */
  applyAll(graph) {
    // Rejected roads that had been added are rebuilt and removed again, so intersections they
    // split stay split and learned speeds keep matching their road pieces.
    for (const it of this.items.filter((x) => x.promotedAt).sort((p, q) => p.promotedAt - q.promotedAt)) {
      const saved = { ...it };
      it.status = 'candidate';
      this.promote(it, graph, saved.name);
      it.promotedAt = saved.promotedAt;
      if (saved.status === 'rejected') { if (it.edgeId) graph.removeEdge(it.edgeId); it.status = 'rejected'; }
    }
  }

  rename(id, name, graph) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    it.name = name;
    const e = it.edgeId && graph.edges.get(it.edgeId);
    if (e) e.name = name;
  }

  reject(id, graph) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    if (it.edgeId && graph.edges.has(it.edgeId)) graph.removeEdge(it.edgeId);
    it.status = 'rejected';
  }

  /** After learning again from scratch: bring back names, removals and by-hand additions, matched by place. */
  carryOver(oldItems, graph) {
    for (const old of oldItems) {
      const named = old.name && !/^New road \d+$/.test(old.name);
      const byHand = old.status === 'road' && old.support < this.minSupport;
      if (old.status !== 'rejected' && !named && !byHand) continue;
      const it = this.items.find((x) => x.status !== 'rejected' && this.nearShare(x.pts, old.pts) > 0.5);
      if (!it) continue;
      if (old.status === 'rejected') { this.reject(it.id, graph); continue; }
      if (byHand && it.status === 'candidate') this.promote(it, graph, named ? old.name : undefined);
      if (named) this.rename(it.id, old.name, graph);
    }
  }

  toJSON() {
    return { seq: this.seq, items: this.items.map((it) => ({ ...it, pts: it.pts.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]), roadPts: undefined })) };
  }
  load(o) { this.items = (o?.items || []).map((it) => ({ ...it })); this.seq = o?.seq || this.items.length; }
}
