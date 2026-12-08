// play-replay: compare two state traces (pure, no browser). A trace is what driver.cjs writes:
// { meta, inputs, samples: [{ t, state, round, outcome, screen, vars, objects, probe, substeps }],
//   events: [{ t, ch, key, v }], end: { ...sample, triggers, deep } }.
// Positions, rotations and numbers are compared within a tolerance; state names, flags, screens and
// the ORDER and count of events per (channel, key) must be equal. The defaults are for the same build
// replaying itself (bit-near); the convert step passes looser ones (see README.md here).

/** @typedef {{ pos?: number, rot?: number, num?: number, time?: number, ignore?: (string | RegExp)[], maxDiffs?: number }} Tolerance */

const DEFAULTS = { pos: 1e-9, rot: 1e-9, num: 1e-9, time: 0, ignore: [], maxDiffs: 40 };

/** @param {(string | RegExp)[]} list @param {string} key */
function ignored(list, key) {
	return list.some((p) => (typeof p === 'string' ? p === key : p.test(key)));
}

/** deep compare of JSON values, numbers within `tol`; returns the first differing path or null
 * @param {any} a @param {any} b @param {number} tol @param {string} [at] @returns {string | null} */
function firstDiff(a, b, tol, at = '') {
	if (typeof a === 'number' && typeof b === 'number') {
		if (Number.isNaN(a) && Number.isNaN(b)) return null;
		return Math.abs(a - b) <= tol ? null : at || '.';
	}
	if (a === b) return null;
	if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return at || '.';
	if (Array.isArray(a) !== Array.isArray(b)) return at || '.';
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	for (const k of keys) {
		if (!(k in a) || !(k in b)) return `${at}.${k}`;
		const d = firstDiff(a[k], b[k], tol, `${at}.${k}`);
		if (d) return d;
	}
	return null;
}

/** one object row [x, y, z, qx, qy, qz, qw, visible] against another
 * @param {any[]} a @param {any[]} b @returns {{ pos: number, rot: number, vis: boolean }} */
function rowDelta(a, b) {
	const pos = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
	// q and -q are the same rotation: 1 - |dot| is 0 for equal rotations. NORMALIZED: the physics
	// engine's f32 quaternions are ~1e-7 off unit length, so a raw dot(q, q) is not 1 and two equal
	// traces read as "rotated apart" (the first proof run: 6 false reds, every position gap 0)
	const dot = a[3] * b[3] + a[4] * b[4] + a[5] * b[5] + a[6] * b[6];
	const len = Math.hypot(a[3], a[4], a[5], a[6]) * Math.hypot(b[3], b[4], b[5], b[6]);
	const identical = a[3] === b[3] && a[4] === b[4] && a[5] === b[5] && a[6] === b[6];
	return { pos, rot: identical || !len ? 0 : Math.abs(1 - Math.abs(dot) / len), vis: (a[7] ?? 1) !== (b[7] ?? 1) };
}

/**
 * @param {any} a the reference trace (the recording) @param {any} b the replay
 * @param {Tolerance} [tolerance]
 * @returns {{ equal: boolean, total: number, diffs: { where: string, t: number, key: string, detail: string }[], max: { pos: number, rot: number }, counts: { samples: number, objects: number, events: number } }}
 */
