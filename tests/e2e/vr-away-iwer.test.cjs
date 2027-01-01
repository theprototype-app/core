// Headset off or its system menu open, in the emulated Quest 3 (IWER): a teleport aim ends without a jump, and a
// simulation only this person is in waits for them. Controls: the same aim let go by hand does jump, a pause the person
// made stays theirs, and with somebody connected nothing is paused.
// IWER empties the controller list while away; what a real headset leaves in it is a check on the device.
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript() });
	const P = A.page;
	await P.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await iwer.enter(P);
	const head = async () => (await iwer.controllerWorld(P)).head.pos;
	const moved = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
	const engaged = () => P.evaluate(() => window.__tp.test.v1.vrControls.teleportState().engaged);
	const vis = async (v) => {
		await P.evaluate((v) => window.__iwer.device.updateVisibilityState(v), v);
		await P.waitForFunction((v) => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); return r.xr.getSession().visibilityState === v; }, v, { timeout: 5000 });
		await iwer.frames(P, 4);
	};
	const aim = async () => {
		await iwer.pose(P, 'right', [0.2, 1.3, -0.3], { pitch: -0.3 });
		await iwer.stick(P, 'right', 0, 0);
		await iwer.frames(P, 4);
		await iwer.stick(P, 'right', 0, -1);
		await iwer.frames(P, 8);
	};

	console.log('1. a teleport aim');
	let from = await head();
	await aim();
	h.check(await engaged(), 'premise: the stick aims a teleport');
	await iwer.stick(P, 'right', 0, 0);
	await iwer.frames(P, 6);
	h.check(moved(from, await head()) > 0.5, 'control: letting go of the stick jumps');
	for (const state of ['visible-blurred', 'hidden']) {
		await aim();
		h.check(await engaged(), `premise: aiming again (${state})`);
		from = await head();
		await vis(state);
		h.check(moved(from, await head()) < 0.05 && !(await engaged()), `${state} while aiming: no jump, the aim is over`);
		await vis('visible');
		h.check(moved(from, await head()) < 0.05 && !(await engaged()), `back from ${state} with the stick still forward: no jump, no new aim`);
		await iwer.stick(P, 'right', 0, 0);
		await iwer.frames(P, 4);
		h.check(moved(from, await head()) < 0.05, `${state}: letting go of the stick afterwards does nothing`);
	}

	console.log('2. the simulation');
	const sim = () => P.evaluate(() => {
		const read = (s) => { let v; s.subscribe((x) => (v = x))(); return v; };
		return { on: !!read(window.__sim.simulating), paused: !!read(window.__sim.simPaused) };
	});
	await P.evaluate(async () => { window.__sim = window.__tp.test.v1.physics; await window.__sim.toggleSimulation({ play: true }); });
	await P.waitForFunction(() => { let v; window.__sim.simulating.subscribe((x) => (v = x))(); return v; }, null, { timeout: 15000 });
	h.check(!(await sim()).paused, 'premise: the simulation runs');
	for (const state of ['visible-blurred', 'hidden']) {
		await vis(state);
		h.check((await sim()).on && (await sim()).paused, `${state}, alone: the simulation waits`);
		await vis('visible');
		h.check((await sim()).on && !(await sim()).paused, `back from ${state}: it goes on`);
	}
	await P.evaluate(() => window.__sim.pauseSimulation(true));
	await vis('hidden');
	await vis('visible');
	h.check((await sim()).paused, 'a pause the person made is still theirs after the headset was off');
	await P.evaluate(() => window.__sim.pauseSimulation(false));
	const someone = (on) => P.evaluate((on) => { const s = window.__tp.test.v1.peers; let p; s.subscribe((v) => (p = v))(); if (on) p.openedPeers.add('someone'); else p.openedPeers.delete('someone'); s.update((v) => v); }, on);
	await someone(true);
	await vis('hidden');
	h.check(!(await sim()).paused, 'with somebody connected nothing is paused');
	await vis('visible');
	await someone(false);
	await vis('hidden');
	h.check((await sim()).paused, 'premise: alone again, it waits');
	await someone(true);
	h.check(!(await sim()).paused, 'somebody joins while the headset is off: the world goes on for them');
	await someone(false);
	await vis('visible');
	await vis('hidden');
	h.check((await sim()).paused, 'premise: it waits once more');
	await iwer.exit(P);
	await P.waitForTimeout(300);
	h.check(!(await sim()).paused, 'the session ends while away: the world goes on, on the page');
	await h.finish(browser);
});
