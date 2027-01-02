// @ts-nocheck: test fixtures read as plain data
// The Play rules, their random scenes and random visitors. A case is {seed, parts, acts}: `parts` are pieces of a graph,
// `acts` what people do while it plays; each has its own seed, so taking others out leaves the rest the same.
import { stage, play, leave, frames, saved, shown, node, pickOf, wire, until, state, seconds } from './play.js';
import { rng, read, differences, enter, forget } from './world.js';
import { during } from './edits.js';
import { mark } from './playReach.js';

const FACE = new Set((process.env.RULES_FACE ?? '').split(','));
/** open breaks the search steps around (playKnown.test.js) */
export const DODGE = new Set(['round', 'attach', 'jointNode', 'door', 'fresh'].filter((k) => !FACE.has(k)));

const TARGETS = ['ball', 'crate', 'wall', 'lamp', 'group', 'a', 'rig'];
export const kinds = (W, kit = true) => W.catalog.nodeCatalog.filter((g) => kit || !g.group.startsWith('Kit')).flatMap((g) => g.items.map((n) => n.type));

const specOf = (W, t) => W.catalog.findNodeSpec(t);
/** settings a person could have chosen for this node */
function settings(W, R, S, type) {
	const out = {};
	const names = { element: ['txt', 'bar', 'btn'], screen: ['main'], variable: ['score'], clip: ['', 'Walk', 'Idle'], camera: [S.lamp], level: ['1'], constraint: ['1'], flowUuid: [S.ball], expression: ['happy'], socket: ['head'], variant: ['red'], sequence: [S.seq ?? ''], look: ['noir'], text: ['Hello'], selected: [S.ball] };
	for (const p of specOf(W, type)?.params ?? []) {
		if (!R.bool(0.4)) continue;
		if (p.kind === 'range' || p.kind === 'number') out[p.key] = p.min !== undefined ? R.num(p.min, p.max ?? p.min + 10) : R.num(0, 5);
		else if (p.kind === 'toggle') out[p.key] = R.bool();
		else if (p.kind === 'select' && Array.isArray(p.options)) { const o = R.pick(p.options); out[p.key] = o && typeof o === 'object' ? o.value ?? o.id : o; }
		else if (p.kind === 'color') out[p.key] = '#' + R.int(0xffffff).toString(16).padStart(6, '0');
	}
	for (const k of Object.keys(specOf(W, type)?.defaults ?? {})) if (names[k]) out[k] = R.pick(names[k]);
	if (type === 'spawn' && out.maxAlive > 5) out.maxAlive = 5;
	return out;
}
const FEED = { event: ['onclick', 'keypress', 'ongrab'], number: ['time', 'slider', 'counter'], boolean: ['toggle', 'latch'], vector3: ['vector3'], object: ['objectselector'], color: ['colorpicker'], any: ['number'] };
/** one node of a kind, fed and pointed at something @param {{type: string, r: number, on?: string, own?: boolean}} part */
export function build(W, S, part) {
	const R = rng(part.r);
	const on = S[part.on ?? R.pick(TARGETS)] ?? S.ball;
	const graph = (part.own ?? R.bool(0.25)) ? on : 'scene';
	if (graph !== 'scene' && !W.store.graphExists(graph)) W.flows.createObjectGraph(graph, { record: false });
	const id = node(W, part.type, settings(W, R, S, part.type), graph);
	const out = W.sockets.outputType(part.type);
	for (const h of W.sockets.inputHandles(part.type)) {
		if (R.bool(0.25)) continue;
		const type = W.sockets.inputType(part.type, h);
		const feed = R.pick(FEED[type] ?? FEED.any);
		const f = node(W, feed, feed === 'objectselector' ? { selected: S[R.pick(TARGETS)] ?? S.ball } : feed === 'keypress' ? { code: 'KeyR' } : {}, graph);
		if (feed === 'onclick' || feed === 'ongrab') wire(W, graph, f, pickOf(W, S.ball, graph));
		if (feed === 'latch' || feed === 'counter') {
			const c = node(W, 'onclick', {}, graph);
			wire(W, graph, c, pickOf(W, S.ball, graph));
			wire(W, graph, c, f, null, W.sockets.inputHandles(feed)[0]);
		}
		wire(W, graph, f, id, null, h);
	}
	if (out === 'effect' || out === 'event') { if (graph === 'scene' || R.bool(0.3)) wire(W, graph, id, pickOf(W, on, graph)); }
	else {
		// a value moves something: straight onto an object, or through an effect that takes it
		const sink = node(W, R.pick(['setcolor', 'lightintensity', 'setvariable', 'hudtext', 'visibility']), { name: 'score', element: 'txt' }, graph);
		const h = W.sockets.inputHandles(W.store.graphOf(graph).nodes.find((n) => n.id === sink).type).find((k) => W.sockets.canConnect(out, W.sockets.inputType(W.store.graphOf(graph).nodes.find((n) => n.id === sink).type, k)));
		if (h) wire(W, graph, id, sink, null, h);
		wire(W, graph, sink, pickOf(W, on, graph));
		if (R.bool(0.3)) wire(W, graph, id, pickOf(W, on, graph));
	}
	return id;
}

