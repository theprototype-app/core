#!/usr/bin/env node
// THE ONE TOOL-CATALOG GENERATOR (roadmap 86 T4, 56 C19; 2.0 D0). Reads the tool catalog, plain data in
// src/lib/agent/catalog/, in plain Node (no Vite, no browser), maps it with tools/agent/src/catalog.js and writes
// tools/agent/catalog.json. Consumers: the Claude connector's Worker (cloud worker-mcp, `npm run catalog:mcp
// -- --from-core <this checkout>`) and `serve --static-tools`. Never edit the JSON by hand: edit the catalog folder.
//
//   npm run catalog                  write tools/agent/catalog.json
//   npm run catalog -- --check       exit 1 when the committed file differs from the catalog, or when a
//                                    guidance line lives only in the instructions (86-fix B4)
//   npm run catalog -- --check --app (CI) also load the app's own pages through Vite (~10 s) and fail when an agent
//                                    page or a connector tab answers anything the catalog does not hold word for word
//   npm run catalog -- --stdout      print instead of writing
//   (npm run catalog:agent is the same script, the name it had before 2.0)
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'tools', 'agent', 'catalog.json');
// the tables the agent package reads (it ships to npm alone, so it cannot import the catalog folder)
const TABLES = path.join(ROOT, 'tools', 'agent', 'src', 'catalogTables.js');

/** file URL import of one of the app's plain modules @param {string} rel */
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

/**
 * What an agent page and a connector tab answer, from the catalog alone (plain Node, no Vite). That the running app
 * answers the same list is held by tests/unit/toolCatalog.test.js, which loads the real pages.
 */
async function hostTools() {
	const cat = await load('src/lib/agent/catalog/index.js');
	const { listedTools } = await load('src/lib/agent/toolListing.js');
	const protocol = await load('src/lib/connector/protocol.js');
	const tools = cat.aiTools(cat.TOOL_ORDER);
	// a tool listed only when the page has something (generate_mesh needs a provider) keeps its full text in the list
	const conditional = cat.TOOL_ORDER.filter((/** @type {string} */ n) => cat.toolEntry(n).when === 'mesh provider');
	return {
		tools,
		listedTools: [...listedTools(tools.filter((/** @type {any} */ t) => !conditional.includes(t.function.name))), ...conditional.map(cat.aiTool)],
		own: [...protocol.BRIDGE_TOOLS, 'join_session', 'where_are_users', 'assistant_task'], // 108 A1: assistant_task
		excluded: [...protocol.CONNECTOR_BLOCKED_TOOLS],
		families: JSON.parse(JSON.stringify(cat.FAMILY_ACTIONS)),
		batch: { ...cat.FAMILY_BATCH },
		audience: { ...cat.TOOL_AUDIENCE },
		permission: JSON.parse(JSON.stringify(cat.TOOL_PERMISSION))
	};
}

/**
 * --app: the same facts from the RUNNING pages (an agent page and a connector tab, loaded through Vite's SSR loader,
 * no browser, ~10 s). The check holds them to the catalog, so the list made from plain data is the list the app answers.
 */
