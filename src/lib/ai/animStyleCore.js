// Roadmap 110 (lane 110-style-and-story) — THE ANIMATION STYLE SHEET, the pure half. The model brings the
// style; the app gives it a FORMAT: a small JSON object ("tp-anim-style", version 1) that says how every move
// between two keys is played (timing, wind-up / action / overshoot / settle, squash, arc), per object through
// `overrides`. SMALL, FORGIVING, CHECKED (scout 12.1): every field optional, `{}` plays the keys as written; a
// wrong type falls back to the default, a number out of range is clamped, an unknown field is ignored (and kept
// in the file); the answer says what was made of it (`applied`, `notes`). Refused only: not a JSON object, or
// larger than 16 KB.
//
// The expansion works on VECTOR keys ({t, v: number[], ease}) so the Animation panel's channels (grouped back
// into position / scale vectors by the caller) and a sequence's property tracks share one engine. A key it adds
// carries `made: 'style'`; the caller keeps the plain keys beside them, so taking the style off restores exactly
// what was keyed.

export const STYLE_FORMAT = 'tp-anim-style';
export const STYLE_MAX_BYTES = 16 * 1024;
export const STYLE_EASES = ['linear', 'smooth', 'ease-in', 'ease-out', 'ease-in-out', 'overshoot', 'anticipate', 'stepped', 'bounce'];
const MAX_OVERRIDES = 32;

const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000 + 0;
/** @param {any} v */
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** [min, max, default, whole?] of every number field */
const NUMS = /** @type {Record<string, [number, number, number | null, boolean?]>} */ ({
	'timing.scale': [0.1, 10, 1],
	'timing.holdFrames': [0, 12, 0, true],
	'timing.fps': [1, 120, null],
	'timing.stagger': [0, 5, 0],
	'timing.minMove': [0, 2, 0.1],
	'phases.anticipation.amount': [0, 1, 0],
	'phases.anticipation.share': [0, 0.4, 0.15],
	'phases.overshoot.amount': [0, 1, 0],
	'phases.overshoot.share': [0, 0.4, 0.15],
	'phases.settle.share': [0, 0.4, 0],
	'phases.settle.bounces': [0, 4, 0, true],
	'squash.amount': [0, 0.6, 0],
	'arc.lift': [0, 2, 0]
});
const EASE_FIELDS = /** @type {Record<string, string | null>} */ ({
	'phases.anticipation.ease': 'ease-out',
	'phases.action.ease': null, // the key's own ease (key_object: ease-in-out)
	'phases.overshoot.ease': 'ease-in-out',
	'phases.settle.ease': 'ease-out'
});
const ALONG = ['travel', 'up', 'x', 'y', 'z'];
const TOP = ['format', 'version', 'name', 'feel', 'timing', 'phases', 'squash', 'arc', 'overrides'];
const GROUPS = /** @type {Record<string, string[]>} */ ({
	timing: ['scale', 'holdFrames', 'fps', 'stagger', 'minMove'],
	phases: ['anticipation', 'action', 'overshoot', 'settle'],
	'phases.anticipation': ['amount', 'share', 'ease'],
	'phases.action': ['ease'],
	'phases.overshoot': ['amount', 'share', 'ease'],
	'phases.settle': ['share', 'bounces', 'ease'],
	squash: ['amount', 'along', 'keepVolume'],
	arc: ['lift']
});

/** @param {any} o @param {string} path */
function at(o, path) {
	let v = o;
	for (const p of path.split('.')) v = isObj(v) ? v[p] : undefined;
	return v;
}
/** @param {any} o @param {string} path @param {any} v */
function put(o, path, v) {
	const ps = path.split('.');
	let cur = o;
	for (const p of ps.slice(0, -1)) cur = cur[p] ??= {};
	cur[ps[ps.length - 1]] = v;
}

/**
 * One ease, checked: a name of the nine, or four numbers (x clamped 0..1, y -2..3).
 * @param {any} v @param {string} where @param {string[]} notes @returns {string | number[] | undefined}
 */
