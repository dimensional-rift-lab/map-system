/**
 * Search over what the app knows: street names, intersections ("Main & Elm"), places from the
 * map file, your saved places, and typed coordinates ("40.01, -99.99").
 */
export class SearchIndex {
  constructor(graph, saved = []) {
    this.graph = graph;
    this.saved = saved;
    this.rebuild();
  }

  rebuild() {
    const streets = new Map();
    for (const e of this.graph.edges.values()) {
      if (!e.name) continue;
      const k = e.name.toLowerCase();
      let s = streets.get(k);
      if (!s) streets.set(k, (s = { name: e.name, len: 0, x: 0, y: 0, w: 0, nodes: new Set(), learned: e.source === 'learned' }));
      const mid = e.pts[Math.floor(e.pts.length / 2)];
      s.len += e.len; s.x += mid[0] * e.len; s.y += mid[1] * e.len; s.w += e.len;
      s.nodes.add(e.a); s.nodes.add(e.b);
    }
    for (const s of streets.values()) { s.x /= s.w || 1; s.y /= s.w || 1; }
    // snap each street's point onto the street itself
    for (const s of streets.values()) {
      let best = null;
      for (const nid of s.nodes) { const n = this.graph.nodes.get(nid); const d = Math.hypot(n.x - s.x, n.y - s.y); if (!best || d < best.d) best = { d, n }; }
      if (best) { s.x = best.n.x; s.y = best.n.y; }
    }
    this.streets = [...streets.values()];
  }

  static norm(s) {
    return s.toLowerCase().replace(/\b(street)\b/g, 'st').replace(/\b(avenue)\b/g, 'ave').replace(/\b(road)\b/g, 'rd').replace(/\b(drive)\b/g, 'dr').replace(/\b(lane)\b/g, 'ln').replace(/\b(boulevard)\b/g, 'blvd').replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  score(name, q) {
    const n = SearchIndex.norm(name);
    if (n === q) return 100;
    if (n.startsWith(q)) return 80;
    const words = q.split(' ');
    if (words.every((w) => n.split(' ').some((x) => x.startsWith(w)))) return 60;
    if (n.includes(q)) return 40;
    return 0;
  }

  search(text, near) {
    const raw = text.trim();
    if (!raw) return [];
    const out = [];
    const coord = /^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(raw);
    if (coord) {
      const [x, y] = this.graph.projection.toXY(+coord[1], +coord[2]);
      out.push({ kind: 'coord', name: `${(+coord[1]).toFixed(5)}, ${(+coord[2]).toFixed(5)}`, sub: 'Coordinates', x, y, score: 200 });
    }
    const q = SearchIndex.norm(raw);
    const inter = q.split(/\s*(?:&|\band\b|\bat\b|\/)\s*/).filter(Boolean);
    if (inter.length === 2) {
      const A = this.streets.filter((s) => this.score(s.name, inter[0]) >= 60), B = this.streets.filter((s) => this.score(s.name, inter[1]) >= 60);
      for (const a of A) for (const b of B) {
        if (a === b) continue;
        for (const nid of a.nodes) if (b.nodes.has(nid)) { const n = this.graph.nodes.get(nid); out.push({ kind: 'intersection', name: `${a.name} & ${b.name}`, sub: 'Intersection', x: n.x, y: n.y, score: 150 }); break; }
      }
    }
    for (const p of this.saved) { const s = this.score(p.name, q); if (s) out.push({ kind: 'saved', name: p.name, sub: 'Saved place', x: p.x, y: p.y, score: s + 30 }); }
    for (const p of this.graph.places || []) { const s = Math.max(this.score(p.name, q), p.addr ? this.score(p.addr, q) - 5 : 0); if (s) out.push({ kind: 'place', name: p.name, sub: p.addr || kindLabel(p.kind), x: p.x, y: p.y, score: s + 5 }); }
    for (const st of this.streets) { const s = this.score(st.name, q); if (s) out.push({ kind: 'street', name: st.name, sub: st.learned ? 'Road learned from your trips' : `Street, ${(st.len / 1609.344).toFixed(1)} mi`, x: st.x, y: st.y, score: s }); }
    if (near) for (const o of out) o.dist = Math.hypot(o.x - near.x, o.y - near.y);
    out.sort((a, b) => b.score - a.score || (a.dist ?? 0) - (b.dist ?? 0));
    const seen = new Set();
    return out.filter((o) => { const k = o.kind + o.name; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
  }
}

function kindLabel(k) { return k ? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Place'; }
