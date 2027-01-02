// MY MOVES, a person's own camera move in the Timeline:
//   1. Save as my move on a keyed shot names what it is kept around (the selected object), refuses an empty and a taken
//      name, and writes one Library file in the Camera moves folder
//   2. the move is in the Camera move dialog; on the same box from the same side it makes the same path, with a camera of
//      its own and ordinary keys; a peer gets it, and one undo takes it away
//   3. on a box twice the size, seen from another side, the path is twice as large and turned
//   4. with nothing selected the shot's own subject is found by where the camera looks; a still shot says why not
//   5. rename and delete, each with an Undo; a broken file is refused in words and makes nothing
//   6. a shot list plays it by name
//   7. on a phone the dialog fits, its buttons are finger sized, and axe finds nothing serious
// Run: APP_URL=https://localhost:<port>/ npm run e2e -- camera-my-moves
const h = require('./helpers.cjs');

const state = (page) =>
	page.evaluate(() => {
		const S = window.__tp.test.v1;
		let all, active, group;
		S.sequences.sequences.subscribe((v) => (all = v))();
		S.sequences.activeSequence.subscribe((v) => (active = v))();
		S.objectsGroup.subscribe((v) => (group = v))();
		const list = Object.values(all);
		const seq = all[active] ?? list[0] ?? null;
		const shots = (seq?.tracks ?? []).filter((t) => t.kind === 'camera').flatMap((t) => t.items).sort((a, b) => a.t - b.t);
		return { id: seq?.id ?? null, shots, props: (seq?.tracks ?? []).filter((t) => t.kind === 'prop').map((t) => ({ target: t.target, path: t.path, keys: t.keys.length })), cams: group.children.filter((o) => o.userData?.camera).map((o) => ({ uuid: o.uuid, name: o.name })) };
	});
const files = (page) =>
	page.evaluate(() => {
		const E = window.__tp.test.v1.explorer;
		let items, folders;
		E.explorerItems.subscribe((v) => (items = v))();
		E.explorerFolders.subscribe((v) => (folders = v))();
		return items.filter((i) => /\.move\.json$/.test(i.name)).map((i) => ({ id: i.id, name: i.name, folder: folders.find((f) => f.id === i.folderId)?.name ?? null }));
	});
const addBox = (page, name, at, scale = 1) =>
	page.evaluate(
		async ({ name, at, scale }) => {
			const S = window.__tp.test.v1;
			let g;
			S.objectsGroup.subscribe((v) => (g = v))();
			const before = new Set(g.children.map((o) => o.uuid));
			S.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 300));
			const o = g.children.find((x) => !before.has(x.uuid));
			o.name = name;
			o.position.set(...at);
			o.scale.setScalar(scale);
			o.updateMatrixWorld(true);
			return o.uuid;
		},
		{ name, at, scale }
	);
const select = (page, uuid) =>
	page.evaluate((u) => {
		const S = window.__tp.test.v1;
		if (u) return void S.objectActions.selectObject(u);
		S.selectedObjects.set([]);
		S.selectedObject.set(null);
	}, uuid);
/** the playhead between two shots, so the view is the person's own again */
const playheadAt = async (page, seq, t) => {
	await page.evaluate(({ seq, t }) => window.__tp.test.v1.sequencePlayer.scrubSequence(seq, t), { seq, t });
	await page.waitForTimeout(500);
};
/** the person looks from here */
const standAt = (page, at) =>
	page.evaluate((p) => {
		let cam;
		window.__tp.test.v1.globalCamera.subscribe((v) => (cam = v))();
		cam.position.set(...p);
		cam.updateMatrixWorld(true);
	}, at);
const poseAt = (page, seq, cam, t) =>
	page.evaluate(
		({ seq, cam, t }) => {
			const S = window.__tp.test.v1;
			let g;
			S.objectsGroup.subscribe((v) => (g = v))();
			S.sequencePlayer.scrubSequence(seq, t);
			const o = g.getObjectByProperty('uuid', cam);
			o.updateMatrixWorld(true);
			const e = o.matrixWorld.elements;
			return { p: [e[12], e[13], e[14]], back: [e[8], e[9], e[10]] };
		},
		{ seq, cam, t }
	);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const len = (a) => Math.hypot(...a);
