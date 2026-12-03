#!/usr/bin/env node
// One market tick. The workflow runs this for the opening bell, the closing bell and every new
// order issue, and it always does the whole job (stats, bells). So a run that GitHub cancels,
// delays or skips is simply caught up by the next one.
//
// Local knobs: STF_NOW (pretend time), STF_ROOT (output dir), STF_STATS_FILE (fixture instead
// of the API), STF_OFFLINE=1 (no network for avatars).

import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.js';
import { createState, advance, markProcessed, shareholders, STATE_VERSION, windowSum, fairValue, circuitBand } from './lib/engine.js';
import { fetchStats, derive } from './lib/stats.js';
import { cityRules, cityState, cityNews } from './lib/city/growth.js';
import { dayPhase, marketClock, isMarketOpen, nextOpenDate } from './lib/time.js';
import { LIGHTS } from './lib/render/lights.js';
import { fetchDataUri } from './lib/github.js';
import { renderAll, renderViews } from './lib/render/index.js';
import { euros, signed, arrow, pct } from './lib/money.js';

const root = resolve(process.env.STF_ROOT ?? fileURLToPath(new URL('..', import.meta.url)));
const at = (p) => join(root, p);
const readJson = (p) => (existsSync(at(p)) ? JSON.parse(readFileSync(at(p), 'utf8')) : null);
function write(p, content) {
  mkdirSync(dirname(at(p)), { recursive: true });
  writeFileSync(at(p), content);
}
const writeJson = (p, data) => write(p, `${JSON.stringify(data, null, 2)}\n`);

const cfg = loadConfig();
const now = process.env.STF_NOW ? new Date(process.env.STF_NOW) : new Date();
const token = process.env.GH_TOKEN || undefined;
const offline = Boolean(process.env.STF_OFFLINE);

// Commit City's extras load separately; one that fails keeps its last good value
const EXTRAS = ['lifetime', 'repoList', 'prs'];

async function loadStats() {
  if (process.env.STF_STATS_FILE) return JSON.parse(readFileSync(process.env.STF_STATS_FILE, 'utf8'));
  const previous = readJson('data/stats.json');
  try {
    const fresh = await fetchStats(cfg.login, token);
    fresh.posts = [];
    for (const key of EXTRAS) fresh[key] ??= previous?.[key];
    // Only bump fetchedAt when the numbers moved, so a quiet tick produces no commit.
    const { fetchedAt, ...unchanged } = previous ?? {};
    if (previous && JSON.stringify(unchanged) === JSON.stringify(fresh)) return previous;
    return { ...fresh, fetchedAt: now.toISOString() };
  } catch (err) {
    if (!previous) throw err;
    console.warn(`Stats fetch failed, keeping the previous snapshot: ${err.message}`);
    return previous;
  }
}

const sized = (url, size) => `${url}${url.includes('?') ? '&' : '?'}s=${size}`;

async function loadAvatars(state, stats) {
  const users = {};
  if (offline) return { owner: null, users };
  const top = shareholders(state).slice(0, 8).filter((h) => h.avatar);
  const [owner] = await Promise.all([
    stats.avatarUrl ? fetchDataUri(sized(stats.avatarUrl, 112)) : null,
    ...top.map(async (h) => {
      users[h.login] = await fetchDataUri(sized(h.avatar, 40));
    }),
  ]);
  return { owner, users };
}

function commitMessage(state, bell, news = []) {
  const change = pct(state.prevClose, state.price);
  const notes = [bell, ...news].filter(Boolean);
  return `${arrow(change)} €${cfg.symbol} ${euros(state.price)} (${signed(change)}%) · ${notes.join(', ') || 'tick'}\n`;
}

/** Build the view object that all render functions read from. */
function buildView(state, stats, cfg, city, now) {
  const derived = derive(stats);
  const open = isMarketOpen(now, cfg.market);
  const session = state.session;
  const ohlc = session?.status === 'open' ? session : null;
  const sessionDate = session?.status === 'closed' ? session.date : null;
  const change = state.price - state.prevClose;
  const changePct = pct(state.prevClose, state.price);
  const fv = fairValue(derived.last30, cfg);
  const band = circuitBand(state.prevClose, cfg);
  const nextOpen = open ? null : nextOpenDate(now, cfg.market);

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
    tape: state.tape ?? [],
    amo: state.amo ?? [],
    investors: (state.tape ?? []).filter((t, i, a) => a.findIndex((x) => x.login === t.login) === i).length,
    open,
    nextOpen,
    sessionDate,
    lifetime: city.peak ?? derived.total,
    phase: dayPhase(now, cfg.market),
  };
}

const stats = await loadStats();
let state = readJson('data/market.json');
if (state && state.version !== STATE_VERSION) throw new Error(`data/market.json is version ${state.version}, expected ${STATE_VERSION}`);
const listing = !state;
state ??= createState(cfg, stats, now);
const before = JSON.stringify(state);
const sessionBefore = `${state.session?.date}:${state.session?.status}`;

const outcomes = [];
outcomes.push(...advance(state, stats, cfg, now));

if (JSON.stringify(state) !== before) state.updatedAt = now.toISOString();
const sessionAfter = `${state.session?.date}:${state.session?.status}`;
const bell = listing
  ? 'listing day'
  : sessionAfter === sessionBefore ? null : state.session?.status === 'open' ? 'opening bell' : 'closing bell';

// Commit City is planned from the highest all-time total seen, so it never shrinks
const cityBefore = readJson('data/city.json');
const city = cityState(cityBefore, Math.max(stats.lifetime?.total ?? 0, derive(stats).total), dayPhase(now, cfg.market));
const news = cityNews(cityBefore, city, cityRules(cfg));

const view = buildView(state, stats, cfg, city, now);
const files = renderAll(view, await loadAvatars(state, stats));
// Every image lives at a content-hashed name, so clear out the previous versions first.
// Unchanged images get the same name back, so git sees no difference for them.
for (const dir of new Set(files.map((f) => dirname(f.path)))) {
  if (!existsSync(at(dir))) continue;
  for (const name of readdirSync(at(dir))) if (name.endsWith('.svg')) rmSync(join(at(dir), name));
}
for (const f of files) write(f.path, f.content);

// Commit City at each time of day. Each picture is a large SVG the repo keeps forever, so
// these are redrawn once a day (and whenever one is missing), not every tick.
const VIEWS = 'assets/views';
const today = marketClock(now, cfg.market).date;
const drawn = existsSync(at(VIEWS)) ? readdirSync(at(VIEWS)).filter((name) => name.endsWith('.svg')) : [];
let views = LIGHTS.map((phase) => {
  const name = drawn.find((file) => file.startsWith(`city-${phase}.`));
  return name && { phase, path: `${VIEWS}/city-${phase}.svg`, content: readFileSync(join(at(VIEWS), name), 'utf8') };
});
if (cityBefore?.views !== today || views.some((v) => !v)) {
  for (const name of drawn) rmSync(join(at(VIEWS), name));
  views = renderViews(view);
  for (const v of views) write(v.path, v.content);
  city.views = today;
} else {
  city.views = cityBefore.views;
}

writeJson('data/market.json', state);
writeJson('data/stats.json', stats);
writeJson('data/city.json', city);
write('.stf/commit-message.txt', commitMessage(state, bell, news));

const summary = outcomes.map((o) => `${o.status ?? o}`).join(', ') || 'no orders';
console.log(`${commitMessage(state, bell, news).trim()} | ${summary} | stats via ${stats.source}`);
