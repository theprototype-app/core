// agent-export-indexed: a mesh made with create_mesh (a triangle soup in the app) exports INDEXED: shared corners once, the same triangles.
// END TO END through the agent bridge (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>, the host
// approves); the host page is read back and exported with the app's own gltfBytesFor.
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-export-indexed.test.cjs
const h = require('./helpers.cjs');
const { short, near, box, idOf, exportGlb, onHost, firstMesh, hostWithAgent } = require('./lib/agentExport.cjs');

const CAP_MS = 6 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-export-indexed passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const { A, T, close } = await hostWithAgent(browser);
	try {
		const cube = idOf(await T('create_mesh', { ...box(0.2), name: 'Cube', position: [0, 0, 2] }));
		await h.eventually(() => onHost(A.page, cube), (o) => o?.verts === 36, 'premise: the host has the 12-triangle cube as a soup (36 corners)', 20000);
		const j = (await exportGlb(A.page, [cube])).json;
		const { prim } = firstMesh(j);
		h.check(prim?.indices !== undefined && j.accessors[prim.indices].count === 36, '1. the cube exports indexed, 36 indices = 12 triangles: ' + short(prim));
		const verts = prim ? j.accessors[prim.attributes.POSITION].count : -1;
		h.check(verts > 0 && verts <= 24, '2. ...over at most 24 vertices (4 per flat side; was 36): ' + verts);
		const box3 = prim ? j.accessors[prim.attributes.POSITION] : null;
		h.check(near(box3?.min, [-0.2, 0, -0.2]) && near(box3?.max, [0.2, 0.4, 0.2]), '3. ...and the same shape (bounds): ' + short(box3 && { min: box3.min, max: box3.max }));
	} finally {
		await close();
	}
	await h.finish(browser);
});
