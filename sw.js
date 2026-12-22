// Keeps this app's own files on the phone so it opens with no signal. The file list and version are
// filled in by tools/pack-site.mjs. Outside services are never cached here.
const VERSION = '417c87757bfe';
const FILES = ["./","icon-192.png","icon-512.png","manifest.webmanifest","src/app/main.js","src/app/streets.js","src/app/world.js","src/core/events.js","src/core/geo.js","src/learn/inbox.js","src/learn/learner.js","src/learn/matcher.js","src/learn/roads.js","src/learn/shapes.js","src/learn/speeds.js","src/learn/trace.js","src/map/atlas.js","src/map/graph.js","src/map/osm.js","src/map/search.js","src/nav/location.js","src/nav/navigator.js","src/nav/recorder.js","src/nav/sources.js","src/platform/environment.js","src/platform/files.js","src/platform/offline.js","src/platform/wakelock.js","src/routing/instructions.js","src/routing/router.js","src/sample/town.js","src/sample/trips.js","src/services/address.js","src/services/config.js","src/services/http.js","src/services/streets.js","src/store/backup.js","src/store/storage.js","src/styles/base.css","src/styles/components.css","src/styles/drive.css","src/styles/layout.css","src/styles/tokens.css","src/ui/area.js","src/ui/backup.js","src/ui/confirm.js","src/ui/controls.js","src/ui/credit.js","src/ui/drive.js","src/ui/format.js","src/ui/go.js","src/ui/icons.js","src/ui/learned.js","src/ui/live.js","src/ui/mappanel.js","src/ui/mapview.js","src/ui/pictures.js","src/ui/record.js","src/ui/search.js","src/ui/settings.js","src/ui/shell.js","src/ui/toast.js","src/ui/trips.js","vendor/figtree/figtree-latin-wght-normal.woff2","vendor/maplibre/maplibre-gl-worker.mjs","vendor/maplibre/maplibre-gl.css","vendor/maplibre/maplibre-gl.mjs","vendor/overpass/overpass-latin-wght-normal.woff2"];
const NAME = `map-system-${VERSION}`;

self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('map-system-') && k !== NAME).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('message', (e) => { if (e.data === 'activate') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(NAME).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
