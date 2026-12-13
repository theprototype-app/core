// The browser engine (roadmap 55 A3, the default): a headless Chromium opens the session link
// and drives the app's own agent API, `window.tpAgent` (55 A2). The agent IS the app, so it
// reads the whole scene, builds flows / behaviours / physics, and always speaks the live app's
// version — the wire engine's hardcoded catalogs are gone. Signaling, TURN and the app's
// replication rules all come with the page (test flight 2 T3/T4).
//
// The contract this codes against (55-page's tpAgent, semver'd by `version`):
//   tools() → [{name, description, parameters}] (or OpenAI {type:'function', function:{…}})
//   exec(name, args) → JSON result (one undo step, replicated)
//   status() → {peerId, role, peers, appVersion, …}   systemPrompt() → string
//   snapshot()   waitForEdit(ms)   screenshot(opts) → PNG (data URL / base64 / Blob)
//   leave()? (optional: a graceful goodbye before the page closes)
// Every call is feature-detected, so a newer or older page degrades to a clear message.
//
// `compat` runs against an app WITHOUT tpAgent (1.40-1.47): it turns the debug hook on and
// builds the same object over `__stores.aiTools` — the test-flight recipe — so the bridge can
// be tested before 55-page lands and still reaches an older self-hosted build.
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withDeadline, EXEC_DEADLINE_MS, READ_DEADLINE_MS } from './callDeadline.js';
import { parseLink, pageUrl, redactLink, redactText, isLocalOrigin, isLoopbackHost, isProductionHost, checkOrigin } from './link.js';

const BOOT_TIMEOUT = 90000;

/** Runs IN THE PAGE (addInitScript): `window.tpAgent` over the debug hook, for apps < 1.48. */
function compatShim() {
	const w = /** @type {any} */ (window);
	const read = (/** @type {any} */ s) => {
		let v;
		s.subscribe((/** @type {any} */ x) => (v = x))();
		return v;
	};
	let appVersion = null;
	fetch('/version.json', { cache: 'no-store' })
		.then((r) => r.json())
		.then((j) => (appVersion = j.version || null))
		.catch(() => {});
	const install = () => {
		const S = w.__stores;
		if (w.tpAgent) return true;
		if (!S || !S.aiTools || !S.peers || typeof S.aiTools.executeAiTool !== 'function') return false;
		const T = S.aiTools;
		const sig = () => {
			try {
				return JSON.stringify(T.summarizeScene());
			} catch {
				return '';
			}
		};
		w.tpAgent = {
			version: '0.0.0-compat',
			compat: true,
			tools: () => T.getAiTools(),
			systemPrompt: () => T.buildSystemPrompt(),
			exec: (/** @type {string} */ n, /** @type {any} */ a) => T.executeAiTool(n, a),
			snapshot: () => T.summarizeScene(),
			status: () => {
				const p = read(S.peers);
				return {
					peerId: p?.peer?.id ?? null,
					peers: p?.openedPeers ? [...p.openedPeers] : [],
					role: null,
					appVersion,
					compat: true
				};
			},
			waitForEdit: (ms = 30000) =>
				new Promise((res) => {
					const a = sig();
					const t0 = Date.now();
					const tick = () => {
						if (sig() !== a) return res({ changed: true });
						if (Date.now() - t0 >= ms) return res({ changed: false, timedOut: true });
						setTimeout(tick, 400);
					};
					setTimeout(tick, 400);
				})
		};
		return true;
	};
	const iv = setInterval(() => {
		if (install()) clearInterval(iv);
	}, 250);
}

/** Runs IN THE PAGE: prefs a fresh agent profile needs before the app boots. */
export function agentStorage(/** @type {{name: string, compat: boolean, shareImports?: boolean}} */ o) {
	const set = (/** @type {string} */ k, /** @type {string} */ v) => {
		try {
			localStorage.setItem(k, v);
		} catch {}
	};
	// A profile THIS PACKAGE made (empty storage at its first load, marked from then on) holds only what the
	// agent brings. Its files setting is "ask" (nobody presses in a headless page, so nothing it imports leaves
	// this device) unless the person running the bridge chose `--share-imports`. A profile with anything in it
	// that we did not mark is somebody's browser: its setting is left as it is (start() says so in the log).
	try {
		if (localStorage.length === 0) localStorage.setItem('tpAgent:profile', '1');
		if (localStorage.getItem('tpAgent:profile') === '1' && localStorage.getItem('shared:shareNewFiles') === null) localStorage.setItem('shared:shareNewFiles', o.shareImports === true ? 'always' : 'ask');
	} catch {}
	set('agentApi', '1'); // 55 A2: the in-page agent API (the `&agent` hash says the same)
	set('hasSeenDisclaimer', 'true');
	set('hasSeenWelcome', 'true');
	if (o.name) {
		set('username', o.name);
		set('usernameCustom', '1');
	}
	if (o.compat) set('debugStores', 'true');
}

