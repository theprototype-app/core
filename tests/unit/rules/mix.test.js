// @ts-nocheck
// Random rows of edits from the reach list, by hand: MIX=<out file> [MIX_N=500 MIX_FROM=1 MIX_LENGTH=6 MIX_TWO=1] npx vitest run tests/unit/rules/mix.test.js
import { test } from 'vitest';
import { writeFileSync, appendFileSync } from 'node:fs';
import { openWorld } from './world.js';
import { mix, mixed, steps, counts } from './mix.js';
const env = process.env;
test.runIf(env.MIX)('mix', async () => {
	writeFileSync(env.MIX, '');
	const say = (s) => appendFileSync(env.MIX, s + '\n');
	const W = await openWorld('A'), B = await openWorld('B');
	for (const w of [W, B]) for (const [k, p] of [['explorer', 'lib/explorer.js'], ['origin', 'lib/objectOrigin.js']]) w[k] = await w.load(p);
	if (env.MIX_CASE) {
		// MIX_CASE='seed;name 100;name 010': one case, each rule's break in full
		const [seed, ...rows] = env.MIX_CASE.split(';');
		for (const b of await mixed(W, B, Number(seed), steps(rows), undefined, say)) say(b.how + '\n   ' + b.where.slice(0, 8).join('\n   '));
		return;
	}
	await mix(W, B, { from: Number(env.MIX_FROM ?? 1), n: Number(env.MIX_N ?? 50), length: Number(env.MIX_LENGTH ?? 6), two: !!env.MIX_TWO, say });
	const c = Object.entries(counts());
	say('EDITS ' + c.filter(([, [, d]]) => d).length + ' of ' + c.length + ' drawn did something');
}, 7200000);
