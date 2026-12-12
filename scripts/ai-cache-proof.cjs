#!/usr/bin/env node
// 2.0 prompt-cache: the proof run. A short scripted chat (3 prompts, canned tool answers) sent to the Anthropic
// API with the request the app builds (its own tool list, instructions and body builder, loaded through Vite's
// SSR loader), once with the body builder of a base tag (`--base v1.99.0`, read with git show) and once with this
// checkout's. Prints, per request: input / cache read / cache write / output tokens, time to the first event and
// total time; then medians and the cost at the prices given. Costs real money (the base side sends ~115k
// uncached tokens a request). Key in AI_BREAKDOWN_KEY, never printed.
//
//   AI_BREAKDOWN_KEY=... node scripts/ai-cache-proof.cjs --model claude-haiku-5-5 --runs 3 --out <dir> [--base v1.99.0] [--only base|head]
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const val = (n, d = '') => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
const KEY = (process.env.AI_BREAKDOWN_KEY || '').trim();
const MODEL = val('--model', 'claude-haiku-5-5');
const RUNS = Number(val('--runs', '3'));
const BASE = val('--base', 'v1.99.0');
const OUT = val('--out', '');
const ONLY = val('--only', '');
const PROMPTS = ['Build a small wooden table with four legs at the origin.', 'Make the table top red and put a chair next to it.', 'Add a lamp on the table and tell me what the scene holds now.'];
const MAX_CALLS = 4;

/** one streamed request: usage + timings + the finished content blocks */
async function send(body) {
	const t0 = performance.now();
	const res = await fetch('https://api.anthropic.com/v1/messages', {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'anthropic-version': '2026-10-21', 'x-api-key': KEY },
		body: JSON.stringify(body)
	});
	if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 300));
	const usage = {};
	const blocks = [];
	let stop = null;
	let first = null;
	let buf = '';
	const dec = new TextDecoder();
	for await (const chunk of res.body) {
		buf += dec.decode(chunk, { stream: true });
		let nl;
		while ((nl = buf.indexOf('\n')) >= 0) {
			const line = buf.slice(0, nl).trim();
			buf = buf.slice(nl + 1);
			if (!line.startsWith('data:')) continue;
			const e = JSON.parse(line.slice(5));
			if (e.type === 'message_start') Object.assign(usage, e.message.usage);
			else if (e.type === 'content_block_start') {
				if (first === null) first = Math.round(performance.now() - t0);
				blocks[e.index] = { ...e.content_block, ...(e.content_block.type === 'tool_use' ? { json: '' } : {}) };
			} else if (e.type === 'content_block_delta') {
				const b = blocks[e.index];
				const d = e.delta;
				if (d.type === 'text_delta') b.text += d.text;
				else if (d.type === 'thinking_delta') b.thinking += d.thinking;
				else if (d.type === 'signature_delta') b.signature = (b.signature || '') + d.signature;
				else if (d.type === 'input_json_delta') b.json += d.partial_json;
			} else if (e.type === 'message_delta') {
				stop = e.delta.stop_reason;
				Object.assign(usage, e.usage);
			} else if (e.type === 'error') throw new Error('stream error ' + JSON.stringify(e.error).slice(0, 200));
		}
	}
	for (const b of blocks) if (b && b.type === 'tool_use') { b.input = b.json ? JSON.parse(b.json) : {}; delete b.json; }
	return { usage, blocks: blocks.filter(Boolean), stop, firstMs: first, totalMs: Math.round(performance.now() - t0) };
}

const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };

