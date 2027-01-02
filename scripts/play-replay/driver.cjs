// play-replay: record a scripted Play session on a VIRTUAL clock and replay its inputs on another
// build or scene file. Used by tests/e2e/play-replay.test.cjs and cli.cjs; compare.cjs compares the
// traces. How it stays deterministic (each point was measured, see README.md here):
//  1. the page clock is Playwright's fake one, installed with a fixed time before the first
//     navigation; boot and scene load run with time flowing, then the clock is paused at a fixed
//     instant (session time 0) and only moves in QUANTUM steps, so Date.now and performance.now are
//     the same numbers in every run and the fixed-step physics accumulator repeats exactly;
//  2. Math.random is a seeded generator from the first script on;
//  3. after EVERY input the driver waits in REAL time with the clock paused: the app's chunked work
//     (scheduler.yield, promises, wasm) is not on the fake clock, and without the wait it lands at a
//     different virtual time in each run. A step of the clock starts such work too (a round's countdown deals the
//     pieces), so every QUANTUM is followed by a short real wait as well. What a wait cannot guess is a REQUEST: a
//     part the app loads on first use took longer than the fixed wait on a loaded machine, and a body then woke a few
//     steps later in one of two runs. So every wait also lasts until the page has no request open (quiet).
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const h = require('../../tests/e2e/helpers.cjs');

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
const START = 600000; // the pause instant, ms after T0: boot + load must be done by then (10 min)
const QUANTUM = 50;
const SAMPLE_EVERY = 250;
const DRAIN = 12; // real ms after every step
const QUIET = 150; // real ms after the page's last request, for what it brought to run
const QUIET_CAP = 15000;
const SETTLE = { play: 300, hud: 300, call: 100, eval: 100, key: 50, mouse: 50 };

const real = (ms) => new Promise((r) => setTimeout(r, ms));

/** a browser whose contexts carry the fake clock from their first document @param {any} browser */
function clocked(browser) {
	return {
		newContext: async (/** @type {any} */ o) => {
			const ctx = await browser.newContext(o);
			await ctx.clock.install({ time: T0 });
			return ctx;
		}
	};
}

