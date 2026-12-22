import { Trace } from '../learn/trace.js';
import { metresBetween } from '../core/geo.js';

const SAVE_EVERY = 10000; // ms
const REAL_MOVE = 10; // metres; less than this can be GPS wobble while standing still

/**
 * Collects live GPS fixes into a trip. Simulated and replayed fixes are never recorded. The
 * recording is saved every few seconds, so a crash, a dead battery or a closed page loses at most
 * that much; `recover` returns what an interrupted recording had.
 */
export class TripRecorder {
  constructor(bus, drafts, doc = globalThis.document) {
    this.bus = bus;
    this.drafts = drafts;
    this.fixes = null;
    doc?.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') this.save(); });
  }
  get recording() { return !!this.fixes; }

  start() { this.fixes = []; this.metres = 0; this.anchor = null; this.startedAt = this.savedAt = Date.now(); this.bus.emit('rec:start', {}); }

  add(f) {
    if (!this.fixes || f.sim || f.srcT) return;
    this.fixes.push({ lat: f.lat, lon: f.lon, t: f.t, acc: f.acc ? Math.round(f.acc) : undefined, seg: f.seg });
    this.measure(f);
    this.bus.emit('rec:fix', { count: this.fixes.length, metres: this.metres, speed: f.speed });
    if (Date.now() - this.savedAt > SAVE_EVERY) this.save();
  }

  /** Distance so far, not counting the jump across a break in the signal. */
  measure(f) {
    const d = this.anchor && this.anchor.seg === f.seg ? metresBetween(this.anchor, f) : 0;
    if (this.anchor && this.anchor.seg === f.seg && d < Math.max(REAL_MOVE, f.acc || 0)) return;
    this.metres += d;
    this.anchor = f;
  }

  /** The finished trip, or null if too short. The draft stays until `forget`, once the trip is safe. */
  stop(name) {
    const trace = this.fixes && TripRecorder.toTrace(this.fixes, name);
    this.fixes = null;
    this.bus.emit('rec:stop', {});
    if (!trace) this.forget();
    else this.drafts?.saveDraft(trace.toJSON());
    return trace;
  }

  save() {
    if (!this.fixes?.length) return undefined;
    this.savedAt = Date.now();
    return this.drafts?.saveDraft(TripRecorder.toTrace(this.fixes, undefined, 1)?.toJSON());
  }
  forget() { return this.drafts?.clearDraft(); }

  async recover() {
    const d = await this.drafts?.loadDraft();
    if (!d) return null;
    const t = Trace.fromJSON(d);
    if (t.points.length >= 10) return t;
    await this.forget();
    return null;
  }

  static toTrace(fixes, name, min = 10) {
    if (fixes.length < min) return null;
    const d = new Date(fixes[0].t);
    return new Trace({ id: `r-${fixes[0].t.toString(36)}`, name: name || `Drive ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`, points: fixes, source: 'recorded' });
  }
}
