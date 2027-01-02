// SPIKE mac-deform-lattice: smoke. One sphere, a lattice, a squash: does the program compile and the shape change?
const { h, watchConsole, tool, primitive, frames, lat, shot, lookFrom } = require('./lattice-lib.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const bad = [];
	watchConsole(page, bad);

	const hooks = await page.evaluate(() => Object.keys(window.__tp.test.v1).filter((k) => /lattice|amera|orbit|ontrols/i.test(k)));
	console.log('hooks', hooks.join(' '));
	const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
	const box = await primitive(page, { primitive: 'Box', name: 'Crate', position: [2.5, 0.5, 0] });
	h.check(!!ball && !!box, 'a sphere and a box are made by tool');
	await frames(page, 5);
	await lookFrom(page, [4, 3, 7], [1, 0.8, 0]);
	await frames(page, 5);
	await shot(page, 'smoke-0-plain');

	const made = await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
	h.check(made?.n?.join() === '2,2,2' && made.p.length === 24, 'addLattice fits a 2x2x2 box: ' + JSON.stringify(made?.box));
	await lat(page, 'latticeActions', 'presetLattice', ball, 'squash', 0.5, 'y');
	await lat(page, 'latticeActions', 'addLattice', box, { n: [3, 3, 3], mode: 'bez' });
	await lat(page, 'latticeActions', 'presetLattice', box, 'twist', 1, 'y');
	await frames(page, 10);
	const stats = await lat(page, 'latticeRuntime', 'latticeStats');
	h.check(stats.owners === 2 && stats.meshes === 2, 'the runtime holds both: ' + JSON.stringify(stats));
	await shot(page, 'smoke-1-deformed');
	h.check(bad.length === 0, 'no shader error in the console' + (bad.length ? ': ' + bad[0] : ''));
	const errs = h.pageErrors(A);
	h.check(errs.length === 0, 'no page error' + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
	await h.finish(browser);
});
