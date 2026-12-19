#!/usr/bin/env node
// @ts-nocheck
// LIB-02: writes src/lib/nodes/library/std.generated.js, the STANDARD LIBRARY v1.
//
// One source, two forms. Each of the six modules is the built-in's reference JS (src/lib/nodes/reference.js)
// printed once as the module TEXT a save embeds (`export default node({...})`, what a person and an
// agent read and what the sandbox guest runs) and once as a real function with the same body (the
// NATIVE side of the hash table, nodes/library/nativeTable.js). The app never turns text into code
// in the page realm, so the native side has to exist at build time: this file is that step.
//
//   node scripts/gen-std-library.mjs           write the file
//   node scripts/gen-std-library.mjs --check   exit 1 when the file on disk is not what this prints
//
// A released version's text never changes (its hash is pinned in tests/unit/stdLibrary.test.js):
// a change to a reference body is a NEW version here, beside the old one.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { REFERENCE_JS, referenceShape } from '../src/lib/nodes/reference.js';
import { printNodeModule, canonical } from '../src/lib/nodes/library/nodeModule.js';

export const OUT = fileURLToPath(new URL('../src/lib/nodes/library/std.generated.js', import.meta.url));
const VERSION = '1.0.0';

/** the six, in palette order; `wide` = the shape with every optional socket (declared once, in the module);
 * `ctx` = what the body reads beside inputs and params */
const MODULES = [
	{ type: 'math', name: 'Math', wide: [{ sockets: 8 }], doc: 'One number out of a and b: add, sub, mul, div, min, max, mod, pow, sin, cos, abs, round, floor, clamp or neg. Extra inputs c to h join add, sub, mul, div, min and max.' },
	{ type: 'compare', name: 'Compare', wide: [{}], doc: 'True when a stands to b the way op says: gt, lt, eq, gte, lte or neq.' },
	{ type: 'gate', name: 'Gate', wide: [{ sockets: 8 }], doc: 'and, or, not or xor of true / false inputs. Extra inputs c to h join and, or and xor.' },
	{ type: 'select', name: 'Select', wide: [{}, new Set(['c', 'd'])], doc: 'Passes on one of a, b, c, d, picked by index (rounded, held inside the slots in use).' },
	{ type: 'maprange', name: 'Map Range', wide: [{}], doc: 'Remaps a number from one range to another; clamp keeps it inside.' },
	{ type: 'random', name: 'Random', wide: [{}], ctx: ['time', 'api'], doc: 'A number between min and max, the same on every device. A new roll every interval seconds (0 = never) and on a reroll pulse.' }
];

/**
 * TEMP-24: the SHARED GAME NODES. No built-in stands behind these: the body is written here, once, and printed
 * the same two ways (text + native). Each is a pure function of its inputs, the pulse stamps on its event inputs
 * (api.stamp, replicated) and the synced clock, so every peer reads the same value with no state of its own.
 * An output of type `event` fires when its value turns true. Socket id = socket name.
 * The clock and the stamps are synced seconds that wrap at midnight: `since` is the signed gap across the wrap.
 */
