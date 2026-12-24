// 96 R7 (lane mac-96-bake) — BAKE WHAT A SCRIPT POSES TO A .tpanim, through the Claude connector (fake relay).
//   1. the fox of agent-bones (7 shapes, create_bones, a Follow Path + the walk Script: api.bone / ik / ground);
//   2. edit_clip {op: 'bake'} samples it for 4 s at 60 fps into ONE clip file on the fox (refusals first: a model
//      with no bones, nothing written); the suite records the script's own poses in the same ticks, independently;
//      the file holds those poses (max bone angle error stated);
//   3. SCRIPT OFF: the walk Script bypassed, the clip played by the model's mixer plays the same poses (the mixer's
//      own clip time is read where it poses: AnimationMixer.setTime), and the Follow Path still carries it;
//   4. CLIP TOOLS: split at 2 s, join the halves, download the joined clip as .tpanim: the same poses each time;
//   5. SAVED AND RELOADED (the same tab: the Library keeps the file) the clip comes back on the fox and plays the
//      same poses.
// Counterfactual: on lane/mac-96-bones-core edit_clip refuses op 'bake' ("op: assign, remove, ...").
// Run: APP_URL='https://localhost:7956/' node tests/e2e/script-bake.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { foxParts, foxBones, WALK, WALK_SPEED, walkLoop } = require('./lib/foxFixture.cjs');

const SECONDS = 4;
const FPS = 60;
/** the bone angle error the proof allows (degrees): what the file holds vs what the script posed, and playback */
// measured on the Mac slot (5 Dec): worst 4.8 to 7.7 degrees run to run, ~40 of ~3000 samples over 1; the flow ticks are 10-23 ms apart and a knee
// swings ~600 deg/s, so 60 fps linear keys between ticks cannot do better. 10 = the measured worst plus margin.
const MAX_DEG = 10.0;
const short = (v, n = 260) => JSON.stringify(v ?? null).slice(0, n);
const said = (r) => String(r?.error?.message ?? r?.error ?? '');

/** start recording every bone's local quaternion on the frame as drawn (scene.onBeforeRender), once per flow
 * tick (a module frame task notes the tick's live clock, the clock the bake keys on). Independent of the bake's
 * own reader (constraintHub.oncePosed): the render is where the pose stage's result is drawn. */
const startTruth = (page, uuid, seconds) =>
	page.evaluate(
		([u, secs]) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const s = window.__tp.test.v1;
					const o = g.getObjectByProperty('uuid', u);
					const bones = [];
					o.traverse((b) => b.isBone && bones.push(b));
					let scene = g;
					while (scene.parent) scene = scene.parent;
					const rows = [];
					let t0 = NaN,
						tick = NaN,
						last = NaN;
					const task = (time) => (tick = time);
					const prev = scene.onBeforeRender;
					const stop = () => {
						scene.onBeforeRender = prev;
						const i = s.moduleSDK.moduleFrameTasks.indexOf(task);
						if (i >= 0) s.moduleSDK.moduleFrameTasks.splice(i, 1);
					};
					scene.onBeforeRender = function (...args) {
						if (Number.isFinite(tick) && tick !== last) {
							last = tick;
							if (!Number.isFinite(t0)) t0 = tick;
							rows.push([tick, ...bones.flatMap((b) => b.quaternion.toArray())]);
							if (tick - t0 > secs) stop();
						}
						return prev.apply(this, args);
					};
					s.moduleSDK.moduleFrameTasks.push(task);
					window.__bakeTruth = { names: bones.map((b) => b.name), rows };
					r(bones.length);
				})()
			),
		[uuid, seconds]
	);

/**
 * Compare a list of (clip time, quaternions by bone name) against (a) the suite's truth at `from` + t and (b) the
 * clip file `hash` evaluated at t. Runs in the page. Returns the worst angles in degrees.
 */
