// The agent-package side of an e2e suite, in ONE place (20-test-tidy, TEST-12): a real MCP stdio client that spawns
// `tools/agent/src/cli.js mcp <link>` the way a connected AI does, plus the three one-liners every such suite carried
// (call a tool, read its JSON answer, bound a promise). 60 suites held their own copy of these; a tool or option
// rename now edits this file.
//
//   const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
//   const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
//   const scene = json(await call(B.client, 'list_scene', { brief: true }));
//
// A suite that needs another deadline or another answer shape keeps its own `call` / `json` (it is then not a copy).
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');

/** the agent package in this tree */
const agentDir = path.resolve(__dirname, '../../../tools/agent');

/** import a file of the MCP SDK the agent package installed @param {string} f */
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);

/**
 * Start the agent CLI as an MCP stdio server and connect a client to it.
 * @param {string[]} args the CLI arguments after `mcp` (the session link first)
 * @param {() => void} [onChanged] called on every tools/list_changed notification
 * @param {{ownList?: boolean}} [opts] 2.0 AGEN-01: the CLI's default list is the compact (family) view. The suites here
 *   test the tools one by one, so the bridge is started with `--tools full` unless the arguments name a view or
 *   ownList is set (the suites about the default list itself: agent-tools-compact, agent-result-hints-list)
 */
async function startBridge(args, onChanged, opts = {}) {
	if (!opts.ownList && !args.includes('--tools')) args = [...args, '--tools', 'full'];
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}

/** call one tool with the suites' usual 150 s deadline @param {any} client @param {string} name @param {any} [args] */
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });

/** a tool answer's text part, parsed @param {any} r */
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);

/**
 * Wait until the agent is in the session and has its scene. The tools are listed a moment before the host lets the
 * agent page in, and a scene tool called in between answers "not in the session yet": wait here before the first one.
 * Throws when the agent is not in after `ms`, so a suite stops at the cause and not at its first edit.
 * @param {any} client @param {number} [ms] @returns {Promise<any>} the status answer
 */
async function waitJoined(client, ms = 90000) {
	const until = Date.now() + ms;
	for (;;) {
		const answer = await call(client, 'status');
		let st = null;
		try {
			st = json(answer);
		} catch {}
		if (st?.joined === true && !st.loading) return st;
		if (Date.now() > until) throw new Error('the agent is not in the session after ' + Math.round(ms / 1000) + ' s: ' + JSON.stringify(st ?? answer).slice(0, 260));
		await new Promise((r) => setTimeout(r, 250));
	}
}

/** `p`, or undefined after `ms` (the timer does not hold the process open) @param {Promise<any>} p @param {number} ms */
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

/**
 * How a host tool's listed schema stands to the host's own (2.0: a long tool is LISTED short, its full text is
 * what_can_you_do's). '' when both hold: the full answer is the host registry's schema, verbatim; and the listed one
 * only says less of it: the same field names at every depth, the same enums and required lists, texts cut or left out,
 * nothing of its own. Else the first difference.
 * @param {any} client @param {any} listed the tool as tools/list carries it @param {any} host the registry's parameters
 */
async function schemaFault(client, listed, host) {
	if (!listed) return 'the tool is not listed';
	// the tools are listed before the agent page is let in; until then a call answers "not in the session yet"
	let answer = json(await call(client, 'what_can_you_do', { tool: listed.name }));
	for (let i = 0; i < 90 && answer.error && /not in the session yet/.test(answer.error); i++) {
		await new Promise((r) => setTimeout(r, 1000));
		answer = json(await call(client, 'what_can_you_do', { tool: listed.name }));
	}
	if (answer.error) return 'what_can_you_do answers an error: ' + answer.error;
	const full = answer.fields;
	const [a, b] = [JSON.stringify(full) ?? 'nothing', JSON.stringify(host)];
	if (a !== b) {
		const at = [...b].findIndex((c, i) => c !== a[i]);
		return `what_can_you_do does not answer the host schema verbatim: at ${at} of ${b.length} it says "${a.slice(Math.max(0, at - 40), at + 80)}", the host "${b.slice(Math.max(0, at - 40), at + 80)}"`;
	}
	/** @returns {string} @param {any} a the listed part @param {any} b the host's @param {string} at */
	const less = (a, b, at) => {
		if (!b || typeof b !== 'object' || Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b) ? '' : at + ' differs';
		const own = Object.keys(a ?? {}).find((k) => !(k in b));
		if (own) return `${at}.${own} is not the host's`;
		for (const [k, v] of Object.entries(b)) {
			const mine = a?.[k];
			if (k === 'properties') {
				const names = Object.keys(v);
				if (JSON.stringify(Object.keys(mine ?? {})) !== JSON.stringify(names)) return `${at}: other fields than the host's`;
				for (const n of names) {
					const f = less(mine[n], v[n], `${at}.${n}`);
					if (f) return f;
				}
			} else if (typeof v === 'string' && k === 'description') {
				if (mine !== undefined && mine !== v && !(mine.endsWith('…') && v.startsWith(mine.slice(0, -1).trimEnd()))) return `${at}: another text than the host's`;
			} else if (mine !== undefined || k === 'enum' || k === 'required') {
				const f = Array.isArray(v) || !v || typeof v !== 'object' ? (JSON.stringify(mine) === JSON.stringify(v) ? '' : `${at}.${k} differs`) : less(mine, v, `${at}.${k}`);
				if (f) return f;
			}
		}
		return '';
	};
	return less(listed.inputSchema, host, listed.name);
}

module.exports = { agentDir, sdk, startBridge, call, json, waitJoined, bounded, schemaFault };
