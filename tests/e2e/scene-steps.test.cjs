// 2.0 scene steps (PLAN-2.0 W2, FORM-11 / 12 / 14 / 15): four old shapes that the app used to read at run time are
// upgraded once, where a file is opened (src/lib/format/sceneSteps.js, steps U03-U06 of format/upgrades.js):
//   1. U03 a spot light's aim point (userData.spotTarget) -> its rotation
//   2. U04 a v1 animation ({from, to, bezier} per track, no clips) -> a clip set with two keys per track
//   3. U05 a file that does not say whether the default walker is on -> `physics.play.walker: false` written out
//   4. U06 a building block whose collider was told from its NAME -> the collider hint stamped on the object
// Each section opens the step's hand-made file (tests/fixtures/scene-steps) in the real app, reads the live scene,
// saves, and reads the saved file. Section 5 is THE TWO-VERSION CHECK (OLD_APP_URL = an older release, the compat
// pass; this lane ran it against v1.96): the older build opens the four files this build saves and shows the same
// aim, motion, Play and colliders, and Play in the ORIGINAL walker file starts at the same eye height on both.
//
// The arithmetic of each step against the old reader's rule is vitest (tests/unit/sceneSteps.test.js). This suite
// is the app half: the door is on every way in, nothing downstream still needs the old shape.
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');

const OLD = process.env.OLD_APP_URL || '';
const bytesOf = (name) => Array.from(fs.readFileSync(path.join(__dirname, '../fixtures/scene-steps/' + name + '.tpscene')));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v) => {
	const l = Math.hypot(v[0], v[1], v[2]) || 1;
	return [v[0] / l, v[1] / l, v[2] / l];
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const fmt = (v) => '[' + v.map((n) => Number(n).toFixed(3)).join(', ') + ']';

/** open a scene file (its bytes) as the scene; returns the payload as the door handed it on */
const openFile = (page, bytes) =>
	page.evaluate(async (arr) => {
		const s = window.__tp.test.v1;
		const doc = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
		await s.sessions.applySession(doc, { backup: false });
		return JSON.parse(JSON.stringify(doc));
	}, bytes);
/** open a payload object as the scene */
const openPayload = (page, payload) =>
	page.evaluate(async (doc) => {
		let threw = null;
		try {
			await window.__tp.test.v1.sessions.applySession(doc, { backup: false });
		} catch (e) {
			threw = String(e?.message ?? e);
		}
		return threw;
	}, payload);
/** the scene as this build saves it */
const save = (page, name) => page.evaluate((n) => JSON.parse(JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload(n))), name);
/** the format minor the app under test writes; a missing constant fails the rows that compare with it */
const formatMinor = (page) => page.evaluate(() => window.__tp.test.v1.formatUpgrades.SESSION_FORMAT_MINOR);
const count = (page) =>
	page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return g?.children?.length ?? 0;
	});

/** every light of the scene: where it is, where it looks (world), what userData it kept */
const lights = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const out = {};
		g?.traverse((l) => {
			if (!l.isLight) return;
			l.updateWorldMatrix(true, false);
			const e = l.matrixWorld.elements;
			const len = Math.hypot(e[8], e[9], e[10]) || 1;
			out[l.name] = { pos: [e[12], e[13], e[14]], forward: [-e[8] / len, -e[9] / len, -e[10] / len], spotTarget: l.userData?.spotTarget ?? null, note: l.userData?.note ?? null };
		});
		return out;
	});
/** the animations store, plus 5 samples of every track of every clip */
const anims = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const ap = s.animationPreview;
		let map;
		ap.animations.subscribe((v) => (map = v))();
		const out = {};
		for (const [uuid, set] of Object.entries(map ?? {})) {
			out[uuid] = { active: set.active, clips: {} };
			for (const [id, clip] of Object.entries(set.clips ?? {})) {
				out[uuid].clips[id] = {
					duration: clip.duration,
					loop: clip.loop,
					tracks: clip.tracks.map((t) => ({ channel: t.channel, keys: t.keys.length, samples: [0, 0.25, 0.5, 0.75, 1].map((x) => ap.sampleTrack(t, x * clip.duration)) }))
				};
			}
		}
		return out;
	});
