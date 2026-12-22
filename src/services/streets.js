import { PoliteClient, ServiceError } from './http.js';
import { SERVICES } from './config.js';
import { OsmImporter } from '../map/osm.js';

const ROADS = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|road|service';
const PLACES = 'amenity|shop|tourism|leisure|office|craft|healthcare';
const MAX_KM2 = 450;

/** Downloads real streets and named places for a box on the map: [south, west, north, east]. */
export class StreetDownloader {
  constructor({ config = SERVICES.streets, client } = {}) {
    this.config = config;
    this.client = client || new PoliteClient({ name: 'the street data service', minGapMs: config.minGapMs });
  }

  /** The box reaching `metres` in each direction from a point. */
  static around(lat, lon, metres) {
    const dLat = metres / 111195, dLon = dLat / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
    return [lat - dLat, lon - dLon, lat + dLat, lon + dLon];
  }
  static km2([s, w, n, e]) { return (n - s) * 111.195 * (e - w) * 111.195 * Math.cos((((s + n) / 2) * Math.PI) / 180); }

  static query(box) {
    const b = box.map((v) => v.toFixed(5)).join(',');
    return `[out:json][timeout:80][maxsize:268435456];
way["highway"~"^(${ROADS})(_link)?$"]["area"!="yes"]["service"!~"^(driveway|parking_aisle|drive-through)$"](${b})->.r;
.r out body qt;
node(w.r);out skel qt;
nwr["name"][~"^(${PLACES})$"~"."](${b});out tags center qt;`;
  }

  async load(box) {
    if (StreetDownloader.km2(box) > MAX_KM2) throw new ServiceError('That area is too big for one download. Pick a smaller one.');
    const json = await this.client.json(this.config.endpoint, { method: 'POST', body: new URLSearchParams({ data: StreetDownloader.query(box) }) });
    if (/timed out|out of memory/i.test(json.remark || '')) throw new ServiceError('That area is too big for one download. Pick a smaller one.');
    const raw = OsmImporter.readOverpass(json);
    if (!raw.ways.length) throw new ServiceError('No drivable streets were found there.');
    return raw;
  }
}
