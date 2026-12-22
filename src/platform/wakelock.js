/**
 * Keeps the screen on while someone needs it (guidance, recording). Phones stop sending GPS to a
 * web page once the screen is off, so this is what keeps a recording whole. The browser drops the
 * lock whenever the page is hidden, so it is asked for again each time the page comes back.
 */
export class WakeLockKeeper {
  constructor({ wakeLock = navigator.wakeLock, doc = document } = {}) {
    this.api = wakeLock;
    this.doc = doc;
    this.reasons = new Set();
    this.lock = null;
    doc.addEventListener('visibilitychange', () => this.sync());
  }
  get supported() { return !!this.api; }
  hold(reason) { this.reasons.add(reason); return this.sync(); }
  release(reason) { this.reasons.delete(reason); return this.sync(); }

  /** Make the real lock match what is wanted. Resolves to true when the screen will stay on. */
  async sync() {
    const want = this.reasons.size > 0 && this.doc.visibilityState === 'visible';
    if (!want) { const l = this.lock; this.lock = null; try { await l?.release(); } catch { /* already gone */ } return false; }
    if (this.lock && !this.lock.released) return true;
    if (!this.api) return false;
    if (!this.pending) {
      this.pending = this.api.request('screen').then((l) => { this.lock = l; return true; }, () => false).finally(() => { this.pending = null; });
    }
    const ok = await this.pending;
    if (ok && !this.reasons.size) return this.sync(); // released while we were asking
    return ok;
  }
}
