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
//   old   — one tab of this build + one of an OLDER build (GAIT_OLD_URL): what the older peer shows;
//   biped — a RIGGED HUMANOID (the KayKit Knight, avatars pack, CC0) made to walk in the Inspector, walking a loop on
//           flat ground and up four steps onto a landing, in two tabs of this build (both drive it from the session
//           clock): it steps, left and right in turn, its planted feet stand on the floor or a step (not under it, not
//           above it), every foot stays within its leg's reach, its legs do not fold; plus a peer of an older build
//           (GAIT_OLD_URL, built 1.88) that shows no error. The film case `biped` is the same walk on camera.
//           mac-biped-steps: then, in tab A alone, the same checks on a 20 degree slope, on stairs (GAIT_STAIRS_RISE,
//           default 0.18 m: 62 % of the Knight's knee height) and on a moving platform (GAIT_BIPED_SCENES, comma list,
//           default all three; '' = the steps row only). Film cases biped-slope, biped-stairs, biped-platform.
//   bipedcost — mac-biped-steps: 1 and 10 Knights (GAIT_BIPED_COST_N) against as many four-legged ik2 bugs, the same
//           circles on flat ground: the walk's pass per walker a frame; the bar is 1.5x a four-legged walker's.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const h = require('./helpers.cjs');
const { buildBug } = require('./gaitFixtures.cjs');
const { gaitLab } = require('./gaitLab.cjs');

const PARTS = (process.env.GAIT_PART || 'smoke').split(',');
const COST_N = (process.env.GAIT_COST_N || '1,10,50').split(',').map(Number);
const FILMS = process.env.GAIT_FILMS || path.join(__dirname, '../../test-results/gait-films');
const OLD_URL = process.env.GAIT_OLD_URL || process.env.OLD_APP_URL || ''; // lane evidence: an older tree served by hand (no tier runs this suite)
const STAIRS_RISE = Number(process.env.GAIT_STAIRS_RISE || 0.18);
const BIPED_MORE = (process.env.GAIT_BIPED_SCENES ?? 'slope,stairs,platform').split(',').filter(Boolean);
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

