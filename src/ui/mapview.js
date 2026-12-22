import { ROAD_CLASSES } from '../map/graph.js';

const ROAD_W = { highway: 18, ramp: 10, arterial: 14, collector: 12, local: 9, service: 6 };

/** Reads a CSS custom property so the map follows the page's light and dark colours. */
let probe;
const css = (name) => {
  // Custom properties hold light-dark(...) text, which canvas can't read; let the browser resolve it.
  if (!probe) { probe = document.createElement('i'); probe.style.display = 'none'; document.body.appendChild(probe); }
  probe.style.color = `var(${name})`;
  return getComputedStyle(probe).color;
};

/**
 * Draws the road network and everything on it to a canvas, with drag, pinch and wheel zoom.
 * It only draws; it never changes the map. Taps are reported on the event bus.
 */
export class MapView {
  constructor(canvas, bus) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bus = bus;
    this.cx = 0; this.cy = 0; this.scale = 0.3; this.rot = 0;
    this.layers = { speeds: false, learned: true, traces: true };
    this.overlay = { route: null, pins: [], pos: null, trace: null, along: 0, candidates: [] };
    this.follow = false;
    this.dirty = true;
    this.speedDate = new Date();
    this.pointers = new Map();
    this.bindInput();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    const loop = () => { if (this.dirty) { this.dirty = false; this.draw(); } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  setWorld(graph, learner) { this.graph = graph; this.learner = learner; this.fit(); }

  /** Keep a moving position in view: 'nav' turns the map to the heading, 'locate' keeps north up. */
  startFollow(mode, scale) { this.follow = mode; this.rot = mode === 'nav' ? this.rot : 0; if (scale) this.scale = scale; this.bus.emit('map:follow', true); this.dirty = true; }
  stopFollow() { if (!this.follow) return; this.follow = false; this.bus.emit('map:follow', false); this.dirty = true; }
  redraw() { this.dirty = true; }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    this.w = r.width; this.h = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    this.dirty = true;
  }

  fit(b) {
    b = b || this.graph.bounds();
    if (!Number.isFinite(b.x0)) return;
    const pad = 18;
    this.cx = (b.x0 + b.x1) / 2; this.cy = (b.y0 + b.y1) / 2;
    const s = Math.min((this.w - pad * 2) / Math.max(50, b.x1 - b.x0), (this.h * 0.62 - pad) / Math.max(50, b.y1 - b.y0));
    this.scale = Math.max(0.005, Math.min(8, s));
    this.cy -= (this.h * 0.12) / this.scale; // leave room for the bottom panel
    this.rot = 0;
    this.dirty = true;
  }

  centerOn(x, y, scale) { this.cx = x; this.cy = y; if (scale) this.scale = scale; this.dirty = true; }

  toScreen(x, y) {
    const dx = (x - this.cx) * this.scale, dy = (y - this.cy) * this.scale;
    const c = Math.cos(this.rot), s = Math.sin(this.rot);
    return [this.w / 2 + dx * c - dy * s, this.anchorY() - (dx * s + dy * c)];
  }
  toWorld(sx, sy) {
    const dx = sx - this.w / 2, dy = this.anchorY() - sy;
    const c = Math.cos(-this.rot), s = Math.sin(-this.rot);
    return [this.cx + (dx * c - dy * s) / this.scale, this.cy + (dx * s + dy * c) / this.scale];
  }
  anchorY() { return this.follow === 'nav' ? this.h * 0.68 : this.h / 2; }