/** the seeded Math.random (mulberry32), installed as an init script @param {number} seed */
function seedRandom(seed) {
	let s = seed >>> 0;
	Math.random = () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** in the page: start the event log (trigger log + game state + vars), stamped in session ms */
function installRecorder() {
	const s = /** @type {any} */ (window).__tp.test.v1;
	const R = (/** @type {any} */ (window).__playReplay = { events: /** @type {any[]} */ ([]), t0: performance.now() });
	const now = () => Math.round(performance.now() - R.t0);
	/** @type {Record<string, any> | null} */
	let prevT = null;
	s.flowTriggers.subscribe((/** @type {Record<string, any>} */ m) => {
		if (prevT) for (const k in m) if (!prevT[k] || prevT[k].count !== m[k].count || prevT[k].lastT !== m[k].lastT) R.events.push({ t: now(), ch: 'trigger', key: k, v: m[k].count });
		prevT = m; // the first reading is history (a loaded scene's log), not an event
	});
	let prevState = /** @type {any} */ (undefined);
	/** @type {Record<string, string>} */
	let prevVars = {};
	s.gameState.gameState.subscribe((/** @type {any} */ g) => {
		if (g.state !== prevState) R.events.push({ t: now(), ch: 'game', key: 'state', v: g.state });
		prevState = g.state;
		/** @type {Record<string, string>} */
		const next = {};
		for (const k in g.vars ?? {}) {
			next[k] = JSON.stringify(g.vars[k]);
			if (next[k] !== prevVars[k]) R.events.push({ t: now(), ch: 'var', key: k, v: g.vars[k] });
		}
		prevVars = next;
	});
}

/** in the page: one state sample @param {{ probe: string | null, deep: boolean }} o */
function takeSample(o) {
	const s = /** @type {any} */ (window).__tp.test.v1;
	const g = (/** @type {any} */ st) => {
		let v;
		st.subscribe((/** @type {any} */ x) => (v = x))();
		return /** @type {any} */ (v);
	};
	const group = g(s.objectsGroup);
	const row = (/** @type {any} */ c) => [c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w, c.visible ? 1 : 0];
	/** @type {Record<string, number>} */
	const seen = {};
	/** @type {Record<string, number[]>} */
	const objects = {};
	// key = name + ordinal among the same name: a spawned clone has a random uuid, its order is stable
	for (const c of group.children) {
		const n = c.name || c.type;
		seen[n] = (seen[n] ?? -1) + 1;
		objects[`${n}#${seen[n]}`] = row(c);
	}
	const gs = g(s.gameState.gameState);
	/** @type {any} */
	const out = {
		t: Math.round(performance.now() - /** @type {any} */ (window).__playReplay.t0),
		state: gs.state,
		round: gs.round,
		outcome: gs.outcome,
		screen: s.hudDocs.visibleScreen('scene')?.id ?? null,
		vars: gs.vars,
		objects,
		substeps: s.physics.physicsPace?.().substeps ?? null
	};
	if (o.probe) out.probe = (0, eval)(`(${o.probe})`)();
	if (o.deep) {
		// the end state also takes the named descendants (two levels), local transforms
		/** @type {Record<string, number[]>} */
		const deep = {};
		/** @type {Record<string, number>} */
		const dseen = {};
		const walk = (/** @type {any} */ parent, /** @type {string} */ at, /** @type {number} */ depth) => {
			for (const c of parent.children) {
				if (!c.name) continue;
				const base = `${at}/${c.name}`;
				dseen[base] = (dseen[base] ?? -1) + 1;
				const key = `${base}#${dseen[base]}`;
				deep[key] = row(c);
				if (depth < 2) walk(c, key, depth + 1);
			}
		};
		const top = {};
		for (const c of group.children) {
			const n = c.name || c.type;
			top[n] = (top[n] ?? -1) + 1;
			walk(c, `${n}#${top[n]}`, 1);
		}
		out.deep = deep;
		/** @type {Record<string, number>} */
		const triggers = {};
		const ft = g(s.flowTriggers);
		for (const k in ft) triggers[k] = ft[k].count;
		out.triggers = triggers;
	}
	return out;
}

class Run {
	/** @param {any} page @param {any} session */
	constructor(page, session) {
		this.page = page;
		this.session = session;
		this.t = 0;
		/** @type {any[]} */
		this.inputs = [];
		/** @type {any[]} */
		this.samples = [];
		/** @type {string[]} */
		this.notes = [];
		/** what opts.mutate returned @type {any} */
		this.mutated = null;
		/** where close() writes the end frame, or '' */
		this.shot = '';
		/** requests of the page still open, and when the last one ended (or started) @type {Set<any>} */
		this.open = new Set();
		this.lastNet = 0;
		page.on('request', (/** @type {any} */ r) => { this.open.add(r); this.lastNet = Date.now(); });
		for (const ev of ['requestfinished', 'requestfailed']) page.on(ev, (/** @type {any} */ r) => { if (this.open.delete(r)) this.lastNet = Date.now(); });
	}
	/** at least `ms` of real time, and until the page has loaded what it asked for @param {number} ms */
	async quiet(ms) {
		const t0 = Date.now();
		await real(ms);
		while (this.open.size || Date.now() - this.lastNet < QUIET) {
			if (Date.now() - t0 > QUIET_CAP) {
				this.notes.push(`t=${this.t} still loading after ${QUIET_CAP / 1000} s of real time: ${[...this.open].slice(0, 2).map((r) => r.url().slice(0, 120)).join(' ')}`);
				this.open.clear();
				break;
			}
			await real(10);
		}
	}
	sample(deep = false) {
		return this.page.evaluate(takeSample, { probe: this.session.probe ?? null, deep });
	}
	/** move the virtual clock to session time `t` (ms), sampling on the way @param {number} t */
	async advanceTo(t) {
		while (this.t < t) {
			const step = Math.min(QUANTUM, t - this.t);
			await this.page.clock.runFor(step);
			await this.quiet(DRAIN); // see 3.: what this step started (a spawned body, a script's answer) lands before the next one
			this.t += step;
			if (this.t % SAMPLE_EVERY === 0) this.samples.push(await this.sample());
		}
	}
	/** perform one input and let the page settle in real time, clock paused @param {any} input */
	async act(input) {
		const page = this.page;
		let result;
		if (input.kind === 'play') {
			await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.isLocked.set(true));
			const simOn = () => page.evaluate(() => { let v; /** @type {any} */ (window).__tp.test.v1.physics.simulating.subscribe((/** @type {any} */ x) => (v = x))(); return !!v; });
			let polls = 0;
			// a scene whose Play does not start the physics (no simOnPlay) says so: play({ sim: false })
			while (input.sim !== false && !(await simOn()) && polls++ < 200) await real(50);
			if (polls >= 200) this.notes.push(`t=${this.t} play: the simulation did not start within 10 s of real time`);
		} else if (input.kind === 'hud') {
			result = await page.evaluate((/** @type {string} */ text) => {
				const b = [...document.querySelectorAll('#hud-layer button')].find((x) => (x.textContent ?? '').includes(text));
				if (b) /** @type {HTMLElement} */ (b).click();
				return !!b;
			}, input.text);
			if (!result) this.notes.push(`t=${this.t} hud: no button "${input.text}"`);
		} else if (input.kind === 'call') {
			result = await page.evaluate(([hook, fn, args]) => /** @type {any} */ (window)[hook][fn](...args), [input.hook, input.fn, input.args ?? []]);
		} else if (input.kind === 'eval') {
			result = await page.evaluate(`(${input.src})(${JSON.stringify(input.arg ?? null)})`);
		} else if (input.kind === 'key') {
			await page.keyboard[input.action](input.key);
		} else if (input.kind === 'mouse') {
			// x, y are fractions of the 3D canvas, so a recording survives a layout change
			const box = await page.evaluate(() => { let r; /** @type {any} */ (window).__tp.test.v1.globalRenderer.subscribe((/** @type {any} */ v) => (r = v))(); const b = /** @type {any} */ (r).domElement.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
			if (input.action === 'move') await page.mouse.move(box.x + box.w * input.x, box.y + box.h * input.y);
			else await page.mouse[input.action]();
		} else throw new Error(`play-replay: unknown input kind "${input.kind}"`);
		await this.quiet(input.settleMs ?? SETTLE[/** @type {keyof typeof SETTLE} */ (input.kind)] ?? 100);
		return result;
	}
	/** the script's API: every call is logged with its session time, so a replay needs no script */
	api() {
		const log = async (/** @type {any} */ input) => {
			const settle = this.session.settle?.[input.kind];
			const entry = { t: this.t, ...input, ...(settle !== undefined ? { settleMs: settle } : {}) };
			this.inputs.push(entry);
			return this.act(entry);
		};
		return {
			wait: (/** @type {number} */ ms) => this.advanceTo(this.t + Math.ceil(ms / QUANTUM) * QUANTUM),
			play: (/** @type {{ sim?: boolean }} */ o = {}) => log({ kind: 'play', ...(o.sim === false ? { sim: false } : {}) }),
			hud: (/** @type {string} */ text) => log({ kind: 'hud', text }),
			call: (/** @type {string} */ fn, /** @type {any[]} */ ...args) => log({ kind: 'call', hook: this.session.hook, fn, args }),
			eval: (/** @type {Function | string} */ fn, /** @type {any} */ arg) => log({ kind: 'eval', src: String(fn), arg }),
			key: (/** @type {'down' | 'up' | 'press'} */ action, /** @type {string} */ key) => log({ kind: 'key', action, key }),
			mouse: (/** @type {'move' | 'down' | 'up'} */ action, x = 0.5, y = 0.5) => log({ kind: 'mouse', action, x, y }),
			/** read from the page WITHOUT logging (a closed-loop script decides on it; the replay never reads) */
			read: (/** @type {Function | string} */ fn, /** @type {any} */ arg) => this.page.evaluate(`(${String(fn)})(${JSON.stringify(arg ?? null)})`),
			now: () => this.t
		};
	}
}

/**
 * open a page on the fake clock, load the scene, pause at session time 0
 * @param {any} browser @param {any} session @param {{ scene: string, seed?: number, shot?: string, mutate?: { fn: Function | string, arg?: any, settleMs?: number } }} opts
 */
async function open(browser, session, opts) {
	const seed = opts.seed ?? session.seed ?? 1;
	const A = await h.setupPage(clocked(browser), `replay-${session.slug}`, { context: { viewport: { width: 1280, height: 720 } }, init: [seedRandom, seed] });
	const page = A.page;
	// a game whose module is not built in (the modules repo) gets its packed zips first, as its own suite does
	for (const id of session.modules ?? []) if (!(await h.installModule(A, id))) throw new Error(`play-replay: ${id}.zip is not in the modules checkout (MODULES_REPO)`);
	if (session.modules?.length) await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.modulesOpen.set(false));
	const file = fs.readFileSync(opts.scene);
	await page.evaluate(async (/** @type {number[]} */ arr) => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
		await s.sessions.applySession(payload, { backup: false });
	}, Array.from(file));
	await page.waitForTimeout(2500);
	// a deliberate change (the proof that a difference is caught) or a lane's own edit, before time 0
	const mutated = opts.mutate ? await page.evaluate(`(${String(opts.mutate.fn)})(${JSON.stringify(opts.mutate.arg ?? null)})`) : undefined;
	if (opts.mutate) await real(opts.mutate.settleMs ?? 0);
	if (session.prepare) await page.evaluate(`(${String(session.prepare)})()`);
	// a world that is generated after the load (a dungeon) is waited for in real time, before time 0
	if (session.ready) {
		let polls = 0;
		while (!(await page.evaluate(`(${String(session.ready)})()`).catch(() => false)) && polls++ < 600) await real(100);
		if (polls >= 600) throw new Error(`play-replay: ${session.slug} was not ready within 60 s (${session.ready})`);
	}
	await real(300);
	await page.clock.pauseAt(T0 + START);
	await page.evaluate(installRecorder);
	const run = new Run(page, session);
	// the jump to time 0 fired every timer that was due in those ten minutes at once: what they started must land
	// before the first input, or it lands at a different step in each run
	await run.quiet(600);
	run.mutated = mutated ?? null;
	run.shot = opts.shot ?? '';
	return { run, ctx: A.ctx, seed, sceneSha: crypto.createHash('sha256').update(file).digest('hex').slice(0, 16) };
}

