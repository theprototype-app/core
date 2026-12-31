// CLIPS FOR AN ANIMAL ON FOUR LEGS (2.8.0, A4), by the AI tool and by the object menu, with a second person in the session:
//   1. a plain dog-like body is built from vertices and gets its bones from landmarks; both people have it;
//   2. animate_parts {action: "creature"} makes nine clips and the Animation states graph; both people have them, it idles;
//   3. moved at the walk speed the answer gave, it walks: the paws lift, on both screens;
//   4. ONE undo takes clips and states away for both; Redo brings them back;
//   5. a pose of the same name made by somebody else is not replaced unasked;
//   6. the Animations window and action list: what fits it, one movement alone, all as a cat; a crate has no such row;
//   7. a person who joins late has the clips and the states.
// Counterfactual: before this branch `creature` is an unknown action and the menu has no such row.
// Run: APP_URL='https://localhost:7341/' node tests/e2e/connector-creature-clips.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { birdMesh } = require('./lib/birdFixture.cjs');
const short = (v, n = 260) => JSON.stringify(v ?? null).slice(0, n);
const NAMES = ['Idle', 'Walk', 'Run', 'Sprint', 'SitDown', 'Sit', 'StandUp', 'Howl', 'SitHowl'];

const vertices = [], faces = [];
/** a tube through points [x, y, z, radius], closed at both ends */
function tube(points, around = 10) {
	const at = vertices.length;
	points.forEach(([x, y, z, r], i) => {
		const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
		const d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(...d) || 1, up = [-d[1] / l, d[0] / l];
		for (let k = 0; k < around; k++) { const t = (k / around) * Math.PI * 2; vertices.push([x + up[0] * Math.cos(t) * r, y + up[1] * Math.cos(t) * r, z + Math.sin(t) * r]); }
	});
	for (let i = 0; i + 1 < points.length; i++) for (let k = 0; k < around; k++) { const n = (k + 1) % around, q = at + i * around; faces.push([q + k, q + n, q + around + n, q + around + k]); }
	const end = at + (points.length - 1) * around;
	vertices.push(points[0].slice(0, 3), points[points.length - 1].slice(0, 3));
	for (let k = 0; k < around; k++) { const n = (k + 1) % around; faces.push([vertices.length - 2, at + n, at + k], [vertices.length - 1, end + k, end + n]); }
}
tube([[-0.38, 0.14, 0, 0.012], [-0.36, 0.22, 0, 0.018], [-0.32, 0.3, 0, 0.022], [-0.24, 0.35, 0, 0.05], [-0.16, 0.32, 0, 0.085], [-0.05, 0.31, 0, 0.09], [0.08, 0.3, 0, 0.1], [0.16, 0.32, 0, 0.09], [0.25, 0.41, 0, 0.06], [0.33, 0.46, 0, 0.055], [0.4, 0.45, 0, 0.035], [0.46, 0.44, 0, 0.02]]);
for (const z of [-1, 1]) {
	tube([[0.15, 0.33, 0.044 * z, 0.04], [0.112, 0.232, 0.052 * z, 0.03], [0.135, 0.12, 0.049 * z, 0.018], [0.137, 0.03, 0.048 * z, 0.02], [0.18, 0.016, 0.048 * z, 0.014]]);
	tube([[-0.18, 0.338, 0.04 * z, 0.05], [-0.128, 0.246, 0.054 * z, 0.035], [-0.226, 0.136, 0.05 * z, 0.018], [-0.2, 0.03, 0.048 * z, 0.02], [-0.155, 0.016, 0.048 * z, 0.014]]);
}
const LANDMARKS = {
	nose: [0.46, 0.44, 0], skull: [0.33, 0.47, 0], earBase: [0.32, 0.5, -0.03], earTip: [0.31, 0.57, -0.04], neckBase: [0.185, 0.38, 0],
	shoulder: [0.15, 0.33, -0.044], elbow: [0.112, 0.232, -0.052], wrist: [0.135, 0.12, -0.049], frontPaw: [0.137, 0.03, -0.048], frontToe: [0.18, 0.012, -0.048],
	hip: [-0.18, 0.338, -0.04], knee: [-0.128, 0.246, -0.054], hock: [-0.226, 0.136, -0.05], hindPaw: [-0.2, 0.03, -0.048], hindToe: [-0.155, 0.012, -0.048],
	tail: [[-0.24, 0.36, 0], [-0.32, 0.3, 0], [-0.36, 0.22, 0], [-0.38, 0.14, 0]]
};

