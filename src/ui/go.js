import { $, esc, dist, time, clock, when, turnIcon } from './format.js';
import { icon } from './icons.js';
import { InstructionBuilder } from '../routing/instructions.js';
import { SimulatedDrive } from '../nav/sources.js';
import { prefs } from '../store/storage.js';

const ASK = { from: 'Tap the map to set the start', to: 'Tap the map to set the destination', stop: 'Tap the map to add a stop' };

/**
 * The Drive section. It shows one thing at a time: the search box (home), a place that was tapped or
 * found, or the planned route. Choosing a start, stops and a destination ends in a route to drive.
 */
export class GoPanel {
  constructor(app) {
    this.app = app;
    this.plan = { from: null, stops: [], to: null };
    this.tap = null;
    this.leaveNow = true;
    $('depart').onchange = () => { this.leaveNow = false; this.route(); };
    $('departBtn').onclick = () => { if (this.leaveNow) $('depart').value = localNow(); $('departField').hidden = !$('departField').hidden; $('departBtn').setAttribute('aria-expanded', String(!$('departField').hidden)); };
    $('departNow').onclick = () => { this.leaveNow = true; $('departField').hidden = true; this.route(); };
    $('tapTo').onclick = () => this.use('to');
    $('tapFrom').onclick = () => this.use('from');
    $('tapStop').onclick = () => this.use('stop');
    $('tapSave').onclick = () => this.savePlace();
    $('tapClose').onclick = () => this.closeTap();
    $('fromGps').onclick = () => this.useMyPosition('from');
    $('fromOther').onclick = $('fromRow').onclick = () => app.searchBox.open('from');
    $('toRow').onclick = () => app.searchBox.open('to');
    $('addStop').onclick = () => app.searchBox.open('stop');
    $('swap').onclick = () => { [this.plan.from, this.plan.to] = [this.plan.to, this.plan.from]; this.plan.stops.reverse(); this.changed(); };
    $('startLive').onclick = () => this.start('live');
    $('startSim').onclick = () => this.start('sim');
    $('clearRoute').onclick = () => this.clear();
    $('pickChip').onclick = () => this.pickOnMap(null);
    app.bus.on('map:tap', (p) => this.mapTapped(p));
  }

  get planned() { return !!(this.plan.from || this.plan.to || this.plan.stops.length); }
  get mode() { return this.app.searchBox?.active ? 'search' : this.tap ? 'place' : this.planned ? 'route' : 'home'; }

  departAt() { const d = this.leaveNow ? new Date() : new Date($('depart').value); return Number.isFinite(d.getTime()) ? d : new Date(); }

  /** A readable name for a point: the nearest place, intersection or street. */
  nameFor(x, y) {
    const g = this.app.world.graph;
    const place = (g.places || []).find((p) => Math.hypot(p.x - x, p.y - y) < 35);
    if (place) return { name: place.name, sub: place.addr || 'Place' };
    const near = g.nearestEdges(x, y, 120, 4);
    if (!near.length) return { name: 'Dropped pin', sub: 'No road nearby' };
    const e = near[0].edge;
    const nn = g.nearestNode(x, y, 45);
    if (nn) {
      const names = [...new Set((g.adj.get(nn.node.id) || []).map((l) => g.edges.get(l.edge)?.name).filter(Boolean))];
      if (names.length >= 2) return { name: `${names[0]} & ${names[1]}`, sub: 'Intersection' };
    }
    return { name: e.name || (e.source === 'learned' ? 'New road' : 'Unnamed road'), sub: e.source === 'learned' ? 'Road learned from your trips' : near[0].d < 12 ? 'Street' : `${dist(near[0].d)} from the road` };
  }

  // ---- places

  mapTapped({ x, y }) {
    if (this.app.nav.active) return;
    const kind = this.picking || this.app.searchBox.target;
    this.app.searchBox.close();
    if (kind) { this.pickOnMap(null); this.assign(kind, { x, y, name: this.nameFor(x, y).name }); } else this.showTap(x, y);
  }

  /** Wait for a tap on the map to fill in part of the plan. `null` stops waiting. */
  pickOnMap(kind) {
    this.picking = kind;
    $('pickChip').hidden = !kind;
    if (!kind) return;
    $('pickChip').firstElementChild.textContent = ASK[kind];
    this.app.shell.resize('peek');
  }

  showTap(x, y, label, sub) {
    const n = label ? { name: label, sub: sub ?? '' } : this.nameFor(x, y), p = this.app.livePos;
    const away = p ? `${dist(Math.hypot(p.x - x, p.y - y))} away` : '';
    this.tap = { x, y, name: n.name };
    $('tapName').textContent = n.name;
    $('tapSub').textContent = [n.sub, away].filter(Boolean).join(' · ');
    this.render();
    this.app.area.render();
    this.app.shell.open('go', $('areaCard').hidden ? 'peek' : 'half');
    this.app.view.reveal(x, y);
  }
  closeTap() { this.tap = null; this.render(); this.app.area.render(); this.app.shell.resize('peek'); }