  viewBox() {
    const corners = [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]].map(([x, y]) => this.toWorld(x, y));
    return { x0: Math.min(...corners.map((c) => c[0])), y0: Math.min(...corners.map((c) => c[1])), x1: Math.max(...corners.map((c) => c[0])), y1: Math.max(...corners.map((c) => c[1])) };
  }

  zoomAt(sx, sy, f) {
    const [wx, wy] = this.toWorld(sx, sy);
    this.scale = Math.max(0.005, Math.min(12, this.scale * f));
    const [nx, ny] = this.toWorld(sx, sy);
    this.cx += wx - nx; this.cy += wy - ny;
    this.dirty = true;
  }

  bindInput() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY, x0: e.offsetX, y0: e.offsetY, t0: performance.now() });
      if (this.pointers.size === 2) this.pinch = this.pinchState();
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.offsetX - p.x, dy = e.offsetY - p.y;
      p.x = e.offsetX; p.y = e.offsetY;
      if (this.pointers.size === 1) {
        if (Math.hypot(p.x - p.x0, p.y - p.y0) > 6) { if (this.follow) this.stopFollow(); p.moved = true; }
        const [ax, ay] = this.toWorld(p.x - dx, p.y - dy), [bx, by] = this.toWorld(p.x, p.y);
        this.cx -= bx - ax; this.cy -= by - ay;
        this.dirty = true;
      } else if (this.pointers.size === 2 && this.pinch) {
        const now = this.pinchState();
        this.zoomAt(now.mx, now.my, now.d / this.pinch.d);
        this.pinch = now;
        for (const q of this.pointers.values()) q.moved = true;
      }
    });
    const end = (e) => {
      const p = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (p && !p.moved && performance.now() - p.t0 < 400) {
        const now = performance.now();
        if (this.lastTap && now - this.lastTap.t < 300 && Math.hypot(this.lastTap.x - p.x, this.lastTap.y - p.y) < 30) { this.zoomAt(p.x, p.y, 2); this.lastTap = null; clearTimeout(this.tapTimer); return; }
        this.lastTap = { t: now, x: p.x, y: p.y };
        const [wx, wy] = this.toWorld(p.x, p.y);
        clearTimeout(this.tapTimer);
        this.tapTimer = setTimeout(() => this.bus.emit('map:tap', { x: wx, y: wy, sx: p.x, sy: p.y }), 280);
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  }

  pinchState() {
    const [a, b] = [...this.pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }

  /** Keep the car in view, heading up, while navigating. */
  followPos(pos, heading) {
    if (!this.follow) return;
    this.cx = pos[0]; this.cy = pos[1];
    if (this.follow === 'nav' && heading != null && Number.isFinite(heading)) {
      const target = (heading * Math.PI) / 180;
      let d = target - this.rot;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.rot += d * 0.35;
    }
    this.dirty = true;
  }

  colors() {
    if (!this._c || this._cTheme !== document.documentElement.dataset.theme + matchMedia('(prefers-color-scheme: dark)').matches) {
      this._cTheme = document.documentElement.dataset.theme + matchMedia('(prefers-color-scheme: dark)').matches;
      this._c = {
        ground: css('--map-ground'), casing: css('--map-casing'), local: css('--map-local'), arterial: css('--map-arterial'),
        highway: css('--map-highway'), label: css('--map-label'), halo: css('--map-ground'), learned: css('--accent'), route: css('--route'),
        trace: css('--trace'), block: css('--map-block'), place: css('--ink-2'),
      };
    }
    return this._c;
  }

  path(ctx, pts) {
    ctx.beginPath();
    pts.forEach((p, i) => { const [x, y] = this.toScreen(p[0], p[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
  }

  speedColor(edge) {
    const l = this.learner?.speeds.obs.get(edge.id);
    if (!l) return null;
    const ratio = this.learner.speeds.speedFor(edge, this.speedDate) / this.learner.speeds.defaultSpeed(edge);
    const t = Math.max(0, Math.min(1, (ratio - 0.35) / 0.9));
    const h = 4 + t * 120;
    return `hsl(${h} 78% 46%)`;
  }

  draw() {
    const ctx = this.ctx, C = this.colors();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (!this.graph) return;
    // With a real map picture underneath, only what the app knows better is drawn on top.
    this.movePictures();
    const onPicture = !!this.pictures?.visible;
    if (!onPicture) { ctx.fillStyle = C.ground; ctx.fillRect(0, 0, this.w, this.h); }
    const vb = this.viewBox();
    const seen = new Set(), edges = [];
    this.graph.index.query(vb.x0, vb.y0, vb.x1, vb.y1, (id) => { if (!seen.has(id)) { seen.add(id); const e = this.graph.edges.get(id); if (e) edges.push(e); } });
    const minRank = this.scale < 0.012 ? 4 : this.scale < 0.025 ? 3 : this.scale < 0.05 ? 2 : 0;
    const reshaped = (e) => e.source === 'base' && e.pts !== e.basePts;
    const special = (e) => (this.layers.learned && (e.source === 'learned' || reshaped(e))) || (this.layers.speeds && this.learner?.speeds.obs.has(e.id));
    const vis = edges.filter((e) => (onPicture ? special(e) : (ROAD_CLASSES[e.cls]?.rank ?? 2) >= minRank || e.source === 'learned'));
    vis.sort((a, b) => (ROAD_CLASSES[a.cls]?.rank ?? 2) - (ROAD_CLASSES[b.cls]?.rank ?? 2));
    const wpx = (e) => Math.max(e.cls === 'service' ? 1.2 : 1.8, Math.min(26, (ROAD_W[e.cls] || 9) * this.scale * (this.scale < 0.4 ? 1.6 : 1)));
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // map's original line where the app has learned a better shape
    if (this.layers.learned) {
      ctx.setLineDash([4, 5]); ctx.strokeStyle = C.trace; ctx.lineWidth = 1.5;
      for (const e of vis) if (e.pts !== e.basePts && e.source === 'base') { this.path(ctx, e.basePts); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    for (const e of vis) { this.path(ctx, e.pts); ctx.strokeStyle = C.casing; ctx.lineWidth = wpx(e) + 2.5; ctx.stroke(); }
    for (const e of vis) {
      this.path(ctx, e.pts);
      let col = e.cls === 'highway' || e.cls === 'ramp' ? C.highway : e.cls === 'arterial' ? C.arterial : C.local;
      if (this.layers.speeds) col = this.speedColor(e) || col;
      if (this.layers.learned && (e.source === 'learned' || (onPicture && reshaped(e) && !this.layers.speeds))) col = C.learned;
      ctx.strokeStyle = col; ctx.lineWidth = wpx(e); ctx.stroke();
    }
    // candidate roads not yet added
    if (this.layers.learned && this.learner) {
      ctx.setLineDash([7, 6]); ctx.strokeStyle = C.learned; ctx.lineWidth = 3;
      for (const it of this.learner.roads.items) if (it.status === 'candidate') { this.path(ctx, it.pts); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    // selected trip
    const tr = this.overlay.trace;
    if (tr && this.layers.traces) {
      ctx.fillStyle = C.trace;
      for (const p of tr.raw) { const [x, y] = this.toScreen(p[0], p[1]); ctx.fillRect(x - 1.5, y - 1.5, 3, 3); }
      ctx.strokeStyle = C.route; ctx.globalAlpha = 0.55; ctx.lineWidth = 3;
      for (const piece of tr.clean) { this.path(ctx, piece); ctx.stroke(); }
      ctx.globalAlpha = 1;
    }
    // route
    const r = this.overlay.route;
    if (r) {
      this.path(ctx, r.pts); ctx.strokeStyle = C.casing; ctx.lineWidth = 11; ctx.stroke();
      this.path(ctx, r.pts); ctx.strokeStyle = C.route; ctx.lineWidth = 7; ctx.stroke();
    }
    this.drawLabels(ctx, onPicture ? vis.filter((e) => e.source === 'learned') : vis, C);
    if (!onPicture) this.drawPlaces(ctx, vb, C);
    for (const p of this.overlay.pins) this.drawPin(ctx, p, C);
    if (this.overlay.pos) this.drawPos(ctx, this.overlay.pos, C);
  }

  movePictures() {
    if (!this.pictures?.wanted) return;
    const [lat, lon] = this.graph.projection.toLatLon(...this.toWorld(this.w / 2, this.h / 2));
    this.pictures.setCamera({ lat, lon, pxPerMetre: this.scale, rotation: this.rot });
  }

  drawLabels(ctx, edges, C) {
    if (this.scale < 0.12) return;
    const taken = new Set();
    ctx.font = '600 12px Figtree, system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const named = edges.filter((e) => e.name && e.len * this.scale > 70).sort((a, b) => (ROAD_CLASSES[b.cls]?.rank ?? 0) - (ROAD_CLASSES[a.cls]?.rank ?? 0));
    for (const e of named) {
      const w = ctx.measureText(e.name).width;
      if (e.len * this.scale < w + 24) continue;
      const mid = Math.floor(e.pts.length / 2);
      const a = e.pts.length === 2 ? e.pts[0] : e.pts[mid - 1], b = e.pts.length === 2 ? e.pts[1] : e.pts[mid];
      const [ax, ay] = this.toScreen(a[0], a[1]), [bx, by] = this.toScreen(b[0], b[1]);
      const mx = e.pts.length === 2 ? (ax + bx) / 2 : bx, my = e.pts.length === 2 ? (ay + by) / 2 : by;
      if (mx < 0 || my < 0 || mx > this.w || my > this.h) continue;
      const k = `${Math.round(mx / 90)},${Math.round(my / 40)}`;
      if (taken.has(k)) continue;
      taken.add(k);
      let ang = Math.atan2(by - ay, bx - ax);
      if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
      ctx.save(); ctx.translate(mx, my); ctx.rotate(ang);
      ctx.lineWidth = 3.5; ctx.strokeStyle = C.halo; ctx.strokeText(e.name, 0, 0);
      ctx.fillStyle = e.source === 'learned' ? C.learned : C.label; ctx.fillText(e.name, 0, 0);
      ctx.restore();
    }
  }

  drawPlaces(ctx, vb, C) {
    if (this.scale < 0.25 || !this.graph.places?.length) return;
    ctx.font = '500 12px Figtree, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let n = 0;
    for (const p of this.graph.places) {
      if (p.x < vb.x0 || p.x > vb.x1 || p.y < vb.y0 || p.y > vb.y1) continue;
      if (++n > 60) break;
      const [x, y] = this.toScreen(p.x, p.y);
      ctx.fillStyle = C.place; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = C.halo; ctx.strokeText(p.name, x + 7, y); ctx.fillStyle = C.place; ctx.fillText(p.name, x + 7, y);
    }
  }

  drawPin(ctx, p, C) {
    const [x, y] = this.toScreen(p.x, p.y);
    ctx.fillStyle = p.kind === 'start' ? '#1f9d55' : p.kind === 'stop' ? '#7c3aed' : p.kind === 'tap' ? C.label : '#d92d20';
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x, y - 14, 10, 0, Math.PI * 2); ctx.moveTo(x - 6, y - 7); ctx.lineTo(x, y); ctx.lineTo(x + 6, y - 7); ctx.fill(); ctx.stroke();
    if (p.label) { ctx.fillStyle = '#fff'; ctx.font = '700 11px Figtree, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.label, x, y - 14); }
  }

  drawPos(ctx, pos, C) {
    const [x, y] = this.toScreen(pos.x, pos.y);
    if (pos.acc) { ctx.fillStyle = C.route; ctx.globalAlpha = 0.14; ctx.beginPath(); ctx.arc(x, y, Math.max(8, pos.acc * this.scale), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
    ctx.save(); ctx.translate(x, y);
    const h = pos.heading != null && Number.isFinite(pos.heading) ? (pos.heading * Math.PI) / 180 - this.rot : null;
    ctx.fillStyle = C.route; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    if (h == null) { ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    else { ctx.rotate(h); ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(10, 10); ctx.lineTo(0, 5); ctx.lineTo(-10, 10); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    ctx.restore();
  }
}