/** Runs IN THE PAGE: whether this profile is one the package made, and its files setting. */
function agentFilesSetting() {
	try {
		return { ours: localStorage.getItem('tpAgent:profile') === '1', setting: localStorage.getItem('shared:shareNewFiles') };
	} catch {
		return null;
	}
}

/**
 * What to tell the operator about the agent page's files setting: nothing when files the agent brings are
 * shared, a plain sentence when they are not (a browser profile the package did not make keeps its own
 * setting; the package never changes it there).
 * @param {{ours?: boolean, setting?: string | null} | null} f @returns {string}
 */
export function filesSettingNote(f) {
	if (!f || f.setting === 'always') return '';
	if (!f.ours) return 'this browser profile was not made by the agent package, so its files setting is left as it is: files the agent imports stay on this device unless that setting shares them';
	return 'files the agent imports stay on this device: this profile\'s files setting is "' + (f.setting ?? 'ask') + '" (start the bridge with --share-imports to share them with the session)';
}

/** The `window.tpAgent` contract major this bridge speaks (plans review #34: a breaking change to the
 * contract bumps its major; the package version follows the app release it shipped with). */
export const CONTRACT_MAJOR = 1;

/** A line for the user when the page's contract major is not ours, else ''. An older bridge keeps
 * working against a newer MINOR (it feature-detects methods); a different MAJOR may not.
 * @param {string | null | undefined} version the page's `tpAgent.version` */
export function contractNote(version) {
	const major = Number(String(version ?? '').split('.')[0]);
	if (!Number.isFinite(major) || major === CONTRACT_MAJOR || !String(version ?? '').trim()) return '';
	return major > CONTRACT_MAJOR
		? `this app speaks agent contract ${version}; this bridge speaks ${CONTRACT_MAJOR}.x — update it: npx -y @theprototype/agent@latest`
		: `this app speaks agent contract ${version}, older than this bridge's ${CONTRACT_MAJOR}.x — some tools may fail; the matching bridge ships with that app release`;
}

/** Is a peer list / status saying we are in the host's session? @param {any} st @param {string} hostId */
export function joinedOf(st, hostId) {
	if (!st || typeof st !== 'object') return false;
	if (typeof st.joined === 'boolean') return st.joined;
	const peers = st.peers ?? st.connectedPeers ?? [];
	if (Array.isArray(peers)) {
		const want = String(hostId || '').toLowerCase();
		if (peers.some((p) => String(p && typeof p === 'object' ? p.id ?? p.peerId : p).toLowerCase() === want)) return true;
		// a host that left still leaves a mesh: any open peer is a session
		if (typeof st.connected === 'boolean') return st.connected;
		return false;
	}
	return typeof st.connected === 'boolean' ? st.connected : false;
}

/**
 * Find a Chromium: TP_AGENT_BROWSER, then Playwright's own build, then an installed Chrome /
 * Edge / Chromium, then (unless told not to) download Playwright's headless shell.
 * Nothing here may print to stdout — in MCP mode stdout IS the protocol.
 * @param {{headless?: boolean, install?: boolean, log?: (m: string) => void}} opts
 */
