import { cumulative, pointAt, projectOnSegment, slice, polylineLength } from '../core/geo.js';

/** Road classes: default speed (km/h) used until the app has learned a road's real speed. */
export const ROAD_CLASSES = {
  highway:   { kph: 95, rank: 5, label: 'Highway' },
  ramp:      { kph: 55, rank: 4, label: 'Ramp' },
  arterial:  { kph: 55, rank: 4, label: 'Main road' },
  collector: { kph: 45, rank: 3, label: 'Connector road' },
  local:     { kph: 35, rank: 2, label: 'Local street' },
  service:   { kph: 20, rank: 1, label: 'Service road' },
};

/** Spatial hash of edge segments for fast "what road is near this point" queries. */
export class GridIndex {
  constructor(cell = 100) { this.cell = cell; this.cells = new Map(); this.byEdge = new Map(); }
  key(cx, cy) { return cx * 100003 + cy; }
  insertEdge(edge) {
    const keys = new Set();
    const c = this.cell, p = edge.pts;
    for (let i = 1; i < p.length; i++) {
      const x0 = Math.floor(Math.min(p[i - 1][0], p[i][0]) / c), x1 = Math.floor(Math.max(p[i - 1][0], p[i][0]) / c);
      const y0 = Math.floor(Math.min(p[i - 1][1], p[i][1]) / c), y1 = Math.floor(Math.max(p[i - 1][1], p[i][1]) / c);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const k = this.key(cx, cy);
        let arr = this.cells.get(k);
        if (!arr) this.cells.set(k, (arr = []));
        arr.push(edge.id, i - 1);
        keys.add(k);
      }
    }
    this.byEdge.set(edge.id, keys);
  }
  removeEdge(id) {
    for (const k of this.byEdge.get(id) || []) {
      const arr = this.cells.get(k);
      if (!arr) continue;
      const out = [];
      for (let i = 0; i < arr.length; i += 2) if (arr[i] !== id) out.push(arr[i], arr[i + 1]);
      if (out.length) this.cells.set(k, out); else this.cells.delete(k);
    }
    this.byEdge.delete(id);
  }
  /** Calls fn(edgeId, segIdx) for each segment in cells overlapping the box. */
  query(x0, y0, x1, y1, fn) {
    const c = this.cell;
    for (let cx = Math.floor(x0 / c); cx <= Math.floor(x1 / c); cx++)
      for (let cy = Math.floor(y0 / c); cy <= Math.floor(y1 / c); cy++) {
        const arr = this.cells.get(this.key(cx, cy));
        if (arr) for (let i = 0; i < arr.length; i += 2) fn(arr[i], arr[i + 1]);
      }
  }
}

/** The road network: nodes (intersections) joined by edges (road pieces with a shape). */
export class RoadGraph {
  constructor(projection, meta = {}) {
    this.projection = projection;
    this.meta = { name: 'Map', mapId: 'map', ...meta };
    this.nodes = new Map();
    this.edges = new Map();
    this.adj = new Map();
    this.index = new GridIndex(100);
    this.places = []; // {name, kind, x, y}
    this.splitListeners = [];
    this.seq = 0;
  }

  addNode(x, y, id) {
    id = id ?? `n${++this.seq}`;
    this.nodes.set(id, { id, x, y });
    if (!this.adj.has(id)) this.adj.set(id, []);
    return id;
  }

  addEdge(e) {
    const id = e.id ?? `e${++this.seq}`;
    const edge = {
      id, a: e.a, b: e.b, pts: e.pts, basePts: e.basePts || e.pts,
      name: e.name || '', cls: e.cls || 'local', oneway: !!e.oneway,
      source: e.source || 'base', limit: e.limit || null,
    };
    edge.cum = cumulative(edge.pts);
    edge.len = edge.cum[edge.cum.length - 1];
    this.edges.set(id, edge);
    this.adj.get(edge.a).push({ edge: id, to: edge.b, fwd: true });
    if (!edge.oneway) this.adj.get(edge.b).push({ edge: id, to: edge.a, fwd: false });
    else this.adj.get(edge.b).push({ edge: id, to: edge.a, fwd: false, blocked: true });
    this.index.insertEdge(edge);
    return edge;
  }

  removeEdge(id) {
    const e = this.edges.get(id);
    if (!e) return;
    this.index.removeEdge(id);
    for (const n of [e.a, e.b]) this.adj.set(n, (this.adj.get(n) || []).filter((l) => l.edge !== id));
    this.edges.delete(id);
  }

  /** Replace an edge's drawn/matched shape (used by shape learning). Endpoints stay attached. */
  setGeometry(id, pts) {
    const e = this.edges.get(id);
    if (!e) return;
    this.index.removeEdge(id);
    e.pts = pts;
    e.cum = cumulative(pts);
    e.len = e.cum[e.cum.length - 1];
    this.index.insertEdge(e);
  }