const nodesOf = (W, type) => W.store.allNodes().filter((n) => n.type === type);
export const ACTS = {
	click: (W, R, S) => W.flow.fireObjectClick(S[R.pick(TARGETS)] ?? S.ball),
	clickBall: (W, R, S) => W.flow.fireObjectClick(S.ball),
	grab: (W, R, S) => W.flow.fireObjectGrab(S.ball),
	hover: (W, R, S) => W.flow.fireObjectHover(S[R.pick(TARGETS)] ?? S.ball, R.pick(['enter', 'leave'])),
	key: (W) => { for (const n of nodesOf(W, 'keypress')) W.flow.applyNodeTrigger(n.id, (Date.now() % 86400000) / 1000, true); },
	hit: (W, R, S) => W.flow.fireObjectImpact(S.crate, R.num(1, 9), S.wall),
	button: (W) => W.flow.fireHudButton('btn'),
	throw: (W, R, S) => { if (W.physics.holdBody(S.crate)) W.physics.releaseBody(S.crate, { x: R.num(-3, 3), y: R.num(0, 5), z: R.num(-3, 3) }); },
	push: (W, R, S) => W.physics.applyImpulse(S.crate, { x: R.num(-3, 3), y: R.num(0, 4), z: 0 }),
	round: (W, R) => W.game.setGameState(R.pick(['playing', 'paused', 'over', 'menu'])),
	hud: (W, R) => W.hud.setHudValue('bar', R.num(0, 9)),
	wait: (W, R) => frames(W, 5 + R.int(40), R.pick([8, 16, 33]))
};

let spoilt = 0;
/** what a break looks like: an edit nobody made. Only the test that each rule CAN fail uses it, no random case picks it */
const spoil = (W, S) => {
	const o = W.root().getObjectByProperty('uuid', S.wall);
	o.name = 'spoilt ' + ++spoilt;
	W.out.push({ type: 'move', uuid: S.wall, pos: [9, 9, 9], rot: [0, 0, 0], scale: [1, 1, 1] });
};
/** the saved scene with the open breaks taken out */
const tidy = (p, S) => {
	if (DODGE.has('round')) delete p.game;
	if (DODGE.has('attach')) for (const o of Object.values(p.objects)) delete o.object.userData?.attachTo;
	if (DODGE.has('jointNode')) delete p.joints;
	if (DODGE.has('door')) for (const g of Object.values(p.graphs ?? {})) for (const n of g.nodes) delete n.data?.state;
	// not breaks: when a thing was set, and the signposts a load puts in the scene graph
	for (const v of [p.physics, ...Object.values(p.hud ?? {})]) delete v?.changedAt;
	for (const g of Object.values(p.graphs ?? {})) g.nodes = g.nodes.filter((n) => !n.data?.main);
	return p;
};
/** the stage plus the parts of a case, at rest in the editor */
export async function set(W, c) {
	const S = await stage(W, c.seed, c);
	if (c.sim) W.sp.setScenePhysics({ play: { simOnPlay: true } });
	S.parts = c.parts.map((p) => build(W, S, p));
	await frames(W, 5);
	W.history.undoStack.set([]);
	return S;
}
export const doAct = (W, a, S) => (a.op === 'spoil' ? spoil(W, S) : ACTS[a.op](W, rng(a.r), S));
async function act(W, S, acts) {
	for (const a of acts) {
		enter(W);
		await doAct(W, a, S);
		await frames(W, 3);
	}
}
/** the screen with the open breaks taken out */
const look = (v, c) => {
	for (const o of Object.values(v.objects)) {
		if (DODGE.has('attach')) delete o.data?.attachTo;
	}
	if (DODGE.has('jointNode')) delete v.joints;
	return v;
};
const bad = (how, where) => (where.length ? { how, where } : null);

