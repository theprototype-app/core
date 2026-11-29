// 65 WALK ON LEGS — THE LAB (from the 108 K2 gait spike's suite): the films, the cost rows, the two-tab gap and an older
// peer, against the `walk` constraint kind. Not a battery suite (walk-65 is): a lane's evidence, rerun on a device or
// an int. Parts (GAIT_PART, comma list; default smoke):
//   smoke — one tab: a six-legged bug walks a loop; feet on the ground, tripod steps, IK reaches, no errors;
//   films — 20 s each: flat (six, four, eight legs), slope, steps, moving platform, player input, a shove
//           (GAIT_FILMS = the folder; ffmpeg trims the boot off);
//   cost  — 1, 10, 50 six-legged bugs: frame p50 / p95, the gait and the whole constraint pass per frame,
//           ikchain and ik2, against the same bugs with no gait (render only);
//   sync  — two tabs of this build: the feet A and B show for one bug, body driven from the shared clock
//           (the Follow Path model) and body streamed by moves, distance vs clock stepping;
//   old   — one tab of this build + one of an OLDER build (GAIT_OLD_URL): what the older peer shows.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const h = require('./helpers.cjs');
const { buildBug } = require('./gaitFixtures.cjs');
const { gaitLab } = require('./gaitLab.cjs');

const PARTS = (process.env.GAIT_PART || 'smoke').split(',');
const COST_N = (process.env.GAIT_COST_N || '1,10,50').split(',').map(Number);
const FILMS = process.env.GAIT_FILMS || path.join(__dirname, '../../test-results/gait-films');
const OLD_URL = process.env.GAIT_OLD_URL || '';
const out = {};

/** the lab + the bug builder, into a page */
async function install(page) {
	await page.evaluate(`window.__buildBug = ${buildBug.toString()}; (${gaitLab.toString()})()`);
	await page.evaluate(() => {
		const t = window.__tp.test.v1;
		t.objectActions.deselectObject?.();
		t.selectedObjects.set([]);
		t.inspectorClose?.set(true);
	});
}
/** every bug's feet + steps on a page */
const debugOf = (page) => page.evaluate(() => window.__tp.test.v1.constraints.gaitDebug());
const resultsOf = (page) => page.evaluate(() => [...window.__tp.test.v1.constraints.lastResults.values()]);

/** smoke: walk a loop for 6 s */
async function smoke(browser) {
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 960, height: 600 } } });
	await install(A.page);
	await A.page.evaluate(() => {
		const L = window.__gaitLab;
		L.box(12, 0.2, 12, [0, -0.1, 0], 0x8a8f7a);
		const b = L.bug({ legs: 6 });
		L.drive(b, L.circle(0, 0, 1.2, 0.35));
		L.start();
	});
	await A.page.waitForTimeout(6000);
	const d = await debugOf(A.page);
	const r = await resultsOf(A.page);
	h.check(d.length === 1 && d[0].feet.length === 6 && d[0].feet.every((f) => f.ik), `one bug, six feet, each with its IK entry (${JSON.stringify(d.map((x) => x.feet.length))})`);
	h.check(d[0]?.steps > 10, `it steps as it walks (${d[0]?.steps} steps in 6 s)`);
	h.check(d[0]?.feet.every((f) => f.swinging || Math.abs(f.planted[1]) < 0.11), `planted feet are on the floor (y ${d[0]?.feet.map((f) => f.planted[1].toFixed(3)).join(' ')})`);
	h.check(r.length >= 6 && r.every((x) => x.ok && (x.miss ?? 0) < 0.02), `the IK reaches every foot (miss ${r.map((x) => (x.miss ?? -1).toFixed(3)).join(' ')})`);
	out.smoke = { steps: d[0]?.steps };
	await A.ctx.close();
}

