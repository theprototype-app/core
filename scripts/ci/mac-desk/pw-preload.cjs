// scripts/ci/mac-desk/pw-preload.cjs -- NODE_OPTIONS="--require <this>" for every e2e process of a Mac desk battery
// (env.sh puts it there). Harness only, a host setting like lib/pw-remote-shim.cjs: no app code, no suite changes.
// Folded from the two Mac batteries' lane harness (107b-mac-battery, mac-battery-2) by mac-built-app.
//
// 1. E2E_CHROMIUM_EXTRA_ARGS (the Mac's --disable-features=WebRtcHideLocalIpsWithMdns; env.sh sets it) on EVERY
//    chromium.launch: core's helpers.cjs adds it since 107b-int-1, but older tags' helpers and the modules repo's
//    flights do not, and two headless pages on a Mac never open a data channel without it.
// 2. On darwin, --use-angle=vulkan -> --use-angle=metal (and Vulkan out of --enable-features): the modules
//    flights' E2E_GPU args are Linux's; core's GPU_ARGS already pick metal on darwin.
// --disable-features and --host-resolver-rules switches are FOLDED into one each: Chromium keeps only the last of
// either, so a launch that adds its own must keep it (mac-battery-2: the preload's MAP used to replace
// perf-beacon's own MAP of its preview host -> page.goto timeout on every Mac run). A launch that already has
// a flag is unchanged.
if (!global.__macPwPreload) {
	global.__macPwPreload = true;
	const Module = require('module');
	const extra = String(process.env.E2E_CHROMIUM_EXTRA_ARGS || '').split(/\s+/).filter(Boolean);
	// 3. The production hostname on loopback, as a Deck's /etc/hosts has it for EVERY process (desk.prod-host's
	//    APP_URL, and the *-compat suites' release servers on https://theprototype.app:<port>/). A Mac desk has no
	//    such entry (the harness does not edit system files): the browser gets the same mapping, exact host only
	//    (peerjs.theprototype.app and other subdomains resolve as ever), and node's dns.lookup below.
	extra.push('--host-resolver-rules=MAP theprototype.app localhost');
	const fold = (args) => {
		let all = [...(Array.isArray(args) ? args : []), ...extra];
		if (process.platform === 'darwin' && all.includes('--use-angle=vulkan')) {
			all = all
				.map((a) => (a === '--use-angle=vulkan' ? '--use-angle=metal' : a))
				.map((a) => (typeof a === 'string' && a.startsWith('--enable-features=') ? '--enable-features=' + a.slice(18).split(',').filter((f) => f && f !== 'Vulkan').join(',') : a))
				.filter((a) => a !== '--enable-features=');
		}
		const KEY = '--disable-features=';
		const off = [...new Set(all.filter((a) => typeof a === 'string' && a.startsWith(KEY)).flatMap((a) => a.slice(KEY.length).split(',')).filter(Boolean))];
		// --host-resolver-rules folded the same way (see the header)
		const HR = '--host-resolver-rules=';
		const maps = [...new Set(all.filter((a) => typeof a === 'string' && a.startsWith(HR)).flatMap((a) => a.slice(HR.length).split(',')).map((s) => s.trim()).filter(Boolean))];
		const rest = [...new Set(all.filter((a) => !(typeof a === 'string' && (a.startsWith(KEY) || a.startsWith(HR)))))];
		return [...rest, ...(maps.length ? [HR + maps.join(',')] : []), ...(off.length ? [KEY + off.join(',')] : [])];
	};
	const patch = (pw) => {
		const c = pw && pw.chromium;
		if (!c || c.__macPatched) return pw;
		for (const m of ['launch', 'launchPersistentContext', 'launchServer']) {
			const orig = c[m];
			if (typeof orig !== 'function') continue;
			c[m] = function (...a) {
				const i = m === 'launchPersistentContext' ? 1 : 0;
				const o = { ...(a[i] || {}) };
				o.args = fold(o.args);
				a[i] = o;
				return orig.apply(this, a);
			};
		}
		c.__macPatched = true;
		return pw;
	};
	const load = Module._load;
	Module._load = function (request, ...rest) {
		const r = load.call(this, request, ...rest);
		if (request === 'playwright' || request === 'playwright-core' || request === '@playwright/test') return patch(r);
		// an ESM `import('playwright-core')` (tools/agent's browserEngine) reaches the CJS loader as an ABSOLUTE path,
		// never the bare name, so the agent package's own Chromium got no mDNS flag and two agent pages never linked
		if (typeof request === 'string' && /[\\/]node_modules[\\/](playwright|playwright-core)[\\/]index\.js$/.test(request)) return patch(r);
		return r;
	};
}

