import { $, dist, speed, span } from './format.js';
import { icon } from './icons.js';

/** Recording a drive, from whichever button: the one on the map, on Trips, or on the driving screen. */
export class RecordControl {
  constructor(app) {
    this.app = app;
    $('recFab').onclick = $('recBtn').onclick = $('recStop').onclick = $('navRec').onclick = () => this.toggle();
    app.bus.on('rec:fix', (r) => { this.last = r; this.tick(); });
    app.bus.on('gps:status', ({ state }) => { if (state === 'denied' && this.on) this.stop(); });
    this.render();
  }

  get on() { return this.app.recorder.recording; }

  toggle() { if (this.on) this.stop({ show: !this.app.nav.active }); else this.start(); }

  start() {
    const { app } = this;
    if (this.on) return;
    if (!app.env.canUseGps) { app.gpsProblem(); return; }
    this.last = null;
    app.recorder.start();
    this.timer = setInterval(() => this.tick(), 1000);
    this.render();
    if (!app.nav.active && !app.shell.isSide) app.shell.resize('peek');
    app.location.hold('rec');
  }

  /** `show` opens what the drive taught; otherwise a short message says so. */
  async stop({ show = false } = {}) {
    const { app } = this, trace = app.recorder.stop();
    clearInterval(this.timer);
    app.location.letGo('rec');
    this.render();
    if (!trace) { app.toast('That recording was too short to learn from, so it was not kept.', 5000); return; }
    await this.keep(trace);
    if (show) { app.shell.open('trips', 'half'); $('pane-trips').scrollTop = 0; } else app.toast('Drive saved. Trips shows what it taught the map.', 5000);
  }

  /** Learn from a finished recording, or keep it for later if its streets are not loaded yet. */
  async keep(trace) {
    const { app } = this;
    if (!app.world.isSample && app.world.covers(trace)) app.trips.report([await app.world.learn(trace)]);
    else {
      await app.inbox.add(trace);
      app.trips.report([], ['No streets are loaded where you drove, so the map can\'t learn from it yet. Load them under Settings and it happens by itself.'], 'Drive saved');
    }
    await app.recorder.forget();
  }

  /** A drive cut short by a crash or a closed page: keep what was recorded. */
  async recover() {
    const t = await this.app.recorder.recover();
    if (!t) return;
    await this.keep(t);
    this.app.toast('Your last recording was cut short. Everything up to then is saved under Trips.', 8000);
  }

  render() {
    const { on } = this;
    $('recFab').hidden = on;
    $('recLive').hidden = !on;
    $('recBtn').innerHTML = on ? 'Stop recording' : `${icon('trips')}Record a drive`;
    $('recBtn').classList.toggle('rec', on);
    $('recBtn').classList.toggle('primary', !on);
    $('navRec').classList.toggle('live', on);
    $('navRec').setAttribute('aria-pressed', String(on));
    $('navRecLbl').textContent = on ? 'Recording' : 'Record';
    this.tick();
  }

  tick() {
    const { recorder } = this.app;
    $('recStatus').textContent = !this.on ? '' : this.last ? `Recording: ${span(Date.now() - recorder.startedAt)}, ${dist(this.last.metres)}` : 'Recording. Waiting for GPS.';
    if (!this.on) return;
    $('recTime').textContent = span(Date.now() - recorder.startedAt);
    $('recDist').textContent = this.last ? `${dist(this.last.metres)}${this.last.speed != null ? ` · ${speed(this.last.speed)}` : ''}` : 'Waiting for GPS';
  }
}
