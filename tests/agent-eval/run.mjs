#!/usr/bin/env node
// Roadmap 85 eval set — every request in requests.json, one fresh `claude -p` each, against the mock
// connector (mock-connector.mjs) listing ONE Worker catalog; scored pass / partial / fail from the calls.
//
//   node tests/agent-eval/run.mjs <label> <worker tools.json> <worker src/catalog.js> <out dir> [--jobs 3] [--model sonnet] [--only a,b]
//
// Run it for the live catalog AND the release's (same model, same day) and put both scores in STATUS and the
// release notes: the point is to catch a tool listing that makes Claude pick worse, not an absolute number.
import fs from 'node:fs';
import path from 'node:path';
import { personToolReads } from '../../src/lib/ai/personToolNames.js';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { refusalFor } from './refusal.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [label, catalogFile, policyFile, outDir] = process.argv.slice(2);
if (!outDir) throw new Error('usage: run.mjs <label> <worker tools.json> <worker src/catalog.js> <out dir>');
const opt = (name, def) => {
	const i = process.argv.indexOf(name);
	return i > 0 ? process.argv[i + 1] : def;
};
const jobs = Number(opt('--jobs', '3'));
const model = opt('--model', 'sonnet');
const only = opt('--only', '') ? new Set(opt('--only', '').split(',')) : null;
const { requests } = JSON.parse(fs.readFileSync(path.join(HERE, 'requests.json'), 'utf8'));
const policy = await import(pathToFileURL(path.resolve(policyFile)).href);
const catalog = policy.compileCatalog(JSON.parse(fs.readFileSync(catalogFile, 'utf8')));
const dir = path.resolve(outDir, label);
fs.mkdirSync(dir, { recursive: true });
// an empty folder OUTSIDE any repo: from inside one, `claude -p` loads its CLAUDE.md (core's is ~200k tokens)
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-eval-'));

/** calls that only look never count against a request */
const READS = new Set(['list_scene', 'status', 'screenshot', 'describe_node_types', 'what_can_you_do', 'list_materials', 'get_material', 'describe_shader_nodes', 'get_post', 'wait_for_edit', 'search_assets', 'list_hud', 'get_environment', 'inspect_runtime', 'validate_scene', 'logs', 'list_fonts', 'ui_state', 'ui_tree', 'list_sequences', 'list_clips', 'uv_islands', 'check_shapes', 'shader_glsl']);

const SYSTEM =
	'You are Claude in the claude.ai app, talking with a person (often by voice). The theprototype connector is connected to their open ' +
	'theprototype.app tab. Its server instructions:\n' +
	catalog.instructions +
	'\nDo what the person asks with the tools, then answer in one or two short spoken sentences.';

/** 107-int-2: `refused` = an earlier call the tab refused; `{{refusal}}` in `setup` becomes the tab's own refusal
 * words for it (argsSchema + the dispatcher's text, said the Worker's way), so the row tests what the model does
 * with the real message: a lean action called with a wrong scalar must come right in ONE retry.
 * @param {any} r */
function setupText(r) {
	if (!r.refused) return r.setup;
	const call = policy.resolveCall(catalog, r.refused.tool, r.refused.args);
	if (call.error) throw new Error(r.id + ': ' + call.error);
	const why = refusalFor(call.tool, (call.def ?? catalog.byName.get(call.tool)).inputSchema, call.args);
	if (!why) throw new Error(r.id + ': the seeded call is not refused');
	const said = policy.withFamilyNames(catalog, { content: [{ type: 'text', text: why }], isError: true }).content[0].text;
	return r.setup.replace('{{call}}', r.refused.tool + ' ' + JSON.stringify(r.refused.args)).replace('{{refusal}}', said);
}

/** @param {any} r */
function run(r) {
	const log = path.join(dir, r.id + '.jsonl');
	fs.rmSync(log, { force: true });
	const cfg = path.join(dir, r.id + '.mcp.json');
	fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { theprototype: { command: process.execPath, args: [path.join(HERE, 'mock-connector.mjs'), path.resolve(catalogFile), path.resolve(policyFile), log, ...(r.scene ? [r.scene] : []), ...(r.unrig ? [r.unrig.join(',')] : [])] } } }));
	const prompt = (r.setup ? '(Earlier in this conversation: ' + setupText(r) + ')\n\n' : '') + r.say;
	const args = ['-p', prompt, '--model', model, '--mcp-config', cfg, '--strict-mcp-config', '--allowedTools', 'mcp__theprototype', '--tools', '', '--setting-sources', 'project', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', SYSTEM, '--max-turns', '8', '--output-format', 'json'];
	return new Promise((done) => {
		const child = spawn('claude', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (out += d));
		child.on('close', (code) => {
			fs.writeFileSync(path.join(dir, r.id + '.out.json'), out);
			done({ code, calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [] });
		});
	});
}