const SINCE = 'const since = (a, b) => { let d = a - b; if (d > 43200) d -= 86400; else if (d < -43200) d += 86400; return d; };';
const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const STEPS = [1, 2, 3, 4, 5, 6, 7, 8];
export const GAME_MODULES = [
	{
		lib: 'std/timer',
		name: 'Timer',
		doc: 'On for a number of seconds after a start pulse, the same on every device. A stop pulse ends it early. Gives the time left, the progress from 0 to 1, and a done pulse when the time runs out.',
		inputs: [
			{ name: 'start', type: 'event' },
			{ name: 'stop', type: 'event' }
		],
		outputs: [
			{ name: 'on', type: 'boolean' },
			{ name: 'left', type: 'number' },
			{ name: 'progress', type: 'number' },
			{ name: 'done', type: 'event' }
		],
		params: { seconds: 5 },
		ctx: ['time', 'api'],
		body: [
			'// on from the newest start pulse for params.seconds, unless a stop pulse came at or after it.',
			'// Nothing is kept: the two stamps and the synced clock say it all, so a late joiner reads the same.',
			SINCE,
			"const start = api.stamp('start');",
			"const stop = api.stamp('stop');",
			'const seconds = Math.max(0, Number(params.seconds) || 0);',
			"const started = typeof start === 'number';",
			"const stopped = started && typeof stop === 'number' && since(stop, start) >= 0;",
			'const age = started ? Math.max(0, since(time, start)) : 0;',
			'const running = started && !stopped;',
			'const on = running && age < seconds;',
			'return { on, left: on ? seconds - age : 0, progress: !running ? 0 : seconds > 0 ? Math.min(1, age / seconds) : 1, done: running && !on };'
		].join('\n')
	},
	{
		lib: 'std/pickup',
		name: 'Pickup',
		doc: 'Remembers that something was taken: true from a take pulse until a reset pulse, the same on every device. The first pulse fires once per take, so a coin scores once however often it is touched.',
		inputs: [
			{ name: 'take', type: 'event' },
			{ name: 'reset', type: 'event' }
		],
		outputs: [
			{ name: 'taken', type: 'boolean' },
			{ name: 'free', type: 'boolean' },
			{ name: 'first', type: 'event' }
		],
		params: {},
		ctx: ['api'],
		body: [
			'// taken = a take pulse newer than the newest reset pulse. A reset in the same instant wins.',
			SINCE,
			"const take = api.stamp('take');",
			"const reset = api.stamp('reset');",
			"const taken = typeof take === 'number' && !(typeof reset === 'number' && since(reset, take) >= 0);",
			'return { taken, free: !taken, first: taken };'
		].join('\n')
	},
	{
		lib: 'std/tally',
		name: 'Tally',
		doc: 'Counts how many of its inputs are true: pickups taken, targets hit, switches on. Gives the count, the score (count times points, plus what add carries in), how many are left, all when every wired input is true, and a done pulse at the moment the last one turns true.',
		inputs: [...LETTERS.map((name) => ({ name, type: 'any' })), { name: 'add', type: 'number', value: 0 }],
		outputs: [
			{ name: 'count', type: 'number' },
			{ name: 'score', type: 'number' },
			{ name: 'left', type: 'number' },
			{ name: 'all', type: 'boolean' },
			{ name: 'done', type: 'event' }
		],
		params: { points: 1 },
		ctx: [],
		body: [
			'// an input with no wire and no value reads undefined and is not counted, in the total either',
			"const wired = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k) => inputs[k]).filter((v) => v !== undefined && v !== null);",
			'const count = wired.filter((v) => v === true || (typeof v === \'number\' && v > 0)).length;',
			'const points = Number(params.points);',
			'const add = Number(inputs.add) || 0;',
			'const all = wired.length > 0 && count === wired.length;',
			'return { count, score: count * (Number.isFinite(points) ? points : 1) + add, left: wired.length - count, all, done: all };'
		].join('\n')
	},
	// gaps-logic-nodes: a true / false value as pulses (Proximity, Compare -> anything that needs an event)
	{
		lib: 'std/whentrue',
		name: 'When True',
		doc: 'Turns a true / false value into pulses: on fires at the moment the value turns true (a number counts when it is above 0), off at the moment it turns false. Put it between a Proximity or a Compare and anything that needs an event.',
		inputs: [{ name: 'value', type: 'any' }],
		outputs: [
			{ name: 'on', type: 'event' },
			{ name: 'off', type: 'event' }
		],
		params: {},
		ctx: [],
		body: ["const high = inputs.value === true || (typeof inputs.value === 'number' && inputs.value > 0);", 'return { on: high, off: !high };'].join('\n')
	},
	// gaps-logic-nodes: "all of these done, in any order" (a quest, a checklist, an ending after three story points)
	{
		lib: 'std/objectives',
		name: 'Objectives',
		doc: 'A list of steps to finish in any order. Each step input remembers a pulse until a reset pulse, the same on every device (a wired true / false value counts while it is true). Gives a true / false per step, how many are done and how many are left, all when every wired step is done, and a done pulse at the moment the last one is.',
		inputs: [...STEPS.map((n) => ({ name: 'step' + n, type: 'any' })), { name: 'reset', type: 'event' }],
		outputs: [
			...STEPS.map((n) => ({ name: 'done' + n, type: 'boolean' })),
			{ name: 'count', type: 'number' },
			{ name: 'left', type: 'number' },
			{ name: 'all', type: 'boolean' },
			{ name: 'done', type: 'event' }
		],
		params: {},
		ctx: ['api'],
		body: [
			'// a step is done when its newest pulse is newer than the newest reset pulse (a reset in the same instant wins),',
			'// or while the value wired into it is true. A step with no wire reads undefined and is not counted.',
			SINCE,
			"const reset = api.stamp('reset');",
			'const out = {};',
			'let total = 0;',
			'let count = 0;',
			'for (let n = 1; n <= 8; n++) {',
			"\tconst value = inputs['step' + n];",
			"\tconst at = api.stamp('step' + n);",
			"\tconst done = value === true || (typeof at === 'number' && !(typeof reset === 'number' && since(reset, at) >= 0));",
			"\tout['done' + n] = done;",
			'\tif (value === undefined || value === null) continue;',
			'\ttotal++;',
			'\tif (done) count++;',
			'}',
			'const all = total > 0 && count === total;',
			'return { ...out, count, left: total - count, all, done: all };'
		].join('\n')
	}
];

