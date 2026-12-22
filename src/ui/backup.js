import { $, plural } from './format.js';
import { prefs } from '../store/storage.js';

/** Saving, copying and loading a backup, under Settings. */
export class BackupPanel {
  constructor(app) {
    this.app = app;
    $('exportBtn').onclick = () => this.exportFile();
    $('copyBtn').onclick = () => this.copy();
    $('importFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) this.load(await f.text()); };
    $('importBtn').onclick = () => { if ($('importText').value.trim()) this.load($('importText').value); else app.toast('Paste a backup into the box first.'); };
    app.bus.on('backup', (r) => this.render(r));
  }

  render(r) {
    const at = prefs.get('backedUpAt', 0);
    const last = at ? ` Last backup file: ${new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' })}.` : ' You have not saved one yet.';
    $('cloudStatus').textContent = this.app.env.onWeb ? `Your trips live only in this browser, and clearing its data erases them. Save a backup file now and then.${last}`
      : r === 'too-big' ? 'Saved in this browser. The online copy is too big now, so keep a backup file too.'
      : this.app.store.cloudStatus === 'on' ? 'Saved in this browser and backed up to your private space in this Claude page.'
      : 'Saved in this browser only. Save a backup file now and then so a cleared browser does not lose it.';
  }

  async text() { return JSON.stringify(await this.app.backup.create(this.app.world)); }

  async exportFile() {
    const how = await this.app.files.save(`map-backup-${new Date().toLocaleDateString('en-CA')}.json`, await this.text());
    if (how === 'declined') return;
    if (how === 'unavailable') { this.copy('Saving files is not available here, so the backup was copied instead. Paste it into a note.'); return; }
    prefs.set('backedUpAt', Date.now());
    this.render();
    this.app.toast('Backup file saved. Keep a copy somewhere other than this device.', 5000);
  }

  async copy(msg) {
    const text = await this.text();
    try { await navigator.clipboard.writeText(text); this.app.toast(msg || 'Backup copied. Paste it somewhere safe.'); }
    catch { $('importText').value = text; $('importText').closest('details').open = true; this.app.toast('Copying is blocked here. The backup is in the text box under Settings. Select it and copy.', 6000); }
  }

  async load(text) {
    const { app } = this;
    app.busy('Loading the backup...');
    try {
      const r = await app.backup.restore(JSON.parse(text));
      await app.switchMap(r.current);
      await app.deliverInbox();
      app.toast(`Backup loaded: ${plural(r.trips, 'trip')} added.`);
      $('importText').value = '';
    } catch (e) { app.toast(e instanceof SyntaxError ? 'That is not a backup from this app.' : e.message, 6000); } finally { app.busy(''); }
  }
}
