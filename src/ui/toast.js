import { $ } from './format.js';

/** One short message over the map. It leaves by itself, or when pressed. */
export class Toast {
  constructor(bus) {
    this.el = $('toast');
    this.el.onclick = () => this.hide();
    bus.on('ui:size', (s) => { if (s === 'full') this.hide(); }); // it would cover what was just opened
  }
  show(text, ms = 3500) {
    this.el.textContent = text;
    this.el.hidden = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hide(), ms);
  }
  hide() { this.el.hidden = true; }
}