/** the film cases: [name, setup (page-side source string), camera follow name] */
const CASES = {
	flat: `(() => { const L = window.__gaitLab; L.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a);
		const a = L.bug({ legs: 6, name: 'Bug' }); L.drive(a, L.loop([[0, -1.6], [1.6, 0], [0, 1.6], [-1.6, 0]], 0.35));
		const b = L.bug({ legs: 4, name: 'Four', color: 0x8b4513 }); L.drive(b, L.circle(0, 0, 0.7, 0.3, 1));
		const c = L.bug({ legs: 8, name: 'Eight', color: 0x4b5563, scale: 0.8 }); L.drive(c, L.loop([[2.2, -0.7], [2.9, 0], [2.2, 0.7], [1.6, 0]], 0.25));
		L.look([1.5, 2.3, 3.3], [0.8, 0, 0.1]); })()`,
	slope: `(() => { const L = window.__gaitLab; L.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a);
		const ang = 18 * Math.PI / 180, len = 3; L.box(2.4, 0.1, len, [0, Math.sin(ang) * len / 2 - 0.05, 0], 0xb08d57, [-ang, 0, 0]);
		L.box(2.4, Math.sin(ang) * len, 1.6, [0, Math.sin(ang) * len / 2, Math.cos(ang) * len / 2 + 0.8], 0xb08d57);
		const a = L.bug({ legs: 6 }); L.drive(a, L.loop([[-0.5, -2.4], [-0.5, 2.0], [0.5, 2.0], [0.5, -2.4]], 0.3));
		L.look([4.2, 2.6, 0.4], [0, 0.35, 0.1]); })()`,
	steps: `(() => { const L = window.__gaitLab; L.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a);
		for (let i = 0; i < 4; i++) L.box(2.4, 0.07 * (i + 1), 0.5, [0, 0.035 * (i + 1), -0.5 + i * 0.5], 0x9ca3af);
		L.box(2.4, 0.28, 1.6, [0, 0.14, 2.3], 0x9ca3af);
		const a = L.bug({ legs: 6 }); L.drive(a, L.loop([[-0.5, -2.2], [-0.5, 2.4], [0.5, 2.4], [0.5, -2.2]], 0.28));
		L.follow = a; L.camOffset = [2.4, 1.2, 0.8]; L.snap = true; })()`,
	platform: `(() => { const L = window.__gaitLab; const t = window.__tp.test.v1; const THREE = t.THREE; L.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a);
		const p = L.box(2.2, 0.12, 2.2, [0, 0.06, 0], 0x2f6f8f); p.name = 'Platform';
		L.tickExtra = (s) => { p.position.x = 1.4 * Math.sin(s * 2 * Math.PI / 8); p.position.y = 0.06 + 0.12 * Math.sin(s * 2 * Math.PI / 5); p.rotation.y = 0.5 * Math.sin(s * 2 * Math.PI / 11); };
		const a = L.bug({ legs: 6 }); const frame = new THREE.Object3D(); p.add(frame); frame.position.y = -0.06;
		L.drive(a, L.circle(0, 0, 0.45, 0.2), frame);
		L.look([2.2, 2.6, 3.4], [0, 0, 0]); })()`,
	input: `(() => { const L = window.__gaitLab; L.box(20, 0.2, 20, [0, -0.1, 0], 0x8a8f7a);
		const a = L.bug({ legs: 6 });
		L.player(a, [[1.5, 0, 0], [4, 0.45, 0], [6, 0.4, 1.2], [7.5, 0, 0], [9, 0, 1.8], [11, 0.5, -0.6], [12.5, -0.3, 0], [14.5, 0, 0, 0.3], [16, 0, -2.2], [19, 0.6, 0.3], [30, 0, 0]]);
		L.follow = a; L.camOffset = [2.0, 1.8, 2.4]; L.snap = true; })()`,
	shove: `(() => { const L = window.__gaitLab; L.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a);
		const a = L.bug({ legs: 6 }); L.look([2.4, 2.4, 3.2], [0, 0, 0]);
		const kicks = [[2, 1.6, 0, 0], [6, -1.2, 1.2, 2.5], [10, 0, -1.8, 0], [14, 2.2, 0.6, -4], [17, -1.4, -0.6, 0]];
		let t0 = null; L.tickExtra = (s) => { if (t0 === null) t0 = s; const e = s - t0; while (kicks.length && e > kicks[0][0]) { const k = kicks.shift(); L.shove(a, k[1], k[2], k[3]); } };
		L.follow = a; L.camOffset = [2.4, 2.0, 2.8]; L.snap = true; })()`
};

