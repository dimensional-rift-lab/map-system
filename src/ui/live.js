import { $ } from './format.js';

/**
 * Connects the phone's GPS to the screen: the blue dot, the follow button, the signal message, and
 * keeping the screen on while a drive is guided or recorded.
 */
export class LiveHud {
  constructor(app) {
    this.app = app;
    const { bus } = app;
    bus.on('gps:fix', (f) => this.fix(f));
    bus.on('gps:status', (s) => this.status(s));
    bus.on('gps:resumed', ({ awayMs }) => {
      if (awayMs > 5000 && app.recorder.recording) app.toast(`GPS was paused for ${awayMs < 90000 ? `${Math.round(awayMs / 1000)} seconds` : `${Math.round(awayMs / 60000)} minutes`} while the screen was off. Recording again.`, 7000);
    });
    bus.on('rec:start', () => this.keepScreenOn('rec'));
    bus.on('rec:stop', () => app.wake.release('rec'));
    bus.on('hud:begin', ({ kind }) => { if (kind === 'live') this.keepScreenOn('nav'); });
    bus.on('hud:end', () => app.wake.release('nav'));
    bus.on('map:follow', (on) => $('recenter').classList.toggle('on', on));
    $('locateBtn').onclick = () => this.locate();
  }

  async keepScreenOn(why) {
    if (!(await this.app.wake.hold(why))) this.app.toast('Keep this screen on yourself while you drive. GPS stops when it turns off, and this browser would not let the page keep it on.', 8000);
  }

  /** Show my position and keep the map on it. */
  locate() {
    const { app } = this;
    if (!app.env.canUseGps) { app.gpsProblem(); if (!app.livePos) app.view.fit(); return; }
    this.wantFollow = true;
    app.location.hold('view');
    if (app.livePos) this.follow(app.livePos);
  }

  follow(f) {
    const { app } = this;
    const here = app.world.hasStreetsAt(f.x, f.y);
    if (app.world.isSample) { this.wantFollow = true; app.showBlankAt(f); return; }
    this.wantFollow = false;
    app.view.startFollow('locate', Math.max(app.view.scale, 0.6));
    app.view.followPos([f.x, f.y], null);
    app.sheet(here ? 'min' : 'mid');
    app.area.render();
  }

  fix(f) {
    const { app } = this;
    const first = !app.livePos;
    app.livePos = f;
    app.recorder.add(f);
    if (app.nav.active) return; // the driving screen moves the map itself
    app.view.overlay.pos = { x: f.x, y: f.y, acc: f.acc, heading: f.heading };
    if (this.wantFollow) this.follow(f);
    else if (app.view.follow) app.view.followPos([f.x, f.y], null);
    if (first) app.area.render();
    app.view.redraw();
  }

  status({ state, message }) {
    const chip = $('gpsChip');
    chip.textContent = message;
    chip.hidden = !message || state === 'denied';
    if (state !== 'denied') return;
    this.wantFollow = false;
    this.app.gpsProblem(message);
  }
}
