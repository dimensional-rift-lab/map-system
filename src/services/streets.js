import { PoliteClient, ServiceError } from './http.js';
import { SERVICES } from './config.js';
import { OsmImporter } from '../map/osm.js';

const ROADS = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|road|service';
const PLACES = 'amenity|shop|tourism|leisure|office|craft|healthcare';
const MAX_KM2 = 450;

/** Downloads real streets and named places for a box on the map: [south, west, north, east]. */
export class StreetDownloader {
  constructor({ config = SERVICES.streets, clientFor } = {}) {
    this.config = config;
    this.clientFor = clientFor || (() => new PoliteClient({ name: 'the street data service', minGapMs: config.minGapMs }));
    this.clients = new Map(); // one per server, so each keeps its own pace
  }

  client(server) {
    if (!this.clients.has(server.endpoint)) this.clients.set(server.endpoint, this.clientFor(server));
    return this.clients.get(server.endpoint);
  }

  /** Servers that hold the whole box, best first. */
  serversFor([s, w, n, e]) {
    return this.config.servers.filter((v) => !v.areas || v.areas.some((a) => s >= a[0] && w >= a[1] && n <= a[2] && e <= a[3]));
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

  /** Ask each server in turn until one answers. Reports the last failure when none does. */
  async ask(box) {
    let failure = new ServiceError('No street data service covers that area.');
    for (const server of this.serversFor(box)) {
      try {
        const json = await this.client(server).json(server.endpoint, { method: 'POST', body: new URLSearchParams({ data: StreetDownloader.query(box) }) });
        if (Array.isArray(json?.elements)) return json;
        failure = new ServiceError('The street data service is not working right now. Try again later.', { down: true });
      } catch (e) { if (!e.down) throw e; failure = e; }
    }
    throw failure;
  }

  async load(box) {
    if (StreetDownloader.km2(box) > MAX_KM2) throw new ServiceError('That area is too big for one download. Pick a smaller one.');
    const json = await this.ask(box);
    if (/timed out|out of memory/i.test(json.remark || '')) throw new ServiceError('That area is too big for one download. Pick a smaller one.');
    const raw = OsmImporter.readOverpass(json);
    if (!raw.ways.length) throw new ServiceError('No drivable streets were found there.');
    return raw;
  }
}