// 4. Linux-only paths: about 40 suites wrote evidence (screenshots, perf json) to hard-coded /home/<user>/... folders,
//    most with no env override. /home is autofs on macOS (not writable), so every such suite is red on a Mac
//    for "ENOENT /home/<user>/..." (node-ux-groups, measured 2026-11-29). fs calls on a /home/<user>/ path are
//    sent to MAC_DECK_ROOT instead (a scratch dir OUTSIDE the served tree: an artefact inside it reloads
//    the app). A read of a /home/<user>/ input (an old lane's scene) still finds nothing, as before.
if (!global.__macDeckRemap && process.env.MAC_DECK_ROOT) {
	global.__macDeckRemap = true;
	const fs = require('fs');
	const LINUX_HOME = /^\/home\/[^/]+\//;
	const to = process.env.MAC_DECK_ROOT.replace(/\/?$/, '/');
	const map = (p) => (typeof p === 'string' ? p.replace(LINUX_HOME, () => to) : p instanceof URL && p.protocol === 'file:' && LINUX_HOME.test(p.pathname) ? p.pathname.replace(LINUX_HOME, () => to) : p);
	const one = ['existsSync', 'statSync', 'lstatSync', 'mkdirSync', 'writeFileSync', 'appendFileSync', 'openSync', 'readFileSync', 'readdirSync', 'rmSync', 'unlinkSync', 'accessSync', 'createWriteStream', 'createReadStream',
		'stat', 'lstat', 'mkdir', 'writeFile', 'appendFile', 'open', 'readFile', 'readdir', 'rm', 'unlink', 'access'];
	const two = ['copyFileSync', 'renameSync', 'copyFile', 'rename', 'cpSync', 'cp'];
	const wrap = (obj, names, n) => {
		for (const k of names) {
			const f = obj[k];
			if (typeof f !== 'function') continue;
			obj[k] = function (...a) {
				for (let i = 0; i < n && i < a.length; i++) a[i] = map(a[i]);
				return f.apply(this, a);
			};
		}
	};
	wrap(fs, one, 1);
	wrap(fs, two, 2);
	wrap(fs.promises, one, 1);
	wrap(fs.promises, two, 2);
}

// 5. node's side of 3: dns.lookup('theprototype.app') answers what 'localhost' does (node https.get / fetch of a
//    suite's own premise checks), exactly the Deck's /etc/hosts line. Exact host only.
if (!global.__macProdHost) {
	global.__macProdHost = true;
	const dns = require('dns');
	const HOST = 'theprototype.app';
	const real = dns.lookup;
	dns.lookup = function (host, ...rest) {
		return real.call(this, typeof host === 'string' && host.toLowerCase() === HOST ? 'localhost' : host, ...rest);
	};
	const realP = dns.promises.lookup;
	dns.promises.lookup = function (host, ...rest) {
		return realP.call(this, typeof host === 'string' && host.toLowerCase() === HOST ? 'localhost' : host, ...rest);
	};
}

// 6. Ctrl shortcuts on macOS: 96 suites press "Control+S/C/V/Z..." (written on Linux). On a Mac, Chromium's own
//    editing commands and the code editors' "Mod-" keymaps answer Cmd, so every such check is red there
//    (game-*/Ctrl+S saved the code, field-clipboard Ctrl+C, shared-text ...). With MAC_CTRL_AS_META=1, a key string
//    naming the Control modifier in keyboard.press/down/up and locator.press becomes Playwright's own
//    "ControlOrMeta" (Meta on macOS, Control elsewhere). The app reads ctrlKey || metaKey alike. Mouse modifiers
//    are not changed. Harness only.
if (!global.__macCtrlMeta && process.platform === 'darwin' && process.env.MAC_CTRL_AS_META === '1') {
	global.__macCtrlMeta = true;
	const Module = require('module');
	const swap = (k) => (typeof k === 'string' ? k.replace(/(^|\+)Control(?=\+|$)/g, '$1ControlOrMeta') : k);
	const wrapProto = (proto, names, argIdx) => {
		if (!proto || proto.__macCtrl) return;
		proto.__macCtrl = true;
		for (const n of names) {
			const f = proto[n];
			if (typeof f !== 'function') continue;
			proto[n] = function (...a) {
				a[argIdx] = swap(a[argIdx]);
				return f.apply(this, a);
			};
		}
	};
	const onPage = (page) => {
		try {
			wrapProto(Object.getPrototypeOf(page.keyboard), ['press', 'down', 'up'], 0);
			wrapProto(Object.getPrototypeOf(page.locator('body')), ['press'], 0);
		} catch {}
		return page;
	};
	const onCtx = (ctx) => {
		if (!ctx || ctx.__macCtrlCtx) return ctx;
		ctx.__macCtrlCtx = true;
		const np = ctx.newPage;
		ctx.newPage = async function (...a) { return onPage(await np.apply(this, a)); };
		try { ctx.on('page', onPage); for (const p of ctx.pages()) onPage(p); } catch {}
		return ctx;
	};
	const onBrowser = (b) => {
		if (!b || b.__macCtrlB) return b;
		b.__macCtrlB = true;
		const nc = b.newContext, np = b.newPage;
		b.newContext = async function (...a) { return onCtx(await nc.apply(this, a)); };
		b.newPage = async function (...a) { return onPage(await np.apply(this, a)); };
		try { for (const c of b.contexts()) onCtx(c); } catch {}
		return b;
	};
	const load = Module._load;
	Module._load = function (request, ...rest) {
		const r = load.call(this, request, ...rest);
		if ((request === 'playwright' || request === 'playwright-core' || request === '@playwright/test') && r && r.chromium && !r.chromium.__macCtrlLaunch) {
			const c = r.chromium;
			c.__macCtrlLaunch = true;
			for (const m of ['launch', 'connectOverCDP', 'connect']) {
				const f = c[m];
				if (typeof f === 'function') c[m] = async function (...a) { return onBrowser(await f.apply(this, a)); };
			}
			const lp = c.launchPersistentContext;
			if (typeof lp === 'function') c.launchPersistentContext = async function (...a) { return onCtx(await lp.apply(this, a)); };
		}
		return r;
	};
}