/** @param {Run} run @param {any} meta @param {number} durationMs */
async function close(run, meta, durationMs) {
	const end = await run.sample(true);
	// the last frame, on the paused clock: the picture a person would see at the end of the session
	await run.quiet(0);
	if (run.shot) await run.page.screenshot({ path: run.shot });
	const events = await run.page.evaluate(() => /** @type {any} */ (window).__playReplay.events);
	return { meta: { tool: 1, ...meta, ...(run.mutated !== null ? { mutated: run.mutated } : {}), T0, quantum: QUANTUM, sampleEvery: SAMPLE_EVERY, durationMs, notes: run.notes }, inputs: run.inputs, samples: run.samples, events, end };
}

/**
 * RECORD: run the session's script once; the result holds the timed inputs AND the reference trace
 * @param {any} browser @param {any} session { slug, seed?, hook?, probe?, prepare?, script(api) }
 * @param {{ scene: string, seed?: number, shot?: string, mutate?: { fn: Function | string, arg?: any, settleMs?: number } }} opts
 */
async function record(browser, session, opts) {
	const { run, ctx, seed, sceneSha } = await open(browser, session, opts);
	try {
		await session.script(run.api());
		return await close(run, { slug: session.slug, seed, hook: session.hook ?? null, probe: session.probe ?? null, modules: session.modules ?? [], ready: session.ready ?? null, sceneSha, scene: path.basename(path.dirname(opts.scene)) }, run.t);
	} finally {
		await ctx.close();
	}
}

