/**
 * Keeps a copy of the app itself on the phone so it opens with no signal. Only on its own web
 * address. A new version waits until the driver chooses it, so it never swaps mid-drive.
 */
export class OfflineApp {
  constructor(env, { onUpdate } = {}) { this.env = env; this.onUpdate = onUpdate; }

  async start() {
    if (!this.env.onWeb || !('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.register('./sw.js');
      const check = (w) => { if (w && w.state === 'installed' && navigator.serviceWorker.controller) { this.waiting = w; this.onUpdate?.(); } };
      if (reg.waiting && navigator.serviceWorker.controller) { this.waiting = reg.waiting; this.apply(); return; } // just opened, so nothing to interrupt
      reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => check(w)); });
    } catch { /* no offline copy; the app still works online */ }
  }

  apply() {
    if (!this.waiting) return;
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    this.waiting.postMessage('activate');
  }
}
