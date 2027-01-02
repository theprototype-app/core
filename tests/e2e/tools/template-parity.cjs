#!/usr/bin/env node
// tests/e2e/tools/template-parity.cjs — 2.0 gate G3 (TEMP-08 = TEST-20): THE TEMPLATE SCREENSHOT PARITY TOOL.
// Every built-in scene (the scenes repo's index: templates, examples, games, contests) and every in-app starter
// (the app's own /templates/index.json) is shot the same way on every build, so "this cleanup changed no
// picture" is a measured claim per scene.
//
//   node tests/e2e/tools/template-parity.cjs run <app-url> --baseline <dir> [--out <dir>]
//        THE ONE COMMAND: shoot the app, compare with a stored baseline, print the table, exit 1 on a change.
//   node tests/e2e/tools/template-parity.cjs baseline <app-url> <dir>
//        store a baseline: the set shot TWICE (<dir>/run1, <dir>/run2) and the base-vs-base noise floor
//        per shot (<dir>/floor.json), with what was shot (<dir>/meta.json).
//   node tests/e2e/tools/template-parity.cjs shoot <app-url> <out-dir>
//        one set: <group>-<slug>-edit.png and <group>-<slug>-play.png per scene + shots.json.
//   node tests/e2e/tools/template-parity.cjs compare <baseline-dir> <head-dir> <out-dir>
//        no browser, no GPU: report.md (the table), report.json, index.html (base | head | diff per changed
//        shot) and <shot>-diff.png. Exit 1 when a shot moved past its limit or was not shot.
//   common: --only a,b (slug or group-slug)  --part k/n  --no-play  --scenes <dir>  --modules <dir>
//
// BUDGETS: no wait in here is open-ended. A scene has PARITY_SHOT_TIMEOUT seconds (`shotTimeoutS`, 180) from its
// boot to its last shot: past it the scene FAILS with "shot timed out after N s: <scene> <view> (at <stage>; what
// the page was doing)", it is not tried again, and the run goes on. The whole process has PARITY_RUN_TIMEOUT
// seconds (`runTimeoutS`, 5400; a baseline is two sets of about 15 minutes): past it the scenes left are reported
// as not shot, shots.json is still written and the exit code is 1; a minute later the process ends whatever it
// is doing (exit 3). A browser slot is never held past the run budget.
//
// FIXED CAMERA. The edit shot uses the editor camera the file opens on (a save stores it; the defs' `view`),
// or `camera` of that scene in template-parity.json; the tool writes it back after the load so orbit damping
// cannot drift, and records it in shots.json. The play shot is the player's first view from the spawn.
// FIXED SETTINGS. 1280x720 at scale 1, a fresh profile, the adaptive quality governor off (it would step a
// loaded machine down to another picture), reduced motion, the editor chrome hidden (the edit shot is the 3D
// view alone; the play shot is the 3D view + the HUD): a panel restyle is not a template change.
// FIXED TIME. A page clock the tool owns (CLOCK_SOURCE): performance.now() and Date stand still (it creeps a
// microsecond a frame, so no dt is ever zero) from boot until the scene has settled, then the tool steps the
// frames itself: STEP frames of 1/60 s to the edit shot, press Play, PLAY_FRAMES more to the play shot. An
// animation is at the same phase on every run whether it counts elapsed time or reads the clock, and
// Math.random is seeded. What still differs between two runs of ONE build (GPU dithering, a physics worker,
// a timer on setTimeout) is the NOISE FLOOR, which is why a baseline is two runs.
// LIMIT per shot: max(1.5 x its floor, its `max` in template-parity.json, else the default). A pixel counts as
// changed when a channel moved more than `channel` (default 16 of 255).
// Baselines are PNG sets: they live outside the repo and outside the build (a folder you name).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, 'template-parity.json'), 'utf8'));
const VIEWPORT = { width: 1280, height: 720 };
const STEP_MS = 1000 / 60;
const EDIT_FRAMES = Number(process.env.PARITY_EDIT_FRAMES ?? CONFIG.editFrames ?? 30);
const PLAY_FRAMES = Number(process.env.PARITY_PLAY_FRAMES ?? CONFIG.playFrames ?? 180);
// boot = the clock stands still from the first script; import = from the scene import; settle = only once settled
const HOLD = process.env.PARITY_HOLD || CONFIG.hold || 'boot';
// BUDGETS. No wait in here is open-ended: a scene (boot, load, edit shot, play shot) has SHOT_TIMEOUT_S, after which
// it FAILS with "shot timed out after N s: <scene> <view>" and the run goes on; the whole process has RUN_TIMEOUT_S,
// after which the scenes left are reported as not shot and the tool exits (a browser slot is never held past it).
const SHOT_TIMEOUT_S = Number(process.env.PARITY_SHOT_TIMEOUT ?? CONFIG.shotTimeoutS ?? 180);
const RUN_TIMEOUT_S = Number(process.env.PARITY_RUN_TIMEOUT ?? CONFIG.runTimeoutS ?? 5400);
const RUN_T0 = Date.now();
// test hook: PARITY_TEST_HANG=<scene>:<stage>[:spin] holds that scene at that stage (load, settle, edit, play) on a
// wait that never resolves (spin: a script that never yields the page's main thread), to prove the budget
const TEST_HANG = (process.env.PARITY_TEST_HANG || '').split(':');

