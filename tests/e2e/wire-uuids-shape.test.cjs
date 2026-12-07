// An `object` message's id list is one id string per glTF node (wireValidate isObjectUuidList), a message
// that replaces objects (`override`) passes the edit gate for every object it names, and no message can
// name the receiver's own objects group. H hosts, E sends hand-made messages down its own link, F joins late.
// Every negative row is fenced: a valid object sent after it on the same link has arrived before we look.
const h = require('./helpers.cjs');

const tri = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer).toString('base64');
const gltf = (n = 1, name = 'probe') => ({
	asset: { version: '2.0' },
	scene: 0,
	scenes: [{ nodes: Array.from({ length: n }, (_, i) => i) }],
	nodes: Array.from({ length: n }, (_, i) => ({ mesh: 0, name: name + i })),
	meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
	accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
	bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
	buffers: [{ byteLength: 36, uri: 'data:application/octet-stream;base64,' + tri }]
});

const sendRaw = (from, toId, msg) => answered(sendRawOf(from, toId, msg), 'send from ' + (from.label ?? 'a page'));
const sendRawOf = (from, toId, msg) =>
	from.page.evaluate(
		([id, m]) => {
			/** @type {any} */ let p;
			window.__tp.test.v1.peers.subscribe((v) => (p = v))();
			const conn = p?.connections?.[id];
			if (!conn?.open) throw new Error('no open connection to ' + id);
			conn.send(m);
		},
		[toId, msg]
	);


// No wait here is open-ended: a page that stops answering (a message that left its scene unusable) is a FAIL
// row and the end of the run, and the whole suite has a hard limit.
const stop = (label) => {
	h.check(false, label);
	console.log('1 FAILURES (stopped: a page no longer answers)');
	process.exit(1);
};
const answered = (promise, label, ms = 20000) => {
	let timer;
	return Promise.race([promise, new Promise((_, no) => (timer = setTimeout(() => no(new Error('no answer in ' + ms + ' ms')), ms)))])
		.catch((e) => (/no answer in/.test(String(e)) ? stop('the page answers: ' + label) : Promise.reject(e)))
		.finally(() => clearTimeout(timer));
};
setTimeout(() => stop('the suite ends within 6 minutes'), 360000).unref();

const state = (p) => answered(stateOf(p), 'state of ' + (p.label ?? 'a page'));
const stateOf = (p) =>
	p.page.evaluate(() => {
		const s = window.__tp.test.v1;
		let g, sel;
		s.objectsGroup.subscribe((x) => (g = x))();
		s.selectedObjects?.subscribe((x) => (sel = [...x]))();
		let top = g;
		while (top?.parent) top = top.parent;
		return {
			inScene: !!top?.isScene,
			group: { name: g.name, pos: g.position.toArray() },
			kids: g.children.map((o) => ({ t: typeof o.uuid, uuid: o.uuid, name: o.name, pos: o.position.toArray().map((n) => Math.round(n * 100) / 100) })),
			sel: sel ?? [],
			refused: s.wireErrors.wireErrors().filter((e) => e.type.startsWith('refused:')).map((e) => e.type + ' x' + e.count + ' ' + e.sample),
			invalid: s.wireErrors.wireErrors().filter((e) => e.type === 'invalid:object' || e.type === 'refused:object').reduce((a, e) => a + e.count, 0),
			rows: s.wireErrors.wireErrors().map((e) => e.type + ' x' + e.count).join(', ')
		};
	});

const uid = (n) => String(n).padStart(8, '0') + '-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let fences = 0;
/** a valid one-id object sent after `what` on the same link: once it is on `to`, everything before it was handled */
const fence = async (from, to) => {
	const name = 'fence' + ++fences;
	await sendRaw(from, to.id, { type: 'object', element: gltf(1, name), uuids: [uid(9000 + fences)] });
	await h.eventually(() => state(to), (st) => st.kids.some((k) => k.name === name + '0'), 'the fence object ' + fences + ' arrived on ' + to.label, 20000);
	return state(to);
};
const pose = { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] };