/**
 * REPLAY: re-issue a recording's inputs at the same session times, on this build and this scene file
 * @param {any} browser @param {any} recording what record() returned (or its JSON)
 * @param {{ scene: string, shot?: string, mutate?: { fn: Function | string, arg?: any, settleMs?: number }, prepare?: Function | string }} opts
 */
async function replay(browser, recording, opts) {
	const m = recording.meta;
	const session = { slug: m.slug, seed: m.seed, hook: m.hook, probe: m.probe, prepare: opts.prepare, modules: m.modules ?? [], ready: m.ready ?? undefined };
	const { run, ctx, seed, sceneSha } = await open(browser, session, opts);
	try {
		for (const input of recording.inputs) {
			await run.advanceTo(input.t);
			run.inputs.push(input);
			await run.act(input);
		}
		await run.advanceTo(m.durationMs);
		return await close(run, { slug: m.slug, seed, hook: m.hook, probe: m.probe, modules: m.modules ?? [], ready: m.ready ?? null, sceneSha, scene: path.basename(path.dirname(opts.scene)), replayOf: m.sceneSha }, run.t);
	} finally {
		await ctx.close();
	}
}

/** where a game's scene file is: PLAY_REPLAY_SCENES or SCENES_REPO, else the sibling scenes checkout @param {string} slug */
function sceneFile(slug) {
	const roots = [process.env.PLAY_REPLAY_SCENES, process.env.SCENES_REPO, path.resolve(__dirname, '../../../scenes'), path.resolve(__dirname, '../../../theprototype.app-scenes')].filter(Boolean);
	for (const r of roots) for (const kind of ['games', 'templates', 'examples']) {
		const f = path.join(/** @type {string} */ (r), kind, slug, 'scene.tpscene');
		if (fs.existsSync(f)) return f;
	}
	return null;
}

module.exports = { record, replay, sceneFile, T0, START, QUANTUM, SAMPLE_EVERY };