  use(kind) {
    if (!this.tap) return;
    const p = this.tap;
    this.tap = null;
    this.assign(kind, p);
  }

  /** Put a place into the plan. Going somewhere starts from the live position when there is one. */
  assign(kind, p) {
    const here = this.myPosition();
    if (kind === 'stop') this.plan.stops.push(p); else this.plan[kind] = p;
    if (kind !== 'from' && !this.plan.from && here) this.plan.from = here;
    this.app.shell.open('go');
    this.changed();
  }
  myPosition() { const p = this.app.livePos; return p && !this.app.world.isSample ? { x: p.x, y: p.y, name: 'Your position' } : null; }

  useMyPosition(kind) {
    const { app } = this, here = this.myPosition();
    if (here) { this.assign(kind, here); return; }
    if (!app.env.canUseGps) { app.gpsProblem(); return; }
    if (app.world.isSample) { app.toast('The practice town is not a real place, so your position is not in it.', 5000); return; }
    const off = app.bus.on('gps:fix', () => { off(); this.assign(kind, this.myPosition()); });
    app.location.hold('view');
  }

  savePlace() {
    if (!this.tap) return;
    const { world } = this.app, name = this.tap.name === 'Dropped pin' ? `Saved place ${world.saved.length + 1}` : this.tap.name;
    world.savePlace(name, this.tap.x, this.tap.y);
    this.app.toast(`Saved "${name}". It shows when you search.`);
    this.closeTap();
  }

  // ---- the plan on screen

  changed() { this.render(); this.route({ show: true }); }