// ---------------------------------------------------------------------------------------------- PNG (no library)
const CRC = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();
/** @param {Buffer} buf */
function crc32(buf) {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** 8-bit RGB / RGBA, not interlaced (what a browser screenshot is) -> RGBA @param {Buffer} buf */
function decodePng(buf) {
	if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
	let pos = 8;
	let w = 0;
	let h = 0;
	let channels = 0;
	const idat = [];
	while (pos < buf.length) {
		const len = buf.readUInt32BE(pos);
		const type = buf.toString('latin1', pos + 4, pos + 8);
		const data = buf.subarray(pos + 8, pos + 8 + len);
		if (type === 'IHDR') {
			w = data.readUInt32BE(0);
			h = data.readUInt32BE(4);
			if (data[8] !== 8 || (data[9] !== 2 && data[9] !== 6) || data[12] !== 0)
				throw new Error(
					`PNG shape not handled (depth ${data[8]}, colour ${data[9]}, interlace ${data[12]})`
				);
			channels = data[9] === 6 ? 4 : 3;
		} else if (type === 'IDAT') idat.push(data);
		else if (type === 'IEND') break;
		pos += 12 + len;
	}
	const raw = zlib.inflateSync(Buffer.concat(idat));
	const stride = w * channels;
	const out = Buffer.alloc(w * h * 4, 255);
	let prev = Buffer.alloc(stride);
	for (let y = 0; y < h; y++) {
		const f = raw[y * (stride + 1)];
		const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
		for (let x = 0; x < stride; x++) {
			const a = x >= channels ? line[x - channels] : 0;
			const b = prev[x];
			const c = x >= channels ? prev[x - channels] : 0;
			let add = 0;
			if (f === 1) add = a;
			else if (f === 2) add = b;
			else if (f === 3) add = (a + b) >> 1;
			else if (f === 4) {
				const p = a + b - c;
				const pa = Math.abs(p - a);
				const pb = Math.abs(p - b);
				const pc = Math.abs(p - c);
				add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
			}
			line[x] = (line[x] + add) & 0xff;
		}
		for (let x = 0; x < w; x++) {
			out[(y * w + x) * 4] = line[x * channels];
			out[(y * w + x) * 4 + 1] = line[x * channels + 1];
			out[(y * w + x) * 4 + 2] = line[x * channels + 2];
		}
		prev = line;
	}
	return { w, h, data: out };
}

/** @param {number} w @param {number} h @param {Buffer} rgba */
function encodePng(w, h, rgba) {
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
	const chunk = (/** @type {string} */ type, /** @type {Buffer} */ data) => {
		const head = Buffer.alloc(8);
		head.writeUInt32BE(data.length, 0);
		head.write(type, 4, 'latin1');
		const tail = Buffer.alloc(4);
		tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
		return Buffer.concat([head, data, tail]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr.set([8, 6, 0, 0, 0], 8);
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
		chunk('IEND', Buffer.alloc(0))
	]);
}

/** changed pixels between two PNG files: a channel moved more than `tol`.
 * @param {string} a @param {string} b @param {number} tol @param {string|null} diffOut */
function comparePng(a, b, tol, diffOut) {
	const A = decodePng(fs.readFileSync(a));
	const B = decodePng(fs.readFileSync(b));
	if (A.w !== B.w || A.h !== B.h)
		return {
			changed: A.w * A.h,
			total: A.w * A.h,
			fraction: 1,
			mean: 255,
			box: null,
			size: `${A.w}x${A.h} vs ${B.w}x${B.h}`
		};
	const total = A.w * A.h;
	const out = diffOut ? Buffer.alloc(total * 4) : null;
	let changed = 0;
	let sum = 0;
	const box = [A.w, A.h, -1, -1];
	for (let i = 0, p = 0; p < total; i += 4, p++) {
		const d = Math.max(
			Math.abs(A.data[i] - B.data[i]),
			Math.abs(A.data[i + 1] - B.data[i + 1]),
			Math.abs(A.data[i + 2] - B.data[i + 2])
		);
		sum += d;
		if (d > tol) {
			changed++;
			const x = p % A.w;
			const y = (p / A.w) | 0;
			if (x < box[0]) box[0] = x;
			if (y < box[1]) box[1] = y;
			if (x > box[2]) box[2] = x;
			if (y > box[3]) box[3] = y;
			if (out) out.set([255, 0, 0, 255], i);
		} else if (out) {
			const g = 200 + ((B.data[i] + B.data[i + 1] + B.data[i + 2]) / 3) * 0.2;
			out.set([g, g, g, 255], i);
		}
	}
	if (out && changed && diffOut) fs.writeFileSync(diffOut, encodePng(A.w, A.h, out));
	return {
		changed,
		total,
		fraction: changed / total,
		mean: sum / total,
		box: changed ? box : null
	};
}

// ------------------------------------------------------------------------------------------------- the scene list
const ROOT = path.resolve(__dirname, '../../../..');

/** @param {string[]} argv */
function options(argv) {
	/** @type {Record<string, string|boolean>} */
	const o = {};
	const rest = [];
	for (let i = 0; i < argv.length; i++) {
		if (!argv[i].startsWith('--')) rest.push(argv[i]);
		else if (argv[i] === '--no-play') o.noPlay = true;
		else o[argv[i].slice(2)] = argv[++i];
	}
	return { o, rest };
}

/** the scenes repo as a directory (--scenes, PARITY_SCENES_DIR, PERF_SCENES_DIR, SCENES_DIR) or a sibling
 * checkout read at a ref (PARITY_SCENES_REF, default origin/main) @param {Record<string, any>} o */
function scenesSource(o) {
	const dir =
		o.scenes ||
		process.env.PARITY_SCENES_DIR ||
		process.env.PERF_SCENES_DIR ||
		process.env.SCENES_DIR;
	if (dir) {
		const refFile = path.join(
			path.dirname(path.resolve(dir)),
			path.basename(path.resolve(dir)) + '.ref'
		);
		return {
			label: path.resolve(dir),
			ref: fs.existsSync(refFile) ? fs.readFileSync(refFile, 'utf8').trim() : null,
			read: (/** @type {string} */ rel) =>
				fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel)) : null
		};
	}
	const repo = [path.join(ROOT, 'scenes'), path.join(ROOT, 'theprototype.app-scenes')].find((p) =>
		fs.existsSync(p)
	);
	if (!repo) return null;
	const ref = process.env.PARITY_SCENES_REF || 'origin/main';
	const git = (/** @type {string[]} */ a) =>
		execFileSync('git', ['-C', repo, ...a], {
			maxBuffer: 256 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'ignore']
		});
	let sha = null;
	try {
		sha = git(['rev-parse', ref]).toString().trim();
	} catch {
		return null;
	}
	return {
		label: repo + '@' + ref,
		ref: sha,
		read: (/** @type {string} */ rel) => {
			try {
				return git(['show', ref + ':' + rel]);
			} catch {
				return null;
			}
		}
	};
}

/** @param {{read: (rel: string) => Buffer|null}} src */
function repoScenes(src) {
	const raw = src.read('index.json');
	if (!raw) throw new Error('the scenes source has no index.json');
	const index = JSON.parse(raw.toString('utf8'));
	const list = [];
	for (const [section, rows] of Object.entries(index)) {
		if (!Array.isArray(rows)) continue;
		for (const r of rows)
			if (r?.slug && r.scene)
				list.push({
					group: section,
					slug: r.slug,
					name: `${section}-${r.slug}`,
					scene: r.scene,
					modules: (r.modules ?? []).map((/** @type {any} */ m) => m.id ?? m)
				});
	}
	return list;
}

/** @template T @param {T[]} list @param {Record<string, any>} o @returns {T[]} */
function pick(list, o) {
	let out = list;
	if (o.only) {
		const want = String(o.only).split(',');
		out = out.filter((/** @type {any} */ s) => want.includes(s.slug) || want.includes(s.name));
	}
	if (o.part) {
		const [k, n] = String(o.part).split('/').map(Number);
		out = out.filter((_, i) => i % n === k - 1);
	}
	return out;
}

