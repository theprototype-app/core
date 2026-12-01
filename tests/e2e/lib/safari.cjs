// REAL SAFARI as a test browser on macOS, through Apple's safaridriver (W3C WebDriver).
//
// Playwright's `webkit` is a WebKit BUILD, not Safari: it has no Safari networking, media, GPU
// process, storage policy or settings. This helper drives the Safari.app the Mac ships, which is
// the one desktop engine the Linux and Windows desks cannot run. The smallest thing that works:
//
//   const safari = require('./lib/safari.cjs');
//   const s = await safari.launch();                  // ONE Safari at a time (a lock), a fresh session
//   await s.open(url);                                // navigate and wait for the load event
//   await s.eval((a, b) => a + b, 1, 2);              // run a FUNCTION in the page (never a string)
//   await s.evalAsync(async () => …);                 // the same, awaiting a promise
//   await s.waitFor(() => !!window.__tp, [], { timeout: 90000, label: 'boot' });
//   await s.click('#id'); await s.clickAt(x, y);     // native clicks (safaridriver synthesises real input)
//   await s.type('#field', 'text'); await s.keys('z', ['Meta']);
//   await s.screenshot(file);                        // PNG of the viewport (or s.screenshot(file, '#el'))
//   const t = await s.newTab(); await s.switchTo(t); // tabs of the same window (one session)
//   await s.quit();                                   // ends the session, the driver and the lock
//
// One-time machine setup (macOS asks for an admin once): `safaridriver --enable`, and a Safari
// started AFTER that (a Safari that was already running keeps answering "session timed out").
// `available()` says which of the two is missing instead of hanging a suite on it.
//
// THE LOCK. safaridriver allows one session per machine, and two suites driving Safari at once
// would steal each other's window. The lock is a directory created atomically (mkdir), holding the
// owner's pid; a lock whose pid is gone is stale and taken over. SAFARI_LOCK overrides the path.
//
// THE HTTP/1.1 FRONT. Safari does not boot the app from vite's dev server directly: vite serves https as HTTP/2,
// the dev app is ~2,000 separate module requests, and Safari fails part of that burst ("Importing a module script
// failed", SvelteKit's 500 page) while every one of those modules loads fine on its own (measured 30 Nov, Safari 27.2,
// 4 of 4 boots red; through an HTTP/1.1 front 4 of 4 green, booted in < 5 s). A user never meets this: a build is a
// few dozen chunks. `http1Front(appUrl)` is that front: an in-process TLS server on a free port, HTTP/1.1 only,
// passing requests and the HMR websocket through to the dev server. Open the URL it returns.
// (Without the front: any `server.proxy` entry in vite's config makes vite serve HTTP/1.1, which Safari also boots;
// not set in this repo. Safari's console names none of this: "Importing a module script failed" is its message for
// any module fetch or link failure, so read it as "a request in the burst failed", not as a broken module.)
//
// STORAGE IN A SAFARI SUITE (measured 30 Nov, Safari 27.2; mac-safari REPORT card 6):
// - Every WebDriver session is a FRESH profile: a second session sees empty localStorage and a new IndexedDB
//   database for the same origin. So a suite seeds its own storage every session (safari-smoke: `seedApp`) and
//   never expects what an earlier session wrote. Reloads inside ONE session keep IndexedDB (the autosave restores).
// - `navigator.storage.persisted()` is false and `persist()` resolves false (refused, no prompt); `estimate()`
//   reports a quota (78,643 MB on this Mac). A check that needs persisted storage cannot pass in Safari under WebDriver.
// - A private window is not drivable: safaridriver has no capability or command for one (W3C new window takes only
//   tab | window). Storage in a private window is a hand check on an unlocked Mac, not a suite row.
//
// What WebDriver cannot see: there is no init script and no console stream in Safari's WebDriver.
// So `consoleTap()` installs a console/error tee after each load, and a suite reads the errors a
// page had BEFORE that from the app's own diagnostics ring (window errors and rejections from the
// first frame), see safari-smoke.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const DRIVER = process.env.SAFARIDRIVER || '/usr/bin/safaridriver';
const LOCK = process.env.SAFARI_LOCK || path.join(os.tmpdir(), 'tp-safari.lock');

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** a free TCP port on the loopback (the driver's; never a fixed one two runs could share) */
function freePort() {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const { port } = /** @type {any} */ (srv.address());
			srv.close(() => resolve(port));
		});
	});
}

