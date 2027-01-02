// deps-defaults: a dependency bump that changes a component/material default is a silent regression
// (1.93.0: @threlte/extras 9.23 <Grid> stopped writing depth, contact shadows vanished). The committed
// snapshot scripts/ci/deps-defaults.json must match the installed versions; when it does not, this
// prints every changed default. Fix the call site, then `node scripts/ci/deps-defaults.cjs --write`.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { parseDefaults, snapshot, diff, SNAPSHOT } = require('../../scripts/ci/deps-defaults.cjs');

describe('deps-defaults: parser and diff', () => {
	it('reads runes $props defaults, nested commas included', () => {
		const src = `<script>
  let {
    cellSize = 1, // size
    gridSize = [20, 20],
    side = DoubleSide,
    depthWrite = false,
    fadeOrigin,
    ref = $bindable(),
    children,
    ...props
  }: P = $props()
</script>`;
		expect(parseDefaults(src)).toEqual({
			cellSize: '1', gridSize: '[20, 20]', side: 'DoubleSide', depthWrite: 'false',
			fadeOrigin: '(none)', ref: '$bindable()', children: '(none)'
		});
	});
	it('names a changed, added and removed default in plain lines', () => {
		const a = { components: { '@x Grid': { depthWrite: 'true', gone: '1' } }, three: {} };
		const b = { components: { '@x Grid': { depthWrite: 'false', fresh: '2' } }, three: {} };
		expect(diff(a, b)).toEqual([
			'@x Grid.depthWrite: true -> false',
			'@x Grid.fresh: (not a prop before) -> 2',
			'@x Grid.gone: 1 -> (prop removed)'
		]);
	});
});

describe('deps-defaults: the committed snapshot matches the installed deps', () => {
	it('no default changed since scripts/ci/deps-defaults.json', async () => {
		const committed = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
		const now = await snapshot();
		const lines = diff(committed.defaults, now.defaults);
		expect(lines, `defaults changed by a dependency bump:\n${lines.join('\n')}\nreview the call sites, then: node scripts/ci/deps-defaults.cjs --write`).toEqual([]);
	});
	it('covers the Grid default that 1.93.0 regressed', async () => {
		const committed = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
		expect(committed.defaults.components['@threlte/extras Grid']).toHaveProperty('depthWrite');
	});
});