  render() {
    const { mode, plan } = this;
    $('sheet').dataset.mode = mode;
    $('searchbar').hidden = mode !== 'home' && mode !== 'search';
    $('placeHead').hidden = mode !== 'place';
    $('routeHead').hidden = mode !== 'route';
    $('results').hidden = mode !== 'search';
    $('planning').hidden = mode === 'search';
    $('planner').hidden = !this.planned;
    $('homeHint').hidden = mode !== 'home';
    $('tapStop').hidden = !plan.to;
    const row = (id, p, empty) => { $(`${id}Lbl`).textContent = p ? p.name : empty; $(`${id}Row`).classList.toggle('empty', !p); };
    row('from', plan.from, 'Choose a start');
    row('to', plan.to, 'Choose a destination');
    $('stopListItem').hidden = !plan.stops.length;
    $('stopList').innerHTML = plan.stops.map((s, i) => `<li><span class="stop"><span class="dot">${i + 1}</span><span>${esc(s.name)}</span></span><button class="iconbtn" data-rm="${i}" aria-label="Remove stop ${i + 1}, ${esc(s.name)}">${icon('close')}</button></li>`).join('');
    $('stopList').querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { plan.stops.splice(+b.dataset.rm, 1); this.changed(); }));
    $('departLbl').textContent = this.leaveNow ? 'Leaving now' : `Leaving ${when(this.departAt())}`;
    this.renderSaved();
    this.pins();
  }

  renderSaved() {
    const s = this.app.world.saved, el = $('savedBox');
    el.innerHTML = s.length && this.mode === 'home' ? `<h3>Saved places</h3>${s.map((p, i) => `<div class="place"><button data-go="${i}">${icon('star')}<span>${esc(p.name)}</span></button><button class="iconbtn" data-del="${i}" aria-label="Remove ${esc(p.name)}">${icon('bin')}</button></div>`).join('')}` : '';
    el.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => { const p = s[+b.dataset.go]; this.showTap(p.x, p.y, p.name, 'Saved place'); }));
    el.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { const p = s[+b.dataset.del]; this.app.world.removePlace(+b.dataset.del); this.render(); this.app.toast(`Removed "${p.name}".`); }));
  }

  pins() {
    const { plan, tap } = this, { view } = this.app;
    view.overlay.pins = [
      ...(plan.from ? [{ ...plan.from, kind: 'start' }] : []),
      ...plan.stops.map((s, i) => ({ ...s, kind: 'stop', label: String(i + 1) })),
      ...(plan.to ? [{ ...plan.to, kind: 'end' }] : []),
      ...(tap ? [{ ...tap, kind: 'tap' }] : []),
    ];
    view.redraw();
  }

  // ---- the route

  /** Work the route out again. `show` also brings it into view, after the person changed something. */
  route({ show = false } = {}) {
    const { from, to, stops } = this.plan, { view, world, shell } = this.app;
    const points = [from, ...stops, to], complete = !!(from && to), depart = this.departAt();
    const r = complete ? world.router.routeVia(points, { depart }) : null;
    this.current = r;
    view.overlay.route = r;
    $('departLbl').textContent = this.leaveNow ? 'Leaving now' : `Leaving ${when(depart)}`;
    $('startRow').hidden = !r;
    $('needStart').hidden = !to || !!from;
    $('routeNote').innerHTML = ''; $('routeWhy').textContent = ''; $('steps').innerHTML = '';
    if (r) this.renderRoute(r, depart);
    else if (complete) this.renderNoRoute(points);
    else $('routeOut').innerHTML = `<h2>${from ? 'Where to?' : 'Where do you start?'}</h2><p class="muted">${esc((from || to)?.name || '')}</p>`;
    view.redraw();
    if (!show || !this.planned) return;
    shell.resize(r ? 'peek' : 'half');
    const known = points.filter(Boolean);
    view.stopFollow();
    if (r) view.fit(boundsOf([...r.pts, ...known.map((p) => [p.x, p.y])]), { most: 2 }); else if (complete) view.fit(boundsOf(known.map((p) => [p.x, p.y])), { most: 1 });
  }

  renderRoute(r, depart) {
    const { world } = this.app, sp = world.learner.speeds;
    let learnedM = 0, plain = 0;
    for (const l of r.legs) { if (sp.obs.has(l.edge.id)) learnedM += l.len; plain += l.len / sp.defaultSpeed(l.edge); }
    const share = r.distance ? learnedM / r.distance : 0;
    $('routeOut').innerHTML = `<div class="summary"><span class="big">${time(r.duration)}</span><span>${dist(r.distance)}</span><span class="arr">arrive ${clock(new Date(depart.getTime() + r.duration * 1000))}</span></div>
      <p class="muted">${esc(this.plan.from.name)} to ${esc(this.plan.to.name)}</p>`;
    $('routeWhy').textContent = [
      share > 0.02 ? `Your own trips cover ${Math.round(share * 100)}% of this route, so that part uses real speeds.` : 'You have no trips on these roads yet, so the time uses normal speeds for each kind of road.',
      share > 0.02 && Math.abs(r.duration - plain) > 30 ? `A plain map would say ${time(plain)}.` : '',
      r.legs.some((l) => l.edge.source === 'learned') ? 'It uses a road your trips added.' : '',
    ].filter(Boolean).join(' ');
    $('steps').innerHTML = stepRows(new InstructionBuilder(world.graph).build(r));
  }

  /** No route: often the streets out there are not loaded yet, so offer to get them. */
  renderNoRoute(points) {
    const { area, env, world } = this.app, box = area.boxAround(points);
    const missing = env.canUseServices && !world.isSample && points.some((p) => !world.contains(p.x, p.y, 0));
    const say = (h, p, button = '') => { $('routeOut').innerHTML = `<h2>${h}</h2>`; $('routeNote').innerHTML = `<div class="card"><p>${p}</p>${button}</div>`; };
    if (!missing) { say('No route found', 'No road on this map connects those points.'); return; }
    if (!area.fits(box)) { say('That trip is too long', 'It is farther than one street download covers. Pick a closer place, or load areas along the way under Settings.'); return; }
    say('More streets needed', 'Part of this trip is outside the streets on this device.', '<div class="row"><button class="btn primary" id="loadTrip">Load the streets for it</button></div>');
    $('loadTrip').onclick = () => area.load(box);
  }

  /** The map underneath changed its origin: move the chosen points with it. */
  reproject(from, to) {
    const move = (p) => { if (!p) return p; const [x, y] = to.toXY(...from.toLatLon(p.x, p.y)); return { ...p, x, y }; };
    this.plan = { from: move(this.plan.from), stops: this.plan.stops.map(move), to: move(this.plan.to) };
    this.tap = move(this.tap);
    this.current = null;
    this.render();
  }

  clear() {
    this.plan = { from: null, stops: [], to: null };
    this.tap = null;
    this.pickOnMap(null);
    this.changed();
    this.app.shell.resize('peek');
  }

  start(mode) {
    if (!this.current) return;
    const { app } = this, places = [...this.plan.stops, this.plan.to];
    if (mode === 'live') {
      if (!app.env.canUseGps) { app.gpsProblem(); return; }
      const gps = app.location.source('nav');
      app.nav.begin(this.current, places, gps);
      gps.start();
    } else {
      const sim = new SimulatedDrive(this.current, app.world.graph.projection, prefs.get('simSpeed', 4));
      app.nav.begin(this.current, places, sim, { label: 'Preview, 4 times normal speed' });
      sim.start();
    }
  }
}

const localNow = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
export const boundsOf = (pts, margin = 0) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return { x0: Math.min(...xs) - margin, y0: Math.min(...ys) - margin, x1: Math.max(...xs) + margin, y1: Math.max(...ys) + margin }; };
/** Turn-by-turn rows. The plan says how long to stay on each road; while driving, `until` says how far off each turn is from the one before. */
export const stepRows = (steps, { until = false } = {}) => steps.map((s, i) => {
  const metres = until ? steps[i - 1]?.dist : s.type === 'arrive' ? null : s.dist;
  return `<li>${turnIcon(s.type)}<span>${esc(s.text)}</span><small>${metres ? dist(metres) : ''}</small></li>`;
}).join('');