// A run stopped by a signal (a slot's timeout, Ctrl-C) skips 'exit' handlers unless it exits itself:
// turn the first of these into an exit, so the lock and the driver are released either way.
let signalsHooked = false;
function exitOnSignals() {
	if (signalsHooked) return;
	signalsHooked = true;
	for (const [sig, code] of /** @type {[NodeJS.Signals, number][]} */ ([
		['SIGTERM', 143],
		['SIGINT', 130],
		['SIGHUP', 129]
	]))
		process.once(sig, () => process.exit(code));
}

/** @param {number} pid */
function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return /** @type {any} */ (e).code === 'EPERM';
	}
}

/**
 * Take the machine-wide Safari lock; waits up to `timeout` ms for a live holder.
 * @param {number} [timeout] @param {string} [dir] the lock directory (tests) @returns {Promise<() => void>} release
 */
async function lock(timeout = Number(process.env.SAFARI_LOCK_WAIT_MS || 600000), dir = LOCK) {
	const until = Date.now() + timeout;
	let said = false;
	for (;;) {
		try {
			fs.mkdirSync(dir);
			fs.writeFileSync(path.join(dir, 'pid'), String(process.pid));
			let released = false;
			const release = () => {
				if (released) return;
				released = true;
				try {
					if (fs.readFileSync(path.join(dir, 'pid'), 'utf8').trim() === String(process.pid))
						fs.rmSync(dir, { recursive: true, force: true });
				} catch {
					/* gone already */
				}
			};
			process.once('exit', release);
			exitOnSignals();
			return release;
		} catch (e) {
			if (/** @type {any} */ (e).code !== 'EEXIST') throw e;
		}
		let holder = 0;
		try {
			holder = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8').trim()) || 0;
		} catch {
			/* being written or removed right now */
		}
		// a holder that died without releasing (killed run): take it over
		if (holder && !alive(holder)) {
			console.log(`[safari] the lock's holder (pid ${holder}) is gone; taking the lock over`);
			fs.rmSync(dir, { recursive: true, force: true });
			continue;
		}
		if (Date.now() > until)
			throw new Error(`[safari] another run holds the Safari lock (pid ${holder || '?'}, ${dir})`);
		if (!said) console.log(`[safari] waiting for the Safari lock (held by pid ${holder || '?'})`);
		said = true;
		await sleep(1000);
	}
}

/**
 * One W3C WebDriver call. Throws with the driver's own error and message.
 * @param {string} base @param {string} method @param {string} route @param {any} [body] @param {number} [timeout]
 */
async function wd(base, method, route, body, timeout = 120000) {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeout);
	try {
		const res = await fetch(base + route, {
			method,
			headers: body === undefined ? {} : { 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: ctrl.signal
		});
		const text = await res.text();
		/** @type {any} */
		let json = null;
		try {
			json = text ? JSON.parse(text) : null;
		} catch {
			/* not JSON */
		}
		const value = json?.value;
		if (!res.ok || (value && typeof value === 'object' && typeof value.error === 'string')) {
			const err = new Error(
				`safaridriver ${method} ${route}: ${value?.error ?? res.status} ${value?.message ?? text.slice(0, 200)}`
			);
			/** @type {any} */ (err).wdError = value?.error;
			throw err;
		}
		return value;
	} finally {
		clearTimeout(timer);
	}
}

