import { $ } from './format.js';
import { CREDITS } from '../services/config.js';

/** The credit line the map data and picture licences require, shown whenever their work is on screen. */
export class CreditLine {
  constructor(app) { this.app = app; }
  render() {
    const { pictures, world } = this.app, el = $('credit');
    const html = pictures?.visible ? CREDITS.pictures : world.isSample || world.isBlank ? '' : CREDITS.osm;
    if (el.innerHTML !== html) el.innerHTML = html;
    el.hidden = !html;
  }
}
