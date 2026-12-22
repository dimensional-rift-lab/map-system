# Map system

A phone-first road map and turn-by-turn guide that learns from your own drives: real speeds by time
of day, true road shapes, and roads the map is missing. It is a static web page with no server and
no accounts. Trips and everything learned stay in your browser.

## Outside services

| What | Who | When | What it sees |
|---|---|---|---|
| Map pictures | OpenFreeMap | while pictures are on | the part of the map on screen |
| Streets | dresel.systems Overpass, or Private.coffee if it is down | when you tap to load an area | the edges of that area |
| Address search | OpenStreetMap Nominatim | when you tap to search online | the words typed, the rough area |

Map data © OpenStreetMap contributors (ODbL). Tiles: OpenFreeMap, © OpenMapTiles.
Included libraries: MapLibre GL JS (BSD-3-Clause) and the Figtree and Overpass fonts (OFL 1.1); licences are in `vendor/`.

## Limits

- A web page gets no GPS while the screen is off or another app is in front.
- Routes follow one-way streets but not turn restrictions or closures. Obey the road.
- No live traffic: speeds come only from your own trips.

## Code

Plain ES modules, no build step. `src/core` geometry and events, `src/map` road graph and
OpenStreetMap import, `src/routing`, `src/learn`, `src/nav` positions, guidance and recording,
`src/services` outside services, `src/platform` browser features, `src/store` saving and backup,
`src/ui` screens, `src/styles` their look, `src/app` puts it together.
