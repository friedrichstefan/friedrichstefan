// All amounts stored as euro-cents (integer). Display always shows two decimal places.

export const toCents = (euros) => Math.round(euros * 100);
export const fromCents = (cents) => cents / 100;

/** Round cents to nearest tick (also in cents). */
export const snap = (cents, tickCents) => Math.round(cents / tickCents) * tickCents;

/** '€75.15' */
export const euros = (cents) => `€${(cents / 100).toFixed(2)}`;

/** '+3.21' / '-1.50' */
export const signed = (pct) => (pct >= 0 ? '+' : '') + pct.toFixed(2);

/** '▲' or '▼' */
export const arrow = (pct) => (pct >= 0 ? '▲' : '▼');

/** Percentage change from a to b. */
export const pct = (a, b) => a === 0 ? 0 : ((b - a) / a) * 100;

/** Plain number string (no currency). */
export const plain = (cents) => (cents / 100).toFixed(2);
