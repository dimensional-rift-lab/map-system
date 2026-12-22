import { fmtDist as fd, fmtTime } from '../routing/instructions.js';
import { prefs } from '../store/storage.js';

export const imperial = () => prefs.get('units', 'mi') === 'mi';
export const dist = (m) => fd(m, imperial());
export const speedParts = (ms) => (imperial() ? [Math.round(ms * 2.23694), 'mph'] : [Math.round(ms * 3.6), 'km/h']);
export const speed = (ms) => speedParts(ms).join(' ');
export const time = fmtTime;
export const clock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** Minutes and seconds on a clock face: 4:07, 1:12:30. */
export const span = (ms) => { const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = (n) => String(n).padStart(2, '0'); return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`; };
/** "Tue, Dec 22, 2:53 PM" */
export const when = (d) => `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock(d)}`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const $ = (id) => document.getElementById(id);

const P = {
  straight: '<path d="M24 42V8M14 18l10-10 10 10"/>',
  right: '<path d="M14 42V22a6 6 0 0 1 6-6h18M30 8l8 8-8 8"/>',
  left: '<path d="M34 42V22a6 6 0 0 0-6-6H10M18 8l-8 8 8 8"/>',
  'slight-right': '<path d="M18 42V26l14-14M22 10h12v12"/>',
  'slight-left': '<path d="M30 42V26L16 12M26 10H14v12"/>',
  'sharp-right': '<path d="M16 42V14l18 18M34 20v12H22"/>',
  'sharp-left': '<path d="M32 42V14L14 32M14 20v12h12"/>',
  uturn: '<path d="M32 42V18a8 8 0 0 0-16 0v14M10 26l6 8 6-8"/>',
  arrive: '<path d="M24 44s-12-12-12-22a12 12 0 0 1 24 0c0 10-12 22-12 22z"/><circle cx="24" cy="22" r="4"/>',
  stop: '<path d="M24 44s-12-12-12-22a12 12 0 0 1 24 0c0 10-12 22-12 22z"/><circle cx="24" cy="22" r="4"/>',
  depart: '<circle cx="24" cy="24" r="8"/><path d="M24 6v6M24 36v6"/>',
  ramp: '<path d="M18 42V26l14-14M22 10h12v12"/>',
};
export function turnIcon(type) {
  return `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">${P[type] || P.straight}</svg>`;
}