/** bones, clips and states of the object on one page */
const facts = (page, uuid) =>
	page.evaluate(
		(u) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g?.getObjectByProperty('uuid', u);
					if (!o) return r(null);
					let bones = 0;
					o.traverse((n) => n.isBone && bones++);
					r({ bones, clips: window.__tp.test.v1.animatedImports.clipInfo(u).map((c) => c.name), refs: (o.userData.clipRefs ?? []).length, states: (o.userData.animGraph?.states ?? []).map((s) => s.id) });
				})()
			),
		uuid
	);
const all = (f) => NAMES.every((n) => f?.clips.includes(n)) && f.refs === 9 && f.states.length === 6;
const none = (f) => f?.bones > 20 && f.refs === 0 && f.states.length === 0 && !f.clips.includes('Walk');

/** how high each paw gets above the model's floor over `ms`, with the model moved forward at `speed` on this page alone (0 = it stands) */
const paws = (page, uuid, speed, ms) =>
	page.evaluate(
		({ uuid, speed, ms }) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g.getObjectByProperty('uuid', uuid), p = new (window.__tp.test.v1.THREE).Vector3();
					const names = ['FToeL', 'FToeR', 'HToeL', 'HToeR'], feet = names.map((n) => o.getObjectByName(n));
					const x0 = o.position.x, t0 = performance.now(), low = [9, 9, 9, 9], high = [-9, -9, -9, -9];
					const step = () => {
						const t = performance.now() - t0;
						o.position.x = x0 + (speed * t) / 1000;
						o.updateMatrixWorld(true);
						if (t > 800) feet.forEach((f, i) => { const y = o.worldToLocal(f.getWorldPosition(p)).y; low[i] = Math.min(low[i], y); high[i] = Math.max(high[i], y); });
						if (t < ms) return requestAnimationFrame(step);
						o.position.x = x0;
						r(high.map((v, i) => Math.round((v - low[i]) * 1000) / 1000));
					};
					step();
				})()
			),
		{ uuid, speed, ms }
	);

const BIRD_CLIPS = ['Idle', 'Walk', 'Run', 'TakeOff', 'Fly', 'Glide', 'Land', 'Peck'];

