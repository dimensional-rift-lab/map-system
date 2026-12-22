import { $, dist, plural } from './format.js';
import { OsmImporter } from '../map/osm.js';
import { SAMPLE_ID, BLANK_ID } from '../app/world.js';

/** Which map is on screen, switching between the practice town and real streets, and using a map file. */
export class MapPanel {
  constructor(app) {
    this.app = app;
    $('osmFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) this.importOsm(f); };
    $('useSample').onclick = () => app.switchMap(SAMPLE_ID);
    $('useMine').onclick = async () => { const id = await this.realMap(); if (id) app.switchMap(id); };
  }

  /** The real map on this device to go back to: the downloaded streets, or else an imported file. */
  async realMap() { const ids = (await this.app.store.mapIds()).filter((id) => id !== SAMPLE_ID && id !== BLANK_ID); return ids.includes(this.app.streets.id) ? this.app.streets.id : ids[0]; }

  render() {
    const { world } = this.app, g = world.graph;
    const learned = [...g.edges.values()].filter((e) => e.source === 'learned').length;
    $('mapName').textContent = world.isSample ? 'Practice town' : world.isBlank ? 'None loaded here yet' : g.meta.name;
    $('mapInfo').textContent = world.isSample ? 'Made up, so you can try everything without driving.' : !g.edges.size ? 'The map picture works everywhere, but routes and learning need streets.'
      : [`${dist(g.totalLength((e) => e.source === 'base'))} of road`, learned ? `${plural(learned, 'road')} you added` : '', `${(g.places || []).length.toLocaleString()} places`].filter(Boolean).join(', ');
    $('useSample').hidden = world.isSample;
    $('practiceChip').hidden = !world.isSample;
    if (!world.isSample) $('useMine').hidden = true; else this.realMap().then((id) => { $('useMine').hidden = !id || !this.app.world.isSample; });
  }

  /** Say why there is no map picture, when there should be one. */
  renderPictures() {
    const p = this.app.pictures, text = p?.wanted ? p.problem : '';
    $('picturesNote').textContent = text;
    $('picturesNote').hidden = !text;
  }

  async importOsm(file) {
    const say = (t) => { $('osmStatus').textContent = t; };
    this.app.busy(`Reading ${file.name} (${(file.size / 1e6).toFixed(1)} MB)...`);
    say('Reading the file...');
    await new Promise((r) => setTimeout(r, 30));
    try {
      const g = OsmImporter.parse(await file.text(), file.name.replace(/\.[^.]+$/, '') || 'My area');
      const json = g.toJSON();
      json.meta.name = `${g.meta.name === 'map' ? 'My area' : g.meta.name} (OpenStreetMap)`;
      await this.app.store.saveBaseMap(json);
      await this.app.switchMap(json.meta.mapId);
      say(`Loaded ${dist(g.totalLength())} of road and ${g.places.length.toLocaleString()} places.`);
    } catch (e) { say(`Could not read that file: ${e.message}`); this.app.toast('Could not read that map file.'); } finally { this.app.busy(''); }
  }
}
