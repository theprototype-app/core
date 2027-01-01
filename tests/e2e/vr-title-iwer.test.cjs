// A GAME'S TITLE SCREEN IN A HEADSET (vr/vrTitle.js on the game board). On an EMULATED QUEST (IWER): the app's own
// WebXR path, real trigger and pinch events, the laser aimed at the drawn buttons.
//
//  enter   Enter VR lands ON the title: the board draws it, the game waits (paused, no save written), the stick and a
//          press beside the buttons reach nothing behind it; the title's code is fetched only now
//  press   the LEFT controller opens Settings and comes back; the RIGHT one starts a new game
//  grip    a grip takes no body and drags no world behind the title, alone or with a guest in the game; what a hand
//          holds already is let go as ever; after Play the grip works
//  load    no save = no Load and no Continue; a save = Continue, New game, Load; an empty slot takes no press; three
//          full slots = pick one, a second press overwrites
//  hands   a bare-hand PINCH presses, with either hand
//  leave   leaving VR on the title leaves nothing open; the next Play on a screen, and the next VR, open on it again
//  screen  no headset: the world a game starts by itself waits behind the title on the page too
//  guest   a guest asks, is let in from the headset and plays while the title shows: the game runs on for them
//  embed   a play link: Enter VR on its title goes on to the title in the headset
//
// SECTIONS=enter,press runs only those (each makes its own page).
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

const SECTIONS = (process.env.SECTIONS || 'enter,press,grip,load,hands,leave,screen,guest,embed').split(',');
const GAME = 'vr-title';

const state = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const k = s.gameMenusKit;
		const board = s.gameKit.vrGamePanel.vrGameSurface('vr-game-panel');
		return {
			vr: get(s.isVRMode),
			mode: get(s.editorMode),
			locked: get(s.isLocked),
			title: get(k.gameMenus.titleScreen),
			passed: k.gameMenus.titleWasPassed(),
			pause: get(k.gameMenus.menuPause),
			shell: get(s.gameKit.gameShell.shellMenu),
			slots: k.saveSlots.saveSlotsDebug(),
			sim: { on: get(s.physics.simulating), paused: get(s.physics.simPaused) },
			board: !!board?.mesh.visible,
			hits: board?.mesh.visible ? board.hits.map((x) => x.id) : []
		};
	});
/** a row that waits for a state, and hands that state back */
async function until(page, test, label, ms = 15000) {
	let last = /** @type {any} */ (null);
	await h.eventually(async () => (last = await state(page)), test, label, ms);
	return last;
}
const ids = (st) => st.hits.join(' ');

/** a game (its spawn makes it one) with a title screen, save slots and a world that runs in Play */
async function makeGame(page, full = 0) {
	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await page.waitForTimeout(400);
	await page.evaluate(
		async ({ GAME, full }) => {
			const s = window.__tp.test.v1;
			s.gameKit.gameSettings.forceGameId(GAME);
			for (const n of [1, 2, 3]) localStorage.removeItem('tp:levels-save:' + GAME + ':s' + n);
			localStorage.removeItem('tp:levels-save:' + GAME);
			s.scenePhysics.setScenePhysics({ play: { spawn: { position: [0, 0, 4], yaw: 0 }, simOnPlay: true } });
			s.gameMenusKit.gameMenusPlan.setGameMenus({ title: { title: 'Moon Harbour', subtitle: 'A short trip' }, saves: true, pause: true });
			for (let n = 1; n <= full; n++) await s.gameMenusKit.saveSlots.writeSlot(n, { name: 'Trip ' + n });
		},
		{ GAME, full }
	);
	await page.waitForTimeout(300);
}

async function open(browser, name, full = 0) {
	const A = await h.setupPage(browser, name, { init: iwer.initScript() });
	A.page.on('pageerror', (e) => console.log('pageerror: ' + String(e?.message ?? e).slice(0, 300)));
	h.check(await iwer.installed(A.page), name + ' premise: IWER owns navigator.xr');
	await makeGame(A.page, full);
	return A;
}

async function enterVR(page) {
	await iwer.enter(page);
	await iwer.pose(page, 'head', [0, 1.6, 0]);
	await iwer.pose(page, 'left', [-0.25, 1.2, -0.2]);
	await iwer.pose(page, 'right', [0.25, 1.2, -0.2]);
	await iwer.frames(page, 8);
}

