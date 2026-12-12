#!/usr/bin/env node
// 2.0 prompt-cache: what ONE request of the in-app assistant weighs, part by part. Loads the app's own modules
// through Vite's SSR loader (no browser), builds the request exactly as assistant.js + anthropicWire.js do and
// prints bytes per part (system prompt and its blocks, the tool list, the heaviest tools), for both tool-list
// profiles. Tokens: `--count` asks the provider's token counter (key in AI_BREAKDOWN_KEY, never printed);
// without it the script prints bytes / 3.6 as an estimate and says so.
//
//   node scripts/ai-prompt-breakdown.cjs [--json] [--count --model <id>] [--dump <dir>]
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const arg = (n) => process.argv.includes(n);
const val = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : '');
const bytes = (v) => Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v), 'utf8');

async function countTokens(body) {
	const key = (process.env.AI_BREAKDOWN_KEY || '').trim();
	if (!key) throw new Error('--count needs AI_BREAKDOWN_KEY');
	const res = await fetch('https://api.anthropic.com/v1/messages/count_tokens', {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': key },
		body: JSON.stringify(body)
	});
	if (!res.ok) throw new Error('count_tokens ' + res.status + ' ' + (await res.text()).slice(0, 200));
	return (await res.json()).input_tokens;
}

(async () => {
	require('node:child_process').execFileSync(process.execPath, [path.join(ROOT, 'node_modules', '@sveltejs', 'kit', 'svelte-kit.js'), 'sync'], { cwd: ROOT, stdio: 'ignore' });
	const { createServer } = await import('vite');
	const server = await createServer({ root: ROOT, configFile: path.join(ROOT, 'vite.config.ts'), server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'error' });
	const out = { profiles: {} };
	try {
		const flow = await server.ssrLoadModule('/src/lib/ai/flowTools.js');
		if (!arg('--no-physics')) flow.forcePhysicsTools(true);
		const ext = await server.ssrLoadModule('/src/lib/ai/aiExtensions.js');
		const host = await server.ssrLoadModule('/src/lib/behaviours/aiHost.js');
		ext.registerBehaviourHost(host.makeBehaviourHost(() => ({})));
		const T = await server.ssrLoadModule('/src/lib/ai/tools.js');
		const P = await server.ssrLoadModule('/src/lib/ai/chatProfile.js');
		const W = await server.ssrLoadModule('/src/lib/ai/anthropicWire.js');
		const all = T.getAiTools({ person: true });
		const model = val('--model') || 'claude-haiku-4-5';
		for (const profile of ['full', 'compact']) {
			const system = P.chatSystemPrompt(T.buildSystemPrompt({ compact: profile === 'compact' }), all, profile);
			const tools = P.chatTools(all, profile, []);
			const wire = W.anthropicTools(tools);
			const scene = 'Current scene:\n' + JSON.stringify(T.summarizeScene()) + '\n\nRequest: ';
			const per = wire.map((t) => ({ name: t.name, bytes: bytes(t), description: bytes(t.description || ''), schema: bytes(t.input_schema) })).sort((a, b) => b.bytes - a.bytes);
			const row = {
				tools: wire.length,
				systemBytes: bytes(system),
				toolsBytes: bytes(wire),
				toolDescriptionBytes: per.reduce((s, t) => s + t.description, 0),
				toolSchemaBytes: per.reduce((s, t) => s + t.schema, 0),
				openaiToolsBytes: bytes(tools),
				emptySceneBytes: bytes(scene),
				top: per.slice(0, 15)
			};
			// the system prompt's blocks, by their first line (a blank line starts a block)
			row.systemBlocks = system.split(/\n\n+/).map((b) => ({ head: b.split('\n')[0].slice(0, 60), bytes: bytes(b) })).sort((a, b) => b.bytes - a.bytes).slice(0, 12);
			if (arg('--count')) {
				const msg = [{ role: 'user', content: 'x' }];
				const base = await countTokens({ model, messages: msg });
				row.systemTokens = (await countTokens({ model, system, messages: msg })) - base;
				row.toolsTokens = (await countTokens({ model, tools: wire, messages: msg })) - base;
				row.bothTokens = (await countTokens({ model, system, tools: wire, messages: msg })) - base;
				row.model = model;
			} else {
				row.systemTokensEst = Math.round(row.systemBytes / 3.6);
				row.toolsTokensEst = Math.round(row.toolsBytes / 3.6);
			}
			out.profiles[profile] = row;
			if (val('--dump')) {
				fs.mkdirSync(val('--dump'), { recursive: true });
				fs.writeFileSync(path.join(val('--dump'), profile + '-system.txt'), system);
				fs.writeFileSync(path.join(val('--dump'), profile + '-tools.json'), JSON.stringify(wire));
			}
		}
	} finally {
		await server.close();
	}
	if (arg('--json')) return console.log(JSON.stringify(out, null, 1));
	for (const [name, r] of Object.entries(out.profiles)) {
		console.log('== ' + name + ' profile: ' + r.tools + ' tools');
		console.log('system prompt  ' + r.systemBytes + ' B  ' + (r.systemTokens ?? '~' + r.systemTokensEst) + ' tok');
		console.log('tool list      ' + r.toolsBytes + ' B  ' + (r.toolsTokens ?? '~' + r.toolsTokensEst) + ' tok  (descriptions ' + r.toolDescriptionBytes + ' B, schemas ' + r.toolSchemaBytes + ' B)');
		if (r.bothTokens) console.log('system + tools ' + (r.systemBytes + r.toolsBytes) + ' B  ' + r.bothTokens + ' tok (' + r.model + ')');
		console.log('empty scene    ' + r.emptySceneBytes + ' B');
		console.log('heaviest tools: ' + r.top.map((t) => t.name + ' ' + t.bytes).join(', '));
		console.log('system blocks: ' + r.systemBlocks.map((b) => JSON.stringify(b.head) + ' ' + b.bytes).join(', '));
	}
})().catch((e) => {
	console.error(String(e?.message || e));
	process.exit(1);
});
