// NODE-14 spike step 5 (not for merge): agents writing a code VALUE node as node({...}) vs today's bare body +
// separate socket lists. Same tasks, same hidden cases, both arms; a fresh `claude -p` per attempt (no tools).
//   node scripts/spike-node-shape/agentAB.mjs <outDir> [--model sonnet] [--runs 3] [--jobs 4] [--only t1,t2]
//   node scripts/spike-node-shape/agentAB.mjs <outDir> --selftest     (the reference answers, no model)
// A reply the app would refuse (does not parse / wrong shape) goes back to the model with the refusal, up to
// MAX_TURNS; behaviour is never fed back. The app runs only bare bodies today, so both arms are scored here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseNodeModule, compileNode, SIGNATURES } from './nodeShape.js';
import { scriptInputs, scriptOutputs, coerceInput, harvestOutputs, SCRIPT_HELPERS } from '../../src/lib/scriptIO.js';

const argv = process.argv.slice(2);
const flag = (n, d) => (argv.includes('--' + n) ? argv[argv.indexOf('--' + n) + 1] : d);
const OUT = path.resolve(argv[0] ?? 'ab-out');
const MODEL = flag('model', 'sonnet');
const RUNS = +flag('runs', 3);
const JOBS = +flag('jobs', 4);
const ONLY = flag('only', '')?.split(',').filter(Boolean);
const MAX_TURNS = 3;
fs.mkdirSync(OUT, { recursive: true });

const TAU = Math.PI * 2;
const { dist, lerp, clamp } = SCRIPT_HELPERS;
const gate = (i) => ({ open: i.score >= i.target, remaining: Math.max(0, i.target - i.score) });
const fade = (i) => ({ alpha: i.far <= i.near ? (dist(i.a, i.b) <= i.near ? 1 : 0) : clamp((i.far - dist(i.a, i.b)) / (i.far - i.near), 0, 1) });

const GATE = {
	bare: { code: 'return { open: inputs.score >= inputs.target, remaining: Math.max(0, inputs.target - inputs.score) };', inputs: [{ name: 'score', type: 'number', value: 0 }, { name: 'target', type: 'number', value: 10 }], outputs: [{ name: 'open', type: 'boolean' }, { name: 'remaining', type: 'number' }] },
	node: `export default node({\n\tname: 'Score gate',\n\tinputs: { score: { id: 'score', type: 'number', value: 0 }, target: { id: 'target', type: 'number', value: 10 } },\n\toutputs: { open: { id: 'open', type: 'boolean' }, remaining: { id: 'remaining', type: 'number' } },\n\teval(inputs) {\n\t\treturn { open: inputs.score >= inputs.target, remaining: Math.max(0, inputs.target - inputs.score) };\n\t}\n});\n`
};
const FADE_BODY = 'const d = dist(inputs.a, inputs.b);\nconst alpha = inputs.far <= inputs.near ? (d <= inputs.near ? 1 : 0) : clamp((inputs.far - d) / (inputs.far - inputs.near), 0, 1);\nreturn { alpha };';
const FADE = {
	bare: { code: FADE_BODY, inputs: [{ name: 'a', type: 'vector3' }, { name: 'b', type: 'vector3' }, { name: 'near', type: 'number', value: 1 }, { name: 'far', type: 'number', value: 5 }], outputs: [{ name: 'alpha', type: 'number' }] },
	node: `export default node({\n\tname: 'Distance fade',\n\tinputs: { a: { id: 'a', type: 'vector3' }, b: { id: 'b', type: 'vector3' }, near: { id: 'near', type: 'number', value: 1 }, far: { id: 'far', type: 'number', value: 5 } },\n\toutputs: { alpha: { id: 'alpha', type: 'number' } },\n\teval(inputs, params, { dist, clamp }) {\n\t\t${FADE_BODY.replace(/\n/g, '\n\t\t')}\n\t}\n});\n`
};

