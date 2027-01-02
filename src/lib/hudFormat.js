// The HUD's `{v}` formatter (hudtext / hudbar / hudtimer). A LEAF, imports nothing.
//
// fix-agenttest item 9: the value used to go through flowRuntime's num() FIRST, so a STRING
// (a behaviour's line, a variable holding a name) reached the text as 0 — "behaviour line ->
// HUD Text" showed "0" every time. A non-numeric string now passes through as text, the rule
// gameFeelActions.fillValue already keeps; numbers, numeric strings, booleans and an unwired
// socket format exactly as before.

/** the number num() would make of it, or null for a string that is not a number @param {any} value */
function numberOf(value) {
	if (typeof value === 'string') {
		const t = value.trim();
		if (t === '') return 0;
		const n = Number(t);
		return Number.isFinite(n) ? n : null;
	}
	if (Array.isArray(value)) return Number(value[0]) || 0;
	if (typeof value === 'boolean') return value ? 1 : 0;
	const n = Number(value);
	return Number.isFinite(n) ? n : 0;
}

/** gaps-hud-play (G1): the Game Value node's format WORDS. Given to a HUD Text as its pattern they meant "show the
 * value" (a builder wrote format "text" and the HUD said "text"), so a bare word from this list is `{v}`. */
export const FORMAT_WORDS = ['number', 'text', 'time', 'fraction', 'percent', 'stars', 'value'];

/** seconds as m:ss.cc (hours join in front once there are any) @param {number} seconds */
export function hudClock(seconds) {
	const cs = Math.max(0, Math.round(seconds * 100));
	const m = Math.floor(cs / 6000);
	const rest = String(Math.floor((cs % 6000) / 100)).padStart(2, '0') + '.' + String(cs % 100).padStart(2, '0');
	return m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') + ':' + rest : m + ':' + rest;
}

/**
 * @param {any} format the pattern; `{v}` is replaced (`{t}` = the value as a clock, 1:05.32); a pattern without it is shown as-is (a bare FORMAT_WORDS word is `{v}`)
 * @param {any} value a number, or text to show verbatim
 * @param {any} decimals
 * @returns {string}
 */
export function hudFormat(format, value, decimals) {
	const n = numberOf(value);
	const text = n === null ? String(value) : n.toFixed(Math.max(0, Math.min(6, Math.round(Number(decimals) || 0))));
	const raw = String(format ?? '{v}');
	let pattern = FORMAT_WORDS.includes(raw.trim().toLowerCase()) ? '{v}' : raw;
	// gaps G2: `{t}` shows seconds as a clock (65.32 -> 1:05.32), for a stopwatch or a lap time
	if (pattern.includes('{t}')) pattern = pattern.split('{t}').join(n === null ? String(value) : hudClock(n));
	return pattern.includes('{v}') ? pattern.split('{v}').join(text) : pattern || text;
}
