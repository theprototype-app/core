// A player in a headset PLAYS: Interact in a live session fires On Play start, starts the fresh run and tells the others,
// as Play on a screen does (before, a headset player was "in the editor" for all three). Two peers: B wears the emulated
// Quest 3 (IWER), A is on a screen.
//   1. B enters while the scene is still coming: nothing yet; the scene is in: start on both, a fresh run, A sees B play.
//   2. A presses Play too: no second session start, the run and its score stay.
//   3. System menu, headset off: no stop. Y to Edit: B's own stop only. Y back: B's own start, the run and score stay.
//   4. B leaves VR: its stop; A leaves: the session stops, the game is back on its menu.
//   5. The page already plays when the headset goes on: no second start; Edit and leaving VR are no stop while it does.
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', { init: iwer.initScript() });
	await h.connect(B, A);
	const bId = await B.page.evaluate(() => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return p.peer.id; });

	// the same graph on both (built on each, as play-start-nodes does) and a "playing" screen, which asks for a fresh run
	for (const { page } of [A, B])
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			const node = (id, type, data) => ({ id, type, position: { x: 0, y: 0 }, data: { pulse: 0.3, ...data } });
			const on = [['ps', 'onplaystart'], ['pe', 'onplaystop'], ['ms', 'onplaystart', 'me'], ['me', 'onplaystop', 'me']];
			s.flowNodes.set(on.flatMap(([id, type, who]) => [node(id, type, who ? { who } : {}), node('c-' + id, 'counter', { op: 'up', step: 1 })]));
			s.flowEdges.set(on.map(([id]) => ({ id: 'e-' + id, source: id, target: 'c-' + id })));
		});
	await A.page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('create_hud', { screens: [{ name: 'Run', showWhile: 'playing', elements: [{ kind: 'text', text: 'Go', anchor: 'center' }] }] }));

	const look = (page) =>
		page.evaluate((bId) => {
			const s = window.__tp.test.v1, read = (x) => { let v; x.subscribe((y) => (v = y))(); return v; };
			const t = read(s.flowTriggers), g = read(s.gameState.gameState), c = (id) => t['c-' + id]?.count ?? 0;
			return { start: c('ps'), stop: c('pe'), myStart: c('ms'), myStop: c('me'), game: g.state, run: g.startedAt, mode: read(s.editorMode), bPlays: read(s.gamePresence.peerPlayModes)[bId] === 'playing', hud: Object.keys(read(s.hudDocs.hudDocs)).length };
		}, bId);
	const both = async () => ({ a: await look(A.page), b: await look(B.page) });
	const mode = (m) => B.page.evaluate((m) => window.__tp.test.v1.editorMode.set(m), m);
	const pressY = () => iwer.tap(B.page, 'left', 'y-button');
	const counts = (x) => [x.start, x.stop, x.myStart, x.myStop].join(' ');
	const settle = () => B.page.waitForTimeout(1500);
	await h.eventually(both, (r) => r.a.hud > 0 && r.b.hud > 0, 'premise: both hold the screen shown while playing', 10000);
	await settle();

	console.log('1. into the headset while the scene is still coming');
	await B.page.evaluate(() => window.__tp.test.v1.loading.set(['part']));
	await iwer.enter(B.page);
	await mode('interact');
	await settle();
	let r = await both();
	h.check(counts(r.b) === '0 0 0 0' && !r.a.bPlays && r.a.game === 'menu', `the scene is still coming: nobody plays yet (B ${counts(r.b)}, game ${r.a.game})`);
	await B.page.evaluate(() => window.__tp.test.v1.loading.set([]));
	await h.eventually(both, (r) => r.a.start === 1 && r.b.start === 1 && r.b.myStart === 1 && r.a.myStart === 0, 'the scene is in: On Play start once on both, "me" on B only', 10000);
	await h.eventually(both, (r) => r.a.bPlays, 'A sees that B plays', 5000);
	await h.eventually(both, (r) => r.a.game === 'playing' && r.b.game === 'playing', 'a fresh run begins', 5000);
	const run = (await both()).a.run;

	console.log('2. A plays too');
	await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await h.eventually(both, (r) => r.a.myStart === 1, 'A presses Play: its own start', 8000);
	await settle();
	r = await both();
	h.check(r.a.start === 1 && r.b.start === 1 && r.a.run === run && r.b.run === run, `no second session start, the same run (${counts(r.a)} / ${counts(r.b)}, run kept ${r.a.run === run})`);

	console.log('3. system menu, headset off, Edit and back');
	for (const v of ['visible-blurred', 'hidden', 'visible']) {
		await B.page.evaluate((v) => window.__iwer.device.updateVisibilityState(v), v);
		await B.page.waitForTimeout(700);
	}
	r = await both();
	h.check(r.b.myStop === 0 && r.a.bPlays, 'the system menu and the headset taken off are no stop');
	await pressY();
	await h.eventually(both, (r) => r.b.mode === 'edit' && r.b.myStop === 1 && !r.a.bPlays, 'Y to Edit: B stops, A is told', 8000);
	await settle();
	r = await both();
	h.check(r.a.stop === 0 && r.b.stop === 0 && r.a.run === run, 'the session goes on: A still plays the same run');
	await pressY();
	await h.eventually(both, (r) => r.b.mode === 'interact' && r.b.myStart === 2 && r.a.bPlays, 'Y back: B plays again', 8000);
	await settle();
	r = await both();
	h.check(r.a.start === 1 && r.b.start === 1 && r.a.run === run && r.b.run === run && r.a.game === 'playing', 'nothing was reset for A, who was already playing');

	console.log('4. both leave');
	await iwer.exit(B.page);
	await h.eventually(both, (r) => r.b.myStop === 2 && !r.a.bPlays, 'B leaves VR: its stop', 8000);
	h.check((await both()).b.stop === 0, 'no session stop while A plays');
	await h.leavePlay(A);
	await h.eventually(both, (r) => r.a.stop === 1 && r.b.stop === 1, 'A leaves, the last one: the session stops on both', 12000);
	await h.eventually(both, (r) => r.a.game === 'menu' && r.b.game === 'menu', 'the game is back on its menu', 15000);

	console.log('5. the page already plays when the headset goes on');
	await mode('edit');
	await iwer.enter(B.page);
	await B.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await h.eventually(both, (r) => r.b.myStart === 3, 'premise: the page of B plays', 8000);
	await mode('interact');
	await settle();
	await mode('edit');
	await settle();
	r = await both();
	h.check(r.b.myStart === 3 && r.b.myStop === 2, `Interact, then Edit in the headset: no second start and no stop while the page plays (${counts(r.b)})`);
	await mode('interact');
	await iwer.exit(B.page);
	await settle();
	h.check((await both()).b.myStop === 2, 'leaving VR: no stop either, the page still plays');
	await h.leavePlay(B);
	await h.eventually(both, (r) => r.b.myStop === 3, 'leaving Play on the page is the stop', 8000);
	await h.finish(browser);
});