h.run(async () => {
	const browser = await h.launch();
	const H = await h.setupPage(browser, 'H');
	const E = await h.setupPageQuiet(browser, 'E', [H]);
	H.label = 'H';
	E.label = 'E';
	await h.connect(E, H);
	const [X, Y] = await H.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		for (let i = 0; i < 2; i++) s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 600));
		s.objectActions.deselectObject();
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		const two = g.children.slice(-2);
		two[0].name = 'boxX';
		two[1].name = 'boxY';
		return two.map((o) => o.uuid);
	});
	await h.eventually(() => state(E), (st) => st.kids.some((k) => k.uuid === X) && st.kids.some((k) => k.uuid === Y), 'E has both boxes');
	const byId = (st, u) => st.kids.find((k) => k.uuid === u);

	// 1. an id list that is not one id string per node adds nothing
	const cases = [
		['string', { uuids: 'abcd' }],
		['number', { uuids: 7 }],
		['true', { uuids: true }],
		['empty list', { uuids: [] }],
		['null item', { uuids: [null] }],
		['object item', { uuids: [{ a: 1 }] }],
		['hole', { uuids: [uid(1), , uid(2)], element: gltf(3, 'hole') }],
		['fewer ids than nodes', { uuids: [uid(3)], element: gltf(2, 'short') }],
		['one id twice', { uuids: [uid(4), uid(4)], element: gltf(2, 'dup') }],
		['list-like object, override', { uuids: { 0: Y, length: 1 }, override: true, element: gltf(1, 'viaListLike') }],
		['over the cap', { uuids: Array.from({ length: 65 }, (_, i) => uid(100 + i)) }],
		['inherited keys', { uuids: JSON.parse('{"__proto__":{"0":"zz"},"length":1}') }]
	];
	const before = await state(H);
	for (const [label, extra] of cases) {
		const tag = 'bad' + cases.findIndex((c) => c[0] === label) + '_';
		await sendRaw(E, H.id, { type: 'object', element: gltf(1, tag), ...pose, ...extra });
		const st = await fence(E, H);
		const stray = st.kids.filter((k) => k.t !== 'string' || /^(bad\d+_|hole|short|dup|viaListLike)/.test(k.name));
		h.check(stray.length === 0, 'object with ids "' + label + '": nothing added on the receiver' + (stray.length ? ' (got ' + JSON.stringify(stray).slice(0, 200) + ')' : ''));
	}
	let st = await state(H);
	h.check(st.kids.length === before.kids.length + cases.length, 'only the ' + cases.length + ' fence objects were added (' + before.kids.length + ' -> ' + st.kids.length + ')');
	h.check(byId(st, Y)?.name === 'boxY', 'the object the list-like message named is as it was');
	h.check(st.invalid >= cases.length, 'each refused message is a wire error row, from the wire check or the applier (' + st.invalid + ' >= ' + cases.length + ': ' + st.rows.slice(0, 200) + ')');

	// 2. well-formed messages still land
	await sendRaw(E, H.id, { type: 'object', element: gltf(1, 'one'), uuids: [uid(10)], ...pose });
	await sendRaw(E, H.id, { type: 'object', element: gltf(2, 'two'), uuids: [uid(11), uid(12)] });
	st = await fence(E, H);
	h.check(byId(st, uid(10))?.name === 'one0', 'a one-id object lands under its id');
	h.check(byId(st, uid(11))?.name === 'two0' && byId(st, uid(12))?.name === 'two1', 'a two-node object lands, each node under its id');

	// 3. the applier itself refuses (called directly, past the wire check), and does not throw
	const direct = await H.page.evaluate(async ([el2, G]) => {
		const s = window.__tp.test.v1;
		const out = [];
		for (const ids of ['abcd', 7, [null], [{ a: 1 }], ['dddddddd-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], [G]]) {
			try {
				await s.commandsHandler.createObject({ element: el2 }, ids, true, undefined, undefined, undefined, undefined, 'test');
				out.push('resolved');
			} catch (e) {
				out.push('threw ' + e);
			}
		}
		return out;
	}, [gltf(2, 'direct'), await H.page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.uuid))()))]);
	st = await state(H);
	h.check(direct.every((r) => r === 'resolved'), 'the applier resolves on every bad id list (' + direct.join(', ').slice(0, 200) + ')');
	h.check(!st.kids.some((k) => /^direct/.test(k.name) || k.t !== 'string'), 'and adds nothing');
	h.check(st.refused.some((r) => r.startsWith('refused:object')), 'and each refusal is a wire error row (' + st.refused.join(' | ').slice(0, 200) + ')');
	h.check(st.inScene, 'the objects group is still in the scene');

	// 4. a replacement of an object nobody holds applies (the heal path stays open)
	await sendRaw(E, H.id, { type: 'object', element: gltf(1, 'overFree'), uuids: [Y], override: true, ...pose });
	st = await fence(E, H);
	h.check(byId(st, Y)?.name === 'overFree0', 'an override of an object nobody holds replaces it');

	// 5. H HOLDS X: no replacing message from E changes it
	await H.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), X);
	await h.eventually(() => state(H), (s2) => s2.sel.includes(X), 'H holds X (selected)');
	await h.eventually(
		() => E.page.evaluate(() => { let l; window.__tp.test.v1.lockedObjects.subscribe((x) => (l = x))(); return l.map((r) => r[1]); }),
		(l) => l.includes(X),
		'E sees the lock on X'
	);
	const x0 = byId(await state(H), X);
	const held = [
		['object (glTF form)', { type: 'object', element: gltf(1, 'overHeld'), uuids: [X], override: true, pos: [3, 3, 3], rot: [0, 0, 0], scale: [1, 1, 1] }],
		['object (glTF form, X second of two)', { type: 'object', element: gltf(2, 'overHeldB'), uuids: [uid(20), X], override: true }],
		['object (JSON form)', { type: 'object', element: { metadata: { version: 4.6, type: 'Object', generator: 'Object3D.toJSON' }, object: { uuid: X, type: 'Group', name: 'overHeldJson', layers: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 5, 5, 1] } }, override: true }],
		['group', { type: 'group', uuid: X, name: 'overHeldGroup', pos: [4, 4, 4], rot: [0, 0, 0], scale: [1, 1, 1], override: true }],
		['objectfile (override)', { type: 'objectfile', uuid: X, name: 'overHeldFile', pos: [6, 6, 6], override: true }],
		['objectfile (replace)', { type: 'objectfile', uuid: X, name: 'overHeldFile2', replace: true, buffer: new Uint8Array(4) }]
	];
	for (const [label, msg] of held) {
		await sendRaw(E, H.id, msg);
		st = await fence(E, H);
		const x = byId(st, X);
		h.check(!!x && x.name === x0.name && JSON.stringify(x.pos) === JSON.stringify(x0.pos), 'held object, ' + label + ' with override from another peer: unchanged' + (x ? ' (' + x.name + ' ' + JSON.stringify(x.pos) + ')' : ' (gone)'));
	}
	st = await state(H);
	h.check(st.sel.includes(X), 'H still holds X');
	h.check(!byId(st, uid(20)), 'the two-node message that named X added neither node');
	// the holder's own replacement passes on the other side (what a refused edit gets back)
	await sendRaw(H, E.id, { type: 'object', element: gltf(1, 'fromHolder'), uuids: [X], override: true, ...pose });
	await h.eventually(() => state(E), (s2) => byId(s2, X)?.name === 'fromHolder0', "the holder's own override of X applies on E");

	// 6. the objects group is never the object a message names
	const G = await H.page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.uuid))()));
	const g0 = await state(H);
	const container = [
		['object override (glTF form)', { type: 'object', element: gltf(1, 'overGroup'), uuids: [G], override: true }],
		['object (JSON form)', { type: 'object', element: { metadata: { version: 4.6, type: 'Object', generator: 'Object3D.toJSON' }, object: { uuid: G, type: 'Group', name: 'overGroupJson', layers: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } }, override: true }],
		['group override', { type: 'group', uuid: G, name: 'renamed', pos: [7, 7, 7], rot: [0, 0, 0], scale: [1, 1, 1], override: true }],
		['group into itself', { type: 'group', uuid: G, group: G }],
		['objectfile replace', { type: 'objectfile', uuid: G, replace: true, buffer: new Uint8Array(4) }],
		['delete', { type: 'delete', uuid: G }],
		['move', { type: 'move', uuid: G, position: [8, 8, 8], pos: [8, 8, 8] }]
	];
	for (const [label, msg] of container) {
		await sendRaw(E, H.id, msg);
		st = await fence(E, H);
		h.check(
			st.inScene && st.group.name === g0.group.name && JSON.stringify(st.group.pos) === JSON.stringify(g0.group.pos) && st.kids.length > g0.kids.length,
			'objects group named by ' + label + ': still in the scene, as it was (' + JSON.stringify(st.group) + ' inScene ' + st.inScene + ')'
		);
	}
	st = await state(H);
	h.check(st.refused.filter((r) => /names the objects group/.test(r)).length >= 3, 'those refusals are wire error rows (' + st.refused.join(' | ').slice(0, 300) + ')');

	// 7. the receiver still works, and a late joiner gets only usable ids
	await H.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	const n0 = (await state(H)).kids.length;
	await H.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await h.eventually(() => state(H), (s2) => s2.kids.length === n0 + 1, 'H can still create an object');
	const F = await h.setupPageQuiet(browser, 'F', [H, E]);
	F.label = 'F';
	await h.connect(F, H);
	await h.eventually(() => state(F), (s2) => s2.kids.length >= n0 + 1, 'a late joiner receives the scene', 30000);
	const fs = await state(F);
	h.check(fs.kids.every((k) => k.t === 'string' && k.uuid.length >= 8), 'every object on the late joiner has a usable id');
	const errs = [...h.pageErrors(H), ...h.pageErrors(E)];
	h.check(errs.length === 0, 'no page errors on H or E' + (errs.length ? ' (' + JSON.stringify(errs.slice(0, 3)).slice(0, 300) + ')' : ''));
	await h.finish(browser);
});