export async function launchChromium(opts = {}) {
	const log = opts.log || (() => {});
	const { chromium } = await import('playwright-core');
	const args = ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
	// the page is a web page from the network: Chromium's own sandbox stays on (Playwright turns it off by default)
	const base = { headless: opts.headless !== false, args, chromiumSandbox: true };
	/** @type {any[]} */
	const tries = [];
	if (process.env.TP_AGENT_BROWSER) tries.push({ executablePath: process.env.TP_AGENT_BROWSER });
	tries.push({}, { channel: 'chrome' }, { channel: 'msedge' }, { channel: 'chromium' });
	let last = null;
	for (const t of tries) {
		try {
			return await chromium.launch({ ...base, ...t });
		} catch (e) {
			last = e;
			if (!sandboxRefused(e)) continue;
			// the OS forbids the sandbox (some containers, CI): run without it, and say so once
			try {
				const b = await chromium.launch({ ...base, ...t, chromiumSandbox: false });
				console.error(NO_SANDBOX_LINE);
				return b;
			} catch (e2) {
				last = e2;
			}
		}
	}
	if (opts.install === false) {
		throw new Error('no Chromium found (' + firstLine(last) + '). Install one with: ' + installCommand(base.headless));
	}
	log(base.headless ? 'no Chromium found — downloading Playwright\'s headless shell (one time, ~100 MB)…' : 'no Chromium found — downloading Playwright\'s Chromium for --headed (one time, ~170 MB)…');
	await installBrowser(log, base.headless);
	try {
		return await chromium.launch(base);
	} catch (e) {
		if (!sandboxRefused(e)) throw e;
		console.error(NO_SANDBOX_LINE);
		return chromium.launch({ ...base, chromiumSandbox: false });
	}
}

const NO_SANDBOX_LINE = '[agent] this system does not allow Chromium\'s sandbox; the agent browser runs without it';

/** a launch that failed because the OS refuses Chromium's sandbox @param {any} e */
export function sandboxRefused(e) {
	return /no usable sandbox|setuid sandbox|namespace sandbox|sandbox_host_linux|--no-sandbox/i.test(String((e && e.message) || e || ''));
}

/**
 * Whether the link's server is this machine, so its local certificate is accepted: a loopback host, or one
 * of theprototype.app's own names on an explicit port that this machine's hosts file points at itself (a
 * dev server). Any other server keeps the certificate check.
 * @param {string} origin @param {(h: string) => Promise<{address: string}[]>} [resolve]
 */
export async function localServer(origin, resolve = (h) => lookup(h, { all: true })) {
	let u;
	try {
		u = new URL(origin);
	} catch {
		return false;
	}
	if (isLoopbackHost(u.hostname)) return true;
	if (!u.port || !isProductionHost(u.hostname)) return false;
	try {
		const addrs = await resolve(u.hostname);
		return addrs.length > 0 && addrs.every((a) => /^127\./.test(a.address) || a.address === '::1');
	} catch {
		return false;
	}
}

/**
 * Where playwright-core's CLI lives. Found through the package root, NOT by resolving the subpath playwright-core/cli.js:
 * playwright-core's exports map does not list ./cli.js (1.64), so that subpath throws
 * ERR_PACKAGE_PATH_NOT_EXPORTED and the bridge died at launch on a machine without Chromium.
 * ./package.json is exported; its "bin" names the CLI.
 * @param {{resolve: (id: string) => string}} [req] injectable for tests
 */
export function playwrightCli(req = createRequire(import.meta.url)) {
	const pkgPath = req.resolve('playwright-core/package.json');
	const root = dirname(pkgPath);
	/** @type {any} */
	let pkg = {};
	try {
		pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
	} catch {
		// unreadable package.json: fall back to the conventional cli.js
	}
	const bin = typeof pkg.bin === 'string' ? pkg.bin : (pkg.bin && pkg.bin['playwright-core']) || 'cli.js';
	const cli = join(root, bin);
	if (!existsSync(cli)) {
		throw new Error('playwright-core ' + (pkg.version || '?') + ' has no CLI at ' + cli + ', so no browser can be downloaded: install one with: ' + installCommand(true, pkg.version));
	}
	return cli;
}

/** @param {any} [req] */
function playwrightVersion(req = createRequire(import.meta.url)) {
	try {
		return String(JSON.parse(readFileSync(req.resolve('playwright-core/package.json'), 'utf8')).version || '');
	} catch {
		return '';
	}
}

/**
 * The command a person runs by hand. Pinned to the installed playwright-core: an unpinned npx fetches the
 * latest, whose browser build this bridge's playwright-core may not launch.
 * @param {boolean} headless the headless shell is enough; --headed needs the full Chromium
 * @param {string} [version]
 */