const pick = (page, item) => page.evaluate((id) => window.__tp.test.v1.sequences.sequenceSelection.set([id]), item);

async function openMoves(page) {
	await page.locator('#timeline-camera-move').click();
	await page.locator('#camera-move').waitFor({ state: 'visible', timeout: 30000 });
}
async function closeMoves(page) {
	await page.keyboard.press('Escape');
	await page.locator('#camera-move').waitFor({ state: 'detached', timeout: 15000 });
}
async function setLength(page, seconds) {
	const field = page.locator('#camera-move-length');
	await field.click();
	await field.press('ControlOrMeta+a');
	await field.type(String(seconds));
	await field.press('Enter');
}
async function useMove(page, name, seconds) {
	await openMoves(page);
	await setLength(page, seconds);
	await page.locator(`[data-use="${name}"]`).click();
	await page.locator('#camera-move').waitFor({ state: 'detached', timeout: 30000 });
}
async function openSave(page, item) {
	await pick(page, item);
	await page.locator('#timeline-item-save-move').click();
	await page.locator('#save-move').waitFor({ state: 'visible', timeout: 30000 });
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 1280, height: 800 } } });
	await h.connect(A, B);
	const pa = A.page;
	const pb = B.page;
	const hero = [2, 0.5, -1];
	const box = await addBox(pa, 'Hero', hero);
	await pa.evaluate(() => window.__tp.test.v1.timelineClose.set(false));

	// a shot keyed by hand: down and across, always looking at the box, 1 s into the sequence
	const made = await pa.evaluate(async (hero) => {
		const S = window.__tp.test.v1;
		let g;
		S.objectsGroup.subscribe((v) => (g = v))();
		const before = new Set(g.children.map((o) => o.uuid));
		S.commandsHandler.sceneCommand('/create Camera');
		await new Promise((r) => setTimeout(r, 300));
		const cam = g.children.find((o) => !before.has(o.uuid));
		cam.name = 'Hand camera';
		const q = S.sequences;
		const id = q.createSequence('Mine', { duration: 30 });
		q.activeSequence.set(id);
		const track = q.addTrack(id, 'camera');
		const shot = q.addItem(id, track, { t: 1, dur: 4, camera: cam.uuid });
		const still = q.addItem(id, track, { t: 20, dur: 2, camera: cam.uuid });
		const from = [hero[0], 2.5, hero[2] + 5];
		const to = [hero[0] + 3, 1.5, hero[2] + 3];
		const aim = (p) => {
			cam.position.set(...p);
			const m = cam.matrixWorld.clone().lookAt(cam.position, cam.position.clone().set(...hero), cam.up);
			return cam.quaternion.clone().setFromRotationMatrix(m).toArray();
		};
		for (const [path, type, vals] of [['position', 'vec3', [from, to]], ['quaternion', 'quat', [aim(from), aim(to)]]]) {
			const tr = q.addPropTrack(id, { target: cam.uuid, path, type, t: 1, value: vals[0] });
			const keys = q.sequenceOf(id).tracks.find((t) => t.id === tr).keys;
			q.updateTrack(id, tr, { keys: [...keys, { t: 5, v: vals[1] }] });
		}
		return { id, cam: cam.uuid, shot, still };
	}, hero);
	const src = await state(pa);
	h.check(src.shots.length === 2 && src.props.length === 2, 'premise: a hand-keyed shot and a still one');
	const path = [];
	for (const t of [1, 2, 3, 4, 4.99]) path.push(await poseAt(pa, made.id, made.cam, t));
	h.check(len(sub(path[4].p, path[0].p)) > 2, 'premise: the shot moves');

	console.log('\n=== 1. save ===');
	await select(pa, box);
	await openSave(pa, made.shot);
	const about = await pa.locator('#save-move-about').innerText();
	h.check(about.includes('Hero') && /selected/.test(about), `it says what the move is kept around (${about})`);
	const name = pa.locator('#save-move-name');
	h.check((await name.inputValue()) === 'My move', 'a free name is offered');
	await name.fill('   ');
	await pa.locator('#save-move-save').click();
	h.check(await pa.locator('#save-move-name-error').isVisible(), 'an empty name is refused beside the field');
	await name.fill('Swoop');
	await name.press('Enter');
	await pa.locator('#save-move').waitFor({ state: 'detached', timeout: 30000 });
	await h.eventually(() => files(pa), (f) => f.length === 1, 'one file is saved');
	const saved = await files(pa);
	h.check(saved[0]?.name === 'Swoop.move.json' && saved[0]?.folder === 'Camera moves', `in the Library's Camera moves folder (${JSON.stringify(saved[0])})`);
	await openSave(pa, made.shot);
	await name.fill('swoop');
	await name.press('Enter');
	h.check(/already/.test(await pa.locator('#save-move-name-error').innerText()), 'a taken name is refused');
	await pa.keyboard.press('Escape');
	await pa.locator('#save-move').waitFor({ state: 'detached', timeout: 15000 });

	console.log('\n=== 2. the same box, the same side ===');
	await select(pa, box);
	await playheadAt(pa, made.id, 8);
	await standAt(pa, [hero[0], 4, hero[2] + 9]);
	await useMove(pa, 'Swoop', 8);
	const s2 = await state(pa);
	const two = s2.shots.find((x) => Math.abs(x.t - 8) < 0.05);
	h.check(!!two && two.dur === 8 && two.camera !== made.cam, 'a shot of the length asked for, with a camera of its own');
	h.check(s2.cams.some((c) => c.uuid === two?.camera && c.name === 'Swoop camera'), 'the camera has the name of the move');
	h.check(s2.props.filter((p) => p.target === two?.camera).every((p) => p.keys === 2), 'the keys are the two that were made by hand');
	let off = 0;
	for (const [i, t] of [8, 10, 12, 14, 15.98].entries()) {
		const q = await poseAt(pa, made.id, two.camera, t);
		off = Math.max(off, len(sub(q.p, path[i].p)), len(sub(q.back, path[i].back)));
	}
	h.check(off < 0.03, `it is the path that was saved (${off.toFixed(4)})`);
	await h.eventually(() => state(pb), (s) => s.shots.some((x) => x.camera === two.camera) && s.cams.some((c) => c.uuid === two.camera), 'the peer has the shot and its camera');
	await pa.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => state(pa), (s) => s.shots.length === 2 && !s.cams.some((c) => c.uuid === two.camera), 'one undo takes the shot and the camera away');
	await h.eventually(() => state(pb), (s) => !s.cams.some((c) => c.uuid === two.camera), 'and on the peer');

	console.log('\n=== 3. twice the size, another side ===');
	const at = [-12, 1, 6];
	const large = await addBox(pa, 'House', at, 2);
	await select(pa, large);
	await playheadAt(pa, made.id, 8);
	await standAt(pa, [at[0] + 20, 5, at[2]]);
	await useMove(pa, 'Swoop', 4);
	const three = (await state(pa)).shots.find((x) => Math.abs(x.t - 8) < 0.05);
	let worst = 0;
	for (const [i, t] of [8, 9, 10, 11, 11.99].entries()) {
		const q = await poseAt(pa, made.id, three.camera, t);
		const d = sub(path[i].p, hero).map((v) => v * 2);
		worst = Math.max(worst, len(sub(q.p, [at[0] + d[2], at[1] + d[1], at[2] - d[0]])));
	}
	h.check(worst < 0.08, `the path is twice as large and turned a quarter (${worst.toFixed(4)})`);

	console.log('\n=== 4. nothing selected, and a still shot ===');
	await select(pa, null);
	await openSave(pa, made.shot);
	const looks = await pa.locator('#save-move-about').innerText();
	h.check(looks.includes('Hero') && /looks at/.test(looks), `the box the camera looks at is found (${looks})`);
	await pa.keyboard.press('Escape');
	await pa.locator('#save-move').waitFor({ state: 'detached', timeout: 15000 });
	await openSave(pa, made.still);
	h.check(/does not move/.test(await pa.locator('#save-move-problem').innerText()), 'a still shot says why it cannot be saved');
	h.check((await pa.locator('#save-move-save').count()) === 0, 'and offers no Save');
	await pa.locator('#save-move-close').click();
	await pa.locator('#save-move').waitFor({ state: 'detached', timeout: 15000 });

	console.log('\n=== 5. rename, delete, a broken file ===');
	await openMoves(pa);
	await pa.locator('[data-move="Swoop"]').getByRole('button', { name: 'Rename Swoop' }).click();
	const rename = pa.locator('#camera-move-rename');
	await rename.fill('Low pass');
	await rename.press('Enter');
	await h.eventually(() => files(pa), (f) => f[0]?.name === 'Low pass.move.json', 'the file has the new name');
	h.check(await pa.locator('[data-use="Low pass"]').isVisible(), 'and so has the button');
	await pa.locator('[data-move="Low pass"]').getByRole('button', { name: 'Rename Low pass' }).click();
	await rename.press('Escape');
	h.check((await rename.count()) === 0 && (await pa.locator('#camera-move').isVisible()), 'Escape leaves the name field, not the dialog');
	await pa.locator('[data-move="Low pass"]').getByRole('button', { name: 'Delete Low pass' }).click();
	await h.eventually(() => files(pa), (f) => f.length === 0, 'Delete takes the file away');
	h.check(await pa.locator('#camera-move-none').isVisible(), 'the empty list says how to make one');
	await closeMoves(pa);
	await pa.locator('.tp-toast--undo:not([inert]) .tp-toast-action', { hasText: 'Undo' }).first().click();
	await h.eventually(() => files(pa), (f) => f[0]?.name === 'Low pass.move.json', 'Undo brings it back');
	await pa.evaluate(() => {
		const bytes = new TextEncoder().encode('{"format":"tp-camera-move","version":1,"position":[{"t":0,"v":[1e999,0,0],"i":"linear"}],"rotation":[]}');
		return window.__tp.test.v1.explorer.addItemFromBytes(bytes.buffer, 'Broken.move.json').then(() => {});
	});
	const before = (await state(pa)).shots.length;
	await openMoves(pa);
	await pa.locator('[data-use="Broken"]').click();
	await h.eventually(() => pa.getByText(/not a camera move the app can use/).count(), (n) => n > 0, 'a broken file is refused in words');
	h.check((await state(pa)).shots.length === before, 'and nothing was made');
	await closeMoves(pa);

	console.log('\n=== 6. a shot list plays it ===');
	const story = await pa.evaluate(async () => {
		const S = window.__tp.test.v1;
		const r = await S.aiTools.executeAiTool('create_sequence', { name: 'Told', shots: { cast: [{ id: 'hero', from: 'Hero' }], beats: [{ duration: 4, camera: { on: 'hero', move: 'saved: Low pass' } }] } });
		return JSON.stringify(r);
	});
	h.check(/saved move Low pass/.test(story), `the beat says it plays the saved move (${story.slice(0, 200)})`);

	console.log('\n=== 7. a phone ===');
	const P = await h.setupPage(browser, 'P', { context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } });
	await P.page.evaluate(async () => {
		const S = window.__tp.test.v1;
		const key = (t, z) => ({ t, v: [0, 1, z], i: 'bezier' });
		const text = JSON.stringify({ format: 'tp-camera-move', version: 1, seconds: 3, position: [key(0, 5), key(1, 3)], rotation: [{ t: 0, v: [0, 0, 0, 1], i: 'linear' }], fov: 50 });
		await S.explorer.addItemFromBytes(new TextEncoder().encode(text).buffer, 'A move with quite a long name that has to be cut short.move.json');
		S.timelineClose.set(false);
	});
	await openMoves(P.page);
	await P.page.locator('#camera-move-mine').waitFor({ state: 'visible', timeout: 15000 });
	const sizes = await P.page.evaluate(() => [...document.querySelectorAll('.cm-mine button')].map((b) => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, left: r.left, right: r.right }; }));
	h.check(sizes.length === 3 && sizes.every((s) => s.h >= 44 && s.w >= 44 && s.left >= 0 && s.right <= 390), `use, rename and delete are finger sized and inside the screen (${sizes.map((s) => Math.round(s.w) + 'x' + Math.round(s.h)).join(', ')})`);
	const { AxeBuilder } = require('@axe-core/playwright');
	const axe = await new AxeBuilder({ page: P.page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include('#camera-move').analyze();
	const bad = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
	h.check(!bad.length, `axe: nothing serious in the dialog (${bad.map((v) => v.id).join(', ') || 'none'})`);
	await h.finish(browser);
});
