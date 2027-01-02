#!/usr/bin/env node
// @ts-nocheck — a Playwright driver; the page-side code runs in the app, not under checkJs
// 48 D1 — THE DEBUGGER'S PERF GATE: "zero cost when no breakpoint".
//
// The flow tick is pumped N times SYNCHRONOUSLY (flowRuntime.pumpFlowTick, the XR pump) over a
// synthetic graph sized like a big game's Main graph — event chains (On Click -> Counter -> Map
// Range -> Math -> Compare -> Gate), a Delay per chain, and a Spin effect per chain on its own box —
// with a click every 15 ticks, so applyNodeTrigger's path is in the measurement too. The rAF loop
// cannot interleave a synchronous loop, so the number is the tick's own cost on this machine.
//
//   APP_URL=https://localhost:5491/ node scripts/flow-debug-bench.cjs [--label lane] [--out file.json]
//
// Rounds alternate scenarios and the MEDIAN ms/tick per scenario is reported. Run it against this
// build and against the base (an older build has no debugger: its `idle` is the only scenario),
// under `e2e-slot --exclusive` — a timing.
const { chromium } = require('playwright');
const fs = require('fs');

const URL = process.env.APP_URL || 'https://localhost:5491/';
const arg = (name, fallback) => {
	const i = process.argv.indexOf(name);
	return i !== -1 ? process.argv[i + 1] : fallback;
};
const LABEL = arg('--label', 'build');
const OUT = arg('--out', null);
const CHAINS = Number(arg('--chains', '40'));
const TICKS = Number(arg('--ticks', '600'));
const ROUNDS = Number(arg('--rounds', '7'));
// --profile <file.cpuprofile>: a V8 CPU profile of the idle rounds (open it in DevTools, or diff two)
const PROFILE = arg('--profile', null);
// --effects: each chain also drives the Effects family on its box (Pulse from its Map Range, Light Switch, Press
// Button and Sound from its click, Light Intensity, Highlight, Particles), so the definitions' `tick` / `tickPairs`
// (NODE-01) are in the measured tick too
const EFFECTS = process.argv.includes('--effects');
// --music: each chain also drives a Note Trigger (from its click) and a Device Param (from its Map Range) on its
// box, so the Music family's effect apply (NODE-01: the definition's `tick`) is in the measured tick too
const MUSIC = process.argv.includes('--music');
// --anim: each chain also drives the Animation family on its box (Shake, Orbit, Bounce, Rotor, Oscillate and Move To
// from its click, Wind Sway, Body Wave, Path Patrol, Play Animation from its click, Blend by Speed from its Map Range,
// Set Animation Parameter), so the definitions' `tick` / `tickPairs` (NODE-01 part c) are in the measured tick too
const ANIM = process.argv.includes('--anim');
// --game: each chain also drives the Game and HUD families' fires (NODE-01: the definitions' `fire` and `hudState`):
// Set Variable, Set Game State, HUD Set, HUD Rows, HUD Screen and Show / Hide Element from its click, HUD Text from its
// Counter and HUD Bar from its Map Range (published at the HUD's 10 Hz)
const GAME = process.argv.includes('--game');
// --part-a: each chain also carries the Triggers / Input / Character halves (NODE-01 part A): Move Speed, Camera
// Follow (stop) and Possess Object (release) take their `trigger.act` turn on its click, a Random rerolled by the click
// feeds its Math, a Slider and a Color Picker drive its box (`drive`), and an unpressed Key Press sits in the graph
const PART_A = process.argv.includes('--part-a');
// --logic: each chain also drives the Logic family's effects on its box (Look At the next box, Set Color, Visibility
// from its Compare, Set Shader Uniform, the two constraint nodes, Walk on Legs) and a Sequence off its click into a
// second Delay, so the definitions' `tick` and `schedule` (NODE-01 part D) are in the measured tick too
const LOGIC = process.argv.includes('--logic');

