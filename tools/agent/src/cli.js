#!/usr/bin/env node
// theprototype-agent CLI (roadmap 10 → 55 A3). Joins a theprototype.app session as a peer and
// builds/edits the scene.
//   theprototype-agent mcp   <link>   stdio MCP server (Claude Code, Claude Desktop, …)
//   theprototype-agent repl  <link>   your own OpenAI-compatible LLM drives the scene
//   theprototype-agent smoke <link>   a scripted create/move/colour/delete (no LLM)
//   theprototype-agent watch inbox | file <path>   one JSON line per event of a running bridge (113 row 2)
// <link> = https://theprototype.app/#F0FD3[&invite=…] or the bare id F0FD3.
// The agent drives the real app in headless Chromium. The older --mcp/--repl/--smoke --peer <id> forms still work.
import { parseLink, redactLink, redactText, checkOrigin, readLinkFile } from './link.js';
import { BrowserEngine } from './browserEngine.js';

const BOOLEAN = new Set(['no-watch', 'mcp', 'serve', 'static-tools', 'no-static-tools', 'repl', 'smoke', 'verbose', 'headed', 'insecure', 'no-install', 'help', 'version', 'share-imports', 'once']);
const MODES = ['mcp', 'serve', 'repl', 'smoke'];
/** flags that may be given more than once (their value is then an array) */
const REPEATABLE = new Set(['allow-dir', 'allow-origin']);

/** argv → flags: --flag value | --flag=value | --bool; a known boolean never eats the next word. */
export function parseArgs(/** @type {string[]} */ argv) {
	/** @type {Record<string, any>} */
	const out = { _: [] };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '-h') out.help = true;
		else if (a.startsWith('--')) {
			const eq = a.indexOf('=');
			/** @param {string} key @param {any} v */
			const set = (key, v) => {
				if (REPEATABLE.has(key) && v !== true) out[key] = [...(Array.isArray(out[key]) ? out[key] : []), v];
				else out[key] = v;
			};
			if (eq >= 0) set(a.slice(2, eq), a.slice(eq + 1));
			else {
				const key = a.slice(2);
				const next = argv[i + 1];
				if (!BOOLEAN.has(key) && next !== undefined && !next.startsWith('--')) {
					set(key, next);
					i++;
				} else set(key, true);
			}
		} else out._.push(a);
	}
	return out;
}

/**
 * Which mode, and the link it was given: positional, --link, the old --peer, then (kept out of the process
 * list and the MCP client's config) the TP_AGENT_LINK variable or a --link-file only its owner can read.
 * @param {Record<string, any>} args @param {{env?: Record<string, string | undefined>, readFile?: (p: string) => string, mode?: (p: string) => number}} [io]
 */
export function modeAndLink(args, io = {}) {
	let mode = MODES.find((m) => args[m] === true) || null;
	const pos = [...args._];
	if (!mode && MODES.includes(pos[0])) mode = pos.shift();
	const env = io.env ?? process.env;
	let link = pos[0] || args.link || args.peer || null;
	if (!link && typeof args['link-file'] === 'string') link = readLinkFile(args['link-file'], io);
	if (!link && env.TP_AGENT_LINK) link = String(env.TP_AGENT_LINK).trim() || null;
	return { mode, link: link ? String(link) : null };
}


/** One engine for one link. @param {Record<string, any>} args @param {string} link @param {string} name */
function makeEngine(args, link, name) {
	return new BrowserEngine({
		link,
		name,
		allowOrigins: listOf(args['allow-origin']),
		shareImports: !!args['share-imports'],
		headless: !args.headed,
		insecure: args.insecure ? true : undefined,
		install: !args['no-install'],
		verbose: !!args.verbose
	});
}

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** a repeatable flag → its values @param {any} v @returns {string[]} */
const listOf = (v) => (Array.isArray(v) ? v : v == null || v === true ? [] : [v]).map(String).filter(Boolean);

async function runSmoke(/** @type {Record<string, any>} */ args, /** @type {string} */ link) {
	const engine = await makeEngine(args, link, args.name || 'agent');
	const done = async (/** @type {number} */ code) => {
		await engine.close().catch(() => {});
		process.exit(code);
	};
	process.on('SIGINT', () => done(130));
	console.error('[agent] joining ' + redactLink(link) + '');
	await engine.start();
	console.error('[agent] waiting for the host to let us in (Approve, or an invite link)…');
	const t0 = Date.now();
	while (!(await engine.joined())) {
		if (Date.now() - t0 > (Number(args['approval-timeout']) || 120) * 1000) throw new Error('not let in within the approval timeout');
		await sleep(500);
	}
	console.error('[agent] in the session. Running scripted edits…');
	const created = await engine.exec('create_objects', {
		objects: [{ kind: 'primitive', primitive: 'Box', name: 'Agent smoke box', position: [0, 0.5, 0], color: '#22aaff' }]
	});
	const uuid = created?.created?.[0]?.uuid;
	console.error('  created ' + (uuid || JSON.stringify(created)));
	if (!uuid) return done(1);
	await sleep(800);
	console.error('  moved: ' + JSON.stringify(await engine.exec('update_objects', { updates: [{ uuid, position: [0, 1, 0] }] })).slice(0, 120));
	await sleep(800);
	console.error('  deleted: ' + JSON.stringify(await engine.exec('delete_objects', { uuids: [uuid] })).slice(0, 120));
	await sleep(500);
	console.error('[agent] smoke OK');
	return done(0);
}

