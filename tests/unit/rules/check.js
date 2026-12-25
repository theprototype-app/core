// @ts-nocheck: test fixtures read as plain data
// The rules, and the search for the smallest case that breaks one.
import { rng, seedIds, reset, settle, picture, differences, placeRig, read, forget, enter, DODGE } from './world.js';
import { steps, step, OPS } from './ops.js';

/** the scene every case starts from: a box, a ball in a group, a lamp and a rigged model; nothing to undo */
export async function start(W, seed) {
	seedIds(seed);
	await reset(W);
	const R = rng(seed);
	for (const op of ['addMesh', 'addMesh', 'addLight']) await step(W, { op, r: R.int(1e9) });
	await placeRig(W, crypto.randomUUID(), 'Rig', [1, 0, 1]);
	await settle(W);
	W.act.deselectObject();
	forget(W);
	W.out.length = 0;
}
const depth = (W) => read(W.history.undoStack).length;

export const RULES = {
	/** undo gives back each state on the way down, redo each state on the way up */
	async undo(W, list) {
		if (DODGE.has('snap')) list = list.filter((s) => s.op !== 'attach');
		const at = { 0: picture(W) };
		for (const s of list) {
			await step(W, s);
			await settle(W);
			// a step that made several entries leaves no picture of the ones between
			at[depth(W)] = picture(W);
		}
		const top = depth(W);
		for (let d = top - 1; d >= 0; d--) {
			const kind = kindOf(read(W.history.undoStack).at(-1));
			W.history.undo();
			await settle(W);
			if (depth(W) !== d) return { how: 'undo ' + kind, where: ['the step did not undo'] };
			const where = at[d] ? differences(at[d], picture(W)) : [];
			if (where.length) return { how: 'undo ' + kind, where };
		}
		for (let d = 1; d <= top; d++) {
			const kind = kindOf(W.history.redoSteps().at(-1));
			W.history.redo();
			await settle(W);
			if (depth(W) !== d) return { how: 'redo ' + kind, where: ['the step did not redo'] };
			const where = at[d] ? differences(at[d], picture(W)) : [];
			if (where.length) return { how: 'redo ' + kind, where };
		}
		return null;
	},
	/** the same keys pressed fast: nobody waits for a model to be read again */
	async undoFast(W, list) {
		if (DODGE.has('fast')) list = list.filter((s) => !/^(bone|weights|addRig)/.test(s.op));
		if (DODGE.has('snap')) list = list.filter((s) => s.op !== 'attach');
		const first = picture(W);
		for (const s of list) (await step(W, s), await settle(W));
		const last = picture(W);
		const top = depth(W);
		for (let i = 0; i < top; i++) W.history.undo();
		await settle(W, 12);
		let where = differences(first, picture(W));
		if (where.length) return { how: 'undo x' + Math.min(top, 3), where };
		for (let i = 0; i < top; i++) W.history.redo();
		await settle(W, 12);
		where = differences(last, picture(W));
		return where.length ? { how: 'redo x' + Math.min(top, 3), where } : null;
	},
	/** nothing is drawn while the steps are made: a hidden tab, an AI faster than the screen */
	async unseen(W, list) {
		if (DODGE.has('fast')) list = list.filter((s) => !/^(bone|weights|addRig)/.test(s.op));
		if (DODGE.has('snap')) list = list.filter((s) => s.op !== 'attach');
		const first = picture(W);
		for (const s of list) (await step(W, s), await settle(W, 6, DODGE.has('stale') && s.op.startsWith('copy')));
		const last = picture(W);
		const top = depth(W);
		for (let i = 0; i < top; i++) (W.history.undo(), await settle(W, 6, false));
		await settle(W);
		let where = differences(first, picture(W));
		if (where.length) return { how: 'unseen undo', where };
		for (let i = 0; i < top; i++) (W.history.redo(), await settle(W, 6, false));
		await settle(W);
		where = differences(last, picture(W));
		return where.length ? { how: 'unseen redo', where } : null;
	},
	/** a saved scene opens as it was */
	async save(W, list) {
		for (const s of list) (await step(W, s), await settle(W));
		const before = picture(W, { order: true });
		const file = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
		const ok = await W.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true });
		await settle(W, 10);
		if (!ok) return { how: 'load', where: ['the load said no'] };
		const where = differences(before, picture(W, { order: true }));
		return where.length ? { how: 'save + load', where } : null;
	},
	/** a copy, changed and thrown away, leaves the first one as it was */
	async copy(W, list) {
		const cut = Math.ceil(list.length / 2);
		for (const s of list.slice(0, cut)) (await step(W, s), await settle(W));
		const R = rng(list.length ? list[0].r : 1);
		const o = R.pick(W.root().children.filter((x) => !DODGE.has('rigCopy') || !W.anims.animatedImportUuids(x).length));
		if (!o) return null;
		const before = picture(W, { order: true });
		const copy = W.act.duplicateObject(o.uuid);
		await settle(W);
		if (!copy) return { how: 'copy', where: ['no copy'] };
		const mine = W.root().children.filter((c) => c !== copy);
		// the steps after the copy see only the copy
		const root = W.root();
		for (const c of mine) root.remove(c);
		for (const s of list.slice(cut)) if (ONLY_INSIDE.has(s.op)) (await step(W, s), await settle(W));
		const made = [...root.children];
		for (const c of mine) root.add(c);
		W.act.deleteObjectsByUuid(made.map((c) => c.uuid));
		await settle(W);
		const now = picture(W, { order: true });
		// what belonged to the copy alone may stay behind in the stores: that is its own line
		const where = differences(before, now);
		return where.length ? { how: 'copy + delete', where } : null;
	},
	/** one person works, the other only listens: both end with the same scene */
	async follow(W, list, B) {
		await share(W, B);
		for (const s of list) {
			enter(W);
			if (s.op === 'undo') W.history.undo();
			else if (s.op === 'redo') W.history.redo();
			else await step(W, s);
			await settle(W);
			await deliver(W, B);
		}
		const where = differences(picture(W), picture(B));
		return where.length ? { how: 'listen', where } : null;
	},
	/** two people work at once on two different objects, and each hears the other late */
	async cross(W, list, B) {
		await share(W, B);
		const cut = Math.ceil(list.length / 2);
		for (const s of list.slice(0, cut)) (await step(W, s), await settle(W));
		for (const s of list.slice(cut)) (await step(B, s), await settle(B));
		const a = W.out.splice(0), b = B.out.splice(0);
		const both = touched(a).filter((u) => touched(b).includes(u));
		if (both.length) return null; // the lock gate keeps two people off one object
		for (const [to, list] of [[W, b], [B, a]])
			for (const m of list) {
				to.receive(m);
				if (DODGE.has('late') && /object/.test(m.type)) await settle(to);
			}
		await settle(W, 10);
		await settle(B, 10);
		const where = differences(picture(W), picture(B));
		return where.length ? { how: 'crossed', where } : null;
	}
};
const ONLY_INSIDE = new Set(Object.keys(OPS).filter((k) => !/^(add|remove|copy|group|ungroup|putOut|seq|joint|constrainKey)/.test(k)));
const kindOf = (e) => e?.kind ?? 'transform';
const touched = (list) => {
	const out = new Set();
	const look = (m) => {
		if (m.type === 'batch') return (m.items ?? []).forEach(look);
		for (const v of [m.uuid, m.sourceUuid, m.group, m.groupuuid, m.joint?.a, m.joint?.b, m.element?.object?.uuid]) if (typeof v === 'string') out.add(v);
	};
	list.forEach(look);
	return [...out];
};

