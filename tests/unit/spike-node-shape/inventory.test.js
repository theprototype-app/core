// NODE-14 spike (not for merge): inventory. Runs only with SPIKE_SCENES=<scenes checkout>.
import { test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { findScenes, readSession, graphsOf, classify } from '../../../scripts/spike-node-shape/inventory.js';
import { nodeEvalOf } from '../../../src/lib/nodes/index.js';
import { REFERENCE_TYPES } from '../../../src/lib/nodes/referenceShape.js';
const root = process.env.SPIKE_SCENES;
test.skipIf(!root)('inventory', () => {
	const lines = [];
	const byType = new Map();
	const keys = new Set();
	for (const f of findScenes(root)) {
		const p = readSession(f);
		Object.keys(p).forEach((k) => keys.add(k));
		for (const g of graphsOf(p)) for (const n of g.nodes) {
			const r = byType.get(n.type) ?? { n: 0, scenes: new Set() };
			r.n++; r.scenes.add(path.basename(path.dirname(f))); byType.set(n.type, r);
		}
	}
	const rows = [...byType].map(([t, r]) => ({ t, n: r.n, scenes: r.scenes.size, cls: classify(t), ev: nodeEvalOf(t) ? 'eval' : '-', ref: REFERENCE_TYPES.includes(t) ? 'REF' : '-' }));
	rows.sort((a, b) => a.cls.localeCompare(b.cls) || b.n - a.n);
	const tot = {};
	for (const r of rows) { tot[r.cls] = (tot[r.cls] ?? 0) + r.n; lines.push([r.cls, r.t, r.n, r.scenes, r.ev, r.ref].join('\t')); }
	lines.push('TOTAL ' + JSON.stringify(tot) + ' keys: ' + [...keys].filter((k) => /graph|node|edge|custom/i.test(k)).join(','));
	fs.writeFileSync(process.env.SPIKE_OUT + '/inventory.tsv', lines.join('\n') + '\n');
});
