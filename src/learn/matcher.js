import { MinHeap } from '../core/events.js';
import { projectOnPolyline, cumulative, signedOffset } from '../core/geo.js';

/**
 * Hidden-Markov map matcher (in the style of Newson & Krumm): finds the most likely sequence of
 * roads a GPS trace drove, then reports which roads were driven, when, and how far off the
 * map's road lines the GPS points sat. Points far from every road become "off-map runs".
 */
export class MapMatcher {
  constructor(graph, opts = {}) {
    this.graph = graph;
    this.radius = opts.radius ?? 35; // candidate search radius, metres
    this.sigma = opts.sigma ?? 7; // GPS error, metres
    this.beta = opts.beta ?? 8; // route-vs-straight tolerance, metres
    this.minStep = opts.minStep ?? 10; // subsample spacing, metres
    this.offRoad = opts.offRoad ?? 25; // farther than this from every road = off the map
    this.minRun = opts.minRun ?? 60; // off-map run must be at least this long to count
  }

  match(pts) {
    const keep = this.subsample(pts);
    const cands = keep.map((i) => this.graph.nearestEdges(pts[i].x, pts[i].y, this.radius, 5));
    const chosen = new Array(keep.length).fill(null);
    // Run Viterbi over chains of points that have candidates.
    let s = 0;
    while (s < keep.length) {
      if (!cands[s].length) { s++; continue; }
      let e = s;
      while (e + 1 < keep.length && cands[e + 1].length) e++;
      this.viterbi(pts, keep, cands, s, e, chosen);
      s = e + 1;
    }
    const visits = this.visits(pts, keep, chosen);
    const offsets = this.offsets(pts, keep, chosen);
    const offRuns = this.offRoadRuns(pts);
    const matched = chosen.filter(Boolean).length;
    return { visits, offsets, offRuns, matchedShare: keep.length ? matched / keep.length : 0, keep, chosen, points: pts.length };
  }

  subsample(pts) {
    const out = [0];
    for (let i = 1; i < pts.length; i++) {
      const q = pts[out[out.length - 1]];
      if (Math.hypot(pts[i].x - q.x, pts[i].y - q.y) >= this.minStep || i === pts.length - 1) out.push(i);
    }
    return out;
  }

  emission(c) { return -0.5 * (c.d / this.sigma) ** 2; }

  /** Road distance between two candidate positions, with the path, or null. */
  netPath(c1, c2, maxDist) {
    const g = this.graph;
    const e1 = c1.edge, e2 = c2.edge;
    let best = null;
    if (e1.id === e2.id) {
      const dl = c2.along - c1.along;
      if ((dl >= -2 && g.allowed(e1, true)) || (dl <= 2 && g.allowed(e1, false))) best = { d: Math.abs(dl), path: [] , same: true };
    }
    const exits = [];
    if (g.allowed(e1, true)) exits.push({ node: e1.b, cost: e1.len - c1.along });
    if (g.allowed(e1, false)) exits.push({ node: e1.a, cost: c1.along });
    const entries = [];
    if (g.allowed(e2, true)) entries.push({ node: e2.a, cost: c2.along, fwd: true });
    if (g.allowed(e2, false)) entries.push({ node: e2.b, cost: e2.len - c2.along, fwd: false });
    for (const ex of exits) {
      if (best && ex.cost >= best.d) continue;
      const res = this.dijkstra(ex.node, maxDist - ex.cost);
      for (const en of entries) {
        const dn = res.dist.get(en.node);
        if (dn === undefined) continue;
        const total = ex.cost + dn + en.cost;
        if (!best || total < best.d) best = { d: total, from: ex.node, to: en.node, res };
      }
    }
    if (best && !best.same && best.res) {
      const path = [];
      let n = best.to;
      while (n !== best.from) { const p = best.res.prev.get(n); if (!p) break; path.push(p); n = p.from; }
      best.path = path.reverse();
    }
    return best;
  }

  dijkstra(start, maxDist) {
    const key = `${start}|${Math.ceil(maxDist / 50)}`;
    if (this.cache?.has(key)) return this.cache.get(key);
    const g = this.graph, dist = new Map([[start, 0]]), prev = new Map(), heap = new MinHeap(), done = new Set();
    heap.push(0, start);
    while (heap.size) {
      const u = heap.pop(), du = heap.lastKey;
      if (du > maxDist) break;
      if (done.has(u)) continue;
      done.add(u);
      for (const l of g.adj.get(u) || []) {
        if (l.blocked) continue;
        const e = g.edges.get(l.edge), c = du + e.len;
        if (c <= maxDist && (!dist.has(l.to) || c < dist.get(l.to))) { dist.set(l.to, c); prev.set(l.to, { from: u, edge: e, fwd: l.fwd }); heap.push(c, l.to); }
      }
    }
    const res = { dist, prev };
    this.cache?.set(key, res);
    return res;
  }

  viterbi(pts, keep, cands, s, e, chosen) {
    let score = cands[s].map((c) => this.emission(c));
    const back = [];
    const links = [];
    for (let k = s + 1; k <= e; k++) {
      this.cache = new Map();
      const p0 = pts[keep[k - 1]], p1 = pts[keep[k]];
      const dg = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const dt = Math.max(0.5, (p1.t - p0.t) / 1000);
      const maxDist = dg * 2.5 + 150;
      const ns = [], nb = [], nl = [];
      for (const c2 of cands[k]) {
        let bestS = -Infinity, bestI = -1, bestL = null;
        cands[k - 1].forEach((c1, i) => {
          if (score[i] === -Infinity) return;
          const np = this.netPath(c1, c2, maxDist);
          if (!np) return;
          if (np.d / dt > 60) return;
          const tr = -Math.abs(np.d - dg) / this.beta;
          const v = score[i] + tr;
          if (v > bestS) { bestS = v; bestI = i; bestL = np; }
        });
        ns.push(bestS === -Infinity ? -Infinity : bestS + this.emission(c2));
        nb.push(bestI); nl.push(bestL);
      }
      if (ns.every((v) => v === -Infinity)) {
        // Broken chain (e.g. a road missing from the map): finish what we have and restart here.
        this.backtrack(score, back, links, s, k - 1, cands, chosen);
        return this.viterbi(pts, keep, cands, k, e, chosen);
      }
      const mx = Math.max(...ns);
      score = ns.map((v) => v - mx);
      back.push(nb); links.push(nl);
    }
    this.backtrack(score, back, links, s, e, cands, chosen);
  }

