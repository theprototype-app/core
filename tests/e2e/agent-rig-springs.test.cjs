// Roadmap 96 R6 (lane mac-96-constraints) -- LOOK-AT BONE, DAMPED FOLLOW, SPRING CHAIN on a rig BUILT in the app.
// The agent (B, joined to the person's page A) builds the agent-bones fox with two ear bones on the head
// (create_bones: 21 bones + earL1 / earR1), puts a ball in front of it and, in ONE rig call:
//   head  = look_at the ball (the axis the face points along),
//   ears  = damped_follow the head (rotation, 0.3 s lag),
//   tail  = spring_chain (tip tail4, the 3 tail bones above it swing too).
//   1. the head aims at the ball on both pages; when the agent moves the ball the head turns at once, the ears
//      trail it (they lag the head) and settle back on their offset;
//   2. a Follow Path carries the fox: the tail swings (its tip moves against the hips) on both pages, within reach;
//   3. a LATE JOINER (C) gets the same three constraints and sees the same: the head on the ball, the ears on their
//      offset, the tail swinging; 0 bone messages from any tab in 5 s (each screen solves it from the saved rows).
//
// Run: APP_URL='https://localhost:5173/' node tests/e2e/agent-rig-springs.test.cjs
const h = require('./helpers.cjs');
const { foxParts, foxBones, WALK_SPEED, walkLoop } = require('./lib/foxFixture.cjs');

const short = (v, n = 220) => JSON.stringify(v ?? null).slice(0, n);
const TAIL = ['tail1', 'tail2', 'tail3', 'tail4'];
const BALL_L = [0.9, 0.55, 1.6];
const BALL_R = [-0.9, 0.55, 1.6];

/** the fox's bones plus an ear on each side of the head (the ear pyramids of foxParts: base 0.58, tip 0.68) */
function foxWithEars() {
	const b = foxBones();
	for (const [s, n] of [[1, 'earL'], [-1, 'earR']]) b.chains.push({ name: n, parent: 'head', points: [[s * 0.05, 0.58, 0.38], [s * 0.055, 0.68, 0.37]] });
	return b;
}

/** page-side: sample `ms` of DRAWN frames (scene.onBeforeRender, once a frame: the pose on screen) */
const sample = async (page, fox, ball, ms, aim) => {
	await page.bringToFront(); // a tab in the back draws nothing
	return sampleIn(page, fox, ball, ms, aim);
};
const sampleIn = (page, fox, ball, ms, aim) =>
	page.evaluate(
		({ fox, ball, ms, aim, tail }) =>
			new Promise((resolve) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g.getObjectByProperty('uuid', fox);
					const b = g.getObjectByProperty('uuid', ball);
					if (!o || !b) return resolve({ error: 'missing fox ' + !!o + ' ball ' + !!b });
					let scene = g;
					while (scene.parent) scene = scene.parent;
					const head = o.getObjectByName('head');
					const ear = o.getObjectByName('earL1');
					const hips = o.getObjectByName('hips');
					const tip = o.getObjectByName(tail[tail.length - 1]);
					const THREE = { Vector3: head.position.constructor, Quaternion: head.quaternion.constructor };
					const ax = new THREE.Vector3(...{ '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] }[aim]);
					const out = [];
					const t0 = performance.now();
					const v = new THREE.Vector3();
					const w = new THREE.Vector3();
					const qh = new THREE.Quaternion();
					const qe = new THREE.Quaternion();
					const frame = () => {
						head.getWorldQuaternion(qh);
						head.getWorldPosition(v);
						b.getWorldPosition(w);
						const err = (ax.clone().applyQuaternion(qh).angleTo(w.sub(v).normalize()) * 180) / Math.PI;
						ear.getWorldQuaternion(qe);
						const rel = qh.clone().invert().multiply(qe);
						const t = hips.worldToLocal(tip.getWorldPosition(new THREE.Vector3()));
						const p = o.getWorldPosition(new THREE.Vector3());
						out.push({ err, rel: rel.toArray(), tip: t.toArray(), at: p.toArray() });
					};
					const prev = scene.onBeforeRender;
					let last = -1;
					scene.onBeforeRender = function (...args) {
						const now = document.timeline.currentTime;
						if (now !== last) {
							last = now;
							frame();
						}
						return prev.apply(this, args);
					};
					setTimeout(() => {
						scene.onBeforeRender = prev;
						resolve({ frames: out });
					}, ms);
					void t0;
				})()
			),
		{ fox, ball, ms, aim, tail: TAIL }
	);
