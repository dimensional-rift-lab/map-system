/** The app's own line icons, drawn on a 24-unit grid. `<i data-ic="name">` in the page is filled in at start. */
const SHAPES = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  back: '<path d="M20 12H5M11 5l-7 7 7 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  route: '<circle cx="6" cy="19" r="2.5"/><path d="M8.5 19H15a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8h8"/><path d="M14.5 0.8L17 3l-2.5 2.2" transform="translate(1 0)"/>',
  trips: '<path d="M7 21L10 3M17 21L14 3M12 5v2M12 11v2M12 17v3"/>',
  learned: '<path d="M3 20c4 0 4-7 8-7s3-8 10-8"/><path d="M3 12c3 0 4-4 7-4" stroke-dasharray="1.5 3.5"/><circle cx="21" cy="5" r="1.2"/>',
  settings: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>',
  arrow: '<path d="M12 3l7 17-7-4-7 4z"/>',
  locate: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  swap: '<path d="M8 20V5M4 9l4-4 4 4M16 4v15M12 15l4 4 4-4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  file: '<path d="M12 16V4M7.5 8.5L12 4l4.5 4.5M4 15v5h16v-5"/>',
  download: '<path d="M12 4v12M7.5 11.5L12 16l4.5-4.5M4 20h16"/>',
  voice: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.2a8 8 0 0 1 0 11.6"/>',
  mute: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"/>',
  pin: '<path d="M12 21.5s-6.5-6.3-6.5-11.5a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11.5-6.5 11.5z"/><circle cx="12" cy="10" r="2.2"/>',
  crossing: '<path d="M9 21V15H3M15 21V15h6M9 3v6H3M15 3v6h6"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c5 5.5 5 11.5 0 17M12 3.5c-5 5.5-5 11.5 0 17"/>',
  bin: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
};
export const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[name] || ''}</svg>`;

/** Swap every `<i data-ic>` placeholder under `root` for its drawing. */
export function drawIcons(root = document) { root.querySelectorAll('i[data-ic]').forEach((i) => (i.outerHTML = icon(i.dataset.ic))); }
