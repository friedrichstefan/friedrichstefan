#!/usr/bin/env node
// Dress rehearsal: replays a few weeks of made-up trading through the real engine, then renders
// the README and every SVG into ./preview (git-ignored) so you can eyeball it before pushing.
//
//   node scripts/preview.js          simulate and write preview/{dark,light}.html
//   node scripts/preview.js --shots  also screenshot both pages with headless Chrome
//   node scripts/preview.js --phases also write preview/phases.html: Commit City at dawn, day,
//                                    dusk and night, one above the other
//
// STF_NOW sets the moment the rehearsal ends (default: 13:05 CET today, mid-session), which also
// sets the light over Commit City.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadConfig } from './lib/config.js';
import { createState, advance, markProcessed, shareholders, fairValue, circuitBand } from './lib/engine.js';
import { derive } from './lib/stats.js';
import { dayPhase, marketClock, addDays, isTradingDay } from './lib/time.js';
import { THEMES } from './lib/render/theme.js';
import { renderAll } from './lib/render/index.js';
import { city } from './lib/render/city.js';
import { LIGHTS } from './lib/render/lights.js';

const OUT = fileURLToPath(new URL('../preview/', import.meta.url));

const cfg = loadConfig();

// Mock stats for preview (no network calls)
const mockStats = {
  login: cfg.login,
  avatarUrl: null, // Local preview doesn't need avatars
  calendar: Array.from({ length: 365 }, (_, i) => {
    const date = new Date(Date.now() - (365 - i) * 86400000);
    return { d: date.toISOString().split('T')[0], c: Math.floor(Math.random() * 10) };
  }),
  mergedPRs: 42,
  followers: 123,
  following: 45,
  openIssues: 7,
  openPRs: 3,
  prs: { total: 150, merged: 148, closed: 2 },
  repoList: [],
  lifetime: { total: 850, peak: 850, posts: [] },
  source: 'mock',
};

// Market clock helper
const atMarket = (date, hhmm) => new Date(`${date}T${hhmm}:00${cfg.market.utcOffsetMinutes >= 0 ? '+' : '-'}${String(Math.abs(Math.floor(cfg.market.utcOffsetMinutes / 60))).padStart(2, '0')}:${String(cfg.market.utcOffsetMinutes % 60).padStart(2, '0')}`);

const end = process.env.STF_NOW ? new Date(process.env.STF_NOW) : atMarket(marketClock(new Date(), cfg.market).date, '13:05');
const endDate = marketClock(end, cfg.market).date;
let start = endDate;
for (let n = 0; n < 12; ) {
  start = addDays(start, -1);
  if (isTradingDay(start, cfg.market)) n++;
}

const stats = { ...mockStats };
const state = createState(cfg, stats, atMarket(start, '08:00'));
const outcomes = [];

function tick(when) {
  outcomes.push(...advance(state, stats, cfg, when));
}

// Simulate market activity by ticking through trading days
for (let d = start; d <= endDate; d = addDays(d, 1)) {
  if (d === addDays(start, 6)) stats.mergedPRs += 2; // a couple of PRs land mid-rehearsal: dividend day
  if (isTradingDay(d, cfg.market)) {
    tick(atMarket(d, '09:17')); // opening bell
    if (atMarket(d, '15:33') <= end) tick(atMarket(d, '15:33')); // closing bell
  }
}
tick(end);
state.updatedAt = end.toISOString();

// Build view object (from tick.js logic)
function buildView(state, stats, cfg, now) {
  const derived = derive(stats);
  const ohlc = state.session?.status === 'open' ? state.session : null;
  const change = state.price - state.prevClose;
  const changePct = ((change / state.prevClose) * 100).toFixed(2);
  const fv = fairValue(derived.last30, cfg);
  const band = circuitBand(state.prevClose, cfg);

  // 52-week high/low from candles
  const recent = state.candles.slice(-252);
  const hi52 = recent.length ? Math.max(...recent.map((k) => k.h)) : state.price;
  const lo52 = recent.length ? Math.min(...recent.map((k) => k.l)) : state.price;

  // Live candle for today's open session
  const live = ohlc
    ? { d: ohlc.date, o: ohlc.o, h: ohlc.h, l: ohlc.l, c: state.price, v: ohlc.v, fv }
    : null;

  return {
    cfg,
    state,
    stats,
    derived,
    price: state.price,
    prevClose: state.prevClose,
    change,
    changePct,
    fv,
    band,
    ohlc,
    live,
    hi52,
    lo52,
    candles: state.candles,
    holders: shareholders(state),
    news: state.news,
    phase: dayPhase(now, cfg.market),
  };
}