export function installCommand(headless, version = playwrightVersion()) {
	return 'npx -y playwright-core' + (version ? '@' + version : '') + ' install ' + (headless ? '--only-shell ' : '') + 'chromium';
}

/** @param {(m: string) => void} log @param {boolean} headless */
function installBrowser(log, headless) {
	const cli = playwrightCli();
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [cli, 'install', ...(headless ? ['--only-shell'] : []), 'chromium'], { stdio: ['ignore', 2, 2] });
		child.on('error', reject);
		child.on('exit', (code) => {
			if (code === 0) {
				log('browser installed');
				resolve(undefined);
			} else reject(new Error('browser install failed (exit ' + code + '): run ' + installCommand(headless)));
		});
	});
}

/** @param {any} e */
function firstLine(e) {
	return redactText(String((e && e.message) || e || 'unknown').split('\n')[0]);
}

export class BrowserEngine extends EventEmitter {
	/**
	 * @param {Object} opts
	 * @param {string} opts.link a session link or a bare peer id
	 * @param {string} [opts.name] display name in the session
	 * @param {boolean} [opts.compat] drive `__stores.aiTools` (apps without tpAgent)
	 * @param {boolean} [opts.headless] default true
	 * @param {boolean} [opts.insecure] accept any TLS certificate (auto for local dev origins)
	 * @param {boolean} [opts.install] download a browser when none is found (default true)
	 * @param {number} [opts.bootTimeout] ms to wait for the agent API
	 * @param {boolean} [opts.verbose]
	 * @param {string[]} [opts.allowOrigins] servers beyond theprototype.app and this machine the bridge may open
	 * @param {boolean} [opts.shareImports] the agent profile shares what the agent imports (default: asks = stays here)
	 * @param {(o: any) => Promise<any>} [opts.launch] injectable for tests
	 */
	constructor(opts) {
		super();
		this.kind = 'browser';
		this.link = parseLink(opts.link);
		checkOrigin(this.link, opts.allowOrigins);
		this.shareImports = opts.shareImports === true;
		this.name = opts.name || 'Claude';
		this.compat = !!opts.compat;
		this.headless = opts.headless !== false;
		/** @type {boolean | undefined} undefined = decided at start (localServer) */
		this.insecure = opts.insecure ?? (isLocalOrigin(this.link.origin) ? true : undefined);
		this.install = opts.install !== false;
		this.bootTimeout = opts.bootTimeout || BOOT_TIMEOUT;
		/** how long a tool call waits for the page (above the page's own 155 s); injectable for tests */
		this.execDeadlineMs = opts.execDeadlineMs ?? EXEC_DEADLINE_MS;
		this.toolsLoadMs = opts.toolsLoadMs; // flow-text-newlines: the wait for tools a module adds late (default 10 s)
		this.verbose = !!opts.verbose;
		this._launch = opts.launch || ((o) => launchChromium(o));
		/** @type {'idle'|'launching'|'loading'|'ready'|'failed'|'closed'} */
		this.state = 'idle';
		this.error = null;
		this.apiVersion = null;
		/** set when the page's contract major is not ours (contractNote) */
		this.contractNote = '';
		/** @type {any} */
		this.browser = null;
		/** @type {any} */
		this.page = null;
	}

	/** @param {string} m */
	log(m) {
		if (this.verbose) console.error('[browser] ' + redactText(m));
	}

	get hostId() {
		return this.link.peerId;
	}

