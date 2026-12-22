/**
 * Every outside service the app can talk to, in one place, so swapping a provider is a one-line
 * change. None is contacted inside Claude, and none needs an account or key.
 *
 * pictures  OpenFreeMap: free public map tiles, credit required.
 * streets   Private.coffee's Overpass server: free for any project; asks for few, sensible requests.
 *           (overpass-api.de is reserved for the OpenStreetMap community, so it is not used.)
 * address   OpenStreetMap Nominatim: at most 1 request a second, only when the user asks, never
 *           while typing.
 */
export const SERVICES = {
  pictures: {
    origin: 'https://tiles.openfreemap.org',
    styles: { light: 'https://tiles.openfreemap.org/styles/liberty', dark: 'https://tiles.openfreemap.org/styles/dark' },
  },
  streets: { origin: 'https://overpass.private.coffee', endpoint: 'https://overpass.private.coffee/api/interpreter', minGapMs: 15000 },
  address: { origin: 'https://nominatim.openstreetmap.org', endpoint: 'https://nominatim.openstreetmap.org/search', minGapMs: 1100 },
};

export const CREDITS = {
  pictures: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  osm: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>',
};