// --- the biped: the KayKit Knight (avatars pack, CC0-1.0; the same knight.glb the app serves as a player avatar) ----
/** page side: import the Knight through the app's file path (it replicates like any import) and wait for it */
async function importKnight(name, at) {
	const t = window.__tp.test.v1;
	const bytes = await (await fetch('avatars/knight.glb')).arrayBuffer();
	await t.fileHandler.importFile(new File([bytes], 'knight.glb'), name, undefined, at);
	let g;
	t.objectsGroup.subscribe((x) => (g = x))();
	for (let i = 0; i < 300; i++) {
		const k = g.children.find((c) => c.name === name);
		if (k) return k;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error('the Knight was not placed');
}
/** flat ground, four 7 cm steps and a 28 cm landing (the steps film's ground) */
const STEPS_SRC = `L.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a);
		for (let i = 0; i < 4; i++) L.box(2.4, 0.07 * (i + 1), 0.5, [0, 0.035 * (i + 1), -0.5 + i * 0.5], 0x9ca3af);
		L.box(2.4, 0.28, 1.6, [0, 0.14, 2.3], 0x9ca3af);`;
const STEP_TOPS = [0, 0.07, 0.14, 0.21, 0.28];
/** up the steps on one side, along the landing, down the other side, back along the flat (about 11 m) */
const BIPED_LOOP = [[-0.5, -2.2], [-0.5, 2.4], [0.5, 2.4], [0.5, -2.2]];
const BIPED_SPEED = 0.5; // m/s: the mover's (Follow Path's) speed, the walk only answers it
/** mac-biped-steps: the Knight's other scenes (the six-leg films' grounds): page-side ground source, the loop, the tops a
 * planted foot stands on (null = not checked: a slope, a platform), the climb a planted foot reaches. The platform
 * scene defines `frame` (the platform's child the path is in) and moves the platform in the lab's tickExtra */
const BIPED_SCENES = {
	slope: {
		src: `L.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a);
		const ang = 20 * Math.PI / 180, len = 3; L.box(2.4, 0.1, len, [0, Math.sin(ang) * len / 2 - 0.05, 0], 0xb08d57, [-ang, 0, 0]);
		L.box(2.4, Math.sin(ang) * len, 1.6, [0, Math.sin(ang) * len / 2, Math.cos(ang) * len / 2 + 0.8], 0xb08d57);`,
		loop: [[-0.5, -2.4], [-0.5, 2.0], [0.5, 2.0], [0.5, -2.4]],
		tops: null,
		climb: 0.95,
		cam: [3.6, 1.4, 0.6]
	},
	stairs: {
		src: `L.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a); const h = ${STAIRS_RISE};
		for (let i = 0; i < 3; i++) L.box(2.4, h * (i + 1), 0.5, [0, h * (i + 1) / 2, -0.5 + i * 0.5], 0x9ca3af);
		L.box(2.4, h * 4, 1.6, [0, h * 2, 1.55], 0x9ca3af);`,
		loop: [[-0.5, -2.2], [-0.5, 1.9], [0.5, 1.9], [0.5, -2.2]],
		tops: [0, 1, 2, 3, 4].map((i) => i * STAIRS_RISE),
		climb: 4 * STAIRS_RISE - 0.01,
		cam: [3.4, 1.2, 2.2]
	},
	platform: {
		src: `L.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a);
		const p = L.box(2.2, 0.12, 2.2, [0, 0.06, 0], 0x2f6f8f); p.name = 'Platform';
		L.tickExtra = (s) => { p.position.x = 1.4 * Math.sin(s * 2 * Math.PI / 8); p.position.y = 0.06 + 0.12 * Math.sin(s * 2 * Math.PI / 5); p.rotation.y = 0.5 * Math.sin(s * 2 * Math.PI / 11); };
		const frame = new THREE.Object3D(); p.add(frame); frame.position.y = -0.06;`,
		circle: [0, 0, 0.45, 0.2],
		tops: null,
		climb: 0,
		cam: [2.6, 1.6, 2.6]
	}
};

/** a film case for the Knight on one of BIPED_SCENES (page-side source) @param {any} sc */
function bipedCase(sc) {
	const at = sc.loop ? sc.loop[0] : [sc.circle[0] + sc.circle[2], sc.circle[1]];
	const drive = sc.loop ? `L.drive(k, L.loop(${JSON.stringify(sc.loop)}, ${BIPED_SPEED}));` : `L.drive(k, L.circle(${sc.circle.join(', ')}), frame);`;
	return `(async () => { const L = window.__gaitLab; const t = window.__tp.test.v1; const THREE = t.THREE; ${sc.src}
		const k = await (${importKnight.toString()})('Knight', [${at[0]}, 0, ${at[1]}]);
		const res = t.constraintEdit.makeItWalk(k.uuid); if (!res.ok) throw new Error('make it walk: ' + res.error);
		${drive}
		t.objectActions.deselectObject?.(); t.selectedObjects.set([]);
		L.follow = k.getObjectByName('hips'); L.camOffset = ${JSON.stringify(sc.cam)}; L.snap = true; })()`;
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
	biped: `(async () => { const L = window.__gaitLab; const t = window.__tp.test.v1; ${STEPS_SRC}
		const k = await (${importKnight.toString()})('Knight', [-0.5, 0, -2.2]);
		const res = t.constraintEdit.makeItWalk(k.uuid); if (!res.ok) throw new Error('make it walk: ' + res.error);
		L.drive(k, L.loop(BIPED_LOOP, BIPED_SPEED));
		t.objectActions.deselectObject?.(); t.selectedObjects.set([]);
		L.follow = k.getObjectByName('hips'); L.camOffset = [3.4, 1.0, 2.2]; L.snap = true; })()`.replace('BIPED_LOOP', JSON.stringify(BIPED_LOOP)).replace('BIPED_SPEED', String(BIPED_SPEED)),
	...Object.fromEntries(Object.entries(BIPED_SCENES).map(([name, sc]) => [`biped-${name}`, bipedCase(sc)])),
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

/** mac-biped-steps: what a walking biped costs a frame, against a four-legged walker on ik2 (the brief's bar: 1.5x) */
async function bipedCost(browser) {
	out.bipedCost = [];
	const P = await h.setupPage(browser, 'P', { context: { viewport: { width: 1280, height: 720 } } });
	await install(P.page);
	for (const n of (process.env.GAIT_BIPED_COST_N || '1,10').split(',').map(Number))
		for (const who of ['four', 'biped']) {
			const r = await P.page.evaluate(
				`(async () => { const L = window.__gaitLab; const t = window.__tp.test.v1;
				L.clear(); let g; t.objectsGroup.subscribe((x) => (g = x))();
				for (const o of [...g.children]) if (/^Knight/.test(o.name)) o.parent.remove(o);
				t.constraints.resetGovernor?.(); t.constraints.markConstraintsDirty();
				L.box(40, 0.2, 40, [0, -0.1, 0], 0x8a8f7a);
				const n = ${n}, side = Math.ceil(Math.sqrt(n));
				for (let i = 0; i < n; i++) {
					const cx = (i % side) * 2.6 - side * 1.3, cz = Math.floor(i / side) * 2.6 - side * 1.3;
					let b;
					if ('${who}' === 'four') b = L.bug({ legs: 4, kind: 'ik2', name: 'Four' + i });
					else {
						b = await (${importKnight.toString()})('Knight' + i, [cx + 0.8, 0, cz]);
						const res = t.constraintEdit.makeItWalk(b.uuid); if (!res.ok) throw new Error('make it walk: ' + res.error);
					}
					L.drive(b, L.circle(cx, cz, 0.8, 0.35, i));
				}
				t.objectActions.deselectObject?.(); t.selectedObjects.set([]);
				t.constraints.markConstraintsDirty();
				L.look([side * 1.6, side * 1.4 + 2, side * 2.2 + 2], [0, 0, 0]);
				L.start();
				await new Promise((r) => setTimeout(r, 3000));
				return L.perf(6000); })()`
			);
			const row = { who, n, ...r, perWalker: r.passMs / n };
			out.bipedCost.push(row);
			console.log(`  bipedcost ${who} n=${n}: p50 ${r.p50.toFixed(1)} p95 ${r.p95.toFixed(1)} ms, gait ${r.gaitMs.toFixed(3)} ms, pass ${r.passMs.toFixed(3)} ms (${row.perWalker.toFixed(4)} ms a walker), rays ${r.raysPerFrame.toFixed(1)}/frame, legs ${r.legs}, walking ${r.active}/${r.bodies}`);
		}
	await P.ctx.close();
	for (const n of new Set(out.bipedCost.map((x) => x.n))) {
		const four = out.bipedCost.find((x) => x.n === n && x.who === 'four'), bi = out.bipedCost.find((x) => x.n === n && x.who === 'biped');
		if (!four || !bi) continue;
		h.check(bi.dropped === 0 && bi.active === n, `${n} biped(s): all walking (${bi.active} of ${n})`);
		h.check(bi.perWalker <= 1.5 * four.perWalker, `${n} biped(s): the pass a walker is at most 1.5x a four-legged ik2 walker's (${bi.perWalker.toFixed(4)} vs ${four.perWalker.toFixed(4)} ms: ${(bi.perWalker / four.perWalker).toFixed(2)}x)`);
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
	// LANE EVIDENCE (battery.json exclude, not a battery suite): no tier runs it, so a part asked for without its old tree is FIXTURE MISSING
	if (!OLD_URL) h.fixtureMissing('GAIT_OLD_URL / OLD_APP_URL (GAIT_PART=old asks for an older tree, served by hand: this suite is lane evidence)');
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
		const t = window.__tp.test.v1 ?? window.__tp?.test.v1;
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

/** sample one walker on a page for `ms`, once a frame: its feet as the walk plants them, the IK's miss, the foot and hip
 * bones where they really are, the hips' height */
const sampleBiped = (page, name, ms) =>
	page.evaluate(
		async ({ name, ms }) => {
			const t = window.__tp.test.v1;
			const THREE = t.THREE;
			let g;
			t.objectsGroup.subscribe((x) => (g = x))();
			const k = g.getObjectByName(name);
			const hips = k.getObjectByName('hips');
			// a moving platform (the platform scene): each foot bone in the platform's own frame too
			const plat = g.getObjectByName('Platform');
			const v = new THREE.Vector3();
			const rows = [];
			const end = performance.now() + ms;
			await new Promise((done) => {
				const f = () => {
					const d = t.constraints.gaitDebug().find((x) => x.uuid === k.uuid);
					if (d) {
						const ik = [...t.constraints.lastResults.entries()].filter(([key]) => key.startsWith(k.uuid + '|')).map(([, r]) => r).filter((r) => r.miss !== undefined);
						const feet = d.feet.map((f) => {
							const bone = k.getObjectByName(f.foot);
							// the leg's top joint as the walk knows it (its IK chain's first joint: the upper leg); before the
							// walk named it, the toe's third parent (toe < foot < lower leg < upper leg)
							const hip = (f.hip && k.getObjectByName(f.hip)) || bone?.parent?.parent?.parent;
							return {
								planted: f.planted,
								swinging: f.swinging,
								reach: f.reach,
								at: bone ? bone.getWorldPosition(v).toArray() : null,
								atP: bone && plat ? plat.worldToLocal(bone.getWorldPosition(v)).toArray() : null,
								hip: hip ? hip.getWorldPosition(v).toArray() : null
							};
						});
						rows.push({ t: performance.now(), steps: d.steps, hipsY: hips.getWorldPosition(v).y, body: [k.position.x, k.position.z], feet, miss: ik.map((r) => r.miss), ok: ik.every((r) => r.ok) });
					}
					if (performance.now() < end) requestAnimationFrame(f);
					else done();
				};
				requestAnimationFrame(f);
			});
			return rows;
		},
		{ name, ms }
	);

/** what the samples say about a biped: the numbers the checks read */
function bipedStats(rows, rest, tops = STEP_TOPS) {
	const n = rows.length;
	const steps = n ? rows[n - 1].steps - rows[0].steps : 0;
	// planted feet: how far each stands off the nearest step top (rest = the foot joint's height in the shoe)
	const off = [], boneUp = [], boneFlat = [], foldSwing = [], foldPlanted = [];
	let maxY = -Infinity, bothUp = 0, misses = [], reachOver = 0, legFrac = [], slide = 0;
	let prev = null;
	// per stance (one foot planted on one spot): how far its bone travels in XZ over the whole stance (a slide)
	const stance = [], open = [];
	// on a moving platform: a stance = the frames a foot stays down; how far its bone travels in the platform's frame
	const stanceP = [], openP = [];
	let minAt = null, minFrac = Infinity;
	for (const r of rows) {
		r.feet.forEach((f, i) => {
			if (!f.atP || f.swinging) {
				if (openP[i] && openP[i].n >= 6) stanceP.push(openP[i].travel);
				openP[i] = null;
				return;
			}
			if (!openP[i]) openP[i] = { start: f.atP, travel: 0, n: 0 };
			openP[i].n++;
			openP[i].travel = Math.max(openP[i].travel, Math.hypot(f.atP[0] - openP[i].start[0], f.atP[2] - openP[i].start[2]));
		});
		r.feet.forEach((f, i) => {
			const o = open[i];
			const same = o && !f.swinging && Math.hypot(f.planted[0] - o.p[0], f.planted[2] - o.p[2]) < 1e-6;
			if (o && !same) {
				if (o.n >= 6) stance.push(o.travel);
				open[i] = null;
			}
			if (!f.swinging && f.at) {
				if (!open[i]) open[i] = { p: f.planted, start: f.at, travel: 0, n: 0 };
				const s = open[i];
				s.n++;
				s.travel = Math.max(s.travel, Math.hypot(f.at[0] - s.start[0], f.at[2] - s.start[2]));
			}
		});
		if (r.feet.every((f) => f.swinging)) bothUp++;
		misses.push(...r.miss);
		for (let i = 0; i < r.feet.length; i++) {
			const f = r.feet[i];
			if (!f.swinging) {
				const y = f.planted[1] - rest;
				off.push(tops ? Math.min(...tops.map((s) => Math.abs(y - s))) : 0);
				// the foot BONE (where the toe really is) against the step top under its plant: + above, - in it
				if (f.at && tops) {
					const top = tops.reduce((b, s) => (Math.abs(y - s) < Math.abs(y - b) ? s : b), 0);
					boneUp.push(f.at[1] - rest - top);
				}
				if (f.at) boneFlat.push(Math.hypot(f.at[0] - f.planted[0], f.at[2] - f.planted[2]));
				maxY = Math.max(maxY, y);
				// a planted foot's bone keeps still (a slide shows as the bone moving while the plant does not)
				const p = prev?.feet[i];
				if (p && !p.swinging && f.at && p.at && Math.hypot(f.planted[0] - p.planted[0], f.planted[2] - p.planted[2]) < 1e-6)
					slide = Math.max(slide, Math.hypot(f.at[0] - p.at[0], f.at[2] - p.at[2]));
			}
			if (f.hip && f.at) {
				const d = Math.hypot(f.at[0] - f.hip[0], f.at[1] - f.hip[1], f.at[2] - f.hip[2]);
				legFrac.push(d / f.reach);
				if (d / f.reach < minFrac) (minFrac = d / f.reach), (minAt = { s: +((r.t - rows[0].t) / 1000).toFixed(2), leg: i, swinging: f.swinging, body: r.body.map((x) => +x.toFixed(3)), at: f.at.map((x) => +x.toFixed(3)), hip: f.hip.map((x) => +x.toFixed(3)), planted: r.feet.map((x) => x.planted.map((y) => +y.toFixed(3))) });
				(f.swinging ? foldSwing : foldPlanted).push(d / f.reach < 0.5 ? 1 : 0);
				if (d > f.reach * 1.001) reachOver++;
			}
		}
		prev = r;
	}
	const q = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN);
	return {
		frames: n,
		steps,
		offP95: q(off, 0.95),
		offMax: q(off, 1),
		climbed: maxY,
		bothUp: bothUp / Math.max(1, n),
		missP95: q(misses, 0.95),
		missMax: q(misses, 1),
		reachOver,
		legMin: q(legFrac, 0),
		legP05: q(legFrac, 0.05),
		legP50: q(legFrac, 0.5),
		folded: legFrac.filter((x) => x < 0.5).length / Math.max(1, legFrac.length),
		foldedSwinging: foldSwing.filter(Boolean).length / Math.max(1, foldSwing.length),
		foldedPlanted: foldPlanted.filter(Boolean).length / Math.max(1, foldPlanted.length),
		boneUpP05: q(boneUp, 0.05),
		boneUpP50: q(boneUp, 0.5),
		boneUpP95: q(boneUp, 0.95),
		boneFlatP50: q(boneFlat, 0.5),
		boneFlatP95: q(boneFlat, 0.95),
		stances: stance.length,
		legMinAt: minAt,
		stancesP: stanceP.length,
		stancePP95: q(stanceP, 0.95),
		stancePMax: q(stanceP, 1),
		stanceP50: q(stance, 0.5),
		stanceP95: q(stance, 0.95),
		stanceMax: q(stance, 1),
		slide,
		hipsMin: Math.min(...rows.map((r) => r.hipsY)),
		ok: rows.every((r) => r.ok)
	};
}

/** the biped row's checks on one walk @param {string} who @param {any} st @param {number} loopMs
 * @param {{climb: number, tops: number[] | null, what: string, moving?: boolean}} o */
function bipedChecks(who, st, loopMs, o) {
	h.check(st.steps >= 30, `${who}: the Knight steps as it walks the loop (${st.steps} steps in ${(loopMs / 1000).toFixed(0)} s)`);
	h.check(st.bothUp < 0.02, `${who}: a biped's steps alternate: both feet off the ground in ${(st.bothUp * 100).toFixed(1)} % of frames`);
	if (o.tops) h.check(st.offP95 < 0.01 && st.offMax < 0.03, `${who}: planted feet stand on the floor or a step, not under it or above it (off the nearest top p95 ${(st.offP95 * 100).toFixed(1)} cm, max ${(st.offMax * 100).toFixed(1)} cm)`);
	if (o.climb) h.check(st.climbed > o.climb, `${who}: it climbed ${o.what} (highest planted foot ${st.climbed.toFixed(3)} m, over ${o.climb.toFixed(2)})`);
	h.check(st.ok && st.missP95 < 0.01 && st.missMax < 0.03, `${who}: the IK reaches every planted and swinging foot (miss p95 ${(st.missP95 * 100).toFixed(2)} cm, max ${(st.missMax * 100).toFixed(2)} cm)`);
	h.check(st.reachOver === 0, `${who}: every foot stays within its leg's reach (${st.reachOver} frames past it; leg extension p50 ${(st.legP50 * 100).toFixed(0)} %)`);
	h.check(st.folded < 0.01 && st.legMin > 0.45, `${who}: the legs do not fold (hip-to-foot under half the leg in ${(st.folded * 100).toFixed(1)} % of samples; p05 ${(st.legP05 * 100).toFixed(0)} %, shortest ${(st.legMin * 100).toFixed(0)} %)`);
	// on a moving platform the plant itself moves every frame (no stance stays on one world spot): there the bone keeps
	// still in the platform's own frame
	if (o.moving) h.check(st.stancesP > 10 && st.stancePP95 < 0.02, `${who}: a planted foot does not slide on the moving platform (over a stance its bone travels p95 ${(st.stancePP95 * 100).toFixed(1)} cm, max ${(st.stancePMax * 100).toFixed(1)} cm in the platform's frame; ${st.stancesP} stances)`);
	else h.check(st.stanceP95 < 0.02, `${who}: a planted foot does not slide (over a stance its bone travels p50 ${(st.stanceP50 * 100).toFixed(1)} cm, p95 ${(st.stanceP95 * 100).toFixed(1)} cm, max ${(st.stanceMax * 100).toFixed(1)} cm; ${st.stances} stances)`);
}

/** mac-biped-steps: tab A's Knight on another ground (BIPED_SCENES): the lab's boxes swapped, the Knight moved to the
 * new loop and driven along it, one loop sampled @param {any} A @param {string} name */
async function bipedScene(A, name) {
	const sc = BIPED_SCENES[name];
	const at = sc.loop ? sc.loop[0] : [sc.circle[0] + sc.circle[2], sc.circle[1]];
	// one source string (page.evaluate of a string runs through the devtools protocol: the page's CSP has no say)
	const drive = sc.loop ? `L.drive(k, L.loop(${JSON.stringify(sc.loop)}, ${BIPED_SPEED}));` : `L.drive(k, L.circle(${sc.circle.join(', ')}), frame);`;
	await A.page.evaluate(`(() => { const L = window.__gaitLab; const t = window.__tp.test.v1; const THREE = t.THREE;
		L.clear(); L.tickExtra = null; ${sc.src}
		let g; t.objectsGroup.subscribe((x) => (g = x))();
		const k = g.getObjectByName('Knight'); k.position.set(${at[0]}, 0, ${at[1]});
		${drive} L.start(); })()`);
	await A.page.waitForTimeout(2500); // the feet catch up with the move, the body settles
	const loopMs = sc.loop ? 23000 : 15000;
	const rows = await sampleBiped(A.page, 'Knight', loopMs);
	const rest = Math.max(0, out.biped.stack?.[0]?.home?.[0]?.[1] ?? 0);
	const st = bipedStats(rows, rest, sc.tops);
	out.biped[name] = st;
	console.log(`  biped ${name}: ${JSON.stringify(st)}`);
	bipedChecks(`A ${name}`, st, loopMs, { climb: sc.climb, tops: sc.tops, what: name === 'slope' ? 'the 20 degree slope onto the top' : `the ${Math.round(STAIRS_RISE * 100)} cm stairs onto the landing`, moving: name === 'platform' });
}

async function biped(browser) {
	out.biped = {};
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	await install(A.page);
	await A.page.evaluate(`(() => { const L = window.__gaitLab; ${STEPS_SRC} })()`);
	// O (an older build) joins first: what it logs while it boots and connects is its own (the baseline); the check is
	// on what it logs once the Knight and its walk arrive
	let O = null;
	let oBase = { errors: 0, console: 0, seen: [] };
	const noise = /favicon|peerjs|net::|WebSocket|Pointer Lock/i;
	const oErrors = () => (O.page.__errors ?? []).filter((m) => !noise.test(m));
	const oConsole = () => (O.page.__console ?? []).filter((m) => m.type === 'error' && !noise.test(m.text)).map((m) => m.text);
	if (OLD_URL) {
		O = await h.setupPage(browser, 'O', { url: OLD_URL });
		await h.connect(O, A);
		await A.page.waitForTimeout(3000);
		oBase = { errors: oErrors().length, console: oConsole().length, seen: [...oErrors(), ...oConsole()].map((m) => m.split('\n')[0].slice(0, 160)) };
	}
	// the Knight, imported the way a person drops a file in; then Inspector > Constraints > Add > Walk on legs
	const kid = await A.page.evaluate(`(${importKnight.toString()})('Knight', [-0.5, 0, -2.2]).then((k) => k.uuid)`);
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), kid);
	const add = A.page.locator('#constraints-add');
	await add.waitFor({ state: 'visible', timeout: 30000 });
	await add.click();
	await A.page.locator('[role="option"]', { hasText: 'Walk on legs' }).first().click();
	const stackOf = (page) =>
		page.evaluate(() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const k = g?.getObjectByName('Knight');
			return (k?.userData?.constraints ?? []).map((c) => ({ kind: c.kind, hull: c.hull, legs: c.legs?.map((l) => l.foot), home: c.legs?.map((l) => l.home), bone: c.bone }));
		});
	await h.eventually(() => stackOf(A.page), (s) => s.length >= 3 && s[0].kind === 'walk', 'the Inspector wrote the walk on the Knight', 10000);
	const stack = await stackOf(A.page);
	out.biped.stack = stack;
	h.check(stack[0].legs?.length === 2 && stack[0].hull === 'hips', `the Knight walks on TWO legs from its hips, not on the rig's IK control bones (${JSON.stringify(stack[0].legs)}, hull ${stack[0].hull})`);
	h.check(stack.slice(1).length === 2 && stack.slice(1).every((c) => /^ik/.test(c.kind) && stack[0].legs.includes(c.bone)), `each foot got its IK (${stack.slice(1).map((c) => c.kind + ' ' + c.bone).join(', ')})`);
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject?.());
	const rest = Math.max(0, stack[0].home?.[0]?.[1] ?? 0);

	// B (this build) and O (an older build) join A; both of this build drive the Knight from the session clock
	const B = await h.setupPageQuiet(browser, 'B', [A]);
	await h.connect(B, A);
	await install(B.page);
	await h.eventually(() => stackOf(B.page), (s) => s.length === stack.length && s[0].kind === 'walk', 'B has the Knight, its walk and its legs', 60000);
	if (O) {
		await h.eventually(() => O.page.evaluate(() => { let g; (window.__tp?.test?.v1 ?? window.__tp?.test.v1).objectsGroup.subscribe((x) => (g = x))(); return !!g?.getObjectByName('Knight'); }), (x) => x, 'O (the older build) has the Knight', 60000);
	}
	const drive = (page) =>
		page.evaluate(
			({ loop, speed }) => {
				const L = window.__gaitLab;
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				const k = g.getObjectByName('Knight');
				L.drivers = [];
				L.drive(k, L.loop(loop, speed));
				L.start();
			},
			{ loop: BIPED_LOOP, speed: BIPED_SPEED }
		);
	await drive(A.page);
	await drive(B.page);
	await A.page.waitForTimeout(1500);
	// one full loop (about 11 m at 0.5 m/s): flat, up the steps, the landing, down, flat
	const loopMs = 23000;
	const [ra, rb] = await Promise.all([sampleBiped(A.page, 'Knight', loopMs), sampleBiped(B.page, 'Knight', loopMs)]);
	for (const [who, rows] of [['A', ra], ['B', rb]]) {
		const st = bipedStats(rows, rest);
		// the same numbers on the flat stretch alone and on the steps + landing (the steps start at z -0.75)
		const flat = bipedStats(rows.filter((r) => r.body[1] < -1.2), rest);
		const steps = bipedStats(rows.filter((r) => r.body[1] > -0.75), rest);
		out.biped[who] = { all: st, flat, steps };
		console.log(`  biped ${who}: ${JSON.stringify(st)}`);
		console.log(`  biped ${who} flat:  ${JSON.stringify(flat)}`);
		console.log(`  biped ${who} steps: ${JSON.stringify(steps)}`);
		bipedChecks(who, st, loopMs, { climb: 0.27, tops: STEP_TOPS, what: 'the steps onto the landing' });
	}
	if (O) {
		const seen = await O.page.evaluate(() => {
			let g;
			(window.__tp?.test?.v1 ?? window.__tp?.test.v1).objectsGroup.subscribe((x) => (g = x))();
			const k = g?.getObjectByName('Knight');
			return { has: !!k, walkKept: (k?.userData?.constraints ?? []).some((c) => c.kind === 'walk' && c.legs?.length === 2), at: k ? k.position.toArray() : null };
		});
		const errors = oErrors().slice(oBase.errors);
		const consoleErrors = oConsole().slice(oBase.console);
		const version = await O.page.evaluate(() => document.querySelector('meta[name="version"]')?.content ?? window.__tp?.test?.v1?.appVersion ?? null).catch(() => null);
		out.biped.old = { url: OLD_URL, version, seen, baseline: oBase.seen, errors, consoleErrors: consoleErrors.slice(0, 5) };
		console.log(`  biped old (${OLD_URL}): ${JSON.stringify(out.biped.old)}`);
		h.check(seen.has && seen.walkKept, `the older peer has the Knight and keeps its walk entry (${JSON.stringify(seen)})`);
		h.check(errors.length === 0, `no page error on the older peer since the Knight arrived (${errors.slice(0, 2).join(' | ') || 'none'})`);
		h.check(consoleErrors.length === 0, `no console error on the older peer since the Knight arrived (${consoleErrors.slice(0, 2).map((m) => m.split('\n')[0]).join(' | ') || 'none'}; at boot, before it: ${oBase.seen.length})`);
		await O.ctx.close();
	} else h.fixtureMissing('GAIT_OLD_URL / OLD_APP_URL for the biped part\'s older peer (lane evidence: serve an older tree by hand)');
	await B.ctx.close();
	for (const name of BIPED_MORE) await bipedScene(A, name);
	await A.ctx.close();
}

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	if (PARTS.includes('smoke')) await smoke(browser);
	if (PARTS.includes('films')) await films(browser);
	if (PARTS.includes('cost')) await cost(browser);
	if (PARTS.includes('sync')) await sync(browser);
	if (PARTS.includes('old')) await old(browser);
	if (PARTS.includes('biped')) await biped(browser);
	if (PARTS.includes('bipedcost')) await bipedCost(browser);
	const file = process.env.GAIT_OUT;
	if (file) fs.writeFileSync(file, JSON.stringify(out, null, 1));
	await h.finish(browser);
});
