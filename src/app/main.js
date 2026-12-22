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
import { drawIcons } from '../ui/icons.js';
import { Shell } from '../ui/shell.js';
import { Toast } from '../ui/toast.js';
import { MapControls } from '../ui/controls.js';
import { RecordControl } from '../ui/record.js';
import { GoPanel } from '../ui/go.js';
import { NavHud } from '../ui/drive.js';
import { TripsPanel } from '../ui/trips.js';
import { LearnedPanel } from '../ui/learned.js';
import { MapPanel } from '../ui/mappanel.js';
import { AreaPanel } from '../ui/area.js';
import { SettingsPanel } from '../ui/settings.js';
import { BackupPanel } from '../ui/backup.js';
import { LiveHud } from '../ui/live.js';
import { SearchBox } from '../ui/search.js';
import { StreetLibrary } from './streets.js';
import { World, SAMPLE_ID } from './world.js';

/** Composition root: builds the pieces, connects them through the event bus, and owns the screen state. */
class App {
  async boot() {
    this.env = new Environment();
    this.env.mark(document.documentElement);
    drawIcons();
    this.bus = new EventBus();
    this.toasts = new Toast(this.bus);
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
    this.offline = new OfflineApp(this.env, { onUpdate: () => ($('updateBtn').hidden = false) });

    this.view = new MapView($('map'), this.bus);
    this.shell = new Shell({ bus: this.bus, view: this.view });
    this.world = await World.open(this.store, this.bus, (await this.store.currentMap()) || SAMPLE_ID);
    await this.world.load();
    this.view.setWorld(this.world.graph, this.world.learner);

    this.credit = new CreditLine(this);
    this.nav = new NavHud(this);
    this.record = new RecordControl(this);
    this.controls = new MapControls(this);
    this.go = new GoPanel(this);
    this.searchBox = new SearchBox(this);
    this.trips = new TripsPanel(this);
    this.learned = new LearnedPanel(this);
    this.settings = new SettingsPanel(this);
    this.backups = new BackupPanel(this);
    this.mapPanel = new MapPanel(this);
    this.area = new AreaPanel(this);
    this.live = new LiveHud(this);
    $('updateBtn').onclick = () => this.offline.apply();
    this.bindKeys();
    this.bus.on('world:changed', () => this.refresh());
    this.refresh();
    this.go.render();
    this.shell.open('go', $('welcome').hidden ? 'peek' : 'half');
    this.view.fit();
    this.startPictures();
    this.offline.start();
    await this.record.recover();
    this.ready = true;
    if (this.world.isSample && !this.world.trips.length && !this.env.onWeb) this.toast('To watch the map learn, open Trips and press Try 12 sample trips.', 7000);
  }

  startPictures() {
    this.pictures = new PictureLayer($('pictures'), { styles: SERVICES.pictures.styles, onChange: () => { this.credit.render(); this.mapPanel.renderPictures(); this.view.redraw(); } });
    this.view.pictures = this.pictures;
    this.updatePictures();
  }
  /** Pictures are for real places; the made-up town has none. */
  updatePictures() { this.pictures?.show(this.env.canUseServices && !this.world.isSample && prefs.get('layer.pictures', true)); }

  /** Escape steps back; "/" jumps to the search box. */
  bindKeys() {
    document.addEventListener('keydown', (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
      if (e.key === '/' && !typing && !this.nav.active) { e.preventDefault(); this.searchBox.open(); }
      if (e.key !== 'Escape' || typing || this.nav.active) return;
      if (this.go.picking) this.go.pickOnMap(null); else if (this.go.tap) this.go.closeTap();
    });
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
    this.settings.render();
    this.backups.render();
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
    this.trips.clearTrace();
    $('learnReport').innerHTML = '';
    this.onWorld({ keepView });
    if (keepView) { [this.view.cx, this.view.cy] = to.toXY(lat, lon); this.view.redraw(); }
  }

  async switchMap(mapId) {
    await this.store.setCurrentMap(mapId);
    const world = await World.open(this.store, this.bus, mapId);
    await world.load();
    this.setWorld(world);
    this.toast(world.isSample ? 'You are in the practice town now.' : `Now using ${world.graph.meta.name}.`);
  }

  /** Leave the practice town for a real place: on the streets kept here if they cover it, else just the picture. */
  async showRealPlace({ lat, lon }) {
    const mine = await World.open(this.store, this.bus, this.streets.id);
    if (!mine.isSample) await mine.load();
    const covered = !mine.isSample && mine.hasStreetsAt(...mine.graph.projection.toXY(lat, lon));
    if (covered) await this.store.setCurrentMap(mine.mapId);
    this.setWorld(covered ? mine : World.blank(this.store, this.bus, lat, lon));
    const [x, y] = this.world.graph.projection.toXY(lat, lon);
    this.view.centerOn(x, y, 0.4);
    if (this.live.wantFollow && this.livePos) this.live.follow(this.livePos);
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
    this.go.route({ show: true });
    if (this.live.wantFollow || !this.go.planned) this.shell.resize('peek');
    await this.deliverInbox();
  }

  async deliverInbox() {
    const reports = await this.inbox.deliver(this.world);
    if (!reports.length) return;
    this.trips.report(reports, [], 'Learned from drives that were waiting for these streets');
    this.toast(`Learned from ${reports.length} waiting drive${reports.length > 1 ? 's' : ''}.`);
  }

  gpsProblem(message) { this.toast(this.env.canUseGps ? message : 'Pages inside Claude can\'t use GPS. Use Preview here, or open the version on its own web address.', 7000); }

  toast(msg, ms) { this.toasts.show(msg, ms); }
  /** Something that takes a while is under way; an empty text ends it. */
  busy(text) { $('busyChip').textContent = text; $('busyChip').hidden = !text; }
}

const app = new App();
app.boot().catch((e) => { console.error(e); const t = $('toast'); t.textContent = `Something went wrong while starting: ${e.message}`; t.hidden = false; });
window.__mapApp = app;
