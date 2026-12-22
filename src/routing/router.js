import { MinHeap } from '../core/events.js';
import { slice } from '../core/geo.js';

const VMAX = 36; // m/s, upper bound used by the A* heuristic

/**
 * Fastest-route search on the road graph. Travel time per edge comes from a speed model,
 * so routes get better as the app learns real speeds.
 */
export class Router {
  constructor(graph, speedModel) {
    this.graph = graph;
    this.speeds = speedModel;
  }

  /** Snap a point to the nearest drivable road piece. */
  snap(x, y, radius = 400) {
    const c = this.graph.nearestEdges(x, y, radius, 1)[0];
    return c ? { edge: c.edge, along: c.along, x: c.x, y: c.y, d: c.d } : null;
  }

  edgeTime(edge, depart, len = edge.len) {
    return len / this.speeds.speedFor(edge, depart);
  }

  /** Fastest route between two points (metres). Returns null when no road connects them. */
  route(from, to, { depart = new Date() } = {}) {
    const g = this.graph;
    const s = from.edge ? from : this.snap(from.x, from.y);
    const t = to.edge ? to : this.snap(to.x, to.y);
    if (!s || !t) return null;
    const vs = this.speeds.speedFor(s.edge, depart), vt = this.speeds.speedFor(t.edge, depart);

    let best = { cost: Infinity, legs: null };
    if (s.edge.id === t.edge.id) {
      const fwd = t.along >= s.along;
      if (g.allowed(s.edge, fwd)) best = { cost: Math.abs(t.along - s.along) / vs, legs: [{ edge: s.edge, fwd, from: s.along, to: t.along }] };
    }

    const targets = new Map(); // node -> {cost, fwd}
    if (g.allowed(t.edge, true)) targets.set(t.edge.a, { cost: t.along / vt, fwd: true });
    if (g.allowed(t.edge, false)) {
      const c = (t.edge.len - t.along) / vt, cur = targets.get(t.edge.b);
      if (!cur || c < cur.cost) targets.set(t.edge.b, { cost: c, fwd: false });
    }
    const tx = t.x, ty = t.y;
    const h = (n) => Math.hypot(n.x - tx, n.y - ty) / VMAX;

    const gScore = new Map(), prev = new Map(), heap = new MinHeap();
    const start = (node, cost, fwd) => {
      if (!gScore.has(node) || cost < gScore.get(node)) {
        gScore.set(node, cost);
        prev.set(node, { start: true, fwd });
        heap.push(cost + h(g.nodes.get(node)), node);
      }
    };
    if (g.allowed(s.edge, true)) start(s.edge.b, (s.edge.len - s.along) / vs, true);
    if (g.allowed(s.edge, false)) start(s.edge.a, s.along / vs, false);

    const done = new Set();
    let bestNode = null;
    while (heap.size) {
      const u = heap.pop();
      if (heap.lastKey >= best.cost) break;
      if (done.has(u)) continue;
      done.add(u);
      const gu = gScore.get(u);
      const tg = targets.get(u);
      if (tg && gu + tg.cost < best.cost) { best = { cost: gu + tg.cost, legs: null }; bestNode = u; }
      for (const l of g.adj.get(u) || []) {
        if (l.blocked) continue;
        const e = g.edges.get(l.edge);
        const c = gu + this.edgeTime(e, depart);
        if (!gScore.has(l.to) || c < gScore.get(l.to)) {
          gScore.set(l.to, c);
          prev.set(l.to, { from: u, edge: e, fwd: l.fwd });
          heap.push(c + h(g.nodes.get(l.to)), l.to);
        }
      }
    }

    let legs = best.legs;
    if (!legs && bestNode) {
      const mid = [];
      let n = bestNode, p = prev.get(n);
      while (p && !p.start) { mid.push({ edge: p.edge, fwd: p.fwd, from: p.fwd ? 0 : p.edge.len, to: p.fwd ? p.edge.len : 0 }); n = p.from; p = prev.get(n); }
      mid.reverse();
      const sf = p.fwd;
      const first = { edge: s.edge, fwd: sf, from: s.along, to: sf ? s.edge.len : 0 };
      const tf = targets.get(bestNode).fwd;
      const last = { edge: t.edge, fwd: tf, from: tf ? 0 : t.edge.len, to: t.along };
      legs = [first, ...mid, last].filter((l) => Math.abs(l.to - l.from) > 0.01 || l === first);
    }
    if (!legs) return null;
    return this.build(legs, depart, s, t);
  }

  /** Turn a list of edge traversals into a route with shape, distance, time and per-leg timing. */
  build(legs, depart, s, t) {
    const pts = [];
    let distance = 0, duration = 0;
    const timed = [];
    for (const l of legs) {
      const seg = slice(l.edge.pts, l.from, l.to, l.edge.cum);
      const len = Math.abs(l.to - l.from);
      const time = this.edgeTime(l.edge, depart, len);
      timed.push({ ...l, len, time, startAlong: distance, startTime: duration });
      distance += len; duration += time;
      for (const p of seg) {
        const q = pts[pts.length - 1];
        if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05) pts.push(p);
      }
    }
    if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1]]);
    return { legs: timed, pts, distance, duration, depart, start: s, end: t };
  }

  /** Route through several stops in the order given. */
  routeVia(points, opts = {}) {
    const parts = [];
    let depart = opts.depart || new Date();
    for (let i = 1; i < points.length; i++) {
      const r = this.route(points[i - 1], points[i], { depart });
      if (!r) return null;
      parts.push(r);
      depart = new Date(depart.getTime() + r.duration * 1000);
    }
    if (parts.length === 1) return parts[0];
    const legs = [];
    const stops = [];
    for (const p of parts) { legs.push(...p.legs.map((l) => ({ ...l }))); stops.push(legs.length); }
    const r = this.build(legs, opts.depart || new Date(), parts[0].start, parts[parts.length - 1].end);
    r.stopLegIndex = stops; // leg index right after each stop
    return r;
  }

  /** Shortest road distance (metres) from a node to nearby nodes, respecting one-way streets. */
  distancesFrom(nodeId, maxDist) {
    const g = this.graph, dist = new Map([[nodeId, 0]]), heap = new MinHeap();
    heap.push(0, nodeId);
    const done = new Set();
    while (heap.size) {
      const u = heap.pop();
      const du = heap.lastKey;
      if (du > maxDist) break;
      if (done.has(u)) continue;
      done.add(u);
      for (const l of g.adj.get(u) || []) {
        if (l.blocked) continue;
        const e = g.edges.get(l.edge);
        const c = du + e.len;
        if (c <= maxDist && (!dist.has(l.to) || c < dist.get(l.to))) { dist.set(l.to, c); heap.push(c, l.to); }
      }
    }
    return dist;
  }
}
