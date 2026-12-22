import { Projection } from '../core/geo.js';
import { RoadGraph } from '../map/graph.js';
import { SearchIndex } from '../map/search.js';
import { Learner } from '../learn/learner.js';
import { Trace } from '../learn/trace.js';
import { Router } from '../routing/router.js';
import { buildSampleTown } from '../sample/town.js';

export const SAMPLE_ID = 'sample-town-v1';
export const BLANK_ID = 'blank';

/**
 * One map and everything learned on it: the base road graph, the learner, the router,
 * search and the saved trips. Knows how to save and reload itself; knows nothing about the screen.
 */
export class World {
  constructor(baseJSON, store, bus) {
    this.baseJSON = baseJSON; // null for the sample town
    this.store = store;
    this.bus = bus;
    this.trips = [];
    this.saved = [];
    this.build();
  }

  static async open(store, bus, mapId) {
    if (mapId && mapId !== SAMPLE_ID) {
      const json = await store.loadBaseMap(mapId);
      if (json) return new World(json, store, bus);
    }
    return new World(null, store, bus);
  }

  /** An empty map centred on a spot, for showing a position before any streets are loaded. */
  static blank(store, bus, lat, lon) {
    return new World(new RoadGraph(new Projection(lat, lon), { name: 'No streets loaded here yet', mapId: BLANK_ID }).toJSON(), store, bus);
  }

  freshGraph() { return this.baseJSON ? RoadGraph.fromJSON(this.baseJSON, Projection) : buildSampleTown(); }

  build(opts = {}) {
    this.graph = this.freshGraph();
    this.box = null;
    this.learner = new Learner(this.graph, { roads: { minSupport: opts.minSupport ?? this.minSupport ?? 2 } });
    this.router = new Router(this.graph, this.learner.speeds);
    this.search = new SearchIndex(this.graph, this.saved);
  }

  get mapId() { return this.graph.meta.mapId; }
  get isSample() { return !this.baseJSON; }
  get isBlank() { return this.mapId === BLANK_ID; }

  /** Is this spot on the loaded map (or within `margin` metres of it)? */
  contains(x, y, margin = 300) {
    const b = (this.box ??= this.graph.bounds());
    return x > b.x0 - margin && x < b.x1 + margin && y > b.y0 - margin && y < b.y1 + margin;
  }
  /** Real streets under this spot? The made-up town is never a real place, wherever it is drawn. */
  hasStreetsAt(x, y) { return !this.isSample && this.contains(x, y); }
  /** Does this map cover enough of a trip to learn from it? */
  covers(trace) {
    const inside = trace.points.filter((p) => this.contains(...this.graph.projection.toXY(p.lat, p.lon))).length;
    return inside >= trace.points.length * 0.2;
  }

  async load() {
    const learned = await this.store.loadLearned(this.mapId);
    if (learned) {
      this.minSupport = learned.minSupport ?? 2;
      this.saved = learned.saved || [];
      this.build();
      this.learner.load(learned);
    }
    const tj = await this.store.loadTrips(this.mapId);
    this.trips = tj.map((t) => { try { return Trace.fromJSON(t); } catch { return null; } }).filter(Boolean).sort((a, b) => a.start - b.start);
    this.search = new SearchIndex(this.graph, this.saved);
  }

  setMinSupport(n) {
    this.minSupport = n;
    this.learner.roads.minSupport = n;
    const added = [];
    for (const it of this.learner.roads.ready()) if (this.learner.roads.promote(it, this.graph)) added.push(it);
    this.afterChange();
    return added;
  }

  learnedJSON() { return { ...this.learner.toJSON(), minSupport: this.minSupport ?? 2, saved: this.saved }; }

  afterChange(cb) {
    this.search.rebuild();
    this.store.saveLearned(this.mapId, this.learnedJSON(), cb);
    this.bus.emit('world:changed', this);
  }