const types = (m) => (m.type === 'batch' ? ['batch', ...(m.items ?? []).flatMap(types)] : [m.type]);
/** everything A sent reaches B, in order */
export async function give(A, B, list = A.out.splice(0)) {
	for (const m of list) {
		B.receive(m);
		for (const t of types(m)) mark('wire', t);
		await frames(B, 1);
	}
	await frames(B, 2);
	enter(A);
}
/** B asks for all a newcomer asks for, A answers */
export async function joins(A, B) {
	const { STATE_PULLS } = await import('../../../src/lib/wire/registry.js');
	enter(A);
	A.answers.length = 0;
	const peers = read(A.app.peers);
	peers.connections = { other: A.conn };
	A.self.connections = peers.connections;
	for (const type of ['getobjects', 'getmodulestate', 'getkitentities', ...STATE_PULLS.filter((t) => !/roomanchor|tpchats|underlays/.test(t))]) {
		A.receive(type === 'getobjects' ? { type, count: 0, sender: 'other' } : { type, sender: 'other' });
		mark('wire', type);
		await frames(A, 4);
	}
	(await import('../../../src/lib/wire/handshake.js')).pushWorldState('other');
	await frames(A, 8);
	const list = A.answers.splice(0);
	peers.connections = {};
	await give(A, B, list);
	await give(A, B);
	return list.length;
}
async function copyTo(A, B) {
	await stage(B, 1, { rig: false });
	const text = JSON.stringify(A.fmt.buildSessionPayload('case', { thumbnail: false }));
	enter(B);
	await during(B, B.apply.applySession(JSON.parse(text), { backup: false, replicate: false, quiet: true }));
	await frames(B, 8);
	forget(B);
	B.out.length = 0;
	A.out.length = 0;
	const from = { file: saved(B), shown: shown(B) };
	enter(A);
	return from;
}

