// agent-export-pose: create_mesh with position / rotation, at the root: the host's object and its GLB node carry the pose (the agent's own tab always did).
// END TO END through the agent bridge (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>, the host
// approves); the host page is read back and exported with the app's own gltfBytesFor.
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-export-pose.test.cjs
const h = require('./helpers.cjs');
const { short, near, box, idOf, exportGlb, onHost, firstMesh, hostWithAgent } = require('./lib/agentExport.cjs');

const CAP_MS = 6 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-export-pose passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const { A, T, close } = await hostWithAgent(browser);
	try {
		const posed = idOf(await T('create_mesh', { ...box(0.2), name: 'Posed', position: [2, 1, -1], rotation: [0, 0.6, 0] }));
		await h.eventually(() => onHost(A.page, posed), (o) => !!o && o.verts > 3, 'premise: the host has Posed with its triangles', 20000);
		await A.page.waitForTimeout(1500);
		const row = (await T('list_scene', {})).objects?.find((/** @type {any} */ o) => o.uuid === posed);
		h.check(near(row?.position, [2, 1, -1]), 'premise: the agent tab holds Posed at [2, 1, -1]: ' + short(row?.position));
		const on = await onHost(A.page, posed);
		h.check(near(on?.pos, [2, 1, -1]) && near(on?.rot, [0, 0.6, 0]), '1. the host holds Posed at [2, 1, -1] turned 0.6 (was at the origin): ' + short(on));
		const { node } = firstMesh((await exportGlb(A.page, [posed])).json);
		const t = node?.translation ?? node?.matrix?.slice(12, 15) ?? [0, 0, 0];
		h.check(near(t, [2, 1, -1]), '2. the GLB node sits at [2, 1, -1]: ' + short(node && { translation: node.translation, matrix: node.matrix }));
	} finally {
		await close();
	}
	await h.finish(browser);
});