  /** Can you drive this edge in the given direction? */
  allowed(edge, fwd) { return fwd || !edge.oneway; }

  /** Nearby road pieces, best match per edge, sorted by distance. */
  nearestEdges(x, y, radius, limit = 8) {
    const best = new Map();
    this.index.query(x - radius, y - radius, x + radius, y + radius, (eid, si) => {
      const e = this.edges.get(eid);
      if (!e) return;
      const a = e.pts[si], b = e.pts[si + 1];
      const p = projectOnSegment(x, y, a[0], a[1], b[0], b[1]);
      if (p.d > radius) return;
      const cur = best.get(eid);
      if (!cur || p.d < cur.d) {
        best.set(eid, { edge: e, d: p.d, x: p.x, y: p.y, seg: si, along: e.cum[si] + p.t * (e.cum[si + 1] - e.cum[si]) });
      }
    });
    return [...best.values()].sort((p, q) => p.d - q.d).slice(0, limit);
  }

  nearestNode(x, y, radius) {
    let best = null;
    for (const c of this.nearestEdges(x, y, radius, 6)) {
      for (const nid of [c.edge.a, c.edge.b]) {
        const n = this.nodes.get(nid);
        const d = Math.hypot(n.x - x, n.y - y);
        if (d <= radius && (!best || d < best.d)) best = { node: n, d };
      }
    }
    return best;
  }

  /** Split an edge at a distance along it, returning the new node id. Listeners can move learned data. */
  splitEdge(id, along) {
    const e = this.edges.get(id);
    if (!e) return null;
    if (along < 1) return e.a;
    if (along > e.len - 1) return e.b;
    const [x, y] = pointAt(e.pts, along, e.cum);
    const nid = this.addNode(x, y);
    const baseCum = cumulative(e.basePts);
    const baseTotal = baseCum[baseCum.length - 1];
    const baseAlong = (along / (e.len || 1)) * baseTotal;
    const common = { name: e.name, cls: e.cls, oneway: e.oneway, source: e.source, limit: e.limit };
    const p1 = slice(e.pts, 0, along, e.cum), p2 = slice(e.pts, along, e.len, e.cum);
    const b1 = slice(e.basePts, 0, baseAlong, baseCum), b2 = slice(e.basePts, baseAlong, baseTotal, baseCum);
    this.removeEdge(id);
    const e1 = this.addEdge({ ...common, id: `${id}~a`, a: e.a, b: nid, pts: p1, basePts: b1 });
    const e2 = this.addEdge({ ...common, id: `${id}~b`, a: nid, b: e.b, pts: p2, basePts: b2 });
    for (const fn of this.splitListeners) fn({ oldId: id, parts: [e1.id, e2.id], at: along, len: e.len, baseAt: baseAlong, baseLen: baseTotal });
    return nid;
  }

  onSplit(fn) { this.splitListeners.push(fn); }

  bounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of this.nodes.values()) {
      if (n.x < x0) x0 = n.x; if (n.y < y0) y0 = n.y;
      if (n.x > x1) x1 = n.x; if (n.y > y1) y1 = n.y;
    }
    return { x0, y0, x1, y1 };
  }

  totalLength(filter = () => true) {
    let s = 0;
    for (const e of this.edges.values()) if (filter(e)) s += e.len;
    return s;
  }

  /** Compact JSON (base edges only by default) for caching an imported map. */
  toJSON() {
    const r = (v) => Math.round(v * 10) / 10;
    return {
      v: 1, meta: this.meta, projection: this.projection.toJSON(),
      nodes: [...this.nodes.values()].map((n) => [n.id, r(n.x), r(n.y)]),
      edges: [...this.edges.values()].filter((e) => e.source === 'base').map((e) => [
        e.id, e.a, e.b, e.basePts.map((p) => [r(p[0]), r(p[1])]), e.name, e.cls, e.oneway ? 1 : 0, e.limit || 0,
      ]),
      places: this.places,
    };
  }

  static fromJSON(o, Projection) {
    const g = new RoadGraph(Projection.fromJSON(o.projection), o.meta);
    for (const [id, x, y] of o.nodes) g.addNode(x, y, id);
    for (const [id, a, b, pts, name, cls, ow, limit] of o.edges) g.addEdge({ id, a, b, pts, name, cls, oneway: !!ow, limit: limit || null });
    g.places = o.places || [];
    let m = 0;
    for (const id of [...g.nodes.keys(), ...g.edges.keys()]) { const k = /^[ne](\d+)$/.exec(id); if (k) m = Math.max(m, +k[1]); }
    g.seq = m + 1;
    return g;
  }
}

export { polylineLength };