const indent = (/** @type {string} */ text, /** @type {string} */ by) =>
	text.replace(/\s+$/, '').split('\n').map((l) => (l ? by + l : l)).join('\n');

export function generate() {
	const parts = [];
	for (const m of MODULES) {
		const wide = referenceShape(m.type, ...m.wide);
		const dflt = referenceShape(m.type, {});
		const body = REFERENCE_JS[m.type];
		if (!wide || !dflt || !body) throw new Error('no reference for ' + m.type);
		const args = ['inputs', 'params', m.ctx ? `{ ${m.ctx.join(', ')} }` : ''].filter(Boolean).join(', ');
		const required = new Set(dflt.inputs.map((s) => s.name));
		const code = canonical(
			printNodeModule({
				lib: 'std/' + m.type,
				version: VERSION,
				name: m.name,
				doc: m.doc,
				// socket id = the built-in's handle name. An optional socket (Math / Gate c..h, Select c, d) carries
				// no default: unwired reads undefined, as the built-in reads it
				inputs: wide.inputs.map((s) => {
					const base = dflt.inputs.find((x) => x.name === s.name);
					return { name: s.name, id: s.name, type: s.type, ...(required.has(s.name) && base && 'value' in base ? { value: base.value } : {}) };
				}),
				outputs: wide.outputs.map((s) => ({ name: s.name, id: s.name, type: s.type })),
				params: dflt.params,
				fn: { key: 'eval', args, body }
			})
		);
		parts.push(
			`\t{\n\t\ttype: ${JSON.stringify(m.type)},\n\t\tuse: ${JSON.stringify(`std/${m.type}@${VERSION}`)},\n` +
				`\t\tcode: ${JSON.stringify(code)},\n` +
				`\t\tnative(${args}) {\n${indent(body, '\t\t\t')}\n\t\t}\n\t}`
		);
	}
	const game = [];
	for (const m of GAME_MODULES) {
		const args = ['inputs', 'params', m.ctx.length ? `{ ${m.ctx.join(', ')} }` : ''].filter(Boolean).join(', ');
		const code = canonical(
			printNodeModule({
				lib: m.lib,
				version: VERSION,
				name: m.name,
				doc: m.doc,
				inputs: m.inputs.map((s) => ({ name: s.name, id: s.name, type: s.type, ...('value' in s ? { value: s.value } : {}) })),
				outputs: m.outputs.map((s) => ({ name: s.name, id: s.name, type: s.type })),
				params: m.params,
				fn: { key: 'eval', args, body: m.body }
			})
		);
		game.push(
			`\t{\n\t\tuse: ${JSON.stringify(`${m.lib}@${VERSION}`)},\n` +
				`\t\tcode: ${JSON.stringify(code)},\n` +
				`\t\tnative(${args}) {\n${indent(m.body, '\t\t\t')}\n\t\t}\n\t}`
		);
	}
	return (
		'// GENERATED by scripts/gen-std-library.mjs from src/lib/nodes/reference.js (npm run gen:std). Do not edit by hand:\n' +
		'// tests/unit/stdLibrary.test.js fails when this file and the generator disagree.\n' +
		'//\n' +
		'// LIB-02, the standard library v1. Per module: `code` = the text a save embeds (the sandbox guest runs it),\n' +
		'// `native` = the same body as a real function (nativeTable.js: an instance whose pinned hash is this\n' +
		"// text's is evaluated here). The parity grid holds the two, and the old graph eval, equal.\n" +
		'// @ts-nocheck\n' +
		'/* prettier-ignore */\n' +
		'export const STD_MODULES = [\n' +
		parts.join(',\n') +
		'\n];\n' +
		'\n// TEMP-24: the shared game nodes (no built-in behind them; the body lives in the generator)\n' +
		'/* prettier-ignore */\n' +
		'export const STD_GAME_MODULES = [\n' +
		game.join(',\n') +
		'\n];\n'
	);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	const text = generate();
	if (process.argv.includes('--check')) {
		let disk = '';
		try {
			disk = readFileSync(OUT, 'utf8');
		} catch {
			/* missing = stale */
		}
		if (disk !== text) {
			console.error('std.generated.js is stale: run `npm run gen:std`');
			process.exit(1);
		}
		console.log('std.generated.js is current');
	} else {
		writeFileSync(OUT, text);
		console.log('wrote ' + OUT.replace(/^.*\/src\//, 'src/'));
	}
}
