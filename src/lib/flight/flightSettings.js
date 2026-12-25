// The glide's settings a card, a graph and the AI tool share. A leaf (imports nothing): the rules themselves are
// flightCore.js, which only loads when a scene glides.
export const FLIGHT_STYLE_NAMES = ['glider', 'hunter', 'acrobat'];
export const FLIGHT_DEFAULTS = Object.freeze({ style: 'glider', cruise: 26, turnRate: 1.2, help: true, tricks: true });
/** What the card and the AI tool accept. cruise in m/s, turnRate in rad/s. */
export const FLIGHT_LIMITS = Object.freeze({ cruise: [8, 60], turnRate: [0.3, 3] });
/** @typedef {{style: any, cruise: any, turnRate: any, help: any, tricks: any, target?: string}} GlideRaw */
/** the glide fields of a Character Controller's data, as they stand (flightConfig puts them in range) @param {any} d @returns {GlideRaw} */
export const glideFields = (d) => ({ style: d.style, cruise: d.cruise, turnRate: d.turnRate, help: d.help, tricks: d.tricks });

/** the flight as a meter reads it; flightPlay.js (lazy) puts its own reader here @type {{now: () => any}} */
export const flightRead = { now: () => null };
