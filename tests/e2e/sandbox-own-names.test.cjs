// Scene code names the host members it calls (an op, an api call, a context member, a kit piece and
// call). Each name is answered from the table the app built and from nothing else: a name every
// JavaScript object has (`constructor`, `toString`, ...) is refused like any unknown name, so no
// spelling walks from the sandbox to a function of the page. Asked here from INSIDE each code path
// (a Script node, a custom HUD element, a behaviour file), on a page WITHOUT a Content-Security-Policy
// (a dev server ships none), so the sandbox itself is what holds: the premise rows prove the page
// would run text as code if it were handed any. Also: one script cannot change a built-in for the
// next one (they share one sealed context), and a script has no name for the bridge or the app's entry
// points at all; an endless recursion is a catchable error. Unit twin: tests/unit/sandboxOwnNames.test.js.
const h = require('./helpers.cjs');

const INHERITED = ['constructor', '__proto__', 'prototype', 'toString', 'toLocaleString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__'];
// the guest's one door to the host, as any scene code can name it (the behaviour lint lets the bare name through:
// the lint is advice, the lookup is the guard)
const BRIDGE = '__bridge';
/** the names the app's own preludes use: scripts must not reach any of them */
const ENTRIES = ['__bridge', '__host', '__compile', '__forgetAll', '__setElapsed', '__runValue', '__runEffect', '__runPlayer', '__release', '__invoke', '__lockdownExtra', '__guestMath', '__rig'];
/** guest source: call `op` with each inherited name (plus `lead` arguments before it) and list what was NOT refused */
const sweep = (/** @type {string} */ op, /** @type {string} */ lead = '') => `${JSON.stringify(INHERITED)}.filter((n) => {
		try { ${BRIDGE}.call(${op ? JSON.stringify(op) + ', ' : ''}${lead}n, ['return typeof window'], null); return true; } catch (e) { return false; }
	})`;
// what the walk gets when it works: the page's Function, called with text
const WALK = `(() => {
		try {
			const out = ${BRIDGE}.call('kit', 'constructor', 'constructor', ['return typeof window + "/" + typeof localStorage'], null);
			const f = out && out.v;
			return typeof f === 'function' ? 'ran: ' + f() : 'no function: ' + typeof f;
		} catch (e) { return 'refused: ' + e.message; }
	})()`;

/** a probe module: an api handle on window (the way behaviours.test.cjs adds a behaviour node) */
const PROBE = () => {
	const s = /** @type {any} */ (window).__tp?.test.v1;
	s.moduleSDK.initModules([{ id: 'ownnames', name: 'Own names probe', version: '1.0.0', sdk: 2, provides: {}, register(/** @type {any} */ api) { /** @type {any} */ (window).__oApi = api; } }]);
	return !!(/** @type {any} */ (window).__oApi?.kit);
};

/** the suite writes its code straight into the stores: mark it typed on this device (as the editors do), since code
 * from elsewhere runs with the community verdicts (Play-only keys and HUD) and this suite asks what code made HERE can name */