// Render exactly what the real tick would, into ./preview
rmSync(OUT, { recursive: true, force: true });
const view = buildView(state, stats, cfg, end);
const files = renderAll(view, { owner: null, users: {} });
for (const f of files) {
  mkdirSync(dirname(join(OUT, f.path)), { recursive: true });
  writeFileSync(join(OUT, f.path), f.content);
}

const page = (theme) => {
  const dark = theme === 'dark';
  return `<!doctype html><meta charset="utf-8"><title>${cfg.symbol} preview (${theme})</title>
<style>
body{margin:0;padding:24px 16px;background:${dark ? '#0d1117' : '#ffffff'};color:${dark ? '#e6edf3' : '#1f2328'};font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif}
.readme{max-width:832px;margin:0 auto;border:1px solid ${dark ? '#3d444d' : '#d1d9e0'};border-radius:6px;padding:32px}
h1{font-size:2em;border-bottom:1px solid ${dark ? '#3d444db3' : '#d1d9e0b3'};padding-bottom:.3em;margin:0 0 16px}
p{margin:0 0 16px} img{max-width:100%} a{color:${dark ? '#4493f8' : '#0969da'}}
details{margin-bottom:16px} ul{padding-left:2em} li{margin:.25em 0} sub{font-size:75%}
</style>
<div class="readme">
  <h1>${cfg.symbol} Preview</h1>
  <p>Local preview rendered at ${end.toISOString()}</p>
  <h2>City</h2>
  <img src="${files.find(f => f.path.includes('dark/city.svg'))?.path}" alt="Commit City">
  <h2>Price</h2>
  <img src="${files.find(f => f.path.includes('dark/ticker.svg'))?.path}" alt="Ticker">
  <h2>Trading Book</h2>
  <img src="${files.find(f => f.path.includes('dark/book.svg'))?.path}" alt="Book">
</div>`;
};
writeFileSync(join(OUT, 'dark.html'), page('dark'));
writeFileSync(join(OUT, 'light.html'), page('light'));

if (process.argv.includes('--phases')) {
  // The same city in each light, animated, to judge the palettes side by side.
  const phases = ['dawn', 'day', 'dusk', 'night'];
  mkdirSync(join(OUT, 'phases'), { recursive: true });
  for (const phase of phases) writeFileSync(join(OUT, 'phases', `${phase}.svg`), city({ ...view, phase }, THEMES.dark));
  writeFileSync(join(OUT, 'phases.html'), `<!doctype html><meta charset="utf-8"><title>Commit City in every light</title>
<style>body{margin:0;padding:24px;background:#0d1117;color:#e6edf3;font:14px -apple-system,Segoe UI,Helvetica,Arial,sans-serif}h2{font-weight:600;text-transform:capitalize;margin:24px auto 8px;max-width:880px}img{display:block;margin:auto;max-width:100%}</style>
${phases.map((phase) => `<h2>${phase}</h2><img src="phases/${phase}.svg" width="880" alt="Commit City at ${phase}">`).join('\n')}`);
  console.log(`Every light: ${join(OUT, 'phases.html')}`);
}

const counts = outcomes.reduce((acc, o) => ({ ...acc, [o.status]: (acc[o.status] ?? 0) + 1 }), {});
console.log(`Rehearsed ${start} → ${endDate}: ${JSON.stringify(counts)}`);
console.log(`Top holder: ${shareholders(state)[0]?.login ?? 'none'} · price €${(state.price / 100).toFixed(2)} · session ${state.session?.status ?? 'none'}`);

if (process.argv.includes('--shots')) {
  const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  for (const theme of ['dark', 'light']) {
    execFileSync(chrome, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--window-size=900,3300', '--virtual-time-budget=3000',
      `--screenshot=${join(OUT, `${theme}.png`)}`, `file://${join(OUT, `${theme}.html`)}`,
    ], { stdio: 'ignore' });
  }
  console.log(`Screenshots: ${join(OUT, 'dark.png')}, ${join(OUT, 'light.png')}`);
}
