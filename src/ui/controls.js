import { $ } from './format.js';
import { prefs } from '../store/storage.js';

/** The buttons on the map: zoom, my position, and what the map shows. */
export class MapControls {
  constructor(app) {
    const { view, bus } = app;
    this.app = app;
    $('zin').onclick = () => view.zoomBy(1.6);
    $('zout').onclick = () => view.zoomBy(1 / 1.6);
    $('recenter').onclick = () => { if (app.nav.active) view.startFollow('nav'); else app.live.locate(); };
    bus.on('map:follow', () => this.renderFollow());
    bus.on('hud:begin', () => { this.menu(false); this.renderFollow(); });
    bus.on('hud:end', () => this.renderFollow());

    this.menuEl = $('layermenu');
    $('layersBtn').onclick = () => this.menu(this.menuEl.hidden);
    document.addEventListener('pointerdown', (e) => { if (!this.menuEl.hidden && !e.target.closest('#layermenu,#layersBtn')) this.menu(false); });
    this.menuEl.addEventListener('keydown', (e) => { if (e.key === 'Escape') { this.menu(false); $('layersBtn').focus(); e.stopPropagation(); } });
    for (const [id, k] of Object.entries({ lyLearned: 'learned', lySpeeds: 'speeds', lyTraces: 'traces' })) {
      view.layers[k] = $(id).checked = prefs.get(`layer.${k}`, view.layers[k]);
      $(id).onchange = () => { prefs.set(`layer.${k}`, $(id).checked); this.show(k, $(id).checked); };
    }
    $('lyPictures').checked = prefs.get('layer.pictures', true);
    $('lyPictures').onchange = (e) => { prefs.set('layer.pictures', e.target.checked); app.updatePictures(); };
  }

  menu(open) { this.menuEl.hidden = !open; $('layersBtn').setAttribute('aria-expanded', String(open)); $('layersBtn').classList.toggle('on', open); }

  /** Turn a kind of drawing on or off and keep its tick in step. */
  show(kind, on = true) {
    this.app.view.layers[kind] = on;
    $({ learned: 'lyLearned', speeds: 'lySpeeds', traces: 'lyTraces' }[kind]).checked = on;
    this.app.view.redraw();
  }

  /** While driving, a map that was dragged away gets a big way back. */
  renderFollow() {
    const { nav, view } = this.app, b = $('recenter'), lost = !!nav?.active && !view.follow;
    b.classList.toggle('on', !!view.follow);
    b.classList.toggle('call', lost);
    b.setAttribute('aria-label', lost ? 'Re-centre the map on you' : 'Show my position');
  }
}
