#!/usr/bin/env node
// Roadmap 86 T4 (+ 56 C19) — THE ONE TOOL-CATALOG GENERATOR. Loads the app's own modules through Vite's SSR
// loader (no browser, ~10 s), builds an agent page's `tpAgent.tools()` exactly as the page does (physics forced
// on, the behaviour host registered, no mesh provider), maps it with tools/agent/src/catalog.js and writes
// tools/agent/catalog.json, and fails when a connector tab's tools and the catalog disagree. Consumers: the Claude connector's Worker (cloud worker-mcp, `npm run catalog:mcp
// -- --from-core <this checkout>`) and `serve --static-tools`. Never edit the JSON by hand.
//
//   npm run catalog:agent            write tools/agent/catalog.json
//   npm run catalog:agent -- --check exit 1 when the committed file differs from the source (CI), or when a
//                                    guidance line lives only in the instructions (86-fix B4)
//   npm run catalog:agent -- --stdout print instead of writing
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'tools', 'agent', 'catalog.json');

/** tpAgent.tools() of an agent page, from the app's own modules @returns {Promise<any[]>} */
async function hostTools() {
	// a fresh checkout (CI) has no .svelte-kit yet, and vite.config's tsconfig extends it
	require('node:child_process').execFileSync(process.execPath, [path.join(ROOT, 'node_modules', '@sveltejs', 'kit', 'svelte-kit.js'), 'sync'], { cwd: ROOT, stdio: 'ignore' });
	const { createServer } = await import('vite');
	const server = await createServer({
		root: ROOT,
		configFile: path.join(ROOT, 'vite.config.ts'),
		server: { middlewareMode: true, hmr: false, watch: null },
		appType: 'custom',
		logLevel: 'error'
	});
	try {
		// what an agent page sets up before it answers tools(): physics always on (55 A6) and the behaviour
		// tools (registered by behaviours/app.js once the flow runtime starts)
		const flow = await server.ssrLoadModule('/src/lib/ai/flowTools.js');
		flow.forcePhysicsTools(true);
		const ext = await server.ssrLoadModule('/src/lib/ai/aiExtensions.js');
		const host = await server.ssrLoadModule('/src/lib/behaviours/aiHost.js');
		ext.registerBehaviourHost(host.makeBehaviourHost(() => ({})));
		const tp = await server.ssrLoadModule('/src/lib/agent/tpAgent.js');
		const { MESH_TOOL } = await server.ssrLoadModule('/src/lib/ai/tools.js');
		const protocol = await server.ssrLoadModule('/src/lib/connector/protocol.js');
		// 2.0 AGEN-40: the family table is the app's (it owns the tools); the package reads it from the catalog
		const fam = await server.ssrLoadModule('/src/lib/agent/toolFamilies.js');
		// 2.0 AGEN-42 / AGEN-49: who each tool is for, and what a call needs from the person
		const marks = await server.ssrLoadModule('/src/lib/agent/toolMarks.js');
		const names = (/** @type {any[]} */ list) => list.map((t) => t?.function?.name ?? t?.name);
		// generate_mesh needs a provider, which a generator has none of, but a static list must name it (mcp-fix)
		const base = tp.createTpAgent().agent.tools({ listing: true });
		// 104 C1-C3: the person's own tools exist only in a person's tab (the connector), never on an agent page
		const { PERSON_TOOL_NAMES } = await server.ssrLoadModule('/src/lib/ai/personTools.js');
		const tab = tp.createConnectorAgent().agent.tools({ listing: true });
		const list = [...base, ...tab.filter((/** @type {any} */ t) => PERSON_TOOL_NAMES.includes(t?.function?.name ?? t?.name))];
		// 2.0 AGEN-03: `list` = the tools as an agent's list carries them; here the same tools with their full text and fields
		const fullList = [...tp.createTpAgent().agent.tools(), ...tp.createConnectorAgent().agent.tools().filter((/** @type {any} */ t) => PERSON_TOOL_NAMES.includes(t?.function?.name ?? t?.name))];
		return {
			tools: names(fullList).includes('generate_mesh') ? fullList : [...fullList, MESH_TOOL],
			listedTools: names(list).includes('generate_mesh') ? list : [...list, MESH_TOOL],
			tabTools: names(tab),
			conditional: ['generate_mesh'],
			own: [...protocol.BRIDGE_TOOLS, 'join_session', 'where_are_users', 'assistant_task'], // 108 A1: assistant_task
			excluded: [...protocol.CONNECTOR_BLOCKED_TOOLS],
			families: JSON.parse(JSON.stringify(fam.FAMILY_ACTIONS)),
			batch: { ...fam.FAMILY_BATCH },
			audience: { ...marks.TOOL_AUDIENCE },
			permission: JSON.parse(JSON.stringify(marks.TOOL_PERMISSION))
		};
	} finally {
		await server.close();
	}
}

async function main() {
	const { buildCatalog, guidanceGaps, connectorToolGaps } = await import(pathToFileURL(path.join(ROOT, 'tools', 'agent', 'src', 'catalog.js')).href);
	const host = await hostTools();
	const catalog = buildCatalog(host.tools, { listedTools: host.listedTools, connectorExcluded: host.excluded, families: host.families, batch: host.batch, audience: host.audience, permission: host.permission });
	// mcp-fix: every tool the connector's tab answers is listed or left out on purpose
	const toolGaps = connectorToolGaps({ tabTools: host.tabTools, own: host.own, conditional: host.conditional, catalogTools: catalog.tools.map((/** @type {any} */ t) => t.name), excluded: host.excluded });
	if (toolGaps.length) {
		console.error('the connector tab and the catalog disagree:\n  ' + toolGaps.join('\n  '));
		return 1;
	}
	// 86-fix B4: claude.ai drops server instructions — a line only the instructions carry never reaches it
	const gaps = guidanceGaps(catalog);
	// 85a TB: the connector's grouped view carries its own instructions, held to the same rule
	if (catalog.connector) gaps.push(...guidanceGaps(catalog.connector).map((l) => 'connector: ' + l));
	if (gaps.length) {
		console.error('guidance only in the instructions (put it in a tool description — tools/agent/src/catalog.js GUIDANCE):\n  ' + gaps.join('\n  '));
		return 1;
	}
	const doc = {
		$comment: 'GENERATED by core scripts/agent-tool-catalog.cjs (npm run catalog:agent) - never edit by hand.',
		...catalog
	};
	const text = JSON.stringify(doc, null, '\t') + '\n';
	if (process.argv.includes('--stdout')) {
		process.stdout.write(text);
		return 0;
	}
	if (process.argv.includes('--check')) {
		const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
		if (cur === text) {
			console.log('tools/agent/catalog.json matches the app (' + catalog.tools.length + ' tools)');
			return 0;
		}
		console.error('tools/agent/catalog.json is STALE: the app\'s agent tools changed. Run `npm run catalog:agent` and commit the result.');
		return 1;
	}
	fs.writeFileSync(OUT, text);
	console.log('wrote tools/agent/catalog.json: ' + catalog.tools.map((/** @type {any} */ t) => t.name).join(', '));
	return 0;
}

main().then(
	(code) => process.exit(code),
	(e) => {
		console.error(e && e.stack ? e.stack : e);
		process.exit(1);
	}
);
