// Scene code that recurses where the sandbox engine's own check cannot see it leaves the engine in an unknown
// state. The app then loads a new engine: every other script, HUD element and behaviour goes on with the same
// room to recurse as before, and the code that did it stays stopped with a notice on its node. Asked in a real
// browser, whose stack is not node's. Code that takes more memory than its limit ends the same way.
// Unit twins: tests/unit/sandboxReplace.test.js, sandboxMemory.test.js.
const h = require('./helpers.cjs');

/** each breaks the engine another way; none may be seen by the scripts beside it */
const BREAKERS = {
	source: `return new Function('return ' + '('.repeat(100000) + '1' + ')'.repeat(100000))();`,
	json: `let a = []; for (let i = 0; i < 100000; i++) a = [a]; object.userData.len = JSON.stringify(a).length;`,
	result: `let a = 1; for (let i = 0; i < 100000; i++) a = [a]; return a;`,
	thrown: `let a = {}; for (let i = 0; i < 100000; i++) a = { a }; throw a;`,
	recursion: `const f = () => f(); return f();`,
	memory: `const a = []; for (;;) a.push(new Uint8Array(1e6)); // made here`,
	foreign: `const a = []; for (;;) a.push(new Uint8Array(1e6)); // made elsewhere`
};
/** the most the engine's memory may reach (MB): its first 16 and the limit of the code that ran */
const MOST = { memory: 16 + 256 + 1, foreign: 16 + 32 + 1 };
/** record every memory the page makes: the limit is measured from outside the engine */
const WATCH_MEMORY = () => {
	const w = /** @type {any} */ (window);
	w.__memories = [];
	w.WebAssembly.Memory = new Proxy(w.WebAssembly.Memory, {
		construct(target, args) {
			const memory = new target(...args);
			w.__memories.push(memory);
			return memory;
		}
	});
};
const READER = `object.userData.ticks = (object.userData.ticks || 0) + 1;
	let d = 0; const f = () => { d++; f(); }; try { f(); } catch (e) {}
	object.userData.depth = d;
	object.userData.honest = [[1, 2].map((x) => x * 2).join('+'), Math.max(1, 5), JSON.stringify({ a: [1] })].join(' ');`;
const HONEST = '2+4 5 {"a":[1]}';
const HUD = `container.textContent = 'hud ' + (runtime && runtime.value !== undefined ? runtime.value : '') + ' ' + el.tag;`;
const BEHAVIOUR = `export default behaviour({
	name: 'Counter',
	state: { n: 0, starts: 0 },
	on: { start() { this.state.starts++; } },
	add() { this.state.n++; return this.state.n; }
});`;

const PROBE = () => {
	const s = /** @type {any} */ (window).__tp?.test.v1;
	s.moduleSDK.initModules([{ id: 'replaceprobe', name: 'Replace probe', version: '1.0.0', sdk: 2, provides: {}, register(/** @type {any} */ api) { /** @type {any} */ (window).__rApi = api; } }]);
	return !!(/** @type {any} */ (window).__rApi?.kit);
};
const markHere = (page, codes) =>
	page.evaluate(async (list) => {
		let mh;
		for (let i = 0; i < 200 && !(mh = window.__tp?.test?.v1?.madeHere); i++) await new Promise((r) => setTimeout(r, 100));
		for (const c of list) if (!mh?.markMadeHere(c)) throw new Error('sandbox-replace: could not mark the fixture made here');
	}, codes);