// ------------------------------------------------------------------------------------------------- the page clock
/** runs before any app script (helpers.setupPage `init`) @param {{hold: boolean, seed: number}} cfg */
function CLOCK_SOURCE(cfg) {
	const w = /** @type {any} */ (window);
	if (w.__parityClock) return;
	const realNow = performance.now.bind(performance);
	const realRAF = window.requestAnimationFrame.bind(window);
	const realCAF = window.cancelAnimationFrame.bind(window);
	// held: performance.now() reads `t`, which creeps 1 µs per display frame; manual: frames run only from step()
	const c = {
		held: false,
		manual: false,
		stepping: false,
		t: 0,
		queue: new Map(),
		id: 2 ** 30,
		frames: 0,
		reads: 0,
		pushed: 0
	};
	// A HELD CLOCK MUST NOT BE ABLE TO HANG A WAIT. An app may wait on wall time between tasks, with no timer and
	// no frame (`do await scheduler.yield(); while (performance.now() < end)`: the avatar shader warm when Play
	// starts). On a clock that stands still that loop never ends, and its yields go ahead of everything else on the
	// page, the tool's own next call included: the scene hung for hours. Two guards:
	// 1. while the clock is held and no step() is running (only the tool's next call can move it: display frames
	//    do arrive, but they creep it a microsecond each) scheduler.yield() is a timer task, so such a loop polls
	//    instead of flooding, the tool's next step() gets in, and the wait ends on the stepped frames: the same
	//    frames as in a run where the wait began inside a step, so the picture does not move;
	// 2. a script that reads the clock SPIN_READS times inside ONE frame is spinning on it (a wait that does not
	//    yield at all): every further read pushes the clock SPIN_PUSH_MS on until a frame comes (state().pushed,
	//    shots.json `clock.pushed`).
	const SPIN_READS = 100000;
	const SPIN_PUSH_MS = 0.05;
	performance.now = () => {
		if (!c.held) return realNow();
		if (++c.reads > SPIN_READS) {
			c.t += SPIN_PUSH_MS;
			c.pushed += SPIN_PUSH_MS;
		}
		return c.t;
	};
	const sched = /** @type {any} */ (globalThis).scheduler;
	if (sched?.yield) {
		const realYield = sched.yield.bind(sched);
		sched.yield = () =>
			c.held && !c.stepping ? new Promise((r) => setTimeout(r, 0)) : realYield();
	}
	// Date too: the session clock that phases shared animations (sessionClock.js) reads Date.now()
	const RealDate = Date;
	const EPOCH = 1767225600000; // 2026-01-01T00:00:00Z
	class ParityDate extends RealDate {
		constructor(/** @type {any[]} */ ...a) {
			if (a.length) super(.../** @type {[any]} */ (a));
			else super(ParityDate.now());
		}
		static now() {
			return c.held ? EPOCH + Math.floor(c.t) : RealDate.now();
		}
	}
	/** @type {any} */ (window).Date = ParityDate;
	window.requestAnimationFrame = (cb) => {
		if (c.manual) {
			c.queue.set(++c.id, cb);
			return c.id;
		}
		const id = ++c.id;
		const native = realRAF((ts) => {
			c.queue.delete(id);
			if (c.manual) return void c.queue.set(id, cb); // went manual while this frame was pending: step() runs it
			c.reads = 0;
			if (c.held) c.t += 0.001;
			cb(c.held ? c.t : ts);
		});
		c.queue.set(id, native);
		return id;
	};
	window.cancelAnimationFrame = (id) => {
		const v = c.queue.get(id);
		c.queue.delete(id);
		if (typeof v === 'number') realCAF(v);
	};
	const seed = (/** @type {number} */ s) => {
		let a = s >>> 0;
		Math.random = () => {
			a = (a + 0x6d2b79f5) | 0;
			let t = Math.imul(a ^ (a >>> 15), 1 | a);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	};
	w.__parityClock = {
		realRAF,
		/** from now on the clock stands still at `at` ms */
		hold(/** @type {number} */ at) {
			c.held = true;
			c.t = at;
		},
		seed,
		/** run `n` frames of `dt` ms, one per real display frame (so loads and workers keep their real pace) */
		async step(/** @type {number} */ n, /** @type {number} */ dt) {
			c.held = true;
			c.manual = true;
			c.stepping = true;
			for (let i = 0; i < n; i++) {
				await new Promise((r) => realRAF(r));
				c.reads = 0;
				c.t += dt;
				const run = [...c.queue.entries()].filter(([, v]) => typeof v === 'function');
				for (const [id] of run) c.queue.delete(id);
				for (const [, cb] of run) {
					try {
						cb(c.t);
					} catch (e) {
						console.error('[parity] frame callback threw', e);
					}
				}
				c.frames++;
			}
			await new Promise((r) => realRAF(() => realRAF(r)));
			c.stepping = false;
			return c.frames;
		},
		state: () => ({
			held: c.held,
			manual: c.manual,
			t: c.t,
			frames: c.frames,
			queued: c.queue.size,
			pushed: Math.round(c.pushed * 1000) / 1000
		})
	};
	if (cfg.seed) seed(cfg.seed);
	if (cfg.hold) w.__parityClock.hold(60000);
}

const HIDE_CHROME = 'body *:not(canvas):not(:has(canvas)){visibility:hidden!important}';
const HIDE_CHROME_PLAY =
	'body *:not(canvas):not(:has(canvas)):not(#hud-layer):not(#hud-layer *):not(:has(#hud-layer)){visibility:hidden!important}';
const STILL =
	'*{transition:none!important;animation:none!important;caret-color:transparent!important}';

// ------------------------------------------------------------------------------------------------------- shooting
/** @param {any} page @param {string} css */
async function chrome(page, css) {
	await page.evaluate((css) => {
		let el = document.getElementById('parity-style');
		if (!el) {
			el = document.createElement('style');
			el.id = 'parity-style';
			document.head.appendChild(el);
		}
		el.textContent = css;
	}, css);
}

/** one scene on a fresh page -> its shots.json row
 * @param {any} h @param {any} browser @param {any} scene @param {() => Promise<Buffer|null>|Buffer|null} bytesOf @param {string} out @param {Record<string, any>} o */
async function shootScene(h, browser, scene, bytesOf, out, o, track = {}) {
	/** where the scene is, for the budget's message @param {string} stage @param {string} [view] */
	const at = async (stage, view) => {
		track.stage = stage;
		if (view) track.view = view;
		if (TEST_HANG[0] === scene.name && TEST_HANG[1] === stage && track.page) {
			console.log(
				`  test hook: holding ${scene.name} at ${stage}${TEST_HANG[2] ? ' (' + TEST_HANG[2] + ')' : ''}`
			);
			if (TEST_HANG[2] === 'wait')
				// what an app does that waits on WALL time between tasks (the avatar shader warm): no timer, no frame
				return void (await track.page.evaluate(() => {
					(async () => {
						const end = performance.now() + 400;
						do await /** @type {any} */ (globalThis).scheduler.yield();
						while (performance.now() < end);
						/** @type {any} */ (window).__parityWaited = true;
					})();
				}));
			if (TEST_HANG[2] === 'spin') await track.page.evaluate('for (;;) {}');
			else await track.page.evaluate(() => new Promise(() => {}));
		}
	};
	track.stage = 'boot';
	track.view = 'edit';
	const row = {
		name: scene.name,
		group: scene.group,
		slug: scene.slug,
		shots: /** @type {string[]} */ ([]),
		errors: /** @type {string[]} */ ([])
	};
	const cfg = CONFIG.scenes?.[scene.name] ?? {};
	const peer = await h.setupPage(browser, scene.name, {
		context: { viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce' },
		storage: { autoQuality: 'false', ...(CONFIG.storage ?? {}) },
		init: [CLOCK_SOURCE, { hold: HOLD === 'boot', seed: 20 }]
	});
	const page = peer.page;
	track.peer = peer;
	track.page = page;
	page.on('pageerror', (/** @type {any} */ e) =>
		row.errors.push(String(e.message).split('\n')[0].slice(0, 200))
	);
	try {
		const modules = o.modules || process.env.PARITY_MODULES_DIR || process.env.PERF_MODULES_DIR;
		for (const id of scene.modules ?? []) {
			const zip = modules ? path.join(modules, id + '.zip') : h.moduleZipPath(id);
			if (!fs.existsSync(zip)) throw new Error(`no module zip for ${id} (${zip})`);
			await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.modulesOpen.set(true));
			await page.waitForTimeout(400);
			await page.getByRole('tab', { name: /^User/ }).click();
			await page.waitForTimeout(200);
			await page.locator('#install-module-zip').setInputFiles({
				name: id + '.zip',
				mimeType: 'application/zip',
				buffer: fs.readFileSync(zip)
			});
			for (const t0 = Date.now(); ;) {
				const ids = await page.evaluate(() =>
					/** @type {any} */ (window).__tp.test.v1.moduleSDK.loadedModules.map(
						(/** @type {any} */ m) => m.id
					)
				);
				if (ids.includes(id)) break;
				if (Date.now() - t0 > 30000) throw new Error(`module ${id} did not load from its zip`);
				await page.waitForTimeout(250);
			}
			await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.modulesOpen.set(false));
			await page.waitForTimeout(300);
		}
		if (HOLD === 'import')
			await page.evaluate(() => /** @type {any} */ (window).__parityClock.hold(60000));
		await at('load');
		// an in-app starter is fetched from the app under test (its own bundled copy); a repo scene comes from disk
		const loaded = await page.evaluate(
			async (/** @type {{b64: string|null, url: string|null}} */ { b64, url }) => {
				const s = /** @type {any} */ (window).__tp?.test.v1;
				let buf;
				if (url) {
					const r = await fetch(url);
					if (!r.ok) return 'fetch ' + url + ' -> ' + r.status;
					buf = await r.arrayBuffer();
				} else
					buf = Uint8Array.from(atob(/** @type {string} */ (b64)), (ch) => ch.charCodeAt(0)).buffer;
				const payload = await s.sessions.importSessionZip(buf);
				if (!payload) return 'importSessionZip returned nothing';
				await s.sessions.requestLoadSession(payload.id);
				return 'ok';
			},
			scene.url
				? { b64: null, url: scene.url }
				: { b64: /** @type {Buffer} */ (await bytesOf()).toString('base64'), url: null }
		);
		if (loaded !== 'ok') throw new Error(loaded);
		await page.waitForTimeout(1500);
		await at('settle');
		await require('../../../scripts/perfProbe.cjs').settleScene(page);
		await page.waitForTimeout(Number(CONFIG.settleMs ?? 1500));
		// a kit piece that has not arrived is drawn as a placeholder box: that is a load that failed (the pack CDN), not
		// the scene. Ask for it again; a scene that still has one is NOT SHOT (and tried once more on a fresh page)
		const holes = () =>
			page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.packRefs?.placeholderCount?.() ?? 0);
		row.placeholderRetries = 0;
		for (const t0 = Date.now(); (await holes()) > 0;) {
			if (Date.now() - t0 > 45000)
				throw new Error(
					`${await holes()} kit piece(s) never loaded (placeholder boxes in the scene)`
				);
			row.placeholderRetries++;
			await page.evaluate(() =>
				/** @type {any} */ (window).__tp.test.v1.packRefs?.retryAllPlaceholders?.()
			);
			await page.waitForTimeout(3000);
			await page
				.evaluate(() => /** @type {any} */ (window).__tp.test.v1.packRefs?.packRefsSettled?.())
				.catch(() => {});
		}
		// the camera the file opened on (or the config's), written back: BOTH the camera and the orbit target
		row.camera = await page.evaluate((/** @type {any} */ want) => {
			const s = /** @type {any} */ (window).__tp?.test.v1;
			/** @type {any} */ let cam;
			/** @type {any} */ let controls;
			s.globalCamera.subscribe((/** @type {any} */ v) => (cam = v))();
			s.orbitControls.subscribe((/** @type {any} */ v) => (controls = v))();
			if (!cam) return null;
			const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
			const pos = want?.pos ?? cam.position.toArray().map(r);
			const target = want?.target ?? (controls?.target ? controls.target.toArray().map(r) : null);
			cam.position.set(pos[0], pos[1], pos[2]);
			if (target && controls?.target) {
				controls.target.set(target[0], target[1], target[2]);
				controls.update?.();
			} else if (target) cam.lookAt(target[0], target[1], target[2]);
			cam.updateMatrixWorld(true);
			return { pos, target, fov: cam.fov ?? null };
		}, cfg.camera ?? null);
		await page.evaluate(() => {
			const s = /** @type {any} */ (window).__tp?.test.v1;
			s.toastStore?.set?.([]);
			/** @type {any} */ (window).__parityClock.seed(21);
		});
		await chrome(page, HIDE_CHROME + STILL);
		if (cfg.wet) {
			await at('wet');
			await wetStands(page);
		}
		await at('edit');
		await stepFrames(page, Number(cfg.editFrames ?? EDIT_FRAMES), !!cfg.wet);
		await takeShot(page, out, scene.name + '-edit', row);
		if (!o.noPlay && cfg.play !== false) {
			await at('play', 'play');
			await page.evaluate(() => {
				/** @type {any} */ (window).__parityClock.seed(22);
				const b = /** @type {HTMLElement|null} */ (document.querySelector('#play-button'));
				if (b) b.click();
				else /** @type {any} */ (window).__tp.test.v1.isLocked.set(true);
			});
			await chrome(page, HIDE_CHROME_PLAY + STILL);
			await page.evaluate(
				([n, dt]) => /** @type {any} */ (window).__parityClock.step(n, dt),
				[30, STEP_MS]
			);
			// a game's own start screen: press its Play / Start the way perf-games does, by a DOM click (a Playwright
			// click waits on display frames, and the frames are the tool's now)
			row.start = await page.evaluate(() => {
				const b = [...document.querySelectorAll('#hud-layer button')].find((el) =>
					/^\W*(Play|Start)\b/i.test(el.textContent ?? '')
				);
				if (b) /** @type {HTMLElement} */ (b).click();
				return b ? 'hud' : 'none';
			});
			await stepFrames(page, Number(cfg.playFrames ?? PLAY_FRAMES) - 30, !!cfg.wet);
			row.playing = await page.evaluate(() => {
				let v;
				/** @type {any} */ (window).__tp.test.v1.isLocked.subscribe(
					(/** @type {any} */ x) => (v = x)
				)();
				return v === true;
			});
			await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.toastStore?.set?.([]));
			await takeShot(page, out, scene.name + '-play', row);
		}
		track.stage = 'done';
		row.clock = await page.evaluate(() => /** @type {any} */ (window).__parityClock.state());
		if (TEST_HANG[0] === scene.name && TEST_HANG[2] === 'wait')
			console.log(
				`  test hook: the wall-time wait ${(await page.evaluate(() => /** @type {any} */ (window).__parityWaited === true)) ? 'ended' : 'DID NOT END'}; clock pushed ${row.clock.pushed} ms`
			);
		row.app = await page
			.evaluate(
				() =>
					/** @type {any} */ (window).__tp.test.v1.appVersion ??
					document.querySelector('meta[name="version"]')?.getAttribute('content') ??
					null
			)
			.catch(() => null);
	} catch (e) {
		row.errors.push(
			'SHOOT FAILED: ' +
				String(/** @type {any} */ (e)?.message ?? e)
					.split('\n')[0]
					.slice(0, 300)
		);
	}
	if (!track.timedOut) await capped(peer.ctx.close(), 15000).catch(() => {});
	return row;
}