async function films(browser) {
	fs.mkdirSync(FILMS, { recursive: true });
	const tmp = path.join(FILMS, 'raw');
	fs.mkdirSync(tmp, { recursive: true });
	const want = (process.env.GAIT_CASES || Object.keys(CASES).join(',')).split(',');
	out.films = {};
	for (const name of want) {
		const t0 = Date.now(); // the video starts with the page, before its boot: cut from here
		const V = await h.setupPage(browser, 'V', { context: { viewport: { width: 960, height: 600 }, recordVideo: { dir: tmp, size: { width: 960, height: 600 } } } });
		await install(V.page);
		await V.page.evaluate(() => (window.__gaitLab.relative = true));
		await V.page.evaluate(CASES[name]);
		await V.page.evaluate(() => window.__gaitLab.start());
		await V.page.waitForTimeout(2000); // pre-roll: the follow camera settles (cut from the film)
		const start = (Date.now() - t0) / 1000;
		const perf = await V.page.evaluate(() => window.__gaitLab.perf(20000));
		const d = await debugOf(V.page);
		const r = await resultsOf(V.page);
		const raw = await V.page.video().path();
		await V.ctx.close();
		const file = path.join(FILMS, `gait-${name}.mp4`);
		try {
			execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(start), '-i', raw, '-t', '20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '28', file]);
			fs.rmSync(raw);
		} catch (e) {
			fs.copyFileSync(raw, file.replace(/\.mp4$/, '.webm'));
			console.log('ffmpeg failed, kept the raw video: ' + e.message);
		}
		const steps = d.map((x) => x.steps);
		const misses = r.map((x) => x.miss ?? 0);
		h.check(steps.every((s) => s > 8), `${name}: every bug steps (${steps.join(', ')} steps)`);
		h.check(r.every((x) => x.ok), `${name}: every leg's IK ran on the last frame`);
		out.films[name] = { steps, maxMiss: Math.max(...misses), p50: perf.p50, frames: perf.frames, gaitMs: perf.gaitMs, passMs: perf.passMs, fit: d.map((x) => x.fit) };
		console.log(`  ${name}: ${JSON.stringify(out.films[name])}`);
	}
}

