/** A recorded GPS trip: raw fixes (lat, lon, time ms, accuracy m). */
export class Trace {
  constructor({ id, name, points, source = 'import' }) {
    this.id = id || `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.name = name || 'Trip';
    this.points = points; // [{lat, lon, t, acc}]
    this.source = source;
  }
  get start() { return this.points[0]?.t; }
  get end() { return this.points[this.points.length - 1]?.t; }

  /** Compact form for saving: deltas in 1e-6 degrees and seconds. */
  toJSON() {
    let la = 0, lo = 0, tt = 0;
    const enc = this.points.map((p) => {
      const a = Math.round(p.lat * 1e6), b = Math.round(p.lon * 1e6), c = Math.round(p.t / 100);
      const r = [a - la, b - lo, c - tt, Math.round(p.acc || 0)];
      la = a; lo = b; tt = c;
      return r;
    });
    const breaks = []; // where GPS stopped and started again: [index, segment]
    this.points.forEach((p, i) => { if (i && p.seg !== undefined && p.seg !== this.points[i - 1].seg) breaks.push(i); });
    return { id: this.id, name: this.name, source: this.source, enc, ...(breaks.length ? { breaks } : {}) };
  }
  static fromJSON(o) {
    let la = 0, lo = 0, tt = 0;
    const points = o.enc.map(([a, b, c, acc]) => { la += a; lo += b; tt += c; return { lat: la / 1e6, lon: lo / 1e6, t: tt * 100, acc: acc || undefined }; });
    if (o.breaks?.length) { let seg = 0; points.forEach((p, i) => { while (seg < o.breaks.length && o.breaks[seg] <= i) seg++; p.seg = seg; }); }
    return new Trace({ id: o.id, name: o.name, source: o.source, points });
  }

  toGPX() {
    const pts = this.points.map((p) => `<trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}"><time>${new Date(p.t).toISOString()}</time>${p.acc ? `<hdop>${(p.acc / 5).toFixed(1)}</hdop>` : ''}</trkpt>`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Map system"><trk><name>${esc(this.name)}</name><trkseg>\n${pts}\n</trkseg></trk></gpx>\n`;
  }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const attr = (tag, name) => { const m = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`).exec(tag); return m ? m[1] : null; };

/** Reads GPS logs: GPX (from apps like GPSLogger or Strava), CSV with lat/lon/time columns, or GeoJSON. */
export class TraceParser {
  static parse(text, name = 'Imported trip') {
    const head = text.slice(0, 2000).trim();
    if (head.startsWith('{')) return TraceParser.geojson(JSON.parse(text), name);
    if (/<gpx|<trkpt|<rtept|<wpt/i.test(text.slice(0, 20000))) return TraceParser.gpx(text, name);
    return TraceParser.csv(text, name);
  }

