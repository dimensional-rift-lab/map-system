import { $, esc, dist, speed, plural } from './format.js';
import { boundsOf } from './go.js';
import { BANDS } from '../learn/speeds.js';

const BAND_DATES = { now: null, ...Object.fromEntries(BANDS.map((b) => [`wd-${b.id}`, new Date(2026, 11, 16, Math.floor((b.from + b.to) / 2), 0)])), 'we-mid': new Date(2026, 11, 19, 12, 0) };

/** The Learned section: what the trips taught, the new roads, real speeds and corrected shapes. */
export class LearnedPanel {
  constructor(app) {
    this.app = app;
    const sel = $('speedBand');
    sel.innerHTML = `<option value="now">Right now</option>${BANDS.map((b) => `<option value="wd-${b.id}">Weekday ${esc(b.label.toLowerCase())}</option>`).join('')}<option value="we-mid">Weekend midday</option>`;
    sel.onchange = () => { this.app.view.speedDate = this.bandDate(); this.app.view.redraw(); this.renderSpeeds(); };
  }

  bandDate() { const v = $('speedBand').value; return BAND_DATES[v] || new Date(); }

  render() {
    const w = this.app.world, s = w.learner.stats();
    const any = s.trips > 0 || w.learner.roads.items.some((i) => i.status !== 'rejected');
    $('learnedEmpty').hidden = any;
    $('learnedAll').hidden = !any;
    if (!any) return;
    $('tiles').innerHTML = [
      [s.trips, s.trips === 1 ? 'trip learned from' : 'trips learned from'], [s.speedRoads, 'stretches of road with real speeds'],
      [s.reshaped, s.reshaped === 1 ? 'road shape corrected' : 'road shapes corrected'], [s.newRoads, `new ${s.newRoads === 1 ? 'road' : 'roads'}${s.newRoads ? `, ${dist(s.newRoadMetres)}` : ''}`, true],
    ].map(([n, l, hl]) => `<div class="${hl ? 'hl' : ''}"><b>${n}</b><span>${esc(l)}</span></div>`).join('');
    this.app.view.speedDate = this.bandDate();
    this.renderRoads();
    this.renderSpeeds();
    this.renderShapes();
  }

  renderRoads() {
    const w = this.app.world, items = w.learner.roads.items.filter((i) => i.status !== 'rejected');
    const el = $('roadList');
    el.innerHTML = items.length ? items.map((it) => it.status === 'road'
      ? `<div class="item"><input type="text" value="${esc(it.name)}" data-name="${it.id}" aria-label="Name of this new road"><div class="s">Added from ${plural(it.support, 'trip')} · ${dist(w.graph.edges.get(it.edgeId)?.len || it.len)}</div><div class="row"><button class="btn small" data-show="${it.id}">Show</button><button class="btn small danger" data-rej="${it.id}">Remove</button></div></div>`
      : `<div class="item"><div class="t">Possible road, ${dist(it.len)}</div><div class="s">Seen on ${plural(it.support, 'trip')}, added after ${w.minSupport ?? 2}</div><div class="row"><button class="btn small primary" data-add="${it.id}">Add now</button><button class="btn small" data-show="${it.id}">Show</button><button class="btn small danger" data-rej="${it.id}">Ignore</button></div></div>`).join('')
      : '<p class="muted">None yet. When a trip runs where the map has no road, it shows up here.</p>';
    const find = (id) => w.learner.roads.items.find((i) => i.id === id);
    el.querySelectorAll('[data-name]').forEach((inp) => (inp.onchange = () => { w.learner.roads.rename(inp.dataset.name, inp.value.trim() || 'New road', w.graph); w.afterChange(); }));
    el.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => { w.learner.roads.promote(find(b.dataset.add), w.graph); w.afterChange(); this.app.toast('Road added. Routes can use it now.'); }));
    el.querySelectorAll('[data-rej]').forEach((b) => (b.onclick = () => { w.learner.roads.reject(b.dataset.rej, w.graph); w.afterChange(); }));
    el.querySelectorAll('[data-show]').forEach((b) => (b.onclick = () => {
      const { view, shell, controls } = this.app;
      controls.show('learned');
      view.stopFollow();
      shell.resize('peek');
      view.fit(boundsOf(find(b.dataset.show).pts, 150));
    }));
  }

  renderSpeeds() {
    const w = this.app.world, sp = w.learner.speeds, date = this.bandDate();
    const groups = new Map();
    for (const [id] of sp.obs) {
      const e = w.graph.edges.get(id);
      if (!e) continue;
      const k = e.name || (e.source === 'learned' ? 'New road' : 'Unnamed road');
      const g = groups.get(k) || { name: k, len: 0, tLearn: 0, tDef: 0, n: 0 };
      g.len += e.len; g.tLearn += e.len / sp.speedFor(e, date); g.tDef += e.len / sp.defaultSpeed(e);
      g.n += sp.learned(e.id, date)?.band?.n || 0;
      groups.set(k, g);
    }
    const rows = [...groups.values()].map((g) => ({ ...g, v: g.len / g.tLearn, d: g.len / g.tDef })).sort((a, b) => Math.abs(b.v / b.d - 1) - Math.abs(a.v / a.d - 1)).slice(0, 14);
    const top = Math.max(1, ...rows.map((r) => Math.max(r.v, r.d)));
    $('speedList').innerHTML = rows.length ? `<p class="muted">The bar is your real speed, stops at lights included. The mark is what a plain map assumes.</p>${rows.map((r) => {
      const cls = r.v < r.d * 0.85 ? 'slow' : r.v > r.d * 1.1 ? 'fast' : '';
      return `<div class="speed"><b>${esc(r.name)}</b><span class="v ${cls}">${speed(r.v)}</span><div class="bar"><i style="width:${(r.v / top) * 100}%"></i><u style="left:${(r.d / top) * 99}%"></u></div><span class="muted">Map assumes ${speed(r.d)}. ${r.n ? `${plural(r.n, 'timed pass', 'timed passes')} at this time` : 'No trips at this time yet'}.</span></div>`;
    }).join('')}` : '<p class="muted">None yet. They come with your next trip.</p>';
  }

  renderShapes() {
    const w = this.app.world, sh = w.learner.shapes;
    const rows = [];
    for (const id of sh.bins.keys()) { const m = sh.maxShift(id); const e = w.graph.edges.get(id); if (m && e) rows.push({ e, m }); }
    rows.sort((a, b) => b.m - a.m);
    $('shapeList').innerHTML = rows.length ? rows.slice(0, 10).map(({ e, m }) => `<div class="item"><div class="t">${esc(e.name || 'Unnamed road')}</div><div class="s">Moved up to ${dist(m)} from where the map drew it</div></div>`).join('') : '<p class="muted">None yet. A road needs at least 2 trips before its shape is changed.</p>';
  }
}
