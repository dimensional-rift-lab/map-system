/**
 * The real map picture under the road drawing, from a free tile service, drawn by MapLibre. It only
 * follows the camera it is given. When tiles stop arriving (no signal) it reports itself hidden,
 * and the map view draws the roads stored on the phone instead.
 */
export class PictureLayer {
  constructor(container, { styles, onChange }) {
    this.container = container;
    this.styles = styles;
    this.onChange = onChange;
    this.wanted = false;
    this.ready = false;
    this.failing = false;
    this.problem = ''; // why there is no picture, in words for the screen
    this.darkQuery = matchMedia('(prefers-color-scheme: dark)');
    this.darkQuery.addEventListener('change', () => this.restyle());
    window.addEventListener('online', () => this.retry());
  }

  get visible() { return this.wanted && this.ready && !this.failing; }
  get styleUrl() { return this.darkQuery.matches ? this.styles.dark : this.styles.light; }

  async show(on) {
    this.wanted = on;
    this.container.hidden = !on;
    if (on && !this.map) await (this.loading ??= this.create().catch((e) => { console.warn('map pictures', e); this.problem ||= 'Map pictures could not start here, so roads are drawn from the ones on this device.'; this.loading = null; }));
    if (on) this.map?.resize();
    this.onChange();
  }

  static supported() {
    try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
  }

  async create() {
    if (!PictureLayer.supported()) { this.problem = 'This browser cannot draw map pictures (it needs WebGL 2), so roads are drawn from the ones on this device.'; throw new Error('no WebGL 2'); }
    const base = new URL('../../vendor/maplibre/', import.meta.url);
    document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `${base}maplibre-gl.css` }));
    const gl = await import(`${base}maplibre-gl.mjs`);
    gl.setWorkerUrl(`${base}maplibre-gl-worker.mjs`);
    const map = new gl.Map({
      container: this.container, style: this.styleUrl, interactive: false, attributionControl: false,
      center: [0, 0], zoom: 1, fadeDuration: 0, pixelRatio: Math.min(2, window.devicePixelRatio || 1),
    });
    map.on('style.load', () => { this.ready = true; this.apply(); this.onChange(); });
    map.on('error', (e) => { console.warn('map pictures', e.error?.message); if (e.error?.status !== 404 && (e.tile || e.sourceId || !this.ready)) this.fail(); }); // a missing icon or letter is no reason to hide the map
    map.on('data', (e) => { if (e.tile && e.tile.state === 'loaded') this.recover(); });
    this.map = map;
  }

  restyle() { if (this.map) { this.ready = false; this.map.setStyle(this.styleUrl); } }

  fail() {
    this.failedAt = Date.now();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.retry(), 15000);
    if (!this.failing) { this.failing = true; this.problem = 'Map pictures are not arriving right now, so roads are drawn from the ones on this device.'; this.onChange(); }
  }
  retry() {
    if (!this.map || !this.failing) return;
    if (!this.ready) { this.map.setStyle(this.styleUrl); return; }
    for (const id of Object.keys(this.map.getStyle()?.sources || {})) this.map.refreshTiles(id);
  }
  /** Tiles are arriving again. Wait a moment after a failure so the map does not flicker between the two. */
  recover() { if (this.failing && Date.now() - this.failedAt > 3000) { this.failing = false; this.problem = ''; clearTimeout(this.timer); this.onChange(); } }

  /** Follow the road drawing. `pxPerMetre` is on screen; `rotation` is in radians, heading up. */
  setCamera({ lat, lon, pxPerMetre, rotation }) {
    const zoom = Math.log2((40075016.686 * Math.cos((lat * Math.PI) / 180) * pxPerMetre) / 512);
    this.camera = { center: [lon, lat], zoom, bearing: (rotation * 180) / Math.PI };
    this.apply();
  }
  apply() {
    if (!this.visible || !this.camera) return;
    this.map.jumpTo(this.camera);
    this.map.redraw(); // same frame as the roads drawn on top
  }
}