  static gpx(text, name) {
    const nm = /<trk>\s*<name>([^<]*)<\/name>/i.exec(text) || /<name>([^<]*)<\/name>/i.exec(text);
    const out = [];
    const segs = [];
    const re = /<(trkpt|rtept)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/gi;
    let m, lastSeg = 0;
    const segRe = /<trkseg/gi;
    const segStarts = [];
    while ((m = segRe.exec(text))) segStarts.push(m.index);
    while ((m = re.exec(text))) {
      const lat = parseFloat(attr(m[2], 'lat')), lon = parseFloat(attr(m[2], 'lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const body = m[4] || '';
      const tm = /<time>([^<]+)<\/time>/i.exec(body);
      const hd = /<hdop>([^<]+)<\/hdop>/i.exec(body);
      const ac = /<(?:\w+:)?(?:accuracy|acc)>([^<]+)</i.exec(body);
      const p = { lat, lon, t: tm ? Date.parse(tm[1]) : NaN, acc: ac ? +ac[1] : hd ? +hd[1] * 5 : undefined };
      while (lastSeg < segStarts.length - 1 && segStarts[lastSeg + 1] < m.index) lastSeg++;
      p.seg = lastSeg;
      out.push(p);
    }
    return TraceParser.finish(out, nm ? nm[1].trim() : name, segs);
  }

  static csv(text, name) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) throw new Error('The file is empty.');
    const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
    const cols = lines[0].split(sep).map((c) => c.trim().toLowerCase().replace(/"/g, ''));
    const find = (...names) => cols.findIndex((c) => names.some((n) => c === n || c.startsWith(n)));
    const li = find('lat', 'latitude'), lo = find('lon', 'lng', 'long', 'longitude'), ti = find('time', 'timestamp', 'date'), ai = find('accuracy', 'acc', 'hacc');
    if (li < 0 || lo < 0) throw new Error('The CSV needs columns named lat and lon (and ideally time).');
    const out = [];
    for (const l of lines.slice(1)) {
      const c = l.split(sep).map((v) => v.trim().replace(/"/g, ''));
      const lat = +c[li], lon = +c[lo];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      let t = NaN;
      if (ti >= 0) { const v = c[ti]; t = /^\d+(\.\d+)?$/.test(v) ? (+v < 1e11 ? +v * 1000 : +v) : Date.parse(v); }
      out.push({ lat, lon, t, acc: ai >= 0 ? +c[ai] || undefined : undefined });
    }
    return TraceParser.finish(out, name);
  }

  static geojson(gj, name) {
    const out = [];
    const feats = gj.type === 'FeatureCollection' ? gj.features : [gj];
    for (const f of feats) {
      const geo = f.geometry || f;
      const times = f.properties?.coordTimes || f.properties?.times;
      if (geo.type === 'LineString') geo.coordinates.forEach((c, i) => out.push({ lon: c[0], lat: c[1], t: times ? Date.parse(times[i]) : c[3] ?? NaN }));
      else if (geo.type === 'MultiLineString') geo.coordinates.flat().forEach((c, i) => out.push({ lon: c[0], lat: c[1], t: times ? Date.parse(times.flat?.()[i]) : NaN }));
      else if (geo.type === 'Point') out.push({ lon: geo.coordinates[0], lat: geo.coordinates[1], t: Date.parse(f.properties?.time || f.properties?.timestamp) });
    }
    return TraceParser.finish(out, gj.name || name);
  }

  static finish(points, name) {
    if (points.length < 2) throw new Error('No GPS points found in that file.');
    if (points.every((p) => !Number.isFinite(p.t))) {
      // No times: assume one fix per second so shapes still learn (speeds will not).
      const t0 = Date.now() - points.length * 1000;
      points.forEach((p, i) => { p.t = t0 + i * 1000; p.noTime = true; });
    }
    return new Trace({ name, points: points.filter((p) => Number.isFinite(p.t)) });
  }
}

/**
 * Cleans a raw trace: drops bad and jumpy fixes, smooths jitter with a small Kalman filter,
 * and splits it where the phone lost signal for a long time.
 */
export class TraceCleaner {
  constructor(opts = {}) {
    this.maxAccuracy = opts.maxAccuracy ?? 50; // metres
    this.maxSpeed = opts.maxSpeed ?? 55; // m/s, about 120 mph
    this.gapSplit = opts.gapSplit ?? 180; // seconds
    this.sigmaGps = opts.sigmaGps ?? 6; // metres
    this.accel = opts.accel ?? 2.5; // m/s^2 process noise
  }

  /** Returns {pieces: [[{x,y,t,acc,rx,ry}]], dropped} in projection metres. */
  clean(trace, projection) {
    const pts = trace.points
      .filter((p) => !(p.acc > this.maxAccuracy))
      .map((p) => { const [x, y] = projection.toXY(p.lat, p.lon); return { x, y, t: p.t, acc: p.acc, seg: p.seg }; })
      .sort((a, b) => a.t - b.t);
    let dropped = trace.points.length - pts.length;
    // Remove duplicates in time and speed spikes.
    const kept = [];
    for (const p of pts) {
      const q = kept[kept.length - 1];
      if (q && p.t - q.t < 200) { dropped++; continue; }
      if (q) {
        const dt = (p.t - q.t) / 1000, d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d / dt > this.maxSpeed && dt < this.gapSplit) { dropped++; continue; }
      }
      kept.push(p);
    }
    // Remove out-and-back spikes (one fix far off the line of its neighbours).
    const spikeFree = kept.filter((p, i) => {
      if (i === 0 || i === kept.length - 1) return true;
      const a = kept[i - 1], b = kept[i + 1];
      const dab = Math.hypot(a.x - b.x, a.y - b.y), dpa = Math.hypot(p.x - a.x, p.y - a.y), dpb = Math.hypot(p.x - b.x, p.y - b.y);
      const spike = dpa > 25 && dpb > 25 && dpa + dpb > 3 * dab + 20;
      if (spike) dropped++;
      return !spike;
    });
    // Split at long gaps or new track segments.
    const pieces = [];
    let cur = [];
    for (const p of spikeFree) {
      const q = cur[cur.length - 1];
      if (q && ((p.t - q.t) / 1000 > this.gapSplit || (p.seg !== undefined && p.seg !== q.seg))) { if (cur.length > 1) pieces.push(cur); cur = []; }
      cur.push(p);
    }
    if (cur.length > 1) pieces.push(cur);
    return { pieces: pieces.map((pc) => this.smooth(pc)), dropped, total: trace.points.length };
  }

  /** Constant-velocity Kalman filter + backward (RTS) pass, independently per axis. */
  smooth(pts) {
    const out = pts.map((p) => ({ ...p, rx: p.x, ry: p.y }));
    for (const ax of ['x', 'y']) {
      const n = pts.length;
      const xs = new Array(n), Ps = new Array(n), xp = new Array(n), Pp = new Array(n), F = new Array(n);
      let x = [pts[0][ax], 0], P = [[100, 0], [0, 100]];
      for (let i = 0; i < n; i++) {
        const dt = i ? Math.max(0.2, (pts[i].t - pts[i - 1].t) / 1000) : 1;
        // predict
        const q = this.accel * this.accel;
        const xpr = i ? [x[0] + dt * x[1], x[1]] : x;
        const Ppr = i ? [
          [P[0][0] + dt * (P[1][0] + P[0][1]) + dt * dt * P[1][1] + (q * dt ** 4) / 4, P[0][1] + dt * P[1][1] + (q * dt ** 3) / 2],
          [P[1][0] + dt * P[1][1] + (q * dt ** 3) / 2, P[1][1] + q * dt * dt],
        ] : P;
        // update
        const r = Math.max(this.sigmaGps, (pts[i].acc || this.sigmaGps) * 0.8) ** 2;
        const S = Ppr[0][0] + r;
        const K = [Ppr[0][0] / S, Ppr[1][0] / S];
        const y = pts[i][ax] - xpr[0];
        x = [xpr[0] + K[0] * y, xpr[1] + K[1] * y];
        P = [[(1 - K[0]) * Ppr[0][0], (1 - K[0]) * Ppr[0][1]], [Ppr[1][0] - K[1] * Ppr[0][0], Ppr[1][1] - K[1] * Ppr[0][1]]];
        xs[i] = x; Ps[i] = P; xp[i] = xpr; Pp[i] = Ppr; F[i] = dt;
      }
      // Rauch-Tung-Striebel smoother
      let xsN = xs[n - 1], PN = Ps[n - 1];
      out[n - 1][ax] = xsN[0];
      for (let i = n - 2; i >= 0; i--) {
        const dt = F[i + 1];
        const Pi = Ps[i], Ppn = Pp[i + 1];
        // C = P_i F^T Ppn^-1
        const PFt = [[Pi[0][0] + dt * Pi[0][1], Pi[0][1]], [Pi[1][0] + dt * Pi[1][1], Pi[1][1]]];
        const det = Ppn[0][0] * Ppn[1][1] - Ppn[0][1] * Ppn[1][0] || 1e-9;
        const inv = [[Ppn[1][1] / det, -Ppn[0][1] / det], [-Ppn[1][0] / det, Ppn[0][0] / det]];
        const C = [[PFt[0][0] * inv[0][0] + PFt[0][1] * inv[1][0], PFt[0][0] * inv[0][1] + PFt[0][1] * inv[1][1]],
          [PFt[1][0] * inv[0][0] + PFt[1][1] * inv[1][0], PFt[1][0] * inv[0][1] + PFt[1][1] * inv[1][1]]];
        const d0 = xsN[0] - xp[i + 1][0], d1 = xsN[1] - xp[i + 1][1];
        const xsm = [xs[i][0] + C[0][0] * d0 + C[0][1] * d1, xs[i][1] + C[1][0] * d0 + C[1][1] * d1];
        out[i][ax] = xsm[0];
        xsN = xsm;
        PN = Pi; // covariance of the smoothed estimate is not needed further
      }
    }
    return out;
  }
}
