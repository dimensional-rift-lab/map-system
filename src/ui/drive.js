import { $, dist, clock, speedParts, turnIcon, esc } from './format.js';
import { stepRows } from './go.js';
import { Navigator } from '../nav/navigator.js';
import { prefs } from '../store/storage.js';
import { icon } from './icons.js';

const STAY_AFTER_ARRIVAL = 4000; // ms

/** The driving screen: the next-turn sign, arrival time, speed, the list of turns, and the follow camera. */
export class NavHud {
  constructor(app) {
    const { bus } = app;
    this.app = app;
    this.active = false;
    this.navigator = new Navigator({ router: app.world.router, bus });
    this.voice = prefs.get('voice', false);
    $('navEnd').onclick = () => this.end();
    $('navVoice').onclick = () => { this.voice = !this.voice; prefs.set('voice', this.voice); this.renderVoice(); if (this.voice) this.navigator.say('Voice on'); };
    $('navSteps').onclick = () => this.showSteps($('navbar').dataset.steps === 'off');
    bus.on('nav:progress', (s) => this.show(s));
    bus.on('nav:rerouted', (s) => { app.toast('New route from here.'); app.view.overlay.route = this.navigator.route; this.renderSteps(); this.show(s); });
    bus.on('nav:lost', () => app.toast('You are off the route, and no road on this map leads back to it from here.', 6000));
    bus.on('nav:stop-reached', () => app.toast('Stop reached. On to the next one.'));
    bus.on('nav:arrived', () => { this.arrived(); this.leaving = setTimeout(() => { const live = this.source.kind === 'live'; this.end(); if (live) app.go.clear(); }, STAY_AFTER_ARRIVAL); });
    bus.on('gps:status', ({ state }) => { if (state === 'denied' && this.source?.kind === 'live') this.end(); });
  }

  /** Start following a source. With a route it gives turn-by-turn; without one it just follows (replay). */
  begin(route, destinations, source, { label = '' } = {}) {
    const { app } = this;
    this.end();
    Object.assign(this, { source, label, active: true, target: destinations.at(-1)?.name, done: false });
    this.navigator.router = app.world.router;
    if (route) this.navigator.start(route, destinations);
    $('navbanner').hidden = false;
    $('navbanner').dataset.kind = route ? source.kind : 'replay';
    $('navThen').hidden = true;
    $('navRec').hidden = source.kind !== 'live';
    $('navVoice').hidden = !route;
    $('navSteps').hidden = !route;
    for (const id of ['navEta', 'navMin', 'navLeft']) $(id).parentElement.hidden = !route;
    $('speedo').hidden = true;
    this.renderSteps();
    this.showSteps(false);
    this.renderVoice();
    if (!route) { $('navDist').textContent = 'Replay'; $('navText').textContent = label; }
    app.shell.driving(true);
    app.view.overlay.route = route;
    app.view.startFollow('nav', 1.5);
    app.bus.emit('hud:begin', { kind: source.kind });
    this.off = source.onFix((f) => this.fix(f));
    if (source.kind === 'live') app.record.start(); // every guided drive teaches the map
  }

  fix(f) {
    const { app } = this;
    let { heading } = f;
    if (this.navigator.active) { const st = this.navigator.update(f); if (st) heading = st.heading; }
    if (!this.active) return;
    if (f.speed != null) this.renderSpeed(f.speed);
    app.view.overlay.pos = { x: f.x, y: f.y, acc: f.acc, heading, driving: true };
    app.view.followPos([f.x, f.y], heading, f.speed);
    app.view.redraw();
  }

  show(s) {
    if (!s?.next || this.done) return;
    const { steps } = this.navigator, after = steps[s.stepIndex + 1];
    this.sign(s.next.type, dist(s.toNext), s.next.text);
    $('navThen').hidden = !(after || this.label);
    $('navThen').innerHTML = after ? `Then ${turnIcon(after.type)}<span>${esc(shortly(after))}</span>` : `<span>${esc(this.label)}</span>`;
    $('navEta').textContent = clock(s.eta).replace(/\s?[AP]M$/i, '');
    $('navEtaLbl').textContent = /PM$/i.test(clock(s.eta)) ? 'PM arrival' : /AM$/i.test(clock(s.eta)) ? 'AM arrival' : 'arrival';
    $('navMin').textContent = minutes(s.seconds);
    $('navLeft').textContent = dist(s.remaining);
    this.app.view.overlay.along = s.along;
    [...$('navList').children].forEach((li, i) => { li.classList.toggle('past', s.stepIndex >= 0 && i < s.stepIndex); li.classList.toggle('now', i === s.stepIndex); if (i === s.stepIndex) li.lastElementChild.textContent = dist(s.toNext); });
    if (this.shown !== s.stepIndex) { this.shown = s.stepIndex; $('navList').children[s.stepIndex]?.scrollIntoView({ block: 'nearest' }); }
  }

  arrived() {
    this.done = true;
    this.sign('arrive', 'Arrived', this.target && this.target !== 'Dropped pin' ? this.target : 'You are at your destination');
    $('navThen').hidden = true;
  }

  sign(type, big, text) {
    if (this.signType !== type) { this.signType = type; $('navIcon').innerHTML = turnIcon(type).replace(/^<svg[^>]*>|<\/svg>$/g, ''); }
    $('navDist').textContent = big;
    $('navText').textContent = text;
  }

  renderSteps() { this.shown = null; $('navList').innerHTML = this.navigator.route ? stepRows(this.navigator.steps, { until: true }) : ''; }
  showSteps(on) { $('navbar').dataset.steps = on ? 'on' : 'off'; $('navSteps').setAttribute('aria-pressed', String(on)); }
  renderSpeed(ms) { const [n, unit] = speedParts(ms); $('speedo').hidden = false; $('speedNow').textContent = n; $('speedUnit').textContent = unit; }
  renderVoice() {
    $('navVoice').innerHTML = `${icon(this.voice ? 'voice' : 'mute')}<span>Voice ${this.voice ? 'on' : 'off'}</span>`;
    $('navVoice').setAttribute('aria-pressed', String(this.voice));
    this.navigator.voice = this.voice;
    this.navigator.imperial = prefs.get('units', 'mi') === 'mi';
  }

  end() {
    clearTimeout(this.leaving);
    if (!this.active) return;
    const { app } = this;
    this.active = false;
    this.off?.();
    this.source?.stop();
    this.navigator.stop('ended');
    this.navigator.route = null;
    if (this.source?.kind === 'live' && app.recorder.recording) app.record.stop();
    $('navbanner').hidden = true;
    $('speedo').hidden = true;
    app.view.stopFollow(); app.view.rot = 0;
    app.view.overlay.pos = app.livePos ? { ...app.livePos } : null;
    app.view.overlay.along = 0;
    app.view.overlay.route = app.go.current || null;
    app.shell.driving(false);
    app.bus.emit('hud:end', {});
    app.view.redraw();
  }
}

const shortly = (step) => (step.type === 'arrive' ? 'your destination' : step.type === 'stop' ? step.text.replace('Arrive at ', '') : step.name || step.text);
const minutes = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`; };