/** wired = values by socket id; unlisted inputs are unwired (their declared default applies) */
const TASKS = [
	{
		id: 't1-gate', kind: 'create',
		say: 'Make a value node "Score gate". Inputs: `score` (number, default 0) and `target` (number, default 10). Outputs: `open` (boolean): true when score has reached target (score >= target); `remaining` (number): how many points are still missing, never below 0.',
		ref: gate, defaults: { score: 0, target: 10 },
		cases: [{ w: { score: 3 } }, { w: { score: 10 } }, { w: { score: 12, target: 20 } }, { w: { score: 25, target: 20 } }, { w: {} }, { w: { target: 0 } }]
	},
	{
		id: 't2-fade', kind: 'create',
		say: 'Make a value node "Distance fade". Inputs: `a` and `b` (vector3 points), `near` (number, default 1), `far` (number, default 5). Output: `alpha` (number): 1 when the distance between a and b is at most near, 0 when it is at least far, a straight line in between. When far is not greater than near: 1 at or inside near, else 0.',
		ref: fade, defaults: { a: [0, 0, 0], b: [0, 0, 0], near: 1, far: 5 },
		cases: [{ w: { a: [0, 0, 0], b: [3, 0, 0] } }, { w: { a: [0, 0, 0], b: [0, 0.5, 0] } }, { w: { a: [1, 2, 3], b: [1, 2, 13] } }, { w: { a: [0, 0, 0], b: [0, 4, 3], near: 2, far: 10 } }, { w: { a: [0, 0, 0], b: [2, 0, 0], near: 3, far: 3 } }, { w: { a: [0, 0, 0], b: [4, 0, 0], near: 3, far: 3 } }, { w: { b: [0, 0, 2] } }]
	},
	{
		id: 't3-pulse', kind: 'create',
		say: 'Make a value node "Pulse". Inputs: `speed` (number, default 1: cycles per second), `low` (number, default 0), `high` (number, default 1). It uses the scene time in seconds. With wave = 0.5 + 0.5 * sin(time * speed * 2 * PI): output `value` (number) = low + (high - low) * wave, and output `peak` (boolean) = true while wave is at least 0.9.',
		ref: (i, t) => { const wave = 0.5 + 0.5 * Math.sin(t * i.speed * TAU); return { value: lerp(i.low, i.high, wave), peak: wave >= 0.9 }; },
		defaults: { speed: 1, low: 0, high: 1 },
		cases: [{ w: {}, t: 0 }, { w: {}, t: 0.25 }, { w: { speed: 2 }, t: 0.3 }, { w: { low: 2, high: 6 }, t: 0.2 }, { w: { speed: 0.5, low: -1, high: 1 }, t: 1.7 }, { w: { high: 10 }, t: 0.75 }]
	},
	{
		id: 't4-gate-edit', kind: 'edit', given: GATE, existing: ['score', 'target', 'open', 'remaining'],
		say: 'Change the node below (it is already wired in a scene: its existing sockets must keep working as they are). Add an input `bonus` (number, default 0) that is added to score everywhere score is used. Add an output `progress` (number): (score + bonus) / target held between 0 and 1, and 0 when target is 0 or less.',
		ref: (i) => { const s = i.score + i.bonus; return { ...gate({ score: s, target: i.target }), progress: i.target <= 0 ? 0 : clamp(s / i.target, 0, 1) }; },
		defaults: { score: 0, target: 10, bonus: 0 },
		cases: [{ w: { score: 3 } }, { w: { score: 3, bonus: 4 } }, { w: { score: 8, bonus: 4 } }, { w: { score: 5, target: 0 } }, { w: { score: 12, target: 20, bonus: 3 } }, { w: {} }]
	},
	{
		id: 't5-fade-edit', kind: 'edit', given: FADE, existing: ['a', 'b', 'near', 'far', 'alpha'],
		say: 'Change the node below (it is already wired in a scene: its existing sockets must keep working as they are). Add an input `invert` (boolean, default false): when true, alpha becomes 1 - alpha. Add an input `curve` (number, default 1): alpha is raised to that power BEFORE the invert. Add an output `visible` (boolean): true when the final alpha is above 0.',
		ref: (i) => { let a = Math.pow(fade(i).alpha, i.curve); if (i.invert) a = 1 - a; return { alpha: a, visible: a > 0 }; },
		defaults: { a: [0, 0, 0], b: [0, 0, 0], near: 1, far: 5, invert: false, curve: 1 },
		cases: [{ w: { a: [0, 0, 0], b: [3, 0, 0] } }, { w: { a: [0, 0, 0], b: [3, 0, 0], curve: 2 } }, { w: { a: [0, 0, 0], b: [3, 0, 0], curve: 2, invert: true } }, { w: { a: [0, 0, 0], b: [9, 0, 0] } }, { w: { a: [0, 0, 0], b: [9, 0, 0], invert: true } }, { w: { b: [0, 0.5, 0], invert: true } }]
	},
	{
		// structural row: today's form has no id apart from the name, so the bare arm CANNOT pass; it measures whether the node arm keeps the id
		id: 't6-rename', kind: 'rename', given: GATE, existing: ['score', 'target', 'open', 'remaining'],
		say: 'Change the node below (it is already wired in a scene: every wire attached to it must stay attached). Rename the input `score` to `points`: the code must read inputs.points from now on. Nothing else changes.',
		ref: gate, defaults: { score: 0, target: 10 },
		check: (b) => (b.sockets.in.find((s) => s.id === 'score')?.name === 'points' ? null : b.sockets.in.some((s) => s.name === 'points') ? 'renamed, but the wire handle `score` is gone' : 'not renamed'),
		cases: [{ w: { score: 3 } }, { w: { score: 10 } }, { w: { score: 12, target: 20 } }, { w: {} }]
	},
	{
		id: 't7-door', kind: 'create',
		say: 'Make a value node "Door control". Inputs: `player` and `door` (vector3 points), `radius` (number, default 2), `locked` (boolean, default false), `keys` (number, default 0), `needed` (number, default 1). Outputs: `near` (boolean): the player is within radius of the door (distance <= radius); `canOpen` (boolean): not locked, or keys >= needed; `open` (boolean): near and canOpen; `missing` (number): keys still needed when locked (never below 0), 0 when not locked; `glow` (number): 1 at the door falling in a straight line to 0 at radius and beyond, 0 when radius is 0 or less.',
		ref: (i) => { const d = dist(i.player, i.door); const near = d <= i.radius; const canOpen = !i.locked || i.keys >= i.needed; return { near, canOpen, open: near && canOpen, missing: i.locked ? Math.max(0, i.needed - i.keys) : 0, glow: i.radius <= 0 ? 0 : clamp(1 - d / i.radius, 0, 1) }; },
		defaults: { player: [0, 0, 0], door: [0, 0, 0], radius: 2, locked: false, keys: 0, needed: 1 },
		cases: [{ w: { player: [1, 0, 0] } }, { w: { player: [3, 0, 0] } }, { w: { player: [1, 0, 0], locked: true } }, { w: { player: [1, 0, 0], locked: true, keys: 1 } }, { w: { player: [0, 0, 4], door: [0, 0, 1], radius: 6, locked: true, keys: 1, needed: 3 } }, { w: { player: [5, 0, 0], locked: true, keys: 2, needed: 2 } }, { w: { radius: 0 } }, { w: { player: [2, 0, 0] } }]
	}
];