// A PICTURE OF NOTHING proves nothing: an empty picture equals an empty picture (harbour's Play was one flat green
// for a whole baseline, the player was under water). At least FLAT_SHARE of the pixels within FLAT_CHANNEL of the
// picture's median colour = refused by name. The emptiest real shot (motion-starter play) is at 0.988.
const FLAT_CHANNEL = 16;
const FLAT_SHARE = 0.995;
/** the share of a picture that is its one main colour, 0..1 @param {Buffer} png */
function flatShare(png) {
	const { w, h, data } = decodePng(png);
	const median = [0, 1, 2].map((ch) => {
		const count = new Uint32Array(256);
		for (let i = ch; i < data.length; i += 4) count[data[i]]++;
		let sum = 0;
		let v = 0;
		while ((sum += count[v]) < (w * h) / 2) v++;
		return v;
	});
	let same = 0;
	for (let i = 0; i < data.length; i += 4)
		if (median.every((m, ch) => Math.abs(data[i + ch] - m) <= FLAT_CHANNEL)) same++;
	return same / (w * h);
}
// RAIN ("wet" of a scene in template-parity.json). The app looks for what the rain wets every 500 ms of the page clock, and
// what it finds stays DRY until its wet programs are made, up to 4 s of REAL time (wetRuntime.js SCAN_MS, MAKING_MS). The 30
// frames of an edit shot are exactly 500 ms: the look fell on the picture itself, and a dry street was 27 % of the frame.
// So a wet scene first gets WET_ROUNDS times some frames and a real wait: always the same number, so its clock is the same
// on every run.
const WET_ROUNDS = 3;
const WET_ROUND_FRAMES = 36;
const WET_STILL_MS = 4500;
/** @param {any} page */
async function wetStands(page) {
	for (let i = 0; i < WET_ROUNDS; i++) {
		await page.evaluate(
			([k, dt]) => /** @type {any} */ (window).__parityClock.step(k, dt),
			[WET_ROUND_FRAMES, STEP_MS]
		);
		await page.waitForTimeout(WET_STILL_MS);
	}
}
/** n frames; of a wet scene the last half of them (at most 30) only after the programs asked for before them are made
 * @param {any} page @param {number} n @param {boolean} wet */