const COMPARE = `
	var THREE = s.THREE;
	var angle = (a, b) => (2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 180) / Math.PI;
	var truth = window.__bakeTruth;
	var slerpAt = (k, t) => {
		const rows = truth.rows;
		let i = 1;
		while (i < rows.length - 1 && rows[i][0] < t) i++;
		const a = rows[i - 1], b = rows[i];
		const w = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 0;
		const qa = new THREE.Quaternion().fromArray(a, 1 + k * 4), qb = new THREE.Quaternion().fromArray(b, 1 + k * 4);
		return qa.slerp(qb, w).toArray();
	};
	var fileAt = (tp, name, t) => {
		const n = tp.nodes.findIndex((x) => x.name === name);
		const tr = tp.tracks.find((x) => x.node === n && x.path === 'rotation');
		if (!tr) return n >= 0 ? tp.nodes[n].r : null;
		return Array.from(s.tpanim.tpInterpolant(tr).evaluate(t));
	};
`;

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const page = A.page;
	page.on('console', (m) => /\[96\]|bake/i.test(m.text()) && console.log('[A]', m.text().slice(0, 300)));
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(page, [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'], lastUsed: Date.now() }]);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const ex = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, 120000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};
	const facts = {};

	// ---- 1. the walking fox ----------------------------------------------------------------------------------
	console.log('\n=== 1. the fox: 7 shapes, 21 bones, a Follow Path and the walk Script ===');
	const ground = await ex('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Ground', position: [0, -0.1, 0], scale: [8, 0.2, 9], color: '#6b8f4e' },
			{ kind: 'primitive', primitive: 'Sphere', name: 'Hill', position: [1.5, -0.05, 0], scale: [1.6, 0.4, 1.6], color: '#7a9a55' }
		]
	});
	const groundId = ground?.created?.[0]?.uuid;
	h.check(ground?.created?.length === 2, '1. ground and a hill: ' + short(ground, 120));
	const made = [];
	for (const p of foxParts()) {
		const r = await ex('create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color });
		made.push(r?.created?.[0]?.uuid);
	}
	// the walk stands its feet by the group's own height, so the pivot is on the ground (group_objects puts it in the middle since 2.8.0)
	const grouped = await ex('set_pivot', { group: true, objects: made, at: [0, 0, 0], name: 'Fox' });
	const fox = grouped?.groupUuid ?? '';
	h.check(made.every(Boolean) && !!fox, '1. seven parts grouped as Fox');
	const rig = await ex('create_bones', { object: fox, space: 'world', ...foxBones() });
	h.check(rig?.ok === true && rig.bones?.length === 21, '1. create_bones: 21 bones: ' + short(rig, 160));
	await h.eventually(
		() => page.evaluate((u) => window.__tp.test.v1.animatedImports.hasAnimatedImport(u), fox),
		(v) => v === true,
		'1. the rigged fox is a model with a mixer',
		20000
	);
	const flow = await ex('create_flow_nodes', {
		graph: fox,
		text: `path = followpath {points: ${JSON.stringify(walkLoop())}, speed: ${JSON.stringify(WALK_SPEED)}, closed: true, smooth: true, align: true, pitch: false, bank: 0}\nwalk = script {label: "Fox walk", inputs: [], code: ${JSON.stringify(WALK)}}`
	});
	const walkId = flow?.created?.find?.((c) => c.ref === 'walk')?.id ?? '';
	h.check(!flow?.error && !!walkId, '1. Follow Path + the walk Script: ' + short(flow, 160));
	await page.waitForTimeout(2500);
	const posedBefore = await page.evaluate(() => window.__tp.test.v1.scriptBones.scriptBonesPosed());
	h.check(posedBefore >= 12, '1. the script holds ' + posedBefore + ' bones posed');

	// ---- 2. bake --------------------------------------------------------------------------------------------
	console.log('\n=== 2. edit_clip {op: "bake"}: 4 s at 60 fps ===');
	const noBones = await ex('edit_clip', { op: 'bake', object: groundId, seconds: 1 });
	h.check(/has no bones/.test(said(noBones)), '2. a model with no bones is refused: ' + short(noBones, 160));
	const libBefore = await page.evaluate(() => window.__tp.test.v1.explorer.explorerItems && new Promise((r) => window.__tp.test.v1.explorer.explorerItems.subscribe((l) => r(l.filter((i) => /\.tpanim$/.test(i.name)).length))()));
	h.check(libBefore === 0, '2. and nothing was written (' + libBefore + ' clip files)');
	const truthBones = await startTruth(page, fox, SECONDS + 1.5);
	h.check(truthBones === 21, '2. the suite records the 21 bones the script poses, every flow tick');
	const t0 = Date.now();
	const baked = await ex('edit_clip', { op: 'bake', object: fox, seconds: SECONDS, fps: FPS, name: 'Walk' });
	facts.baked = baked;
	console.log('bake ' + short(baked, 600));
	h.check(
		!baked?.error && baked.clip === 'Walk' && baked.seconds === SECONDS && baked.fps === FPS && baked.frames === SECONDS * FPS && baked.rootMotion === 'inplace',
		'2. one clip "Walk", ' + baked?.seconds + ' s, ' + baked?.frames + ' frames at ' + baked?.fps + ' fps, in place, in ' + (Date.now() - t0) + ' ms'
	);
	h.check(baked?.keyed >= 12 && baked.keyed <= 21 && baked.bones === 21, '2. ' + baked?.keyed + " of " + baked?.bones + ' bones keyed (legs, tail, head)');
	h.check(baked?.samples >= SECONDS * 20, '2. from ' + baked?.samples + ' samples (' + Math.round(baked?.samples / SECONDS) + ' a second)');
	const listed = await ex('list_clips', { object: fox });
	h.check(/"Walk"/.test(JSON.stringify(listed ?? null)), '2. list_clips names it on the fox: ' + short(listed, 200));
	const item = await page.evaluate((hash) => {
		const it = window.__tp.test.v1.explorer.itemByHash(hash);
		return it ? { name: it.name, kind: it.kind } : null;
	}, baked?.hash);
	h.check(item?.name === 'Fox - Walk.tpanim', '2. the file is in the Library: ' + short(item));
	await page.waitForTimeout(1600); // the truth recording runs past the bake's end
	await page.evaluate((code) => (window.__bakeCompare = code), COMPARE);
	const held = await page.evaluate(
		async ([hash, from]) => {
			const s = window.__tp.test.v1;
			eval(window.__bakeCompare);
			const tp = await s.clipAssets.loadClip(hash);
			let worst = 0,
				at = null,
				n = 0;
			for (const row of truth.rows) {
				const t = row[0] - from;
				if (t < 0 || t > tp.duration) continue;
				n++;
				truth.names.forEach((name, k) => {
					const f = fileAt(tp, name, t);
					const d = f ? angle(f, row.slice(1 + k * 4, 5 + k * 4)) : 180;
					if (d > worst) {
						worst = d;
						at = { name, t: Math.round(t * 1000) / 1000 };
					}
				});
			}
			const shift = {};
			for (const sh of [-2, -1, 0, 1, 2]) {
				let w = 0;
				truth.rows.forEach((row, ri) => {
					const t = row[0] - from;
					const r2 = truth.rows[ri + sh];
					if (t < 0.05 || t > tp.duration - 0.05 || !r2) return;
					truth.names.forEach((name, k) => {
						const f = fileAt(tp, name, t);
						if (f) w = Math.max(w, angle(f, r2.slice(1 + k * 4, 5 + k * 4)));
					});
				});
				shift[sh] = Math.round(w * 1000) / 1000;
			}
			const perBone = {}, dts = [];
			let over = 0;
			truth.rows.forEach((row, ri) => {
				const t = row[0] - from;
				if (ri) dts.push(row[0] - truth.rows[ri - 1][0]);
				if (t < 0 || t > tp.duration) return;
				truth.names.forEach((name, k) => {
					const f = fileAt(tp, name, t);
					const d = f ? angle(f, row.slice(1 + k * 4, 5 + k * 4)) : 0;
					if (d > 1) over++;
					if (d > (perBone[name]?.[0] ?? 0)) perBone[name] = [Math.round(d * 100) / 100, Math.round(t * 1000) / 1000];
				});
			});
			dts.sort((a, b) => a - b);
			const dtq = [dts[0], dts[dts.length >> 1], dts[dts.length - 1]].map((v) => Math.round(v * 10000) / 10000);
			return { over, dtq, perBone, shift, worst: Math.round(worst * 1000) / 1000, at, frames: n, duration: tp.duration, fps: tp.fps, format: tp.tpExtras, rootMotion: tp.rootMotion };
		},
		[baked?.hash, baked?.from]
	).catch((e) => ({ error: String(e) }));
	facts.held = held;
	h.check(held?.frames >= SECONDS * 20 && held.duration === SECONDS && held.fps === FPS, '2. the file: ' + short(held, 200));
	h.check(held?.worst <= MAX_DEG, '2. THE FILE HOLDS THE SCRIPT\'S POSES: max bone angle error ' + held?.worst + ' degrees over ' + held?.frames + ' ticks x 21 bones (<= ' + MAX_DEG + ')');

	// ---- 3. script off: the clip plays the same poses -------------------------------------------------------
	console.log('\n=== 3. the script bypassed, the clip plays ===');
	const mute = await ex('update_flow_nodes', { graph: fox, updates: [{ id: walkId, data: { muted: true } }] });
	h.check(!mute?.error, '3. the walk Script is bypassed');
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.scriptBones.scriptBonesPosed()), (n) => n === 0, '3. no bone is held by a script', 8000);
	const play = await ex('play_clip', { object: fox, clip: 'Walk' });
	h.check(!play?.error, '3. play_clip "Walk": ' + short(play, 120));
	/** record what the mixer poses: its own clip time and the bones right after it posed them */
	const recordPlayback = (pg, ms) =>
		pg.evaluate(
			([u, wait]) =>
				new Promise((r) =>
					window.__tp.test.v1.objectsGroup.subscribe((g) => {
						const s = window.__tp.test.v1;
						const o = g.getObjectByProperty('uuid', u);
						const bones = window.__bakeTruth.names.map((n) => o.getObjectByName(n));
						const P = s.THREE.AnimationMixer.prototype;
						const orig = P.setTime;
						const rows = [];
						const p0 = o.position.clone();
						P.setTime = function (t) {
							const out = orig.call(this, t);
							if (this.getRoot() === o) rows.push([t, ...bones.flatMap((b) => b.quaternion.toArray())]);
							return out;
						};
						setTimeout(() => {
							P.setTime = orig;
							r({ rows, moved: Math.hypot(o.position.x - p0.x, o.position.z - p0.z), posed: s.scriptBones.scriptBonesPosed() });
						}, wait);
					})()
				),
			[fox, ms]
		);
	/** playback rows vs the truth (at from + t) and vs the file (at t) */
	const judge = (pg, rows, hash, from) =>
		pg.evaluate(
			async ([rows, hash, from]) => {
				const s = window.__tp.test.v1;
				eval(window.__bakeCompare);
				const tp = await s.clipAssets.loadClip(hash);
				let vsTruth = 0,
					vsFile = 0,
					span = 0;
				for (const row of rows) {
					const t = row[0];
					truth.names.forEach((name, k) => {
						const q = row.slice(1 + k * 4, 5 + k * 4);
						vsTruth = Math.max(vsTruth, angle(q, slerpAt(k, from + t)));
						const f = fileAt(tp, name, t);
						if (f) vsFile = Math.max(vsFile, angle(q, f));
						if (name === 'legFL2') span = Math.max(span, angle(q, rows[0].slice(1 + k * 4, 5 + k * 4)));
					});
				}
				const r3 = (v) => Math.round(v * 1000) / 1000;
				return { frames: rows.length, from: r3(rows[0]?.[0] ?? NaN), to: r3(rows[rows.length - 1]?.[0] ?? NaN), vsTruth: r3(vsTruth), vsFile: r3(vsFile), kneeSwing: r3(span) };
			},
			[rows, hash, from]
		);
	const pb = await recordPlayback(page, 2500);
	const pj = await judge(page, pb.rows, baked?.hash, baked?.from);
	facts.playback = { ...pj, moved: pb.moved };
	console.log('playback ' + short(facts.playback, 400));
	h.check(pj.frames >= 30 && pb.posed === 0, '3. the mixer posed the fox ' + pj.frames + ' times in 2.5 s (clip time ' + pj.from + ' .. ' + pj.to + '), no script holds a bone');
	h.check(pj.kneeSwing > 5, '3. it walks: the front knee swings ' + pj.kneeSwing + ' degrees');
	h.check(pj.vsFile <= 0.1, '3. playback = the file: max bone angle error ' + pj.vsFile + ' degrees');
	h.check(pj.vsTruth <= MAX_DEG, '3. SCRIPT OFF, THE CLIP PLAYS THE SAME POSES: max bone angle error ' + pj.vsTruth + ' degrees vs what the script posed (<= ' + MAX_DEG + ')');
	h.check(pb.moved > 0.3, '3. and the Follow Path still carries it (' + Math.round(pb.moved * 100) / 100 + ' m in 2.5 s): the travel is not in the clip');

	// ---- 4. clip tools: split, join, download -----------------------------------------------------------------
	console.log('\n=== 4. split, join, download ===');
	const split = await ex('edit_clip', { op: 'split', object: fox, clip: 'Walk', at: 2, clips: ['Walk A', 'Walk B'] });
	h.check(!split?.error, '4. split "Walk" at 2 s: ' + short(split, 160));
	const join = await ex('edit_clip', { op: 'join', object: fox, clips: ['Walk A', 'Walk B'], fade: 0, name: 'Walk joined' });
	h.check(!join?.error, '4. join the halves: ' + short(join, 160));
	const tools = await page.evaluate(
		async ([u, hash]) => {
			const s = window.__tp.test.v1;
			eval(window.__bakeCompare);
			const refs = s.animatedImports.clipRefsOf((await new Promise((r) => s.objectsGroup.subscribe((g) => r(g))())).getObjectByProperty('uuid', u));
			const byName = Object.fromEntries(refs.map((r) => [r.name, r.hash]));
			const orig = await s.clipAssets.loadClip(hash);
			const a = await s.clipAssets.loadClip(byName['Walk A']);
			const b = await s.clipAssets.loadClip(byName['Walk B']);
			const j = await s.clipAssets.loadClip(byName['Walk joined']);
			const dl = await s.characterDownload.clipFile(u, 'Walk joined', 'tpanim');
			const d = s.tpanim.decodeTpanim(dl.bytes);
			const names = orig.nodes.filter((n, i) => orig.tracks.some((t) => t.node === i && t.path === 'rotation')).map((n) => n.name);
			const worst = (x, y, off = 0, to = x.duration) => {
				let w = 0;
				for (let t = 0; t <= to + 1e-6; t += 1 / 60) for (const n of names) { const p = fileAt(x, n, t), q = fileAt(y, n, t + off); if (p || q) w = Math.max(w, p && q ? angle(p, q) : 180); }
				return Math.round(w * 1000) / 1000;
			};
			// the download is the humanoid-shaped file: compare the bones both files name
			const worstShared = (x, y, to) => {
				let w = 0, shared = 0;
				for (const n of names) {
					if (!fileAt(x, n, 0) || !fileAt(y, n, 0)) continue;
					shared++;
					for (let t = 0; t <= to + 1e-6; t += 1 / 60) w = Math.max(w, angle(fileAt(x, n, t), fileAt(y, n, t)));
				}
				return shared ? Math.round(w * 1000) / 1000 : 180;
			};
			return {
				refs: refs.map((r) => r.name),
				durations: [a.duration, b.duration, j.duration].map((v) => Math.round(v * 1000) / 1000),
				aVsOrig: worst(a, orig),
				bVsOrig: worst(b, orig, 2),
				joinedVsOrig: worst(j, orig, 0, Math.min(j.duration, orig.duration) - 2 / 60),
				download: { name: dl.name, bytes: dl.bytes.length, tracks: d.tracks.length, vsJoined: worstShared(d, j, Math.min(d.duration, j.duration) - 2 / 60) }
			};
		},
		[fox, baked?.hash]
	).catch((e) => ({ error: String(e) }));
	facts.tools = tools;
	console.log('tools ' + short(tools, 600));
	h.check(tools?.refs?.includes('Walk A') && tools.refs.includes('Walk B') && tools.refs.includes('Walk joined'), '4. the fox has Walk A, Walk B and Walk joined: ' + short(tools?.refs));
	h.check(Math.abs(tools?.durations?.[0] + tools?.durations?.[1] - SECONDS) < 0.02, '4. the halves add up to ' + SECONDS + ' s: ' + short(tools?.durations));
	h.check(tools?.aVsOrig <= 0.1 && tools.bVsOrig <= 0.1, '4. each half is the baked clip, frame for frame (' + tools?.aVsOrig + ' / ' + tools?.bVsOrig + ' degrees)');
	h.check(tools?.joinedVsOrig <= 0.5, '4. the joined clip plays the baked poses (max ' + tools?.joinedVsOrig + ' degrees)');
	h.check(/\.tpanim$/.test(tools?.download?.name ?? '') && tools.download.vsJoined <= 0.2, '4. downloaded as ' + tools?.download?.name + ' (' + tools?.download?.bytes + ' bytes): the same poses (max ' + tools?.download?.vsJoined + ' degrees)');

	// ---- 5. saved and reloaded ------------------------------------------------------------------------------
	console.log('\n=== 5. saved, reloaded ===');
	const payload = await page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('fox-bake', { thumbnail: false }));
	const joinedHash = await page.evaluate(
		(u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(window.__tp.test.v1.animatedImports.clipRefsOf(g.getObjectByProperty('uuid', u)).find((x) => x.name === 'Walk joined')?.hash))()),
		fox
	);
	h.check(!!joinedHash && JSON.stringify(payload).includes(joinedHash), '5. the save names the clip file (' + String(joinedHash).slice(0, 12) + ')');
	const truthCopy = await page.evaluate(() => window.__bakeTruth);
	await page.reload();
	await h.eventually(() => page.evaluate(() => !!window.__tp?.test?.v1?.sessions), (v) => v === true, '5. the tab reloaded', 60000);
	await page.evaluate(([p, tr, code]) => {
		window.__bakeTruth = tr;
		window.__bakeCompare = code;
		return window.__tp.test.v1.sessions.applySession(p);
	}, [payload, truthCopy, COMPARE]);
	await h.eventually(
		() => page.evaluate((u) => window.__tp.test.v1.animatedImports.clipInfo(u).map((c) => c.name + (c.asset ? '*' : '')), fox),
		(names) => Array.isArray(names) && names.includes('Walk joined*'),
		'5. after the reload the fox holds "Walk joined" from its file',
		30000
	);
	const play2 = await ex('play_clip', { object: fox, clip: 'Walk joined' }).catch(() => null);
	if (play2?.error || !play2) await page.evaluate((u) => window.__tp.test.v1.animatedImports.setAnimationState(u, { playing: true, clip: 'Walk joined' }), fox);
	await page.waitForTimeout(500);
	const pb2 = await recordPlayback(page, 2000);
	const pj2 = await judge(page, pb2.rows, joinedHash, baked?.from);
	facts.reloaded = pj2;
	console.log('reloaded ' + short(pj2, 300));
	h.check(pj2.frames >= 20 && pj2.kneeSwing > 5, '5. reloaded, it plays (' + pj2.frames + ' poses, knee swing ' + pj2.kneeSwing + ' degrees)');
	h.check(pj2.vsTruth <= MAX_DEG, '5. RELOADED, THE SAME POSES: max bone angle error ' + pj2.vsTruth + ' degrees vs what the script posed (<= ' + MAX_DEG + ')');

	console.log('facts ' + short(facts, 3000));
	await h.finish(browser);
});