(async () => {
	const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=default'] });
	const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
	await ctx.addInitScript(() => {
		localStorage.setItem('debugStores', 'true');
		localStorage.setItem('hasSeenDisclaimer', 'true');
		localStorage.setItem('hasSeenWelcome', 'true');
	});
	const page = await ctx.newPage();
	await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
	await page.waitForFunction(() => window.__tp?.test.v1 && !!window.__tp.test.v1.flowRuntime && !!window.__tp.test.v1.moduleSDK, null, { timeout: 120000 });
	await page.waitForTimeout(3000);
	const info = await page.evaluate(async ({ chains, effects, music, anim, game, partA, logic }) => {
		const s = window.__tp?.test.v1;
		const boxes = [];
		for (let i = 0; i < chains; i++) {
			s.commandsHandler.sceneCommand('/create box');
		}
		await new Promise((r) => setTimeout(r, 2500));
		let group;
		s.objectsGroup.subscribe((v) => (group = v))();
		for (const c of group.children) if (c.isMesh) boxes.push(c.uuid);
		const nodes = [];
		const edges = [];
		const N = (id, type, data = {}) => nodes.push({ id, type, position: { x: 0, y: 0 }, data: { type, ...data } });
		const E = (source, target, targetHandle) =>
			edges.push({ id: 'e-' + source + '-' + target + (targetHandle ? '.' + targetHandle : ''), source, target, ...(targetHandle ? { targetHandle } : {}) });
		for (let i = 0; i < chains; i++) {
			N('c' + i, 'onclick');
			N('n' + i, 'counter', { step: 1, op: 'up' });
			N('m' + i, 'maprange', { inMin: 0, inMax: 10, outMin: 0, outMax: 1, clamp: false });
			N('x' + i, 'math', { op: 'add', b: 1 });
			N('q' + i, 'compare', { op: 'gt', b: 2 });
			N('g' + i, 'gate', { op: 'and' });
			N('d' + i, 'delay', { seconds: 0.2, pulse: 0.3 });
			N('s' + i, 'spin', { axis: 'y', speed: 1 + (i % 3) });
			N('o' + i, 'objectselector', { selected: boxes[i % boxes.length] });
			E('c' + i, 'n' + i, 'trigger');
			E('n' + i, 'm' + i, 'a');
			E('m' + i, 'x' + i, 'a');
			E('x' + i, 'q' + i, 'a');
			E('q' + i, 'g' + i, 'a');
			E('c' + i, 'd' + i, 'trigger');
			E('d' + i, 'g' + i, 'b');
			E('g' + i, 's' + i, 'speed'); // pulled every tick: the whole chain evaluates
			E('s' + i, 'o' + i);
			if (effects) {
				const fx = [
					['pu', 'pulse', { amount: 0.1, speed: 2 }, 'm', 'speed'],
					['ls', 'lightswitch', { on: true, fade: 0.3, glow: true }, 'c', 'trigger'],
					['li', 'lightintensity', { level: 1, fade: 0.5, glow: true }],
					['hl', 'highlight', {}],
					['pb', 'pressbutton', {}, 'c', 'trigger'],
					['so', 'sound', { volume: 0 }, 'c', 'trigger'],
					['pa', 'particle', {}]
				];
				for (const [id, type, data, from, handle] of fx) {
					N(id + i, type, data);
					if (from) E(from + i, id + i, handle);
					E(id + i, 'o' + i);
				}
			}
			if (anim) {
				const an = [
					['sh', 'shake', { intensity: 0.05, speed: 10 }],
					['ob', 'orbit', { radius: 0.2, speed: 1 }],
					['bo', 'bounce', { amplitude: 0.1, speed: 2 }],
					['ro', 'rotor', {}],
					['os', 'oscillate', {}, 'c', 'trigger'],
					['mt', 'moveto', {}, 'c', 'trigger'],
					['ws', 'windsway', {}],
					['bw', 'bodywave', {}],
					['pp', 'pathpatrol', { waypoints: [[0, 0, 0], [1, 0, 0]], speed: 1 }],
					['pl', 'playanim', {}, 'c', 'trigger'],
					['bs', 'blendspeed', {}, 'm', 'speed'],
					['sp', 'setanimparam', { param: 'speed', value: 1 }]
				];
				for (const [id, type, data, from, handle] of an) {
					N(id + i, type, data);
					if (from) E(from + i, id + i, handle);
					E(id + i, 'o' + i);
				}
			}
			if (game) {
				const acts = [
					['sv', 'setvariable', { name: 'score' + (i % 4), op: 'add', value: 1 }],
					['sg', 'setgamestate', { state: 'playing' }],
					['hs', 'hudset', { element: 'set' + i, value: i }],
					['hr', 'hudrows', { element: 'list' + i, op: 'set', text: 'row' }],
					['hc', 'hudscreen', { screen: 'main', action: 'show' }],
					['hv', 'hudvisible', { element: 'txt' + i, action: 'toggle' }]
				];
				for (const [id, type, data] of acts) {
					N(id + i, type, data);
					E('c' + i, id + i, 'trigger');
				}
				N('ht' + i, 'hudtext', { element: 'txt' + i, format: '{v}', decimals: 0 });
				N('hb' + i, 'hudbar', { element: 'bar' + i, min: 0, max: 1 });
				N('hl' + i, 'hudlist', { element: 'list' + i, title: 'L', rows: 5 });
				E('n' + i, 'ht' + i, 'value');
				E('m' + i, 'hb' + i, 'value');
			}
			if (music) {
				N('nt' + i, 'notetrigger', { note: 60 + (i % 12), velocity: 0.8 });
				N('dp' + i, 'deviceparam', { key: 'level', value: 0 });
				E('c' + i, 'nt' + i, 'trigger');
				E('m' + i, 'dp' + i, 'value');
				E('nt' + i, 'o' + i);
				E('dp' + i, 'o' + i);
			}
			if (partA) {
				N('ms' + i, 'movespeed', { value: 0.1 });
				N('cf' + i, 'camerafollow');
				N('po' + i, 'possessnode');
				N('ra' + i, 'random', { min: 0, max: 1 });
				N('sl' + i, 'slider', { value: 20 });
				N('cp' + i, 'colorpicker', { color: '#336699' });
				N('kp' + i, 'keypress', { code: 'KeyJ' });
				E('c' + i, 'ms' + i, 'set');
				E('c' + i, 'cf' + i, 'stop');
				E('c' + i, 'po' + i, 'release');
				E('c' + i, 'ra' + i, 'reroll');
				E('ra' + i, 'x' + i, 'b');
				E('sl' + i, 'o' + i);
				E('cp' + i, 'o' + i);
			}
			if (logic) {
				const lx = [
					['la', 'lookat', { target: boxes[(i + 1) % boxes.length] }],
					['sc', 'setcolor', { color: i % 2 ? '#ff4000' : '#00a0ff' }],
					['vi', 'visibility', { on: true }, 'q', 'on'],
					['su', 'setuniform', { uniform: 'u_bench', value: 0.5 }, 'm', 'value'],
					['cw', 'constraintweight', { constraint: '1', weight: 1 }, 'm', 'weight'],
					['ct', 'constrainttarget', { constraint: '1', target: boxes[(i + 2) % boxes.length] }],
					['wl', 'walkonlegs', { on: true, pace: 1 }]
				];
				for (const [id, type, data, from, handle] of lx) {
					N(id + i, type, data);
					if (from) E(from + i, id + i, handle);
					E(id + i, 'o' + i);
				}
				N('se' + i, 'sequence', { delay1: 0, delay2: 0.1, delay3: 0.1, delay4: 0.1, pulse: 0.3 });
				N('d2' + i, 'delay', { seconds: 0.1, pulse: 0.3 });
				E('c' + i, 'se' + i, 'trigger');
				edges.push({ id: 'e-se' + i + '-d2' + i, source: 'se' + i, sourceHandle: 'step3', target: 'd2' + i, targetHandle: 'trigger' });
				E('d2' + i, 'n' + i, 'trigger'); // the derived stamp reaches a push consumer (the Counter)
			}
		}
		s.flowGraphs.update((g) => ({ ...g, scene: { nodes, edges } }));
		s.flowNodes.set(nodes);
		s.flowEdges.set(edges);
		s.isLocked.set(true); // Play: the debugger only arms there
		return { nodes: nodes.length, edges: edges.length, boxes: boxes.length, debugger: !!s.flowDebug, effects, music, anim, game, partA, logic };
	}, { chains: CHAINS, effects: EFFECTS, music: MUSIC, anim: ANIM, game: GAME, partA: PART_A, logic: LOGIC });
	await page.waitForTimeout(1500);
	console.log(`${LABEL}: graph ${info.nodes} nodes / ${info.edges} edges on ${info.boxes} boxes; debugger ${info.debugger ? 'present' : 'absent'}`);

	const scenarios = info.debugger ? ['idle', 'armed'] : ['idle'];
	const cdp = PROFILE ? await ctx.newCDPSession(page) : null;
	if (cdp) {
		await cdp.send('Profiler.enable');
		await cdp.send('Profiler.setSamplingInterval', { interval: 50 });
	}
	/** @type {Record<string, number[]>} */
	const samples = Object.fromEntries(scenarios.map((s) => [s, []]));
	/** @type {any[]} */
	const profiles = [];
	for (let round = 0; round < ROUNDS; round++) {
		for (const scenario of scenarios) {
			if (cdp && scenario === 'idle') await cdp.send('Profiler.start');
			const ms = await page.evaluate(
				({ scenario, ticks, chains }) => {
					const s = window.__tp?.test.v1;
					const fr = s.flowRuntime;
					// armed = a breakpoint on a node no event reaches (the cost of LOOKING, never pausing)
					if (s.flowDebug) s.flowDebug.toggleBreakpoint('g0', scenario === 'armed');
					// the synthetic clock only ever moves FORWARD across rounds: runTick drops a tick whose
					// `now` is not past the last one it ran (a round restarting at performance.now()
					// after the previous round ran 10 s ahead measured nothing but that early return)
					let now = Math.max(performance.now(), window.__benchNow ?? 0);
					// warm up: let the arming reach the runtime and the memo/JIT settle
					for (let i = 0; i < 60; i++) fr.pumpFlowTick((now += 16.7));
					const t0 = performance.now();
					for (let i = 0; i < ticks; i++) {
						now += 16.7;
						if (i % 15 === 0) fr.applyNodeTrigger('c' + (i % chains), (Date.now() % 86400000) / 1000, false);
						fr.pumpFlowTick(now);
					}
					const per = (performance.now() - t0) / ticks;
					window.__benchNow = now;
					if (s.flowDebug) s.flowDebug.toggleBreakpoint('g0', false);
					return per;
				},
				{ scenario, ticks: TICKS, chains: CHAINS }
			);
			if (cdp && scenario === 'idle') {
				const { profile } = await cdp.send('Profiler.stop');
				profiles.push(profile);
			}
			samples[scenario].push(ms);
			await page.waitForTimeout(300);
		}
	}
	const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
	const result = { label: LABEL, url: URL, graph: info, ticks: TICKS, rounds: ROUNDS };
	for (const scenario of scenarios) {
		result[scenario] = { medianMs: Number(median(samples[scenario]).toFixed(4)), samples: samples[scenario].map((x) => Number(x.toFixed(4))) };
		console.log(`${LABEL} ${scenario}: median ${result[scenario].medianMs} ms/tick  (${result[scenario].samples.join(', ')})`);
	}
	const paused = await page.evaluate(() => window.__tp.test.v1.flowRuntime.flowDebugRuntime?.().paused ?? false);
	result.neverPaused = !paused;
	if (OUT) fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
	if (PROFILE && profiles.length) {
		// self time per function (url:line), summed over every idle round — the diffable summary
		/** @type {Record<string, number>} */
		const self = {};
		for (const prof of profiles) {
			const dt = prof.timeDeltas ?? [];
			const byId = new Map(prof.nodes.map((n) => [n.id, n]));
			prof.samples.forEach((id, i) => {
				const n = byId.get(id);
				const f = n.callFrame;
				const key = (f.functionName || '(anon)') + ' ' + String(f.url).replace(/^.*\/src\//, 'src/').replace(/\?.*$/, '') + ':' + (f.lineNumber + 1);
				self[key] = (self[key] ?? 0) + (dt[i] ?? 0) / 1000;
			});
		}
		const top = Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 40);
		fs.writeFileSync(PROFILE, JSON.stringify(profiles[profiles.length - 1]));
		fs.writeFileSync(PROFILE + '.top.txt', top.map(([k, v]) => v.toFixed(1).padStart(9) + ' ms  ' + k).join('\n') + '\n');
		console.log(`${LABEL}: profile -> ${PROFILE} (+ .top.txt)`);
	}
	await browser.close();
})().catch((error) => {
	console.error(error);
	process.exit(2);
});