function compareTraces(a, b, tolerance = {}) {
	const tol = { ...DEFAULTS, ...tolerance };
	/** @type {{ where: string, t: number, key: string, detail: string }[]} */
	const diffs = [];
	let total = 0;
	const max = { pos: 0, rot: 0 };
	const add = (/** @type {string} */ where, /** @type {any} */ t, /** @type {string} */ key, /** @type {any} */ detail) => {
		total++;
		if (diffs.length < tol.maxDiffs) diffs.push({ where, t, key, detail });
	};
	let objectRows = 0;

	const sample = (/** @type {string} */ where, /** @type {any} */ x, /** @type {any} */ y) => {
		const t = x.t;
		if (x.t !== y.t) add(where, t, 't', `${x.t} vs ${y.t}`);
		for (const f of ['state', 'round', 'outcome', 'screen']) if ((x[f] ?? null) !== (y[f] ?? null)) add(where, t, f, `${x[f]} vs ${y[f]}`);
		const names = new Set([...Object.keys(x.vars ?? {}), ...Object.keys(y.vars ?? {})]);
		for (const n of names) {
			if (ignored(tol.ignore, 'var:' + n)) continue;
			const d = firstDiff(x.vars?.[n], y.vars?.[n], tol.num);
			if (d) add(where, t, 'var:' + n, `${JSON.stringify(x.vars?.[n])} vs ${JSON.stringify(y.vars?.[n])}`.slice(0, 160));
		}
		if (x.probe !== undefined || y.probe !== undefined) {
			const d = firstDiff(x.probe, y.probe, Math.max(tol.pos, tol.num), 'probe');
			if (d && !ignored(tol.ignore, 'probe')) add(where, t, d, `${JSON.stringify(x.probe)} vs ${JSON.stringify(y.probe)}`.slice(0, 160));
		}
		for (const set of ['objects', 'deep']) {
			if (!x[set] && !y[set]) continue;
			const keys = new Set([...Object.keys(x[set] ?? {}), ...Object.keys(y[set] ?? {})]);
			for (const k of keys) {
				if (ignored(tol.ignore, k)) continue;
				const p = x[set]?.[k];
				const q = y[set]?.[k];
				if (!p || !q) {
					add(where, t, k, p ? 'missing in the replay' : 'only in the replay');
					continue;
				}
				objectRows++;
				const d = rowDelta(p, q);
				if (d.pos > max.pos) max.pos = d.pos;
				if (d.rot > max.rot) max.rot = d.rot;
				if (d.pos > tol.pos) add(where, t, k, `moved ${d.pos.toExponential(2)} m apart`);
				else if (d.rot > tol.rot) add(where, t, k, `rotated apart (1-|dot| ${d.rot.toExponential(2)})`);
				else if (d.vis) add(where, t, k, `visible ${p[7]} vs ${q[7]}`);
			}
		}
		if (x.triggers || y.triggers) {
			const keys = new Set([...Object.keys(x.triggers ?? {}), ...Object.keys(y.triggers ?? {})]);
			for (const k of keys) {
				if (ignored(tol.ignore, 'trigger:' + k)) continue;
				if ((x.triggers?.[k] ?? null) !== (y.triggers?.[k] ?? null)) add(where, t, 'trigger:' + k, `count ${x.triggers?.[k]} vs ${y.triggers?.[k]}`);
			}
		}
	};

	const sa = a.samples ?? [];
	const sb = b.samples ?? [];
	if (sa.length !== sb.length) add('samples', 0, 'count', `${sa.length} vs ${sb.length}`);
	for (let i = 0; i < Math.min(sa.length, sb.length); i++) sample('sample', sa[i], sb[i]);
	if (a.end && b.end) sample('end', a.end, b.end);
	else if (a.end || b.end) add('end', 0, 'end', 'only one trace has an end state');

	// events: per (channel, key) stream, same order, same values, time within tol.time
	/** @param {any[]} list */
	const streams = (list) => {
		/** @type {Map<string, any[]>} */
		const m = new Map();
		for (const e of list ?? []) {
			const k = `${e.ch}:${e.key}`;
			if (ignored(tol.ignore, k)) continue;
			if (!m.has(k)) m.set(k, []);
			/** @type {any[]} */ (m.get(k)).push(e);
		}
		return m;
	};
	const ea = streams(a.events);
	const eb = streams(b.events);
	let eventRows = 0;
	for (const k of new Set([...ea.keys(), ...eb.keys()])) {
		const x = ea.get(k) ?? [];
		const y = eb.get(k) ?? [];
		if (x.length !== y.length) add('events', (x[0] ?? y[0]).t, k, `${x.length} events vs ${y.length}`);
		for (let i = 0; i < Math.min(x.length, y.length); i++) {
			eventRows++;
			if (firstDiff(x[i].v, y[i].v, tol.num)) {
				add('events', x[i].t, k, `#${i} value ${JSON.stringify(x[i].v)} vs ${JSON.stringify(y[i].v)}`.slice(0, 160));
				break; // one row per stream: everything after a first difference follows from it
			}
			if (Math.abs(x[i].t - y[i].t) > tol.time) {
				add('events', x[i].t, k, `#${i} at ${x[i].t} ms vs ${y[i].t} ms`);
				break;
			}
		}
	}
	return { equal: total === 0, total, diffs, max, counts: { samples: Math.min(sa.length, sb.length), objects: objectRows, events: eventRows } };
}

/** one line per difference, for a log @param {ReturnType<typeof compareTraces>} r */
function formatDiffs(r) {
	return r.diffs.map((d) => `  ${d.where} t=${d.t} ${d.key}: ${d.detail}`).join('\n') + (r.total > r.diffs.length ? `\n  ... ${r.total - r.diffs.length} more` : '');
}

module.exports = { compareTraces, formatDiffs, firstDiff, DEFAULTS };
