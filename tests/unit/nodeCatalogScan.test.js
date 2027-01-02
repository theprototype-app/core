// The node scripts (docs generator, docs guard) read the catalog as SOURCE, not by importing it. Once
// that reading fell behind the registry it dropped nodes without a word, so it is held to the import.
import { createRequire } from 'module';
import { describe, test, expect } from 'vitest';
import { coreCatalogGroups } from '../../src/lib/nodes/index.js';

const { catalogGroups } = createRequire(import.meta.url)('../../scripts/node-catalog-scan.cjs');

/** @param {{group: string, items: {type: string, label: string}[]}[]} groups */
const shape = (groups) => groups.map((g) => [g.group, g.items.map((it) => it.type + ' ' + it.label)]);

describe('the catalog the node scripts scan from source', () => {
	test('is the catalog the registry builds, node for node', () => {
		expect(shape(catalogGroups())).toEqual(shape(coreCatalogGroups));
	});
});
