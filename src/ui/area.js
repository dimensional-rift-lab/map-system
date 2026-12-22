import { $, dist } from './format.js';
import { StreetLibrary } from '../app/streets.js';
import { prefs } from '../store/storage.js';

/** Getting real streets: the card that offers them where the map has none, and the Map tab's buttons. */
export class AreaPanel {
  constructor(app) {
    this.app = app;
    const size = $('areaSize');
    size.value = String(prefs.get('areaSize', 6400));
    size.onchange = () => prefs.set('areaSize', +size.value);
    $('areaLoad').onclick = () => this.loadHere();
    $('loadHere').onclick = () => this.loadHere();
    $('loadView').onclick = () => this.loadView();
  }

  render() {
    const { app } = this, p = app.livePos;
    const missing = app.env.canUseServices && p && !app.world.hasStreetsAt(p.x, p.y);
    $('areaCard').hidden = !missing;
    $('welcome').hidden = !app.env.canUseGps || !!p || !app.world.isSample;
  }

  say(text) { for (const id of ['areaStatus', 'loadStatus']) $(id).textContent = text; }

  async loadHere() {
    const p = this.app.livePos;
    if (!p) { this.app.live.locate(); this.say('Waiting for your position. Tap again once the map finds you.'); return; }
    await this.load(StreetLibrary.around(p.lat, p.lon, +$('areaSize').value));
  }

  async loadView() {
    const { view, world } = this.app;
    const [x, y] = view.toWorld(view.w / 2, view.h / 2);
    const [lat, lon] = world.graph.projection.toLatLon(x, y);
    await this.load(StreetLibrary.around(lat, lon, +$('areaSize').value));
  }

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
    if (app.nav.active) { app.toast('End guidance first, then load streets.'); return; }
    this.busy = true;
    for (const id of ['areaLoad', 'loadHere', 'loadView']) $(id).disabled = true;
    this.say('Downloading streets. A big area can take a minute...');
    try {
      const json = await app.streets.addArea(box);
      await app.useStreets(json);
      const g = app.world.graph;
      this.say(`Loaded. Your map now has ${dist(g.totalLength((e) => e.source === 'base'))} of road and ${g.places.length.toLocaleString()} places.`);
    } catch (e) { console.warn(e); this.say(e.message); app.toast(e.message, 6000); } finally {
      this.busy = false;
      for (const id of ['areaLoad', 'loadHere', 'loadView']) $(id).disabled = false;
      this.render();
    }
  }
}
