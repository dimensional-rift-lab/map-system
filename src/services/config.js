/**
 * Every outside service the app can talk to, in one place, so swapping a provider is a one-line
 * change. None is contacted inside Claude, and none needs an account or key.
 *
 * pictures  OpenFreeMap: free public map tiles, credit required.
 * streets   Public Overpass servers whose owners welcome any project, tried in order until one that
 *           covers the area answers. `areas` are rough boxes [south, west, north, east]; without
 *           them a server covers the world. (overpass-api.de is reserved for the OpenStreetMap
 *           community, so it is not used.)
 * address   OpenStreetMap Nominatim: at most 1 request a second, only when the user asks, never
 *           while typing.
 */
export const SERVICES = {
  pictures: {
    origin: 'https://tiles.openfreemap.org',
    styles: { light: 'https://tiles.openfreemap.org/styles/liberty', dark: 'https://tiles.openfreemap.org/styles/dark' },
  },
  streets: {
    minGapMs: 15000,
    servers: [
      { origin: 'https://ovp.dresel.systems', endpoint: 'https://ovp.dresel.systems/api-na/interpreter', areas: [[15, -170, 84, -50]] },
      { origin: 'https://ovp.dresel.systems', endpoint: 'https://ovp.dresel.systems/api/interpreter', areas: [[35, -25, 72, 45]] },
      { origin: 'https://ovp.dresel.systems', endpoint: 'https://ovp.dresel.systems/api-oc/interpreter', areas: [[-48, 110, 0, 180]] },
      { origin: 'https://overpass.private.coffee', endpoint: 'https://overpass.private.coffee/api/interpreter' },
    ],
  },
  address: { origin: 'https://nominatim.openstreetmap.org', endpoint: 'https://nominatim.openstreetmap.org/search', minGapMs: 1100 },
};

/** Every outside address the page may talk to, for the hosted page's content policy. */
export const SERVICE_ORIGINS = [...new Set([SERVICES.pictures.origin, ...SERVICES.streets.servers.map((s) => s.origin), SERVICES.address.origin])];

export const CREDITS = {
  pictures: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  osm: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>',
};