(async () => {
	if (!KEY) throw new Error('AI_BREAKDOWN_KEY is not set');
	execFileSync(process.execPath, [path.join(ROOT, 'node_modules', '@sveltejs', 'kit', 'svelte-kit.js'), 'sync'], { cwd: ROOT, stdio: 'ignore' });
	// the base tag's body builder, beside the head one (its imports are relative)
	const baseFile = path.join(ROOT, 'src/lib/ai/anthropicWire.base.tmp.js');
	fs.writeFileSync(baseFile, execFileSync('git', ['show', BASE + ':src/lib/ai/anthropicWire.js'], { cwd: ROOT }));
	const { createServer } = await import('vite');
	const server = await createServer({ root: ROOT, configFile: path.join(ROOT, 'vite.config.ts'), server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'error' });
	const rows = [];
	try {
		const flow = await server.ssrLoadModule('/src/lib/ai/flowTools.js');
		flow.forcePhysicsTools(true);
		const ext = await server.ssrLoadModule('/src/lib/ai/aiExtensions.js');
		const host = await server.ssrLoadModule('/src/lib/behaviours/aiHost.js');
		ext.registerBehaviourHost(host.makeBehaviourHost(() => ({})));
		const T = await server.ssrLoadModule('/src/lib/ai/tools.js');
		const sides = { base: await server.ssrLoadModule('/src/lib/ai/anthropicWire.base.tmp.js'), head: await server.ssrLoadModule('/src/lib/ai/anthropicWire.js') };
		const tools = T.getAiTools({ person: true });
		const system = T.buildSystemPrompt({});
		const config = { preset: 'anthropic', model: MODEL, thinking: 'default' };
		for (let run = 1; run <= RUNS; run++)
			for (const side of ['base', 'head']) {
				if (ONLY && ONLY !== side) continue;
				const W = sides[side];
				// a line of its own per chat: every chat starts cold (no read of an earlier chat's cache)
				const h = [{ role: 'system', content: system + '\nChat ' + side + '-' + run + '-' + Date.now().toString(36) }];
				let call = 0;
				for (let p = 0; p < PROMPTS.length; p++) {
					h.push({ role: 'user', content: 'Current scene:\n' + JSON.stringify({ objects: p ? ['(see your earlier calls)'] : [] }) + '\n\nRequest: ' + PROMPTS[p] });
					for (let i = 0; i < MAX_CALLS; i++) {
						const r = await send(W.anthropicBody({ config, messages: h, tools, stream: true }));
						const turn = W.turnOf(r.blocks, r.stop);
						const u = r.usage;
						const row = { side, run, prompt: p + 1, call: ++call, in: u.input_tokens || 0, read: u.cache_read_input_tokens || 0, write: u.cache_creation_input_tokens || 0, out: u.output_tokens || 0, firstMs: r.firstMs, totalMs: r.totalMs, tools: turn.toolCalls.length };
						rows.push(row);
						console.log(JSON.stringify(row));
						h.push({ role: 'assistant', content: turn.content, ...(turn.toolCalls.length ? { tool_calls: turn.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments }, ...(c.extra ? { extra_content: c.extra } : {}) })) } : {}) });
						if (!turn.toolCalls.length) break;
						turn.toolCalls.forEach((c, k) => h.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify({ ok: true, uuids: ['obj-' + call + '-' + k] }) }));
					}
				}
			}
	} finally {
		await server.close();
		fs.rmSync(baseFile, { force: true });
	}
	if (OUT) {
		fs.mkdirSync(OUT, { recursive: true });
		fs.writeFileSync(path.join(OUT, 'rows.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
	}
	for (const side of ['base', 'head']) {
		const list = rows.filter((r) => r.side === side);
		if (!list.length) continue;
		const sum = (k) => list.reduce((s, r) => s + r[k], 0);
		const all = sum('in') + sum('read') + sum('write');
		const later = list.filter((r) => r.call > 1);
		const laterAll = later.reduce((s, r) => s + r.in + r.read + r.write, 0);
		console.log('SUMMARY ' + side + ': requests ' + list.length + ', input tokens ' + all + ' (uncached ' + sum('in') + ', cache read ' + sum('read') + ', cache write ' + sum('write') + '), output ' + sum('out'));
		console.log('SUMMARY ' + side + ': cache hit rate, all requests ' + ((100 * sum('read')) / all).toFixed(1) + '%, requests after a chat\'s first ' + ((100 * later.reduce((s, r) => s + r.read, 0)) / (laterAll || 1)).toFixed(1) + '%');
		console.log('SUMMARY ' + side + ': median first event ' + median(list.map((r) => r.firstMs)) + ' ms (first request of a chat ' + median(list.filter((r) => r.call === 1).map((r) => r.firstMs)) + ' ms, later ' + median(later.map((r) => r.firstMs)) + ' ms), median total ' + median(list.map((r) => r.totalMs)) + ' ms');
	}
})().catch((e) => {
	try { fs.rmSync(path.join(ROOT, 'src/lib/ai/anthropicWire.base.tmp.js'), { force: true }); } catch {}
	console.error(String(e?.message || e));
	process.exit(1);
});