/** B opens what A has */
async function share(A, B) {
	await reset(B);
	const file = JSON.stringify(A.fmt.buildSessionPayload('case', { thumbnail: false }));
	await B.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true });
	await settle(B, 10);
	A.out.length = 0;
	B.out.length = 0;
}
async function deliver(A, B) {
	for (const m of A.out.splice(0)) B.receive(m);
	await settle(B);
}

/** run one case; an error is a broken rule too */
export async function run(rule, W, seed, list, B) {
	try {
		await start(W, seed);
		return await RULES[rule](W, list, B);
	} catch (error) {
		return { how: 'threw', where: [String(error?.stack ?? error).split('\n').slice(0, 3).join(' < ')] };
	}
}

/** what kind of break it is: ids and numbers out, so one bug found twice is one line */
export const signOf = (bad) => bad.how + ' | ' + bad.where[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '#').replace(/:.*$/s, '').replace(/\/\d+(?=\/|$)/g, '/n').slice(0, 110);

/** the fewest steps that still break it the same way */
export async function shrink(rule, W, seed, list, bad, B) {
	let best = list, last = bad;
	const sign = signOf(bad);
	for (let size = Math.ceil(best.length / 2); size >= 1; size = Math.floor(size / 2)) {
		for (let i = 0; i + size <= best.length; ) {
			const less = [...best.slice(0, i), ...best.slice(i + size)];
			const got = await run(rule, W, seed, less, B);
			if (got && signOf(got) === sign) (best = less), (last = got);
			else i++;
		}
	}
	return { list: best, bad: last };
}

/** cases for one rule from `from`, `n` of them; every new kind of break is shrunk and kept */
export async function search(rule, W, { from = 1, n = 50, length = 6, B, only, onFound } = {}) {
	const found = new Map();
	for (let seed = from; seed < from + n; seed++) {
		const R = rng(seed * 7919);
		const ops = only ?? Object.keys(OPS);
		const list = steps(R, 1 + R.int(length), rule === 'follow' ? [...ops, 'undo', 'undo', 'undo', 'redo'] : ops);
		const bad = await run(rule, W, seed, list, B);
		if (!bad) continue;
		const small = await shrink(rule, W, seed, list, bad, B);
		const key = small.list.map((s) => s.op).join('+') + ' => ' + signOf(small.bad);
		const row = found.get(key);
		if (row) row.count++;
		else found.set(key, { key, count: 1, seed, list: small.list, bad: small.bad });
		if (!row) onFound?.(found.get(key));
	}
	return [...found.values()].sort((a, b) => b.count - a.count);
}
