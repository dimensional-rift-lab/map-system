import { $, esc, dist, time, clock, turnIcon, speed } from './format.js';
import { InstructionBuilder } from '../routing/instructions.js';
import { Navigator } from '../nav/navigator.js';
import { SimulatedDrive } from '../nav/sources.js';
import { prefs } from '../store/storage.js';

/** The Go tab: pick start, stops and destination, see the route and its steps, start guidance. */
export class GoPanel {
  constructor(app) {
    this.app = app;
    this.plan = { from: null, stops: [], to: null };
    this.tap = null;
    const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    $('depart').value = d.toISOString().slice(0, 16);
    $('depart').addEventListener('change', () => this.route());
    $('tapTo').onclick = () => this.use('to');
    $('tapFrom').onclick = () => this.use('from');
    $('tapStop').onclick = () => this.use('stop');
    $('tapSave').onclick = () => this.savePlace();
    $('fromGps').onclick = () => this.fromGps();
    $('swap').onclick = () => { [this.plan.from, this.plan.to] = [this.plan.to, this.plan.from]; this.plan.stops.reverse(); this.render(); this.route(); };
    $('startLive').onclick = () => this.start('live');
    $('startSim').onclick = () => this.start('sim');
    $('clearRoute').onclick = () => this.clear();
    app.bus.on('map:tap', (p) => { if (!app.nav.active) this.showTap(p.x, p.y); });
  }

