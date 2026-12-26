// @ts-nocheck: test fixtures read as plain data
// RANDOM STEPS FROM THE REACH LIST: a few of the edits of drive.js in a row, on objects picked at random, through all the
// rules at once (undo and redo step by step, a listener, a late joiner, save + load, a thrown away copy), and two people
// at work on different objects. A break is cut down to the fewest edits.
import { rng, settle, picture, DODGE, differences, read, forget, enter, seedIds, reset } from './world.js';
import { EDITS, S, stage, open } from './drive.js';
import { signOf } from './check.js';

const depth = (W) => read(W.history.undoStack).length;
/** these answer to a key or a menu of the undo stack itself, or make the case unreadable for the rules */
const OUT = /^(key history|ai history|menu )/;
/** open breaks (known.test.js), met by this one edit alone: each goes with its name in DODGE */
const BROKEN = { rigFlags: /hide rig/, shapeType: /look (new slot|faces|slot|remove slot)/, speed: /clip speed/ };
/** who may stand in for whom: a step written for one is tried on the other */
const SWAP = [['box', 'door', 'peg', 'ball'], ['lamp', 'sun'], ['rig', 'person']];
export const NAMES = Object.keys(EDITS).filter((k) => !OUT.test(k) && !Object.entries(BROKEN).some(([n, re]) => DODGE.has(n) && re.test(k)));
/** @param {number} seed @param {number} length */
export function draw(seed, length) {
	const R = rng(seed * 7919);
	return Array.from({ length: 1 + R.int(length) }, () => ({ name: R.pick(NAMES), as: SWAP.map((l) => R.int(l.length)) }));
}
/** a person is never faster than the clock (RQ4-28: stamps of one millisecond) */
const nap = () => new Promise((r) => setTimeout(r, 12));
/** one edit on the objects this step picked; the names go back after it @returns {Promise<boolean>} */
async function act(W, s, had) {
	const was = { ...S };
	SWAP.forEach((l, i) => { const k = s.as[i]; if (k) (S[l[0]] = was[l[k]]), (S[l[k]] = was[l[0]]); });
	try {
		const todo = async (name) => {
			const e = typeof name === 'function' ? { do: name } : EDITS[name];
			for (const p of e.pre ?? []) { const key = typeof p === 'string' ? p + s.as : p; if (!had.has(key)) (had.add(key), await todo(p)); }
			enter(W);
			let r;
			try { r = await e.do(W); } catch (error) { if (!/undefined|null|no legs found/.test(String(error))) throw error; r = 'gone'; } // its object is not there any more, or cannot take it
			W.water.flushWaterEdits();
			await settle(W, 8);
			await nap();
			return r;
		};
		const n = depth(W);
		const r = await todo(s.name);
		return typeof r !== 'string' && depth(W) !== n;
	} finally {
		Object.assign(S, was);
	}
}
const touched = (list) => {
	const out = new Set();
	const look = (m) => { if (m.type === 'batch') return (m.items ?? []).forEach(look); JSON.stringify(m, (k, v) => (typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(v) && !/^(peerId|id|key)$/.test(k) && out.add(v), ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? 0 : v)); };
	list.forEach(look);
	return [...out];
};
const COUNT = {};
/** rows of two people: compared, or skipped as both held one object (or one of them did nothing) */
export const PAIRS = { compared: 0, skipped: 0 };
export const counts = () => COUNT;

/** every rule on one row of steps @returns {Promise<{how: string, where: string[]}[]>} the first break of each rule */
export async function mixed(W, B, seed, list, only, say) {
	const bad = [];
	const want = (rule) => !only || only === rule;
	const see = (rule, how, a, b) => { if (!want(rule)) return false; const where = differences(a, b); if (where.length) bad.push({ rule, how, where }); return where.length > 0; };
	await stage(W);
	seedIds(seed);
	await open(B, W);
	enter(W);
	W.out.length = 0;
	const at = { 0: picture(W) };
	const had = new Set();
	for (const s of list) {
		const did = await act(W, s, had);
		const c = (COUNT[s.name] ??= [0, 0]);
		(c[0]++, did && c[1]++);
		W.act.deselectObject();
		at[depth(W)] = picture(W);
		say?.(s.name + ' ' + did + ' depth ' + depth(W) + ' ' + read(W.history.undoStack).map((e) => e.kind ?? 'transform').join());
	}
	const top = depth(W), last = picture(W);
	for (const m of W.out.splice(0)) (B.receive(m), await settle(B, 2));
	await settle(B, 12);
	see('listen', 'listener', last, picture(B));
	enter(W);
	if (want('join')) {
		const all = await W.answer();
		await reset(B);
		for (const m of all) (B.receive(m), await settle(B, 2));
		const due = new Set(all.flatMap((m) => (m.type === 'loading' ? m.uuids : [])));
		for (let i = 0; i < 200 && [...due].some((u) => !B.root().getObjectByProperty('uuid', u)); i++) (await settle(B, 2), await new Promise((r) => setTimeout(r, 3)));
		await settle(B, 12);
		see('join', 'late joiner', last, picture(B));
		await open(B, W);
		enter(W);
		W.out.length = 0;
	}
	if (want('copy')) {
		const R = rng(seed);
		const o = R.pick(W.root().children.filter((x) => !W.anims.animatedImportUuids(x).length));
		const copy = o && W.act.duplicateObject(o.uuid);
		await settle(W);
		if (copy) W.act.deleteObjectsByUuid([copy.uuid]);
		W.act.deselectObject();
		await settle(W);
		see('copy', 'copy + delete', last, picture(W));
		while (depth(W) > top) (W.history.undo(), await settle(W));
	}
	if (want('undo')) {
		const kind = () => read(W.history.undoStack).at(-1)?.kind ?? 'transform';
		let off = false;
		for (let d = depth(W) - 1; d >= 0 && !off; d--) {
			const k = kind();
			W.history.undo();
			await settle(W, 8);
			await nap();
			W.act.deselectObject();
			if (depth(W) !== d) (bad.push({ rule: 'undo', how: 'undo ' + k, where: ['the step did not undo'] }), (off = true));
			else if (at[d]) off = see('undo', 'undo ' + k, at[d], picture(W));
		}
		for (let d = 1; d <= top && !off; d++) {
			const k = W.history.redoSteps().at(-1)?.kind ?? 'transform';
			W.history.redo();
			await settle(W, 8);
			await nap();
			W.act.deselectObject();
			if (depth(W) !== d) (bad.push({ rule: 'undo', how: 'redo ' + k, where: ['the step did not redo'] }), (off = true));
			else if (at[d]) off = see('undo', 'redo ' + k, at[d], picture(W));
		}
		if (!off && want('listen') && !bad.some((b) => b.rule === 'listen')) {
			for (const m of W.out.splice(0)) (B.receive(m), await settle(B, 2));
			await settle(B, 12);
			see('listen', 'listener after undo + redo', picture(W), picture(B));
			enter(W);
		}
	}
	if (want('save')) {
		const now = picture(W, { order: true });
		await W.apply.applySession(JSON.parse(JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }))), { backup: false, replicate: false, quiet: true });
		await settle(W, 10);
		see('save', 'save + load', now, picture(W, { order: true }));
	}
	return bad;
}

