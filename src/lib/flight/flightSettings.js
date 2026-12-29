// The glide's settings a card, a graph and the AI tool share. A leaf (imports nothing): the rules themselves are
// flightCore.js, which only loads when a scene glides.
export const FLIGHT_STYLE_NAMES = ['glider', 'hunter', 'acrobat'];
export const FLIGHT_DEFAULTS = Object.freeze({ style: 'glider', cruise: 26, turnRate: 1.2, help: true, tricks: true, lean: 0.42, widen: 10, calm: false });
/** What the card and the AI tool accept. cruise in m/s, turnRate in rad/s. The camera: lean = its share of the bird's
 * lean, widen = degrees added at top speed, calm = neither of them. */
export const FLIGHT_LIMITS = Object.freeze({ cruise: [8, 60], turnRate: [0.3, 3], lean: [0, 1], widen: [0, 30] });
/** @typedef {{style: any, cruise: any, turnRate: any, help: any, tricks: any, lean?: any, widen?: any, calm?: any, target?: string}} GlideRaw */
/** the glide fields of a Character Controller's data, as they stand (flightConfig puts them in range) @param {any} d @returns {GlideRaw} */
export const glideFields = (d) => ({ style: d.style, cruise: d.cruise, turnRate: d.turnRate, help: d.help, tricks: d.tricks, lean: d.lean, widen: d.widen, calm: d.calm });

/** the flight as a meter reads it; flightPlay.js (lazy) puts its own reader here @type {{now: () => any}} */
export const flightRead = { now: () => null };