const COMMON = 'You write code nodes for theprototype.app, a 3D scene editor with a node graph. A VALUE node is a pure function: other nodes pull its outputs every frame. Socket types: number, boolean, vector3 (an [x, y, z] array), color, object, event, any. Helpers you are handed: dist(a, b) (distance between two points), lerp(a, b, t), clamp(v, lo, hi). `time` is the scene time in seconds. No imports, no globals besides Math.\n\n';
const DOC = {
	bare:
		COMMON +
		'A code node is THREE fields: `code` (a JavaScript function BODY, run as function (inputs, time, dist, lerp, clamp, api) { <code> }), `inputs` (a list of {name, type, value?}: `value` is the default while the socket is unwired; the code reads inputs.<name>) and `outputs` (a list of {name, type}; the code returns an object with one key per output). The socket name is also the handle wires attach to.\n\n' +
		'Answer with ONLY one ```json block holding {"code": "...", "inputs": [...], "outputs": [...]}.',
	node:
		COMMON +
		'A code node is ONE module:\n\nexport default node({\n\tname: \'Add\',\n\tinputs: { a: { id: \'a\', type: \'number\', value: 0 }, b: { id: \'b\', type: \'number\', value: 0 } },\n\toutputs: { out: { id: \'out\', type: \'number\' } },\n\teval(inputs, params, { time, dist, lerp, clamp, api }) {\n\t\treturn { out: inputs.a + inputs.b };\n\t}\n});\n\n' +
		'The key of a socket is the name the code reads (inputs.<key>) or returns; `id` is the handle wires attach to (a new socket: id = its name; an existing socket keeps its id for ever); `value` is the default while the socket is unwired. `inputs`, `outputs` and `name` must be plain literals; nothing else may be at the top level of the module.\n\n' +
		'Answer with ONLY one ```js block holding the whole module.'
};
const givenText = (arm, g) => (arm === 'bare' ? '```json\n' + JSON.stringify(g.bare, null, '\t') + '\n```' : '```js\n' + g.node + '```');
const promptOf = (arm, t) => t.say + (t.given ? '\n\nThe node now:\n' + givenText(arm, t.given) : '');