/** two people, half of the steps each, neither hears the other until the end */
export async function crossed(W, B, seed, list) {
	// each on their own half: the first takes the box, the rig and the lamp, the other their stand-ins
	const cutAt = Math.ceil(list.length / 2);
	list = list.map((s, i) => ({ ...s, as: i < cutAt ? [0, 0, 0] : [1, 1, 1] }));
	await stage(W);
	await open(B, W);
	const cut = Math.ceil(list.length / 2);
	for (const [w, part] of [[W, list.slice(0, cut)], [B, list.slice(cut)]]) {
		enter(w);
		w.out.length = 0;
		seedIds(seed * 2 + (w === B ? 1 : 0));
		const had = new Set();
		for (const s of part) { const did = await act(w, s, had); const c = (COUNT[s.name] ??= [0, 0]); (c[0]++, did && c[1]++); }
	}
	const a = W.out.splice(0), b = B.out.splice(0);
	const free = a.length && b.length && !touched(a).some((u) => touched(b).includes(u));
	PAIRS[free ? 'compared' : 'skipped']++;
	if (!free) return null; // the lock keeps two people off one object
	for (const [to, msgs] of [[W, b], [B, a]]) for (const m of msgs) (to.receive(m), await settle(to, 3));
	await settle(W, 12);
	await settle(B, 12);
	enter(W);
	const where = differences(picture(W), picture(B));
	return where.length ? [{ rule: 'cross', how: 'crossed', where }] : [];
}

/** `n` rows of steps from `from`; a break seen before (by its sign) is counted, a new one is cut down @returns {Promise<Map<string, any>>} */
export async function mix(W, B, { from = 1, n = 50, length = 6, two = false, say = () => {} } = {}) {
	const found = new Map();
	let ran = 0;
	const go = async (seed, list, only) => {
		try { return (two ? await crossed(W, B, seed, list) : await mixed(W, B, seed, list, only)) ?? []; } catch (e) { return [{ rule: only, how: 'threw', where: [String(e?.stack ?? e).split('\n').slice(0, 4).join(' < ')] }]; }
	};
	for (let seed = from; seed < from + n; seed++) {
		const list = draw(seed, length);
		const all = await go(seed, list);
		ran++;
		for (const bad of all) {
			const sign = signOf(bad);
			if (found.has(sign)) { found.get(sign).count++; continue; }
			let best = list, last = bad;
			for (let i = 0; i < best.length; ) {
				const less = best.filter((_, k) => k !== i);
				const got = less.length && (await go(seed, less, bad.rule)).find((x) => signOf(x) === sign);
				if (got) (best = less), (last = got);
				else i++;
			}
			const row = { count: 1, seed, list: best, bad: last };
			found.set(sign, row);
			say('NEW seed ' + seed + ' ' + sign + '\n   ' + best.map((s) => s.name + ' ' + s.as.join('')).join(' + ') + '\n   ' + last.where.slice(0, 4).map((x) => x.slice(0, 200)).join(' ;; '));
		}
	}
	say('RAN ' + ran + (two ? ' ' + JSON.stringify(PAIRS) : ''));
	for (const [sign, r] of [...found].sort((a, b) => b[1].count - a[1].count)) say('  ' + r.count + 'x ' + sign + ' <= ' + r.list.map((s) => s.name).join(' + '));
	return found;
}

/** a printed case again: 'name 100' rows @param {string[]} rows */
export const steps = (rows) => rows.map((r) => ({ name: r.slice(0, -4), as: [...r.slice(-3)].map(Number) }));
