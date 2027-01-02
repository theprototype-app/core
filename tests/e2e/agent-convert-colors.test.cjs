// agent-convert-colors: convert_to_mesh of meshes with vertex colours keeps the colours (the merged mesh had vertexColors on and no colour attribute, so it drew black).
// END TO END through the agent bridge (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>, the host
// approves); the host page is read back and exported with the app's own gltfBytesFor.
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-convert-colors.test.cjs
const h = require('./helpers.cjs');
const { short, near, box, idOf, exportGlb, onHost, firstMesh, hostWithAgent } = require('./lib/agentExport.cjs');

const CAP_MS = 6 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-convert-colors passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const { A, T, close } = await hostWithAgent(browser);
	try {
		const red = idOf(await T('create_mesh', { ...box(0.2, Array(8).fill([1, 0, 0])), name: 'Red', position: [-3, 0, 0] }));
		const plain = idOf(await T('create_mesh', { ...box(0.2), name: 'Plain', position: [-3, 0, 1] }));
		await h.eventually(() => onHost(A.page, red), (o) => !!o?.hasColor, 'premise: the coloured mesh reached the host with its colours', 20000);
		await h.eventually(() => onHost(A.page, plain), (o) => (o?.verts ?? 0) > 3, 'premise: the plain mesh reached the host', 20000);
		const merged = idOf(await T('convert_to_mesh', { objects: [red, plain], name: 'Merged' }));
		await h.eventually(() => onHost(A.page, merged), (o) => !!o, 'premise: the merged mesh reached the host', 20000);
		const m = await onHost(A.page, merged);
		h.check(!!m?.hasColor, '1. the merged mesh keeps the vertex colours: ' + short(m));
		const colors = await A.page.evaluate((/** @type {string} */ u) => {
			/** @type {any} */ let g;
			/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			const o = g.getObjectByProperty('uuid', u);
			const c = o?.geometry?.attributes?.color;
			if (!c) return null;
			const seen = new Set();
			for (let i = 0; i < c.count; i++) seen.add([c.getX(i), c.getY(i), c.getZ(i)].map((n) => Math.round(n * 100) / 100).join(','));
			return [...seen].sort();
		}, merged);
		h.check(JSON.stringify(colors) === JSON.stringify(['1,0,0', '1,1,1']), '2. ...red where the red part was, white under the plain part (its slot does not read them): ' + short(colors));
	} finally {
		await close();
	}
	await h.finish(browser);
});
