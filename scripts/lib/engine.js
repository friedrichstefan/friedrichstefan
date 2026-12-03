import { marketClock, isMarketOpen, isTradingDay, addDays, nextOpenDate } from './time.js';
import { snap, euros, pct, signed, arrow } from './money.js';

export const STATE_VERSION = 1;
const MAX_TAPE = 40;
const MAX_NEWS = 12;
const MAX_PROCESSED = 2000;

export function windowSum(calendar, date, days = 30) {
  const from = addDays(date, -(days - 1));
  let sum = 0;
  for (const { d, c } of calendar) if (d >= from && d <= date) sum += c;
  return sum;
}

export function fairValue(contrib30, cfg) {
  const value = cfg.listingPrice * Math.sqrt((contrib30 + 10) / (cfg.baseline30 + 10));
  return snap(Math.round(value * 100), cfg.tickCents);
}

export function circuitBand(prevClose, cfg) {
  const t = cfg.tickCents;
  return {
    lower: Math.max(t, Math.ceil((prevClose * (1 - cfg.circuit)) / t - 1e-9) * t),
    upper: Math.floor((prevClose * (1 + cfg.circuit)) / t + 1e-9) * t,
  };
}

const clamp = (value, { lower, upper }) => Math.min(upper, Math.max(lower, value));

function closingPrice(price, fv, prevClose, cfg) {
  const target = snap(Math.round(price + cfg.pullToFairValue * (fv - price)), cfg.tickCents);
  return clamp(target, circuitBand(prevClose, cfg));
}

function addNews(state, now, text) {
  state.news.unshift({ t: now.toISOString(), text });
  state.news.length = Math.min(state.news.length, MAX_NEWS);
}

function once(session, flag) {
  if (session.flags.includes(flag)) return false;
  session.flags.push(flag);
  return true;
}

export const netWorth = (h, price) => h.cash + h.shares * price;

export function shareholders(state) {
  return Object.entries(state.holders)
    .filter(([, h]) => h.shares > 0)
    .sort(([, a], [, b]) => b.shares - a.shares || netWorth(b, state.price) - netWorth(a, state.price))
    .map(([login, h]) => ({ login, ...h }));
}

export function createState(cfg, stats, now) {
  const today = marketClock(now, cfg.market).date;
  const sessions = [];
  for (let d = addDays(today, -1), i = 0; sessions.length < cfg.backfillSessions && i < 400; d = addDays(d, -1), i++) {
    if (isTradingDay(d, cfg.market)) sessions.unshift(d);
  }
  let price = cfg.listingCents;
  const candles = sessions.map((d) => {
    const fv = fairValue(windowSum(stats.calendar, d), cfg);
    const o = price;
    const c = closingPrice(o, fv, o, cfg);
    price = c;
    return { d, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 0, fv, pre: true };
  });
  const state = {
    version: STATE_VERSION,
    listedOn: today,
    price,
    prevClose: price,
    ath: Math.max(price, ...candles.map((k) => k.h)),
    session: null,
    nextOpen: null,
    candles,
    holders: {},
    amo: [],
    tape: [],
    news: [],
    processed: [],
    dividends: { mergedPRs: stats.mergedPRs, source: stats.source, perShare: 0 },
    updatedAt: now.toISOString(),
  };
  addNews(state, now, `€${cfg.symbol} lists on ${cfg.exchangeName} at ${euros(price)}, priced off ${candles.length} backtested sessions`);
  return state;
}

export function advance(state, stats, cfg, now) {
  const outcomes = [];
  const { date } = marketClock(now, cfg.market);
  const open = isMarketOpen(now, cfg.market);
  if (state.session?.status === 'open' && (state.session.date !== date || !open)) {
    closeSession(state, stats, cfg, now);
  }
  if (open && state.session?.date !== date) outcomes.push(...openSession(state, cfg, now));
  state.nextOpen = open ? null : nextOpenDate(now, cfg.market);
  return outcomes;
}

function openSession(state, cfg, now) {
  const { date } = marketClock(now, cfg.market);
  state.prevClose = state.price;
  state.session = { date, status: 'open', o: state.price, h: state.price, l: state.price, v: 0, trades: 0, flags: [] };
  return [];
}

function closeSession(state, stats, cfg, now) {
  const s = state.session;
  const fv = fairValue(windowSum(stats.calendar, s.date), cfg);
  const close = closingPrice(state.price, fv, state.prevClose, cfg);
  const candle = { d: s.date, o: s.o, h: Math.max(s.h, close), l: Math.min(s.l, close), c: close, v: s.v, fv };
  state.candles.push(candle);
  if (state.candles.length > cfg.keepCandles) state.candles.splice(0, state.candles.length - cfg.keepCandles);
  Object.assign(s, { status: 'closed', h: candle.h, l: candle.l, c: close, fv });
  state.price = close;
  const change = pct(state.prevClose, close);
  addNews(state, now, `Closing bell: €${cfg.symbol} ${euros(close)} ${arrow(change)} ${signed(change)}%, fair value ${euros(fv)}`);
  if (close > state.ath) { state.ath = close; addNews(state, now, `€${cfg.symbol} closes at an all-time high`); }
}

export function markProcessed(state, issue) {
  state.processed.push(issue);
  if (state.processed.length > MAX_PROCESSED) state.processed.splice(0, state.processed.length - MAX_PROCESSED);
}