const play = (page) =>
	page.evaluate(() => window.__tp.test.v1.scenePhysics.scenePhysicsDebug()?.play ?? null);
/** per top-level object (and its children), in order: name + the collider kind the app infers */
const kinds = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const out = [];
		for (const top of [...(g?.children ?? [])].sort((a, b) => a.position.x - b.position.x))
			top.traverse((o) => {
				if (o.isMesh || o.isGroup) out.push(o.name + ':' + (s.colliderSpec?.inferredColliderKind ? s.colliderSpec.inferredColliderKind(o) : 'no-hook'));
			});
		return out;
	});
/** enter Play, let the player settle, read the eye and who drives it, leave Play */
async function playEye(page, walker = false) {
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await page.waitForTimeout(2500);
	// a walker that is expected takes a moment to take the player over on a busy machine: wait for it (15 s at most)
	if (walker)
		await page
			.waitForFunction(
				() => {
					let ctrl;
					window.__tp.test.v1.charController?.charControl?.subscribe((v) => (ctrl = v))();
					return ctrl?.sourceNodeId === 'default';
				},
				null,
				{ timeout: 15000 }
			)
			.then(() => page.waitForTimeout(1500))
			.catch(() => {});
	const read = () =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			let cam, ctrl;
			s.playerCam.subscribe((c) => (cam = c))();
			s.charController?.charControl?.subscribe((v) => (ctrl = v))();
			cam?.updateWorldMatrix?.(true, false);
			return { y: cam ? cam.matrixWorld.elements[13] : null, from: ctrl?.sourceNodeId ?? null };
		});
	// the player settles (the view eases in, a walker lands): read until two reads half a second apart agree, 12 s at most
	let eye = await read();
	for (let i = 0; i < 24; i++) {
		await page.waitForTimeout(500);
		const next = await read();
		const still = eye.y !== null && next.y !== null && Math.abs(next.y - eye.y) < 0.002;
		eye = next;
		if (still) break;
	}
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
	await page.waitForTimeout(600);
	return eye;
}

/** the aim point each old spot of the fixture kept (tests/fixtures/scene-steps/make.mjs) */
const AIMS = { Spot: [2, 0, -2], 'Rig spot': [-1, 0, 4], 'Down spot': [0, 0, 0] };
/** the collider kind per object of the blocks fixture, left to right (the Yard group stands at 0, its Stairs follow it),
 * as the NAME rule gave it before 2.0 */