export function readEase(v, where, notes) {
	if (typeof v === 'string' && STYLE_EASES.includes(v)) return v;
	if (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
		const c = [Math.min(1, Math.max(0, v[0])), Math.min(3, Math.max(-2, v[1])), Math.min(1, Math.max(0, v[2])), Math.min(3, Math.max(-2, v[3]))].map(r3);
		if (c.some((n, i) => n !== r3(v[i]))) notes.push(where + ' [' + v.join(', ') + '] clamped to [' + c.join(', ') + '] (x 0..1, y -2..3)');
		return c;
	}
	notes.push(where + ' ' + JSON.stringify(v)?.slice(0, 40) + ' is not an ease (' + STYLE_EASES.join(', ') + ', or four numbers): used the default');
	return undefined;
}

/** the known fields of one block, checked into `out` @param {any} raw @param {any} out @param {string[]} notes @param {string} pre */
function readFields(raw, out, notes, pre) {
	for (const [path, [lo, hi, , whole]] of Object.entries(NUMS)) {
		const v = at(raw, path);
		if (v === undefined) continue;
		if (typeof v !== 'number' || !Number.isFinite(v)) {
			notes.push(pre + path + ' ' + JSON.stringify(v)?.slice(0, 40) + ' is not a number: used the default');
			continue;
		}
		let c = Math.min(hi, Math.max(lo, whole ? Math.round(v) : v));
		if (c !== v) notes.push(pre + path + ' ' + v + (v > hi ? ' is above ' + hi : v < lo ? ' is below ' + lo : ' is not a whole number') + ': used ' + c);
		put(out, path, c);
	}
	for (const path of Object.keys(EASE_FIELDS)) {
		const v = at(raw, path);
		if (v === undefined) continue;
		const e = readEase(v, pre + path, notes);
		if (e !== undefined) put(out, path, e);
	}
	const along = at(raw, 'squash.along');
	if (along !== undefined) {
		if (ALONG.includes(along)) put(out, 'squash.along', along);
		else notes.push(pre + 'squash.along ' + JSON.stringify(along)?.slice(0, 40) + ' is not one of ' + ALONG.join(', ') + ': used travel');
	}
	const kv = at(raw, 'squash.keepVolume');
	if (kv !== undefined) {
		if (typeof kv === 'boolean') put(out, 'squash.keepVolume', kv);
		else notes.push(pre + 'squash.keepVolume is not true or false: used true');
	}
	// unknown fields: ignored and kept, said once each
	for (const [g, known] of Object.entries(GROUPS)) {
		const block = at(raw, g);
		if (block === undefined) continue;
		if (!isObj(block)) {
			notes.push(pre + g + ' is not an object: ignored');
			continue;
		}
		for (const k of Object.keys(block)) if (!known.includes(k)) notes.push(pre + g + '.' + k + ': not a field, ignored');
	}
	const sh = ['anticipation', 'overshoot', 'settle'];
	const share = (/** @type {string} */ p) => {
		const s = at(out, 'phases.' + p + '.share');
		if (p === 'settle') return s ?? ((at(out, 'phases.settle.bounces') ?? 0) > 0 ? 0.2 : 0);
		return (at(out, 'phases.' + p + '.amount') ?? 0) > 0 ? (s ?? 0.15) : 0;
	};
	const total = sh.reduce((n, p) => n + share(p), 0);
	if (total > 0.8 + 1e-9) {
		const k = 0.8 / total;
		for (const p of sh) if (share(p) > 0) put(out, 'phases.' + p + '.share', r3(share(p) * k));
		notes.push(pre + 'the three shares add up to ' + r3(total) + ' (at most 0.8): all three scaled down');
	}
}

/**
 * Read a style sheet the forgiving way. Refuses (`error`) only what is not a JSON object or is larger than 16 KB.
 * @param {any} raw an object, or JSON text
 * @returns {{sheet: any, notes: string[], name: string} | {error: string}} `sheet` = only the fields that count,
 *   checked (with `overrides`); what the answer reports as `applied`
 */
