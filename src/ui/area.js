import { $, dist } from './format.js';
import { StreetLibrary } from '../app/streets.js';
import { prefs } from '../store/storage.js';

const BUTTONS = ['areaLoad', 'loadHere', 'loadView', 'loadThis'];
const CLOSE_ENOUGH = 0.02; // px per metre; zoomed out further than this, "here" means nothing

/** Getting real streets: the card and the map button that offer them where there are none, and the buttons in Settings. */
export class AreaPanel {
  constructor(app) {
    this.app = app;
    const size = $('areaSize');
    size.value = String(prefs.get('areaSize', 6400));
    size.onchange = () => prefs.set('areaSize', +size.value);
    $('areaLoad').onclick = () => this.loadAround(this.bareSpot());
    $('loadHere').onclick = () => this.loadHere();
    $('loadView').onclick = $('loadThis').onclick = () => this.loadAround({ x: app.view.cx, y: app.view.cy });
    app.bus.on('map:view', () => this.renderOffer());
    app.bus.on('ui:size', () => this.renderOffer());
  }

  /** The place in question with no streets under it: the one picked, or else the live position. */
  bareSpot() {
    const { env, world, go, livePos } = this.app;
    if (!env.canUseServices || world.isSample) return null;
    return [go.tap, livePos].filter(Boolean).slice(0, 1).find((p) => !world.hasStreetsAt(p.x, p.y)) || null;
  }

  render() {
    const { app } = this;
    $('areaCard').hidden = !this.bareSpot();
    $('areaWhy').textContent = app.go.tap ? 'Routes to this place need its streets. Load them once and they work with no signal too.' : 'Load the streets around you once, and routes work here even with no signal.';
    $('welcome').hidden = !app.env.canUseGps || !!app.livePos || !app.world.isSample;
    this.renderOffer();
  }

  /** On the map itself: the part being looked at has no streets yet. */
  renderOffer() {
    const { app } = this, { view, world, env } = app;
    const bare = env.canUseServices && !world.isSample && !this.busy && !app.nav.active && view.scale > CLOSE_ENOUGH && !world.hasStreetsAt(view.cx, view.cy);
    $('loadThis').hidden = !bare || (!$('areaCard').hidden && (app.shell.isSide || app.shell.size !== 'peek'));
  }

  say(text) { for (const id of ['areaStatus', 'loadStatus']) $(id).textContent = text; }

  async loadHere() {
    const p = this.app.livePos;
    if (p) { await this.loadLatLon(p.lat, p.lon); return; }
    const { app } = this;
    if (app.env.canUseGps) app.toast('Finding you first. Then load the streets.', 5000);
    app.live.locate();
  }
  async loadAround(p) { if (p) await this.loadLatLon(...this.app.world.graph.projection.toLatLon(p.x, p.y)); }
  async loadLatLon(lat, lon) { await this.load(StreetLibrary.around(lat, lon, +$('areaSize').value)); }

  /** Streets covering a list of {x, y} points, for a trip that leaves the loaded area. */
  boxAround(points) {
    const ll = points.map((p) => this.app.world.graph.projection.toLatLon(p.x, p.y));
    const la = ll.map((p) => p[0]), lo = ll.map((p) => p[1]);
    const a = StreetLibrary.around(Math.min(...la), Math.min(...lo), 1500), b = StreetLibrary.around(Math.max(...la), Math.max(...lo), 1500);
    return [a[0], a[1], b[2], b[3]];
  }
  fits(box) { return StreetLibrary.km2(box) <= 450; }

  async load(box) {
    const { app } = this;
    if (this.busy) return;
    if (app.nav.active) { app.toast('End the drive first, then load streets.'); return; }
    this.setBusy(true);
    this.say('Loading streets. A big area can take a minute.');
    try {
      await app.useStreets(await app.streets.addArea(box));
      const text = `Streets loaded. This device now has ${dist(app.world.graph.totalLength((e) => e.source === 'base'))} of road.`;
      this.say(text);
      app.toast(text, 5000);
    } catch (e) { console.warn(e); this.say(e.message); app.toast(e.message, 7000); } finally { this.setBusy(false); this.render(); }
  }
  setBusy(on) { this.busy = on; for (const id of BUTTONS) $(id).disabled = on; this.app.busy(on ? 'Loading streets...' : ''); this.renderOffer(); }
}