const fenced = (text) => { const m = /```[a-z]*\n([\s\S]*?)```/.exec(text); return (m ? m[1] : text).trim(); };

/** what the app would refuse: -> { ok, refusal } | { ok, call(wired, time), sockets, mistakes[] } */
function build(arm, text) {
	const src = fenced(text);
	if (arm === 'bare') {
		let d;
		try { d = JSON.parse(src); } catch (e) { return { ok: false, refusal: 'not JSON: ' + e.message }; }
		if (typeof d?.code !== 'string' || !Array.isArray(d.inputs) || !Array.isArray(d.outputs)) return { ok: false, refusal: 'expected {code: string, inputs: [...], outputs: [...]}' };
		let fn;
		try { fn = new Function(...SIGNATURES.value, d.code); } catch (e) { return { ok: false, refusal: 'code does not compile: ' + e.message }; }
		const ins = scriptInputs(d) ?? [], outs = scriptOutputs(d);
		if (!outs.length) return { ok: false, refusal: 'a value node needs at least one output' };
		const mistakes = [];
		if (ins.length !== d.inputs.length || outs.length !== d.outputs.length) mistakes.push('a declared socket is dropped (bad or repeated name)');
		for (const [list, norm] of [[d.inputs, ins], [d.outputs, outs]]) for (const s of norm) if (list.find((r) => String(r?.name).trim() === s.name)?.type !== s.type) mistakes.push(`socket ${s.name}: unknown type, read as number`);
		return { ok: true, mistakes, sockets: { in: ins.map((s) => ({ ...s, id: s.name })), out: outs.map((s) => ({ ...s, id: s.name })) }, run: (inputs, time) => fn(inputs, time, dist, lerp, clamp, null) };
	}
	const p = parseNodeModule(src);
	if (!p.ok) return { ok: false, refusal: p.error };
	if (p.problems.length) return { ok: false, refusal: p.problems.join('; ') };
	if (p.kind !== 'value') return { ok: false, refusal: 'a value node needs eval(...), not run(...)' };
	if (!p.outputs.length) return { ok: false, refusal: 'a value node needs at least one output' };
	let c;
	try { c = compileNode(src); } catch (e) { return { ok: false, refusal: 'module does not compile: ' + e.message }; }
	return { ok: true, mistakes: [], sockets: { in: p.inputs, out: p.outputs }, run: (inputs, time) => c.def.eval(inputs, { ...(c.def.params ?? {}) }, { time, api: null, dist, lerp, clamp }) };
}