/** how far a bone's tip travels up and down in the model's own space over `ms` (m) */
const travel = (page, uuid, bone, ms) =>
	page.evaluate(
		({ uuid, bone, ms }) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g.getObjectByProperty('uuid', uuid), p = new (window.__tp.test.v1.THREE).Vector3(), b = o.getObjectByName(bone);
					if (!b) return r(-1);
					const t0 = performance.now();
					let low = 9, high = -9;
					const step = () => {
						o.updateMatrixWorld(true);
						const y = o.worldToLocal(b.getWorldPosition(p)).y;
						low = Math.min(low, y); high = Math.max(high, y);
						if (performance.now() - t0 < ms) return requestAnimationFrame(step);
						r(Math.round((high - low) * 1000) / 1000);
					};
					step();
				})()
			),
		{ uuid, bone, ms }
	);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const both = [[A.page, 'A'], [B.page, 'B']];
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(A.page, [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'], lastUsed: Date.now() }]);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const ex = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, 120000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};
	const said = (r) => String(r?.error?.message ?? r?.error ?? '');

	console.log('\n=== 1. an animal with bones, for both ===');
	const made = await ex('create_mesh', { name: 'Dog', vertices, faces, color: '#8a6a4a', smooth: true });
	const uuid = made?.created?.[0]?.uuid ?? '';
	h.check(!!uuid, '1. the body: ' + short(made, 160));
	const early = await ex('animate_parts', { action: 'creature', object: uuid });
	h.check(/no skeleton yet/.test(said(early)), '1. without bones it is refused in words: ' + said(early).slice(0, 160));
	const boned = await ex('create_bones', { object: uuid, space: 'world', landmarks: LANDMARKS });
	h.check(boned?.ok === true, '1. bones from landmarks: ' + short(boned, 200));
	for (const [p, who] of both) await h.eventually(() => facts(p, uuid), (f) => f?.bones === boned?.bones?.length, '1. ' + who + ' has the bones', 30000);

	console.log('\n=== 2. the clips and the states ===');
	const got = await ex('animate_parts', { action: 'creature', object: 'Dog' });
	h.check(got?.ok === true && NAMES.every((n) => got.clips.includes(n)) && got.speeds.walk < got.speeds.run && got.speeds.run < got.speeds.sprint && !got.warning, '2. creature: ' + short(got, 500));
	for (const [p, who] of both) await h.eventually(() => facts(p, uuid), all, '2. ' + who + ' has nine clips and six states', 30000);

	console.log('\n=== 3. it walks when it moves ===');
	for (const [p, who] of both) {
		const still = await paws(p, uuid, 0, 2000), walk = await paws(p, uuid, got.speeds.walk, 3200);
		h.check(walk.every((v) => v > 0.02), '3. ' + who + ': every paw lifts while it walks (m): ' + walk.join(', '));
		h.check(still.filter((v) => v < 0.01).length >= 2, '3. ' + who + ': and most stay down while it stands: ' + still.join(', '));
	}

	console.log('\n=== 4. one undo step, for both ===');
	const undone = await ex('history', { action: 'undo' });
	for (const [p, who] of both) await h.eventually(() => facts(p, uuid), none, '4. ' + who + ': one undo takes clips and states: ' + short(undone, 100), 20000);
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	for (const [p, who] of both) await h.eventually(() => facts(p, uuid), all, '4. ' + who + ': Redo brings them back', 20000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => facts(A.page, uuid), none, '4. and off again', 20000);

	console.log('\n=== 5. somebody else\'s clip of that name ===');
	const mine = await ex('animate_parts', { object: uuid, clip: 'Walk', tracks: [{ part: 'Head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 20, 0] }] }] });
	h.check(mine?.ok === true, '5. a clip called Walk of its own: ' + short(mine, 120));
	const held = await ex('animate_parts', { action: 'creature', object: uuid });
	h.check(/already plays clips with these names \(Walk\)/.test(said(held)), '5. is not replaced unasked: ' + said(held).slice(0, 180));
	h.check((await facts(A.page, uuid))?.refs === 1, '5. and nothing changed');

	console.log('\n=== 6. the Animations window ===');
	const menu = (id) => A.page.evaluate((u) => {
		const m = window.__tp.test.v1.objectMenu;
		return m.flattenMenuItems(m.buildObjectMenuItems(u)).filter((i) => i.label === 'Animations…').map((i) => [...i.path, i.label].join(' > '));
	}, id);
	h.check((await menu(uuid)).join() === 'Character > Animations…', '6. the menu row');
	const box = (await ex('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [3, 0.5, 0] }] }))?.created?.[0]?.uuid;
	h.check(!!box && (await menu(box)).length === 0, '6. a crate has no such row');
	const list = await ex('animate_parts', { action: 'list', object: uuid });
	h.check(list?.figure === 'Four legs' && list.moves.some((m) => m.clip === 'Run' && m.label === 'Trot' && m.use?.action === 'creature') && list.moves.some((m) => m.clip === 'Walk' && m.onIt), '6. action list: ' + short(list, 300));
	h.check(!list?.moves?.some((m) => /pack|Avatar/.test(m.source)), '6. and no human movements for an animal');
	const found = await ex('animate_parts', { action: 'list', object: uuid, clip: 'trot' });
	h.check(found?.moves?.length === 1, '6. clip = words to look for');
	const one = await ex('animate_parts', { action: 'creature', object: uuid, clip: 'Run' });
	h.check(one?.ok === true && one.clip === 'Run', '6. one movement by the tool: ' + short(one, 160));
	for (const [p, who] of both) await h.eventually(() => facts(p, uuid), (f) => f?.refs === 2 && f.clips.includes('Run') && f.states.length === 0, '6. ' + who + ': just that one, no states', 20000);
	await A.page.evaluate(() => localStorage.setItem('animations:layout', '{"place":"page"}')); // the big page; the row has its own suite (animations-row)
	await A.page.evaluate((u) => window.__tp.test.v1.characterUi.openAnimations({ targets: [u] }), uuid);
	await A.page.locator('#animations-animal').getByText('Cat', { exact: true }).click();
	await A.page.waitForSelector('[data-move="made:Sprint"]', { timeout: 20000 });
	await A.page.click('[data-move="made:Sprint"]');
	const ink = () => A.page.evaluate(() => { const c = document.querySelector('#animations-stage'); if (!c?.width) return 0; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 40; return n / (d.length / 4); });
	await h.eventually(ink, (n) => n > 0.01, '6. the gallop is shown on this animal before it has it', 20000);
	if (process.env.SHOTS) await A.page.screenshot({ path: process.env.SHOTS + '/animal.png' });
	h.check((await facts(A.page, uuid)).refs === 2, '6. and looking wrote nothing');
	await A.page.click('#animations-all');
	for (const [p, who] of both) await h.eventually(() => facts(p, uuid), all, '6. ' + who + ': Use all makes them, in place of the old Walk', 30000);
	h.check(await h.toastShown(A.page, /like a cat/), '6. and says which animal it moves like');
	await A.page.evaluate(() => window.__tp.test.v1.characterUi.animationsRequest.set(null));
	// the row, on a phone's width: Use all is in reach, Moves like is under View
	const view = A.page.viewportSize();
	await A.page.setViewportSize({ width: 393, height: 852 });
	await A.page.evaluate((u) => { localStorage.removeItem('animations:layout'); window.__tp.test.v1.characterUi.openAnimations({ targets: [u] }); }, uuid);
	await A.page.waitForSelector('[data-move="own:Walk"]', { state: 'attached', timeout: 20000 });
	const edge = await A.page.evaluate(() => [...document.querySelectorAll('#animations-window .aw-top button, #animations-find')].map((e) => Math.round(e.getBoundingClientRect().right)));
	h.check((await A.page.locator('#animations-all').count()) === 1 && edge.every((x) => x > 0 && x <= 393), '6. the row holds Use all and every control on a phone: ' + edge.join(', '));
	if (process.env.SHOTS) await A.page.screenshot({ path: process.env.SHOTS + '/row-animal-phone.png' });
	await A.page.click('#animations-view');
	h.check((await A.page.locator('#animations-view-options #animations-animal').count()) === 1, '6. and Moves like is under View');
	await A.page.evaluate(() => window.__tp.test.v1.characterUi.animationsRequest.set(null));
	await A.page.setViewportSize(view);
	const odd = await ex('animate_parts', { action: 'creature', object: uuid, animal: 'horse', reset: true });
	h.check(!odd?.ok && /wolf/.test(said(odd)), '6. an animal it does not know is refused: ' + said(odd).slice(0, 160));
	const again = await ex('animate_parts', { action: 'creature', object: uuid });
	h.check(/reset: true/.test(said(again)), '6. a second call without reset is refused, its own clips too: ' + said(again).slice(0, 160));

	console.log('\n=== 6b. taken by somebody while the clips are being made ===');
	const refsNow = () => A.page.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(JSON.stringify(g.getObjectByProperty('uuid', u).userData.clipRefs)))()), uuid);
	await A.page.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => { g.getObjectByProperty('uuid', u).scale.setScalar(1.5); r(true); })()), uuid);
	const graphNow = () => A.page.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(JSON.stringify(g.getObjectByProperty('uuid', u).userData.animGraph)))()), uuid);
	const kept = await refsNow(), states = await graphNow();
	// lock it as another peer when the first clip file is hashed: after the first check, before the write
	await A.page.evaluate((u) => {
		const real = crypto.subtle.digest.bind(crypto.subtle);
		window.__takenAt = 0;
		window.__digest = () => delete crypto.subtle.digest;
		crypto.subtle.digest = (how, bytes) => {
			if (!window.__takenAt && bytes.byteLength > 5000) { window.__takenAt = bytes.byteLength; window.__tp.test.v1.lockedObjects.update((x) => [...x, ['somebody', u]]); }
			return real(how, bytes);
		};
	}, uuid);
	const taken = await ex('animate_parts', { action: 'creature', object: uuid, reset: true });
	const takenAt = await A.page.evaluate(() => { window.__digest(); window.__tp.test.v1.lockedObjects.update((x) => x.filter((l) => l[0] !== 'somebody')); return window.__takenAt; });
	h.check(takenAt > 0, '6b. it was taken after the work began (a clip file of ' + takenAt + ' bytes)');
	h.check(/edited by another peer/.test(said(taken)) && (await refsNow()) === kept && (await graphNow()) === states, '6b. nothing is written on it: ' + said(taken).slice(0, 120));
	const freed = await ex('animate_parts', { action: 'creature', object: uuid, reset: true });
	h.check(freed?.ok === true && (await graphNow()) !== states, '6b. free again, the same call writes (counterfactual), at the new size: ' + short(freed?.speeds ?? freed));

	console.log('\n=== 6c. a mirrored model ===');
	await A.page.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => { g.getObjectByProperty('uuid', u).scale.set(1, -1, 1); r(true); })()), uuid);
	const mirrored = await ex('animate_parts', { action: 'creature', object: uuid, reset: true });
	h.check(mirrored?.ok === true && mirrored.speeds.walk > 0 && mirrored.speeds.walk < mirrored.speeds.run, '6c. speeds stay above zero: ' + short(mirrored?.speeds ?? mirrored));
	await A.page.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => { g.getObjectByProperty('uuid', u).scale.setScalar(1); r(true); })()), uuid);

	console.log('\n=== 7. a late joiner ===');
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await h.eventually(() => facts(C.page, uuid), all, '7. has the clips and the states', 60000);
	const late = await paws(C.page, uuid, got.speeds.walk, 3200);
	h.check(late.every((v) => v > 0.02), '7. and it walks there: ' + late.join(', '));

	console.log('\n=== 8. a bird: the guess, its bones and its own movements ===');
	const egg = await ex('create_mesh', { name: 'Gull', ...birdMesh(), color: '#d8d8d0', position: [2, 0, 0] });
	const gull = egg?.created?.[0]?.uuid ?? '';
	h.check(!!gull, '8. the body: ' + short(egg, 160));
	const seen = await ex('create_bones', { object: gull, guess: true });
	h.check(seen?.ok === true && seen.kind === 'bird' && Array.isArray(seen.landmarks?.wingTip) && Array.isArray(seen.landmarks?.hock) && !seen.landmarks.shoulder, '8. guess: true sees a bird and answers its points: ' + short({ kind: seen?.kind, unsure: seen?.unsure, error: seen?.error }, 300));
	h.check((await facts(A.page, gull))?.bones === 0, '8. and changed nothing');
	const winged = await ex('create_bones', { object: gull, landmarks: seen?.landmarks ?? {} });
	h.check(winged?.ok === true && ['WingUpperL', 'WingHandR', 'LegLowerL', 'Neck3'].every((n) => winged.bones?.some((b) => (b.name ?? b) === n)), '8. bones from the bird landmarks: ' + short(winged?.bones ?? winged, 400));
	for (const [p, who] of both) await h.eventually(() => facts(p, gull), (f) => f?.bones === winged?.bones?.length, '8. ' + who + ' has the bird bones', 30000);
	const calm = await travel(B.page, gull, 'WingHandL', 1500);
	const beat = await ex('animate_parts', { action: 'creature', object: gull, clip: 'Fly' });
	h.check(beat?.ok === true, '8. one movement first, no states: Fly: ' + short(beat, 160));
	const beats = [];
	for (const [p] of both) beats.push(await travel(p, gull, 'WingHandL', 2500));
	h.check(calm >= 0 && calm < 0.05 && beats.every((v) => v > 0.1), '8. the wing beats for both, and was still while the bird stood (m): ' + beats.join(', ') + ' after ' + calm);
	const flown = await ex('animate_parts', { action: 'creature', object: 'Gull', reset: true });
	h.check(flown?.ok === true && flown.animal === 'bird' && BIRD_CLIPS.every((n) => flown.clips.includes(n)) && flown.speeds.walk > 0 && flown.speeds.walk < flown.speeds.run && 'fly' in (flown.params ?? {}), '8. then all of them, no animal given: its bones say bird: ' + short({ animal: flown?.animal, clips: flown?.clips, speeds: flown?.speeds, warning: flown?.warning, error: flown?.error }, 400));
	for (const [p, who] of both) await h.eventually(() => facts(p, gull), (f) => BIRD_CLIPS.every((n) => f?.clips.includes(n)) && f.states.length > 0, '8. ' + who + ' has the bird clips and states', 30000);
	const wrong = await ex('animate_parts', { action: 'creature', object: uuid, animal: 'bird', reset: true });
	h.check(!wrong?.ok && /bird clips/.test(said(wrong)), '8. the dog cannot take the bird clips (counterfactual): ' + said(wrong).slice(0, 160));

	await h.finish(browser);
});