h.run(async () => {
	const browser = await h.launch();
	const { page } = await h.setupPage(browser, 'A', { init: WATCH_MEMORY });
	await markHere(page, [READER, HUD, BEHAVIOUR, ...Object.entries(BREAKERS).flatMap(([name, code]) => (name === 'foreign' ? [] : [code]))]);

	const uuid = await page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		return new Promise((resolve) => window.__tp.test.v1.objectsGroup.subscribe((g) => resolve(g.children[g.children.length - 1].uuid))());
	});
	h.check(await page.evaluate(PROBE), 'probe module up');
	const setHud = (/** @type {string} */ tag) =>
		page.evaluate(
			({ code, tag }) =>
				window.__tp.test.v1.hudDocs.setHudDocFor('scene', {
					screens: [{ id: 'probe', name: 'Probe', elements: [{ id: 'seen', kind: 'custom', anchor: 'top-left', x: 20, y: 20, w: 600, h: 40, tag, code }] }],
					active: 'probe'
				}),
			{ code: HUD, tag }
		);
	const node = (/** @type {string} */ id, /** @type {string} */ code, /** @type {number} */ y) => ({ id, type: 'script', position: { x: 0, y }, data: { type: 'script', code } });
	await page.evaluate(
		({ reader, uuid }) => {
			window.__tp.test.v1.flowNodes.set([reader, { id: 'sel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: uuid } }]);
			window.__tp.test.v1.flowEdges.set([{ id: 'e-reader', source: 'reader', target: 'sel' }]);
		},
		{ reader: node('reader', READER, 0), uuid }
	);
	const [bid] = await page.evaluate((code) => /** @type {any} */ (window).__rApi.flow.addNodes({ nodes: [{ type: 'behaviour', x: 40, y: 500, data: { name: 'Counter', code } }] }), BEHAVIOUR);
	await setHud('one');

	const read = () =>
		page.evaluate(
			({ uuid, bid }) => {
				const t = window.__tp.test.v1;
				let g, errs;
				t.objectsGroup.subscribe((v) => (g = v))();
				t.scriptErrors?.subscribe((v) => (errs = v))();
				const u = g.getObjectByProperty('uuid', uuid)?.userData ?? {};
				const d = t.behaviours?.behavioursDebug?.();
				return {
					ticks: u.ticks ?? 0,
					depth: u.depth ?? 0,
					honest: u.honest ?? null,
					errors: errs ?? {},
					hud: document.querySelector('[data-hud-id="seen"] .hud-custom-slot')?.textContent?.trim() ?? null,
					behaviour: d?.status?.[bid]?.status ?? null,
					state: d?.live?.(bid)?.state ?? null
				};
			},
			{ uuid, bid }
		);
	const add = () => page.evaluate((i) => window.__tp.test.v1.behaviours.behavioursDebug().call(i, 'add'), bid);

	await h.eventually(read, (v) => v.ticks > 3 && v.hud?.endsWith('one') && v.behaviour === 'running' && v.state?.starts >= 1, 'a script, a HUD element and a behaviour run', 40000);
	const first = await read();
	await add();
	h.check(first.depth > 200 && first.honest === HONEST, `premise: the reader recurses ${first.depth} deep and computes (${first.honest})`);
	h.check((await read()).state?.n === 1, 'premise: the behaviour counts');

	let count = 1;
	for (const [name, code] of Object.entries(BREAKERS)) {
		// the memory in use now, and every one made from here on
		await page.evaluate(() => void window.__memories.splice(0, window.__memories.length - 1));
		await page.evaluate(
			({ n, edge }) => {
				window.__tp.test.v1.flowNodes.update((l) => [...l, n]);
				window.__tp.test.v1.flowEdges.update((l) => [...l, edge]);
			},
			{ n: node('bad-' + name, code, 100), edge: { id: 'e-' + name, source: 'bad-' + name, target: 'sel' } }
		);
		await h.eventually(read, (v) => !!v.errors['bad-' + name], `${name}: its node carries the notice`, 20000);
		if (MOST[name]) {
			const text = (await read()).errors['bad-' + name];
			h.check(String(text).includes('too much memory'), `${name}: the notice says why (${text})`);
			const sizes = await page.evaluate(() => window.__memories.map((m) => m.buffer.byteLength / 1048576));
			h.check(sizes.length > 0 && Math.max(...sizes) <= MOST[name], `${name}: the engine never held more than its limit (${sizes.map((n) => n.toFixed(0)).join(', ')} MB, at most ${MOST[name]})`);
		}
		const t0 = (await read()).ticks;
		await h.eventually(read, (v) => v.ticks > t0 + 5, `${name}: the script beside it keeps running`, 20000);
		const now = await read();
		h.check(now.depth >= first.depth * 0.9, `${name}: it has the same room to recurse as before (${now.depth} of ${first.depth})`);
		h.check(now.honest === HONEST, `${name}: it computes with whole built-ins (${now.honest})`);
		h.check(!now.errors.reader, `${name}: it carries no error (${now.errors.reader ?? 'none'})`);
		await setHud('after-' + name);
		await h.eventually(read, (v) => !!v.hud?.endsWith('after-' + name), `${name}: the HUD element draws its next line`, 20000);
		await h.eventually(read, (v) => v.behaviour === 'running', `${name}: the behaviour runs`, 20000);
		await add();
		count++;
		const b = await read();
		h.check(b.state?.n === count, `${name}: the behaviour kept its state and counts on (${b.state?.n} of ${count})`);
	}
	const end = await read();
	h.check(end.errors['bad-source']?.includes('paused: it used too much time'), `the code that did it stays stopped (${end.errors['bad-source']})`);

	await h.finish(browser);
});