export function readStyle(raw) {
	let v = raw;
	if (typeof v === 'string') {
		if (v.length > STYLE_MAX_BYTES) return { error: 'style: larger than 16 KB' };
		try {
			v = JSON.parse(v);
		} catch {
			return { error: 'style: not JSON (a style sheet is one JSON object, e.g. {"timing": {"scale": 0.8}})' };
		}
	}
	if (!isObj(v)) return { error: 'style: a JSON object (e.g. {"timing": {"scale": 0.8}, "phases": {"overshoot": {"amount": 0.1}}}), or the path of a .json in the Library' };
	if (JSON.stringify(v).length > STYLE_MAX_BYTES) return { error: 'style: larger than 16 KB' };
	/** @type {string[]} */
	const notes = [];
	/** @type {any} */
	const sheet = {};
	if (v.format !== undefined && v.format !== STYLE_FORMAT) notes.push('format "' + String(v.format).slice(0, 40) + '" is not ' + STYLE_FORMAT + ': read as a style sheet anyway');
	if (typeof v.version === 'number' && v.version > 1) notes.push('version ' + v.version + ': this app knows version 1; the fields it knows are read, the rest ignored');
	const name = typeof v.name === 'string' ? v.name.slice(0, 60) : '';
	if (typeof v.name === 'string' && v.name.length > 60) notes.push('name cut at 60 characters');
	if (name) sheet.name = name;
	for (const k of Object.keys(v)) if (!TOP.includes(k)) notes.push(k + ': not a field, ignored');
	readFields(v, sheet, notes, '');
	if (v.overrides !== undefined) {
		if (!Array.isArray(v.overrides)) notes.push('overrides is not a list: ignored');
		else {
			if (v.overrides.length > MAX_OVERRIDES) notes.push('overrides: ' + v.overrides.length + ' (at most ' + MAX_OVERRIDES + '): the first ' + MAX_OVERRIDES + ' used');
			const list = [];
			for (const [i, o] of v.overrides.slice(0, MAX_OVERRIDES).entries()) {
				const m = isObj(o) ? o.match : undefined;
				const match = isObj(m) ? Object.fromEntries(['name', 'tag', 'uuid'].filter((k) => typeof m[k] === 'string' && m[k]).map((k) => [k, String(m[k]).slice(0, 120)])) : {};
				if (!Object.keys(match).length) {
					notes.push('overrides[' + i + ']: no match {name (a glob), tag or uuid}: ignored');
					continue;
				}
				/** @type {any} */
				const ov = { match };
				readFields(o, ov, notes, 'overrides[' + i + '].');
				list.push(ov);
			}
			if (list.length) sheet.overrides = list;
		}
	}
	return { sheet, notes, name };
}

/** @param {string} glob @param {string} name */
function globMatch(glob, name) {
	const re = new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
	return re.test(name);
}

/**
 * The sheet one object wears: the first override that matches it, laid over the rest.
 * @param {any} sheet from readStyle @param {{name?: string, uuid?: string, tags?: string[]}} obj
 * @returns {{eff: any, override: number}} override = which one matched (-1 none)
 */
export function styleFor(sheet, obj) {
	const list = sheet.overrides ?? [];
	const n = list.findIndex((/** @type {any} */ o) => (o.match.uuid ? o.match.uuid === obj.uuid : true) && (o.match.name ? globMatch(o.match.name, obj.name ?? '') : true) && (o.match.tag ? (obj.tags ?? []).includes(o.match.tag) : true));
	const { overrides: _o, ...base } = sheet;
	if (n < 0) return { eff: base, override: -1 };
	const eff = structuredClone(base);
	const { match: _m, ...rest } = list[n];
	for (const path of [...Object.keys(NUMS), ...Object.keys(EASE_FIELDS), 'squash.along', 'squash.keepVolume']) {
		const v = at(rest, path);
		if (v !== undefined) put(eff, path, v);
	}
	return { eff, override: n };
}