export const RULES = {
	/** 1: Play, then Stop, gives back the scene that was edited */
	async back(W, c) {
		const S = await set(W, c);
		const file = tidy(saved(W), S), seen = shown(W);
		await play(W);
		await frames(W, 10);
		await act(W, S, c.acts);
		await leave(W, c.end);
		return bad('file after Play', differences(file, tidy(saved(W), S))) ?? bad('screen after Play', differences(...[seen, shown(W)].map((v) => look(v, c))));
	},
	/** 2: a save while it plays holds the edited scene */
	async during(W, c) {
		const S = await set(W, c);
		const file = tidy(saved(W), S);
		await play(W);
		await frames(W, 10);
		for (const a of c.acts) {
			await act(W, S, [a]);
			const where = differences(file, tidy(saved(W), S));
			if (where.length) return { how: 'file during Play', where };
		}
		await leave(W, 'reset');
		return null;
	},
	/** 3: a second Play starts as a first one at that moment would */
	async again(W, c) {
		const second = async () => {
			await until(W, 20);
			await play(W);
			const seen = [];
			for (const op of ['wait', 'clickBall', 'key']) {
				await act(W, SNOW, [{ op, r: 1 }]);
				seen.push(state(W));
			}
			await leave(W, 'reset');
			return seen;
		};
		let SNOW = await set(W, c);
		await play(W);
		await act(W, SNOW, c.acts);
		await leave(W, 'reset');
		const now = await second();
		SNOW = await set(W, c);
		const first = await second();
		for (const [i, name] of ['the start', 'after a click', 'after a key'].entries()) {
			const where = differences(plain(first[i], c), plain(now[i], c));
			if (where.length) return { how: 'second Play, ' + name, where };
		}
		return null;
	},
	/** 4: the same clicks at the same times end the same at 30, 60 and 120 frames a second */
	async pace(W, c) {
		const ends = [];
		for (const ms of [16, 8, 32]) {
			const S = await set(W, c);
			await until(W, 1);
			await play(W);
			await until(W, 2);
			for (const [i, a] of c.acts.entries()) {
				if (a.op !== 'wait') (enter(W), await doAct(W, a, S));
				await paced(W, 2.64 + i * 0.64, ms);
			}
			await paced(W, 2 + c.acts.length * 0.64 + 1.92, ms);
			ends.push(settled(state(W)));
			// the next pace has the same ids and the same clock: a click at another time between them, or it would count as heard
			for (const n of W.store.allNodes()) if (/^(on|key)/.test(n.type)) W.flow.applyNodeTrigger(n.id, seconds() + 1, true);
			await frames(W, 2);
			await leave(W, 'reset');
		}
		for (const i of [1, 2]) {
			const where = differences(ends[0], ends[i]);
			if (where.length) return { how: 'pace ' + [16, 8, 32][i], where };
		}
		return null;
	},
	/** 2 and 5: a second person who edits while the first plays has the edited scene again when the run is over */
	async guest(W, c, B) {
		const S = await set(W, c);
		const from = await copyTo(W, B);
		await play(W);
		await frames(W, 6);
		await give(W, B);
		for (const a of c.acts) {
			await act(W, S, [a]);
			await give(W, B);
		}
		await leave(W, 'reset');
		await give(W, B);
		await frames(B, 12);
		const now = [tidy(saved(B), S), look(shown(B), c)];
		return bad('the other file after Play', differences(tidy(from.file, S), now[0])) ?? bad('the other screen after Play', differences(look(from.shown, c), now[1]));
	},
	/** 2: a person who joins in the middle of Play holds the edited scene once it is over */
	async join(W, c, B) {
		const S = await set(W, c);
		const from = await copyTo(W, B);
		await stage(B, 1, { rig: false });
		await during(B, B.apply.applySession(EMPTY(B), { backup: false, replicate: false, quiet: true }));
		// a page just opened has written nothing yet: every stamp of its own is 0
		for (const at of [B.sp.scenePhysicsState_ ?? B.sp.scenePhysicsState]) at?.update?.((v) => ({ ...v, changedAt: 0 }));
		W.out.length = 0;
		await play(W);
		await frames(W, 10);
		await act(W, S, c.acts.slice(0, 1));
		await joins(W, B);
		await leave(W, 'reset');
		await give(W, B);
		await frames(B, 12);
		// `from` went through a load, which turns these kinds into their library form; a join sends them as they are
		const plainKinds = (p) => { for (const g of Object.values(p.graphs ?? {})) g.nodes = g.nodes.filter((n) => !n.data?.convertedFrom && !/^(math|compare|gate|select|maprange|random)$/.test(n.type)); delete p.nodeLibrary; if (p.physics?.play?.simOnPlay) { for (const o of Object.values(p.objects)) delete o.object.matrix; for (const a of p.animated ?? []) (delete a.pos, delete a.rot, delete a.scale); } return p; };
		return bad('the joined file', differences(plainKinds(tidy(from.file, S)), plainKinds(tidy(saved(B), S)))) ?? bad('the joined screen', differences(look(from.shown, c), look(shown(B), c)));
	}
};
/** 2: a message of a player's page lands in a running Play: Stop still gives the edited scene back */
export async function live(W, type, body) {
	const S = await set(W, { seed: 9, sim: true, parts: [{ type: 'setvariable', r: 7 }, { type: 'onclick', r: 3 }] });
	const file = tidy(saved(W), S), seen = shown(W);
	await play(W);
	await frames(W, 6);
	W.receive({ type, ...body(S, W) });
	await frames(W, 12);
	await leave(W, 'reset');
	const b = bad('file after Play', differences(file, tidy(saved(W), S))) ?? bad('screen after Play', differences(seen, shown(W)));
	mark('wire', type);
	return b;
}
/** a scene with one of everything, and a person who joins: they hold the same */
export async function rich(W, B, edits) {
	await stage(B, 1, { rig: false });
	await during(B, B.apply.applySession(EMPTY(B), { backup: false, replicate: false, quiet: true }));
	B.sp.scenePhysicsState_.update((v) => ({ ...v, changedAt: 0 }));
	const S = await stage(W, 11);
	for (const e of edits) await e(S);
	await frames(W, 6);
	W.out.length = 0;
	const names = await joins(W, B);
	await frames(B, 20);
	const [a, b] = [saved(W), saved(B)].map((p) => JSON.parse(JSON.stringify(p, (k, v) => (k === 'changedAt' ? undefined : v))));
	return { names, where: differences(a, b), screen: differences(shown(W), shown(B)) };
}
const EMPTY = (B) => ({ ...JSON.parse(JSON.stringify(B.fmt.buildSessionPayload('empty', { thumbnail: false }))), objects: [], animated: [], graphs: {}, joints: [], count: 0 });
/** play on until `s`, a frame every `ms` */
async function paced(W, s, ms) {
	enter(W);
	await frames(W, Math.max(1, Math.round((s - seconds()) * 1000 / ms)), ms);
}
/** what must not depend on the frame: no places in mid-move, no clocks */
function settled(v) {
	for (const o of Object.values(v.scene.objects)) (delete o.pos, delete o.rot, delete o.scale, delete o.inside, delete o.look, delete o.light);
	for (const e of Object.values(v.page)) delete e.pulse;
	return v;
}
/** a state with the open breaks taken out */
function plain(v, c) {
	look(v.scene, c);
	for (const [id, o] of Object.entries(v.scene.objects)) if (o.data?.transient) delete v.scene.objects[id]; // copies a Spawn node throws: another place each time
	if (DODGE.has('fresh')) (delete v.nodes, delete v.game, delete v.page, delete v.hud); // what the last run left (RQ3-6, 21)
	return v;
}