  backtrack(score, back, links, s, e, cands, chosen) {
    let bi = score.indexOf(Math.max(...score));
    for (let k = e; k >= s; k--) {
      const c = cands[k][bi];
      chosen[k] = { ...c, link: k > s ? links[k - s - 1][bi] : null };
      if (k > s) bi = back[k - s - 1][bi];
    }
    this.cache = null;
  }

  /** Turn the matched points into "drove this edge from A to B between times T1 and T2". */
  visits(pts, keep, chosen) {
    // Waypoints along the network: [edgeId, along, time]
    const wp = [];
    for (let k = 0; k < keep.length; k++) {
      const c = chosen[k];
      if (!c) { wp.push(null); continue; }
      const t = pts[keep[k]].t;
      const prev = k > 0 ? chosen[k - 1] : null;
      if (prev && c.link && !c.link.same && c.link.path) {
        // Interpolate times at the intersections passed between the two points.
        const tp = pts[keep[k - 1]].t;
        const total = c.link.d || 1;
        let acc = c.link.from === prev.edge.b ? prev.edge.len - prev.along : prev.along;
        const exitAlong = c.link.from === prev.edge.b ? prev.edge.len : 0;
        wp.push([prev.edge, exitAlong, tp + ((t - tp) * acc) / total]);
        for (const step of c.link.path) {
          wp.push([step.edge, step.fwd ? 0 : step.edge.len, tp + ((t - tp) * acc) / total]);
          acc += step.edge.len;
          wp.push([step.edge, step.fwd ? step.edge.len : 0, tp + ((t - tp) * acc) / total]);
        }
        const entryAlong = c.link.to === c.edge.a ? 0 : c.edge.len;
        wp.push([c.edge, entryAlong, tp + ((t - tp) * acc) / total]);
      }
      wp.push([c.edge, c.along, t]);
    }
    // Group consecutive waypoints on the same edge.
    const out = [];
    let cur = null;
    for (const w of wp) {
      if (!w) { if (cur) out.push(cur); cur = null; continue; }
      const [edge, along, t] = w;
      if (cur && cur.edge === edge) { cur.a1 = along; cur.t1 = t; continue; }
      if (cur) out.push(cur);
      cur = { edge, a0: along, t0: t, a1: along, t1: t };
    }
    if (cur) out.push(cur);
    return out.map((v) => ({ edgeId: v.edge.id, edge: v.edge, metres: Math.abs(v.a1 - v.a0), seconds: (v.t1 - v.t0) / 1000, fwd: v.a1 >= v.a0, t0: v.t0, t1: v.t1, share: Math.abs(v.a1 - v.a0) / (v.edge.len || 1) }));
  }

  /** Signed distances of GPS points from the map's original road line, for shape learning. */
  offsets(pts, keep, chosen) {
    const out = [];
    for (let k = 0; k < keep.length; k++) {
      const c = chosen[k];
      if (!c) continue;
      const nextK = k + 1 < keep.length ? keep[k + 1] : keep[k] + 1;
      for (let i = keep[k]; i < nextK && i < pts.length; i++) {
        const e = c.edge, bp = e.basePts;
        const bc = e.baseCum || (e.baseCum = cumulative(bp));
        const px = pts[i].rx ?? pts[i].x, py = pts[i].ry ?? pts[i].y;
        const pr = projectOnPolyline(px, py, bp, bc);
        if (pr.d > this.offRoad + 5) continue;
        if (pr.along < 12 || pr.along > bc[bc.length - 1] - 12) continue; // skip intersections
        const a = bp[pr.seg], b = bp[pr.seg + 1];
        out.push({ edgeId: e.id, along: pr.along, off: signedOffset(px, py, a[0], a[1], b[0], b[1]) });
      }
    }
    return out;
  }

  /** Stretches of the trip that were far from every known road: likely missing roads. */
  offRoadRuns(pts) {
    const runs = [];
    let cur = null;
    const near = (p) => this.graph.nearestEdges(p.x, p.y, this.offRoad, 1).length > 0;
    for (let i = 0; i < pts.length; i++) {
      const off = !near(pts[i]);
      if (off) {
        if (!cur) cur = { i0: i, i1: i };
        cur.i1 = i;
      } else if (cur) { runs.push(cur); cur = null; }
    }
    if (cur) runs.push(cur);
    const out = [];
    for (const r of runs) {
      const a = Math.max(0, r.i0 - 1), b = Math.min(pts.length - 1, r.i1 + 1);
      const seg = pts.slice(a, b + 1).map((p) => [p.x, p.y]);
      let len = 0;
      for (let i = 1; i < seg.length; i++) len += Math.hypot(seg[i][0] - seg[i - 1][0], seg[i][1] - seg[i - 1][1]);
      if (len >= this.minRun && r.i1 - r.i0 >= 3) out.push({ pts: seg, t0: pts[a].t, t1: pts[b].t, len });
    }
    return out;
  }
}
