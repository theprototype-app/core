// @ts-nocheck
import { test } from 'vitest';
import { writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { openPlay } from './play.js';
import { keepSeen } from './playReach.js';
import { AI_ROWS, check, aiEdit, menuEdit, keyEdit, actEdit, opEdit } from './edits.js';
import { ACTS, LIVE, RICH } from './acts.js';
import { OPS } from './ops.js';
import { rng } from './world.js';
// rows that must leave the edit scene as it is
const STILL = /scene\.(save|play|physics)|objects\.edit-mesh|history\.|control_simulation|play\.play|scene\(action (save|rename|duplicate)|history\(action checkpoint|prefab\(mode (save|tags|move|rename)/;
import { run, live, rich } from './playCheck.js';
import { mark } from './playReach.js';
async function nodeRow(W, B, type) {
	const bad = [];
	for (const rule of (process.env.PLAY ?? 'back,during,guest,join').split(',')) {
		if (!B && /guest|join/.test(rule)) continue;
		const b = await run(rule, W, { seed: 5, sim: true, end: 'reset', parts: [{ type, r: 7 }], acts: [{ op: 'clickBall', r: 1 }, { op: 'key', r: 2 }, { op: 'wait', r: 3 }] }, B);
		if (b) bad.push(b);
	}
	const threw = bad.find((b) => b.how === 'threw');
	if (!threw) mark('node', type);
	return { driven: !threw, why: threw?.where[0], bad: bad.filter((b) => b !== threw) };
}
test.skipIf(!process.env.OUT)('rows', async () => {
	writeFileSync(process.env.OUT, '');
	const W = await openPlay('A');
	const B = process.env.TWO ? await openPlay('B') : null;
	const [i, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
	const list = JSON.parse(readFileSync(process.env.LIST, 'utf8')).filter((r) => !r.skip).map((r) => r.id);
	const make = { ai: (k) => aiEdit(W, AI_ROWS[k]), menu: (k) => menuEdit(W, k), key: (k) => keyEdit(W, k), act: (k) => actEdit(W, ACTS[k]), op: (k) => opEdit(W, OPS, k, rng) };
	const kinds = (process.env.KINDS ?? 'ai,menu,key,act,op,node,live,rich').split(',');
	const all = [...list.filter((r) => /^(menu|key):/.test(r)), ...Object.keys(LIVE).map((k) => 'live:' + k), ...(B ? ['rich:all'] : []), ...Object.keys(ACTS).map((k) => 'act:' + k), ...Object.keys(OPS).map((k) => 'op:' + k), ...list.filter((r) => r.startsWith('node:')), ...Object.keys(AI_ROWS).map((k) => 'ai:' + k)].filter((r) => kinds.includes(r.split(':')[0]) && (!process.env.ROWS || process.env.ROWS.split(',').some((x) => r.includes(x)))).filter((_, k) => k % n === i);
	let d = 0;
	for (const id of all) {
		const t = process.hrtime.bigint();
		const src = id.split(':')[0];
		let r;
		if (src === 'live' || src === 'rich') { try { if (src === 'live') { const b = await live(W, id.slice(5), LIVE[id.slice(5)]); r = { driven: true, bad: b ? [b] : [] }; } else { const x = await rich(W, B, RICH.map((k) => async (S) => { const e = actEdit(W, ACTS[k]); await e(S, 'pre'); await e(S, 'do'); })); r = { driven: true, why: 'answers ' + x.names, bad: [{ how: 'joined file', where: x.where }, { how: 'joined screen', where: x.screen }].filter((q) => q.where.length) }; } } catch (e) { r = { driven: false, why: e.stack.split('\n').slice(0, 4).join(' < '), bad: [] }; } } else if (src === 'node') { r = await nodeRow(W, B, id.slice(5)); } else try { r = await check(W, B, id, make[src](id.slice(src.length + 1)), { seed: 30 + all.indexOf(id), still: STILL.test(id) }); } catch (e) { r = { driven: false, why: 'harness ' + e.stack.split('\n').slice(0, 5).join(' < '), bad: [] }; }
		if (r.driven) d++;
		appendFileSync(process.env.OUT, (r.driven ? 'ok   ' : 'NOT  ') + id + ' ' + Number((process.hrtime.bigint() - t) / 1000000n) + 'ms ' + (r.why ?? '') + '\n' + r.bad.map((b) => '   BAD ' + b.how + ' ' + b.where.slice(0, id === 'rich:all' ? 12 : 3).map((w) => w.slice(0, 200)).join(' ;; ') + '\n').join(''));
	}
	appendFileSync(process.env.OUT, 'DONE ' + d + ' of ' + all.length + '\n');
	keepSeen(kinds.join('-') + i);
}, 600000);