  departAt() { const v = $('depart').value; const d = v ? new Date(v) : new Date(); return Number.isFinite(d.getTime()) ? d : new Date(); }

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
    return { name: e.name || (e.source === 'learned' ? 'New road' : 'Unnamed road'), sub: e.source === 'learned' ? 'Road learned from your trips' : `${dist(near[0].d)} from the road` };
  }

  showTap(x, y, label) {
    const n = label ? { name: label, sub: '' } : this.nameFor(x, y);
    this.tap = { x, y, name: n.name };
    $('tapName').textContent = n.name;
    $('tapSub').textContent = n.sub;
    $('tapcard').hidden = false;
    this.app.showTab('go');
    this.app.sheet('mid');
    this.pins();
  }

  use(kind) {
    if (!this.tap) return;
    const p = { ...this.tap };
    if (kind === 'from') this.plan.from = p;
    else if (kind === 'to') { if (!this.plan.from && this.app.livePos) this.plan.from = { x: this.app.livePos.x, y: this.app.livePos.y, name: 'Your position' }; this.plan.to = p; }
    else this.plan.stops.push(p);
    this.tap = null;
    $('tapcard').hidden = true;
    this.render();
    this.route();
  }

  fromGps() {
    if (this.app.livePos) { this.plan.from = { x: this.app.livePos.x, y: this.app.livePos.y, name: 'Your position' }; this.render(); this.route(); return; }
    if (!this.app.env.canUseGps) { this.app.gpsProblem(); return; }
    const off = this.app.bus.on('gps:fix', (f) => { off(); this.plan.from = { x: f.x, y: f.y, name: 'Your position' }; this.render(); this.route(); });
    this.app.location.hold('view');
  }

  savePlace() {
    if (!this.tap) return;
    const name = this.tap.name === 'Dropped pin' ? `Saved place ${this.app.world.saved.length + 1}` : this.tap.name;
    this.app.world.savePlace(name, this.tap.x, this.tap.y);
    this.app.toast(`Saved "${name}". Find it in search.`);
    $('tapcard').hidden = true;
    this.renderSaved();
  }

  render() {
    const set = (id, p, empty) => { const el = $(id); el.textContent = p ? p.name : empty; el.classList.toggle('empty', !p); };
    set('fromLbl', this.plan.from, 'Start: tap the map or search');
    set('toLbl', this.plan.to, 'Destination: tap the map or search');
    $('stopList').innerHTML = this.plan.stops.map((s, i) => `<div class="stopfield"><span class="dot" style="background:#7c3aed"></span><span class="lbl">Stop ${i + 1}: ${esc(s.name)}</span><button class="btn small" data-rm="${i}">Remove</button></div>`).join('');
    $('stopList').querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { this.plan.stops.splice(+b.dataset.rm, 1); this.render(); this.route(); }));
    this.renderSaved();
    this.pins();
  }

  renderSaved() {
    const s = this.app.world.saved;
    $('savedBox').innerHTML = s.length ? `<h3>Saved places</h3>${s.map((p, i) => `<div class="row"><button class="btn small" data-go="${i}">${esc(p.name)}</button><button class="btn small" data-del="${i}" aria-label="Remove ${esc(p.name)}">Remove</button></div>`).join('')}` : '';
    $('savedBox').querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => { const p = s[+b.dataset.go]; this.app.view.centerOn(p.x, p.y); this.showTap(p.x, p.y, p.name); }));
    $('savedBox').querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { this.app.world.removePlace(+b.dataset.del); this.renderSaved(); }));
  }

  pins() {
    const pins = [];
    if (this.plan.from) pins.push({ ...this.plan.from, kind: 'start' });
    this.plan.stops.forEach((s, i) => pins.push({ ...s, kind: 'stop', label: String(i + 1) }));
    if (this.plan.to) pins.push({ ...this.plan.to, kind: 'end' });
    if (this.tap) pins.push({ ...this.tap, kind: 'tap' });
    this.app.view.overlay.pins = pins;
    this.app.view.redraw();
  }

  route() {
    const { from, to, stops } = this.plan;
    const out = $('routeOut');
    if (!from || !to) { out.innerHTML = ''; $('steps').innerHTML = ''; $('startRow').hidden = true; this.app.view.overlay.route = null; this.app.view.redraw(); return; }
    const w = this.app.world, depart = this.departAt();
    const r = w.router.routeVia([from, ...stops, to], { depart });
    if (!r) { this.noRoute(out, [from, ...stops, to]); return; }
    this.current = r;
    const sp = w.learner.speeds;
    let learnedM = 0, defaultT = 0;
    for (const l of r.legs) { if (sp.obs.has(l.edge.id)) learnedM += l.len; defaultT += l.len / sp.defaultSpeed(l.edge); }
    const newRoad = r.legs.some((l) => l.edge.source === 'learned');
    const share = r.distance ? learnedM / r.distance : 0;
    const diff = r.duration - defaultT;
    out.innerHTML = `<div class="summary"><span class="big">${time(r.duration)}</span><span>${dist(r.distance)}</span><span class="muted">arrive ${clock(new Date(depart.getTime() + r.duration * 1000))}</span></div>
      <p class="muted">${share > 0.02 ? `Real speeds from your trips cover ${Math.round(share * 100)}% of this route.` : 'No trips on these roads yet, so the time uses normal speeds for each road type.'}${Math.abs(diff) > 30 && share > 0.02 ? ` A plain map would say ${time(defaultT)}.` : ''}${newRoad ? ' It uses a road your trips added.' : ''}</p>`;
    const steps = new InstructionBuilder(w.graph).build(r);
    $('steps').innerHTML = steps.map((s) => `<li>${turnIcon(s.type)}<span>${esc(s.text)}</span><small>${s.type === 'arrive' ? '' : dist(s.dist)}</small></li>`).join('');
    $('startRow').hidden = false;
    this.app.view.overlay.route = r;
    this.app.view.redraw();
  }

  /** No route: often the streets out there are not loaded yet, so offer to get them. */
  noRoute(out, points) {
    const { area, env, world } = this.app, box = area.boxAround(points);
    const offer = env.canUseServices && !world.isSample && points.some((p) => !world.contains(p.x, p.y, 0));
    this.current = null;
    out.innerHTML = !offer ? '<p class="note">No road connects those points on this map.</p>'
      : area.fits(box) ? '<div class="note">Part of this trip is outside your loaded streets.<div class="row"><button class="btn small primary" id="loadTrip">Load the streets for it</button></div></div>'
      : '<p class="note">That is farther than one street download covers. Pick a closer place, or load areas along the way on the Map tab.</p>';
    const b = $('loadTrip');
    if (b) b.onclick = () => area.load(box);
    $('steps').innerHTML = '';
    $('startRow').hidden = true;
    this.app.view.overlay.route = null;
    this.app.view.redraw();
  }

  /** The map underneath changed its origin: move the chosen points with it. */
  reproject(from, to) {
    const move = (p) => { if (!p) return p; const [x, y] = to.toXY(...from.toLatLon(p.x, p.y)); return { ...p, x, y }; };
    this.plan = { from: move(this.plan.from), stops: this.plan.stops.map(move), to: move(this.plan.to) };
    this.tap = move(this.tap);
    this.current = null;
    this.render();
  }

  clear() { this.plan = { from: null, stops: [], to: null }; this.current = null; this.render(); this.route(); }

  start(mode) {
    if (!this.current) return;
    const app = this.app;
    if (mode === 'live') {
      if (!app.env.canUseGps) { app.gpsProblem(); return; }
      const gps = app.location.source('nav');
      app.nav.begin(this.current, [...this.plan.stops, this.plan.to], gps, { label: 'GPS' });
      gps.start();
    } else {
      const sim = new SimulatedDrive(this.current, app.world.graph.projection, prefs.get('simSpeed', 4));
      app.nav.begin(this.current, [...this.plan.stops, this.plan.to], sim, { label: 'Simulated drive, 4x speed' });
      sim.onEnd = () => app.toast('Simulated drive finished.');
      sim.start();
    }
  }
}