/** where a button is, and the ray the app derived for a hand, both in the world */
const look = (page, hand, id) =>
	page.evaluate(
		({ hand, id }) => {
			const s = window.__tp.test.v1;
			const T = s.THREE;
			let r;
			s.globalRenderer.subscribe((v) => (r = v))();
			const c = [0, 1].map((i) => r.xr.getController(i)).find((x) => x.userData.handedness === hand);
			c.updateMatrixWorld(true);
			const o = new T.Vector3().setFromMatrixPosition(c.matrixWorld);
			const d = new T.Vector3(0, 0, -1).applyMatrix4(new T.Matrix4().extractRotation(c.matrixWorld));
			const b = s.gameKit.vrGamePanel.vrGameSurface('vr-game-panel');
			const at = Array.isArray(id) ? null : id === 'beside' ? { x: b.canvas.width * 0.04, y: b.canvas.height * 0.5, w: 0, h: 0 } : b.hits.find((x) => x.id === id);
			if (!at && !Array.isArray(id)) return null;
			if (!at) return { o: o.toArray(), d: d.toArray(), p: id };
			const { width, height } = b.mesh.geometry.parameters;
			const p = new T.Vector3(((at.x + at.w / 2) / b.canvas.width - 0.5) * width, (0.5 - (at.y + at.h / 2) / b.canvas.height) * height, 0);
			b.mesh.updateMatrixWorld(true);
			p.applyMatrix4(b.mesh.matrixWorld);
			return { o: o.toArray(), d: d.toArray(), p: p.toArray() };
		},
		{ hand, id }
	);

/** aim a controller or a bare hand at a button (its id) or at a point in the world: pose, read the ray the app made of it, correct */
async function aim(page, hand, id, bare = false) {
	const from = [hand === 'left' ? -0.25 : 0.25, 1.2, -0.2];
	const put = (yaw, pitch) =>
		bare
			? page.evaluate(
					({ hand, from, yaw, pitch }) => {
						const t = window.__iwer.device.hands[hand];
						t.position.set(...from);
						const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
						t.quaternion.set(cy * sp, sy * cp, -sy * sp, cy * cp);
					},
					{ hand, from, yaw, pitch }
				)
			: iwer.pose(page, hand, from, { yaw, pitch });
	let yaw = 0;
	let pitch = 0;
	for (let i = 0; i < 5; i++) {
		await put(yaw, pitch);
		await iwer.frames(page, 3);
		const s = await look(page, hand, id);
		if (!s) throw new Error('no button ' + id + ' on the board: ' + ids(await state(page)));
		const w = s.p.map((v, k) => v - s.o[k]);
		const turn = Math.atan2(-w[0], -w[2]) - Math.atan2(-s.d[0], -s.d[2]);
		yaw += Math.atan2(Math.sin(turn), Math.cos(turn));
		pitch += Math.atan2(w[1], Math.hypot(w[0], w[2])) - Math.atan2(s.d[1], Math.hypot(s.d[0], s.d[2]));
	}
	await put(yaw, pitch);
	await iwer.frames(page, 3);
}

async function press(page, hand, id) {
	await aim(page, hand, id);
	await iwer.tap(page, hand, 'trigger');
}
async function pinch(page, hand, id) {
	await aim(page, hand, id, true);
	for (const v of [1, 0]) {
		await page.evaluate(({ hand, v }) => window.__iwer.device.hands[hand].updatePinchValue(v), { hand, v });
		await iwer.frames(page, 4);
	}
}
/** a loose body on a stand between the player and the board, in a game that lets players drag the world */
const gripScene = (page) =>
	page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 500));
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const [stand, body] = g.children.filter((c) => c.name.startsWith('Box'));
		stand.scale.set(0.5, 1, 0.5);
		stand.position.set(0, 0.5, 3.1);
		stand.userData.physics = { mode: 'static' };
		body.scale.setScalar(0.3);
		body.position.set(0, 1.16, 3.1);
		body.userData.physics = { mode: 'dynamic', mass: 1 };
		for (const o of [stand, body]) o.updateMatrixWorld(true);
		s.objectActions.deselectObject();
		s.scenePhysics.setScenePhysics({ play: { spawn: { position: [0, 0, 4], yaw: 0 }, simOnPlay: true, locomotion: { worldGrab: true } } });
		s.gameMenusKit.gameMenusPlan.setGameMenus({ title: { title: 'Moon Harbour', subtitle: 'A short trip' }, saves: true, pause: true });
		return body.uuid;
	});