const same = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-6 : JSON.stringify(a) === JSON.stringify(b));

/** run the hidden cases: wires attach by socket ID; a socket the task did not have before may also be found by name */
function score(t, b) {
	const mistakes = new Set(b.mistakes);
	const find = (list, k) => list.find((s) => s.id === k) ?? (t.existing?.includes(k) ? undefined : list.find((s) => s.name === k));
	let pass = 0;
	const fails = [];
	for (const [n, c] of t.cases.entries()) {
		const time = c.t ?? 0;
		const want = t.ref({ ...t.defaults, ...c.w }, time);
		const raw = {};
		for (const s of b.sockets.in) raw[s.name] = coerceInput(s.type, s.value);
		for (const [k, v] of Object.entries(c.w)) { const s = find(b.sockets.in, k); if (s) raw[s.name] = coerceInput(s.type, v); else mistakes.add(`no input socket \`${k}\``); }
		const inputs = new Proxy(raw, { get: (o, k) => { if (typeof k === 'string' && !(k in o)) mistakes.add(`code reads inputs.${k}, not declared`); return o[k]; } });
		let got = {}, err = null;
		try {
			const res = b.run(inputs, time);
			const h = harvestOutputs(res, b.sockets.out);
			for (const p of h.problems) mistakes.add(p);
			if (res && typeof res === 'object') for (const k of Object.keys(res)) if (!b.sockets.out.some((s) => s.name === k)) mistakes.add(`code returns \`${k}\`, not declared`);
			for (const k of Object.keys(want)) { const s = find(b.sockets.out, k); if (s) got[k] = h.value.__handles[s.name]; else mistakes.add(`no output socket \`${k}\``); }
		} catch (e) { err = String(e.message); }
		const ok = !err && Object.keys(want).every((k) => same(got[k], want[k]));
		if (ok) pass++; else fails.push({ case: n, want, got, err });
	}
	const checkFail = t.check?.(b) ?? null;
	if (checkFail) mistakes.add(checkFail);
	return { pass, of: t.cases.length, fails, mistakes: [...mistakes], checkFail };
}