async function appTools() {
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

const TABLE_TYPES = /** @type {Record<string, string>} */ ({
	TOOL_ANNOTATIONS: 'Record<string, {title: string, read?: true, destructive?: boolean, openWorld?: true}>',
	GUIDANCE: "{line: string, on: (string|'EDITS')[], when?: string, standing?: true}[]",
	CONNECTOR_STANDALONE: 'readonly string[]',
	HELPED: 'readonly string[]',
	BRIDGE_ONLY_FIELDS: 'Record<string, string[]>',
	LEAN_FIELDS: 'Record<string, string[]>',
	CONNECTOR_BRIEF: 'Record<string, string>',
	ACTION_BRIEF: 'Record<string, string>',
	BASIC_TOOLS: 'readonly string[]',
	BASIC_BRIDGE: 'readonly string[]'
});

/** tools/agent/src/catalogTables.js, from the catalog @returns {Promise<string>} */
async function tablesText() {
	const cat = await load('src/lib/agent/catalog/index.js');
	const t = cat.packageTables();
	return (
		'// GENERATED by core scripts/agent-tool-catalog.cjs (npm run catalog) from src/lib/agent/catalog. Never edit by hand:\n' +
		'// edit the catalog entry (title, marks, connectorBrief, actionBrief, standalone, basic, helped, lean) and run it again.\n' +
		'/* prettier-ignore-file */\n' +
		'const freeze = (/** @type {any} */ o) => {\n\tif (o && typeof o === \'object\') {\n\t\tObject.freeze(o);\n\t\tfor (const v of Object.values(o)) freeze(v);\n\t}\n\treturn o;\n};\n' +
		Object.keys(t)
			.map((k) => '/** @type {' + (TABLE_TYPES[k] ?? 'any') + '} */\nexport const ' + k + ' = freeze(' + JSON.stringify(t[k], null, '\t') + ');\n')
			.join('')
	);
}

/** write, or with --check compare, one generated file @param {string} file @param {string} text @param {string} what @returns {boolean} true = fine */
function emit(file, text, what) {
	const rel = path.relative(ROOT, file).split(path.sep).join('/');
	if (process.argv.includes('--check')) {
		if ((fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '') === text) return true;
		console.error(rel + ' is STALE: ' + what + ' changed. Run `npm run catalog` and commit the result.');
		return false;
	}
	fs.writeFileSync(file, text);
	return true;
}

async function main() {
	// first: the package's own tables, which the mapping below reads
	if (!process.argv.includes('--stdout') && !emit(TABLES, await tablesText(), 'the tool catalog (src/lib/agent/catalog)')) return 1;
	const { buildCatalog, guidanceGaps, connectorToolGaps } = await import(pathToFileURL(path.join(ROOT, 'tools', 'agent', 'src', 'catalog.js')).href);
	const host = await hostTools();
	const catalog = buildCatalog(host.tools, { listedTools: host.listedTools, connectorExcluded: host.excluded, families: host.families, batch: host.batch, audience: host.audience, permission: host.permission });
	if (process.argv.includes('--app')) {
		const app = await appTools();
		const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);
		const names = (/** @type {any[]} */ l) => l.map((t) => t.function.name);
		/** @type {string[]} */ const off = [];
		for (const k of ['tools', 'listedTools']) {
			const mine = new Map(host[k].map((/** @type {any} */ t) => [t.function.name, t]));
			if (!same(names(app[k]), names(host[k]))) off.push(k + ': the app lists ' + names(app[k]).filter((n) => !mine.has(n)).join(', ') + ' / the catalog order lists ' + names(host[k]).filter((n) => !names(app[k]).includes(n)).join(', ') + ' (or the order differs: src/lib/agent/catalog/order.js)');
			for (const t of app[k]) if (mine.has(t.function.name) && !same(t, mine.get(t.function.name))) off.push(k + ': ' + t.function.name + ' differs between the app and the catalog');
		}
		for (const k of ['own', 'excluded', 'families', 'batch', 'audience', 'permission']) if (!same(app[k], host[k])) off.push(k + ' differs between the app and the catalog');
		// mcp-fix: every tool the connector's tab answers is listed or left out on purpose
		off.push(...connectorToolGaps({ tabTools: app.tabTools, own: app.own, conditional: app.conditional, catalogTools: catalog.tools.map((/** @type {any} */ t) => t.name), excluded: app.excluded }));
		if (off.length) {
			console.error('the app and the tool catalog (src/lib/agent/catalog) disagree:\n  ' + off.join('\n  '));
			return 1;
		}
		console.log('the app\'s pages answer the catalog (' + app.tools.length + ' tools, ' + app.tabTools.length + ' in a connector tab)');
	}
	// 86-fix B4: claude.ai drops server instructions — a line only the instructions carry never reaches it
	const gaps = guidanceGaps(catalog);
	// 85a TB: the connector's grouped view carries its own instructions, held to the same rule
	if (catalog.connector) gaps.push(...guidanceGaps(catalog.connector).map((l) => 'connector: ' + l));
	if (gaps.length) {
		console.error('guidance only in the instructions (put it in a tool description: src/lib/agent/catalog/guidance.js):\n  ' + gaps.join('\n  '));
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
