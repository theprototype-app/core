// NODE-13: THE VALUE RULES OF THE BUILT-IN NODES, one copy. A wire carries anything (an event's pulse is a
// number, a Compare a boolean, a Vector3 an array), and a built-in reads it through one of these two. The
// runtime (flowRuntime, and through its `rt` bag every definition's eval), the convert shapes
// (referenceShape) and the script coercion (scriptIO, booleans and events) import them from here. The
// reference bodies (reference.js) carry the same two rules as TEXT, because converted code is source a
// person reads and keeps: tests/unit/nodeCoerce.test.js runs that text against these over a value grid.
// A LEAF: imports nothing.

/** a wired value as a number: an array reads its first item, a boolean 1 / 0, anything not finite 0 @param {any} v @returns {number} */
export function num(v) {
	if (Array.isArray(v)) return Number(v[0]) || 0;
	if (typeof v === 'boolean') return v ? 1 : 0;
	const n = Number(v);
	return Number.isFinite(n) ? n : 0;
}

/** a wired value as a boolean: an array is true when it holds anything, a number when it is not 0 @param {any} v @returns {boolean} */
export function bool(v) {
	if (Array.isArray(v)) return v.length > 0;
	return typeof v === 'number' ? v !== 0 : !!v;
}