const grips = (page) => page.evaluate(() => window.__tp.test.v1.vrControls.vrGripDebug());
const bodyAt = (page, uuid) => page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return g.getObjectByProperty('uuid', u).getWorldPosition(new window.__tp.test.v1.THREE.Vector3()).toArray(); }, uuid);
/** each hand grips the body, then both grip the empty air: what they took */
async function gripRound(page, uuid) {
	const took = [];
	for (const hand of ['left', 'right']) {
		await aim(page, hand, await bodyAt(page, uuid));
		await iwer.button(page, hand, 'squeeze', true);
		await iwer.frames(page, 5);
		if ((await grips(page)).grabs.includes(uuid)) took.push(hand);
		await iwer.button(page, hand, 'squeeze', false);
		await iwer.frames(page, 5);
	}
	await aim(page, 'left', [-2, 7, -4]);
	await aim(page, 'right', [2, 7, -4]);
	await iwer.button(page, 'right', 'squeeze', true);
	await iwer.frames(page, 4);
	if ((await grips(page)).worldPan) took.push('pan');
	await iwer.button(page, 'left', 'squeeze', true);
	await iwer.frames(page, 4);
	if ((await grips(page)).worldGrab) took.push('world');
	for (const hand of ['left', 'right']) await iwer.button(page, hand, 'squeeze', false);
	await iwer.frames(page, 4);
	return took.join(' ');
}
const headWorld = async (page) => (await iwer.controllerWorld(page)).head.pos;
const onTitle = (st) => st.title.open && st.board && st.hits.includes('shell:item:play');
/** the board's own picture (what the headset shows on it) */
async function picture(page, name) {
	if (!process.env.SHOTS) return;
	const url = await page.evaluate(() => window.__tp.test.v1.gameKit.vrGamePanel.vrGameSurface('vr-game-panel').canvas.toDataURL('image/png'));
	require('fs').writeFileSync(require('path').join(process.env.SHOTS, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
}

const run = {
	async enter(browser) {
		const A = await open(browser, 'enter');
		const P = A.page;
		const scripts = () => P.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\.js(\?|$)/.test(n)));
		await P.evaluate(() => performance.setResourceTimingBufferSize(5000));
		const early = new Set(await scripts());
		await enterVR(P);
		const st = await until(P, onTitle, 'enter.2 Enter VR lands on the title, drawn on the game board');
		// by what the file says: a built app names its files by hash alone
		const late = await P.evaluate(async (urls) => {
			for (const url of urls) if (/["'`]title:slot:/.test(await (await fetch(url)).text())) return url;
			return '';
		}, (await scripts()).filter((n) => !early.has(n)));
		h.check(!!late, 'enter.1 the headset title\'s code is fetched for the session, not before');
		h.check(/play/.test(ids(st)) && /settings/.test(ids(st)) && /quit/.test(ids(st)) && !/continue|load/.test(ids(st)), 'enter.3 Play, Settings and Edit mode; no Continue and no Load without a save (' + ids(st) + ')');
		await picture(P, 'title-first');
		h.check(st.vr && st.mode === 'interact' && !st.passed, 'enter.4 the player is in the headset and has not passed the title');
		await until(P, (s) => s.sim.on && s.sim.paused && s.pause === 'sim', 'enter.5 the world behind it is paused');
		h.check((await state(P)).slots.writes.length === 0, 'enter.6 no save slot is written yet');
		// a long name gets smaller, it does not run off the board
		await P.evaluate(() => window.__tp.test.v1.gameMenusKit.gameMenusPlan.setGameMenus({ title: { title: 'The Long Road Home Across the Frozen Harbour', subtitle: 'A short trip' } }));
		await iwer.frames(P, 4);
		const cut = await P.evaluate(() => window.__tp.test.v1.gameKit.vrGamePanel.vrGamePanelDebug().overflow);
		h.check(cut.length === 0, 'enter.6b a long game name fits the board (' + JSON.stringify(cut) + ')');
		await picture(P, 'title-long');
		const at = await headWorld(P);
		const moved = async () => { const b = await headWorld(P); return Math.hypot(b[0] - at[0], b[2] - at[2]); };
		await iwer.stick(P, 'left', 0, -1);
		await iwer.frames(P, 60);
		await iwer.stick(P, 'left', 0, 0);
		const held = await moved();
		h.check(held < 0.02, 'enter.7 the stick walks nobody off behind the title (' + held.toFixed(3) + ' m)');
		await aim(P, 'right', 'beside');
		await iwer.button(P, 'right', 'trigger', true);
		await iwer.frames(P, 3);
		const sweep = await P.evaluate(() => [0, 1].some((i) => window.__tp.test.v1.gameKit.vrGameInput.sweepLive(i)));
		await iwer.button(P, 'right', 'trigger', false);
		await iwer.frames(P, 4);
		h.check(!sweep && onTitle(await state(P)), 'enter.8 a press beside the buttons starts nothing');
		await iwer.tap(P, 'left', 'x-button');
		const x = await state(P);
		h.check(onTitle(x) && !x.shell.open, 'enter.9 the menu button opens no pause menu over the title');
		await press(P, 'right', 'shell:item:play');
		await until(P, (s) => !s.title.open && s.passed, 'enter.10 Play starts the game');
		await until(P, (s) => s.sim.on && !s.sim.paused && s.pause === null, 'enter.11 and the world runs');
		await iwer.stick(P, 'left', 0, -1);
		await iwer.frames(P, 60);
		await iwer.stick(P, 'left', 0, 0);
		const free = await moved();
		h.check(free > 0.1, 'enter.12 now the same stick walks (' + free.toFixed(3) + ' m)');
	},

	async press(browser) {
		const A = await open(browser, 'press');
		const P = A.page;
		await enterVR(P);
		await until(P, onTitle, 'press.1 premise: on the title');
		await press(P, 'left', 'shell:item:settings');
		const s1 = await until(P, (s) => s.shell.open && s.shell.page === 'settings' && s.hits.some((x) => x.startsWith('shell:set:')), 'press.2 the LEFT controller opens Settings');
		h.check(s1.title.open, 'press.3 the title waits under it');
		await press(P, 'left', 'shell:back');
		await until(P, (s) => !s.shell.open && onTitle(s), 'press.4 Back is the title again');
		await press(P, 'right', 'shell:item:play');
		await until(P, (s) => !s.title.open && s.passed && s.slots.active === 1 && s.slots.writes.includes(1), 'press.5 the RIGHT controller starts a new game in slot 1');
		h.check((await state(P)).locked !== true, 'press.6 no screen Play is started under the headset');
		await iwer.tap(P, 'left', 'x-button');
		await until(P, (s) => s.shell.open && s.hits.includes('shell:item:title'), 'press.7 the pause menu offers Quit to title');
		await picture(P, 'pause');
		await press(P, 'right', 'shell:item:title');
		const back = await until(P, (s) => onTitle(s) && !s.shell.open, 'press.8 it goes back to the title');
		h.check(back.hits.includes('shell:item:continue') && back.hits.includes('shell:item:load'), 'press.9 which now has Continue and Load game (' + ids(back) + ')');
		await picture(P, 'title-saved');
		await press(P, 'left', 'shell:item:continue');
		await until(P, (s) => !s.title.open && s.slots.loads.includes(1), 'press.10 Continue loads the newest save');
		const toTitle = async () => {
			await iwer.tap(P, 'left', 'x-button');
			await h.eventually(() => state(P), (s) => s.shell.open && s.hits.includes('shell:item:title'), 'press premise: the pause menu');
			await press(P, 'right', 'shell:item:title');
		};
		await toTitle();
		await until(P, onTitle, 'press.10a premise: on the title, its code loaded long ago');
		const before = await state(P);
		const ran = () => P.evaluate(() => window.__tp.test.v1.gameMenusKit.titleActions.titleDebug().items);
		const ranBefore = (await ran()).length;
		await press(P, 'right', 'shell:item:play');
		await until(P, (s) => !s.title.open && s.slots.writes.length > before.slots.writes.length, 'press.10b New game starts');
		await P.waitForTimeout(1500); // a second start would land by now
		const once = (await state(P)).slots.writes.slice(before.slots.writes.length);
		const acts = (await ran()).slice(ranBefore);
		h.check(once.length === 1 && acts.join() === 'play', 'press.10c and it starts once: one slot written, one press run (' + JSON.stringify({ once, acts }) + ')');
		await iwer.tap(P, 'left', 'x-button');
		await until(P, (s) => s.shell.open && s.hits.includes('shell:item:title'), 'press.11 premise: the pause menu again');
		await press(P, 'right', 'shell:item:title');
		await until(P, onTitle, 'press.12 premise: the title again');
		await press(P, 'right', 'shell:item:quit');
		await until(P, (s) => s.vr && s.mode === 'edit' && !s.title.open && !s.board, 'press.13 Edit mode leaves the game, not the headset');
	},

	async grip(browser) {
		const A = await open(browser, 'grip');
		const P = A.page;
		const body = await gripScene(P);
		await enterVR(P);
		await until(P, (s) => onTitle(s) && s.sim.paused, 'grip.1 premise: on the title, alone, the world paused');
		const at = await bodyAt(P, body);
		const took = await gripRound(P, body);
		const now = await bodyAt(P, body);
		h.check(took === '', 'grip.2 behind the title neither hand takes the body or the world (took: ' + (took || 'nothing') + ')');
		h.check(Math.hypot(...now.map((v, i) => v - at[i])) < 0.01, 'grip.3 the body stands where it stood');
		await press(P, 'right', 'shell:item:play');
		await until(P, (s) => !s.title.open && s.sim.on && !s.sim.paused, 'grip.4 Play starts the game');
		const play = await gripRound(P, body);
		h.check(play === 'left right pan world', 'grip.5 now each hand takes the body, and the air drags the world (' + play + ')');
		// held when the title comes back
		await aim(P, 'right', await bodyAt(P, body));
		await iwer.button(P, 'right', 'squeeze', true);
		await iwer.frames(P, 5);
		h.check((await grips(P)).grabs.includes(body), 'grip.6 premise: the right hand holds the body');
		await iwer.tap(P, 'left', 'x-button');
		await until(P, (s) => s.shell.open && s.hits.includes('shell:item:title'), 'grip.7 premise: the pause menu');
		await press(P, 'left', 'shell:item:title');
		await until(P, onTitle, 'grip.8 premise: Quit to title with the body in the hand');
		await iwer.button(P, 'right', 'squeeze', false);
		await iwer.frames(P, 5);
		h.check((await grips(P)).grabs.every((g) => !g), 'grip.9 opening the hand lets it go');
		const again = await gripRound(P, body);
		h.check(again === '', 'grip.10 and it is not taken again (took: ' + (again || 'nothing') + ')');
		// both hands on the world when the title comes back: letting one go must not start the one-hand drag
		await press(P, 'right', 'shell:item:play');
		await until(P, (s) => !s.title.open, 'grip.11 premise: in the game again');
		await aim(P, 'left', [-2, 7, -4]);
		await aim(P, 'right', [2, 7, -4]);
		for (const hand of ['right', 'left']) {
			await iwer.button(P, hand, 'squeeze', true);
			await iwer.frames(P, 3);
		}
		h.check((await grips(P)).worldGrab, 'grip.12 premise: both hands hold the world');
		await P.evaluate(() => window.__tp.test.v1.gameKit.gameShell.runShellItem('title'));
		await until(P, onTitle, 'grip.13 premise: the title is back');
		await iwer.button(P, 'left', 'squeeze', false);
		await iwer.frames(P, 4);
		const left = await grips(P);
		h.check(!left.worldGrab && !left.worldPan, 'grip.14 letting one hand go ends it, the other drags nothing on (' + JSON.stringify({ grab: left.worldGrab, pan: left.worldPan }) + ')');
		await iwer.button(P, 'right', 'squeeze', false);
	},

	async load(browser) {
		const A = await open(browser, 'load', 1);
		const P = A.page;
		await enterVR(P);
		await until(P, (s) => onTitle(s) && s.hits.includes('shell:item:load'), 'load.1 with a save the title has Load game');
		await press(P, 'right', 'shell:item:load');
		const page = await until(P, (s) => s.title.page === 'load' && s.hits.includes('title:slot:1'), 'load.2 it opens the slot list');
		h.check(!page.hits.includes('title:slot:2') && !page.hits.includes('title:slot:3'), 'load.3 the empty slots take no press (' + ids(page) + ')');
		await picture(P, 'load');
		// the save goes while the list is open (another tab): the press finds an empty slot
		await P.evaluate((g) => localStorage.removeItem('tp:levels-save:' + g + ':s1'), GAME);
		await press(P, 'right', 'title:slot:1');
		const gone = await state(P);
		h.check(gone.title.open && gone.title.page === 'load' && gone.slots.loads.length === 0, 'load.4 Load with no save left loads nothing and stays on the list');
		await press(P, 'left', 'shell:back');
		const main = await until(P, (s) => onTitle(s) && s.title.page === '', 'load.5 Back is the title');
		h.check(!/continue|load/.test(ids(main)), 'load.6 with no save Load and Continue are gone (' + ids(main) + ')');
		await P.evaluate(async () => { for (const n of [1, 2, 3]) await window.__tp.test.v1.gameMenusKit.saveSlots.writeSlot(n, { name: 'Trip ' + n }); });
		await press(P, 'right', 'shell:item:settings');
		await until(P, (s) => s.shell.open, 'load.7 premise: Settings and back, three saves now');
		await press(P, 'right', 'shell:back');
		await until(P, (s) => onTitle(s) && s.hits.includes('shell:item:load'), 'load.8 the title sees the new saves');
		const before = (await state(P)).slots.writes.length;
		await press(P, 'right', 'shell:item:play');
		await until(P, (s) => s.title.page === 'new' && s.hits.includes('title:slot:2'), 'load.9 New game with three full slots asks which one');
		await aim(P, 'right', 'title:slot:2');
		await iwer.tap(P, 'right', 'trigger', 20); // held: still one press
		const armed = await state(P);
		h.check(armed.title.open && armed.slots.writes.length === before, 'load.10 one press overwrites nothing');
		await picture(P, 'new-armed');
		await press(P, 'right', 'title:slot:2');
		await until(P, (s) => !s.title.open && s.slots.active === 2 && s.slots.writes.length === before + 1, 'load.11 the second press starts the game in that slot');
	},

	async hands(browser) {
		const A = await open(browser, 'hands');
		const P = A.page;
		await enterVR(P);
		await P.evaluate(() => (window.__iwer.device.primaryInputMode = 'hand'));
		await h.eventually(() => P.evaluate(() => window.__tp.test.v1.vrHands.handInputDebug().sources.join()), (v) => /left:hand/.test(v) && /right:hand/.test(v), 'hands.1 premise: two bare hands, no controllers', 8000);
		await until(P, onTitle, 'hands.2 premise: on the title');
		await pinch(P, 'left', 'shell:item:settings');
		await until(P, (s) => s.shell.open && s.shell.page === 'settings', 'hands.3 a LEFT pinch opens Settings');
		await pinch(P, 'right', 'shell:back');
		await until(P, (s) => !s.shell.open && onTitle(s), 'hands.4 a RIGHT pinch goes back');
		await pinch(P, 'right', 'shell:item:play');
		await until(P, (s) => !s.title.open && s.slots.writes.includes(1), 'hands.5 a RIGHT pinch starts the game');
	},

	async leave(browser) {
		const A = await open(browser, 'leave');
		const P = A.page;
		await enterVR(P);
		await until(P, onTitle, 'leave.1 premise: on the title');
		await press(P, 'right', 'shell:item:settings');
		await until(P, (s) => s.shell.open, 'leave.2 premise: its Settings open');
		await iwer.exit(P);
		const out = await until(P, (s) => !s.vr && !s.title.open && !s.shell.open && s.pause === null, 'leave.3 leaving VR there leaves no title, no Settings card and no pause');
		h.check(!(await P.locator('#game-title-screen').isVisible().catch(() => false)) && out.slots.writes.length === 0, 'leave.4 nothing covers the page, and no game was started');
		await P.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true }));
		await until(P, (s) => s.title.open, 'leave.5 Play on the screen opens on the title');
		await P.locator('#game-title-screen').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
		h.check(await P.locator('#game-title-screen').isVisible(), 'leave.6 drawn on the page');
		await h.leavePlay(A);
		await until(P, (s) => !s.title.open, 'leave.7 premise: back in the editor');
		await enterVR(P);
		await until(P, onTitle, 'leave.8 the next VR opens on the title again');
	},

	async screen(browser) {
		const A = await open(browser, 'screen');
		await A.page.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true }));
		await until(A.page, (s) => s.title.open && !s.vr, 'screen.1 premise: Play on the screen opens on the title');
		await until(A.page, (s) => s.sim.on && s.sim.paused && s.pause === 'sim', 'screen.2 the world that starts a moment later is paused behind it');
		await A.page.locator('#game-title-screen [data-title-item="play"]').click();
		await until(A.page, (s) => !s.title.open && s.sim.on && !s.sim.paused, 'screen.3 Play lets it run');
	},

	async guest(browser) {
		const A = await open(browser, 'guest-host');
		const P = A.page;
		const body = await gripScene(P);
		const B = await h.setupPage(browser, 'guest');
		await enterVR(P);
		await until(P, (s) => onTitle(s) && s.sim.paused, 'guest.1 premise: the host is in VR on the title, the world paused');
		await (await h.openDial(B.page)).fill(A.id);
		await B.page.getByRole('button', { name: 'Connect', exact: true }).click();
		await h.eventually(() => P.evaluate(() => { let v; window.__tp.test.v1.vrApprovePanelOpen.subscribe((x) => (v = x))(); return v; }), (v) => v === true, 'guest.2 the request shows in the headset beside the title', 30000);
		h.check(onTitle(await state(P)), 'guest.3 the title stays');
		await P.waitForTimeout(1500); // the card's own guard against a press already on its way
		await P.evaluate(() => window.__tp.test.v1.vrControls.executeVRMenuAction('approve:yes'));
		const count = () => B.page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return g?.children.length ?? 0; });
		await h.eventually(count, (n) => n >= 1, 'guest.4 the guest is in and sees the scene', 60000);
		h.check(onTitle(await state(P)) && (await state(P)).slots.writes.length === 0, 'guest.5 the host is still on the title, no game started by it');
		await B.page.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true }));
		await h.eventually(() => state(B.page), (s) => s.title.open, 'guest.6 the guest\'s own Play opens on their own title', 20000);
		await B.page.locator('#game-title-screen [data-title-item="play"]').click();
		await until(P, (s) => s.pause === null && !s.sim.paused, 'guest.7 a guest in Play lifts the pause: the game runs for them', 20000);
		h.check(onTitle(await state(P)), 'guest.8 the host stays on the title until they press');
		await P.waitForTimeout(1000); // the body has settled on its stand
		const took = await gripRound(P, body);
		h.check(took === '', 'guest.8a from the title the host takes nothing out of the guest\'s running game (took: ' + (took || 'nothing') + ')');
		await press(P, 'right', 'shell:item:play');
		await until(P, (s) => !s.title.open && s.passed, 'guest.9 and joins the game with Play');
		const play = await gripRound(P, body);
		h.check(play === 'left right pan world', 'guest.10 where the grip works (' + play + ')');
	},

	async embed(browser) {
		const E = await h.setupPage(browser, 'embed', { hash: '?s=vrtitle&embed=1', init: iwer.initScript() });
		const P = E.page;
		await makeGame(P);
		const vr = P.locator('#title-vr');
		await vr.waitFor({ state: 'visible', timeout: 20000 });
		h.check(!(await state(P)).vr, 'embed.1 premise: a play link on its title, with Enter VR');
		await vr.click();
		await iwer.frames(P, 8);
		const st = await until(P, (s) => s.vr && onTitle(s), 'embed.2 Enter VR goes on to the title in the headset', 25000);
		h.check(!st.hits.includes('shell:item:quit') && st.slots.writes.length === 0, 'embed.3 no Edit mode on a play link, and no game started yet (' + ids(st) + ')');
		await iwer.pose(P, 'head', [0, 1.6, 0]);
		await press(P, 'right', 'shell:item:play');
		const on = await until(P, (s) => !s.title.open && s.passed && s.slots.writes.includes(1), 'embed.4 Play starts the game');
		h.check(on.vr && on.locked !== true, 'embed.5 in the headset, not on the screen');
		await iwer.exit(P);
		await P.locator('#game-title-screen').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
		h.check(await P.locator('#game-title-screen').isVisible(), 'embed.6 after VR the page is on its title again');
	}
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	for (const name of SECTIONS) {
		console.log('\n=== ' + name + ' ===');
		// a section that cannot go on is one red row, and the next one still runs
		await run[name](browser).catch((e) => h.check(false, name + ' stopped: ' + String(e?.message ?? e).split('\n')[0].slice(0, 220)));
		for (const c of browser.contexts()) await c.close().catch(() => {});
	}
	await h.finish(browser);
});
