import { EventBus } from '../core/events.js';
import { Persistence, prefs } from '../store/storage.js';
import { BackupService } from '../store/backup.js';
import { Environment } from '../platform/environment.js';
import { WakeLockKeeper } from '../platform/wakelock.js';
import { FileSaver } from '../platform/files.js';
import { OfflineApp } from '../platform/offline.js';
import { SERVICES } from '../services/config.js';
import { AddressFinder } from '../services/address.js';
import { TripInbox } from '../learn/inbox.js';
import { LiveLocation } from '../nav/location.js';
import { TripRecorder } from '../nav/recorder.js';
import { MapView } from '../ui/mapview.js';
import { PictureLayer } from '../ui/pictures.js';
import { CreditLine } from '../ui/credit.js';
import { $ } from '../ui/format.js';
import { GoPanel, NavHud } from '../ui/go.js';
import { TripsPanel } from '../ui/trips.js';
import { LearnedPanel } from '../ui/learned.js';
import { MapPanel } from '../ui/mappanel.js';
import { AreaPanel } from '../ui/area.js';
import { LiveHud } from '../ui/live.js';
import { SearchBox } from '../ui/search.js';
import { StreetLibrary } from './streets.js';
import { World, SAMPLE_ID } from './world.js';

const TABS = ['go', 'trips', 'learned', 'map'];

/** Composition root: builds the pieces, connects them through the event bus, and owns the screen state. */
class App {
  async boot() {
    this.env = new Environment();
    this.env.mark(document.documentElement);
    this.bus = new EventBus();
    this.store = new Persistence({ cloud: !this.env.onWeb });
    this.store.onProblem = (msg) => this.toast(msg, 9000);
    this.backup = new BackupService(this.store);
    this.inbox = new TripInbox(this.store);
    this.files = new FileSaver(this.env);
    this.wake = new WakeLockKeeper();
    this.location = new LiveLocation({ bus: this.bus, projection: () => this.world.graph.projection });
    this.recorder = new TripRecorder(this.bus, this.store);
    this.streets = new StreetLibrary({ store: this.store });
    this.addresses = new AddressFinder();
    this.offline = new OfflineApp(this.env, { onUpdate: () => ($('updateNote').hidden = false) });

    this.view = new MapView($('map'), this.bus);
    this.world = await World.open(this.store, this.bus, (await this.store.currentMap()) || SAMPLE_ID);
    await this.world.load();
    this.view.setWorld(this.world.graph, this.world.learner);

    this.credit = new CreditLine(this);
    this.nav = new NavHud(this);
    this.go = new GoPanel(this);
    this.trips = new TripsPanel(this);
    this.learned = new LearnedPanel(this);
    this.mapPanel = new MapPanel(this);
    this.area = new AreaPanel(this);
    this.live = new LiveHud(this);
    this.searchBox = new SearchBox(this);
    this.bindChrome();
    this.bus.on('world:changed', () => this.refresh());
    this.refresh();
    this.go.render();
    this.startPictures();
    this.offline.start();
    await this.recoverDrive();
    if (this.world.isSample && !this.world.trips.length && !this.env.onWeb) this.toast('This is a made-up sample town. Open Trips and tap Learn from 12 sample trips to watch it learn.', 7000);
  }

  startPictures() {
    this.pictures = new PictureLayer($('pictures'), { styles: SERVICES.pictures.styles, onChange: () => { this.credit.render(); this.mapPanel.renderPictures(); this.view.redraw(); } });
    this.view.pictures = this.pictures;
    this.updatePictures();
  }
  /** Pictures are for real places; the made-up town has none. */
  updatePictures() { this.pictures?.show(this.env.canUseServices && !this.world.isSample && prefs.get('layer.pictures', true)); }

  /** A drive cut short by a crash or a closed page: keep what was recorded. */
  async recoverDrive() {
    const t = await this.recorder.recover();
    if (!t) return;
    await this.trips.learnOne(t);
    this.toast('Your last recording was cut short. Everything up to then is saved on the Trips tab.', 8000);
  }

  bindChrome() {
    for (const t of TABS) $(`tab-${t}`).onclick = () => { this.showTab(t); if ($('sheet').dataset.size === 'min') this.sheet('mid'); };
    $('handle').onclick = () => { const s = $('sheet').dataset.size; this.sheet(s === 'min' ? 'mid' : s === 'mid' ? 'max' : 'min'); };
    $('zin').onclick = () => this.view.zoomAt(this.view.w / 2, this.view.h / 2, 1.6);
    $('zout').onclick = () => this.view.zoomAt(this.view.w / 2, this.view.h / 2, 1 / 1.6);
    $('recenter').onclick = () => { if (this.nav.active) this.view.startFollow('nav'); else this.live.locate(); };
    $('layersBtn').onclick = () => { const m = $('layermenu'); m.hidden = !m.hidden; $('layersBtn').setAttribute('aria-expanded', String(!m.hidden)); };
    this.bus.on('map:tap', () => { $('layermenu').hidden = true; });
    const ly = { lyLearned: 'learned', lySpeeds: 'speeds', lyTraces: 'traces' };
    for (const [id, k] of Object.entries(ly)) {
      $(id).checked = prefs.get(`layer.${k}`, this.view.layers[k]);
      this.view.layers[k] = $(id).checked;
      $(id).onchange = () => { this.view.layers[k] = $(id).checked; prefs.set(`layer.${k}`, $(id).checked); this.view.redraw(); };
    }
  }

