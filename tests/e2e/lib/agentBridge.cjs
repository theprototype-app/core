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

/** `p`, or undefined after `ms` (the timer does not hold the process open) @param {Promise<any>} p @param {number} ms */
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

module.exports = { agentDir, sdk, startBridge, call, json, bounded };
