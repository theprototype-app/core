// CAMERA MOVE, the Timeline's one-press shot:
//   1. with no sequence, Camera move ▸ Orbit on the selected box makes a sequence, a camera, a camera shot and its two
//      property tracks; a peer gets all of it, and the played camera really goes round (distance, level, back home)
//   2. one undo takes the camera and the sequence away on both sides; redo brings them back
//   3. a second move lands at the playhead of the same sequence, with a camera of its own, and the sequence grows
//   4. Follow on a box that moves in the sequence keeps its offset; on one that does not, the camera is tied to it,
//      without swinging when it turns; with nothing selected Follow is off
//   5. on a phone the dialog fits, its buttons are finger sized, and axe finds nothing serious
// Run: APP_URL=https://localhost:<port>/ npm run e2e -- camera-move
const h = require('./helpers.cjs');

const state = (page) =>
	page.evaluate(() => {
		const S = window.__tp.test.v1;
		let all, active, group;
		S.sequences.sequences.subscribe((v) => (all = v))();
		S.sequences.activeSequence.subscribe((v) => (active = v))();
		S.objectsGroup.subscribe((v) => (group = v))();
		const cams = group.children.filter((o) => o.userData?.camera).map((o) => ({ uuid: o.uuid, name: o.name, p: o.position.toArray(), constraints: o.userData.constraints ?? null }));
		const list = Object.values(all);
		const seq = all[active] ?? list[0] ?? null;
		const shots = (seq?.tracks ?? []).filter((t) => t.kind === 'camera').flatMap((t) => t.items).sort((a, b) => a.t - b.t);
		return { count: list.length, id: seq?.id ?? null, duration: seq?.duration ?? 0, shots, props: (seq?.tracks ?? []).filter((t) => t.kind === 'prop').map((t) => ({ target: t.target, path: t.path, keys: t.keys })), cams };
	});

const addBox = (page, name, at) =>
	page.evaluate(
		async ({ name, at }) => {
			const S = window.__tp.test.v1;
			let g;
			S.objectsGroup.subscribe((v) => (g = v))();
			const before = new Set(g.children.map((o) => o.uuid));
			S.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 300));
			const o = g.children.find((x) => !before.has(x.uuid));
			o.name = name;
			o.position.set(...at);
			o.updateMatrixWorld(true);
			return o.uuid;
		},
		{ name, at }
	);
const select = (page, uuid) => page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), uuid);

/** where the shot's camera is at `t`, as the Timeline poses it */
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
			return { p: [e[12], e[13], e[14]], back: [e[8], e[9], e[10]], rightY: e[1] };
		},
		{ seq, cam, t }
	);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const len = (a) => Math.hypot(...a);

