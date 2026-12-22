import { $, esc, dist } from './format.js';
import { TraceParser } from '../learn/trace.js';
import { ReplaySource } from '../nav/sources.js';

/** The Trips tab: record, import, replay and delete trips, and show what each one taught. */
export class TripsPanel {
  constructor(app) {
    this.app = app;
    $('recBtn').onclick = () => this.toggleRecord();
    $('gpxFile').onchange = (e) => this.importFiles([...e.target.files]).finally(() => (e.target.value = ''));
    $('sampleTrips').onclick = () => this.sample();
    $('relearn').onclick = () => this.relearn();
    app.bus.on('gps:status', ({ state }) => { if (state === 'denied' && app.recorder.recording) this.toggleRecord(); });
    app.bus.on('rec:fix', ({ count }) => { $('recStatus').innerHTML = `<span class="recdot"></span>Recording: ${count} GPS points`; });
  }

  render() {
    const w = this.app.world;
    $('sampleTrips').hidden = !w.isSample;
    $('sampleTrips').disabled = w.trips.some((t) => t.source === 'sample');
    $('sampleTrips').textContent = $('sampleTrips').disabled ? 'Sample trips already learned' : 'Learn from 12 sample trips';
    const sums = new Map(w.learner.trips.map((t) => [t.id, t]));
    $('tripList').innerHTML = w.trips.length ? w.trips.slice().reverse().map((t) => {
      const s = sums.get(t.id);
      const d = new Date(t.start);
      return `<div class="item"><div class="t">${esc(t.name)}</div><div class="s">${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${t.points.length} points${s ? ` · ${dist(s.metres)} matched to roads (${Math.round(s.matchedShare * 100)}%)` : ''}</div>
        <div class="row"><button class="btn small" data-show="${esc(t.id)}">Show</button><button class="btn small" data-replay="${esc(t.id)}">Replay</button><button class="btn small" data-del="${esc(t.id)}">Delete</button></div></div>`;
    }).join('') : '<p class="muted">No trips yet.</p>';
    const find = (id) => w.trips.find((t) => t.id === id);
    $('tripList').querySelectorAll('[data-show]').forEach((b) => (b.onclick = () => this.show(find(b.dataset.show))));
    $('tripList').querySelectorAll('[data-replay]').forEach((b) => (b.onclick = () => this.replay(find(b.dataset.replay))));
    $('tripList').querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
      if (b.dataset.armed) { w.deleteTrip(b.dataset.del); this.app.toast('Trip deleted. What it taught the map stays until you relearn.'); }
      else { b.dataset.armed = '1'; b.textContent = 'Tap again to delete'; }
    }));
  }

  show(t) {
    if (!t) return;
    const w = this.app.world, proj = w.graph.projection;
    const raw = t.points.map((p) => proj.toXY(p.lat, p.lon));
    const { pieces } = w.learner.cleaner.clean(t, proj);
    this.app.view.overlay.trace = { raw, clean: pieces.map((pc) => pc.map((p) => [p.x, p.y])) };
    const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]);
    this.app.view.fit({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
    this.app.sheet('min');
  }

  replay(t) {
    if (!t) return;
    this.show(t);
    const src = new ReplaySource(t, this.app.world.graph.projection, 6);
    src.onEnd = () => this.app.toast('Replay finished.');
    this.app.nav.begin(null, [], src, { label: `${t.name}, 6x speed` });
    src.start();
  }

  toggleRecord() {
    const app = this.app;
    if (app.recorder.recording) {
      const trace = app.recorder.stop();
      app.location.letGo('rec');
      $('recBtn').textContent = 'Record a trip';
      app.nav.recLabel?.();
      if (!trace) { $('recStatus').textContent = 'Recording stopped. It was too short to learn from.'; return; }
      this.learnOne(trace);
      return;
    }
    if (!app.env.canUseGps) { app.gpsProblem(); return; }
    app.recorder.start();
    $('recBtn').textContent = 'Stop recording';
    app.nav.recLabel?.();
    $('recStatus').innerHTML = '<span class="recdot"></span>Waiting for GPS...';
    app.location.hold('rec');
  }

  /** Learn from a finished recording, or keep it for later if its streets are not loaded yet. */
  async learnOne(trace) {
    const { app } = this;
    if (!app.world.isSample && app.world.covers(trace)) { this.report([await app.world.learn(trace)]); } else {
      await app.inbox.add(trace);
      this.report([], [`${trace.name} is saved (${trace.points.length} GPS points). There are no streets loaded there yet. Load them on the Map tab and it will be learned.`], 'Drive saved');
    }
    await app.recorder.forget();
  }

  async importFiles(files) {
    if (!files.length) return;
    const w = this.app.world;
    const reps = [], problems = [];
    for (const f of files) {
      try {
        const tr = TraceParser.parse(await f.text(), f.name.replace(/\.[^.]+$/, ''));
        tr.id = `f-${tr.start}-${tr.points.length}`;
        if (!w.covers(tr)) { problems.push(`${f.name}: this trip is outside the current map. Load the streets for that area on the Map tab first.`); continue; }
        reps.push(await w.learn(tr));
      } catch (e) { problems.push(`${f.name}: ${e.message}`); }
    }
    this.report(reps, problems);
  }

  async sample() {
    $('sampleTrips').disabled = true;
    $('sampleTrips').textContent = 'Driving 12 sample trips...';
    const { TripSimulator } = await import('../sample/trips.js');
    const trips = new TripSimulator().sampleTrips();
    const reps = [];
    for (const t of trips) reps.push(await this.app.world.learn(t));
    this.report(reps);
    this.app.toast('Learned from 12 sample trips. Look for the pink roads.');
    this.app.view.layers.learned = true; $('lyLearned').checked = true;
  }

  relearn() {
    const reps = this.app.world.relearn();
    this.app.onWorld();
    this.report(reps.filter((r) => !r.duplicate), [], 'Relearned from all saved trips.');
  }

  report(reps, problems = [], title) {
    reps = reps.filter((r) => r && !r.duplicate);
    const sum = (k) => reps.reduce((s, r) => s + (r[k] || 0), 0);
    const promoted = reps.reduce((s, r) => s + (r.promoted?.length || 0), 0);
    const reshaped = new Set(reps.flatMap((r) => r.reshaped || [])).size;
    const lines = [];
    if (reps.length) {
      lines.push(`${reps.length} trip${reps.length > 1 ? 's' : ''}, ${sum('points')} GPS points, ${sum('dropped')} bad points thrown away`);
      lines.push(`Real speeds recorded on ${sum('speedObs')} road pieces`);
      if (reshaped) lines.push(`${reshaped} road shape${reshaped > 1 ? 's' : ''} corrected`);
      if (sum('newCandidates')) lines.push(`${sum('newCandidates')} stretch${sum('newCandidates') > 1 ? 'es' : ''} off the map, kept as possible new roads`);
      if (promoted) lines.push(`${promoted} new road${promoted > 1 ? 's' : ''} added to the map and usable for routes`);
      if (reps.some((r) => r.noTime)) lines.push('Some files had no times, so they taught shapes but not speeds');
    }
    $('learnReport').innerHTML = (reps.length || problems.length) ? `<div class="report"><b>${esc(title || 'What this taught the map')}</b><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : '';
    $('recStatus').textContent = '';
  }
}
