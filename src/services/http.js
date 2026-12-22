/** A failed request, worded for the person using the app. */
export class ServiceError extends Error {}

/** Polite JSON requests to one service: one at a time, spaced out, with a time limit. */
export class PoliteClient {
  constructor({ name, minGapMs = 1000, timeoutMs = 90000, fetchFn = (...a) => fetch(...a), now = Date.now }) {
    Object.assign(this, { name, minGapMs, timeoutMs, fetchFn, now });
    this.last = -Infinity;
    this.busy = false;
  }

  async json(url, init = {}) {
    if (this.busy) throw new ServiceError(`Still waiting for ${this.name}.`);
    this.busy = true;
    try {
      const wait = this.last + this.minGapMs - this.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = this.now();
      return await this.request(url, init);
    } finally { this.busy = false; }
  }

  async request(url, init) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchFn(url, { ...init, signal: ctl.signal, credentials: 'omit' });
      if (res.status === 429 || res.status === 503 || res.status === 504) throw new ServiceError(`${this.name} is busy right now. Try again in a minute.`);
      if (!res.ok) throw new ServiceError(`${this.name} answered with an error (${res.status}).`);
      return await res.json();
    } catch (e) {
      if (e instanceof ServiceError) throw e;
      if (e?.name === 'AbortError') throw new ServiceError(`${this.name} took too long. Try a smaller area.`);
      if (e instanceof SyntaxError) throw new ServiceError(`${this.name} sent something this app can't read.`);
      throw new ServiceError(`Could not reach ${this.name}. Check your signal and try again.`);
    } finally { clearTimeout(timer); }
  }
}
