#!/usr/bin/env node
// Roadmap 107 T0 — what a connector tool list COSTS at the start of a chat, in the model's own tokens: one
// `claude -p` turn that calls nothing, with the list and with an empty one; the difference is the list.
//   node tests/agent-eval/tokens.mjs <worker tools.json> <worker src/catalog.js> [--model sonnet]
// Prints {tools, bytes, tokens}. Bytes = the listed tools as tools/list sends them (name, description, inputSchema, annotations).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [catalogFile, policyFile] = process.argv.slice(2);
if (!policyFile) throw new Error('usage: tokens.mjs <worker tools.json> <worker src/catalog.js> [--model sonnet]');
const at = process.argv.indexOf('--model');
const model = at > 0 ? process.argv[at + 1] : 'sonnet';
const policy = await import(pathToFileURL(path.resolve(policyFile)).href);
const catalog = policy.compileCatalog(JSON.parse(fs.readFileSync(catalogFile, 'utf8')));
const bytes = catalog.tools.reduce((/** @type {number} */ n, /** @type {any} */ t) => n + Buffer.byteLength(JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })), 0);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-eval-tokens-'));
const empty = path.join(dir, 'empty.json');
fs.writeFileSync(empty, JSON.stringify({ tools: [], instructions: '' }));

/** the input tokens of one turn that calls nothing @param {string} file */
function turn(file) {
	const cfg = path.join(dir, path.basename(file) + '.mcp.json');
	fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { theprototype: { command: process.execPath, args: [path.join(HERE, 'mock-connector.mjs'), path.resolve(file), path.resolve(policyFile), path.join(dir, 'calls.jsonl')] } } }));
	const args = ['-p', 'Reply with the single word OK and call no tool.', '--model', model, '--mcp-config', cfg, '--strict-mcp-config', '--allowedTools', 'mcp__theprototype', '--tools', '', '--setting-sources', 'project', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', 'You answer in one word.', '--max-turns', '1', '--output-format', 'json'];
	const run = spawnSync('claude', args, { cwd: dir, encoding: 'utf8' });
	const u = JSON.parse(run.stdout).usage;
	return (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
}

const none = turn(empty);
const withList = turn(catalogFile);
console.log(JSON.stringify({ catalog: catalog.version, tools: catalog.tools.length, bytes, tokens: withList - none, turnWithList: withList, turnEmpty: none, model }));
