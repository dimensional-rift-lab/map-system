import { $, esc, dist } from './format.js';
import { icon } from './icons.js';

const PROMPT = { from: 'Where do you start?', to: 'Where to?', stop: 'Which stop on the way?' };
const ICONS = { saved: 'star', place: 'pin', street: 'route', intersection: 'crossing', coord: 'pin', online: 'pin' };

/**
 * The search box: instant results from the loaded map, and an online address lookup when asked.
 * While open it takes over the panel. `target` says what the answer fills in: a start, a stop, a
 * destination, or nothing (just show the place).
 */
export class SearchBox {
  constructor(app) {
    this.app = app;
    this.q = $('q');
    this.box = $('results');
    this.active = false;
    this.target = null;
    this.rows = [];
    this.at = 0;
    this.q.addEventListener('focus', () => { if (!this.active) this.open(null, { focus: false }); });
    this.q.addEventListener('input', () => { if (!this.active) this.open(null, { focus: false }); this.run(); });
    this.q.addEventListener('keydown', (e) => this.key(e));
    $('qclear').onclick = () => { this.q.value = ''; this.run(); this.q.focus(); };
    $('qback').onclick = () => { if (this.active) this.close(); else this.q.focus(); };
    app.bus.on('ui:tab', (t) => { if (t !== 'go') this.close(); });
    app.bus.on('ui:size', (s) => { if (s === 'peek' && !app.shell.isSide) this.close({ size: null }); });
  }

  open(target = null, { focus = true } = {}) {
    this.active = true;
    this.target = target;
    this.q.placeholder = PROMPT[target || 'to'];
    this.lead('back', 'Close search');
    this.app.go.render();
    this.app.shell.open('go', 'full');
    if (focus) this.q.focus();
    this.run();
  }

  close({ size = 'peek' } = {}) {
    if (!this.active) return;
    this.active = false;
    this.target = null;
    this.q.value = '';
    this.q.placeholder = PROMPT.to;
    $('qclear').hidden = true;
    this.q.setAttribute('aria-expanded', 'false');
    this.lead('search', 'Search');
    this.q.blur();
    this.app.go.render();
    if (size) this.app.shell.resize(size);
  }

  lead(name, label) { $('qback').innerHTML = icon(name); $('qback').setAttribute('aria-label', label); }

  /** What to offer for the words typed so far. */
  run() {
    const { app } = this, text = this.q.value.trim();
    $('qclear').hidden = !text;
    if (!text) { this.start(); return; }
    const hits = app.world.search.search(text, app.livePos || { x: app.view.cx, y: app.view.cy }).map((h) => this.place(h));
    const online = app.env.canUseServices && text.length > 2 ? [{ id: 'qOnline', icon: 'globe', name: 'Search all addresses online', sub: 'Sends these words and roughly which town the map is on to OpenStreetMap', act: () => this.online() }] : [];
    this.render([...hits, ...online], { none: hits.length ? '' : 'Nothing on this map matches. Try a street name, a place, or two streets like Main & Elm.' });
  }

  /** Before anything is typed: the quick answers. */
  start() {
    const { app, target } = this, { go } = app;
    this.render([
      ...(target && app.env.canUseGps ? [{ icon: 'locate', name: 'My position', sub: '', act: () => { this.close(); go.useMyPosition(target); } }] : []),
      ...(target ? [{ icon: 'pin', name: 'Choose on the map', sub: '', act: () => { this.close(); go.pickOnMap(target); } }] : []),
      ...app.world.saved.map((p) => this.place({ ...p, kind: 'saved', sub: 'Saved place' })),
    ], { hint: 'Type a street, a place, or two streets like Main & Elm.' });
  }

  place(h) { return { index: true, icon: ICONS[h.kind] || 'pin', name: h.name, sub: h.sub, away: h.dist != null ? dist(h.dist) : '', act: () => this.pick(h) }; }

  render(rows, { none = '', hint = '', credit = false } = {}) {
    this.rows = rows;
    this.at = this.q.value.trim() ? 0 : -1;
    this.box.innerHTML = [
      none ? `<p class="none muted">${esc(none)}</p>` : '',
      ...rows.map((r, i) => `<button role="option" tabindex="-1" id="${r.id || `opt-${i}`}" ${r.index ? `data-i="${i}"` : ''}>${icon(r.icon)}<span><b>${esc(r.name)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span>${r.away ? `<span class="away">${esc(r.away)}</span>` : ''}</button>`),
      hint ? `<p class="none muted">${esc(hint)}</p>` : '',
      credit ? '<p class="none muted">Results © OpenStreetMap contributors</p>' : '',
    ].join('');
    this.box.querySelectorAll('[role=option]').forEach((b, i) => (b.onclick = () => rows[i].act()));
    this.q.setAttribute('aria-expanded', String(rows.length > 0));
    this.mark();
  }

  mark() {
    const opts = [...this.box.querySelectorAll('[role=option]')];
    opts.forEach((o, i) => { o.classList.toggle('active', i === this.at); o.setAttribute('aria-selected', String(i === this.at)); });
    if (opts[this.at]) { this.q.setAttribute('aria-activedescendant', opts[this.at].id); opts[this.at].scrollIntoView({ block: 'nearest' }); } else this.q.removeAttribute('aria-activedescendant');
  }

  key(e) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && this.rows.length) { e.preventDefault(); this.at = (this.at + step + this.rows.length) % this.rows.length; this.mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); this.rows[this.at]?.act(); }
    else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
  }

  pick(h) {
    const { target } = this, { view, go } = this.app;
    this.close();
    if (target) { go.assign(target, { x: h.x, y: h.y, name: h.name }); return; }
    view.stopFollow();
    view.centerOn(h.x, h.y, Math.max(view.scale, 0.8));
    go.showTap(h.x, h.y, h.name, h.sub);
  }

  async online() {
    const { app } = this, proj = app.world.graph.projection, text = this.q.value;
    if (this.asking || text.trim().length < 3) return;
    this.asking = true;
    const b = $('qOnline');
    if (b) { b.disabled = true; b.querySelector('b').textContent = 'Searching...'; }
    const [a, c] = [proj.toLatLon(...app.view.toWorld(0, app.view.h)), proj.toLatLon(...app.view.toWorld(app.view.w, 0))];
    const near = app.world.isSample ? null : [Math.min(a[0], c[0]) - 0.1, Math.min(a[1], c[1]) - 0.1, Math.max(a[0], c[0]) + 0.1, Math.max(a[1], c[1]) + 0.1];
    try {
      const found = await app.addresses.find(text, near);
      if (!this.active || this.q.value !== text) return; // they typed on, or left
      const rows = found.map((r) => ({ ...r, kind: 'online', act: null }));
      this.render(rows.map((r) => ({ ...this.place(r), act: () => this.pickOnline(r) })), { none: rows.length ? '' : 'No address found online.', credit: true });
    } catch (e) {
      if (this.active && this.q.value === text) { this.run(); this.box.insertAdjacentHTML('afterbegin', `<p class="none" role="alert">${esc(e.message)}</p>`); }
    } finally { this.asking = false; }
  }

  /** A real address can't be shown in the made-up town, so that gives way to a real map first. */
  async pickOnline(r) {
    const { app } = this;
    if (app.world.isSample) { const { target } = this; await app.showRealPlace(r); this.target = target; }
    const [x, y] = app.world.graph.projection.toXY(r.lat, r.lon);
    this.pick({ ...r, x, y });
  }
}
