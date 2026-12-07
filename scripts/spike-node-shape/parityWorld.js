// NODE-14 spike: a deterministic recording world, so an old body and its upgraded module can be run
// against the SAME object / api and their logs compared (get-of-leaf, set, call), whatever they do.
export function rng(seed) {
	let t = seed >>> 0;
	return () => { t = (t + 0x6d2b79f5) >>> 0; let x = Math.imul(t ^ (t >>> 15), t | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h; };
const PATH = Symbol('path');
export function ser(v, depth = 0) {
	if (v === undefined) return 'undefined';
	if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
	if (typeof v === 'function' || (v && typeof v === 'object')) {
		const p = v[PATH]; if (p) return '<' + p + '>';
		if (typeof v === 'function') return '<fn>';
		if (depth > 6) return '<deep>';
		if (Array.isArray(v)) return '[' + v.map((x) => ser(x, depth + 1)).join(',') + ']';
		return '{' + Object.keys(v).map((k) => k + ':' + ser(v[k], depth + 1)).join(',') + '}';
	}
	return JSON.stringify(v);
}
export function recorder(root, log, overrides = {}) {
	const make = (path) => {
		const store = new Map();
		const target = function () {};
		return new Proxy(target, {
			get(_, k) {
				if (k === PATH) return path;
				if (k === Symbol.toPrimitive) return () => ((hash(path) % 2000) - 1000) / 100;
				if (typeof k === 'symbol') return undefined;
				if (k === 'toJSON' || k === 'then') return undefined;
				const full = path + '.' + k;
				if (full in overrides) return overrides[full];
				if (store.has(k)) return store.get(k);
				const child = make(full); store.set(k, child); return child;
			},
			set(_, k, v) { log.push('set ' + path + '.' + String(k) + ' = ' + ser(v)); store.set(k, v); return true; },
			has() { return true; },
			apply(_, __, args) { log.push('call ' + path + '(' + args.map((a) => ser(a)).join(',') + ')'); return make(path + '()'); }
		});
	};
	return make(root);
}
const POOL = { number: [0, 1, -2.5, 7, 0.5, 100, NaN, Infinity, '4', true, null, [2, 3], undefined], boolean: [true, false, 0, 1, 'x', '', null, [], undefined],
	vector3: [[1, 2, 3], [0, 0, 0], { x: 1, y: 2, z: 3 }, 5, undefined], color: ['#ff0000', '#00ff88', 7, undefined], object: ['obj-1', null, undefined],
	event: [true, false, 1, 0, undefined], any: [0, 'text', [1, 2], true, null, undefined, 3.5] };
export const TIMES = [0, 0.016, 0.5, 1.37, 10, 59.99, 3600.25];
/** raw wired values for the declared inputs, for case i */
export function rawInputs(inputs, r) {
	const out = {};
	for (const s of inputs) { const pool = POOL[s.type] ?? POOL.number; const v = pool[Math.floor(r() * pool.length)]; out[s.name] = v === undefined && 'value' in s ? s.value : v; }
	return out;
}
