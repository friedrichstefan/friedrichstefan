// Order parsing is kept as a stub. Buy/sell is disabled in stf.config.json (maxQty: 0).
export const isOrderTitle = (_title, _cfg) => false;
export const parseOrder = (_title, _issue, _cfg) => ({ error: 'Trading is disabled.' });