async function stepFrames(page, n, wet) {
	const step = (/** @type {number} */ k) =>
		page.evaluate(
			([k, dt]) => /** @type {any} */ (window).__parityClock.step(k, dt),
			[k, STEP_MS]
		);
	if (!wet) return void (await step(n));
	const last = Math.min(30, Math.floor(n / 2));
	await step(n - last);
	await page.waitForTimeout(WET_STILL_MS);
	await step(last);
	const now = await page.evaluate(() => {
		const w = /** @type {any} */ (window).__tp.test.v1.wetRuntime?.wetDebug?.();
		return { materials: w?.materials ?? 0, mirror: !!w?.mirror?.on };
	});
	if (!now.materials || !now.mirror)
		throw new Error(`the scene is not wet in its picture (${JSON.stringify(now)})`);
}
/** why this picture is refused, or null @param {string} name @param {Buffer} png */
function refusedFlat(name, png) {
	const share = flatShare(png);
	return share >= FLAT_SHARE
		? `${name} REFUSED: ${(share * 100).toFixed(1)} % of the picture is one colour (an empty view: does the scene need a start point?)`
		: null;
}
/** one picture into the set; a nearly one-coloured one is kept beside it as <name>.refused.png and fails the scene
 * @param {any} page @param {string} out @param {string} name @param {{shots: string[], errors: string[]}} row */
async function takeShot(page, out, name, row) {
	const png = await page.screenshot();
	const why = refusedFlat(name, png);
	fs.writeFileSync(path.join(out, name + (why ? '.refused.png' : '.png')), png);
	if (why) row.errors.push('SHOOT FAILED: ' + why);
	else row.shots.push(name);
}

