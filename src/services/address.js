import { PoliteClient } from './http.js';
import { SERVICES } from './config.js';

/** Looks up an address online. Only call this when the user asks: the service forbids search-as-you-type. */
export class AddressFinder {
  constructor({ config = SERVICES.address, client } = {}) {
    this.config = config;
    this.client = client || new PoliteClient({ name: 'the address search', minGapMs: config.minGapMs, timeoutMs: 15000 });
    this.cache = new Map();
  }

  /** @param {number[]} [near] box [south, west, north, east] whose results come first */
  async find(text, near) {
    const p = new URLSearchParams({ q: text.trim(), format: 'jsonv2', limit: '6' });
    if (near) p.set('viewbox', [near[1], near[2], near[3], near[0]].map((v) => v.toFixed(2)).join(','));
    const key = p.toString().toLowerCase();
    if (!this.cache.has(key)) {
      const rows = await this.client.json(`${this.config.endpoint}?${p}`);
      this.cache.set(key, rows.map((r) => {
        const [name, ...rest] = String(r.display_name || '').split(', ');
        const house = /^\d+\w?$/.test(name) && rest.length;
        return { lat: +r.lat, lon: +r.lon, name: house ? `${name} ${rest[0]}` : name, sub: (house ? rest.slice(1) : rest).slice(0, 3).join(', ') };
      }).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon)));
    }
    return this.cache.get(key);
  }
}
