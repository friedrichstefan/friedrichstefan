// No blog — flight banners disabled. Stubs exported for sky.js import compatibility.

export const MAX_FLIGHTS = 0;

/** Needed by sky.js — no-op since posts is always []. */
export function bannerTitle(title, max) {
  const clean = String(title).replace(/['']/g, "'").replace(/[""]/g, '"').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.:;!?-]+$/, '')}…`;
}

export function flight() { return ''; }
