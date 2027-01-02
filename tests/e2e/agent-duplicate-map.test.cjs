// agent-duplicate-map: a copy made right after a pattern is set wears it on the host and in the GLB (the duplicate message cloned the source while its map was still decoding: the copy stayed white).
// END TO END through the agent bridge (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>, the host
// approves); the host page is read back and exported with the app's own gltfBytesFor.
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-duplicate-map.test.cjs
const h = require('./helpers.cjs');
const { short, near, box, idOf, exportGlb, onHost, firstMesh, hostWithAgent } = require('./lib/agentExport.cjs');

const CAP_MS = 6 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-duplicate-map passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const { A, T, close } = await hostWithAgent(browser);
	try {
		const src = idOf(await T('create_mesh', { ...box(0.2), name: 'Patterned', position: [6, 0, 0] }));
		await T('set_material', { objects: [src], pattern: 'planks' });
		const copy = idOf(await T('duplicate', { uuid: src, offset: [0.6, 0, 0], name: 'Patterned copy' }));
		await h.eventually(() => onHost(A.page, copy), (o) => !!o, 'premise: the copy reached the host', 20000);
		await h.eventually(() => onHost(A.page, src), (o) => !!o?.mapReady, 'premise: the source wears its pattern on the host', 20000);
		await A.page.waitForTimeout(2000);
		const c = await onHost(A.page, copy);
		h.check(!!c?.mapReady, '1. the host copy wears the pattern like its source: ' + short(c));
		const { mat } = firstMesh((await exportGlb(A.page, [copy])).json);
		h.check(mat?.pbrMetallicRoughness?.baseColorTexture !== undefined, '2. the GLB copy carries the pattern texture: ' + short(mat?.pbrMetallicRoughness));
	} finally {
		await close();
	}
	await h.finish(browser);
});
