import { Projection, rng } from '../core/geo.js';
import { RoadGraph } from '../map/graph.js';
import { bandOf } from '../learn/speeds.js';

/**
 * A made-up town used to test the app without driving. It comes in two versions:
 *  - the "map" the app starts with (like a slightly wrong online map), and
 *  - the "real" town the sample trips are driven in: two extra roads the map lacks,
 *    a road whose real curve the map draws straight, and real speeds that differ from the
 *    map's defaults (Main St crawls in the evening rush, Elm St is faster than it looks).
 */
export const SAMPLE_ORIGIN = { lat: 40.0, lon: -100.0 };
const XS = ['Alder St', 'Birch St', 'Cedar Ave', 'Dogwood St', 'Elm St', 'Fir St', 'Grove St'];
const YS = ['1st St', '2nd St', '3rd St', 'Main St', '5th St', '6th St', '7th St'];
const SP = 260;

export function buildSampleTown({ real = false } = {}) {
  const proj = new Projection(SAMPLE_ORIGIN.lat, SAMPLE_ORIGIN.lon);
  const g = new RoadGraph(proj, { name: 'Sample town (made up)', mapId: 'sample-town-v1', sample: true });
  const r = rng(42);
  const node = (i, j) => `g${i}_${j}`;
  for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) g.addNode(i * SP + (r() - 0.5) * 24, j * SP + (r() - 0.5) * 24, node(i, j));
  const P = (id) => { const n = g.nodes.get(id); return [n.x, n.y]; };
  const cls = (name) => (name === 'Main St' || name === 'Cedar Ave' ? 'arterial' : name === '7th St' ? 'collector' : 'local');
  const edge = (id, a, b, name, extra = {}) => g.addEdge({ id, a, b, pts: extra.pts || [P(a), P(b)], name, cls: extra.cls || cls(name), oneway: extra.oneway, source: extra.source });
  for (let i = 0; i < 7; i++) for (let j = 0; j < 6; j++) edge(`v${i}_${j}`, node(i, j), node(i, j + 1), XS[i]);
  for (let j = 0; j < 7; j++) for (let i = 0; i < 6; i++) edge(`h${i}_${j}`, node(i, j), node(i + 1, j), YS[j], { oneway: YS[j] === '6th St' && false });

  // Highway south of town with ramps up to Cedar Ave.
  g.addNode(-400, -320, 'hw0'); g.addNode(520, -330, 'hw1'); g.addNode(2000, -300, 'hw2');
  edge('hwA', 'hw0', 'hw1', 'Route 9', { cls: 'highway' });
  edge('hwB', 'hw1', 'hw2', 'Route 9', { cls: 'highway' });
  edge('ramp', 'hw1', node(2, 0), 'Cedar Ave', { cls: 'ramp', pts: [P('hw1'), [540, -200], [520, -80], P(node(2, 0))] });

  // River Rd heads northeast from the top corner. The map draws it straight; it really bends.
  g.addNode(2160, 2050, 'river1');
  const a = P(node(6, 6)), b = P('river1');
  const straight = [a, b];
  const curved = [];
  for (let k = 0; k <= 12; k++) {
    const t = k / 12, bulge = Math.sin(Math.PI * t) * 20;
    const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    curved.push([x + ((b[1] - a[1]) / L) * bulge, y - ((b[0] - a[0]) / L) * bulge]);
  }
  edge('river', node(6, 6), 'river1', 'River Rd', { cls: 'collector', pts: real ? curved : straight });

  if (real) {
    // Mill Cut: a diagonal shortcut through the block between Elm/Fir and 2nd/3rd.
    const m0 = P(node(4, 1)), m1 = P(node(5, 2));
    edge('real-mill', node(4, 1), node(5, 2), 'Mill Cut', { pts: [m0, [m0[0] + 90, m0[1] + 120], [m1[0] - 110, m1[1] - 80], m1] });
    // Creek Ln: a loop of new houses off the east side of Grove St.
    const c0 = P(node(6, 3)), c1 = P(node(6, 4));
    edge('real-creek', node(6, 3), node(6, 4), 'Creek Ln', { pts: [c0, [c0[0] + 120, c0[1] - 30], [c0[0] + 260, c0[1] + 60], [c1[0] + 250, c1[1] + 40], [c1[0] + 110, c1[1] + 30], c1] });
  }

  g.places = [
    ['Corner Market', 'shop', 1, 1], ['Town Library', 'library', 3, 4], ['Depot', 'warehouse', 0, 0],
    ['Riverside Park', 'park', 6, 6], ['High School', 'school', 2, 5], ['Clinic', 'clinic', 4, 3], ['Hardware Store', 'shop', 5, 1],
  ].map(([name, kind, i, j]) => { const [x, y] = P(node(i, j)); return { name, kind, x: x + 30, y: y + 30 }; });
  g.places.push({ name: 'Creek Ln homes (only in the real town)', kind: 'home', x: P(node(6, 3))[0] + 230, y: P(node(6, 3))[1] + 120, realOnly: true });
  if (!real) g.places = g.places.filter((p) => !p.realOnly);
  return g;
}

/** Real driving speeds in the sample town (m/s). The app has to learn these. */
export function realSpeed(edge, date) {
  const band = bandOf(date);
  const kph = {
    'Main St': band === 'wd-pm' ? 18 : 44,
    'Cedar Ave': 48,
    'Elm St': 46,
    'Route 9': 100,
    'Mill Cut': 38,
    'Creek Ln': 28,
    'River Rd': 52,
  }[edge.name] ?? (edge.cls === 'ramp' ? 50 : edge.cls === 'collector' ? 42 : 30);
  return kph / 3.6;
}