	/** Launch, open the link, wait for `tpAgent`. Resolves when the API answers (not when joined). */
	async start() {
		if (this.state === 'ready') return;
		try {
			this.state = 'launching';
			if (this.insecure === undefined) this.insecure = await localServer(this.link.origin);
			this.browser = await this._launch({ headless: this.headless, install: this.install, log: (m) => console.error('[agent] ' + m) });
			const ctx = await this.browser.newContext({ ignoreHTTPSErrors: this.insecure, viewport: { width: 1280, height: 720 } });
			await ctx.addInitScript(agentStorage, { name: this.name, compat: this.compat, shareImports: this.shareImports });
			if (this.compat) await ctx.addInitScript(compatShim);
			// a diagnostic / test seam: one more init script in the agent page (the e2e gives it roles this way)
			if (process.env.TP_AGENT_INIT_SCRIPT) await ctx.addInitScript({ path: process.env.TP_AGENT_INIT_SCRIPT });
			this.page = await ctx.newPage();
			this.page.on('pageerror', (/** @type {any} */ e) => this.log('page error: ' + firstLine(e)));
			if (this.verbose) this.page.on('console', (/** @type {any} */ m) => this.log('console.' + m.type() + ': ' + m.text().slice(0, 300)));
			this.page.on('close', () => {
				if (this.state !== 'closed') {
					this.state = 'failed';
					this.error = 'the agent page closed';
					this.emit('closed');
				}
			});
			this.state = 'loading';
			const url = pageUrl(this.link, { compat: this.compat });
			this.log('opening ' + redactLink(url));
			await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
			try {
				await this.page.waitForFunction(() => {
					const a = /** @type {any} */ (window).tpAgent;
					return !!(a && typeof a.exec === 'function' && typeof a.tools === 'function');
				}, null, { timeout: this.bootTimeout });
			} catch {
				throw new Error(
					this.compat
						? 'the app never exposed its AI tools (is this a theprototype.app session link?)'
						: 'this app build has no agent API (window.tpAgent needs theprototype 1.48+); for an older build retry with --compat'
				);
			}
			this.apiVersion = await this.page.evaluate(() => String(/** @type {any} */ (window).tpAgent.version ?? ''));
			this.contractNote = contractNote(this.apiVersion);
			if (this.contractNote) this.log(this.contractNote);
			const files = await this.page.evaluate(agentFilesSetting).catch(() => null);
			const filesNote = filesSettingNote(files);
			if (filesNote) console.error('[agent] ' + filesNote);
			await this._waitToolsLoaded();
			this.state = 'ready';
			this.log('agent API ' + this.apiVersion + ' ready');
			this.emit('ready');
		} catch (e) {
			this.state = 'failed';
			this.error = firstLine(e);
			await this._closeBrowser();
			throw new Error(this.error); // the first line, token redacted: a navigation error names the URL
		}
	}

	/**
	 * flow-text-newlines: the page adds some tools once a module loads (create_behaviour / edit_behaviour); a client
	 * that reads tools/list once (claude.ai, a lab runner) would never see them. Wait while the page's status names a
	 * missing tool whose reason starts with "loading", at most `toolsLoadMs` (default 10 s); then go on either way.
	 */
	async _waitToolsLoaded() {
		const until = Date.now() + (Number(this.toolsLoadMs) || 10000);
		for (;;) {
			const loading = await this.page
				.evaluate(async () => {
					const s = await /** @type {any} */ (window).tpAgent.status?.();
					return (s?.missingTools ?? []).filter((/** @type {any} */ m) => /^loading\b/.test(String(m?.reason ?? ''))).map((/** @type {any} */ m) => m.name);
				})
				.catch(() => []);
			if (!loading.length) return;
			if (Date.now() >= until) return this.log('still loading after the wait: ' + loading.join(', ') + ' (the tool list grows when they are in)');
			await new Promise((r) => setTimeout(r, 200));
		}
	}

	/** Call `tpAgent[method](...args)` in the page; a missing method resolves `{missing: true}`. */
	async call(/** @type {string} */ method, /** @type {any[]} */ ...args) {
		if (this.state !== 'ready' || !this.page) throw new Error('the agent page is not ready (state ' + this.state + ')');
		return this.page.evaluate(
			async ([m, a]) => {
				const api = /** @type {any} */ (window).tpAgent;
				if (!api || typeof api[m] !== 'function') return { __missing: true };
				const r = await api[m](...a);
				// a structured-clone round trip, so THREE objects / functions never reach the wire
				return r === undefined ? null : JSON.parse(JSON.stringify(r));
			},
			[method, args]
		);
	}

	/** 2.0 AGEN-03: the LISTED form (short text; the full text is what_can_you_do {tool, action}); an older page ignores the argument */
	async tools() {
		const r = await withDeadline('tools', () => this.call('tools', { listing: true }), { ms: READ_DEADLINE_MS });
		return Array.isArray(r) ? r : [];
	}

	async systemPrompt() {
		const r = await withDeadline('systemPrompt', () => this.call('systemPrompt'), { ms: READ_DEADLINE_MS });
		return typeof r === 'string' ? r : '';
	}

