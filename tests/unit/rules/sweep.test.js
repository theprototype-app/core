// @ts-nocheck
// Every action of the reach list once, by hand: SWEEP=<out file> [SWEEP_ONLY=text] npx vitest run tests/unit/rules/sweep.test.js
import { test } from 'vitest';
import { writeFileSync, appendFileSync } from 'node:fs';
import { openWorld } from './world.js';
import { EDITS, S, stage, check } from './drive.js';
import { reachList, tally, watchCalls, readCalls, seenRows } from './reach.js';
const env = process.env;
test.runIf(env.SWEEP)('sweep', async () => {
	const say = (s) => appendFileSync(env.SWEEP, s + '\n');
	writeFileSync(env.SWEEP, '');
	const W = await openWorld('A');
	const B = env.SWEEP_ONE ? null : await openWorld('B');
	for (const w of [W, B]) if (w) for (const [k, p] of [['explorer', 'lib/explorer.js'], ['origin', 'lib/objectOrigin.js']]) w[k] = await w.load(p);
	await watchCalls();
	const [i, n] = (env.SHARD ?? '0/1').split('/').map(Number);
	const names = Object.keys(EDITS).filter((k) => !env.SWEEP_ONLY || new RegExp(env.SWEEP_ONLY).test(k)).filter((_, k) => k % n === i);
	let ok = 0;
	for (const k of names) {
		const t = Date.now();
		let r;
		try { r = await check(W, B, k); } catch (e) { r = { driven: false, why: 'threw ' + String(e.stack).split('\n').slice(0, 4).join(' < '), bad: [] }; }
		if (r.driven) ok++;
		say((r.driven ? (r.bad.length ? 'BAD  ' : 'ok   ') : 'NOT  ') + k + ' ' + (Date.now() - t) + 'ms ' + (r.why ?? ''));
		for (const b of r.bad) say('   ' + b.how + ': ' + b.where.slice(0, 4).map((w) => w.slice(0, 170)).join(' ;; '));
	}
	await readCalls();
	await stage(W);
	const T = tally(await reachList([S.box, S.set, S.rig, S.lamp, S.cam]));
	say('EDITS ' + ok + ' of ' + names.length);
	say('REACH ' + T.driven.length + ' of ' + T.live.length);
	say('MISSING ' + T.missing.map((r) => r.id).join(' '));
	writeFileSync(env.SWEEP + '.seen', JSON.stringify([...seenRows()]));
}, 3600000);
