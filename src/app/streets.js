import { StreetAtlas, ATLAS_ID } from '../map/atlas.js';
import { StreetDownloader } from '../services/streets.js';

/** Downloads streets for an area and joins them into the "My streets" map kept on the phone. */
export class StreetLibrary {
  constructor({ store, downloader = new StreetDownloader() }) { this.store = store; this.downloader = downloader; }

  get id() { return ATLAS_ID; }

  /** Resolves to the grown map, ready for a World. Nothing on the phone changes if the download fails. */
  async addArea(box) {
    const raw = await this.downloader.load(box);
    const atlas = StreetAtlas.fromJSON(await this.store.loadAtlas()).add(raw, box);
    const json = atlas.toGraph().toJSON();
    if ((await this.store.saveAtlas(atlas.toJSON())) === undefined) throw new Error('There is no room on this device for those streets. Free up some space or pick a smaller area.');
    await this.store.saveBaseMap(json);
    return json;
  }

  static around(lat, lon, metres) { return StreetDownloader.around(lat, lon, metres); }
  static km2(box) { return StreetDownloader.km2(box); }
}