	/** @param {string} name @param {any} args */
	exec(name, args) {
		return withDeadline(String(name), () => this.call('exec', name, args ?? {}), { ms: this.execDeadlineMs });
	}

	async status() {
		const r = await withDeadline('status', () => this.call('status'), { ms: READ_DEADLINE_MS });
		return r && !r.__missing ? r : {};
	}

	async joined() {
		if (this.state !== 'ready') return false;
		return joinedOf(await this.status(), this.hostId);
	}

	/**
	 * 56: a chat method of tpAgent 1.1.0 (nextMessage, abortWait, requeue, reply, ask, chatStatus, thread).
	 * @param {string} method @param {...any} args
	 */
	async chat(method, ...args) {
		const r = await this.call(method, ...args);
		if (r && r.__missing) throw new Error('this app build has no agent chat (tpAgent 1.1.0, theprototype 1.46+): people cannot type to you here');
		return r;
	}

	/**
	 * 113 row 2: `theprototype-agent watch inbox | file <path>` — each event of the page's tpAgent.watch, to onEvent.
	 * @param {string} id @param {'inbox' | 'file'} kind @param {string} path @param {(ev: any) => void} onEvent
	 * @returns {Promise<{ok: true} | {error: string}>}
	 */
	async watch(id, kind, path, onEvent) {
		if (this.state !== 'ready' || !this.page) return { error: 'the agent page is not ready yet' };
		const fns = (this._watchFns ??= new Map());
		this._watchBound ??= this.page.exposeFunction('__tpWatchEvent', (/** @type {string} */ wid, /** @type {any} */ ev) => fns.get(wid)?.(ev));
		await this._watchBound;
		fns.set(id, onEvent);
		const r = await this.page.evaluate(
			async ([wid, k, p]) => {
				const w = /** @type {any} */ (window);
				if (!w.tpAgent || typeof w.tpAgent.watch !== 'function') return { __missing: true };
				return w.tpAgent.watch(wid, k, p, (/** @type {any} */ ev) => w.__tpWatchEvent(wid, JSON.parse(JSON.stringify(ev))));
			},
			[id, kind, path]
		);
		if (r?.ok) return { ok: true };
		fns.delete(id);
		return { error: r?.__missing ? 'this app build cannot watch (tpAgent.watch: theprototype 1.93+)' : String(r?.error ?? 'watch failed') };
	}

	/** @param {string} id */
	async unwatch(id) {
		this._watchFns?.delete(id);
		if (this.state === 'ready' && this.page && !this.page.isClosed())
			await this.page.evaluate((wid) => /** @type {any} */ (window).tpAgent?.unwatch?.(wid), id).catch(() => {});
	}

	/** @param {number} ms */
	async waitForEdit(ms) {
		const r = await this.call('waitForEdit', ms);
		if (r && r.__missing) return { error: 'this app build cannot wait for edits (tpAgent.waitForEdit missing)' };
		return r;
	}

