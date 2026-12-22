import { angleDiff, endBearing, slice } from '../core/geo.js';

/** Turns a route into spoken-style turn-by-turn steps. */
export class InstructionBuilder {
  constructor(graph) { this.graph = graph; }

  legShape(l) { return slice(l.edge.pts, l.from, l.to, l.edge.cum); }

  static turnType(a) {
    const m = Math.abs(a), side = a > 0 ? 'right' : 'left';
    if (m < 20) return { type: 'straight', text: 'Continue' };
    if (m < 55) return { type: `slight-${side}`, text: `Bear ${side}` };
    if (m < 130) return { type: side, text: `Turn ${side}` };
    if (m < 165) return { type: `sharp-${side}`, text: `Sharp ${side}` };
    return { type: 'uturn', text: 'Make a U-turn' };
  }

  roadName(e) { return e.name || (e.source === 'learned' ? 'the new road' : 'the road'); }

  build(route) {
    const legs = route.legs.filter((l) => l.len > 0.5);
    const steps = [];
    if (!legs.length) return [{ type: 'arrive', text: 'You are at your destination', at: 0, dist: 0, name: '', pt: route.pts[0] }];
    const first = legs[0];
    const head = endBearing(this.legShape(first), 25, false);
    steps.push({ type: 'depart', text: `Head ${compass(head)} on ${this.roadName(first.edge)}`, at: 0, name: first.edge.name, pt: route.pts[0] });

    let curName = first.edge.name;
    const stopAt = new Set((route.stopLegIndex || []).slice(0, -1));
    for (let i = 1; i < legs.length; i++) {
      const prev = legs[i - 1], next = legs[i];
      const at = next.startAlong;
      const pt = this.legShape(next)[0];
      if (stopAt.has(route.legs.indexOf(next))) {
        steps.push({ type: 'stop', text: `Arrive at stop ${steps.filter((s) => s.type === 'stop').length + 1}`, at, name: next.edge.name, pt });
      }
      const ain = endBearing(this.legShape(prev), 20, true);
      const aout = endBearing(this.legShape(next), 20, false);
      const turn = angleDiff(ain, aout);
      const nameChange = next.edge.name !== curName;
      const t = InstructionBuilder.turnType(turn);
      const nodeId = prev.fwd ? prev.edge.b : prev.edge.a;
      const branches = (this.graph.adj.get(nodeId) || []).filter((l) => !l.blocked).length;
      if (t.type === 'straight' && !nameChange) continue;
      if (t.type === 'straight' && nameChange && !next.edge.name) continue;
      if (t.type.startsWith('slight') && !nameChange && branches <= 2) continue; // road just bends
      const text = t.type === 'straight' ? `Continue onto ${this.roadName(next.edge)}` : `${t.text} onto ${this.roadName(next.edge)}`;
      if (t.type === 'straight' && next.edge.cls === 'ramp') steps.push({ type: 'ramp', text: `Take the ramp`, at, name: next.edge.name, pt, turn });
      else steps.push({ type: t.type, text, at, name: next.edge.name, pt, turn });
      curName = next.edge.name;
    }
    steps.push({ type: 'arrive', text: 'Arrive at your destination', at: route.distance, name: '', pt: route.pts[route.pts.length - 1] });
    for (let i = 0; i < steps.length; i++) steps[i].dist = (steps[i + 1]?.at ?? route.distance) - steps[i].at;
    return steps;
  }
}

export function compass(b) {
  return ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(b / 45) % 8];
}

export function fmtDist(m, imperial = true) {
  if (imperial) {
    const mi = m / 1609.344;
    if (mi < 0.1) return `${Math.max(10, Math.round((m * 3.28084) / 10) * 10)} ft`;
    return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  }
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}

export function fmtTime(s) {
  const m = Math.round(s / 60);
  if (m < 60) return `${Math.max(1, m)} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