  showTab(t) { for (const x of TABS) { $(`tab-${x}`).setAttribute('aria-selected', String(x === t)); $(`pane-${x}`).hidden = x !== t; } }

  sheet(size) {
    $('sheet').dataset.size = size;
    $('toast').style.bottom = size === 'min' ? '150px' : size === 'max' ? '88dvh' : 'calc(48dvh + 26px)';
  }

  /** The world object was rebuilt (relearn, reset, backup loaded): point everything at it. */
  onWorld({ keepView = false } = {}) {
    if (keepView) { this.view.graph = this.world.graph; this.view.learner = this.world.learner; } else this.view.setWorld(this.world.graph, this.world.learner);
    this.nav.navigator.router = this.world.router;
    this.updatePictures();
    this.go.route();
    this.refresh();
  }

  refresh() {
    if (this.view.graph !== this.world.graph) { this.view.graph = this.world.graph; this.view.learner = this.world.learner; }
    this.trips.render();
    this.learned.render();
    this.mapPanel.render();
    this.area.render();
    this.credit.render();
    if (this.go.current) this.go.route();
    this.view.redraw();
  }

  /** Put another map on screen. Points already chosen and the live position move over to it. */
  setWorld(world, { keepPlan = false, keepView = false } = {}) {
    const from = this.world.graph.projection, to = world.graph.projection;
    this.nav.end();
    const [lat, lon] = from.toLatLon(this.view.cx, this.view.cy);
    this.world = world;
    if (keepPlan) this.go.reproject(from, to); else this.go.clear();
    if (this.livePos) { const [x, y] = to.toXY(this.livePos.lat, this.livePos.lon); this.livePos = { ...this.livePos, x, y }; this.view.overlay.pos = { ...this.livePos }; }
    this.view.overlay.trace = null;
    this.onWorld({ keepView });
    if (keepView) { [this.view.cx, this.view.cy] = to.toXY(lat, lon); this.view.redraw(); }
  }

  async switchMap(mapId) {
    await this.store.setCurrentMap(mapId);
    const world = await World.open(this.store, this.bus, mapId);
    await world.load();
    this.setWorld(world);
    this.toast(`Now using ${world.graph.meta.name}.`);
  }

  /** Show a place that has no streets loaded: just the picture and the position. */
  async showBlankAt({ lat, lon }) {
    this.setWorld(World.blank(this.store, this.bus, lat, lon));
    this.view.centerOn(0, 0, 0.25);
    if (this.live.wantFollow && this.livePos) { this.live.wantFollow = false; this.view.startFollow('locate'); this.sheet('mid'); this.showTab('go'); }
  }

  /** Streets were just downloaded: use them, and learn any drives that were waiting for them. */
  async useStreets(json) {
    if (this.world.mapId === this.streets.id) { this.world.grow(json); this.onWorld({ keepView: true }); } else {
      const wasReal = !this.world.isSample, pinned = this.world.isBlank ? this.world.saved.map((p) => ({ ...p, at: this.world.graph.projection.toLatLon(p.x, p.y) })) : [];
      await this.store.setCurrentMap(this.streets.id);
      const world = await World.open(this.store, this.bus, this.streets.id);
      await world.load();
      for (const { name, at } of pinned) { const [x, y] = world.graph.projection.toXY(...at); world.saved.push({ name, x, y }); }
      if (world.trips.length) world.relearn(); // the streets underneath have grown since these were learned
      this.setWorld(world, { keepPlan: wasReal, keepView: wasReal });
      if (!wasReal) { const b = world.graph.bounds(); this.view.centerOn((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 0.15); }
    }
    this.go.route();
    await this.deliverInbox();
  }

  async deliverInbox() {
    const reports = await this.inbox.deliver(this.world);
    if (!reports.length) return;
    this.trips.report(reports, [], 'Learned from drives that were waiting for these streets');
    this.toast(`Learned from ${reports.length} waiting drive${reports.length > 1 ? 's' : ''}.`);
  }

  gpsProblem(message) { this.toast(this.env.canUseGps ? message : 'Pages inside Claude cannot use GPS. Try Drive it (simulated), or open this app on its own web address.', 7000); }

  toast(msg, ms = 3500) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (t.hidden = true), ms);
  }
}

const app = new App();
app.boot().catch((e) => { console.error(e); const t = $('toast'); t.textContent = `Something went wrong while starting: ${e.message}`; t.hidden = false; });
window.__mapApp = app;
