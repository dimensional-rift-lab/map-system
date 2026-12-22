import { bearing } from '../core/geo.js';
import { PositionSource } from './sources.js';

const LOST_AFTER = 15000; // ms without a fix before we say the signal is gone
const ROUGH = 100; // metres; worse than this is not GPS, just a guess from phone masts or Wi-Fi

/** Direction of travel. Phones leave it out when slow, so keep the last one or work it out from movement. */
class HeadingEstimator {
  next(f) {
    if (Number.isFinite(f.heading) && (f.speed ?? 1) > 0.8) { this.value = f.heading; this.anchor = f; } else if (!this.anchor) this.anchor = f;
    else if (Math.hypot(f.x - this.anchor.x, f.y - this.anchor.y) > Math.max(12, f.acc || 0)) { this.value = bearing(this.anchor.x, this.anchor.y, f.x, f.y); this.anchor = f; }
    return this.value ?? null;
  }
}

/**
 * The phone's GPS, watched once and shared by the map, guidance and the recorder. Anyone who needs
 * it holds it by name and lets go when done. Emits on the bus:
 *   gps:fix     {x, y, t, acc, speed, heading, lat, lon, seg}   seg goes up after every break
 *   gps:status  {state, message}   off | waiting | ok | rough | lost | paused | denied
 *   gps:resumed {awayMs}           the page was hidden or the screen was off, and is back
 */
export class LiveLocation {
  constructor({ bus, projection, geolocation = navigator.geolocation, doc = document, now = Date.now }) {
    Object.assign(this, { bus, projection, geolocation, doc, now });
    this.holders = new Set();
    this.last = null;
    this.seg = 0;
    this.status = { state: 'off', message: '' };
    doc.addEventListener('visibilitychange', () => (doc.visibilityState === 'hidden' ? this.pause() : this.resume()));
  }

  get active() { return this.holders.size > 0; }

  hold(who) {
    this.holders.add(who);
    if (this.watch == null) this.begin();
  }
  letGo(who) {
    if (!this.holders.delete(who) || this.holders.size) return;
    this.end();
    this.say('off');
  }

  begin() {
    if (!this.geolocation) { this.deny('This browser has no GPS access.'); return; }
    this.heading = new HeadingEstimator();
    this.say('waiting', 'Looking for GPS...');
    this.watch = this.geolocation.watchPosition((p) => this.fix(p), (e) => this.fail(e), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    this.timer = setInterval(() => this.checkSignal(), 3000);
    this.lastSeen = this.now();
  }
  end() {
    if (this.watch != null) this.geolocation.clearWatch(this.watch);
    this.watch = null;
    clearInterval(this.timer);
  }

  fix(p) {
    const c = p.coords, t = p.timestamp || this.now();
    if (this.last && t <= this.last.t) return; // repeated or out of order
    if (this.last && t - this.last.t > LOST_AFTER) this.seg++;
    const [x, y] = this.projection().toXY(c.latitude, c.longitude);
    const f = { x, y, t, acc: c.accuracy, speed: c.speed, lat: c.latitude, lon: c.longitude, heading: c.heading, seg: this.seg };
    f.heading = this.heading.next(f);
    this.last = f;
    this.lastSeen = this.now();
    if (f.acc > ROUGH) this.say('rough', f.acc > 1000 ? 'Your device is only sharing a rough location. Allow precise location for this page.' : `Weak GPS, within ${Math.round(f.acc)} m`);
    else this.say('ok');
    this.bus.emit('gps:fix', f);
  }

  /** Only a refusal ends GPS. A lost signal (tunnel, garage) just waits for the next fix. */
  fail(err) {
    if (err.code === 1) this.deny('Location access is off for this page. Allow it in your browser\'s site settings, then try again.');
    else this.say('lost', 'GPS signal lost. Waiting for it to come back.');
  }
  deny(message) {
    this.end();
    this.holders.clear();
    this.say('denied', message);
  }
  checkSignal() { if (this.now() - this.lastSeen > LOST_AFTER && this.status.state !== 'waiting') this.say('lost', 'GPS signal lost. Waiting for it to come back.'); }

  pause() {
    if (!this.active) return;
    this.hiddenAt = this.now();
    this.say('paused', 'GPS paused while the screen is off');
  }
  resume() {
    if (!this.active || !this.hiddenAt) return;
    const awayMs = this.now() - this.hiddenAt;
    this.hiddenAt = null;
    this.end(); // some phones leave the old watch silent after a pause, so start a new one
    this.begin();
    if (awayMs > 5000) this.seg++;
    this.bus.emit('gps:resumed', { awayMs });
  }

  say(state, message = '') {
    if (state === this.status.state && message === this.status.message) return;
    this.status = { state, message };
    this.bus.emit('gps:status', this.status);
  }

  /** The same GPS as a position source, for guidance. */
  source(who) { return new LiveSource(this, who); }
}

class LiveSource extends PositionSource {
  constructor(location, who) { super(); this.location = location; this.who = who; this.kind = 'live'; }
  start() {
    this.running = true;
    this.off = this.location.bus.on('gps:fix', (f) => this.emit(f));
    this.location.hold(this.who);
  }
  stop() { super.stop(); this.off?.(); this.location.letGo(this.who); }
}
