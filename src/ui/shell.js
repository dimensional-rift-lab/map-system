import { $ } from './format.js';

export const TABS = ['go', 'trips', 'learned', 'settings'];
const SIDE = '(min-width:820px), (orientation:landscape) and (max-height:520px)';
const TOP_GAP = 64; // px of map left showing above a full panel; the same number is in layout.css

/**
 * The frame around the map: which section is open, how tall the panel is, and whether the panel
 * sits at the bottom (phone) or down the side (computer). It tells the map how much of it is covered.
 * Panel sizes: 'peek' (heading only), 'half', 'full'.
 */
export class Shell {
  constructor({ bus, view }) {
    this.bus = bus;
    this.view = view;
    this.root = $('app');
    this.sheet = $('sheet');
    this.dash = $('navbar');
    this.wide = matchMedia(SIDE);
    this.wide.addEventListener('change', () => this.arrange());
    for (const t of TABS) $(`tab-${t}`).onclick = () => this.pressTab(t);
    $('tab-go').parentElement.addEventListener('keydown', (e) => this.arrowTabs(e));
    this.bindDrag();
    const watch = new ResizeObserver(() => this.measure());
    watch.observe(this.sheet); watch.observe(this.dash);
    this.tab = 'go';
    this.arrange();
  }

  get isSide() { return this.root.dataset.layout === 'side'; }
  get size() { return this.sheet.dataset.size; }

  arrange() { this.root.dataset.layout = this.wide.matches ? 'side' : 'sheet'; this.measure(); }

  pressTab(t) {
    const again = t === this.tab;
    this.open(t, again && this.size !== 'peek' ? 'peek' : t === 'go' && !again ? 'peek' : 'half');
  }
  arrowTabs(e) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = TABS[(TABS.indexOf(this.tab) + step + TABS.length) % TABS.length];
    this.open(next, this.size);
    $(`tab-${next}`).focus();
  }

  /** Open a section, and optionally set the panel's size. */
  open(tab, size) {
    const changed = tab !== this.tab;
    this.tab = tab;
    for (const x of TABS) {
      const on = x === tab;
      $(`tab-${x}`).setAttribute('aria-selected', String(on));
      $(`tab-${x}`).tabIndex = on ? 0 : -1;
      $(`pane-${x}`).hidden = !on;
      $(`head-${x}`).hidden = !on;
    }
    if (size) this.resize(size);
    if (changed) { $(`pane-${tab}`).scrollTop = 0; this.bus.emit('ui:tab', tab); }
    this.measure();
  }

  resize(size) {
    this.sheet.dataset.size = this.root.dataset.size = size;
    $('handle').setAttribute('aria-expanded', String(size !== 'peek'));
    this.measure();
    this.bus.emit('ui:size', size);
  }

  /** Swap the panel for the driving controls, and back. */
  driving(on) {
    this.root.classList.toggle('driving', on);
    this.sheet.hidden = on;
    this.dash.hidden = !on;
    if (on) this.root.dataset.size = 'peek'; else this.root.dataset.size = this.size;
    this.measure();
  }

  /** How much of the map the panel covers. A full panel is a passing state, so the map stays put under it. */
  measure() {
    const h = this.isSide ? 0 : (this.dash.hidden ? this.sheet : this.dash).offsetHeight;
    this.root.style.setProperty('--panel-h', `${h}px`);
    if (this.root.dataset.size !== 'full') this.view.setCovered(h);
  }

  bindDrag() {
    const { sheet } = this;
    let drag = null;
    const start = (e) => {
      if (this.isSide || (e.target !== $('handle') && e.target.closest('button,input,label,a'))) return;
      const pane = $(`pane-${this.tab}`), shown = sheet.offsetHeight - (this.size === 'peek' ? 0 : pane.offsetHeight);
      drag = { y: e.clientY, h: sheet.offsetHeight, low: shown, high: this.root.offsetHeight - TOP_GAP, t: performance.now() };
      e.currentTarget.setPointerCapture(e.pointerId);
    };
    const move = (e) => {
      if (!drag) return;
      const up = drag.y - e.clientY;
      if (!drag.moved && Math.abs(up) < 6) return;
      drag.moved = true;
      sheet.classList.add('dragging');
      drag.now = Math.max(drag.low, Math.min(drag.high, drag.h + up));
      sheet.style.height = `${drag.now}px`;
    };
    const end = (e) => {
      if (!drag) return;
      const d = drag, flick = (d.y - e.clientY) / Math.max(1, performance.now() - d.t); // px per ms, up is positive
      drag = null;
      sheet.classList.remove('dragging');
      sheet.style.height = '';
      if (!d.moved) return;
      this.dragged = performance.now();
      const stops = [['peek', d.low], ['half', d.low + (d.high - d.low) * 0.45], ['full', d.high]], aim = d.now + flick * 220;
      this.resize(stops.sort((a, b) => Math.abs(a[1] - aim) - Math.abs(b[1] - aim))[0][0]);
    };
    for (const el of [$('handle'), ...sheet.querySelectorAll('.head')]) {
      el.addEventListener('pointerdown', start);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    }
    $('handle').onclick = () => {
      if (performance.now() - (this.dragged || -1e9) < 300) return; // the end of a drag, not a press
      this.resize({ peek: 'half', half: 'full', full: 'peek' }[this.size]);
    };
  }
}