/** the overrides that match none of these objects (each gets a note) @param {any} sheet @param {any[]} objs */
export function unmatchedOverrides(sheet, objs) {
	const hit = new Set(objs.map((o) => styleFor(sheet, o).override));
	return (sheet.overrides ?? []).map((/** @type {any} */ o, /** @type {number} */ i) => (hit.has(i) ? null : 'overrides[' + i + '] ' + JSON.stringify(o.match) + ' matches nothing here: kept')).filter(Boolean);
}

/** every value the expansion uses, defaults filled @param {any} eff */
export function styleValues(eff) {
	/** @param {string} p */
	const n = (p) => at(eff, p) ?? NUMS[p][2];
	const aA = n('phases.anticipation.amount');
	const oA = n('phases.overshoot.amount');
	const bounces = n('phases.settle.bounces');
	return {
		scale: n('timing.scale'),
		holdFrames: n('timing.holdFrames'),
		fps: at(eff, 'timing.fps') ?? null,
		stagger: n('timing.stagger'),
		minMove: n('timing.minMove'),
		aA,
		aS: aA > 0 ? n('phases.anticipation.share') : 0,
		aE: at(eff, 'phases.anticipation.ease') ?? EASE_FIELDS['phases.anticipation.ease'],
		actE: at(eff, 'phases.action.ease') ?? null,
		oA,
		oS: oA > 0 ? n('phases.overshoot.share') : 0,
		oE: at(eff, 'phases.overshoot.ease') ?? EASE_FIELDS['phases.overshoot.ease'],
		bounces,
		sS: bounces > 0 || oA > 0 ? (at(eff, 'phases.settle.share') ?? (bounces > 0 ? 0.2 : 0)) : 0,
		sE: at(eff, 'phases.settle.ease') ?? EASE_FIELDS['phases.settle.ease'],
		squash: n('squash.amount'),
		along: at(eff, 'squash.along') ?? 'travel',
		keepVolume: at(eff, 'squash.keepVolume') ?? true,
		lift: n('arc.lift')
	};
}

/** @typedef {{t: number, v: number[], ease?: string | number[], made?: string}} VKey */

const add = (/** @type {number[]} */ a, /** @type {number[]} */ b, k = 1) => a.map((x, i) => x + k * (b[i] ?? 0));
const sub = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.map((x, i) => x - (b[i] ?? 0));
const len = (/** @type {number[]} */ a) => Math.hypot(...a);

/**
 * One track's keys played in the style: times scaled and staggered, each move long enough split into its phases.
 * @param {VKey[]} keys sorted, plain @param {ReturnType<typeof styleValues>} s @param {{offset?: number, up?: number, position?: boolean}} [opt]
 * @returns {{keys: VKey[], moves: {t0: number, t1: number, dv: number[]}[]}}
 */
