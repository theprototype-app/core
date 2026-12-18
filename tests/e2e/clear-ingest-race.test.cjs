// Clear all cancels the object that is being read (card clear-all-stray-box).
//
// The ingest queue takes an object off BEFORE its glTF parse finishes, so dropping the
// queue on Clear all could not reach the one already being read: on a slow machine that
// object landed after the clear and stayed, on every peer whose drain was mid-parse.
//
// Rows (the network rewrite must keep them green):
//  1. A's own Clear all while A is reading an incoming glTF object: the object never lands.
//  2. B reads one while the room's clear arrives (the clearscene path, clearSceneLocal
//     shared): it never lands on B either.
//  3. Objects that arrive AFTER the clear still land (the cancel is not sticky).
//  4. A late joiner C gets no stray object.
const h = require('./helpers.cjs');

const has = (page, uuid) =>
	page.evaluate(
		(uuid) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => r(!!g?.getObjectByProperty('uuid', uuid)))()
			),
		uuid
	);

/** export one box as glTF and feed it to this page's ingest exactly as a peer's `object`
 * message does; then, IN THE SAME TASK (the parse has not finished), run `clear`. */
const feedThenClear = (page, name, clear) =>
	page.evaluate(
		async ({ name, clear }) => {
			const s = window.__tp.test.v1;
			const { GLTFExporter } = s.GLTFExporterModule;
			const mesh = new s.THREE.Mesh(new s.THREE.BoxGeometry(1, 1, 1), new s.THREE.MeshStandardMaterial());
			mesh.name = name;
			const element = await new GLTFExporter().parseAsync(mesh, { binary: false });
			const uuid = s.THREE.MathUtils.generateUUID();
			const landing = s.commandsHandler.createObject({ element }, [uuid], false, undefined, undefined, undefined, undefined, 'peer');
			if (clear === 'command') s.commandsHandler.sceneCommand('/clear all');
			else if (clear === 'shared') s.commandsHandler.clearSceneLocal({ shared: true });
			await landing;
			// a few frames for anything late to attach
			for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));
			return uuid;
		},
		{ name, clear }
	);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	// 1. A clears while A reads
	const strayA = await feedThenClear(A.page, 'stray-a', 'command');
	h.check(!(await has(A.page, strayA)), 'A: an object being read when A clears does not land');

	// 2. B reads while the room clears (peer clearscene path)
	const strayB = await feedThenClear(B.page, 'stray-b', 'shared');
	h.check(!(await has(B.page, strayB)), 'B: an object being read when the room clears does not land');

	// 3. after the clear, objects land again
	const after = await feedThenClear(A.page, 'after-clear', 'none');
	h.check(await has(A.page, after), 'an object that arrives after the clear lands');

	// 4. a late joiner gets no stray
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await h.eventually(() => has(C.page, after), (v) => v === true, 'C: has the object made after the clear', 30000);
	h.check(!(await has(C.page, strayA)) && !(await has(C.page, strayB)), 'C: no stray object from before the clear');

	await h.finish(browser);
});