	/**
	 * A PNG of the scene: tpAgent.screenshot (A5: a clean frame from a temporary camera), else
	 * the renderer canvas as the page draws it (`fallback: true`, chrome-free but with helpers).
	 * A refused shot answers `{error}` (the reason), with no picture.
	 * @param {any} opts @returns {Promise<{data: string, mimeType: string, fallback?: boolean, note?: string, camera?: any} | {error: string} | {answer: any} | {suggest: any}>}
	 */
	async screenshot(opts = {}) {
		if (this.state !== 'ready' || !this.page) throw new Error('the agent page is not ready (state ' + this.state + ')');
		const viaApi = await this.page
			.evaluate(async (o) => {
				const api = /** @type {any} */ (window).tpAgent;
				if (!api || typeof api.screenshot !== 'function') return null;
				const asked = Date.now();
				let r = await api.screenshot(o);
				if (!r) {
					// mcp-diorama2 (26): a REFUSED shot (view camera with no uuid, a bad view) says why in lastShot —
					// the reason goes back to the agent instead of a live-canvas picture it did not ask for
					const last = typeof api.lastShot === 'function' ? api.lastShot() : null;
					// 110 row 1: a reference image's picture that waits for its holder's answer says so the same way
					if (last && last.answer && typeof last.answer === 'object' && last.at >= asked) return { answer: last.answer };
					// 110-tour: suggest = ranked viewpoints as data, no picture
					if (last && last.suggest && last.at >= asked) return { suggest: last.suggest };
					return last && typeof last.error === 'string' && last.at >= asked ? { refused: last.error } : null;
				}
				if (typeof Blob !== 'undefined' && r instanceof Blob) {
					r = await new Promise((res, rej) => {
						const fr = new FileReader();
						fr.onload = () => res(fr.result);
						fr.onerror = rej;
						fr.readAsDataURL(/** @type {Blob} */ (r));
					});
				}
				const camera = typeof api.lastShot === 'function' ? api.lastShot() : null;
				if (r && typeof r === 'object' && typeof r.data === 'string') return { data: r.data, mimeType: r.mimeType || 'image/png', camera };
				return typeof r === 'string' ? { data: r, mimeType: 'image/png', camera } : null;
			}, opts)
			.catch((/** @type {any} */ e) => ({ error: firstLine(e) }));
		if (viaApi && typeof viaApi.refused === 'string') return { error: viaApi.refused };
		if (viaApi && viaApi.answer) return { answer: viaApi.answer };
		if (viaApi && viaApi.suggest) return { suggest: viaApi.suggest };
		if (opts && opts.suggest !== undefined && opts.suggest !== false) return { error: viaApi?.error ?? 'suggest: this app build cannot rank viewpoints' };
		if (viaApi && typeof viaApi.data === 'string') {
			const m = /^data:([^;,]+)(;base64)?,/.exec(viaApi.data);
			return m ? { data: viaApi.data.slice(m[0].length), mimeType: m[1], camera: viaApi.camera } : viaApi;
		}
		// 2.0: a photo (or a film) is the app's own render or nothing: never a picture of the page instead
		if (opts?.mode === 'photo' || opts?.video !== undefined) return { error: viaApi?.error ?? 'mode photo: this app build cannot take a photo' };
		// 108 V1: the UV view is one object's UV map or nothing: never a picture of the page instead
		if (String(opts?.view ?? '') === 'uv') return { error: viaApi?.error ?? 'view uv: this app build cannot draw the UV view' };
		// 110 row 1: a reference image's picture is handed over by the app's own gate or not at all: never the live canvas instead
		if (opts?.reference !== undefined || opts?.references === true || String(opts?.view ?? '') === 'reference') return { error: viaApi?.error ?? 'reference: this app build cannot show a reference image' };
		const canvas = await this.page.evaluateHandle(() => {
			const all = [...document.querySelectorAll('canvas')].filter((c) => c.width > 0 && c.height > 0 && c.offsetParent !== null);
			all.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
			return all[0] || document.body;
		});
		const buf = await canvas.asElement().screenshot({ type: 'png' });
		return {
			data: Buffer.from(buf).toString('base64'),
			mimeType: 'image/png',
			fallback: true,
			note: viaApi && viaApi.error ? 'tpAgent.screenshot failed (' + viaApi.error + '); this is the live canvas' : 'the live canvas (this app build has no clean screenshot)'
		};
	}

	/** Leave the session cleanly (no ghost peer, no "Connection error" toast), then close. */
	async close() {
		if (this.state === 'closed') return;
		const page = this.page;
		this.state = 'closed';
		if (page && !page.isClosed()) {
			try {
				await Promise.race([
					page.evaluate(async () => {
						const api = /** @type {any} */ (window).tpAgent;
						if (api && typeof api.leave === 'function') await api.leave();
						// the app's own tab-close goodbye (peerHandler `pagehide` → {type:'disconnected'})
						else window.dispatchEvent(new Event('pagehide'));
					}),
					new Promise((r) => setTimeout(r, 2000))
				]);
				await new Promise((r) => setTimeout(r, 400)); // let the goodbye leave the data channels
			} catch {}
		}
		await this._closeBrowser();
		this.emit('closed');
	}

	async _closeBrowser() {
		const b = this.browser;
		this.browser = null;
		this.page = null;
		if (b) await b.close().catch(() => {});
	}

	/** For `status`: what the bridge itself knows. */
	describe() {
		return {
			engine: 'browser',
			link: redactLink(this.link),
			host: this.hostId,
			state: this.state,
			apiVersion: this.apiVersion,
			contractNote: this.contractNote || undefined,
			compat: this.compat || undefined,
			error: this.error || undefined
		};
	}
}
