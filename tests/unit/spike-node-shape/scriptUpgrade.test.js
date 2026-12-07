// NODE-14 spike (not for merge) step 1: dry-run of the Script -> node({...}) upgrade over every Script
// node found (scenes repo + tests + templates + docs). SPIKE_SCENES / SPIKE_OUT / SPIKE_DOCS.
import { test, expect } from 'vitest';
import fs from 'node:fs';
import { upgradeScript, compileNode, callUpgraded, SIGNATURES } from '../../../scripts/spike-node-shape/nodeShape.js';
import { scriptsInScenes, scriptsInTree } from '../../../scripts/spike-node-shape/corpus.js';
import { rng, recorder, ser, rawInputs, TIMES } from '../../../scripts/spike-node-shape/parityWorld.js';
import * as io from '../../../src/lib/scriptIO.js';
import { lintScript } from '../../../src/lib/scriptLint.js';
import { instrument } from '../../../src/lib/loopGuard.js';

import { convertedCode } from '../../../src/lib/nodes/convertCode.js';
import { referenceShape } from '../../../src/lib/nodes/referenceShape.js';
const CONVERTED = { math: [{}, { op: 'div', sockets: 4 }, { op: 'clamp', a: 3, b: 2 }], compare: [{}, { op: 'neq' }], gate: [{ op: 'xor', sockets: 3 }, { op: 'not' }], select: [{}, { c: 5, index: 2 }],
	maprange: [{}, { inMin: 2, inMax: 2, clamp: false }], random: [{ min: 1, max: 6, integer: true, interval: 0.5 }], hudtext: [{ format: 'Score {v}', decimals: 2 }, {}] };
const root = process.env.SPIKE_SCENES;
const CASES = 60;

function world(seed, shape, inputs, outputs) {
	const r = rng(seed);
	const log = [];
	const raw = rawInputs(inputs, r);
	const coerced = Object.fromEntries(inputs.map((s) => [s.name, io.coerceInput(s.type, raw[s.name])]));
	const time = TIMES[Math.floor(r() * TIMES.length)];
	const api = recorder('api', log, { 'api.version': 3 });
	const object = recorder('object', log), base = recorder('base', log);
	const data = shape === 'v1' ? { a: coerced.a, b: coerced.b, c: coerced.c, code: '' } : { ...coerced };
	const bag = { object, base, data, time, params: data, inputs: coerced, dist: io.SCRIPT_HELPERS.dist, lerp: io.SCRIPT_HELPERS.lerp, clamp: io.SCRIPT_HELPERS.clamp, api };
	return { args: SIGNATURES[shape].map((n) => bag[n]), log, outputs };
}
function outcome(run, w, shape) {
	try {
		const ret = run(w.args);
		const h = shape === 'value' ? io.harvestOutputs(ret, w.outputs) : { value: undefined, problems: [] };
		return 'ret ' + ser(h.value) + ' | ' + h.problems.join(';') + ' | ' + w.log.join(' ; ');
	} catch (e) { return 'throw ' + String(e?.message ?? e) + ' | ' + w.log.join(' ; '); }
}