export function styleTrack(keys, s, opt = {}) {
	const off = opt.offset ?? 0;
	const up = opt.up ?? 1;
	const ks = keys.map((k) => ({ ...k, t: r3(k.t * s.scale + off) }));
	/** @type {VKey[]} */
	const out = [];
	/** @type {{t0: number, t1: number, dv: number[]}[]} */
	const moves = [];
	ks.forEach((k0, i) => {
		const k1 = ks[i + 1];
		const actE = s.actE ?? k0.ease;
		if (!k1) return void out.push(k0);
		const dt = k1.t - k0.t;
		const dv = sub(k1.v, k0.v);
		if (dt < s.minMove || len(dv) < 1e-6 || k0.ease === 'stepped') return void out.push(s.actE && k0.ease !== 'stepped' ? { ...k0, ease: s.actE } : k0);
		moves.push({ t0: k0.t, t1: k1.t, dv });
		const tA = k0.t + s.aS * dt;
		const tS = k1.t - s.sS * dt; // the settle starts here
		const tP = tS - s.oS * dt; // the overshoot's peak
		out.push({ ...k0, ease: s.aS > 0 ? s.aE : actE });
		const from = s.aS > 0 ? add(k0.v, dv, -s.aA) : k0.v;
		if (s.aS > 0) out.push({ t: r3(tA), v: from, ease: actE, made: 'style' });
		const peak = s.oA > 0 ? add(k1.v, dv, s.oA) : k1.v;
		const peakT = s.oA > 0 ? tP : s.sS > 0 ? tS : k1.t;
		if (opt.position && s.lift > 0) {
			// the arc: the middle of the action lifted along up by a part of the move's length
			const mid = add(from, sub(peak, from), 0.5);
			mid[up] += s.lift * len(dv);
			out.push({ t: r3((tA + peakT) / 2), v: mid, ease: actE, made: 'style' });
		}
		if (s.oA > 0) out.push({ t: r3(tP), v: peak, ease: s.oE, made: 'style' });
		if (s.sS > 0 && s.bounces > 0) {
			if (s.oA > 0 || s.sS > 0) out.push({ t: r3(tS), v: k1.v, ease: s.sE, made: 'style' });
			const amp = (s.oA > 0 ? s.oA * 0.5 : 0.1);
			for (let j = 1; j <= s.bounces; j++) {
				const tj = tS + ((j - 0.5) / s.bounces) * (k1.t - tS);
				out.push({ t: r3(tj), v: add(k1.v, dv, (j % 2 ? -1 : 1) * amp * Math.pow(0.5, j - 1)), ease: s.sE, made: 'style' });
			}
		} else if (s.oA > 0 && s.sS > 0) out.push({ t: r3(tS), v: k1.v, ease: s.sE, made: 'style' });
	});
	// two keys on one time (a phase squeezed to nothing): the later wins
	const seen = new Map();
	for (const k of out) seen.set(k.t, k);
	return { keys: [...seen.values()].sort((a, b) => a.t - b.t), moves };
}

/**
 * The squash keys of a position track's moves: a stretch along the travel as it leaves, a squash as it lands,
 * back to its own scale just after; the other two axes compensate when keepVolume.
 * @param {{t0: number, t1: number, dv: number[]}[]} moves @param {number[]} base the object's scale @param {ReturnType<typeof styleValues>} s
 * @returns {VKey[]} empty = no squash
 */
export function squashKeys(moves, base, s) {
	if (!(s.squash > 0) || !moves.length) return [];
	/** @type {VKey[]} */
	const out = [{ t: 0, v: [...base], ease: 'ease-out' }];
	const shape = (/** @type {number} */ axis, /** @type {number} */ f) => base.map((b, i) => r3(i === axis ? b * f : s.keepVolume ? b / Math.sqrt(f) : b));
	for (const m of moves) {
		const dt = m.t1 - m.t0;
		const axis = s.along === 'travel' ? m.dv.reduce((best, v, i) => (Math.abs(v) > Math.abs(m.dv[best]) ? i : best), 0) : s.along === 'up' || s.along === 'y' ? 1 : s.along === 'x' ? 0 : 2;
		const tOff = m.t0 + Math.max(s.aS, 0.1) * dt;
		out.push({ t: r3(m.t0), v: [...base], ease: 'ease-out', made: 'style' });
		out.push({ t: r3(tOff), v: shape(axis, 1 + s.squash / 2), ease: 'ease-in', made: 'style' });
		out.push({ t: r3(m.t1), v: shape(axis, 1 - s.squash), ease: 'ease-out', made: 'style' });
		out.push({ t: r3(m.t1 + Math.min(0.15, 0.25 * dt)), v: [...base], ease: 'ease-in-out', made: 'style' });
	}
	const seen = new Map();
	for (const k of out) seen.set(k.t, k);
	return [...seen.values()].sort((a, b) => a.t - b.t);
}

/**
 * The style sheet's templates: examples to copy from (the docs and the tools' describe output show these),
 * not a list to choose from.
 */
export const STYLE_TEMPLATES = {
	'snappy cartoon': { format: STYLE_FORMAT, version: 1, name: 'snappy cartoon', feel: 'quick starts, a little overshoot, squashes when it lands', timing: { scale: 0.8 }, phases: { anticipation: { amount: 0.2, share: 0.15 }, overshoot: { amount: 0.12 }, settle: { share: 0.2, bounces: 1 } }, squash: { amount: 0.25 }, arc: { lift: 0.1 } },
	'heavy and slow': { format: STYLE_FORMAT, version: 1, name: 'heavy and slow', timing: { scale: 1.4 }, phases: { action: { ease: 'ease-in-out' }, settle: { share: 0.3, bounces: 1, ease: 'ease-out' } }, squash: { amount: 0.05 } },
	'stop motion': { format: STYLE_FORMAT, version: 1, name: 'stop motion', timing: { fps: 12, holdFrames: 2 }, phases: { action: { ease: 'linear' } } }
};

