/**
 * Where is this page running? Inside Claude, GPS and outside services are blocked and there is a
 * private cloud copy; on its own web address it is the other way round. Everything that depends on
 * that difference asks this class, and the page's CSS reads the `data-host` attribute it sets.
 */
export class Environment {
  constructor(win = window) {
    let framed = true;
    try { framed = win.self !== win.top; } catch { /* a cross-origin parent means we are framed */ }
    this.host = win.claude?.use || framed ? 'claude' : 'web';
  }
  get onWeb() { return this.host === 'web'; }
  get canUseGps() { return this.onWeb; }
  get canUseServices() { return this.onWeb; }
  mark(root) { root.dataset.host = this.host; }
}
