/**
 * Saving. Everything lives in this browser (IndexedDB). When the page runs inside Claude and
 * the viewer is signed in, learned data and trips are also backed up to their own private
 * space in the artifact's database, so a cleared browser can get them back.
 */
class LocalStore {
  constructor(name = 'map-system') { this.name = name; this.mem = new Map(); this.db = null; }
  async open() {
    if (this.db !== null) return this.db;
    this.db = await new Promise((res) => {
      try {
        const req = indexedDB.open(this.name, 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => res(req.result);
        req.onerror = () => res(false);
      } catch { res(false); }
    });
    return this.db;
  }
  async tx(mode, fn) {
    const db = await this.open();
    if (!db) return fn(null);
    return new Promise((res) => {
      try {
        const t = db.transaction('kv', mode), s = t.objectStore('kv');
        const r = fn(s);
        t.oncomplete = () => res(typeof IDBRequest !== "undefined" && r instanceof IDBRequest ? r.result : r);
        t.onerror = t.onabort = () => res(undefined); // e.g. the phone is out of space
      } catch { res(undefined); }
    });
  }
  async get(k) { const db = await this.open(); if (!db) return this.mem.get(k); return this.tx('readonly', (s) => s.get(k)); }
  async set(k, v) { const db = await this.open(); if (!db) { this.mem.set(k, v); return true; } return this.tx('readwrite', (s) => s.put(v, k)); }
  async del(k) { const db = await this.open(); if (!db) { this.mem.delete(k); return; } return this.tx('readwrite', (s) => s.delete(k)); }
  async keys() { const db = await this.open(); if (!db) return [...this.mem.keys()]; return this.tx('readonly', (s) => s.getAllKeys()); }
  get persistent() { return !!this.db; }
}

class CloudStore {
  constructor() { this.ready = this.init(); }
  async init() {
    try {
      const use = window.claude?.use;
      if (!use) return false;
      const [db, user] = await Promise.all([use('db'), use('user')]);
      if (!db || !user) return false;
      const id = await user.id();
      if (!id) return false;
      this.db = db;
      this.col = `data/users/${id}`;
      return true;
    } catch { return false; }
  }
  key(k) { return k.replace(/[^A-Za-z0-9_-]/g, '_'); }
  async get(k) {
    if (!(await this.ready)) return undefined;
    try { const s = await this.db.doc(`${this.col}/${this.key(k)}`).get(); return s.exists ? JSON.parse(s.data().json) : undefined; } catch { return undefined; }
  }
  async set(k, v) {
    if (!(await this.ready)) return false;
    const json = JSON.stringify(v);
    if (json.length > 900000) return 'too-big';
    try { await this.db.doc(`${this.col}/${this.key(k)}`).set({ json, savedAt: Date.now() }); return true; } catch { return false; }
  }
  async del(k) { if (!(await this.ready)) return; try { await this.db.doc(`${this.col}/${this.key(k)}`).delete(); } catch { /* ignore */ } }
  async list(prefix) {
    if (!(await this.ready)) return [];
    try { const q = await this.db.collection(this.col).get(); return q.docs.filter((d) => d.id.startsWith(this.key(prefix))).map((d) => JSON.parse(d.data().json)); } catch { return []; }
  }
}

/** Stands in for the cloud copy on the app's own web address: nothing leaves the phone. */
class NoCloud {
  constructor() { this.ready = Promise.resolve(false); }
  async get() { return undefined; }
  async set() { return false; }
  async del() {}
  async list() { return []; }
}

export class Persistence {
  constructor({ cloud = true } = {}) { this.local = new LocalStore(); this.cloud = cloud ? new CloudStore() : new NoCloud(); this.timers = new Map(); this.cloudStatus = 'checking'; this.cloud.ready.then((ok) => { this.cloudStatus = ok ? 'on' : 'off'; }); }

  async loadLearned(mapId) {
    const [a, b] = await Promise.all([this.local.get(`learned:${mapId}`), this.cloud.get(`learned-${mapId}`)]);
    if (a && b) return (b.savedAt || 0) > (a.savedAt || 0) ? b : a;
    return a || b || null;
  }
  saveLearned(mapId, obj, cb) {
    this.local.set(`learned:${mapId}`, obj);
    clearTimeout(this.timers.get(mapId));
    this.timers.set(mapId, setTimeout(async () => { const r = await this.cloud.set(`learned-${mapId}`, obj); cb?.(r); }, 1500));
  }

  async loadTrips(mapId) {
    const local = (await this.local.get(`trips:${mapId}`)) || [];
    const ids = new Set(local.map((t) => t.id));
    const cloud = await this.cloud.list(`trip-${mapId}-`);
    for (const t of cloud) if (!ids.has(t.id)) local.push(t);
    return local;
  }
  async saveTrip(mapId, tripJSON, all) {
    if ((await this.local.set(`trips:${mapId}`, all)) === undefined) this.onProblem?.('This device could not save the trip. Free up some space, then save a backup file.');
    this.askToKeep();
    return this.cloud.set(`trip-${mapId}-${tripJSON.id}`, tripJSON);
  }
  async deleteTrip(mapId, id, all) { await this.local.set(`trips:${mapId}`, all); await this.cloud.del(`trip-${mapId}-${id}`); }

  async saveBaseMap(json) { await this.local.set(`basemap:${json.meta.mapId}`, json); await this.local.set('current-map', json.meta.mapId); }
  async loadBaseMap(mapId) { return this.local.get(`basemap:${mapId}`); }
  async mapIds() { return ((await this.local.keys()) || []).filter((k) => k.startsWith('basemap:')).map((k) => k.slice(8)); }

  // Downloaded streets, drives waiting for streets, and the recording in progress.
  async loadAtlas() { return this.local.get('atlas'); }
  async saveAtlas(json) { return this.local.set('atlas', json); }
  async loadInbox() { return this.local.get('inbox'); }
  async saveInbox(list) { return this.local.set('inbox', list); }
  async loadDraft() { return this.local.get('draft'); }
  async saveDraft(json) { return this.local.set('draft', json); }
  async clearDraft() { return this.local.del('draft'); }

  /** Ask the browser not to clear this app's data when the phone runs low on space. */
  async askToKeep() { if (this.asked) return; this.asked = true; try { await navigator.storage?.persist?.(); } catch { /* best effort */ } }

  async currentMap() { return this.local.get('current-map'); }
  async setCurrentMap(id) { return this.local.set('current-map', id); }
}

/** Small UI preferences in localStorage (units, voice, layers). */
export const prefs = {
  get(k, d) { try { const v = localStorage.getItem(`mapsys.${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`mapsys.${k}`, JSON.stringify(v)); } catch { /* not available */ } },
};