const TIMED_OUT = Symbol('timed out');
/** `p`, or TIMED_OUT after `ms` (the promise is left to end by itself) @param {Promise<any>} p @param {number} ms */
function capped(p, ms) {
	/** @type {any} */ let timer;
	p.catch(() => {});
	return Promise.race([
		p,
		new Promise((r) => {
			timer = setTimeout(() => r(TIMED_OUT), ms);
		})
	]).finally(() => clearTimeout(timer));
}

/** what a page that ran out of its budget is doing: is its main thread answering, do display frames arrive, and
 * what the tool's clock holds @param {any} page */
async function hangReport(page) {
	if (!page) return 'no page yet';
	const alive = await capped(
		page.evaluate(() => ({
			vis: document.visibilityState,
			clock: /** @type {any} */ (window).__parityClock?.state?.() ?? null
		})),
		4000
	).catch(
		(/** @type {any} */ e) =>
			'error ' +
			String(e?.message ?? e)
				.split('\n')[0]
				.slice(0, 80)
	);
	if (alive === TIMED_OUT) return 'the page does not answer (its main thread is busy)';
	if (typeof alive === 'string') return 'the page is gone: ' + alive;
	const frame = await capped(
		page.evaluate(
			() =>
				new Promise((r) => {
					const c = /** @type {any} */ (window).__parityClock;
					(c?.realRAF ?? requestAnimationFrame)(() => r(true));
				})
		),
		4000
	).catch(() => TIMED_OUT);
	const c = alive.clock;
	return (
		`the page answers, ${frame === TIMED_OUT ? 'NO display frame arrives' : 'display frames arrive'}, ${alive.vis}` +
		(c
			? `, clock ${c.manual ? 'stepped' : c.held ? 'held' : 'free'} at frame ${c.frames}, ${c.queued} callback(s) queued`
			: '')
	);
}

/** one scene inside its budget: a scene that passes it is closed and FAILS with the reason
 * @param {any} h @param {{browser: any, own: boolean}} B @param {any} scene @param {() => Buffer} bytesOf
 * @param {string} out @param {Record<string, any>} o */
async function shootSceneCapped(h, B, scene, bytesOf, out, o) {
	const left = RUN_TIMEOUT_S * 1000 - (Date.now() - RUN_T0);
	const fail = (/** @type {string} */ why, /** @type {Record<string, any>} */ more = {}) => ({
		name: scene.name,
		group: scene.group,
		slug: scene.slug,
		shots: /** @type {string[]} */ ([]),
		errors: ['SHOOT FAILED: ' + why],
		...more
	});
	if (left < 5000)
		return fail(`run budget of ${RUN_TIMEOUT_S} s used up before ${scene.name}`, {
			runBudget: true
		});
	const ms = Math.min(SHOT_TIMEOUT_S * 1000, left);
	/** @type {Record<string, any>} */
	const track = {};
	// a scene that cannot even boot is a failed scene, not the end of the run
	const got = await capped(
		shootScene(h, B.browser, scene, bytesOf, out, o, track).catch((/** @type {any} */ e) =>
			fail(
				`${scene.name} did not boot: ${String(e?.message ?? e)
					.split('\n')[0]
					.slice(0, 300)}`
			)
		),
		ms
	);
	if (got !== TIMED_OUT) return got;
	track.timedOut = true;
	const stage = track.stage;
	const view = track.view ?? 'edit';
	const report = await capped(hangReport(track.page), 15000).catch(() => TIMED_OUT);
	// the shots this scene did take stand in no set: a scene is whole or not shot
	for (const v of ['edit', 'play'])
		fs.rmSync(path.join(out, `${scene.name}-${v}.png`), { force: true });
	// close what hung. A context that will not close takes the browser with it (a new one for the next scene)
	const closed = track.peer
		? await capped(track.peer.ctx.close(), 15000).catch(() => TIMED_OUT)
		: TIMED_OUT;
	if (closed === TIMED_OUT) {
		if (B.own) {
			await capped(B.browser.close(), 15000).catch(() => {});
			const again = await capped(h.launch({ args: h.GPU_ARGS }), 60000).catch(() => TIMED_OUT);
			if (again === TIMED_OUT) B.dead = true;
			else B.browser = again;
		} else B.dead = true;
	}
	return fail(
		`shot timed out after ${Math.round(ms / 1000)} s: ${scene.name} ${view} (at ${stage}; ${report === TIMED_OUT ? 'no report' : report})`,
		{ timedOut: true, stage, view }
	);
}

