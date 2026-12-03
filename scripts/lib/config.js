import { readFileSync } from 'node:fs';
import { toCents } from './money.js';

const DEFAULT_PATH = new URL('../../stf.config.json', import.meta.url);

export function loadConfig(path = DEFAULT_PATH) {
  return withDerived(JSON.parse(readFileSync(path, 'utf8')));
}

export function withDerived(cfg) {
  return {
    ...cfg,
    tickCents: toCents(cfg.tick),
    listingCents: toCents(cfg.listingPrice),
    startingCents: toCents(cfg.startingCash),
    dividendCents: toCents(cfg.dividendPerMergedPR),
    cooldownMs: cfg.cooldownMinutes * 60_000,
  };
}
