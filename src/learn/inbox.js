import { Trace } from './trace.js';

/** Drives recorded where no streets are loaded yet. They wait here and are learned once the streets are. */
export class TripInbox {
  constructor(store) { this.store = store; }

  async all() { return ((await this.store.loadInbox()) || []).map((t) => Trace.fromJSON(t)); }
  async put(list) { return this.store.saveInbox(list.map((t) => t.toJSON())); }

  async add(trace) {
    const list = await this.all();
    if (!list.some((t) => t.id === trace.id)) list.push(trace);
    return this.put(list);
  }

  /** Learn every waiting drive this map covers. A drive leaves the inbox only after it is learned. */
  async deliver(world) {
    const list = await this.all(), reports = [], left = [];
    for (const t of list) { if (world.covers(t)) reports.push(await world.learn(t)); else left.push(t); }
    if (reports.length) await this.put(left);
    return reports;
  }
}