async function cost(browser) {
	out.cost = [];
	const P = await h.setupPage(browser, 'P', { context: { viewport: { width: 1280, height: 720 } } });
	await install(P.page);
	for (const kind of process.env.GAIT_COST_CLUTTER_ONLY ? [] : (process.env.GAIT_COST_KINDS || 'ikchain,ik2').split(','))
		for (const n of COST_N) {
			for (const gait of [true, false]) {
				if (!gait && kind === 'ik2') continue; // render-only is the same bugs either way
				const r = await P.page.evaluate(
					async ({ n, kind, gait }) => {
						const L = window.__gaitLab;
						L.clear();
						window.__tp.test.v1.constraints.resetGovernor?.();
						window.__tp.test.v1.constraints.markConstraintsDirty();
						L.box(40, 0.2, 40, [0, -0.1, 0], 0x8a8f7a);
						const side = Math.ceil(Math.sqrt(n));
						for (let i = 0; i < n; i++) {
							const b = L.bug({ legs: 6, kind, name: 'Bug' + i });
							if (!gait) b.traverse((o) => delete o.userData.constraints);
							const cx = (i % side) * 2.6 - side * 1.3, cz = Math.floor(i / side) * 2.6 - side * 1.3;
							L.drive(b, L.circle(cx, cz, 0.8, 0.35, i));
						}
						window.__tp.test.v1.constraints.markConstraintsDirty();
						L.look([side * 1.6, side * 1.4 + 2, side * 2.2 + 2], [0, 0, 0]);
						L.start();
						await new Promise((r) => setTimeout(r, 2500));
						return L.perf(6000);
					},
					{ n, kind, gait }
				);
				const row = { kind, n, gait, ...r };
				out.cost.push(row);
				console.log(`  cost ${kind} n=${n} gait=${gait}: p50 ${r.p50.toFixed(1)} p95 ${r.p95.toFixed(1)} ms, gait ${r.gaitMs.toFixed(3)} ms, pass ${r.passMs.toFixed(3)} ms, rays ${r.raysPerFrame.toFixed(1)}/frame, walking ${r.active}/${r.bodies}, budget ${r.budgetMs?.toFixed?.(1)} ms (${r.frames} frames)`);
			}
		}
	// a cluttered scene: 400 small boxes the probe must consider (65: the ground grid keeps the candidates to the cell)
	for (const [n, kind] of [[10, 'ik2'], [50, 'ik2'], [50, 'ikchain']].filter(([, k]) => (process.env.GAIT_COST_KINDS || 'ikchain,ik2').split(',').includes(k))) {
		const r = await P.page.evaluate(async ({ n, kind }) => {
			const L = window.__gaitLab;
			L.clear();
			window.__tp.test.v1.constraints.resetGovernor?.();
			L.box(40, 0.2, 40, [0, -0.1, 0], 0x8a8f7a);
			for (let i = 0; i < 400; i++) L.box(0.3, 0.05 + (i % 7) * 0.02, 0.3, [((i * 7919) % 400) / 10 - 20, 0.03, ((i * 104729) % 400) / 10 - 20], 0x777777);
			const side = Math.ceil(Math.sqrt(n));
			for (let i = 0; i < n; i++) {
				const b = L.bug({ legs: 6, kind, name: 'Bug' + i });
				L.drive(b, L.circle((i % side) * 2.6 - side * 1.3, Math.floor(i / side) * 2.6 - side * 1.3, 0.8, 0.35, i));
			}
			window.__tp.test.v1.constraints.markConstraintsDirty();
			L.start();
			await new Promise((r) => setTimeout(r, 2500));
			return L.perf(6000);
		}, { n, kind });
		out.cost.push({ kind, n, gait: true, clutter: 400, ...r });
		console.log(`  cost ${kind} n=${n} + 400 boxes: p50 ${r.p50.toFixed(1)} p95 ${r.p95.toFixed(1)} ms, gait ${r.gaitMs.toFixed(3)} ms, pass ${r.passMs.toFixed(3)} ms, rays ${r.raysPerFrame.toFixed(1)}/frame, meshes tested ${r.testedPerFrame.toFixed(1)}/frame, walking ${r.active}/${r.bodies}`);
	}
	await P.page.evaluate(() => window.__gaitLab.clear());
	await P.ctx.close();
	// 65: the brief's limit: 50 six-legged walkers on ik2 under 2 ms a frame, all of them walking (no governor drop)
	const fifty = out.cost.find((x) => x.kind === 'ik2' && x.n === 50 && x.gait && !x.clutter);
	if (fifty) h.check(fifty.passMs < 2 && fifty.dropped === 0, `50 walkers on ik2: the pass is under 2 ms a frame, all walking (${fifty.passMs.toFixed(3)} ms, ${fifty.active} walking)`);
	const busy = out.cost.find((x) => x.kind === 'ik2' && x.n === 50 && x.clutter);
	if (busy) h.check(busy.passMs < 2 * Math.max(1, fifty?.passMs ?? 1) && busy.testedPerFrame < busy.raysPerFrame * 3, `400 boxes do not grow the probe: ${busy.testedPerFrame.toFixed(1)} meshes tested for ${busy.raysPerFrame.toFixed(1)} rays a frame (pass ${busy.passMs.toFixed(3)} ms)`);
}

/** sample feet with session time on a page for `ms` (one task per frame: clock + feet together) */
const sample = (page, ms) =>
	page.evaluate(async (dur) => {
		const t = window.__tp.test.v1;
		const rows = [];
		const end = performance.now() + dur;
		await new Promise((done) => {
			const f = () => {
				const d = t.constraints.gaitDebug()[0];
				if (d) rows.push([t.sessionClock.sessionNow(), d.feet.map((x) => x.planted), d.feet.map((x) => x.swinging)]);
				if (performance.now() < end) requestAnimationFrame(f);
				else done();
			};
			requestAnimationFrame(f);
		});
		return rows;
	}, ms);