/** @param {string} url @param {string} out @param {Record<string, any>} o */
async function shoot(url, out, o = {}) {
	process.env.APP_URL = url;
	const h = require('../helpers.cjs');
	fs.mkdirSync(out, { recursive: true });
	const src = scenesSource(o);
	if (!src)
		throw new Error(
			'no scenes: pass --scenes <dir> (a scenes repo tree), or keep a sibling scenes checkout'
		);
	/** @type {{browser: any, own: boolean, dead?: boolean}} */
	const B = { browser: o.browser, own: !o.browser };
	if (!B.browser) {
		const b = await capped(h.launch({ args: h.GPU_ARGS }), 120000);
		if (b === TIMED_OUT) throw new Error('the browser did not start in 120 s');
		B.browser = b;
	}
	const browser = B.browser;
	// the in-app starters: the list the APP serves, so a build is judged on its own bundled copies
	/** @type {any[]} */ let inapp = [];
	{
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
		const r = await ctx.request.get(new URL('templates/index.json', url).href).catch(() => null);
		if (r?.ok())
			inapp = ((await r.json()).templates ?? []).map((/** @type {any} */ t) => ({
				group: 'inapp',
				slug: t.slug,
				name: 'inapp-' + t.slug,
				url: t.scene,
				modules: []
			}));
		await ctx.close();
	}
	const every = [...repoScenes(src), ...inapp];
	// a run of one part still knows the whole list: its caller can say when the baseline holds a scene that is gone
	if (Array.isArray(o.every)) o.every.push(...every.map((s) => s.name));
	const scenes = pick(every, o);
	const t0 = Date.now();
	const rows = [];
	for (const scene of scenes) {
		const t1 = Date.now();
		/** @type {any} */
		let row = B.dead
			? {
					name: scene.name,
					group: scene.group,
					slug: scene.slug,
					shots: [],
					errors: ['SHOOT FAILED: the browser was lost to a scene that timed out']
				}
			: await shootSceneCapped(h, B, scene, () => src.read(scene.scene), out, o);
		// one retry of a scene that did not shoot (a dev server's cold chunk, a slot hiccup): a second failure stands.
		// A scene that TIMED OUT is not tried again: one hang costs one budget, not two
		if (
			!B.dead &&
			!row.timedOut &&
			!row.runBudget &&
			row.errors.some((/** @type {string} */ e) => e.startsWith('SHOOT FAILED'))
		) {
			console.log(`  retry ${scene.name}: ${row.errors.at(-1)}`);
			row = {
				...(await shootSceneCapped(h, B, scene, () => src.read(scene.scene), out, o)),
				retried: true
			};
		}
		row.seconds = Math.round((Date.now() - t1) / 100) / 10;
		rows.push(row);
		console.log(
			`shot ${row.name}: ${row.shots.length} shot(s) in ${row.seconds} s${row.errors.length ? ' · ' + row.errors.length + ' error(s): ' + row.errors[0] : ''}`
		);
	}
	const meta = {
		url,
		when: new Date().toISOString(),
		scenes: src.label,
		scenesRef: src.ref,
		hold: HOLD,
		editFrames: EDIT_FRAMES,
		playFrames: PLAY_FRAMES,
		viewport: VIEWPORT,
		remote: process.env.E2E_SLOT_REMOTE ? 'remote slot' : 'local',
		shotTimeoutS: SHOT_TIMEOUT_S,
		runTimeoutS: RUN_TIMEOUT_S,
		seconds: Math.round((Date.now() - t0) / 1000),
		part: o.part ?? null,
		rows
	};
	const file = path.join(
		out,
		o.part ? `shots-${String(o.part).replace('/', 'of')}.json` : 'shots.json'
	);
	fs.writeFileSync(file, JSON.stringify(meta, null, 1));
	if (B.own) await capped(B.browser.close(), 15000).catch(() => {});
	// the scenes that were not shot, each with its reason (a caller's list: the battery row prints one check each)
	if (Array.isArray(o.failures))
		o.failures.push(
			...rows.filter((r) =>
				r.errors.some((/** @type {string} */ e) => e.startsWith('SHOOT FAILED'))
			)
		);
	const failed = rows.filter((r) =>
		r.errors.some((/** @type {string} */ e) => e.startsWith('SHOOT FAILED'))
	).length;
	console.log(
		`${rows.reduce((n, r) => n + r.shots.length, 0)} shots of ${rows.length} scenes in ${meta.seconds} s -> ${out}${failed ? ` · ${failed} scene(s) NOT shot` : ''}`
	);
	return failed;
}

// ------------------------------------------------------------------------------------------------------ comparing
const pngs = (/** @type {string} */ dir) =>
	fs.existsSync(dir)
		? fs
				.readdirSync(dir)
				.filter((n) => n.endsWith('.png') && !n.endsWith('-diff.png'))
				.sort()
		: [];
const limits = (/** @type {string} */ shot) => {
	const scene = shot.replace(/-(edit|play)\.png$/, '');
	const kind = /-play\.png$/.test(shot) ? 'play' : 'edit';
	const s = CONFIG.scenes?.[scene] ?? {};
	return {
		max: Number(process.env.PARITY_MAX ?? s[kind + 'Max'] ?? s.max ?? CONFIG.default.max),
		channel: Number(process.env.PARITY_CHANNEL ?? s.channel ?? CONFIG.default.channel),
		why: s.why ?? null
	};
};

/** base twice -> <dir>/floor.json @param {string} dir */
function floor(dir) {
	const a = path.join(dir, 'run1');
	const b = path.join(dir, 'run2');
	/** @type {Record<string, any>} */
	const shots = {};
	for (const n of pngs(a)) {
		if (!fs.existsSync(path.join(b, n))) {
			shots[n] = { missing: 'run2' };
			continue;
		}
		const d = comparePng(path.join(a, n), path.join(b, n), limits(n).channel, null);
		shots[n] = { fraction: d.fraction, changed: d.changed, mean: Math.round(d.mean * 1000) / 1000 };
	}
	fs.writeFileSync(path.join(dir, 'floor.json'), JSON.stringify({ shots }, null, 1));
	return shots;
}

const pct = (/** @type {number} */ f) => (f * 100).toFixed(3) + ' %';