/** start safaridriver on a free port and wait until it answers /status */
async function startDriver() {
	const port = await freePort();
	const child = spawn(DRIVER, ['-p', String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
	let stderr = '';
	child.stderr?.on('data', (d) => (stderr += d));
	const base = `http://127.0.0.1:${port}`;
	for (let i = 0; i < 50; i++) {
		if (child.exitCode !== null)
			throw new Error(`[safari] safaridriver exited (${child.exitCode}): ${stderr.trim()}`);
		try {
			await wd(base, 'GET', '/status', undefined, 2000);
			return { child, base };
		} catch {
			await sleep(200);
		}
	}
	child.kill();
	throw new Error('[safari] safaridriver did not answer /status in 10 s');
}

/** the WebDriver element reference key */
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

/**
 * A function and its arguments as an execute body: the page runs `fn(...args)`.
 * @param {Function} fn
 */
function body(fn) {
	if (typeof fn !== 'function')
		throw new TypeError('[safari] eval takes a function, never a string');
	return `return (${fn.toString()}).apply(null, arguments);`;
}

/**
 * Open a Safari session. Takes the lock first (released by quit or at exit).
 * @param {{width?: number, height?: number, lockTimeout?: number}} [opts]
 */
async function launch(opts = {}) {
	if (process.platform !== 'darwin') throw new Error('[safari] Safari runs on macOS only');
	const release = await lock(opts.lockTimeout);
	/** @type {any} */
	let driver = null;
	try {
		driver = await startDriver();
		const caps = await wd(
			driver.base,
			'POST',
			'/session',
			// the dev server's self-signed localhost certificate; nothing else is relaxed
			{ capabilities: { alwaysMatch: { browserName: 'safari', acceptInsecureCerts: true } } },
			150000
		);
		// a suite that exits without quit() (a crash, process.exit in a check) must not leave the driver behind
		const child = driver.child;
		process.once('exit', () => {
			try {
				child.kill();
			} catch {
				/* gone */
			}
		});
		const s = new SafariSession(driver, caps, release);
		await wd(driver.base, 'POST', `/session/${s.id}/timeouts`, {
			script: 120000,
			pageLoad: 120000,
			implicit: 0
		});
		await s.setSize(opts.width ?? 1440, opts.height ?? 900);
		return s;
	} catch (e) {
		try {
			driver?.child.kill();
		} catch {
			/* not started */
		}
		release();
		const msg = String(/** @type {any} */ (e).message);
		if (/Allow remote automation/i.test(msg))
			throw new Error(
				'[safari] Safari needs remote automation: run `safaridriver --enable` once (admin), then restart Safari'
			);
		if (/already paired with another WebDriver session/i.test(msg))
			throw new Error(
				'[safari] Safari is still paired with a session that ended badly (a run killed mid-call): quit the automation Safari (its command line has -ApplePersistenceIgnore), then rerun'
			);
		if (/timed out while connecting to a Safari instance/i.test(msg))
			throw new Error(
				'[safari] safaridriver could not reach Safari: quit the Safari that was running before `safaridriver --enable`, then rerun'
			);
		throw e;
	}
}

class SafariSession {
	/** @param {{child: any, base: string}} driver @param {any} caps @param {() => void} release */
	constructor(driver, caps, release) {
		this.driver = driver;
		this.id = caps.sessionId;
		this.capabilities = caps.capabilities;
		this.release = release;
		this.closed = false;
		this.picks = 0;
	}

	/** @param {string} method @param {string} route @param {any} [b] @param {number} [timeout] */
	call(method, route, b, timeout) {
		return wd(this.driver.base, method, `/session/${this.id}${route}`, b, timeout);
	}

	/** @param {number} width @param {number} height */
	async setSize(width, height) {
		await this.call('POST', '/window/rect', { x: 0, y: 0, width, height });
	}

	/** navigate and wait for the load event @param {string} url */
	async open(url) {
		await this.call('POST', '/url', { url });
	}

	async reload() {
		await this.call('POST', '/refresh', {});
	}

	/** run fn(...args) in the page; the result comes back as JSON @param {Function} fn @param {...any} args */
	eval(fn, ...args) {
		return this.call('POST', '/execute/sync', { script: body(fn), args });
	}

	/** run fn(...args) and await the promise it returns @param {Function} fn @param {...any} args */
	evalAsync(fn, ...args) {
		const script =
			`const done = arguments[arguments.length - 1];` +
			`Promise.resolve().then(() => (${fn.toString()}).apply(null, Array.prototype.slice.call(arguments, 0, -1)))` +
			`.then((v) => done({ ok: true, v: v === undefined ? null : v }), (e) => done({ ok: false, e: String((e && e.stack) || e) }));`;
		if (typeof fn !== 'function') throw new TypeError('[safari] evalAsync takes a function');
		return this.call('POST', '/execute/async', { script, args }).then((r) => {
			if (!r?.ok) throw new Error('[safari] page threw: ' + (r?.e ?? 'unknown'));
			return r.v;
		});
	}

	/**
	 * Poll fn(...args) in the page until it returns a truthy value; returns that value, or
	 * null after `timeout` (never throws for a timeout: the suite's check decides).
	 * @param {Function} fn @param {any[]} [args] @param {{timeout?: number, interval?: number, label?: string}} [o]
	 */
	async waitFor(fn, args = [], o = {}) {
		const until = Date.now() + (o.timeout ?? 30000);
		/** @type {any} */
		let last = null;
		for (;;) {
			try {
				const v = await this.eval(fn, ...args);
				if (v) return v;
			} catch (e) {
				last = e;
			}
			if (Date.now() > until) {
				if (o.label)
					console.log(
						`[safari] waited ${o.timeout ?? 30000} ms for ${o.label}${last ? ` (last error: ${String(last.message).slice(0, 160)})` : ''}`
					);
				return null;
			}
			await sleep(o.interval ?? 250);
		}
	}

	/** @param {string} css */
	async find(css) {
		const v = await this.call('POST', '/element', { using: 'css selector', value: css });
		return v[ELEMENT];
	}

	/** a native click on the element's centre (safaridriver scrolls it into view) @param {string} css */
	async click(css) {
		const el = await this.find(css);
		await this.call('POST', `/element/${el}/click`, {});
	}

	/**
	 * Find an element with a page function (WebDriver has no role locators) and return a selector for it, or null:
	 * `const sel = await s.pick(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Connect'))`
	 * then `s.click(sel)`. The element is marked with a data attribute only this helper writes.
	 * @param {Function} fn returns an Element or null @param {...any} args
	 * @returns {Promise<string|null>}
	 */
	async pick(fn, ...args) {
		const n = ++this.picks;
		const script = `const el = (${fn.toString()}).apply(null, arguments); if (!el || !el.setAttribute) return false; el.setAttribute('data-safari-pick', '${n}'); return true;`;
		const found = await this.call('POST', '/execute/sync', { script, args });
		return found ? `[data-safari-pick="${n}"]` : null;
	}

	/** a native double click on the element's centre @param {string} css */
	async dblclick(css) {
		const el = await this.find(css);
		const origin = { [ELEMENT]: el };
		const press = [
			{ type: 'pointerDown', button: 0 },
			{ type: 'pointerUp', button: 0 }
		];
		await this.call('POST', '/actions', {
			actions: [
				{
					type: 'pointer',
					id: 'mouse',
					parameters: { pointerType: 'mouse' },
					actions: [
						{ type: 'pointerMove', duration: 0, x: 0, y: 0, origin },
						...press,
						{ type: 'pause', duration: 60 },
						...press
					]
				}
			]
		});
		await this.call('DELETE', '/actions');
	}

	/** a native mouse click at viewport coordinates @param {number} x @param {number} y */
	async clickAt(x, y) {
		await this.call('POST', '/actions', {
			actions: [
				{
					type: 'pointer',
					id: 'mouse',
					parameters: { pointerType: 'mouse' },
					actions: [
						{
							type: 'pointerMove',
							duration: 0,
							x: Math.round(x),
							y: Math.round(y),
							origin: 'viewport'
						},
						{ type: 'pointerDown', button: 0 },
						{ type: 'pause', duration: 50 },
						{ type: 'pointerUp', button: 0 }
					]
				}
			]
		});
		await this.call('DELETE', '/actions');
	}

	/** focus a field and type into it (native key events) @param {string} css @param {string} text */
	async type(css, text) {
		const el = await this.find(css);
		await this.call('POST', `/element/${el}/value`, { text });
	}

	/**
	 * Press a key with modifiers held: keys('z', ['Meta']). Modifier names: Shift, Control, Alt, Meta.
	 * @param {string} key one character, or a WebDriver key name below @param {string[]} [mods]
	 */
	async keys(key, mods = []) {
		const code = (/** @type {string} */ k) => KEYS[k] ?? k;
		const down = mods.map((m) => ({ type: 'keyDown', value: code(m) }));
		const up = [...mods].reverse().map((m) => ({ type: 'keyUp', value: code(m) }));
		await this.call('POST', '/actions', {
			actions: [
				{
					type: 'key',
					id: 'kbd',
					actions: [
						...down,
						{ type: 'keyDown', value: code(key) },
						{ type: 'keyUp', value: code(key) },
						...up
					]
				}
			]
		});
		await this.call('DELETE', '/actions');
	}

	/** a PNG of the viewport, or of one element; written to `file` when given @param {string} [file] @param {string} [css] */
	async screenshot(file, css) {
		const b64 = css
			? await this.call('GET', `/element/${await this.find(css)}/screenshot`)
			: await this.call('GET', '/screenshot');
		const buf = Buffer.from(b64, 'base64');
		if (file) {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, buf);
		}
		return buf;
	}

	/** open a new tab in this window; returns its handle (the current tab stays current) */
	async newTab() {
		const v = await this.call('POST', '/window/new', { type: 'tab' });
		return v.handle;
	}

	handles() {
		return this.call('GET', '/window/handles');
	}

	current() {
		return this.call('GET', '/window');
	}

	/** @param {string} handle */
	async switchTo(handle) {
		await this.call('POST', '/window', { handle });
	}

	/** close the current tab; switch to another handle after this */
	async closeTab() {
		return this.call('DELETE', '/window');
	}

	/**
	 * Tee console.error / console.warn / window errors / rejections of THIS document into
	 * window.__safariConsole (installed after a load: what ran before it is in the app's diagnostics).
	 */
	async consoleTap() {
		await this.eval(() => {
			const w = /** @type {any} */ (window);
			if (w.__safariConsole) return;
			const list = (w.__safariConsole = /** @type {{type: string, text: string}[]} */ ([]));
			const text = (/** @type {any[]} */ args) =>
				args
					.map((a) =>
						typeof a === 'string'
							? a
							: a instanceof Error
								? a.message
								: (() => {
										try {
											return JSON.stringify(a);
										} catch {
											return String(a);
										}
									})()
					)
					.join(' ')
					.slice(0, 500);
			for (const type of ['error', 'warn']) {
				const orig = /** @type {any} */ (console)[type];
				/** @type {any} */ (console)[type] = (/** @type {any[]} */ ...args) => {
					list.push({ type, text: text(args) });
					return orig.apply(console, args);
				};
			}
			window.addEventListener('error', (e) =>
				list.push({ type: 'pageerror', text: String(e.message || e.error?.message || 'error') })
			);
			window.addEventListener('unhandledrejection', (e) =>
				list.push({ type: 'rejection', text: String(e.reason?.message ?? e.reason) })
			);
		});
	}

	/** what the tap collected in this document */
	consoleEntries() {
		return this.eval(() => /** @type {any} */ (window).__safariConsole ?? []);
	}

	async quit() {
		if (this.closed) return;
		this.closed = true;
		try {
			await this.call('DELETE', '', undefined, 30000);
		} catch (e) {
			console.log(
				'[safari] ending the session: ' + String(/** @type {any} */ (e).message).slice(0, 160)
			);
		}
		try {
			this.driver.child.kill();
		} catch {
			/* gone */
		}
		this.release();
	}
}

/** WebDriver key codes (the Unicode private-use points of the spec) */
/** @type {Record<string, string>} */
const KEYS = {
	Shift: '',
	Control: '',
	Alt: '',
	Meta: '',
	Enter: '',
	Escape: '',
	Backspace: '',
	Tab: '',
	Delete: '',
	ArrowLeft: '',
	ArrowUp: '',
	ArrowRight: '',
	ArrowDown: '',
	Space: ''
};

/**
 * An HTTP/1.1-only TLS front for a dev server (see THE HTTP/1.1 FRONT above): requests and websocket upgrades pass
 * through unchanged. Uses the dev server's own certs/ pair. Returns the front's URL and a close().
 * @param {string} appUrl the dev server (https://localhost:<port>/) @param {{certs?: string}} [opts]
 * @returns {Promise<{url: string, close: () => Promise<void>}>}
 */
async function http1Front(appUrl, opts = {}) {
	const https = require('https');
	const tls = require('tls');
	const target = new URL(appUrl);
	const dir = opts.certs || path.resolve(__dirname, '..', '..', '..', 'certs');
	const creds = {
		key: fs.readFileSync(path.join(dir, 'localhost.key')),
		cert: fs.readFileSync(path.join(dir, 'localhost.crt'))
	};
	const port = Number(target.port || 443);
	// the dev server's certificate is the same self-signed pair: this hop is loopback to loopback
	const hop = { host: target.hostname, port, rejectUnauthorized: false };
	const sockets = new Set();
	// its own keep-alive pool to the dev server, so close() can end every upstream socket too
	const agent = new https.Agent({ keepAlive: true });
	const srv = https.createServer(creds, (req, res) => {
		const up = https.request(
			{ ...hop, agent, path: req.url, method: req.method, headers: req.headers },
			(r) => {
				res.writeHead(r.statusCode ?? 502, r.headers);
				r.pipe(res);
			}
		);
		up.on('error', () => {
			if (!res.headersSent) res.writeHead(502);
			res.end();
		});
		req.pipe(up);
	});
	srv.on('connection', (c) => {
		sockets.add(c);
		c.on('close', () => sockets.delete(c));
	});
	srv.on('upgrade', (req, sock, head) => {
		const t = tls.connect(
			{ ...hop, servername: target.hostname, ALPNProtocols: ['http/1.1'] },
			() => {
				const lines = [`${req.method} ${req.url} HTTP/1.1`];
				for (let i = 0; i < req.rawHeaders.length; i += 2)
					lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
				t.write(lines.join('\r\n') + '\r\n\r\n');
				if (head?.length) t.write(head);
				t.pipe(sock);
				sock.pipe(t);
			}
		);
		t.on('error', () => sock.destroy());
		sock.on('error', () => t.destroy());
	});
	await new Promise((resolve, reject) => {
		srv.once('error', reject);
		srv.listen(0, '127.0.0.1', () => resolve(null));
	});
	const { port: frontPort } = /** @type {any} */ (srv.address());
	return {
		url: `https://localhost:${frontPort}${target.pathname || '/'}`,
		close: () =>
			new Promise((resolve) => {
				for (const c of sockets) c.destroy();
				agent.destroy();
				srv.close(() => resolve());
			})
	};
}

// ---------------------------------------------------------------- the app in a Safari tab (both Safari suites)

/** what helpers.setupPage seeds before the app's first load, written into this origin's storage @param {SafariSession} s @param {string} url */
async function seedApp(s, url) {
	await s.open(url);
	await s.eval(
		(/** @type {string} */ peerConfig, /** @type {boolean} */ noPerf) => {
			localStorage.setItem('debugStores', 'true');
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
			if (localStorage.getItem('gizmoStyle') === null) localStorage.setItem('gizmoStyle', 'A');
			if (peerConfig) localStorage.setItem('peerServerConfig', peerConfig);
			if (noPerf) localStorage.setItem('perfReports:offered', 'no');
			// a proof's deliberate errors are never reports (setupPage's E2E_NO_ERROR_REPORTS, always on here)
			localStorage.setItem('errorReports:send', 'false');
		},
		process.env.PEER_CONFIG || '',
		process.env.E2E_NO_PERF_OFFER === '1'
	);
}

/**
 * Load the app in the current tab, wait for the test facade, install the console tap.
 * @param {SafariSession} s @param {string} url @param {string} label @param {number} [timeout] @returns {Promise<boolean>}
 */
async function bootApp(s, url, label, timeout = 90000) {
	await s.open(url);
	const ok = !!(await s.waitFor(
		() => !!(/** @type {any} */ (window).__tp?.test?.v1?.moduleSDK),
		[],
		{ timeout, label: `${label} boot` }
	));
	if (ok) await s.consoleTap();
	return ok;
}

/** the tab's visibility and its animation frames in one second @param {SafariSession} s @returns {Promise<{vis: string, frames: number}>} */
function drawing(s) {
	return s.evalAsync(
		() =>
			new Promise((resolve) => {
				let frames = 0;
				const tick = () => {
					frames++;
					requestAnimationFrame(tick);
				};
				requestAnimationFrame(tick);
				setTimeout(() => resolve({ vis: document.visibilityState, frames }), 1000);
			})
	);
}

/**
 * Does WebDriver's native input reach this page? A probe button gets a native click and must hear it.
 * A HIDDEN page (a locked Mac console) is not tried at all: a native click into a hidden window answered "element not
 * interactable", or was swallowed, or HUNG the session past its 120 s timeout (measured on the Mac, 30 Nov: three
 * runs, three answers), and a hung click leaves Safari paired with a dead session. So hidden = not arrived, unprobed.
 * @param {SafariSession} s @returns {Promise<{ok: boolean, why: string}>}
 */
async function inputArrives(s) {
	const vis = await s.eval(() => document.visibilityState);
	if (vis !== 'visible')
		return {
			ok: false,
			why: `not tried: the page is ${vis} (a native click into a hidden window can hang the session)`
		};
	const sel = await s.pick(() => {
		const b = document.createElement('button');
		b.textContent = 'input probe';
		b.style.cssText =
			'position:fixed;left:8px;bottom:8px;z-index:2147483647;width:96px;height:28px';
		const w = /** @type {any} */ (window);
		b.onclick = () => {
			w.__safariProbe = (w.__safariProbe || 0) + 1;
		};
		document.body.appendChild(b);
		return b;
	});
	let why = '';
	try {
		if (sel) await s.click(sel);
	} catch (e) {
		why = String(/** @type {any} */ (e).message)
			.replace(/^safaridriver \S+ \S+: /, '')
			.slice(0, 120);
	}
	const heard = await s.waitFor(() => /** @type {any} */ (window).__safariProbe || 0, [], {
		timeout: 3000
	});
	await s.eval(() =>
		[...document.querySelectorAll('button')].find((b) => b.textContent === 'input probe')?.remove()
	);
	return {
		ok: !!heard,
		why: heard ? 'the click arrived' : why || 'the click never reached its listener'
	};
}

/**
 * Every error and warning this tab logged: the app's diagnostics ring (window errors and rejections from the first
 * frame) and the console tap (after boot). `errors` are the uncaught ones, for helpers.finish's FATAL rule.
 * @param {SafariSession} s @param {string} tab @returns {Promise<{lines: string[], errors: string[]}>}
 */
async function appConsole(s, tab) {
	const diag = await s
		.eval(() => {
			const d = /** @type {any} */ (window).__tp?.test?.v1?.diagnostics;
			return d?.entries
				? d
						.entries()
						.filter((/** @type {any} */ e) => e.level === 'error' || e.level === 'warn')
						.map((/** @type {any} */ e) => ({
							type: e.level,
							scope: e.scope,
							text: String(e.message).slice(0, 300)
						}))
				: [];
		})
		.catch(() => []);
	const tap = await s.consoleEntries().catch(() => []);
	const rows = [
		...diag.map((/** @type {any} */ e) => ({ ...e, from: 'diagnostics' })),
		...tap.map((/** @type {any} */ e) => ({ ...e, from: 'tap' }))
	];
	const errors = rows
		.filter(
			(/** @type {any} */ e) =>
				e.type === 'pageerror' ||
				e.type === 'rejection' ||
				(e.from === 'diagnostics' && (e.scope === 'window' || e.scope === 'promise'))
		)
		.map((/** @type {any} */ e) => e.text);
	return {
		lines: rows.map(
			(/** @type {any} */ e) => `${tab} ${e.type}${e.scope ? '/' + e.scope : ''}: ${e.text}`
		),
		errors
	};
}

/**
 * Can this host run Safari suites? Says why not (wrong OS, no driver) without starting anything.
 * The two setup facts that need a session to see (remote automation off, a stale Safari) come
 * out of launch() as named errors.
 * @returns {{ok: boolean, why?: string}}
 */
function available() {
	if (process.platform !== 'darwin') return { ok: false, why: 'Safari runs on macOS only' };
	if (!fs.existsSync(DRIVER)) return { ok: false, why: `no safaridriver at ${DRIVER}` };
	return { ok: true };
}

module.exports = {
	launch,
	available,
	http1Front,
	scriptOf: body,
	seedApp,
	bootApp,
	drawing,
	inputArrives,
	appConsole,
	lock,
	LOCK,
	KEYS
};