/** per A sample, the B sample nearest in session time: foot distance stats (planted feet only) */
function compare(a, b) {
	const ds = [];
	let j = 0;
	for (const [ta, fa, sa] of a) {
		while (j + 1 < b.length && Math.abs(b[j + 1][0] - ta) <= Math.abs(b[j][0] - ta)) j++;
		const [tb, fb, sb] = b[j];
		if (Math.abs(tb - ta) > 20) continue;
		for (let i = 0; i < fa.length; i++) if (!sa[i] && !sb[i]) ds.push(Math.hypot(fa[i][0] - fb[i][0], fa[i][2] - fb[i][2]));
	}
	ds.sort((x, y) => x - y);
	const q = (p) => (ds.length ? ds[Math.min(ds.length - 1, Math.floor(ds.length * p))] : NaN);
	return { n: ds.length, p50: q(0.5), p95: q(0.95), max: ds[ds.length - 1] ?? NaN };
}

/** A builds + shares one bug; returns its uuid */
const shareBug = (page, opts) =>
	page.evaluate((o) => {
		const t = window.__tp.test.v1;
		const L = window.__gaitLab;
		const b = window.__buildBug(t.THREE, o);
		const g = (() => {
			let v;
			t.objectsGroup.subscribe((x) => (v = x))();
			return v;
		})();
		g.add(b);
		b.updateMatrixWorld(true); // toJSON writes each node's MATRIX: refresh it before the first frame does
		let peer;
		t.peers.subscribe((x) => (peer = x))();
		peer.send({ type: 'object', element: b.toJSON() });
		L.bugs.push(b);
		return b.uuid;
	}, opts);
const findBug = (page, name) =>
	h.eventually(
		() =>
			page.evaluate((n) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				return !!g?.getObjectByName(n);
			}, name),
		(x) => x,
		'the bug arrived',
		20000
	);

async function sync(browser) {
	out.sync = {};
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	for (const p of [A, B]) await install(p.page);
	for (const [mode, driver] of [
		['distance', 'clock'],
		['clock', 'clock'],
		['distance', 'moves'],
		['clock', 'moves']
	]) {
		const name = `Sync ${mode} ${driver}`;
		await shareBug(A.page, { legs: 6, mode, name });
		await findBug(B.page, name);
		// the body: a pure function of the session clock on BOTH tabs (Follow Path), or A drives and streams moves
		const drive = (page, send) =>
			page.evaluate(
				({ name, send }) => {
					const L = window.__gaitLab;
					L.drivers = [];
					let g;
					window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
					const b = g.getObjectByName(name);
					const path = L.loop([[0, -1.4], [1.4, 0], [0, 1.4], [-1.4, 0]], 0.35);
					if (send) {
						let peer;
						window.__tp.test.v1.peers.subscribe((x) => (peer = x))();
						L.drive(b, (s) => {
							const p = path(s);
							peer.send({ type: 'move', uuid: b.uuid, pos: [p.x, 0, p.z], rot: [0, p.yaw, 0], scale: [1, 1, 1] });
							return p;
						});
					} else L.drive(b, path);
					L.start();
				},
				{ name, send }
			);
		if (driver === 'clock') {
			await drive(A.page, false);
			await drive(B.page, false);
		} else {
			await drive(A.page, true);
			await B.page.evaluate(() => (window.__gaitLab.drivers = []));
		}
		await A.page.waitForTimeout(1500);
		const [sa, sb] = await Promise.all([sample(A.page, 8000), sample(B.page, 8000)]);
		// stop: both tabs see the body still at the same place, and the feet settle
		await Promise.all([A.page, B.page].map((p) => p.evaluate(() => (window.__gaitLab.drivers = []))));
		await A.page.waitForTimeout(1500);
		const [ra, rb] = await Promise.all([debugOf(A.page), debugOf(B.page)]);
		const fa = ra.find((x) => x.name === name), fb = rb.find((x) => x.name === name);
		const rest = fa && fb ? Math.max(...fa.feet.map((f, i) => Math.hypot(f.planted[0] - fb.feet[i].planted[0], f.planted[2] - fb.feet[i].planted[2]))) : NaN;
		const walk = compare(sa, sb);
		out.sync[`${mode}/${driver}`] = { walk, restMax: rest, steps: [fa?.steps, fb?.steps] };
		console.log(`  sync ${mode}/${driver}: walking planted-foot gap p50 ${(walk.p50 * 100).toFixed(1)} cm p95 ${(walk.p95 * 100).toFixed(1)} cm max ${(walk.max * 100).toFixed(1)} cm (${walk.n}); at rest max ${(rest * 100).toFixed(1)} cm; steps A ${fa?.steps} B ${fb?.steps}`);
		h.check(fb?.steps > 5, `${mode}/${driver}: B's bug walks on its own feet (${fb?.steps} steps)`);
		// clear for the next pair
		await A.page.evaluate((n) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const o = g.getObjectByName(n);
			window.__tp.test.v1.commandsHandler.sceneCommand('/clear ' + o.uuid);
		}, name);
		await h.eventually(() => B.page.evaluate((n) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return !g.getObjectByName(n); }, name), (x) => x, 'B cleared', 10000);
	}
	await A.ctx.close();
	await B.ctx.close();
}

