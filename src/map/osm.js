import { Projection } from '../core/geo.js';
import { RoadGraph } from './graph.js';

const HIGHWAY = {
  motorway: 'highway', trunk: 'highway', motorway_link: 'ramp', trunk_link: 'ramp',
  primary: 'arterial', primary_link: 'ramp', secondary: 'arterial', secondary_link: 'ramp',
  tertiary: 'collector', tertiary_link: 'collector', unclassified: 'local', residential: 'local',
  living_street: 'local', road: 'local', service: 'service',
};
const PLACE_KEYS = ['amenity', 'shop', 'tourism', 'leisure', 'office', 'building', 'craft', 'healthcare'];

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');

const ROAD_TAGS = ['highway', 'name', 'ref', 'oneway', 'junction', 'maxspeed'];
const roadTags = (t) => Object.fromEntries(ROAD_TAGS.filter((k) => t[k]).map((k) => [k, t[k]]));

function parseSpeed(v) {
  if (!v) return null;
  const m = /(\d+(?:\.\d+)?)\s*(mph)?/.exec(v);
  if (!m) return null;
  return m[2] ? +m[1] * 1.609 : +m[1];
}

/**
 * Reads OpenStreetMap data into a road graph. Takes the .osm XML file that
 * openstreetmap.org's Export button gives, or GeoJSON road lines (e.g. from overpass turbo).
 */
export class OsmImporter {
  static parse(text, name = 'Imported map') {
    const raw = text.trimStart().startsWith('{') ? OsmImporter.readGeoJSON(JSON.parse(text)) : OsmImporter.readXML(text);
    return OsmImporter.build(raw.ways, raw.places, name);
  }

