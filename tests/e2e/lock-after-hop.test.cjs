// @ts-check
// A held object is still held for somebody who went to another scene and came back.
// A holds a box in Arena. B goes to Yard for longer than a deleted object's lock is kept (lockDeleted.js, 10 s), comes
// back, and sees the box held; then the same with a quick return, and a newcomer sees it held too.
// Run: npm run e2e -- lock-after-hop
const h = require('./helpers.cjs');

const v1 = (/** @type {any} */ p, /** @type {string} */ body, /** @type {any} */ arg = null) =>
	p.page.evaluate(([src, a]) => new Function('t', 'a', 'return (async () => {' + src + '})()')(window.__tp.test.v1, a), [body, arg]);
const sceneOf = (/** @type {any} */ p) => v1(p, 'let v; t.levels.currentLevel.subscribe((x) => (v = x))(); return v ? { name: v.name, hash: v.hash } : null;');
const has = (/** @type {any} */ p, /** @type {string} */ u) => v1(p, 'let g; t.objectsGroup.subscribe((x) => (g = x))(); return !!g?.getObjectByProperty("uuid", a);', u);
const held = (/** @type {any} */ p, /** @type {string} */ u) => v1(p, 'return t.lockHeld.heldByOther(a);', u);
/** go to a scene, answering the "replace this scene?" card whenever it comes @param {any} p @param {string} name */
const go = async (p, name) => {
	await v1(p, 'void t.levels.travelToScene(a);', name);
	await h.eventually(
		async () => {
			await v1(p, 'let d; t.confirmDialog.confirmDialog.subscribe((x) => (d = x))(); if (d) t.confirmDialog.resolveConfirm("open");');
			return sceneOf(p);
		},
		(s) => s?.name === name && !!s.hash,
		`${name} is open`,
		60000
	);
};
const make = (/** @type {any} */ p) =>
	v1(p, 'let g; t.objectsGroup.subscribe((x) => (g = x))(); t.commandsHandler.sceneCommand("/create box"); await new Promise((r) => setTimeout(r, 1100)); t.objectActions.deselectObject(); return g.children[g.children.length - 1].uuid;');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await make(A);
	await v1(A, 'await t.levels.saveSceneAsLevel("Yard");');
	const box = await make(A);
	await v1(A, 'await t.levels.saveSceneAsLevel("Arena");');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await h.eventually(() => has(B, box), (x) => x === true, 'premise: the box reached B');
	await v1(A, 't.objectActions.applySelectionSet([a]);', box);
	await h.eventually(() => held(B, box), (x) => x === true, 'premise: B sees that A holds the box');

	await go(B, 'Yard');
	h.check((await has(B, box)) === false, 'premise: the box is not in the scene B went to');
	await B.page.waitForTimeout(13000);
	await go(B, 'Arena');
	await h.eventually(() => has(B, box), (x) => x === true, 'B is back and has the box');
	await h.eventually(() => held(B, box), (x) => x === true, 'back after 13 s: B sees that A holds the box');
	await B.page.waitForTimeout(12000);
	h.check((await held(B, box)) === true, '... and still does 12 s later');

	await go(B, 'Yard');
	await go(B, 'Arena');
	await h.eventually(() => held(B, box), (x) => x === true, 'a quick return: B sees that A holds the box');
	await B.page.waitForTimeout(12000);
	h.check((await held(B, box)) === true, '... and still does 12 s later');

	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A); // the host lets people in; C is linked to B through the hosts list
	await h.eventually(() => has(C, box), (x) => x === true, 'a newcomer has the box');
	await h.eventually(() => held(C, box), (x) => x === true, '... and sees that A holds it');

	await v1(A, 't.objectActions.deselectObject();');
	for (const p of [B, C]) await h.eventually(() => held(p, box), (x) => x === false, `A lets go: ${p.name ?? 'a peer'} sees it free`);
	for (const p of [A, B, C]) h.check(h.pageErrors(p).length === 0, 'no page error');
	await h.finish(browser);
});