  /** Learn from a trip and keep it. */
  async learn(trace, { save = true } = {}) {
    const rep = this.learner.learn(trace);
    if (rep.duplicate) return rep;
    if (save && !this.trips.some((t) => t.id === trace.id)) {
      this.trips.push(trace);
      this.trips.sort((a, b) => a.start - b.start);
      rep.backup = await this.store.saveTrip(this.mapId, trace.toJSON(), this.trips.map((t) => t.toJSON()));
    }
    this.afterChange((r) => this.bus.emit('backup', r));
    return rep;
  }

  async deleteTrip(id) {
    this.trips = this.trips.filter((t) => t.id !== id);
    await this.store.deleteTrip(this.mapId, id, this.trips.map((t) => t.toJSON()));
    this.bus.emit('world:changed', this);
  }

  /** Start over and learn again from every saved trip, keeping the driver's own names and removals. */
  relearn(alsoKeep = []) {
    const kept = [...this.learner.roads.items, ...alsoKeep];
    this.build();
    const reports = this.trips.map((t) => this.learner.learn(t));
    this.learner.roads.carryOver(kept, this.graph);
    this.afterChange();
    return reports;
  }

  /** Swap in a bigger version of the same map and learn the trips again on it. */
  grow(baseJSON) {
    this.baseJSON = baseJSON;
    return this.relearn();
  }

  /** Forget what was learned (saved trips stay, so Relearn can bring it back). */
  reset() { this.build(); this.afterChange(); }

  savePlace(name, x, y) { this.saved.push({ name, x, y }); this.afterChange(); }
  removePlace(i) { this.saved.splice(i, 1); this.afterChange(); }

  /** What was learned here, for a backup. */
  snapshot() { const p = this.graph.projection; return { mapId: this.mapId, mapName: this.graph.meta.name, origin: [p.lat0, p.lon0], learned: this.learnedJSON(), trips: this.trips.map((t) => t.toJSON()) }; }

  /** A snapshot's points, moved to this map's origin when the two maps started from different places. */
  localise(learned, origin) {
    const to = this.graph.projection;
    if (!origin || (origin[0] === to.lat0 && origin[1] === to.lon0)) return { same: true, learned };
    const from = new Projection(...origin), move = (x, y) => to.toXY(...from.toLatLon(x, y));
    const items = (learned.roads?.items || []).map((it) => ({ ...it, pts: it.pts.map((p) => move(p[0], p[1])) }));
    const saved = (learned.saved || []).map((p) => { const [x, y] = move(p.x, p.y); return { ...p, x, y }; });
    return { same: false, learned: { ...learned, saved, roads: { ...learned.roads, items } } };
  }

  /**
   * Bring in a snapshot. On an untouched map it is restored as it was; otherwise the trips are
   * joined and learned again. `changed` says the streets underneath are not the ones it was learned on.
   */
  async absorb({ learned: incoming = {}, trips = [], origin }, { changed = false } = {}) {
    const { same, learned } = this.localise(incoming, origin);
    const mine = new Set(this.trips.map((t) => t.id));
    const fresh = trips.filter((t) => !mine.has(t.id) && mine.add(t.id)).map((t) => Trace.fromJSON(t));
    const untouched = !this.trips.length && !this.learner.trips.length;
    this.trips = [...this.trips, ...fresh].sort((a, b) => a.start - b.start);
    for (const p of learned.saved || []) if (!this.saved.some((q) => q.name === p.name && Math.hypot(q.x - p.x, q.y - p.y) < 5)) this.saved.push(p);
    if (untouched && same && !changed) {
      this.minSupport = learned.minSupport ?? 2;
      this.build();
      this.learner.load(learned);
      this.afterChange();
    } else if (fresh.length || changed) this.relearn(learned.roads?.items);
    else this.afterChange();
    const all = this.trips.map((t) => t.toJSON());
    for (const t of all) await this.store.saveTrip(this.mapId, t, all);
    return fresh.length;
  }
}