const markHere = (page, codes) =>
	page.evaluate(async (list) => {
		let mh;
		for (let i = 0; i < 200 && !(mh = window.__tp?.test?.v1?.madeHere); i++) await new Promise((r) => setTimeout(r, 100));
		for (const c of list) if (!mh?.markMadeHere(c)) throw new Error('sandbox-own-names: could not mark the fixture made here');
	}, codes);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	// ---- premise: nothing but the sandbox stands between scene text and the page here ----------
	const premise = await page.evaluate(() => {
		const meta = document.querySelector('meta[http-equiv="content-security-policy" i]');
		let ran = '';
		try {
			ran = String(new Function('return typeof window + "/" + typeof localStorage')());
		} catch (e) {
			ran = 'blocked: ' + String(/** @type {any} */ (e)?.message ?? e);
		}
		return { meta: !!meta, ran };
	});
	if (premise.meta || premise.ran !== 'object/object') {
		// a built app (or a server that sends the policy) holds this a second way; the suite is about the first
		await browser.close();
		h.fixtureMissing('a page without a Content-Security-Policy (' + JSON.stringify(premise) + '): run it on a dev server');
	}
	h.check(!premise.meta && premise.ran === 'object/object', `premise: no policy on this page, and the page runs text as code (${premise.ran})`);

	// ---- 1. a Script node: every op and the api ----------------------------------------------
	const uuid = await page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		return new Promise((resolve) => window.__tp.test.v1.objectsGroup.subscribe((g) => resolve(g.children[g.children.length - 1].uuid))());
	});
	const scriptCode = `
		// a script has no name for the bridge or any entry point of the app (the host's table holds them)
		object.userData.reach = ${JSON.stringify(ENTRIES)}.filter((n) => typeof globalThis[n] !== 'undefined' || (() => { try { (0, eval)(n); return true; } catch (e) { return false; } })()).join(',') || 'none';
		object.userData.real = typeof api.keys();
		// one script cannot change a built-in for the next (each attempt on its own: strict code throws)
		const attempts = [
			function () { 'use strict'; Array.prototype.map = function () { return ['patched']; }; },
			function () { 'use strict'; Math.max = () => -1; },
			function () { 'use strict'; Object.defineProperty(globalThis, 'Math', { value: { max: () => -2 } }); },
			function () { 'use strict'; Object.defineProperty(globalThis, 'NaN', { value: 1 }); },
			function () { 'use strict'; THREE.Vector3.prototype.add = function () { return this; }; },
			function () { 'use strict'; globalThis.plantedName = 1; }
		];
		object.userData.changed = attempts.filter((f) => { try { f(); return true; } catch (e) { return false; } }).length;
		object.position.y = 2;`;
	// a script that recurses without end: the engine's own catchable error, both caught and uncaught
	const deepCode = `try { (function f() { f(); })(); object.userData.deep = 'no error'; } catch (e) { object.userData.deep = 'caught ' + e.name; }
		object.userData.deepRuns = (object.userData.deepRuns || 0) + 1;`;
	// and one that does not catch it (its run reports the error, its writes are dropped)
	const deeperCode = `(function g() { g(); })(); object.userData.deeper = 'no error';`;
	const readerCode = `object.userData.ticks = (object.userData.ticks || 0) + 1; object.userData.honest = [[1, 2].map((x) => x * 2).join('+'), Math.max(1, 5), String(NaN), new THREE.Vector3(1, 2, 3).add(new THREE.Vector3(1, 1, 1)).x].join(' ');`;
	await markHere(page, [scriptCode, readerCode, deepCode, deeperCode]);
	await page.evaluate(
		({ uuid, scriptCode, readerCode, deepCode, deeperCode }) => {
			window.__tp.test.v1.flowNodes.set([
				{ id: 'probe', type: 'script', position: { x: 0, y: 0 }, data: { type: 'script', code: scriptCode, inputs: [{ name: 'h', type: 'number' }] } }, // a declared input: the script kind that gets the api
				{ id: 'deep', type: 'script', position: { x: 0, y: 100 }, data: { type: 'script', code: deepCode } },
				{ id: 'deeper', type: 'script', position: { x: 0, y: 150 }, data: { type: 'script', code: deeperCode } },
				{ id: 'reader', type: 'script', position: { x: 0, y: 200 }, data: { type: 'script', code: readerCode } },
				{ id: 'sel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: uuid } }
			]);
			window.__tp.test.v1.flowEdges.set([
				{ id: 'e1', source: 'probe', target: 'sel' },
				{ id: 'e2', source: 'reader', target: 'sel' },
				{ id: 'e3', source: 'deep', target: 'sel' },
				{ id: 'e4', source: 'deeper', target: 'sel' }
			]);
		},
		{ uuid, scriptCode, readerCode, deepCode, deeperCode }
	);
	const readObject = () =>
		page.evaluate((uuid) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			const o = g.getObjectByProperty('uuid', uuid);
			const u = o?.userData ?? {};
			let errs; window.__tp.test.v1.scriptErrors?.subscribe((v) => (errs = v))();
			return { errors: errs ? JSON.stringify(errs).slice(0, 300) : 'n/a', changed: u.changed ?? null, reach: u.reach ?? null, real: u.real ?? null, honest: u.honest ?? null, deep: u.deep ?? null, deeper: u.deeper ?? null, deepRuns: u.deepRuns ?? 0, ticks: u.ticks ?? 0, y: o?.position.y };
		}, uuid);
	// the first script on a page also loads the sandbox engine
	await h.eventually(readObject, (v) => v.y === 2 && v.honest !== null, 'the two scripts ran (the probe moved its object, the reader wrote its line)', 40000);
	const s = await readObject();
	h.check(s.real === 'object', `positive control: a real api call still answers (api.keys() is an ${s.real})`);
	h.check(s.reach === 'none', `a script: the bridge and the app's entry points have no name in scene code (${s.reach})`);
	h.check(s.changed === 0, `a script: every attempt to replace a built-in, a global or to add a global is refused (${s.changed} of 6 went through)`);
	h.check(s.deep === 'caught InternalError' || s.deep === 'caught RangeError', `a script that recurses without end gets an error it can catch (${s.deep})`);
	const t0 = s.ticks;
	await h.eventually(readObject, (v) => v.ticks > t0 + 3 && v.deepRuns > s.deepRuns, 'the scripts keep running after an endless recursion (the reader ticks, the deep script runs again)', 20000);
	const later = await readObject();
	h.check(later.deeper === null && /deeper.*(InternalError|RangeError)/.test(later.errors), `a script that does not catch it stops with that error, reported on its node (${later.errors})`);
	h.check(later.honest === '2+4 5 NaN 2', `after the recursion the next script still computes with the real built-ins (${later.honest})`);
	h.check(s.honest === '2+4 5 NaN 2', `the next script computes with the real built-ins after the first tried to replace them (${s.honest})`);

	// ---- 2. a custom HUD element ---------------------------------------------------------------
	const hudCode = `container.textContent = 'hud:' + (${sweep('')}.join(',') || 'none');`;
	await markHere(page, [hudCode]);
	await page.evaluate(
		({ code }) => {
			window.__tp.test.v1.hudDocs.setHudDocFor('scene', {
				screens: [{ id: 'probe', name: 'Probe', elements: [{ id: 'seen', kind: 'custom', anchor: 'top-left', x: 20, y: 20, w: 600, h: 40, code }] }],
				active: 'probe'
			});
		},
		{ code: hudCode }
	);
	const readHud = () => page.evaluate(() => document.querySelector('[data-hud-id="seen"] .hud-custom-slot')?.textContent?.trim() ?? null);
	await h.eventually(readHud, (v) => typeof v === 'string' && v.startsWith('hud:'), 'the custom HUD element drew its line', 20000);
	const hud = await readHud();
	h.check(hud === 'hud:none', `a custom HUD element: no op answers to a name every object has (${hud})`);

	// ---- 3. a behaviour file: this.<member>, kit.<piece>.<call>, and the walk itself -----------
	h.check(await page.evaluate(PROBE), 'probe module up');
	const behaviour = `export default behaviour({
	name: 'Own names',
	state: { ctx: '', kit: '', walk: '', real: '', done: false },
	on: {
		start() {
			this.state.ctx = ${sweep('ctx')}.join(',') || 'none';
			const pieces = ${JSON.stringify([...INHERITED, 'score'])};
			const open = [];
			for (const p of pieces) for (const n of ${sweep('kit', 'p, ')}) open.push(p + '.' + n);
			this.state.kit = open.join(',') || 'none';
			this.state.walk = ${WALK};
			const off = kit.score.onScored(() => {});
			this.state.real = [typeof this.now(), typeof kit.score.total(), typeof off].join(' ');
			off();
			this.state.done = true;
		}
	}
});`;
	await markHere(page, [behaviour]);
	const [bid] = await page.evaluate((code) => /** @type {any} */ (window).__oApi.flow.addNodes({ nodes: [{ type: 'behaviour', x: 40, y: 500, data: { name: 'Own names', code } }] }), behaviour);
	const live = () => page.evaluate((i) => {
		const d = /** @type {any} */ (window).__tp.test.v1.behaviours.behavioursDebug();
		return { status: d.status[i] ?? null, state: d.live(i)?.state ?? null };
	}, bid);
	await h.eventually(live, (v) => v.state?.done === true, 'the behaviour file loaded and its start handler ran', 40000);
	const b = (await live()).state ?? {};
	h.check(b.real === 'number number function', `positive control: context members, kit calls and a listener's off still work (${b.real})`);
	h.check(b.ctx === 'none', `a behaviour: no context member answers to a name every object has (${b.ctx})`);
	h.check(b.kit === 'none', `a behaviour: no kit piece or call answers to a name every object has, in any pairing (${b.kit})`);
	h.check(typeof b.walk === 'string' && b.walk.startsWith('refused: '), `a behaviour: the walk to a function of the page is refused (${b.walk})`);

	// the page is as it was: nothing the scene code tried left a mark on the app's own built-ins
	const pageIntact = await page.evaluate(() => [1, 2].map((x) => x * 2).join('+') === '2+4' && Math.max(1, 5) === 5 && Number.isNaN(NaN));
	h.check(pageIntact, "the page's own built-ins are untouched");

	await h.finish(browser);
});