test.skipIf(!root)('script upgrade dry-run', () => {
	const scene = scriptsInScenes(root).map((s) => ({ ...s, src: 'scenes' }));
	const tree = scriptsInTree(process.cwd(), ['tests', 'scripts/templates', 'src/lib', 'docs', 'tools']);
	const docs = process.env.SPIKE_DOCS ? scriptsInTree(process.env.SPIKE_DOCS, ['.'], ['.js', '.cjs', '.mjs']) : { out: [], stats: {} };
	const all = [...scene, ...tree.out.map((s) => ({ ...s, src: s.where.split('/').slice(0, 2).join('/') })), ...docs.out.map((s) => ({ ...s, src: 'docs-repo' }))];
	for (const [type, datas] of Object.entries(CONVERTED)) for (const d of datas) {
		const shape = referenceShape(type, d, new Set(['c']));
		all.push({ where: 'converted:' + type + ':' + JSON.stringify(d), src: 'convert-to-code', data: { name: type, code: convertedCode(type, shape.params), inputs: shape.inputs, outputs: shape.outputs } });
	}
	const seen = new Map();
	for (const s of all) { const k = JSON.stringify(s.data); if (!seen.has(k)) seen.set(k, { ...s, dup: 0 }); else seen.get(k).dup++; }
	const rows = [];
	for (const s of seen.values()) {
		const up = upgradeScript(s.data, io);
		const row = { where: s.where, src: s.src, dup: s.dup, shape: up.shape, ok: up.ok, reason: up.reason, ambiguous: up.ambiguous ?? [], notes: up.notes ?? [], cases: 0, equal: 0, firstDiff: null };
		rows.push(row);
		if (!up.ok) continue;
		const body = String(s.data.code ?? '');
		let oldFn = null, oldErr = null, def = null, newErr = null;
		try { oldFn = new Function(...SIGNATURES[up.shape], '"use strict";\n' + body); } catch (e) { oldErr = String(e.message); }
		try { def = compileNode(up.code).def; } catch (e) { newErr = String(e.message); }
		row.compile = oldErr || newErr ? `old:${oldErr ?? 'ok'} new:${newErr ?? 'ok'}` : 'ok';
		if (!!oldErr !== !!newErr) { row.firstDiff = 'compile differs: ' + row.compile; continue; }
		// the lint and the loop guard read the same findings on the module as on the body
		const l0 = lintScript(body).map((i) => i.rule + ':' + i.message).sort().join('|'), l1 = lintScript(up.code).map((i) => i.rule + ':' + i.message).sort().join('|');
		if (up.shape !== 'v1' && l0 !== l1) row.notes.push('lint-differs:' + l0 + ' >> ' + l1);
		const g = instrument(up.code); if ('error' in g) row.notes.push('loopguard-refuses-module');
		if (oldErr) { row.cases = row.equal = 1; continue; }
		for (let i = 0; i < CASES; i++) {
			const a = outcome((args) => oldFn(...args), world(i + 1, up.shape, up.inputs, up.outputs), up.shape);
			const b = outcome((args) => callUpgraded(def, up.shape, args), world(i + 1, up.shape, up.inputs, up.outputs), up.shape);
			row.cases++;
			if (a === b) row.equal++; else row.firstDiff ??= `case ${i + 1}: old ${a.slice(0, 160)} <> new ${b.slice(0, 160)}`;
		}
	}
	const by = {};
	for (const r of rows) {
		const b = (by[r.src + ' / ' + r.shape] ??= { n: 0, upgraded: 0, parity: 0, ambiguous: 0, cases: 0, equal: 0 });
		b.n++; if (r.ok) b.upgraded++; if (r.ok && r.cases && r.cases === r.equal) b.parity++; if (r.ambiguous.length) b.ambiguous++; b.cases += r.cases; b.equal += r.equal;
	}
	const out = { found: all.length, distinct: rows.length, inScenes: scene.length, stats: tree.stats, by, fails: rows.filter((r) => !r.ok || r.cases !== r.equal), ambiguous: rows.filter((r) => r.ambiguous.length).map((r) => ({ where: r.where, ambiguous: r.ambiguous })),
		notes: rows.reduce((m, r) => { for (const n of r.notes) m[n.split(':')[0]] = (m[n.split(':')[0]] ?? 0) + 1; return m; }, {}) };
	fs.writeFileSync(process.env.SPIKE_OUT + '/script-upgrade.json', JSON.stringify(out, null, 1));
	fs.writeFileSync(process.env.SPIKE_OUT + '/script-upgrade-rows.json', JSON.stringify(rows, null, 1));
	expect(rows.length).toBeGreaterThan(0);
}, 120000);
