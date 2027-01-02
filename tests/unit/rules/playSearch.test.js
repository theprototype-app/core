// @ts-nocheck: test fixtures read as plain data
// The Play search, by hand only: PLAY=back,during RULES_N=200 RULES_FROM=1 RULES_OUT=file npx vitest run tests/unit/rules/playSearch.test.js
import { test } from 'vitest';
import { appendFileSync } from 'node:fs';
import { openPlay } from './play.js';
import { randomCase, run, shrink, signOf, kinds, RULES } from './playCheck.js';

const env = process.env;
test.runIf(env.PLAY)('search', async () => {
	const say = (s) => appendFileSync(env.RULES_OUT ?? env.OUT, s + '\n');
	const W = await openPlay('A');
	const B = await openPlay('B');
	const from = Number(env.RULES_FROM ?? 1), n = Number(env.RULES_N ?? 50);
	const only = env.RULES_ONLY?.split(',') ?? (env.NOKIT ? kinds(W, false) : undefined);
	for (const rule of env.PLAY === 'all' ? Object.keys(RULES) : env.PLAY.split(',')) {
		const t = process.hrtime.bigint();
		const found = new Map();
		let bad = 0;
		for (let seed = from; seed < from + n; seed++) {
			const c = randomCase(W, seed, { length: Number(env.RULES_LENGTH ?? 5), only });
			const b = await run(rule, W, c, B);
			if (!b) continue;
			bad++;
			const s = await shrink(rule, W, c, b, B);
			const key = s.c.parts.map((p) => p.type).join('+') + ' / ' + s.c.acts.map((a) => a.op).join('+') + ' => ' + signOf(s.bad);
			if (found.has(key)) { found.set(key, found.get(key) + 1); continue; }
			found.set(key, 1);
			say('NEW ' + rule + ' seed ' + seed + ' ' + key + '\n   ' + JSON.stringify(s.c) + '\n   ' + s.bad.where.slice(0, 3).map((w) => w.slice(0, 300)).join('\n   '));
		}
		say('DONE ' + rule + ' n=' + n + ' bad=' + bad + ' kinds=' + found.size + ' ' + Number((process.hrtime.bigint() - t) / 1000000n) + ' ms');
	}
}, 3600000);
