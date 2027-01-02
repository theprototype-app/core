// @ts-nocheck
// The long search, by hand only: RULES=undo,save RULES_N=500 RULES_FROM=1 RULES_OUT=file npx vitest run tests/unit/rules/search.test.js
import { test } from 'vitest';
import { appendFileSync } from 'node:fs';
import { openWorld } from './world.js';
import { search } from './check.js';
import { DONE } from './ops.js';

const env = process.env;
test.runIf(env.RULES)('search', async () => {
	const say = (s) => appendFileSync(env.RULES_OUT, s + '\n');
	const W = await openWorld('A');
	const B = /follow|cross/.test(env.RULES) ? await openWorld('B') : null;
	for (const rule of env.RULES.split(',')) {
		const t = Date.now();
		const n = Number(env.RULES_N ?? 50);
		const rows = await search(rule, W, { from: Number(env.RULES_FROM ?? 1), n, length: Number(env.RULES_LENGTH ?? 6), B, only: env.RULES_ONLY?.split(','), onFound: (f) => say('NEW ' + rule + ' seed ' + f.seed + ' ' + f.key + '\n  LIST ' + JSON.stringify(f.list) + '\n    ' + f.bad.where.slice(0, 3).join('\n    ')) });
		say('DONE ' + rule + ' n=' + n + ' kinds=' + rows.length + ' cases=' + rows.reduce((s, r) => s + r.count, 0) + ' ' + Math.round((Date.now() - t) / 1000) + ' s');
		say('  done/asked ' + Object.entries(DONE).sort((a, b) => a[1][1] - b[1][1]).map(([k, [n, d]]) => k + ' ' + d + '/' + n).join(', '));
		for (const r of rows) say('  ' + r.count + 'x ' + r.key);
	}
}, 3600000);