/** what kind of break, with ids and numbers out */
export const signOf = (b) => b.how + ' | ' + b.where[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '#').replace(/: .*$/s, '').replace(/\/\d+(?=\/|$)/g, '/n').slice(0, 120);
export async function run(rule, W, c, B) {
	try {
		return await RULES[rule](W, c, B);
	} catch (error) {
		return { how: 'threw', where: [String(error?.stack ?? error).split('\n').slice(0, 4).join(' < ')] };
	}
}
/** the fewest parts and acts that still break it the same way */
export async function shrink(rule, W, c, b, B) {
	const sign = signOf(b);
	let best = c, last = b;
	for (const key of ['parts', 'acts'])
		for (let i = 0; i < best[key].length; ) {
			const less = { ...best, [key]: best[key].filter((_, k) => k !== i) };
			const got = await run(rule, W, less, B);
			if (got && signOf(got) === sign) (best = less), (last = got);
			else i++;
		}
	for (const flag of ['sim', 'rig']) if (best[flag] !== false) {
		const less = { ...best, [flag]: false };
		const got = await run(rule, W, less, B);
		if (got && signOf(got) === sign) (best = less), (last = got);
	}
	return { c: best, bad: last };
}
export function randomCase(W, seed, { length = 4, only } = {}) {
	const R = rng(seed * 7919);
	const all = only ?? kinds(W);
	return {
		seed, sim: R.bool(), end: R.pick(['undo', 'reset']),
		parts: Array.from({ length: 1 + R.int(length) }, () => ({ type: R.pick(all), r: R.int(1e9) })),
		acts: Array.from({ length: 1 + R.int(length) }, () => ({ op: R.pick(Object.keys(ACTS)), r: R.int(1e9) }))
	};
}
void read;
