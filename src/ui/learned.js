import { $, esc, dist, speed } from './format.js';
import { BANDS } from '../learn/speeds.js';
import { prefs } from '../store/storage.js';

const BAND_DATES = { now: null, ...Object.fromEntries(BANDS.map((b) => [`wd-${b.id}`, new Date(2026, 11, 16, Math.floor((b.from + b.to) / 2), 0)])), 'we-mid': new Date(2026, 11, 19, 12, 0) };

/** The Learned tab: what the trips taught, the new roads, real speeds, settings and backups. */
export class LearnedPanel {
  constructor(app) {
    this.app = app;
    const sel = $('speedBand');
    sel.innerHTML = `<option value="now">Right now</option>${BANDS.map((b) => `<option value="wd-${b.id}">Weekday ${esc(b.label.toLowerCase())}</option>`).join('')}<option value="we-mid">Weekend midday</option>`;
    sel.onchange = () => { this.app.view.speedDate = this.bandDate(); this.app.view.redraw(); this.renderSpeeds(); };
    $('minSupport').onchange = (e) => { const added = app.world.setMinSupport(+e.target.value); if (added.length) app.toast(`${added.length} possible road${added.length > 1 ? 's were' : ' was'} added to the map.`); };
    $('units').value = prefs.get('units', 'mi');
    $('units').onchange = (e) => { prefs.set('units', e.target.value); app.refresh(); };
    $('exportBtn').onclick = () => this.exportFile();
    $('copyBtn').onclick = () => this.copy();
    $('importFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) this.importText(await f.text()); };
    $('importBtn').onclick = () => this.importText($('importText').value);
    $('resetBtn').onclick = (e) => {
      const b = e.currentTarget;
      if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Tap again to forget'; return; }
      delete b.dataset.armed; b.textContent = 'Forget everything learned';
      app.world.reset(); app.onWorld(); app.toast('Forgot what was learned. Your trips are still saved; Relearn brings it back.');
    };
    app.bus.on('backup', (r) => this.cloud(r));
  }

  bandDate() { const v = $('speedBand').value; return BAND_DATES[v] || new Date(); }

  cloud(r) {
    const at = prefs.get('backedUpAt', 0);
    const last = at ? ` Last backup file: ${new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' })}.` : ' You have not saved a backup file yet.';
    $('cloudStatus').textContent = this.app.env.onWeb ? `Trips and everything learned stay in this browser on this phone. Clearing its data erases them, so save a backup file now and then.${last}`
      : r === 'too-big' ? 'Saved in this browser. The online copy is too big now, so keep a backup file too.'
      : this.app.store.cloudStatus === 'on' ? 'Saved in this browser and backed up to your private space in this Claude page.'
      : 'Saved in this browser only. Save a backup file now and then so a cleared browser does not lose it.';
  }

  render() {
    const w = this.app.world, s = w.learner.stats();
    $('minSupport').value = String(w.minSupport ?? 2);
    $('tiles').innerHTML = [
      [s.trips, 'trips learned from'], [s.speedRoads, 'road pieces with real speeds'],
      [s.reshaped, 'road shapes corrected'], [s.newRoads, `new roads (${dist(s.newRoadMetres)})`, true],
    ].map(([n, l, hl]) => `<div class="tile${hl ? ' hl' : ''}"><b>${n}</b><span>${esc(l)}</span></div>`).join('');
    this.renderRoads();
    this.renderSpeeds();
    this.renderShapes();
    this.cloud();
  }

  renderRoads() {
    const w = this.app.world, items = w.learner.roads.items.filter((i) => i.status !== 'rejected');
    const el = $('roadList');
    el.innerHTML = items.length ? items.map((it) => it.status === 'road'
      ? `<div class="item"><input type="text" value="${esc(it.name)}" data-name="${it.id}" aria-label="Name of this new road"><div class="s">Added from ${it.support} trip${it.support > 1 ? 's' : ''} · ${dist(w.graph.edges.get(it.edgeId)?.len || it.len)}</div><div class="row"><button class="btn small" data-show="${it.id}">Show</button><button class="btn small" data-rej="${it.id}">Remove</button></div></div>`
      : `<div class="item"><div class="t">Possible road, ${dist(it.len)}</div><div class="s">Seen on ${it.support} trip${it.support > 1 ? 's' : ''}; added after ${w.minSupport ?? 2}</div><div class="row"><button class="btn small primary" data-add="${it.id}">Add now</button><button class="btn small" data-show="${it.id}">Show</button><button class="btn small" data-rej="${it.id}">Ignore</button></div></div>`).join('')
      : '<p class="muted">None yet. When a trip runs where the map has no road, it shows up here.</p>';
    const find = (id) => w.learner.roads.items.find((i) => i.id === id);
    el.querySelectorAll('[data-name]').forEach((inp) => (inp.onchange = () => { w.learner.roads.rename(inp.dataset.name, inp.value.trim() || 'New road', w.graph); w.afterChange(); }));
    el.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => { w.learner.roads.promote(find(b.dataset.add), w.graph); w.afterChange(); this.app.toast('Road added. Routes can use it now.'); }));
    el.querySelectorAll('[data-rej]').forEach((b) => (b.onclick = () => { w.learner.roads.reject(b.dataset.rej, w.graph); w.afterChange(); }));
    el.querySelectorAll('[data-show]').forEach((b) => (b.onclick = () => {
      const it = find(b.dataset.show), xs = it.pts.map((p) => p[0]), ys = it.pts.map((p) => p[1]);
      this.app.view.fit({ x0: Math.min(...xs) - 150, y0: Math.min(...ys) - 150, x1: Math.max(...xs) + 150, y1: Math.max(...ys) + 150 });
      this.app.sheet('min');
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
    $('speedList').innerHTML = rows.length ? rows.map((r) => {
      const cls = r.v < r.d * 0.85 ? 'slow' : r.v > r.d * 1.1 ? 'fast' : '';
      return `<div class="speedrow"><div><b>${esc(r.name)}</b><div class="muted">map assumes ${speed(r.d)}${r.n ? ` · ${r.n} timed pass${r.n > 1 ? 'es' : ''} at this time` : ' · no trips at this time yet'}</div></div><div class="v ${cls}">${speed(r.v)}</div></div>`;
    }).join('') : '<p class="muted">No speeds yet. Speeds include time stopped at lights, so arrival times come out real.</p>';
  }

  renderShapes() {
    const w = this.app.world, sh = w.learner.shapes;
    const rows = [];
    for (const id of sh.bins.keys()) { const m = sh.maxShift(id); const e = w.graph.edges.get(id); if (m && e) rows.push({ e, m }); }
    rows.sort((a, b) => b.m - a.m);
    $('shapeList').innerHTML = rows.length ? rows.slice(0, 10).map(({ e, m }) => `<div class="item"><div class="t">${esc(e.name || 'Unnamed road')}</div><div class="s">Moved up to ${dist(m)} from where the map drew it</div></div>`).join('') : '<p class="muted">None yet. A road needs at least 2 trips before its shape is changed.</p>';
  }

  async backupText() { return JSON.stringify(await this.app.backup.create(this.app.world)); }

  async exportFile() {
    const name = `map-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const how = await this.app.files.save(name, await this.backupText());
    if (how === 'declined') return;
    if (how === 'unavailable') { this.copy('Saving files is not available here, so the backup was copied instead. Paste it into a note.'); return; }
    prefs.set('backedUpAt', Date.now());
    this.cloud();
    this.app.toast('Backup file saved. Keep a copy somewhere other than this phone.', 5000);
  }

  async copy(msg) {
    const text = await this.backupText();
    try { await navigator.clipboard.writeText(text); this.app.toast(msg || 'Backup copied. Paste it somewhere safe.'); }
    catch { $('importText').value = text; this.app.toast('Copy is blocked here. The backup is in the box below; select it and copy.', 6000); }
  }

  async importText(text) {
    try {
      const r = await this.app.backup.restore(JSON.parse(text));
      await this.app.switchMap(r.current);
      await this.app.deliverInbox();
      this.app.toast(`Backup loaded: ${r.trips} trip${r.trips === 1 ? '' : 's'} added.`);
      $('importText').value = '';
    } catch (e) { this.app.toast(e instanceof SyntaxError ? 'That text is not a backup from this app.' : e.message, 6000); }
  }
}