/**
 * key_object's channels played in a sheet: pos.x/y/z (and scale.x/y/z) travel as ONE vector when their keys share
 * times (so the arc and the squash know the travel); every other channel alone. Keys carry `made: 'style'` when the
 * sheet added them.
 * @param {Map<string, {t: number, v: number, ease: any}[]>} per the plain keys per channel (sorted)
 * @param {any} sheet from readStyle @param {{name?: string, uuid?: string, tags?: string[], scale?: number[] | null, index?: number}} obj
 * @returns {{per: Map<string, {t: number, v: number, ease: any, made?: string}[]>, report: {moves: number, keysAdded: number, notes: string[], override: number}, holdFrames: number, fps: number | null}}
 */
export function styleChannels(per, sheet, obj) {
	const { eff, override } = styleFor(sheet, obj);
	const s = styleValues(eff);
	/** @type {string[]} */
	const notes = [];
	const out = new Map();
	let moves = 0;
	let added = 0;
	const offset = (obj.index ?? 0) * s.stagger;
	const done = new Set();
	/** @param {string} pre */
	const vector = (pre) => {
		const chs = ['x', 'y', 'z'].map((a) => pre + '.' + a);
		if (!chs.every((c) => per.has(c))) return null;
		const lists = chs.map((c) => /** @type {any[]} */ (per.get(c)));
		const same = lists.every((l) => l.length === lists[0].length && l.every((k, i) => Math.abs(k.t - lists[0][i].t) < 1e-4));
		return same ? { chs, lists } : null;
	};
	/** @param {string[]} chs @param {VKey[]} keys */
	const split = (chs, keys) => chs.forEach((c, i) => out.set(c, keys.map((k) => ({ t: k.t, v: k.v[i], ease: k.ease, ...(k.made ? { made: k.made } : {}) }))));
	let posMoves = /** @type {{t0: number, t1: number, dv: number[]}[]} */ ([]);
	for (const pre of ['pos', 'scale']) {
		const g = vector(pre);
		if (!g) {
			if (pre === 'pos' && ['x', 'y', 'z'].some((a) => per.has('pos.' + a)) && (s.lift > 0 || s.squash > 0)) notes.push('arc and squash need position keys on x, y and z at the same times: skipped');
			continue;
		}
		const keys = g.lists[0].map((k, i) => ({ t: k.t, v: g.lists.map((l) => l[i].v), ease: k.ease }));
		const r = styleTrack(keys, s, { offset, position: pre === 'pos' });
		if (pre === 'pos') posMoves = r.moves;
		moves += r.moves.length;
		added += r.keys.filter((k) => k.made).length * 3;
		split(g.chs, r.keys);
		g.chs.forEach((c) => done.add(c));
	}
	for (const [ch, list] of per) {
		if (done.has(ch)) continue;
		const r = styleTrack(list.map((k) => ({ t: k.t, v: [k.v], ease: k.ease })), s, { offset });
		moves += r.moves.length;
		added += r.keys.filter((k) => k.made).length;
		split([ch], r.keys);
	}
	if (s.squash > 0) {
		if (['x', 'y', 'z'].some((a) => per.has('scale.' + a))) notes.push('squash: this call keys scale itself, so no squash was added');
		else if (!obj.scale) notes.push('squash: this object has no scale to squash');
		else if (posMoves.length) {
			const sq = squashKeys(posMoves, obj.scale, s);
			added += sq.filter((k) => k.made).length * 3;
			split(['scale.x', 'scale.y', 'scale.z'], sq);
		}
	}
	if (s.stagger > 0 && obj.index === undefined) notes.push('timing.stagger delays each next object of a sequence: one object here, so none');
	return { per: out, report: { moves, keysAdded: added, notes, override }, holdFrames: s.holdFrames, fps: s.fps };
}