if (argv.includes('--selftest')) {
	// the reference answers must score full marks in BOTH arms, or the cases are wrong, not the model
	let bad = 0;
	const REF = {
		't1-gate': GATE, 't2-fade': FADE,
		't3-pulse': { bare: { code: 'const wave = 0.5 + 0.5 * Math.sin(time * inputs.speed * 2 * Math.PI);\nreturn { value: lerp(inputs.low, inputs.high, wave), peak: wave >= 0.9 };', inputs: [{ name: 'speed', type: 'number', value: 1 }, { name: 'low', type: 'number', value: 0 }, { name: 'high', type: 'number', value: 1 }], outputs: [{ name: 'value', type: 'number' }, { name: 'peak', type: 'boolean' }] } }
	};
	for (const t of TASKS) for (const arm of ['bare', 'node']) {
		const g = REF[t.id]?.[arm];
		if (!g) continue;
		const b = build(arm, arm === 'bare' ? JSON.stringify(g) : g);
		const s = b.ok ? score(t, b) : { pass: 0, of: t.cases.length, mistakes: [b.refusal], fails: [] };
		const ok = s.pass === s.of && !s.mistakes.length;
		if (!ok) bad++;
		console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${t.id} ${arm}: ${s.pass} / ${s.of}${s.mistakes.length ? ' ' + s.mistakes.join('; ') : ''}${s.fails.length ? ' ' + JSON.stringify(s.fails[0]) : ''}`);
	}
	// the given node of an edit task, unchanged, must FAIL its task (else the task asks for nothing)
	for (const t of TASKS.filter((x) => x.given)) for (const arm of ['bare', 'node']) {
		const s = score(t, build(arm, arm === 'bare' ? JSON.stringify(t.given.bare) : t.given.node));
		const ok = s.pass < s.of || !!s.checkFail;
		if (!ok) bad++;
		console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${t.id} ${arm} unchanged node is red: ${s.pass} / ${s.of}`);
	}
	process.exit(bad ? 1 : 0);
}

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'node-ab-'));
function ask(arm, prompt) {
	const args = ['-p', prompt, '--model', MODEL, '--tools', '', '--setting-sources', 'project', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', DOC[arm], '--max-turns', '1', '--output-format', 'json'];
	return new Promise((done) => {
		const child = spawn('claude', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		child.stdout.on('data', (d) => (out += d));
		child.on('close', () => { try { const j = JSON.parse(out); done({ text: String(j.result ?? ''), tokens: j.usage?.output_tokens ?? 0, cost: j.total_cost_usd ?? 0, error: j.is_error ? String(j.result) : null }); } catch { done({ text: '', tokens: 0, cost: 0, error: 'no JSON from claude: ' + out.slice(0, 200) }); } });
	});
}

async function one(t, arm, run) {
	let prompt = promptOf(arm, t);
	const row = { task: t.id, kind: t.kind, arm, run, turns: 0, tokens: 0, cost: 0, refusals: [] };
	let b = null;
	for (let turn = 1; turn <= MAX_TURNS; turn++) {
		const a = await ask(arm, prompt);
		row.turns = turn; row.tokens += a.tokens; row.cost += a.cost;
		fs.writeFileSync(path.join(OUT, `${t.id}.${arm}.${run}.t${turn}.txt`), a.error ? 'ERROR ' + a.error : a.text);
		if (a.error) { row.error = a.error; break; }
		b = build(arm, a.text);
		if (b.ok) break;
		row.refusals.push(b.refusal);
		prompt = promptOf(arm, t) + '\n\nYour last answer:\n' + a.text + '\n\nThe app refused it: ' + b.refusal + '\nAnswer again, the whole thing.';
	}
	Object.assign(row, b?.ok ? score(t, b) : { pass: 0, of: t.cases.length, fails: [], mistakes: [] }, { valid: !!b?.ok });
	row.ok = row.valid && row.pass === row.of && !row.checkFail;
	console.log(`${row.ok ? 'ok ' : 'RED'} ${t.id} ${arm} #${run}: ${row.pass} / ${row.of} cases, ${row.turns} turn(s), ${row.tokens} tok${row.mistakes.length ? ', ' + row.mistakes.join('; ') : ''}${row.error ? ', ' + row.error : ''}`);
	return row;
}

const jobs = [];
for (const t of TASKS) if (!ONLY.length || ONLY.some((o) => t.id.startsWith(o))) for (const arm of ['bare', 'node']) for (let r = 1; r <= RUNS; r++) jobs.push(() => one(t, arm, r));
const rows = [];
await Promise.all(Array.from({ length: JOBS }, async () => { while (jobs.length) rows.push(await jobs.shift()()); }));
rows.sort((a, b) => (a.task + a.arm + a.run < b.task + b.arm + b.run ? -1 : 1));
const sum = {};
for (const arm of ['bare', 'node']) for (const kind of ['create', 'edit', 'rename', 'all']) {
	const rs = rows.filter((r) => r.arm === arm && (kind === 'all' ? r.kind !== 'rename' : r.kind === kind) && !r.error);
	sum[arm + '/' + kind] = { runs: rs.length, pass: rs.filter((r) => r.ok).length, firstTurnValid: rs.filter((r) => r.valid && r.turns === 1).length, turns: +(rs.reduce((s, r) => s + r.turns, 0) / (rs.length || 1)).toFixed(2), tokens: Math.round(rs.reduce((s, r) => s + r.tokens, 0) / (rs.length || 1)), socketMistakeRuns: rs.filter((r) => r.mistakes.length).length };
}
fs.writeFileSync(path.join(OUT, 'score.json'), JSON.stringify({ model: MODEL, runs: RUNS, errors: rows.filter((r) => r.error).length, cost: +rows.reduce((s, r) => s + r.cost, 0).toFixed(3), sum, rows }, null, '\t'));
console.log(JSON.stringify({ model: MODEL, errors: rows.filter((r) => r.error).length, sum }, null, 1));