  static placeFrom(tags, lat, lon) {
    return { name: tags.name, kind: tags.amenity || tags.shop || tags.tourism || tags.leisure || 'place', lat, lon, addr: [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ') };
  }
  static drivable(tags) { return !!HIGHWAY[tags.highway] && tags.area !== 'yes' && tags.access !== 'no' && tags.access !== 'private'; }

  /** Overpass JSON (ways, their nodes, named places) to plain {ways, places}. */
  static readOverpass(json) {
    const nodes = new Map(), ways = [], places = [];
    for (const e of json.elements || []) if (e.type === 'node' && e.lat != null) nodes.set(e.id, [e.lat, e.lon]);
    for (const e of json.elements || []) {
      const tags = e.tags || {};
      if (e.type === 'way' && e.nodes && tags.highway) {
        if (!OsmImporter.drivable(tags)) continue;
        ways.push({ id: String(e.id), refs: e.nodes.map(String), coords: e.nodes.map((n) => nodes.get(n)), tags: roadTags(tags) });
      } else if (tags.name) {
        const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
        if (lat != null) places.push(OsmImporter.placeFrom(tags, lat, lon));
      }
    }
    return { ways, places };
  }

  static readXML(text) {
    const nodes = new Map(); // id -> [lat, lon]
    const places = [];
    const tagRe = /<tag\s+k="([^"]*)"\s+v="([^"]*)"\s*\/>/g;
    const nodeRe = /<node\b([^>]*?)(\/>|>([\s\S]*?)<\/node>)/g;
    const at = (s, k) => { const m = new RegExp(`\\b${k}="([^"]*)"`).exec(s); return m ? m[1] : null; };
    let m;
    while ((m = nodeRe.exec(text))) {
      const id = at(m[1], 'id'), lat = +at(m[1], 'lat'), lon = +at(m[1], 'lon');
      nodes.set(id, [lat, lon]);
      if (m[3]) {
        const tags = {};
        let tm; tagRe.lastIndex = 0;
        while ((tm = tagRe.exec(m[3]))) tags[tm[1]] = unesc(tm[2]);
        if (tags.name && PLACE_KEYS.some((k) => tags[k])) places.push(OsmImporter.placeFrom(tags, lat, lon));
      }
    }
    const ways = [];
    const wayRe = /<way\b([^>]*)>([\s\S]*?)<\/way>/g;
    while ((m = wayRe.exec(text))) {
      const body = m[2];
      const tags = {};
      let tm; tagRe.lastIndex = 0;
      while ((tm = tagRe.exec(body))) tags[tm[1]] = unesc(tm[2]);
      const refs = [...body.matchAll(/<nd\s+ref="(\d+)"/g)].map((x) => x[1]);
      if (tags.highway && OsmImporter.drivable(tags)) {
        ways.push({ id: at(m[1], 'id'), refs, tags });
      } else if (tags.name && PLACE_KEYS.some((k) => tags[k]) && refs.length) {
        const pts = refs.map((r) => nodes.get(r)).filter(Boolean);
        if (pts.length) places.push(OsmImporter.placeFrom(tags, pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length));
      }
    }
    if (!ways.length) throw new Error('No drivable roads found in that file. Export an area that has streets.');
    return { ways: ways.map((w) => ({ ...w, coords: w.refs.map((r) => nodes.get(r)) })), places };
  }

  static readGeoJSON(gj) {
    const ways = [];
    let k = 0;
    for (const f of gj.features || []) {
      const p = f.properties || {}, g = f.geometry;
      if (!g) continue;
      const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      const hw = p.highway || 'residential';
      if (!HIGHWAY[hw]) continue;
      for (const l of lines) {
        const coords = l.map((c) => [c[1], c[0]]);
        ways.push({ id: `g${k++}`, coords, refs: coords.map((c) => `${c[0].toFixed(7)},${c[1].toFixed(7)}`), tags: { ...p, highway: hw } });
      }
    }
    if (!ways.length) throw new Error('No road lines found in that GeoJSON.');
    return { ways, places: [] };
  }

  /** Turn {ways, places} into a road graph. `fixed` keeps an existing map's id and origin when it grows. */
  static build(ways, places, name, fixed = {}) {
    let la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
    for (const w of ways) for (const c of w.coords) if (c) { la0 = Math.min(la0, c[0]); la1 = Math.max(la1, c[0]); lo0 = Math.min(lo0, c[1]); lo1 = Math.max(lo1, c[1]); }
    const proj = fixed.projection || new Projection((la0 + la1) / 2, (lo0 + lo1) / 2);
    const mapId = fixed.mapId || 'osm-' + hash(`${la0.toFixed(4)},${lo0.toFixed(4)},${la1.toFixed(4)},${lo1.toFixed(4)},${ways.length}`);
    const g = new RoadGraph(proj, { name, mapId, bbox: [la0, lo0, la1, lo1] });
    // A node becomes an intersection if it is shared by ways or ends a way.
    const use = new Map();
    for (const w of ways) w.refs.forEach((r, i) => use.set(r, (use.get(r) || 0) + (i === 0 || i === w.refs.length - 1 ? 2 : 1)));
    const ensure = (ref, c) => { const id = `o${ref}`; if (!g.nodes.has(id)) { const [x, y] = proj.toXY(c[0], c[1]); g.addNode(x, y, id); } return id; };
    for (const w of ways) {
      const t = w.tags;
      const cls = HIGHWAY[t.highway];
      let oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' || t.junction === 'roundabout' || t.highway === 'motorway';
      let refs = w.refs, coords = w.coords;
      if (t.oneway === '-1') { oneway = true; refs = refs.slice().reverse(); coords = coords.slice().reverse(); }
      if (t.oneway === 'no') oneway = false;
      const nm = t.name || t.ref || '';
      let start = 0, part = 0;
      for (let i = 1; i < refs.length; i++) {
        if (!coords[i]) continue;
        if (use.get(refs[i]) > 1 || i === refs.length - 1) {
          const pts = [];
          for (let k = start; k <= i; k++) if (coords[k]) pts.push(proj.toXY(coords[k][0], coords[k][1]));
          if (pts.length >= 2 && coords[start]) {
            const a = ensure(refs[start], coords[start]), b = ensure(refs[i], coords[i]);
            if (a !== b || pts.length > 2) g.addEdge({ id: `w${w.id}:${part++}`, a, b, pts, name: nm, cls, oneway, limit: parseSpeed(t.maxspeed) });
          }
          start = i;
        }
      }
    }
    g.places = places.map((p) => { const [x, y] = proj.toXY(p.lat, p.lon); return { name: p.name, kind: p.kind, x, y, addr: p.addr }; });
    return g;
  }
}
