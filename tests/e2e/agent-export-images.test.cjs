// agent-export-images: one pattern on several objects is ONE image in the GLB (each material loads its own image element from the same data URL, and the file stored the picture once per material).
// END TO END through the agent bridge (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>, the host
// approves); the host page is read back and exported with the app's own gltfBytesFor.
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-export-images.test.cjs
const h = require('./helpers.cjs');
const { short, near, box, idOf, exportGlb, onHost, firstMesh, hostWithAgent } = require('./lib/agentExport.cjs');

const CAP_MS = 6 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-export-images passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const { A, T, close } = await hostWithAgent(browser);
	try {
		const parts = [];
		for (let i = 0; i < 3; i++) parts.push(idOf(await T('create_mesh', { ...box(0.15), name: 'Plank ' + i, position: [i, 0, 3] })));
		await T('set_material', { objects: parts, pattern: 'wood' });
		await h.eventually(() => Promise.all(parts.map((u) => onHost(A.page, u))), (l) => l.every((o) => o?.mapReady), 'premise: the 3 planks reached the host wearing the pattern', 30000);
		const g = await exportGlb(A.page, parts);
		const images = (g.json.images || []).length;
		const textured = (g.json.materials || []).filter((/** @type {any} */ m) => m.pbrMetallicRoughness?.baseColorTexture).length;
		console.log('  GLB ' + g.size + ' bytes, images ' + images + ', textures ' + (g.json.textures || []).length + ', materials ' + (g.json.materials || []).length);
		h.check(textured === 3, 'premise: all 3 materials carry the texture in the file: ' + textured);
		h.check(images === 1, '1. one pattern on 3 objects = ONE image in the GLB (was 3): ' + images);
	} finally {
		await close();
	}
	await h.finish(browser);
});