async function old(browser) {
	if (!OLD_URL) return console.log('  old: GAIT_OLD_URL not set, skipped');
	const A = await h.setupPage(browser, 'A');
	const O = await h.setupPage(browser, 'O', { url: OLD_URL });
	const version = await O.page.evaluate(() => window.__tp?.test?.v1?.appVersion ?? document.querySelector('meta[name="version"]')?.content ?? null).catch(() => null);
	await h.connect(O, A);
	await install(A.page);
	await shareBug(A.page, { legs: 6, name: 'Old Bug' });
	await findBug(O.page, 'Old Bug');
	await A.page.evaluate(() => {
		const L = window.__gaitLab;
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const b = g.getObjectByName('Old Bug');
		let peer;
		window.__tp.test.v1.peers.subscribe((x) => (peer = x))();
		const path = L.circle(0, 0, 1.2, 0.35);
		L.drive(b, (s) => {
			const p = path(s);
			peer.send({ type: 'move', uuid: b.uuid, pos: [p.x, 0, p.z], rot: [0, p.yaw, 0], scale: [1, 1, 1] });
			return p;
		});
		L.start();
	});
	await A.page.waitForTimeout(5000);
	const seen = await O.page.evaluate(() => {
		const t = window.__tp.test.v1 ?? window.__stores;
		let g;
		t.objectsGroup.subscribe((x) => (g = x))();
		const b = g.getObjectByName('Old Bug');
		const hull = b?.getObjectByName('Old Bug Hull');
		const foot = b?.getObjectByName('Old Bug Foot L1');
		const rest = foot ? foot.position.toArray() : null;
		const leg = [];
		b?.traverse((n) => {
			if (/ L1( bone)?$/.test(n.name)) leg.push([n.name, n.type, n.position.toArray().map((v) => +v.toFixed(3))]);
		});
		return {
			leg,
			has: !!b,
			walkKept: (b?.userData?.constraints ?? []).some((c) => c.kind === 'walk' && Array.isArray(c.legs) && c.legs.length === 6),
			constraints: hull?.userData?.constraints?.length ?? 0,
			footLocal: rest,
			hullY: hull?.position.y,
			moved: b ? b.position.toArray() : null
		};
	});
	const errors = (O.page.__errors ?? []).filter((m) => !/favicon|peerjs|net::/i.test(m));
	out.old = { url: OLD_URL, version, seen, errors };
	console.log(`  old (${OLD_URL}): ${JSON.stringify(out.old)}`);
	h.check(seen.has && seen.walkKept && seen.constraints === 6, 'the older peer has the bug, its walk entry (kept verbatim) and its six IK entries');
	h.check(Math.abs((seen.footLocal?.[1] ?? 1) - -0.16) < 0.01 && seen.hullY === 0, `the older peer shows the legs at rest (foot ${JSON.stringify(seen.footLocal)}, hull y ${seen.hullY})`);
	h.check(errors.length === 0, `no error on the older peer (${errors.slice(0, 2).join(' | ')})`);
	await A.ctx.close();
	await O.ctx.close();
}

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	if (PARTS.includes('smoke')) await smoke(browser);
	if (PARTS.includes('films')) await films(browser);
	if (PARTS.includes('cost')) await cost(browser);
	if (PARTS.includes('sync')) await sync(browser);
	if (PARTS.includes('old')) await old(browser);
	const file = process.env.GAIT_OUT;
	if (file) fs.writeFileSync(file, JSON.stringify(out, null, 1));
	await h.finish(browser);
});