function usage() {
	console.error(
		[
			'theprototype-agent — join a theprototype.app session as a peer and build the scene',
			'',
			'  theprototype-agent mcp   <link>   MCP server over stdio (claude mcp add theprototype -- npx -y @theprototype/agent mcp <link>)',
			'  theprototype-agent serve --port <n> [link]   MCP over HTTP on 127.0.0.1 (claude mcp add --transport http theprototype http://127.0.0.1:<n>/mcp)',
			'  theprototype-agent repl  <link>   your own OpenAI-compatible model (--api-url --api-key --model)',
			'  theprototype-agent smoke <link>   scripted create/move/delete, no model',
			'  theprototype-agent watch inbox    one JSON line per message waiting for the running bridge (wait_for_message takes it)',
			'  theprototype-agent watch file <Library path>   one JSON line each time that file changes (files read has the text)',
			'                                  for Claude Code\'s Monitor; --bridge <pid> when more than one bridge runs;',
			'                                  a watch goes on when the bridge starts again (--once: end when it stops)',
			'',
			'  <link>  https://theprototype.app/#F0FD3 (an &invite=… link joins without an Approve) or the bare id.',
			'          Keep an invite link off the command line: TP_AGENT_LINK=<link>, or --link-file <file> (chmod 600)',
			'',
			'  --allow-dir <folder>    a folder (besides the working directory) assets import may read; repeatable',
			'  --allow-origin <origin> open a session on a server other than theprototype.app or this machine; repeatable',
			'  --share-imports         share the files the agent imports with the session (default: they stay on this device)',
						'  --name <display>        your name in the session (MCP: taken from the client, e.g. "Claude")',
			'  --headed                show the browser   --insecure  accept any TLS cert (auto on local dev)',
			'  --no-install            never download a browser (TP_AGENT_BROWSER=<path> picks one)',
			'  --approval-timeout <s>  repl / smoke: how long to wait to be let in (default 120)',
			'  --tools compact|full    compact (default): the short family list the claude.ai connector shows ({action, <action>: {…}}),\n' +
			'                          full text one what_can_you_do call away; full: every host tool on its own with its whole text',
			'  --static-tools          list the full tool catalog before a join (the default with serve; --no-static-tools = off)',
			'  --no-watch              mcp / serve: do not serve theprototype-agent watch',
			'  --max-steps <n>         repl: model calls per turn (default 12; env AGENT_MAX_STEPS); at the cap, type continue',
			'  --vision auto|on|off    repl: offer the model the screenshot tool (auto: when the endpoint says it takes images)',
			'  --machine <name>        the machine name on your panels ("Panel by Claude on <name>"; default: this host name, \'\' = none)',
			'  --tools-dir <dir>       declared local tools: one JSON manifest per tool {id, name, panel?} (or TP_AGENT_TOOLS)',
			'  --verbose               log to stderr'
		].join('\n')
	);
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.version) {
		const { PKG_VERSION } = await import('./mcpServer.js');
		console.error(PKG_VERSION);
		return process.exit(0);
	}
	if (args._[0] === 'catalog') {
		// 2.0 D0: marked blocks, the name scan and catalog.lock for a repo that writes about the tools
		const { runCatalog } = await import('./catalogBlocks.js');
		return process.exit(runCatalog(process.argv.slice(3)));
	}
	if (args._[0] === 'watch') {
		const { runWatch } = await import('./watch.js');
		return process.exit(await runWatch(args._.slice(1).map(String), { bridge: args.bridge, once: !!args.once }));
	}
	const { mode, link } = modeAndLink(args);
	if (!mode || args.help) {
		usage();
		return process.exit(args.help ? 0 : 2);
	}
	if (link) parseLink(link); // a bad link fails here, readably, before anything launches
	if (link) checkOrigin(parseLink(link), listOf(args['allow-origin']));

	if (mode === 'mcp' || mode === 'serve') {
		(await import('./toolProfile.js')).parseProfile(args.tools); // a bad --tools fails here, readably
		const m = await import('./mcpServer.js');
		const wantCatalog = mode === 'serve' ? !args['no-static-tools'] : !!args['static-tools'];
		const staticTools = wantCatalog ? m.catalogHostTools() : undefined;
		const deps = { link, staticTools, tools: (await import('./toolProfile.js')).parseProfile(args.tools), makeEngine: (/** @type {string} */ l, /** @type {any} */ name) => makeEngine(args, l, name) };
		if (mode === 'serve') {
			const { runHttp } = await import('./httpServer.js');
			await runHttp(args, deps);
		} else await m.runMcp(args, deps);
		return;
	}
	if (!link) throw new Error(mode + ' needs a session link: theprototype-agent ' + mode + ' https://theprototype.app/#<id>');
	if (mode === 'smoke') return runSmoke(args, link);
	if (mode === 'repl') {
		const { runRepl } = await import('./repl.js');
		return runRepl(args, link, (/** @type {string} */ l) => makeEngine(args, l, args.name || 'agent'));
	}
}

main().catch((e) => {
	console.error('[agent] ' + redactText(String((e && e.message) || e).split('\n')[0]));
	process.exit(1);
});
