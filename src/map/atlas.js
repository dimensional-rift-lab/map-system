import { Projection } from '../core/geo.js';
import { OsmImporter } from './osm.js';

export const ATLAS_ID = 'my-streets';

/**
 * The streets downloaded so far, area by area. Areas join into one map that keeps its id and its
 * origin as it grows, so trips, saved places and learned roads stay valid.
 */
export class StreetAtlas {
  constructor({ origin = null, ways = [], places = [], boxes = [] } = {}) {
    this.origin = origin; // [lat, lon]
    this.ways = new Map(ways.map((w) => [w.id, w]));
    this.places = new Map(places.map((p) => [StreetAtlas.placeKey(p), p]));
    this.boxes = boxes; // [south, west, north, east]
  }
  static placeKey(p) { return `${p.name}|${p.lat.toFixed(4)}|${p.lon.toFixed(4)}`; }
  get empty() { return !this.ways.size; }

  add({ ways, places }, box) {
    this.origin ??= [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    for (const w of ways) this.ways.set(w.id, w);
    for (const p of places) this.places.set(StreetAtlas.placeKey(p), p);
    this.boxes = this.boxes.filter((b) => !(b[0] >= box[0] && b[1] >= box[1] && b[2] <= box[2] && b[3] <= box[3]));
    this.boxes.push(box);
    return this;
  }

  /** Bring in another atlas (from a backup). What is already here wins. */
  merge(other) {
    this.origin ??= other.origin;
    for (const [k, w] of other.ways) if (!this.ways.has(k)) this.ways.set(k, w);
    for (const [k, p] of other.places) if (!this.places.has(k)) this.places.set(k, p);
    this.boxes.push(...other.boxes);
    return this;
  }

  covers(lat, lon) { return this.boxes.some((b) => lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3]); }

  toGraph() {
    return OsmImporter.build([...this.ways.values()], [...this.places.values()], 'My streets', { mapId: ATLAS_ID, projection: new Projection(...this.origin) });
  }

  toJSON() {
    return { v: 1, origin: this.origin, boxes: this.boxes, ways: [...this.ways.values()].map((w) => ({ id: w.id, refs: w.refs, coords: w.coords, tags: w.tags })), places: [...this.places.values()] };
  }
  static fromJSON(o) { return new StreetAtlas(o || {}); }
}
