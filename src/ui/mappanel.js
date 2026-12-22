import { $, dist } from './format.js';
import { prefs } from '../store/storage.js';
import { OsmImporter } from '../map/osm.js';
import { SAMPLE_ID } from '../app/world.js';

/** The Map tab: which map is loaded, importing a real OpenStreetMap area, and the honest limits. */
export class MapPanel {
  constructor(app) {
    this.app = app;
    $('osmFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) this.importOsm(f); };
    $('lyPictures').checked = prefs.get('layer.pictures', true);
    $('lyPictures').onchange = (e) => { prefs.set('layer.pictures', e.target.checked); app.pictures.show(e.target.checked); };
    $('updateBtn').onclick = () => app.offline.apply();
    $('useSample').onclick = () => app.switchMap(SAMPLE_ID);
  }

  render() {
    const g = this.app.world.graph;
    $('mapName').textContent = g.meta.name;
    const learned = [...g.edges.values()].filter((e) => e.source === 'learned').length;
    $('mapInfo').textContent = !g.edges.size ? 'The map picture works everywhere, but routes and learning need streets. Load them below.' : `${g.edges.size.toLocaleString()} road pieces, ${dist(g.totalLength((e) => e.source === 'base'))} of road${learned ? ` plus ${learned} learned` : ''}, ${(g.places || []).length} places.${g.meta.sample ? ' This town is made up so you can try everything without driving.' : ''}`;
    $('useSample').hidden = !!g.meta.sample;
  }

  /** Say why there is no map picture, when there should be one. */
  renderPictures() {
    const p = this.app.pictures, text = p?.wanted ? p.problem : '';
    $('picturesNote').textContent = text;
    $('picturesNote').hidden = !text;
  }

  async importOsm(file) {
    $('osmStatus').textContent = `Reading ${file.name} (${(file.size / 1e6).toFixed(1)} MB)...`;
    await new Promise((r) => setTimeout(r, 30));
    try {
      const g = OsmImporter.parse(await file.text(), file.name.replace(/\.[^.]+$/, '') || 'My area');
      const json = g.toJSON();
      json.meta.name = `${g.meta.name === 'map' ? 'My area' : g.meta.name} (OpenStreetMap)`;
      await this.app.store.saveBaseMap(json);
      $('osmStatus').textContent = `Loaded ${g.edges.size.toLocaleString()} road pieces and ${g.places.length} places.`;
      await this.app.switchMap(json.meta.mapId);
    } catch (e) { $('osmStatus').textContent = `Could not read that file: ${e.message}`; }
  }
}
