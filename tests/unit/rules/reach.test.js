// @ts-nocheck
import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { openWorld } from './world.js';
import { reachList, tally } from './reach.js';
test.runIf(process.env.REACH_OUT)('reach list', async () => {
	await openWorld('A');
	const rows = await reachList();
	const t = tally(rows);
	writeFileSync(process.env.REACH_OUT, 'live ' + t.live.length + ' skipped ' + t.skipped.length + '\n' + rows.map((r) => (r.skip ? 'skip ' : 'live ') + r.id + (r.skip ? ' -- ' + r.skip : '')).join('\n'));
}, 60000);