const KINDS = ['Wedge:hull', 'Yard:null', 'Stairs:hull', 'Stairs:hull', 'Arch:trimesh', 'Corner:trimesh', 'Arch:trimesh', 'Wedge:box', 'Arch:sphere', 'Gate:null', 'Corner:trimesh'];
const aimsOk = (ls, tol = 1e-3) => Object.entries(AIMS).every(([name, point]) => ls[name] && Math.abs(dot(ls[name].forward, norm(sub(point, ls[name].pos))) - 1) < tol);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const p = A.page;
	const saved = {};

	// ---- 1. U03: a spot's aim point becomes its rotation ----------------------------------------
	console.log('\n=== 1. spot target ===');
	const spotDoc = await openFile(p, bytesOf('spot-target'));
	await h.eventually(() => count(p), (n) => n === 6, '1.0 premise: the spot file opens with its 6 objects', 30000);
	h.check(!/"spotTarget"/.test(JSON.stringify(spotDoc.objects.filter((r) => r.object.type !== 'PointLight'))), '1.1 the door hands the file on with no aim point on any spot');
	let ls = await lights(p);
	for (const [name, point] of Object.entries(AIMS)) {
		const l = ls[name];
		h.check(!!l && l.spotTarget === null, `1.2 ${name}: no userData.spotTarget on the live light`);
		h.check(!!l && Math.abs(dot(l.forward, norm(sub(point, l.pos))) - 1) < 1e-3, `1.3 ${name}: it aims where the old point was (${l ? fmt(l.forward) : 'missing'})`);
	}
	h.check(ls['Rig spot']?.note === 'kept', '1.4 the rest of its userData is kept');
	h.check(JSON.stringify(ls.Point?.spotTarget) === '[1,1,1]', '1.5 a light of another type that carries the key is left alone');
	// the frame loop places each target along the light's forward: a second later the aim is the same
	await p.waitForTimeout(1200);
	ls = await lights(p);
	h.check(aimsOk(ls), '1.6 a second of frames later every spot still aims there (nothing re-aims it)');
	saved.spot = await save(p, 'spot');
	const minor = await formatMinor(p);
	h.check(Number.isInteger(minor) && saved.spot.formatMinor === minor, `1.7 the save is stamped with the app's formatMinor ${minor} (${saved.spot.formatMinor})`);
	h.check((JSON.stringify(saved.spot).match(/"spotTarget"/g) ?? []).length === 1, '1.8 and holds the key only on the point light');
	h.check((await openPayload(p, saved.spot)) === null && aimsOk(await lights(p)), '1.9 save, open again: the same aim');

	// ---- 2. U04: a v1 animation becomes a clip set ------------------------------------------------
	console.log('\n=== 2. v1 animation ===');
	const animDoc = await openFile(p, bytesOf('anim-v1'));
	await h.eventually(() => count(p), (n) => n === 3, '2.0 premise: the animation file opens with its 3 objects', 30000);
	const [door, lift, lamp] = animDoc.objects.map((r) => r.object.uuid);
	let an = await anims(p);
	h.check(an[door]?.active === 'default' && an[door].clips.default?.tracks.length === 1 && an[door].clips.default.tracks[0].keys === 2, '2.1 the door: one clip "default", one track of two keys');
	h.check(an[door]?.clips.default.loop === 'pingpong' && an[door].clips.default.duration === 2, '2.2 with the length and loop the v1 animation had');
	h.check(an[lift]?.clips.default?.tracks.length === 2 && an[lift].clips.default.tracks.every((t) => t.keys === 2), '2.3 the lift: both tracks, two keys each');
	h.check(an[lamp]?.active === 'glow' && an[lamp].clips.glow?.tracks.every((t) => t.keys === 2), '2.4 the lamp: the v1 track left inside a clip set has its keys too');
	// v1 math from the same solver: from + (to - from) * bezier(phase)
	const v1 = await p.evaluate(() => {
		const ap = window.__tp.test.v1.animationPreview;
		const at = (from, to, bezier) => [0, 0.25, 0.5, 0.75, 1].map((x) => from + (to - from) * (bezier ? ap.cubicBezierEase(bezier, x) : x));
		return { door: at(0, 1.5708, [0.42, 0, 0.58, 1]), liftY: at(1, 5, [0.25, 0.1, 0.25, 1]), liftX: at(-2, 2, null), lamp: at(1, 2, [0, 0, 1, 1]) };
	});
	const near = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
	h.check(near(an[door].clips.default.tracks[0].samples, v1.door), `2.5 the door track samples to the v1 formula (${fmt(an[door].clips.default.tracks[0].samples)})`);
	h.check(near(an[lift].clips.default.tracks[0].samples, v1.liftY) && near(an[lift].clips.default.tracks[1].samples, v1.liftX), '2.6 so do both lift tracks');
	h.check(near(an[lamp].clips.glow.tracks[0].samples, v1.lamp), '2.7 and the lamp track');
	// it plays: the door turns
	const turned = await p.evaluate(async (uuid) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', uuid);
		const before = o.rotation.y;
		s.animationPreview.scrub(uuid, 1);
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		const mid = o.rotation.y;
		s.animationPreview.resetPreview();
		return { before, mid };
	}, door);
	h.check(Math.abs(turned.mid - turned.before - 1.5708 / 2) < 1e-3, `2.8 scrubbed to the middle, the door stands half way through its turn (${(turned.mid - turned.before).toFixed(4)})`);
	saved.anim = await save(p, 'anim');
	const savedAnim = JSON.stringify(saved.anim.animations);
	h.check(!/"from"|"bezier"/.test(savedAnim) && Object.values(saved.anim.animations).every((s) => s.clips), '2.9 the save holds clip sets only: no from, no bezier');
	h.check((await openPayload(p, saved.anim)) === null, '2.10 save, open again');
	const again = await anims(p);
	h.check(JSON.stringify(again) === JSON.stringify(an), '2.11 the same clips and the same samples');

	// ---- 3. U05: the walker says on or off --------------------------------------------------------
	console.log('\n=== 3. walker ===');
	const walkDoc = await openFile(p, bytesOf('walker-absent'));
	await h.eventually(() => count(p), (n) => n === 2, '3.0 premise: the walker file opens with its 2 objects', 30000);
	h.check(walkDoc.physics?.play?.walker === false, '3.1 the door hands the file on saying walker: false');
	let pl = await play(p);
	h.check(pl?.walker === false && pl.grounded === true && pl.feet === 'capsule', `3.2 the scene has the walker off, the rest as the file said (${JSON.stringify(pl)})`);
	const eyeNew = await playEye(p);
	h.check(eyeNew.from !== 'default', `3.3 Play: the default walker does not drive the player (${eyeNew.from})`);
	saved.walkOff = await save(p, 'walk-off');
	h.check(Number.isInteger(minor) && saved.walkOff.physics?.play?.walker === false && saved.walkOff.formatMinor === minor, `3.4 the save says walker: false, stamped formatMinor ${minor} (${saved.walkOff.formatMinor})`);
	h.check((await openPayload(p, saved.walkOff)) === null && (await play(p))?.walker === false, '3.5 save, open again: still off');
	// the person turns it on, then off: a boolean both ways
	await p.evaluate(() => window.__tp.test.v1.scenePhysics.setScenePhysics({ play: { walker: true } }));
	h.check((await play(p))?.walker === true, '3.6 switched on: true');
	const eyeOn = await playEye(p, true);
	h.check(eyeOn.from === 'default', `3.7 Play: now the default walker drives the player (${eyeOn.from})`);
	saved.walkOn = await save(p, 'walk-on');
	h.check(saved.walkOn.physics?.play?.walker === true, '3.8 the save says walker: true');
	await p.evaluate(() => window.__tp.test.v1.scenePhysics.setScenePhysics({ play: { walker: false } }));
	h.check((await save(p, 'x')).physics?.play?.walker === false, '3.9 switched off again: the save says false, not a missing key');
	// a new scene starts with it on
	const fresh = await p.evaluate(async () => {
		const s = window.__tp.test.v1;
		await s.sessions.applySession(s.sessions.emptySessionPayload('fresh'), { backup: false });
		return s.scenePhysics.scenePhysicsDebug().play.walker;
	});
	h.check(fresh === true, '3.10 a new scene starts with the walker on');
	// the wire, until protocol 2: an older build sends the key only when on
	const wire = await p.evaluate(() => {
		const s = window.__tp.test.v1;
		const now = () => s.scenePhysics.scenePhysicsDebug();
		s.scenePhysics.applyRemoteScenePhysics({ type: 'scenephysics', play: { interaction: 'grab', grounded: true, simOnPlay: false }, changedAt: now().changedAt + 5 });
		const off = now().play.walker;
		s.scenePhysics.applyRemoteScenePhysics({ type: 'scenephysics', play: { interaction: 'grab', grounded: true, simOnPlay: false, walker: true }, changedAt: now().changedAt + 5 });
		return { off, on: now().play.walker };
	});
	h.check(wire.off === false && wire.on === true, `3.11 an older peer's scene physics without the key means off, with it on (${JSON.stringify(wire)})`);

	// ---- 4. U06: a building block's collider is a hint, never its name ------------------------------
	console.log('\n=== 4. collider hint ===');
	await openFile(p, bytesOf('blocks-by-name'));
	await h.eventually(() => count(p), (n) => n === 10, '4.0 premise: the blocks file opens with its 10 objects', 30000);
	let ks = await kinds(p);
	h.check(JSON.stringify(ks) === JSON.stringify(KINDS), `4.1 every block infers the collider the name rule gave it (${ks.join(' ')})`);
	// rename every object: nothing changes
	await p.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		let i = 0;
		g.traverse((o) => {
			if (o !== g && (o.isMesh || o.isGroup)) o.userData.__was = o.name, (o.name = 'Thing ' + ++i);
		});
	});
	ks = await kinds(p);
	h.check(JSON.stringify(ks.map((k) => k.split(':')[1])) === JSON.stringify(KINDS.map((k) => k.split(':')[1])), `4.2 after renaming every object the colliders are the same (${ks.map((k) => k.split(':')[1]).join(' ')})`);
	await p.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		g.traverse((o) => {
			if (o.userData?.__was) (o.name = o.userData.__was), delete o.userData.__was;
		});
	});
	saved.blocks = await save(p, 'blocks');
	const hints = [];
	const walk = (n) => (hints.push(n.name + ':' + (n.userData?.colliderHint ?? '-')), (n.children ?? []).forEach(walk));
	[...saved.blocks.objects].sort((a, b) => a.object.matrix[12] - b.object.matrix[12]).forEach((r) => walk(r.object));
	h.check(
		JSON.stringify(hints) === JSON.stringify(['Wedge:hull', 'Yard:-', 'Stairs:hull', 'Stairs:hull', 'Arch:trimesh', 'Corner:trimesh', 'Arch:trimesh', 'Wedge:box', 'Arch:-', 'Gate:-', 'Corner:trimesh']),
		`4.3 the save carries the hint on each block (${hints.join(' ')})`
	);
	h.check((await openPayload(p, saved.blocks)) === null && JSON.stringify(await kinds(p)) === JSON.stringify(KINDS), '4.4 save, open again: the same colliders');
	// a NEW object that happens to be named like a block, in a file of today: its name says nothing
	const named = await p.evaluate(async () => {
		const s = window.__tp.test.v1;
		const doc = JSON.parse(JSON.stringify(s.sessions.buildSessionPayload('named')));
		const row = doc.objects.find((r) => r.object.name === 'Gate');
		row.object.name = 'Arch';
		await s.sessions.applySession(doc, { backup: false });
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', row.object.uuid);
		return { name: o?.name, hint: o?.userData?.colliderHint ?? null, kind: s.colliderSpec.inferredColliderKind(o) };
	});
	h.check(named.name === 'Arch' && named.hint === null && named.kind === null, `4.5 a file of today with a plain object named Arch: no hint is stamped, nothing is inferred (${JSON.stringify(named)})`);

	// ---- 5. the two-version check: an older release opens what this build saves -------------------
	console.log('\n=== 5. older release ===');
	if (!OLD) h.sectionNotRun('5 an older release opens the four files this build saves', 'compat', 'OLD_APP_URL is not set (an older release, served by the compat pass)');
	else {
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
		await ctx.addInitScript(() => {
			localStorage.setItem('debugStores', 'true');
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
		});
		const o = await ctx.newPage();
		const errors = [];
		o.on('pageerror', (e) => errors.push(String(e?.message ?? e)));
		await o.goto(OLD, { waitUntil: 'domcontentloaded', timeout: 120000 });
		await o.waitForFunction(() => !!window.__tp?.test?.v1?.sessions && !!window.__tp.test.v1.objectsGroup, null, { timeout: 120000 });
		const app = await o.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('version').appVersion ?? null);
		console.log('older release:', app);

		h.check((await openPayload(o, saved.spot)) === null, `5.1 ${app} opens the spot file this build saves without an error`);
		await h.eventually(() => count(o), (n) => n === 6, '5.2 with its 6 objects', 30000);
		await o.waitForTimeout(1200);
		const ols = await lights(o);
		h.check(aimsOk(ols), `5.3 and every spot aims where the old point was (${Object.keys(AIMS).map((n) => (ols[n] ? fmt(ols[n].forward) : 'missing')).join(' ')})`);

		h.check((await openPayload(o, saved.anim)) === null, `5.4 ${app} opens the animation file`);
		await h.eventually(() => count(o), (n) => n === 3, '5.5 with its 3 objects', 30000);
		const oan = await anims(o);
		h.check(JSON.stringify(oan) === JSON.stringify(an), '5.6 the same clips, keys and samples as this build shows');

		h.check((await openPayload(o, saved.walkOff)) === null, `5.7 ${app} opens the walker-off file`);
		await h.eventually(() => count(o), (n) => n === 2, '5.8 with its 2 objects', 30000);
		const opl = await play(o);
		h.check(opl?.walker !== true && opl?.grounded === true, `5.9 there the walker is off (${JSON.stringify(opl?.walker)}: only true is on in that build)`);
		const eyeOldSaved = await playEye(o);
		h.check(eyeOldSaved.from !== 'default', `5.10 Play there: the default walker does not drive the player (${eyeOldSaved.from})`);
		// the ORIGINAL file in the older build: Play starts at the same eye height as in this build
		await openFile(o, bytesOf('walker-absent'));
		await h.eventually(() => count(o), (n) => n === 2, '5.11 premise: the original walker file opens there', 30000);
		const eyeOld = await playEye(o);
		h.check(eyeOld.y !== null && eyeNew.y !== null && Math.abs(eyeOld.y - eyeNew.y) < 0.01, `5.12 Play in the original file starts at the same eye height in both builds (${app} ${eyeOld.y?.toFixed(3)}, this build ${eyeNew.y?.toFixed(3)})`);
		h.check(Math.abs(eyeOldSaved.y - eyeNew.y) < 0.01, `5.13 and in the file this build saved (${eyeOldSaved.y?.toFixed(3)})`);
		h.check((await openPayload(o, saved.walkOn)) === null && (await play(o))?.walker === true, `5.14 ${app} opens the walker-on file with the walker on`);
		// the default walker by `play.walker` shipped in 1.97: a build before it keeps the key and has no walker to compare
		const knowsWalker = await o.evaluate(() => /walker/.test(String(window.__tp.test.v1.scenePhysics.normalizeScenePhysics)));
		const eyeOldOn = await playEye(o, knowsWalker);
		if (knowsWalker) h.check(eyeOldOn.from === 'default' && Math.abs(eyeOldOn.y - eyeOn.y) < 0.03, `5.15 Play there: the default walker drives the player, the eye where this build has it (${eyeOldOn.from}, ${eyeOldOn.y?.toFixed(3)} / ${eyeOn.y?.toFixed(3)})`);
		else h.check(eyeOldOn.from !== 'default' && Math.abs(eyeOldOn.y - eyeNew.y) < 0.01, `5.15 ${app} has no default walker (it shipped in 1.97): Play there stays the eye-height pin it always was (${eyeOldOn.from}, ${eyeOldOn.y?.toFixed(3)})`);
		h.check((await openPayload(o, saved.blocks)) === null, `5.16 ${app} opens the blocks file`);
		await h.eventually(() => count(o), (n) => n === 10, '5.17 with its 10 objects', 30000);
		const oks = await kinds(o);
		h.check(JSON.stringify(oks) === JSON.stringify(KINDS), `5.18 and infers the same collider for every block (${oks.join(' ')})`);
		h.check(errors.length === 0, `5.19 no page errors there (${JSON.stringify(errors).slice(0, 300)})`);
		await ctx.close();
	}

	await h.finish(browser);
});