/** @param {string} base @param {string} head @param {string} out */
function compare(base, head, out) {
	fs.mkdirSync(out, { recursive: true });
	const run1 = path.join(base, 'run1');
	const run2 = path.join(base, 'run2');
	const floors = fs.existsSync(path.join(base, 'floor.json'))
		? JSON.parse(fs.readFileSync(path.join(base, 'floor.json'), 'utf8')).shots
		: {};
	const baseNames = pngs(run1);
	const headNames = pngs(head);
	const only = process.env.PARITY_ONLY_SHOT ? new RegExp(process.env.PARITY_ONLY_SHOT) : null;
	const rows = [];
	for (const n of baseNames) {
		if (only && !only.test(n)) continue;
		const lim = limits(n);
		const fl = floors[n]?.fraction ?? 0;
		const limit = Math.max(fl * 1.5, lim.max);
		if (!headNames.includes(n)) {
			rows.push({ name: n, missing: true, fail: true, floor: fl, limit });
			continue;
		}
		const diffPng = path.join(out, n.replace(/\.png$/, '-diff.png'));
		let d = comparePng(path.join(run1, n), path.join(head, n), lim.channel, diffPng);
		let against = 'run1';
		// head against the CLOSER base run: a frame that is not still matches one of two samples better
		if (d.changed && fs.existsSync(path.join(run2, n))) {
			const d2 = comparePng(path.join(run2, n), path.join(head, n), lim.channel, null);
			if (d2.fraction < d.fraction) {
				d = comparePng(path.join(run2, n), path.join(head, n), lim.channel, diffPng);
				against = 'run2';
			}
		}
		const fail = d.fraction > limit;
		if (!fail && fs.existsSync(diffPng) && !process.env.PARITY_KEEP_DIFFS) fs.rmSync(diffPng);
		rows.push({
			name: n,
			changed: d.changed,
			fraction: d.fraction,
			mean: Math.round(d.mean * 1000) / 1000,
			box: d.box,
			size: /** @type {any} */ (d).size ?? null,
			floor: fl,
			limit,
			against,
			fail,
			why: lim.why
		});
	}
	const extra = headNames.filter((n) => !baseNames.includes(n) && (!only || only.test(n)));
	const failed = rows.filter((r) => r.fail);
	let md = failed.length
		? `**${failed.length} of ${rows.length} shots changed**${extra.length ? ` · ${extra.length} new` : ''}\n\n`
		: `${rows.length} shots, no change beyond the limit${extra.length ? ` · ${extra.length} new` : ''}\n\n`;
	md +=
		'| shot | changed px | head vs base | base vs base | limit | verdict |\n|---|---:|---:|---:|---:|---|\n';
	md += rows
		.map((r) =>
			r.missing
				? `| **${r.name}** | – | – | ${pct(r.floor)} | ${pct(r.limit)} | NOT SHOT |`
				: `| ${r.fail ? '**' + r.name + '**' : r.name} | ${r.changed} | ${pct(/** @type {number} */ (r.fraction))} | ${pct(r.floor)} | ${pct(r.limit)} | ${r.fail ? 'CHANGED' + (r.size ? ' (size ' + r.size + ')' : '') : 'same'} |`
		)
		.join('\n');
	if (extra.length) md += `\n\nNot in the baseline (new on the head): ${extra.join(', ')}`;
	md += '\n';
	fs.writeFileSync(path.join(out, 'report.md'), md);
	fs.writeFileSync(
		path.join(out, 'report.json'),
		JSON.stringify({ base, head, rows, extra }, null, 1)
	);
	// the page a person opens: base | head | diff for every changed shot (files referenced in place)
	const rel = (/** @type {string} */ p) => path.relative(out, p).split(path.sep).join('/');
	const cell = (/** @type {string} */ p, /** @type {string} */ t) =>
		`<figure><a href="${rel(p)}"><img loading="lazy" src="${rel(p)}"></a><figcaption>${t}</figcaption></figure>`;
	const html =
		`<!doctype html><meta charset="utf-8"><title>Template parity</title><style>body{font:14px system-ui;margin:24px;background:#16181c;color:#e6e6e6}section{margin:0 0 28px}.r{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}img{width:100%;display:block;border:1px solid #333}figure{margin:0}figcaption{color:#9aa;font-size:12px;padding:2px 0}h2{font-size:15px;margin:0 0 6px}a{color:inherit}</style>` +
		`<h1>${failed.length ? failed.length + ' of ' + rows.length + ' shots changed' : rows.length + ' shots, no change beyond the limit'}</h1>` +
		failed
			.map((r) =>
				r.missing
					? `<section><h2>${r.name}: not shot on the head</h2><div class="r">${cell(path.join(run1, r.name), 'base')}</div></section>`
					: `<section><h2>${r.name}: ${pct(/** @type {number} */ (r.fraction))} changed (limit ${pct(r.limit)}, base vs base ${pct(r.floor)})</h2><div class="r">${cell(path.join(base, /** @type {string} */ (r.against), r.name), 'base (' + r.against + ')')}${cell(path.join(head, r.name), 'head')}${cell(path.join(out, r.name.replace(/\.png$/, '-diff.png')), 'changed pixels in red')}</div></section>`
			)
			.join('');
	fs.writeFileSync(path.join(out, 'index.html'), html);
	return { rows, extra, failed: failed.length, md };
}

/** @param {string} url @param {string} dir @param {Record<string, any>} o */
async function baseline(url, dir, o = {}) {
	let notShot = 0;
	for (const run of ['run1', 'run2']) notShot += await shoot(url, path.join(dir, run), o);
	const shots = floor(dir);
	const names = Object.keys(shots);
	const over = names.filter((n) => shots[n].missing || shots[n].fraction * 1.5 > limits(n).max);
	const meta = {
		url,
		when: new Date().toISOString(),
		commit: o.commit ?? null,
		label: o.label ?? null,
		shots: names.length,
		notShot,
		overDefault: over
	};
	if (!o.part) fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 1));
	console.log(
		`baseline ${dir}: ${names.length} shots; base vs base past its configured limit on ${over.length}${over.length ? ': ' + over.map((n) => `${n} ${shots[n].missing ? 'MISSING' : pct(shots[n].fraction)}`).join(', ') : ''}`
	);
	// noise past the default limit is information (name the scene in template-parity.json with a reason), not a failure
	return notShot;
}

module.exports = {
	shoot,
	compare,
	baseline,
	floor,
	comparePng,
	decodePng,
	encodePng,
	flatShare,
	refusedFlat,
	limits,
	CONFIG,
	CLOCK_SOURCE,
	capped,
	TIMED_OUT,
	repoScenes,
	scenesSource,
	pick
};

if (require.main === module) {
	const [cmd, ...argv] = process.argv.slice(2);
	const { o, rest } = options(argv);
	const usage = () => {
		console.error(
			'usage: template-parity.cjs run <url> --baseline <dir> [--out <dir>] | baseline <url> <dir> | shoot <url> <out> | compare <baseline> <head> <out> | floor <baseline>\n       [--only a,b] [--part k/n] [--no-play] [--scenes <dir>] [--modules <dir>]'
		);
		process.exit(2);
	};
	// the last line of defence: whatever a wait in here missed, the process (and the browser slot it holds) ends
	// a minute after the run budget
	if (['shoot', 'baseline', 'run'].includes(cmd))
		setTimeout(
			() => {
				console.error(
					`SCRIPT FAILED: run budget of ${RUN_TIMEOUT_S} s used up and the tool did not end by itself: exit 3`
				);
				process.exit(3);
			},
			RUN_TIMEOUT_S * 1000 + 60000
		).unref();
	(async () => {
		if (cmd === 'shoot' && rest.length === 2) return (await shoot(rest[0], rest[1], o)) ? 1 : 0;
		if (cmd === 'baseline' && rest.length === 2)
			return (await baseline(rest[0], rest[1], o)) ? 1 : 0;
		if (cmd === 'floor' && rest.length === 1)
			return void console.log(JSON.stringify(floor(rest[0]), null, 1)) ?? 0;
		if (cmd === 'compare' && rest.length === 3) {
			const r = compare(rest[0], rest[1], rest[2]);
			console.log(r.md);
			return r.failed ? 1 : 0;
		}
		if (cmd === 'run' && rest.length === 1 && o.baseline) {
			const out = String(
				o.out ?? path.join(require('os').tmpdir(), 'template-parity-' + Date.now())
			);
			const notShot = await shoot(rest[0], path.join(out, 'head'), o);
			if (o.only || o.part)
				process.env.PARITY_ONLY_SHOT =
					'^(' +
					pngs(path.join(out, 'head'))
						.map((n) => n.replace(/-(edit|play)\.png$/, ''))
						.join('|') +
					')-';
			const r = compare(String(o.baseline), path.join(out, 'head'), path.join(out, 'diff'));
			console.log(r.md + `\nreport: ${path.join(out, 'diff', 'index.html')}`);
			return r.failed || notShot ? 1 : 0;
		}
		return usage();
	})().then(
		(rc) => process.exit(rc ?? 0),
		(e) => {
			console.error('SCRIPT FAILED: ' + (e?.stack ?? e));
			process.exit(2);
		}
	);
}