const qAngle = (a, b) => (2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 180) / Math.PI;
const dist = (a, b) => !a || !b ? Infinity : Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const max = (xs) => xs.reduce((m, x) => Math.max(m, x), -Infinity);
const r2 = (x) => Math.round(x * 100) / 100;
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : Infinity);
// the tail is 0.54 m: its tip can never be farther than that from where it hangs, twice over
const REACH = 1.08;

/** what a tab sends, and how much of it names the fox or a bone */
const tap = (pg, fox) =>
	pg.evaluate(
		(u) =>
			new Promise((r) =>
				window.__tp.test.v1.peers.subscribe((p) => {
					const counts = (window.__sentR6 = { total: 0, fox: 0, types: {} });
					const orig = p.send.bind(p);
					p.send = (data, opts) => {
						const t = data?.type ?? '?';
						counts.total++;
						counts.types[t] = (counts.types[t] ?? 0) + 1;
						let text = '';
						try {
							text = JSON.stringify(data);
						} catch {
							text = '';
						}
						if (text.includes(u) || /bone|skeleton|pose|constraint/i.test(t)) counts.fox++;
						return orig(data, opts);
					};
					r(true);
				})()
			),
		fox
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', { storage: { agentApi: '1' } });
	await B.page.waitForFunction(() => !!window.tpAgent, null, { timeout: 30000 });
	await h.connect(B, A);
	await h.eventually(() => B.page.evaluate(() => window.tpAgent.status()), (x) => x?.joined === true && x.loading === false, 'the agent joined the person', 30000);
	const ex = (tool, args) => B.page.evaluate(({ tool, args }) => window.tpAgent.exec(tool, args), { tool, args });

	// ---- the fox with ears, and a ball ----------------------------------------------------------------------
	const ground = await ex('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Ground', position: [0, -0.1, 0], scale: [8, 0.2, 9], color: '#6b8f4e' }] });
	const ballMade = await ex('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Ball', position: BALL_L, scale: [0.15, 0.15, 0.15], color: '#3060e0' }] });
	const ball = ballMade?.created?.[0]?.uuid ?? ballMade?.created?.[0];
	const made = [];
	for (const p of foxParts()) made.push((await ex('create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color }))?.created?.[0]?.uuid);
	const fox = (await ex('group_objects', { name: 'Fox', memberUuids: made }))?.groupUuid ?? '';
	h.check(ground?.created?.length === 1 && typeof ball === 'string' && made.every(Boolean) && !!fox, 'the agent builds the fox (7 meshes, grouped) and a ball: ' + short({ fox, ball }));
	const rig = await ex('create_bones', { object: fox, space: 'world', ...foxWithEars() });
	h.check(rig?.ok === true && rig.bones?.length === 23 && rig.bones.includes('earL1') && rig.bones.includes('earR1'), 'create_bones: 23 bones (the 21 of agent-bones + earL1, earR1): ' + short(rig, 200));
	const boneCount = (pg) =>
		pg.evaluate((u) => {
			let n = 0;
			window.__tp.test.v1.objectsGroup.subscribe((g) => g?.getObjectByProperty('uuid', u)?.traverse((o) => o.isBone && n++))();
			return n;
		}, fox);
	await h.eventually(() => boneCount(A.page), (n) => n === 23, 'the person has the rigged fox (23 bones)', 30000);

	// the head's local axis that points where the face does (world +z at rest), and one that is up
	const axes = await B.page.evaluate((u) => {
		const v1 = window.__tp.test.v1;
		let res = null;
		v1.objectsGroup.subscribe((g) => {
			const head = g.getObjectByProperty('uuid', u)?.getObjectByName('head');
			if (!head) return;
			const THREE = { Vector3: head.position.constructor, Quaternion: head.quaternion.constructor };
			g.updateMatrixWorld(true);
			const inv = head.getWorldQuaternion(new THREE.Quaternion()).invert();
			const pick = (world, skip) => {
				const l = new THREE.Vector3(...world).applyQuaternion(inv).toArray();
				let k = -1;
				for (let i = 0; i < 3; i++) if (i !== skip && (k < 0 || Math.abs(l[i]) > Math.abs(l[k]))) k = i;
				return { name: (l[k] >= 0 ? '+' : '-') + 'xyz'[k], k };
			};
			const aim = pick([0, 0, 1], -1);
			res = { aim: aim.name, up: pick([0, 1, 0], aim.k).name };
		})();
		return res;
	}, fox);
	h.check(!!axes?.aim && !!axes?.up, 'the head bone\'s face axis and up axis are read from its rest pose: ' + short(axes));

	const set = await ex('rig', {
		action: 'set',
		constraints: [
			{ object: fox, part: 'head', kind: 'look_at', target: ball, aim: axes.aim, up: axes.up },
			{ object: fox, part: 'earL1', kind: 'damped_follow', target: fox, target_part: 'head', damp: 0.3 },
			{ object: fox, part: 'earR1', kind: 'damped_follow', target: fox, target_part: 'head', damp: 0.3 },
			{ object: fox, part: 'tail4', kind: 'spring_chain', joints: 3, damping: 0.5 }
		]
	});
	h.check(set?.ok === true && set.set?.length === 4, 'ONE rig call sets look_at, two damped_follow and a spring_chain: ' + short(set, 300));
	h.check(short(set?.set?.map((c) => c.kind)) === short(['look_at', 'damped_follow', 'damped_follow', 'spring_chain']), 'the kinds read back as asked: ' + short(set?.set?.map((c) => c.kind)));
	const rowsOf = (pg) =>
		pg.evaluate((u) => {
			let rows = null;
			window.__tp.test.v1.objectsGroup.subscribe((g) => (rows = (g?.getObjectByProperty('uuid', u)?.userData?.constraints ?? []).map((c) => [c.kind, c.bone, c.target?.bone ?? '', c.count ?? null, c.damp ?? null])))();
			return rows;
		}, fox);
	const rowsB = await rowsOf(B.page);
	await h.eventually(() => rowsOf(A.page), (r) => short(r) === short(rowsB), 'the person\'s page has the same 4 saved rows: ' + short(rowsB), 20000);

	// ---- 1. the head on the ball; the ears trail it and settle ----------------------------------------------
	// read on the PERSON's page (the agent's tab draws on demand only); the agent reads its own side with rig list
	console.log('\n=== 1. look_at head, damped_follow ears ===');
	await A.page.waitForTimeout(1500);
	const s1 = await sample(A.page, fox, ball, 2000, axes.aim);
	const errs = (s1.frames ?? []).map((f) => f.err);
	h.check(errs.length > 5 && max(errs) < 3, `1. the head aims at the ball on the person's page (worst ${r2(max(errs))} deg over ${errs.length} drawn frames)`);
	const earRest = s1.frames?.at(-1)?.rel;
	const listed = await ex('rig', { action: 'list', object: fox });
	const st = (listed?.constraints ?? []).map((c) => c.kind + ':' + c.status);
	h.check(short(st) === short(['look_at:on target', 'damped_follow:following', 'damped_follow:following', 'spring_chain:active']), `1. the agent reads the four from its own page with rig list: ${short(st)}`);
	await A.page.bringToFront();
	const moved = await ex('update_objects', { updates: [{ uuid: ball, position: BALL_R }] });
	h.check(!moved?.error, '1. the agent moves the ball to the other side: ' + short(moved, 120));
	const jump = await sampleIn(A.page, fox, ball, 3000, axes.aim);
	const fr = jump.frames ?? [];
	const lagMax = max(fr.map((f) => qAngle(f.rel, earRest)));
	const lagEnd = qAngle(fr.at(-1)?.rel ?? [0, 0, 0, 1], earRest);
	const turned = fr.findIndex((f) => f.err < 3 && fr.indexOf(f) > 0);
	const headLate = max(fr.slice(Math.ceil(fr.length / 2)).map((f) => f.err));
	console.log('  ears ' + short({ lagMax, lagEnd, headLate, turned, frames: fr.length, errs: fr.map((f) => r2(f.err)) }, 600));
	h.check(fr.length > 5 && headLate < 3, `1. the head turns to the ball's new place (worst ${r2(headLate)} deg over the last 1.5 s)`);
	h.check(lagMax > 3, `1. the ears TRAIL the head: up to ${r2(lagMax)} deg off their offset after the turn`);
	h.check(lagEnd < 1, `1. and settle back on their offset (${r2(lagEnd)} deg after 3 s)`);

	// ---- 2. the fox is carried: its tail swings -------------------------------------------------------------
	console.log('\n=== 2. spring_chain tail ===');
	const still = await sample(A.page, fox, ball, 1500, axes.aim);
	const tipRest = still.frames?.at(-1)?.tip;
	const stillSpread = max((still.frames ?? []).map((f) => dist(f.tip, tipRest)));
	h.check(!!tipRest && stillSpread < 0.005, `2. a still fox: the tail hangs still (tip moves ${r2(stillSpread * 1000)} mm against the hips)`);
	const flow = await ex('create_flow_nodes', { graph: fox, text: `path = followpath {points: ${JSON.stringify(walkLoop())}, speed: ${JSON.stringify(WALK_SPEED * 4)}, closed: true, smooth: true, align: true, pitch: false, bank: 0}` });
	h.check(!flow?.error && !flow?.partial, '2. a Follow Path carries the fox: ' + short(flow, 160));
	await A.page.waitForTimeout(1500);
	const swings = {};
	{
		const s = await sample(A.page, fox, ball, 4000, axes.aim);
		const f = s.frames ?? [];
		const travel = f.length ? dist(f[0].at, f.at(-1).at) : 0;
		const spread = max(f.map((x) => dist(x.tip, tipRest)));
		swings.person = spread;
		console.log('  tail tip off rest, cm, per frame: ' + short(f.map((x) => Math.round(dist(x.tip, tipRest) * 100)), 400));
		h.check(f.length > 8 && travel > 0.3, `2. the fox travels on the person's page (${r2(travel)} m in 4 s, ${f.length} frames)`);
		const med = median(f.map((x) => dist(x.tip, tipRest)));
		swings.median = med;
		h.check(spread > 0.01 && spread < REACH, `2. the tail SWINGS: its tip moves up to ${r2(spread * 100)} cm against the hips (within the tail's reach)`);
		h.check(med < 0.25, `2. and mostly trails close behind (median ${r2(med * 100)} cm off where it hangs)`);
		h.check(max(f.map((x) => x.err)) < 3, `2. and the head stays on the ball while the fox moves (worst ${r2(max(f.map((x) => x.err)))} deg)`);
	}
	const moving = await ex('rig', { action: 'list', object: fox });
	h.check((moving?.constraints ?? []).every((c) => /on target|following|active/.test(c.status ?? '')), `2. the agent's rig list still reads them all running: ${short((moving?.constraints ?? []).map((c) => c.status))}`);


	// ---- 3. a late joiner sees the same; no bone traffic ----------------------------------------------------
	console.log('\n=== 3. a late joiner; 0 bone messages ===');
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await h.eventually(() => boneCount(C.page), (n) => n === 23, '3. the late joiner has the rigged fox (23 bones)', 40000);
	await h.eventually(() => rowsOf(C.page), (r) => short(r) === short(rowsB), '3. and the same 4 saved rows', 20000);
	await C.page.waitForTimeout(2500);
	await tap(A.page, fox);
	await tap(B.page, fox);
	await tap(C.page, fox);
	// one shared window for the two pages: only the tab in front draws, so they take turns in half-second slices (the
	// first frame of a slice is the catch-up frame after coming to the front, not a pose anyone watched)
	const sc = { frames: [] };
	const sa = { frames: [] };
	for (let slice = 0; slice < 6; slice++)
		for (const [out, page] of [[sc, C.page], [sa, A.page]]) {
			const s = await sample(page, fox, ball, 600, axes.aim);
			out.frames.push(...(s.frames ?? []).slice(1));
		}
	const fc = sc.frames ?? [];
	const fa = sa.frames ?? [];
	const cSpread = max(fc.map((x) => dist(x.tip, tipRest)));
	const cMed = median(fc.map((x) => dist(x.tip, tipRest)));
	h.check(fc.length > 5 && max(fc.map((x) => x.err)) < 3, `3. on the joiner the head is on the ball (worst ${r2(max(fc.map((x) => x.err)))} deg over ${fc.length} frames)`);
	h.check(cSpread > 0.01 && cSpread < REACH && cMed < 0.25, `3. on the joiner the tail swings like the person's (tip up to ${r2(cSpread * 100)} cm, median ${r2(cMed * 100)}; person ${r2(swings.person * 100)}, median ${r2(swings.median * 100)} cm)`);
	console.log('  joiner ears off offset, deg, per frame: ' + short(fc.map((x) => Math.round(qAngle(x.rel, earRest))), 300) + '; tail cm: ' + short(fc.map((x) => Math.round(dist(x.tip, tipRest) * 100)), 300));
	// the median frame: the joiner's first frame after it comes to the front is its catch-up frame
	const earC = median(fc.map((x) => qAngle(x.rel, earRest)));
	const earA = median(fa.map((x) => qAngle(x.rel, earRest)));
	console.log('  ears while walking: joiner ' + r2(earC) + ', person ' + r2(earA) + ' deg');
	h.check(earC < 15 && Math.abs(earC - earA) < 6, `3. the joiner's ears ride the head as the person's do (median ${r2(earC)} deg off their offset there, ${r2(earA)} on the person's page)`);
	const sent = await Promise.all([A, B, C].map((P) => P.page.evaluate(() => window.__sentR6)));
	console.log('  sent in 5 s ' + short(sent, 600));
	h.check(sent.every((s) => s && s.fox === 0), `3. 0 BONE MESSAGES in 5 s from any tab (nothing sent names the fox, a bone or a constraint); sent in all ${sent.map((s) => s?.total)}`);

	h.check([A, B, C].every((P) => h.pageErrors(P).length === 0), `no page errors (${short([A, B, C].map((P) => h.pageErrors(P)), 400)})`);
	await h.finish(browser);
});