/**
 * STYLE FROM AN EXAMPLE (scout 11.3 step 2): a style sheet MEASURED from a keys clip the person made. From the biggest
 * move of the clip's position (else its busiest channel): a move against the travel first = anticipation, past the
 * target = overshoot, the decaying swings after it = settle; the eases are the keys' own; squash from the scale keys.
 * Every field says how sure it is and which keys it was read from; the model stays the judge and may correct it.
 * @param {{channel: string, keys: {t: number, v: number, ease: any}[]}[]} tracks the clip's own keys (no made keys)
 * @param {{scale?: number[] | null, step?: number, fps?: number}} [info]
 * @returns {{sheet: any, measured: {field: string, value: any, confidence: string, from: string}[], notes: string[]}}
 */
export function measureStyle(tracks, info = {}) {
	/** @type {any} */
	const sheet = { format: STYLE_FORMAT, version: 1, name: 'measured' };
	/** @type {{field: string, value: any, confidence: string, from: string}[]} */
	const measured = [];
	/** @type {string[]} */
	const notes = [];
	const note = (/** @type {string} */ field, /** @type {any} */ value, /** @type {string} */ confidence, /** @type {string} */ from) => {
		put(sheet, field, value);
		measured.push({ field, value, confidence, from });
	};
	const by = new Map(tracks.map((t) => [t.channel, t.keys]));
	const pos = ['pos.x', 'pos.y', 'pos.z'].map((c) => by.get(c));
	/** @type {VKey[] | null} */
	let keys = null;
	let what = '';
	if (pos.every((l) => l && l.length === pos[0]?.length && l.every((k, i) => Math.abs(k.t - (pos[0]?.[i].t ?? 0)) < 1e-4))) {
		keys = /** @type {any[]} */ (pos[0]).map((k, i) => ({ t: k.t, v: pos.map((l) => /** @type {any[]} */ (l)[i].v), ease: k.ease }));
		what = 'position';
	} else {
		const busiest = [...tracks].sort((a, b) => b.keys.length - a.keys.length)[0];
		if (busiest) {
			keys = busiest.keys.map((k) => ({ t: k.t, v: [k.v], ease: k.ease }));
			what = busiest.channel;
			if (pos.some(Boolean)) notes.push('the position channels are keyed at different times: measured ' + what + ' alone');
		}
	}
	if (!keys || keys.length < 2) return { sheet, measured, notes: [...notes, 'fewer than two keys: nothing to measure'] };
	const seg = keys.slice(1).map((k, i) => ({ i, t0: keys[i].t, t1: k.t, d: sub(k.v, keys[i].v), ease: keys[i].ease }));
	const m = seg.reduce((best, s) => (len(s.d) > len(best.d) ? s : best), seg[0]);
	if (len(m.d) < 1e-6) return { sheet, measured, notes: [...notes, 'the keys do not move: nothing to measure'] };
	const u = m.d.map((x) => x / len(m.d));
	const dot = (/** @type {number[]} */ a) => a.reduce((n, x, i) => n + x * u[i], 0);
	const at = (/** @type {number} */ t) => r3(t) + ' s';
	const pre = seg[m.i - 1];
	const anti = pre && dot(pre.d) < 0 ? pre : null;
	// the target: where it comes to rest after the swings past it
	let j = m.i + 1;
	const swings = [];
	while (seg[j] && (swings.length % 2 === 0 ? dot(seg[j].d) < 0 : dot(seg[j].d) > 0)) swings.push(seg[j++]);
	const start = anti ? keys[anti.i].v : keys[m.i].v;
	const restKey = keys[m.i + 1 + swings.length];
	const dv = sub(restKey.v, start);
	const travel = Math.max(1e-6, dot(dv));
	const t0 = anti ? anti.t0 : m.t0;
	const tEnd = restKey.t;
	const dt = Math.max(1e-6, tEnd - t0);
	notes.push('measured from the biggest move of ' + what + ' (' + at(t0) + ' to ' + at(tEnd) + ')' + (seg.length > 1 + swings.length + (anti ? 1 : 0) ? '; the clip has other moves too' : ''));
	if (anti) {
		note('phases.anticipation.amount', r3(-dot(anti.d) / travel), 'medium', what + ' keys ' + at(anti.t0) + '-' + at(anti.t1) + ' move against the travel');
		note('phases.anticipation.share', r3(Math.min(0.4, (anti.t1 - anti.t0) / dt)), 'medium', 'its part of the move\'s time');
		if (anti.ease !== undefined) note('phases.anticipation.ease', anti.ease, 'high', 'the ease of the key at ' + at(anti.t0));
	} else measured.push({ field: 'phases.anticipation', value: 'none', confidence: 'high', from: 'no key moves against the travel before ' + at(m.t0) });
	if (m.ease !== undefined) note('phases.action.ease', m.ease, 'high', 'the ease of the key at ' + at(m.t0));
	if (swings.length) {
		const over = dot(sub(keys[m.i + 1].v, restKey.v));
		note('phases.overshoot.amount', r3(Math.min(1, Math.abs(over) / travel)), 'medium', 'the key at ' + at(m.t1) + ' is past where it comes to rest (' + at(tEnd) + ')');
		const s0 = swings[0];
		note('phases.overshoot.share', r3(Math.min(0.4, (s0.t1 - s0.t0) / dt)), 'low', 'the swing back ' + at(s0.t0) + '-' + at(s0.t1));
		if (swings.length > 1) {
			note('phases.settle.bounces', Math.min(4, swings.length - 1), 'medium', swings.length - 1 + ' smaller swings after it');
			note('phases.settle.share', r3(Math.min(0.4, (tEnd - swings[1].t0) / dt)), 'low', at(swings[1].t0) + '-' + at(tEnd));
			if (swings[1].ease !== undefined) note('phases.settle.ease', swings[1].ease, 'high', 'the ease of the key at ' + at(swings[1].t0));
		}
	} else if (m.ease === 'bounce') note('phases.settle.bounces', 3, 'medium', 'the main move uses the bounce ease');
	else measured.push({ field: 'phases.overshoot', value: 'none', confidence: 'high', from: 'nothing passes the target after ' + at(m.t1) });
	if (what === 'position') {
		const upLift = Math.max(0, ...keys.filter((k) => k.t > t0 && k.t < tEnd).map((k) => k.v[1] - (start[1] + ((k.t - t0) / dt) * dv[1])));
		const horiz = Math.hypot(dv[0], dv[2]);
		if (horiz > 1e-3 && upLift > 1e-3) note('arc.lift', r3(Math.min(2, upLift / horiz)), 'low', 'the keys rise above the straight line between ' + at(t0) + ' and ' + at(tEnd));
	}
	const sc = ['scale.x', 'scale.y', 'scale.z'].map((c) => by.get(c));
	if (sc.some(Boolean) && info.scale) {
		let low = 1;
		let axis = -1;
		sc.forEach((l, i) => l?.forEach((k) => {
			const f = k.v / (/** @type {number[]} */ (info.scale)[i] || 1);
			if (f < low) [low, axis] = [f, i];
		}));
		if (axis >= 0 && low < 0.99) note('squash.amount', r3(Math.min(0.6, 1 - low)), 'medium', 'scale.' + 'xyz'[axis] + ' keys go down to ' + r3(low) + ' of its scale');
	}
	if (info.step && info.step > 0) note('timing.holdFrames', Math.min(12, Math.max(1, Math.round((info.fps ?? 24) / info.step))), 'high', 'the clip plays stepped, ' + info.step + ' poses a second');
	else if (keys.some((k) => k.ease === 'stepped')) note('timing.holdFrames', 2, 'low', 'its keys are stepped');
	notes.push('timing.scale is relative: it cannot be read from one clip (this move takes ' + r3(dt) + ' s). Correct anything before using the sheet.');
	return { sheet, measured, notes };
}
