// Market clock in CET (UTC+1, no DST adjustment — simple fixed offset).
// City lighting follows the sun over Stuttgart/Mannheim (~48°N).

const DAY_MS = 86_400_000;
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const WEEKDAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

export function marketClock(now, market) {
  const shifted = new Date(now.getTime() + market.utcOffsetMinutes * 60_000);
  return {
    date: shifted.toISOString().slice(0, 10),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

export function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function addDays(date, n) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const weekStart = (date) => addDays(date, -weekday(date));

export function isTradingDay(date, market) {
  const day = weekday(date);
  return day !== 0 && day !== 6 && !market.holidays.includes(date);
}

export function isMarketOpen(now, market) {
  const { date, minutes } = marketClock(now, market);
  return isTradingDay(date, market) && minutes >= toMinutes(market.open) && minutes < toMinutes(market.close);
}

export function nextOpenDate(now, market) {
  const { date, minutes } = marketClock(now, market);
  let next = minutes < toMinutes(market.open) ? date : addDays(date, 1);
  for (let i = 0; i < 30 && !isTradingDay(next, market); i++) next = addDays(next, 1);
  return next;
}

export const fmtDate = (date) => `${date.slice(8, 10)} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
export const fmtDay = (date) => `${WEEKDAYS[weekday(date)]} ${fmtDate(date)}`;
export const monthName = (date) => MONTHS[Number(date.slice(5, 7)) - 1];

export function fmtClock(iso, market) {
  const { minutes } = marketClock(new Date(iso), market);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function fmtStamp(iso, market) {
  const { date } = marketClock(new Date(iso), market);
  return `${fmtDate(date)} ${date.slice(0, 4)}, ${fmtClock(iso, market)} CET`;
}

// City light phases tuned for ~48°N (Mannheim): sunrise ~07:00, sunset ~16:30 in winter.
export const PHASES = [
  ['06:30', 'dawn'],
  ['08:00', 'day'],
  ['16:00', 'dusk'],
  ['17:30', 'night'],
];

export function dayPhase(now, market) {
  const { minutes } = marketClock(now, market);
  let phase = PHASES.at(-1)[1];
  for (const [from, name] of PHASES) if (minutes >= toMinutes(from)) phase = name;
  return phase;
}
