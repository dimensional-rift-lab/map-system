import { ROAD_CLASSES } from '../map/graph.js';
import { cumulative, slice } from '../core/geo.js';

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
    this.covered = 0; // px at the bottom hidden by the panel; the centre is the middle of what is left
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
  startFollow(mode, scale) {
    this.follow = mode;
    this.ownZoom = false;
    if (mode !== 'nav') this.rot = 0;
    if (scale) this.scale = scale;
    const p = this.overlay.pos;
    if (p) { this.cx = p.x; this.cy = p.y; }
    this.bus.emit('map:follow', true);
    this.dirty = true;
  }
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

  /** Show a box as large as fits in the part of the map that is not covered. */
  fit(b, { most = 8 } = {}) {
    b = b || this.graph.bounds();
    if (!Number.isFinite(b.x0)) return;
    const side = Math.min(64, this.w * 0.14), room = Math.max(120, this.h - this.covered); // clear of the map buttons and pins
    this.cx = (b.x0 + b.x1) / 2; this.cy = (b.y0 + b.y1) / 2;
    const s = Math.min((this.w - side * 2) / Math.max(50, b.x1 - b.x0), (room - Math.min(130, room * 0.34)) / Math.max(50, b.y1 - b.y0));
    this.scale = Math.max(0.005, Math.min(most, s));
    this.rot = 0;
    this.dirty = true;
  }

  /** The panel hides this many px at the bottom. */
  setCovered(px) { const v = Math.min(px, this.h * 0.75); if (v === this.covered) return; this.covered = v; this.dirty = true; }

  /** Move only as far as needed to bring a spot out from under the edges, the buttons or the panel. */
  reveal(x, y) {
    const [sx, sy] = this.toScreen(x, y), low = this.h - this.covered;
    const dx = sx < 40 ? sx - 40 : sx > this.w - 80 ? sx - this.w + 80 : 0, dy = sy < 90 ? sy - 90 : sy > low - 60 ? sy - low + 60 : 0;
    if (!dx && !dy) return;
    this.stopFollow();
    [this.cx, this.cy] = this.toWorld(this.w / 2 + dx, this.anchorY() + dy);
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
  anchorY() { return (this.h - this.covered) * (this.driving ? 0.74 : 0.5); }
  /** The driving view sits low on the screen, to show more road ahead, and stays so when dragged. */
  get driving() { return !!this.overlay.pos?.driving; }

  viewBox() {
    const corners = [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]].map(([x, y]) => this.toWorld(x, y));
    return { x0: Math.min(...corners.map((c) => c[0])), y0: Math.min(...corners.map((c) => c[1])), x1: Math.max(...corners.map((c) => c[0])), y1: Math.max(...corners.map((c) => c[1])) };
  }

  zoomBy(f) { this.zoomAt(this.w / 2, this.anchorY(), f); }
  zoomAt(sx, sy, f) {
    this.ownZoom = true;
    const [wx, wy] = this.toWorld(sx, sy);
    this.scale = Math.max(0.005, Math.min(12, this.scale * f));
    const [nx, ny] = this.toWorld(sx, sy);
    this.cx += wx - nx; this.cy += wy - ny;
    this.dirty = true;
  }

  bindInput() {
    const c = this.canvas;
    c.addEventListener('keydown', (e) => {
      const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (move) { this.stopFollow(); [this.cx, this.cy] = this.toWorld(this.w / 2 + move[0] * 90, this.anchorY() + move[1] * 90); this.dirty = true; } else if (e.key === '+' || e.key === '=') this.zoomBy(1.5); else if (e.key === '-') this.zoomBy(1 / 1.5); else return;
      e.preventDefault();
    });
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
  followPos(pos, heading, speed) {
    if (!this.follow) return;
    this.cx = pos[0]; this.cy = pos[1];
    // The faster the drive, the more road ahead is worth seeing, unless the driver chose a zoom.
    if (this.follow === 'nav' && !this.ownZoom && speed != null) this.scale += ((speed > 24 ? 0.7 : speed > 15 ? 1 : 1.5) - this.scale) * 0.12;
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
        highway: css('--map-highway'), label: css('--map-label'), halo: css('--map-ground'), learned: css('--learned'), route: css('--route'),
        trace: css('--trace'), place: css('--ink-2'), panel: css('--panel'),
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
    // Over a picture the frame can end up empty, and Chrome may then keep showing the last one: one invisible dot prevents that.
    if (onPicture) { ctx.fillStyle = 'rgba(0,0,0,.01)'; ctx.fillRect(0, 0, 1, 1); } else { ctx.fillStyle = C.ground; ctx.fillRect(0, 0, this.w, this.h); }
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
      const wide = this.driving ? 12 : 8, ahead = this.overlay.along > 1 ? this.rest(r, this.overlay.along) : r.pts;
      if (ahead !== r.pts) { this.path(ctx, r.pts); ctx.strokeStyle = C.trace; ctx.globalAlpha = 0.5; ctx.lineWidth = wide; ctx.stroke(); ctx.globalAlpha = 1; }
      this.path(ctx, ahead); ctx.strokeStyle = '#fff'; ctx.lineWidth = wide + 4; ctx.stroke();
      this.path(ctx, ahead); ctx.strokeStyle = C.route; ctx.lineWidth = wide; ctx.stroke();
    }
    const taken = onPicture ? [] : this.drawPlaces(ctx, vb, C);
    this.drawLabels(ctx, onPicture ? vis.filter((e) => e.source === 'learned') : vis, C, taken);
    for (const p of this.overlay.pins) this.drawPin(ctx, p, C);
    if (this.overlay.pos) this.drawPos(ctx, this.overlay.pos, C);
    this.announceView();
  }

  /** The part of a route still ahead. */
  rest(r, along) {
    if (this._cum?.pts !== r.pts) this._cum = { pts: r.pts, at: cumulative(r.pts) };
    const { at } = this._cum;
    return slice(r.pts, Math.min(along, at[at.length - 1] - 0.5), at[at.length - 1], at);
  }

  /** Tell the rest of the app that a different part of the map is showing, once it settles. */
  announceView() {
    const key = `${Math.round(this.cx / 20)},${Math.round(this.cy / 20)},${this.scale.toFixed(3)}`;
    if (key === this.viewKey) return;
    this.viewKey = key;
    clearTimeout(this.viewTimer);
    this.viewTimer = setTimeout(() => this.bus.emit('map:view'), 150);
  }

  movePictures() {
    if (!this.pictures?.wanted) return;
    const [lat, lon] = this.graph.projection.toLatLon(...this.toWorld(this.w / 2, this.h / 2));
    this.pictures.setCamera({ lat, lon, pxPerMetre: this.scale, rotation: this.rot });
  }

  /** Street names, each spaced well apart from its own repeats and clear of what is `taken` ({x0, y0, x1, y1}). */
  drawLabels(ctx, edges, C, taken) {
    if (this.scale < 0.12) return;
    const drawn = [];
    ctx.font = `650 ${this.driving ? 16 : 13}px Figtree, system-ui, sans-serif`;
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
      if (drawn.some((d) => Math.hypot(d.x - mx, d.y - my) < (d.name === e.name ? 230 : 34))) continue;
      let ang = Math.atan2(by - ay, bx - ax);
      if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
      const hx = Math.abs(Math.cos(ang)) * w * 0.5 + 9, hy = Math.abs(Math.sin(ang)) * w * 0.5 + 9;
      if (taken.some((t) => mx + hx > t.x0 && mx - hx < t.x1 && my + hy > t.y0 && my - hy < t.y1)) continue;
      drawn.push({ name: e.name, x: mx, y: my });
      ctx.save(); ctx.translate(mx, my); ctx.rotate(ang);
      ctx.lineWidth = e.source === 'learned' ? 6 : 4; ctx.strokeStyle = C.halo; ctx.strokeText(e.name, 0, 0);
      ctx.fillStyle = C.label; ctx.fillText(e.name, 0, 0);
      ctx.restore();
    }
  }

  /** Named places. Returns the boxes their names take up. */
  drawPlaces(ctx, vb, C) {
    const taken = [];
    if (this.scale < 0.25 || !this.graph.places?.length) return taken;
    ctx.font = '550 13px Figtree, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let n = 0;
    for (const p of this.graph.places) {
      if (p.x < vb.x0 || p.x > vb.x1 || p.y < vb.y0 || p.y > vb.y1) continue;
      if (++n > 60) break;
      const [x, y] = this.toScreen(p.x, p.y);
      ctx.fillStyle = C.place; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = C.halo; ctx.strokeText(p.name, x + 7, y); ctx.fillStyle = C.label; ctx.fillText(p.name, x + 7, y);
      taken.push({ x0: x - 5, y0: y - 9, x1: x + 9 + ctx.measureText(p.name).width, y1: y + 9 });
    }
    return taken;
  }

  /** The start is a ring on the road; stops and the destination are pins, so they never look alike. */
  drawPin(ctx, p, C) {
    const [x, y] = this.toScreen(p.x, p.y);
    ctx.save();
    ctx.translate(x, y);
    if (p.kind === 'start') {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = C.route; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore();
      return;
    }
    ctx.fillStyle = p.kind === 'stop' ? '#6a3fc4' : p.kind === 'tap' ? '#14181b' : '#d5291c';
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.bezierCurveTo(-4, -9, -13, -14, -13, -23); ctx.arc(0, -23, 13, Math.PI, 0); ctx.bezierCurveTo(13, -14, 4, -9, 0, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff';
    if (p.label) { ctx.font = '800 15px Overpass, Figtree, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.label, 0, -22); } else { ctx.beginPath(); ctx.arc(0, -23, 4.5, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }

  drawPos(ctx, pos, C) {
    const [x, y] = this.toScreen(pos.x, pos.y), big = pos.driving ? 1.7 : 1.15;
    if (pos.acc) { ctx.fillStyle = C.route; ctx.globalAlpha = 0.14; ctx.beginPath(); ctx.arc(x, y, Math.max(8, pos.acc * this.scale), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
    ctx.save(); ctx.translate(x, y); ctx.scale(big, big);
    const h = pos.heading != null && Number.isFinite(pos.heading) ? (pos.heading * Math.PI) / 180 - this.rot : null;
    ctx.fillStyle = pos.driving ? '#0b6246' : C.route; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 5;
    ctx.beginPath();
    if (h == null) ctx.arc(0, 0, 8, 0, Math.PI * 2);
    else { ctx.rotate(h); ctx.moveTo(0, -14); ctx.lineTo(10.5, 10); ctx.lineTo(0, 5); ctx.lineTo(-10.5, 10); ctx.closePath(); }
    ctx.stroke(); ctx.shadowColor = 'transparent'; ctx.fill();
    ctx.restore();
  }
}
