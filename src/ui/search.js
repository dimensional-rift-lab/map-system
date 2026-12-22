import { $, esc } from './format.js';

/** The search box: instant results from the loaded map, and an online address lookup when asked. */
export class SearchBox {
  constructor(app) {
    this.app = app;
    this.q = $('q');
    this.box = $('results');
    this.q.addEventListener('input', () => this.run());
    this.q.addEventListener('focus', () => { if (this.q.value) this.run(); });
    this.q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && this.app.env.canUseServices && !this.hits.length) this.online(); });
    $('qclear').onclick = () => { this.q.value = ''; this.run(); this.q.focus(); };
    app.bus.on('map:tap', () => this.close());
    this.hits = [];
  }

  close() { this.box.hidden = true; }

  run() {
    const { app } = this, text = this.q.value;
    $('qclear').hidden = !text;
    this.hits = app.world.search.search(text, app.livePos || { x: app.view.cx, y: app.view.cy });
    this.render(this.hits, { offerOnline: app.env.canUseServices && text.trim().length > 2, none: 'Nothing found on this map' });
  }

  render(hits, { offerOnline = false, none, credit = false }) {
    this.box.hidden = !this.q.value.trim();
    this.box.innerHTML = [
      ...hits.map((h, i) => `<button data-i="${i}"><b>${esc(h.name)}</b><small>${esc(h.sub)}</small></button>`),
      !hits.length ? `<button disabled><b>${esc(none)}</b><small>Try a street name, a place, or two streets like Main &amp; Elm</small></button>` : '',
      offerOnline ? `<button id="qOnline"><b>Search all addresses online</b><small>Sends this text and roughly which town the map is on to OpenStreetMap</small></button>` : '',
      credit ? '<p class="muted rescredit">Results © OpenStreetMap contributors</p>' : '',
    ].join('');
    this.box.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => this.pick(hits[+b.dataset.i])));
    const on = $('qOnline');
    if (on) on.onclick = () => this.online();
  }

  pick(h) {
    const { view, go } = this.app;
    this.close();
    this.q.blur();
    view.stopFollow();
    view.centerOn(h.x, h.y, Math.max(view.scale, 0.8));
    go.showTap(h.x, h.y, h.name);
  }

  async online() {
    const { app } = this, proj = app.world.graph.projection, text = this.q.value;
    if (text.trim().length < 3) return;
    $('qOnline')?.setAttribute('disabled', '');
    const [a, b] = [proj.toLatLon(...app.view.toWorld(0, app.view.h)), proj.toLatLon(...app.view.toWorld(app.view.w, 0))];
    const near = app.world.isSample ? null : [Math.min(a[0], b[0]) - 0.1, Math.min(a[1], b[1]) - 0.1, Math.max(a[0], b[0]) + 0.1, Math.max(a[1], b[1]) + 0.1];
    try {
      const rows = await app.addresses.find(text, near);
      if (this.q.value !== text) return; // they typed on
      if (rows.length && app.world.isSample) await app.showBlankAt(rows[0]);
      const p = app.world.graph.projection;
      this.render(rows.map((r) => { const [x, y] = p.toXY(r.lat, r.lon); return { ...r, x, y }; }), { none: 'No address found online', credit: true });
    } catch (e) { app.toast(e.message, 5000); $('qOnline')?.removeAttribute('disabled'); }
  }
}