/** The driving screen: next turn banner, arrival time, and the follow camera. */
export class NavHud {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.navigator = new Navigator({ router: app.world.router, bus: app.bus });
    $('navEnd').onclick = () => this.end();
    $('navVoice').onclick = () => { this.voice = !this.voice; prefs.set('voice', this.voice); this.voiceBtn(); };
    $('navRec').onclick = () => app.trips.toggleRecord();
    this.voice = prefs.get('voice', false);
    app.bus.on('nav:progress', (s) => this.show(s));
    app.bus.on('nav:rerouted', (s) => { app.toast('New route from here'); app.view.overlay.route = this.navigator.route; this.show(s); });
    app.bus.on('nav:stop-reached', () => app.toast('Stop reached. On to the next one.'));
    app.bus.on('nav:arrived', () => { app.toast('You have arrived.'); setTimeout(() => this.end(), 2500); });
    app.bus.on('gps:status', ({ state }) => { if (state === 'denied' && this.source?.kind === 'live') this.end(); });
  }

  voiceBtn() { $('navVoice').textContent = this.voice ? 'Voice on' : 'Voice off'; $('navVoice').setAttribute('aria-pressed', String(this.voice)); this.navigator.voice = this.voice; this.navigator.imperial = prefs.get('units', 'mi') === 'mi'; }

  /** Start following a source. With a route it gives turn-by-turn; without one it just follows (replay). */
  begin(route, destinations, source, { label = '' } = {}) {
    const app = this.app;
    this.end(true);
    this.navigator.router = app.world.router;
    this.source = source;
    this.label = label;
    this.active = true;
    if (route) this.navigator.start(route, destinations);
    $('navbanner').hidden = false; $('navbar').hidden = false;
    $('sheet').hidden = true; $('top').hidden = true; $('app').classList.add('driving');
    this.voiceBtn();
    $('navRec').hidden = source.kind !== 'live';
    this.recLabel();
    app.view.startFollow('nav', Math.max(app.view.scale, 1.4));
    app.bus.emit('hud:begin', { kind: source.kind });
    if (!route) { $('navIcon').innerHTML = turnIcon('depart').replace(/^<svg[^>]*>|<\/svg>$/g, ''); $('navDist').textContent = 'Replay'; $('navText').textContent = label; $('navThen').textContent = ''; $('navEta').textContent = ''; }
    this.off = source.onFix((f) => this.fix(f));
    if (source.kind === 'live' && !app.recorder.recording) app.trips.toggleRecord(); // every guided drive teaches the map
  }

  recLabel() { $('navRec').innerHTML = this.app.recorder.recording ? '<span class="recdot"></span>Recording' : 'Record'; }

  fix(f) {
    const app = this.app;
    let heading = f.heading;
    if (this.navigator.active) {
      const st = this.navigator.update(f);
      if (st) heading = st.heading;
    } else if (!this.navigator.route) {
      $('navLeft').textContent = `${f.speed != null ? speed(f.speed) : ''}`;
    }
    app.view.overlay.pos = { x: f.x, y: f.y, acc: f.acc, heading };
    app.view.followPos([f.x, f.y], heading);
    app.view.redraw();
  }

  show(s) {
    if (!s?.next) return;
    $('navIcon').innerHTML = turnIcon(s.next.type).replace(/^<svg[^>]*>|<\/svg>$/g, '');
    $('navIcon').setAttribute('fill', 'none'); $('navIcon').setAttribute('stroke', 'currentColor'); $('navIcon').setAttribute('stroke-width', '4.5'); $('navIcon').setAttribute('stroke-linecap', 'round'); $('navIcon').setAttribute('stroke-linejoin', 'round');
    $('navDist').textContent = dist(s.toNext);
    $('navText').textContent = s.next.text;
    const after = this.navigator.steps[s.stepIndex + 1];
    $('navThen').textContent = after && s.next.type !== 'arrive' ? `Then ${after.text[0].toLowerCase()}${after.text.slice(1)}` : this.label;
    $('navEta').textContent = clock(s.eta);
    $('navLeft').textContent = `${time(s.seconds)} · ${dist(s.remaining)}${s.speed != null ? ` · ${speed(s.speed)}` : ''}`;
  }

  end(silent) {
    if (!this.active) return;
    this.active = false;
    this.off?.();
    this.source?.stop();
    this.navigator.stop('ended');
    this.navigator.route = null;
    const app = this.app;
    if (app.recorder.recording) app.trips.toggleRecord();
    $('navbanner').hidden = true; $('navbar').hidden = true; $('sheet').hidden = false; $('top').hidden = false; $('app').classList.remove('driving');
    app.view.stopFollow(); app.view.rot = 0;
    app.bus.emit('hud:end', {});
    app.view.overlay.pos = app.livePos ? { ...app.livePos } : null;
    app.view.overlay.route = app.go.current || null;
    app.view.redraw();
  }
}
