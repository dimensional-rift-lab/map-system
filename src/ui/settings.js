import { $, plural } from './format.js';
import { askTwice } from './confirm.js';
import { prefs } from '../store/storage.js';

/** Preferences, and learning again or from scratch. */
export class SettingsPanel {
  constructor(app) {
    this.app = app;
    $('units').value = prefs.get('units', 'mi');
    $('units').onchange = (e) => { prefs.set('units', e.target.value); app.refresh(); };
    $('minSupport').onchange = (e) => { const n = app.world.setMinSupport(+e.target.value).length; if (n) app.toast(`${plural(n, 'possible road')} added to the map.`); };
    $('relearn').onclick = () => this.relearn();
    askTwice($('resetBtn'), 'Press again to forget', () => { app.world.reset(); app.onWorld({ keepView: true }); app.toast('Forgotten. Your trips are still saved, and Learn again brings it back.', 5000); });
  }

  render() { $('minSupport').value = String(this.app.world.minSupport ?? 2); $('relearn').disabled = !this.app.world.trips.length; }

  relearn() {
    const { app } = this, reps = app.world.relearn();
    app.onWorld({ keepView: true });
    app.trips.report(reps, [], `What your ${plural(reps.length, 'trip')} taught the map`);
    app.shell.open('trips', 'half');
  }
}
