import { $, esc, dist, when, span, plural } from './format.js';
import { askTwice } from './confirm.js';
import { boundsOf } from './go.js';
import { TraceParser } from '../learn/trace.js';
import { ReplaySource } from '../nav/sources.js';

/** The Trips section: import, show, replay and delete trips, and say what each one taught. */
export class TripsPanel {
  constructor(app) {
    this.app = app;
    $('gpxFile').onchange = (e) => this.importFiles([...e.target.files]).finally(() => (e.target.value = ''));
    $('sampleTrips').onclick = () => this.sample();
    $('traceChip').onclick = () => this.clearTrace();
    $('toTrips').onclick = () => app.shell.open('trips', 'half');
  }

  /** Recorded trips are named by their time, so the time is only added to names that lack it. */
  static title(t) { return t.source === 'recorded' ? when(new Date(t.start)) : t.name; }

  render() {
    const w = this.app.world, el = $('tripList');
    const sample = $('sampleTrips'), done = w.trips.some((t) => t.source === 'sample');
    sample.hidden = !w.isSample || done;
    sample.disabled = false;
    sample.textContent = 'Try 12 sample trips';
    const sums = new Map(w.learner.trips.map((t) => [t.id, t]));
    el.innerHTML = w.trips.length ? w.trips.slice().reverse().map((t) => {
      const s = sums.get(t.id), secs = (t.end - t.start) / 1000, facts = [
        t.source === 'recorded' ? '' : when(new Date(t.start)), s ? dist(s.metres) : '', secs > 0 ? span(secs * 1000) : '', s ? `${Math.round(s.matchedShare * 100)}% on known roads` : '',
      ].filter(Boolean).join(' · ');
      return `<div class="item"><div class="t">${esc(TripsPanel.title(t))}</div><div class="s">${esc(facts)}</div>
        <div class="row"><button class="btn small" data-show="${esc(t.id)}">Show</button><button class="btn small" data-replay="${esc(t.id)}">Replay</button><button class="btn small danger" data-del="${esc(t.id)}">Delete</button></div></div>`;
    }).join('') : `<p class="muted">None yet. ${this.app.env.canUseGps ? 'Record a drive or import a GPS file.' : w.isSample ? 'Import a GPS file, or try the sample trips to see how it works.' : 'Import a GPS file to start.'}</p>`;
    const find = (id) => w.trips.find((t) => t.id === id);
    el.querySelectorAll('[data-show]').forEach((b) => (b.onclick = () => this.show(find(b.dataset.show))));
    el.querySelectorAll('[data-replay]').forEach((b) => (b.onclick = () => this.replay(find(b.dataset.replay))));
    el.querySelectorAll('[data-del]').forEach((b) => askTwice(b, 'Really delete?', () => {
      if (this.shownId === b.dataset.del) this.clearTrace();
      w.deleteTrip(b.dataset.del);
      this.app.toast('Trip deleted. What it taught the map stays until you learn again, under Settings.', 5000);
    }));
  }

  show(t) {
    if (!t) return;
    const { world: w, view, shell, controls } = this.app, proj = w.graph.projection;
    const raw = t.points.map((p) => proj.toXY(p.lat, p.lon));
    const { pieces } = w.learner.cleaner.clean(t, proj);
    view.overlay.trace = { raw, clean: pieces.map((pc) => pc.map((p) => [p.x, p.y])) };
    controls.show('traces');
    this.shownId = t.id;
    $('traceChip').hidden = false;
    $('traceChip').firstElementChild.textContent = `Trip: ${TripsPanel.title(t)}`;
    $('traceChip').setAttribute('aria-label', 'Stop showing this trip');
    view.stopFollow();
    shell.resize('peek');
    view.fit(boundsOf(raw));
  }
  clearTrace() { this.shownId = null; this.app.view.overlay.trace = null; $('traceChip').hidden = true; this.app.view.redraw(); }

  replay(t) {
    if (!t) return;
    this.show(t);
    const src = new ReplaySource(t, this.app.world.graph.projection, 6);
    src.onEnd = () => { this.app.nav.end(); this.app.toast('Replay finished.'); };
    this.app.nav.begin(null, [], src, { label: `${TripsPanel.title(t)}, 6 times speed` });
    src.start();
  }

  async importFiles(files) {
    if (!files.length) return;
    const w = this.app.world, reps = [], problems = [];
    this.app.busy(`Reading ${plural(files.length, 'file')}...`);
    await new Promise((r) => setTimeout(r, 30));
    for (const f of files) {
      try {
        const tr = TraceParser.parse(await f.text(), f.name.replace(/\.[^.]+$/, ''));
        tr.id = `f-${tr.start}-${tr.points.length}`;
        if (!w.covers(tr)) { problems.push(`${f.name}: this trip is outside the current map. Load the streets for that area under Settings first.`); continue; }
        const rep = await w.learn(tr);
        if (rep.duplicate) problems.push(`${f.name}: you already have this trip.`); else reps.push(rep);
      } catch (e) { problems.push(`${f.name}: ${e.message}`); }
    }
    this.app.busy('');
    this.report(reps, problems);
    $('pane-trips').scrollTop = 0;
  }

  async sample() {
    $('sampleTrips').disabled = true;
    $('sampleTrips').textContent = 'Driving 12 sample trips...';
    const { TripSimulator } = await import('../sample/trips.js');
    const reps = [];
    for (const t of new TripSimulator().sampleTrips()) reps.push(await this.app.world.learn(t));
    this.report(reps);
    this.app.controls.show('learned');
    this.app.toast('Learned from 12 sample trips. The pink roads on the map are new.', 5000);
  }

  report(reps, problems = [], title) {
    reps = reps.filter((r) => r && !r.duplicate);
    const sum = (k) => reps.reduce((s, r) => s + (r[k] || 0), 0);
    const promoted = reps.reduce((s, r) => s + (r.promoted?.length || 0), 0);
    const reshaped = new Set(reps.flatMap((r) => r.reshaped || [])).size;
    const lines = [];
    if (reps.length) {
      lines.push(`Real speeds on ${plural(sum('speedObs'), 'stretch', 'stretches')} of road`);
      if (promoted) lines.push(`${plural(promoted, 'new road')} added, and routes can use ${promoted > 1 ? 'them' : 'it'}`);
      if (reshaped) lines.push(`${plural(reshaped, 'road shape')} corrected`);
      if (sum('newCandidates')) lines.push(`${plural(sum('newCandidates'), 'stretch', 'stretches')} off the map, kept as possible new roads`);
      lines.push(`${sum('points').toLocaleString()} GPS points used, ${sum('dropped')} bad ones thrown away`);
      if (reps.some((r) => r.noTime)) lines.push('Some files had no times, so they taught shapes but not speeds');
    }
    const heading = title || (reps.length ? `What ${reps.length > 1 ? `these ${reps.length} trips` : 'this trip'} taught the map` : 'Nothing was learned');
    $('learnReport').innerHTML = (reps.length || problems.length) ? `<div class="card" role="status"><h3>${esc(heading)}</h3><ul>${[...lines, ...problems].map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>` : '';
  }
}
