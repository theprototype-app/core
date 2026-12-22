// agent-export-text: solid 3D text made with create_text keeps its name on the host and its letters in the GLB (the export park swapped the letters for the hit placeholder; the name was set after the create message left).
// END TO END through the agent bridge (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>, the host
// approves); the host page is read back and exported with the app's own gltfBytesFor.
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-export-text.test.cjs
const h = require('./helpers.cjs');
const { short, near, box, idOf, exportGlb, onHost, firstMesh, hostWithAgent } = require('./lib/agentExport.cjs');

const CAP_MS = 6 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-export-text passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const { A, T, close } = await hostWithAgent(browser);
	try {
		const txt = idOf(await T('create_text', { text: 'HELLO', solid: true, name: 'Sign', position: [0, 1, 6] }));
		await h.eventually(() => onHost(A.page, txt), (o) => (o?.verts ?? 0) > 100, 'premise: the host built the solid letters', 30000);
		h.check((await onHost(A.page, txt))?.name === 'Sign', '1. the host holds the text under the name the AI gave it: ' + short((await onHost(A.page, txt))?.name));
		const j = (await exportGlb(A.page, [txt])).json;
		const { prim } = firstMesh(j);
		const tris = prim ? (prim.indices !== undefined ? j.accessors[prim.indices].count : j.accessors[prim.attributes.POSITION].count) / 3 : 0;
		h.check(tris > 100, '2. the GLB carries the solid letters of HELLO (triangles ' + tris + '; the placeholder plane has 2)');
		const after = await onHost(A.page, txt);
		h.check((after?.verts ?? 0) > 100, '3. ...and the host still draws the letters after the export: ' + short(after));
	} finally {
		await close();
	}
	await h.finish(browser);
});
