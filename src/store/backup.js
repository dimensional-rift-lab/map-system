import { World, SAMPLE_ID } from '../app/world.js';
import { EventBus } from '../core/events.js';
import { StreetAtlas, ATLAS_ID } from '../map/atlas.js';

const APP = 'map-system';

/**
 * One file holding everything: every map with its streets, trips and learned roads. Restoring adds
 * to what is on the phone and never deletes. Files from the first version (one map, no streets)
 * still load.
 */
export class BackupService {
  constructor(store) { this.store = store; this.quiet = new EventBus(); }

  async openWorld(mapId) {
    const w = await World.open(this.store, this.quiet, mapId);
    await w.load();
    return w;
  }

  async create(current) {
    const ids = new Set([SAMPLE_ID, ...(await this.store.mapIds())]);
    const maps = [];
    for (const id of ids) {
      const w = id === current.mapId ? current : await this.openWorld(id);
      if (w.isSample && !w.trips.length && !w.saved.length) continue;
      // The downloaded streets travel as the atlas; other imported maps travel as they are.
      maps.push({ ...w.snapshot(), base: w.isSample || id === ATLAS_ID ? null : w.baseJSON });
    }
    return { app: APP, v: 2, exportedAt: new Date().toISOString(), current: current.mapId, atlas: (await this.store.loadAtlas()) || null, inbox: (await this.store.loadInbox()) || [], maps };
  }

  /** Resolves to {trips, maps, current}: how much was added and which map to show. */
  async restore(file) {
    if (file?.app !== APP) throw new Error('That is not a backup from this app.');
    const maps = file.v >= 2 ? file.maps : [{ mapId: file.mapId, mapName: file.mapName, learned: file.learned, trips: file.trips }];
    if (!Array.isArray(maps)) throw new Error('That backup is damaged.');
    const joined = file.atlas ? await this.restoreAtlas(file.atlas) : false;
    let trips = 0;
    for (const m of maps) {
      if (m.mapId !== SAMPLE_ID && !(await this.store.loadBaseMap(m.mapId))) {
        if (!m.base) throw new Error(`That backup is for the map "${m.mapName}", which is not on this device. Load that map first.`);
        await this.store.saveBaseMap(m.base);
      }
      trips += await (await this.openWorld(m.mapId)).absorb(m, { changed: joined && m.mapId === ATLAS_ID });
    }
    if (file.inbox?.length) {
      const have = (await this.store.loadInbox()) || [], ids = new Set(have.map((t) => t.id));
      await this.store.saveInbox([...have, ...file.inbox.filter((t) => !ids.has(t.id))]);
    }
    const known = new Set([SAMPLE_ID, ...(await this.store.mapIds())]);
    return { trips, maps: maps.length, current: known.has(file.current) ? file.current : maps[0]?.mapId || SAMPLE_ID };
  }

  /** Resolves to true when the streets were joined with ones already on the phone. */
  async restoreAtlas(json) {
    const mine = await this.store.loadAtlas();
    const atlas = mine ? StreetAtlas.fromJSON(mine).merge(StreetAtlas.fromJSON(json)) : StreetAtlas.fromJSON(json);
    await this.store.saveAtlas(atlas.toJSON());
    await this.store.saveBaseMap(atlas.toGraph().toJSON());
    return !!mine;
  }
}