async function open(page) {
	await page.locator('#timeline-camera-move').click();
	await page.locator('#camera-move').waitFor({ state: 'visible', timeout: 30000 });
}
async function move(page, id) {
	await open(page);
	await page.locator('#camera-move-' + id).click();
	await page.locator('#camera-move').waitFor({ state: 'detached', timeout: 30000 });
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 1280, height: 800 } } });
	await h.connect(A, B);
	const pa = A.page;
	const pb = B.page;
	const box = await addBox(pa, 'Hero', [2, 0.5, -1]);
	await select(pa, box);
	await pa.evaluate(() => window.__tp.test.v1.timelineClose.set(false));

	console.log('\n=== 1. Orbit makes the sequence ===');
	h.check((await state(pa)).count === 0, 'premise: the scene has no sequence');
	await open(pa);
	h.check((await pa.locator('#camera-move').innerText()).includes('Hero'), 'the dialog names what it frames');
	const length = pa.locator('#camera-move-length');
	await length.click();
	await length.press('ControlOrMeta+a');
	await length.type('4');
	await length.press('Enter');
	await pa.locator('#camera-move-orbit').click();
	const one = await h.eventually(() => state(pa), (s) => s.shots.length === 1 && s.cams.length === 1, 'one press makes a sequence with one shot and its camera');
	const s1 = one ?? (await state(pa));
	const cam = s1.cams[0]?.uuid;
	h.check(s1.duration === 4 && s1.shots[0]?.dur === 4 && s1.shots[0]?.camera === cam, `the shot and the sequence are the 4 s asked for (${s1.duration}, ${s1.shots[0]?.dur})`);
	h.check(s1.props.length === 2 && s1.props.every((p) => p.target === cam), 'the move is two property tracks on that camera');
	await h.eventually(() => state(pb), (s) => s.shots[0]?.camera === cam && s.props.length === 2 && s.cams.some((c) => c.uuid === cam), 'the peer has the sequence and the camera');
	const centre = [2, 0.5, -1];
	const poses = [];
	for (let i = 0; i <= 16; i++) poses.push(await poseAt(pa, s1.id, cam, Math.min(3.999, i / 4)));
	const d0 = len(sub(poses[0].p, centre));
	h.check(poses.every((q) => Math.abs(len(sub(q.p, centre)) / d0 - 1) < 0.01), 'the camera keeps its distance all the way round');
	h.check(poses.every((q) => Math.abs(q.rightY) < 0.01), 'the camera stays level');
	h.check(poses.every((q) => { const d = sub(q.p, centre); return (d[0] * q.back[0] + d[1] * q.back[1] + d[2] * q.back[2]) / len(d) > 0.999; }), 'the camera looks at the box');
	h.check(len(sub(poses[8].p, poses[0].p)) > d0, 'halfway it is on the other side');
	h.check(len(sub(poses[16].p, poses[0].p)) < 0.05, 'it ends where it began');
	const peerPose = await poseAt(pb, s1.id, cam, 1);
	h.check(len(sub(peerPose.p, poses[4].p)) < 0.01, 'the peer plays the same pose');

	console.log('\n=== 2. one undo step ===');
	await pa.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => state(pa), (s) => s.count === 0 && s.cams.length === 0, 'one undo takes the sequence and the camera away');
	await h.eventually(() => state(pb), (s) => s.count === 0 && s.cams.length === 0, 'and on the peer');
	await pa.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(() => state(pa), (s) => s.shots.length === 1 && s.cams.length === 1, 'redo brings them back');
	await h.eventually(() => state(pb), (s) => s.shots.length === 1 && s.cams.length === 1, 'and on the peer');

	console.log('\n=== 3. the next move goes at the playhead ===');
	await pa.evaluate((id) => {
		const S = window.__tp.test.v1;
		S.sequences.activeSequence.set(id);
		S.sequencePlayer.scrubSequence(id, 3);
	}, s1.id);
	await select(pa, box);
	await move(pa, 'push-in');
	const s3 = await state(pa);
	h.check(s3.count === 1 && s3.shots.length === 2 && Math.abs(s3.shots[1].t - 3) < 0.05, `the second shot starts at the playhead (${s3.shots[1]?.t})`);
	h.check(s3.shots[1]?.camera !== cam && s3.cams.length === 2, 'it has a camera of its own');
	h.check(Math.abs(s3.duration - 8) < 0.05, `the sequence grew to hold it (${s3.duration})`);
	const near = await poseAt(pa, s3.id, s3.shots[1].camera, 7.9);
	const far = await poseAt(pa, s3.id, s3.shots[1].camera, 3);
	h.check(len(sub(near.p, centre)) < len(sub(far.p, centre)) * 0.75, 'Push in ends nearer');

	console.log('\n=== 4. Follow ===');
	const free = await addBox(pa, 'Free', [-3, 0.5, 2]);
	await pa.evaluate(
		({ id, box }) => {
			const q = window.__tp.test.v1.sequences;
			q.updateSequence(id, { duration: 20 });
			const tr = q.addPropTrack(id, { target: box, path: 'position', type: 'vec3', t: 8, value: [2, 0.5, -1] });
			const keys = q.sequenceOf(id).tracks.find((t) => t.id === tr).keys;
			q.updateTrack(id, tr, { keys: [...keys, { t: 12, v: [8, 0.5, 3] }] });
			window.__tp.test.v1.sequencePlayer.scrubSequence(id, 8);
		},
		{ id: s1.id, box }
	);
	await select(pa, box);
	await move(pa, 'follow');
	const s4 = await state(pa);
	const follow = s4.shots.find((x) => Math.abs(x.t - 8) < 0.05);
	h.check(!!follow, 'the Follow shot is at 8 s');
	const offsets = [];
	for (const t of [8, 9, 10, 11.5]) {
		const q = await poseAt(pa, s1.id, follow.camera, t);
		const at = await poseAt(pa, s1.id, box, t);
		offsets.push(sub(q.p, at.p));
	}
	h.check(offsets.every((o) => len(sub(o, offsets[0])) < 0.05), 'the camera keeps its offset from the moving box');
	await select(pa, free);
	await move(pa, 'follow');
	const tied = (await state(pa)).cams.find((c) => c.constraints?.some((k) => k.world && k.target?.uuid === free));
	h.check(!!tied, 'a box with no motion in the sequence gets a camera tied to it');
	await pa.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', u);
		o.position.x += 4;
		o.rotation.y = 1.5;
	}, free);
	await h.eventually(() => state(pa), (s) => { const c = s.cams.find((x) => x.uuid === tied?.uuid); return !!c && len(sub(c.p, [tied.p[0] + 4, tied.p[1], tied.p[2]])) < 0.05; }, 'it travels with the box and does not swing when the box turns');
	await pa.evaluate(() => { const S = window.__tp.test.v1; S.selectedObjects.set([]); S.selectedObject.set(null); });
	await open(pa);
	h.check(await pa.locator('#camera-move-follow').isDisabled(), 'with nothing selected Follow is off');
	h.check((await pa.locator('#camera-move-orbit').isEnabled()) && (await pa.locator('#camera-move').innerText()).includes('whole scene'), 'the other moves frame the whole scene');
	await pa.keyboard.press('Escape');
	await pa.locator('#camera-move').waitFor({ state: 'detached', timeout: 15000 });
	// the same reading of the selection (a list of ids) feeds the Add track menu
	await select(pa, free);
	await pa.locator('#timeline-add-track').click();
	h.check(await pa.getByText(/^Animate a property of /).isVisible(), 'the Add track menu offers the selected object’s properties');
	await pa.keyboard.press('Escape');

	console.log('\n=== 5. a phone ===');
	const P = await h.setupPage(browser, 'P', { context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } });
	await P.page.evaluate(() => window.__tp.test.v1.timelineClose.set(false));
	await open(P.page);
	const sizes = await P.page.evaluate(() => [...document.querySelectorAll('.cm-moves button')].map((b) => { const r = b.getBoundingClientRect(); return { h: r.height, left: r.left, right: r.right }; }));
	h.check(sizes.length === 5 && sizes.every((s) => s.h >= 44 && s.left >= 0 && s.right <= 390), `five finger-sized buttons inside the screen (${sizes.map((s) => Math.round(s.h)).join(', ')})`);
	const { AxeBuilder } = require('@axe-core/playwright');
	const axe = await new AxeBuilder({ page: P.page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include('#camera-move').analyze();
	const bad = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
	h.check(!bad.length, `axe: nothing serious in the dialog (${bad.map((v) => v.id).join(', ') || 'none'})`);
	await h.finish(browser);
});
