// The flow node catalog's groups and items, read from SOURCE (the module itself pulls in stores, so a
// node script cannot import it) — 2.0 N1: the core entries live in the node definitions now, and
// node-catalog-source.cjs rebuilds the old literal's text from them. Shared by scripts/sync-node-docs.cjs and the
// no-browser guard tests/e2e/flow-node-docs.test.cjs, so the page generator and the guard can never
// read a different catalog — 49 J4: the generator kept a two-level object match after the guard had
// grown a third, and silently dropped every node whose defaults nest deeper (HUD Text, HUD Timer…).
const path = require('path');
const acorn = require('acorn');
const { catalogSource } = require('./node-catalog-source.cjs');

/** @param {any} obj @param {string} key @returns {any} the value of a literal property */
const literal = (obj, key) => obj.properties.find((/** @type {any} */ p) => p.key?.name === key)?.value?.value;

/**
 * Parsed, not matched: a brace-counting pattern silently dropped a node whose text held one too many.
 * @param {string} [root] the core checkout (default: this script's parent)
 * @returns {{group: string, items: {type: string, label: string, group: string}[]}[]}
 */
function catalogGroups(root = path.join(__dirname, '..')) {
	const ast = /** @type {any} */ (acorn.parse(catalogSource(root), { ecmaVersion: 'latest', sourceType: 'module' }));
	const catalog = ast.body[0].declaration.declarations[0].init.elements;
	return catalog.map((/** @type {any} */ g) => {
		const group = literal(g, 'group');
		/** @type {{type: string, label: string, group: string}[]} */
		const items = [];
		for (const node of g.properties.find((/** @type {any} */ p) => p.key?.name === 'items').value.elements) {
			const type = literal(node, 'type');
			const label = literal(node, 'label');
			if (type && label && !items.some((it) => it.type === type)) items.push({ type, label, group });
		}
		return { group, items };
	});
}

module.exports = { catalogGroups };