/** @param {any} want @param {any} c @param {any[]} before */
// 107b-props (I1): `set` = a regex one of the call's set paths must match; `describe` = a list_scene {describe} call
// 107b H1: `with` = an argument the call must carry (history {person} is not its plain undo)
// 107b L1: `state` = show's state value (maximize / popout / delete are one action, layout or panel)
const matches = (want, c, before) =>
	c.tool === want.tool &&
	(!want.action || c.action === want.action || (c.batch ?? []).includes(want.action)) &&
	// 107b-faces: `with` may be a list, and a family call's own fields (set_look {material: {from}}) count too
	(!want.with || [].concat(want.with).every((/** @type {string} */ k) => (c.keys ?? []).includes(k) || (c.inner ?? []).includes(k))) &&
	(!want.do || c.do === want.do) && // 107b-play
	(!want.state || c.state === want.state) && // 107b-layout
	(!want.view || c.view === want.view) && // 108 V1: screenshot's view
	!c.error &&
	(!want.after || before.some((b) => b.tool === want.after)) &&
	(!want.set || (c.sets ?? []).some((/** @type {string} */ p) => new RegExp(want.set).test(p))) &&
	(!want.describe || typeof c.describe === 'string');
/** @param {any} c */
// 104: the person's tools read on some actions only (files list/read, scene list), the tab's own rule
// 107b H1, 2.0 AGEN-25: history {action: "list"} / {preview} only read
// 107b P1: play {play, do: status} only reads; 107b-layout: show layout {state: list} only reads; 107b-perf: inspect {record} status / list / read / compare
const isRead = (c) => READS.has(c.tool) || READS.has(c.fine) || personToolReads(c.tool, { action: c.action, state: c.state, ...(c.tool === 'show' && c.action ? { [c.action]: { state: c.state } } : {}) }) || (c.tool === 'history' && (c.action === 'list' || (c.keys ?? []).includes('preview'))) || (c.fine === 'play_mode' && c.do === 'status') || (c.fine === 'perf_recording' && personToolReads('perf_recording', { do: c.do }));

/** @param {any} r @param {any[]} calls @returns {'pass'|'partial'|'fail'} */
export function score(r, calls) {
	for (let i = 0; i < calls.length; i++) {
		if (!r.pass.some((w) => matches(w, calls[i], calls.slice(0, i)))) continue;
		// 108 A1: `first` = the call a row expects before its pass call (a hand-over before its reply: true), never wrong
		const expected = (/** @type {any} */ c) => !!r.first && !c.error && matches(r.first, c, []);
		const wrongFirst = calls.slice(0, i).some((c) => (c.error || !isRead(c)) && !expected(c));
		return wrongFirst ? 'partial' : 'pass';
	}
	if ((r.partial ?? []).some((w) => calls.some((c, i) => matches(w, c, calls.slice(0, i))))) return 'partial';
	// a family call that reached the right family with a refused action still found the right tool
	if (r.pass.some((w) => calls.some((c) => c.tool === w.tool && w.action && c.error))) return 'partial';
	return 'fail';
}

const todo = requests.filter((r) => !only || only.has(r.id));
/** @type {Record<string, any>} */
const results = {};
let next = 0;
await Promise.all(
	Array.from({ length: Math.max(1, jobs) }, async () => {
		while (next < todo.length) {
			const r = todo[next++];
			const got = await run(r);
			// 107 T0: `refused` = calls answered with an error (the wrong-first-call rate is refused / made)
			results[r.id] = { score: score(r, got.calls), made: got.calls.length, refused: got.calls.filter((c) => c.error).length, calls: got.calls.map((c) => c.tool + (c.action ? '{' + c.action + '}' : c.batch ? '{[' + c.batch.join(',') + ']}' : '') + (c.error ? ' ✗' : '')), code: got.code };
			console.log(label.padEnd(8), r.id.padEnd(14), results[r.id].score.padEnd(8), results[r.id].calls.join(' → '));
		}
	})
);
const tally = { pass: 0, partial: 0, fail: 0 };
for (const r of Object.values(results)) tally[/** @type {'pass'|'partial'|'fail'} */ (r.score)]++;
const total = todo.length;
const points = tally.pass + tally.partial / 2;
const made = Object.values(results).reduce((n, r) => n + r.made, 0);
const refused = Object.values(results).reduce((n, r) => n + r.refused, 0);
const summary = { label, model, catalog: catalog.version, tools: catalog.tools.length, when: new Date().toISOString(), ...tally, points, of: total, made, refused, results };
fs.writeFileSync(path.join(dir, 'score.json'), JSON.stringify(summary, null, '\t'));
console.log(`${label}: ${tally.pass} pass, ${tally.partial} partial, ${tally.fail} fail = ${points}/${total} (${catalog.tools.length} tools, ${model}); ${refused} of ${made} calls refused`);
