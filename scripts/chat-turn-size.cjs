#!/usr/bin/env node
// 197 chat-compact — what ONE first turn of the in-app assistant sends, per tool profile: the system prompt, the
// tool list and the scene block, in bytes and estimated tokens. Loads the app's own modules through Vite's SSR
// loader (as scripts/agent-tool-catalog.cjs does), so the numbers are the request the tab builds.
//
//   node scripts/chat-turn-size.cjs            the table
//   node scripts/chat-turn-size.cjs --json     the same as JSON
//   node scripts/chat-turn-size.cjs --check    exit 1 when the compact first turn is over its budget
//
// Tokens are an estimate: bytes / 3.6, the ratio a provider reported for the full list (279 KB of tools ->
// ~77.5k prompt tokens, 8 Dec 2026). JSON schemas tokenize denser than prose, so the estimate runs high for prose.
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BYTES_PER_TOKEN = 3.6;
const bytes = (/** @type {unknown} */ v) =>
	Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v));
const tokens = (/** @type {number} */ b) => Math.round(b / BYTES_PER_TOKEN);

async function measure() {
	require('node:child_process').execFileSync(
		process.execPath,
		[path.join(ROOT, 'node_modules', '@sveltejs', 'kit', 'svelte-kit.js'), 'sync'],
		{ cwd: ROOT, stdio: 'ignore' }
	);
	const { createServer } = await import('vite');
	const server = await createServer({
		root: ROOT,
		configFile: path.join(ROOT, 'vite.config.ts'),
		server: { middlewareMode: true, hmr: false, watch: null },
		appType: 'custom',
		logLevel: 'error'
	});
	try {
		// the tab as a person has it after the first prompt: behaviour tools registered, physics tools as the default says
		const ext = await server.ssrLoadModule('/src/lib/ai/aiExtensions.js');
		const host = await server.ssrLoadModule('/src/lib/behaviours/aiHost.js');
		ext.registerBehaviourHost(host.makeBehaviourHost(() => ({})));
		const tools = await server.ssrLoadModule('/src/lib/ai/tools.js');
		const profile = await server.ssrLoadModule('/src/lib/ai/chatProfile.js').catch(() => null);
		/** @type {Record<string, any>} */
		const out = {};
		for (const name of profile ? profile.CHAT_PROFILES : ['full']) {
			const list = profile
				? profile.chatTools(tools.getAiTools({ person: true }), name)
				: tools.getAiTools({ person: true });
			const system = profile
				? profile.chatSystemPrompt(
						tools.buildSystemPrompt({ compact: name === 'compact' }),
						tools.getAiTools({ person: true }),
						name
					)
				: tools.buildSystemPrompt();
			const scene =
				'Current scene:\n' +
				JSON.stringify(tools.summarizeScene()) +
				'\n\nRequest: add a red cube next to the door';
			const row = {
				tools: list.length,
				toolBytes: bytes(list),
				systemBytes: bytes(system),
				sceneBytes: bytes(scene)
			};
			out[name] = {
				...row,
				totalBytes: row.toolBytes + row.systemBytes + row.sceneBytes,
				tokens: tokens(row.toolBytes + row.systemBytes + row.sceneBytes),
				systemTokens: tokens(row.systemBytes),
				toolTokens: tokens(row.toolBytes),
				historyTokens: tokens(row.sceneBytes)
			};
		}
		return { out, budget: profile?.COMPACT_FIRST_TURN_TOKENS ?? null };
	} finally {
		await server.close();
	}
}

measure().then(
	({ out, budget }) => {
		if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2));
		else
			for (const [name, r] of Object.entries(out))
				console.log(
					`${name}: ${r.tools} tools, ${r.toolBytes} B tools + ${r.systemBytes} B system + ${r.sceneBytes} B scene (empty) = ${r.totalBytes} B, ~${r.tokens} tokens (system ~${tokens(r.systemBytes)}, tools ~${tokens(r.toolBytes)}, history ~${tokens(r.sceneBytes)}: the first message with an empty scene)`
				);
		if (process.argv.includes('--check') && budget && out.compact && out.compact.tokens > budget) {
			console.error(
				`compact first turn ~${out.compact.tokens} tokens is over its budget of ${budget}`
			);
			process.exit(1);
		}
		process.exit(0);
	},
	(e) => {
		console.error(e);
		process.exit(1);
	}
);
